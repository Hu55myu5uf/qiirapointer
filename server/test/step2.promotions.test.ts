import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';
import { invalidatePromotions } from '../src/utils/promotions';

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
const admin = () => bearer('admin1');

async function seedPost(id: string, extra: Record<string, any> = {}) {
    await fakeDb.collection('posts').doc(id).set({
        authorId: 'shop1', vendorId: 'shop1', authorType: 'vendor', type: 'post', caption: 'Fresh bread daily',
        mediaUrls: ['https://firebasestorage.googleapis.com/v0/b/x/o/p.jpg'], createdAt: new Date().toISOString(), ...extra,
    });
}

async function create(body: Record<string, any>) {
    return api().post('/api/promotions/admin').set('Authorization', admin()).send(body);
}

async function createPaid(body: Record<string, any>) {
    const res = await create(body);
    expect(res.status).toBe(201);
    const pay = await api().post(`/api/promotions/admin/${res.body.promotion.id}/confirm-payment`).set('Authorization', admin())
        .send({ method: 'complimentary' });
    return { id: res.body.promotion.id as string, pay };
}

beforeEach(async () => {
    invalidatePromotions();
    await seedUser('admin1', 'admin');
    await seedUser('shop1', 'vendor', { businessName: 'Mama Bakery' });
    await seedUser('user1', 'client');
    await seedPost('post1');
    await seedPost('video1', { type: 'showcase' });
});
afterEach(() => { delete process.env.PROMOTIONS_ENABLED; });

describe('promotions: admin only', () => {
    it('ordinary users and vendors cannot use the admin routes', async () => {
        for (const uid of ['user1', 'shop1']) {
            const res = await api().get('/api/promotions/admin').set('Authorization', bearer(uid));
            expect(res.status).toBe(403);
        }
        expect((await api().post('/api/promotions/admin').send({})).status).toBe(401);
    });

    it('meta lists placements with limits and suggested prices', async () => {
        const res = await api().get('/api/promotions/admin/meta').set('Authorization', admin());
        expect(res.status).toBe(200);
        expect(res.body.enabled).toBe(false);
        const home = res.body.placements.find((p: any) => p.key === 'home_banner');
        expect(home.limit).toBe(3);
        expect(home.prices.days7).toBe(5000);
    });
});

describe('promotions: creating', () => {
    it('a sponsored post starts as awaiting payment and records who it is for', async () => {
        const res = await create({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(0), endAt: iso(7), price: 2500 });
        expect(res.status).toBe(201);
        const p = res.body.promotion;
        expect(p.state).toBe('awaiting_payment');
        expect(p.vendorId).toBe('shop1');
        expect(p.vendorName).toBe('Mama Bakery');
        expect(p.target.title).toMatch(/bread/);
        expect(p.log[0].action).toBe('created');
    });

    it('checks the placement, the promoted item and the dates', async () => {
        expect((await create({ type: 'post', placement: 'home_banner', targetId: 'post1', startAt: iso(0), endAt: iso(7) })).status).toBe(400);
        expect((await create({ type: 'showcase', placement: 'showcase', targetId: 'post1', startAt: iso(0), endAt: iso(7) })).body.error).toMatch(/Showcase videos/);
        expect((await create({ type: 'post', placement: 'feed', targetId: 'nope', startAt: iso(0), endAt: iso(7) })).status).toBe(404);
        expect((await create({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(7), endAt: iso(1) })).body.error).toMatch(/after the start/);
        expect((await create({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(-10), endAt: iso(-1) })).body.error).toMatch(/already passed/);
        expect((await create({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(0), endAt: iso(400) })).body.error).toMatch(/at most/);
        await seedPost('community1', { type: 'community', authorType: 'client' });
        expect((await create({ type: 'post', placement: 'feed', targetId: 'community1', startAt: iso(0), endAt: iso(7) })).body.error).toMatch(/business posts/);
    });

    it('banners need a picture from our storage and a title; links must exist', async () => {
        const base = { type: 'banner', placement: 'home_banner', startAt: iso(0), endAt: iso(7), title: 'Weekend sale' };
        expect((await create({ ...base, imageUrl: 'http://evil.example/x.jpg' })).body.error).toMatch(/picture/);
        expect((await create({ ...base, imageUrl: 'https://cdn.example/x.jpg', link: { kind: 'vendor', id: 'ghost' } })).status).toBe(404);
        const ok = await create({ ...base, imageUrl: 'https://cdn.example/x.jpg', link: { kind: 'vendor', id: 'shop1' } });
        expect(ok.status).toBe(201);
        expect(ok.body.promotion.link).toEqual({ kind: 'vendor', id: 'shop1' });
        expect((await create({ ...base, placement: 'category_banner', imageUrl: 'https://cdn.example/x.jpg' })).body.error).toMatch(/category/);
    });

    it('only approved events can be featured', async () => {
        await fakeDb.collection('events').doc('ev1').set({ title: 'Lagos Food Fair', status: 'pending', organiserId: 'shop1' });
        expect((await create({ type: 'event', placement: 'events_featured', targetId: 'ev1', startAt: iso(0), endAt: iso(7) })).status).toBe(400);
        await fakeDb.collection('events').doc('ev1').update({ status: 'approved' });
        const ok = await create({ type: 'event', placement: 'events_featured', targetId: 'ev1', startAt: iso(0), endAt: iso(7) });
        expect(ok.status).toBe(201);
        expect(ok.body.promotion.target.title).toBe('Lagos Food Fair');
    });
});

describe('promotions: payment and states', () => {
    it('a bank transfer needs the amount and a reference; then it is live', async () => {
        const res = await create({ type: 'vendor', placement: 'featured_vendors', targetId: 'shop1', startAt: iso(0), endAt: iso(30) });
        const id = res.body.promotion.id;
        const url = `/api/promotions/admin/${id}/confirm-payment`;
        expect((await api().post(url).set('Authorization', admin()).send({ method: 'cash' })).status).toBe(400);
        expect((await api().post(url).set('Authorization', admin()).send({ method: 'bank_transfer', amountNaira: 8000 })).body.error).toMatch(/reference/);
        const ok = await api().post(url).set('Authorization', admin()).send({ method: 'bank_transfer', amountNaira: 8000, reference: 'GTB 12345' });
        expect(ok.status).toBe(200);
        expect(ok.body.promotion.state).toBe('live');
        expect(ok.body.promotion.payment).toMatchObject({ method: 'bank_transfer', amountNaira: 8000, reference: 'GTB 12345', confirmedBy: 'admin1' });
        expect((await api().post(url).set('Authorization', admin()).send({ method: 'complimentary' })).status).toBe(400);
    });

    it('future dates are scheduled; pause, resume, end and cancel work and are logged', async () => {
        const { id } = await createPaid({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(2), endAt: iso(9) });
        const get = async () => (await api().get(`/api/promotions/admin/${id}`).set('Authorization', admin())).body.promotion;
        expect((await get()).state).toBe('scheduled');
        expect((await api().post(`/api/promotions/admin/${id}/pause`).set('Authorization', admin())).status).toBe(200);
        expect((await get()).state).toBe('paused');
        expect((await api().post(`/api/promotions/admin/${id}/resume`).set('Authorization', admin())).status).toBe(200);
        expect((await api().post(`/api/promotions/admin/${id}/end`).set('Authorization', admin())).status).toBe(200);
        const ended = await get();
        expect(ended.state).toBe('ended');
        expect(ended.log.map((l: any) => l.action)).toEqual(['created', 'payment confirmed', 'paused', 'resumed', 'ended early']);
        expect((await api().put(`/api/promotions/admin/${id}`).set('Authorization', admin()).send({ notes: 'x' })).status).toBe(400);

        const other = await create({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(0), endAt: iso(5) });
        const oid = other.body.promotion.id;
        expect((await api().post(`/api/promotions/admin/${oid}/cancel`).set('Authorization', admin()).send({})).body.error).toMatch(/reason/);
        const c = await api().post(`/api/promotions/admin/${oid}/cancel`).set('Authorization', admin()).send({ reason: 'Vendor changed mind' });
        expect(c.body.refundDue).toBe(false);
    });

    it('lists by state', async () => {
        await createPaid({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(0), endAt: iso(7) });
        await create({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(0), endAt: iso(7) });
        const live = await api().get('/api/promotions/admin?state=live').set('Authorization', admin());
        const waiting = await api().get('/api/promotions/admin?state=awaiting_payment').set('Authorization', admin());
        expect(live.body.promotions).toHaveLength(1);
        expect(waiting.body.promotions).toHaveLength(1);
    });
});

describe('promotions: no overselling', () => {
    it('refuses a fourth home banner for overlapping dates, allows it for later dates', async () => {
        const banner = (s: number, e: number) => ({ type: 'banner', placement: 'home_banner', title: 'Sale', imageUrl: 'https://cdn.example/b.jpg', startAt: iso(s), endAt: iso(e) });
        for (let i = 0; i < 3; i++) expect((await createPaid(banner(0, 7))).pay.status).toBe(200);
        const fourth = await createPaid(banner(3, 10));
        expect(fourth.pay.status).toBe(409);
        expect(fourth.pay.body.error).toMatch(/All 3 places/);
        expect((await createPaid(banner(8, 15))).pay.status).toBe(200);
    });

    it('category places are counted per category', async () => {
        const top = (cat: string) => ({ type: 'vendor', placement: 'explore_top', targetId: 'shop1', category: cat, startAt: iso(0), endAt: iso(7) });
        for (let i = 0; i < 3; i++) expect((await createPaid(top('Food'))).pay.status).toBe(200);
        expect((await createPaid(top('Food'))).pay.status).toBe(409);
        expect((await createPaid(top('Fashion'))).pay.status).toBe(200);
    });

    it('resuming a paused one checks the place is still free', async () => {
        const banner = { type: 'banner', placement: 'home_banner', title: 'Sale', imageUrl: 'https://cdn.example/b.jpg', startAt: iso(0), endAt: iso(7) };
        const first = await createPaid(banner);
        await api().post(`/api/promotions/admin/${first.id}/pause`).set('Authorization', admin());
        for (let i = 0; i < 3; i++) expect((await createPaid(banner)).pay.status).toBe(200);
        expect((await api().post(`/api/promotions/admin/${first.id}/resume`).set('Authorization', admin())).status).toBe(409);
    });
});

describe('promotions: what the app sees', () => {
    it('nothing is shown while switched off; live ones only once switched on, without payment details', async () => {
        await createPaid({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(0), endAt: iso(7) });
        await createPaid({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(3), endAt: iso(7) }); // scheduled
        await create({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(0), endAt: iso(7) });     // unpaid

        const off = await api().get('/api/promotions/live?placement=feed');
        expect(off.status).toBe(200);
        expect(off.body.promotions).toEqual([]);

        process.env.PROMOTIONS_ENABLED = 'yes';
        invalidatePromotions();
        const on = await api().get('/api/promotions/live?placement=feed');
        expect(on.body.promotions).toHaveLength(1);
        const item = on.body.promotions[0];
        expect(item).toMatchObject({ type: 'post', targetId: 'post1', sponsored: true });
        expect(item.payment).toBeUndefined();
        expect(item.log).toBeUndefined();
        expect(item.notes).toBeUndefined();

        expect((await api().get('/api/promotions/live?placement=nowhere')).status).toBe(400);
    });

    it('a paused promotion disappears straight away', async () => {
        process.env.PROMOTIONS_ENABLED = 'yes';
        const { id } = await createPaid({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(0), endAt: iso(7) });
        expect((await api().get('/api/promotions/live?placement=feed')).body.promotions).toHaveLength(1);
        await api().post(`/api/promotions/admin/${id}/pause`).set('Authorization', admin());
        expect((await api().get('/api/promotions/live?placement=feed')).body.promotions).toHaveLength(0);
    });
});

describe('promotions: shown with their items (step 4)', () => {
    beforeEach(() => { process.env.PROMOTIONS_ENABLED = 'yes'; });

    it('sponsored posts come with the post to draw; deleted or blocked ones are left out', async () => {
        await createPaid({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(0), endAt: iso(7) });
        const res = await api().get('/api/promotions/live?placement=feed');
        expect(res.body.promotions[0].item).toMatchObject({ id: 'post1', caption: 'Fresh bread daily', vendorName: 'Mama Bakery' });
        expect(res.body.promotions[0].item.likedBy).toBeUndefined();

        await fakeDb.collection('users').doc('user1').update({ blockedUserIds: ['shop1'] });
        const blocked = await api().get('/api/promotions/live?placement=feed').set('Authorization', bearer('user1'));
        expect(blocked.body.promotions).toHaveLength(0);

        await fakeDb.collection('posts').doc('post1').delete();
        invalidatePromotions();
        expect((await api().get('/api/promotions/live?placement=feed')).body.promotions).toHaveLength(0);
    });

    it('top-of-Explore: a category view shows its own and general ones; the general view only general ones', async () => {
        await createPaid({ type: 'vendor', placement: 'explore_top', targetId: 'shop1', category: 'Food', startAt: iso(0), endAt: iso(7) });
        await createPaid({ type: 'vendor', placement: 'explore_top', targetId: 'shop1', startAt: iso(0), endAt: iso(7) });
        const general = await api().get('/api/promotions/live?placement=explore_top');
        const food = await api().get('/api/promotions/live?placement=explore_top&category=Food');
        const fashion = await api().get('/api/promotions/live?placement=explore_top&category=Fashion');
        expect(general.body.promotions).toHaveLength(1);
        expect(food.body.promotions).toHaveLength(2);
        expect(fashion.body.promotions).toHaveLength(1);
        expect(food.body.promotions[0].item.businessName).toBe('Mama Bakery');
    });

    it('a featured-event promotion makes the event featured in the Events list while it runs', async () => {
        const event = { title: 'Lagos Food Fair', status: 'approved', organiserId: 'shop1', category: 'Community Events', startAt: iso(5), endAt: iso(6), ticketTypes: [] };
        await fakeDb.collection('events').doc('ev1').set(event);
        expect((await api().get('/api/events?featured=1')).body.events).toHaveLength(0);
        await createPaid({ type: 'event', placement: 'events_featured', targetId: 'ev1', startAt: iso(0), endAt: iso(4) });
        const res = await api().get('/api/events?featured=1');
        expect(res.body.events.map((e: any) => e.id)).toEqual(['ev1']);
        expect(res.body.events[0].featured).toBe(true);

        delete process.env.PROMOTIONS_ENABLED;
        invalidatePromotions();
        expect((await api().get('/api/events?featured=1')).body.events).toHaveLength(0);
    });

    it('banners come with their picture and title', async () => {
        await createPaid({ type: 'banner', placement: 'home_banner', title: 'Weekend sale', imageUrl: 'https://cdn.example/b.jpg', link: { kind: 'vendor', id: 'shop1' }, startAt: iso(0), endAt: iso(7) });
        const res = await api().get('/api/promotions/live?placement=home_banner');
        expect(res.body.promotions[0]).toMatchObject({ title: 'Weekend sale', imageUrl: 'https://cdn.example/b.jpg', link: { kind: 'vendor', id: 'shop1' } });
    });
});

describe('promotions: views and taps (step 6)', () => {
    it('counts views and taps for live promotions only, per day too', async () => {
        process.env.PROMOTIONS_ENABLED = 'yes';
        const { id } = await createPaid({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(0), endAt: iso(7) });
        const scheduled = await createPaid({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(2), endAt: iso(7) });

        const res = await api().post('/api/promotions/track').send({ seen: [id, id, scheduled.id, 'nope'], taps: [id] });
        expect(res.status).toBe(200);
        expect(res.body.counted).toBe(1);
        await api().post('/api/promotions/track').send({ seen: [id] });

        const p = (await api().get(`/api/promotions/admin/${id}`).set('Authorization', admin())).body.promotion;
        expect(p.impressions).toBe(2);
        expect(p.taps).toBe(1);
        const day = new Date().toISOString().slice(0, 10);
        expect(p.daily[day]).toEqual({ seen: 2, taps: 1 });
        const s = (await api().get(`/api/promotions/admin/${scheduled.id}`).set('Authorization', admin())).body.promotion;
        expect(s.impressions).toBe(0);
    });

    it('nothing is counted while switched off, and junk is ignored', async () => {
        const { id } = await createPaid({ type: 'post', placement: 'feed', targetId: 'post1', startAt: iso(0), endAt: iso(7) });
        expect((await api().post('/api/promotions/track').send({ seen: [id] })).body.counted).toBe(0);
        expect((await api().post('/api/promotions/track').send({ seen: 'x', taps: [{ a: 1 }] })).body.counted).toBe(0);
    });
});
