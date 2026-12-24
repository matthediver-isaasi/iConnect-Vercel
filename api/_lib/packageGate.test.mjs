import test from 'node:test';
import crypto from 'node:crypto';
import { findPackageRecord } from './packageRecords.js';
import { bodyRequirements } from '../../shared/packageApiRules.js';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { createPackageGate, packageGated, apiPathOf } from './packageGate.js';
import { createDomainRouter } from './domainRouter.js';
import { ALWAYS, API_RULES, ENTITY_FEATURES, apiRequirement, isSatisfied } from '../../shared/packageApiRules.js';
import { FEATURES } from '../../shared/featureCatalogue.js';
import { featureForScreen } from '../../shared/packageScreens.js';
import { createPackageAccessHandler } from '../_routes/tenant/package-access.js';

const apiDir = fileURLToPath(new URL('..', import.meta.url));

function endpoints(dir = apiDir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' || (entry.name.startsWith('_') && entry.name !== '_routes') ? [] : endpoints(full);
    }
    return entry.name.endsWith('.js') && !entry.name.startsWith('_') && !entry.name.includes('.test.')
      ? [path.relative(apiDir, full)] : [];
  });
}

const requestPath = (file) => file.replace(/^_routes\//, '').replace(/\.js$/, '').replace(/\/index$/, '')
  .replace(/\/router$/, '').replace(/^entities\/\[entity\].*/, 'entities/Unlisted').replace(/\[(?:\.\.\.)?\w+\]/g, 'x');

test('every API endpoint says which package feature it needs', () => {
  const missing = endpoints()
    // A consolidated router has no requirement of its own; each of its routes does.
    .filter((file) => !(file.endsWith('/router.js') && readFileSync(path.join(apiDir, file), 'utf8').includes('createDomainRouter')))
    .filter((file) => apiRequirement(requestPath(file)) === null);
  assert.deepEqual(missing, [], 'Add these to shared/packageApiRules.js');
});

test('every standalone endpoint that can be blocked is behind the gate', () => {
  const open = endpoints().filter((file) => {
    if (file.startsWith('_routes/')) return false;
    const needs = file.startsWith('entities/[entity]') ? 'entity' : apiRequirement(requestPath(file));
    if (!needs || needs === ALWAYS) return false;
    const source = readFileSync(path.join(apiDir, file), 'utf8');
    return !/packageGated\(|packageGate\.check|createDomainRouter|export \{ default/.test(source);
  });
  assert.deepEqual(open, [], 'Export these as packageGated(handler)');
});

test('rules only name catalogue features', () => {
  const known = new Set(FEATURES.map((f) => f.key));
  const named = [...API_RULES.map(([, needs]) => needs), ...Object.values(ENTITY_FEATURES)]
    .flatMap((needs) => needs === ALWAYS ? [] : [needs.any || needs].flat());
  assert.deepEqual(named.filter((key) => !known.has(key)), []);
});

test('committed money and bookings are never blocked', () => {
  for (const path of ['webhooks/gocardless', 'cron/process-membership-renewals', 'booking-invoice/x', 'my-tickets',
    'membership/dd-self-service', 'admin/members/x/gocardless-mandate', 'entities/Booking/x', 'public/pending-po/x', 'auth/login']) {
    assert.equal(apiRequirement(path), ALWAYS, path);
  }
});

test('requirements combine as written', () => {
  assert.equal(apiRequirement('entities/Event/x'), 'standard-events');
  assert.equal(apiRequirement('public/event/x'), 'standard-events');
  assert.equal(apiRequirement('public/complex-event'), 'enhanced-events');
  assert.equal(isSatisfied(apiRequirement('member-group-projects'), ['member-groups']), false);
  assert.equal(isSatisfied(apiRequirement('mobile/member-groups'), ['conference-app']), true);
});

function setup({ enabled, features = ['forms'], tenantId = 't', switchError = null }) {
  const reads = [];
  let clock = 0;
  const chain = {
    select: () => chain, eq: () => chain,
    maybeSingle: async () => ({ data: switchError ? null : { enabled }, error: switchError }),
  };
  const gate = createPackageGate({
    db: { from: (table) => { reads.push(table); return chain; } },
    resolveTenant: async () => { reads.push('tenant'); return tenantId; },
    getAccess: async () => ({ planName: 'Core', features }),
    now: () => clock,
  });
  return { gate, reads, advance: (ms) => { clock += ms; } };
}

test('with the switch off nothing is blocked and the tenant is not even looked up', async () => {
  const { gate, reads } = setup({ enabled: false });
  assert.equal(await gate.check({ method: 'GET' }, 'sales/quotes'), null);
  assert.equal(await gate.check({ method: 'GET' }, 'sales/quotes'), null);
  assert.deepEqual(reads, ['billing_settings', 'package_enforcement']);
});

test('with the switch on only features outside the package are blocked', async () => {
  const { gate } = setup({ enabled: true });
  assert.equal((await gate.check({ method: 'POST' }, 'sales/quotes')).status, 403);
  assert.equal(await gate.check({ method: 'GET' }, 'forms/process-application'), null);
  assert.equal(await gate.check({ method: 'OPTIONS' }, 'sales/quotes'), null);
});

test('unreadable switch, unknown tenant and unknown package all let the request through', async () => {
  for (const options of [{ switchError: { code: '42P01' } }, { enabled: true, tenantId: null }]) {
    assert.equal(await setup(options).gate.check({ method: 'GET' }, 'sales/quotes'), null);
  }
  const broken = createPackageGate({
    db: { from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: { enabled: true } }) }) },
    resolveTenant: async () => 't',
    getAccess: async () => { throw new Error('down'); },
  });
  assert.equal(await broken.check({ method: 'GET' }, 'sales/quotes'), null);
});

test('standalone handlers and consolidated routers both stop a blocked request', async () => {
  const { gate } = setup({ enabled: true });
  let ran = 0;
  const handler = async () => { ran += 1; };
  const res = { status(code) { this.code = code; return this; }, json() { return this; } };
  await packageGated(handler, gate)({ method: 'GET', url: '/api/print-hub?x=1' }, res);
  await createDomainRouter({ prefix: 'sales', queryParam: 'p', gate, routes: [{ pattern: [{ static: 'quotes' }], handler }] })(
    { method: 'GET', url: '/api/sales/quotes', query: {} }, res);
  assert.equal(ran, 0);
  assert.equal(res.code, 403);
  await packageGated(handler, gate)({ method: 'GET', url: '/api/forms/x' }, res);
  assert.equal(ran, 1);
  assert.equal(apiPathOf({ originalUrl: '/api/lms/router?__lmsPath=courses' }), 'lms/router');
});

test('scheduled work and menus skip only what is known to be outside the package', async () => {
  assert.equal(await setup({ enabled: false }).gate.allows('t', 'sales'), true);
  const { gate } = setup({ enabled: true });
  assert.equal(await gate.allows('t', 'sales'), false);
  assert.equal(await gate.allows('t', 'forms'), true);
  assert.equal(await gate.allows('t', { any: ['sales', 'forms'] }), true);
});

test('screens map to their feature and ordinary pages are never locked', () => {
  assert.equal(featureForScreen('/sales/quotes/abc'), 'sales');
  assert.equal(featureForScreen('/ProjectBoard/1?x=1'), 'project-boards');
  for (const url of ['/', '/our-story', '/about-me', '/admin/plan-usage', 'https://example.org/sales']) {
    assert.equal(featureForScreen(url), null, url);
  }
});

test('package access reports nothing while blocking is off', async () => {
  const run = async (enabled) => {
    const handler = createPackageAccessHandler({
      gate: setup({ enabled }).gate, getContext: async () => ({ tenantId: 't' }), isAdmin: async () => true,
      getLevels: async () => ({}),
    });
    const res = { setHeader() {}, status() { return this; }, json(body) { this.body = body; return this; } };
    await handler({ method: 'GET' }, res);
    return res.body;
  };
  assert.deepEqual(await run(false), { missing: [], isAdmin: false });
  const on = await run(true);
  assert.equal(on.isAdmin, true);
  assert.ok(on.missing.includes('sales') && !on.missing.includes('forms'));
});

test('saving a Multi-Day event or a session survey needs Enhanced Events', () => {
  const post = (body) => ({ method: 'POST', body });
  assert.deepEqual(bodyRequirements('entities/Event', post({ is_training: true })), ['enhanced-events']);
  assert.deepEqual(bodyRequirements('entities/Event/abc', { method: 'PATCH', body: { is_training: true } }), ['enhanced-events']);
  assert.deepEqual(bodyRequirements('entities/Event/abc', post({ is_training: false })), []);
  assert.deepEqual(bodyRequirements('surveys/event-assignments', post({ session_ids: ['x'] })), ['enhanced-events']);
  assert.deepEqual(bodyRequirements('mobile/conference', post({ action: 'set-session-intention' })), ['enhanced-events']);
});

test('a link on a shared address is checked against the organisation its record names', async () => {
  const seen = [];
  const db = {
    from(table) {
      const query = {
        select: () => query,
        eq: (column, value) => { seen.push([table, column, value]); return query; },
        maybeSingle: async () => ({ data: { tenant_id: 'linked', session_id: 's1' }, error: null }),
      };
      return query;
    },
  };
  const record = await findPackageRecord(db, 'public/survey-assignment/tok', { query: {} });
  assert.deepEqual(record, { tenantId: 'linked', needs: 'enhanced-events' });
  assert.deepEqual(seen[0], ['event_survey_assignment', 'token', 'tok']);
  await findPackageRecord(db, 'public/sales-quote/abc', { query: {} });
  assert.equal(seen[1][2], `\\x${crypto.createHash('sha256').update('abc').digest('hex')}`);
  assert.equal(await findPackageRecord(db, 'sales/quotes', { query: {} }), null);
});
