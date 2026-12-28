import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { db } from '../config/firebase';
import { authenticateUser } from '../utils/authMiddleware';
import { getDisplayProfile, clearProfileCache } from '../utils/profiles';
import { uidForUsername } from '../utils/usernames';
import { createNotification } from '../utils/notifications';
import { notifyUser } from '../utils/pushNotifications';
import { rateLimiter } from '../utils/rateLimiter';
import { emailAvailable, sendEmail } from '../utils/email';
import { ageStatus, consentSummary, checkBirthDate } from '../utils/age';
import { invalidateAuthUser } from '../utils/authMiddleware';
import { esc, page } from './legal.routes';

/**
 * Parent / guardian consent for people aged 13–17 (chats, calls and location features).
 * The teen chooses how their parent or guardian agrees:
 *   app    the parent approves in their own (adult) Pointer account
 *   email  the parent opens a link sent to their email and agrees on a web page
 *
 *   consentRequests/{id}  teenUid, teenName, method, parentUid?, parentEmail?, tokenHash?,
 *                         status pending|approved|declined|cancelled, createdAt, expiresAt, decidedAt?
 */

const router = Router();          // /api/consent (signed in)
export const consentPages = Router(); // /parent-consent/:token (web page from the email)

const requestLimiter = rateLimiter(60 * 60 * 1000, 10, 'Too many requests. Please try again later.', { perUser: true });
const DAY = 24 * 60 * 60 * 1000;
const EXPIRES_DAYS = 7;
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

class ConsentError extends Error {
    constructor(public status: number, message: string, public code?: string) { super(message); }
}
const need = (ok: unknown, message: string, status = 400) => { if (!ok) throw new ConsentError(status, message); };
function fail(res: Response, e: any, what: string) {
    if (e instanceof ConsentError) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
    console.error(`${what} error:`, e);
    return res.status(500).json({ error: `Failed to ${what.toLowerCase()}` });
}

async function me(uid: string) {
    const doc = await db.collection('users').doc(uid).get();
    need(doc.exists, 'Account not found', 404);
    return doc.data() as any;
}

/** The teen asking: must be 13–17 and not already approved. */
async function teenFor(uid: string) {
    const u = await me(uid);
    need(ageStatus(u) === 'teen', 'Only people aged 13 to 17 need a parent or guardian to agree.');
    need(u.parentalConsent?.status !== 'granted', 'Your parent or guardian has already agreed.');
    return u;
}

/** Cancel the teen's earlier requests that are still waiting. */
async function cancelPending(teenUid: string) {
    const snap = await db.collection('consentRequests').where('teenUid', '==', teenUid).get();
    const batch = db.batch();
    let n = 0;
    for (const d of snap.docs) if (d.data().status === 'pending') { batch.update(d.ref, { status: 'cancelled' }); n++; }
    if (n) await batch.commit();
}

async function grant(teenUid: string, c: Record<string, any>) {
    await db.collection('users').doc(teenUid).set({ parentalConsent: { ...c, status: 'granted', decidedAt: new Date().toISOString() } }, { merge: true });
    clearProfileCache(teenUid);
    invalidateAuthUser(teenUid);
    await createNotification(teenUid, {
        type: 'consent', title: 'Your parent or guardian agreed',
        body: 'You can now chat, call and use location features on Pointer.',
    }).catch(() => null);
    notifyUser(teenUid, 'Your parent or guardian agreed', 'You can now chat, call and use location features on Pointer.', { type: 'consent' }).catch(() => {});
}

async function decline(teenUid: string, c: Record<string, any>) {
    await db.collection('users').doc(teenUid).set({ parentalConsent: { ...c, status: 'declined', decidedAt: new Date().toISOString() } }, { merge: true });
    clearProfileCache(teenUid);
    await createNotification(teenUid, {
        type: 'consent', title: 'Your parent or guardian did not agree',
        body: 'Chats, calls and location features stay off. You can ask again later.',
    }).catch(() => null);
}

/** @route GET /api/consent/me — age status, consent state, and whether email is offered */
router.get('/me', authenticateUser, async (req: Request, res: Response) => {
    try {
        const u = await me(req.user!.uid);
        res.json({ ...consentSummary(u), emailAvailable: emailAvailable() });
    } catch (e) { fail(res, e, 'Load consent'); }
});

/**
 * @route POST /api/consent/birth-date { birthDate: 'YYYY-MM-DD' }
 * @desc  For accounts that still need a date of birth. Set once; only an admin can change it after.
 */
router.post('/birth-date', authenticateUser, async (req: Request, res: Response) => {
    try {
        const u = await me(req.user!.uid);
        need(!u.birthDate, 'Your date of birth is already saved. Contact Support if it is wrong.', 409);
        const r = checkBirthDate(req.body?.birthDate);
        if (r.underAge) throw new ConsentError(403, r.problem!, 'UNDER_MIN_AGE');
        need(r.birthDate, r.problem || 'Enter a valid date of birth');
        const teen = ageStatus({ birthDate: r.birthDate }) === 'teen';
        await db.collection('users').doc(req.user!.uid).set({
            birthDate: r.birthDate, birthDateRequired: false,
            ...(teen && u.promoPushOptOut === undefined ? { promoPushOptOut: true } : {}),
        }, { merge: true });
        clearProfileCache(req.user!.uid);
        invalidateAuthUser(req.user!.uid);
        res.json(consentSummary({ ...u, birthDate: r.birthDate, birthDateRequired: false }));
    } catch (e) { fail(res, e, 'Save date of birth'); }
});

/**
 * @route POST /api/consent/request-app { parent: username or phone number }
 * @desc  Ask a parent or guardian who has a Pointer account; they get a notification to approve.
 */
router.post('/request-app', authenticateUser, requestLimiter, async (req: Request, res: Response) => {
    try {
        const teenUid = req.user!.uid;
        const teen = await teenFor(teenUid);
        const raw = str(req.body?.parent, 60);
        need(raw, "Enter your parent's or guardian's Pointer username or phone number");

        let parentUid = await uidForUsername(raw.replace(/^@/, ''));
        if (!parentUid && /^[+\d\s()-]{7,25}$/.test(raw)) {
            const snap = await db.collection('users').where('phoneNumber', '==', raw.replace(/\s+/g, '')).limit(2).get();
            const snap2 = snap.empty ? await db.collection('users').where('phoneNumber', '==', raw).limit(2).get() : snap;
            if (snap2.size === 1) parentUid = snap2.docs[0].id;
        }
        need(parentUid, "We couldn't find a Pointer account with that username or phone number.", 404);
        need(parentUid !== teenUid, 'Enter your parent or guardian, not yourself.');
        const parent = await me(parentUid!);
        need(ageStatus(parent) === 'adult' && parent.role !== 'admin' && !parent.isSuspended,
            'That account cannot give consent. Your parent or guardian must have their own adult Pointer account.');

        await cancelPending(teenUid);
        const now = new Date();
        const teenProfile = await getDisplayProfile(teenUid);
        const ref = await db.collection('consentRequests').add({
            teenUid, teenName: teenProfile.name, method: 'app', parentUid,
            status: 'pending', createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + EXPIRES_DAYS * DAY).toISOString(),
        });
        await db.collection('users').doc(teenUid).set({
            parentalConsent: { status: 'pending', method: 'app', parentUid, parentName: (await getDisplayProfile(parentUid!)).name, requestedAt: now.toISOString() },
        }, { merge: true });
        await createNotification(parentUid!, {
            type: 'consent', title: `${teenProfile.name} is asking for your consent`,
            body: 'They want to chat, call and use location features on Pointer. Tap to review.',
            actorId: teenUid, actorName: teenProfile.name, data: { requestId: ref.id },
        }).catch(() => null);
        notifyUser(parentUid!, `${teenProfile.name} is asking for your consent`, 'Tap to review on Pointer.', { type: 'consent', requestId: ref.id }).catch(() => {});
        res.status(201).json({ message: 'Request sent', consent: consentSummary({ ...teen, parentalConsent: { status: 'pending', method: 'app' } }).consent });
    } catch (e) { fail(res, e, 'Send request'); }
});

/** @route POST /api/consent/request-email { email } — send the parent a link to agree on a web page */
router.post('/request-email', authenticateUser, requestLimiter, async (req: Request, res: Response) => {
    try {
        need(emailAvailable(), 'Email requests are not available yet. Ask your parent on Pointer instead.', 503);
        const teenUid = req.user!.uid;
        const teen = await teenFor(teenUid);
        const email = str(req.body?.email, 200).toLowerCase();
        need(EMAIL_RE.test(email), "Enter your parent's or guardian's email address");
        need(email !== String(teen.email || '').toLowerCase(), "Enter your parent's or guardian's email, not your own.");

        await cancelPending(teenUid);
        const token = crypto.randomBytes(32).toString('hex');
        const now = new Date();
        const teenProfile = await getDisplayProfile(teenUid);
        await db.collection('consentRequests').add({
            teenUid, teenName: teenProfile.name, method: 'email', parentEmail: email, tokenHash: hash(token),
            status: 'pending', createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + EXPIRES_DAYS * DAY).toISOString(),
        });

        const link = `${req.protocol}://${req.get('host')}/parent-consent/${token}`;
        const name = teenProfile.name;
        const sent = await sendEmail({
            to: email,
            subject: `${name} is asking for your consent on Pointer`,
            text: `${name} has asked you, as their parent or guardian, to agree to them chatting, calling and using location features on Pointer, a marketplace app.\n\nReview and decide here (link valid for ${EXPIRES_DAYS} days):\n${link}\n\nIf you don't know ${name}, ignore this email.`,
            html: `<p><b>${esc(name)}</b> has asked you, as their parent or guardian, to agree to them chatting, calling and using location features on <b>Pointer</b>, a marketplace app.</p><p><a href="${esc(link)}">Review and decide</a> (link valid for ${EXPIRES_DAYS} days).</p><p style="color:#777">If you don't know ${esc(name)}, ignore this email.</p>`,
        });
        need(sent, 'The email could not be sent. Check the address or ask your parent on Pointer instead.', 502);
        await db.collection('users').doc(teenUid).set({
            parentalConsent: { status: 'pending', method: 'email', parentEmail: email, requestedAt: now.toISOString() },
        }, { merge: true });
        res.status(201).json({ message: 'Email sent', consent: consentSummary({ ...teen, parentalConsent: { status: 'pending', method: 'email', parentEmail: email } }).consent });
    } catch (e) { fail(res, e, 'Send email'); }
});

/** @route GET /api/consent/requests — requests waiting for me as a parent or guardian */
router.get('/requests', authenticateUser, async (req: Request, res: Response) => {
    try {
        const snap = await db.collection('consentRequests').where('parentUid', '==', req.user!.uid).get();
        const now = Date.now();
        const requests = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
            .filter(r => r.status === 'pending' && Date.parse(r.expiresAt) > now)
            .map(r => ({ id: r.id, teenUid: r.teenUid, teenName: r.teenName, createdAt: r.createdAt, expiresAt: r.expiresAt }));
        res.json({ requests });
    } catch (e) { fail(res, e, 'Load requests'); }
});

/**
 * @route POST /api/consent/requests/:id/respond { decision: approve|decline, relationship: parent|guardian, confirm: true }
 */
router.post('/requests/:id/respond', authenticateUser, async (req: Request, res: Response) => {
    try {
        const ref = db.collection('consentRequests').doc(String(req.params.id));
        const doc = await ref.get();
        need(doc.exists, 'Request not found', 404);
        const r = doc.data() as any;
        need(r.parentUid === req.user!.uid, 'This request was not sent to you.', 403);
        need(r.status === 'pending' && Date.parse(r.expiresAt) > Date.now(), 'This request is no longer waiting for an answer.');
        const parent = await me(req.user!.uid);
        need(ageStatus(parent) === 'adult', 'Only an adult account can give consent.', 403);
        const decision = String(req.body?.decision || '');
        need(['approve', 'decline'].includes(decision), 'Choose approve or decline');
        const now = new Date().toISOString();
        const parentName = (await getDisplayProfile(req.user!.uid)).name;
        if (decision === 'approve') {
            const relationship = String(req.body?.relationship || '');
            need(['parent', 'guardian'].includes(relationship), 'Say whether you are their parent or guardian');
            need(req.body?.confirm === true, 'Please confirm you are their parent or legal guardian');
            await ref.update({ status: 'approved', decidedAt: now, relationship });
            await grant(r.teenUid, { method: 'app', parentUid: req.user!.uid, parentName, relationship, requestedAt: r.createdAt });
        } else {
            await ref.update({ status: 'declined', decidedAt: now });
            await decline(r.teenUid, { method: 'app', parentUid: req.user!.uid, parentName, requestedAt: r.createdAt });
        }
        res.json({ message: decision === 'approve' ? 'Approved' : 'Declined' });
    } catch (e) { fail(res, e, 'Answer request'); }
});

/** @route GET /api/consent/children — teens I have approved (in the app) */
router.get('/children', authenticateUser, async (req: Request, res: Response) => {
    try {
        const snap = await db.collection('users').where('parentalConsent.parentUid', '==', req.user!.uid).get();
        const children = await Promise.all(snap.docs
            .filter(d => (d.data() as any).parentalConsent?.status === 'granted')
            .map(async d => ({ uid: d.id, name: (await getDisplayProfile(d.id)).name, since: (d.data() as any).parentalConsent?.decidedAt || null })));
        res.json({ children });
    } catch (e) { fail(res, e, 'Load approvals'); }
});

/** @route POST /api/consent/children/:uid/revoke — withdraw consent; chats, calls and location turn off */
router.post('/children/:uid/revoke', authenticateUser, async (req: Request, res: Response) => {
    try {
        const uid = String(req.params.uid);
        const teen = await me(uid);
        need(teen.parentalConsent?.parentUid === req.user!.uid && teen.parentalConsent?.status === 'granted', 'You have not given consent for this person.', 403);
        await db.collection('users').doc(uid).set({ parentalConsent: { ...teen.parentalConsent, status: 'revoked', decidedAt: new Date().toISOString() } }, { merge: true });
        clearProfileCache(uid);
        invalidateAuthUser(uid);
        await createNotification(uid, { type: 'consent', title: 'Your parent or guardian withdrew consent', body: 'Chats, calls and location features are off again.' }).catch(() => null);
        res.json({ message: 'Consent withdrawn' });
    } catch (e) { fail(res, e, 'Withdraw consent'); }
});

// ------------------------------------------------------------------ email link page

async function requestForToken(token: string) {
    if (!/^[a-f0-9]{64}$/.test(token)) return null;
    const snap = await db.collection('consentRequests').where('tokenHash', '==', hash(token)).limit(1).get();
    if (snap.empty) return null;
    return { ref: snap.docs[0].ref, r: snap.docs[0].data() as any };
}

function sendPage(res: Response, title: string, body: string, status = 200) {
    res.status(status);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    res.send(page(title, body));
}

const FORM_CSS = `<style>
label{display:block;margin:12px 0 4px;font-weight:700}
input[type=text],select{width:100%;padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);font-size:16px}
.check{display:flex;gap:8px;align-items:flex-start;margin:14px 0;font-weight:400}
.btns{display:flex;gap:10px;margin-top:16px;flex-wrap:wrap}
button{padding:12px 18px;border-radius:12px;border:0;font-weight:800;font-size:16px;cursor:pointer}
.yes{background:#8A6526;color:#fff}.no{background:transparent;color:var(--fg);border:1px solid var(--line)}
</style>`;

consentPages.get('/parent-consent/:token', async (req: Request, res: Response) => {
    try {
        const found = await requestForToken(String(req.params.token));
        if (!found) return sendPage(res, 'Link not valid', '<h1>This link is not valid</h1><p>Ask for a new link in the Pointer app.</p>', 404);
        const { r } = found;
        if (r.status !== 'pending' || Date.parse(r.expiresAt) <= Date.now()) {
            return sendPage(res, 'Link used', `<h1>This request is closed</h1><p>It has already been answered or has expired. ${esc(r.teenName)} can send a new one from the app.</p>`);
        }
        sendPage(res, 'Parent or guardian consent', `${FORM_CSS}
<h1>Consent for ${esc(r.teenName)}</h1>
<p><b>${esc(r.teenName)}</b> uses Pointer, a marketplace app for finding and contacting local businesses in Nigeria. Because they are under 18, they need a parent or guardian to agree before they can:</p>
<ul><li>send and receive messages, and make voice and video calls with businesses and other users;</li><li>use location features such as directions to businesses and meeting vendors.</li></ul>
<p class="muted">Everything else on Pointer (browsing, posts, events) is open to them without consent. You can withdraw consent at any time by contacting Pointer. Read our <a href="/privacy">Privacy Policy</a> and <a href="/terms">Terms</a>.</p>
<form method="post" class="box">
<label for="n">Your full name</label><input id="n" name="parentName" type="text" maxlength="100" required>
<label for="r">You are their</label><select id="r" name="relationship"><option value="parent">Parent</option><option value="guardian">Legal guardian</option></select>
<label class="check"><input type="checkbox" name="confirm" value="yes"> I am this person's parent or legal guardian and I agree to the above.</label>
<div class="btns"><button class="yes" name="decision" value="approve">I agree</button><button class="no" name="decision" value="decline">I do not agree</button></div>
</form>`);
    } catch (e) {
        console.error('Consent page error:', e);
        sendPage(res, 'Error', '<h1>Something went wrong</h1><p>Please try again later.</p>', 500);
    }
});

consentPages.post('/parent-consent/:token', rateLimiter(15 * 60 * 1000, 20), async (req: Request, res: Response) => {
    try {
        const found = await requestForToken(String(req.params.token));
        if (!found) return sendPage(res, 'Link not valid', '<h1>This link is not valid</h1>', 404);
        const { ref, r } = found;
        if (r.status !== 'pending' || Date.parse(r.expiresAt) <= Date.now()) {
            return sendPage(res, 'Link used', '<h1>This request is closed</h1><p>It has already been answered or has expired.</p>');
        }
        const decision = String(req.body?.decision || '');
        const now = new Date().toISOString();
        if (decision === 'decline') {
            await ref.update({ status: 'declined', decidedAt: now });
            await decline(r.teenUid, { method: 'email', parentEmail: r.parentEmail, requestedAt: r.createdAt });
            return sendPage(res, 'Thank you', `<h1>Thank you</h1><p>You did not agree. ${esc(r.teenName)} will not be able to chat, call or use location features.</p>`);
        }
        const parentName = str(req.body?.parentName, 100);
        const relationship = ['parent', 'guardian'].includes(String(req.body?.relationship)) ? String(req.body.relationship) : '';
        if (decision !== 'approve' || parentName.length < 3 || !relationship || req.body?.confirm !== 'yes') {
            return sendPage(res, 'Missing details', `<h1>Please complete the form</h1><p>Enter your full name, choose parent or guardian, and tick the box to agree.</p><p><a href="">Go back</a></p>`, 400);
        }
        await ref.update({ status: 'approved', decidedAt: now, relationship, parentName });
        await grant(r.teenUid, { method: 'email', parentEmail: r.parentEmail, parentName, relationship, requestedAt: r.createdAt });
        sendPage(res, 'Thank you', `<h1>Thank you, ${esc(parentName)}</h1><p>${esc(r.teenName)} can now chat, call and use location features on Pointer. To withdraw consent later, contact Pointer (see the <a href="/privacy">Privacy Policy</a>).</p>`);
    } catch (e) {
        console.error('Consent answer error:', e);
        sendPage(res, 'Error', '<h1>Something went wrong</h1><p>Please try again later.</p>', 500);
    }
});

export default router;
