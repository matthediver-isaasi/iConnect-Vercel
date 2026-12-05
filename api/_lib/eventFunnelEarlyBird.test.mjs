// In-memory catalogue/checkout adapters only. No database or provider requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFunnelOffer } from './eventFunnelPublic.js';
import { snapshotFunnelTicket, funnelLineTotal } from './eventFunnelCommercial.js';
import { createFunnelCheckoutService } from './eventFunnelCheckout.js';
import { getEffectiveTicketPrice, formatTicketPrice } from '../../client/src/lib/ticketPricing.js';

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const owner = { tenantId: uuid(1), sessionId: uuid(2), memberId: uuid(3) };
const purchaser = { first_name: 'Fixture', last_name: 'Buyer', email: 'buyer@example.test' };
const authority = { stripe: { provider: 'stripe', mode: 'test', accountFingerprint: 'fixture' },
  accounting: { name: 'none' }, accountingSettings: {} };
const active = { id: 'A', name: 'Admission', price: 100, currency: 'eur',
  visibility_mode: 'members_and_public', early_bird_enabled: true, early_bird_price: 65,
  early_bird_deadline: '2099-01-01T00:00:00Z' };

function fixture(kind, ticket, frozen = null) {
  const event = { id: uuid(4), tenant_id: owner.tenantId, title: 'Fixture event',
    pricing_config: { ticket_classes: [ticket] } };
  const snapshot = { serverNow: '2030-06-01T11:59:00Z', session: { id: owner.sessionId, tenant_id: owner.tenantId,
    member_id: owner.memberId, state: 'held', revision: 1,
    expires_at: '2030-06-01T12:09:00Z',
    journey: { version: 1, decisions: {}, checkoutNow: true } },
    graph: { version: 1, tenantId: owner.tenantId, entry: 'source', reservationSeconds: 600, invoiceMode: 'per_event',
      nodes: [{ id: 'source', type: 'source', event: { id: event.id, kind, tenantId: owner.tenantId },
        ticketIds: ['A'], requires: [], accept: 'checkout' }, { id: 'checkout', type: 'checkout' }] },
    route: { route: ['source'], retainedNodeIds: [] },
    holds: frozen ? [{ node_id: 'source', ticket_id: 'A', quantity: 1,
      event_id: event.id, event_kind: kind, places: 1, price_snapshot: frozen }] : [],
    drafts: { source: { purchaser, attendees: [purchaser] } } };
  const calls = [];
  let preparedOrder = null;
  const db = {
    from(table) {
      const rows = table === 'member' ? [{ id: owner.memberId, role_id: uuid(5) }]
        : table === 'member_group_assignment' ? []
          : table === 'complex_event_ticket_class' ? [ticket] : [event];
      return { select() { return this; }, eq() { return this; },
        maybeSingle() { return Promise.resolve({ data: rows[0] }); },
        then(resolve, reject) { return Promise.resolve({ data: rows }).then(resolve, reject); } };
    },
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'event_funnel_offer_capacity') return { data: { revision: 1,
        eventRemaining: 10, tickets: [{ ticketId: 'A', remaining: 10 }] } };
      if (name === 'event_funnel_read_session') return { data: structuredClone(snapshot) };
      if (name === 'event_funnel_session_order') return { data: preparedOrder };
      if (name === 'event_funnel_training_ready') return { data: false };
      if (name === 'event_funnel_discount_ready') return { data: false };
      if (name === 'event_funnel_prepare_order') {
        preparedOrder = { id: uuid(6), snapshot: args.p_snapshot };
        return { data: preparedOrder };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
  };
  return { db, event, snapshot, calls };
}

for (const kind of ['simple', 'complex']) {
  test(`${kind}: live offer, reservation snapshot and checkout agree on early bird amounts`, async () => {
    for (const [patch, expected] of [
      [{}, 65], [{ early_bird_enabled: false }, 100],
      [{ early_bird_deadline: '2000-01-01T00:00:00Z' }, 100],
      [{ early_bird_deadline: 'invalid' }, 100], [{ early_bird_price: 0 }, 100],
      [{ is_free: true }, 0],
    ]) {
      const ticket = { ...active, ...patch };
      const f = fixture(kind, ticket);
      const offer = await loadFunnelOffer(f.db, owner, f.snapshot, 'source');
      assert.equal(offer.event.pricing_config.ticket_classes[0], offer.tickets[0]);
      const display = getEffectiveTicketPrice(offer.tickets[0]);
      const frozen = { ...snapshotFunnelTicket(f.event, ticket, kind, authority, purchaser), purchaser };
      assert.equal(display.price, expected);
      assert.equal(frozen.unitMinor, Math.round(display.price * 100));
      assert.equal(funnelLineTotal(frozen, 2), expected * 200);
      assert.equal(display.isEarlyBird, expected === 65);
      f.snapshot.holds = fixture(kind, ticket, frozen).snapshot.holds;
      const checkout = createFunnelCheckoutService({ db: f.db,
        resolveSelection: async input => ({ answers: input.answers,
          lines: input.previousHolds.map(hold => ({ ticketId: hold.ticket_id, priceSnapshot: hold.price_snapshot })) }),
        resolveCustomer: async () => ({ contact: { name: 'Fixture Buyer', email: purchaser.email,
          provenance: { kind: 'member', id: owner.memberId } }, selectedBindings: {} }),
        loadChoices: async () => ({ choices: [] }),
      });
      const summary = await checkout.summary(owner);
      assert.equal(summary.totalMinor, frozen.unitMinor);
      const quote = await checkout.quote(owner, { expectedRevision: 1,
        paymentMethod: expected === 0 ? 'free' : 'card' });
      assert.equal(quote.payableMinor, frozen.unitMinor);
      assert.equal(f.calls.some(call => call.name === 'event_funnel_prepare_order'), false);
    }
  });

  test(`${kind}: held projection never recalculates against changed catalogue prices or deadlines`, async () => {
    const original = fixture(kind, active);
    const frozen = { ...snapshotFunnelTicket(original.event, active, kind, authority, purchaser), purchaser };
    const before = JSON.stringify(frozen);
    for (const changed of [
      { ...active, price: 250, early_bird_price: 10, currency: 'USD' },
      { ...active, early_bird_deadline: '2000-01-01T00:00:00Z' },
      { ...active, is_free: true },
    ]) {
      const f = fixture(kind, changed, frozen);
      const offer = await loadFunnelOffer(f.db, owner, f.snapshot, 'source');
      const [ticket] = offer.tickets;
      assert.equal(ticket.early_bird_enabled, false);
      assert.equal(ticket.currency, 'EUR');
      assert.equal(getEffectiveTicketPrice(ticket).price, 65);
      assert.equal(getEffectiveTicketPrice(ticket).isEarlyBird, false);
      assert.equal(funnelLineTotal(frozen, 1), 6500);
      assert.equal(JSON.stringify(frozen), before);
    }
  });
}

test('a confirmed checkout resumes its original early bird order without re-resolving catalogue prices', async () => {
  const original = fixture('simple', active);
  const frozen = { ...snapshotFunnelTicket(original.event, active, 'simple', authority, purchaser), purchaser };
  const f = fixture('simple', active, frozen);
  let selections = 0;
  const checkout = createFunnelCheckoutService({ db: f.db,
    resolveSelection: async input => {
      selections++;
      return { answers: input.answers,
        lines: input.previousHolds.map(hold => ({ ticketId: hold.ticket_id, priceSnapshot: hold.price_snapshot })) };
    },
    resolveCustomer: async () => ({ contact: { name: 'Fixture Buyer', email: purchaser.email,
      provenance: { kind: 'member', id: owner.memberId } }, selectedBindings: {} }),
  });
  const command = { expectedRevision: 1, paymentMethod: 'card', submissionAccepted: true, expectedPayableMinor: 6500 };
  const order = await checkout.prepare(owner, command);
  assert.equal(order.snapshot.payableMinor, 6500);
  f.snapshot.session.state = 'confirmed';
  const replay = await checkout.prepare(owner, command);
  assert.deepEqual(replay, order);
  assert.equal(selections, 1);
  assert.equal(f.calls.filter(call => call.name === 'event_funnel_prepare_order').length, 1);
});

test('price formatting retains currency, free state and the existing invalid-currency fallback', () => {
  assert.equal(formatTicketPrice(65, 'eur'), '€65.00');
  assert.equal(formatTicketPrice(65, 'USD'), 'US$65.00');
  assert.equal(formatTicketPrice(65), '£65.00');
  assert.equal(formatTicketPrice(65, 'not-a-currency'), '£65.00');
  assert.equal(formatTicketPrice(0, 'USD'), 'Free');
  for (const early_bird_price of ['invalid', Infinity, -5]) {
    assert.equal(getEffectiveTicketPrice({ ...active, early_bird_price }).isEarlyBird, false);
  }
});
