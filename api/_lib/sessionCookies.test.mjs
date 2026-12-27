import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import cookieSignature from 'cookie-signature';

process.env.SESSION_SECRET = 'test-secret';
const rows = new Map();
mock.module('./database.js', { namedExports: { supabase: { from: () => {
  let sid; let remove = false;
  const q = {
    select: () => q, delete: () => { remove = true; return q; },
    eq: (_k, v) => { sid = v; if (remove) rows.delete(v); return q; },
    maybeSingle: async () => ({ data: rows.get(sid) || null, error: null }),
    then: (resolve) => resolve({ error: null }),
  };
  return q;
} } } });
const { getSession, destroySession } = await import('./session.js');

const cookie = (...ids) => ids.map((id) => `iconnect.sid=${encodeURIComponent(`s:${cookieSignature.sign(id, 'test-secret')}`)}`).join('; ');
const request = (header) => ({ headers: { host: 'dev.iconn.app', cookie: header } });
const live = () => ({ expire: new Date(Date.now() + 60_000).toISOString(), sess: { userType: 'tenant_user' } });

test('a dead cookie does not hide a live one', async () => {
  rows.clear(); rows.set('live', live()); rows.set('old', { ...live(), expire: '2020-01-01T00:00:00Z' });
  assert.equal((await getSession(request(cookie('gone', 'old', 'live')))).id, 'live');
  assert.equal(await getSession(request(cookie('gone'))), null);
  assert.equal(await getSession(request('iconnect.sid=s%3Aforged.bad')), null);
});

test('the first live cookie still wins', async () => {
  rows.clear(); rows.set('first', live()); rows.set('second', live());
  assert.equal((await getSession(request(cookie('first', 'second')))).id, 'first');
});

test('logout ends every session and clears both kinds of cookie', async () => {
  rows.clear(); rows.set('one', live()); rows.set('two', live());
  let header;
  await destroySession(request(cookie('one', 'two')), { setHeader: (_name, value) => { header = value; } });
  assert.equal(rows.size, 0);
  assert.equal(header.length, 2);
  assert.match(header[0], /Domain=\.iconn\.app/);
  assert.doesNotMatch(header[1], /Domain=/);
});
