import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseMissingInvoice, inspectXeroContact } from './stripePayoutDiagnosis.js';

function fakeDb(tables) {
  return {
    from(table) {
      const filters = [];
      const chain = {
        select() { return chain; },
        eq(col, val) { filters.push([col, val]); return chain; },
        order() { return chain; },
        limit() { return chain; },
        async maybeSingle() {
          const rows = tables[table] || [];
          const match = rows.find((r) => filters.every(([c, v]) => r[c] === v)) || null;
          return { data: match, error: null };
        },
      };
      return chain;
    },
  };
}

const TENANT = 'ff2df806-b321-4254-b651-3af11fccf1db';
const HISTORY_ID = '488d99c0-dd98-4871-9e3a-6e6ed6ec4ed2';
const MEMBER_ID = '64a6c0a0-50d3-40b5-a26d-5885ea08418f';

test('diagnoseMissingInvoice surfaces failed membership state, retry action, and Xero name mismatch', async () => {
  const db = fakeDb({
    member_membership_history: [{
      id: HISTORY_ID,
      tenant_id: TENANT,
      member_id: MEMBER_ID,
      status: 'active',
      payment_status: 'paid',
      accounting_sync_status: 'failed',
      accounting_sync_error: 'Stripe payment recovered before its accounting invoice was created.',
      term_start_date: '2026-12-01',
      term_end_date: '2027-11-30',
      commitment_snapshot: { config: { name: '2026-2027 Full member junior' } },
    }],
    member: [{
      id: MEMBER_ID,
      tenant_id: TENANT,
      first_name: 'Tejas',
      last_name: 'Ingle',
      email: 'mda08ti@doctors.org.uk',
    }],
    accounting_request: [],
  });

  const result = await diagnoseMissingInvoice({
    db,
    tenantId: TENANT,
    source: 'member_membership_history',
    reference: HISTORY_ID,
    xeroDeps: {
      token: async () => ({ accessToken: 'tok', tenantId: 'xero-t1' }),
      fetch: async () => ({
        ok: true,
        async json() {
          return {
            Contacts: [{
              ContactID: 'xc-1',
              Name: 'Dr Tejas Ingle',
              EmailAddress: 'mda08ti@doctors.org.uk',
              ContactStatus: 'ACTIVE',
            }],
          };
        },
      }),
    },
  });

  assert.equal(result.found, true);
  assert.equal(result.contact.name, 'Tejas Ingle');
  assert.equal(result.record.accountingSyncStatus, 'failed');
  assert.deepEqual(result.retryAction, {
    endpoint: '/api/admin/membership-invoice-retry',
    body: { recordId: HISTORY_ID, table: 'member_membership_history' },
    label: 'Retry invoice now',
  });
  assert.equal(result.xeroCheck.status, 'name_mismatch');
  assert.equal(result.xeroCheck.iconnectName, 'Tejas Ingle');
  assert.equal(result.xeroCheck.xeroContacts[0].name, 'Dr Tejas Ingle');
});

test('inspectXeroContact flags archived Xero contact with Xero vs iConnect names', async () => {
  const res = await inspectXeroContact({
    name: 'Gopinth Gnanasegaran',
    email: 'segaran06@hotmail.com',
    tenantId: TENANT,
    xeroDeps: {
      token: async () => ({ accessToken: 'tok', tenantId: 'xero-t1' }),
      fetch: async () => ({
        ok: true,
        async json() {
          return {
            Contacts: [{
              ContactID: 'xc-arch',
              Name: 'Gnanasegaran, Gopinth',
              EmailAddress: 'segaran06@hotmail.com',
              ContactStatus: 'ARCHIVED',
            }],
          };
        },
      }),
    },
  });

  assert.equal(res.status, 'archived');
  assert.equal(res.iconnectName, 'Gopinth Gnanasegaran');
  assert.equal(res.xeroContacts[0].name, 'Gnanasegaran, Gopinth');
  assert.equal(res.xeroContacts[0].status, 'ARCHIVED');
});

test('diagnoseMissingInvoice enforces tenant scoping and does not leak cross-tenant rows', async () => {
  const db = fakeDb({
    member_membership_history: [{
      id: HISTORY_ID,
      tenant_id: 'other-tenant',
      member_id: MEMBER_ID,
    }],
  });

  const result = await diagnoseMissingInvoice({
    db,
    tenantId: TENANT,
    source: 'member_membership_history',
    reference: HISTORY_ID,
  });
  assert.equal(result.found, false);
});
