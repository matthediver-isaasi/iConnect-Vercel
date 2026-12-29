import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicationGaps, stageAmounts, validatePackage } from '../../shared/launchPartnership.js';
import { loadAdminPartnership, loadPublicPartnership, savePartnershipPackage } from './launchPartnership.js';
import { createPlatformPackagesHandler } from '../_routes/platform/packages.js';

const stages = (...list) => list.map((percentage, i) => ({ name: `Stage ${i}`, milestone: 'When done', percentage }));
const pkg = (over = {}) => ({
  enabled: true, published: true, name: 'Core', feeMinor: 1800000, currency: 'gbp', pricePresentation: 'from',
  offeringName: 'Launch', shortDescription: 's', fullDescription: 'f', includedServices: ['PM'],
  workshopName: 'W', workshopDescription: 'd', deliveryOptions: ['online'], workshopTerms: '', durationDays: 30, durationType: 'calendar', workshopHalfDays: 1, annualBillingEligible: true, stages: stages(25, 75), ...over,
});

test('stage amounts always add up to the fee and follow it', () => {
  for (const fee of [1, 100, 1800001, 4800000, 9999999999]) {
    const amounts = stageAmounts(fee, stages(33.33, 33.33, 33.34));
    assert.equal(amounts.reduce((a, b) => a + b, 0), fee);
  }
  assert.deepEqual(stageAmounts(1000, stages(25, 75)), [250, 750]);
  assert.deepEqual(stageAmounts(2000, stages(25, 75)), [500, 1500]);
});

test('drafts may be incomplete but published packages may not', () => {
  assert.equal(validatePackage(pkg()), '');
  assert.equal(validatePackage(pkg({ published: false, feeMinor: null, workshopHalfDays: null, stages: [] })), '');
  for (const bad of [{ stages: stages(50, 49.99) }, { stages: [] }, { feeMinor: null }, { workshopHalfDays: null }, { feeMinor: 1 }]) {
    assert.match(validatePackage(pkg(bad)), /Before publishing/, JSON.stringify(bad));
  }
  for (const bad of [{ stages: stages(0, 100) }, { stages: stages(-5) }, { stages: stages(1.005) }, { feeMinor: -1 }, { workshopHalfDays: 1.5 }]) {
    assert.ok(validatePackage(pkg({ published: false, ...bad })), JSON.stringify(bad));
  }
  assert.deepEqual(publicationGaps(pkg()), []);
});

const offeringRow = { id: true, enabled: true, revision: 1, updated_by_email: 'owner@example.test' };
const packageRow = (plan_code, over = {}) => ({
  plan_code, enabled: true, published: true, name: `${plan_code} package`, fee_minor: 1800000, currency: 'gbp', price_presentation: 'from',
  offering_name: `${plan_code} offering`, short_description: 's', full_description: 'f', included_services: ['PM'],
  workshop_name: 'W', workshop_description: 'd', workshop_delivery_options: ['online'],
  duration_days: 30, duration_type: 'working', workshop_half_days: 3, annual_billing_eligible: true, stages: stages(40, 60),
  revision: 1, updated_by_email: 'owner@example.test', ...over,
});

function fakeDb(tables, { error } = {}) {
  return {
    from(table) {
      const filters = [];
      let update = null;
      const run = () => {
        if (error) return { data: null, error };
        const rows = (tables[table] || []).filter((row) => filters.every((f) => f(row)));
        if (update) rows.forEach((row) => Object.assign(row, update));
        return { data: rows, error: null };
      };
      const q = {
        select: () => q,
        update: (values) => { update = values; return q; },
        eq: (k, v) => { filters.push((row) => row[k] === v); return q; },
        in: (k, v) => { filters.push((row) => v.includes(row[k])); return q; },
        maybeSingle: async () => { const r = run(); return { ...r, data: r.data?.[0] || null }; },
        then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
      };
      return q;
    },
  };
}

const tables = () => ({
  launch_partnership: [{ ...offeringRow }],
  launch_partnership_package: [
    packageRow('enterprise', { published: false }), packageRow('starter'),
    packageRow('growth', { stages: stages(40, 40) }),
  ],
  plan: ['starter', 'growth', 'enterprise'].map((code) => ({ code, name: code.toUpperCase(), is_offered: true, is_full_access: false })),
});

test('only enabled, published and valid packages are public, without admin details', async () => {
  const result = await loadPublicPartnership(fakeDb(tables()));
  assert.deepEqual(result.packages.map((p) => p.planCode), ['starter']);
  assert.equal(result.packages[0].workshop.durationDays, 1.5);
  assert.deepEqual(result.packages[0].paymentStages.map((s) => s.amountMinor), [720000, 1080000]);
  assert.doesNotMatch(JSON.stringify(result), /revision|updated|example\.test|published/);

  const off = tables(); off.launch_partnership[0].enabled = false;
  assert.equal(await loadPublicPartnership(fakeDb(off)), null);
  const disabled = tables(); disabled.launch_partnership_package[1].enabled = false;
  assert.equal(await loadPublicPartnership(fakeDb(disabled)), null);
});

test('each plan keeps its own wording; shared places promise only common services', async () => {
  const data = tables();
  data.launch_partnership_package = [
    packageRow('growth', { included_services: ['PM', 'Training'], workshop_name: 'Growth workshop' }),
    packageRow('starter'),
  ];
  const result = await loadPublicPartnership(fakeDb(data));
  assert.equal(result.name, 'starter offering');
  assert.deepEqual(result.includedServices, ['PM']);
  assert.deepEqual(result.packages[1].includedServices, ['PM', 'Training']);
  assert.equal(result.packages[1].workshop.name, 'Growth workshop');
});

test('before the database update, pricing still works and admin says so', async () => {
  const db = fakeDb({}, { error: { code: 'PGRST205', message: 'missing' } });
  assert.equal(await loadPublicPartnership(db), null);
  assert.deepEqual(await loadAdminPartnership(db), { installed: false, unreadable: false });
});

test('saving checks the revision and the rules', async () => {
  const data = tables();
  const body = { planCode: 'starter', revision: 1, package: pkg() };
  await savePartnershipPackage(fakeDb(data), body, { by: 'a@example.test' });
  assert.equal(data.launch_partnership_package[1].revision, 2);
  await assert.rejects(savePartnershipPackage(fakeDb(data), body, { by: 'a' }), { status: 409 });
  await assert.rejects(savePartnershipPackage(fakeDb(data), { ...body, revision: 2, package: pkg({ stages: stages(99) }) }, { by: 'a' }), /totalling 100%/);
});

test('only the platform owner can change it', async () => {
  const handler = createPlatformPackagesHandler({ db: fakeDb(tables()), getOwner: async () => null });
  for (const action of ['save_partnership', 'save_partnership_package']) {
    const res = { status(code) { this.code = code; return this; }, json() { return this; }, setHeader() {} };
    await handler({ method: 'POST', body: { action } }, res);
    assert.equal(res.code, 401);
  }
});
