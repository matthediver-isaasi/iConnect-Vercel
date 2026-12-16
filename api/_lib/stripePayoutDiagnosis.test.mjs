import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseMissingInvoice, inspectXeroContact } from './stripePayoutDiagnosis.js';

function fakeDb(tables) {
  return {
    from(table) {
      const filters = [];
      const chain = {
        select() { return chain; },
        eq(col, val) { filters.push((r) => r[col] === val); return chain; },
        in(col, vals) { filters.push((r) => vals.includes(r[col])); return chain; },
        order() { return chain; },
        limit() { return chain; },
        async maybeSingle() {
          const rows = tables[table] || [];
          const match = rows.find((r) => filters.every((fn) => fn(r))) || null;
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

test('diagnoseMissingInvoice resolves instalment member via billing_agreement_id and detects email_mismatch', async () => {
  const INST_ID = 'd3d93135-0999-4374-bf78-2df1dd2bee8d';
  const AGR_ID = '4bef218e-92b5-48c4-b5c6-5dec5d9e8146';
  const JOLENE_ID = '83f491d1-25df-44b0-816e-e4b691568e39';
  const db = fakeDb({
    membership_instalment_invoices: [{
      id: INST_ID,
      tenant_id: TENANT,
      billing_agreement_id: AGR_ID,
      external_payment_id: 'in_1Uhnzq0UfSpC8b2bRoYXKgDk',
      accounting_sync_status: 'failed',
      accounting_sync_error: 'Xero contact name collision without a unique matching email; identity review required',
    }],
    membership_billing_agreements: [{
      id: AGR_ID,
      tenant_id: TENANT,
      member_id: JOLENE_ID,
      organization_id: null,
    }],
    member: [{
      id: JOLENE_ID,
      tenant_id: TENANT,
      first_name: 'Jolene',
      last_name: 'Richardson',
      email: 'jolene.richardson@nhs.scot',
    }],
    accounting_request: [],
  });

  let callCount = 0;
  const result = await diagnoseMissingInvoice({
    db,
    tenantId: TENANT,
    source: 'membership_instalment_invoices',
    reference: INST_ID,
    xeroDeps: {
      token: async () => ({ accessToken: 'tok', tenantId: 'xero-t1' }),
      fetch: async () => {
        callCount += 1;
        // First call searches by email -> empty; second call searches by Name -> returns different email
        return {
          ok: true,
          async json() {
            if (callCount === 1) return { Contacts: [] };
            return {
              Contacts: [{
                ContactID: 'xc-jolene',
                Name: 'Jolene Richardson',
                EmailAddress: 'old.jolene@example.org',
                ContactStatus: 'ACTIVE',
              }],
            };
          },
        };
      },
    },
  });

  assert.equal(result.found, true);
  assert.equal(result.contact.name, 'Jolene Richardson');
  assert.equal(result.contact.email, 'jolene.richardson@nhs.scot');
  assert.equal(result.xeroCheck.status, 'email_mismatch');
  assert.equal(result.xeroCheck.xeroContacts[0].name, 'Jolene Richardson');
  assert.equal(result.xeroCheck.xeroContacts[0].email, 'old.jolene@example.org');
});

test('diagnoseMissingInvoice surfaces persisted stripe_member_quote review queue state and plain-English reason', async () => {
  const db = fakeDb({
    member_membership_history: [{
      id: HISTORY_ID,
      tenant_id: TENANT,
      member_id: MEMBER_ID,
      status: 'active',
      payment_status: 'paid',
      accounting_sync_status: 'failed',
      accounting_sync_error: 'Stripe payment recovered before its accounting invoice was created.',
    }],
    member: [{
      id: MEMBER_ID,
      tenant_id: TENANT,
      first_name: 'Tejas',
      last_name: 'Ingle',
      email: 'mda08ti@doctors.org.uk',
    }],
    accounting_request_queue: [{
      id: '4525e0bb-785b-4c6d-a407-5e85093c67c3',
      tenant_id: TENANT,
      source_type: 'stripe_member_quote',
      source_id: HISTORY_ID,
      state: 'review',
      attempts: 1,
      last_error: 'ACCOUNTING_PREPARATION_NOT_COMPLETED:XERO_CONTACT_IDENTITY_REVIEW_REQUIRED',
      next_attempt_at: '2026-12-01T16:02:37Z',
      updated_at: '2026-12-01T16:01:37Z',
    }],
  });

  const result = await diagnoseMissingInvoice({
    db,
    tenantId: TENANT,
    source: 'member_membership_history',
    reference: HISTORY_ID,
    xeroDeps: { token: async () => null },
  });

  assert.equal(result.found, true);
  assert.equal(result.accountingQueue?.id, '4525e0bb-785b-4c6d-a407-5e85093c67c3');
  assert.equal(result.accountingQueue?.sourceType, 'stripe_member_quote');
  assert.equal(result.accountingQueue?.state, 'review');
  assert.equal(result.accountingQueue?.attempts, 1);
  assert.match(result.accountingQueue?.humanError || '', /different email address/i);
});
