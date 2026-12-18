import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePendingPoInvoices,
  summariseInvoice,
  applyInvoicePoUpdate,
} from './pendingPoInvoice.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = '22222222-2222-4222-8222-222222222222';
const QUOTE_ID = '33333333-3333-4333-8333-333333333333';
const VERSION_NO_PO_ID = '44444444-4444-4444-8444-444444444444';
const VERSION_WITH_PO_ID = '55555555-5555-4555-8555-555555555555';
const LINK_NO_PO_ID = '66666666-6666-4666-8666-666666666666';
const LINK_WITH_PO_ID = '77777777-7777-4777-8777-777777777777';

function createSalesPendingPoDb() {
  const tables = {
    organization: [{ id: ORG_ID, tenant_id: TENANT_ID, name: 'Enactus' }],
    member: [],
    booking: [],
    program_ticket_transaction: [],
    training_fund_purchase: [],
    organisation_membership_history: [],
    member_membership_history: [],
    event: [],
    organization_group: [],
    sales_accounting_invoice_link: [
      {
        id: LINK_NO_PO_ID,
        tenant_id: TENANT_ID,
        sale_id: 'sale-1',
        quote_version_id: VERSION_NO_PO_ID,
        provider: 'xero',
        provider_invoice_id: 'xero-inv-1',
        provider_invoice_number: 'SI-45111',
        provider_invoice_url: 'https://in.xero.com/si-45111',
        provider_status: 'authorised',
        provider_created_at: '2026-12-01T10:00:00Z',
        created_at: '2026-12-01T10:00:00Z',
        purchase_order_number: null,
      },
      {
        id: LINK_WITH_PO_ID,
        tenant_id: TENANT_ID,
        sale_id: 'sale-2',
        quote_version_id: VERSION_WITH_PO_ID,
        provider: 'xero',
        provider_invoice_id: 'xero-inv-2',
        provider_invoice_number: 'SI-45112',
        provider_invoice_url: 'https://in.xero.com/si-45112',
        provider_status: 'authorised',
        provider_created_at: '2026-12-02T10:00:00Z',
        created_at: '2026-12-02T10:00:00Z',
        purchase_order_number: null,
      },
    ],
    sales_quote_version: [
      {
        id: VERSION_NO_PO_ID,
        tenant_id: TENANT_ID,
        quote_id: QUOTE_ID,
        gross_minor: 330000,
        purchase_order_reference: null,
        organisation_snapshot: { id: ORG_ID, name: 'Enactus' },
        billing_contact_snapshot: { name: 'Alex Brereton', email: 'abrereton@enactus.org' },
        customer_contact_snapshot: null,
      },
      {
        id: VERSION_WITH_PO_ID,
        tenant_id: TENANT_ID,
        quote_id: QUOTE_ID,
        gross_minor: 120000,
        purchase_order_reference: 'PO-ALREADY-GIVEN',
        organisation_snapshot: { id: ORG_ID, name: 'Enactus' },
        billing_contact_snapshot: { name: 'Alex Brereton', email: 'abrereton@enactus.org' },
        customer_contact_snapshot: null,
      },
    ],
    sales_quote_customer_decision: [],
    sales_quote: [{ id: QUOTE_ID, tenant_id: TENANT_ID, quote_number: 'P-1042' }],
  };

  return {
    tables,
    from(table) {
      const filters = [];
      let updatePatch = null;
      const run = () => {
        const rows = (tables[table] || []).filter((r) => filters.every((f) => f(r)));
        if (updatePatch) {
          rows.forEach((r) => Object.assign(r, updatePatch));
        }
        return { data: rows.map((r) => ({ ...r })), error: null };
      };
      const q = {
        select() { return q; },
        update(patch) { updatePatch = patch; return q; },
        eq(col, val) { filters.push((r) => r[col] === val); return q; },
        neq(col, val) { filters.push((r) => r[col] !== val); return q; },
        in(col, vals) { const s = new Set(vals); filters.push((r) => s.has(r[col])); return q; },
        is(col, val) { filters.push((r) => (val === null ? r[col] == null : r[col] === val)); return q; },
        not(col, op, val) {
          if (op === 'is' && val === null) filters.push((r) => r[col] != null);
          return q;
        },
        or() { return q; },
        order() { return q; },
        range() { return q; },
        async single() {
          const { data } = run();
          return { data: data[0] || null, error: null };
        },
        async maybeSingle() {
          const { data } = run();
          return { data: data[0] || null, error: null };
        },
        then(resolve, reject) {
          return Promise.resolve(run()).then(resolve, reject);
        },
      };
      return q;
    },
  };
}

test('Pending PO report includes Sales proposal invoices missing a PO, summarises them, and saves submitted POs', async () => {
  const db = createSalesPendingPoDb();
  const readXero = async (_tenantId, refs) => {
    const map = new Map();
    for (const ref of refs) {
      map.set(ref.key, {
        verified: true,
        invoice: {
          InvoiceID: ref.id || 'xero-inv-1',
          InvoiceNumber: ref.number || 'SI-45111',
          Status: 'AUTHORISED',
          Reference: 'TBC',
          Total: 3300,
        },
      });
    }
    return map;
  };

  // 1. Report lists SI-45111 (missing PO) and excludes SI-45112 (already has PO-ALREADY-GIVEN).
  const report = await computePendingPoInvoices({ client: db, tenantId: TENANT_ID, readXero });
  assert.equal(report.records.length, 1);
  assert.equal(report.records[0].source_type, 'Sales');
  assert.equal(report.records[0].source_name, 'Proposal P-1042');
  assert.equal(report.records[0].xero_invoice_number, 'SI-45111');
  assert.equal(
    report.records[0].xero_invoice_pdf_uri,
    `/api/sales/accounting/sale-1?action=pdf&invoiceLinkId=${encodeURIComponent(LINK_NO_PO_ID)}&inline=true`,
  );
  assert.equal(report.records[0].total_cost, 3300);
  assert.equal(report.records[0].organization_display_name, 'Enactus');
  assert.equal(report.records[0].member_email, 'abrereton@enactus.org');

  // 2. Summary resolves billing contact, organisation, and verified Xero amount for reminder/submission.
  const summary = await summariseInvoice(db, TENANT_ID, 'id:xero-inv-1', { readXero });
  assert.equal(summary.sourceType, 'Sales');
  assert.equal(summary.sourceName, 'Proposal P-1042');
  assert.equal(summary.organizationName, 'Enactus');
  assert.deepEqual(summary.bookerEmails, ['abrereton@enactus.org']);
  assert.deepEqual(summary.bookerNames, ['Alex Brereton']);
  assert.equal(summary.totalCost, 3300);
  assert.equal(summary.rowCount, 1);

  // 3. Applying a PO persists it onto sales_accounting_invoice_link.
  const applied = await applyInvoicePoUpdate({
    client: db,
    tenantId: TENANT_ID,
    invoiceKey: 'id:xero-inv-1',
    purchaseOrderNumber: 'PO-778899',
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.salesInvoiceLinksUpdated, 1);
  assert.equal(
    db.tables.sales_accounting_invoice_link.find((l) => l.id === LINK_NO_PO_ID).purchase_order_number,
    'PO-778899',
  );
});
