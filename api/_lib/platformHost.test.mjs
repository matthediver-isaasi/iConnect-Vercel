import assert from 'node:assert/strict';
import { test } from 'node:test';
import { platformDomain, requestPlatformDomain, signupRedirect } from '../../shared/platformHost.js';
import { isPlatformOnlyPath } from '../../shared/salesHosts.js';
import { appBaseUrl } from '../_routes/public/signup-start.js';
import middleware from '../../middleware.js';

test('links stay on the environment they started from', () => {
  for (const host of ['dev.iconn.app', 'acme.dev.iconn.app', 'DEV.iconn.app:443']) assert.equal(platformDomain(host), 'dev.iconn.app', host);
  for (const host of ['iconn.app', 'www.iconn.app', 'acme.iconn.app']) assert.equal(platformDomain(host), 'iconn.app', host);
});

test('an unknown host can never become a link', () => {
  for (const host of ['evil.example', 'eviliconn.app', 'iconn.app.evil.example', '', undefined]) {
    assert.equal(platformDomain(host), 'iconn.app');
    assert.equal(platformDomain(host, null), null);
  }
});

const LIVE = ['iconn.app', 'www.iconn.app', 'acme.iconn.app', 'members.example.org'];
const SALES = ['isaasi.co.uk', 'www.isaasi.co.uk'];
const TEST = ['localhost:5000', '127.0.0.1', 'x-00.riker.replit.dev', 'app.vercel.app', 'dev.iconn.app', 'acme.dev.iconn.app', 'preview.iconn.app'];

test('live signup moves to isaasi.co.uk with its query values', () => {
  for (const host of LIVE) {
    for (const path of ['/signup', '/Signup/', '/register']) {
      assert.equal(signupRedirect(host, path, '?level=core&error=x'), 'https://isaasi.co.uk/signup?level=core&error=x', host + path);
    }
    for (const path of ['/', '/signup-verify', '/admin/login', '/signups']) assert.equal(signupRedirect(host, path), null, host + path);
  }
});

test('isaasi.co.uk and test copies serve signup where it is, so nothing loops', () => {
  for (const host of [...SALES, ...TEST]) assert.equal(signupRedirect(host, '/signup'), null, host);
  for (const path of ['/signup', '/register']) assert.equal(isPlatformOnlyPath(path), false, path);
  for (const path of ['/signup-verify', '/login', '/admin/login', '/platform']) assert.equal(isPlatformOnlyPath(path), true, path);
});

test('direct page loads follow the same rules, for people and crawlers', async () => {
  const load = (host, agent) => middleware(new Request(`https://${host}/register?level=core`, { headers: { 'user-agent': agent } }));
  for (const agent of ['Mozilla/5.0', 'Googlebot']) {
    const moved = await load('acme.iconn.app', agent);
    assert.equal(moved.status, 307);
    assert.equal(moved.headers.get('location'), 'https://isaasi.co.uk/signup?level=core');
    for (const host of [...SALES, 'dev.iconn.app']) assert.equal(await load(host, agent), undefined, host);
  }
});

test('a signup begun on isaasi.co.uk is verified on live iconn.app, whatever APP_URL says', (t) => {
  const before = process.env.APP_URL;
  process.env.APP_URL = 'https://dev.iconn.app';
  t.after(() => { if (before === undefined) delete process.env.APP_URL; else process.env.APP_URL = before; });
  for (const host of SALES) {
    const req = { headers: { host } };
    assert.equal(appBaseUrl(req), 'https://iconn.app', host);
    assert.equal(requestPlatformDomain(req, 'dev.iconn.app'), 'iconn.app', host);
  }
  assert.equal(appBaseUrl({ headers: { host: 'dev.iconn.app' } }), 'https://dev.iconn.app');
});
