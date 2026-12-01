import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventFunnelAdminHandler } from './eventFunnelAdmin.js';

const tenantId = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000009';
const conference = '00000000-0000-4000-8000-0000000000e1';
const dinner = '00000000-0000-4000-8000-0000000000e2';
const workshop = '00000000-0000-4000-8000-0000000000e3';
const blockId = '00000000-0000-4000-8000-0000000000b1';
const parentA = '00000000-0000-4000-8000-0000000000a1';
const parentB = '00000000-0000-4000-8000-0000000000a2';
const ev = id => ({ id, kind: 'simple', tenantId });

const blockGraph = (events = [dinner]) => ({ version: 1, kind: 'block', tenantId, entry: 'start', nodes: [
  { id: 'start', type: 'start', accept: events.length ? 'e0' : 'continue' },
  ...events.map((id, i) => ({ id: `e${i}`, type: 'event', event: ev(id), ticketIds: ['standard'], requires: [],
    accept: i + 1 < events.length ? `e${i + 1}` : 'continue', skip: i + 1 < events.length ? `e${i + 1}` : 'continue' })),
  { id: 'continue', type: 'continue' },
] });
const parentGraph = ({ source = conference, extra } = {}) => ({
  version: 1, tenantId, entryMode: 'ticket_single', reservationSeconds: 900, invoiceMode: 'per_event', entry: 'source', nodes: [
    { id: 'source', type: 'source', selectionMode: 'single', event: ev(source), ticketIds: ['standard'], requires: [], accept: 'go' },
    { id: 'go', type: 'link', blockId, accept: extra ? 'extra' : 'checkout' },
    ...(extra ? [{ id: 'extra', type: 'event', event: ev(extra), ticketIds: ['standard'], requires: [], accept: 'checkout', skip: 'checkout' }] : []),
    { id: 'checkout', type: 'checkout' },
  ],
});

function harness({ blocksInstalled = true } = {}) {
  const tables = {
    event_funnel_definition: [], event_funnel_version: [],
    event: [conference, dinner, workshop].map(id => ({ id, tenant_id: tenantId, start_date: '2099-01-01T12:00:00Z',
      pricing_config: { ticket_classes: [{ id: 'standard' }] } })),
    membership_tier_config: [], event_funnel_event_setting: [],
  };
  const calls = [];
  const rpcResults = {};
  const db = {
    tables, calls, rpcResults,
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (rpcResults[name]) return rpcResults[name](args);
      if (name === 'event_funnel_consume_limit') return { data: true };
      if (name === 'event_funnel_readiness') return { data: { version: 1, activationVersion: 1, purchasing: true } };
      if (name === 'event_funnel_save_definition') return { data: { id: args.p_id, revision: args.p_expected_revision + 1 } };
      if (name === 'event_funnel_publish_expanded') {
        return { data: { published: true, versionId: '00000000-0000-4000-8000-00000000f001', revision: args.p_expected_revision } };
      }
      if (name === 'event_funnel_publish_block') {
        return { data: { published: true, versionId: '00000000-0000-4000-8000-00000000f0b1', revision: args.p_expected_revision,
          updated: args.p_parents.map(parent => ({ definitionId: parent.definitionId,
            name: tables.event_funnel_definition.find(row => row.id === parent.definitionId).name,
            versionId: '00000000-0000-4000-8000-00000000f0a1' })) } };
      }
      return { data: null };
    },
    from: table => {
      const filters = [];
      let single = false, columns = '*';
      const run = () => {
        if (table === 'event_funnel_version' && !blocksInstalled && /authored_graph/.test(columns)) {
          return { error: { code: '42703' } };
        }
        let rows = (tables[table] || []).filter(row => filters.every(filter => filter(row)));
        return { data: single ? rows[0] || null : rows };
      };
      const chain = {
        select: value => { columns = value; return chain; },
        eq: (column, value) => { filters.push(row => row[column] === value); return chain; },
        in: (column, values) => { filters.push(row => values.includes(row[column])); return chain; },
        order: () => chain, limit: () => chain,
        maybeSingle: async () => { single = true; return run(); },
        then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
      };
      return chain;
    },
  };
  const handler = createEventFunnelAdminHandler({
    db, getContext: async () => ({ isAuthenticated: true, tenantId, tenantUserId: userId }),
    hasAdminAccess: async () => true, hasFeatureAccess: async () => true,
    loadPublicationSnapshot: async ({ graph }) => ({ version: 1, nodes: graph.nodes.length }),
  });
  const invoke = async (body, method = 'POST') => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
    await handler({ method, headers: { host: 'example.test', 'content-type': 'application/json' }, body }, res);
    return res;
  };
  const addDefinition = (row, version) => {
    tables.event_funnel_definition.push({ tenant_id: tenantId, layout: { positions: {} }, published_version_id: null, ...row });
    if (version) {
      tables.event_funnel_version.push({ tenant_id: tenantId, definition_id: row.id, block_revisions: {}, authored_graph: null, ...version });
      tables.event_funnel_definition.at(-1).published_version_id = version.id;
    }
  };
  return { db, calls, invoke, addDefinition, tables };
}
const versionId = n => `00000000-0000-4000-8000-0000000c${String(n).padStart(4, '0')}`;
const save = (graph, id = parentA, expectedRevision = 0) => ({ action: 'save', id, name: 'Conference', expectedRevision, graph, layout: { positions: {} } });

test('saving a funnel validates the expanded graph against the block draft but stores the authored graph', async () => {
  const h = harness();
  h.addDefinition({ id: blockId, name: 'Dinner block', revision: 2, graph: blockGraph() });
  const ok = await h.invoke(save(parentGraph()));
  assert.equal(ok.code, 200, JSON.stringify(ok.body));
  const stored = h.calls.find(([name]) => name === 'event_funnel_save_definition')[1].p_graph;
  assert.deepEqual(stored.nodes.map(node => node.type), ['source', 'link', 'checkout'], 'authored, not expanded');
  // The block's dinner is offered twice on one path after expansion.
  const duplicate = await h.invoke(save(parentGraph({ extra: dinner })));
  assert.equal(duplicate.code, 400);
  assert.match(duplicate.body.error, /duplicate event/);
  const missing = harness();
  const gone = await missing.invoke(save(parentGraph()));
  assert.equal(gone.code, 400);
  assert.match(gone.body.error, /no longer available/);
  assert.equal(missing.calls.some(([name]) => name === 'event_funnel_save_definition'), false);
});

test('preview of a linking funnel simulates the expanded route through the block', async () => {
  const h = harness();
  h.addDefinition({ id: blockId, name: 'Dinner block', revision: 2, graph: blockGraph([dinner, workshop]) });
  const res = await h.invoke({ action: 'preview', graph: parentGraph(), selections: [
    { nodeId: 'source', tickets: [{ id: 'standard', quantity: 1 }] }], decisions: { go__e0: 'skip' } });
  assert.equal(res.code, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.route, ['source', 'go__e0', 'go__e1']);
  assert.deepEqual(res.body.expandedGraph.nodes.map(node => node.id), ['source', 'go__e0', 'go__e1', 'checkout']);
  const block = await h.invoke({ action: 'preview', graph: blockGraph(), decisions: { e0: 'skip' } });
  assert.deepEqual([block.body.route, block.body.atCheckout], [['start', 'e0', 'continue'], true]);
});

test('publishing a linking funnel uses the block\'s published version, never its draft', async () => {
  const h = harness();
  h.addDefinition({ id: blockId, name: 'Dinner block', revision: 3, graph: blockGraph([workshop]) });
  h.addDefinition({ id: parentA, name: 'Conference', revision: 1, graph: parentGraph() });
  const unpublished = await h.invoke({ action: 'publish', id: parentA, expectedRevision: 1 });
  assert.equal(unpublished.code, 409);
  assert.match(unpublished.body.error, /"Dinner block" has not been published/);
  h.tables.event_funnel_version.push({ id: versionId(1), tenant_id: tenantId, definition_id: blockId, definition_revision: 2, graph: blockGraph([dinner]) });
  h.tables.event_funnel_definition[0].published_version_id = versionId(1);
  const res = await h.invoke({ action: 'publish', id: parentA, expectedRevision: 1 });
  assert.equal(res.code, 200, JSON.stringify(res.body));
  const args = h.calls.find(([name]) => name === 'event_funnel_publish_expanded')[1];
  assert.deepEqual(args.p_block_revisions, { [blockId]: 2 });
  assert.equal(args.p_graph.nodes[1].event.id, dinner, 'published block content, not the workshop draft');
  assert.equal(args.p_graph.nodes.some(node => node.type === 'link'), false);
  assert.equal(h.calls.some(([name]) => name === 'event_funnel_publish'), false);
});

function cascadeFixture(blockEvents = [workshop]) {
  const h = harness();
  h.addDefinition({ id: blockId, name: 'Dinner block', revision: 3, graph: blockGraph(blockEvents) },
    { id: versionId(1), definition_revision: 2, graph: blockGraph([dinner]) });
  // Funnel A has unpublished draft edits (a different, extra event).
  h.addDefinition({ id: parentA, name: 'Conference A', revision: 5, graph: parentGraph({ extra: dinner }) },
    { id: versionId(2), definition_revision: 4, graph: { placeholder: true }, authored_graph: parentGraph(), block_revisions: { [blockId]: 2 } });
  h.addDefinition({ id: parentB, name: 'Conference B', revision: 1, graph: parentGraph({ extra: dinner }) },
    { id: versionId(3), definition_revision: 1, graph: { placeholder: true }, authored_graph: parentGraph({ extra: dinner }), block_revisions: { [blockId]: 2 } });
  return h;
}

test('publishing a block republishes every linking funnel from its retained authored graph, not its draft', async () => {
  const h = cascadeFixture();
  const loaded = await h.invoke(undefined, 'GET');
  assert.deepEqual(loaded.body.blockUsage[blockId].published.sort(), [parentA, parentB]);
  assert.equal(loaded.body.blocksAvailable, true);
  const res = await h.invoke({ action: 'publish', id: blockId, expectedRevision: 3 });
  assert.equal(res.code, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.updated.map(row => row.name).sort(), ['Conference A', 'Conference B']);
  const args = h.calls.find(([name]) => name === 'event_funnel_publish_block')[1];
  assert.equal(args.p_expected_revision, 3);
  const a = args.p_parents.find(parent => parent.definitionId === parentA);
  assert.equal(a.versionId, versionId(2));
  assert.deepEqual(a.blockRevisions, { [blockId]: 3 });
  // Rebuilt from the published authored graph: no draft-only "extra" step.
  assert.deepEqual(a.graph.nodes.map(node => node.id), ['source', 'go__e0', 'checkout']);
  assert.equal(a.graph.nodes[1].event.id, workshop, 'new block content');
  assert.equal(a.commercial.version, 1);
  assert.equal(h.calls.some(([name]) => ['event_funnel_save_definition', 'event_funnel_publish', 'event_funnel_publish_expanded'].includes(name)), false);
});

test('a block publish that would make any linking funnel invalid publishes nothing and names the funnel', async () => {
  const h = cascadeFixture([dinner]);
  const res = await h.invoke({ action: 'publish', id: blockId, expectedRevision: 3 });
  assert.equal(res.code, 400);
  assert.match(res.body.error, /^"Conference B": .*duplicate event/);
  assert.equal(h.calls.some(([name]) => name === 'event_funnel_publish_block'), false);
});

test('step blocks require the installed release, and database guards explain themselves', async () => {
  const h = harness({ blocksInstalled: false });
  const loaded = await h.invoke(undefined, 'GET');
  assert.deepEqual([loaded.body.blocksAvailable, loaded.body.blockUsage], [false, {}]);
  const res = await h.invoke(save(blockGraph(), blockId));
  assert.equal(res.code, 503);
  assert.equal(h.calls.some(([name]) => name === 'event_funnel_save_definition'), false);
  const guarded = harness();
  guarded.addDefinition({ id: blockId, name: 'Dinner block', revision: 1, graph: blockGraph() });
  guarded.db.rpcResults.event_funnel_save_definition = () => ({ error: { code: 'PT409',
    message: 'This step block is used by another funnel and cannot become a normal funnel.' } });
  const converted = await guarded.invoke(save({ ...parentGraph(), nodes: parentGraph().nodes.filter(node => node.type !== 'link')
    .map(node => node.type === 'source' ? { ...node, accept: 'checkout' } : node) }, blockId, 1));
  assert.equal(converted.code, 409);
  assert.match(converted.body.error, /cannot become a normal funnel/);
  const nested = await guarded.invoke(save({ ...blockGraph(), nodes: [{ id: 'start', type: 'start', accept: 'go' },
    { id: 'go', type: 'link', blockId, accept: 'continue' }, { id: 'continue', type: 'continue' }] }, parentB));
  assert.equal(nested.code, 400);
  assert.match(nested.body.error, /cannot contain other step blocks/);
});
