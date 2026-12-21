import test from 'node:test';
import assert from 'node:assert/strict';

import { diagnoseMissingInvoice } from './stripePayoutDiagnosis.js';
import { createEventInvoiceRetryHandler } from '../_routes/admin/event-invoice-retry.js';

const TENANT_ID = 'fd82da65-aab7-4a5c-85b8-b2febeb2003d';
const MEMBER_ID = '11111111-1111-4111-8111-111111111111';
const BOOKING_ID = '3f01204f-53bd-4f3f-84d3-d76a98962251';
const JOB_ID = 'db23b534-1b33-4591-8c06-9c722dc7d30e';
const GROUP_REF = 'B2-5b0f819f225019e7c16e0f18e343fe5197ea186e';

function makeDb(tables, rpcHandler = async () => ({ data: null, error: null })) {
  return {
    from(table) {
      const filters = [];
      let limitVal = null;
      const chain = {
        select() { return chain; },
        eq(col, val) { filters.push([col, val]); return chain; },
        in(col, vals) { filters.push([col, { in: vals }]); return chain; },
        order() { return chain; },
        limit(n) { limitVal = n; return chain; },
        then(resolve, reject) {
          const rows = (tables[table] || []).filter((r) =>
            filters.every(([c, v]) => (v && typeof v === 'object' && Array.isArray(v.in) ? v.in.includes(r[c]) : r[c] === v)),
          );
          const out = limitVal != null ? rows.slice(0, limitVal) : rows;
          return Promise.resolve({ data: out, error: null }).then(resolve, reject);
        },
        async maybeSingle() {
          const rows = (tables[table] || []).filter((r) =>
            filters.every(([c, v]) => (v && typeof v === 'object' && Array.isArray(v.in) ? v.in.includes(r[c]) : r[c] === v)),
          );
          return { data: rows[0] || null, error: null };
        },
      };
      return chain;
    },
    rpc: rpcHandler,
  };
}

function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  return res;
}

test('diagnoseMissingInvoice surfaces event_invoice_recovery invoice_address_required reason, steps, and retryAction', async () => {
  const db = makeDb({
    booking: [{
      id: BOOKING_ID,
      tenant_id: TENANT_ID,
      member_id: MEMBER_ID,
      booking_reference: GROUP_REF,
      booking_group_reference: GROUP_REF,
      attendee_first_name: 'Charlotte',
      attendee_last_name: 'Paul',
      attendee_email: 'charlotte.paul@plymouth.ac.uk',
      payment_method: 'account',
      status: 'confirmed',
    }],
    member: [{
      id: MEMBER_ID,
      tenant_id: TENANT_ID,
      first_name: 'Charlotte',
      last_name: 'Paul',
      email: 'charlotte.paul@plymouth.ac.uk',
    }],
    event_invoice_recovery: [{
      id: JOB_ID,
      tenant_id: TENANT_ID,
      source: 'booking',
      booking_group_reference: GROUP_REF,
      status: 'needs_review',
      reason_code: 'invoice_address_required',
      attempts: 1,
      invoice_id: null,
      invoice_number: null,
      payment_id: null,
      invoice_write_started_at: null,
      payment_write_started_at: null,
    }],
    accounting_request_queue: [],
  });

  const diag = await diagnoseMissingInvoice({
    db,
    tenantId: TENANT_ID,
    source: 'booking',
    reference: GROUP_REF,
    xeroDeps: {
      getCredentials: async () => null,
    },
  });

  assert.equal(diag.found, true);
  assert.equal(diag.contact.email, 'charlotte.paul@plymouth.ac.uk');
  assert.equal(diag.eventInvoiceRecovery?.reasonCode, 'invoice_address_required');
  assert.match(diag.eventInvoiceRecovery?.humanError || '', /complete billing address/i);
  assert.equal(diag.eventInvoiceRecovery?.actionSteps?.length, 2);
  assert.deepEqual(diag.retryAction, {
    endpoint: '/api/admin/event-invoice-retry',
    body: { source: 'booking', bookingGroupReference: GROUP_REF },
    label: 'Retry invoice now',
  });
  assert.equal(diag.recordLink?.href, `/MemberDetail?id=${MEMBER_ID}`);
});

test('diagnoseMissingInvoice omits retryAction when invoice_write_started_at is set', async () => {
  const db = makeDb({
    booking: [{
      id: BOOKING_ID,
      tenant_id: TENANT_ID,
      booking_reference: GROUP_REF,
      booking_group_reference: GROUP_REF,
      attendee_email: 'charlotte.paul@plymouth.ac.uk',
      status: 'confirmed',
    }],
    event_invoice_recovery: [{
      id: JOB_ID,
      tenant_id: TENANT_ID,
      source: 'booking',
      booking_group_reference: GROUP_REF,
      status: 'needs_review',
      reason_code: 'booking_or_lease_changed',
      attempts: 1,
      invoice_id: null,
      invoice_write_started_at: '2026-12-14T14:35:40Z',
    }],
    accounting_request_queue: [],
  });

  const diag = await diagnoseMissingInvoice({
    db,
    tenantId: TENANT_ID,
    source: 'booking',
    reference: GROUP_REF,
    xeroDeps: { getCredentials: async () => null },
  });

  assert.equal(diag.retryAction, null);
  assert.equal(diag.eventInvoiceRecovery?.writeStarted, true);
});

test('event-invoice-retry releases needs_review, runs bounded recovery, and returns invoiceNumber on success', async () => {
  const jobs = [{
    id: JOB_ID,
    tenant_id: TENANT_ID,
    source: 'booking',
    booking_group_reference: GROUP_REF,
    status: 'needs_review',
    reason_code: 'invoice_address_required',
    invoice_id: null,
    invoice_number: null,
    payment_id: null,
    invoice_write_started_at: null,
    payment_write_started_at: null,
  }];
  let releasedCalled = false;
  const db = makeDb({ event_invoice_recovery: jobs }, async (fn, args) => {
    if (fn === 'event_invoice_recovery_release_review') {
      releasedCalled = true;
      assert.equal(args.p_id, JOB_ID);
      assert.equal(args.p_tenant_id, TENANT_ID);
      jobs[0].status = 'retry';
      jobs[0].reason_code = null;
      return { data: jobs[0], error: null };
    }
    return { data: null, error: null };
  });

  const handler = createEventInvoiceRetryHandler({
    db,
    getContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID }),
    checkAdmin: async () => true,
    processRecovery: async () => {
      jobs[0].status = 'complete';
      jobs[0].invoice_id = 'xero-inv-1';
      jobs[0].invoice_number = 'INV-9999';
    },
  });

  const res = mockRes();
  await handler({ method: 'POST', body: { source: 'booking', bookingGroupReference: GROUP_REF } }, res);
  assert.equal(releasedCalled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.invoiceNumber, 'INV-9999');
});

test('event-invoice-retry refuses with 409 when invoice_write_started_at is already set', async () => {
  const db = makeDb({
    event_invoice_recovery: [{
      id: JOB_ID,
      tenant_id: TENANT_ID,
      source: 'booking',
      booking_group_reference: GROUP_REF,
      status: 'needs_review',
      reason_code: 'booking_or_lease_changed',
      invoice_id: null,
      invoice_write_started_at: '2026-12-14T14:35:40Z',
    }],
  });

  const handler = createEventInvoiceRetryHandler({
    db,
    getContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID }),
    checkAdmin: async () => true,
  });

  const res = mockRes();
  await handler({ method: 'POST', body: { source: 'booking', bookingGroupReference: GROUP_REF } }, res);
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /already started in Xero/i);
});

test('diagnoseMissingInvoice returns related organisation and group addressCandidates on invoice_address_required', async () => {
  const ORG_ID = '22222222-2222-4222-8222-222222222222';
  const GROUP_ID = '33333333-3333-4333-8333-333333333333';
  const db = makeDb({
    booking: [{
      id: BOOKING_ID,
      tenant_id: TENANT_ID,
      member_id: MEMBER_ID,
      booking_reference: GROUP_REF,
      booking_group_reference: GROUP_REF,
      attendee_first_name: 'Charlotte',
      attendee_last_name: 'Paul',
      attendee_email: 'charlotte.paul@plymouth.ac.uk',
      status: 'confirmed',
    }],
    member: [{
      id: MEMBER_ID,
      tenant_id: TENANT_ID,
      first_name: 'Charlotte',
      last_name: 'Paul',
      email: 'charlotte.paul@plymouth.ac.uk',
      organization_id: ORG_ID,
      organization_group_id: GROUP_ID,
    }],
    organization: [{
      id: ORG_ID,
      tenant_id: TENANT_ID,
      name: 'University of Plymouth',
      invoicing_email: 'finance@plymouth.ac.uk',
      organization_group_id: GROUP_ID,
    }],
    organization_group: [{
      id: GROUP_ID,
      tenant_id: TENANT_ID,
      name: 'South West Universities',
    }],
    invoicing_address_private: [{
      tenant_id: TENANT_ID,
      owner_type: 'organization',
      owner_id: ORG_ID,
      invoicing_address_line1: 'Drake Circus',
      invoicing_city: 'Plymouth',
      invoicing_postal_code: 'PL4 8AA',
      invoicing_country: 'GB',
    }],
    event_invoice_recovery: [{
      id: JOB_ID,
      tenant_id: TENANT_ID,
      source: 'booking',
      booking_group_reference: GROUP_REF,
      status: 'needs_review',
      reason_code: 'invoice_address_required',
      attempts: 1,
      invoice_id: null,
      invoice_write_started_at: null,
    }],
    accounting_request_queue: [],
  });

  const diag = await diagnoseMissingInvoice({
    db,
    tenantId: TENANT_ID,
    source: 'booking',
    reference: GROUP_REF,
    xeroDeps: { getCredentials: async () => null },
  });

  assert.equal(diag.addressCandidates.length, 2);
  const orgCandidate = diag.addressCandidates.find((c) => c.kind === 'organization');
  const groupCandidate = diag.addressCandidates.find((c) => c.kind === 'organization_group');
  assert.equal(orgCandidate?.name, 'University of Plymouth');
  assert.equal(orgCandidate?.hasCompleteAddress, true);
  assert.match(orgCandidate?.formatted || '', /Drake Circus.*Plymouth.*PL4 8AA/);
  assert.equal(groupCandidate?.name, 'South West Universities');
  assert.equal(groupCandidate?.hasCompleteAddress, false);
});

test('event-invoice-retry applies selected related organisation address to member before retrying, and rejects unrelated orgs with 403', async () => {
  const ORG_ID = '22222222-2222-4222-8222-222222222222';
  const OTHER_ORG_ID = '99999999-9999-4999-8999-999999999999';
  const upserts = [];
  const jobs = [{
    id: JOB_ID,
    tenant_id: TENANT_ID,
    source: 'booking',
    booking_group_reference: GROUP_REF,
    status: 'needs_review',
    reason_code: 'invoice_address_required',
    invoice_id: null,
    invoice_number: null,
    payment_id: null,
    invoice_write_started_at: null,
    payment_write_started_at: null,
  }];
  const baseDb = makeDb({
    booking: [{
      id: BOOKING_ID,
      tenant_id: TENANT_ID,
      member_id: MEMBER_ID,
      booking_group_reference: GROUP_REF,
    }],
    event_invoice_recovery: jobs,
  }, async (fn) => {
    if (fn === 'event_invoice_recovery_release_review') {
      jobs[0].status = 'retry';
      jobs[0].reason_code = null;
      return { data: jobs[0], error: null };
    }
    return { data: null, error: null };
  });
  const db = {
    ...baseDb,
    from(table) {
      const chain = baseDb.from(table);
      chain.upsert = async (payload) => {
        upserts.push({ table, payload });
        return { error: null };
      };
      return chain;
    },
  };

  const handler = createEventInvoiceRetryHandler({
    db,
    getContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID }),
    checkAdmin: async () => true,
    loadChoices: async () => ({
      choices: [{
        kind: 'organization',
        id: ORG_ID,
        name: 'University of Plymouth',
        invoicingAddress: {
          address: {
            invoicing_address_line1: 'Drake Circus',
            invoicing_address_line2: '',
            invoicing_city: 'Plymouth',
            invoicing_region: '',
            invoicing_postal_code: 'PL4 8AA',
            invoicing_country: 'GB',
          },
        },
      }],
    }),
    processRecovery: async () => {
      jobs[0].status = 'complete';
      jobs[0].invoice_id = 'xero-inv-2';
      jobs[0].invoice_number = 'INV-10002';
    },
  });

  // Unrelated organisation rejected with 403
  const forbiddenRes = mockRes();
  await handler({
    method: 'POST',
    body: {
      source: 'booking',
      bookingGroupReference: GROUP_REF,
      applyAddress: { sourceKind: 'organization', sourceId: OTHER_ORG_ID },
    },
  }, forbiddenRes);
  assert.equal(forbiddenRes.statusCode, 403);
  assert.equal(upserts.length, 0);

  // Related organisation address saved to member and retried cleanly
  const okRes = mockRes();
  await handler({
    method: 'POST',
    body: {
      source: 'booking',
      bookingGroupReference: GROUP_REF,
      applyAddress: { sourceKind: 'organization', sourceId: ORG_ID },
    },
  }, okRes);
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.invoiceNumber, 'INV-10002');
  assert.equal(upserts.length, 1);
  assert.equal(upserts[0].table, 'invoicing_address_private');
  assert.equal(upserts[0].payload.owner_type, 'member');
  assert.equal(upserts[0].payload.owner_id, MEMBER_ID);
  assert.equal(upserts[0].payload.invoicing_postal_code, 'PL4 8AA');
});

test('event-invoice-retry accepts inline completed address and optionally saves back to verified related organisation', async () => {
  const ORG_ID = '22222222-2222-4222-8222-222222222222';
  const upserts = [];
  const jobs = [{
    id: JOB_ID,
    tenant_id: TENANT_ID,
    source: 'booking',
    booking_group_reference: GROUP_REF,
    status: 'needs_review',
    reason_code: 'invoice_address_required',
    invoice_id: null,
    invoice_number: null,
    payment_id: null,
    invoice_write_started_at: null,
    payment_write_started_at: null,
  }];
  const baseDb = makeDb({
    booking: [{
      id: BOOKING_ID,
      tenant_id: TENANT_ID,
      member_id: MEMBER_ID,
      booking_group_reference: GROUP_REF,
    }],
    event_invoice_recovery: jobs,
  }, async (fn) => {
    if (fn === 'event_invoice_recovery_release_review') {
      jobs[0].status = 'retry';
      jobs[0].reason_code = null;
      return { data: jobs[0], error: null };
    }
    return { data: null, error: null };
  });
  const db = {
    ...baseDb,
    from(table) {
      const chain = baseDb.from(table);
      chain.upsert = async (payload) => {
        upserts.push({ table, payload });
        return { error: null };
      };
      return chain;
    },
  };

  const handler = createEventInvoiceRetryHandler({
    db,
    getContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID }),
    checkAdmin: async () => true,
    loadChoices: async () => ({
      choices: [{
        kind: 'organization',
        id: ORG_ID,
        name: 'University of Plymouth',
        invoicingAddress: {
          address: {
            invoicing_address_line1: 'Careers Service, Floor 2',
            invoicing_address_line2: '3 Endsleigh Place',
            invoicing_city: 'Plymouth',
            invoicing_region: '',
            invoicing_postal_code: 'PL4 8AA',
            invoicing_country: '',
          },
        },
      }],
    }),
    processRecovery: async () => {
      jobs[0].status = 'complete';
      jobs[0].invoice_id = 'xero-inv-3';
      jobs[0].invoice_number = 'INV-10003';
    },
  });

  const res = mockRes();
  await handler({
    method: 'POST',
    body: {
      source: 'booking',
      bookingGroupReference: GROUP_REF,
      applyAddress: {
        sourceKind: 'organization',
        sourceId: ORG_ID,
        alsoSaveToSource: true,
        address: {
          invoicing_address_line1: 'Careers Service, Floor 2',
          invoicing_address_line2: '3 Endsleigh Place',
          invoicing_city: 'Plymouth',
          invoicing_region: '',
          invoicing_postal_code: 'PL4 8AA',
          invoicing_country: 'United Kingdom',
        },
      },
    },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.invoiceNumber, 'INV-10003');
  assert.equal(upserts.length, 2);
  assert.equal(upserts[0].payload.owner_type, 'member');
  assert.equal(upserts[0].payload.invoicing_country, 'United Kingdom');
  assert.equal(upserts[1].payload.owner_type, 'organization');
  assert.equal(upserts[1].payload.owner_id, ORG_ID);
  assert.equal(upserts[1].payload.invoicing_country, 'United Kingdom');
});

test('diagnoseMissingInvoice inspects live Xero invoice for payment_creation_ambiguous and surfaces self-heal action', async () => {
  const db = makeDb({
    complex_event_booking: [{
      id: BOOKING_ID,
      tenant_id: TENANT_ID,
      member_id: MEMBER_ID,
      booking_group_reference: GROUP_REF,
      attendee_first_name: 'Huba',
      attendee_last_name: 'Khan',
      attendee_email: 'hubakhan27@yahoo.com',
      status: 'confirmed',
      payment_method: 'card',
      xero_invoice_id: null,
      accounting_invoice_id: null,
    }],
    member: [{
      id: MEMBER_ID,
      tenant_id: TENANT_ID,
      first_name: 'Huba',
      last_name: 'Khan',
      email: 'hubakhan27@yahoo.com',
    }],
    event_invoice_recovery: [{
      id: JOB_ID,
      tenant_id: TENANT_ID,
      source: 'complex_event_booking',
      booking_group_reference: GROUP_REF,
      status: 'needs_review',
      reason_code: 'payment_creation_ambiguous',
      attempts: 2,
      invoice_id: '465bf9dc-3b69-497e-873b-c9d39469e314',
      invoice_number: 'INV-10256',
      payment_id: null,
      invoice_write_started_at: '2026-12-16T21:25:49Z',
      payment_write_started_at: '2026-12-16T21:25:51Z',
      snapshot: { amount: 217 },
    }],
  });

  const xeroDeps = {
    token: async () => ({ accessToken: 'tok', tenantId: 'xero-t1' }),
    fetch: async (url) => {
      if (url.includes('/Invoices/465bf9dc-3b69-497e-873b-c9d39469e314')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            Invoices: [{
              InvoiceID: '465bf9dc-3b69-497e-873b-c9d39469e314',
              InvoiceNumber: 'INV-10256',
              Status: 'AUTHORISED',
              CurrencyCode: 'GBP',
              Total: 217,
              AmountPaid: 0,
              AmountDue: 217,
              Payments: [],
            }],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ Contacts: [] }) };
    },
  };

  const result = await diagnoseMissingInvoice({
    db,
    tenantId: TENANT_ID,
    source: 'complex_event_booking',
    reference: GROUP_REF,
    xeroDeps,
  });

  assert.equal(result.found, true);
  // Must NOT falsely treat an unlinked needs_review invoice as already linked!
  assert.equal(result.record.invoiceId, null);
  assert.equal(result.record.invoiceNumber, null);
  assert.equal(result.xeroInvoiceCheck.status, 'unpaid_safe_to_pay');
  assert.equal(result.xeroInvoiceCheck.invoiceNumber, 'INV-10256');
  assert.equal(result.retryAction.label, 'Record payment & link invoice');
  assert.equal(result.retryAction.endpoint, '/api/admin/event-invoice-retry');
});

test('event-invoice-retry releases payment_creation_ambiguous after live Xero verification and blocks on VOIDED', async () => {
  const jobs = [{
    id: JOB_ID,
    tenant_id: TENANT_ID,
    source: 'complex_event_booking',
    booking_group_reference: GROUP_REF,
    status: 'needs_review',
    reason_code: 'payment_creation_ambiguous',
    invoice_id: '465bf9dc-3b69-497e-873b-c9d39469e314',
    invoice_number: 'INV-10256',
    payment_id: null,
    invoice_write_started_at: '2026-12-16T21:25:49Z',
    payment_write_started_at: '2026-12-16T21:25:51Z',
    snapshot: { amount: 217 },
  }];
  let releaseRpcCalled = null;
  const db = makeDb({ event_invoice_recovery: jobs }, async (fn) => {
    releaseRpcCalled = fn;
    if (fn === 'event_invoice_recovery_release_payment_review') {
      jobs[0].status = 'retry';
      jobs[0].reason_code = null;
      jobs[0].payment_write_started_at = null;
      return { data: jobs[0], error: null };
    }
    return { data: null, error: null };
  });

  // 1. Live Xero reports VOIDED -> refuses with 409 without releasing!
  const blockedHandler = createEventInvoiceRetryHandler({
    db,
    getContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID }),
    checkAdmin: async () => true,
    inspectInvoice: async () => ({
      status: 'voided_or_deleted',
      summary: 'Xero invoice INV-10256 is VOIDED in Xero and cannot be automatically paid.',
    }),
  });
  const blockedRes = mockRes();
  await blockedHandler({
    method: 'POST',
    body: { source: 'complex_event_booking', bookingGroupReference: GROUP_REF },
  }, blockedRes);
  assert.equal(blockedRes.statusCode, 409);
  assert.equal(releaseRpcCalled, null);

  // 2. Live Xero confirms unpaid_safe_to_pay -> calls payment release RPC & completes!
  const okHandler = createEventInvoiceRetryHandler({
    db,
    getContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID }),
    checkAdmin: async () => true,
    inspectInvoice: async () => ({
      status: 'unpaid_safe_to_pay',
      invoiceId: '465bf9dc-3b69-497e-873b-c9d39469e314',
      invoiceNumber: 'INV-10256',
      total: 217,
      amountPaid: 0,
      amountDue: 217,
    }),
    processRecovery: async () => {
      jobs[0].status = 'complete';
      jobs[0].payment_id = 'xero-pay-1';
    },
  });
  const okRes = mockRes();
  await okHandler({
    method: 'POST',
    body: { source: 'complex_event_booking', bookingGroupReference: GROUP_REF },
  }, okRes);
  assert.equal(okRes.statusCode, 200);
  assert.equal(releaseRpcCalled, 'event_invoice_recovery_release_payment_review');
  assert.equal(okRes.body.invoiceNumber, 'INV-10256');
});

test('diagnoseMissingInvoice runs live Xero invoice check for invoice_settlement_mismatch and offers safe recovery action', async () => {
  const INV_ID = 'f8384605-1f3d-4566-b8e7-db5dd1228c18';
  const makeFixtureDb = () => makeDb({
    booking: [{
      id: '1b68c963-4bb3-4c6e-ad28-c28ec7fa445f',
      tenant_id: TENANT_ID,
      booking_reference: GROUP_REF,
      booking_group_reference: GROUP_REF,
      attendee_name: 'Laura Blatchford',
      attendee_email: 'laura.blatchford.1@citystgeorges.ac.uk',
      xero_invoice_id: null,
      xero_invoice_number: null,
      payment_method: 'card',
      status: 'confirmed',
    }],
    event_invoice_recovery: [{
      id: JOB_ID,
      tenant_id: TENANT_ID,
      source: 'booking',
      booking_group_reference: GROUP_REF,
      status: 'needs_review',
      reason_code: 'invoice_settlement_mismatch',
      attempts: 3,
      invoice_id: INV_ID,
      invoice_number: 'SI-45059',
      payment_id: null,
      invoice_write_started_at: '2026-11-30T09:35:44Z',
      payment_write_started_at: null,
      snapshot: { amount: 65, paymentMethod: 'stripe' },
    }],
  });

  // Case A: Xero confirms SI-45059 is already PAID in full -> Confirm paid & link invoice
  const paidResult = await diagnoseMissingInvoice({
    db: makeFixtureDb(),
    tenantId: TENANT_ID,
    source: 'booking',
    reference: GROUP_REF,
    xeroDeps: {
      token: async () => ({ accessToken: 'tok', tenantId: 'xero-t1' }),
      fetch: async (url) => {
        if (url.includes(`/Invoices/${INV_ID}`)) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              Invoices: [{
                InvoiceID: INV_ID,
                InvoiceNumber: 'SI-45059',
                Status: 'PAID',
                CurrencyCode: 'GBP',
                Total: 65,
                AmountPaid: 65,
                AmountDue: 0,
                Payments: [{ PaymentID: 'xero-pay-manual-1', Amount: 65, Status: 'AUTHORISED', Reference: 'Bank feed' }],
              }],
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ Contacts: [] }) };
      },
    },
  });
  assert.equal(paidResult.xeroInvoiceCheck.status, 'already_paid');
  assert.equal(paidResult.xeroInvoiceCheck.invoiceNumber, 'SI-45059');
  assert.equal(paidResult.retryAction.label, 'Confirm paid & link invoice');
  assert.equal(paidResult.retryAction.body.mode, 'link_paid');
  assert.ok(!paidResult.eventInvoiceRecovery.actionSteps.some((s) => s.includes('Retry invoice now')));

  // Case B: Xero confirms SI-45059 is AUTHORISED & unpaid -> Record payment & link invoice
  const unpaidResult = await diagnoseMissingInvoice({
    db: makeFixtureDb(),
    tenantId: TENANT_ID,
    source: 'booking',
    reference: GROUP_REF,
    xeroDeps: {
      token: async () => ({ accessToken: 'tok', tenantId: 'xero-t1' }),
      fetch: async (url) => {
        if (url.includes(`/Invoices/${INV_ID}`)) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              Invoices: [{
                InvoiceID: INV_ID,
                InvoiceNumber: 'SI-45059',
                Status: 'AUTHORISED',
                CurrencyCode: 'GBP',
                Total: 65,
                AmountPaid: 0,
                AmountDue: 65,
                Payments: [],
              }],
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ Contacts: [] }) };
      },
    },
  });
  assert.equal(unpaidResult.xeroInvoiceCheck.status, 'unpaid_safe_to_pay');
  assert.equal(unpaidResult.retryAction.label, 'Record payment & link invoice');

  // Case C: Xero reports part-paid mismatch -> live card shown, no retryAction
  const mismatchResult = await diagnoseMissingInvoice({
    db: makeFixtureDb(),
    tenantId: TENANT_ID,
    source: 'booking',
    reference: GROUP_REF,
    xeroDeps: {
      token: async () => ({ accessToken: 'tok', tenantId: 'xero-t1' }),
      fetch: async (url) => {
        if (url.includes(`/Invoices/${INV_ID}`)) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              Invoices: [{
                InvoiceID: INV_ID,
                InvoiceNumber: 'SI-45059',
                Status: 'AUTHORISED',
                CurrencyCode: 'GBP',
                Total: 65,
                AmountPaid: 20,
                AmountDue: 45,
                Payments: [{ PaymentID: 'xero-pay-part', Amount: 20, Status: 'AUTHORISED' }],
              }],
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ Contacts: [] }) };
      },
    },
  });
  assert.equal(mismatchResult.xeroInvoiceCheck.status, 'mismatch');
  assert.equal(mismatchResult.retryAction, null);
});

test('event-invoice-retry handles invoice_settlement_mismatch for already_paid, unpaid_safe_to_pay, and mismatch', async () => {
  const INV_ID = 'f8384605-1f3d-4566-b8e7-db5dd1228c18';
  const makeJob = () => ({
    id: JOB_ID,
    tenant_id: TENANT_ID,
    source: 'booking',
    booking_group_reference: GROUP_REF,
    status: 'needs_review',
    reason_code: 'invoice_settlement_mismatch',
    invoice_id: INV_ID,
    invoice_number: 'SI-45059',
    payment_id: null,
    invoice_write_started_at: '2026-11-30T09:35:44Z',
    payment_write_started_at: null,
    snapshot: { amount: 65 },
  });

  // 1. already_paid -> links via event_invoice_recovery_link_verified_paid_invoice without posting duplicate payment
  let calledRpc = null;
  let rpcArgs = null;
  let recoveryRan = false;
  const jobs1 = [makeJob()];
  const db1 = makeDb({ event_invoice_recovery: jobs1 }, async (fn, args) => {
    calledRpc = fn;
    rpcArgs = args;
    if (fn === 'event_invoice_recovery_link_verified_paid_invoice') {
      jobs1[0].status = 'complete';
      jobs1[0].payment_id = args.p_payment_id;
      return { data: jobs1[0], error: null };
    }
    return { data: null, error: null };
  });
  const paidRes = mockRes();
  await createEventInvoiceRetryHandler({
    db: db1,
    getContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID }),
    checkAdmin: async () => true,
    inspectInvoice: async () => ({
      status: 'already_paid',
      invoiceId: INV_ID,
      invoiceNumber: 'SI-45059',
      total: 65,
      amountPaid: 65,
      amountDue: 0,
      payments: [{ paymentId: 'xero-pay-manual-1', amount: 65, status: 'AUTHORISED' }],
    }),
    processRecovery: async () => { recoveryRan = true; },
  })({ method: 'POST', body: { source: 'booking', bookingGroupReference: GROUP_REF, mode: 'link_paid' } }, paidRes);
  assert.equal(paidRes.statusCode, 200);
  assert.equal(paidRes.body.linkedExistingPaid, true);
  assert.equal(paidRes.body.invoiceNumber, 'SI-45059');
  assert.equal(calledRpc, 'event_invoice_recovery_link_verified_paid_invoice');
  assert.equal(rpcArgs.p_payment_id, 'xero-pay-manual-1');
  assert.equal(recoveryRan, false);

  // 2. unpaid_safe_to_pay -> calls event_invoice_recovery_release_settlement_review and runs recovery
  calledRpc = null;
  const jobs2 = [makeJob()];
  const db2 = makeDb({ event_invoice_recovery: jobs2 }, async (fn) => {
    calledRpc = fn;
    if (fn === 'event_invoice_recovery_release_settlement_review') {
      jobs2[0].status = 'retry';
      jobs2[0].reason_code = null;
      return { data: jobs2[0], error: null };
    }
    return { data: null, error: null };
  });
  const unpaidRes = mockRes();
  await createEventInvoiceRetryHandler({
    db: db2,
    getContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID }),
    checkAdmin: async () => true,
    inspectInvoice: async () => ({
      status: 'unpaid_safe_to_pay',
      invoiceId: INV_ID,
      invoiceNumber: 'SI-45059',
      total: 65,
      amountPaid: 0,
      amountDue: 65,
      payments: [],
    }),
    processRecovery: async () => {
      jobs2[0].status = 'complete';
      jobs2[0].payment_id = 'xero-pay-new-1';
    },
  })({ method: 'POST', body: { source: 'booking', bookingGroupReference: GROUP_REF } }, unpaidRes);
  assert.equal(unpaidRes.statusCode, 200);
  assert.equal(calledRpc, 'event_invoice_recovery_release_settlement_review');
  assert.equal(unpaidRes.body.invoiceNumber, 'SI-45059');

  // 3. mismatch -> refuses with 409 without calling any RPC
  calledRpc = null;
  const mismatchRes = mockRes();
  await createEventInvoiceRetryHandler({
    db: makeDb({ event_invoice_recovery: [makeJob()] }, async (fn) => { calledRpc = fn; return { data: null, error: null }; }),
    getContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID }),
    checkAdmin: async () => true,
    inspectInvoice: async () => ({
      status: 'mismatch',
      summary: 'Xero invoice SI-45059 is AUTHORISED (Total 65.00, Paid 20.00, Due 45.00).',
    }),
  })({ method: 'POST', body: { source: 'booking', bookingGroupReference: GROUP_REF } }, mismatchRes);
  assert.equal(mismatchRes.statusCode, 409);
  assert.equal(calledRpc, null);
});
