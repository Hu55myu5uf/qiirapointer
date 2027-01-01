import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import QRCode from 'qrcode';
import { db, FieldValue } from '../config/firebase';
import { authenticateUser, optionalAuthenticateUser } from '../utils/authMiddleware';
import { writeLimiter } from '../utils/rateLimiter';
import { getDisplayProfiles, getDisplayProfile, usableImage } from '../utils/profiles';
import { livePromotions } from '../utils/promotions';
import { uidForUsername } from '../utils/usernames';
import { createNotification } from '../utils/notifications';
import { notifyAdmins } from '../utils/adminAlerts';
import { buildTicketPdf, fetchTicketImage } from '../utils/ticketPdf';
import { notifyUser } from '../utils/pushNotifications';

/**
 * Pointer Events, Phase E1: free events, registration and QR tickets (paid tickets come with
 * Paystack in E2).
 *
 *   events/{id}        organiserId, title, description, category, bannerUrl, startAt, endAt, mode,
 *                      venueName, address, city, state, location, virtualUrl (attendees only),
 *                      contactPhone, contactEmail, socials, ticketTypes[{id, kind, name, price,
 *                      quantity, sold, salesEndAt, conditions, groupSize}], registrationDeadline,
 *                      status pending|approved|rejected|cancelled, rejectionReason, featured,
 *                      staffIds, registeredCount, checkedInCount, reminders, announcements
 *   event_tickets/{id} eventId, attendeeId, ticketTypeId, ticketName, holder{…}, consentAt,
 *                      status active|cancelled, code, checkedInAt, checkedInBy, createdAt
 *
 * Every event is reviewed by an admin before it is public. A ticket's QR code carries its id and
 * an HMAC signature, so codes can't be invented; check-in is a transaction, so a ticket gets in
 * once. Organisers see their attendees' details (attendees agree to this when registering, as
 * the Nigeria Data Protection Act requires); door staff only see a name and ticket type.
 * Only the server writes.
 */
const router = Router();

export const EVENT_CATEGORIES = [
    'Concerts and Entertainment', 'Conferences and Seminars', 'Workshops and Trainings',
    'Business and Corporate Events', 'Exhibitions and Trade Fairs', 'Sports and Competitions',
    'Religious Programmes', 'Political and Government Events', 'Educational Events',
    'Weddings and Social Events', 'Product Launches', 'Sales and Promotions', 'Community Events',
    'Festivals and Cultural Events', 'Charity and Fundraising Events',
] as const;
export const TICKET_KINDS = ['free', 'regular', 'vip', 'vvip', 'early_bird', 'group', 'special'] as const;
export const EVENT_MODES = ['physical', 'virtual', 'hybrid'] as const;
const GENDERS = ['female', 'male', 'prefer-not'];
const AGE_BRACKETS = ['under-18', '18-24', '25-34', '35-44', '45-54', '55+'];
const SOCIAL_KEYS = ['instagram', 'facebook', 'x', 'tiktok', 'website'] as const;

const MAX_UPCOMING = 20;          // per organiser
const MAX_TICKET_TYPES = 7;
const MAX_STAFF = 10;
const MAX_ANNOUNCEMENTS_PER_DAY = 3;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

class EventError extends Error {
    constructor(public status: number, message: string) { super(message); }
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isHttps = (v: unknown) => typeof v === 'string' && v.length <= 2048 && /^https:\/\/[^\s]+$/i.test(v);
const validId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);
const iso = (v: unknown): string | null => {
    if (typeof v !== 'string' || !v) return null;
    const t = new Date(v).getTime();
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
const ms = (v: unknown) => (typeof v === 'string' ? new Date(v).getTime() : NaN);
const isAdminUser = (req: Request) => Boolean(req.user?.isAdmin || req.user?.role === 'admin');

// ─── Ticket signatures ─────────────────────────────────────────────────────────
// Set EVENT_TICKET_SECRET in production; without it the key is derived from the server's
// Firebase key, which is also secret and stable.
const TICKET_KEY = crypto.createHash('sha256')
    .update('pointer-event-tickets:' + (process.env.EVENT_TICKET_SECRET || process.env.FIREBASE_PRIVATE_KEY || 'dev-only-secret'))
    .digest();
const signTicket = (ticketId: string) => crypto.createHmac('sha256', TICKET_KEY).update(ticketId).digest('base64url').slice(0, 22);
export const ticketQrPayload = (ticketId: string) => `PTR1.${ticketId}.${signTicket(ticketId)}`;
function readQr(payload: string): string | null {
    const m = /^PTR1\.([a-f0-9]{24})\.([A-Za-z0-9_-]{22})$/.exec(payload.trim());
    if (!m) return null;
    const expected = signTicket(m[1]);
    const ok = expected.length === m[2].length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(m[2]));
    return ok ? m[1] : null;
}
/** One ticket per person per event: the id is derived from both (and reveals neither) */
const ticketIdFor = (eventId: string, uid: string) =>
    crypto.createHash('sha256').update(`${eventId}:${uid}`).digest('hex').slice(0, 24);
const codeOf = (ticketId: string) => ticketId.slice(0, 8).toUpperCase();

// ─── Validation ───────────────────────────────────────────────────────────────
function parseTicketTypes(raw: unknown, existing: any[] = [], eventEnd: number): any[] {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_TICKET_TYPES) {
        throw new EventError(400, `Add between 1 and ${MAX_TICKET_TYPES} ticket types`);
    }
    const before = new Map(existing.map(t => [t.id, t]));
    const out = raw.map((t: any, i: number) => {
        if (!t || typeof t !== 'object') throw new EventError(400, 'Invalid ticket type');
        const kind = TICKET_KINDS.includes(t.kind) ? t.kind : null;
        if (!kind) throw new EventError(400, `Ticket kind must be one of: ${TICKET_KINDS.join(', ')}`);
        const name = str(t.name, 41);
        if (name.length < 2 || name.length > 40) throw new EventError(400, 'Ticket names must be 2–40 characters');
        const price = Number(t.price || 0);
        if (!Number.isFinite(price) || price !== 0) {
            throw new EventError(400, 'Paid tickets are coming soon. For now every ticket is free (price 0).');
        }
        const quantity = Number(t.quantity);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) throw new EventError(400, 'Ticket quantity must be 1–100,000');
        const prev = typeof t.id === 'string' ? before.get(t.id) : undefined;
        const sold = Number(prev?.sold) || 0;
        if (quantity < sold) throw new EventError(400, `"${name}" already has ${sold} registrations; the quantity can't go below that`);
        let salesEndAt: string | null = null;
        if (t.salesEndAt) {
            salesEndAt = iso(t.salesEndAt);
            if (!salesEndAt || ms(salesEndAt) > eventEnd) throw new EventError(400, `"${name}": sales must end before the event ends`);
        }
        const groupSize = kind === 'group' ? Number(t.groupSize) : null;
        if (kind === 'group' && (!Number.isInteger(groupSize) || groupSize! < 2 || groupSize! > 50)) {
            throw new EventError(400, 'Group tickets need a group size of 2–50 people');
        }
        return {
            id: prev ? prev.id : `tt_${i}_${crypto.randomBytes(3).toString('hex')}`,
            kind, name, price: 0, quantity, sold, salesEndAt,
            conditions: str(t.conditions, 200),
            groupSize,
        };
    });
    // A ticket type people already registered for can't be removed
    for (const t of existing) {
        if ((Number(t.sold) || 0) > 0 && !out.some(o => o.id === t.id)) {
            throw new EventError(400, `"${t.name}" has registrations and can't be removed`);
        }
    }
    return out;
}

function parseEvent(b: any, existing?: any) {
    const need = (cond: boolean, msg: string) => { if (!cond) throw new EventError(400, msg); };
    const title = str(b.title, 121);
    need(title.length >= 5 && title.length <= 120, 'Event titles must be 5–120 characters');
    const description = str(b.description, 5001);
    need(description.length >= 20 && description.length <= 5000, 'Describe the event in 20–5000 characters');
    need(EVENT_CATEGORIES.includes(b.category), 'Choose an event category');
    need(isHttps(b.bannerUrl), 'Add a banner or poster');
    need(EVENT_MODES.includes(b.mode), 'Is the event physical, virtual or hybrid?');

    const startAt = iso(b.startAt), endAt = iso(b.endAt);
    need(Boolean(startAt && endAt), 'Set when the event starts and ends');
    const start = ms(startAt), end = ms(endAt);
    need(end > start, 'The event must end after it starts');
    need(end - start <= 30 * DAY_MS, 'Events can last at most 30 days');
    if (!existing || existing.startAt !== startAt) need(start > Date.now() - HOUR_MS, 'The start time is in the past');

    const out: Record<string, any> = {
        title, titleLower: title.toLowerCase(), description, category: b.category, bannerUrl: b.bannerUrl,
        startAt, endAt, mode: b.mode,
    };

    if (b.mode !== 'virtual') {
        out.venueName = str(b.venueName, 120);
        out.address = str(b.address, 200);
        out.state = str(b.state, 40);
        out.city = str(b.city, 60);
        need(out.venueName.length >= 2 && out.address.length >= 5, 'Add the venue name and address');
        need(out.state.length >= 2, 'Add the state');
        const lat = Number(b.location?.latitude), lng = Number(b.location?.longitude);
        out.location = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng)
            ? { latitude: Math.round(lat * 1e5) / 1e5, longitude: Math.round(lng * 1e5) / 1e5 } : null;
    } else {
        Object.assign(out, { venueName: '', address: '', city: '', location: null, state: str(b.state, 40) });
    }
    if (b.mode !== 'physical') {
        need(isHttps(b.virtualUrl), 'Add the https link people join with (Zoom, Google Meet, YouTube…)');
        out.virtualUrl = b.virtualUrl;
    } else {
        out.virtualUrl = '';
    }

    out.contactPhone = str(b.contactPhone, 20);
    out.contactEmail = str(b.contactEmail, 120);
    need(!out.contactPhone || /^\+?[0-9 ()-]{7,20}$/.test(out.contactPhone), 'Check the contact phone number');
    need(!out.contactEmail || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.contactEmail), 'Check the contact email');
    need(Boolean(out.contactPhone || out.contactEmail), 'Add a contact phone number or email');

    const socials: Record<string, string> = {};
    for (const k of SOCIAL_KEYS) {
        const v = b.socials?.[k];
        if (v) { need(isHttps(v), `${k} must be an https link`); socials[k] = v; }
    }
    out.socials = socials;

    out.ticketTypes = parseTicketTypes(b.ticketTypes, existing?.ticketTypes || [], end);
    const deadline = b.registrationDeadline ? iso(b.registrationDeadline) : endAt;
    need(Boolean(deadline) && ms(deadline) <= end, 'Registration must close before the event ends');
    out.registrationDeadline = deadline;
    return out;
}

// ─── Shapes ──────────────────────────────────────────────────────────────────
const isOver = (e: any) => ms(e.endAt) <= Date.now();
const registrationOpen = (e: any) =>
    e.status === 'approved' && !isOver(e) && Date.now() <= ms(e.registrationDeadline || e.endAt);

function presentEvent(e: any, organiser: any, opts: { privileged?: boolean; attendee?: boolean; isStaff?: boolean; myTicketId?: string | null } = {}) {
    const out: Record<string, any> = {
        id: e.id,
        title: e.title,
        description: e.description,
        category: e.category,
        bannerUrl: usableImage(e.bannerUrl) || e.bannerUrl || null,
        startAt: e.startAt,
        endAt: e.endAt,
        mode: e.mode,
        venueName: e.venueName || '',
        address: e.address || '',
        city: e.city || '',
        state: e.state || '',
        location: e.location || null,
        contactPhone: e.contactPhone || '',
        contactEmail: e.contactEmail || '',
        socials: e.socials || {},
        registrationDeadline: e.registrationDeadline,
        registrationOpen: registrationOpen(e),
        isOver: isOver(e),
        status: e.status,
        featured: Boolean(e.featured),
        isFree: (e.ticketTypes || []).every((t: any) => !t.price),
        registeredCount: e.registeredCount || 0,
        ticketTypes: (e.ticketTypes || []).map((t: any) => ({
            id: t.id, kind: t.kind, name: t.name, price: t.price || 0, conditions: t.conditions || '',
            groupSize: t.groupSize || null, salesEndAt: t.salesEndAt || null,
            remaining: Math.max(0, t.quantity - (t.sold || 0)),
            soldOut: (t.sold || 0) >= t.quantity,
            ...(opts.privileged ? { quantity: t.quantity, sold: t.sold || 0 } : {}),
        })),
        organiser: organiser ? {
            uid: organiser.uid, name: organiser.name, avatar: organiser.avatar || null,
            username: organiser.username || null, isVerified: Boolean(organiser.isVerified),
            role: organiser.role || null,
        } : null,
        myTicketId: opts.myTicketId || null,
        isOrganiser: Boolean(opts.privileged && !opts.isStaff),
        isStaff: Boolean(opts.isStaff),
        createdAt: e.createdAt,
    };
    if (opts.privileged || opts.attendee) out.virtualUrl = e.virtualUrl || '';
    if (opts.privileged) {
        Object.assign(out, {
            checkedInCount: e.checkedInCount || 0,
            staffIds: e.staffIds || [],
            rejectionReason: e.rejectionReason || null,
            cancelReason: e.cancelReason || null,
        });
    }
    return out;
}

async function loadEvent(id: string) {
    if (!validId(id)) throw new EventError(404, 'Event not found');
    const snap = await db.collection('events').doc(id).get();
    if (!snap.exists) throw new EventError(404, 'Event not found');
    return { id: snap.id, ...(snap.data() as any) };
}

const isOrganiserOf = (e: any, req: Request) => Boolean(req.user && e.organiserId === req.user.uid);
const isStaffOf = (e: any, req: Request) => Boolean(req.user && (e.staffIds || []).includes(req.user.uid));
function requireOrganiser(e: any, req: Request) {
    if (!isOrganiserOf(e, req) && !isAdminUser(req)) throw new EventError(403, 'Only the organiser can do this');
}

function sendError(res: Response, e: any, what: string) {
    if (e instanceof EventError) return res.status(e.status).json({ error: e.message });
    console.error(`${what} error:`, e);
    return res.status(500).json({ error: `Failed to ${what.toLowerCase()}` });
}

async function activeTickets(eventId: string) {
    const snap = await db.collection('event_tickets').where('eventId', '==', eventId).get();
    return snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })).filter(t => t.status === 'active');
}

/** In-app notification + push to everyone holding an active ticket. Best effort. */
async function tellAttendees(e: any, title: string, body: string, key: string) {
    const tickets = await activeTickets(e.id);
    const uids = [...new Set(tickets.map(t => t.attendeeId))];
    for (let i = 0; i < uids.length; i += 20) {
        await Promise.allSettled(uids.slice(i, i + 20).map(async uid => {
            await createNotification(uid, {
                type: 'event', title, body,
                actorId: e.organiserId, actorName: null, actorAvatar: null,
                data: { eventId: e.id },
            }, `${key}_${e.id}`);
            await notifyUser(uid, title, body, { type: 'event', eventId: e.id });
        }));
    }
    return uids.length;
}

// ─── Discovery ───────────────────────────────────────────────────────────────
const toRad = (d: number) => d * Math.PI / 180;
function km(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
    const dLat = toRad(b.latitude - a.latitude), dLng = toRad(b.longitude - a.longitude);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/**
 * @route GET /api/events
 * @query q, category, mode, when (upcoming|today|weekend|month), state, price (free|paid),
 *        latitude+longitude[+radiusKm], featured=1, limit, offset
 */
router.get('/', optionalAuthenticateUser, async (req: Request, res: Response) => {
    try {
        const q = str(req.query.q, 60).toLowerCase();
        const { category, mode, when, price } = req.query as Record<string, string>;
        const state = str(req.query.state, 40).toLowerCase();
        const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
        const offset = Math.max(Number(req.query.offset) || 0, 0);
        const lat = Number(req.query.latitude), lng = Number(req.query.longitude);
        const near = Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { latitude: lat, longitude: lng } : null;
        const radius = Math.min(Math.max(Number(req.query.radiusKm) || 50, 1), 1000);

        const snap = await db.collection('events').where('status', '==', 'approved').limit(1000).get();
        let list = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })).filter(e => !isOver(e));

        if (category && EVENT_CATEGORIES.includes(category as any)) list = list.filter(e => e.category === category);
        if (mode && EVENT_MODES.includes(mode as any)) list = list.filter(e => e.mode === mode);
        if (price === 'free') list = list.filter(e => (e.ticketTypes || []).every((t: any) => !t.price));
        if (price === 'paid') list = list.filter(e => (e.ticketTypes || []).some((t: any) => t.price > 0));
        if (state) list = list.filter(e => String(e.state || '').toLowerCase().includes(state) || String(e.city || '').toLowerCase().includes(state));
        // Paid "featured event" promotions count as featured while they run (none while switched off)
        const promoted = new Set((await livePromotions('events_featured')).map(p => p.targetId));
        if (promoted.size) list = list.map(e => promoted.has(e.id) ? { ...e, featured: true } : e);
        if (req.query.featured === '1') list = list.filter(e => e.featured);
        if (q) list = list.filter(e => String(e.titleLower || '').includes(q) || String(e.category).toLowerCase().includes(q) || String(e.venueName || '').toLowerCase().includes(q));
        if (when) {
            const now = new Date();
            const dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0);
            let from = Date.now(), to = Infinity;
            if (when === 'today') { to = dayStart.getTime() + DAY_MS; }
            if (when === 'weekend') {
                const dow = now.getDay(); // 0 Sun … 6 Sat
                const toSat = (6 - dow + 7) % 7;
                const sat = dayStart.getTime() + toSat * DAY_MS;
                from = dow === 0 ? dayStart.getTime() : (dow === 6 ? dayStart.getTime() : sat);
                to = (dow === 0 ? dayStart.getTime() : sat) + (dow === 0 ? DAY_MS : 2 * DAY_MS);
            }
            if (when === 'month') { to = Date.now() + 31 * DAY_MS; }
            // An event that is on during the window counts (multi-day events included)
            list = list.filter(e => ms(e.startAt) < to && ms(e.endAt) > from);
        }

        // Hide organisers who are suspended, or blocked by / blocking the viewer
        const organisers = await getDisplayProfiles([...new Set(list.map(e => e.organiserId))]);
        const userDocs = await Promise.all([...organisers.keys()].map(uid => db.collection('users').doc(uid).get()));
        const suspended = new Set(userDocs.filter(d => !d.exists || d.data()?.isSuspended).map(d => d.id));
        const viewer = req.user ? (await getDisplayProfiles([req.user.uid])).get(req.user.uid) : null;
        const blocked = new Set(viewer?.blockedUserIds || []);
        list = list.filter(e => !suspended.has(e.organiserId) && !blocked.has(e.organiserId)
            && !(organisers.get(e.organiserId)?.blockedUserIds || []).includes(req.user?.uid || '__none__'));

        let withDistance: Array<{ e: any; d: number | null }> = list.map(e => ({ e, d: near && e.location ? km(near, e.location) : null }));
        if (near) {
            withDistance = withDistance.filter(x => x.d !== null && x.d <= radius).sort((a, b) => a.d! - b.d!);
        } else {
            withDistance.sort((a, b) => (Number(b.e.featured) - Number(a.e.featured)) || (ms(a.e.startAt) - ms(b.e.startAt)));
        }
        const page = withDistance.slice(offset, offset + limit);
        res.json({
            events: page.map(x => ({ ...presentEvent(x.e, organisers.get(x.e.organiserId)), distanceKm: x.d !== null ? Math.round(x.d * 10) / 10 : null })),
            total: withDistance.length,
            categories: EVENT_CATEGORIES,
        });
    } catch (e) { sendError(res, e, 'Load events'); }
});

/** @route GET /api/events/meta  categories, ticket kinds, modes */
router.get('/meta', (_req: Request, res: Response) => {
    res.json({ categories: EVENT_CATEGORIES, ticketKinds: TICKET_KINDS, modes: EVENT_MODES, genders: GENDERS, ageBrackets: AGE_BRACKETS });
});

/** @route GET /api/events/mine  events I organise (any status) or help run as staff */
router.get('/mine', authenticateUser, async (req: Request, res: Response) => {
    try {
        const uid = req.user!.uid;
        const [own, staffing] = await Promise.all([
            db.collection('events').where('organiserId', '==', uid).get(),
            db.collection('events').where('staffIds', 'array-contains', uid).get(),
        ]);
        const me = (await getDisplayProfiles([uid])).get(uid);
        const organised = own.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
            .sort((a, b) => ms(b.startAt) - ms(a.startAt))
            .map(e => presentEvent(e, me, { privileged: true }));
        const staffEvents = staffing.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
        const staffOrgs = await getDisplayProfiles(staffEvents.map(e => e.organiserId));
        res.json({
            events: organised,
            staffing: staffEvents.map(e => presentEvent(e, staffOrgs.get(e.organiserId), { isStaff: true })),
        });
    } catch (e) { sendError(res, e, 'Load your events'); }
});

/** @route GET /api/events/tickets/mine  my tickets, with their QR codes */
router.get('/tickets/mine', authenticateUser, async (req: Request, res: Response) => {
    try {
        const snap = await db.collection('event_tickets').where('attendeeId', '==', req.user!.uid).get();
        const tickets = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })).filter(t => t.status === 'active');
        const events = await Promise.all(tickets.map(t => db.collection('events').doc(t.eventId).get()));
        const byId = new Map(events.filter(e => e.exists).map(e => [e.id, { id: e.id, ...(e.data() as any) }]));
        const organisers = await getDisplayProfiles([...byId.values()].map(e => e.organiserId));
        const me = await getDisplayProfile(req.user!.uid);
        const out = await Promise.all(tickets.filter(t => byId.has(t.eventId)).map(async t => {
            const e = byId.get(t.eventId)!;
            const type = (e.ticketTypes || []).find((tt: any) => tt.id === t.ticketTypeId);
            return {
                ...presentTicket(t),
                ticketKind: type?.kind || null,
                holderAvatar: me.avatar || '',
                qr: await QRCode.toDataURL(ticketQrPayload(t.id), { margin: 1, width: 360, errorCorrectionLevel: 'M' }),
                event: presentEvent(e, organisers.get(e.organiserId), { attendee: true, myTicketId: t.id }),
            };
        }));
        out.sort((a, b) => ms(a.event.startAt) - ms(b.event.startAt));
        res.json({ tickets: out });
    } catch (e) { sendError(res, e, 'Load your tickets'); }
});

/**
 * @route GET /api/events/tickets/:ticketId/pdf
 * @desc  The ticket as a printable PDF (banner, event details, ticket type, attendee and photo,
 *        code and QR). For the ticket holder, the event's organiser and admins.
 */
router.get('/tickets/:ticketId/pdf', authenticateUser, async (req: Request, res: Response) => {
    try {
        const ticketId = String(req.params.ticketId);
        if (!/^[A-Za-z0-9_-]{1,200}$/.test(ticketId)) throw new EventError(404, 'Ticket not found');
        const snap = await db.collection('event_tickets').doc(ticketId).get();
        if (!snap.exists) throw new EventError(404, 'Ticket not found');
        const t = { id: snap.id, ...(snap.data() as any) };
        const e = await loadEvent(t.eventId);
        const uid = req.user!.uid;
        if (t.attendeeId !== uid && !isOrganiserOf(e, req) && !isAdminUser(req)) throw new EventError(404, 'Ticket not found');
        if (t.status !== 'active') throw new EventError(400, 'This ticket was cancelled');
        const [holder, organiser] = await Promise.all([getDisplayProfile(t.attendeeId), getDisplayProfile(e.organiserId)]);
        const [banner, avatar] = await Promise.all([fetchTicketImage(e.bannerUrl), fetchTicketImage(holder.avatar)]);
        const type = (e.ticketTypes || []).find((tt: any) => tt.id === t.ticketTypeId);
        const pdf = await buildTicketPdf({
            qrPayload: ticketQrPayload(t.id),
            code: t.code,
            ticketId: t.id,
            ticketName: t.ticketName || type?.name || 'Ticket',
            ticketKind: type?.kind || null,
            holderName: t.holder?.fullName || holder.name || 'Guest',
            holderAvatar: avatar,
            checkedIn: Boolean(t.checkedInAt),
            event: {
                title: e.title, startAt: e.startAt, endAt: e.endAt, mode: e.mode,
                venueName: e.venueName, address: e.address, city: e.city, state: e.state,
                organiserName: organiser.name, banner,
            },
        });
        const safeCode = String(t.code || 'ticket').replace(/[^A-Za-z0-9]/g, '');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="pointer-ticket-${safeCode}.pdf"`);
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(pdf);
    } catch (err) { sendError(res, err, 'Download ticket'); }
});

function presentTicket(t: any) {
    return {
        id: t.id, eventId: t.eventId, ticketTypeId: t.ticketTypeId, ticketName: t.ticketName,
        holderName: t.holder?.fullName || '', code: t.code, status: t.status,
        checkedInAt: t.checkedInAt || null, createdAt: t.createdAt,
    };
}

/** @route DELETE /api/events/tickets/:ticketId  cancel my registration (frees the place) */
router.delete('/tickets/:ticketId', authenticateUser, async (req: Request, res: Response) => {
    try {
        const ref = db.collection('event_tickets').doc(String(req.params.ticketId));
        await db.runTransaction(async tx => {
            const t = await tx.get(ref);
            if (!t.exists || t.data()!.attendeeId !== req.user!.uid || t.data()!.status !== 'active') throw new EventError(404, 'Ticket not found');
            if (t.data()!.checkedInAt) throw new EventError(400, 'This ticket was already used at the door');
            const evRef = db.collection('events').doc(t.data()!.eventId);
            const ev = await tx.get(evRef);
            tx.update(ref, { status: 'cancelled', cancelledAt: new Date().toISOString() });
            if (ev.exists) {
                const types = (ev.data()!.ticketTypes || []).map((tt: any) => tt.id === t.data()!.ticketTypeId ? { ...tt, sold: Math.max(0, (tt.sold || 0) - 1) } : tt);
                tx.update(evRef, { ticketTypes: types, registeredCount: FieldValue.increment(-1) });
            }
        });
        res.json({ message: 'Registration cancelled' });
    } catch (e) { sendError(res, e, 'Cancel registration'); }
});

// ─── Admin review ────────────────────────────────────────────────────────────
router.get('/admin/pending', authenticateUser, async (req: Request, res: Response) => {
    try {
        if (!isAdminUser(req)) return res.status(403).json({ error: 'Admins only' });
        const snap = await db.collection('events').where('status', '==', 'pending').get();
        const list = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
        const orgs = await getDisplayProfiles(list.map(e => e.organiserId));
        res.json({ events: list.map(e => presentEvent(e, orgs.get(e.organiserId), { privileged: true })) });
    } catch (e) { sendError(res, e, 'Load pending events'); }
});

/**
 * @route GET /api/events/admin/list?state=review|live|past|cancelled|rejected
 * @desc  Every event in one state, for the admin Events screen (approved ones split into live and past).
 */
const ADMIN_STATES: Record<string, string> = { review: 'pending', live: 'approved', past: 'approved', cancelled: 'cancelled', rejected: 'rejected' };
router.get('/admin/list', authenticateUser, async (req: Request, res: Response) => {
    try {
        if (!isAdminUser(req)) return res.status(403).json({ error: 'Admins only' });
        const state = String(req.query.state || 'review');
        const status = ADMIN_STATES[state];
        if (!status) return res.status(400).json({ error: 'Unknown state' });
        const snap = await db.collection('events').where('status', '==', status).limit(500).get();
        let list = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
        if (state === 'live') list = list.filter(e => !isOver(e)).sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
        else if (state === 'past') list = list.filter(isOver).sort((a, b) => String(b.endAt).localeCompare(String(a.endAt)));
        else if (state === 'review') list.sort((a, b) => String(a.updatedAt || a.createdAt).localeCompare(String(b.updatedAt || b.createdAt)));
        else list.sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
        list = list.slice(0, 200);
        const orgs = await getDisplayProfiles(list.map(e => e.organiserId));
        res.json({ events: list.map(e => presentEvent(e, orgs.get(e.organiserId), { privileged: true })) });
    } catch (e) { sendError(res, e, 'Load events'); }
});

router.post('/:id/review', authenticateUser, async (req: Request, res: Response) => {
    try {
        if (!isAdminUser(req)) return res.status(403).json({ error: 'Admins only' });
        const e = await loadEvent(String(req.params.id));
        const decision = req.body?.decision;
        if (decision !== 'approve' && decision !== 'reject') return res.status(400).json({ error: 'decision must be approve or reject' });
        const reason = str(req.body?.reason, 300);
        if (decision === 'reject' && !reason) return res.status(400).json({ error: 'Give the organiser a reason' });
        await db.collection('events').doc(e.id).update({
            status: decision === 'approve' ? 'approved' : 'rejected',
            rejectionReason: decision === 'reject' ? reason : null,
            reviewedBy: req.user!.uid, reviewedAt: new Date().toISOString(),
        });
        const title = decision === 'approve' ? 'Your event is live' : 'Your event was not approved';
        const body = decision === 'approve' ? `"${e.title}" is now on Pointer Events.` : `"${e.title}": ${reason}`;
        createNotification(e.organiserId, { type: 'event', title, body, data: { eventId: e.id } }, `event_review_${e.id}`).catch(() => null);
        notifyUser(e.organiserId, title, body, { type: 'event', eventId: e.id }).catch(() => false);
        res.json({ message: decision === 'approve' ? 'Event approved' : 'Event rejected' });
    } catch (err) { sendError(res, err, 'Review event'); }
});

router.post('/:id/feature', authenticateUser, async (req: Request, res: Response) => {
    try {
        if (!isAdminUser(req)) return res.status(403).json({ error: 'Admins only' });
        const e = await loadEvent(String(req.params.id));
        await db.collection('events').doc(e.id).update({ featured: Boolean(req.body?.featured) });
        res.json({ message: req.body?.featured ? 'Featured' : 'No longer featured' });
    } catch (err) { sendError(res, err, 'Feature event'); }
});

// ─── One event ───────────────────────────────────────────────────────────────
router.get('/:id', optionalAuthenticateUser, async (req: Request, res: Response) => {
    try {
        const e = await loadEvent(String(req.params.id));
        const privileged = isOrganiserOf(e, req) || isAdminUser(req);
        const staff = isStaffOf(e, req);
        if (e.status !== 'approved' && e.status !== 'cancelled' && !privileged && !staff) throw new EventError(404, 'Event not found');
        let myTicketId: string | null = null;
        if (req.user) {
            const t = await db.collection('event_tickets').doc(ticketIdFor(e.id, req.user.uid)).get();
            if (t.exists && t.data()!.status === 'active') myTicketId = t.id;
        }
        const org = (await getDisplayProfiles([e.organiserId])).get(e.organiserId);
        res.json({ event: presentEvent(e, org, { privileged, isStaff: staff && !privileged, attendee: Boolean(myTicketId), myTicketId }) });
    } catch (err) { sendError(res, err, 'Load event'); }
});

/** @route POST /api/events  any signed-in user; reviewed by an admin before it is public */
router.post('/', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const uid = req.user!.uid;
        const u = await db.collection('users').doc(uid).get();
        if (!u.exists || u.data()?.isSuspended) return res.status(403).json({ error: 'Your account is suspended' });
        const own = await db.collection('events').where('organiserId', '==', uid).get();
        const upcoming = own.docs.filter(d => !['cancelled', 'rejected'].includes(d.data().status) && !isOver(d.data())).length;
        if (upcoming >= MAX_UPCOMING && !isAdminUser(req)) {
            return res.status(400).json({ error: `You can have up to ${MAX_UPCOMING} upcoming events at a time` });
        }
        const fields = parseEvent(req.body || {});
        const now = new Date().toISOString();
        const ref = db.collection('events').doc();
        const doc = {
            ...fields, id: ref.id, organiserId: uid,
            status: isAdminUser(req) ? 'approved' : 'pending', rejectionReason: null, featured: false,
            staffIds: [], registeredCount: 0, checkedInCount: 0,
            reminders: { day: false, hour: false }, announcements: [],
            createdAt: now, updatedAt: now,
        };
        await ref.set(doc);
        const me = (await getDisplayProfiles([uid])).get(uid);
        if (doc.status === 'pending') {
            notifyAdmins({
                title: 'New event to review',
                body: `${me?.name || 'Someone'} sent "${(fields as any).title}" for review.`,
                screen: 'AdminEvents', tab: 'review', eventId: ref.id,
            }, `event_pending_${ref.id}_${now}`);
        }
        res.status(201).json({ message: doc.status === 'approved' ? 'Event published' : 'Event sent for review', event: presentEvent(doc, me, { privileged: true }) });
    } catch (e) { sendError(res, e, 'Create event'); }
});

/** @route PUT /api/events/:id  organiser edits; changes to what people see go back for review */
router.put('/:id', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const e = await loadEvent(String(req.params.id));
        requireOrganiser(e, req);
        if (e.status === 'cancelled') throw new EventError(400, 'This event was cancelled');
        if (isOver(e)) throw new EventError(400, 'This event has ended');
        const fields = parseEvent(req.body || {}, e);
        const reviewAgain = !isAdminUser(req) && e.status === 'approved'
            && (fields.title !== e.title || fields.description !== e.description || fields.bannerUrl !== e.bannerUrl || fields.category !== e.category);
        const update = { ...fields, updatedAt: new Date().toISOString(), ...(reviewAgain || e.status === 'rejected' ? { status: 'pending', rejectionReason: null } : {}) };
        await db.collection('events').doc(e.id).update(update);
        const org = (await getDisplayProfiles([e.organiserId])).get(e.organiserId);
        if (update.status === 'pending') {
            notifyAdmins({
                title: 'Event changed: review again',
                body: `${org?.name || 'The organiser'} edited "${(fields as any).title}". It is hidden until you approve it.`,
                screen: 'AdminEvents', tab: 'review', eventId: e.id,
            }, `event_pending_${e.id}_${update.updatedAt}`);
        }
        res.json({
            message: update.status === 'pending' ? 'Saved. The changes will show after a quick review.' : 'Saved',
            event: presentEvent({ ...e, ...update }, org, { privileged: true }),
        });
    } catch (err) { sendError(res, err, 'Save event'); }
});

/** @route POST /api/events/:id/cancel  organiser or admin; everyone registered is told */
router.post('/:id/cancel', authenticateUser, async (req: Request, res: Response) => {
    try {
        const e = await loadEvent(String(req.params.id));
        requireOrganiser(e, req);
        if (e.status === 'cancelled') return res.json({ message: 'Already cancelled' });
        const reason = str(req.body?.reason, 300);
        await db.collection('events').doc(e.id).update({ status: 'cancelled', cancelReason: reason || null, cancelledAt: new Date().toISOString() });
        const told = await tellAttendees(e, `Cancelled: ${e.title}`, reason || 'The organiser has cancelled this event.', 'event_cancelled');
        res.json({ message: 'Event cancelled', notified: told });
    } catch (err) { sendError(res, err, 'Cancel event'); }
});

/** @route DELETE /api/events/:id  organiser (only before anyone registers) or admin */
router.delete('/:id', authenticateUser, async (req: Request, res: Response) => {
    try {
        const e = await loadEvent(String(req.params.id));
        requireOrganiser(e, req);
        if (!isAdminUser(req) && (e.registeredCount || 0) > 0) {
            throw new EventError(400, 'People have registered. Cancel the event instead so they are told.');
        }
        await deleteEvent(e.id);
        res.json({ message: 'Event deleted' });
    } catch (err) { sendError(res, err, 'Delete event'); }
});

export async function deleteEvent(eventId: string) {
    const tickets = await db.collection('event_tickets').where('eventId', '==', eventId).get();
    const refs = [...tickets.docs.map(d => d.ref), db.collection('events').doc(eventId)];
    for (let i = 0; i < refs.length; i += 400) {
        const batch = db.batch();
        refs.slice(i, i + 400).forEach(r => batch.delete(r));
        await batch.commit();
    }
}

// ─── Registration ────────────────────────────────────────────────────────────
function parseHolder(b: any) {
    const h = b?.holder || {};
    const need = (cond: boolean, msg: string) => { if (!cond) throw new EventError(400, msg); };
    const holder = {
        fullName: str(h.fullName, 81),
        phone: str(h.phone, 20),
        email: str(h.email, 120),
        gender: GENDERS.includes(h.gender) ? h.gender : null,
        ageBracket: AGE_BRACKETS.includes(h.ageBracket) ? h.ageBracket : null,
        state: str(h.state, 40),
        city: str(h.city, 60),
        organisation: str(h.organisation, 80),
    };
    need(holder.fullName.length >= 2 && holder.fullName.length <= 80, 'Enter your full name');
    need(/^\+?[0-9 ()-]{7,20}$/.test(holder.phone), 'Enter a valid phone number');
    need(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(holder.email), 'Enter a valid email address');
    need(holder.state.length >= 2, 'Enter your state');
    need(b?.consent === true, 'Please agree to share your details with the organiser');
    return holder;
}

/** @route POST /api/events/:id/register  { ticketTypeId, holder{…}, consent: true } */
router.post('/:id/register', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const uid = req.user!.uid;
        const holder = parseHolder(req.body);
        const ticketTypeId = String(req.body?.ticketTypeId || '');
        const evRef = db.collection('events').doc(String(req.params.id));
        const ticketId = ticketIdFor(evRef.id, uid);
        const tRef = db.collection('event_tickets').doc(ticketId);

        const u = await db.collection('users').doc(uid).get();
        if (!u.exists || u.data()?.isSuspended) throw new EventError(403, 'Your account is suspended');

        const ticket = await db.runTransaction(async tx => {
            const [ev, existing] = await Promise.all([tx.get(evRef), tx.get(tRef)]);
            if (!ev.exists) throw new EventError(404, 'Event not found');
            const e = { id: ev.id, ...(ev.data() as any) };
            if (e.organiserId === uid) throw new EventError(400, "You're the organiser of this event");
            if (!registrationOpen(e)) throw new EventError(400, e.status === 'cancelled' ? 'This event was cancelled' : 'Registration is closed');
            if (existing.exists && existing.data()!.status === 'active') throw new EventError(409, "You're already registered");
            const types = (e.ticketTypes || []) as any[];
            const tt = types.find(t => t.id === ticketTypeId);
            if (!tt) throw new EventError(400, 'Choose a ticket type');
            if (tt.salesEndAt && Date.now() > ms(tt.salesEndAt)) throw new EventError(400, `"${tt.name}" is no longer available`);
            if ((tt.sold || 0) >= tt.quantity) throw new EventError(409, `"${tt.name}" is sold out`);
            if (tt.price > 0) throw new EventError(400, 'Paid tickets are coming soon');

            const now = new Date().toISOString();
            const doc = {
                id: ticketId, eventId: e.id, organiserId: e.organiserId, attendeeId: uid,
                ticketTypeId: tt.id, ticketName: tt.name, groupSize: tt.groupSize || null,
                holder, consentAt: now, paymentStatus: 'free',
                status: 'active', code: codeOf(ticketId), checkedInAt: null, checkedInBy: null,
                createdAt: now,
            };
            tx.set(tRef, doc);
            tx.update(evRef, {
                ticketTypes: types.map(t => t.id === tt.id ? { ...t, sold: (t.sold || 0) + 1 } : t),
                registeredCount: FieldValue.increment(1),
            });
            return doc;
        });
        res.status(201).json({
            message: "You're registered",
            ticket: { ...presentTicket(ticket), qr: await QRCode.toDataURL(ticketQrPayload(ticket.id), { margin: 1, width: 360, errorCorrectionLevel: 'M' }) },
        });
    } catch (e) { sendError(res, e, 'Register'); }
});

// ─── Organiser tools ─────────────────────────────────────────────────────────
/** @route GET /api/events/:id/registrations  organiser/admin: everyone registered */
router.get('/:id/registrations', authenticateUser, async (req: Request, res: Response) => {
    try {
        const e = await loadEvent(String(req.params.id));
        requireOrganiser(e, req);
        const snap = await db.collection('event_tickets').where('eventId', '==', e.id).get();
        const list = snap.docs.map(d => d.data() as any)
            .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
            .map(t => ({ ...presentTicket(t), holder: t.holder, paymentStatus: t.paymentStatus || 'free' }));
        const byType = (e.ticketTypes || []).map((t: any) => ({ id: t.id, name: t.name, quantity: t.quantity, sold: t.sold || 0 }));
        res.json({
            registrations: list,
            stats: {
                registered: list.filter(t => t.status === 'active').length,
                checkedIn: list.filter(t => t.status === 'active' && t.checkedInAt).length,
                cancelled: list.filter(t => t.status === 'cancelled').length,
                byType,
            },
        });
    } catch (err) { sendError(res, err, 'Load registrations'); }
});

const csvCell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formulas
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** @route GET /api/events/:id/registrations.csv  organiser/admin: download (opens in Excel) */
router.get('/:id/registrations.csv', authenticateUser, async (req: Request, res: Response) => {
    try {
        const e = await loadEvent(String(req.params.id));
        requireOrganiser(e, req);
        const snap = await db.collection('event_tickets').where('eventId', '==', e.id).get();
        const rows = snap.docs.map(d => d.data() as any).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
        const header = ['Ticket code', 'Full name', 'Phone', 'Email', 'Gender', 'Age bracket', 'State', 'City', 'Organisation', 'Ticket', 'Registered', 'Payment', 'Status', 'Checked in'];
        const lines = [header, ...rows.map(t => [
            t.code, t.holder?.fullName, t.holder?.phone, t.holder?.email, t.holder?.gender, t.holder?.ageBracket,
            t.holder?.state, t.holder?.city, t.holder?.organisation, t.ticketName, t.createdAt, t.paymentStatus || 'free',
            t.status, t.checkedInAt || '',
        ])].map(r => r.map(csvCell).join(','));
        const safeName = e.title.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40) || 'event';
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}-participants.csv"`);
        res.send('﻿' + lines.join('\r\n')); // BOM so Excel reads names with accents correctly
    } catch (err) { sendError(res, err, 'Export registrations'); }
});

/** @route POST /api/events/:id/checkin  { qr } or { code }: organiser, staff or admin at the door */
router.post('/:id/checkin', authenticateUser, async (req: Request, res: Response) => {
    try {
        const e = await loadEvent(String(req.params.id));
        if (!isOrganiserOf(e, req) && !isStaffOf(e, req) && !isAdminUser(req)) throw new EventError(403, 'Only the organiser and their door staff can check people in');
        let ticketId: string | null = null;
        if (typeof req.body?.qr === 'string') {
            ticketId = readQr(req.body.qr);
            if (!ticketId) throw new EventError(400, 'Not a valid Pointer ticket');
        } else if (typeof req.body?.code === 'string' && /^[A-Za-z0-9]{8}$/.test(req.body.code.trim())) {
            const snap = await db.collection('event_tickets').where('code', '==', req.body.code.trim().toUpperCase()).get();
            const match = snap.docs.find(d => d.data().eventId === e.id);
            if (!match) throw new EventError(404, 'No ticket with that code for this event');
            ticketId = match.id;
        } else {
            throw new EventError(400, 'Scan a ticket or type its 8-character code');
        }

        const ref = db.collection('event_tickets').doc(ticketId);
        const result = await db.runTransaction(async tx => {
            const t = await tx.get(ref);
            if (!t.exists || t.data()!.eventId !== e.id) throw new EventError(404, 'This ticket is for a different event');
            const d = t.data()!;
            if (d.status !== 'active') throw new EventError(409, 'This registration was cancelled');
            if (d.checkedInAt) return { already: true, d };
            const now = new Date().toISOString();
            tx.update(ref, { checkedInAt: now, checkedInBy: req.user!.uid });
            tx.update(db.collection('events').doc(e.id), { checkedInCount: FieldValue.increment(1) });
            return { already: false, d: { ...d, checkedInAt: now } };
        });
        const body = {
            holderName: result.d.holder?.fullName || '',
            ticketName: result.d.ticketName,
            groupSize: result.d.groupSize || null,
            code: result.d.code,
            checkedInAt: result.d.checkedInAt,
        };
        if (result.already) return res.status(409).json({ error: 'Already checked in', alreadyCheckedIn: true, ...body });
        res.json({ message: 'Welcome in', ...body });
    } catch (err) { sendError(res, err, 'Check in'); }
});

/** @route POST /api/events/:id/announce  { message }: tell everyone registered (3 a day) */
router.post('/:id/announce', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const e = await loadEvent(String(req.params.id));
        requireOrganiser(e, req);
        if (e.status !== 'approved') throw new EventError(400, 'Announcements can be sent once the event is live');
        const message = str(req.body?.message, 501);
        if (message.length < 5 || message.length > 500) throw new EventError(400, 'Announcements are 5–500 characters');
        const recent = (e.announcements || []).filter((t: string) => Date.now() - ms(t) < DAY_MS);
        if (recent.length >= MAX_ANNOUNCEMENTS_PER_DAY) throw new EventError(429, `You can send ${MAX_ANNOUNCEMENTS_PER_DAY} announcements a day`);
        const now = new Date().toISOString();
        await db.collection('events').doc(e.id).update({ announcements: [...recent, now] });
        const told = await tellAttendees(e, e.title, message, `event_note_${Date.now()}`);
        res.json({ message: told ? `Sent to ${told} ${told === 1 ? 'person' : 'people'}` : 'Nobody has registered yet', notified: told });
    } catch (err) { sendError(res, err, 'Send announcement'); }
});

/** @route POST /api/events/:id/staff  { username }: door staff can scan tickets */
router.post('/:id/staff', authenticateUser, async (req: Request, res: Response) => {
    try {
        const e = await loadEvent(String(req.params.id));
        requireOrganiser(e, req);
        const uid = await uidForUsername(String(req.body?.username || ''));
        if (!uid) throw new EventError(404, 'No Pointer user with that username');
        if (uid === e.organiserId) throw new EventError(400, "You're the organiser already");
        const staff = (e.staffIds || []) as string[];
        if (staff.includes(uid)) return res.json({ message: 'Already on your team', staffIds: staff });
        if (staff.length >= MAX_STAFF) throw new EventError(400, `Up to ${MAX_STAFF} door staff`);
        await db.collection('events').doc(e.id).update({ staffIds: FieldValue.arrayUnion(uid) });
        createNotification(uid, { type: 'event', title: 'You were added as door staff', body: `You can now scan tickets for "${e.title}".`, data: { eventId: e.id } }, `event_staff_${e.id}`).catch(() => null);
        res.json({ message: 'Added', staffIds: [...staff, uid] });
    } catch (err) { sendError(res, err, 'Add staff'); }
});

router.delete('/:id/staff/:uid', authenticateUser, async (req: Request, res: Response) => {
    try {
        const e = await loadEvent(String(req.params.id));
        requireOrganiser(e, req);
        await db.collection('events').doc(e.id).update({ staffIds: FieldValue.arrayRemove(String(req.params.uid)) });
        res.json({ message: 'Removed' });
    } catch (err) { sendError(res, err, 'Remove staff'); }
});

/** @route GET /api/events/:id/staff  organiser: the door team with names */
router.get('/:id/staff', authenticateUser, async (req: Request, res: Response) => {
    try {
        const e = await loadEvent(String(req.params.id));
        requireOrganiser(e, req);
        const people = await getDisplayProfiles(e.staffIds || []);
        res.json({ staff: (e.staffIds || []).map((uid: string) => ({ uid, name: people.get(uid)?.name || 'Pointer user', username: people.get(uid)?.username || null, avatar: people.get(uid)?.avatar || null })) });
    } catch (err) { sendError(res, err, 'Load staff'); }
});

// ─── Reminders (run every few minutes by the server) ────────────────────────
export async function sendEventReminders(now = Date.now()): Promise<number> {
    const snap = await db.collection('events').where('status', '==', 'approved').get();
    let sent = 0;
    for (const d of snap.docs) {
        const e = { id: d.id, ...(d.data() as any) };
        const until = ms(e.startAt) - now;
        if (until <= 0) continue;
        const r = e.reminders || {};
        if (until <= HOUR_MS && !r.hour) {
            await d.ref.update({ 'reminders.hour': true, 'reminders.day': true });
            sent += await tellAttendees(e, `Starting soon: ${e.title}`, 'Your event starts within the hour. Have your ticket ready.', 'event_hour');
        } else if (until <= DAY_MS && until > HOUR_MS && !r.day) {
            await d.ref.update({ 'reminders.day': true });
            sent += await tellAttendees(e, `Tomorrow: ${e.title}`, 'Your event is coming up. Your ticket is in My Tickets.', 'event_day');
        }
    }
    return sent;
}

/** Account deletion: their events (with tickets), their tickets (places freed), staff roles. */
export async function deleteUserEventData(uid: string) {
    const own = await db.collection('events').where('organiserId', '==', uid).get();
    for (const d of own.docs) await deleteEvent(d.id);
    const tickets = await db.collection('event_tickets').where('attendeeId', '==', uid).get();
    for (const t of tickets.docs) {
        const td = t.data();
        await db.runTransaction(async tx => {
            const evRef = db.collection('events').doc(td.eventId);
            const ev = await tx.get(evRef);
            tx.delete(t.ref);
            if (ev.exists && td.status === 'active') {
                const types = (ev.data()!.ticketTypes || []).map((tt: any) => tt.id === td.ticketTypeId ? { ...tt, sold: Math.max(0, (tt.sold || 0) - 1) } : tt);
                tx.update(evRef, {
                    ticketTypes: types,
                    registeredCount: FieldValue.increment(-1),
                    ...(td.checkedInAt ? { checkedInCount: FieldValue.increment(-1) } : {}),
                });
            }
        });
    }
    const staffing = await db.collection('events').where('staffIds', 'array-contains', uid).get();
    for (const d of staffing.docs) await d.ref.update({ staffIds: FieldValue.arrayRemove(uid) });
}

export default router;
