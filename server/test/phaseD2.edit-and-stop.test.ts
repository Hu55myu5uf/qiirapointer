import { describe, it, expect, beforeEach } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';
import { invalidatePromotions } from '../src/utils/promotions';

const DAY = 24 * 60 * 60 * 1000;
const iso = (d: number) => new Date(Date.now() + d * DAY).toISOString();
const edit = (uid: string, id: string, body: any) => api().put(`/api/posts/${id}`).set('Authorization', bearer(uid)).send(body);

beforeEach(async () => {
    invalidatePromotions();
    await seedUser('admin1', 'admin');
    await seedUser('shop1', 'vendor', { businessName: 'Mama Bakery' });
    await seedUser('shop2', 'vendor');
    await seedUser('ada', 'client');
    await seedUser('bola', 'client');
    await fakeDb.collection('usernames').doc('ada.k').set({ uid: 'ada', u: 'ada.k' });
    await fakeDb.collection('usernames').doc('bola_').set({ uid: 'bola', u: 'bola_' });
    await fakeDb.collection('posts').doc('post1').set({
        id: 'post1', authorId: 'shop1', vendorId: 'shop1', authorType: 'vendor', type: 'post', caption: 'Hi @ada.k',
        mentions: [{ uid: 'ada', username: 'ada.k' }], mediaUrls: ['https://cdn.example/p.jpg'], mediaUrl: 'https://cdn.example/p.jpg',
        price: 500, category: 'Food', tags: [], likesCount: 3, createdAt: new Date().toISOString(),
    });
    await fakeDb.collection('posts').doc('rep1').set({ id: 'rep1', authorId: 'shop1', vendorId: 'shop1', type: 'repost', createdAt: new Date().toISOString() });
});

describe('editing a post', () => {
    it('the owner can change the text and details; media and likes stay; marked as edited', async () => {
        const res = await edit('shop1', 'post1', { caption: 'Fresh bread', price: 800, category: 'Bakery', tags: '#bread, warm', allowRepost: false });
        expect(res.status).toBe(200);
        const p = (await fakeDb.collection('posts').doc('post1').get()).data() as any;
        expect(p).toMatchObject({ caption: 'Fresh bread', price: 800, category: 'Bakery', tags: ['bread', 'warm'], allowRepost: false, likesCount: 3 });
        expect(p.mediaUrls).toEqual(['https://cdn.example/p.jpg']);
        expect(p.editedAt).toBeTruthy();
        expect(res.body.post.editedAt).toBeTruthy();
    });

    it('ignores attempts to change media or counters', async () => {
        await edit('shop1', 'post1', { caption: 'x', mediaUrls: ['https://evil.example/a.jpg'], likesCount: 999, authorId: 'shop2' });
        const p = (await fakeDb.collection('posts').doc('post1').get()).data() as any;
        expect(p.mediaUrls).toEqual(['https://cdn.example/p.jpg']);
        expect(p.likesCount).toBe(3);
        expect(p.authorId).toBe('shop1');
    });

    it('only the owner or an admin; reposts and junk refused', async () => {
        expect((await edit('shop2', 'post1', { caption: 'mine now' })).status).toBe(403);
        expect((await api().put('/api/posts/post1').send({ caption: 'x' })).status).toBe(401);
        expect((await edit('admin1', 'post1', { caption: 'Tidied by admin' })).status).toBe(200);
        expect((await edit('shop1', 'rep1', { caption: 'x' })).status).toBe(404);
        expect((await edit('shop1', 'post1', {})).status).toBe(400);
        expect((await edit('shop1', 'post1', { price: -5 })).status).toBe(400);
        expect((await edit('shop1', 'post1', { caption: 'x'.repeat(3000) })).status).toBe(400);
        expect((await edit('shop1', 'post1', { allowDownload: 'yes' })).status).toBe(400);
    });

    it('only newly mentioned people are notified', async () => {
        await edit('shop1', 'post1', { caption: 'Hi @ada.k and @bola_' });
        await new Promise(r => setTimeout(r, 50));
        const notes = async (uid: string) => (await fakeDb.collection('users').doc(uid).collection('notifications').get()).docs.length;
        expect(await notes('bola')).toBe(1);
        expect(await notes('ada')).toBe(0);
        const p = (await fakeDb.collection('posts').doc('post1').get()).data() as any;
        expect(p.mentions.map((m: any) => m.uid).sort()).toEqual(['ada', 'bola']);
    });
});

describe("a vendor's own promotions", () => {
    async function promo(extra: Record<string, any>) {
        const ref = await fakeDb.collection('promotions').add({
            type: 'post', placement: 'feed', targetId: 'post1', vendorId: 'shop1', startAt: iso(-1), endAt: iso(6),
            status: 'approved', payment: { method: 'bank_transfer', amountNaira: 2500 }, price: 2500, log: [], ...extra,
        });
        return ref.id;
    }

    it('lists status and dates only, without prices or payment', async () => {
        await promo({});
        await fakeDb.collection('promotion_requests').doc('showcase_v1').set({ type: 'showcase', targetId: 'v1', vendorId: 'shop1', days: 7, status: 'pending', createdAt: iso(0) });
        await promo({ vendorId: 'shop2' });
        const res = await api().get('/api/promotions/mine').set('Authorization', bearer('shop1'));
        expect(res.status).toBe(200);
        expect(res.body.items).toHaveLength(2);
        const live = res.body.items.find((i: any) => i.kind === 'promotion');
        expect(live).toMatchObject({ targetId: 'post1', state: 'live' });
        expect(live.price).toBeUndefined();
        expect(live.payment).toBeUndefined();
        expect(res.body.items.find((i: any) => i.kind === 'request').state).toBe('requested');
    });

    it('stopping a running promotion ends it now and tells the admins', async () => {
        const id = await promo({});
        expect((await api().post(`/api/promotions/mine/${id}/stop`).set('Authorization', bearer('shop2'))).status).toBe(404);
        const res = await api().post(`/api/promotions/mine/${id}/stop`).set('Authorization', bearer('shop1'));
        expect(res.status).toBe(200);
        const p = (await fakeDb.collection('promotions').doc(id).get()).data() as any;
        expect(Date.parse(p.endAt)).toBeLessThanOrEqual(Date.now());
        expect(p.log.at(-1).action).toBe('stopped by the vendor');
        await new Promise(r => setTimeout(r, 50));
        const notes = await fakeDb.collection('users').doc('admin1').collection('notifications').get();
        expect(notes.docs.some(d => /refund/.test(d.data().body))).toBe(true);
        expect((await api().post(`/api/promotions/mine/${id}/stop`).set('Authorization', bearer('shop1'))).status).toBe(409);
    });

    it('stopping one that is not paid yet cancels it', async () => {
        const id = await promo({ status: 'awaiting_payment', payment: null });
        await api().post(`/api/promotions/mine/${id}/stop`).set('Authorization', bearer('shop1'));
        expect(((await fakeDb.collection('promotions').doc(id).get()).data() as any).status).toBe('cancelled');
    });

    it('a pending request can be withdrawn by its owner only', async () => {
        await fakeDb.collection('promotion_requests').doc('post_post1').set({ type: 'post', targetId: 'post1', vendorId: 'shop1', days: 7, status: 'pending' });
        expect((await api().delete('/api/promotions/requests/post_post1').set('Authorization', bearer('shop2'))).status).toBe(404);
        expect((await api().delete('/api/promotions/requests/post_post1').set('Authorization', bearer('shop1'))).status).toBe(200);
        expect((await fakeDb.collection('promotion_requests').doc('post_post1').get()).exists).toBe(false);
    });
});
