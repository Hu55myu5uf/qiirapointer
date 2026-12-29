import { describe, it, expect } from 'vitest';
import { api } from './helpers';

describe('security headers', () => {
    it('every response carries the safe headers', async () => {
        const res = await api().get('/health');
        expect(res.headers['x-content-type-options']).toBe('nosniff');
        expect(res.headers['x-frame-options']).toBe('DENY');
        expect(res.headers['x-xss-protection']).toBe('0');
        expect(res.headers['referrer-policy']).toBe('no-referrer');
        expect(res.headers['x-permitted-cross-domain-policies']).toBe('none');
        expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('the address check shows only the caller\'s own address', async () => {
        const res = await api().get('/health/ip');
        expect(res.status).toBe(200);
        expect(Object.keys(res.body).sort()).toEqual(['clientIsFirstEntry', 'forwardedEntries', 'ip', 'matchesCloudflare']);
    });
});
