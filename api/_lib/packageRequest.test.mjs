import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { loadLevels, readRequest } from './packageRequest.js';
import { createPackageRequestHandler } from '../_routes/admin/package-request.js';
import { createPlatformPackagesHandler } from '../_routes/platform/packages.js';
import { filterOnboarding, ONBOARDING_PRIORITIES } from '../../shared/onboardingOptions.js';
import { isKnownFeature } from '../../shared/packageAccess.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const plans = [
  { code: 'growth', name: 'Growth', features: ['forms', 'surveys'], quotas: { members: 2000, events_per_month: 50 }, is_full_access: false },
  { code: 'starter', name: 'Core', features: ['forms'], quotas: { members: 250 } },
];

function fakeDb(tenant) {
  const db = {
    tenant, rpcCalls: [],
    from(table) {
      let filter;
      let patch;
      const result = () => {
        if (patch) { Object.assign(db.tenant, patch); return { error: null }; }
        if (table === 'tenant') return { data: db.tenant, error: null };
        if (table === 'plan') return { data: filter ? plans.find((p) => p.code === filter) : plans, error: null };
        return { data: null, error: null };
      };
      const chain = {
        select: () => chain,
        in: () => chain,
        eq: (column, value) => { if (column === 'code') filter = value; return chain; },
        update: (value) => { patch = value; return chain; },
        single: async () => result(),
        maybeSingle: async () => result(),
        then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
      };
      return chain;
    },
    async rpc(name, args) { db.rpcCalls.push({ name, args }); db.tenant.plan_code = args.p_plan; return { data: {}, error: null }; },
  };
  return db;
}

async function post(handler, body) {
  const res = {
    statusCode: 0, body: null, setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  await handler({ method: 'POST', body, query: {} }, res);
  return res;
}
const asker = (db) => createPackageRequestHandler({ db, getContext: async () => ({ tenantId: TENANT }), isAdmin: async () => true });
const owner = (db) => createPlatformPackagesHandler({ db, getOwner: async () => ({ id: 'o', email: 'o@example.invalid' }) });

test('levels are lowest first, without unenforced limits or prices', async () => {
  const levels = await loadLevels(fakeDb({}));
  assert.deepEqual(levels.map((l) => l.code), ['starter', 'growth']);
  assert.deepEqual(levels[1].limits.map((l) => l.key), ['members', 'storage_mb', 'emails_per_month']);
  assert.ok(!('price' in levels[1]) && !('display_price' in levels[1]));
});

test('asking changes no access and keeps other settings; only upgrades are accepted', async () => {
  const db = fakeDb({ plan_code: 'free', settings: { email_domain: 'x' } });
  assert.equal((await post(asker(db), { planCode: 'growth' })).statusCode, 200);
  assert.equal(db.tenant.plan_code, 'free');
  assert.equal(db.tenant.settings.email_domain, 'x');
  assert.deepEqual(readRequest(db.tenant), { planCode: 'growth', status: 'pending' });
  assert.equal((await post(asker(db), { planCode: 'unlimited' })).statusCode, 400);
  assert.equal((await post(asker(fakeDb({ plan_code: 'unlimited' })), { planCode: 'growth' })).statusCode, 400);
  assert.equal((await post(asker(fakeDb({ plan_code: 'growth' })), { planCode: 'starter' })).statusCode, 400);
});

test('only an administrator can ask', async () => {
  const db = fakeDb({ plan_code: 'free' });
  const handler = createPackageRequestHandler({ db, getContext: async () => ({ tenantId: TENANT }), isAdmin: async () => false });
  assert.equal((await post(handler, { planCode: 'growth' })).statusCode, 403);
  assert.equal(db.tenant.settings, undefined);
});

test('approval sets the level and clears the request; a stale one is refused', async () => {
  const db = fakeDb({ plan_code: 'free', settings: { package_request: { plan_code: 'growth', status: 'pending' } } });
  const stale = await post(owner(db), { action: 'answer_request', tenantId: TENANT, planCode: 'starter', approve: true });
  assert.equal(stale.statusCode, 409);
  assert.equal(db.rpcCalls.length, 0);
  const ok = await post(owner(db), { action: 'answer_request', tenantId: TENANT, planCode: 'growth', approve: true });
  assert.equal(ok.statusCode, 200);
  assert.equal(db.rpcCalls[0].args.p_plan, 'growth');
  assert.equal(db.rpcCalls[0].args.p_expected_plan, 'free');
  assert.equal(db.tenant.settings.package_request, undefined);
});

test('declining leaves the level alone and tells the organisation', async () => {
  const db = fakeDb({ plan_code: 'free', settings: { package_request: { plan_code: 'growth', status: 'pending' } } });
  await post(owner(db), { action: 'answer_request', tenantId: TENANT, planCode: 'growth', approve: false });
  assert.equal(db.rpcCalls.length, 0);
  assert.deepEqual(readRequest(db.tenant), { planCode: 'growth', status: 'declined' });
});

test('setup keeps only choices the package includes', () => {
  const payload = {
    modules: ['events'],
    priorities: ['awards', 'events', 'events', 'nonsense', 'forms', 'website', 'email'],
    integration_intent: { stripe: 'connect_now', xero: 'connect_now' },
    custom_domain: { intent: 'will_use' },
  };
  const access = { features: ['foundation', 'standard-events', 'forms', 'website-builder', 'email-campaigns'], customDomain: false };
  assert.deepEqual(filterOnboarding(payload, access),
    { priorities: ['events', 'forms', 'website'], integration_intent: { stripe: 'connect_now' } });
  assert.equal(filterOnboarding(payload, null), payload);
});

test('every setup priority names a real feature and a real screen', () => {
  const app = readFileSync(new URL('../../client/src/pages/index.jsx', import.meta.url), 'utf8');
  for (const item of ONBOARDING_PRIORITIES) {
    assert.ok(isKnownFeature(item.feature), item.feature);
    assert.ok(app.includes(`path="${item.link}"`), item.link);
  }
});

test('a level taken off sale is not listed, except for whoever is already on it', async () => {
  const db = { from: () => ({ select: () => ({ in: async () => ({ data: plans.map((p) => (p.code === 'starter' ? { ...p, is_offered: false } : p)) }) }) }) };
  assert.deepEqual((await loadLevels(db)).map((l) => l.code), ['growth']);
  assert.deepEqual((await loadLevels(db, { keep: 'starter' })).map((l) => l.code), ['starter', 'growth']);
});
