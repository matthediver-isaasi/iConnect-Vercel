import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALWAYS, apiRequirement, isSatisfied } from '../../shared/packageApiRules.js';
import { computeEffectiveAccess } from '../../shared/packageAccess.js';
import { featureForScreen } from '../../shared/packageScreens.js';
import { createFunnelPublicHandler } from './eventFunnelPublic.js';
import { createEventFunnelJourneyHandler } from './eventFunnelJourneyHandler.js';
import { createEventFunnelCheckoutHandler } from './eventFunnelCheckoutHandler.js';

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const tenant = uuid(1), session = uuid(2), order = uuid(3), eventId = uuid(4);
const unentitled = async () => false;
// Any database call other than the rate limit means the refusal came too late.
const db = { rpc: async name => {
  assert.equal(name, 'event_funnel_consume_limit');
  return { data: true };
} };
const common = { db, entitled: unentitled, resolveTenant: async () => ({ id: tenant }),
  loadViewer: async () => ({ tenantId: tenant, memberId: uuid(5) }), resolveSelection: async () => assert.fail('priced') };

async function call(handler, body, method = 'POST') {
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
  await handler({ method, body, query: body, socket: {},
    headers: { host: 'fixture.test', 'content-type': 'application/json' } }, res);
  return res;
}

test('Event Funnels is in Pro, needs Standard Events, and owns the funnel screen', () => {
  const full = computeEffectiveAccess({ code: 'unlimited', is_full_access: true });
  assert.ok(full.features.includes('event-funnels'));
  assert.ok(!computeEffectiveAccess({ code: 'x', features: ['event-funnels'] }).features.includes('event-funnels'));
  assert.equal(featureForScreen('/EventFunnels?funnel=1'), 'event-funnels');
  assert.equal(featureForScreen('/EventReservation'), 'standard-events');
});

test('setup and new journeys need the feature; commitments stay open', () => {
  for (const path of ['event-funnels', 'event-funnels/start', 'event-funnels/offer']) {
    assert.equal(apiRequirement(path), 'event-funnels', path);
    assert.equal(isSatisfied(apiRequirement(path), ['standard-events']), false);
  }
  for (const path of ['event-funnels/entry', 'event-funnels/journey', 'event-funnels/checkout',
    'event-funnels/invoices', 'event-funnels/reversals', 'cron/event-funnel-recovery', 'cron/event-funnel-reversals']) {
    assert.equal(apiRequirement(path), ALWAYS, path);
  }
});

test('the booking page is told there is no funnel, so normal booking carries on', async () => {
  const res = await call(createFunnelPublicHandler('entry', common), { eventId, eventKind: 'simple' }, 'GET');
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { active: false, outcome: 'normal', reason: 'disabled' });
});

test('new journeys, offers and reservation changes are refused', async () => {
  for (const [handler, body] of [
    [createFunnelPublicHandler('start', common), { eventId, eventKind: 'simple', requestId: session, tickets: [{ id: 'A', quantity: 1 }] }],
    [createFunnelPublicHandler('offer', common), { sessionId: session, nodeId: 'source' }],
    [createEventFunnelJourneyHandler(common), { action: 'change', sessionId: session, command: {} }],
    [createEventFunnelJourneyHandler(common), { action: 'answers', sessionId: session, nodeId: 'source', answers: {} }],
  ]) {
    const res = await call(handler, body);
    assert.equal(res.code, 403);
    assert.equal(res.body.code, 'PACKAGE_FEATURE_UNAVAILABLE');
  }
});

test('new purchases are refused while existing orders complete, check and cancel', async () => {
  let existing = null;
  const saved = { id: order, state: 'payable', payment_method: 'card', snapshot: {} };
  const handler = createEventFunnelCheckoutHandler({ ...common,
    checkout: { readOrder: async () => existing, summary: async () => ({ order: saved }),
      quote: async () => assert.fail('quoted'), discount: async () => assert.fail('discounted'),
      prepare: async () => (existing || assert.fail('prepared')) },
    paymentFor: async () => ({ store: { readOwned: async () => saved }, service: {
      ensurePayment: async () => ({ state: 'processing' }), reconcile: async () => ({ state: 'confirmed' }),
      cancel: async () => ({ state: 'cancelled' }) } }) });
  const invoke = (action, extra = {}) => call(handler, { sessionId: session, action, ...extra });
  const prepare = { command: { expectedPayableMinor: 500 } };
  for (const [action, extra] of [['quote', { command: {} }], ['discount', { command: {} }], ['prepare', prepare]]) {
    assert.equal((await invoke(action, extra)).code, 403, action);
  }
  assert.equal((await invoke('summary')).code, 200);
  for (const action of ['payment', 'status', 'cancel']) assert.equal((await invoke(action, { orderId: order })).code, 200, action);
  existing = saved;
  assert.equal((await invoke('prepare', prepare)).code, 200, 'a lost prepare response is recovered');
});

test('live routes use the real package check', () => {
  for (const file of ['eventFunnelPublic.js', 'eventFunnelJourneyHandler.js', 'eventFunnelCheckoutHandler.js']) {
    assert.match(readFileSync(new URL(file, import.meta.url), 'utf8'), /entitled\s*=\s*funnelEntitled/);
  }
  assert.match(readFileSync(new URL('eventFunnelPackage.js', import.meta.url), 'utf8'), /packageGate\.allows\(tenantId, 'event-funnels'\)/);
});
