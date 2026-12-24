import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sendSessionUnavailable, SessionUnavailableError } from '../_lib/sessionAvailability.js';

const source = readFileSync(new URL('./[id].js', import.meta.url), 'utf8')
  .replace(/import[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
  .replace('export default async function handler', 'return async function handler').replace(/^export default packageGated\((\w+)\);$/m, 'return $1;');

async function request(error) {
  let dbCalls = 0;
  const handler = new Function('supabase', 'getTenantContext', 'sendSessionUnavailable', source)(
    { from() { dbCalls++; throw new Error('No database access allowed before verified auth'); } },
    async () => { throw error; },
    sendSessionUnavailable,
  );
  const res = {
    statusCode: 200, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ method: 'PATCH', headers: {}, query: { id: 'session' }, body: { title: 'Draft' } }, res);
  assert.equal(dbCalls, 0);
  return res;
}

test('session verification outage returns a structured pre-write 503, not an uncaught invocation error', async () => {
  const res = await request(new SessionUnavailableError());
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { code: 'SESSION_UNAVAILABLE', error: 'Session verification is temporarily unavailable.' });
  assert.equal(res.headers['Cache-Control'], 'private, no-store');
});

test('unexpected authentication errors also stay inside the request boundary', async t => {
  t.mock.method(console, 'error', () => {});
  const res = await request(new Error('private database error'));
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { error: 'Could not verify access to this session' });
  assert.equal(res.body.code, undefined);
});
