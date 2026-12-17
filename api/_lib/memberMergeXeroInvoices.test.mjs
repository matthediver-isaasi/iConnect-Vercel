import test from 'node:test';
import assert from 'node:assert/strict';
import {
  discoverSourceXeroInvoices,
  preflightMemberMergeXeroInvoices,
  reassignMemberXeroInvoices,
} from './memberMergeXeroInvoices.js';
import { REASSIGN_REFS, performMerge } from '../_routes/admin/members/merge.js';

const TENANT = 'ff2df806-b321-4254-b651-3af11fccf1db';
const SOURCE_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const INV_ID_1 = '33333333-3333-4333-8333-333333333333';
const INV_ID_2 = '44444444-4444-4444-8444-444444444444';
const TARGET_CONTACT_ID = '55555555-5555-4555-8555-555555555555';
const SOURCE_CONTACT_ID = '66666666-6666-4666-8666-666666666666';

const SOURCE = { id: SOURCE_ID, first_name: 'Old', last_name: 'Member', email: 'old@example.org', tenant_id: TENANT };
const TARGET = { id: TARGET_ID, first_name: 'Kept', last_name: 'Member', email: 'kept@example.org', tenant_id: TENANT };
const ADMIN = { id: '99999999-9999-4999-8999-999999999999', first_name: 'Admin', last_name: 'User', email: 'admin@example.org' };

function makeDb(tableRows = {}) {
  const ops = [];
  const chain = (table, op, rows) => {
    const resolve = () => {
      ops.push(`${table}.${op}`);
      return Promise.resolve({ data: rows, error: null });
    };
    const self = new Proxy({}, {
      get(_, prop) {
        if (prop === 'then') return resolve().then.bind(resolve());
        return () => self;
      },
    });
    return self;
  };
  return {
    ops,
    from(table) {
      return {
        select: () => chain(table, 'select', tableRows[table] || []),
        update: () => chain(table, 'update', []),
        insert: () => chain(table, 'insert', []),
        upsert: () => chain(table, 'upsert', []),
        delete: () => chain(table, 'delete', []),
      };
    },
    rpc: async (name) => {
      ops.push(`rpc.${name}`);
      return { data: null, error: null };
    },
  };
}

function jsonResp(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const okToken = async () => ({ accessToken: 'tok', tenantId: 'xero-tenant-1' });

test('short-circuits with zero Xero calls when source has no Xero invoices', async () => {
  let tokenCalled = false;
  const db = makeDb({});
  const result = await preflightMemberMergeXeroInvoices({
    db,
    tenantId: TENANT,
    source: SOURCE,
    target: TARGET,
    getXeroToken: async () => { tokenCalled = true; return okToken(); },
  });
  assert.equal(result.ok, true);
  assert.equal(result.blocked, false);
  assert.equal(result.invoiceCount, 0);
  assert.equal(tokenCalled, false);
});

test('discovers and deduplicates Xero invoices across membership history, historical invoices, and bookings', async () => {
  const db = makeDb({
    member_membership_history: [
      { id: 'h1', accounting_provider: 'xero', accounting_invoice_id: INV_ID_1, accounting_invoice_number: 'INV-1001' },
      { id: 'h2', accounting_provider: 'quickbooks', accounting_invoice_id: 'qbo-1', accounting_invoice_number: 'QBO-1' },
    ],
    historical_member_invoice: [
      { id: 'hist1', record_kind: 'invoice', xero_document_id: INV_ID_1, invoice_number: 'INV-1001' },
      { id: 'hist2', record_kind: 'invoice', xero_document_id: INV_ID_2, invoice_number: 'INV-1002' },
    ],
  });
  const refs = await discoverSourceXeroInvoices(db, { tenantId: TENANT, sourceId: SOURCE_ID });
  assert.equal(refs.length, 2);
  assert.deepEqual(refs.map(r => r.invoiceId).sort(), [INV_ID_1, INV_ID_2]);
});

test('blocks merge when target contact does not exist in Xero', async () => {
  const db = makeDb({
    historical_member_invoice: [{ id: 'hist1', record_kind: 'invoice', xero_document_id: INV_ID_1, invoice_number: 'INV-1001' }],
  });
  const result = await preflightMemberMergeXeroInvoices({
    db,
    tenantId: TENANT,
    source: SOURCE,
    target: TARGET,
    getXeroToken: okToken,
    fetcher: async () => jsonResp(200, { Contacts: [] }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.blocked, true);
  assert.equal(result.code, 'XERO_TARGET_CONTACT_NOT_FOUND');
  assert.equal(result.status, 409);
  assert.match(result.error, /No active Xero contact was found/);
});

test('blocks merge when target contact is ambiguous in Xero (multiple active contacts)', async () => {
  const db = makeDb({
    historical_member_invoice: [{ id: 'hist1', record_kind: 'invoice', xero_document_id: INV_ID_1, invoice_number: 'INV-1001' }],
  });
  const result = await preflightMemberMergeXeroInvoices({
    db,
    tenantId: TENANT,
    source: SOURCE,
    target: TARGET,
    getXeroToken: okToken,
    fetcher: async () => jsonResp(200, {
      Contacts: [
        { ContactID: TARGET_CONTACT_ID, Name: 'Kept Member', EmailAddress: 'kept@example.org', ContactStatus: 'ACTIVE' },
        { ContactID: '77777777-7777-4777-8777-777777777777', Name: 'Kept Member (Dup)', EmailAddress: 'kept@example.org', ContactStatus: 'ACTIVE' },
      ],
    }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.blocked, true);
  assert.equal(result.code, 'XERO_TARGET_CONTACT_AMBIGUOUS');
  assert.match(result.error, /matches 2 active Xero contacts/);
});

test('blocks merge when target contact is archived in Xero', async () => {
  const db = makeDb({
    historical_member_invoice: [{ id: 'hist1', record_kind: 'invoice', xero_document_id: INV_ID_1, invoice_number: 'INV-1001' }],
  });
  const result = await preflightMemberMergeXeroInvoices({
    db,
    tenantId: TENANT,
    source: SOURCE,
    target: TARGET,
    getXeroToken: okToken,
    fetcher: async () => jsonResp(200, {
      Contacts: [
        { ContactID: TARGET_CONTACT_ID, Name: 'Kept Member', EmailAddress: 'kept@example.org', ContactStatus: 'ARCHIVED' },
      ],
    }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.blocked, true);
  assert.equal(result.code, 'XERO_TARGET_CONTACT_ARCHIVED');
});

test('Option A: blocks merge when source has a PAID Xero invoice under a different Xero contact', async () => {
  const db = makeDb({
    historical_member_invoice: [{ id: 'hist1', record_kind: 'invoice', xero_document_id: INV_ID_1, invoice_number: 'INV-1001' }],
  });
  const fetcher = async (url) => {
    if (url.includes('/Contacts')) {
      return jsonResp(200, {
        Contacts: [{ ContactID: TARGET_CONTACT_ID, Name: 'Kept Member', EmailAddress: 'kept@example.org', ContactStatus: 'ACTIVE' }],
      });
    }
    return jsonResp(200, {
      Invoices: [{
        InvoiceID: INV_ID_1,
        InvoiceNumber: 'INV-1001',
        Status: 'PAID',
        AmountPaid: 156,
        AmountCredited: 0,
        Contact: { ContactID: SOURCE_CONTACT_ID, Name: 'Old Member' },
      }],
    });
  };
  const result = await preflightMemberMergeXeroInvoices({
    db, tenantId: TENANT, source: SOURCE, target: TARGET, getXeroToken: okToken, fetcher,
  });
  assert.equal(result.ok, false);
  assert.equal(result.blocked, true);
  assert.equal(result.code, 'XERO_INVOICES_NOT_REASSIGNABLE');
  assert.equal(result.blockingInvoices.length, 1);
  assert.equal(result.blockingInvoices[0].invoiceNumber, 'INV-1001');
  assert.match(result.error, /Contacts → Merge/);
  assert.match(result.error, /Old Member/);
});

test('Option A: allows PAID invoice that already belongs to the target Xero contact (after Xero contact merge)', async () => {
  const db = makeDb({
    historical_member_invoice: [{ id: 'hist1', record_kind: 'invoice', xero_document_id: INV_ID_1, invoice_number: 'INV-1001' }],
  });
  const posts = [];
  const fetcher = async (url, init) => {
    if (init?.method === 'POST') posts.push(url);
    if (url.includes('/Contacts')) {
      return jsonResp(200, {
        Contacts: [{ ContactID: TARGET_CONTACT_ID, Name: 'Kept Member', EmailAddress: 'kept@example.org', ContactStatus: 'ACTIVE' }],
      });
    }
    return jsonResp(200, {
      Invoices: [{
        InvoiceID: INV_ID_1,
        InvoiceNumber: 'INV-1001',
        Status: 'PAID',
        AmountPaid: 156,
        Contact: { ContactID: TARGET_CONTACT_ID, Name: 'Kept Member' },
      }],
    });
  };
  const result = await reassignMemberXeroInvoices({
    db, tenantId: TENANT, source: SOURCE, target: TARGET, getXeroToken: okToken, fetcher,
  });
  assert.equal(result.ok, true);
  assert.equal(result.alreadyOnTargetInvoices.length, 1);
  assert.equal(result.reassignedInvoices.length, 0);
  assert.equal(posts.length, 0);
});

test('Option A: reassigns unpaid AUTHORISED invoice to target Xero contact via API', async () => {
  const db = makeDb({
    member_membership_history: [
      { id: 'h1', accounting_provider: 'xero', accounting_invoice_id: INV_ID_1, accounting_invoice_number: 'INV-2001' },
    ],
  });
  const posts = [];
  const fetcher = async (url, init) => {
    if (url.includes('/Contacts')) {
      return jsonResp(200, {
        Contacts: [{ ContactID: TARGET_CONTACT_ID, Name: 'Kept Member', EmailAddress: 'kept@example.org', ContactStatus: 'ACTIVE' }],
      });
    }
    if (init?.method === 'POST') {
      const payload = JSON.parse(init.body);
      posts.push({ url, payload });
      return jsonResp(200, {
        Invoices: [{
          InvoiceID: INV_ID_1,
          InvoiceNumber: 'INV-2001',
          Status: 'AUTHORISED',
          HasValidationErrors: false,
          Contact: { ContactID: TARGET_CONTACT_ID, Name: 'Kept Member' },
        }],
      });
    }
    return jsonResp(200, {
      Invoices: [{
        InvoiceID: INV_ID_1,
        InvoiceNumber: 'INV-2001',
        Status: 'AUTHORISED',
        AmountPaid: 0,
        AmountCredited: 0,
        Payments: [],
        CreditNotes: [],
        Contact: { ContactID: SOURCE_CONTACT_ID, Name: 'Old Member' },
      }],
    });
  };
  const result = await reassignMemberXeroInvoices({
    db, tenantId: TENANT, source: SOURCE, target: TARGET, getXeroToken: okToken, fetcher,
  });
  assert.equal(result.ok, true);
  assert.equal(result.reassignedInvoices.length, 1);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].payload.Invoices[0].Contact.ContactID, TARGET_CONTACT_ID);
});

test('performMerge aborts BEFORE local mutations when Xero reassignment is blocked, and includes invoice tables in REASSIGN_REFS', async () => {
  assert.ok(REASSIGN_REFS.some(r => r.table === 'historical_member_invoice' && r.column === 'member_id'));
  assert.ok(REASSIGN_REFS.some(r => r.table === 'public_invoice_po_billing' && r.column === 'member_id'));
  assert.ok(REASSIGN_REFS.some(r => r.table === 'unified_booking_invoice' && r.column === 'booker_member_id'));

  const db = makeDb({});
  let anonymized = false;
  const result = await performMerge({
    db,
    source: SOURCE,
    target: TARGET,
    coreFields: ['job_title'],
    sourceDisposal: 'reassign',
    adminMember: ADMIN,
    callerTenantId: TENANT,
    anonymize: async () => { anonymized = true; return { success: true }; },
    reassignXero: async () => ({
      ok: false,
      status: 409,
      error: 'No active Xero contact was found for target member.',
      preflight: { blocked: true, code: 'XERO_TARGET_CONTACT_NOT_FOUND' },
      reassignedInvoices: [],
    }),
  });
  assert.equal(result.status, 409);
  assert.match(result.body.error, /No active Xero contact/);
  assert.equal(anonymized, false);
  assert.equal(db.ops.some(op => op.endsWith('.update') || op.endsWith('.insert') || op.endsWith('.upsert') || op.endsWith('.delete')), false);
});
