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
    REQUEST_TYPES, RequestType, REQUEST_PLACEMENT, REQUEST_DAYS, promotionRequestsEnabled,
    REQUEST_MIN_DAYS, REQUEST_MAX_DAYS, isRequestDays, quotePrice, promotionPricesVisible,
} from '../utils/promotions';
import { createNotification } from '../utils/notifications';
import { notifyAdmins } from '../utils/adminAlerts';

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
    if (type === 'listing') {
        const doc = await db.collection('listings').doc(targetId).get();
        need(doc.exists, 'That home no longer exists', 404);
        const l = doc.data() as any;
        need(l.status === 'available' && Date.parse(l.expiresAt) > Date.now(), 'Only available homes can be featured');
        return { vendorId: l.ownerId || null };
    }
    if (type === 'community') {
        const doc = await db.collection('communities').doc(targetId).get();
        need(doc.exists, 'That community no longer exists', 404);
        const c = doc.data() as any;
        need(c.status === 'verified', 'Only verified communities can be featured. Verify it first.');
        return { vendorId: c.ownerId || null };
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
    const [posts, events, listings, communities] = await Promise.all([
        fetchAll(ids('posts', p => (p.type === 'post' || p.type === 'showcase') ? p.targetId : null)),
        fetchAll(ids('events', p => p.type === 'event' ? p.targetId : null)),
        fetchAll(ids('listings', p => p.type === 'listing' ? p.targetId : null)),
        fetchAll(ids('communities', p => p.type === 'community' ? p.targetId : null)),
    ]);
    const people = await getDisplayProfiles([...new Set(list.map(p => p.vendorId).filter(Boolean))]);
    return list.map(p => {
        const post: any = posts.get(p.targetId);
        const event: any = events.get(p.targetId);
        const who = p.vendorId ? people.get(p.vendorId) : null;
        const home: any = listings.get(p.targetId);
        const community: any = communities.get(p.targetId);
        const target = p.type === 'banner' ? { title: p.title, image: p.imageUrl || null }
            : p.type === 'event' ? (event ? { title: event.title, image: usableImage(event.bannerUrl) || null } : null)
            : p.type === 'listing' ? (home ? { title: home.title, image: usableImage((home.photos || [])[0]) || null } : null)
            : p.type === 'community' ? (community ? { title: community.name, image: usableImage(community.image) || null } : null)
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
    const homeIds = list.filter(p => p.type === 'listing').map(p => p.targetId);
    const communityIds = list.filter(p => p.type === 'community').map(p => p.targetId);
    const [postDocs, eventDocs, homeDocs, communityDocs, vendors] = await Promise.all([
        Promise.all(postIds.map(id => db.collection('posts').doc(id).get())),
        Promise.all(eventIds.map(id => db.collection('events').doc(id).get())),
        Promise.all(homeIds.map(id => db.collection('listings').doc(id).get())),
        Promise.all(communityIds.map(id => db.collection('communities').doc(id).get())),
        list.some(p => p.type === 'vendor') ? getApprovedVendors() : Promise.resolve([] as any[]),
    ]);
    const posts = new Map(postDocs.filter(d => d.exists).map(d => [d.id, { id: d.id, ...(d.data() as any) }]));
    const events = new Map(eventDocs.filter(d => d.exists).map(d => [d.id, { id: d.id, ...(d.data() as any) }]));
    const homes = new Map(homeDocs.filter(d => d.exists).map(d => [d.id, { id: d.id, ...(d.data() as any) }]));
    const communities = new Map(communityDocs.filter(d => d.exists).map(d => [d.id, { id: d.id, ...(d.data() as any) }]));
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
        } else if (promo.type === 'listing') {
            const l: any = homes.get(promo.targetId);
            if (l && l.status === 'available' && Date.parse(l.expiresAt) > Date.now() && !blocked.has(l.ownerId)) {
                item = {
                    id: l.id, title: l.title, photo: usableImage((l.photos || [])[0]) || null, price: l.price, pricePeriod: l.pricePeriod,
                    purpose: l.purpose, area: l.area || '', city: l.city || '', state: l.state || '', bedrooms: l.bedrooms ?? null,
                };
            }
        } else if (promo.type === 'community') {
            const c: any = communities.get(promo.targetId);
            if (c && c.status === 'verified' && !blocked.has(c.ownerId)) {
                item = { id: c.id, name: c.name, image: usableImage(c.image) || null, category: c.category, memberCount: Math.max(0, Number(c.memberCount) || 0) };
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


// ------------------------------------------------------------------ requests (vendors and organisers)

const REQUEST_COLLECTION: Record<RequestType, string> = {
    post: 'posts', showcase: 'posts', event: 'events', listing: 'listings', community: 'communities',
};
const isRequestType = (v: unknown): v is RequestType => typeof v === 'string' && (REQUEST_TYPES as readonly string[]).includes(v);
const requestRef = (type: RequestType, targetId: string) => db.collection('promotion_requests').doc(`${type}_${targetId}`);

/** Suggested price for a number of days, from the rate card. */
const suggestedPrice = (placement: Placement, days: number) => quotePrice(placement, days);

/** The item a request is for: it must exist, belong to the person asking and suit the promotion. */
async function checkRequestTarget(type: RequestType, targetId: string, uid: string) {
    need(/^[A-Za-z0-9_-]{1,128}$/.test(targetId), 'Choose what to promote');
    const doc = await db.collection(REQUEST_COLLECTION[type]).doc(targetId).get();
    need(doc.exists, 'That item no longer exists', 404);
    const d = doc.data() as any;
    const owner = type === 'post' || type === 'showcase' ? (d.vendorId || d.authorId)
        : type === 'event' ? d.organiserId : d.ownerId;
    need(owner && owner === uid, 'You can only ask to promote your own posts and pages', 403);
    if (type === 'post' || type === 'showcase') {
        need(d.type !== 'community' && d.type !== 'repost' && d.authorType !== 'client', 'Only business posts can be promoted');
        if (type === 'showcase') need(d.type === 'reel' || d.type === 'showcase', 'Only Showcase videos can be promoted in Showcase');
    }
    if (type === 'event') need(d.status !== 'rejected' && d.status !== 'cancelled', 'This event cannot be promoted');
    if (type === 'listing') need(d.status !== 'taken' && !(Date.parse(d.expiresAt) <= Date.now()), 'This home is no longer available');
    if (type === 'community') need(d.status !== 'rejected', 'This community cannot be promoted');
}

/**
 * @route   GET /api/promotions/requests/options
 * @desc    Whether vendors can ask for promotions from the app (switched off for now), the lengths
 *          on offer and the rate card for each kind of item.
 */
router.get('/requests/options', (_req: Request, res: Response) => {
    const enabled = promotionRequestsEnabled();
    res.json({
        enabled,
        days: enabled ? REQUEST_DAYS : [],
        prices: enabled ? Object.fromEntries(REQUEST_TYPES.map(t => [t, SUGGESTED_PRICES[REQUEST_PLACEMENT[t]]])) : {},
        // Any whole number of days in this range can be asked for ("Custom")
        customDays: enabled ? { min: REQUEST_MIN_DAYS, max: REQUEST_MAX_DAYS } : null,
        // The app shows the cost per day only while this is on (PROMOTION_PRICES_VISIBLE=yes)
        pricesVisible: enabled && promotionPricesVisible(),
    });
});

/**
 * @route   POST /api/promotions/requests { type, targetId, days, note? }
 * @desc    Ask Pointer to promote one of your own items. An admin accepts (and arranges payment
 *          outside the app) or declines. Refused while requests are switched off.
 */
router.post('/requests', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        need(promotionRequestsEnabled(), 'Promotion requests are not open yet', 403);
        const b = req.body || {};
        need(isRequestType(b.type), 'Choose what to promote');
        const type = b.type as RequestType;
        const days = Number(b.days);
        need(isRequestDays(days), `Choose how long to promote it for (${REQUEST_MIN_DAYS} to ${REQUEST_MAX_DAYS} days)`);
        const targetId = str(b.targetId, 128);
        const uid = req.user!.uid;
        await checkRequestTarget(type, targetId, uid);

        const ref = requestRef(type, targetId);
        const old = await ref.get();
        need(!old.exists || old.data()?.status === 'declined', 'You have already asked to promote this', 409);
        const now = new Date().toISOString();
        const record = {
            type, targetId, vendorId: uid, placement: REQUEST_PLACEMENT[type], days,
            note: str(b.note, 300), status: 'pending', createdAt: now, updatedAt: now,
        };
        await ref.set(record);
        const KIND: Record<RequestType, string> = { post: 'post', showcase: 'Showcase video', event: 'event', listing: 'home', community: 'community' };
        const who = (await getDisplayProfile(uid)).name || 'A vendor';
        notifyAdmins({
            title: 'New promotion request',
            body: `${who} asked to promote a ${KIND[type]} for ${days} days.`,
            screen: 'AdminPromotions', tab: 'requests',
        }, `promotion_request_${ref.id}_${now}`);
        res.status(201).json({ request: { id: ref.id, ...record } });
    } catch (e) { fail(res, e, 'Request promotion'); }
});

// ------------------------------------------------------------------ a vendor's own promotions

/**
 * @route   GET /api/promotions/mine
 * @desc    Your pending requests and your promotions that have not finished, for the status on
 *          your posts and pages. Dates and state only: no prices or payment details.
 */
router.get('/mine', authenticateUser, async (req: Request, res: Response) => {
    try {
        const uid = req.user!.uid;
        const [reqSnap, promoSnap] = await Promise.all([
            db.collection('promotion_requests').where('vendorId', '==', uid).get(),
            db.collection('promotions').where('vendorId', '==', uid).get(),
        ]);
        const requests = reqSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) })).filter(r => r.status === 'pending')
            .map(r => ({ kind: 'request', id: r.id, type: r.type, targetId: r.targetId, state: 'requested', days: r.days, createdAt: r.createdAt }));
        const promotions = promoSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
            .map(p => ({ p, state: promotionState(p) }))
            .filter(({ state }) => ['awaiting_payment', 'scheduled', 'live', 'paused'].includes(state))
            .map(({ p, state }) => ({ kind: 'promotion', id: p.id, type: p.type, targetId: p.targetId || null, placement: p.placement, state, startAt: p.startAt, endAt: p.endAt }));
        res.json({ items: [...promotions, ...requests] });
    } catch (e) { fail(res, e, 'Load your promotions'); }
});

/** @route DELETE /api/promotions/requests/:id — withdraw your own request before it is answered */
router.delete('/requests/:id', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const id = String(req.params.id);
        need(/^[A-Za-z0-9_-]{1,160}$/.test(id), 'Request not found', 404);
        const ref = db.collection('promotion_requests').doc(id);
        const doc = await ref.get();
        need(doc.exists && doc.data()?.vendorId === req.user!.uid, 'Request not found', 404);
        need(doc.data()?.status === 'pending', 'This request has already been answered', 409);
        await ref.delete();
        res.json({ message: 'Request withdrawn' });
    } catch (e) { fail(res, e, 'Withdraw request'); }
});

/**
 * @route   POST /api/promotions/mine/:id/stop
 * @desc    Stop your own promotion. Not paid yet: cancelled. Scheduled, running or paused: ends now.
 *          Admins are told (any refund is their decision, outside the app).
 */
router.post('/mine/:id/stop', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const id = String(req.params.id);
        need(/^[A-Za-z0-9_-]{1,160}$/.test(id), 'Promotion not found', 404);
        const ref = db.collection('promotions').doc(id);
        const doc = await ref.get();
        const uid = req.user!.uid;
        need(doc.exists && doc.data()?.vendorId === uid, 'Promotion not found', 404);
        const p = { id: doc.id, ...(doc.data() as any) };
        const state = promotionState(p);
        need(['awaiting_payment', 'scheduled', 'live', 'paused'].includes(state), 'This promotion has already finished', 409);
        const now = new Date().toISOString();
        if (state === 'awaiting_payment') {
            await ref.update({ status: 'cancelled', cancelReason: 'Cancelled by the vendor', updatedAt: now, log: withLog(p, uid, 'cancelled by the vendor') });
        } else {
            await ref.update({
                endAt: now, ...(p.status === 'paused' ? { status: 'approved' } : {}),
                updatedAt: now, log: withLog(p, uid, 'stopped by the vendor'),
            });
        }
        invalidatePromotions();
        const who = (await getDisplayProfile(uid)).name || 'A vendor';
        const paid = Boolean(p.payment && p.payment.amountNaira > 0);
        notifyAdmins({
            title: state === 'awaiting_payment' ? 'Promotion cancelled by vendor' : 'Promotion stopped by vendor',
            body: `${who} ${state === 'awaiting_payment' ? 'cancelled' : 'stopped'} their ${PLACEMENTS[p.placement as Placement]?.label || 'promotion'}.${paid && state !== 'awaiting_payment' ? ' It was paid: decide whether to refund.' : ''}`,
            screen: 'AdminPromotions',
        }, `promotion_stop_${p.id}`);
        res.json({ message: state === 'awaiting_payment' ? 'Promotion cancelled' : 'Promotion stopped' });
    } catch (e) { fail(res, e, 'Stop promotion'); }
});

// ------------------------------------------------------------------ admin

const admin = Router();
admin.use(authenticateUser, requireAdmin);

/** @route GET /api/promotions/admin/requests?status=pending|accepted|declined|all */
admin.get('/requests', async (req: Request, res: Response) => {
    try {
        const wanted = str(req.query.status, 20) || 'pending';
        const snap = await db.collection('promotion_requests').orderBy('createdAt', 'desc').limit(300).get();
        let list = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
        if (wanted !== 'all') list = list.filter(r => r.status === wanted);
        const shown = await present(list);
        res.json({
            requests: shown.map(r => ({ ...r, state: r.status, suggestedPrice: suggestedPrice(r.placement, r.days) })),
            enabled: promotionRequestsEnabled(),
        });
    } catch (e) { fail(res, e, 'Load requests'); }
});

async function loadRequest(id: string) {
    need(/^[A-Za-z0-9_-]{1,160}$/.test(id), 'Request not found', 404);
    const ref = db.collection('promotion_requests').doc(id);
    const doc = await ref.get();
    need(doc.exists, 'Request not found', 404);
    const r = { id: doc.id, ...(doc.data() as any) };
    need(r.status === 'pending', 'This request has already been answered', 409);
    return { ref, r };
}

/**
 * @route POST /api/promotions/admin/requests/:id/accept { startAt?, price?, notes? }
 *        Creates the promotion (awaiting payment) for the days asked; the admin then arranges
 *        payment outside the app and confirms it as usual.
 */
admin.post('/requests/:id/accept', writeLimiter, async (req: Request, res: Response) => {
    try {
        const { ref, r } = await loadRequest(String(req.params.id));
        const by = req.user!.uid;
        const s = Number.isFinite(ms(req.body?.startAt)) ? Math.max(ms(req.body.startAt), Date.now()) : Date.now();
        const promotion = await createPromotion({
            type: r.type, placement: r.placement, targetId: r.targetId,
            startAt: new Date(s).toISOString(), endAt: new Date(s + r.days * DAY).toISOString(),
            price: req.body?.price !== undefined ? req.body.price : suggestedPrice(r.placement, r.days),
            notes: str(req.body?.notes, 1000) || (r.note ? `Request note: ${r.note}` : ''),
        }, by, 'from a request');
        await ref.update({ status: 'accepted', promotionId: promotion.id, answeredBy: by, updatedAt: new Date().toISOString() });
        createNotification(r.vendorId, {
            type: 'system',
            title: 'Promotion request accepted',
            body: 'Pointer will contact you to finish setting it up.',
        }, `promotion_request_${r.id}`).catch(() => null);
        res.json({ promotion });
    } catch (e) { fail(res, e, 'Accept request'); }
});

/** @route POST /api/promotions/admin/requests/:id/decline { reason } */
admin.post('/requests/:id/decline', writeLimiter, async (req: Request, res: Response) => {
    try {
        const { ref, r } = await loadRequest(String(req.params.id));
        const reason = str(req.body?.reason, 300);
        need(reason, 'Give a reason');
        await ref.update({ status: 'declined', reason, answeredBy: req.user!.uid, updatedAt: new Date().toISOString() });
        createNotification(r.vendorId, {
            type: 'system',
            title: 'Promotion request declined',
            body: reason,
        }, `promotion_request_${r.id}`).catch(() => null);
        res.json({ message: 'Declined' });
    } catch (e) { fail(res, e, 'Decline request'); }
});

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
/** Create a promotion (awaiting payment) from an admin's choices; also used to accept a request. */
async function createPromotion(b: any, by: string, logNote?: string) {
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
    const record = {
        type, placement, targetId: type === 'banner' ? null : targetId,
        vendorId: vendorId || (str(b.vendorId, 200) || null),
        category, title, imageUrl, link, ...dates,
        status: 'awaiting_payment', payment: null, price,
        notes: str(b.notes, 1000),
        impressions: 0, taps: 0,
        createdBy: by, createdAt: now, updatedAt: now,
        log: withLog(null, by, 'created', logNote),
    };
    const ref = await db.collection('promotions').add(record);
    invalidatePromotions();
    return (await present([{ id: ref.id, ...record }]))[0];
}

admin.post('/', writeLimiter, async (req: Request, res: Response) => {
    try {
        res.status(201).json({ promotion: await createPromotion(req.body || {}, req.user!.uid) });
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
