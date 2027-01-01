import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';
import { invalidatePromotions, quotePrice } from '../src/utils/promotions';

async function seed() {
    await seedUser('admin1', 'admin');
    await seedUser('shop1', 'vendor', { businessName: 'Mama Bakery' });
    await fakeDb.collection('posts').doc('post1').set({
        authorId: 'shop1', vendorId: 'shop1', authorType: 'vendor', type: 'post', caption: 'Fresh bread', createdAt: new Date().toISOString(),
    });
}
const ask = (body: Record<string, any>) => api().post('/api/promotions/requests').set('Authorization', bearer('shop1')).send(body);

beforeEach(async () => { invalidatePromotions(); await seed(); process.env.PROMOTION_REQUESTS_ENABLED = 'yes'; });
afterEach(() => { delete process.env.PROMOTION_REQUESTS_ENABLED; delete process.env.PROMOTION_PRICES_VISIBLE; });

describe('custom promotion length', () => {
    it('7 and 30 days cost the package price; the price per day only goes down with length', () => {
        expect(quotePrice('feed', 7)).toBe(2500);
        expect(quotePrice('feed', 30)).toBe(7000);
        let lastPerDay = Infinity;
        for (let d = 1; d <= 60; d++) {
            const perDay = quotePrice('feed', d) / d;
            expect(perDay).toBeLessThanOrEqual(lastPerDay + 50 / d); // allow the ₦50 rounding
            lastPerDay = Math.min(lastPerDay, perDay);
        }
        expect(quotePrice('feed', 10) % 50).toBe(0);
    });

    it('options offer custom days; the cost per day is hidden unless switched on', async () => {
        let opt = (await api().get('/api/promotions/requests/options')).body;
        expect(opt.customDays).toEqual({ min: 1, max: 60 });
        expect(opt.pricesVisible).toBe(false);
        process.env.PROMOTION_PRICES_VISIBLE = 'yes';
        opt = (await api().get('/api/promotions/requests/options')).body;
        expect(opt.pricesVisible).toBe(true);
    });

    it('a 10-day request is accepted and priced from the rate card', async () => {
        const res = await ask({ type: 'post', targetId: 'post1', days: 10 });
        expect(res.status).toBe(201);
        expect(res.body.request.days).toBe(10);
        const acc = await api().post('/api/promotions/admin/requests/post_post1/accept').set('Authorization', bearer('admin1')).send({});
        expect(acc.status).toBe(200);
        const promo = acc.body.promotion;
        expect(promo.price).toBe(quotePrice('feed', 10));
        const lengthDays = (new Date(promo.endAt).getTime() - new Date(promo.startAt).getTime()) / 86_400_000;
        expect(Math.round(lengthDays)).toBe(10);
    });
});
