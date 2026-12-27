import { describe, it, expect, beforeEach } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';

const token = (n: string) => `ExponentPushToken[abcdefghij${n}]`;
const admin = () => bearer('admin1');
const send = (body: Record<string, any>) => api().post('/api/promotions/admin/push').set('Authorization', admin()).send(body);
const base = { title: 'Weekend sale', body: '20% off at Mama Bakery this weekend', payment: { method: 'complimentary' } };

beforeEach(async () => {
    await seedUser('admin1', 'admin', { pushToken: token('admin') });
    await seedUser('shop1', 'vendor', { businessName: 'Mama Bakery', pushToken: token('shop1') });
    await seedUser('shop2', 'vendor', { businessName: 'Ade Tailors', category: 'Fashion', pushToken: token('shop2') });
    await seedUser('ada', 'client', { pushToken: token('ada') });
    await seedUser('bayo', 'client', { pushToken: token('bayo') });
    await seedUser('chi', 'client', {});                                   // no phone registered
});

describe('step 7: "Promotional notifications" setting', () => {
    it('users can turn it off and on for themselves; only true/false is accepted', async () => {
        const off = await api().put('/api/auth/user/ada').set('Authorization', bearer('ada')).send({ promoPushOptOut: true });
        expect(off.status).toBe(200);
        expect((await fakeDb.collection('users').doc('ada').get()).data()!.promoPushOptOut).toBe(true);
        expect((await api().put('/api/auth/user/ada').set('Authorization', bearer('ada')).send({ promoPushOptOut: 'no' })).status).toBe(400);
        expect((await api().put('/api/auth/user/ada').set('Authorization', bearer('bayo')).send({ promoPushOptOut: false })).status).toBe(403);
    });
});

describe('step 8: push campaigns', () => {
    it('only admins can preview or send', async () => {
        expect((await api().post('/api/promotions/admin/push/preview').set('Authorization', bearer('shop1')).send({ audience: { kind: 'all' } })).status).toBe(403);
        expect((await api().post('/api/promotions/admin/push').set('Authorization', bearer('ada')).send(base)).status).toBe(403);
    });

    it('preview counts who it would reach and why others are left out', async () => {
        await fakeDb.collection('users').doc('bayo').update({ promoPushOptOut: true });
        const res = await api().post('/api/promotions/admin/push/preview').set('Authorization', admin()).send({ audience: { kind: 'clients' } });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ reach: 1, total: 3, optedOut: 1, noPhone: 1 });
    });

    it('sends now, skips opted-out people and the admin, and allows one promotional push a day', async () => {
        await fakeDb.collection('users').doc('bayo').update({ promoPushOptOut: true });
        const first = await send({ ...base, audience: { kind: 'all' }, link: { kind: 'vendor', id: 'shop1' } });
        expect(first.status).toBe(201);
        expect(first.body.campaign.counts).toMatchObject({ reach: 3, sent: 3, optedOut: 1, noPhone: 1 }); // ada, shop1, shop2
        expect(first.body.campaign.vendorId).toBe('shop1');
        expect((await fakeDb.collection('users').doc('ada').get()).data()!.lastPromoPushAt).toBeTruthy();
        expect((await fakeDb.collection('users').doc('admin1').get()).data()!.lastPromoPushAt).toBeUndefined();

        const again = await send({ ...base, audience: { kind: 'all' } });
        expect(again.status).toBe(400);
        expect(again.body.error).toMatch(/Nobody/);

        const list = await api().get('/api/promotions/admin/push').set('Authorization', admin());
        expect(list.body.campaigns).toHaveLength(1);
    });

    it('people who saved a store, or a store in a category; blockers of the vendor are skipped', async () => {
        await fakeDb.collection('favorites').doc('ada_shop2').set({ clientId: 'ada', vendorId: 'shop2' });
        await fakeDb.collection('favorites').doc('bayo_shop1').set({ clientId: 'bayo', vendorId: 'shop1' });
        const store = await api().post('/api/promotions/admin/push/preview').set('Authorization', admin()).send({ audience: { kind: 'saved_store', vendorId: 'shop2' } });
        expect(store.body.reach).toBe(1);
        const fashion = await api().post('/api/promotions/admin/push/preview').set('Authorization', admin()).send({ audience: { kind: 'saved_category', category: 'Fashion' } });
        expect(fashion.body.reach).toBe(1);

        await fakeDb.collection('users').doc('ada').update({ blockedUserIds: ['shop2'] });
        const blocked = await api().post('/api/promotions/admin/push/preview').set('Authorization', admin())
            .send({ audience: { kind: 'saved_store', vendorId: 'shop2' }, vendorId: 'shop2' });
        expect(blocked.body.reach).toBe(0);
    });

    it('checks the message, the audience, the link and the payment', async () => {
        expect((await send({ ...base, title: 'x', audience: { kind: 'all' } })).body.error).toMatch(/title/);
        expect((await send({ ...base, audience: { kind: 'everyone' } })).body.error).toMatch(/who/);
        expect((await send({ ...base, audience: { kind: 'saved_store' } })).body.error).toMatch(/store/);
        expect((await send({ ...base, audience: { kind: 'all' }, link: { kind: 'vendor', id: 'ghost' } })).status).toBe(404);
        expect((await send({ ...base, audience: { kind: 'all' }, payment: { method: 'bank_transfer', amountNaira: 3000 } })).body.error).toMatch(/reference/);
        const paid = await send({ ...base, audience: { kind: 'vendors' }, payment: { method: 'bank_transfer', amountNaira: 3000, reference: 'GTB 1' } });
        expect(paid.status).toBe(201);
        expect(paid.body.campaign.payment).toEqual({ method: 'bank_transfer', amountNaira: 3000, reference: 'GTB 1' });
    });
});
