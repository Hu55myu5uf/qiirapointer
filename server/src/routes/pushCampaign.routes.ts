import { Router, Request, Response } from 'express';
import { db } from '../config/firebase';
import { authenticateUser, requireAdmin, MASTER_ADMIN_UID, SUPPORT_UID } from '../utils/authMiddleware';
import { sendPushMany } from '../utils/pushNotifications';
import { writeLimiter } from '../utils/rateLimiter';

/**
 * Admin: promotional push campaigns ("send now"), paid by a vendor to Pointer or complimentary.
 *
 *   pushCampaigns/{id}  title, body, audience {kind, vendorId?, category?}, link {kind, id} | null,
 *                       vendorId, payment {method, amountNaira, reference}, counts, createdBy, sentAt
 *
 * Rules: people who turned off "Promotional notifications" (users.promoPushOptOut) never get one;
 * nobody gets more than one promotional push a day (users.lastPromoPushAt); people who blocked the
 * vendor are skipped; Pointer's own admin and Support accounts are skipped.
 */

const router = Router();
router.use(authenticateUser, requireAdmin);

class CampaignError extends Error {
    constructor(public status: number, message: string) { super(message); }
}
const need = (ok: unknown, message: string, status = 400) => { if (!ok) throw new CampaignError(status, message); };
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isToken = (t: unknown) => typeof t === 'string' && /^Expo(nent)?PushToken\[[^\]]+\]$/.test(t);
const DAY = 24 * 60 * 60 * 1000;
const MAX_AUDIENCE = 20000;
export const AUDIENCES = ['all', 'clients', 'vendors', 'saved_store', 'saved_category'] as const;

function fail(res: Response, e: any, what: string) {
    if (e instanceof CampaignError) return res.status(e.status).json({ error: e.message });
    console.error(`${what} error:`, e);
    return res.status(500).json({ error: `Failed to ${what.toLowerCase()}` });
}

function readAudience(a: any) {
    const kind = String(a?.kind || '');
    need((AUDIENCES as readonly string[]).includes(kind), 'Choose who should get it');
    const vendorId = str(a?.vendorId, 200);
    const category = str(a?.category, 100);
    if (kind === 'saved_store') need(vendorId, 'Choose the store');
    if (kind === 'saved_category') need(category, 'Choose the category');
    return { kind, ...(vendorId && kind === 'saved_store' ? { vendorId } : {}), ...(category && kind === 'saved_category' ? { category } : {}) };
}

/** The users a campaign would reach, and why others are left out. */
async function resolveAudience(audience: any, blockedBy?: string) {
    let uids: string[] | null = null; // null = everyone
    if (audience.kind === 'saved_store') {
        const favs = await db.collection('favorites').where('vendorId', '==', audience.vendorId).get();
        uids = [...new Set(favs.docs.map(d => d.data().clientId as string))];
    } else if (audience.kind === 'saved_category') {
        const vendors = await db.collection('vendors').get();
        const want = audience.category.toLowerCase();
        const inCategory = new Set(vendors.docs.filter(d => String(d.data().category || '').split(' - ')[0].trim().toLowerCase() === want).map(d => d.id));
        const favs = await db.collection('favorites').get();
        uids = [...new Set(favs.docs.filter(d => inCategory.has(d.data().vendorId)).map(d => d.data().clientId as string))];
    }

    const docs = uids === null
        ? (await db.collection('users').limit(MAX_AUDIENCE).get()).docs
        : (await Promise.all(uids.slice(0, MAX_AUDIENCE).map(id => db.collection('users').doc(id).get()))).filter(d => d.exists);

    const now = Date.now();
    const out = { reach: [] as Array<{ uid: string; token: string }>, optedOut: 0, alreadyToday: 0, noPhone: 0, total: 0 };
    for (const d of docs) {
        const u: any = d.data();
        if (d.id === MASTER_ADMIN_UID || d.id === SUPPORT_UID || u.role === 'admin' || u.isSuspended) continue;
        if (audience.kind === 'clients' && u.role === 'vendor') continue;
        if (audience.kind === 'vendors' && u.role !== 'vendor') continue;
        if (blockedBy && Array.isArray(u.blockedUserIds) && u.blockedUserIds.includes(blockedBy)) continue;
        out.total++;
        if (u.promoPushOptOut === true) { out.optedOut++; continue; }
        if (u.lastPromoPushAt && now - Date.parse(u.lastPromoPushAt) < DAY) { out.alreadyToday++; continue; }
        if (!isToken(u.pushToken)) { out.noPhone++; continue; }
        out.reach.push({ uid: d.id, token: u.pushToken });
    }
    return out;
}

async function readLink(link: any) {
    if (!link || !link.kind || link.kind === 'none') return null;
    const kind = String(link.kind), id = str(link.id, 200);
    const coll = kind === 'vendor' ? 'vendors' : kind === 'event' ? 'events' : null;
    need(coll && id, 'The link must open a store or an event');
    need((await db.collection(coll!).doc(id).get()).exists, 'The link points to something that no longer exists', 404);
    return { kind, id };
}

const summary = (r: Awaited<ReturnType<typeof resolveAudience>>) => ({
    reach: r.reach.length, total: r.total, optedOut: r.optedOut, alreadyToday: r.alreadyToday, noPhone: r.noPhone,
});

/** @route GET /api/promotions/admin/push — past campaigns, newest first */
router.get('/', async (_req: Request, res: Response) => {
    try {
        const snap = await db.collection('pushCampaigns').orderBy('createdAt', 'desc').limit(100).get();
        res.json({ campaigns: snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })), audiences: AUDIENCES });
    } catch (e) { fail(res, e, 'Load campaigns'); }
});

/** @route POST /api/promotions/admin/push/preview { audience, vendorId? } — how many it would reach */
router.post('/preview', async (req: Request, res: Response) => {
    try {
        const audience = readAudience(req.body?.audience);
        res.json(summary(await resolveAudience(audience, str(req.body?.vendorId, 200) || undefined)));
    } catch (e) { fail(res, e, 'Preview campaign'); }
});

/**
 * @route POST /api/promotions/admin/push
 * @body  title, body, audience, link?, vendorId?, payment { method: bank_transfer | complimentary, amountNaira?, reference? }
 *        Sends now. Only confirm a payment once the money is in Pointer's account.
 */
router.post('/', writeLimiter, async (req: Request, res: Response) => {
    try {
        const b = req.body || {};
        const title = str(b.title, 60), body = str(b.body, 180);
        need(title.length >= 3, 'Write a short title');
        need(body.length >= 5, 'Write the message');
        const audience = readAudience(b.audience);
        const link = await readLink(b.link);
        const vendorId = str(b.vendorId, 200) || (link?.kind === 'vendor' ? link.id : '') || null;
        const method = String(b.payment?.method || '');
        need(['bank_transfer', 'complimentary'].includes(method), 'Choose how it was paid');
        const amountNaira = method === 'complimentary' ? 0 : Math.round(Number(b.payment?.amountNaira));
        if (method === 'bank_transfer') {
            need(Number.isFinite(amountNaira) && amountNaira > 0, 'Enter the amount received');
            need(str(b.payment?.reference, 100), 'Enter the transfer reference or sender name');
        }

        const target = await resolveAudience(audience, vendorId || undefined);
        need(target.reach.length > 0, 'Nobody in this audience can receive it right now');

        const now = new Date().toISOString();
        const ref = db.collection('pushCampaigns').doc();
        const data = { type: 'promotion', campaignId: ref.id, ...(link ? { linkKind: link.kind, linkId: link.id } : {}) };
        const accepted = await sendPushMany(target.reach.map(r => ({ uid: r.uid, token: r.token, title, body, data, channelId: 'default' })));

        // Mark who got one today (in chunks: Firestore batches hold 500 writes)
        for (let i = 0; i < target.reach.length; i += 400) {
            const batch = db.batch();
            for (const r of target.reach.slice(i, i + 400)) batch.update(db.collection('users').doc(r.uid), { lastPromoPushAt: now });
            await batch.commit();
        }

        const record = {
            title, body, audience, link, vendorId,
            payment: { method, amountNaira, reference: str(b.payment?.reference, 100) || null },
            counts: { ...summary(target), sent: accepted },
            createdBy: req.user!.uid, createdAt: now, sentAt: now,
        };
        await ref.set(record);
        res.status(201).json({ campaign: { id: ref.id, ...record } });
    } catch (e) { fail(res, e, 'Send campaign'); }
});

export default router;
