import { describe, it, expect, beforeEach } from 'vitest';
import { api, bearer, seedUser } from './helpers';

const DAY = 24 * 60 * 60 * 1000;
const iso = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const create = (body: Record<string, any>) => api().post('/api/announcements/admin').set('Authorization', bearer('admin1')).send(body);
const base = { title: 'Happy New Year!', message: 'Thank you for being part of Pointer in 2026.', emoji: '🎆', audience: 'all', startAt: iso(-0.01), endAt: iso(3) };

beforeEach(async () => {
    await seedUser('admin1', 'admin');
    await seedUser('ada', 'client');
    await seedUser('shop1', 'vendor');
});

describe('announcements', () => {
    it('only admins can create or list them', async () => {
        expect((await api().post('/api/announcements/admin').set('Authorization', bearer('ada')).send(base)).status).toBe(403);
        expect((await api().get('/api/announcements/admin').set('Authorization', bearer('shop1'))).status).toBe(403);
        expect((await api().post('/api/announcements/admin').send(base)).status).toBe(401);
    });

    it('everyone (guests too) sees a current "everyone" announcement', async () => {
        const res = await create(base);
        expect(res.status).toBe(201);
        for (const auth of [undefined, bearer('ada'), bearer('shop1')]) {
            const req = api().get('/api/announcements/active');
            const out = await (auth ? req.set('Authorization', auth) : req);
            expect(out.body.announcements.map((a: any) => a.title)).toEqual(['Happy New Year!']);
            expect(out.body.announcements[0].createdBy).toBeUndefined();
        }
    });

    it('respects the audience and the dates', async () => {
        await create({ ...base, title: 'For vendors', audience: 'vendors' });
        await create({ ...base, title: 'Later', startAt: iso(1), endAt: iso(2) });
        const ada = await api().get('/api/announcements/active').set('Authorization', bearer('ada'));
        const shop = await api().get('/api/announcements/active').set('Authorization', bearer('shop1'));
        const guest = await api().get('/api/announcements/active');
        expect(ada.body.announcements).toHaveLength(0);
        expect(shop.body.announcements.map((a: any) => a.title)).toEqual(['For vendors']);
        expect(guest.body.announcements).toHaveLength(0);

        const list = await api().get('/api/announcements/admin').set('Authorization', bearer('admin1'));
        expect(list.body.announcements.map((a: any) => a.state).sort()).toEqual(['scheduled', 'showing']);
    });

    it('ending one stops it straight away', async () => {
        const { body } = await create(base);
        await api().post(`/api/announcements/admin/${body.announcement.id}/end`).set('Authorization', bearer('admin1'));
        expect((await api().get('/api/announcements/active')).body.announcements).toHaveLength(0);
    });

    it('checks the content and dates', async () => {
        expect((await create({ ...base, title: '' })).body.error).toMatch(/title/);
        expect((await create({ ...base, audience: 'kids' })).body.error).toMatch(/who/);
        expect((await create({ ...base, endAt: iso(-1) })).status).toBe(400);
        expect((await create({ ...base, endAt: iso(90) })).body.error).toMatch(/at most/);
        expect((await create({ ...base, imageUrl: 'http://x/y.jpg' })).body.error).toMatch(/picture/);
    });
});
