import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler as createPreview } from '../../_routes/dashboard/widgets/preview.js';
import { createHandler as createWidget } from '../../_routes/dashboard/widgets/index.js';
import { createHandler as createUpdate } from '../../_routes/dashboard/widgets/[id].js';
import { createHandler as createData } from '../../_routes/dashboard/widgets/[id]/data.js';
import { runMemberGroupWidgetConfig } from '../_lib/memberGroupAggregation.js';
import { validateMemberGroupWidgetType } from '../_lib/memberGroupContract.js';

const actor = { tenantId: 'tenant', memberId: 'member', permissions: { view: true, manageShared: true, managePersonal: true } };
const config = {
  source: 'member_group',
  measure: { aggregator: 'count', field: 'joins', fieldKind: 'system' },
  timeBucket: { field: 'membership_at', granularity: 'month' },
  filters: [],
};
const response = () => ({
  statusCode: 200, setHeader() {},
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});
const forbiddenDb = { from() { throw new Error('unexpected database access'); } };
const failures = [
  ['pie', config], ['donut', config],
  ['pie', { ...config, timeBucket: null }],
  ['stat', { ...config, seriesBy: { kind: 'system', field: 'group_id' } }],
];

test('organisation preview, saved creation and reloaded execution agree including zero and overlapping buckets', async () => {
  for (const scope of ['shared', 'personal']) for (const empty of [false, true]) {
    let saved;
    const tables = {
      preference_field: [],
      member_group: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }],
      member: empty ? [] : [{ id: 'm1', organization_id: 'o1' }, { id: 'm2', organization_id: 'o1' }],
      member_group_assignment: [
        { id: '1', group_id: 'a', member_id: 'm1' },
        { id: '2', group_id: 'b', member_id: 'm1' },
        { id: '3', group_id: 'b', member_id: 'm2' },
      ],
    };
    const db = { from(table) {
      let inserted;
      return {
        select() { return this; }, order() { return this; }, limit() { return this; },
        eq() { return this; },
        insert(row) { inserted = row; return this; },
        async range() { return { data: tables[table] || [] }; },
        async single() {
          if (inserted) saved = JSON.parse(JSON.stringify({ ...inserted, id: 'saved-widget' }));
          return { data: saved };
        },
        then(resolve) { return Promise.resolve({ data: [] }).then(resolve); },
      };
    } };
    const run = (cfg, tenantId) => runMemberGroupWidgetConfig(cfg, tenantId, db);
    const dependencies = { supabase: db, getDashboardActor: async () => actor, runWidgetConfig: run };
    const cfg = {
      source: 'member_group',
      measure: { aggregator: 'count', field: 'current_organizations', fieldKind: 'system' },
      filters: [{ fieldKind: 'system', field: 'group_id', operator: 'in', value: ['a', 'b'] }],
      groupBy: { kind: 'system', field: 'group_id' },
    };
    const preview = response();
    await createPreview(dependencies)({ method: 'POST', body: { config: cfg, widgetType: 'bar' } }, preview);
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.body.data.total, empty ? 0 : 1);
    assert.deepEqual(preview.body.data.rows.map(r => r.value), empty ? [0, 0] : [1, 1]);
    const created = response();
    await createWidget(dependencies)({ method: 'POST', body: {
      title: 'Distinct organisations', scope, widget_type: 'bar', config: cfg,
    } }, created);
    assert.equal(created.statusCode, 201);
    assert.equal(saved.config.measure.field, 'current_organizations');
    const reloaded = response();
    await createData({
      ...dependencies,
      // Execute the persisted config through the saved endpoint's cache seam.
      readWidgetCache: async (_db, widget, viewer, { run }) => ({ data: await run(widget.config, viewer.tenantId) }),
    })({ method: 'GET', query: { id: saved.id } }, reloaded);
    assert.equal(reloaded.statusCode, 200);
    assert.deepEqual(reloaded.body.data, preview.body.data);
  }
});

test('current memberships preview, create, reload and config update preserve distinct group-member pairs', async () => {
  for (const scope of ['shared', 'personal']) for (const empty of [false, true]) {
    let saved;
    const tables = {
      preference_field: [],
      member_group: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }, { id: 'c', name: 'Empty' }],
      member: empty ? [] : [{ id: 'm1' }, { id: 'm2' }],
      member_group_assignment: [
        { id: '1', group_id: 'a', member_id: 'm1' },
        { id: '2', group_id: 'a', member_id: 'm1' },
        { id: '3', group_id: 'b', member_id: 'm1' },
        { id: '4', group_id: 'b', member_id: 'm2' },
        { id: '5', group_id: 'a', member_id: 'missing' },
        { id: '6', group_id: 'a', guest_id: 'guest' },
      ],
    };
    const db = { from(table) {
      let inserted, updated;
      return {
        select() { return this; }, order() { return this; }, limit() { return this; },
        eq() { return this; },
        insert(row) { inserted = row; return this; },
        update(row) { updated = row; return this; },
        async range() { return { data: tables[table] || [] }; },
        async single() {
          if (inserted) saved = JSON.parse(JSON.stringify({ ...inserted, id: 'saved-widget' }));
          if (updated) saved = JSON.parse(JSON.stringify({ ...saved, ...updated }));
          return { data: saved };
        },
        then(resolve) { return Promise.resolve({ data: [] }).then(resolve); },
      };
    } };
    const dependencies = {
      supabase: db, getDashboardActor: async () => actor,
      runWidgetConfig: (cfg, tenantId) => runMemberGroupWidgetConfig(cfg, tenantId, db),
    };
    const cfg = {
      source: 'member_group',
      measure: { aggregator: 'count', field: 'current_memberships', fieldKind: 'system' },
      filters: [],
      groupBy: { kind: 'system', field: 'group_id' },
    };
    const preview = response();
    await createPreview(dependencies)({ method: 'POST', body: { config: cfg, widgetType: 'bar' } }, preview);
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.body.data.total, empty ? 0 : 3);
    assert.deepEqual(preview.body.data.rows, [
      { key: 'Alpha', value: empty ? 0 : 1 },
      { key: 'Beta', value: empty ? 0 : 2 },
      { key: 'Empty', value: 0 },
    ]);

    const created = response();
    await createWidget(dependencies)({ method: 'POST', body: {
      title: 'Current memberships', scope, widget_type: 'bar', config: cfg,
    } }, created);
    assert.equal(created.statusCode, 201);
    assert.equal(saved.config.measure.field, 'current_memberships');
    const getData = createData({
      ...dependencies,
      readWidgetCache: async (_db, widget, viewer, { run }) => ({ data: await run(widget.config, viewer.tenantId) }),
    });
    const reloaded = response();
    await getData({ method: 'GET', query: { id: saved.id } }, reloaded);
    assert.equal(reloaded.statusCode, 200);
    assert.deepEqual(reloaded.body.data, preview.body.data);

    const filtered = {
      ...cfg,
      filters: [{ fieldKind: 'system', field: 'group_id', operator: 'eq', value: 'a' }],
    };
    const changed = response();
    await createUpdate(dependencies)({ method: 'PATCH', query: { id: saved.id }, body: { config: filtered } }, changed);
    assert.equal(changed.statusCode, 200);
    assert.equal(saved.config.measure.field, 'current_memberships');
    assert.deepEqual(saved.config.filters, filtered.filters);
    const updatedPreview = response();
    await createPreview(dependencies)({ method: 'POST', body: { config: filtered, widgetType: 'bar' } }, updatedPreview);
    assert.equal(updatedPreview.statusCode, 200);
    const updatedData = response();
    await getData({ method: 'GET', query: { id: saved.id } }, updatedData);
    assert.equal(updatedData.statusCode, 200);
    assert.deepEqual(updatedData.body.data, updatedPreview.body.data);
    assert.equal(updatedData.body.data.total, empty ? 0 : 1);
  }
});

test('preview rejects temporal pie/donut, stat series and missing type before aggregation', async () => {
  let calls = 0;
  const handler = createPreview({
    getDashboardActor: async () => actor,
    runWidgetConfig: async () => { calls++; return {}; },
  });
  for (const [widgetType, cfg] of [...failures, [undefined, config]]) {
    const res = response();
    await handler({ method: 'POST', body: { config: cfg, widgetType } }, res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Member Groups/);
  }
  assert.equal(calls, 0);
  for (const widgetType of ['stat', 'bar', 'line', 'list']) {
    const res = response();
    await handler({ method: 'POST', body: { config, widgetType } }, res);
    assert.equal(res.statusCode, 200);
  }
});

test('shared and personal create reject incompatible widget types before any database write', async () => {
  const handler = createWidget({ supabase: forbiddenDb, getDashboardActor: async () => actor });
  for (const scope of ['shared', 'personal']) for (const [widget_type, cfg] of failures) {
    const res = response();
    await handler({ method: 'POST', body: { title: 'Group metric', scope, widget_type, config: cfg } }, res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Member Groups/);
  }
});

test('PATCH validates merged saved config/type, including type-only and config-only updates', async () => {
  const saved = { id: 'widget', tenant_id: 'tenant', scope: 'shared', widget_type: 'line', config };
  const db = { from() {
    return { select() { return this; }, eq() { return this; }, single: async () => ({ data: saved }) };
  } };
  const handler = createUpdate({ supabase: db, getDashboardActor: async () => actor });
  for (const body of [
    { widget_type: 'pie' }, { widget_type: 'donut' },
    { widget_type: 'stat', config: failures[3][1] },
  ]) {
    const res = response();
    await handler({ method: 'PATCH', query: { id: saved.id }, body }, res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Member Groups/);
  }
  saved.widget_type = 'stat';
  const res = response();
  await handler({ method: 'PATCH', query: { id: saved.id }, body: { config: failures[3][1] } }, res);
  assert.equal(res.statusCode, 400);
});

test('null tenant historical requests fail explicitly without reading global baseline; current requests still work', async () => {
  for (const field of ['joins', 'period_end_members']) {
    await assert.rejects(runMemberGroupWidgetConfig({
      ...config, measure: { aggregator: 'count', field },
    }, null, forbiddenDb), /history is unavailable for a null workspace/);
  }
  const queries = [];
  const db = { from(table) {
    const filters = [];
    return {
      select() { return this; }, eq(k, v) { filters.push([k, v]); return this; },
      is(k, v) { filters.push([k, v]); return this; }, order() { return this; },
      async range() { queries.push({ table, filters }); return { data: [] }; },
    };
  } };
  const result = await runMemberGroupWidgetConfig({
    source: 'member_group', measure: { aggregator: 'count', field: 'groups' }, filters: [],
  }, null, db);
  assert.equal(result.value, 0);
  assert.ok(queries.every(q => q.filters.some(([k, v]) => k === 'tenant_id' && v === null)));
});

test('count-only measures and period-end no-cumulative rules are never silently coerced', async () => {
  const handler = createPreview({ getDashboardActor: async () => actor, runWidgetConfig: async () => assert.fail('must reject first') });
  const memberships = {
    source: 'member_group', measure: { aggregator: 'count', field: 'current_memberships', fieldKind: 'system' }, filters: [],
  };
  for (const bad of [
    { ...config, measure: { aggregator: 'sum', field: 'joins' } },
    { ...config, measure: { aggregator: 'count_distinct', field: 'joins' } },
    { ...config, measure: { aggregator: 'count', field: 'period_end_members' }, cumulative: true },
    { ...memberships, measure: { aggregator: 'sum', field: 'current_memberships' } },
    { ...memberships, timeBucket: config.timeBucket },
  ]) {
    const res = response();
    await handler({ method: 'POST', body: { config: bad, widgetType: 'line' } }, res);
    assert.equal(res.statusCode, 400);
  }
  assert.doesNotThrow(() => validateMemberGroupWidgetType({
    ...config, timeBucket: null, measure: { aggregator: 'count', field: 'current_members' },
  }, 'pie'));
  assert.doesNotThrow(() => validateMemberGroupWidgetType(memberships, 'pie'));
});