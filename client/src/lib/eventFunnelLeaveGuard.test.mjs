import test from 'node:test';
import assert from 'node:assert/strict';
import { funnelPaymentStarted, leavingDestination, markFunnelPaymentStarted, releaseFunnelReservation } from './eventFunnelLeaveGuard.mjs';

const location = { href: 'https://bnms.iconn.app/ComplexEventDetail?id=1&reservation=abc' };
const click = (href, extra = {}, attrs = {}) => ({
  button: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...extra,
  target: { closest: () => href == null ? null : {
    getAttribute: name => name === 'href' ? href : attrs[name] ?? null,
    hasAttribute: name => Object.hasOwn(attrs, name),
  } },
});

test('a link to another page on the site is leaving', () => {
  assert.deepEqual(leavingDestination(click('/Events?x=1'), location),
    { href: 'https://bnms.iconn.app/Events?x=1', internal: true, path: '/Events?x=1' });
});
test('an external link in the same tab is leaving', () => {
  assert.equal(leavingDestination(click('https://example.com/a'), location).internal, false);
});
test('same page, new tab, downloads, modified clicks and non-web links are not leaving', () => {
  assert.equal(leavingDestination(click('/ComplexEventDetail?id=2'), location), null);
  assert.equal(leavingDestination(click('#terms'), location), null);
  assert.equal(leavingDestination(click('/Events', {}, { target: '_blank' }), location), null);
  assert.equal(leavingDestination(click('/file.pdf', {}, { download: '' }), location), null);
  assert.equal(leavingDestination(click('/Events', { metaKey: true }), location), null);
  assert.equal(leavingDestination(click('/Events', { button: 1 }), location), null);
  assert.equal(leavingDestination(click('mailto:a@b.c'), location), null);
  assert.equal(leavingDestination(click(null), location), null);
  assert.equal(leavingDestination(click('/Events', { defaultPrevented: true }), location), null);
});
test('payment-started marker can be set and cleared', () => {
  markFunnelPaymentStarted('ABC');
  assert.equal(funnelPaymentStarted('abc'), true);
  markFunnelPaymentStarted('abc', false);
  assert.equal(funnelPaymentStarted('abc'), false);
});
test('release posts the release action with keepalive and reports the outcome', async () => {
  let sent;
  const ok = await releaseFunnelReservation('s1', async (url, init) => {
    sent = { url, init };
    return { ok: true, json: async () => ({ released: true, state: 'cancelled' }) };
  });
  assert.equal(ok, true);
  assert.equal(sent.url, '/api/event-funnels/journey');
  assert.equal(sent.init.keepalive, true);
  assert.deepEqual(JSON.parse(sent.init.body), { action: 'release', sessionId: 's1' });
  assert.equal(await releaseFunnelReservation('s1', async () => { throw new Error('offline'); }), false);
  assert.equal(await releaseFunnelReservation('s1', async () => ({ ok: false, json: async () => ({}) })), false);
});
