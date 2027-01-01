import test from 'node:test';
import assert from 'node:assert/strict';
import { createIndexNewWorkspacesHandler } from './index-new-workspaces.js';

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
      processJobs: async (options) => { calls.push(options); return { processed: 1, errors: 0 }; },
    });
    const refused = response();
    await handler({ headers: {} }, refused);
    assert.equal(refused.statusCode, 401);
    const ran = response();
    await handler({ headers: { authorization: 'Bearer test-secret' } }, ran);
    assert.equal(ran.body.processed, 1);
    assert.deepEqual(calls.map((call) => call.tenantIds), [['w1']]);
  } finally {
    if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous;
  }
});
