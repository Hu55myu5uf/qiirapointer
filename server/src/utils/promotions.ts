import { db } from '../config/firebase';

/**
 * Promotions: paid (or complimentary) placements that Pointer sells to vendors and organisers.
 * Payments only ever go to Pointer (no user-to-user money).
 *
 * Stored in `promotions/{id}`:
 *   type        post | showcase | vendor | banner | event | listing (a home) | community
 *   placement   where it appears (see PLACEMENTS)
 *   targetId    the promoted post / vendor / event (null for banners)
 *   vendorId    who it is for (the paying vendor or organiser), if any
 *   category    for category banners / category-specific top-of-Explore
 *   title, imageUrl, link {kind, id}   banner content (title is also the admin's label)
 *   startAt, endAt (ISO)      it shows only between these
 *   status      awaiting_payment | approved | paused | cancelled
 *   payment     { method: bank_transfer | complimentary | paystack, amountNaira, reference, confirmedAt, confirmedBy }
 *   price       quoted amount in naira
 *   impressions, taps         counters (filled in by the app later)
 *   log         last 50 admin actions { at, by, action, note }
 *
 * Scheduled / live / ended are worked out from the dates every time they are read, so nothing
 * depends on a timer running (the server may be asleep on the free plan).
 */

export const PROMOTION_TYPES = ['post', 'showcase', 'vendor', 'banner', 'event', 'listing', 'community'] as const;
export type PromotionType = typeof PROMOTION_TYPES[number];

export const PLACEMENTS = {
    feed: { label: 'Sponsored post in the home feed', types: ['post'], limit: 5, perCategory: false },
    showcase: { label: 'Sponsored video in Showcase', types: ['showcase'], limit: 5, perCategory: false },
    explore_top: { label: 'Top of Explore and search', types: ['vendor'], limit: 3, perCategory: true },
    featured_vendors: { label: 'Featured vendors section', types: ['vendor'], limit: 8, perCategory: false },
    home_banner: { label: 'Home banner', types: ['banner'], limit: 3, perCategory: false },
    category_banner: { label: 'Category banner', types: ['banner'], limit: 3, perCategory: true },
    events_featured: { label: 'Featured events', types: ['event'], limit: 6, perCategory: false },
    listings_featured: { label: 'Featured homes', types: ['listing'], limit: 6, perCategory: false },
    communities_featured: { label: 'Featured communities', types: ['community'], limit: 6, perCategory: false },
} as const;
export type Placement = keyof typeof PLACEMENTS;

/**
 * Suggested prices (naira) from the rate card, for 7 and 30 days. The admin can change the amount
 * on each promotion. Featured events use the sponsored-listing price until a price is decided.
 */
export const SUGGESTED_PRICES: Record<Placement, { days7: number; days30: number }> = {
    feed: { days7: 2500, days30: 7000 },
    showcase: { days7: 2500, days30: 7000 },
    explore_top: { days7: 3000, days30: 8000 },
    featured_vendors: { days7: 3000, days30: 8000 },
    home_banner: { days7: 5000, days30: 15000 },
    category_banner: { days7: 3500, days30: 10000 },
    events_featured: { days7: 3000, days30: 8000 },
    listings_featured: { days7: 3000, days30: 8000 },
    communities_featured: { days7: 3000, days30: 8000 },
};

/**
 * Requests: a vendor or organiser asks Pointer to promote something they just posted. Switched
 * off (PROMOTION_REQUESTS_ENABLED=yes switches it on): selling promotions inside the app needs
 * Google Play's billing or its external-payments programme first. Admins can always promote
 * anything themselves.
 *
 * Stored in `promotion_requests/{type}_{targetId}`: type, targetId, vendorId, placement, days,
 * note, status pending|accepted|declined, promotionId (when accepted), reason (when declined).
 */
export const REQUEST_TYPES = ['post', 'showcase', 'event', 'listing', 'community'] as const;
export type RequestType = typeof REQUEST_TYPES[number];
export const REQUEST_PLACEMENT: Record<RequestType, Placement> = {
    post: 'feed', showcase: 'showcase', event: 'events_featured', listing: 'listings_featured', community: 'communities_featured',
};
export const REQUEST_DAYS = [7, 30] as const;
/** Besides 7 and 30 days, a vendor can ask for any whole number of days in this range. */
export const REQUEST_MIN_DAYS = 1;
export const REQUEST_MAX_DAYS = 60;
export const isRequestDays = (d: unknown): d is number =>
    typeof d === 'number' && Number.isInteger(d) && d >= REQUEST_MIN_DAYS && d <= REQUEST_MAX_DAYS;

/**
 * Price for any length, from the 7- and 30-day rate card: up to 7 days at the 7-day daily rate,
 * between 7 and 30 days sliding from the 7-day price to the 30-day price, beyond 30 at the
 * 30-day daily rate. So the price per day only goes down as the promotion gets longer, and
 * 7 and 30 days cost exactly the package price. Rounded to the nearest ₦50.
 */
export function quotePrice(placement: Placement, days: number): number {
    const p = SUGGESTED_PRICES[placement];
    const d = Math.max(1, Math.round(days));
    let price: number;
    if (d <= 7) price = (p.days7 / 7) * d;
    else if (d < 30) price = p.days7 + ((d - 7) * (p.days30 - p.days7)) / 23;
    else price = (p.days30 / 30) * d;
    return Math.round(price / 50) * 50;
}

/**
 * Whether the app may show the cost per day next to the custom length. Off unless
 * PROMOTION_PRICES_VISIBLE=yes: Google Play's payments policy objects to prices for things
 * paid outside the app, so switch it off before the Play review.
 */
export const promotionPricesVisible = () => (process.env.PROMOTION_PRICES_VISIBLE || '').trim().toLowerCase() === 'yes';
export const promotionRequestsEnabled = () => (process.env.PROMOTION_REQUESTS_ENABLED || '').trim().toLowerCase() === 'yes';

export const PAYMENT_METHODS = ['bank_transfer', 'complimentary'] as const; // paystack is recorded by the server itself
export const STORED_STATUSES = ['awaiting_payment', 'approved', 'paused', 'cancelled'] as const;
export type PromotionState = 'awaiting_payment' | 'scheduled' | 'live' | 'paused' | 'ended' | 'cancelled';

export const MAX_DAYS = 366;
const LOG_LIMIT = 50;

/** Visible to users only when switched on (PROMOTIONS_ENABLED=yes on the server). */
export const promotionsEnabled = () => (process.env.PROMOTIONS_ENABLED || '').trim().toLowerCase() === 'yes';

const ms = (iso: unknown) => (typeof iso === 'string' ? Date.parse(iso) : NaN);

/** The state an admin or the app sees, from the stored status and the dates. */
export function promotionState(p: any, now = Date.now()): PromotionState {
    if (p.status === 'cancelled') return 'cancelled';
    const end = ms(p.endAt);
    if (Number.isFinite(end) && now >= end) return 'ended';
    if (p.status === 'awaiting_payment') return 'awaiting_payment';
    if (p.status === 'paused') return 'paused';
    const start = ms(p.startAt);
    return Number.isFinite(start) && now < start ? 'scheduled' : 'live';
}

export const isLive = (p: any, now = Date.now()) => p.status === 'approved' && promotionState(p, now) === 'live';

/** Append an admin action, keeping the most recent LOG_LIMIT. */
export function withLog(p: any, by: string, action: string, note?: string) {
    const entry = { at: new Date().toISOString(), by, action, ...(note ? { note: String(note).slice(0, 300) } : {}) };
    return [...(Array.isArray(p?.log) ? p.log : []), entry].slice(-LOG_LIMIT);
}

/**
 * How many approved promotions in the same slot overlap [startAt, endAt) — used to refuse
 * overselling. Paused ones don't hold a slot (resuming checks again).
 */
export async function slotConflicts(p: { id?: string; placement: Placement; category?: string | null; startAt: string; endAt: string }) {
    const cfg = PLACEMENTS[p.placement];
    const snap = await db.collection('promotions').where('status', '==', 'approved').get();
    const start = ms(p.startAt), end = ms(p.endAt), now = Date.now();
    let overlapping = 0;
    for (const d of snap.docs) {
        if (d.id === p.id) continue;
        const o = d.data() as any;
        if (o.placement !== p.placement) continue;
        if (cfg.perCategory && (o.category || '') !== (p.category || '')) continue;
        const oStart = ms(o.startAt), oEnd = ms(o.endAt);
        if (oEnd <= now) continue;
        if (oStart < end && start < oEnd) overlapping++;
    }
    return { overlapping, limit: cfg.limit, full: overlapping >= cfg.limit };
}

// --- Live promotions for the app (short cache; cleared on every admin change) ---

let liveCache: { at: number; items: any[] } | null = null;
const LIVE_CACHE_MS = 60 * 1000;

export function invalidatePromotions() { liveCache = null; }

/** Approved promotions that have not ended (live or scheduled); filtered by time per request. */
async function approvedPromotions(): Promise<any[]> {
    if (liveCache && Date.now() - liveCache.at < LIVE_CACHE_MS) return liveCache.items;
    const snap = await db.collection('promotions').where('status', '==', 'approved').get();
    const now = Date.now();
    const items = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })).filter(p => !(ms(p.endAt) <= now));
    liveCache = { at: Date.now(), items };
    return items;
}

/** Whether an id is a promotion that is live right now (from the cache; no extra reads). */
export async function isLivePromotionId(id: string): Promise<boolean> {
    if (!promotionsEnabled()) return false;
    const now = Date.now();
    return (await approvedPromotions()).some(p => p.id === id && isLive(p, now));
}

/** Live promotions for a placement (and category, where it matters). Empty while switched off. */
export async function livePromotions(placement: Placement, category?: string): Promise<any[]> {
    if (!promotionsEnabled()) return [];
    const now = Date.now();
    const cfg = PLACEMENTS[placement];
    const list = (await approvedPromotions()).filter(p =>
        p.placement === placement && isLive(p, now) &&
        // Per-category places: a category view shows its own and the all-categories ones;
        // the all-categories view shows only those without a category
        (!cfg.perCategory || (category ? (!p.category || p.category === category) : !p.category)));
    // Fair rotation: a different order on each request
    for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
}

/** What the app receives: no payment details, notes or admin log. */
export function publicPromotion(p: any) {
    return {
        id: p.id,
        type: p.type,
        placement: p.placement,
        targetId: p.targetId || null,
        vendorId: p.vendorId || null,
        category: p.category || null,
        title: p.title || '',
        imageUrl: p.imageUrl || null,
        link: p.link || null,
        sponsored: true,
    };
}
