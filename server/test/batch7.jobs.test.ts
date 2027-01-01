import { describe, it, expect, beforeEach } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';
import { invalidateVendorList } from '../src/utils/vendors';
import { contactProblem, MAX_JOBS_PER_DAY } from '../src/routes/job.routes';

const CAT = 'Home & Domestic Services';
const IKEJA = { latitude: 6.6018, longitude: 3.3515 };
const LEKKI = { latitude: 6.4698, longitude: 3.5852 };   // ~30 km away
const ABUJA = { latitude: 9.0765, longitude: 7.3986 };   // ~500 km away

const job = (extra: Record<string, any> = {}) => ({
    title: 'Need a plumber for a leaking sink',
    description: 'Kitchen sink has been leaking for two days. Need someone to fix it this week.',
    category: CAT, state: 'Lagos', city: 'Ikeja', location: IKEJA, when: 'this_week', budgetMin: 10000, budgetMax: 25000,
    ...extra,
});
const post = (uid: string, body: any = job()) => api().post('/api/jobs').set('Authorization', bearer(uid)).send(body);
const notes = async (uid: string) => (await fakeDb.collection('users').doc(uid).collection('notifications').get()).docs.map(d => d.data());

beforeEach(async () => {
    invalidateVendorList();
    await seedUser('ada');
    await seedUser('boss', 'admin');
    await seedUser('near', 'vendor', { category: `${CAT} - Plumbing` });
    await fakeDb.collection('vendors').doc('near').set({ location: LEKKI }, { merge: true });
    await seedUser('far', 'vendor', { category: CAT });
    await fakeDb.collection('vendors').doc('far').set({ location: ABUJA }, { merge: true });
    await seedUser('addr', 'vendor', { category: CAT });
    await fakeDb.collection('vendors').doc('addr').set({ address: '12 Allen Avenue, Ikeja, Lagos' }, { merge: true });
    await seedUser('chef', 'vendor', { category: 'Food & Agriculture - Catering' });
    await fakeDb.collection('vendors').doc('chef').set({ location: IKEJA }, { merge: true });
});

describe('Jobs', () => {
    it('an adult posts a job; nearby vendors in the same category are alerted, others are not', async () => {
        const res = await post('ada');
        expect(res.status).toBe(201);
        expect(res.body.job.status).toBe('open');
        expect(res.body.job.alertedCount).toBe(2);
        expect((await notes('near'))[0]).toMatchObject({ type: 'job', data: { jobId: res.body.job.id } });
        expect(await notes('addr')).toHaveLength(1);
        expect(await notes('far')).toHaveLength(0);
        expect(await notes('chef')).toHaveLength(0);

        const list = await api().get('/api/jobs').query({ category: CAT, state: 'Lagos' });
        expect(list.body.jobs.map((j: any) => j.id)).toEqual([res.body.job.id]);
        expect(list.body.jobs[0].alertedCount).toBeUndefined(); // only the poster sees it
        expect((await api().get('/api/jobs').query({ state: 'Kano' })).body.jobs).toHaveLength(0);
    });

    it('vendors who turned alerts off, and vendors over the daily cap, are skipped', async () => {
        await api().put('/api/jobs/settings/alerts').set('Authorization', bearer('near')).send({ enabled: false });
        expect((await api().get('/api/jobs/settings/alerts').set('Authorization', bearer('near'))).body.enabled).toBe(false);
        await fakeDb.collection('users').doc('addr').set({ jobAlertDay: { day: new Date().toISOString().slice(0, 10), count: 5 } }, { merge: true });
        const res = await post('ada');
        expect(res.body.job.alertedCount).toBe(0);
        expect(await notes('near')).toHaveLength(0);
    });

    it('phone numbers, emails and links are refused', async () => {
        expect(contactProblem('call me on 0803 123 4567')).toBeTruthy();
        expect(contactProblem('+234-803-123-4567')).toBeTruthy();
        expect(contactProblem('mail ada@example.com')).toBeTruthy();
        expect(contactProblem('see www.mysite.com')).toBeTruthy();
        expect(contactProblem('wa.me/2348031234567')).toBeTruthy();
        expect(contactProblem('Need 2 rooms painted, about 30 sqm, by Friday')).toBeNull();
        const res = await post('ada', job({ description: 'Leaking sink, please WhatsApp me on 08031234567 today' }));
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('CONTACT_DETAILS');
    });

    it('teens can look but not post; bad input is refused; the daily limit applies', async () => {
        await seedUser('teen', 'client', { birthDate: '2012-05-05', birthDateRequired: true });
        expect((await post('teen')).status).toBe(403);
        expect((await post('ada', job({ category: 'Not a category' }))).status).toBe(400);
        expect((await post('ada', job({ state: 'Atlantis' }))).status).toBe(400);
        expect((await post('ada', job({ budgetMin: 5000, budgetMax: 100 }))).status).toBe(400);
        expect((await post('ada', job({ expiryDays: 31 }))).status).toBe(400);
        expect((await api().post('/api/jobs').send(job())).status).toBe(401);
        for (let i = 0; i < MAX_JOBS_PER_DAY; i++) expect((await post('ada')).status).toBe(201);
        expect((await post('ada')).status).toBe(429);
    });

    it('a vendor says they are interested once; the poster is told and sees who responded', async () => {
        const id = (await post('ada')).body.job.id;
        const r1 = await api().post(`/api/jobs/${id}/interest`).set('Authorization', bearer('near'));
        expect(r1.status).toBe(200);
        expect(r1.body.posterId).toBe('ada');
        await api().post(`/api/jobs/${id}/interest`).set('Authorization', bearer('near'));
        const detail = await api().get(`/api/jobs/${id}`).set('Authorization', bearer('near'));
        expect(detail.body.job.interested).toBe(true);
        expect(detail.body.job.interestedCount).toBe(1);
        expect((await notes('ada')).filter(n => n.type === 'job')).toHaveLength(1);

        const who = await api().get(`/api/jobs/${id}/interested`).set('Authorization', bearer('ada'));
        expect(who.body.people.map((p: any) => p.uid)).toEqual(['near']);
        expect((await api().get(`/api/jobs/${id}/interested`).set('Authorization', bearer('near'))).status).toBe(403);

        // clients can't respond, and nobody responds to their own job
        await seedUser('bob');
        expect((await api().post(`/api/jobs/${id}/interest`).set('Authorization', bearer('bob'))).body.code).toBe('VENDORS_ONLY');
        expect((await api().post(`/api/jobs/${id}/interest`).set('Authorization', bearer('ada'))).status).toBe(400);
    });

    it('the poster marks it filled; filled jobs leave the list and stop taking responses', async () => {
        const id = (await post('ada')).body.job.id;
        expect((await api().post(`/api/jobs/${id}/status`).set('Authorization', bearer('near')).send({ status: 'filled' })).status).toBe(403);
        expect((await api().post(`/api/jobs/${id}/status`).set('Authorization', bearer('ada')).send({ status: 'filled' })).status).toBe(200);
        expect((await api().get('/api/jobs')).body.jobs).toHaveLength(0);
        expect((await api().post(`/api/jobs/${id}/interest`).set('Authorization', bearer('near'))).status).toBe(400);
        expect((await api().get('/api/jobs/mine').set('Authorization', bearer('ada'))).body.jobs[0].status).toBe('filled');
    });

    it('edits keep the category and still refuse contact details', async () => {
        const id = (await post('ada')).body.job.id;
        const ok = await api().put(`/api/jobs/${id}`).set('Authorization', bearer('ada')).send({ title: 'Plumber needed urgently', category: 'Food & Agriculture' });
        expect(ok.status).toBe(200);
        expect(ok.body.job.title).toBe('Plumber needed urgently');
        expect(ok.body.job.category).toBe(CAT);
        expect((await api().put(`/api/jobs/${id}`).set('Authorization', bearer('ada')).send({ description: 'Call 0803 123 4567 for details please' })).status).toBe(400);
        expect((await api().put(`/api/jobs/${id}`).set('Authorization', bearer('near')).send({ title: 'Hijacked title' })).status).toBe(403);
    });

    it('admins list and remove jobs (the poster is told); reports on jobs can remove them', async () => {
        const id = (await post('ada')).body.job.id;
        expect((await api().get('/api/jobs/admin/list').set('Authorization', bearer('ada'))).status).toBe(403);
        expect((await api().get('/api/jobs/admin/list').set('Authorization', bearer('boss'))).body.jobs).toHaveLength(1);
        const del = await api().delete(`/api/jobs/${id}`).set('Authorization', bearer('boss')).send({ reason: 'Looks like a scam' });
        expect(del.status).toBe(200);
        expect((await api().get(`/api/jobs/${id}`)).status).toBe(404);
        expect((await api().get(`/api/jobs/${id}`).set('Authorization', bearer('ada'))).body.job.removedReason).toBe('Looks like a scam');
        expect((await notes('ada')).some(n => n.title === 'Your job was removed')).toBe(true);

        const id2 = (await post('ada')).body.job.id;
        const rep = await api().post('/api/moderation/report').set('Authorization', bearer('near'))
            .send({ targetType: 'job', targetId: id2, targetUserId: 'ada', reason: 'Spam, scam, or misleading information' });
        expect(rep.status).toBeLessThan(300);
    });
});
