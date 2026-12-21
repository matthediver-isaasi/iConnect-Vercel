import assert from 'node:assert/strict';
import test from 'node:test';
import { __setRoleAccessOverlayForTests } from './roleVisibility.js';
__setRoleAccessOverlayForTests([]);
import { validateSalesManualInvoiceLinkCommand } from '../../shared/salesContracts.js';
import { linkSalesInvoice, salesInvoicePermissions } from './salesAccounting.js';
import { findXeroSalesInvoiceByNumber } from './xero.js';
import { findQuickBooksSalesInvoiceByNumber } from './quickbooks.js';
import { createSalesQuotesHandler } from '../sales/quotes/[...path].js';
import { createSalesAccountingHandler } from '../sales/accounting/[...path].js';

const TENANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SALE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const QUOTE_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const VERSION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ORG_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
});

const baseVersion = (overrides = {}) => ({
  id: VERSION_ID,
  quote_id: QUOTE_ID,
  status: 'converted',
  billing_schedule: null,
  currency: 'GBP',
  net_minor: 10000,
  tax_minor: 2000,
  gross_minor: 12000,
  organisation_snapshot: { id: ORG_ID, name: 'Acme Ltd' },
  ...overrides,
});

const baseExternalInvoice = (overrides = {}) => ({
  id: 'ext-inv-1',
  number: 'INV-1042',
  url: 'https://accounting.example.test/invoices/ext-inv-1',
  status: 'AUTHORISED',
  type: 'ACCREC',
  customerId: 'cust-1',
  customerName: 'Acme Ltd',
  currency: 'GBP',
  netMinor: 10000,
  taxMinor: 2000,
  grossMinor: 12000,
  createdAt: '2026-04-01T10:00:00Z',
  ...overrides,
});

function createMockDb(options = {}) {
  const state = {
    sale: 'sale' in options ? options.sale : { id: SALE_ID, quote_id: QUOTE_ID, quote_version_id: VERSION_ID },
    version: 'version' in options ? options.version : baseVersion(),
    existingSaleLink: options.existingSaleLink || null,
    existingDocLink: options.existingDocLink || null,
    queuedRequest: options.queuedRequest || null,
    customerMapping: options.customerMapping || null,
    liveOrganization: options.liveOrganization || null,
    claimResult: options.claimResult || { state: 'claimed', attemptId: 'attempt-1', providerIdempotencyKey: 'si_key' },
    insertError: options.insertError || null,
    insertedLinks: [],
    attemptUpdates: [],
  };
  const db = {
    state,
    from(table) {
      let mode = 'select';
      let insertPayload = null;
      let updatePayload = null;
      const filters = {};
      const query = {
        select() { return query; },
        eq(col, val) { filters[col] = val; return query; },
        is(col, val) { filters[col] = val; return query; },
        in() { return query; },
        order() { return query; },
        limit() { return query; },
        insert(payload) { mode = 'insert'; insertPayload = payload; return query; },
        update(payload) { mode = 'update'; updatePayload = payload; return query; },
        async maybeSingle() {
          if (table === 'sales_commercial_sale') return { data: state.sale, error: null };
          if (table === 'sales_quote_version') return { data: state.version, error: null };
          if (table === 'accounting_request_queue') return { data: state.queuedRequest, error: null };
          if (table === 'sales_accounting_customer_mapping') return { data: state.customerMapping, error: null };
          if (table === 'organization') return { data: state.liveOrganization, error: null };
          if (table === 'sales_accounting_invoice_link') {
            if (filters.provider_invoice_id) return { data: state.existingDocLink, error: null };
            return { data: state.existingSaleLink, error: null };
          }
          return { data: null, error: null };
        },
        async single() {
          if (mode === 'insert' && table === 'sales_accounting_invoice_link') {
            if (state.insertError) return { data: null, error: state.insertError };
            const row = { id: 'link-1', created_at: '2026-04-02T12:00:00Z', ...insertPayload };
            state.insertedLinks.push(row);
            state.existingSaleLink = row;
            return { data: row, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve, reject) {
          if (mode === 'update' && table === 'sales_accounting_invoice_attempt') {
            state.attemptUpdates.push(updatePayload);
          }
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc(name) {
      if (name === 'claim_sales_accounting_invoice_attempt') {
        return { data: state.claimResult, error: null };
      }
      throw new Error(`Unexpected RPC ${name}`);
    },
  };
  return db;
}

test('validateSalesManualInvoiceLinkCommand enforces strict non-empty bounded invoiceNumber', () => {
  assert.deepEqual(validateSalesManualInvoiceLinkCommand({ invoiceNumber: '  INV-1042  ' }), { ok: true, errors: [] });
  assert.equal(validateSalesManualInvoiceLinkCommand(null).ok, false);
  assert.equal(validateSalesManualInvoiceLinkCommand({}).ok, false);
  assert.equal(validateSalesManualInvoiceLinkCommand({ invoiceNumber: '   ' }).ok, false);
  assert.equal(validateSalesManualInvoiceLinkCommand({ invoiceNumber: 1234 }).ok, false);
  assert.equal(validateSalesManualInvoiceLinkCommand({ invoiceNumber: 'A'.repeat(256) }).ok, false);
  assert.equal(validateSalesManualInvoiceLinkCommand({ invoiceNumber: 'INV-1', extra: true }).ok, false);
});

test('salesInvoicePermissions gates canLinkInvoice alongside canCreateInvoice and disables for scheduled billing', () => {
  assert.equal(salesInvoicePermissions({
    canManageAccounting: true, canView: true, saleId: SALE_ID, activeProvider: 'xero', invoice: null, schedules: [],
  }).canLinkInvoice, true);
  assert.equal(salesInvoicePermissions({
    canManageAccounting: true, canView: true, saleId: SALE_ID, activeProvider: 'xero', invoice: { id: 'l1' }, schedules: [],
  }).canLinkInvoice, false);
  assert.equal(salesInvoicePermissions({
    canManageAccounting: true, canView: true, saleId: SALE_ID, activeProvider: 'xero', invoice: null, schedules: [{ id: 's1' }],
  }).canLinkInvoice, false);
  assert.equal(salesInvoicePermissions({
    canManageAccounting: false, canView: true, saleId: SALE_ID, activeProvider: 'xero', invoice: null, schedules: [],
  }).canLinkInvoice, false);
});

test('findXeroSalesInvoiceByNumber looks up by InvoiceNumber, reads back at unitdp=4, and normalizes fields', async () => {
  const calls = [];
  const deps = {
    getValidXeroAccessToken: async () => ({ accessToken: 'tok', tenantId: 'xero-org' }),
    fetch: async (url) => {
      calls.push(String(url));
      if (calls.length === 1) {
        return jsonResponse({ Invoices: [{ InvoiceID: 'x-1', InvoiceNumber: 'INV-1042', Type: 'ACCREC' }] });
      }
      if (calls.length === 2) {
        return jsonResponse({
          Invoices: [{
            InvoiceID: 'x-1', InvoiceNumber: 'INV-1042', Type: 'ACCREC', Status: 'AUTHORISED',
            Contact: { ContactID: 'c-1', Name: 'Acme Ltd' },
            CurrencyCode: 'GBP', SubTotal: 100, TotalTax: 20, Total: 120,
            DateString: '2026-04-01T00:00:00Z',
          }],
        });
      }
      return jsonResponse({ OnlineInvoices: [{ OnlineInvoiceUrl: 'https://xero.example/inv/x-1' }] });
    },
  };
  const found = await findXeroSalesInvoiceByNumber(TENANT_ID, 'INV-1042', deps);
  assert.equal(found.id, 'x-1');
  assert.equal(found.number, 'INV-1042');
  assert.equal(found.url, 'https://xero.example/inv/x-1');
  assert.equal(found.customerId, 'c-1');
  assert.equal(found.customerName, 'Acme Ltd');
  assert.equal(found.currency, 'GBP');
  assert.equal(found.netMinor, 10000);
  assert.equal(found.taxMinor, 2000);
  assert.equal(found.grossMinor, 12000);
  assert.match(calls[0], /InvoiceNumber%3D%3D%22INV-1042%22/);
  assert.match(calls[1], /Invoices\/x-1\?unitdp=4/);
});

test('findXeroSalesInvoiceByNumber fails clearly on missing or ambiguous results', async () => {
  const missingDeps = {
    getValidXeroAccessToken: async () => ({ accessToken: 'tok', tenantId: 'xero-org' }),
    fetch: async () => jsonResponse({ Invoices: [] }),
  };
  await assert.rejects(
    () => findXeroSalesInvoiceByNumber(TENANT_ID, 'INV-404', missingDeps),
    (err) => err.code === 'ACCOUNTING_INVOICE_NOT_FOUND',
  );
  const ambiguousDeps = {
    getValidXeroAccessToken: async () => ({ accessToken: 'tok', tenantId: 'xero-org' }),
    fetch: async () => jsonResponse({
      Invoices: [
        { InvoiceID: 'x-1', InvoiceNumber: 'INV-DUP', Type: 'ACCREC' },
        { InvoiceID: 'x-2', InvoiceNumber: 'INV-DUP', Type: 'ACCREC' },
      ],
    }),
  };
  await assert.rejects(
    () => findXeroSalesInvoiceByNumber(TENANT_ID, 'INV-DUP', ambiguousDeps),
    (err) => err.code === 'ACCOUNTING_INVOICE_AMBIGUOUS',
  );
});

test('findQuickBooksSalesInvoiceByNumber looks up by DocNumber, reads back by ID, and detects voided status', async () => {
  const calls = [];
  const deps = {
    getValidQuickBooksAccessToken: async () => ({ accessToken: 'tok', realmId: 'realm-1', environment: 'sandbox' }),
    fetch: async (url) => {
      calls.push(String(url));
      if (calls.length === 1) {
        return jsonResponse({ QueryResponse: { Invoice: [{ Id: 'q-1', DocNumber: '1042' }] } });
      }
      return jsonResponse({
        Invoice: {
          Id: 'q-1', DocNumber: '1042', InvoiceLink: 'https://qbo.example/inv/q-1',
          CustomerRef: { value: 'qc-1', name: 'Acme Ltd' },
          CurrencyRef: { value: 'GBP' },
          TotalAmt: 120, Balance: 120, TxnTaxDetail: { TotalTax: 20 },
          MetaData: { CreateTime: '2026-04-01T10:00:00Z' },
        },
      });
    },
  };
  const found = await findQuickBooksSalesInvoiceByNumber(TENANT_ID, '1042', deps);
  assert.equal(found.id, 'q-1');
  assert.equal(found.number, '1042');
  assert.equal(found.url, 'https://qbo.example/inv/q-1');
  assert.equal(found.status, 'open');
  assert.equal(found.customerId, 'qc-1');
  assert.equal(found.customerName, 'Acme Ltd');
  assert.equal(found.currency, 'GBP');
  assert.equal(found.netMinor, 10000);
  assert.equal(found.taxMinor, 2000);
  assert.equal(found.grossMinor, 12000);
  assert.match(calls[1], /\/invoice\/q-1\?include=invoiceLink/);

  const voidDeps = {
    getValidQuickBooksAccessToken: async () => ({ accessToken: 'tok', realmId: 'realm-1', environment: 'sandbox' }),
    fetch: async (url) => {
      if (String(url).includes('/query')) {
        return jsonResponse({ QueryResponse: { Invoice: [{ Id: 'q-void', DocNumber: '1043' }] } });
      }
      return jsonResponse({
        Invoice: {
          Id: 'q-void', DocNumber: '1043', PrivateNote: 'Voided', TotalAmt: 0, Balance: 0,
          CustomerRef: { value: 'qc-1', name: 'Acme Ltd' }, CurrencyRef: { value: 'GBP' },
        },
      });
    },
  };
  const voided = await findQuickBooksSalesInvoiceByNumber(TENANT_ID, '1043', voidDeps);
  assert.equal(voided.status, 'voided');

  const missingDeps = {
    getValidQuickBooksAccessToken: async () => ({ accessToken: 'tok', realmId: 'realm-1', environment: 'sandbox' }),
    fetch: async () => jsonResponse({ QueryResponse: {} }),
  };
  await assert.rejects(
    () => findQuickBooksSalesInvoiceByNumber(TENANT_ID, '9999', missingDeps),
    (err) => err.code === 'ACCOUNTING_INVOICE_NOT_FOUND',
  );
});

test('linkSalesInvoice succeeds with mapped customer ID and with case-insensitive organisation name fallback', async () => {
  // 1. Mapped customer ID match (even if display name differs slightly)
  const dbMapped = createMockDb({
    customerMapping: { provider_customer_id: 'cust-mapped', provider_customer_name: 'Acme Holdings', match_kind: 'confirmed' },
  });
  const providerMapped = {
    name: 'xero',
    findSalesInvoiceByNumber: async () => baseExternalInvoice({ customerId: 'cust-mapped', customerName: 'Acme Holdings' }),
  };
  const mappedResult = await linkSalesInvoice(dbMapped, TENANT_ID, { actorId: 'actor-1' }, SALE_ID,
    { invoiceNumber: 'INV-1042' }, { getAccountingProvider: async () => providerMapped });
  assert.equal(mappedResult.existing, false);
  assert.equal(mappedResult.invoice.invoiceId, 'ext-inv-1');
  assert.equal(mappedResult.invoice.invoiceNumber, 'INV-1042');
  assert.equal(mappedResult.invoice.status, 'authorised');
  assert.equal(dbMapped.state.attemptUpdates.at(-1).state, 'succeeded');

  // 2. No mapping: exact case-insensitive organisation name match
  const dbUnmapped = createMockDb();
  const providerUnmapped = {
    name: 'quickbooks',
    findSalesInvoiceByNumber: async () => baseExternalInvoice({ customerId: 'other-id', customerName: '  acme ltd  ', status: 'paid' }),
  };
  const unmappedResult = await linkSalesInvoice(dbUnmapped, TENANT_ID, { actorId: 'actor-1' }, SALE_ID,
    { invoiceNumber: 'INV-1042' }, { getAccountingProvider: async () => providerUnmapped });
  assert.equal(unmappedResult.invoice.status, 'paid');
  assert.equal(dbUnmapped.state.insertedLinks.length, 1);

  // 3. No mapping: renamed live organisation record matches provider invoice even when frozen snapshot still holds old name
  const dbRenamed = createMockDb({
    version: baseVersion({ organisation_snapshot: { id: ORG_ID, name: 'Symplicity' } }),
    liveOrganization: { id: ORG_ID, name: 'Symplicity Corporation' },
  });
  const renamedResult = await linkSalesInvoice(dbRenamed, TENANT_ID, { actorId: 'actor-1' }, SALE_ID,
    { invoiceNumber: 'INV-2026' }, {
      getAccountingProvider: async () => ({
        name: 'xero',
        findSalesInvoiceByNumber: async () => baseExternalInvoice({ number: 'INV-2026', customerName: 'Symplicity Corporation' }),
      }),
    });
  assert.equal(renamedResult.invoice.invoiceNumber, 'INV-2026');
  assert.equal(dbRenamed.state.insertedLinks.length, 1);
});

test('linkSalesInvoice blocks every invalid or mismatched condition with clear explanations', async () => {
  // Missing invoice -> 404
  await assert.rejects(
    () => linkSalesInvoice(createMockDb(), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-MISSING' }, {
      getAccountingProvider: async () => ({
        name: 'xero',
        findSalesInvoiceByNumber: async () => {
          const e = new Error('not found'); e.code = 'ACCOUNTING_INVOICE_NOT_FOUND'; throw e;
        },
      }),
    }),
    (err) => err.status === 404 && err.code === 'ACCOUNTING_INVOICE_NOT_FOUND' && /INV-MISSING/.test(err.message),
  );

  // Voided / deleted -> 422
  for (const status of ['VOIDED', 'DELETED']) {
    const db = createMockDb();
    await assert.rejects(
      () => linkSalesInvoice(db, TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-1042' }, {
        getAccountingProvider: async () => ({
          name: 'xero',
          findSalesInvoiceByNumber: async () => baseExternalInvoice({ status }),
        }),
      }),
      (err) => err.status === 422 && err.code === 'ACCOUNTING_INVOICE_VOIDED_OR_DELETED',
    );
    assert.equal(db.state.attemptUpdates.at(-1).state, 'failed');
  }

  // Non-receivable (ACCPAY) -> 422
  await assert.rejects(
    () => linkSalesInvoice(createMockDb(), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'BILL-1' }, {
      getAccountingProvider: async () => ({
        name: 'xero',
        findSalesInvoiceByNumber: async () => baseExternalInvoice({ type: 'ACCPAY', number: 'BILL-1' }),
      }),
    }),
    (err) => err.status === 422 && err.code === 'ACCOUNTING_INVOICE_NOT_RECEIVABLE',
  );

  // Customer mismatch (unmapped) -> 422 with expected vs found account
  await assert.rejects(
    () => linkSalesInvoice(createMockDb(), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-1042' }, {
      getAccountingProvider: async () => ({
        name: 'xero',
        findSalesInvoiceByNumber: async () => baseExternalInvoice({ customerName: 'Wrong Corp' }),
      }),
    }),
    (err) => err.status === 422 && err.code === 'ACCOUNTING_INVOICE_CUSTOMER_MISMATCH'
      && err.message.includes('Wrong Corp') && err.message.includes('Acme Ltd'),
  );

  // Customer mismatch (mapped ID differs even if name matches) -> 422
  await assert.rejects(
    () => linkSalesInvoice(createMockDb({
      customerMapping: { provider_customer_id: 'cust-expected', provider_customer_name: 'Acme Ltd', match_kind: 'exact' },
    }), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-1042' }, {
      getAccountingProvider: async () => ({
        name: 'xero',
        findSalesInvoiceByNumber: async () => baseExternalInvoice({ customerId: 'cust-other', customerName: 'Acme Ltd' }),
      }),
    }),
    (err) => err.status === 422 && err.code === 'ACCOUNTING_INVOICE_CUSTOMER_MISMATCH',
  );

  // Currency mismatch -> 422
  await assert.rejects(
    () => linkSalesInvoice(createMockDb(), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-1042' }, {
      getAccountingProvider: async () => ({
        name: 'xero',
        findSalesInvoiceByNumber: async () => baseExternalInvoice({ currency: 'USD' }),
      }),
    }),
    (err) => err.status === 422 && err.code === 'ACCOUNTING_INVOICE_CURRENCY_MISMATCH'
      && err.message.includes('USD') && err.message.includes('GBP'),
  );

  // Amount mismatch (net/tax/gross) -> 422 with expected vs found amounts
  await assert.rejects(
    () => linkSalesInvoice(createMockDb(), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-1042' }, {
      getAccountingProvider: async () => ({
        name: 'xero',
        findSalesInvoiceByNumber: async () => baseExternalInvoice({ netMinor: 9000, taxMinor: 1800, grossMinor: 10800 }),
      }),
    }),
    (err) => err.status === 422 && err.code === 'ACCOUNTING_INVOICE_AMOUNT_MISMATCH'
      && err.message.includes('GBP 100.00') && err.message.includes('GBP 90.00')
      && err.message.includes('GBP 120.00') && err.message.includes('GBP 108.00'),
  );

  // Duplicate link to another sale -> 409
  await assert.rejects(
    () => linkSalesInvoice(createMockDb({
      existingDocLink: { id: 'other-link', sale_id: 'other-sale-id' },
    }), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-1042' }, {
      getAccountingProvider: async () => ({
        name: 'xero',
        findSalesInvoiceByNumber: async () => baseExternalInvoice(),
      }),
    }),
    (err) => err.status === 409 && err.code === 'ACCOUNTING_INVOICE_LINK_CONFLICT',
  );

  // Race 23505 on insert (another sale linked same provider invoice) -> 409
  await assert.rejects(
    () => linkSalesInvoice(createMockDb({
      insertError: { code: '23505', message: 'duplicate key' },
    }), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-1042' }, {
      getAccountingProvider: async () => ({
        name: 'xero',
        findSalesInvoiceByNumber: async () => baseExternalInvoice(),
      }),
    }),
    (err) => err.status === 409 && err.code === 'ACCOUNTING_INVOICE_LINK_CONFLICT',
  );

  // Concurrent creation attempt in progress -> 409
  await assert.rejects(
    () => linkSalesInvoice(createMockDb({
      claimResult: { state: 'in_progress', attemptId: 'att-running' },
    }), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-1042' }, {
      getAccountingProvider: async () => ({ name: 'xero', findSalesInvoiceByNumber: async () => baseExternalInvoice() }),
    }),
    (err) => err.status === 409 && err.code === 'ACCOUNTING_INVOICE_IN_PROGRESS',
  );

  // Queued request in accounting_request_queue -> 409
  await assert.rejects(
    () => linkSalesInvoice(createMockDb({
      queuedRequest: { id: 'req-1', state: 'pending', provider: 'xero' },
    }), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-1042' }, {
      getAccountingProvider: async () => ({ name: 'xero', findSalesInvoiceByNumber: async () => baseExternalInvoice() }),
    }),
    (err) => err.status === 409 && err.code === 'ACCOUNTING_REQUEST_PENDING',
  );

  // Scheduled billing rejected -> 409
  await assert.rejects(
    () => linkSalesInvoice(createMockDb({
      version: baseVersion({ billing_schedule: { groups: [{ id: 'g1' }] } }),
    }), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-1042' }, {
      getAccountingProvider: async () => ({ name: 'xero', findSalesInvoiceByNumber: async () => baseExternalInvoice() }),
    }),
    (err) => err.status === 409 && err.code === 'SALES_SCHEDULE_OWNS_INVOICING',
  );

  // Existing link on same sale -> 409
  await assert.rejects(
    () => linkSalesInvoice(createMockDb({
      existingSaleLink: { id: 'link-existing', provider_invoice_id: 'ext-old' },
    }), TENANT_ID, { actorId: 'a' }, SALE_ID, { invoiceNumber: 'INV-1042' }, {
      getAccountingProvider: async () => ({ name: 'xero', findSalesInvoiceByNumber: async () => baseExternalInvoice() }),
    }),
    (err) => err.status === 409 && err.code === 'ACCOUNTING_INVOICE_ALREADY_LINKED',
  );
});

test('quotes and accounting link-invoice routes enforce MANAGE_ACCOUNTING, validate body, and return structured responses', async () => {
  const makeRes = () => ({
    statusCode: null,
    body: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });

  // Forbidden without MANAGE_ACCOUNTING
  const forbiddenQuoteHandler = createSalesQuotesHandler({
    db: createMockDb(),
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID, memberId: 'm1', roleId: 'r1' }),
    hasFeatureAccess: async () => false,
  });
  const resForbidden = makeRes();
  await forbiddenQuoteHandler({
    method: 'POST', url: `/api/sales/quotes/${QUOTE_ID}?action=link-invoice`, body: { invoiceNumber: 'INV-1042' },
  }, resForbidden);
  assert.equal(resForbidden.statusCode, 403);

  // Invalid body -> 400
  const adminDeps = {
    db: createMockDb(),
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID, tenantUserId: 'admin-1' }),
    getAccountingProvider: async () => ({
      name: 'xero',
      findSalesInvoiceByNumber: async () => baseExternalInvoice(),
    }),
  };
  const quoteHandler = createSalesQuotesHandler(adminDeps);
  const resBad = makeRes();
  await quoteHandler({
    method: 'POST', url: `/api/sales/quotes/${QUOTE_ID}?action=link-invoice`, body: { invoiceNumber: '   ' },
  }, resBad);
  assert.equal(resBad.statusCode, 400);

  // Success on quotes route -> 201
  const resOk = makeRes();
  await quoteHandler({
    method: 'POST', url: `/api/sales/quotes/${QUOTE_ID}?action=link-invoice`, body: { invoiceNumber: 'INV-1042' },
  }, resOk);
  assert.equal(resOk.statusCode, 201);
  assert.equal(resOk.body.invoice.invoiceNumber, 'INV-1042');

  // Structured error on accounting route -> 422 with code & details
  const accountingHandler = createSalesAccountingHandler({
    db: createMockDb(),
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID, tenantUserId: 'admin-1' }),
    getAccountingProvider: async () => ({
      name: 'xero',
      findSalesInvoiceByNumber: async () => baseExternalInvoice({ customerName: 'Different Org' }),
    }),
  });
  const resErr = makeRes();
  await accountingHandler({
    method: 'POST', url: `/api/sales/accounting/${SALE_ID}/link-invoice`, body: { invoiceNumber: 'INV-1042' },
  }, resErr);
  assert.equal(resErr.statusCode, 422);
  assert.equal(resErr.body.code, 'ACCOUNTING_INVOICE_CUSTOMER_MISMATCH');
  assert.match(resErr.body.error, /Different Org/);
});
