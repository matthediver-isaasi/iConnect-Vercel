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
