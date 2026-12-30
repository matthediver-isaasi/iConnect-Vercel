import test from 'node:test';
import assert from 'node:assert/strict';
import { createAireSupportHandler } from '../_routes/public/aire-support.js';

const valid = { fullName: 'Ada', email: 'ada@example.org', organisation: 'Example Society', deviceType: 'iPhone', description: 'It <b>stops</b>.' };
const call = async (handler, body) => {
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(data) { this.body = data; return this; } };
  await handler({ method: 'POST', body, headers: {} }, res);
  return res;
};

test('a support request is emailed to isaasi with a checked screenshot', async () => {
  const sent = [];
  const handler = createAireSupportHandler({ email: async (message) => { sent.push(message); return { success: true }; } });
  const png = Buffer.from('\x89PNG\r\n\x1a\nrest', 'latin1').toString('base64');
  const res = await call(handler, { ...valid, screenshot: png });
  assert.equal(res.code, 201);
  assert.match(res.body.reference, /^AIRE-/);
  assert.equal(sent[0].to, 'hello@isaasi.co.uk');
  assert.equal(sent[0].replyTo, valid.email);
  assert.equal(sent[0].attachments[0].filename, 'screenshot.png');
  assert.doesNotMatch(sent[0].html, /<b>/);
});

test('bad input, bots, floods and failed sends are not confirmed', async () => {
  let ok = true;
  const sent = [];
  const handler = createAireSupportHandler({ email: async (message) => { sent.push(message); return { success: ok }; } });
  assert.equal((await call(handler, { ...valid, email: 'nope' })).code, 400);
  assert.equal((await call(handler, { ...valid, company_url: 'x' })).code, 400);
  assert.equal((await call(handler, { ...valid, screenshot: Buffer.from('<svg/>').toString('base64') })).code, 400);
  assert.equal(sent.length, 0);
  ok = false;
  assert.equal((await call(handler, valid)).code, 500);
  ok = true;
  await call(handler, valid);
  await call(handler, valid);
  assert.equal((await call(handler, valid)).code, 429);
});
