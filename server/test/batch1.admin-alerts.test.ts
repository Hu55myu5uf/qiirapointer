import { describe, it, expect, afterEach } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';

const HOUR = 3_600_000, DAY = 86_400_000;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

const eventBody = (over: Record<string, any> = {}) => ({
    title: 'Abuja Tech Meetup',
    description: 'An evening of talks and networking for builders in Abuja.',
    category: 'Conferences and Seminars',
    bannerUrl: 'https://example.com/banner.jpg',
    mode: 'physical',
    startAt: at(3 * DAY),
    endAt: at(3 * DAY + 4 * HOUR),
    venueName: 'Civic Centre',
    address: 'Ozumba Mbadiwe Ave, Abuja',
    state: 'FCT',
    city: 'Abuja',
    location: { latitude: 9.05, longitude: 7.49 },
    contactPhone: '+2348012345678',
    ticketTypes: [{ kind: 'regular', name: 'General', quantity: 2 }],
    ...over,
});

const notes = async (uid: string) =>
    (await api().get('/api/notifications').set('Authorization', bearer(uid))).body.notifications as any[];
async function notesWhenReady(uid: string, expected: number) {
    for (let i = 0; i < 100; i++) {
        const n = await notes(uid);
        if (n.length >= expected) return n;
        await new Promise(r => setTimeout(r, 20));
    }
    return notes(uid);
}

afterEach(() => { delete process.env.PROMOTION_REQUESTS_ENABLED; });

describe('admins are told when something needs them', () => {
    it('a new event sent for review alerts every admin, and opens the review tab', async () => {
        await seedUser('org'); await seedUser('boss', 'admin'); await seedUser('boss2', 'admin');
        const res = await api().post('/api/events').set('Authorization', bearer('org')).send(eventBody());
        expect(res.status).toBe(201);
        for (const uid of ['boss', 'boss2']) {
            const n = (await notesWhenReady(uid, 1))[0];
            expect(n.type).toBe('admin');
            expect(n.title).toBe('New event to review');
            expect(n.data).toMatchObject({ screen: 'AdminEvents', tab: 'review', eventId: res.body.event.id });
        }
        // The organiser is not an admin: nothing for them
        expect(await notes('org')).toHaveLength(0);
    });

    it('an event an admin creates is live at once and alerts nobody', async () => {
        await seedUser('boss', 'admin');
        const res = await api().post('/api/events').set('Authorization', bearer('boss')).send(eventBody());
        expect(res.body.event.status).toBe('approved');
        await new Promise(r => setTimeout(r, 100));
        expect(await notes('boss')).toHaveLength(0);
    });

    it('editing a live event so it needs review again alerts admins', async () => {
        await seedUser('org'); await seedUser('boss', 'admin');
        const id = (await api().post('/api/events').set('Authorization', bearer('org')).send(eventBody())).body.event.id;
        await api().post(`/api/events/${id}/review`).set('Authorization', bearer('boss')).send({ decision: 'approve' });
        await notesWhenReady('boss', 1);
        const edit = await api().put(`/api/events/${id}`).set('Authorization', bearer('org')).send(eventBody({ title: 'Abuja Tech Night' }));
        expect(edit.status).toBe(200);
        const n = await notesWhenReady('boss', 2);
        expect(n.map(x => x.title)).toContain('Event changed: review again');
    });

    it('a vendor promotion request alerts admins and opens the Requests tab', async () => {
        process.env.PROMOTION_REQUESTS_ENABLED = 'yes';
        await seedUser('boss', 'admin');
        await seedUser('shop1', 'vendor', { businessName: 'Mama Bakery' });
        await fakeDb.collection('posts').doc('post1').set({
            authorId: 'shop1', vendorId: 'shop1', authorType: 'vendor', type: 'post', caption: 'Fresh bread', createdAt: new Date().toISOString(),
        });
        const res = await api().post('/api/promotions/requests').set('Authorization', bearer('shop1')).send({ type: 'post', targetId: 'post1', days: 7 });
        expect(res.status).toBe(201);
        const n = (await notesWhenReady('boss', 1))[0];
        expect(n.type).toBe('admin');
        expect(n.title).toBe('New promotion request');
        expect(n.body).toContain('7 days');
        expect(n.data).toMatchObject({ screen: 'AdminPromotions', tab: 'requests' });
    });
});

describe('admin events list', () => {
    async function seedEvents() {
        await seedUser('org'); await seedUser('boss', 'admin');
        const now = new Date().toISOString();
        const base = { organiserId: 'org', title: 'E', createdAt: now, updatedAt: now };
        await fakeDb.collection('events').doc('rev').set({ ...base, status: 'pending', startAt: at(DAY), endAt: at(DAY + HOUR) });
        await fakeDb.collection('events').doc('live').set({ ...base, status: 'approved', startAt: at(DAY), endAt: at(DAY + HOUR) });
        await fakeDb.collection('events').doc('past').set({ ...base, status: 'approved', startAt: at(-2 * DAY), endAt: at(-DAY) });
        await fakeDb.collection('events').doc('gone').set({ ...base, status: 'cancelled', startAt: at(DAY), endAt: at(DAY + HOUR) });
    }
    const list = (state: string, uid = 'boss') =>
        api().get(`/api/events/admin/list?state=${state}`).set('Authorization', bearer(uid));

    it('splits events into review, live, past and cancelled', async () => {
        await seedEvents();
        const ids = async (state: string) => (await list(state)).body.events.map((e: any) => e.id);
        expect(await ids('review')).toEqual(['rev']);
        expect(await ids('live')).toEqual(['live']);
        expect(await ids('past')).toEqual(['past']);
        expect(await ids('cancelled')).toEqual(['gone']);
    });

    it('is for admins only and rejects unknown states', async () => {
        await seedEvents();
        expect((await list('live', 'org')).status).toBe(403);
        expect((await list('everything')).status).toBe(400);
    });
});
