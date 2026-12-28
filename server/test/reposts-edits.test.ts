import { describe, it, expect, beforeEach } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';
import { clearProfileCache } from '../src/utils/profiles';

const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]).toString('base64');
const M4A = 'data:audio/mp4;base64,' + Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), Buffer.alloc(300, 3)]).toString('base64');

const publish = (uid: string, extra: Record<string, any> = {}) =>
    api().post('/api/posts').set('Authorization', bearer(uid)).send({ vendorId: uid, type: 'post', caption: 'Fresh bread', mediaUrls: [JPEG], ...extra });
const repost = (uid: string, id: string, comment?: string) =>
    api().post(`/api/posts/${id}/repost`).set('Authorization', bearer(uid)).send(comment ? { comment } : {});
const feed = (uid?: string) => {
    const r = api().get('/api/posts/feed');
    return uid ? r.set('Authorization', bearer(uid)) : r;
};

beforeEach(async () => {
    await seedUser('shop', 'vendor');
    await seedUser('ada', 'client');
    await seedUser('bola', 'client');
});

describe('text and voice-overs on posts', () => {
    it('keeps clean overlays, uploads the voice-over and drops junk', async () => {
        const res = await publish('shop', {
            mediaEdits: [{
                overlays: [
                    { text: '  50% off today ', x: 0.5, y: 2, size: 1, color: 'red', font: 'comic', bg: true },
                    { text: '' },
                ],
                voice: { data: M4A, volume: 0.9, originalVolume: 5, duration: 12 },
            }],
        });
        expect(res.status).toBe(201);
        const e = res.body.post.mediaEdits[0];
        expect(e.overlays).toEqual([{ text: '50% off today', x: 0.5, y: 1, size: 0.2, color: '#FFFFFF', font: 'classic', bg: true }]);
        expect(e.aspect).toBeNull();
        expect(e.voice.url).toMatch(/^https:\/\/firebasestorage/);
        expect(e.voice.originalVolume).toBe(1);
        expect(res.body.post.allowDownload).toBe(true);
    });

    it('keeps a known video filter on its own and drops unknown ones', async () => {
        const ok = await publish('shop', { mediaEdits: [{ filter: 'vintage' }] });
        expect(ok.status).toBe(201);
        expect(ok.body.post.mediaEdits[0]).toMatchObject({ filter: 'vintage', overlays: [], voice: null });
        const junk = await publish('shop', { mediaEdits: [{ filter: 'url(javascript:alert(1))' }] });
        expect(junk.status).toBe(201);
        expect(junk.body.post.mediaEdits ?? null).toBeNull();
    });

    it('refuses a voice-over that is not a recording, or a link to someone else\'s file', async () => {
        expect((await publish('shop', { mediaEdits: [{ voice: { data: JPEG } }] })).status).toBe(415);
        expect((await publish('shop', { mediaEdits: [{ voice: { url: 'https://evil.example/a.m4a' } }] })).status).toBe(400);
    });
});

describe('reposts', () => {
    it('shows a repost in the feed with the original, counts it and notifies the owner', async () => {
        const post = (await publish('shop')).body.post;
        const r = await repost('ada', post.id, 'Best bread in Kano!');
        expect(r.status).toBe(201);

        const items = (await feed('bola')).body.posts;
        const rp = items.find((p: any) => p.type === 'repost');
        expect(rp.caption).toBe('Best bread in Kano!');
        expect(rp.original.id).toBe(post.id);
        expect(rp.authorId).toBe('ada');

        const mine = (await api().get(`/api/posts/${post.id}`).set('Authorization', bearer('ada'))).body.post;
        expect(mine.repostsCount).toBe(1);
        expect(mine.isReposted).toBe(true);
        expect(mine.repostedBy).toBeUndefined();

        const notes = await fakeDb.collection('users').doc('shop').collection('notifications').get();
        expect(notes.docs.some(d => d.data().type === 'repost')).toBe(true);

        // Again: just updates the comment, no double count
        expect((await repost('ada', post.id, 'So good')).status).toBe(200);
        expect((await api().get(`/api/posts/${post.id}`)).body.post.repostsCount).toBe(1);
    });

    it('undo, own posts, turned-off reposting and blocks', async () => {
        const post = (await publish('shop')).body.post;
        expect((await repost('shop', post.id)).status).toBe(400);
        await repost('ada', post.id);
        expect((await api().delete(`/api/posts/${post.id}/repost`).set('Authorization', bearer('ada'))).status).toBe(200);
        expect((await api().get(`/api/posts/${post.id}`)).body.post.repostsCount).toBe(0);

        const closed = (await publish('shop', { allowRepost: false })).body.post;
        expect((await repost('ada', closed.id)).status).toBe(403);

        await fakeDb.collection('users').doc('shop').set({ blockedUserIds: ['bola'] }, { merge: true });
        clearProfileCache('shop');
        expect((await repost('bola', post.id)).status).toBe(403);
    });

    it('deleting the original takes its reposts with it', async () => {
        const post = (await publish('shop')).body.post;
        const { repostId } = (await repost('ada', post.id)).body;
        await api().delete(`/api/posts/${post.id}`).set('Authorization', bearer('shop'));
        expect((await fakeDb.collection('posts').doc(repostId).get()).exists).toBe(false);
        expect((await feed('bola')).body.posts.some((p: any) => p.type === 'repost')).toBe(false);
    });

    it('owners can switch downloads and reposting off', async () => {
        const post = (await publish('shop')).body.post;
        expect((await api().patch(`/api/posts/${post.id}/settings`).set('Authorization', bearer('ada')).send({ allowDownload: false })).status).toBe(403);
        const ok = await api().patch(`/api/posts/${post.id}/settings`).set('Authorization', bearer('shop')).send({ allowDownload: false });
        expect(ok.body).toEqual({ allowDownload: false, allowRepost: true });
        expect((await api().get(`/api/posts/${post.id}`)).body.post.allowDownload).toBe(false);
    });
});
