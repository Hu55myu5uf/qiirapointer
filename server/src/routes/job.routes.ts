import { Router, Request, Response } from 'express';
import { db, FieldValue } from '../config/firebase';
import { authenticateUser, optionalAuthenticateUser } from '../utils/authMiddleware';
import { writeLimiter } from '../utils/rateLimiter';
import { getDisplayProfiles, getDisplayProfile } from '../utils/profiles';
import { createNotification } from '../utils/notifications';
import { sendPushMany, notifyUser } from '../utils/pushNotifications';
import { ageStatus, mayContact, CONSENT_MESSAGES } from '../utils/age';
import { getApprovedVendors, distanceMeters, validLatLng } from '../utils/vendors';
import { BUSINESS_CATEGORIES } from '../constants/categories';

/**
 * Pointer Jobs: people post what they need done ("I need a plumber in Ikeja this week") and
 * vendors in that business category nearby get an alert. Interested vendors tap "I'm interested",
 * which tells the poster and opens a chat. Nothing is paid through Pointer: people agree and pay
 * each other outside the app, and every job shows a "never pay upfront" tip.
 *
 *   jobs/{id}                 posterId, title, description, category (main business category),
 *                             state, city, location?, budgetMin?, budgetMax?, when, status
 *                             open|filled|closed|removed, expiresAt, interestedCount,
 *                             alertedCount, createdAt, updatedAt, removedBy?, removedReason?
 *   job_interests/{jobId_uid} jobId, uid, createdAt
 *   users/{uid}.jobAlertsOff  true when a vendor turned job alerts off
 *   users/{uid}.jobAlertDay   { day: 'YYYY-MM-DD', count } — alerts received today
 *
 * Only adults post (13–17-year-olds can look). Phone numbers, links and emails are refused in a
 * job, so people talk in Pointer's chat (where the age and consent rules apply). Only the server
 * writes.
 */
const router = Router();

export const NIGERIAN_STATES = [
    'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River',
    'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano',
    'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo',
    'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
] as const;
export const JOB_WHEN = ['asap', 'this_week', 'this_month', 'flexible'] as const;
export const JOB_STATUSES = ['open', 'filled', 'closed', 'removed'] as const;

export const MAX_JOBS_PER_DAY = 3;
export const MAX_OPEN_JOBS = 10;
export const DEFAULT_EXPIRY_DAYS = 14;
export const MAX_EXPIRY_DAYS = 30;
export const MAX_ALERTS_PER_JOB = 200;
export const MAX_ALERTS_PER_VENDOR_PER_DAY = 5;
export const ALERT_RADIUS_KM = 60;
const MAX_BUDGET = 1_000_000_000;
const DAY_MS = 86_400_000;

class JobError extends Error {
    constructor(public status: number, message: string, public code?: string) { super(message); }
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+\n/g, '\n').slice(0, max) : '');
const validId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);
const isAdminUser = (req: Request) => Boolean(req.user?.isAdmin || req.user?.role === 'admin');
const mainCategory = (c: unknown) => String(c || '').split(' - ')[0].trim();
const today = () => new Date().toISOString().slice(0, 10);

// ─── Contact details are kept out of jobs ─────────────────────────────────────
const PHONE_RE = /(?:\+?\d[\s().-]*){8,}/;
const EMAIL_RE = /[A-Za-z0-9._%+-]+\s*(?:@|\(at\)|\[at\])\s*[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i;
const LINK_RE = /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|ng|net|org|io|co|me|app|link|ly|info|biz)\b(?:\/\S*)?|\bwa\.me\b|\bt\.me\b/i;

/** Returns a problem to show when the text carries a phone number, email or link. */
export function contactProblem(text: string): string | null {
    if (PHONE_RE.test(text) || EMAIL_RE.test(text) || LINK_RE.test(text)) {
        return 'Please leave out phone numbers, emails and links. Interested vendors will message you in Pointer.';
    }
    return null;
}

function readBudget(v: unknown): number | null {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > MAX_BUDGET) throw new JobError(400, 'Enter a valid budget');
    return Math.round(n);
}

/** Checks a new job (or an edit, with `partial`) and returns the fields to store. */
export function readJobInput(body: any, partial = false): Record<string, any> {
    const out: Record<string, any> = {};
    const has = (k: string) => body && body[k] !== undefined;

    if (!partial || has('title')) {
        const title = str(body?.title, 90);
        if (title.length < 5) throw new JobError(400, 'Give the job a short title (at least 5 letters)');
        out.title = title;
    }
    if (!partial || has('description')) {
        const description = str(body?.description, 1500);
        if (description.length < 15) throw new JobError(400, 'Describe what you need (at least 15 letters)');
        out.description = description;
    }
    if (!partial || has('category')) {
        const category = mainCategory(body?.category);
        if (!BUSINESS_CATEGORIES.includes(category)) throw new JobError(400, 'Choose a category');
        out.category = category;
    }
    if (!partial || has('state')) {
        const state = str(body?.state, 40);
        if (!(NIGERIAN_STATES as readonly string[]).includes(state)) throw new JobError(400, 'Choose a state');
        out.state = state;
    }
    if (!partial || has('city')) out.city = str(body?.city, 60);
    if (!partial || has('location')) out.location = body?.location ? validLatLng(body.location) : null;
    if (!partial || has('when')) {
        const when = body?.when ?? 'flexible';
        if (!(JOB_WHEN as readonly string[]).includes(when)) throw new JobError(400, 'Choose when you need it');
        out.when = when;
    }
    if (!partial || has('budgetMin') || has('budgetMax')) {
        const min = readBudget(body?.budgetMin), max = readBudget(body?.budgetMax);
        if (min !== null && max !== null && max < min) throw new JobError(400, 'The highest budget must be more than the lowest');
        out.budgetMin = min;
        out.budgetMax = max;
    }

    for (const k of ['title', 'description', 'city'] as const) {
        if (out[k]) {
            const problem = contactProblem(out[k]);
            if (problem) throw new JobError(400, problem, 'CONTACT_DETAILS');
        }
    }
    return out;
}

const isExpired = (j: any, now = Date.now()) => new Date(j.expiresAt).getTime() <= now;
/** What people see as the job's state: an open job past its end date shows as closed. */
const shownStatus = (j: any) => (j.status === 'open' && isExpired(j) ? 'closed' : j.status);

function presentJob(id: string, j: any, poster: any, viewerUid?: string, privileged = false) {
    return {
        id,
        title: j.title,
        description: j.description,
        category: j.category,
        state: j.state,
        city: j.city || '',
        budgetMin: j.budgetMin ?? null,
        budgetMax: j.budgetMax ?? null,
        when: j.when,
        status: shownStatus(j),
        expiresAt: j.expiresAt,
        createdAt: j.createdAt,
        interestedCount: Number(j.interestedCount) || 0,
        mine: Boolean(viewerUid && viewerUid === j.posterId),
        poster: poster ? {
            uid: j.posterId, name: poster.name, avatar: poster.avatar || null,
            username: poster.username || null, isVerified: Boolean(poster.isVerified),
        } : { uid: j.posterId, name: 'Pointer user', avatar: null, username: null, isVerified: false },
        ...(privileged || viewerUid === j.posterId ? {
            alertedCount: Number(j.alertedCount) || 0,
            removedReason: j.removedReason || null,
        } : {}),
    };
}

async function loadJob(id: string) {
    if (!validId(id)) throw new JobError(404, 'Job not found');
    const doc = await db.collection('jobs').doc(id).get();
    if (!doc.exists) throw new JobError(404, 'Job not found');
    return { ref: doc.ref, job: doc.data()! };
}

function fail(res: Response, e: any, what: string) {
    if (e instanceof JobError) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
    console.error(`Jobs: ${what} failed:`, e?.message);
    return res.status(500).json({ error: `Could not ${what}` });
}

// ─── Vendor alerts ─────────────────────────────────────────────────────────────

/** Vendors who should hear about a job: same business category, nearby or in the same state. */
export async function matchVendors(job: any, posterId: string): Promise<string[]> {
    const vendors = await getApprovedVendors();
    const state = String(job.state || '').toLowerCase();
    const city = String(job.city || '').toLowerCase();
    const near = (v: any) => {
        if (job.location && v.location) return distanceMeters(job.location, v.location) <= ALERT_RADIUS_KM * 1000;
        const address = String(v.address || '').toLowerCase();
        if (!address) return false;
        if (state && address.includes(state === 'fct' ? 'abuja' : state)) return true;
        if (state === 'fct' && address.includes('fct')) return true;
        return Boolean(city && address.includes(city));
    };
    return vendors
        .filter(v => v.uid !== posterId && mainCategory(v.category) === job.category && near(v))
        .map(v => v.uid);
}

/**
 * Alerts matching vendors (notification + push), at most MAX_ALERTS_PER_JOB per job and
 * MAX_ALERTS_PER_VENDOR_PER_DAY per vendor. Returns how many were alerted. Never throws.
 */
async function alertVendors(jobId: string, job: any, posterId: string): Promise<number> {
    try {
        const candidates = await matchVendors(job, posterId);
        if (!candidates.length) return 0;
        const day = today();
        const chosen: Array<{ uid: string; token: string | null }> = [];
        for (let i = 0; i < candidates.length && chosen.length < MAX_ALERTS_PER_JOB; i += 50) {
            const docs = await Promise.all(candidates.slice(i, i + 50).map(uid => db.collection('users').doc(uid).get()));
            for (const d of docs) {
                if (chosen.length >= MAX_ALERTS_PER_JOB) break;
                const u = d.data();
                if (!u || u.isSuspended || u.jobAlertsOff) continue;
                const count = u.jobAlertDay?.day === day ? Number(u.jobAlertDay.count) || 0 : 0;
                if (count >= MAX_ALERTS_PER_VENDOR_PER_DAY) continue;
                chosen.push({ uid: d.id, token: u.pushToken || null });
            }
        }
        const title = `New job: ${job.title}`;
        const where = [job.city, job.state].filter(Boolean).join(', ');
        const body = `Someone${where ? ` in ${where}` : ''} needs ${job.category}. Tap to see the job.`;
        await Promise.all(chosen.map(async c => {
            const ref = db.collection('users').doc(c.uid);
            await db.runTransaction(async tx => {
                const u = (await tx.get(ref)).data() || {};
                const count = u.jobAlertDay?.day === day ? Number(u.jobAlertDay.count) || 0 : 0;
                tx.set(ref, { jobAlertDay: { day, count: count + 1 } }, { merge: true });
            }).catch(() => {});
            await createNotification(c.uid, { type: 'job', title, body, data: { jobId } }, `job_${jobId}`);
        }));
        await sendPushMany(chosen.filter(c => c.token).map(c => ({
            uid: c.uid, token: c.token!, title, body, data: { type: 'job', jobId },
        })));
        return chosen.length;
    } catch (e: any) {
        console.warn('Job alerts not sent:', e?.message);
        return 0;
    }
}

// ─── Routes ────────────────────────────────────────────────────────────────────

/** GET /api/jobs?category=&state=&q=&limit= — open jobs, newest first. Anyone signed in or not. */
router.get('/', optionalAuthenticateUser, async (req: Request, res: Response) => {
    try {
        const category = mainCategory(req.query.category);
        const state = str(req.query.state, 40);
        const q = str(req.query.q, 60).toLowerCase();
        const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 60);
        const snap = await db.collection('jobs').where('status', '==', 'open').limit(1000).get();
        const now = Date.now();
        const rows = snap.docs
            .map(d => ({ id: d.id, j: d.data() }))
            .filter(({ j }) => !isExpired(j, now)
                && (!category || j.category === category)
                && (!state || j.state === state)
                && (!q || `${j.title} ${j.description} ${j.category} ${j.city}`.toLowerCase().includes(q)))
            .sort((a, b) => String(b.j.createdAt).localeCompare(String(a.j.createdAt)))
            .slice(0, limit);
        const posters = await getDisplayProfiles(rows.map(r => r.j.posterId));
        res.json({ jobs: rows.map(r => presentJob(r.id, r.j, posters.get(r.j.posterId), req.user?.uid, isAdminUser(req))) });
    } catch (e) { fail(res, e, 'load jobs'); }
});

/** GET /api/jobs/mine — jobs I posted (not removed ones). */
router.get('/mine', authenticateUser, async (req: Request, res: Response) => {
    try {
        const uid = req.user!.uid;
        const snap = await db.collection('jobs').where('posterId', '==', uid).limit(200).get();
        const me = await getDisplayProfile(uid);
        const jobs = snap.docs
            .filter(d => d.data().status !== 'removed' || d.data().removedBy !== uid)
            .sort((a, b) => String(b.data().createdAt).localeCompare(String(a.data().createdAt)))
            .map(d => presentJob(d.id, d.data(), me, uid));
        res.json({ jobs });
    } catch (e) { fail(res, e, 'load your jobs'); }
});

/** GET /api/jobs/settings/alerts — does this vendor get job alerts? */
router.get('/settings/alerts', authenticateUser, async (req: Request, res: Response) => {
    try {
        const u = (await db.collection('users').doc(req.user!.uid).get()).data() || {};
        res.json({ enabled: !u.jobAlertsOff });
    } catch (e) { fail(res, e, 'load job alert settings'); }
});

/** PUT /api/jobs/settings/alerts { enabled } */
router.put('/settings/alerts', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        if (typeof req.body?.enabled !== 'boolean') throw new JobError(400, 'enabled must be true or false');
        await db.collection('users').doc(req.user!.uid).set({ jobAlertsOff: !req.body.enabled }, { merge: true });
        res.json({ enabled: req.body.enabled });
    } catch (e) { fail(res, e, 'save job alert settings'); }
});

/** GET /api/jobs/admin/list?status=open|filled|closed|removed — admins. */
router.get('/admin/list', authenticateUser, async (req: Request, res: Response) => {
    try {
        if (!isAdminUser(req)) throw new JobError(403, 'Admins only');
        const status = String(req.query.status || 'open');
        if (!(JOB_STATUSES as readonly string[]).includes(status)) throw new JobError(400, 'Invalid status');
        const snap = await db.collection('jobs').where('status', '==', status).limit(300).get();
        const docs = snap.docs.sort((a, b) => String(b.data().createdAt).localeCompare(String(a.data().createdAt)));
        const posters = await getDisplayProfiles(docs.map(d => d.data().posterId));
        res.json({ jobs: docs.map(d => presentJob(d.id, d.data(), posters.get(d.data().posterId), req.user!.uid, true)) });
    } catch (e) { fail(res, e, 'load jobs'); }
});

/** GET /api/jobs/:id — a job. Removed jobs only for the poster and admins. */
router.get('/:id', optionalAuthenticateUser, async (req: Request, res: Response) => {
    try {
        const { job } = await loadJob(req.params.id);
        const uid = req.user?.uid;
        const privileged = isAdminUser(req);
        if (job.status === 'removed' && uid !== job.posterId && !privileged) throw new JobError(404, 'Job not found');
        const poster = await getDisplayProfile(job.posterId);
        let interested = false;
        if (uid && uid !== job.posterId) {
            interested = (await db.collection('job_interests').doc(`${req.params.id}_${uid}`).get()).exists;
        }
        res.json({ job: { ...presentJob(req.params.id, job, poster, uid, privileged), interested } });
    } catch (e) { fail(res, e, 'load the job'); }
});

/** POST /api/jobs — post a job (adults only, MAX_JOBS_PER_DAY a day). Alerts matching vendors. */
router.post('/', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const uid = req.user!.uid;
        const userDoc = (await db.collection('users').doc(uid).get()).data();
        if (ageStatus(userDoc) !== 'adult') throw new JobError(403, 'You need to be 18 or over to post a job.', 'ADULTS_ONLY');
        const fields = readJobInput(req.body);

        const mine = await db.collection('jobs').where('posterId', '==', uid).limit(200).get();
        const now = Date.now();
        const lastDay = mine.docs.filter(d => now - new Date(d.data().createdAt).getTime() < DAY_MS).length;
        if (lastDay >= MAX_JOBS_PER_DAY && !isAdminUser(req)) {
            throw new JobError(429, `You can post up to ${MAX_JOBS_PER_DAY} jobs a day. Try again tomorrow.`);
        }
        const open = mine.docs.filter(d => d.data().status === 'open' && !isExpired(d.data(), now)).length;
        if (open >= MAX_OPEN_JOBS) throw new JobError(429, `You have ${MAX_OPEN_JOBS} open jobs. Close one before posting another.`);

        const days = req.body?.expiryDays === undefined ? DEFAULT_EXPIRY_DAYS : Number(req.body.expiryDays);
        if (!Number.isInteger(days) || days < 1 || days > MAX_EXPIRY_DAYS) throw new JobError(400, `A job can stay up for 1 to ${MAX_EXPIRY_DAYS} days`);

        const createdAt = new Date(now).toISOString();
        const job = {
            ...fields,
            posterId: uid,
            status: 'open',
            expiresAt: new Date(now + days * DAY_MS).toISOString(),
            interestedCount: 0,
            alertedCount: 0,
            createdAt,
            updatedAt: createdAt,
        };
        const ref = db.collection('jobs').doc();
        await ref.set(job);
        const alerted = await alertVendors(ref.id, job, uid);
        if (alerted) await ref.set({ alertedCount: alerted }, { merge: true });
        const poster = await getDisplayProfile(uid);
        res.status(201).json({ job: presentJob(ref.id, { ...job, alertedCount: alerted }, poster, uid) });
    } catch (e) { fail(res, e, 'post the job'); }
});

/** PUT /api/jobs/:id — the poster edits an open job. */
router.put('/:id', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const { ref, job } = await loadJob(req.params.id);
        if (job.posterId !== req.user!.uid) throw new JobError(403, 'Only the person who posted it can change it');
        if (job.status !== 'open') throw new JobError(400, 'Only open jobs can be changed');
        const fields = readJobInput(req.body, true);
        delete fields.category; // the category decides who was alerted, so it stays
        const updatedAt = new Date().toISOString();
        await ref.set({ ...fields, updatedAt }, { merge: true });
        const poster = await getDisplayProfile(job.posterId);
        res.json({ job: presentJob(req.params.id, { ...job, ...fields, updatedAt }, poster, req.user!.uid) });
    } catch (e) { fail(res, e, 'save the job'); }
});

/** POST /api/jobs/:id/status { status: filled|closed|open } — the poster marks it done or reopens it. */
router.post('/:id/status', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const { ref, job } = await loadJob(req.params.id);
        if (job.posterId !== req.user!.uid) throw new JobError(403, 'Only the person who posted it can change it');
        const status = String(req.body?.status || '');
        if (!['filled', 'closed', 'open'].includes(status)) throw new JobError(400, 'Invalid status');
        if (job.status === 'removed') throw new JobError(400, 'This job was removed');
        if (status === 'open' && isExpired(job)) throw new JobError(400, 'This job has ended. Post it again to reopen it.');
        await ref.set({ status, updatedAt: new Date().toISOString() }, { merge: true });
        res.json({ status });
    } catch (e) { fail(res, e, 'update the job'); }
});

/** DELETE /api/jobs/:id — the poster deletes it, or an admin removes it (with a reason). */
router.delete('/:id', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const { ref, job } = await loadJob(req.params.id);
        const uid = req.user!.uid;
        const admin = isAdminUser(req);
        if (job.posterId !== uid && !admin) throw new JobError(403, 'Only the person who posted it can delete it');
        const reason = str(req.body?.reason ?? req.query.reason, 200);
        await ref.set({
            status: 'removed', removedBy: uid, removedReason: job.posterId === uid ? null : (reason || 'Removed by Pointer'),
            updatedAt: new Date().toISOString(),
        }, { merge: true });
        if (job.posterId !== uid) {
            await createNotification(job.posterId, {
                type: 'job', title: 'Your job was removed',
                body: `"${job.title}" was removed by Pointer${reason ? `: ${reason}` : '.'}`,
                data: { jobId: req.params.id },
            });
        }
        res.json({ removed: true });
    } catch (e) { fail(res, e, 'delete the job'); }
});

/**
 * POST /api/jobs/:id/interest — a vendor says they can do the job. Tells the poster once and
 * returns the poster's id so the app can open a chat.
 */
router.post('/:id/interest', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const uid = req.user!.uid;
        const { ref, job } = await loadJob(req.params.id);
        if (job.posterId === uid) throw new JobError(400, 'This is your own job');
        if (job.status !== 'open' || isExpired(job)) throw new JobError(400, 'This job is no longer open');
        if (req.user!.role !== 'vendor' && !isAdminUser(req)) {
            throw new JobError(403, 'Only vendors can respond to jobs. Set up your business profile to respond.', 'VENDORS_ONLY');
        }
        const userDoc = (await db.collection('users').doc(uid).get()).data();
        if (!mayContact(userDoc)) throw new JobError(403, CONSENT_MESSAGES.PARENTAL_CONSENT_REQUIRED, 'PARENTAL_CONSENT_REQUIRED');

        const interestRef = db.collection('job_interests').doc(`${req.params.id}_${uid}`);
        const isNew = await db.runTransaction(async tx => {
            const existing = await tx.get(interestRef);
            if (existing.exists) return false;
            tx.set(interestRef, { jobId: req.params.id, uid, createdAt: new Date().toISOString() });
            tx.set(ref, { interestedCount: FieldValue.increment(1) }, { merge: true });
            return true;
        });
        if (isNew) {
            const me = await getDisplayProfile(uid);
            const title = `${me.name} is interested in your job`;
            const body = `"${job.title}". Open the job to see who responded, or reply in chat.`;
            await createNotification(job.posterId, {
                type: 'job', title, body, actorId: uid, actorName: me.name, actorAvatar: me.avatar || null,
                data: { jobId: req.params.id },
            }, `jobint_${req.params.id}_${uid}`);
            await notifyUser(job.posterId, title, body, { type: 'job', jobId: req.params.id }).catch(() => false);
        }
        res.json({ interested: true, posterId: job.posterId });
    } catch (e) { fail(res, e, 'send your interest'); }
});

/** GET /api/jobs/:id/interested — the poster (or an admin) sees who responded. */
router.get('/:id/interested', authenticateUser, async (req: Request, res: Response) => {
    try {
        const { job } = await loadJob(req.params.id);
        if (job.posterId !== req.user!.uid && !isAdminUser(req)) throw new JobError(403, 'Only the person who posted it can see this');
        const snap = await db.collection('job_interests').where('jobId', '==', req.params.id).limit(200).get();
        const rows = snap.docs.map(d => d.data()).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        const people = await getDisplayProfiles(rows.map(r => r.uid));
        res.json({
            people: rows.map(r => {
                const p: any = people.get(r.uid);
                return {
                    uid: r.uid, at: r.createdAt, name: p?.name || 'Vendor', avatar: p?.avatar || null,
                    username: p?.username || null, isVerified: Boolean(p?.isVerified), role: p?.role || null,
                };
            }),
        });
    } catch (e) { fail(res, e, 'load who responded'); }
});

export default router;
