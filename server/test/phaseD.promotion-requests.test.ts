import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';
import { invalidatePromotions } from '../src/utils/promotions';

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
const admin = () => bearer('admin1');

async function seed() {
    await seedUser('admin1', 'admin');
    await seedUser('shop1', 'vendor', { businessName: 'Mama Bakery' });
    await seedUser('shop2', 'vendor', { businessName: 'Other Shop' });
    await seedUser('user1', 'client');
    const now = new Date().toISOString();
    await fakeDb.collection('posts').doc('post1').set({
        authorId: 'shop1', vendorId: 'shop1', authorType: 'vendor', type: 'post', caption: 'Fresh bread daily', createdAt: now,
    });
    await fakeDb.collection('posts').doc('video1').set({
        authorId: 'shop1', vendorId: 'shop1', authorType: 'vendor', type: 'showcase', caption: 'Watch us bake', createdAt: now,
    });
    await fakeDb.collection('events').doc('ev1').set({
        organiserId: 'shop1', title: 'Bread fair', status: 'pending', startAt: iso(5), endAt: iso(6), createdAt: now,
    });
    await fakeDb.collection('listings').doc('home1').set({
        ownerId: 'shop1', title: '2-bed flat in Yaba', status: 'available', price: 1500000, pricePeriod: 'year', purpose: 'rent',
        area: 'Yaba', state: 'Lagos', photos: ['https://cdn.example/h.jpg'], expiresAt: iso(20), createdAt: now,
    });
    await fakeDb.collection('communities').doc('com1').set({
        ownerId: 'shop1', name: 'Lagos Bakers', category: 'Food', status: 'verified', memberCount: 4, image: '', createdAt: now,
    });
}

const ask = (uid: string, body: Record<string, any>) =>
    api().post('/api/promotions/requests').set('Authorization', bearer(uid)).send(body);

beforeEach(async () => { invalidatePromotions(); await seed(); });
afterEach(() => { delete process.env.PROMOTION_REQUESTS_ENABLED; delete process.env.PROMOTIONS_ENABLED; });

describe('promotion requests: switched off by default', () => {
    it('options say off and asking is refused', async () => {
        const opt = await api().get('/api/promotions/requests/options');
        expect(opt.status).toBe(200);
        expect(opt.body).toEqual({ enabled: false, days: [], prices: {}, customDays: null, pricesVisible: false });
        const res = await ask('shop1', { type: 'post', targetId: 'post1', days: 7 });
        expect(res.status).toBe(403);
        expect(await fakeDb.collection('promotion_requests').doc('post_post1').get().then(d => d.exists)).toBe(false);
    });

    it('signed-out people cannot ask', async () => {
        process.env.PROMOTION_REQUESTS_ENABLED = 'yes';
        expect((await api().post('/api/promotions/requests').send({ type: 'post', targetId: 'post1', days: 7 })).status).toBe(401);
    });
});

describe('promotion requests: switched on', () => {
    beforeEach(() => { process.env.PROMOTION_REQUESTS_ENABLED = 'yes'; });

    it('options list the lengths and the rate card for each kind', async () => {
        const opt = (await api().get('/api/promotions/requests/options')).body;
        expect(opt.enabled).toBe(true);
        expect(opt.days).toEqual([7, 30]);
        expect(opt.prices.post).toEqual({ days7: 2500, days30: 7000 });
        expect(opt.prices.listing.days7).toBeGreaterThan(0);
        expect(opt.prices.community.days30).toBeGreaterThan(0);
    });

    it('owners can ask for each kind of item; one request per item at a time', async () => {
        for (const [type, targetId] of [['post', 'post1'], ['showcase', 'video1'], ['event', 'ev1'], ['listing', 'home1'], ['community', 'com1']]) {
            const res = await ask('shop1', { type, targetId, days: 7, note: 'please' });
            expect(res.status, `${type}`).toBe(201);
            expect(res.body.request.status).toBe('pending');
        }
        expect((await ask('shop1', { type: 'post', targetId: 'post1', days: 30 })).status).toBe(409);
    });

    it('nobody can ask to promote someone else\'s item, and the input is checked', async () => {
        expect((await ask('shop2', { type: 'post', targetId: 'post1', days: 7 })).status).toBe(403);
        expect((await ask('user1', { type: 'listing', targetId: 'home1', days: 7 })).status).toBe(403);
        expect((await ask('shop1', { type: 'post', targetId: 'post1', days: 0 })).status).toBe(400);
        expect((await ask('shop1', { type: 'post', targetId: 'post1', days: 61 })).status).toBe(400);
        expect((await ask('shop1', { type: 'post', targetId: 'post1', days: 2.5 })).status).toBe(400);
        expect((await ask('shop1', { type: 'banner', targetId: 'post1', days: 7 })).status).toBe(400);
        expect((await ask('shop1', { type: 'post', targetId: '../x', days: 7 })).status).toBe(400);
        expect((await ask('shop1', { type: 'post', targetId: 'ghost', days: 7 })).status).toBe(404);
        expect((await ask('shop1', { type: 'showcase', targetId: 'post1', days: 7 })).body.error).toMatch(/Showcase videos/);
    });

    it('only admins see and answer requests', async () => {
        await ask('shop1', { type: 'post', targetId: 'post1', days: 7 });
        expect((await api().get('/api/promotions/admin/requests').set('Authorization', bearer('shop1'))).status).toBe(403);
        expect((await api().post('/api/promotions/admin/requests/post_post1/accept').set('Authorization', bearer('shop1'))).status).toBe(403);
        const list = await api().get('/api/promotions/admin/requests').set('Authorization', admin());
        expect(list.status).toBe(200);
        expect(list.body.requests).toHaveLength(1);
        expect(list.body.requests[0]).toMatchObject({ type: 'post', vendorName: 'Mama Bakery', suggestedPrice: 2500, state: 'pending' });
        expect(list.body.requests[0].target.title).toMatch(/bread/);
    });

    it('accepting creates a promotion awaiting payment for the days asked and tells the vendor', async () => {
        await ask('shop1', { type: 'listing', targetId: 'home1', days: 30 });
        const res = await api().post('/api/promotions/admin/requests/listing_home1/accept').set('Authorization', admin()).send({});
        expect(res.status).toBe(200);
        const p = res.body.promotion;
        expect(p).toMatchObject({ type: 'listing', placement: 'listings_featured', targetId: 'home1', vendorId: 'shop1', state: 'awaiting_payment', price: 8000 });
        expect(Date.parse(p.endAt) - Date.parse(p.startAt)).toBe(30 * DAY);
        const r = (await fakeDb.collection('promotion_requests').doc('listing_home1').get()).data() as any;
        expect(r.status).toBe('accepted');
        expect(r.promotionId).toBe(p.id);
        const notes = await fakeDb.collection('users').doc('shop1').collection('notifications').get();
        expect(notes.docs.some(d => /accepted/.test(d.data().title))).toBe(true);
        // Already answered
        expect((await api().post('/api/promotions/admin/requests/listing_home1/accept').set('Authorization', admin()).send({})).status).toBe(409);
    });

    it('an event must be approved before its request can be accepted', async () => {
        await ask('shop1', { type: 'event', targetId: 'ev1', days: 7 });
        const res = await api().post('/api/promotions/admin/requests/event_ev1/accept').set('Authorization', admin()).send({});
        expect(res.status).toBe(400);
        expect(res.body.error).toMatch(/approved/);
    });

    it('declining needs a reason, tells the vendor, and lets them ask again', async () => {
        await ask('shop1', { type: 'post', targetId: 'post1', days: 7 });
        expect((await api().post('/api/promotions/admin/requests/post_post1/decline').set('Authorization', admin()).send({})).status).toBe(400);
        const res = await api().post('/api/promotions/admin/requests/post_post1/decline').set('Authorization', admin()).send({ reason: 'Photo is blurry' });
        expect(res.status).toBe(200);
        const notes = await fakeDb.collection('users').doc('shop1').collection('notifications').get();
        expect(notes.docs.some(d => d.data().body === 'Photo is blurry')).toBe(true);
        expect((await ask('shop1', { type: 'post', targetId: 'post1', days: 30 })).status).toBe(201);
    });
});

describe('featured homes and communities', () => {
    async function createPaid(body: Record<string, any>) {
        const res = await api().post('/api/promotions/admin').set('Authorization', admin()).send({ startAt: iso(0), endAt: iso(7), ...body });
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        await api().post(`/api/promotions/admin/${res.body.promotion.id}/confirm-payment`).set('Authorization', admin()).send({ method: 'complimentary' });
        return res.body.promotion;
    }

    it('admins can feature an available home and a verified community', async () => {
        const home = await createPaid({ type: 'listing', placement: 'listings_featured', targetId: 'home1' });
        expect(home.target).toEqual({ title: '2-bed flat in Yaba', image: 'https://cdn.example/h.jpg' });
        const com = await createPaid({ type: 'community', placement: 'communities_featured', targetId: 'com1' });
        expect(com.target.title).toBe('Lagos Bakers');
    });

    it('a taken home or an unverified community cannot be featured', async () => {
        await fakeDb.collection('listings').doc('home1').update({ status: 'taken' });
        await fakeDb.collection('communities').doc('com1').update({ status: 'pending' });
        const a = await api().post('/api/promotions/admin').set('Authorization', admin())
            .send({ type: 'listing', placement: 'listings_featured', targetId: 'home1', startAt: iso(0), endAt: iso(7) });
        expect(a.status).toBe(400);
        const b = await api().post('/api/promotions/admin').set('Authorization', admin())
            .send({ type: 'community', placement: 'communities_featured', targetId: 'com1', startAt: iso(0), endAt: iso(7) });
        expect(b.body.error).toMatch(/verified/);
    });

    it('the app gets them with the item to draw, and drops a home once it is taken', async () => {
        process.env.PROMOTIONS_ENABLED = 'yes';
        await createPaid({ type: 'listing', placement: 'listings_featured', targetId: 'home1' });
        await createPaid({ type: 'community', placement: 'communities_featured', targetId: 'com1' });
        invalidatePromotions();
        const homes = (await api().get('/api/promotions/live?placement=listings_featured')).body.promotions;
        expect(homes).toHaveLength(1);
        expect(homes[0].item).toMatchObject({ id: 'home1', title: '2-bed flat in Yaba', price: 1500000, area: 'Yaba' });
        expect(homes[0].item.exactAddress).toBeUndefined();
        const coms = (await api().get('/api/promotions/live?placement=communities_featured')).body.promotions;
        expect(coms[0].item).toMatchObject({ id: 'com1', name: 'Lagos Bakers', memberCount: 4 });

        await fakeDb.collection('listings').doc('home1').update({ status: 'taken' });
        expect((await api().get('/api/promotions/live?placement=listings_featured')).body.promotions).toHaveLength(0);
    });
});
