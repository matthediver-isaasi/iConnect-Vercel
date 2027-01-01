import test from 'node:test';
import assert from 'node:assert/strict';
import { createIndexNewWorkspacesHandler } from './index-new-workspaces.js';
import { requestWorkspaceIndexing } from '../_lib/workspaceIndexingRequest.js';

const response = () => ({ status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test('only an authorised run indexes, and only the new workspaces', async () => {
  const previous = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test-secret';
  try {
    const calls = [];
    const query = { select: () => query, gte: () => query, not: async () => ({ data: [{ id: 'w1' }], error: null }) };
    const handler = createIndexNewWorkspacesHandler({
      db: { from: () => query },
      getOpenAIClient: () => ({}),
      processJobs: async (options) => { calls.push(options); return { processed: calls.length === 2 ? 1 : 0, errors: 0 }; },
    });
    const refused = response();
    await handler({ headers: {} }, refused);
    assert.equal(refused.statusCode, 401);
    const ran = response();
    await handler({ headers: { authorization: 'Bearer test-secret' } }, ran);
    assert.deepEqual(calls.map((call) => call.tenantIds), [['w1']]);
    // A named workspace is worked through until nothing is left.
    const named = response();
    await handler({ headers: { authorization: 'Bearer test-secret' }, body: { tenantId: 'w2' } }, named);
    assert.equal(named.body.processed, 1);
    assert.deepEqual(calls.slice(1).map((call) => call.tenantIds), [['w2'], ['w2']]);
  } finally {
    if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous;
  }
});

test('setup asks for indexing only at a configured address, and never fails on it', async () => {
  const sent = [];
  const send = async (url, options) => { sent.push([url, options.body]); };
  assert.equal(await requestWorkspaceIndexing('w1', { env: {}, send }), false);
  assert.equal(await requestWorkspaceIndexing('w1', { env: { CRON_SECRET: 's', VERCEL_URL: 'app.example' }, send }), true);
  assert.deepEqual(sent, [['https://app.example/api/cron/index-new-workspaces', '{"tenantId":"w1"}']]);
  const failing = async () => { throw new Error('offline'); };
  assert.equal(await requestWorkspaceIndexing('w1', { env: { CRON_SECRET: 's', VERCEL_URL: 'app.example' }, send: failing }), false);
});
