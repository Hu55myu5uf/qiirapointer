import { describe, it, expect } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';

/** The Pointer admin account is not a business: hidden from Discover except for the admin. */
describe('admin store in Discover', () => {
    async function seed() {
        await seedUser('shop', 'vendor');
        await seedUser('boss', 'admin');
        await fakeDb.collection('vendors').doc('boss').set({ uid: 'boss', businessName: 'Pointer', category: 'Restaurant', verificationStatus: 'approved' });
        await seedUser('cli', 'client');
    }

    it('guests and other users do not see the admin store', async () => {
        await seed();
        const guest = await api().get('/api/vendors');
        expect(guest.body.vendors.map((v: any) => v.id)).toEqual(['shop']);
        const client = await api().get('/api/vendors').set('Authorization', bearer('cli'));
        expect(client.body.vendors.map((v: any) => v.id)).toEqual(['shop']);
        const vendor = await api().get('/api/vendors').set('Authorization', bearer('shop'));
        expect(vendor.body.vendors.map((v: any) => v.id)).toEqual(['shop']);
    });

    it('the admin still sees their own store', async () => {
        await seed();
        const res = await api().get('/api/vendors').set('Authorization', bearer('boss'));
        expect(res.body.vendors.map((v: any) => v.id).sort()).toEqual(['boss', 'shop']);
    });

    it('the admin store is not counted as an active vendor', async () => {
        await seed();
        const stats = (await api().get('/api/admin/analytics').set('Authorization', bearer('boss'))).body;
        expect(stats.activeVendors).toBe(1);
    });
});
