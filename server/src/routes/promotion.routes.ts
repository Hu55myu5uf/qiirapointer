import { Router, Request, Response } from 'express';
import { db, FieldValue } from '../config/firebase';
import { authenticateUser, requireAdmin, optionalAuthenticateUser } from '../utils/authMiddleware';
import { presentPost, isDisplayable } from './post.routes';
import pushCampaignRoutes from './pushCampaign.routes';
import { getApprovedVendors } from '../utils/vendors';
import { UploadError } from '../utils/fileStorage';
import { usableImage, getDisplayProfiles, getDisplayProfile } from '../utils/profiles';
import { isListed } from '../utils/vendors';
import { writeLimiter, rateLimiter } from '../utils/rateLimiter';
import {
    PLACEMENTS, Placement, PROMOTION_TYPES, PromotionType, SUGGESTED_PRICES, PAYMENT_METHODS, MAX_DAYS,
    promotionState, promotionsEnabled, slotConflicts, withLog, invalidatePromotions, livePromotions, publicPromotion, isLivePromotionId,
} from '../utils/promotions';

const router = Router();

class PromoError extends Error {
    constructor(public status: number, message: string) { super(message); }
}
const need = (ok: unknown, message: string, status = 400) => { if (!ok) throw new PromoError(status, message); };
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const ms = (iso: unknown) => (typeof iso === 'string' ? Date.parse(iso) : NaN);
const DAY = 24 * 60 * 60 * 1000;

function fail(res: Response, e: any, what: string) {
    if (e instanceof PromoError || e instanceof UploadError) return res.status(e.status).json({ error: e.message });
    console.error(`${what} error:`, e);
    return res.status(500).json({ error: `Failed to ${what.toLowerCase()}` });
}

function isPlacement(v: unknown): v is Placement {
    return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PLACEMENTS, v);
}

/** Check the dates: valid, end after start, not over a year, and not already over. */
function checkDates(startAt: unknown, endAt: unknown) {
    const s = ms(startAt), e = ms(endAt);
    need(Number.isFinite(s) && Number.isFinite(e), 'Choose a start and end date');
    need(e > s, 'The end date must be after the start date');
    need(e - s <= MAX_DAYS * DAY, `A promotion can run for at most ${MAX_DAYS} days`);
    need(e > Date.now(), 'The end date has already passed');
    return { startAt: new Date(s).toISOString(), endAt: new Date(e).toISOString() };
}

/** Check that the promoted item exists and suits the placement; returns who it belongs to. */
async function checkTarget(type: PromotionType, placement: Placement, targetId: string): Promise<{ vendorId: string | null }> {
    if (type === 'banner') return { vendorId: null };
    need(targetId, 'Choose what to promote');
    if (type === 'post' || type === 'showcase') {
        const doc = await db.collection('posts').doc(targetId).get();
        need(doc.exists, 'That post no longer exists', 404);
        const p = doc.data() as any;
        const isVideo = p.type === 'reel' || p.type === 'showcase';
        need(p.type !== 'community' && p.type !== 'repost' && p.authorType !== 'client', 'Only business posts can be promoted');
        need(type === 'showcase' ? isVideo : true, 'Only Showcase videos can be promoted in Showcase');
        return { vendorId: p.vendorId || p.authorId || null };
    }
    if (type === 'vendor') {
        const doc = await db.collection('vendors').doc(targetId).get();
        need(doc.exists && isListed(doc.data()), 'That store is not listed', 404);
        return { vendorId: targetId };
    }
    // event
    const doc = await db.collection('events').doc(targetId).get();
    need(doc.exists, 'That event no longer exists', 404);
    const e = doc.data() as any;
    need(e.status === 'approved', 'Only approved events can be featured');
    return { vendorId: e.organiserId || null };
}

/** A banner's link: to a store, post or event, or nowhere. */
async function checkLink(link: any) {
    if (!link || link.kind === 'none' || !link.kind) return null;
    const kind = String(link.kind), id = str(link.id, 200);
    const coll = kind === 'vendor' ? 'vendors' : kind === 'post' ? 'posts' : kind === 'event' ? 'events' : null;
    need(coll && id, 'The banner link must point to a store, post or event');
    const doc = await db.collection(coll!).doc(id).get();
    need(doc.exists, 'The banner link points to something that no longer exists', 404);
    return { kind, id };
}

async function ensureSlot(p: any) {
    const c = await slotConflicts(p);
    need(!c.full, `All ${c.limit} places for "${PLACEMENTS[p.placement as Placement].label}"${p.category ? ` in ${p.category}` : ''} are taken for some of those dates. Choose other dates.`, 409);
}

async function load(id: string) {
    const ref = db.collection('promotions').doc(String(id));
    const doc = await ref.get();
    need(doc.exists, 'Promotion not found', 404);
    return { ref, p: { id: doc.id, ...(doc.data() as any) } };
}

/** Admin view: the stored record plus its state and a short description of what is promoted. */
async function present(list: any[]) {
    const ids = (coll: string, pick: (p: any) => string | null) =>
        [...new Set(list.map(pick).filter(Boolean) as string[])].map(id => db.collection(coll).doc(id));
    const fetchAll = async (refs: any[]) => new Map((await Promise.all(refs.map(r => r.get()))).filter(d => d.exists).map(d => [d.id, d.data()]));
    const [posts, events] = await Promise.all([
        fetchAll(ids('posts', p => (p.type === 'post' || p.type === 'showcase') ? p.targetId : null)),
        fetchAll(ids('events', p => p.type === 'event' ? p.targetId : null)),
    ]);
    const people = await getDisplayProfiles([...new Set(list.map(p => p.vendorId).filter(Boolean))]);
    return list.map(p => {
        const post: any = posts.get(p.targetId);
        const event: any = events.get(p.targetId);
        const who = p.vendorId ? people.get(p.vendorId) : null;
        const target = p.type === 'banner' ? { title: p.title, image: p.imageUrl || null }
            : p.type === 'event' ? (event ? { title: event.title, image: usableImage(event.bannerUrl) || null } : null)
            : p.type === 'vendor' ? (who ? { title: who.name, image: who.avatar || null } : null)
            : post ? { title: String(post.caption || '').slice(0, 120), image: usableImage(post.thumbnailUrl) || usableImage((post.mediaUrls || [])[0]) || usableImage(post.mediaUrl) || null } : null;
        return {
            ...p,
            state: promotionState(p),
            placementLabel: PLACEMENTS[p.placement as Placement]?.label || p.placement,
            vendorName: who?.name || null,
            target,              // null: the promoted item was deleted
        };
    });
}

// ------------------------------------------------------------------ public

/**
 * Attach what the app needs to draw each promotion (the post, store or event), dropping any whose
 * item is gone or hidden from this viewer (deleted, unlisted, suspended, blocked).
 */
async function withItems(list: any[], viewerId?: string) {
    if (!list.length) return [];
    const blocked = new Set(viewerId ? (await getDisplayProfile(viewerId)).blockedUserIds : []);
    const postIds = list.filter(p => p.type === 'post' || p.type === 'showcase').map(p => p.targetId);
    const eventIds = list.filter(p => p.type === 'event').map(p => p.targetId);
    const [postDocs, eventDocs, vendors] = await Promise.all([
        Promise.all(postIds.map(id => db.collection('posts').doc(id).get())),
        Promise.all(eventIds.map(id => db.collection('events').doc(id).get())),
        list.some(p => p.type === 'vendor') ? getApprovedVendors() : Promise.resolve([] as any[]),
    ]);
    const posts = new Map(postDocs.filter(d => d.exists).map(d => [d.id, { id: d.id, ...(d.data() as any) }]));
    const events = new Map(eventDocs.filter(d => d.exists).map(d => [d.id, { id: d.id, ...(d.data() as any) }]));
    const people = await getDisplayProfiles([...posts.values()].map((p: any) => p.authorId || p.vendorId));

    const out: any[] = [];
    for (const promo of list) {
        if (promo.vendorId && blocked.has(promo.vendorId)) continue;
        let item: any = null;
        if (promo.type === 'post' || promo.type === 'showcase') {
            const p: any = posts.get(promo.targetId);
            if (p && isDisplayable(p) && !blocked.has(p.authorId) && !blocked.has(p.vendorId)) item = presentPost(p, viewerId, people);
        } else if (promo.type === 'vendor') {
            item = vendors.find((v: any) => v.id === promo.targetId) || null;
        } else if (promo.type === 'event') {
            const e: any = events.get(promo.targetId);
            if (e && e.status === 'approved' && Date.parse(e.endAt) > Date.now()) {
                item = { id: e.id, title: e.title, bannerUrl: usableImage(e.bannerUrl) || null, startAt: e.startAt, endAt: e.endAt, category: e.category };
            }
        } else {
            item = { title: promo.title, imageUrl: promo.imageUrl };
        }
        if (item) out.push({ ...publicPromotion(promo), item });
    }
    return out;
}

/**
 * @route   GET /api/promotions/live?placement=&category=
 * @desc    Live promotions for one place in the app, each with the item to show. Always empty
 *          while switched off.
 */
router.get('/live', optionalAuthenticateUser, async (req: Request, res: Response) => {
    try {
        const placement = req.query.placement;
        if (!isPlacement(placement)) return res.status(400).json({ error: 'Unknown placement' });
        const category = str(req.query.category, 100) || undefined;
        const items = await withItems(await livePromotions(placement, category), req.user?.uid);
        res.json({ promotions: items, enabled: promotionsEnabled() });
    } catch (e) { fail(res, e, 'Load promotions'); }
});

const trackLimiter = rateLimiter(60 * 1000, 30, 'Too many requests.');
const MAX_TRACKED = 30;

/**
 * @route   POST /api/promotions/track { seen: [ids], taps: [ids] }
 * @desc    The app reports which promotions were shown and tapped (each once per app session), for
 *          the vendor's report. Only live promotions are counted; anything else is ignored.
 */
router.post('/track', trackLimiter, async (req: Request, res: Response) => {
    try {
        const ids = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).filter(x => typeof x === 'string' && x.length <= 64))].slice(0, MAX_TRACKED) as string[];
        const seen = ids(req.body?.seen), taps = ids(req.body?.taps);
        const day = new Date().toISOString().slice(0, 10);
        const counts = new Map<string, { seen: number; taps: number }>();
        for (const id of seen) counts.set(id, { seen: 1, taps: 0 });
        for (const id of taps) counts.set(id, { seen: counts.get(id)?.seen || 0, taps: 1 });

        const batch = db.batch();
        let writes = 0;
        for (const [id, c] of counts) {
            if (!(await isLivePromotionId(id))) continue;
            const update: Record<string, any> = {};
            if (c.seen) { update.impressions = FieldValue.increment(1); update[`daily.${day}.seen`] = FieldValue.increment(1); }
            if (c.taps) { update.taps = FieldValue.increment(1); update[`daily.${day}.taps`] = FieldValue.increment(1); }
            batch.update(db.collection('promotions').doc(id), update);
            writes++;
        }
        if (writes) await batch.commit();
        res.json({ counted: writes });
    } catch (e) { fail(res, e, 'Record promotion views'); }
});

// ------------------------------------------------------------------ admin

const admin = Router();
admin.use(authenticateUser, requireAdmin);

/** @route GET /api/promotions/admin/meta — placements, limits, suggested prices, on/off */
admin.get('/meta', (_req: Request, res: Response) => {
    res.json({
        enabled: promotionsEnabled(),
        types: PROMOTION_TYPES,
        placements: Object.entries(PLACEMENTS).map(([key, v]) => ({ key, ...v, prices: SUGGESTED_PRICES[key as Placement] })),
        paymentMethods: PAYMENT_METHODS,
        maxDays: MAX_DAYS,
    });
});

/**
 * @route GET /api/promotions/admin?state=live|scheduled|awaiting_payment|paused|ended|cancelled|all
 */
admin.get('/', async (req: Request, res: Response) => {
    try {
        const wanted = str(req.query.state, 30) || 'all';
        const snap = await db.collection('promotions').orderBy('createdAt', 'desc').limit(500).get();
        let list = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
        if (wanted !== 'all') list = list.filter(p => promotionState(p) === wanted);
        res.json({ promotions: await present(list) });
    } catch (e) { fail(res, e, 'Load promotions'); }
});

/** @route GET /api/promotions/admin/:id */
admin.get('/:id', async (req: Request, res: Response) => {
    try {
        const { p } = await load(String(req.params.id));
        res.json({ promotion: (await present([p]))[0] });
    } catch (e) { fail(res, e, 'Load promotion'); }
});

/**
 * @route POST /api/promotions/admin
 * @body  type, placement, targetId?, category?, title?, imageUrl?, link?, startAt, endAt, price?, notes?
 *        Starts as "awaiting payment"; it shows only after the payment is confirmed.
 */
admin.post('/', writeLimiter, async (req: Request, res: Response) => {
    try {
        const b = req.body || {};
        const type = b.type as PromotionType;
        need(PROMOTION_TYPES.includes(type), 'Choose what kind of promotion this is');
        need(isPlacement(b.placement), 'Choose where it should appear');
        const placement = b.placement as Placement;
        need((PLACEMENTS[placement].types as readonly string[]).includes(type), 'That placement does not suit this kind of promotion');
        const dates = checkDates(b.startAt, b.endAt);
        const targetId = str(b.targetId, 200);
        const { vendorId } = await checkTarget(type, placement, targetId);
        const category = PLACEMENTS[placement].perCategory ? (str(b.category, 100) || null) : null;
        if (placement === 'category_banner') need(category, 'Choose the category for this banner');
        const title = str(b.title, 80);
        let imageUrl: string | null = null, link: any = null;
        if (type === 'banner') {
            imageUrl = usableImage(b.imageUrl) || null;
            need(imageUrl, 'Upload the banner picture');
            need(title, 'Give the banner a short title');
            link = await checkLink(b.link);
        }
        const price = Math.max(0, Math.round(Number(b.price) || 0));
        const now = new Date().toISOString();
        const by = req.user!.uid;
        const record = {
            type, placement, targetId: type === 'banner' ? null : targetId,
            vendorId: vendorId || (str(b.vendorId, 200) || null),
            category, title, imageUrl, link, ...dates,
            status: 'awaiting_payment', payment: null, price,
            notes: str(b.notes, 1000),
            impressions: 0, taps: 0,
            createdBy: by, createdAt: now, updatedAt: now,
            log: withLog(null, by, 'created'),
        };
        const ref = await db.collection('promotions').add(record);
        invalidatePromotions();
        res.status(201).json({ promotion: (await present([{ id: ref.id, ...record }]))[0] });
    } catch (e) { fail(res, e, 'Create promotion'); }
});

/**
 * @route PUT /api/promotions/admin/:id — change dates, title, picture, link, price or notes.
 *        Not the type, placement or promoted item (cancel and create a new one instead).
 */
admin.put('/:id', writeLimiter, async (req: Request, res: Response) => {
    try {
        const { ref, p } = await load(String(req.params.id));
        const state = promotionState(p);
        need(state !== 'cancelled' && state !== 'ended', 'This promotion has finished and can no longer be changed');
        const b = req.body || {};
        const update: any = {};
        if (b.startAt !== undefined || b.endAt !== undefined) {
            Object.assign(update, checkDates(b.startAt ?? p.startAt, b.endAt ?? p.endAt));
            if (p.status === 'approved') await ensureSlot({ ...p, ...update });
        }
        if (b.title !== undefined) { update.title = str(b.title, 80); if (p.type === 'banner') need(update.title, 'Give the banner a short title'); }
        if (b.imageUrl !== undefined && p.type === 'banner') { update.imageUrl = usableImage(b.imageUrl) || null; need(update.imageUrl, 'Upload the banner picture'); }
        if (b.link !== undefined && p.type === 'banner') update.link = await checkLink(b.link);
        if (b.price !== undefined) update.price = Math.max(0, Math.round(Number(b.price) || 0));
        if (b.notes !== undefined) update.notes = str(b.notes, 1000);
        need(Object.keys(update).length, 'Nothing to change');
        const by = req.user!.uid;
        await ref.update({ ...update, updatedAt: new Date().toISOString(), log: withLog(p, by, 'edited', Object.keys(update).join(', ')) });
        invalidatePromotions();
        const { p: fresh } = await load(p.id);
        res.json({ promotion: (await present([fresh]))[0] });
    } catch (e) { fail(res, e, 'Update promotion'); }
});

/**
 * @route POST /api/promotions/admin/:id/confirm-payment
 * @body  method: bank_transfer | complimentary, amountNaira?, reference?
 *        Records the payment and approves it: it shows from its start date until its end date.
 */
admin.post('/:id/confirm-payment', writeLimiter, async (req: Request, res: Response) => {
    try {
        const { ref, p } = await load(String(req.params.id));
        need(promotionState(p) === 'awaiting_payment', 'This promotion is not waiting for payment');
        const method = String(req.body?.method || '');
        need((PAYMENT_METHODS as readonly string[]).includes(method), 'Choose how it was paid');
        const amountNaira = method === 'complimentary' ? 0 : Math.round(Number(req.body?.amountNaira));
        if (method === 'bank_transfer') {
            need(Number.isFinite(amountNaira) && amountNaira > 0, 'Enter the amount received');
            need(str(req.body?.reference, 100), 'Enter the transfer reference or sender name');
        }
        await checkTarget(p.type, p.placement, p.targetId || ''); // still exists and still suits the placement
        await ensureSlot(p);
        const by = req.user!.uid, now = new Date().toISOString();
        await ref.update({
            status: 'approved',
            payment: { method, amountNaira, reference: str(req.body?.reference, 100) || null, confirmedAt: now, confirmedBy: by },
            updatedAt: now,
            log: withLog(p, by, 'payment confirmed', method === 'complimentary' ? 'complimentary' : `₦${amountNaira.toLocaleString('en-NG')}`),
        });
        invalidatePromotions();
        const { p: fresh } = await load(p.id);
        res.json({ promotion: (await present([fresh]))[0] });
    } catch (e) { fail(res, e, 'Confirm payment'); }
});

/** @route POST /api/promotions/admin/:id/pause */
admin.post('/:id/pause', writeLimiter, async (req: Request, res: Response) => {
    try {
        const { ref, p } = await load(String(req.params.id));
        need(['live', 'scheduled'].includes(promotionState(p)), 'Only a live or scheduled promotion can be paused');
        await ref.update({ status: 'paused', updatedAt: new Date().toISOString(), log: withLog(p, req.user!.uid, 'paused', str(req.body?.note, 300)) });
        invalidatePromotions();
        res.json({ message: 'Paused' });
    } catch (e) { fail(res, e, 'Pause promotion'); }
});

/** @route POST /api/promotions/admin/:id/resume — the place must still be free */
admin.post('/:id/resume', writeLimiter, async (req: Request, res: Response) => {
    try {
        const { ref, p } = await load(String(req.params.id));
        need(promotionState(p) === 'paused', 'This promotion is not paused');
        await ensureSlot(p);
        await ref.update({ status: 'approved', updatedAt: new Date().toISOString(), log: withLog(p, req.user!.uid, 'resumed') });
        invalidatePromotions();
        res.json({ message: 'Resumed' });
    } catch (e) { fail(res, e, 'Resume promotion'); }
});

/** @route POST /api/promotions/admin/:id/end — stop it now */
admin.post('/:id/end', writeLimiter, async (req: Request, res: Response) => {
    try {
        const { ref, p } = await load(String(req.params.id));
        need(['live', 'scheduled', 'paused'].includes(promotionState(p)), 'Only a running, scheduled or paused promotion can be ended');
        const now = new Date().toISOString();
        await ref.update({
            endAt: now, ...(p.status === 'paused' ? { status: 'approved' } : {}),
            updatedAt: now, log: withLog(p, req.user!.uid, 'ended early', str(req.body?.note, 300)),
        });
        invalidatePromotions();
        res.json({ message: 'Ended' });
    } catch (e) { fail(res, e, 'End promotion'); }
});

/** @route POST /api/promotions/admin/:id/cancel { reason } — before or instead of running */
admin.post('/:id/cancel', writeLimiter, async (req: Request, res: Response) => {
    try {
        const { ref, p } = await load(String(req.params.id));
        const state = promotionState(p);
        need(state !== 'cancelled' && state !== 'ended', 'This promotion has already finished');
        const reason = str(req.body?.reason, 300);
        need(reason, 'Give a reason');
        await ref.update({ status: 'cancelled', cancelReason: reason, updatedAt: new Date().toISOString(), log: withLog(p, req.user!.uid, 'cancelled', reason) });
        invalidatePromotions();
        // A paid promotion that is cancelled needs a refund by the admin (outside the app)
        res.json({ message: 'Cancelled', refundDue: Boolean(p.payment && p.payment.amountNaira > 0) });
    } catch (e) { fail(res, e, 'Cancel promotion'); }
});

// Push campaigns first, so /admin/push is not read as a promotion id
router.use('/admin/push', pushCampaignRoutes);
router.use('/admin', admin);

export default router;
