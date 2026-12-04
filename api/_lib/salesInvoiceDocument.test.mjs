import test from 'node:test';
import assert from 'node:assert/strict';
import { createSalesAccountingHandler } from '../sales/accounting/[...path].js';
import { fetchXeroInvoicePdf } from './xero.js';
import { fetchQuickBooksInvoicePdf } from './quickbooks.js';
import { __setRoleAccessOverlayForTests } from './roleVisibility.js';
import { PDFDocument } from 'pdf-lib';
__setRoleAccessOverlayForTests([]);

const document = await PDFDocument.create();
document.addPage().drawText('Isolated issued document');
const pdf = Buffer.from(await document.save());
function fixture(options = {}) {
  const provider = options.provider || 'xero';
  const calls = [];
  const link = {
    id: 'link', tenant_id: 'tenant', sale_id: 'sale', quote_version_id: 'version',
    provider, provider_invoice_id: 'issued-document', provider_invoice_number: 'INV/001"\r\n',
    ...(options.schedule ? { schedule_id: 'schedule' } : {}), ...options.link,
  };
  const receipt = {
    id: 'receipt', tenant_id: 'tenant', provider, operation: 'invoice',
    source_type: options.schedule ? 'sales_invoice_schedule' : 'sales_commercial_sale',
    source_id: options.schedule ? 'schedule' : 'sale',
    connection_id: 'original-connection', company_id: 'original-company',
    invoice_result: { id: 'issued-document' },
    snapshot: { environment: 'production', linkage: { saleId: 'sale', quoteVersionId: 'version' } },
    ...options.receipt,
  };
  const tables = {
    sales_commercial_sale: [{ id: 'sale', tenant_id: 'tenant', opportunity_id: 'opportunity' }],
    opportunity: [{ id: 'opportunity', tenant_id: 'tenant', owner_kind: 'member', owner_id: options.owner || 'member' }],
    opportunity_collaborator: options.collaborator ? [{ opportunity_id: 'opportunity', tenant_id: 'tenant', principal_kind: 'member', principal_id: 'member' }] : [],
    sales_accounting_invoice_link: [link],
    sales_invoice_schedule: [{ id: 'schedule', tenant_id: 'tenant', sale_id: 'sale', accounting_request_id: 'receipt', ...options.scheduleRow }],
    accounting_request_queue: options.noReceipt ? [] : [receipt],
    tenant_integrations: [{ tenant_id: 'tenant', integration_type: provider, is_enabled: !options.disabled }],
    [provider === 'xero' ? 'xero_token' : 'quickbooks_token']: options.disconnected ? [] : [{
      id: 'original-connection', app_tenant_id: 'tenant',
      [provider === 'xero' ? 'tenant_id' : 'realm_id']: options.company || 'original-company',
      environment: options.environment || 'production', ...options.connection,
    }],
  };
  const db = { from(table) {
    const filters = [];
    return {
      select() { return this; },
      eq(key, value) { filters.push(row => row[key] === value); return this; },
      async maybeSingle() {
        calls.push({ table });
        if (options.dbError) return { error: new Error('private database payload') };
        return { data: tables[table]?.find(row => filters.every(f => f(row))) || null };
      },
      then(resolve) { resolve({ data: (tables[table] || []).filter(row => filters.every(f => f(row))) }); },
    };
  } };
  const handler = createSalesAccountingHandler({
    db, getTenantContext: async () => ({
      tenantId: 'tenant', isAuthenticated: true, tenantUserId: 'admin', ...options.context,
    }),
    hasFeatureAccess: async (_role, feature) => feature === 'sales.view' && !options.denied,
    hasAdminAccess: async context => Boolean(context.tenantUserId),
    getDocumentProvider(name) {
      calls.push({ provider: name });
      return { async fetchInvoicePdf(...args) {
        calls.push({ args });
        if (options.providerError) throw new Error('secret upstream payload');
        return options.pdf ?? pdf;
      } };
    },
  });
  const res = {
    code: 200, headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
  };
  return { calls, res, run: (params = {}, method = 'GET', sale = 'sale') => handler({
    method, url: `/api/sales/accounting/${sale}?${new URLSearchParams({
      action: 'pdf', invoiceLinkId: 'link', ...params,
    })}`,
  }, res) };
}

for (const provider of ['xero', 'quickbooks']) {
  for (const schedule of [false, true]) test(`${provider}: ${schedule ? 'scheduled' : 'whole-sale/history'} reads persisted identity and original context`, async () => {
    const f = fixture({ provider, schedule });
    await f.run({ provider: 'untrusted-provider', invoiceId: 'untrusted-document', inline: 'true' });
    assert.equal(f.res.code, 200);
    assert.deepEqual(f.res.body, pdf);
    assert.deepEqual(f.calls.find(c => c.provider), { provider });
    assert.deepEqual(f.calls.find(c => c.args).args, ['issued-document', 'tenant', {
      connectionId: 'original-connection', companyId: 'original-company',
      ...(provider === 'quickbooks' ? { environment: 'production' } : {}),
    }]);
    assert.equal(f.res.headers['Content-Type'], 'application/pdf');
    assert.equal(f.res.headers['Content-Length'], pdf.length);
    assert.equal(f.res.headers['Content-Disposition'], 'inline; filename="invoice-INV-001-.pdf"');
    for (const key of ['Cache-Control', 'CDN-Cache-Control', 'Vercel-CDN-Cache-Control']) {
      assert.match(f.res.headers[key], /no-store/);
    }
    assert.equal(f.res.headers['X-Content-Type-Options'], 'nosniff');
    assert.ok(f.calls.every(c => !c.table || !['tenant_accounting_settings', 'sales_audit_event'].includes(c.table)));
  });
}
test('view-only Sales member can download without Manage Accounting', async () => {
  const f = fixture({ context: { tenantUserId: null, memberId: 'member', roleId: 'viewer' } });
  await f.run();
  assert.equal(f.res.code, 200);
  assert.match(f.res.headers['Content-Disposition'], /^attachment;/);
});
test('Sales collaborator can read a document without ownership or accounting management', async () => {
  const f = fixture({ owner: 'someone-else', collaborator: true, context: { tenantUserId: null, memberId: 'member', roleId: 'viewer' } });
  await f.run();
  assert.equal(f.res.code, 200);
});
for (const [name, options, status] of [
  ['unauthenticated', { context: { isAuthenticated: false } }, 401],
  ['no Sales authority', { context: { tenantUserId: null, memberId: 'member', roleId: 'viewer' }, denied: true }, 403],
  ['Sales viewer cannot access another owner sale', { owner: 'someone-else', context: { tenantUserId: null, memberId: 'member', roleId: 'viewer' } }, 404],
  ['tenant mismatch', { context: { tenantMismatch: true } }, 409],
  ['other tenant', { context: { tenantId: 'other' } }, 404],
  ['link belongs to another sale', { link: { sale_id: 'another-sale' } }, 404],
  ['link belongs to another tenant', { link: { tenant_id: 'other' } }, 404],
  ['uncreated document', { link: { provider_invoice_id: null } }, 404],
  ['unsupported provider', { link: { provider: 'unsupported' } }, 404],
  ['legacy identity without binding', { noReceipt: true }, 409],
  ['different receipt invoice', { receipt: { invoice_result: { id: 'another-document' } } }, 409],
  ['receipt from another sale', { receipt: { snapshot: { linkage: { saleId: 'other', quoteVersionId: 'version' } } } }, 409],
  ['receipt from another quote version', { receipt: { snapshot: { linkage: { saleId: 'sale', quoteVersionId: 'other' } } } }, 409],
  ['disconnected', { disconnected: true }, 409],
  ['disabled integration', { disabled: true }, 409],
  ['replaced connection', { connection: { id: 'replacement-connection' } }, 409],
  ['different company', { company: 'another-company' }, 409],
  ['different QuickBooks environment', { provider: 'quickbooks', environment: 'sandbox' }, 409],
  ['schedule from another sale', { schedule: true, scheduleRow: { sale_id: 'other' } }, 409],
  ['schedule with different request', { schedule: true, scheduleRow: { accounting_request_id: 'other' } }, 409],
  ['database failure', { dbError: true }, 503],
]) test(`${name} cannot reach provider`, async () => {
  const f = fixture(options);
  await f.run();
  assert.equal(f.res.code, status);
  assert.equal(f.calls.some(c => c.provider), false);
  assert.doesNotMatch(JSON.stringify(f.res.body), /secret|private database|original-company/);
  assert.match(f.res.headers['Cache-Control'], /no-store/);
});
for (const options of [{ providerError: true }, { pdf: Buffer.from('<html>failure</html>') }, { pdf: Buffer.from('%PDF-1.4\nmalformed') }, { pdf: Buffer.alloc(0) }, { pdf: 'https://provider.example/invoice' }]) {
  test(`provider failure or invalid bytes are sanitized ${JSON.stringify(options)}`, async () => {
    const f = fixture(options);
    await f.run();
    assert.equal(f.res.code, 502);
    assert.doesNotMatch(JSON.stringify(f.res.body), /secret|upstream|recreat/i);
    assert.equal(f.res.headers['Content-Type'], undefined);
  });
}
test('guessed sale, missing link and unsupported method cannot retrieve a PDF', async () => {
  for (const [params, method, sale, status] of [[{}, 'GET', 'other', 404], [{ invoiceLinkId: 'guessed' }, 'GET', 'sale', 404], [{ invoiceLinkId: '' }, 'GET', 'sale', 400], [{}, 'POST', 'sale', 405]]) {
    const f = fixture();
    await f.run(params, method, sale);
    assert.equal(f.res.code, status);
    assert.equal(f.calls.some(c => c.provider), false);
  }
});

for (const provider of ['xero', 'quickbooks']) {
  const loadToken = async () => ({ accessToken: 'fixture-only', tenantId: 'company', realmId: 'company', connectionId: 'connection', environment: 'sandbox' });
  const invoke = (expected, dependencies) => provider === 'xero'
    ? fetchXeroInvoicePdf('document/with?chars', 'tenant', expected, dependencies)
    : fetchQuickBooksInvoicePdf('tenant', 'document/with?chars', expected, dependencies);
  test(`${provider} PDF adapter uses GET, authenticated headers and encoded persisted document`, async () => {
    const calls = [];
    const result = await invoke({ companyId: 'company', connectionId: 'connection', ...(provider === 'quickbooks' ? { environment: 'sandbox' } : {}) }, {
      loadToken, fetch: async (url, options) => {
        calls.push({ url, options });
        return new Response(pdf);
      },
    });
    assert.deepEqual(result, pdf);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /document%2Fwith%3Fchars/);
    assert.equal(calls[0].options.method || 'GET', 'GET');
    assert.equal(calls[0].options.headers.Accept, 'application/pdf');
    assert.equal(calls[0].options.headers.Authorization, 'Bearer fixture-only');
    if (provider === 'xero') assert.equal(calls[0].options.headers['xero-tenant-id'], 'company');
    else assert.match(calls[0].url, /sandbox/);
  });
  test(`${provider} adapter refuses changed token binding before any document request`, async () => {
    for (const expected of [{ companyId: 'other' }, { connectionId: 'other' }, ...(provider === 'quickbooks' ? [{ environment: 'production' }] : [])]) {
      await assert.rejects(invoke(expected, { loadToken, fetch: () => assert.fail('wrong company contacted') }), /unavailable/);
    }
    await assert.rejects(invoke({}, { loadToken, fetch: async () => new Response('private failure', { status: 503 }) }));
  });
}
