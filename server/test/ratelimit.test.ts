import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { api } from './helpers';

describe('rate limiting', () => {
    beforeAll(() => { process.env.RATE_LIMIT_IN_TESTS = '1'; });
    afterAll(() => { delete process.env.RATE_LIMIT_IN_TESTS; });

    it('cannot be bypassed by sending a fake X-Forwarded-For header', async () => {
        let lastStatus = 0;
        for (let i = 0; i < 41; i++) {
            // The attacker rotates a fake IP every request. As on Render, Cloudflare then appends the
            // attacker's REAL address (203.0.113.7), and two proxy hops append their own; the server
            // trusts exactly those hops, so the real address is used and the fake one ignored.
            const res = await api().post('/api/auth/login')
                .set('X-Forwarded-For', `10.0.0.${i}, 203.0.113.7, 198.51.100.20, 10.26.0.5`)
                .send({});
            lastStatus = res.status;
        }
        // 40 allowed per window; the 41st is blocked even though every "IP" was different
        expect(lastStatus).toBe(429);
    });

    it('different real visitors get their own limits', async () => {
        const res = await api().post('/api/auth/login')
            .set('X-Forwarded-For', '203.0.113.99, 198.51.100.20, 10.26.0.5')
            .send({});
        expect(res.status).not.toBe(429);
    });
});
