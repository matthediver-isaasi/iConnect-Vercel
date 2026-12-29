// Task #3633 — tests for the per-instalment invoicing library and the
// per-instalment branches in gocardlessAccounting / stripeMonthlyCard.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeInvoicingMode,
  agreementInvoicingMode,
  isPerInstalmentAgreement,
  resolveMembershipInvoiceAddress,
  shouldSuppressAnnualInvoice,
  annualInvoiceSuppressionDecision,
  resolveStripeInvoicePaymentIntent,
  assertStripeInvoicePaymentEvidence,
  stripeInvoiceIdForPaymentEvidence,
  postStripeInstalmentInvoice,
  buildInstalmentOutcomePatch,
  claimableStatuses,
  resolveInstalmentInvoiceContext,
} from './membershipInstalmentInvoicing.js';
import { postDdInstalmentToAccounting, postDdArrearsPeriodToAccounting } from './gocardlessAccounting.js';
import { BNMS_PILOT_ACCOUNTING } from './xero.js';
import { betaAccountingMapping, BNMS_BETA_BATCH, BNMS_BETA_REVENUE } from './bnmsBetaAccounting.js';
import { resolveDdOffer, buildAgreementSnapshot } from './gocardlessDirectDebit.js';
import { resolveCardMonthlyOffer, buildCardAgreementSnapshot } from './stripeMonthlyCard.js';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

// Chainable fake supabase. Each table resolves via a per-table handler
// receiving { op, filters, payload, selected }. update(...).select() resolves
// through the handler too (PostgREST-style: returns { data: [rows] }).
function fakeDb(handlers, log = []) {
  return {
    _log: log,
    from(table) {
      const state = { table, filters: {}, ors: [], ins: [], op: 'select', payload: null, options: null, selectAfterWrite: false };
      const chain = {
        select() { if (state.op !== 'select') state.selectAfterWrite = true; return chain; },
        order() { return chain; },
        limit() { return chain; },
        in(col, vals) { state.ins.push({ col, vals }); return chain; },
        or(expr) { state.ors.push(expr); return chain; },
        eq(col, val) { state.filters[col] = val; return chain; },
        update(payload) { state.op = 'update'; state.payload = payload; return chain; },
        insert(payload) { state.op = 'insert'; state.payload = payload; return chain; },
        upsert(payload, options) { state.op = 'upsert'; state.payload = payload; state.options = options || null; return chain; },
        maybeSingle() { return Promise.resolve(resolve()); },
        single() { return Promise.resolve(resolve()); },
        then(f, r) { return Promise.resolve(resolve()).then(f, r); },
      };
      function resolve() {
        log.push({ table, ...state });
        const h = handlers[table];
        if (!h) return { data: state.selectAfterWrite ? [] : null, error: null };
        return h(state) || { data: state.selectAfterWrite ? [] : null, error: null };
      }
      return chain;
    },
  };
}

test('annual Stripe monthly-card invoice uses immutable Checkout address snapshot', async () => {
  const db = fakeDb({
    membership_billing_agreements: () => ({
      data: {
        provider: 'stripe',
        metadata: {
          card: {
            invoicing_mode: 'annual',
          },
          stripe_billing_address: {
            line1: '1 Checkout Road',
            city: 'London',
            postal_code: 'SW1A 1AA',
            country: 'GB',
          },
        },
      },
      error: null,
    }),
  });
  const address = await resolveMembershipInvoiceAddress({
    db,
    row: { billing_agreement_id: 'ba_1' },
    config: { invoice_address_field_id: 'mutable-field' },
    entityId: 'member_1',
    entityType: 'member',
  });
  assert.equal(address, '1 Checkout Road\nLondon\nSW1A 1AA\nGB');
});

test('annual Stripe monthly-card invoice accepts a validated legacy card address snapshot', async () => {
  const db = fakeDb({
    membership_billing_agreements: () => ({
      data: {
        provider: 'stripe',
        metadata: {
          card: {
            billing_address: {
              line1: '1 Legacy Road',
              city: 'London',
              postal_code: 'SW1A 1AA',
              country: 'GB',
            },
          },
        },
      },
      error: null,
    }),
  });
  const address = await resolveMembershipInvoiceAddress({
    db,
    row: { billing_agreement_id: 'ba_legacy' },
    config: { invoice_address_field_id: 'mutable-field' },
    entityId: 'member_1',
    entityType: 'member',
  });
  assert.equal(address, '1 Legacy Road\nLondon\nSW1A 1AA\nGB');
});

test('annual Stripe monthly-card invoice fails closed without its snapshot', async () => {
  const db = fakeDb({
    membership_billing_agreements: () => ({
      data: { provider: 'stripe', metadata: { card: {} } },
      error: null,
    }),
  });
  await assert.rejects(
    resolveMembershipInvoiceAddress({
      db,
      row: { billing_agreement_id: 'ba_1' },
      config: {},
      entityId: 'member_1',
      entityType: 'member',
    }),
    /snapshot is missing/,
  );
});

test('annual Stripe monthly-card invoice fails closed when canonical snapshot is invalid, even with valid legacy data', async () => {
  const db = fakeDb({
    membership_billing_agreements: () => ({
      data: {
        provider: 'stripe',
        metadata: {
          stripe_billing_address: { line1: '1 Canonical Road', country: 'GB' },
          card: {
            billing_address: {
              line1: '1 Valid Legacy Road',
              city: 'London',
              postal_code: 'SW1A 1AA',
              country: 'GB',
            },
          },
        },
      },
      error: null,
    }),
  });
  await assert.rejects(
    resolveMembershipInvoiceAddress({
      db,
      row: { billing_agreement_id: 'ba_1' },
      config: { invoice_address_field_id: 'mutable-field' },
      entityId: 'member_1',
      entityType: 'member',
    }),
    /incomplete/,
  );
});

test('non-Stripe membership invoices retain the configurable address resolver', async () => {
  const db = fakeDb({
    membership_billing_agreements: () => ({
      data: {
        provider: 'gocardless',
        metadata: {
          stripe_billing_address: { line1: 'not a Stripe snapshot' },
        },
      },
      error: null,
    }),
    member_preference_value: () => ({
      data: { value: 'Mutable member address' },
      error: null,
    }),
  });
  const address = await resolveMembershipInvoiceAddress({
    db,
    row: { billing_agreement_id: 'ba_dd' },
    config: { invoice_address_field_id: 'mutable-field' },
    entityId: 'member_1',
    entityType: 'member',
  });
  assert.equal(address, 'Mutable member address');
});

const perInstalmentAgreement = (extra = {}) => ({
  id: 'ba_1',
  tenant_id: 't1',
  member_id: 'm1',
  provider: 'stripe',
  environment: 'live',
  stripe_customer_id: 'cus_monthly',
  stripe_subscription_id: 'sub_monthly',
  metadata: {
    card: {
      invoicing_mode: 'per_instalment',
      config_id: 'cfg1',
      band_id: null,
      tier_label: 'Standard',
      membership_year: '2026-27',
      currency: 'GBP',
      monthly_amount_minor: 1000,
    },
    stripe_billing_address: {
      line1: '1 Checkout Road',
      city: 'London',
      postal_code: 'SW1A 1AA',
      country: 'GB',
    },
  },
  ...extra,
});

const contextHandlers = {
  member: () => ({ data: { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com' }, error: null }),
  membership_tier_config: () => ({ data: { id: 'cfg1', pricing_model: 'flat', flat_vat_rate: '20% (VAT on Income)', nominal_code: '4000' }, error: null }),
  system_settings: () => ({ data: null, error: null }),
};

function pilotFixture({ paymentPatch = {}, reservationPatch = {}, missingCanonical = false, missingReservation = false, betaMember = null, betaHeld = false } = {}) {
  const agreement = perInstalmentAgreement({
    tenant_id: 'ff2df806-b321-4254-b651-3af11fccf1db',
    member_id: '33e5d54d-162e-436d-9bff-ec6676d198f9',
    provider: 'gocardless', environment: 'live', gocardless_mandate_id: 'MDpilot',
  });
  agreement.metadata.dd = { ...agreement.metadata.card,
    commitment: { term_key: 'pilot:2026', term_start_date: '2026-10-01', term_end_date: '2027-09-30' },
    accounting_migration: { ...BNMS_PILOT_ACCOUNTING },
    collection_policy: { version: 1, pricing_policy: 'dynamic', end_policy: 'continue' },
  };
  delete agreement.metadata.card;
  const mapping = betaMember ? betaAccountingMapping(betaMember) : null;
  if (betaMember) {
    agreement.member_id = betaMember;
    agreement.gocardless_customer_id = 'CUbeta';
    delete agreement.metadata.dd.accounting_migration;
  }
  const payment = {
    id: 'pay-pilot', tenant_id: agreement.tenant_id, plan_id: 'plan-pilot',
    gocardless_payment_id: 'PMpilot', gocardless_mandate_id: 'MDpilot',
    environment: 'live', status: 'confirmed', amount_minor: 1300, currency: 'GBP',
    charge_date: '2026-10-01', accounting_sync_status: null, ...paymentPatch,
  };
  const reservation = {
    plan_id: payment.plan_id, amount_minor: 1300, currency: 'GBP', due_date: '2026-10-01',
    term_key: 'pilot:2026', requested_charge_date: '2026-10-01',
    price_snapshot: { currency: 'GBP', vat_rate: null, nominal_code: mapping?.revenue_account_code || '4000', config: { pricing_model: 'flat' } }, ...reservationPatch,
  };
  const db = fakeDb({
    ...contextHandlers,
    bnms_dd_beta_adoption: () => ({ data: { id: 'adoption', batch_id: 'batch', plan_id: payment.plan_id,
      mandate_id: agreement.gocardless_mandate_id, customer_id: agreement.gocardless_customer_id } }),
    bnms_dd_beta_batch: () => ({ data: { evidence_sha256: BNMS_BETA_BATCH } }),
    bnms_dd_beta_release: () => ({ data: betaHeld ? null : { evidence: {
      adoptionId: 'adoption', agreementId: agreement.id, memberId: betaMember, planId: payment.plan_id,
      accounting: { mapping, bankAccountId: mapping?.bank_account_id, xeroTenantId: mapping?.xero_tenant_id, revenueCode: mapping?.revenue_account_code },
    } } }),
    gocardless_payments: state => {
      if (state.op === 'select') return { data: missingCanonical ? null : { ...payment } };
      Object.assign(payment, state.payload);
      return { data: state.selectAfterWrite ? [{ ...payment }] : null };
    },
    gocardless_collection_reservations: () => ({ data: missingReservation ? null : reservation }),
  });
  return { agreement, payment, db };
}

test('beta canonical collection threads journal-approved account mapping to invoice creation and linked retry', async () => {
  for (const existing of [false, true]) {
    const betaMember = Object.keys(BNMS_BETA_REVENUE)[0];
    const { agreement, payment, db } = pilotFixture({ betaMember,
      paymentPatch: existing ? { accounting_invoice_id: 'existing', accounting_sync_status: 'invoice_unpaid' } : {} });
    const calls = [], provider = fakeProvider(calls, { applyCalls: calls });
    const result = await postDdInstalmentToAccounting({ agreement, paymentRow: payment }, { db, getProvider: async () => provider });
    assert.equal(result.status, 'posted');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].ddAccountingMigration.snapshot, betaAccountingMapping(betaMember));
    if (!existing) assert.equal(calls[0].nominalCode, '201');
    assert.equal(agreement.metadata.dd.accounting_migration, undefined);
  }
});

test('beta hold and changed reservation revenue fail closed before accounting writes', async () => {
  for (const options of [{ betaHeld: true }, { reservationPatch: {
    price_snapshot: { currency: 'GBP', vat_rate: null, nominal_code: '999', config: { pricing_model: 'flat' } },
  } }]) {
    const { agreement, payment, db } = pilotFixture({ betaMember: Object.keys(BNMS_BETA_REVENUE)[0], ...options });
    const calls = [];
    const result = await postDdInstalmentToAccounting({ agreement, paymentRow: payment }, { db, getProvider: async () => fakeProvider(calls) });
    assert.equal(result.status, 'failed');
    assert.equal(calls.length, 0);
  }
});

test('BNMS pilot passes exact immutable mapping and revenue 200 only for canonical future collection', async () => {
  const { agreement, payment, db } = pilotFixture();
  const calls = [];
  const provider = fakeProvider(calls);
  const result = await postDdInstalmentToAccounting({ agreement, paymentRow: payment }, { db, getProvider: async () => provider });
  assert.equal(result.status, 'posted');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].ddAccountingMigration.snapshot, BNMS_PILOT_ACCOUNTING);
  assert.equal(calls[0].nominalCode, '200');
  assert.equal(calls[0].idempotencyKey, 'mii-gc-PMpilot');
  assert.equal(calls[0].paymentIdempotencyKey, 'mii-gc-PMpilot-pay');
  const replay = await postDdInstalmentToAccounting({ agreement, paymentRow: payment }, { db, getProvider: async () => provider });
  assert.equal(replay.status, 'skipped');
  assert.equal(calls.length, 1);
});

test('BNMS pilot linked unpaid retry retains mapping and payment idempotency without minting', async () => {
  const { agreement, payment, db } = pilotFixture({
    paymentPatch: { accounting_sync_status: 'invoice_unpaid', accounting_invoice_id: 'existing' },
  });
  const calls = [], applyCalls = [];
  const result = await postDdInstalmentToAccounting({ agreement, paymentRow: payment }, {
    db, getProvider: async () => fakeProvider(calls, { applyCalls }),
  });
  assert.equal(result.status, 'posted');
  assert.equal(calls.length, 0);
  assert.equal(applyCalls.length, 1);
  assert.equal(applyCalls[0].xeroInvoiceId, 'existing');
  assert.equal(applyCalls[0].idempotencyKey, 'mii-gc-PMpilot-pay');
  assert.deepEqual(applyCalls[0].ddAccountingMigration.snapshot, BNMS_PILOT_ACCOUNTING);
});

for (const [label, options] of [
  ['historical date', { paymentPatch: { charge_date: '2026-09-01' } }],
  ['unconfirmed', { paymentPatch: { status: 'submitted' } }],
  ['wrong mandate', { paymentPatch: { gocardless_mandate_id: 'other' } }],
  ['wrong currency', { paymentPatch: { currency: 'EUR' } }],
  ['wrong environment', { paymentPatch: { environment: 'sandbox' } }],
  ['no canonical row (history import)', { missingCanonical: true }],
  ['no managed reservation', { missingReservation: true }],
  ['wrong reservation plan', { reservationPatch: { plan_id: 'other' } }],
  ['historical reservation', { reservationPatch: { due_date: '2026-09-01' } }],
  ['next term reservation', { reservationPatch: { term_key: 'pilot:2027' } }],
  ['charge after current term', { paymentPatch: { charge_date: '2027-10-01' }, reservationPatch: { requested_charge_date: '2027-10-01' } }],
  ['charge date differs from reservation', { paymentPatch: { charge_date: '2026-10-02' } }],
]) {
  test(`BNMS pilot rejects ${label} without accounting writes`, async () => {
    const { agreement, payment, db } = pilotFixture(options);
    const calls = [], applyCalls = [];
    const result = await postDdInstalmentToAccounting({ agreement, paymentRow: payment }, {
      db, getProvider: async () => fakeProvider(calls, { applyCalls }),
    });
    assert.equal(result.status, 'failed');
    assert.equal(calls.length + applyCalls.length, 0);
  });
}

test('BNMS pilot renewed term accepts its own future payment/reservation but rejects previous-term evidence', async () => {
  for (const wrongTerm of [false, true]) {
    const { agreement, payment, db } = pilotFixture({
      paymentPatch: { charge_date: '2027-10-01' },
      reservationPatch: {
        term_key: wrongTerm ? 'pilot:2026' : 'pilot:2027',
        due_date: '2027-10-01', requested_charge_date: '2027-10-01',
      },
    });
    agreement.metadata.dd.commitment = {
      term_key: 'pilot:2027', term_start_date: '2027-10-01', term_end_date: '2028-09-30',
    };
    const calls = [];
    const result = await postDdInstalmentToAccounting({ agreement, paymentRow: payment }, {
      db, getProvider: async () => fakeProvider(calls),
    });
    assert.equal(result.status, wrongTerm ? 'failed' : 'posted');
    assert.equal(calls.length, wrongTerm ? 0 : 1);
  }
});

// Provider whose invoice creation records the payment (the happy path).
function fakeProvider(calls, { paymentRecorded = true, applyCalls = [] } = {}) {
  return {
    name: 'xero',
    _applyCalls: applyCalls,
    async createMembershipInvoice(args) {
      calls.push(args);
      return { invoice_id: 'INV-ID-1', invoice_number: 'INV-001', payment_recorded: paymentRecorded };
    },
    async applyStripePaymentToInvoice(args) {
      applyCalls.push(args);
      return { invoice_id: args.invoiceId, invoice_number: 'INV-001', payment_recorded: true, raw: { payment_recorded: true } };
    },
  };
}

function stripeEvidence(invoiceId, paymentIntentId = 'pi_monthly123') {
  return {
    id: invoiceId, livemode: true, paid: true, status: 'paid', payment_intent: paymentIntentId,
    amount_paid: 1000, currency: 'gbp', customer: 'cus_monthly', subscription: 'sub_monthly',
  };
}

function stripeEvidenceClient(invoice, { invoicePayments = null } = {}) {
  return {
    invoices: { async retrieve(id) { return { ...invoice, id }; } },
    paymentIntents: {
      async retrieve(id) {
        return {
          id, livemode: invoice.livemode, status: 'succeeded', amount: invoice.amount_paid,
          currency: invoice.currency, customer: invoice.customer,
        };
      },
    },
    ...(invoicePayments ? { invoicePayments } : {}),
  };
}

// A membership_instalment_invoices handler backed by a single mutable row —
// enforces the UNIQUE key and honours the CAS claim semantics.
function instalmentStore() {
  const store = { row: null };
  store.handler = (state) => {
    if (state.op === 'insert') {
      if (store.row) return { data: null, error: { code: '23505', message: 'duplicate' } };
      store.row = { id: 'row1', ...state.payload };
      return { data: state.selectAfterWrite ? [{ ...store.row }] : null, error: null };
    }
    if (state.op === 'upsert') {
      if (state.options?.onConflict === 'provider,external_payment_id' && state.options?.ignoreDuplicates) {
        if (store.row) return { data: state.selectAfterWrite ? [] : null, error: null };
        store.row = { id: 'row1', ...state.payload };
        return { data: state.selectAfterWrite ? [{ ...store.row }] : null, error: null };
      }
      return { data: null, error: { code: '23505', message: 'duplicate' } };
    }
    if (state.op === 'update') {
      if (state.filters.updated_at && state.filters.updated_at !== store.row?.updated_at) {
        return { data: state.selectAfterWrite ? [] : null, error: null };
      }
      const cas = state.ins.find((i) => i.col === 'accounting_sync_status');
      if (cas && !cas.vals.includes(store.row?.accounting_sync_status)) {
        return { data: state.selectAfterWrite ? [] : null, error: null }; // CAS lost
      }
      Object.assign(store.row, state.payload);
      return { data: state.selectAfterWrite ? [{ ...store.row }] : null, error: null };
    }
    return { data: store.row ? { ...store.row } : null, error: null };
  };
  return store;
}

// ---------------------------------------------------------------------------
// mode helpers
// ---------------------------------------------------------------------------

test('normalizeInvoicingMode defaults to annual', () => {
  assert.equal(normalizeInvoicingMode(undefined), 'annual');
  assert.equal(normalizeInvoicingMode('weird'), 'annual');
  assert.equal(normalizeInvoicingMode('per_instalment'), 'per_instalment');
});

test('agreementInvoicingMode reads dd and card snapshots, defaults annual', () => {
  assert.equal(agreementInvoicingMode({ metadata: { dd: { invoicing_mode: 'per_instalment' } } }), 'per_instalment');
  assert.equal(agreementInvoicingMode({ metadata: { card: { invoicing_mode: 'per_instalment' } } }), 'per_instalment');
  assert.equal(agreementInvoicingMode({ metadata: { dd: {} } }), 'annual');
  assert.equal(agreementInvoicingMode(null), 'annual');
  assert.equal(isPerInstalmentAgreement({ metadata: { dd: { invoicing_mode: 'annual' } } }), false);
});

test('claimableStatuses: posting only reclaimable when stale-reclaiming', () => {
  assert.ok(!claimableStatuses().includes('posting'));
  assert.ok(claimableStatuses({ reclaimStale: true }).includes('posting'));
});

test('buildInstalmentOutcomePatch: posted only when payment recorded', () => {
  const paid = buildInstalmentOutcomePatch({ providerName: 'xero', invoiceId: 'i1', invoiceNumber: 'N1', paymentRecorded: true });
  assert.equal(paid.accounting_sync_status, 'posted');
  assert.equal(paid.xero_invoice_id, 'i1');
  const unpaid = buildInstalmentOutcomePatch({ providerName: 'quickbooks', invoiceId: 'i2', invoiceNumber: 'N2', paymentRecorded: false });
  assert.equal(unpaid.accounting_sync_status, 'invoice_unpaid');
  assert.match(unpaid.accounting_sync_error, /payment not recorded/);
  assert.equal(unpaid.accounting_invoice_id, 'i2', 'linkage kept for the payment-application retry');
});

test('resolveStripeInvoicePaymentIntent accepts only documented Stripe invoice payment shapes', async () => {
  const legacy = stripeEvidence('in_legacy', 'pi_legacy123');
  assert.equal(await resolveStripeInvoicePaymentIntent({
    stripeInvoiceId: 'in_legacy',
    stripeInvoice: legacy, stripe: stripeEvidenceClient(legacy),
  }), 'pi_legacy123');
  const modern = {
    id: 'in_new', livemode: true, paid: true, status: 'paid', amount_paid: 1000, currency: 'gbp', customer: 'cus_monthly',
    payments: { data: [{ payment: { type: 'payment_intent', payment_intent: 'pi_new123' } }] },
  };
  assert.equal(await resolveStripeInvoicePaymentIntent({
    stripeInvoiceId: 'in_new', stripeInvoice: modern, stripe: stripeEvidenceClient(modern),
  }), 'pi_new123');
  const expanded = {
    id: 'in_expanded', livemode: true, paid: true, status: 'paid', amount_paid: 1000, currency: 'gbp', customer: 'cus_monthly',
    payment_intent: { id: 'pi_expanded123' },
  };
  assert.equal(await resolveStripeInvoicePaymentIntent({
    stripeInvoiceId: 'in_expanded', stripeInvoice: expanded, stripe: stripeEvidenceClient(expanded),
  }), 'pi_expanded123');
});

test('resolveStripeInvoicePaymentIntent fails closed for missing or ambiguous evidence', async () => {
  const missing = { id: 'in_missing', livemode: true, paid: true, status: 'paid', amount_paid: 1000, currency: 'gbp', customer: 'cus_monthly' };
  await assert.rejects(
    resolveStripeInvoicePaymentIntent({ stripeInvoiceId: 'in_missing', stripeInvoice: missing, stripe: stripeEvidenceClient(missing) }),
    /evidence is missing/,
  );
  const ambiguous = {
    id: 'in_ambiguous', livemode: true, paid: true, status: 'paid', amount_paid: 1000, currency: 'gbp', customer: 'cus_monthly',
    payment_intent: 'pi_one', payments: { data: [{ payment_intent: 'pi_two' }] },
  };
  await assert.rejects(
    resolveStripeInvoicePaymentIntent({
      stripeInvoiceId: 'in_ambiguous', stripeInvoice: ambiguous, stripe: stripeEvidenceClient(ambiguous),
    }),
    /ambiguous/,
  );
});

test('resolveStripeInvoicePaymentIntent retrieves tenant-scoped evidence for legacy failed rows', async () => {
  const retrieved = [];
  const stripe = {
    invoices: {
      async retrieve(id) {
        retrieved.push(id);
        return { id, livemode: true, payment_intent: 'pi_recovered123', paid: true, status: 'paid', amount_paid: 1000, currency: 'gbp', customer: 'cus_monthly' };
      },
    },
    paymentIntents: { async retrieve(id) { return { id, livemode: true, status: 'succeeded', amount: 1000, currency: 'gbp', customer: 'cus_monthly' }; } },
  };
  assert.equal(await resolveStripeInvoicePaymentIntent({
    stripeInvoiceId: 'in_legacy_failed',
    stripeInvoice: { id: 'in_legacy_failed' },
    stripe,
  }), 'pi_recovered123');
  assert.deepEqual(retrieved, ['in_legacy_failed']);
});

test('Stripe PaymentIntent evidence binds paid invoice fields to the tenant plan and agreement', () => {
  const agreement = perInstalmentAgreement();
  const plan = {
    id: 'plan-1', tenant_id: 't1',
    stripe_customer_id: 'cus_monthly', stripe_subscription_id: 'sub_monthly',
  };
  const evidence = stripeEvidence('in_bound');
  assert.doesNotThrow(() => assertStripeInvoicePaymentEvidence({
    stripeInvoiceId: 'in_bound', invoice: evidence, agreement, plan, amountMinor: 1000, currency: 'GBP',
  }));
  assert.throws(() => assertStripeInvoicePaymentEvidence({
    stripeInvoiceId: 'in_bound', invoice: { ...evidence, customer: 'cus_other' }, agreement, plan, amountMinor: 1000, currency: 'GBP',
  }), /customer does not match/);
  assert.throws(() => assertStripeInvoicePaymentEvidence({
    stripeInvoiceId: 'in_bound', invoice: { ...evidence, amount_paid: 999 }, agreement, plan, amountMinor: 1000, currency: 'GBP',
  }), /paid amount does not cover/);
  assert.throws(() => assertStripeInvoicePaymentEvidence({
    stripeInvoiceId: 'in_bound', invoice: { ...evidence, metadata: { tenant_id: 'other-tenant' } }, agreement, plan, amountMinor: 1000, currency: 'GBP',
  }), /workspace metadata does not match/);
});

test('resolveStripeInvoicePaymentIntent uses the tenant-scoped newer Invoice Payment API when needed', async () => {
  const requested = [];
  const stripe = {
    invoices: { async retrieve(id) { return { id, livemode: true, paid: true, status: 'paid', amount_paid: 1000, currency: 'gbp', customer: 'cus_monthly' }; } },
    paymentIntents: { async retrieve(id) { return { id, livemode: true, status: 'succeeded', amount: 1000, currency: 'gbp', customer: 'cus_monthly' }; } },
    invoicePayments: {
      async list(args) {
        requested.push(args);
        return { data: [{ status: 'paid', payment: { type: 'payment_intent', payment_intent: { id: 'pi_invoicepayment123' } } }] };
      },
    },
  };
  assert.equal(await resolveStripeInvoicePaymentIntent({
    stripeInvoiceId: 'in_invoice_payment_api',
    stripe,
  }), 'pi_invoicepayment123');
  assert.deepEqual(requested, [{ invoice: 'in_invoice_payment_api', limit: 100 }]);
});

test('resolveStripeInvoicePaymentIntent fails closed for truncated or failed Invoice Payment API evidence', async () => {
  const invoice = stripeEvidence('in_invoice_payment_status');
  for (const result of [
    { data: [], has_more: true },
    { data: [{ status: 'failed', payment: { type: 'payment_intent', payment_intent: 'pi_monthly123' } }] },
  ]) {
    await assert.rejects(resolveStripeInvoicePaymentIntent({
      stripeInvoiceId: invoice.id, stripeInvoice: invoice,
      stripe: stripeEvidenceClient(invoice, { invoicePayments: { async list() { return result; } } }),
    }), /truncated|failed/);
  }
});

test('resolveStripeInvoicePaymentIntent re-reads and rejects a non-succeeded PaymentIntent', async () => {
  const invoice = stripeEvidence('in_pi_failed');
  const stripe = stripeEvidenceClient(invoice);
  stripe.paymentIntents.retrieve = async (id) => ({
    id, livemode: true, status: 'processing', amount: 1000, currency: 'gbp', customer: 'cus_monthly',
  });
  await assert.rejects(resolveStripeInvoicePaymentIntent({
    stripeInvoiceId: invoice.id, stripeInvoice: invoice, stripe,
  }), /not confirmed succeeded/);
});

test('Stripe arrears retries retain historic ledger uniqueness but recover the source invoice only', () => {
  assert.equal(
    stripeInvoiceIdForPaymentEvidence('in_paid123:arrears:period-uuid'),
    'in_paid123',
  );
  assert.equal(stripeInvoiceIdForPaymentEvidence('in_paid123'), 'in_paid123');
  assert.equal(
    stripeInvoiceIdForPaymentEvidence('not-an-invoice:arrears:period-uuid'),
    'not-an-invoice:arrears:period-uuid',
  );
});

// ---------------------------------------------------------------------------
// offer + snapshot carry the mode (immutable at consent)
// ---------------------------------------------------------------------------

const ddSim = {
  success: true,
  annualCost: 120,
  currency: 'GBP',
  membershipYear: { label: '2026-27', start: '2026-04-01', end: '2027-03-31' },
  config: {
    id: 'cfg1',
    billing_period: 'annual',
    dd_enabled: true,
    dd_auto_renew: true,
    pricing_model: 'flat',
    dd_monthly_amount: 10,
    dd_instalment_count: 12,
    dd_activation_rule: 'first_payment',
    dd_first_collection_rule: 'earliest',
    dd_grace_days: 7,
    dd_terms_version: 'v1',
    dd_invoicing_mode: 'per_instalment',
  },
};

test('resolveDdOffer + buildAgreementSnapshot carry per_instalment mode', () => {
  const offer = resolveDdOffer(ddSim);
  assert.equal(offer.invoicingMode, 'per_instalment');
  const snapshot = buildAgreementSnapshot({ offer, simResult: ddSim });
  assert.equal(snapshot.invoicing_mode, 'per_instalment');
});

test('resolveDdOffer defaults mode to annual', () => {
  const sim = { ...ddSim, config: { ...ddSim.config, dd_invoicing_mode: undefined } };
  const offer = resolveDdOffer(sim);
  assert.equal(offer.invoicingMode, 'annual');
  assert.equal(buildAgreementSnapshot({ offer, simResult: sim }).invoicing_mode, 'annual');
});

test('resolveCardMonthlyOffer + snapshot carry the mode', () => {
  const sim = {
    success: true,
    currency: 'GBP',
    config: {
      card_monthly_enabled: true,
      pricing_model: 'flat',
      dd_monthly_amount: 10,
      dd_instalment_count: 12,
      dd_invoicing_mode: 'per_instalment',
    },
  };
  const offer = resolveCardMonthlyOffer(sim);
  assert.equal(offer.invoicingMode, 'per_instalment');
  assert.equal(buildCardAgreementSnapshot({ offer, simResult: sim }).invoicing_mode, 'per_instalment');
  sim.config.dd_invoicing_mode = 'annual';
  assert.equal(resolveCardMonthlyOffer(sim).invoicingMode, 'annual');
});

// ---------------------------------------------------------------------------
// shouldSuppressAnnualInvoice
// ---------------------------------------------------------------------------

test('shouldSuppressAnnualInvoice: true only for per-instalment-linked rows', async () => {
  const db = fakeDb({
    membership_billing_agreements: () => ({ data: perInstalmentAgreement(), error: null }),
  });
  assert.equal(await shouldSuppressAnnualInvoice({ billing_agreement_id: 'ba_1' }, { db }), true);
  assert.equal(await shouldSuppressAnnualInvoice({ billing_agreement_id: null }, { db }), false);
  const annualDb = fakeDb({
    membership_billing_agreements: () => ({ data: { id: 'ba_2', metadata: { dd: { invoicing_mode: 'annual' } } }, error: null }),
  });
  assert.equal(await shouldSuppressAnnualInvoice({ billing_agreement_id: 'ba_2' }, { db: annualDb }), false);
});

test('shouldSuppressAnnualInvoice: FAIL CLOSED — lookup errors and missing agreements THROW (callers must withhold the annual invoice)', async () => {
  // Operational db error → throw, never false (false would raise an annual
  // invoice for a possibly per-instalment member).
  const errDb = fakeDb({
    membership_billing_agreements: () => ({ data: null, error: { code: '57014', message: 'boom' } }),
  });
  await assert.rejects(
    () => shouldSuppressAnnualInvoice({ billing_agreement_id: 'ba_x' }, { db: errDb }),
    /suppression check failed/,
  );
  // Linked agreement row missing → indeterminate → throw.
  const goneDb = fakeDb({
    membership_billing_agreements: () => ({ data: null, error: null }),
  });
  await assert.rejects(
    () => shouldSuppressAnnualInvoice({ billing_agreement_id: 'ba_gone' }, { db: goneDb }),
    /not found/,
  );
});

test('shouldSuppressAnnualInvoice: only explicit pre-migration schema errors preserve legacy behaviour (false)', async () => {
  for (const code of ['42P01', '42703']) {
    const db = fakeDb({
      membership_billing_agreements: () => ({ data: null, error: { code, message: 'relation/column missing' } }),
    });
    assert.equal(await shouldSuppressAnnualInvoice({ billing_agreement_id: 'ba_x' }, { db }), false);
  }
});

test('annualInvoiceSuppressionDecision (public fee path): per-instalment row suppresses; lookup failure suppresses indeterminately; annual row does not', async () => {
  // Linked per-instalment history row → the route must NOT mint an annual invoice.
  const perInstDb = fakeDb({
    membership_billing_agreements: () => ({ data: perInstalmentAgreement(), error: null }),
  });
  assert.deepEqual(
    await annualInvoiceSuppressionDecision({ billing_agreement_id: 'ba_1' }, { db: perInstDb }),
    { suppress: true },
  );
  // Lookup error → fail closed WITHOUT throwing (charge already succeeded).
  const errDb = fakeDb({
    membership_billing_agreements: () => ({ data: null, error: { code: '57014', message: 'boom' } }),
  });
  const failed = await annualInvoiceSuppressionDecision({ billing_agreement_id: 'ba_1' }, { db: errDb });
  assert.equal(failed.suppress, true);
  assert.equal(failed.indeterminate, true);
  assert.match(failed.error, /suppression check failed/);
  // Annual-mode row and unlinked row → invoice proceeds as today.
  const annualDb = fakeDb({
    membership_billing_agreements: () => ({ data: { id: 'ba_2', metadata: { card: { invoicing_mode: 'annual' } } }, error: null }),
  });
  assert.deepEqual(await annualInvoiceSuppressionDecision({ billing_agreement_id: 'ba_2' }, { db: annualDb }), { suppress: false });
  assert.deepEqual(await annualInvoiceSuppressionDecision({ billing_agreement_id: null }, { db: errDb }), { suppress: false });
});

// ---------------------------------------------------------------------------
// GC DD per-instalment posting
// ---------------------------------------------------------------------------

// gocardless_payments handler with CAS claim semantics over one row.
function gcPaymentStore(initial) {
  const store = { row: { tenant_id: 't1', environment: 'live', status: 'confirmed',
    gocardless_mandate_id: 'MD1', amount_minor: 1000, currency: 'GBP', ...initial } };
  store.handler = (state) => {
    if (state.op === 'update') {
      if (state.ors.length > 0) {
        // CAS claim: or() encodes null/in(...) — evaluate against the row.
        const status = store.row.accounting_sync_status;
        const expr = state.ors[0];
        const allowed = expr.includes('is.null') && (status == null)
          ? true
          : (expr.match(/in\.\(([^)]*)\)/)?.[1] || '').split(',').includes(status);
        if (!allowed) return { data: state.selectAfterWrite ? [] : null, error: null };
      }
      Object.assign(store.row, state.payload);
      return { data: state.selectAfterWrite ? [{ ...store.row }] : null, error: null };
    }
    return { data: { ...store.row }, error: null };
  };
  return store;
}

const gcAgreement = {
  id: 'ba_1', tenant_id: 't1', member_id: 'm1',
  provider: 'gocardless', environment: 'live', gocardless_mandate_id: 'MD1',
  metadata: { dd: { invoicing_mode: 'per_instalment', config_id: 'cfg1', tier_label: 'Standard', membership_year: '2026-27', currency: 'GBP' } },
};

test('postDdInstalmentToAccounting: per-instalment mode mints a paid invoice with a deterministic idempotency key', async () => {
  const providerCalls = [];
  const store = gcPaymentStore({ id: 'pay_1', gocardless_payment_id: 'PM123', accounting_sync_status: null });
  const db = fakeDb({ ...contextHandlers, gocardless_payments: store.handler });
  const outcome = await postDdInstalmentToAccounting({
    agreement: gcAgreement,
    paymentRow: { id: 'pay_1', amount_minor: 1000, gocardless_payment_id: 'PM123', accounting_sync_status: null },
  }, { db, stripe: stripeEvidenceClient(stripeEvidence('in_123')), getProvider: async () => fakeProvider(providerCalls) });

  assert.equal(outcome.status, 'posted');
  assert.equal(providerCalls.length, 1);
  const args = providerCalls[0];
  assert.equal(args.finalCost, 10);
  assert.equal(args.markAsPaid, true);
  assert.equal(args.vatRate, '20% (VAT on Income)');
  assert.equal(args.nominalCode, '4000');
  assert.equal(args.organizationName, 'Ada Lovelace');
  assert.equal(args.bankAccountSettingKey, 'xero_gocardless_bank_account_code');
  assert.equal(args.idempotencyKey, 'mii-gc-PM123', 'provider-side idempotency key derived from the payment id');
  assert.equal(args.paymentIdempotencyKey, 'mii-gc-PM123-pay', 'separate deterministic key for the payment request');
  assert.equal(args.strictBankAccount, true, 'GC rail must never fall back to the Stripe bank account');
  assert.equal(args.stripePaymentIntentId, null, 'GoCardless reference is not a Stripe PaymentIntent');
  assert.equal(args.paymentReference, 'GoCardless DD: PM123');
  assert.equal(store.row.accounting_sync_status, 'posted');
  assert.equal(store.row.accounting_invoice_id, 'INV-ID-1');
  assert.equal(store.row.xero_invoice_number, 'INV-001');
});

test('postDdInstalmentToAccounting: posted row skipped; linked-but-unposted row re-applies payment only (never re-mints)', async () => {
  const createCalls = [];
  const applyCalls = [];
  const provider = fakeProvider(createCalls, { applyCalls });
  const skipped = await postDdInstalmentToAccounting({
    agreement: gcAgreement, paymentRow: { id: 'p1', accounting_sync_status: 'posted' },
  }, { db: fakeDb({}), getProvider: async () => provider });
  assert.equal(skipped.status, 'skipped');

  const store = gcPaymentStore({ id: 'p2', gocardless_payment_id: 'PM1', accounting_sync_status: 'invoice_unpaid', accounting_invoice_id: 'INV-OLD' });
  const db = fakeDb({ ...contextHandlers, gocardless_payments: store.handler });
  const repaired = await postDdInstalmentToAccounting({
    agreement: gcAgreement,
    paymentRow: { id: 'p2', accounting_sync_status: 'invoice_unpaid', accounting_invoice_id: 'INV-OLD', amount_minor: 1000, gocardless_payment_id: 'PM1' },
  }, { db, getProvider: async () => provider });
  assert.equal(repaired.status, 'posted');
  assert.equal(createCalls.length, 0, 'no new invoice minted');
  assert.equal(applyCalls.length, 1, 'payment applied to the existing invoice');
  assert.equal(applyCalls[0].invoiceId, 'INV-OLD');
  assert.equal(applyCalls[0].idempotencyKey, 'mii-gc-PM1-pay', 'crash-after-payment retries replay via the same payment key');
  assert.equal(applyCalls[0].strictBankAccount, true);
  assert.equal(store.row.accounting_sync_status, 'posted');
});

test('postDdInstalmentToAccounting: invoice created but payment NOT recorded → invoice_unpaid with linkage (not posted)', async () => {
  const providerCalls = [];
  const store = gcPaymentStore({ id: 'p4', gocardless_payment_id: 'PM4', accounting_sync_status: 'failed' });
  const db = fakeDb({ ...contextHandlers, gocardless_payments: store.handler });
  const outcome = await postDdInstalmentToAccounting({
    agreement: gcAgreement,
    paymentRow: { id: 'p4', accounting_sync_status: 'failed', amount_minor: 1000, gocardless_payment_id: 'PM4' },
  }, { db, getProvider: async () => fakeProvider(providerCalls, { paymentRecorded: false }) });
  assert.equal(outcome.status, 'invoice_unpaid');
  assert.equal(store.row.accounting_sync_status, 'invoice_unpaid');
  assert.equal(store.row.accounting_invoice_id, 'INV-ID-1', 'linkage persisted for the payment-application retry');
  assert.match(store.row.accounting_sync_error, /payment not recorded/);
});

test('postDdInstalmentToAccounting: concurrent callers — only the CAS winner talks to the provider', async () => {
  const providerCalls = [];
  const store = gcPaymentStore({ id: 'p5', gocardless_payment_id: 'PM5', accounting_sync_status: null });
  const db = fakeDb({ ...contextHandlers, gocardless_payments: store.handler });
  const deps = { db, getProvider: async () => fakeProvider(providerCalls) };
  const paymentRow = { id: 'p5', amount_minor: 1000, gocardless_payment_id: 'PM5' };
  const [a, b] = await Promise.all([
    postDdInstalmentToAccounting({ agreement: gcAgreement, paymentRow }, deps),
    postDdInstalmentToAccounting({ agreement: gcAgreement, paymentRow }, deps),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, ['posted', 'skipped']);
  assert.equal(providerCalls.length, 1, 'exactly one provider invoice-create call');
});

test('postDdInstalmentToAccounting: stale posting claim only reclaimable with reclaimStale', async () => {
  const providerCalls = [];
  const store = gcPaymentStore({ id: 'p6', gocardless_payment_id: 'PM6', accounting_sync_status: 'posting' });
  const db = fakeDb({ ...contextHandlers, gocardless_payments: store.handler });
  const paymentRow = { id: 'p6', amount_minor: 1000, gocardless_payment_id: 'PM6', accounting_sync_status: 'posting' };
  const noReclaim = await postDdInstalmentToAccounting({ agreement: gcAgreement, paymentRow }, { db, getProvider: async () => fakeProvider(providerCalls) });
  assert.equal(noReclaim.status, 'skipped');
  assert.equal(providerCalls.length, 0);
  const reclaimed = await postDdInstalmentToAccounting({ agreement: gcAgreement, paymentRow }, { db, getProvider: async () => fakeProvider(providerCalls), reclaimStale: true });
  assert.equal(reclaimed.status, 'posted');
  assert.equal(providerCalls.length, 1);
  assert.equal(providerCalls[0].idempotencyKey, 'mii-gc-PM6', 'same key as the crashed attempt — provider dedupes');
  assert.equal(providerCalls[0].paymentIdempotencyKey, 'mii-gc-PM6-pay', 'payment key also replays — crash-after-payment cannot double-pay');
});

test('postDdInstalmentToAccounting: provider failure stamps failed status with error', async () => {
  const store = gcPaymentStore({ id: 'p3', gocardless_payment_id: 'PM9', accounting_sync_status: null });
  const db = fakeDb({ ...contextHandlers, gocardless_payments: store.handler });
  const outcome = await postDdInstalmentToAccounting({
    agreement: gcAgreement,
    paymentRow: { id: 'p3', amount_minor: 1000, gocardless_payment_id: 'PM9' },
  }, {
    db,
    getProvider: async () => ({ name: 'xero', async createMembershipInvoice() { throw new Error('xero down'); } }),
  });
  assert.equal(outcome.status, 'failed');
  assert.equal(store.row.accounting_sync_status, 'failed');
  assert.match(store.row.accounting_sync_error, /xero down/);
});

// ---------------------------------------------------------------------------
// Stripe per-instalment posting (idempotency store)
// ---------------------------------------------------------------------------

test('postStripeInstalmentInvoice: first attempt claims via conflict-ignoring upsert, mints invoice with idempotency key, stamps posted', async () => {
  const providerCalls = [];
  const store = instalmentStore();
  const log = [];
  const db = fakeDb({ ...contextHandlers, membership_instalment_invoices: store.handler }, log);

  const outcome = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement(),
    plan: { id: 'plan1' },
    stripeInvoiceId: 'in_123',
    stripeInvoice: stripeEvidence('in_123'),
    amountMinor: 1000,
    currency: 'GBP',
  }, { db, stripe: stripeEvidenceClient(stripeEvidence('in_123')), getProvider: async () => fakeProvider(providerCalls) });

  assert.equal(outcome.status, 'posted');
  assert.equal(providerCalls.length, 1);
  assert.equal(providerCalls[0].finalCost, 10);
  assert.equal(providerCalls[0].markAsPaid, true);
  assert.equal(providerCalls[0].invoicingAddress, '1 Checkout Road\nLondon\nSW1A 1AA\nGB');
  assert.equal(providerCalls[0].idempotencyKey, 'mii-stripe-in_123');
  assert.equal(providerCalls[0].paymentIdempotencyKey, 'mii-stripe-in_123-pay');
  assert.equal(providerCalls[0].stripePaymentIntentId, 'pi_monthly123');
  assert.equal(providerCalls[0].paymentReference, 'Stripe invoice: in_123');
  assert.equal(store.row.accounting_sync_status, 'posted');
  assert.equal(store.row.accounting_invoice_id, 'INV-ID-1');
  assert.equal(store.row.external_payment_id, 'in_123');
  const miiCalls = log.filter((c) => c.table === 'membership_instalment_invoices');
  assert.equal(miiCalls.some((c) => c.op === 'insert'), false, 'must not use bare insert that emits 23505');
  assert.equal(miiCalls[0].op, 'upsert');
  assert.deepEqual(miiCalls[0].options, { onConflict: 'provider,external_payment_id', ignoreDuplicates: true });
  assert.equal(miiCalls[0].selectAfterWrite, true);
  assert.equal(miiCalls.some((c) => c.op === 'select'), false, 'first-time claim returns row without extra follow-up read');
});

test('postStripeInstalmentInvoice: database error on initial claim upsert fails loudly without calling accounting', async () => {
  const providerCalls = [];
  const db = fakeDb({
    ...contextHandlers,
    membership_instalment_invoices: () => ({ data: null, error: { code: '42P01', message: 'relation does not exist' } }),
  });

  const outcome = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement(),
    plan: { id: 'plan1' },
    stripeInvoiceId: 'in_err',
    stripeInvoice: stripeEvidence('in_err'),
    amountMinor: 1000,
    currency: 'GBP',
  }, { db, stripe: stripeEvidenceClient(stripeEvidence('in_err')), getProvider: async () => fakeProvider(providerCalls) });

  assert.equal(outcome.status, 'failed');
  assert.match(outcome.reason, /instalment row insert failed: relation does not exist/);
  assert.equal(providerCalls.length, 0);
});

test('postStripeInstalmentInvoice: missing payment evidence is a recoverable failed row and never calls accounting', async () => {
  const providerCalls = [];
  const store = instalmentStore();
  const db = fakeDb({ ...contextHandlers, membership_instalment_invoices: store.handler });
  const outcome = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_no_pi',
    stripeInvoice: stripeEvidence('in_no_pi', null), amountMinor: 1000,
  }, { db, stripe: stripeEvidenceClient(stripeEvidence('in_no_pi', null)), getProvider: async () => fakeProvider(providerCalls) });
  assert.equal(outcome.status, 'failed');
  assert.equal(providerCalls.length, 0);
  assert.equal(store.row.accounting_sync_status, 'failed');
  assert.match(store.row.accounting_sync_error, /PaymentIntent evidence is missing/);
});

test('postStripeInstalmentInvoice: replay of a posted instalment returns durable linkage without re-minting', async () => {
  const providerCalls = [];
  const store = instalmentStore();
  store.row = { id: 'row1', accounting_sync_status: 'posted', accounting_invoice_id: 'INV-ID-1' };
  const log = [];
  const db = fakeDb({ membership_instalment_invoices: store.handler }, log);
  const outcome = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement(),
    stripeInvoiceId: 'in_123',
    stripeInvoice: stripeEvidence('in_123'),
    amountMinor: 1000,
  }, { db, getProvider: async () => fakeProvider(providerCalls) });
  assert.equal(outcome.status, 'posted');
  assert.equal(outcome.replayed, true);
  assert.equal(outcome.invoiceId, 'INV-ID-1');
  assert.equal(providerCalls.length, 0);
  const miiCalls = log.filter((c) => c.table === 'membership_instalment_invoices');
  assert.equal(miiCalls.some((c) => c.op === 'insert'), false, 'replay must not use bare insert');
  assert.equal(miiCalls[0].op, 'upsert');
  assert.deepEqual(miiCalls[0].options, { onConflict: 'provider,external_payment_id', ignoreDuplicates: true });
});

test('postStripeInstalmentInvoice: concurrent duplicate deliveries — only one provider create', async () => {
  const providerCalls = [];
  const store = instalmentStore();
  const db = fakeDb({ ...contextHandlers, membership_instalment_invoices: store.handler });
  const deps = { db, stripe: stripeEvidenceClient(stripeEvidence('in_c1')), getProvider: async () => fakeProvider(providerCalls) };
  const args = {
    agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_c1',
    stripeInvoice: stripeEvidence('in_c1'), amountMinor: 1000,
  };
  const [a, b] = await Promise.all([
    postStripeInstalmentInvoice(args, deps),
    postStripeInstalmentInvoice(args, deps),
  ]);
  // Loser hit either the unique-key insert conflict or the CAS (status is
  // 'posting' for the winner) — both surface as skipped, never a 2nd create.
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, ['posted', 'skipped']);
  assert.equal(providerCalls.length, 1);
});

test('postStripeInstalmentInvoice: failed attempt stamps failed; retry succeeds without duplicating', async () => {
  const store = instalmentStore();
  const db = fakeDb({ ...contextHandlers, membership_instalment_invoices: store.handler });

  const failing = { name: 'xero', async createMembershipInvoice() { throw new Error('provider down'); } };
  const first = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_9', stripeInvoice: stripeEvidence('in_9'), amountMinor: 1000,
  }, { db, stripe: stripeEvidenceClient(stripeEvidence('in_9')), getProvider: async () => failing });
  assert.equal(first.status, 'failed');
  assert.equal(store.row.accounting_sync_status, 'failed');
  assert.match(store.row.accounting_sync_error, /provider down/);

  const calls = [];
  const second = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_9', stripeInvoice: stripeEvidence('in_9'), amountMinor: 1000,
  }, { db, stripe: stripeEvidenceClient(stripeEvidence('in_9')), getProvider: async () => fakeProvider(calls) });
  assert.equal(second.status, 'posted');
  assert.equal(calls.length, 1);
  assert.equal(store.row.accounting_sync_status, 'posted');
});

test('postStripeInstalmentInvoice: unpaid invoice → invoice_unpaid; retry applies payment only', async () => {
  const store = instalmentStore();
  const db = fakeDb({ ...contextHandlers, membership_instalment_invoices: store.handler });

  const createCalls = [];
  const first = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_u1', stripeInvoice: stripeEvidence('in_u1'), amountMinor: 1000,
  }, { db, stripe: stripeEvidenceClient(stripeEvidence('in_u1')), getProvider: async () => fakeProvider(createCalls, { paymentRecorded: false }) });
  assert.equal(first.status, 'invoice_unpaid');
  assert.equal(store.row.accounting_sync_status, 'invoice_unpaid');
  assert.equal(store.row.accounting_invoice_id, 'INV-ID-1');

  const applyCalls = [];
  const retryCreates = [];
  const second = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_u1', stripeInvoice: stripeEvidence('in_u1'), amountMinor: 1000,
  }, { db, stripe: stripeEvidenceClient(stripeEvidence('in_u1')), getProvider: async () => fakeProvider(retryCreates, { applyCalls }) });
  assert.equal(second.status, 'posted');
  assert.equal(retryCreates.length, 0, 'no second invoice created');
  assert.equal(applyCalls.length, 1, 'payment applied to the existing invoice');
  assert.equal(applyCalls[0].invoiceId, 'INV-ID-1');
  assert.equal(applyCalls[0].idempotencyKey, 'mii-stripe-in_u1-pay', 'payment retry carries the same deterministic key');
  assert.equal(applyCalls[0].stripePaymentIntentId, 'pi_monthly123');
  assert.equal(applyCalls[0].paymentReference, 'Stripe invoice: in_u1');
  assert.equal(store.row.accounting_sync_status, 'posted');
});

test('postStripeInstalmentInvoice: stale posting row reclaimable only with reclaimStale', async () => {
  const store = instalmentStore();
  store.row = { id: 'row1', accounting_sync_status: 'posting', external_payment_id: 'in_s1', updated_at: '2020-01-01T00:00:00Z' };
  const db = fakeDb({ ...contextHandlers, membership_instalment_invoices: store.handler });
  const calls = [];
  const held = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_s1', stripeInvoice: stripeEvidence('in_s1'), amountMinor: 1000,
  }, { db, stripe: stripeEvidenceClient(stripeEvidence('in_s1')), getProvider: async () => fakeProvider(calls) });
  assert.equal(held.status, 'skipped');
  assert.equal(calls.length, 0);
  const reclaimed = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_s1', stripeInvoice: stripeEvidence('in_s1'), amountMinor: 1000,
  }, { db, stripe: stripeEvidenceClient(stripeEvidence('in_s1')), getProvider: async () => fakeProvider(calls), reclaimStale: true });
  assert.equal(reclaimed.status, 'posted');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].idempotencyKey, 'mii-stripe-in_s1');
});

for (const race of ['fresh', 'renewed-after-read']) {
  test(`Stripe accounting sweep cannot steal a ${race} posting claim`, async () => {
    const store = instalmentStore();
    store.row = { id: 'row1', accounting_sync_status: 'posting', external_payment_id: 'in_s1',
      updated_at: race === 'fresh' ? new Date().toISOString() : '2020-01-01T00:00:00Z' };
    const db = fakeDb({ ...contextHandlers, membership_instalment_invoices: state => {
      if (race === 'renewed-after-read' && state.op === 'update') store.row.updated_at = new Date().toISOString();
      return store.handler(state);
    } });
    const calls = [];
    const result = await postStripeInstalmentInvoice({
      agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_s1',
      stripeInvoice: stripeEvidence('in_s1'), amountMinor: 1000,
    }, { db, reclaimStale: true, stripe: stripeEvidenceClient(stripeEvidence('in_s1')),
      getProvider: async () => fakeProvider(calls) });
    assert.equal(result.status, 'skipped');
    assert.equal(calls.length, 0);
    assert.equal(store.row.accounting_sync_status, 'posting');
  });
}

test('postStripeInstalmentInvoice: annual-mode agreement is skipped untouched', async () => {
  const outcome = await postStripeInstalmentInvoice({
    agreement: { id: 'ba', tenant_id: 't1', metadata: { card: { invoicing_mode: 'annual' } } },
    stripeInvoiceId: 'in_1',
    amountMinor: 1000,
  }, { db: fakeDb({}), getProvider: async () => { throw new Error('should not be called'); } });
  assert.equal(outcome.status, 'skipped');
});

for (const providerName of ['xero', 'quickbooks']) {
  for (const linked of [false, true]) {
    test(`${providerName}: test Stripe agreement and provider evidence cannot create or pay real accounting (${linked ? 'retry' : 'new'})`, async () => {
      const store = instalmentStore();
      if (linked) store.row = { id: 'row1', accounting_sync_status: 'invoice_unpaid',
        accounting_invoice_id: 'KEEP-AUDIT-INVOICE', external_payment_id: 'in_test' };
      const calls = [], applyCalls = [];
      const provider = { ...fakeProvider(calls, { applyCalls }), name: providerName,
        getRawAccessToken: async () => ({ environment: 'production' }) };
      const invoice = { ...stripeEvidence('in_test'), livemode: false };
      const agreement = perInstalmentAgreement({ environment: 'test' });
      const original = structuredClone(agreement);
      const result = await postStripeInstalmentInvoice({
        agreement, stripeInvoiceId: invoice.id, stripeInvoice: invoice, amountMinor: 1000,
      }, { db: fakeDb({ ...contextHandlers, membership_instalment_invoices: store.handler }),
        stripe: stripeEvidenceClient(invoice), getProvider: async () => provider, reclaimStale: true });
      assert.equal(result.status, 'failed');
      assert.match(result.reason, /mode does not match/);
      assert.equal(calls.length + applyCalls.length, 0);
      if (linked) assert.equal(store.row.accounting_invoice_id, 'KEEP-AUDIT-INVOICE');
      assert.deepEqual(agreement, original, 'consent/provider evidence is not rewritten');
    });
  }
}

for (const variant of ['test invoice', 'test PI', 'missing invoice mode', 'missing PI mode', 'missing agreement mode', 'plan mismatch', 'webhook mismatch']) {
  test(`Stripe mode authority fails closed: ${variant}`, async () => {
    const invoice = stripeEvidence('in_modes');
    const agreement = perInstalmentAgreement();
    const plan = { environment: 'live' };
    const webhook = { ...invoice };
    if (variant === 'test invoice') invoice.livemode = false;
    if (variant === 'missing invoice mode') delete invoice.livemode;
    if (variant === 'missing agreement mode') delete agreement.environment;
    if (variant === 'plan mismatch') plan.environment = 'test';
    if (variant === 'webhook mismatch') webhook.livemode = false;
    const stripe = stripeEvidenceClient(invoice);
    if (variant === 'test PI' || variant === 'missing PI mode') {
      const retrieve = stripe.paymentIntents.retrieve;
      stripe.paymentIntents.retrieve = async id => {
        const pi = await retrieve(id);
        if (variant === 'test PI') pi.livemode = false;
        else delete pi.livemode;
        return pi;
      };
    }
    const calls = [];
    const store = instalmentStore();
    const result = await postStripeInstalmentInvoice({
      agreement, plan, stripeInvoiceId: invoice.id, stripeInvoice: webhook, amountMinor: 1000,
    }, { db: fakeDb({ ...contextHandlers, membership_instalment_invoices: store.handler }),
      stripe, getProvider: async () => fakeProvider(calls) });
    assert.equal(result.status, 'failed');
    assert.match(result.reason, /mode|environment/);
    assert.equal(calls.length, 0);
  });
}

test('test Stripe instalments can use genuine isolated QuickBooks sandbox, not live accounting', async () => {
  const calls = [], store = instalmentStore();
  const invoice = { ...stripeEvidence('in_sandbox'), livemode: false };
  const result = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement({ environment: 'test' }),
    stripeInvoiceId: invoice.id, stripeInvoice: invoice, amountMinor: 1000,
  }, { db: fakeDb({ ...contextHandlers, membership_instalment_invoices: store.handler }),
    stripe: stripeEvidenceClient(invoice), getProvider: async () => ({
      ...fakeProvider(calls), name: 'quickbooks',
      getRawAccessToken: async () => ({ environment: 'sandbox' }),
    }) });
  assert.equal(result.status, 'posted');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].expectedProviderContext, { environment: 'sandbox', quickbooks_realm_id: undefined });
});

for (const accountingEnvironment of ['sandbox', undefined, 'unrecognised']) {
  test(`live Stripe source fails closed on incompatible/unknown QuickBooks mode ${accountingEnvironment}`, async () => {
    const calls = [], store = instalmentStore();
    const result = await postStripeInstalmentInvoice({
      agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_destination_mode', amountMinor: 1000,
    }, { db: fakeDb({ ...contextHandlers, membership_instalment_invoices: store.handler }),
      stripe: stripeEvidenceClient(stripeEvidence('in_destination_mode')),
      getProvider: async () => ({ ...fakeProvider(calls), name: 'quickbooks',
        getRawAccessToken: async () => ({ environment: accountingEnvironment }) }) });
    assert.equal(result.status, 'failed');
    assert.match(result.reason, /mode does not match/);
    assert.equal(calls.length, 0);
  });
}

test('skipped test ledger cannot be reclaimed by reconciliation, even with live-looking caller evidence', async () => {
  const store = instalmentStore();
  store.row = { id: 'row1', accounting_sync_status: 'skipped', accounting_invoice_id: 'REVERSED-AUDIT-ID' };
  const before = structuredClone(store.row);
  const calls = [];
  const result = await postStripeInstalmentInvoice({
    agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_skipped', amountMinor: 1000,
  }, { db: fakeDb({ membership_instalment_invoices: store.handler }),
    stripe: stripeEvidenceClient(stripeEvidence('in_skipped')),
    getProvider: async () => fakeProvider(calls), reclaimStale: true });
  assert.equal(result.status, 'skipped');
  assert.equal(calls.length, 0);
  assert.deepEqual(store.row, before);
});

for (const identity of [null,
  { first_name: 'Deleted', last_name: 'Member', email: 'deleted_id@deleted.local' },
  { first_name: 'Deleted', last_name: 'Member', email: 'otherwise-real@example.com' },
  { first_name: 'Ada', last_name: 'Lovelace', email: 'DELETED_id@DELETED.LOCAL' },
  { first_name: '', last_name: '', email: 'ada@example.com' },
  { first_name: 'Ada', last_name: 'Lovelace', email: null },
]) {
  for (const linked of [false, true]) {
    test(`missing/deleted member blocks both invoice and payment-only retry: ${JSON.stringify(identity)}, linked=${linked}`, async () => {
      const store = instalmentStore();
      if (linked) store.row = { id: 'row1', accounting_sync_status: 'invoice_unpaid',
        accounting_invoice_id: 'KEEP', accounting_invoice_number: 'KEEP-NUMBER' };
      const calls = [], applyCalls = [], log = [];
      const db = fakeDb({ ...contextHandlers, member: () => ({ data: identity, error: null }),
        membership_instalment_invoices: store.handler }, log);
      const result = await postStripeInstalmentInvoice({
        agreement: perInstalmentAgreement(), stripeInvoiceId: 'in_identity', amountMinor: 1000,
      }, { db, stripe: stripeEvidenceClient(stripeEvidence('in_identity')),
        getProvider: async () => fakeProvider(calls, { applyCalls }), reclaimStale: true });
      assert.equal(result.status, 'failed');
      assert.match(result.reason, /identity/);
      assert.equal(calls.length + applyCalls.length, 0);
      assert.deepEqual(log.find(row => row.table === 'member').filters, { id: 'm1', tenant_id: 't1' });
      if (linked) {
        assert.equal(store.row.accounting_invoice_id, 'KEEP');
        assert.equal(store.row.accounting_invoice_number, 'KEEP-NUMBER');
      }
    });
  }
}

test('missing tenant identity lookup fails before member query; organization lookup is tenant-scoped too', async () => {
  const log = [], db = fakeDb({ organization: () => ({ data: null, error: null }) }, log);
  await assert.rejects(resolveInstalmentInvoiceContext({
    agreement: { member_id: 'm1' }, snapshot: {}, db,
  }), /workspace is required/);
  assert.equal(log.length, 0);
  await assert.rejects(resolveInstalmentInvoiceContext({
    agreement: { organization_id: 'org', tenant_id: 't1' }, snapshot: {}, db,
  }), /identity not found/);
  assert.deepEqual(log[0].filters, { id: 'org', tenant_id: 't1' });
});

for (const providerName of ['xero', 'quickbooks']) {
  for (const variant of ['sandbox source', 'canonical sandbox', 'missing mode', 'missing canonical', 'deleted member', 'missing member', 'wrong tenant', 'wrong mandate']) {
    test(`${providerName}: GC reconcile linked retry rejects ${variant} before accounting writes`, async () => {
      const store = gcPaymentStore({ id: 'gc-safety', gocardless_payment_id: 'PMsafety',
        accounting_sync_status: 'invoice_unpaid', accounting_invoice_id: 'KEEP-GC' });
      const agreement = structuredClone(gcAgreement);
      if (variant === 'sandbox source') { agreement.environment = 'sandbox'; store.row.environment = 'sandbox'; }
      if (variant === 'canonical sandbox') store.row.environment = 'sandbox';
      if (variant === 'missing mode') delete agreement.environment;
      if (variant === 'wrong tenant') store.row.tenant_id = 'other-tenant';
      if (variant === 'wrong mandate') store.row.gocardless_mandate_id = 'MDother';
      const expectedPayment = { id: 'gc-safety', amount_minor: 1000, gocardless_payment_id: 'PMsafety' };
      const calls = [], applyCalls = [];
      const db = fakeDb({ ...contextHandlers,
        ...(variant === 'deleted member' ? { member: () => ({ data: { first_name: 'Deleted', last_name: 'Member', email: 'deleted_x@deleted.local' } }) } : {}),
        ...(variant === 'missing member' ? { member: () => ({ data: null }) } : {}),
        gocardless_payments: variant === 'missing canonical'
          ? state => state.op === 'select' ? { data: null } : store.handler(state) : store.handler,
      });
      const result = await postDdInstalmentToAccounting({ agreement, paymentRow: expectedPayment }, {
        db, reclaimStale: true, getProvider: async () => ({
          ...fakeProvider(calls, { applyCalls }), name: providerName,
          getRawAccessToken: async () => ({ environment: 'production' }),
        }),
      });
      assert.equal(result.status, 'failed');
      assert.equal(calls.length + applyCalls.length, 0);
      assert.equal(store.row.accounting_invoice_id, 'KEEP-GC');
    });
  }
}

test('GC explicitly skipped ledger is not revived by direct reconciliation', async () => {
  const paymentRow = { id: 'skip-gc', accounting_sync_status: 'skipped', accounting_invoice_id: 'KEEP' };
  const original = structuredClone(paymentRow);
  const result = await postDdInstalmentToAccounting({
    agreement: { ...gcAgreement, environment: 'sandbox' }, paymentRow,
  }, { db: fakeDb({}), reclaimStale: true,
    getProvider: () => assert.fail('explicitly skipped source cannot invoke provider') });
  assert.equal(result.status, 'skipped');
  assert.deepEqual(paymentRow, original);
});

test('GC sandbox app testing can post confirmed canonical payments to genuine QuickBooks sandbox', async () => {
  const store = gcPaymentStore({ id: 'gc-sandbox', gocardless_payment_id: 'PMsandbox', environment: 'sandbox' });
  const calls = [];
  const result = await postDdInstalmentToAccounting({
    agreement: { ...gcAgreement, environment: 'sandbox' }, paymentRow: { ...store.row },
  }, { db: fakeDb({ ...contextHandlers, gocardless_payments: store.handler }),
    getProvider: async () => ({ ...fakeProvider(calls), name: 'quickbooks',
      getRawAccessToken: async () => ({ environment: 'sandbox', realmId: 'sandbox-company' }) }) });
  assert.equal(result.status, 'posted');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].expectedProviderContext, { environment: 'sandbox', quickbooks_realm_id: 'sandbox-company' });
});

for (const variant of ['live', 'test source', 'test canonical', 'missing canonical', 'deleted member', 'skipped ledger', 'excess amount']) {
  test(`GC arrears per-period accounting validates original provider evidence: ${variant}`, async () => {
    const store = gcPaymentStore({ id: 'gc-arrears', gocardless_payment_id: 'PMarrears' });
    const agreement = structuredClone(gcAgreement);
    if (variant === 'test source') agreement.environment = 'sandbox';
    if (variant === 'test canonical') store.row.environment = 'sandbox';
    if (variant === 'skipped ledger') store.row.accounting_sync_status = 'skipped';
    const calls = [];
    const db = fakeDb({ ...contextHandlers,
      ...(variant === 'deleted member' ? { member: () => ({ data: {
        first_name: 'Deleted', last_name: 'Member', email: 'deleted_x@deleted.local',
      } }) } : {}),
      gocardless_payments: variant === 'missing canonical' ? () => ({ data: null }) : store.handler,
    });
    const post = () => postDdArrearsPeriodToAccounting({
      agreement, amountMinor: variant === 'excess amount' ? 1001 : 500,
      externalReference: 'PMarrears:arrears:period1',
    }, { db, getProvider: async () => fakeProvider(calls) });
    if (variant === 'live') {
      assert.equal((await post()).status, 'posted');
      assert.equal(calls.length, 1);
      assert.equal(calls[0].finalCost, 5);
      assert.equal(calls[0].idempotencyKey, 'mii-gc-arrears-PMarrears:arrears:period1');
    } else {
      await assert.rejects(post, /mode|identity|evidence|skipped|exceeds/);
      assert.equal(calls.length, 0);
    }
  });
}

test('live linked Stripe retries do not depend on mutable/new invoice address configuration', async () => {
  const store = instalmentStore(), calls = [], applyCalls = [];
  store.row = { id: 'retry-address', accounting_sync_status: 'invoice_unpaid', accounting_invoice_id: 'KEEP' };
  const agreement = perInstalmentAgreement();
  delete agreement.metadata.stripe_billing_address;
  const result = await postStripeInstalmentInvoice({
    agreement, stripeInvoiceId: 'in_retry_address', amountMinor: 1000,
  }, { db: fakeDb({ ...contextHandlers, membership_instalment_invoices: store.handler }),
    stripe: stripeEvidenceClient(stripeEvidence('in_retry_address')),
    getProvider: async () => fakeProvider(calls, { applyCalls }) });
  assert.equal(result.status, 'posted');
  assert.equal(calls.length, 0);
  assert.equal(applyCalls.length, 1);
});
