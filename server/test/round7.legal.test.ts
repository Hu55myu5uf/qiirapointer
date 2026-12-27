import { describe, it, expect, afterEach } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';
import { LEGAL_VERSION } from '../src/config/legal';

describe('legal pages', () => {
    afterEach(() => { delete process.env.POINTER_CONTACT_EMAIL; delete process.env.POINTER_LEGAL_NAME; });

    it('serves the privacy policy, terms and account-deletion pages publicly', async () => {
        for (const [path, heading] of [['/privacy', 'Privacy Policy'], ['/terms', 'Terms of Service'], ['/delete-account', 'Delete your Pointer account']]) {
            const res = await api().get(path);
            expect(res.status).toBe(200);
            expect(res.headers['content-type']).toMatch(/text\/html/);
            expect(res.headers['content-security-policy']).toMatch(/default-src 'none'/);
            expect(res.text).toContain(`<h1>${heading}</h1>`);
        }
    });

    it('shows the contact email when set, escaped, and ignores an invalid one', async () => {
        process.env.POINTER_CONTACT_EMAIL = 'help@pointer.example';
        process.env.POINTER_LEGAL_NAME = 'Pointer <Ltd>';
        const res = await api().get('/privacy');
        expect(res.text).toContain('mailto:help@pointer.example');
        expect(res.text).toContain('Pointer &lt;Ltd&gt;');
        expect(res.text).not.toContain('Pointer <Ltd>');

        process.env.POINTER_CONTACT_EMAIL = '"><script>x</script>@a.b';
        const bad = await api().get('/terms');
        expect(bad.text).not.toContain('<script>');
        expect(bad.text).toContain('Pointer Customer Support');
    });
});

describe('agreeing to the terms', () => {
    const form = { email: 'new@user.com', password: 'password123', role: 'client', fullName: 'New User' };

    it('sign-up needs the box ticked and records the version agreed to', async () => {
        process.env.REQUIRE_TERMS_AT_SIGNUP = 'yes';
        try {
            const missing = await api().post('/api/auth/register').send(form);
            expect(missing.status).toBe(400);
            expect(missing.body.error).toMatch(/Terms/);
        } finally {
            delete process.env.REQUIRE_TERMS_AT_SIGNUP;
        }

        const ok = await api().post('/api/auth/register').send({ ...form, acceptedTerms: true });
        expect(ok.status).toBe(201);
        const user = (await fakeDb.collection('users').doc(ok.body.user.uid).get()).data()!;
        expect(user.termsVersion).toBe(LEGAL_VERSION);
        expect(typeof user.termsAcceptedAt).toBe('string');
    });

    it('older apps that send no answer can still sign up, with no agreement recorded', async () => {
        const res = await api().post('/api/auth/register').send({ ...form, email: 'old@app.com' });
        expect(res.status).toBe(201);
        const user = (await fakeDb.collection('users').doc(res.body.user.uid).get()).data()!;
        expect(user.termsVersion).toBeUndefined();
        expect(user.termsAcceptedAt).toBeUndefined();
    });

    it('a string "true" does not count as agreeing', async () => {
        const res = await api().post('/api/auth/register').send({ ...form, acceptedTerms: 'true' });
        expect(res.status).toBe(400);
    });

    it('Google sign-up records agreement only when sent; existing users agree later', async () => {
        const withTerms = await api().post('/api/auth/oauth').send({ idToken: 'valid:g1', provider: 'google', acceptedTerms: true });
        expect(withTerms.status).toBe(200);
        expect(withTerms.body.user.termsVersion).toBe(LEGAL_VERSION);

        const without = await api().post('/api/auth/oauth').send({ idToken: 'valid:g2', provider: 'google' });
        expect(without.status).toBe(200);
        expect(without.body.user.termsVersion).toBeUndefined();
    });

    it('accept-terms needs sign-in and saves the current version to your own profile', async () => {
        await seedUser('old', 'client');
        expect((await api().post('/api/auth/accept-terms')).status).toBe(401);

        const res = await api().post('/api/auth/accept-terms').set('Authorization', bearer('old')).send({ termsVersion: '1999-01-01' });
        expect(res.status).toBe(200);
        expect(res.body.termsVersion).toBe(LEGAL_VERSION);

        const me = await api().get('/api/auth/user/old').set('Authorization', bearer('old'));
        expect(me.body.user.termsVersion).toBe(LEGAL_VERSION);
    });

    it('the profile edit route cannot fake the agreement', async () => {
        await seedUser('sneaky', 'client');
        await api().put('/api/auth/user/sneaky').set('Authorization', bearer('sneaky')).send({ termsVersion: '2099-01-01', fullName: 'Sneaky' });
        const user = (await fakeDb.collection('users').doc('sneaky').get()).data()!;
        expect(user.termsVersion).toBeUndefined();
    });
});

describe('retired paid features', () => {
    it('the badge purchase, advert request and advert queue routes are gone', async () => {
        await seedUser('ven', 'vendor');
        await seedUser('boss', 'admin');
        expect((await api().post('/api/vendors/ven/badge/purchase').set('Authorization', bearer('ven'))).status).toBe(404);
        expect((await api().post('/api/vendors/ven/advert-request').set('Authorization', bearer('ven')).send({ postId: 'p1' })).status).toBe(404);
        expect((await api().get('/api/admin/adverts/pending').set('Authorization', bearer('boss'))).status).toBe(404);
    });
});
