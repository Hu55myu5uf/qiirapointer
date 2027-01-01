import { describe, it, expect } from 'vitest';
import { api, bearer, seedUser } from './helpers';
import { buildTicketPdf, fetchTicketImage } from '../src/utils/ticketPdf';

const HOUR = 3_600_000, DAY = 86_400_000;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const eventBody = {
    title: 'Abuja Tech Meetup',
    description: 'An evening of talks and networking for builders in Abuja.',
    category: 'Conferences and Seminars',
    bannerUrl: 'https://example.com/banner.jpg',
    mode: 'physical', startAt: at(3 * DAY), endAt: at(3 * DAY + 4 * HOUR),
    venueName: 'Civic Centre', address: 'Ozumba Mbadiwe Ave, Abuja', state: 'FCT', city: 'Abuja',
    location: { latitude: 9.05, longitude: 7.49 }, contactPhone: '+2348012345678',
    ticketTypes: [{ kind: 'vip', name: 'VIP', quantity: 5 }],
};

async function ticketFor(uid: string) {
    await seedUser('org'); await seedUser(uid); await seedUser('boss', 'admin'); await seedUser('other');
    const id = (await api().post('/api/events').set('Authorization', bearer('org')).send(eventBody)).body.event.id;
    await api().post(`/api/events/${id}/review`).set('Authorization', bearer('boss')).send({ decision: 'approve' });
    const ev = (await api().get(`/api/events/${id}`)).body.event;
    const reg = await api().post(`/api/events/${id}/register`).set('Authorization', bearer(uid)).send({
        ticketTypeId: ev.ticketTypes[0].id,
        holder: { fullName: 'Ada Obi', phone: '08012345678', email: 'ada@example.com', state: 'Lagos' }, consent: true,
    });
    expect(reg.status).toBe(201);
    return reg.body.ticket.id as string;
}
const pdf = (ticketId: string, uid: string) =>
    api().get(`/api/events/tickets/${ticketId}/pdf`).set('Authorization', bearer(uid)).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
    });

describe('ticket PDF', () => {
    it('the ticket holder downloads a PDF; tickets/mine now says the ticket kind', async () => {
        const id = await ticketFor('ada');
        const res = await pdf(id, 'ada');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('application/pdf');
        expect(res.headers['content-disposition']).toMatch(/pointer-ticket-[A-Z0-9]+\.pdf/);
        expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
        const mine = (await api().get('/api/events/tickets/mine').set('Authorization', bearer('ada'))).body.tickets;
        expect(mine[0].ticketKind).toBe('vip');
    });

    it('the organiser and admins can download it; anyone else gets not found', async () => {
        const id = await ticketFor('ada');
        expect((await pdf(id, 'org')).status).toBe(200);
        expect((await pdf(id, 'boss')).status).toBe(200);
        expect((await pdf(id, 'other')).status).toBe(404);
        expect((await api().get(`/api/events/tickets/${id}/pdf`)).status).toBe(401);
        expect((await pdf('../etc', 'ada')).status).toBe(404);
    });

    it('pictures only come from Pointer storage over HTTPS', async () => {
        expect(await fetchTicketImage('http://firebasestorage.googleapis.com/x.jpg')).toBeNull();
        expect(await fetchTicketImage('https://example.com/banner.jpg')).toBeNull();
        expect(await fetchTicketImage('https://169.254.169.254/latest/meta-data')).toBeNull();
        expect(await fetchTicketImage('not a url')).toBeNull();
    });

    it('builds without any pictures', async () => {
        const buf = await buildTicketPdf({
            qrPayload: 'PTR1.x.y', code: 'ABCD2345', ticketId: 't1', ticketName: 'VIP', ticketKind: 'vip', holderName: 'Ada Obi',
            event: { title: 'Abuja Tech Meetup', startAt: at(DAY), endAt: at(DAY + HOUR), mode: 'physical', venueName: 'Civic Centre', city: 'Abuja', state: 'FCT', organiserName: 'Org' },
        });
        expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    });
});
