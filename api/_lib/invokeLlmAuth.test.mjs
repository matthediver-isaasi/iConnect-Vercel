import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../integrations/invoke-llm.js';

test('the AI service is for signed-in people only', async () => {
  let calls = 0;
  const getClient = () => ({ chat: { completions: { create: async () => { calls += 1; return { choices: [{ message: { content: 'ok' } }] }; } } } });
  const call = async (context) => {
    const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; this.code ||= 200; return this; } };
    await handler({ method: 'POST', body: { prompt: 'hi' }, headers: {} }, res, { getContext: async () => context, getClient });
    return res;
  };
  assert.equal((await call({ isAuthenticated: false, tenantId: 't' })).code, 401);
  assert.equal(calls, 0);
  assert.equal((await call({ isAuthenticated: true, tenantId: 't', memberId: 'm' })).body.response, 'ok');
});
