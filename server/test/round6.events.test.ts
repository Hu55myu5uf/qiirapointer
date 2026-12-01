import { describe, it, expect } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';
import { sendEventReminders, ticketQrPayload } from '../src/routes/event.routes';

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
    ticketTypes: [{ kind: 'regular', name: 'General', quantity: 2 }, { kind: 'vip', name: 'VIP', quantity: 1 }],
    ...over,
});
const holder = (name = 'Ada Obi') => ({
    holder: { fullName: name, phone: '08012345678', email: 'ada@example.com', state: 'Lagos', gender: 'female' },
    consent: true,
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

async function people() {
    await seedUser('org'); await seedUser('ada'); await seedUser('bola'); await seedUser('door'); await seedUser('boss', 'admin');
    await fakeDb.collection('usernames').doc('door.man').set({ uid: 'door', u: 'door.man' });
}
async function liveEvent(over: Record<string, any> = {}) {
    const res = await api().post('/api/events').set('Authorization', bearer('org')).send(eventBody(over));
    expect(res.status).toBe(201);
    const id = res.body.event.id as string;
    await api().post(`/api/events/${id}/review`).set('Authorization', bearer('boss')).send({ decision: 'approve' });
    return { id, event: res.body.event };
}
const register = (uid: string, id: string, ticketTypeId: string, body = holder()) =>
    api().post(`/api/events/${id}/register`).set('Authorization', bearer(uid)).send({ ticketTypeId, ...body });

describe('creating and reviewing events', () => {
    it('a new event waits for review, then the admin approves it and it appears', async () => {
        await people();
        const res = await api().post('/api/events').set('Authorization', bearer('org')).send(eventBody());
        expect(res.status).toBe(201);
        expect(res.body.event.status).toBe('pending');
        const id = res.body.event.id;
        expect((await api().get('/api/events')).body.events).toHaveLength(0);
        expect((await api().get(`/api/events/${id}`)).status).toBe(404);

        const review = await api().post(`/api/events/${id}/review`).set('Authorization', bearer('boss')).send({ decision: 'approve' });
        expect(review.status).toBe(200);
        const list = (await api().get('/api/events')).body.events;
        expect(list.map((e: any) => e.id)).toEqual([id]);
        expect(list[0].organiser.uid).toBe('org');
        expect((await notesWhenReady('org', 1))[0].title).toBe('Your event is live');
    });

    it('rejects paid tickets for now, past start times and virtual events without a link', async () => {
        await people();
        const post = (b: any) => api().post('/api/events').set('Authorization', bearer('org')).send(b);
        expect((await post(eventBody({ ticketTypes: [{ kind: 'vip', name: 'VIP', quantity: 5, price: 5000 }] }))).body.error).toMatch(/coming soon/);
        expect((await post(eventBody({ startAt: at(-2 * DAY), endAt: at(-DAY) }))).status).toBe(400);
        expect((await post(eventBody({ mode: 'virtual' }))).body.error).toMatch(/link/);
        expect((await post(eventBody({ mode: 'virtual', virtualUrl: 'https://meet.example.com/x' }))).status).toBe(201);
        expect((await post(eventBody({ ticketTypes: [] }))).status).toBe(400);
    });

    it('only admins review; a rejection needs a reason and tells the organiser', async () => {
        await people();
        const id = (await api().post('/api/events').set('Authorization', bearer('org')).send(eventBody())).body.event.id;
        expect((await api().post(`/api/events/${id}/review`).set('Authorization', bearer('org')).send({ decision: 'approve' })).status).toBe(403);
        expect((await api().post(`/api/events/${id}/review`).set('Authorization', bearer('boss')).send({ decision: 'reject' })).status).toBe(400);
        await api().post(`/api/events/${id}/review`).set('Authorization', bearer('boss')).send({ decision: 'reject', reason: 'Banner is unclear' });
        const n = await notesWhenReady('org', 1);
        expect(n[0].body).toContain('Banner is unclear');
    });

    it('changing what people see on a live event sends it back for review', async () => {
        await people();
        const { id, event } = await liveEvent();
        const edit = await api().put(`/api/events/${id}`).set('Authorization', bearer('org'))
            .send(eventBody({ title: 'Abuja Tech Meetup 2.0', ticketTypes: event.ticketTypes.map((t: any) => ({ ...t })) }));
        expect(edit.status).toBe(200);
        expect(edit.body.event.status).toBe('pending');
        expect((await api().get('/api/events')).body.events).toHaveLength(0);
    });
});

describe('registration and tickets', () => {
    it('registering gives a QR ticket; one per person; sold-out types are refused', async () => {
        await people();
        const { id, event } = await liveEvent();
        const vip = event.ticketTypes.find((t: any) => t.kind === 'vip').id;
        const a = await register('ada', id, vip);
        expect(a.status).toBe(201);
        expect(a.body.ticket.qr).toMatch(/^data:image\/png;base64,/);
        expect(a.body.ticket.code).toHaveLength(8);
        expect((await register('ada', id, vip)).status).toBe(409);
        expect((await register('bola', id, vip)).body.error).toMatch(/sold out/);
        expect((await register('org', id, vip)).status).toBe(400);

        const detail = (await api().get(`/api/events/${id}`).set('Authorization', bearer('ada'))).body.event;
        expect(detail.myTicketId).toBe(a.body.ticket.id);
        expect(detail.ticketTypes.find((t: any) => t.id === vip).soldOut).toBe(true);

        const mine = (await api().get('/api/events/tickets/mine').set('Authorization', bearer('ada'))).body.tickets;
        expect(mine).toHaveLength(1);
        expect(mine[0].event.id).toBe(id);
    });

    it('needs the form filled in and consent to share details with the organiser', async () => {
        await people();
        const { id, event } = await liveEvent();
        const tt = event.ticketTypes[0].id;
        expect((await register('ada', id, tt, { ...holder(), consent: false } as any)).body.error).toMatch(/agree/);
        expect((await register('ada', id, tt, { holder: { fullName: 'A', phone: '1', email: 'x', state: '' }, consent: true } as any)).status).toBe(400);
    });

    it('registration closes at the deadline', async () => {
        await people();
        const { id, event } = await liveEvent({ registrationDeadline: at(3 * DAY) });
        await fakeDb.collection('events').doc(id).update({ registrationDeadline: at(-HOUR) });
        expect((await register('ada', id, event.ticketTypes[0].id)).body.error).toMatch(/closed/);
    });

    it('the online link is only for people registered', async () => {
        await people();
        const { id, event } = await liveEvent({ mode: 'hybrid', virtualUrl: 'https://meet.example.com/abc' });
        expect((await api().get(`/api/events/${id}`).set('Authorization', bearer('bola'))).body.event.virtualUrl).toBeUndefined();
        await register('ada', id, event.ticketTypes[0].id);
        expect((await api().get(`/api/events/${id}`).set('Authorization', bearer('ada'))).body.event.virtualUrl).toBe('https://meet.example.com/abc');
    });

    it('cancelling a registration frees the place', async () => {
        await people();
        const { id, event } = await liveEvent();
        const vip = event.ticketTypes.find((t: any) => t.kind === 'vip').id;
        const t = (await register('ada', id, vip)).body.ticket;
        expect((await api().delete(`/api/events/tickets/${t.id}`).set('Authorization', bearer('ada'))).status).toBe(200);
        expect((await register('bola', id, vip)).status).toBe(201);
    });
});

describe('at the door', () => {
    it('a ticket checks in once; a forged code is refused; staff can scan, others cannot', async () => {
        await people();
        const { id, event } = await liveEvent();
        const t = (await register('ada', id, event.ticketTypes[0].id)).body.ticket;
        const qr = ticketQrPayload(t.id);
        const scan = (uid: string, body: any) => api().post(`/api/events/${id}/checkin`).set('Authorization', bearer(uid)).send(body);

        expect((await scan('bola', { qr })).status).toBe(403);
        await api().post(`/api/events/${id}/staff`).set('Authorization', bearer('org')).send({ username: 'door.man' });

        const ok = await scan('door', { qr });
        expect(ok.status).toBe(200);
        expect(ok.body.holderName).toBe('Ada Obi');
        const again = await scan('org', { qr });
        expect(again.status).toBe(409);
        expect(again.body.alreadyCheckedIn).toBe(true);

        const forged = qr.slice(0, -2) + (qr.endsWith('AA') ? 'BB' : 'AA');
        expect((await scan('org', { qr: forged })).body.error).toMatch(/valid/);

        const stats = (await api().get(`/api/events/${id}/registrations`).set('Authorization', bearer('org'))).body.stats;
        expect(stats).toMatchObject({ registered: 1, checkedIn: 1 });
    });

    it('the 8-character code works when the QR will not scan, but only for this event', async () => {
        await people();
        const { id, event } = await liveEvent();
        const other = await liveEvent({ title: 'Another Event Here' });
        const t = (await register('ada', id, event.ticketTypes[0].id)).body.ticket;
        expect((await api().post(`/api/events/${other.id}/checkin`).set('Authorization', bearer('org')).send({ code: t.code })).status).toBe(404);
        expect((await api().post(`/api/events/${id}/checkin`).set('Authorization', bearer('org')).send({ code: t.code.toLowerCase() })).status).toBe(200);
    });
});

describe('organiser tools', () => {
    it('only the organiser sees attendee details and the CSV (formulas are neutralised)', async () => {
        await people();
        const { id, event } = await liveEvent();
        await register('ada', id, event.ticketTypes[0].id, holder('=HYPERLINK("x")'));
        expect((await api().get(`/api/events/${id}/registrations`).set('Authorization', bearer('bola'))).status).toBe(403);
        const list = (await api().get(`/api/events/${id}/registrations`).set('Authorization', bearer('org'))).body.registrations;
        expect(list[0].holder.email).toBe('ada@example.com');
        const csv = await api().get(`/api/events/${id}/registrations.csv`).set('Authorization', bearer('org'));
        expect(csv.status).toBe(200);
        expect(csv.headers['content-type']).toMatch(/text\/csv/);
        expect(csv.text).toContain('Full name');
        expect(csv.text).toContain(`"'=HYPERLINK(""x"")"`);
    });

    it('announcements reach everyone registered, at most 3 a day', async () => {
        await people();
        const { id, event } = await liveEvent();
        await register('ada', id, event.ticketTypes[0].id);
        const send = () => api().post(`/api/events/${id}/announce`).set('Authorization', bearer('org')).send({ message: 'Doors open at 5pm' });
        expect((await send()).body.notified).toBe(1);
        await send(); await send();
        expect((await send()).status).toBe(429);
        const n = await notesWhenReady('ada', 1);
        expect(n.some(x => x.type === 'event' && x.body === 'Doors open at 5pm')).toBe(true);
    });

    it('cancelling the event tells ticket holders; deleting is blocked once people registered', async () => {
        await people();
        const { id, event } = await liveEvent();
        await register('ada', id, event.ticketTypes[0].id);
        expect((await api().delete(`/api/events/${id}`).set('Authorization', bearer('org'))).status).toBe(400);
        const c = await api().post(`/api/events/${id}/cancel`).set('Authorization', bearer('org')).send({ reason: 'Venue flooded' });
        expect(c.body.notified).toBe(1);
        const n = await notesWhenReady('ada', 1);
        expect(n[0].title).toContain('Cancelled');
        expect((await api().get('/api/events')).body.events).toHaveLength(0);
    });

    it('reminders go out a day before and an hour before, once each', async () => {
        await people();
        const { id, event } = await liveEvent({ startAt: at(20 * HOUR), endAt: at(24 * HOUR) });
        await register('ada', id, event.ticketTypes[0].id);
        expect(await sendEventReminders()).toBe(1);
        expect(await sendEventReminders()).toBe(0);
        expect(await sendEventReminders(Date.now() + 19.5 * HOUR)).toBe(1);
        expect(await sendEventReminders(Date.now() + 19.6 * HOUR)).toBe(0);
    });
});

describe('discovery', () => {
    it('filters by category, today and nearby; featured events come first', async () => {
        await people();
        const a = await liveEvent();
        const b = await liveEvent({ title: 'Lagos Food Festival', category: 'Festivals and Cultural Events', state: 'Lagos', location: { latitude: 6.45, longitude: 3.39 }, startAt: at(HOUR), endAt: at(3 * HOUR) });
        await api().post(`/api/events/${a.id}/feature`).set('Authorization', bearer('boss')).send({ featured: true });

        expect((await api().get('/api/events')).body.events.map((e: any) => e.id)).toEqual([a.id, b.id]);
        expect((await api().get('/api/events').query({ category: 'Festivals and Cultural Events' })).body.events.map((e: any) => e.id)).toEqual([b.id]);
        expect((await api().get('/api/events').query({ when: 'today' })).body.events.map((e: any) => e.id)).toEqual([b.id]);
        const near = (await api().get('/api/events').query({ latitude: 6.5, longitude: 3.4, radiusKm: 30 })).body.events;
        expect(near.map((e: any) => e.id)).toEqual([b.id]);
        expect(near[0].distanceKm).toBeLessThan(30);
    });
});

describe('account deletion', () => {
    it('an attendee leaving frees their place; an organiser leaving removes their events and tickets', async () => {
        await people();
        const { id, event } = await liveEvent();
        const vip = event.ticketTypes.find((t: any) => t.kind === 'vip').id;
        await register('ada', id, vip);
        await api().delete('/api/auth/delete-account').set('Authorization', bearer('ada'));
        expect((await register('bola', id, vip)).status).toBe(201);

        await api().delete('/api/auth/delete-account').set('Authorization', bearer('org'));
        expect((await fakeDb.collection('events').doc(id).get()).exists).toBe(false);
        expect((await fakeDb.collection('event_tickets').where('eventId', '==', id).get()).size).toBe(0);
    });
});
