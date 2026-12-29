import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { api, bearer, seedUser } from './helpers';

/**
 * Security sweep: finds every route in the server's code and attacks each one.
 *  - signed-out requests to private routes are refused (401)
 *  - a normal user cannot use any admin route (403)
 *  - junk input never crashes a route (no 500s)
 */

const ROUTES_DIR = path.join(__dirname, '..', 'src', 'routes');
const APP = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.ts'), 'utf8');

interface Route { method: string; url: string; file: string; needsAuth: boolean; adminOnly: boolean; line: string }

function mounts(): Record<string, string> {
    const out: Record<string, string> = {};
    const imports: Record<string, string> = {};
    for (const m of APP.matchAll(/import (\w+) from '\.\/routes\/([\w.]+)'/g)) imports[m[1]] = m[2] + '.ts';
    for (const m of APP.matchAll(/app\.use\('([^']+)', (\w+)\)/g)) if (imports[m[2]]) out[imports[m[2]]] = m[1];
    return out;
}

function collectRoutes(): Route[] {
    const base = mounts();
    // Sub-routers mounted inside route files
    base['pushCampaign.routes.ts'] = '/api/promotions/admin/push';
    const routes: Route[] = [];
    for (const file of fs.readdirSync(ROUTES_DIR)) {
        const prefix = base[file];
        if (!prefix) continue;
        const src = fs.readFileSync(path.join(ROUTES_DIR, file), 'utf8');
        const routerWide = /^router\.use\((authenticateUser|'\/:userId', authenticateUser)/m.test(src);
        const routerAdmin = /^router\.use\(authenticateUser, requireAdmin\)/m.test(src);
        const adminWide = /^admin\.use\(authenticateUser, requireAdmin\)/m.test(src);
        for (const m of src.matchAll(/^(router|admin)\.(get|post|put|patch|delete)\((\[[^\]]+\]|'[^']*')([^\n]*)/gm)) {
            const [, who, method, rawPath, rest] = m;
            const paths = rawPath.startsWith('[') ? [...rawPath.matchAll(/'([^']*)'/g)].map(x => x[1]) : [rawPath.slice(1, -1)];
            for (const p of paths) {
                const sub = who === 'admin' ? '/admin' : '';
                const url = (prefix + sub + p).replace(/:(\w+)/g, 'zz_$1').replace(/\/$/, '') || '/';
                const adminOnly = routerAdmin || (who === 'admin' && adminWide) || /requireAdmin/.test(rest);
                const needsAuth = adminOnly || routerWide || /authenticateUser|signalAuth/.test(rest) && !/optionalAuthenticateUser/.test(rest);
                routes.push({ method, url, file, needsAuth, adminOnly, line: `${method.toUpperCase()} ${prefix}${sub}${p}` });
            }
        }
    }
    return routes;
}

const ROUTES = collectRoutes();
const send = (r: Route, auth?: string, body: any = {}) => {
    const req = (api() as any)[r.method](r.url);
    if (auth) req.set('Authorization', auth);
    return r.method === 'get' || r.method === 'delete' ? req : req.send(body);
};

describe('security sweep', () => {
    beforeAll(async () => {
        await seedUser('mallory');
        await seedUser('vince', 'vendor');
    });

    it('finds the server routes', () => {
        expect(ROUTES.length).toBeGreaterThan(100);
        expect(ROUTES.filter(r => r.adminOnly).length).toBeGreaterThan(20);
    });

    it('refuses signed-out requests to every private route', async () => {
        const open: string[] = [];
        for (const r of ROUTES.filter(x => x.needsAuth)) {
            const res = await send(r);
            if (res.status !== 401 && res.status !== 403) open.push(`${r.line} -> ${res.status}`);
        }
        expect(open).toEqual([]);
    });

    it('a normal user or vendor cannot use any admin route', async () => {
        const open: string[] = [];
        for (const r of ROUTES.filter(x => x.adminOnly)) {
            for (const who of ['mallory', 'vince']) {
                const res = await send(r, bearer(who), { role: 'admin', status: 'approved' });
                if (res.status !== 403) open.push(`${who}: ${r.line} -> ${res.status}`);
            }
        }
        expect(open).toEqual([]);
    });

    it('junk input never crashes a route', async () => {
        const junk = [
            { __proto__: { isAdmin: true }, constructor: { prototype: { isAdmin: true } } },
            { text: { $gt: '' }, id: ['a', 'b'], limit: -1, page: 'NaN', userId: '../../etc', data: 'x'.repeat(5000) },
            { image: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+', file: '<html></html>' },
        ];
        const crashes: string[] = [];
        let checked = 0;
        for (const r of ROUTES) {
            for (const body of junk) {
                // the account may have deleted itself on an earlier route
                await seedUser('mallory');
                const res = await send(r, bearer('mallory'), body);
                if (res.status >= 500) crashes.push(`${r.line} -> ${res.status} ${JSON.stringify(res.body).slice(0, 80)}`);
                if (res.status !== 401) checked++;
            }
        }
        expect(crashes).toEqual([]);
        // the routes really ran as a signed-in user (not just turned away)
        expect(checked).toBeGreaterThan(ROUTES.length * 2);
    }, 120_000);

    it('a disguised web page or script is not accepted as an upload', async () => {
        const html = Buffer.from('<html><script>alert(1)</script></html>').toString('base64');
        const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
        for (const data of [`data:image/png;base64,${html}`, `data:image/jpeg;base64,${svg}`]) {
            const res = await api().post('/api/vendors/upload-image').set('Authorization', bearer('vince')).send({ image: data, imageData: data });
            expect(res.status).toBeGreaterThanOrEqual(400);
            expect(res.status).toBeLessThan(500);
        }
    });

    it('rejects oversized request bodies outside the upload routes', async () => {
        const res = await api().post('/api/chats/messages').set('Authorization', bearer('mallory'))
            .set('Content-Type', 'application/json').send(JSON.stringify({ text: 'x'.repeat(2 * 1024 * 1024) }));
        expect(res.status).toBe(413);
    });
});
