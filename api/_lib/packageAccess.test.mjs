import test from 'node:test';
import assert from 'node:assert/strict';

import {
  assessLoss, computeEffectiveAccess, diffAccess, unmetDependencies, validateLimits, withDependencies,
} from '../../shared/packageAccess.js';
import { getTenantAccess, loadTenantPackage, effectiveQuotas } from './packageAccess.js';
import { USAGE_SIGNALS, loadTenantUsage } from './packageUsage.js';
import { createPlatformPackagesHandler } from '../_routes/platform/packages.js';

const core = { code: 'starter', name: 'Core', features: ['forms', 'standard-events'], quotas: { members: 250 } };

test('a tenant has its package plus additions, minus removals, plus the foundation', () => {
  const access = computeEffectiveAccess(core, {
    added_features: ['sales'], removed_features: ['forms'], quota_overrides: { members: null, storage_mb: 5 },
  });
  assert.deepEqual(access.features, ['foundation', 'standard-events', 'sales']);
  assert.equal(access.limits.members, null);
  assert.equal(access.limits.storage_mb, 5);
});

test('a feature without its requirement is inactive, including chains', () => {
  const access = computeEffectiveAccess(core, { added_features: ['due-diligence'] });
  assert.ok(!access.features.includes('due-diligence'));
  assert.deepEqual(access.inactive, [{ key: 'due-diligence', missing: ['meeting-booking'] }]);
  assert.deepEqual(unmetDependencies(withDependencies(['due-diligence'])), []);
});

test('full access has everything and no limits', () => {
  const access = computeEffectiveAccess({ code: 'unlimited', is_full_access: true, features: [], quotas: { members: 1 } });
  assert.equal(access.features.length, 27);
  assert.equal(access.limits.members, null);
});

test('differences and limit validation', () => {
  const diff = diffAccess(computeEffectiveAccess(core), computeEffectiveAccess({ ...core, features: ['forms', 'surveys'], quotas: {} }));
  assert.deepEqual(diff.gained, ['surveys']);
  assert.deepEqual(diff.lost, ['standard-events']);
  assert.deepEqual(diff.limitChanges, [{ key: 'members', label: 'Members', from: 250, to: null }]);
  assert.equal(validateLimits({ members: 0, storage_mb: null }), null);
  assert.ok(validateLimits({ members: -1 }));
  assert.ok(validateLimits({ members: 1.5 }));
  assert.ok(validateLimits({ unknown: 1 }));
});

function fakeDb(tables, calls = []) {
  return {
    calls,
    from(table) {
      const result = tables[table] || { data: [], error: null };
      const chain = {
        select: () => chain, eq: () => chain, order: () => chain, limit: () => chain,
        single: async () => result, maybeSingle: async () => result,
        then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
      };
      return chain;
    },
    async rpc(name, args) { calls.push({ name, args }); return { data: {}, error: null }; },
  };
}
const tenantRow = { data: { plan_code: 'starter' }, error: null };

test('tenant limit changes reach the quota check, and a missing table changes nothing', async () => {
  const db = fakeDb({
    tenant: tenantRow, plan: { data: core, error: null },
    tenant_package_override: { data: { quota_overrides: { members: 9 } }, error: null },
  });
  assert.equal(effectiveQuotas(await loadTenantPackage(db, 't')).members, 9);
  const before = fakeDb({
    tenant: tenantRow, plan: { data: core, error: null },
    tenant_package_override: { data: null, error: { code: 'PGRST205', message: 'missing' } },
  });
  assert.equal(effectiveQuotas(await loadTenantPackage(before, 't')).members, 250);
  assert.ok((await getTenantAccess(before, 't')).features.includes('forms'));
});

async function call(handler, method, body) {
  const res = {
    statusCode: 0, body: null, setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  await handler({ method, body, headers: {} }, res);
  return res;
}
const owner = { id: '00000000-0000-4000-8000-000000000009', email: 'owner@example.test' };
const tenantId = '00000000-0000-4000-8000-000000000001';

test('only a platform owner can read or change packages', async () => {
  const db = fakeDb({});
  const handler = createPlatformPackagesHandler({ db, getOwner: async () => null });
  for (const method of ['GET', 'POST']) assert.equal((await call(handler, method, {})).statusCode, 401);
  assert.equal(db.calls.length, 0);
});

test('saves are validated before reaching the database and carry who made them', async () => {
  const db = fakeDb({ plan: { data: core, error: null } });
  const handler = createPlatformPackagesHandler({ db, getOwner: async () => owner });
  const plan = { action: 'save_package', code: 'starter', revision: 1, name: 'Core', features: ['forms'], quotas: {}, tenantIds: [] };
  for (const bad of [{ features: ['surveys'] }, { features: ['nope'] }, { name: ' ' }, { quotas: { members: -1 } }, { tenantIds: undefined }]) {
    assert.equal((await call(handler, 'POST', { ...plan, ...bad })).statusCode, 400, JSON.stringify(bad));
  }
  const tenant = { action: 'save_tenant', tenantId, revision: 0, currentPlanCode: 'starter', planCode: 'starter', added: [], removed: [], quotaOverrides: {} };
  for (const bad of [{ added: ['surveys'], removed: ['forms'] }, { added: ['sales'], removed: ['sales'] }, { tenantId: 'x' }]) {
    assert.equal((await call(handler, 'POST', { ...tenant, ...bad })).statusCode, 400, JSON.stringify(bad));
  }
  assert.equal(db.calls.length, 0);
  assert.equal((await call(handler, 'POST', plan)).statusCode, 200);
  assert.equal((await call(handler, 'POST', tenant)).statusCode, 200);
  assert.deepEqual(db.calls.map((c) => [c.name, c.args.p_actor_email]), [
    ['platform_save_package', owner.email], ['platform_save_tenant_package', owner.email],
  ]);
});

test('before the database update is installed the screen is told so', async () => {
  const db = fakeDb({ plan: { data: null, error: { code: '42703', message: 'column' } } });
  const handler = createPlatformPackagesHandler({ db, getOwner: async () => owner });
  const res = await call(handler, 'GET');
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'PACKAGES_NOT_INSTALLED');
});

test('the loss report separates live items, unchecked and quiet features and respects limits', () => {
  const report = assessLoss(core, { added_features: ['sales'] }, {
    signals: [
      { feature: 'surveys', label: 'Active surveys', count: 3 },
      { feature: 'job-boards', label: 'Jobs', count: null },
      { feature: 'fundraising', label: 'Campaigns', count: 0 },
    ],
    usage: { members: 300, storage_mb: null },
  });
  const byKey = Object.fromEntries(report.lost.map((f) => [f.key, f]));
  assert.equal(byKey.forms, undefined);
  assert.equal(byKey.sales, undefined, 'tenant addition is kept');
  assert.equal(byKey.surveys.live[0].count, 3);
  assert.equal(byKey['job-boards'].unchecked, true);
  assert.equal(byKey.fundraising.unchecked, false);
  assert.deepEqual(report.limits.map((l) => [l.key, l.used]), [['members', 300]]);
  assert.deepEqual(assessLoss({ is_full_access: true }, null, { signals: [], usage: { members: 9 } }), { lost: [], limits: [] });
});

test('only the conference app lacks a usage check and a failed count is never zero', async () => {
  const covered = new Set(USAGE_SIGNALS.map((s) => s.feature));
  assert.deepEqual(computeEffectiveAccess({ is_full_access: true }).features.filter((k) => k !== 'foundation' && !covered.has(k)), ['conference-app']);
  const chain = new Proxy({}, {
    get: (_, key) => key === 'then'
      ? (resolve) => resolve({ count: null, data: null, error: { code: 'XX000' } })
      : () => chain,
  });
  const usage = await loadTenantUsage({ from: () => chain }, 't');
  assert.ok(usage.signals.every((s) => s.count === null));
  assert.deepEqual(usage.usage, { members: null, storage_mb: null });
});

test('the usage report is owner only and needs a valid tenant', async () => {
  const anonymous = createPlatformPackagesHandler({ db: fakeDb({}), getOwner: async () => null });
  const signedIn = createPlatformPackagesHandler({ db: fakeDb({}), getOwner: async () => owner });
  const run = async (handler, usageTenant) => {
    const res = { setHeader() {}, status(c) { this.statusCode = c; return this; }, json() { return this; } };
    await handler({ method: 'GET', query: { usageTenant }, headers: {} }, res);
    return res.statusCode;
  };
  assert.equal(await run(anonymous, tenantId), 401);
  assert.equal(await run(signedIn, 'x'), 400);
});
