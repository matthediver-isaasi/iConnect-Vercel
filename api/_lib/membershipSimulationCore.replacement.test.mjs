import test from 'node:test';
import assert from 'node:assert/strict';
import { createMembershipSimulator } from './membershipSimulationCore.js';

// Real simulator over an isolated read-only fake database: a replacement
// re-prices the same year-one period as if the original row did not exist.
function fixture({ goLive = '2026-11-01', original = {} } = {}) {
  const config = {
    id: 'cfg', tenant_id: 'tenant', structure_scope_type: 'organization',
    start_mode: 'fixed_date', pricing_model: 'flat', flat_cost: 365,
    membership_start_month: 8, membership_start_day: 1, prorata_enabled: true,
    billing_period: 'annual', currency: 'GBP', effective_from: '2020-01-01',
  };
  const tables = {
    organization: [{ id: 'org', tenant_id: 'tenant', name: 'Organisation' }],
    membership_tier_config: [config],
    preference_field: [{ id: 'go-live', tenant_id: 'tenant', entity_scope: 'organization', name: 'go_live', is_active: true }],
    organization_preference_value: goLive ? [{ organization_id: 'org', field_id: 'go-live', value: goLive }] : [],
    organisation_membership_history: [{
      id: 'original', tenant_id: 'tenant', organization_id: 'org', membership_year: '2026/2027',
      status: 'active', year_number: 1, final_cost: 273, prorata_days: 273, ...original,
    }],
  };
  const db = { from(table) {
    const filters = [];
    const result = single => {
      const rows = (tables[table] || []).filter(row => filters.every(f => f(row)));
      return { data: single ? rows[0] || null : rows, error: null };
    };
    const q = {
      select() { return q; },
      eq(key, value) { filters.push(row => row[key] === value); return q; },
      neq(key, value) { filters.push(row => row[key] !== value); return q; },
      in(key, values) { filters.push(row => values.includes(row[key])); return q; },
      not() { return q; }, is() { return q; }, gte() { return q; }, lte() { return q; },
      or(expression) {
        const date = expression.match(/effective_(?:from|to)\.(?:lte|gte)\.(\d{4}-\d{2}-\d{2})/)?.[1];
        if (date && expression.startsWith('effective_from')) filters.push(row => !row.effective_from || row.effective_from <= date);
        if (date && expression.startsWith('effective_to')) filters.push(row => !row.effective_to || row.effective_to >= date);
        return q;
      },
      order() { return q; }, limit() { return q; },
      maybeSingle() { return Promise.resolve(result(true)); },
      single() { return Promise.resolve(result(true)); },
      then(resolve, reject) { return Promise.resolve(result(false)).then(resolve, reject); },
      insert() { assert.fail('writes forbidden'); }, update() { assert.fail('writes forbidden'); },
      upsert() { assert.fail('writes forbidden'); }, delete() { assert.fail('writes forbidden'); },
    };
    return q;
  } };
  const simulator = createMembershipSimulator(db, () => new Date('2027-01-15T12:00:00Z'));
  return options => simulator.simulateMembershipForOrg('tenant', 'org', {
    source: 'manual', mode: 'manual', targetYear: '2026/2027', replacementOverride: null, ...options,
  });
}

test('without replacement context the recorded year hides year-one pro-rata (the defect)', async () => {
  const result = await fixture()({});
  assert.equal(result.success, true, result.error);
  assert.equal(result.finalCost, 365);
});

test('replacement pricing keeps year-one pro-rata from the go-live date', async () => {
  const result = await fixture()({ replacementOfRecordId: 'original', replacementProrataDays: 273 });
  assert.equal(result.success, true, result.error);
  assert.equal(result.membershipYear.label, '2026/2027');
  assert.equal(result.prorataDays, 273); // 1 Nov 2026 – 31 Jul 2027
  assert.equal(result.finalCost, 273);
});

test('without a go-live date the replacement keeps the original join day, not today', async () => {
  const result = await fixture({ goLive: null })({ replacementOfRecordId: 'original', replacementProrataDays: 300 });
  assert.equal(result.success, true, result.error);
  assert.equal(result.prorataDays, 300);
  assert.equal(result.finalCost, 300);
});

test('a replacement manual price still suppresses incentives', async () => {
  const result = await fixture()({ replacementOfRecordId: 'original', replacementOverride: { override_type: 'price', manual_price: 500 } });
  assert.equal(result.success, true, result.error);
  assert.equal(result.finalCost, 500);
});

test('a Year 2 replacement manual price override bypasses an unverified Year 1 rollover config', async () => {
  const y1Config = {
    id: 'cfg-y1', tenant_id: 'tenant', structure_scope_type: 'organization',
    start_mode: 'fixed_date', pricing_model: 'flat', flat_cost: 2244.2,
    membership_start_month: 8, membership_start_day: 1, prorata_enabled: true,
    rollover_enabled: true, free_period_amount: 30, free_period_unit: 'percent',
    billing_period: 'annual', currency: 'GBP', effective_from: '2025-08-01', effective_to: '2026-07-31',
    created_at: '2026-02-06T10:12:39Z', updated_at: '2026-06-03T12:13:03Z',
  };
  const y2Config = {
    ...y1Config, id: 'cfg-y2', effective_from: '2026-08-01', effective_to: null,
    created_at: '2026-06-03T12:13:04Z', updated_at: '2026-11-18T15:27:20Z',
  };
  const tables = {
    organization: [{ id: 'org', tenant_id: 'tenant', name: 'MTU' }],
    membership_tier_config: [y1Config, y2Config],
    preference_field: [{ id: 'go-live', tenant_id: 'tenant', entity_scope: 'organization', name: 'go_live', is_active: true }],
    organization_preference_value: [{ organization_id: 'org', field_id: 'go-live', value: '2026-04-22' }],
    organisation_membership_history: [
      {
        id: 'y1', tenant_id: 'tenant', organization_id: 'org', membership_year: '2025/2026',
        status: 'active', year_number: 1, config_id: 'cfg-y1', annual_cost: 2244.2,
        final_cost: 434.7, free_period_discount: 186.3, free_period_days_applied: 0,
        created_at: '2026-04-22T16:14:58Z',
      },
      {
        id: 'y2', tenant_id: 'tenant', organization_id: 'org', membership_year: '2026/2027',
        status: 'active', year_number: 2, config_id: 'cfg-y2', annual_cost: 2244.2,
        final_cost: 2244.2, free_period_discount: 0, free_period_days_applied: 0,
        created_at: '2026-08-04T15:35:25Z',
      },
    ],
  };
  const db = { from(table) {
    const filters = [];
    const result = single => {
      const rows = (tables[table] || []).filter(row => filters.every(f => f(row)));
      return { data: single ? rows[0] || null : rows, error: null };
    };
    const q = {
      select() { return q; },
      eq(key, value) { filters.push(row => row[key] === value); return q; },
      neq(key, value) { filters.push(row => row[key] !== value); return q; },
      in(key, values) { filters.push(row => values.includes(row[key])); return q; },
      not() { return q; }, is() { return q; }, gte() { return q; }, lte() { return q; },
      or(expression) {
        const date = expression.match(/effective_(?:from|to)\.(?:lte|gte)\.(\d{4}-\d{2}-\d{2})/)?.[1];
        if (date && expression.startsWith('effective_from')) filters.push(row => !row.effective_from || row.effective_from <= date);
        if (date && expression.startsWith('effective_to')) filters.push(row => !row.effective_to || row.effective_to >= date);
        return q;
      },
      order() { return q; }, limit() { return q; },
      maybeSingle() { return Promise.resolve(result(true)); },
      single() { return Promise.resolve(result(true)); },
      then(resolve, reject) { return Promise.resolve(result(false)).then(resolve, reject); },
    };
    return q;
  } };
  const simulator = createMembershipSimulator(db, () => new Date('2026-12-14T08:00:00Z'));
  const automatic = await simulator.simulateMembershipForOrg('tenant', 'org', {
    source: 'manual', mode: 'manual', targetYear: '2026/2027',
    replacementOfRecordId: 'y2', replacementOverride: null,
  });
  assert.equal(automatic.success, false);
  assert.equal(automatic.code, 'new_member_incentive_review_required');

  const overridden = await simulator.simulateMembershipForOrg('tenant', 'org', {
    source: 'manual', mode: 'manual', targetYear: '2026/2027',
    replacementOfRecordId: 'y2', replacementOverride: { override_type: 'price', manual_price: 2244.2 },
  });
  assert.equal(overridden.success, true, overridden.error);
  assert.equal(overridden.finalCost, 2244.2);
  assert.equal(overridden.rolloverDiscount, 0);
});

