import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFunnelRoute, validateFunnelGraph } from './eventFunnelGraph.mjs';
import { assertFunnelCheckoutSelections, funnelSourceLine, planFunnelJourneyChange, readFunnelJourney } from './eventFunnelJourney.mjs';

// Company pays for the conference ticket; the attendee then pays for dinner.
const event = id => ({ kind: 'simple', id, tenantId: 'tenant' });
const graph = () => ({ version: 1, tenantId: 'tenant', entry: 'source', reservationSeconds: 900, invoiceMode: 'per_event', nodes: [
  { id: 'source', type: 'source', event: event('conference'), ticketIds: ['T'], requires: [], accept: 'pay' },
  { id: 'pay', type: 'checkout_stage', name: 'Company payment', accept: 'dinner' },
  { id: 'dinner', type: 'event', event: event('dinner'), ticketIds: ['D'], requires: ['source'], accept: 'checkout', skip: 'checkout' },
  { id: 'checkout', type: 'checkout' },
] });
const line = (node_id, ticket_id, extra = {}) => ({ node_id, ticket_id, quantity: 1, places: 1,
  event_kind: 'simple', event_id: node_id === 'source' ? 'conference' : 'dinner',
  price_snapshot: { unitMinor: 1000, currency: 'GBP', purchaser: { email: 'p@example.test' } }, ...extra });
const snapshot = ({ holds = [], settled = [], decisions = {} } = {}) => ({
  graph: graph(), serverNow: '2030-01-01T00:01:00Z', drafts: {}, holds, settled,
  session: { revision: 3, state: 'held', expires_at: '2030-01-01T00:15:00Z', journey: { version: 1, decisions, checkoutNow: false } },
});

test('a mid-journey checkout step validates and is forbidden in step blocks', () => {
  assert.ok(validateFunnelGraph(graph()));
  const bad = graph(); bad.nodes[1].extra = true;
  assert.throws(() => validateFunnelGraph(bad), /mid-journey/);
  const long = graph(); long.nodes[1].name = 'x'.repeat(121);
  assert.throws(() => validateFunnelGraph(long));
});

test('the route pauses at the step only while unpaid items exist', () => {
  const g = graph();
  const paused = evaluateFunnelRoute(g, { selections: [{ nodeId: 'source', tickets: [{ id: 'T', quantity: 1 }] }] });
  assert.equal(paused.atCheckout, true); assert.equal(paused.checkoutStageId, 'pay');
  assert.deepEqual(paused.payableNodeIds, ['source']);
  const after = evaluateFunnelRoute(g, { selections: [{ nodeId: 'source', tickets: [{ id: 'T', quantity: 1 }] }],
    settledNodeIds: ['source'], settledStageIds: ['pay'] });
  assert.equal(after.atCheckout, false); assert.equal(after.currentNodeId, 'dinner');
  assert.throws(() => evaluateFunnelRoute(g, { selections: [], settledNodeIds: ['source'], settledStageIds: ['pay'] }));
  assert.throws(() => evaluateFunnelRoute(g, { selections: [{ nodeId: 'source', tickets: [{ id: 'T', quantity: 1 }] }],
    settledNodeIds: ['source'], settledStageIds: ['dinner'] }));
});

test('after a paid step, the final checkout charges only new items and earlier purchases satisfy prerequisites', () => {
  const settled = [line('source', 'T', { stage_node_id: 'pay', order_id: 'o1' })];
  const s = snapshot({ settled });
  const plan = planFunnelJourneyChange(s, { type: 'select', expectedRevision: 3, nodeId: 'dinner', tickets: [{ id: 'D', quantity: 1 }] });
  assert.deepEqual(plan.selections.map(x => x.nodeId), ['dinner']);
  const final = readFunnelJourney(snapshot({ settled, holds: [line('dinner', 'D')] }));
  assert.equal(final.route.atCheckout, true); assert.equal(final.route.checkoutStageId, null);
  assert.deepEqual(final.route.payableNodeIds, ['dinner']);
  assertFunnelCheckoutSelections(final);
  assert.equal(funnelSourceLine(snapshot({ settled })).node_id, 'source');
});

test('paid items are locked and source-only checkout is unavailable', () => {
  const s = snapshot({ settled: [line('source', 'T', { stage_node_id: 'pay' })] });
  assert.throws(() => planFunnelJourneyChange(s, { type: 'select', expectedRevision: 3, nodeId: 'source', tickets: [{ id: 'T', quantity: 2 }] }),
    { code: 'CHECKOUT_LOCKED' });
  assert.throws(() => planFunnelJourneyChange(s, { type: 'source_only', expectedRevision: 3 }), { code: 'CHECKOUT_LOCKED' });
});

test('declining everything after a paid step leaves nothing to pay at the final checkout', () => {
  const s = snapshot({ settled: [line('source', 'T', { stage_node_id: 'pay' })], decisions: { dinner: 'skip' } });
  const journey = readFunnelJourney(s);
  assert.equal(journey.route.atCheckout, true); assert.deepEqual(journey.route.payableNodeIds, []);
  assert.throws(() => assertFunnelCheckoutSelections(journey), { code: 'NOTHING_TO_PAY' });
});

test('settled lines must name a real step and cannot also be held', () => {
  assert.throws(() => readFunnelJourney(snapshot({ settled: [line('source', 'T', { stage_node_id: 'dinner' })] })), { code: 'JOURNEY_UNAVAILABLE' });
  assert.throws(() => readFunnelJourney(snapshot({ settled: [line('source', 'T', { stage_node_id: 'pay' })], holds: [line('source', 'T')] })),
    { code: 'JOURNEY_UNAVAILABLE' });
});

test('funnels without checkout steps are unchanged', () => {
  const g = graph(); g.nodes.splice(1, 1); g.nodes[0].accept = 'dinner';
  const route = evaluateFunnelRoute(g, { selections: [{ nodeId: 'source', tickets: [{ id: 'T', quantity: 1 }] }] });
  assert.equal(route.atCheckout, false); assert.equal(route.checkoutStageId, null);
});

test('a membership offer cannot follow the mid-journey checkout that pays its qualifying booking', () => {
  const offer = (requires, accept = 'checkout') => ({ id: 'offer', type: 'membership', requires, accept, skip: accept,
    membership: { scope: 'member', scheduleId: '9b1615b0-0699-487f-8ee5-c34746b72493', recipientMode: 'purchaser' } });
  // Offer after the paid step, qualifying on the source (paid at the step): rejected.
  const afterSource = graph();
  afterSource.nodes[2].accept = 'offer'; afterSource.nodes[2].skip = 'offer';
  afterSource.nodes.push(offer([]));
  assert.throws(() => validateFunnelGraph(afterSource), /membership offer must come before/);
  const explicit = graph();
  explicit.nodes[2].accept = 'offer'; explicit.nodes[2].skip = 'offer';
  explicit.nodes.push(offer(['source']));
  assert.throws(() => validateFunnelGraph(explicit), /membership offer must come before/);
  // Qualifying on a purchase in the same final segment: allowed.
  const sameSegment = graph();
  sameSegment.nodes[2].accept = 'offer'; sameSegment.nodes[2].skip = 'offer';
  sameSegment.nodes.push(offer(['dinner']));
  assert.ok(validateFunnelGraph(sameSegment));
  // Offer before the paid step: allowed.
  const before = graph();
  before.nodes[0].accept = 'offer';
  before.nodes.push(offer([], 'pay'));
  assert.ok(validateFunnelGraph(before));
});

test('checkout steps and the final checkout accept payment options; other steps do not', () => {
  const g = graph();
  g.nodes[1].payment = { invoiceTo: ['organization', 'organization_group'], cardInvoiceTo: ['member'] };
  g.nodes[3].payment = { invoiceTo: [] };
  assert.ok(validateFunnelGraph(g));
  const off = graph(); off.nodes[3].payment = { invoiceTo: [], cardInvoiceTo: [] };
  assert.throws(() => validateFunnelGraph(off), /at least one payment option/);
  const bad = graph(); bad.nodes[1].payment = { invoiceTo: ['guest'] };
  assert.throws(() => validateFunnelGraph(bad), /Invalid checkout payment options/);
  const dup = graph(); dup.nodes[1].payment = { cardInvoiceTo: ['member', 'member'] };
  assert.throws(() => validateFunnelGraph(dup));
  const wrong = graph(); wrong.nodes[2].payment = { invoiceTo: ['member'] };
  assert.throws(() => validateFunnelGraph(wrong), /only on checkout steps/);
});
