import assert from 'node:assert/strict';
import test from 'node:test';

const { requireUploadSession } = await import('./uploadSession.js');
const { sessionUnavailable } = await import('./sessionAvailability.js');

function response() {
  return {
    statusCode: null,
    body: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

async function run(getContext) {
  const res = response();
  const context = await requireUploadSession({ headers: {} }, res, getContext);
  return { context, res };
}

test('strangers are refused, even when the hostname names an organisation', async () => {
  for (const value of [null, { isAuthenticated: false, tenantId: null }, { isAuthenticated: false, tenantId: 't1' }]) {
    const { context, res } = await run(async () => value);
    assert.equal(context, null);
    assert.equal(res.statusCode, 401);
  }
});

test('a signed-in user is allowed', async () => {
  const signedIn = { isAuthenticated: true, tenantId: 't1', memberId: 'm1' };
  const { context, res } = await run(async () => signedIn);
  assert.equal(context, signedIn);
  assert.equal(res.statusCode, null);
});

test('a stale tab for another organisation is refused', async () => {
  const { context, res } = await run(async () => ({ isAuthenticated: true, tenantId: 't1', tenantMismatch: true }));
  assert.equal(context, null);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'TENANT_CONTEXT_CHANGED');
});

test('a session outage is not reported as signed out, and nothing is uploaded', async () => {
  const { context, res } = await run(async () => { throw sessionUnavailable(); });
  assert.equal(context, null);
  assert.equal(res.statusCode, 503);
});

// Wiring check on the real handlers. The isolated runner blocks all network
// access; the placeholder values only let the database client be constructed.
process.env.SUPABASE_URL = 'http://database.invalid';
process.env.SUPABASE_SERVICE_KEY = 'placeholder';

for (const name of ['upload-file', 'signed-upload-url']) {
  test(`${name} refuses an anonymous request before reading the file`, async () => {
    const { default: handler } = await import(`../integrations/${name}.js`);
    const res = response();
    // No request stream or body: touching either would not produce a 401.
    await handler({ method: 'POST', headers: {} }, res);
    assert.equal(res.statusCode, 401);
  });
}
