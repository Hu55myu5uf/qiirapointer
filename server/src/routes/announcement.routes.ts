import { Router, Request, Response } from 'express';
import { db } from '../config/firebase';
import { authenticateUser, optionalAuthenticateUser, requireAdmin } from '../utils/authMiddleware';
import { usableImage } from '../utils/profiles';
import { writeLimiter } from '../utils/rateLimiter';

/**
 * Announcements: a message from Pointer that pops up once on each phone when the app is opened
 * (New Year, Eid, Christmas, Independence Day, news). Admin writes it, chooses who sees it and for
 * how long. The app remembers on the phone which ones were already shown.
 *
 *   announcements/{id}  title, message, emoji, imageUrl, buttonText, audience (all|clients|vendors),
 *                       startAt, endAt, createdBy, createdAt, endedAt?
 */

const router = Router();

class AnnouncementError extends Error {
    constructor(public status: number, message: string) { super(message); }
}
const need = (ok: unknown, message: string, status = 400) => { if (!ok) throw new AnnouncementError(status, message); };
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const ms = (iso: unknown) => (typeof iso === 'string' ? Date.parse(iso) : NaN);
const DAY = 24 * 60 * 60 * 1000;
export const AUDIENCES = ['all', 'clients', 'vendors'] as const;
const MAX_DAYS = 60;

function fail(res: Response, e: any, what: string) {
    if (e instanceof AnnouncementError) return res.status(e.status).json({ error: e.message });
    console.error(`${what} error:`, e);
    return res.status(500).json({ error: `Failed to ${what.toLowerCase()}` });
}

let cache: { at: number; items: any[] } | null = null;
const CACHE_MS = 60 * 1000;

/** Announcements that have not ended yet (from a short cache). */
async function current(): Promise<any[]> {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.items;
    const snap = await db.collection('announcements').where('endAt', '>', new Date().toISOString()).get();
    const items = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
    cache = { at: Date.now(), items };
    return items;
}

const publicShape = (a: any) => ({
    id: a.id, title: a.title, message: a.message, emoji: a.emoji || '', imageUrl: a.imageUrl || null,
    buttonText: a.buttonText || 'OK', startAt: a.startAt, endAt: a.endAt,
});

/**
 * @route GET /api/announcements/active — what the app should pop up now for this person.
 *        Guests see only "everyone" announcements.
 */
router.get('/active', optionalAuthenticateUser, async (req: Request, res: Response) => {
    try {
        const now = Date.now();
        const role = req.user?.role;
        const list = (await current()).filter(a =>
            !a.endedAt && ms(a.startAt) <= now && now < ms(a.endAt) &&
            (a.audience === 'all' || (a.audience === 'clients' && role === 'client') || (a.audience === 'vendors' && role === 'vendor')))
            .sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
        res.json({ announcements: list.map(publicShape) });
    } catch (e) { fail(res, e, 'Load announcements'); }
});

// ------------------------------------------------------------------ admin

const admin = Router();
admin.use(authenticateUser, requireAdmin);

/** @route GET /api/announcements/admin — all announcements, newest first */
admin.get('/', async (_req: Request, res: Response) => {
    try {
        const snap = await db.collection('announcements').orderBy('createdAt', 'desc').limit(100).get();
        const now = Date.now();
        res.json({
            announcements: snap.docs.map(d => {
                const a: any = { id: d.id, ...d.data() };
                const state = a.endedAt || now >= ms(a.endAt) ? 'ended' : now < ms(a.startAt) ? 'scheduled' : 'showing';
                return { ...a, state };
            }),
        });
    } catch (e) { fail(res, e, 'Load announcements'); }
});

/**
 * @route POST /api/announcements/admin
 * @body  title, message, emoji?, imageUrl?, buttonText?, audience, startAt, endAt
 */
admin.post('/', writeLimiter, async (req: Request, res: Response) => {
    try {
        const b = req.body || {};
        const title = str(b.title, 80), message = str(b.message, 600);
        need(title.length >= 2, 'Write a title');
        need(message.length >= 2, 'Write the message');
        const audience = String(b.audience || 'all');
        need((AUDIENCES as readonly string[]).includes(audience), 'Choose who should see it');
        const s = ms(b.startAt), e = ms(b.endAt);
        need(Number.isFinite(s) && Number.isFinite(e), 'Choose when it starts and ends');
        need(e > s, 'The end must be after the start');
        need(e > Date.now(), 'The end has already passed');
        need(e - s <= MAX_DAYS * DAY, `An announcement can show for at most ${MAX_DAYS} days`);
        const imageUrl = b.imageUrl ? usableImage(b.imageUrl) : '';
        need(!b.imageUrl || imageUrl, 'The picture could not be used; upload it again');

        const now = new Date().toISOString();
        const record = {
            title, message, emoji: str(b.emoji, 8), imageUrl: imageUrl || null,
            buttonText: str(b.buttonText, 30) || 'OK', audience,
            startAt: new Date(s).toISOString(), endAt: new Date(e).toISOString(),
            createdBy: req.user!.uid, createdAt: now,
        };
        const ref = await db.collection('announcements').add(record);
        cache = null;
        res.status(201).json({ announcement: { id: ref.id, ...record } });
    } catch (e) { fail(res, e, 'Create announcement'); }
});

/** @route POST /api/announcements/admin/:id/end — stop showing it now */
admin.post('/:id/end', writeLimiter, async (req: Request, res: Response) => {
    try {
        const ref = db.collection('announcements').doc(String(req.params.id));
        const doc = await ref.get();
        need(doc.exists, 'Announcement not found', 404);
        await ref.update({ endedAt: new Date().toISOString(), endedBy: req.user!.uid });
        cache = null;
        res.json({ message: 'Ended' });
    } catch (e) { fail(res, e, 'End announcement'); }
});

router.use('/admin', admin);

export default router;
