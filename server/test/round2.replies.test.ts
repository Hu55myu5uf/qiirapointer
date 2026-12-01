import { describe, it, expect } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';

const notes = async (uid: string) =>
    (await api().get('/api/notifications').set('Authorization', bearer(uid))).body.notifications as any[];
// Reply notifications are sent after the response: wait until they have arrived
async function notesWhenReady(uid: string, expected: number) {
    for (let i = 0; i < 100; i++) {
        const n = await notes(uid);
        if (n.length >= expected) return n;
        await new Promise(r => setTimeout(r, 20));
    }
    return notes(uid);
}
const settle = () => new Promise(r => setTimeout(r, 100));

async function setup() {
    await seedUser('ven', 'vendor', { businessName: 'Ven Shop' });
    await seedUser('ada'); await seedUser('bola'); await seedUser('cyn', 'client', { blockedUserIds: ['bola'] });
    const post = await api().post('/api/posts').set('Authorization', bearer('ven'))
        .send({ caption: 'Fresh bread', mediaUrls: ['https://example.com/p.jpg'] });
    return post.body.post.id as string;
}
const comment = (uid: string, postId: string, text: string, parentId?: string) =>
    api().post(`/api/posts/${postId}/comments`).set('Authorization', bearer(uid)).send({ text, ...(parentId ? { parentId } : {}) });
const list = async (postId: string) => (await api().get(`/api/posts/${postId}/comments`)).body.comments as any[];
const postCount = async (postId: string) => (await fakeDb.collection('posts').doc(postId).get()).data()!.commentsCount;

describe('comment replies', () => {
    it('a reply sits under its comment, counts, and notifies the commenter', async () => {
        const postId = await setup();
        const top = (await comment('ada', postId, 'Is it gluten free?')).body.comment;
        const reply = await comment('bola', postId, 'Asking the same', top.id);
        expect(reply.status).toBe(201);
        expect(reply.body.comment.parentId).toBe(top.id);

        const all = await list(postId);
        expect(all.find(c => c.id === top.id).replyCount).toBe(1);
        expect(all.find(c => c.id === reply.body.comment.id).parentId).toBe(top.id);
        expect(await postCount(postId)).toBe(2);

        const n = await notesWhenReady('ada', 1);
        expect(n[0].type).toBe('reply');
        expect(n[0].data.postId).toBe(postId);
    });

    it('replying to a reply joins the same thread (one level) and notifies that reply\'s author', async () => {
        const postId = await setup();
        const top = (await comment('ada', postId, 'Hello')).body.comment;
        const r1 = (await comment('bola', postId, 'Hi', top.id)).body.comment;
        const r2 = (await comment('ada', postId, 'Hey back', r1.id)).body.comment;
        expect(r2.parentId).toBe(top.id);
        expect((await list(postId)).find(c => c.id === top.id).replyCount).toBe(2);
        const n = await notesWhenReady('bola', 1);
        expect(n.some(x => x.type === 'reply')).toBe(true);
    });

    it('no notification for replying to yourself', async () => {
        const postId = await setup();
        const top = (await comment('ada', postId, 'Hello')).body.comment;
        await comment('ada', postId, 'Also…', top.id);
        await settle();
        expect(await notes('ada')).toHaveLength(0);
    });

    it('cannot reply to someone who blocked you, or to a comment on another post', async () => {
        const postId = await setup();
        const top = (await comment('cyn', postId, 'Mine')).body.comment;
        expect((await comment('bola', postId, 'Hey', top.id)).status).toBe(403);
        const other = (await api().post('/api/posts').set('Authorization', bearer('ven'))
            .send({ caption: 'Cakes', mediaUrls: ['https://example.com/c.jpg'] })).body.post.id;
        expect((await comment('ada', other, 'Wrong thread', top.id)).status).toBe(404);
    });

    it('deleting a comment deletes its replies and fixes the counters', async () => {
        const postId = await setup();
        const top = (await comment('ada', postId, 'Hello')).body.comment;
        await comment('bola', postId, 'Hi', top.id);
        await comment('ven', postId, 'Welcome', top.id);
        await comment('bola', postId, 'Separate comment');
        expect(await postCount(postId)).toBe(4);

        const del = await api().delete(`/api/posts/${postId}/comments/${top.id}`).set('Authorization', bearer('ada'));
        expect(del.status).toBe(200);
        expect((await list(postId)).map(c => c.text)).toEqual(['Separate comment']);
        expect(await postCount(postId)).toBe(1);
    });

    it('deleting one reply lowers the reply count', async () => {
        const postId = await setup();
        const top = (await comment('ada', postId, 'Hello')).body.comment;
        const r = (await comment('bola', postId, 'Hi', top.id)).body.comment;
        await api().delete(`/api/posts/${postId}/comments/${r.id}`).set('Authorization', bearer('bola'));
        expect((await list(postId)).find(c => c.id === top.id).replyCount).toBe(0);
        expect(await postCount(postId)).toBe(1);
    });

    it('deleting an account removes replies under their comments and fixes counts where they replied', async () => {
        const postId = await setup();
        const adaTop = (await comment('ada', postId, 'Ada here')).body.comment;
        await comment('bola', postId, 'Reply to Ada', adaTop.id);
        const bolaTop = (await comment('bola', postId, 'Bola here')).body.comment;
        await comment('ada', postId, 'Ada replies to Bola', bolaTop.id);
        expect(await postCount(postId)).toBe(4);

        const res = await api().delete('/api/auth/delete-account').set('Authorization', bearer('ada'));
        expect(res.status).toBe(200);
        const left = await list(postId);
        expect(left.map(c => c.text)).toEqual(['Bola here']);
        expect(left[0].replyCount).toBe(0);
        expect(await postCount(postId)).toBe(1);
    });
});

describe('business replies to reviews', () => {
    async function reviewed() {
        await seedUser('ven', 'vendor', { businessName: 'Ven Shop' });
        await seedUser('ada'); await seedUser('other', 'vendor');
        await api().post('/api/clients/ada/reviews').set('Authorization', bearer('ada')).send({ vendorId: 'ven', rating: 4, comment: 'Good bread' });
        const reviews = (await api().get('/api/vendors/ven/reviews')).body.reviews;
        return reviews[0].id as string;
    }

    it('the business replies once; the reviewer is notified; it shows with the review', async () => {
        const id = await reviewed();
        const res = await api().put(`/api/vendors/ven/reviews/${id}/reply`).set('Authorization', bearer('ven')).send({ text: 'Thank you!' });
        expect(res.status).toBe(200);
        const r = (await api().get('/api/vendors/ven/reviews')).body.reviews[0];
        expect(r.vendorReply.text).toBe('Thank you!');
        const n = await notesWhenReady('ada', 1);
        expect(n[0].title).toContain('replied to your review');

        // Editing the reply doesn't notify again
        await api().put(`/api/vendors/ven/reviews/${id}/reply`).set('Authorization', bearer('ven')).send({ text: 'Thanks a lot!' });
        await settle();
        expect(await notes('ada')).toHaveLength(1);
        expect((await api().get('/api/vendors/ven/reviews')).body.reviews[0].vendorReply.text).toBe('Thanks a lot!');
    });

    it('only that business can reply; empty replies are refused', async () => {
        const id = await reviewed();
        expect((await api().put(`/api/vendors/ven/reviews/${id}/reply`).set('Authorization', bearer('ada')).send({ text: 'x' })).status).toBe(403);
        expect((await api().put(`/api/vendors/other/reviews/${id}/reply`).set('Authorization', bearer('other')).send({ text: 'x' })).status).toBe(404);
        expect((await api().put(`/api/vendors/ven/reviews/${id}/reply`).set('Authorization', bearer('ven')).send({ text: '  ' })).status).toBe(400);
    });

    it('the reply survives the reviewer editing their review, and can be deleted', async () => {
        const id = await reviewed();
        await api().put(`/api/vendors/ven/reviews/${id}/reply`).set('Authorization', bearer('ven')).send({ text: 'Thank you!' });
        await api().post('/api/clients/ada/reviews').set('Authorization', bearer('ada')).send({ vendorId: 'ven', rating: 5, comment: 'Even better' });
        expect((await api().get('/api/vendors/ven/reviews')).body.reviews[0].vendorReply.text).toBe('Thank you!');

        await api().delete(`/api/vendors/ven/reviews/${id}/reply`).set('Authorization', bearer('ven'));
        expect((await api().get('/api/vendors/ven/reviews')).body.reviews[0].vendorReply).toBeNull();
    });
});
