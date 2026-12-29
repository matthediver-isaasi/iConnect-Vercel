import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFunnelBlock, validateFunnelGraph, evaluateFunnelRoute, evaluateFunnelBlockRoute } from './eventFunnelGraph.mjs';
import { expandFunnelBlocks, linkedBlockIds, blockStepCount, expandedNodeOrigin } from './eventFunnelBlocks.mjs';

const tenantId = 'tenant';
const BLOCK = '00000000-0000-4000-8000-0000000000b1';
const OTHER = '00000000-0000-4000-8000-0000000000b2';
const event = id => ({ id, kind: 'simple', tenantId });
const block = (nodes, extra = {}) => ({ version: 1, kind: 'block', tenantId, entry: 'start', nodes, ...extra });
// dinner -> workshop add-on -> membership -> continue
const dinnerBlock = () => block([
  { id: 'start', type: 'start', accept: 'dinner' },
  { id: 'dinner', type: 'event', event: event('dinner'), ticketIds: ['seat'], requires: [], accept: 'wine', skip: 'continue' },
  { id: 'wine', type: 'addon', event: event('dinner'), ticketIds: ['wine'], requires: ['dinner'], accept: 'continue', skip: 'continue' },
  { id: 'continue', type: 'continue' },
]);
const parent = (overrides = {}) => ({
  version: 1, tenantId, entry: 'source', reservationSeconds: 900, invoiceMode: 'per_event', nodes: [
    { id: 'source', type: 'source', event: event('conference'), ticketIds: ['standard'], requires: [], accept: 'go' },
    { id: 'go', type: 'link', blockId: BLOCK, accept: 'checkout' },
    { id: 'checkout', type: 'checkout' },
  ], ...overrides,
});

test('a block has one Start, Continue exits and no source, checkout, entry routing or nested links', () => {
  validateFunnelBlock(dinnerBlock());
  assert.equal(blockStepCount(dinnerBlock()), 2);
  const invalid = [
    [g => { g.nodes[0] = { id: 'start', type: 'source', event: event('x'), ticketIds: ['a'], requires: [], accept: 'dinner' }; }, /Start step/],
    [g => { g.nodes[3] = { id: 'continue', type: 'checkout' }; }, /Continue steps, not checkout/],
    [g => { g.nodes.splice(3, 1, { id: 'continue', type: 'link', blockId: OTHER, accept: 'x' }); }, /cannot contain other step blocks/],
    [g => { g.nodes.pop(); g.nodes[1].skip = 'wine'; g.nodes[2].accept = 'dinner'; }, /one Start step and at least one Continue/],
    [g => { g.entryMode = 'ticket_single'; }, /entry, reservation and invoice/],
    [g => { g.reservationSeconds = 900; }, /entry, reservation and invoice/],
    [g => { g.nodes[0].extra = true; }, /Invalid Start step/],
    [g => { g.nodes[2].requires = ['outside']; }, /prerequisite/],
    [g => { delete g.kind; }, /Invalid step block/],
  ];
  for (const [mutate, pattern] of invalid) {
    const g = dinnerBlock(); mutate(g);
    assert.throws(() => validateFunnelBlock(g), pattern);
  }
  // Blocks are never purchaser funnels.
  assert.throws(() => validateFunnelGraph(dinnerBlock()), /cannot be used as purchaser funnels/);
  // Links are authored-only; runtime validation never accepts them.
  assert.throws(() => validateFunnelGraph(parent()), /must be expanded/);
});

test('conditions inside a block may test parent selections; they are checked against the expanded graph', () => {
  const conditional = block([
    { id: 'start', type: 'start', accept: 'branch' },
    { id: 'branch', type: 'condition', rules: [{ priority: 0, match: 'all',
      tests: [{ event: event('conference'), ticketId: 'standard', selected: true }], to: 'dinner' }], fallback: 'continue' },
    { id: 'dinner', type: 'event', event: event('dinner'), ticketIds: ['seat'], requires: [], accept: 'continue', skip: 'continue' },
    { id: 'continue', type: 'continue' },
  ]);
  validateFunnelBlock(conditional);
  const expanded = expandFunnelBlocks(parent(), { [BLOCK]: conditional });
  assert.ok(expanded.nodes.some(node => node.id === 'go__branch'));
  const other = parent();
  other.nodes[0].event = event('another');
  assert.throws(() => expandFunnelBlocks(other, { [BLOCK]: conditional }), /earlier offered selections/);
});

test('expansion namespaces IDs, rewires Start/Continue and produces an ordinary funnel graph', () => {
  const authored = parent();
  const expanded = expandFunnelBlocks(authored, new Map([[BLOCK, dinnerBlock()]]));
  assert.deepEqual(expanded.nodes.map(node => node.id), ['source', 'go__dinner', 'go__wine', 'checkout']);
  assert.equal(expanded.nodes[0].accept, 'go__dinner');
  assert.equal(expanded.nodes[1].skip, 'checkout');
  assert.deepEqual(expanded.nodes[2].requires, ['go__dinner']);
  assert.equal(expanded.nodes[2].accept, 'checkout');
  assert.ok(!expanded.nodes.some(node => ['link', 'start', 'continue'].includes(node.type)));
  assert.deepEqual(authored.nodes.map(node => node.id), ['source', 'go', 'checkout'], 'authored graph is unchanged');
  validateFunnelGraph(expanded);
  assert.deepEqual(linkedBlockIds(authored), [BLOCK]);
  assert.deepEqual(expandedNodeOrigin(authored, 'go__wine'), { linkId: 'go', blockId: BLOCK, nodeId: 'wine' });
  const route = evaluateFunnelRoute(expanded, { selections: [
    { nodeId: 'source', tickets: [{ id: 'standard', quantity: 1 }] },
    { nodeId: 'go__dinner', tickets: [{ id: 'seat', quantity: 1 }] },
  ], decisions: { go__wine: 'skip' } });
  assert.deepEqual(route.route, ['source', 'go__dinner', 'go__wine', 'checkout']);
  assert.equal(route.atCheckout, true);
});

test('continue destination may be a later parent step, and two links can chain', () => {
  const second = block([
    { id: 'start', type: 'start', accept: 'lunch' },
    { id: 'lunch', type: 'event', event: event('lunch'), ticketIds: ['meal'], requires: [], accept: 'continue', skip: 'continue' },
    { id: 'continue', type: 'continue' },
  ]);
  const authored = parent();
  authored.nodes[1].accept = 'next';
  authored.nodes.splice(2, 0, { id: 'next', type: 'link', blockId: OTHER, accept: 'checkout' });
  const expanded = expandFunnelBlocks(authored, { [BLOCK]: dinnerBlock(), [OTHER]: second });
  assert.equal(expanded.nodes.find(node => node.id === 'go__dinner').skip, 'next__lunch');
  assert.equal(expanded.nodes.find(node => node.id === 'next__lunch').accept, 'checkout');
  // A block whose Start goes straight to Continue passes through.
  const empty = block([{ id: 'start', type: 'start', accept: 'continue' }, { id: 'continue', type: 'continue' }]);
  assert.equal(expandFunnelBlocks(parent(), { [BLOCK]: empty }).nodes[0].accept, 'checkout');
});

test('expansion rejects duplicate events, invalid add-ons, oversize graphs, missing blocks and link cycles', () => {
  const duplicate = parent();
  duplicate.nodes[0].event = event('dinner'); duplicate.nodes[0].ticketIds = ['seat'];
  assert.throws(() => expandFunnelBlocks(duplicate, { [BLOCK]: dinnerBlock() }), /duplicate event/);
  const twice = parent();
  twice.nodes[1].accept = 'again';
  twice.nodes.splice(2, 0, { id: 'again', type: 'link', blockId: BLOCK, accept: 'checkout' });
  assert.throws(() => expandFunnelBlocks(twice, { [BLOCK]: dinnerBlock() }), /duplicate event/);
  // Add-on in the block cannot rely on a parent purchase: prerequisites stay inside the block.
  const addonOnly = block([
    { id: 'start', type: 'start', accept: 'parking' },
    { id: 'parking', type: 'addon', event: event('conference'), ticketIds: ['parking'], requires: [], accept: 'continue', skip: 'continue' },
    { id: 'continue', type: 'continue' },
  ]);
  assert.throws(() => validateFunnelBlock(addonOnly), /add-on requires an earlier purchase/);
  const big = block([{ id: 'start', type: 'start', accept: 's0' },
    ...Array.from({ length: 98 }, (_, i) => ({ id: `s${i}`, type: 'condition',
      rules: [{ priority: 0, match: 'all', tests: [{ event: event('conference'), selected: true }], to: i === 97 ? 'continue' : `s${i + 1}` }],
      fallback: i === 97 ? 'continue' : `s${i + 1}` })),
    { id: 'continue', type: 'continue' }]);
  validateFunnelBlock(big);
  const longer = parent();
  longer.nodes[0].accept = 'pre';
  longer.nodes.splice(1, 0, { id: 'pre', type: 'condition', rules: [{ priority: 0, match: 'all',
    tests: [{ event: event('conference'), selected: true }], to: 'go' }], fallback: 'go' });
  assert.throws(() => expandFunnelBlocks(longer, { [BLOCK]: big }), /101 steps after expanding/);
  assert.throws(() => expandFunnelBlocks(parent(), {}), /no longer available/);
  const cycle = parent();
  cycle.nodes[1].accept = 'back';
  cycle.nodes.splice(2, 0, { id: 'back', type: 'link', blockId: BLOCK, accept: 'go' });
  const pass = block([{ id: 'start', type: 'start', accept: 'continue' }, { id: 'continue', type: 'continue' }]);
  assert.throws(() => expandFunnelBlocks(cycle, { [BLOCK]: pass }), /cycle/);
  assert.throws(() => expandFunnelBlocks(parent(), { [BLOCK]: { ...dinnerBlock(), tenantId: 'other' } }), /cross-workspace/);
  const badLink = parent(); badLink.nodes[1].blockId = 'not-a-uuid';
  assert.throws(() => expandFunnelBlocks(badLink, { [BLOCK]: dinnerBlock() }), /Choose a step block/);
  const collision = parent();
  collision.nodes.splice(2, 0, { id: 'go__dinner', type: 'condition', rules: [{ priority: 0, match: 'all',
    tests: [{ event: event('conference'), selected: true }], to: 'checkout' }], fallback: 'checkout' });
  assert.throws(() => expandFunnelBlocks(collision, { [BLOCK]: dinnerBlock() }), /collide/);
  assert.throws(() => expandFunnelBlocks(dinnerBlock(), {}), /cannot contain other step blocks/);
});

test('a block can be previewed on its own up to a Continue exit', () => {
  const result = evaluateFunnelBlockRoute(dinnerBlock(), { selections: [{ nodeId: 'dinner', tickets: [{ id: 'seat', quantity: 2 }] }],
    decisions: { wine: 'skip' } });
  assert.deepEqual(result.route, ['start', 'dinner', 'wine', 'continue']);
  assert.equal(result.atCheckout, true);
  const paused = evaluateFunnelBlockRoute(dinnerBlock(), {});
  assert.deepEqual([paused.route, paused.atCheckout], [['start', 'dinner'], false]);
});
