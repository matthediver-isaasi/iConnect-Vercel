import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCanvasSummary, canvasDate, createCanvasSummaryHandler, selectCanvasCommitment } from '../_routes/membership/canvas-summary.js';

const today = '2026-09-18';
test('dated paid one-off six-month history is paid without annualizing or inferring renewal', () => {
  const date='2026-11-02';
  const row={id:'six-month',member_id:'m',tenant_id:'t',membership_source:'personal',
    status:'active',payment_status:'paid',payment_method:'upfront',billing_period:'one_off',
    term_start_date:'2026-10-01',term_end_date:'2027-03-31',currency:'GBP',total_with_vat:30.5};
  const summaryFor=record=>buildCanvasSummary({selected:selectCanvasCommitment([record],[],date),today:date});
  const result=summaryFor(row);
  assert.equal(result.membership.state,'active');
  assert.equal(result.membership.termStartDate,'2026-10-01');
  assert.equal(result.membership.expiryDate,'2027-03-31');
  assert.equal(result.membership.renewalDate,null);
  assert.equal(result.payment.state,'paid');
  for(const patch of [{payment_status:'unpaid'},{billing_agreement_id:'agreement'},
    {payment_method:'direct_debit'},{term_start_date:null}]) {
    assert.notEqual(summaryFor({...row,...patch}).payment.state,'paid');
  }
});
test('separate renewal quote uses verified simulation, not prior paid cost', async () => {
  const h = harness({ extra: { renewalPriceOnly: true, loadRenewalContext: async (_db, scope) => {
    assert.equal(scope.memberId, 'member-a');
    return { renewal: { eligible: true, state: 'eligible_renewal', successorStart: '2027-01-01', successorEnd: '2027-12-31' },
      simulation: { success: true, totalWithVat: 197, config: { currency: 'GBP' } } };
  } } });
  const r = await h.request();
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.payload, { price: { amount: 197, currency: 'GBP', termStart: '2027-01-01', termEnd: '2027-12-31' }, state: 'eligible_renewal' });
  assert.match(r.headers['Cache-Control'], /private, no-store/);
});
test('renewal quote endpoint preserves authentication, tenant, feature and selector gates', async () => {
  let called = 0;
  const extra = { renewalPriceOnly: true, loadRenewalContext: async () => { called++; throw Error('Must not run'); } };
  assert.equal((await harness({ extra, session: null }).request()).statusCode, 401);
  assert.equal((await harness({ extra, context: { tenantId: 'other' } }).request()).statusCode, 409);
  assert.equal((await harness({ extra, permission: false }).request()).statusCode, 403);
  assert.equal((await harness({ extra }).request({ query: { memberId: 'other' } })).statusCode, 400);
  assert.equal(called, 0);
});
test('ineligible, recurring and invalid renewal quotes never expose a price', async () => {
  for (const patch of [{ eligible: false }, { currentAgreementId: 'agreement' }]) {
    const r = await harness({ extra: { renewalPriceOnly: true, loadRenewalContext: async () => ({
      renewal: { eligible: true, state: 'renewal_pending', ...patch },
      simulation: { success: true, totalWithVat: 156, config: { currency: 'GBP' } },
    }) } }).request();
    assert.equal(r.payload.price, null);
  }
  for (const amount of [-1, NaN, '156', null]) {
    const r = await harness({ extra: { renewalPriceOnly: true, loadRenewalContext: async () => ({
      renewal: { eligible: true }, simulation: { success: true, totalWithVat: amount, config: { currency: 'GBP' } },
    }) } }).request();
    assert.equal(r.payload.price, null);
  }
});
const member = { id: 'member-a', tenant_id: 'tenant-a', organization_id: 'org-a', role_id: 'role-a' };
const term = (patch = {}) => ({
  id: 'term-a', tenant_id: 'tenant-a', member_id: 'member-a',
  membership_source: 'personal', term_key: '2026-term',
  term_start_date: '2026-01-01', membership_renewal_date: '2027-01-01',
  tier_label: 'Professional', status: 'active', payment_status: 'partial',
  payment_method: 'stripe', ...patch,
});
const orgTerm = (patch = {}) => term({
  id: 'org-term', member_id: undefined, organization_id: 'org-a',
  membership_source: 'organisation', tier_label: 'Organisation', ...patch,
});
const summary = (personal, organisation = [], options = {}) => buildCanvasSummary({
  selected: selectCanvasCommitment(personal, organisation, today), today, ...options,
});

const legacyTenant = 'ff2df806-b321-4254-b651-3af11fccf1db';
const legacyTerm = (patch = {}) => ({
  id: 'legacy', tenant_id: legacyTenant, member_id: member.id, membership_source: 'personal',
  membership_year: '2025/2026', tier_label: 'Full Membership UK',
  status: 'active', payment_status: 'paid', payment_method: 'upfront',
  billing_period: 'annual', currency: 'GBP', term_end_date: '2026-10-16',
  notes: JSON.stringify({ source: 'bnms_non_dd_current_backfill', private: 'must-not-leak' }),
  ...patch,
});

test('reviewed upfront evidence is current and paid without invented commencement or renewal', () => {
  const value = summary([legacyTerm()]);
  assert.equal(value.membership.state, 'active');
  assert.equal(value.membership.expiryDate, '2026-10-16');
  assert.equal(value.membership.memberSince, null);
  assert.equal(value.membership.renewalDate, null);
  assert.equal(value.payment.state, 'paid');
  assert.equal(value.payment.method, 'upfront');
  assert.equal(value.payment.nextPayment, null);
  assert.equal(value.payment.amount, null);
  assert.equal(value.payment.confirmedPayment, null);
  assert.equal(summary([legacyTerm()], [], { paused: true }).membership.state, 'paused');
  assert.equal(summary([legacyTerm()], [], { paused: true }).payment.state, 'paused');
  assert.doesNotMatch(JSON.stringify(value), /must-not-leak|notes|snapshot/);
});

test('legacy recognition stays narrow and never revives stopped, expired or unrelated records', () => {
  for (const patch of [
    { notes: null }, { notes: '{invalid' }, { tenant_id: 'other' },
    { membership_source: 'organisation' }, { term_end_date: '2026-09-17' },
    { term_end_date: '2026-02-30' }, { status: 'cancelled' }, { status: 'paused' },
    { status: 'expired' }, { payment_status: 'unpaid' }, { billing_period: 'monthly' },
    { billing_agreement_id: 'agreement' }, { config_id: 'config' },
    { final_cost: 10, total_with_vat: null },
  ]) {
    const value = summary([legacyTerm(patch)]);
    assert.notEqual(value.membership.state, 'active', JSON.stringify(patch));
    assert.notEqual(value.payment.state, 'paid', JSON.stringify(patch));
    assert.equal(value.membership.expiryDate, undefined);
  }
});

test('API selects server-only legacy provenance but returns only display evidence', async () => {
  const owner = { ...member, tenant_id: legacyTenant };
  const h = harness({
    session: owner, context: { tenantId: legacyTenant },
    rows: { member: [owner], member_membership_history: [legacyTerm()] },
  });
  const response = await h.request();
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.membership.state, 'active');
  assert.equal(response.payload.membership.expiryDate, '2026-10-16');
  assert.equal(response.payload.payment.state, 'paid');
  assert.equal(response.payload.payment.method, 'upfront');
  assert.doesNotMatch(JSON.stringify(response.payload), /must-not-leak|notes|snapshot|legacy/);
  const otherOwner = await harness({
    session: owner, context: { tenantId: legacyTenant },
    rows: { member: [owner], member_membership_history: [legacyTerm({ member_id: 'other' })] },
  }).request();
  assert.equal(otherOwner.payload.membership.state, 'none');
});

test('existing migrated mandate is active while upcoming term remains unpaid and pending', () => {
  const history = term({ status: 'pending_payment_setup', payment_status: 'unpaid',
    term_start_date: '2026-10-01', payment_method: 'direct_debit', billing_period: 'monthly_direct_debit' });
  const plan = { provider: 'gocardless', status: 'mandate_pending', migratedMandateStatus: 'active',
    membership_billing_agreements: { metadata: { dd: {
      billing_request_mode: 'migration_existing_mandate', activation_rule: 'first_payment',
    } } } };
  const value = summary([history], [], { plan });
  assert.equal(value.membership.state, 'pending');
  assert.equal(value.membership.memberSince, null);
  assert.equal(value.payment.state, 'first_payment_pending');
  assert.equal(value.payment.nextPayment, null, 'a cutover is not a provider-scheduled charge');
  assert.equal(value.payment.mandateStatus, 'active');
  assert.equal(value.payment.collectionStatus, 'unscheduled');
  assert.equal(history.payment_status, 'unpaid');
  assert.equal(summary([history], [], { plan: { ...plan, collection_stopped_at: today } }).payment.state, 'paused');
  assert.equal(summary([history], [], { plan: { ...plan, migratedMandateStatus: 'cancelled' } }).payment.state, 'pending');
});

function dbFixture({ rows = {}, errors = {}, unfiltered = false } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      const call = { table, filters: [], offset: 0, end: Infinity };
      calls.push(call);
      const result = () => {
        let data = rows[table] || [];
        if (!unfiltered) data = data.filter(row => call.filters.every(([key, value, operator]) =>
          operator === 'in' ? value.includes(row[key]) : row[key] === value));
        data = data.slice(call.offset, call.end + 1);
        // Real PostgREST returns only selected columns. Do not let fixture-only
        // fields conceal an incomplete production query projection.
        if (call.columns && call.columns !== '*') data = data.map(row => Object.fromEntries(call.columns.split(',')
          .map(column => column.trim()).map(column => [column, row[column]])));
        return { data, error: errors[table] || null };
      };
      const chain = {
        select(columns) { call.columns = columns; return chain; },
        eq(key, value) { call.filters.push([key, value]); return chain; },
        in(key, values) { call.filters.push([key, values, 'in']); return chain; },
        is(key, value) { call.filters.push([key, value]); return chain; },
        or() { return chain; }, // Effective-date selection is covered by the canonical price resolver suite.
        order() { return chain; },
        range(offset, end) { call.offset = offset; call.end = end; return chain; },
        limit(size) { call.end = size - 1; return chain; },
        maybeSingle() { const value = result(); return Promise.resolve({ ...value, data: value.data[0] || null }); },
        then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); },
      };
      return chain;
    },
  };
}

test('portal loads reviewed historical instalment policy and offers within-grace renewal', async () => {
  const history = {
    id: 'reviewed-history', member_id: 'member-a', tenant_id: 'tenant-a',
    status: 'expired', payment_status: 'paid', payment_method: 'direct_debit',
    billing_period: 'annual', term_start_date: '2025-10-01', term_end_date: '2026-09-30',
    total_with_vat: 156.48, currency: 'GBP',
    renewal_policy_snapshot: {
      id: 'retired-schedule', tenant_id: 'tenant-a', structure_scope_type: 'member',
      billing_period: 'annual', start_mode: 'immediate', renewal_open_days: 90, renewal_grace_days: 90,
      historical_settlement_renewal: {
        version: 1, history_id: 'reviewed-history', member_id: 'member-a', tenant_id: 'tenant-a',
        approved_at: '2026-11-02', provider_verified_at: '2026-11-02',
        mandate_id: 'cancelled-historical-mandate', mandate_status: 'cancelled',
        start: '2025-10-01', end: '2026-09-30', cash_minor: 9128, credit_minor: 6520, currency: 'GBP',
      },
    },
  };
  const before = structuredClone(history);
  for (const verified of [true, false]) {
    const row = structuredClone(history);
    if (!verified) delete row.renewal_policy_snapshot;
    const h = harness({ currentDay: '2026-11-03', rows: { member_membership_history: [row] } });
    const response = await h.request();
    assert.equal(response.statusCode, 200);
    assert.equal(response.payload.renewal.eligible, verified);
    if (verified) {
      assert.equal(response.payload.membership.grace.graceEndDate, '2026-12-29');
      assert.equal(response.payload.payment.state, 'paid');
      assert.equal(response.payload.membership.expiryDate, '2026-09-30');
      assert.ok(h.db.calls.find(call => call.table === 'member_membership_history')
        .columns.split(',').map(value => value.trim()).includes('renewal_policy_snapshot'));
      assert.equal(JSON.stringify(response.payload).includes('cancelled-historical-mandate'), false);
    } else {
      assert.equal(response.payload.payment.state, 'unavailable');
    }
  }
  assert.deepEqual(history, before);
});

function harness({ session = member, context = { tenantId: 'tenant-a' }, admin = false,
  permission = true, rows = {}, errors, unfiltered, currentDay = today, extra = {} } = {}) {
  const db = dbFixture({ rows: { member: [member], ...rows }, errors, unfiltered });
  const gates = [];
  const handler = createCanvasSummaryHandler({
    ...extra,
    db, now: () => new Date(`${currentDay}T12:00:00Z`),
    getSessionMember: async () => session,
    getTenantContext: async () => context,
    hasAdminAccess: async (value) => { gates.push(['admin', value]); return admin; },
    hasFeatureAccess: async (...args) => { gates.push(['feature', ...args]); return permission; },
  });
  async function request(patch = {}) {
    const res = {
      statusCode: 200, headers: {}, payload: null,
      setHeader(key, value) { this.headers[key] = value; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.payload = payload; return payload; },
    };
    await handler({ method: 'GET', query: {}, ...patch }, res);
    return res;
  }
  return { db, gates, request };
}

test('self-scoped endpoint exposes only eligibility for assigned upfront renewal window', async () => {
  const row = term({ term_key: null, billing_period: 'annual', payment_method: 'card',
    payment_status: 'paid', config_id: 'config', term_end_date: '2026-09-20' });
  const config = { id: 'config', tenant_id: member.tenant_id, structure_scope_type: 'member',
    renewal_open_days: 2, renewal_grace_days: 4 };
  for (const [configs, expected] of [[[config], true], [[], false]]) {
    const h = harness({ rows: { member_membership_history: [row], membership_tier_config: configs } });
    const result = await h.request();
    assert.equal(result.statusCode, 200);
    assert.equal(result.payload.renewal.eligible, expected);
  }
});

test('retired renewal checkout preserves paid legacy grace dates and renewal CTA', async () => {
  const owner = { ...member, tenant_id: legacyTenant };
  const paid = legacyTerm({ term_end_date: '2026-10-09' });
  const config = { id: 'legacy-config', tenant_id: legacyTenant, structure_scope_type: 'member',
    renewal_open_days: 30, renewal_grace_days: 90 };
  for (const retirement of [
    { status: 'expired_checkout' },
    { status: 'pending', cancelled_for_switch_at: '2026-10-15T15:06:24Z' },
  ]) {
    const checkout = { ...paid, id: 'retired', payment_status: 'unpaid',
      payment_method: 'card_monthly', billing_period: 'monthly_card',
      term_start_date: '2026-10-10', term_end_date: '2027-10-09',
      membership_renewal_date: '2027-10-10', billing_agreement_id: 'retired-agreement', ...retirement };
    const history = [paid, checkout];
    const before = structuredClone(history);
    const h = harness({ session: owner, context: { tenantId: legacyTenant }, currentDay: '2026-10-15',
      rows: { member: [owner], member_membership_history: history, membership_tier_config: [config],
        membership_billing_agreements: [{ id: 'retired-agreement', tenant_id: legacyTenant,
          member_id: owner.id, status: 'cancelled' }] } });
    const result = await h.request();
    assert.equal(result.statusCode, 200);
    assert.equal(result.payload.renewal.eligible, true);
    assert.equal(result.payload.payment.state, 'paid');
    assert.equal(result.payload.membership.expiryDate, '2026-10-09');
    assert.equal(result.payload.membership.grace.graceEndDate, '2027-01-07');
    assert.deepEqual(history, before, 'historical audit records are not mutated');
    assert.ok(h.db.calls.some(call => call.columns?.includes('cancelled_for_switch_at')));
    assert.equal(selectCanvasCommitment([checkout], [], '2026-10-15'), null);
  }
});

test('legacy assignment uses unique canonical report matching and fails closed for ambiguity', async () => {
  const owner = { ...member, tenant_id: legacyTenant };
  const config = { id: 'legacy-config', tenant_id: legacyTenant, structure_scope_type: 'member',
    renewal_open_days: 40, renewal_grace_days: 5 };
  for (const [configs, expected] of [[[config], true], [[config, { ...config, id: 'duplicate' }], false], [[], false]]) {
    const h = harness({ session: owner, context: { tenantId: legacyTenant },
      rows: { member: [owner], member_membership_history: [legacyTerm()], membership_tier_config: configs } });
    const result = await h.request();
    assert.equal(result.statusCode, 200);
    assert.equal(result.payload.renewal.eligible, expected);
  }
});

test('legacy endpoint permits after-expiry grace without reviving current entitlement', async () => {
  const owner = { ...member, tenant_id: legacyTenant };
  const config = { id: 'legacy-config', tenant_id: legacyTenant, structure_scope_type: 'member',
    renewal_open_days: 10, renewal_grace_days: 5 };
  for (const [currentDay, expected] of [['2026-10-17', true], ['2026-10-21', true], ['2026-10-22', false]]) {
    const h = harness({ session: owner, context: { tenantId: legacyTenant }, currentDay,
      rows: { member: [owner], member_membership_history: [legacyTerm()], membership_tier_config: [config] } });
    const result = await h.request();
    assert.equal(result.statusCode, 200);
    assert.equal(result.payload.renewal.eligible, expected, currentDay);
    assert.equal(!!result.payload.membership.grace, expected);
    if (expected) {
      assert.equal(result.payload.payment.state, 'paid');
      assert.equal(result.payload.membership.membershipYear, '2025/2026');
      assert.equal(result.payload.membership.expiryDate, '2026-10-16');
      assert.equal(result.payload.membership.grace.graceEndDate, '2026-10-21');
      assert.equal(result.payload.membership.grace.policySource, 'display_only_renewal_boundary');
    }
    assert.notEqual(result.payload.membership.state, 'active');
    assert.equal(result.payload.membership.memberSince, null);
    assert.equal(result.payload.membership.renewalDate, null);
  }
});

test('renewal hides recurring reservations and explicitly reports unavailable read evidence', async () => {
  const row = term({ term_key: null, billing_period: 'annual', payment_method: 'card',
    payment_status: 'paid', config_id: 'config', term_end_date: '2026-09-20' });
  const config = { id: 'config', tenant_id: member.tenant_id, structure_scope_type: 'member',
    renewal_open_days: 2, renewal_grace_days: 4 };
  const rows = { member_membership_history: [row], membership_tier_config: [config] };
  const recurring = harness({ rows: { ...rows, membership_billing_agreements: [
    { tenant_id: member.tenant_id, member_id: member.id, status: 'active' },
  ] } });
  assert.deepEqual((await recurring.request()).payload.renewal, { eligible: false });
  const unavailable = harness({ rows, errors: { membership_tier_config: { code: 'XX000' } } });
  const result = await unavailable.request();
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.payload.renewal, { eligible: false, reason: 'eligibility_evidence_unavailable' });
});

function dynamicRows() {
  const config = { id: 'config', tenant_id: member.tenant_id, name: 'October member structure',
    structure_scope_type: 'member', pricing_model: 'flat', start_mode: 'immediate',
    dd_enabled: true, dd_monthly_amount: 13, currency: 'GBP' };
  return {
    member_membership_history: [term({ billing_agreement_id: 'agreement', payment_method: 'direct_debit',
      billing_period: 'monthly_direct_debit' })],
    membership_billing_agreements: [{
      id: 'agreement', tenant_id: member.tenant_id, member_id: member.id,
      term_key: '2026-term', provider: 'gocardless', environment: 'live', status: 'first_payment_pending',
      gocardless_mandate_id: 'mandate', metadata: { dd: {
        billing_request_mode: 'migration_existing_mandate', activation_rule: 'first_payment',
        collection_policy: { version: 1, pricing_policy: 'dynamic', end_policy: 'stop' },
        invoicing_mode: 'per_instalment', currency: 'GBP',
        commitment: { term_key: '2026-term', commitment_snapshot: { config } },
      } },
    }],
    membership_payment_plans: [{
      id: 'plan', tenant_id: member.tenant_id, member_id: member.id, billing_agreement_id: 'agreement',
      provider: 'gocardless', environment: 'live', status: 'first_payment_pending',
      gocardless_mandate_id: 'mandate', interval_unit: 'monthly', amount_minor: 9999, currency: 'GBP',
      dynamic_next_collection_date: '2026-10-01', metadata: { collection_mode: 'dynamic' },
    }],
    gocardless_mandates: [{ tenant_id: member.tenant_id, gocardless_mandate_id: 'mandate', environment: 'live', status: 'active' }],
    membership_tier_config: [config],
  };
}

function pendingSignupRows() {
  return {
    member_membership_history: [term({
      status: 'pending_payment_setup', payment_status: 'unpaid',
      payment_method: 'direct_debit', billing_period: 'monthly_direct_debit',
      billing_agreement_id: 'agreement',
    })],
    membership_billing_agreements: [{
      id: 'agreement', tenant_id: member.tenant_id, member_id: member.id,
      organization_id: null, provider: 'gocardless', status: 'mandate_pending',
      environment: 'live', term_key: '2026-term', term_start_date: '2026-01-01',
      gocardless_billing_request_id: 'BRQ', gocardless_mandate_id: 'MD',
      metadata: { dd: { monthly_amount_minor: 1300, monthly_amount: 13, currency: 'GBP',
        collection_policy: { version: 1, end_policy: 'continue', pricing_policy: 'dynamic' } } },
    }],
    gocardless_mandates: [{
      tenant_id: member.tenant_id, gocardless_mandate_id: 'MD',
      environment: 'live', status: 'created',
    }],
    payment_webhook_events: [{
      tenant_id: member.tenant_id, provider: 'gocardless', resource_type: 'billing_requests',
      action: 'fulfilled', resource_id: 'BRQ', processing_status: 'processed',
      processing_error: null, event_id: 'EV',
      payload: { id: 'EV', resource_type: 'billing_requests', action: 'fulfilled',
        links: { billing_request: 'BRQ', mandate_request_mandate: 'MD' } },
    }],
  };
}

test('self-only summary hides only evidenced rolling monthly DD management boundaries', async () => {
  for (const [policy, expected] of [
    [{ version: 1, end_policy: 'continue', pricing_policy: 'dynamic' }, true],
    [{ version: 1, end_policy: 'stop', pricing_policy: 'dynamic' }, false],
    [{ version: 1, end_policy: 'continue', pricing_policy: 'fixed' }, false],
    [{ version: 1, end_policy: 'stop', pricing_policy: 'fixed' }, false],
    [null, false], [{ version: 2, end_policy: 'continue', pricing_policy: 'dynamic' }, false],
  ]) {
    const rows = pendingSignupRows();
    rows.member_membership_history[0].term_end_date = '2026-12-31';
    rows.membership_billing_agreements[0].metadata.dd.collection_policy = policy;
    const before = structuredClone(rows);
    const response = await harness({ rows }).request();
    assert.equal(response.statusCode, 200);
    assert.equal(response.payload.payment.hideTermEndDate === true, expected);
    assert.equal(response.payload.membership.expiryDate, '2026-12-31');
    assert.deepEqual(rows, before);
  }
  for (const change of [
    r => { r.member_membership_history[0].payment_method = 'card'; },
    r => { r.member_membership_history[0].billing_period = 'annual'; },
    r => { r.membership_billing_agreements[0].term_key = 'other-term'; },
    r => { r.membership_billing_agreements[0].provider = 'stripe'; },
    r => { r.membership_billing_agreements[0].metadata.dd = { auto_renew: true }; },
    r => { r.member_membership_history[0].commitment_snapshot = {
      collection_policy: { version: 1, end_policy: 'stop', pricing_policy: 'fixed' } }; },
  ]) {
    const rows = pendingSignupRows();
    change(rows);
    const response = await harness({ rows }).request();
    assert.equal(response.statusCode, 200);
    assert.notEqual(response.payload.payment.hideTermEndDate, true);
  }
  const rows = dynamicRows();
  rows.membership_billing_agreements[0].metadata.dd.collection_policy.end_policy = 'continue';
  assert.equal((await harness({ rows }).request()).payload.payment.hideTermEndDate, true,
    'dynamic collection adapter preserves the presentation flag');
});

test('completed new signup without a plan exposes historical monthly quote but no charge or date', async () => {
  for (const start of ['2026-01-01', '2026-10-01']) {
    const rows = pendingSignupRows();
    rows.member_membership_history[0].term_start_date = start;
    rows.member_membership_history[0].membership_renewal_date = start === '2026-10-01' ? '2027-10-01' : '2027-01-01';
    rows.membership_billing_agreements[0].term_start_date = start;
    const h = harness({ rows });
    const response = await h.request();
    assert.equal(response.statusCode, 200);
    assert.equal(response.payload.membership.state, 'pending');
    assert.equal(response.payload.payment.state, 'bank_setup_pending');
    assert.equal(response.payload.payment.method, 'monthly_direct_debit');
    assert.deepEqual(response.payload.payment.expectedMonthlyPrice, { amount: 13, currency: 'GBP', variable: true });
    assert.equal(response.payload.payment.amount, null);
    assert.equal(response.payload.payment.nextPayment, null);
    assert.equal(response.payload.payment.nextCollection, null);
    assert.equal(response.payload.payment.collectionStatus, 'unavailable');
    assert.deepEqual(response.payload.renewal, { eligible: false });
    assert.ok(!h.db.calls.some(call => call.table === 'gocardless_payments'));
    assert.ok(h.db.calls.every(call => call.filters.some(([key]) => key === 'tenant_id')));
  }
});

test('unfinished, unreadable and ambiguous pending setup evidence never claims bank setup', async () => {
  const changes = [
    r => { r.payment_webhook_events = []; },
    r => { r.payment_webhook_events[0].processing_status = 'pending'; },
    r => { r.payment_webhook_events[0].processing_error = 'failure'; },
    r => { r.payment_webhook_events[0].payload.links.mandate_request_mandate = 'other'; },
    r => { r.payment_webhook_events.push({ ...r.payment_webhook_events[0], event_id: 'another' }); },
    r => { r.gocardless_mandates = []; },
    r => { r.gocardless_mandates[0].status = 'active'; },
    r => { r.membership_billing_agreements[0].status = 'payment_setup_required'; },
  ];
  for (const change of changes) {
    const rows = pendingSignupRows();
    change(rows);
    const payment = (await harness({ rows }).request()).payload.payment;
    assert.equal(payment.state, 'unavailable');
    assert.equal(payment.expectedMonthlyPrice, undefined);
    assert.equal(payment.amount, null);
  }
  for (const table of ['payment_webhook_events', 'gocardless_mandates']) {
    const payment = (await harness({ rows: pendingSignupRows(), errors: { [table]: { code: 'XX000' } } }).request()).payload.payment;
    assert.equal(payment.state, 'unavailable');
    assert.equal(payment.expectedMonthlyPrice, undefined);
  }
});

test('completed authorisation without a usable signup price remains pending bank activation, not repeat setup', async () => {
  for (const change of [
    r => { delete r.membership_billing_agreements[0].metadata.dd.monthly_amount_minor; },
    r => { r.membership_billing_agreements[0].metadata.dd.monthly_amount_minor = 1200; },
    r => { r.membership_billing_agreements[0].metadata.dd.collection_policy = null; },
  ]) {
    const rows = pendingSignupRows();
    change(rows);
    const response = await harness({ rows }).request();
    assert.equal(response.statusCode, 200);
    const payment = response.payload.payment;
    assert.equal(payment.state, 'bank_setup_pending');
    assert.equal(payment.method, 'monthly_direct_debit');
    assert.equal(payment.expectedMonthlyPrice, null);
    assert.equal(payment.amount, null);
    assert.equal(payment.nextPayment, null);
    assert.equal(payment.nextCollection, null);
    assert.deepEqual(response.payload.renewal, { eligible: false });
  }
});

test('scope, term, environment and lifecycle mismatches fail closed', async () => {
  for (const change of [
    r => { r.membership_billing_agreements[0].tenant_id = 'other'; },
    r => { r.membership_billing_agreements[0].member_id = 'other'; },
    r => { r.membership_billing_agreements[0].organization_id = 'org-a'; },
    r => { r.membership_billing_agreements[0].term_key = 'other'; },
    r => { r.membership_billing_agreements[0].term_start_date = '2026-02-01'; },
    r => { r.membership_billing_agreements[0].environment = 'sandbox'; },
    r => { r.gocardless_mandates[0].environment = 'sandbox'; },
    r => { r.member_membership_history[0].status = 'failed'; },
    r => { r.member_membership_history[0].status = 'paused'; },
    r => { r.member_membership_history[0].term_start_date = '2025-01-01'; r.member_membership_history[0].membership_renewal_date = '2026-01-01'; r.membership_billing_agreements[0].term_start_date = '2025-01-01'; },
    r => { r.membership_billing_agreements[0].metadata.dd.billing_request_mode = 'migration_existing_mandate'; },
    r => { r.membership_billing_agreements[0].metadata.dd.migration_invite_id = 'migration'; },
  ]) {
    const rows = pendingSignupRows();
    change(rows);
    const response = await harness({ rows }).request();
    assert.ok([200, 500].includes(response.statusCode));
    if (response.statusCode === 200) {
      assert.notEqual(response.payload.payment.state, 'bank_setup_pending');
      assert.equal(response.payload.payment.expectedMonthlyPrice, undefined);
    }
  }
  const rows = pendingSignupRows();
  rows.member = [{ ...member, membership_paused: true }];
  assert.notEqual((await harness({ rows }).request()).payload.payment.state, 'bank_setup_pending');
});

test('a later matching plan retains collection precedence, even when its price differs from signup', async () => {
  const rows = pendingSignupRows();
  rows.membership_payment_plans = [{
    id: 'plan', tenant_id: member.tenant_id, member_id: member.id, organization_id: null,
    billing_agreement_id: 'agreement', provider: 'gocardless', environment: 'live',
    status: 'active', interval_unit: 'monthly', amount_minor: 1700, currency: 'GBP',
    next_charge_date: '2026-10-01',
  }];
  rows.membership_billing_agreements[0].metadata.dd.collection_policy.pricing_policy = 'fixed';
  const payment = (await harness({ rows }).request()).payload.payment;
  assert.equal(payment.state, 'active');
  assert.equal(payment.amount, 17);
  assert.equal(payment.nextPayment, '2026-10-01');
  assert.equal(payment.expectedMonthlyPrice, undefined);
  // A completed setup elsewhere cannot suppress a genuine unrelated upfront renewal.
  const upfront = term({ status: 'active', payment_status: 'paid', term_key: null,
    payment_method: 'card', billing_period: 'annual', config_id: 'config',
    term_end_date: '2026-09-20', billing_agreement_id: null });
  const config = { id: 'config', tenant_id: member.tenant_id,
    structure_scope_type: 'member', renewal_open_days: 2, renewal_grace_days: 4 };
  const renewal = (await harness({ rows: {
    member_membership_history: [upfront], membership_tier_config: [config],
  } }).request()).payload;
  assert.equal(renewal.renewal.eligible, true);
});

test('dynamic DD API uses projected canonical price, not stale fixed amount or first-payment copy for current members', async () => {
  const h = harness({ rows: dynamicRows() });
  const result = await h.request();
  assert.equal(result.statusCode, 200);
  const p = result.payload.payment;
  assert.equal(result.payload.membership.state, 'active');
  assert.equal(p.state, 'current_direct_debit');
  assert.equal(p.amount, 13);
  assert.equal(p.nextPayment, '2026-10-01');
  assert.equal(p.collectionStatus, 'planned');
  assert.equal(p.collectionBasis, 'projected');
  assert.match(p.collectionNotice, /not yet bank scheduled/);
  assert.equal(p.collectionStructure, 'October member structure');
  assert.equal(p.confirmedPayment, null);
  assert.doesNotMatch(JSON.stringify(result.payload), /commitment_snapshot|agreement|mandate"|metadata/);
  for (const call of h.db.calls) {
    assert.ok(call.filters.some(([key]) => key === 'tenant_id'), call.table);
    if (['member_membership_history', 'organisation_membership_history'].includes(call.table)) {
      assert.ok(call.filters.some(([key]) => ['member_id', 'organization_id'].includes(key)));
    }
  }
});

test('dynamic DD stops, holds, pricing review and mismatched scope remain explicit', async () => {
  for (const [change, expected] of [
    [r => { r.member = [{ ...member, membership_paused: true }]; }, 'paused'],
    [r => { r.membership_payment_plans[0].collection_stopped_at = today; }, 'paused'],
    [r => { r.membership_payment_plans[0].metadata.bnms_release_required = true; }, 'paused'],
    [r => { r.membership_payment_plans[0].status = 'cancelled'; }, 'paused'],
    [r => { r.membership_payment_plans[0].status = 'expired'; }, 'expired'],
    [r => { r.gocardless_mandates[0].status = 'cancelled'; }, 'paused'],
    [r => { r.gocardless_mandates[0].status = 'expired'; }, 'expired'],
    [r => { r.membership_tier_config.push({ ...r.membership_tier_config[0], id: 'overlap' }); }, 'review'],
    [r => { r.membership_tier_config = []; }, 'review'],
    [r => { r.membership_payment_plans[0].dynamic_next_collection_date = '2026-09-01'; }, 'review'],
    [r => { r.membership_payment_plans[0].dynamic_next_collection_date = '2026-02-30'; }, 'review'],
    [r => { r.membership_billing_agreements[0].environment = 'sandbox'; }, 'review'],
    [r => { r.membership_billing_agreements[0].gocardless_mandate_id = 'foreign'; }, 'review'],
  ]) {
    const rows = dynamicRows(); change(rows);
    const result = await harness({ rows }).request();
    assert.equal(result.statusCode, 200);
    const p = result.payload.payment;
    assert.equal(p.nextPayment, null);
    if (expected === 'review') {
      assert.equal(p.amount, null);
      assert.match(p.collectionNotice, /Review required/);
    } else assert.equal(p.state, expected);
    assert.equal(p.confirmedPayment, null);
  }
});

test('submitted dynamic payment uses matching provider amount and immutable structure, not repricing', async () => {
  const rows = dynamicRows();
  rows.gocardless_payments = [{
    id: 'payment', tenant_id: member.tenant_id, plan_id: 'plan', environment: 'live',
    gocardless_payment_id: 'provider-payment', gocardless_mandate_id: 'mandate',
    status: 'submitted', charge_date: '2026-10-03', amount_minor: 1100, currency: 'GBP',
  }];
  rows.gocardless_collection_reservations = [{
    id: 'reservation', tenant_id: member.tenant_id, plan_id: 'plan', billing_agreement_id: 'agreement',
    gocardless_payment_id: 'provider-payment', price_snapshot: { config: { name: 'Submitted original structure' } },
  }];
  const response = await harness({ rows }).request();
  const p = response.payload.payment;
  assert.equal(p.amount, 11);
  assert.equal(p.nextPayment, '2026-10-03');
  assert.equal(p.collectionStatus, 'confirmed');
  assert.equal(p.collectionStructure, 'Submitted original structure');
  assert.equal(p.confirmedPayment, null, 'scheduled collection is not settlement');
  rows.gocardless_payments.push({ ...rows.gocardless_payments[0], id: 'ambiguous', gocardless_payment_id: 'another' });
  const ambiguous = (await harness({ rows }).request()).payload.payment;
  assert.equal(ambiguous.amount, null);
  assert.equal(ambiguous.nextPayment, null);
  assert.match(ambiguous.collectionNotice, /multiple next collections/);
});

test('foreign provider evidence cannot become this member collection and new joiners remain pending', async () => {
  for (const patch of [{ tenant_id: 'foreign' }, { plan_id: 'foreign' }, { environment: 'sandbox' }, { gocardless_mandate_id: 'foreign' }]) {
    const rows = dynamicRows();
    rows.gocardless_payments = [{ id: 'payment', tenant_id: member.tenant_id, plan_id: 'plan', environment: 'live',
      gocardless_payment_id: 'provider-payment', gocardless_mandate_id: 'mandate', status: 'submitted',
      charge_date: '2026-10-03', amount_minor: 99900, currency: 'GBP', ...patch }];
    const p = (await harness({ rows }).request()).payload.payment;
    assert.equal(p.amount, 13);
    assert.equal(p.collectionBasis, 'projected');
  }
  const rows = dynamicRows();
  rows.member_membership_history[0].status = 'pending_payment_setup';
  assert.equal((await harness({ rows }).request()).payload.payment.state, 'first_payment_pending');
  const leaky = await harness({ rows, unfiltered: true }).request();
  assert.equal(leaky.statusCode, 200);
  rows.gocardless_payments = [{ tenant_id: 'foreign', plan_id: 'plan' }];
  assert.equal((await harness({ rows, unfiltered: true }).request()).statusCode, 500);
});

test('current personal term wins over current organisation and future personal terms', () => {
  const result = summary([
    term({ id: 'future', term_start_date: '2027-01-01', membership_renewal_date: '2028-01-01', tier_label: 'Future' }),
    term(),
  ], [orgTerm()]);
  assert.equal(result.membership.membershipType, 'Professional');
  assert.equal(result.membership.state, 'active');
  assert.equal(result.payment.method, 'card');
});

test('current organisation wins over past or future personal; billing remains unavailable', () => {
  const result = summary([
    term({ term_start_date: '2027-01-01', membership_renewal_date: '2028-01-01' }),
    term({ term_start_date: '2020-01-01', membership_renewal_date: '2021-01-01' }),
  ], [orgTerm(), orgTerm({ id: 'older-org', term_start_date: '2024-01-01', membership_renewal_date: '2025-01-01' })]);
  assert.deepEqual(result, {
    membership: {
      source: 'organisation',
      state: 'active', memberSince: null, membershipType: 'Organisation',
      renewalDate: '2027-01-01', paymentHistoryFrom: null,
    },
    payment: {
      state: 'unavailable', method: 'unavailable', nextPayment: null,
      amount: null, currency: null, collectionStatus: 'unavailable',
      plannedPayment: null, confirmedPayment: null, nextCollection: null, mandateStatus: null,
    },
  });
  assert.equal(summary([term({ status: 'expired' })], [orgTerm()]).membership.membershipType, 'Organisation');
});

test('member since is unavailable without a real persisted original-commencement source', () => {
  const result = summary([
    term(),
    term({ term_start_date: '2023-01-01', membership_renewal_date: null }),
    term({ term_start_date: '2022-02-30', membership_renewal_date: '2023-01-01' }),
    term({ term_start_date: '2001-01-01', membership_renewal_date: '2000-01-01' }),
  ], [orgTerm({ term_start_date: '2000-01-01' })]);
  assert.equal(result.membership.memberSince, null);
  assert.equal(summary([term(), { id: 'retained', term_start_date: '2005-01-01' }]).membership.memberSince, null);
});

test('date validation rejects rollover dates, arbitrary strings and non-strings', () => {
  for (const value of ['2026-02-30', '2026-13-01', '2026-01-01Tbroken', 'yesterday', '', 123, null]) assert.equal(canvasDate(value), null);
  assert.equal(canvasDate('2024-02-29'), '2024-02-29');
});

test('future-only is pending without inventing a commencement; past-only is expired', () => {
  const future = summary([term({ term_start_date: '2027-01-01', membership_renewal_date: '2028-01-01' })]);
  assert.equal(future.membership.state, 'pending');
  assert.equal(future.membership.memberSince, null);
  assert.equal(summary([term({ membership_renewal_date: today })]).membership.state, 'expired');
});

test('explicit end date is inclusive, missing or inverted dates never become active', () => {
  assert.equal(summary([term({ membership_renewal_date: null, term_end_date: today })]).membership.state, 'active');
  assert.equal(summary([term({ term_start_date: null })]).membership.state, 'unavailable');
  assert.equal(summary([term({ membership_renewal_date: '2025-01-01' })]).membership.state, 'unavailable');
});

test('legacy dated terms without rolling key, renewal or snapshot retain current/past lifecycle', () => {
  const legacy = term({ term_key: null, membership_renewal_date: null, term_end_date: '2026-12-31' });
  assert.equal(summary([legacy]).membership.state, 'active');
  assert.equal(summary([legacy]).membership.memberSince, null);
  assert.equal(summary([{ ...legacy, term_end_date: '2026-08-31' }]).membership.state, 'expired');
  assert.equal(summary([{ ...legacy, term_start_date: '2027-01-01', term_end_date: '2027-12-31' }]).membership.state, 'pending');
  assert.equal(summary([{ ...legacy, term_end_date: '2025-12-31' }]).membership.state, 'unavailable');
});

test('partial payment does not imply pending membership; pause does not expose login state', () => {
  assert.equal(summary([term({ status: 'partial' })]).membership.state, 'active');
  assert.equal(summary([term()], [], { paused: true }).membership.state, 'paused');
  assert.equal(summary([term({ status: 'pending_payment_setup' })]).membership.state, 'pending');
  assert.equal(summary([term({ login_enabled: false })]).membership.state, 'active');
});

test('explicit failed/manual-pending history is not active; billing grace never grants or revokes membership', () => {
  assert.equal(summary([term({ status: 'failed' })]).membership.state, 'failed');
  assert.equal(summary([term({ status: 'activation_failed' })]).membership.state, 'failed');
  assert.equal(summary([term({ status: 'pending_activation' })]).membership.state, 'pending');
  for (const status of [null, 'unknown', 'payment_grace_period', 'payment_overdue']) {
    assert.equal(summary([term({ status })]).membership.state, 'unavailable', String(status));
  }
  for (const status of ['payment_grace_period', 'payment_overdue']) {
    const result = summary([term()], [], { plan: { status } });
    assert.equal(result.membership.state, 'active', 'only the retained membership access status controls membership');
    assert.equal(result.payment.state, 'failed');
  }
});

test('only confirmed upfront settlement reports paid, never recurring setup success', () => {
  for (const payment_status of ['paid', 'partial', 'unpaid']) {
    for (const payment_method of ['stripe', 'invoice', 'bank_transfer', 'manual', 'upfront']) {
      const result = summary([term({ status: 'paid', payment_status, payment_method, billing_period: 'annual' })]);
      assert.equal(result.membership.state, 'active');
      assert.equal(result.payment.state, payment_status === 'paid' ? 'paid' : 'unavailable');
      assert.equal(result.payment.nextPayment, null);
      if (['manual', 'upfront'].includes(payment_method)) assert.equal(result.payment.method, 'upfront');
    }
  }
});

test('paid annual card term without a recurring plan retains settlement and separate renewal date', async () => {
  const h = harness({ rows: { member_membership_history: [term({
    term_key: 'rolling:2026-09-18', membership_year: 'rolling:2026-09-18',
    term_start_date: today, term_end_date: '2027-09-17', membership_renewal_date: '2027-09-18',
    tier_label: 'Flat Rate', billing_period: 'annual', billing_agreement_id: null,
    payment_method: 'stripe', payment_status: 'paid',
    commitment_snapshot: { payment_frequency: 'upfront', billing_period: 'annual', payment_method: 'stripe' },
  })] } });
  const response = await h.request();
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.membership.state, 'active');
  assert.equal(response.payload.membership.renewalDate, '2027-09-18');
  assert.deepEqual(response.payload.payment, {
    state: 'paid', method: 'card', nextPayment: null, amount: null, currency: null,
    collectionStatus: 'unavailable', plannedPayment: null, confirmedPayment: null,
    nextCollection: null, mandateStatus: null,
  });
  assert.ok(!h.db.calls.some(call => call.table === 'membership_payment_plans'));
});

test('unconfirmed, monthly, expired or unlinked recurring records cannot become paid-upfront success', () => {
  const paid = { billing_period: 'annual', payment_status: 'paid' };
  for (const patch of [
    { payment_status: null }, { payment_status: 'partial' }, { payment_status: 'unpaid' },
    { billing_period: 'monthly' }, { payment_method: 'direct_debit' },
    { billing_agreement_id: 'unmatched-agreement' },
    { commitment_snapshot: { payment_frequency: 'monthly' } },
    { commitment_snapshot: { billing_period: 'monthly', payment_frequency: 'upfront' } },
    { membership_renewal_date: '2026-01-02' },
  ]) {
    assert.equal(summary([term({ ...paid, ...patch })]).payment.state, 'unavailable', JSON.stringify(patch));
  }
  const withPlan = summary([term(paid)], [], {
    plan: { status: 'active', provider: 'stripe', interval_unit: 'monthly', next_charge_date: '2026-10-01' },
  });
  assert.equal(withPlan.payment.state, 'active');
  assert.equal(withPlan.payment.nextPayment, '2026-10-01');
  assert.deepEqual(withPlan.payment.plannedPayment, {
    date: '2026-10-01', amount: null, currency: null,
  });
  assert.deepEqual(withPlan.payment.nextCollection, {
    date: '2026-10-01', amount: null, currency: null, status: 'planned',
  });
  assert.equal(withPlan.payment.collectionStatus, 'planned');
});

test('monthly billing without a matching plan never reports setup success', () => {
  for (const payment_method of ['card_monthly', 'monthly_direct_debit', 'stripe_monthly_card']) {
    const result = summary([term({ payment_method, payment_status: 'paid' })]);
    assert.equal(result.payment.state, 'unavailable');
    assert.notEqual(result.payment.method, 'unavailable', 'the retained method is still truthful');
  }
});

test('empty and ambiguous histories are distinct; no creation date or membership-year guessing', () => {
  assert.equal(summary([]).membership.state, 'none');
  const result = summary([{ id: 'legacy', membership_year: '2020/2021', created_at: '2020-01-01' }]);
  assert.equal(result.membership.state, 'unavailable');
  assert.equal(result.membership.memberSince, null);
});

test('persisted snapshot supplies type and date without consulting live configuration', () => {
  const result = summary([term({
    tier_label: null, term_start_date: null, membership_renewal_date: null,
    commitment_snapshot: {
      term_start_date: '2026-02-01', membership_renewal_date: '2027-02-01',
      config: { name: 'Retained tier' },
    },
  })]);
  assert.equal(result.membership.membershipType, 'Retained tier');
  assert.equal(result.membership.memberSince, null);
});

for (const [stored, expected] of [
  ['stripe', 'card'], ['card_monthly', 'monthly_card'], ['stripe_monthly_card', 'monthly_card'],
  ['direct_debit', 'direct_debit'], ['monthly_direct_debit', 'monthly_direct_debit'],
  ['invoice', 'invoice'], ['bank_transfer', 'bank_transfer'], ['unknown', 'unavailable'],
]) {
  test(`normalizes payment method ${stored}`, () => {
    const result = summary([term({ payment_method: stored })]);
    assert.equal(result.payment.method, expected);
    assert.equal(result.payment.nextPayment, null, 'renewal must never substitute for collection');
  });
}

test('effective collection uses persisted catch-up, suppresses unresolved arrears and stopped collection', () => {
  const base = { status: 'active', provider: 'gocardless', interval_unit: 'monthly', next_charge_date: '2026-10-01' };
  const get = (patch) => summary([term({ payment_method: 'direct_debit' })], [], { plan: { ...base, ...patch } }).payment;
  assert.equal(get({}).method, 'monthly_direct_debit');
  assert.equal(get({}).nextPayment, '2026-10-01');
  assert.equal(get({ membership_monthly_arrears_period: [{ settled_at: null }] }).nextPayment, null);
  assert.equal(get({ metadata: { catch_up_intent: { status: 'created', provider_charge_date: '2026-09-25' } } }).nextPayment, '2026-09-25');
  assert.equal(get({ collection_stopped_at: '2026-09-01' }).nextPayment, null);
  assert.equal(get({ collection_stopped_at: '2026-09-01' }).state, 'paused');
  assert.equal(get({ next_charge_date: '2026-09-01' }).nextPayment, null);
  assert.equal(get({ status: 'payment_overdue' }).state, 'failed');
  assert.equal(get({ status: 'mandate_pending' }).state, 'pending');
  assert.equal(get({ status: 'payment_plan_cancelled' }).nextPayment, null);
  assert.equal(get({ status: 'expired' }).nextPayment, null);
  assert.equal(get({ membership_billing_agreements: { status: 'payment_plan_cancelled' } }).nextPayment, null);
  assert.equal(get({ membership_billing_agreements: { status: 'expired' } }).state, 'expired');
});

test('authenticated response is minimal, tenant scoped and private no-store', async () => {
  const h = harness({ rows: { member_membership_history: [term()] } });
  const res = await h.request();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.payload), ['membership', 'payment', 'renewal']);
  assert.deepEqual(res.payload.renewal, { eligible: false });
  assert.deepEqual(Object.keys(res.payload.membership), [
    'source', 'state', 'memberSince', 'termStartDate', 'expiryDate', 'membershipType', 'renewalDate', 'paymentHistoryFrom',
  ]);
  assert.deepEqual(Object.keys(res.payload.payment), [
    'state', 'method', 'nextPayment', 'amount', 'currency', 'collectionStatus',
    'plannedPayment', 'confirmedPayment', 'nextCollection', 'mandateStatus',
  ]);
  assert.match(res.headers['Cache-Control'], /private, no-store/);
  assert.match(res.headers.Vary, /Cookie/);
  assert.ok(h.db.calls.every(call => call.filters.some(([key, value]) => key === 'tenant_id' && value === 'tenant-a')));
  assert.deepEqual(h.gates[1].slice(1), ['role-a', 'commerce.history', undefined]);
});

test('history query projections respect each owner schema and avoid unsupported organisation billing', async () => {
  const h = harness({ rows: { member_membership_history: [term()], organisation_membership_history: [orgTerm()] } });
  assert.equal((await h.request()).statusCode, 200);
  const personal = h.db.calls.find(call => call.table === 'member_membership_history').columns.split(',').map(s => s.trim());
  const org = h.db.calls.find(call => call.table === 'organisation_membership_history').columns.split(',').map(s => s.trim());
  assert.ok(personal.includes('member_id'));
  assert.ok(personal.includes('billing_agreement_id'));
  assert.ok(!personal.includes('organization_id'));
  assert.ok(org.includes('organization_id'));
  for (const column of ['member_id', 'billing_agreement_id', 'payment_status']) assert.ok(!org.includes(column));
  assert.ok(personal.includes('payment_status'), 'personal upfront settlement must be read, not inferred');

  // Verify migration evidence without connecting to a database. Both ledgers
  // actually have settlement columns; personal billing now needs settlement,
  // while unsupported organisation billing deliberately does not read it.
  const migration = name => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
  const personalBilling = migration('20260726_gocardless_phase2_dd_config.sql');
  const orgBilling = migration('20260726_gocardless_phase3_org_dd.sql');
  const settlement = migration('20260525_membership_history_payment_status.sql');
  assert.match(migration('20261207_membership_successor_switch.sql'),
    /ALTER TABLE public\.member_membership_history ADD COLUMN cancelled_for_switch_at timestamptz/);
  assert.match(personalBilling, /ALTER TABLE member_membership_history\s+ADD COLUMN IF NOT EXISTS billing_agreement_id/);
  assert.match(orgBilling, /ALTER TABLE organisation_membership_history\s+ADD COLUMN IF NOT EXISTS billing_agreement_id/);
  for (const table of ['member_membership_history', 'organisation_membership_history']) {
    assert.match(settlement, new RegExp(`ALTER TABLE ${table}\\s+ADD COLUMN IF NOT EXISTS payment_status`));
  }
  const existingHistory = readFileSync(new URL('../_routes/membership/member-history.js', import.meta.url), 'utf8');
  const personalSelect = existingHistory.match(/const PERSONAL_COLUMNS = \[([\s\S]*?)\]\.join/)[1];
  const orgSelect = existingHistory.match(/const ORGANISATION_COLUMNS = \[([\s\S]*?)\]\.join/)[1];
  // Server-only attestation fields are intentionally absent from the public
  // history projection. The API regression above exercises their selection.
  for (const column of personal.filter(column => !['billing_agreement_id', 'payment_status',
    'notes', 'currency', 'config_id', 'term_duration_months', 'final_cost', 'total_with_vat', 'cancelled_for_switch_at', 'renewal_policy_snapshot', 'payment_grace_exit_id', 'membership_successor_election_id', 'membership_payment_quote_id', 'restart_supersession_id'].includes(column))) {
    assert.ok(personalSelect.includes(`'${column}'`), `personal ${column} must match the existing history schema`);
  }
  assert.match(migration('20260920_rolling_membership_commitments.sql'),
    /ALTER TABLE member_membership_history ADD COLUMN IF NOT EXISTS membership_payment_quote_id UUID/);
  for (const column of org) assert.ok(orgSelect.includes(`'${column}'`), `organisation ${column} must match the existing history schema`);
});

for (const [name, options, status] of [
  ['guest', { session: null }, 401],
  ['tenant admin without member', { session: null, admin: true }, 401],
  ['tenant mismatch', { context: { tenantId: 'tenant-b' } }, 409],
  ['flagged tenant mismatch', { context: { tenantId: 'tenant-a', tenantMismatch: true } }, 409],
  ['missing tenant', { context: {} }, 403],
  ['missing role', { session: { ...member, role_id: null } }, 403],
]) {
  test(`${name} is rejected before any membership reads`, async () => {
    const h = harness(options);
    const res = await h.request();
    assert.equal(res.statusCode, status);
    assert.equal(h.db.calls.length, 0);
    assert.match(res.headers['Cache-Control'], /no-store/);
  });
}

test('history-denied guest gets no financial data when joining is not configured', async () => {
  const h = harness({ permission: false });
  const res = await h.request();
  assert.equal(res.statusCode,403);
  assert.ok(h.db.calls.every(call => ['member','membership_joining_journey','member_membership_history'].includes(call.table)));
  const recoveryRead = h.db.calls.find(call => call.table === 'member_membership_history');
  assert.ok(recoveryRead.filters.some(([key, value]) => key === 'tenant_id' && value === member.tenant_id));
  assert.ok(recoveryRead.filters.some(([key, value]) => key === 'member_id' && value === member.id));
  assert.doesNotMatch(recoveryRead.columns, /cost|amount|paid_at|invoice/);
  assert.match(res.headers['Cache-Control'],/no-store/);
});

test('history-denied members receive only verified payment recovery navigation', async () => {
  const h = harness({ permission: false, extra: {
    loadJoiningJourney: async () => ({ eligible: false }),
    loadRenewalRecovery: async (_db, { owner, selected }) => {
      assert.equal(owner.id, member.id);
      assert.equal(selected, undefined);
      return { available: true, entryHref: '/FormView?slug=restart' };
    },
  } });
  const res = await h.request();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, {
    membership: { state: 'unavailable' }, payment: { state: 'unavailable' },
    paymentRecovery: { available: true, entryHref: '/FormView?slug=restart' },
  });
  assert.match(res.headers['Cache-Control'], /private, no-store/);
});

test('portal passes the real pending-history binding to recovery without exposing its identifiers', async () => {
  const pending = term({ status: 'pending_payment_setup', payment_status: 'unpaid', payment_method: 'stripe',
    membership_successor_election_id: 'private-election', membership_payment_quote_id: 'private-quote' });
  const h = harness({ rows: { member_membership_history: [pending] }, extra: {
    loadRenewalRecovery: async (_db, { selected, owner }) => {
      assert.equal(owner.id, member.id);
      assert.equal(selected.record.membership_successor_election_id, 'private-election');
      assert.equal(selected.record.membership_payment_quote_id, 'private-quote');
      return { available: true, entryHref: '/FormView?slug=restart' };
    },
  } });
  const res = await h.request();
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.renewal.eligible, false);
  assert.deepEqual(res.payload.paymentRecovery, { available: true, entryHref: '/FormView?slug=restart' });
  assert.doesNotMatch(JSON.stringify(res.payload), /private-election|private-quote/);
});

test('authenticated guests without history permission receive only verified joining navigation',async()=>{
 const h=harness({permission:false,extra:{loadJoiningJourney:async(db,{tenantId,owner})=>{
  assert.equal(tenantId,'tenant-a');assert.equal(owner.id,member.id);
  return {eligible:true,entryHref:'/FormView?slug=join'};
 }}});
 const res=await h.request();
 assert.equal(res.statusCode,200);
 assert.deepEqual(res.payload,{membership:{state:'none'},payment:{state:'none'},
  joining:{eligible:true,entryHref:'/FormView?slug=join'}});
 assert.ok(h.db.calls.every(c=>c.table==='member'));
 const existing=harness({permission:false,extra:{loadJoiningJourney:async()=>({eligible:false})}});
 assert.equal((await existing.request()).statusCode,403);
});

test('member feature exclusions are passed through unchanged; member admin retains existing bypass', async () => {
  const exclusions = ['commerce.history'];
  const h = harness({ session: { ...member, member_excluded_features: exclusions }, permission: false });
  assert.equal((await h.request()).statusCode, 403);
  assert.equal(h.gates[1][3], exclusions);
  assert.equal((await harness({ admin: true, permission: false }).request()).statusCode, 200);
});

test('all identity overrides and methods are rejected, even self/admin selectors', async () => {
  for (const query of [{ memberId: member.id }, { member_id: 'other' }, { organizationId: 'org-a' }, { tenantId: 'tenant-a' }, { admin: '1' }]) {
    const h = harness({ admin: true });
    assert.equal((await h.request({ query })).statusCode, 400);
    assert.equal(h.db.calls.length, 0);
  }
  assert.equal((await harness().request({ body: { memberId: member.id } })).statusCode, 400);
  assert.equal((await harness().request({ method: 'POST' })).statusCode, 405);
});

test('organisation fallback uses current persisted assignment, not stale session organisation', async () => {
  const h = harness({ rows: { member: [{ ...member, organization_id: 'org-new' }], organisation_membership_history: [
    orgTerm(), orgTerm({ organization_id: 'org-new', tier_label: 'New org' }),
  ] } });
  const result = await h.request();
  assert.equal(result.payload.membership.membershipType, 'New org');
  assert.equal(h.db.calls.find(call => call.table === 'organisation_membership_history').filters[1][1], 'org-new');
});

test('two viewers sharing a tenant receive only their own commitments; unlinked members cannot read organisation history', async () => {
  const other = { ...member, id: 'member-b', organization_id: null };
  const rows = {
    member: [member, other],
    member_membership_history: [term(), term({ id: 'term-b', member_id: 'member-b', tier_label: 'Private B' })],
  };
  const first = await harness({ rows }).request();
  const second = harness({ rows, session: other });
  assert.equal(first.payload.membership.membershipType, 'Professional');
  assert.equal((await second.request()).payload.membership.membershipType, 'Private B');
  assert.ok(!second.db.calls.some(call => call.table === 'organisation_membership_history'));
});

test('retained history is paged beyond default row caps without inventing commencement', async () => {
  const rows = Array.from({ length: 501 }, (_, index) => term({
    id: `row-${index}`,
    term_start_date: index === 500 ? '2000-01-01' : '2026-01-01',
  }));
  const h = harness({ rows: { member_membership_history: rows } });
  assert.equal((await h.request()).payload.membership.memberSince, null);
  assert.equal(h.db.calls.filter(call => call.table === 'member_membership_history').length, 2);
});

const billingRows = (patch = {}) => ({
  member_membership_history: [term({ billing_agreement_id: 'agreement-a' })],
  membership_billing_agreements: [{ id: 'agreement-a', tenant_id: 'tenant-a', member_id: 'member-a', term_key: '2026-term', provider: 'stripe' }],
  membership_payment_plans: [{ id: 'plan-a', tenant_id: 'tenant-a', member_id: 'member-a', billing_agreement_id: 'agreement-a', status: 'active', interval_unit: 'monthly', provider: 'stripe', next_charge_date: '2026-10-01' }],
  ...patch,
});

test('self API reads scoped migration mandate evidence and preserves upcoming term boundaries', async () => {
  const rows = billingRows();
  Object.assign(rows.member_membership_history[0], {
    payment_method: 'direct_debit', status: 'pending_payment_setup', payment_status: 'unpaid',
    term_start_date: '2026-10-01',
  });
  Object.assign(rows.membership_billing_agreements[0], {
    provider: 'gocardless', metadata: { dd: {
      billing_request_mode: 'migration_existing_mandate', activation_rule: 'first_payment',
    } },
  });
  Object.assign(rows.membership_payment_plans[0], {
    provider: 'gocardless', environment: 'live', gocardless_mandate_id: 'mandate-a',
    status: 'mandate_pending', next_charge_date: null,
  });
  rows.gocardless_mandates = [{
    tenant_id: 'tenant-a', environment: 'live', gocardless_mandate_id: 'mandate-a', status: 'active',
  }];
  const result = await harness({ rows }).request();
  assert.equal(result.statusCode, 200);
  assert.equal(result.payload.payment.state, 'first_payment_pending');
  assert.equal(result.payload.membership.state, 'pending');
  assert.equal(result.payload.membership.memberSince, null);
  assert.equal(result.payload.payment.nextPayment, null);
  assert.ok(!JSON.stringify(result.payload).includes('mandate-a'));
  rows.gocardless_mandates[0].status = 'cancelled';
  assert.equal((await harness({ rows }).request()).payload.payment.state, 'pending');
  assert.equal((await harness({ rows, errors: { gocardless_mandates: new Error('unavailable') } }).request()).statusCode, 500);
});

test('matching agreement/plan supplies collection and never returns billing identifiers', async () => {
  const rows = billingRows();
  Object.assign(rows.membership_payment_plans[0], { amount_minor: 0, currency: 'gbp' });
  const res = await harness({ rows }).request();
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.payment.nextPayment, '2026-10-01');
  assert.equal(res.payload.payment.method, 'monthly_card');
  assert.equal(res.payload.payment.amount, 0, 'zero is a known amount, not missing');
  assert.equal(res.payload.payment.currency, 'GBP');
  assert.equal(res.payload.payment.collectionStatus, 'planned');
  assert.equal(res.payload.payment.nextCollection.status, 'planned');
  assert.ok(!JSON.stringify(res.payload).includes('agreement-a'));
});

test('pilot immutable payments provide historical context without becoming commencement or schedule', async () => {
  const rows = billingRows();
  Object.assign(rows.member_membership_history[0], {
    id: 'history-pilot', payment_method: 'direct_debit', status: 'pending_payment_setup',
    term_start_date: '2026-10-01',
  });
  Object.assign(rows.membership_billing_agreements[0], {
    provider: 'gocardless',
    metadata: { dd: { billing_request_mode: 'migration_existing_mandate', activation_rule: 'first_payment' } },
  });
  Object.assign(rows.membership_payment_plans[0], {
    provider: 'gocardless', status: 'first_payment_pending', next_charge_date: null,
    environment: 'live', gocardless_mandate_id: 'mandate-a',
  });
  rows.gocardless_mandates = [{
    tenant_id: 'tenant-a', environment: 'live', gocardless_mandate_id: 'mandate-a', status: 'active',
  }];
  rows.bnms_dd_pilot_adoption = [{
    tenant_id: 'tenant-a', member_id: 'member-a', agreement_id: 'agreement-a',
    plan_id: 'plan-a', history_id: 'history-pilot', historical_import_id: 'import-a',
  }];
  rows.bnms_dd_historical_payment = [
    {
      tenant_id: 'tenant-a', member_id: 'member-a', import_id: 'import-a',
      period: '2026-01-01', charge_date: '2026-01-06', amount_minor: 1304,
      currency: 'GBP', provider_status: 'paid_out', historical_only: true,
    },
    {
      tenant_id: 'tenant-a', member_id: 'member-a', import_id: 'import-a',
      period: '2026-09-01', charge_date: '2026-09-04', amount_minor: 1304,
      currency: 'GBP', provider_status: 'paid_out', historical_only: true,
    },
  ];
  const response = await harness({ rows }).request();
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.membership.memberSince, null);
  assert.equal(response.payload.membership.paymentHistoryFrom, '2026-01-01');
  assert.equal(response.payload.payment.nextPayment, null);
  assert.equal(response.payload.payment.collectionStatus, 'unscheduled');
  assert.deepEqual(response.payload.payment.confirmedPayment, {
    date: '2026-09-04', amount: 13.04, currency: 'GBP', historical: true,
  });
  assert.equal(response.payload.payment.amount, null, 'historical payment is never the next amount');
  assert.equal(response.payload.payment.mandateStatus, 'active');
});

test('past payment and confirmed future provider schedule remain distinct', async () => {
  const rows = billingRows();
  Object.assign(rows.member_membership_history[0], { payment_method: 'direct_debit' });
  Object.assign(rows.membership_billing_agreements[0], { provider: 'gocardless' });
  Object.assign(rows.membership_payment_plans[0], {
    provider: 'gocardless', next_charge_date: null, amount_minor: null, currency: 'GBP',
  });
  rows.gocardless_payments = [{
    tenant_id: 'tenant-a', plan_id: 'plan-a', amount_minor: 975, currency: 'gbp',
    charge_date: '2026-09-10', confirmed_at: '2026-09-12T08:30:00Z', status: 'paid_out',
  }, {
    tenant_id: 'tenant-a', plan_id: 'plan-a', amount_minor: 1100, currency: 'GBP',
    charge_date: '2026-10-10', confirmed_at: '2026-09-15T08:30:00Z', status: 'confirmed',
  }];
  const response = await harness({ rows }).request();
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.payment.nextPayment, '2026-10-10');
  assert.equal(response.payload.payment.plannedPayment, null);
  assert.equal(response.payload.payment.collectionStatus, 'confirmed');
  assert.deepEqual(response.payload.payment.nextCollection, {
    date: '2026-10-10', amount: 11, currency: 'GBP', status: 'confirmed',
  });
  assert.deepEqual(response.payload.payment.confirmedPayment, {
    date: '2026-09-12', amount: 9.75, currency: 'GBP', historical: false,
  });
  assert.equal(response.payload.payment.amount, 11);
  for (const status of ['pending_submission', 'submitted', 'paid_out']) {
    rows.gocardless_payments[1].status = status;
    const variant = await harness({ rows }).request();
    assert.equal(variant.payload.payment.collectionStatus, 'confirmed', status);
    assert.equal(variant.payload.payment.nextCollection.status, 'confirmed', status);
  }
});

test('unscheduled fixed plan retains authoritative amount without borrowing a prior payment', async () => {
  const rows = billingRows();
  Object.assign(rows.member_membership_history[0], { payment_method: 'direct_debit' });
  Object.assign(rows.membership_billing_agreements[0], { provider: 'gocardless' });
  Object.assign(rows.membership_payment_plans[0], {
    provider: 'gocardless', next_charge_date: null, amount_minor: 1300, currency: 'GBP',
  });
  const response = await harness({ rows }).request();
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.payment.collectionStatus, 'unscheduled');
  assert.equal(response.payload.payment.nextPayment, null);
  assert.equal(response.payload.payment.amount, 13);
  assert.equal(response.payload.payment.confirmedPayment, null);
});

test('all unresolved arrears are paged into catch-up arithmetic and unknown amounts fail closed', async () => {
  const arrears = Array.from({ length: 501 }, (_, index) => ({
    id: `arrears-${String(index).padStart(3, '0')}`, tenant_id: 'tenant-a',
    plan_id: 'plan-a', amount_minor: 1, settled_at: null,
  }));
  const rows = billingRows({
    membership_monthly_arrears_period: arrears,
  });
  Object.assign(rows.membership_billing_agreements[0], {
    metadata: { card: { monthly_post_grace_collection_policy: 'continue_catch_up' } },
  });
  Object.assign(rows.membership_payment_plans[0], { amount_minor: 100, currency: 'GBP' });
  const complete = harness({ rows });
  const response = await complete.request();
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.payment.amount, 6.01);
  assert.equal(complete.db.calls.filter(call => call.table === 'membership_monthly_arrears_period').length, 2);

  arrears[500].amount_minor = null;
  const unknown = await harness({ rows }).request();
  assert.equal(unknown.statusCode, 200);
  assert.equal(unknown.payload.payment.amount, null);
  assert.equal(unknown.payload.payment.plannedPayment, null);
});

test('renewed agreement and unrelated member plans cannot supply next collection', async () => {
  const rows = billingRows();
  rows.membership_billing_agreements[0].term_key = '2027-term';
  const h = harness({ rows });
  assert.equal((await h.request()).payload.payment.nextPayment, null);
  assert.ok(!h.db.calls.some(call => call.table === 'membership_payment_plans'));
  const unrelated = billingRows();
  unrelated.membership_payment_plans[0].billing_agreement_id = 'other';
  assert.equal((await harness({ rows: unrelated }).request()).payload.payment.nextPayment, null);
});

test('agreement date can prove identity when term key absent; no identity means unavailable collection', async () => {
  const rows = billingRows();
  delete rows.membership_billing_agreements[0].term_key;
  assert.equal((await harness({ rows }).request()).payload.payment.nextPayment, null);
  rows.membership_billing_agreements[0].term_start_date = '2026-01-01';
  assert.equal((await harness({ rows }).request()).payload.payment.nextPayment, '2026-10-01');
  rows.membership_billing_agreements[0].term_key = '2026-term';
  rows.membership_billing_agreements[0].term_start_date = '2027-01-01';
  assert.equal((await harness({ rows }).request()).payload.payment.nextPayment, null);
});

test('tenant/owner corruption fails closed even if a database adapter ignores filters', async () => {
  for (const table of ['member', 'member_membership_history', 'membership_billing_agreements', 'membership_payment_plans']) {
    const rows = { member: [member], ...billingRows() };
    rows[table] = rows[table].map(row => ({ ...row, tenant_id: 'other-tenant' }));
    const res = await harness({ rows, unfiltered: true }).request();
    assert.equal(res.statusCode, 500, table);
    assert.deepEqual(res.payload, { error: 'Unable to load membership summary' });
  }
});

test('database failures are explicit errors, never a successful empty or partially leaked response', async () => {
  for (const table of ['member', 'member_membership_history', 'organisation_membership_history', 'membership_billing_agreements', 'membership_payment_plans', 'membership_monthly_arrears_period']) {
    const res = await harness({ rows: billingRows(), errors: { [table]: { message: 'private SQL detail' } } }).request();
    assert.equal(res.statusCode, 500, table);
    assert.equal(JSON.stringify(res.payload).includes('private SQL'), false);
    assert.match(res.headers['Cache-Control'], /no-store/);
  }
});
test('member DD self-cancellation is exposed from database status and a scheduled stop is truthful', async () => {
  const actors = [];
  const scheduled = { id: 'r1', state: 'scheduled', effectiveDate: '2027-03-01', paidThroughDate: '2027-02-28',
    fallbackRoleName: 'Supporter', providerState: 'stopped', needsReview: false };
  for (const [status, check] of [
    [{ eligible: true, request: null }, r => {
      assert.deepEqual(r.payload.selfCancellation, { eligible: true, request: null });
      assert.equal(r.payload.payment.state, 'current_direct_debit');
    }],
    [{ eligible: false, request: scheduled }, r => {
      assert.equal(r.payload.selfCancellation.request.state, 'scheduled');
      assert.equal(r.payload.payment.state, 'cancellation_scheduled');
      assert.equal(r.payload.payment.nextPayment, null);
      assert.equal(r.payload.renewal.eligible, false);
    }],
    [{ eligible: false, blocker: 'below_threshold', request: null }, r => {
      assert.equal(r.payload.selfCancellation, undefined);
    }],
  ]) {
    const h = harness({ rows: dynamicRows(), extra: { loadSelfCancellation: async actor => { actors.push(actor); return status; } } });
    const result = await h.request();
    assert.equal(result.statusCode, 200);
    check(result);
  }
  assert.ok(actors.every(a => a.memberId === member.id && a.actorId === member.id && a.actorKind === 'member'));
  // Unknown eligibility never exposes a working action, and the card still loads.
  const failing = harness({ rows: dynamicRows(), extra: { loadSelfCancellation: async () => { throw new Error('db'); } } });
  const result = await failing.request();
  assert.equal(result.statusCode, 200);
  assert.equal(result.payload.selfCancellation, undefined);
});
