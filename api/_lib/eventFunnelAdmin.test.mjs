import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventFunnelAdminHandler, validateFunnelLayout, validateFunnelReferences } from './eventFunnelAdmin.js';
import { funnelConnectorKey } from '../../shared/eventFunnelEditorLayout.mjs';

const tenantId = '00000000-0000-4000-8000-000000000001';
const eventId = '00000000-0000-4000-8000-000000000002';
const id = '00000000-0000-4000-8000-000000000003';
const graph = () => ({
  version: 1, tenantId, reservationSeconds: 900, invoiceMode: 'per_event', entry: 'source',
  nodes: [
    { id: 'source', type: 'source', event: { id: eventId, kind: 'simple', tenantId }, ticketIds: ['standard'], requires: [], accept: 'checkout' },
    { id: 'checkout', type: 'checkout' },
  ],
});
function harness(overrides = {}, eventRow = { id: eventId, start_date: '2099-01-01T12:00:00Z', pricing_config: { ticket_classes: [{ id: 'standard' }] } }) {
  const calls = [];
  const context = { isAuthenticated: true, tenantId, tenantUserId: id };
  const db = {
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'event_funnel_consume_limit') return { data: true };
      if (name === 'event_funnel_save_definition') return { data: { id, revision: 1 } };
      return { data: { authoring: true, purchasing: false } };
    },
    from: table => {
      calls.push(['from', table]);
      const chain = {};
      for (const method of ['select', 'eq', 'order', 'limit']) chain[method] = (...args) => {
        calls.push([method, ...args]); return chain;
      };
      chain.maybeSingle = async () => ({ data: eventRow });
      chain.then = resolve => resolve({ data: [] });
      return chain;
    },
  };
  const handler = createEventFunnelAdminHandler({
    db, getContext: async () => context, hasAdminAccess: async () => true,
    hasFeatureAccess: async () => true, ...overrides,
  });
  const invoke = async (body, headers = {}, method = 'POST') => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
    await handler({ method, headers: { host: 'example.test', 'content-type': 'application/json', ...headers }, body }, res);
    return res;
  };
  return { invoke, calls, db };
}
const save = () => ({ action: 'save', id, name: 'Admissions', expectedRevision: 0, graph: graph(), layout: { positions: {} } });
test('archive, restore and delete use tenant-scoped, revision-checked lifecycle RPC', async () => {
  for (const action of ['archive', 'restore', 'delete']) {
    const h = harness();
    const res = await h.invoke({ action, id, expectedRevision: 2, tenantId: 'forged', actor: 'forged' });
    assert.equal(res.code, 200);
    assert.deepEqual(h.calls.find(([name]) => name === 'event_funnel_lifecycle')[1], {
      p_tenant: tenantId, p_id: id, p_actor: `user:${id}`, p_expected_revision: 2, p_action: action,
    });
    assert.equal((await h.invoke({ action, id, expectedRevision: 0 })).code, 400);
    assert.equal((await h.invoke({ action, id: 'bad', expectedRevision: 2 })).code, 400);
  }
});
test('lifecycle conflicts explain why to archive instead; missing schema stays unavailable', async () => {
  for (const [code, message, status] of [
    ['PT409', 'This funnel has published history. Archive it instead.', 409],
    ['PT409', 'This step block is referenced by a funnel. Archive it instead.', 409],
    ['42883', 'missing function', 503],
  ]) {
    const db = { rpc: async name => name === 'event_funnel_consume_limit' ? { data: true } : { error: { code, message } } };
    const h = harness({ db });
    const res = await h.invoke({ action: 'delete', id, expectedRevision: 1 });
    assert.equal(res.code, status);
    if (status === 409) assert.equal(res.body.error, message);
  }
});
test('library detects missing archive schema but never hides provider failures', async () => {
  for (const [code, expected] of [['42703', 200], ['PGRST204', 200], ['57014', 503]]) {
    const h = harness();
    const from = h.db.from;
    h.db.from = table => {
      const chain = from(table), select = chain.select;
      chain.select = columns => {
        select(columns);
        if (columns === 'id,archived_at') chain.then = resolve => resolve({ error: { code } });
        return chain;
      };
      return chain;
    };
    const res = await h.invoke(undefined, {}, 'GET');
    assert.equal(res.code, expected);
    if (res.code === 200) assert.equal(res.body.lifecycleAvailable, false);
  }
});
test('addon modal content is saved safely in the versioned graph without changing destinations', async () => {
  const h = harness({}, { id: eventId, start_date: '2099-01-01T12:00:00Z',
    pricing_config: { ticket_classes: [{ id: 'standard' }, { id: 'extra' }] } });
  const input = save();
  input.graph.nodes[0].accept = 'extra';
  input.graph.nodes.splice(1, 0, {
    id: 'extra', type: 'addon', event: input.graph.nodes[0].event, ticketIds: ['extra'],
    requires: ['source'], accept: 'checkout', skip: 'checkout',
    presentation: { heading: 'Add a workshop', imageUrl: '/uploads/workshop.jpg',
      bodyHtml: '<p><strong>Join us</strong><script>bad()</script><a href="javascript:bad()">More</a></p>' },
  });
  const response = await h.invoke(input);
  assert.equal(response.code, 200);
  const saved = h.calls.find(([name]) => name === 'event_funnel_save_definition')[1].p_graph;
  assert.equal(saved.nodes[1].presentation.heading, 'Add a workshop');
  assert.equal(saved.nodes[1].presentation.imageUrl, '/uploads/workshop.jpg');
  assert.match(saved.nodes[1].presentation.bodyHtml, /<strong>Join us<\/strong>/);
  assert.doesNotMatch(saved.nodes[1].presentation.bodyHtml, /script|javascript:/);
  assert.equal(saved.nodes[1].accept, 'checkout');
  assert.equal(saved.nodes[1].skip, 'checkout');
});
test('individual step widths save as layout only, with bounded tenant-graph references', async () => {
  const input = save();
  input.layout.nodeWidths = { source: 320, checkout: 160 };
  const before = structuredClone(input.graph), h = harness();
  assert.equal((await h.invoke(input)).code, 200);
  const args = h.calls.find(([name]) => name === 'event_funnel_save_definition')[1];
  assert.deepEqual(args.p_layout.nodeWidths, { source: 320, checkout: 160 });
  assert.deepEqual(args.p_graph, before);
  assert.deepEqual(validateFunnelLayout({ positions: {}, nodeWidths: { source: 640 }, connectors: {} }, input.graph).nodeWidths, { source: 640 });
  for (const width of [0, 159, 641, 300.5, '300', null, Infinity, NaN]) {
    assert.throws(() => validateFunnelLayout({ positions: {}, nodeWidths: { source: width } }, input.graph), /Invalid step width/);
  }
  for (const nodeWidths of [null, [], { foreign: 300 }]) {
    assert.throws(() => validateFunnelLayout({ positions: {}, nodeWidths }, input.graph), /Invalid step width/);
  }
});
test('connector layout saves independently and rejects foreign or unbounded geometry', async () => {
  const input = save(), key = funnelConnectorKey({ source: 'source', sourceHandle: 'accept', target: 'checkout' });
  input.layout.connectors = { [key]: { bends: [{ x: 10, y: 20 }, { x: 120, y: 180 }], labelOffset: { x: 15, y: -20 } } };
  const before = structuredClone(input.graph);
  const h = harness(), result = await h.invoke(input);
  assert.equal(result.code, 200);
  const args = h.calls.find(([name]) => name === 'event_funnel_save_definition')[1];
  assert.deepEqual(args.p_layout, input.layout);
  assert.deepEqual(args.p_graph, before);
  for (const geometry of [
    { bends: [{ x: Infinity, y: 1 }] }, { bends: [{ x: 100001, y: 0 }] },
    { bends: Array(25).fill({ x: 1, y: 2 }) }, { bends: {} }, { labelOffset: { x: 0, y: NaN } },
    { target: 'different-checkout' }, null, [],
  ]) assert.throws(() => validateFunnelLayout({ positions: {}, connectors: { [key]: geometry } }, input.graph), /Invalid/);
  assert.throws(() => validateFunnelLayout({ positions: {}, connectors: { unknown: {} } }, input.graph), /Invalid connector/);
  assert.throws(() => validateFunnelLayout({ positions: {}, connectors: [] }, input.graph), /Invalid connector/);
});
test('condition names survive save and preview and invalid names fail before persistence', async () => {
  const input = save();
  input.graph.nodes[0].accept = 'branch';
  input.graph.nodes.push({ id: 'branch', type: 'condition', name: 'Choose the next day',
    rules: [{ priority: 0, match: 'all', tests: [{ event: input.graph.nodes[0].event, ticketId: 'standard', selected: true }], to: 'checkout' }],
    fallback: 'checkout' });
  const h = harness(), res = await h.invoke(input);
  assert.equal(res.code, 200);
  const saved = h.calls.find(([name]) => name === 'event_funnel_save_definition')[1].p_graph;
  assert.equal(saved.nodes.find(node => node.id === 'branch').name, 'Choose the next day');
  const preview = await h.invoke({ action: 'preview', graph: JSON.parse(JSON.stringify(saved)),
    selections: [{ nodeId: 'source', tickets: [{ id: 'standard', quantity: 1 }] }] });
  assert.equal(preview.code, 200);
  assert.deepEqual(preview.body.route, ['source', 'branch', 'checkout']);
  for (const name of [null, 42, {}, 'x'.repeat(121)]) {
    const invalid = structuredClone(input); invalid.graph.nodes.at(-1).name = name;
    const rejected = harness();
    assert.equal((await rejected.invoke(invalid)).code, 400);
    assert.equal(rejected.calls.some(([method]) => method === 'event_funnel_save_definition'), false);
  }
});
test('past, undated and completed future events fail before saving', async () => {
  for (const event of [{start_date:'2000-01-01'}, {}, {start_date:'2099-01-01',status:'completed'}]) {
    const query = {select(){return this;},eq(){return this;},async maybeSingle(){return {data:{id:eventId,...event}};}};
    await assert.rejects(validateFunnelReferences({from:()=>query},tenantId,graph()),
      /Choose a future event/);
  }
});
test('saves tenant-scoped graphs with compare-and-swap revision and separate layout', async () => {
  const h = harness(), res = await h.invoke(save());
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { id, revision: 1 });
  const call = h.calls.find(([name]) => name === 'event_funnel_save_definition')[1];
  assert.equal(call.p_tenant, tenantId);
  assert.equal(call.p_expected_revision, 0);
  assert.deepEqual(call.p_layout, { positions: {} });
  assert.ok(h.calls.some(call => call[0] === 'eq' && call[1] === 'tenant_id' && call[2] === tenantId));
});
test('preview is side-effect free apart from rate limiting', async () => {
  const h = harness();
  const res = await h.invoke({ action: 'preview', graph: graph(), selections: [{ nodeId: 'source', tickets: [{ id: 'standard', quantity: 1 }] }] });
  assert.equal(res.code, 200);
  assert.equal(res.body.atCheckout, true);
  assert.deepEqual(h.calls.filter(([name]) => name.startsWith('event_funnel_')).map(([name]) => name), ['event_funnel_consume_limit']);
});
for (const [name, context, expected] of [
  ['unauthenticated', null, 401],
  ['tenant mismatch', { isAuthenticated: true, tenantId, tenantMismatch: true }, 409],
  ['missing identity', { isAuthenticated: true, tenantId }, 403],
]) test(`denies ${name} before storage operations`, async () => {
  const h = harness({ getContext: async () => context });
  assert.equal((await h.invoke(save())).code, expected);
  assert.deepEqual(h.calls, []);
});
test('requires administrator and event-management authority', async () => {
  const deniedAdmin = harness({ hasAdminAccess: async () => false });
  assert.equal((await deniedAdmin.invoke(save())).code, 403);
  const deniedFeature = harness({ getContext: async () => ({ isAuthenticated: true, tenantId, memberId: id, roleId: id }), hasFeatureAccess: async () => false });
  assert.equal((await deniedFeature.invoke(save())).code, 403);
});
test('rejects cross-origin and form posts before storage operations', async () => {
  for (const headers of [{ origin: 'https://attacker.test' }, { 'sec-fetch-site': 'cross-site' }, { 'content-type': 'text/plain' }]) {
    const h = harness();
    assert.equal((await h.invoke(save(), headers)).code, 403);
    assert.deepEqual(h.calls, []);
  }
});
test('rejects forged tenant and ticket references', async () => {
  const h = harness(), body = save();
  body.graph.tenantId = id;
  assert.equal((await h.invoke(body)).code, 400);
  const wrongTicket = save(); wrongTicket.graph.nodes[0].ticketIds = ['unknown'];
  assert.equal((await h.invoke(wrongTicket)).code, 400);
  assert.equal(h.calls.some(([name]) => name === 'event_funnel_save_definition'), false);
});
test('cannot publish before complete inventory and payment readiness', async () => {
  const h = harness();
  assert.equal((await h.invoke({ action: 'publish', id, expectedRevision: 1 })).code, 409);
  assert.equal(h.calls.some(([name]) => name.includes('save') || name.includes('publish')), false);
});
test('rate limiting fails closed and provides retry information', async () => {
  const h = harness({ db: { rpc: async () => ({ data: false }) } });
  const res = await h.invoke(save());
  assert.equal(res.code, 429);
  assert.equal(res.headers['Retry-After'], '60');
});
test('missing schema returns explicit unavailable response', async () => {
  const h = harness({ db: { rpc: async () => ({ error: { code: 'PGRST202' } }) } });
  assert.equal((await h.invoke(save())).code, 503);
});
test('layout cannot smuggle unknown nodes or non-finite coordinates', () => {
  assert.throws(() => validateFunnelLayout({ positions: { forged: { x: 1, y: 2 } } }, graph()));
  assert.throws(() => validateFunnelLayout({ positions: { source: { x: NaN, y: 2 } } }, graph()));
  assert.deepEqual(validateFunnelLayout({ positions: { source: { x: 1, y: 2, routing: 'forged' } } }, graph()), { positions: { source: { x: 1, y: 2 } } });
});

test('saves a guarded day re-offer and rejects the same add-on without its guard', async () => {
  const event = { id: eventId, kind: 'simple', tenantId };
  const day = (ticketId, selected) => ({ event, ticketId, selected });
  const dayGraph = () => ({ version: 1, tenantId, reservationSeconds: 900, invoiceMode: 'per_event', entry: 'source', nodes: [
    { id: 'source', type: 'source', event, ticketIds: ['three-day', 'mon', 'tue'], requires: [], accept: 'days' },
    { id: 'days', type: 'condition', rules: [
      { priority: 0, match: 'all', tests: [day('mon', true), day('tue', false)], to: 'add-tue' },
      { priority: 1, match: 'all', tests: [day('tue', true)], to: 'add-wed' },
    ], fallback: 'checkout' },
    { id: 'add-tue', type: 'addon', event, ticketIds: ['tue'], requires: ['source'], accept: 'add-wed', skip: 'add-wed' },
    { id: 'add-wed', type: 'addon', event, ticketIds: ['wed'], requires: ['source'], accept: 'checkout', skip: 'checkout' },
    { id: 'checkout', type: 'checkout' },
  ] });
  const row = { id: eventId, start_date: '2099-01-01T12:00:00Z',
    pricing_config: { ticket_classes: ['three-day', 'mon', 'tue', 'wed'].map(id => ({ id })) } };
  const h = harness({}, row);
  const ok = await h.invoke({ ...save(), graph: dayGraph() });
  assert.equal(ok.code, 200);
  const unguarded = dayGraph(); unguarded.nodes[1].rules[0].tests.pop();
  const rejected = await h.invoke({ ...save(), graph: unguarded });
  assert.equal(rejected.code, 400);
  assert.match(rejected.body.error, /not selected/);
  assert.equal(h.calls.filter(([name]) => name === 'event_funnel_save_definition').length, 1);
});

test('funnel group and event link actions are tenant-scoped and validated before storage', async () => {
  const group = '00000000-0000-4000-8000-000000000010';
  const h = harness();
  assert.equal((await h.invoke({ action: 'save_group', id: group, name: '  Spring  ', expectedRevision: 0 })).code, 200);
  assert.equal((await h.invoke({ action: 'assign_group', definitionId: id, groupId: group })).code, 200);
  assert.equal((await h.invoke({ action: 'set_event_link', eventId, eventKind: 'complex', groupId: group, expectedRevision: 0 })).code, 200);
  assert.equal((await h.invoke({ action: 'set_event_link', eventId, eventKind: 'simple', definitionId: null, groupId: null, expectedRevision: 2 })).code, 200);
  assert.equal((await h.invoke({ action: 'delete_group', id: group, expectedRevision: 1 })).code, 200);
  const rpcs = h.calls.filter(([name]) => name.startsWith('event_funnel_') && name !== 'event_funnel_consume_limit');
  assert.deepEqual(rpcs.map(([name]) => name), ['event_funnel_collection_save', 'event_funnel_collection_assign',
    'event_funnel_set_event_link', 'event_funnel_set_event_link', 'event_funnel_collection_delete']);
  assert.ok(rpcs.every(([, args]) => args.p_tenant === tenantId && args.p_actor === `user:${id}`));
  assert.equal(rpcs[0][1].p_name, 'Spring');
  assert.deepEqual([rpcs[3][1].p_definition, rpcs[3][1].p_collection], [null, null]);
  for (const body of [
    { action: 'save_group', id: group, name: ' ', expectedRevision: 0 },
    { action: 'save_group', id: group, name: 'x'.repeat(121), expectedRevision: 0 },
    { action: 'save_group', id: 'nope', name: 'Ok', expectedRevision: 0 },
    { action: 'delete_group', id: group, expectedRevision: 0 },
    { action: 'assign_group', definitionId: id, groupId: 'forged' },
    { action: 'set_event_link', eventId, eventKind: 'simple', definitionId: id, groupId: group, expectedRevision: 0 },
    { action: 'set_event_link', eventId, eventKind: 'other', expectedRevision: 0 },
    { action: 'set_event_link', eventId, eventKind: 'simple', expectedRevision: -1 },
  ]) {
    const rejected = harness();
    assert.equal((await rejected.invoke(body)).code, 400, JSON.stringify(body));
    assert.equal(rejected.calls.some(([name]) => name.startsWith('event_funnel_') && name !== 'event_funnel_consume_limit'), false);
  }
});
test('loading funnels reports groups unavailable instead of failing before the groups release is installed', async () => {
  const h = harness();
  const from = h.db.from;
  h.db.from = table => {
    if (!table.startsWith('event_funnel_collection') && table !== 'event_funnel_event_link') return from(table);
    const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain,
      then: resolve => resolve({ error: { code: 'PGRST205' } }) };
    return chain;
  };
  const res = await h.invoke(undefined, {}, 'GET');
  assert.equal(res.code, 200);
  assert.deepEqual([res.body.groupsAvailable, res.body.groups, res.body.eventLinks], [false, [], []]);
  const installed = await harness().invoke(undefined, {}, 'GET');
  assert.deepEqual([installed.body.groupsAvailable, installed.body.groups], [true, []]);
});
test('duplicate copies the saved definition server-side as a new draft in the same group, even for past events', async () => {
  const copyId = '00000000-0000-4000-8000-000000000020', group = '00000000-0000-4000-8000-000000000021';
  const layout = { positions: { source: { x: 1, y: 2 } } };
  const rows = { event_funnel_definition: { id, graph: graph(), layout }, event_funnel_collection_member: { collection_id: group } };
  const h = harness();
  h.db.from = table => {
    h.calls.push(['from', table]);
    const chain = { select: () => chain, limit: () => chain, order: () => chain,
      eq: (...args) => { h.calls.push(['eq', ...args]); return chain; },
      maybeSingle: async () => ({ data: rows[table] ?? null }), then: resolve => resolve({ data: [] }) };
    return chain;
  };
  // A client-supplied graph is ignored; the stored graph is copied.
  const res = await h.invoke({ action: 'duplicate', sourceId: id, id: copyId, name: ' Copy of Admissions ', graph: { forged: true } });
  assert.equal(res.code, 200, JSON.stringify(res.body));
  const saveArgs = h.calls.find(([name]) => name === 'event_funnel_save_definition')[1];
  assert.deepEqual([saveArgs.p_id, saveArgs.p_expected_revision, saveArgs.p_name, saveArgs.p_tenant], [copyId, 0, 'Copy of Admissions', tenantId]);
  assert.deepEqual(saveArgs.p_graph, graph());
  assert.deepEqual(saveArgs.p_layout, layout);
  const assign = h.calls.find(([name]) => name === 'event_funnel_collection_assign')[1];
  assert.deepEqual([assign.p_definition, assign.p_collection], [id, group]); // fake RPC returns the source id
  assert.equal(res.body.groupId, group);
  // No live event date lookup: copying last year's funnel is allowed.
  assert.equal(h.calls.some(([method, table]) => method === 'from' && ['event', 'complex_event'].includes(table)), false);
  assert.ok(h.calls.filter(([method, column]) => method === 'eq' && column === 'tenant_id').every(([, , value]) => value === tenantId));

  for (const body of [
    { action: 'duplicate', sourceId: id, id, name: 'Same id' },
    { action: 'duplicate', sourceId: 'nope', id: copyId, name: 'Bad' },
    { action: 'duplicate', sourceId: id, id: copyId, name: ' ' },
    { action: 'duplicate', sourceId: id, id: copyId, name: 'x'.repeat(121) },
  ]) {
    const rejected = harness();
    assert.equal((await rejected.invoke(body)).code, 400, JSON.stringify(body));
    assert.equal(rejected.calls.some(([name]) => name === 'event_funnel_save_definition'), false);
  }
  const missing = harness({}, null);
  assert.equal((await missing.invoke({ action: 'duplicate', sourceId: id, id: copyId, name: 'Copy' })).code, 404);
  const forged = harness({}, { id, graph: { ...graph(), tenantId: '00000000-0000-4000-8000-000000000099' }, layout });
  assert.equal((await forged.invoke({ action: 'duplicate', sourceId: id, id: copyId, name: 'Copy' })).code, 403);
  assert.equal(forged.calls.some(([name]) => name === 'event_funnel_save_definition'), false);
});
