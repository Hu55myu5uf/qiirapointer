import { describe, it, expect, beforeEach } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';
import { ageFrom, checkBirthDate, ageStatus } from '../src/utils/age';

const yearsAgo = (n: number, extraDays = 0) => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - n);
    d.setDate(d.getDate() - extraDays);
    return d.toISOString().slice(0, 10);
};
const form = { email: 'kid@user.com', password: 'password123', role: 'client', fullName: 'Kid', acceptedTerms: true };
const send = (from: string, to: string) =>
    api().post('/api/chats/messages').set('Authorization', bearer(from)).send({ receiverId: to, text: 'hello' });
const call = (from: string, to: string) =>
    api().post('/api/calls/initiate').set('Authorization', bearer(from)).send({ receiverId: to, callType: 'voice' });

beforeEach(async () => {
    await seedUser('teen', 'client', { birthDate: yearsAgo(15) });
    await seedUser('mum', 'client', { birthDate: yearsAgo(40), phoneNumber: '+2348000000001' });
    await seedUser('shop1', 'vendor', { birthDate: yearsAgo(30) });
    await seedUser('legacy', 'client');
    await seedUser('admin1', 'admin');
});

describe('age rules', () => {
    it('works out ages and the 13 minimum', () => {
        expect(ageFrom(yearsAgo(13))).toBe(13);
        expect(ageFrom(yearsAgo(13, -1))).toBe(12); // birthday is tomorrow
        expect(checkBirthDate(yearsAgo(12)).underAge).toBe(true);
        expect(checkBirthDate('not a date').birthDate).toBeFalsy();
        expect(checkBirthDate(yearsAgo(-1)).birthDate).toBeFalsy();
        expect(ageStatus({ birthDate: yearsAgo(17) })).toBe('teen');
        expect(ageStatus({ birthDate: yearsAgo(18) })).toBe('adult');
        expect(ageStatus({})).toBe('adult'); // accounts from before dates of birth were asked
        expect(ageStatus({ birthDateRequired: true })).toBe('unknown');
    });

    it('sign-up refuses under 13s and stores the date of birth', async () => {
        const young = await api().post('/api/auth/register').send({ ...form, birthDate: yearsAgo(12) });
        expect(young.status).toBe(403);
        expect(young.body.code).toBe('UNDER_MIN_AGE');

        const ok = await api().post('/api/auth/register').send({ ...form, birthDate: yearsAgo(14) });
        expect(ok.status).toBe(201);
        const u = (await fakeDb.collection('users').doc(ok.body.user.uid).get()).data()!;
        expect(u.birthDate).toBe(yearsAgo(14));
        expect(u.promoPushOptOut).toBe(true);

        const none = await api().post('/api/auth/register').send({ ...form, email: 'old@app.com' });
        expect((await fakeDb.collection('users').doc(none.body.user.uid).get()).data()!.birthDateRequired).toBe(true);
    });

    it('a missing date of birth can be added once', async () => {
        await seedUser('nodob', 'client', { birthDateRequired: true });
        const h = bearer('nodob');
        expect((await api().post('/api/consent/birth-date').set('Authorization', h).send({ birthDate: yearsAgo(10) })).body.code).toBe('UNDER_MIN_AGE');
        const ok = await api().post('/api/consent/birth-date').set('Authorization', h).send({ birthDate: yearsAgo(16) });
        expect(ok.status).toBe(200);
        expect(ok.body.ageStatus).toBe('teen');
        expect((await api().post('/api/consent/birth-date').set('Authorization', h).send({ birthDate: yearsAgo(30) })).status).toBe(409);
    });
});

describe('parental consent', () => {
    it('teens cannot chat or call until a parent agrees; adults cannot start chats with them either', async () => {
        const blocked = await send('teen', 'shop1');
        expect(blocked.status).toBe(403);
        expect(blocked.body.code).toBe('PARENTAL_CONSENT_REQUIRED');
        expect((await call('teen', 'shop1')).body.code).toBe('PARENTAL_CONSENT_REQUIRED');
        expect((await send('shop1', 'teen')).body.code).toBe('RECIPIENT_RESTRICTED');
        expect((await send('legacy', 'shop1')).status).not.toBe(403);
    });

    it('a parent with Pointer approves, then can withdraw', async () => {
        const req = await api().post('/api/consent/request-app').set('Authorization', bearer('teen')).send({ parent: '+2348000000001' });
        expect(req.status).toBe(201);

        const list = await api().get('/api/consent/requests').set('Authorization', bearer('mum'));
        const id = list.body.requests[0].id;
        expect((await api().post(`/api/consent/requests/${id}/respond`).set('Authorization', bearer('shop1')).send({ decision: 'approve', relationship: 'parent', confirm: true })).status).toBe(403);
        const ok = await api().post(`/api/consent/requests/${id}/respond`).set('Authorization', bearer('mum')).send({ decision: 'approve', relationship: 'parent', confirm: true });
        expect(ok.status).toBe(200);

        const me = await api().get('/api/consent/me').set('Authorization', bearer('teen'));
        expect(me.body.mayContact).toBe(true);
        expect(me.body.consent.status).toBe('granted');
        expect((await send('teen', 'shop1')).status).not.toBe(403);

        const kids = await api().get('/api/consent/children').set('Authorization', bearer('mum'));
        expect(kids.body.children.map((c: any) => c.uid)).toEqual(['teen']);
        await api().post('/api/consent/children/teen/revoke').set('Authorization', bearer('mum'));
        expect((await send('teen', 'shop1')).body.code).toBe('PARENTAL_CONSENT_REQUIRED');
    });

    it('only adults can be asked, and email needs the email service', async () => {
        await seedUser('teen2', 'client', { birthDate: yearsAgo(16), phoneNumber: '+2348000000002' });
        expect((await api().post('/api/consent/request-app').set('Authorization', bearer('teen')).send({ parent: '+2348000000002' })).status).toBe(400);
        expect((await api().post('/api/consent/request-app').set('Authorization', bearer('mum')).send({ parent: '+2348000000001' })).status).toBe(400);
        const mail = await api().post('/api/consent/request-email').set('Authorization', bearer('teen')).send({ email: 'mum@example.com' });
        expect(mail.status).toBe(503);
    });
});
