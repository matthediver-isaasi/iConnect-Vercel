import test from 'node:test';
import assert from 'node:assert/strict';
import {
  invoiceBillingDetails,
  invoiceLines,
  prepareFormInvoiceSource,
  linkFormInvoiceSource,
  enqueueStripeFormInvoice,
} from './formInvoiceOrder.js';

test('invoice linkage serializes its JSON compare-and-swap filter', async () => {
  const snapshot = { linkage: { formId: 'form' } };
  const authority = { version: 1, provider: 'xero', companyId: 'company', connectionId: 'connection', amount: 120, currency: 'GBP', snapshot };
  const source = { id: 'submission', form_id: 'form', payment_provider: 'invoice', payment_amount: 120, payment_currency: 'GBP',
    payment_meta: { invoice_order: authority, other: 'preserved' } };
  let update;
  const db = { from() { const q = {
    select() { return q; }, update(value) { update = value; return q; },
    eq(key, value) { if (key === 'payment_meta') assert.deepEqual(JSON.parse(value), source.payment_meta); return q; },
    async maybeSingle() { return { data: update ? { id: source.id } : source, error: null }; },
  }; return q; } };
  assert.deepEqual(await linkFormInvoiceSource({ db, row: { tenant_id: 'tenant', source_id: source.id,
    provider: 'xero', company_id: 'company', connection_id: 'connection', snapshot, invoice_result: { id: 'invoice' } } }), { linked: true });
  assert.equal(update.payment_meta.other, 'preserved');
  assert.equal(update.payment_meta.invoice_result.id, 'invoice');
});

test('invoice billing requires explicit stored text/email mappings', () => {
  const field = { invoice_billing_name_field_id: 'name', invoice_billing_email_field_id: 'email' };
  const fields = [{ id: 'name', type: 'text' }, { id: 'email', type: 'email' }];
  assert.equal(invoiceBillingDetails(field, fields, { name: 'Buyer', email: 'buyer@example.org' }).name, 'Buyer');
  assert.throws(() => invoiceBillingDetails(field, fields, { name: 'Buyer', email: 'bad' }), /billing name and email/);
  assert.throws(() => invoiceBillingDetails({}, fields, { name: 'Buyer', email: 'buyer@example.org' }), /billing name and email/);
});

for (const scenario of ['missing-link', 'existing-link', 'conflict', 'foreign-organization', 'concurrent-change']) {
  test(`organisation invoice activity linkage: ${scenario}`, async () => {
    const snapshot = { linkage: { formId: 'form' }, organizationCustomer: { organizationId: 'org' } };
    const source = { id: 'submission', form_id: 'form', organization_id: scenario === 'conflict'
      ? 'other-org' : scenario === 'existing-link' ? 'org' : null,
    payment_provider: 'invoice', payment_amount: 120, payment_currency: 'GBP',
    payment_meta: { invoice_order: { version: 1, provider: 'xero', companyId: 'company',
      connectionId: 'connection', amount: 120, currency: 'GBP', snapshot } } };
    let written;
    const db = { from(table) {
      const filters = {};
      const q = { select() { return q; }, eq(k, v) { filters[k] = v; return q; },
        is(k, v) { filters[k] = v; return q; },
        update(v) { written = v; return q; },
        async maybeSingle() {
          assert.equal(filters.tenant_id, 'tenant');
          if (table === 'organization') {
            assert.equal(filters.id, 'org');
            return { data: scenario === 'foreign-organization' ? null : { id: 'org' } };
          }
          if (written) {
            assert.equal(filters.organization_id, source.organization_id);
            return { data: scenario === 'concurrent-change' ? null : { id: source.id } };
          }
          return { data: source };
        },
      };
      return q;
    } };
    const run = () => linkFormInvoiceSource({ db, row: { tenant_id: 'tenant', source_id: source.id,
      provider: 'xero', company_id: 'company', connection_id: 'connection', snapshot, invoice_result: { id: 'invoice' } } });
    if (['conflict', 'foreign-organization', 'concurrent-change'].includes(scenario)) {
      await assert.rejects(run);
      if (scenario !== 'concurrent-change') assert.equal(written, undefined);
    } else {
      assert.deepEqual(await run(), { linked: true });
      assert.equal(written.organization_id, scenario === 'missing-link' ? 'org' : undefined);
      assert.equal(written.created_organization_id, undefined);
      assert.equal(written.submission_data, undefined);
      assert.equal(written.payment_meta.invoice_result.id, 'invoice');
    }
  });
}

test('ordinary invoice preserves gross amount and explicit default tax', () => {
  const [line] = invoiceLines({ amount: 120, label: 'Order', taxOptions: [{ id: 'OUTPUT2', rateBps: 2000 }],
    defaultCode: 'OUTPUT2', accountCode: '200' });
  assert.equal(line.netMinor, 10000);
  assert.equal(line.taxMinor, 2000);
  assert.equal(line.grossMinor, 12000);
  assert.throws(() => invoiceLines({ amount: 120, taxOptions: [], accountCode: '200' }), /default sales tax/);
});

test('cart invoice retains line-rounded economics and fails ambiguous tax mapping', () => {
  const input = { cartTerms: { lines: [{ name: 'Bundle', quantity: 3, taxRateBps: 2000,
    netMinor: 303, taxMinor: 61, grossMinor: 364 }] },
  taxOptions: [{ id: 'OUTPUT2', rateBps: 2000 }], accountCode: '200' };
  assert.equal(invoiceLines(input)[0].taxMinor, 61);
  assert.throws(() => invoiceLines({ ...input, taxOptions: [...input.taxOptions, { id: 'OTHER', rateBps: 2000 }] }), /unambiguous/);
});

test('invoice preparation publishes frozen cart lines and no settlement instruction', async () => {
  const row = { tenant_id: 'tenant', source_type: 'form_invoice_order', source_id: 'submission',
    provider: 'xero', company_id: 'company', snapshot: { version: 1, preparation: true, payment: null,
      linkage: { formId: 'form' }, lines: [{ description: 'Bundle', quantity: 1, netMinor: 10000,
        taxMinor: 2000, grossMinor: 12000, taxCode: 'OUTPUT2', accountCode: '200' }],
      invoice: { args: { appTenantId: 'tenant', currency: 'GBP' }, totalMinor: 12000, settings: {},
        dueDate: '2026-12-11', invoiceDate: '2026-11-11' } } };
  const result = await prepareFormInvoiceSource({ row, transport: {} }, { prepare: async args => {
    assert.equal(args.markAsPaid, false);
    return { companyId: 'company', contactId: 'contact', payload: { Type: 'ACCREC',
      Status: 'DRAFT', CurrencyCode: 'GBP', Contact: { ContactID: 'contact' },
      LineItems: [{ UnitAmount: 120 }] } };
  } });
  assert.equal(result.payment, null);
  assert.equal(result.invoice.envelope.payload.Status, 'AUTHORISED');
  assert.equal(result.invoice.envelope.payload.LineItems[0].UnitAmount, 100);
  assert.equal(result.invoice.envelope.expected.totalMinor, 12000);
});

test('cart accounting stays frozen on every line and TBC reference has no recovery suffix', async () => {
  for (const reference of ['TBC', 'PO-42']) {
    const lines = invoiceLines({
      cartTerms: { lines: [{ name: 'Bundle', quantity: 1, taxRateBps: 2000,
        netMinor: 10000, taxMinor: 2000, grossMinor: 12000 },
      { name: 'Product', quantity: 1, taxRateBps: 2000,
        netMinor: 1000, taxMinor: 200, grossMinor: 1200 }] },
      taxOptions: [{ id: 'OUTPUT2', rateBps: 2000 }], accountCode: '201', projectCode: 'Exhibition',
    });
    const row = { tenant_id: 'tenant', source_type: 'form_invoice_order', source_id: 'submission',
      provider: 'xero', company_id: 'company', snapshot: { version: 1, preparation: true, payment: null,
        linkage: { formId: 'form' }, lines,
        invoice: { args: { appTenantId: 'tenant', currency: 'GBP', reference }, totalMinor: 13200, settings: {},
          recoveryUrl: 'https://example.org/portal', dueDate: '2026-12-11', invoiceDate: '2026-11-11' } } };
    const result = await prepareFormInvoiceSource({ row, transport: {} }, { prepare: async args => ({
      companyId: 'company', contactId: 'contact', payload: { Type: 'ACCREC', Reference: args.reference,
        CurrencyCode: 'GBP', Contact: { ContactID: 'contact' }, LineItems: [{ UnitAmount: 132 }] },
    }) });
    const envelope = result.invoice.envelope;
    assert.equal(envelope.payload.Reference, reference);
    assert.equal(envelope.expected.fields.Reference, reference);
    assert.equal(envelope.markerField, 'Url');
    assert.match(envelope.payload.Url, /accountingRequest=/);
    for (const line of envelope.payload.LineItems) {
      assert.equal(line.AccountCode, '201');
      assert.deepEqual(line.Tracking, [{ Name: 'Projects', Option: 'Exhibition' }]);
    }
    assert.deepEqual(envelope.expected.fields.LineItems, envelope.payload.LineItems);
    assert.equal(envelope.expected.totalMinor, 13200);
    assert.equal(result.payment, null);
  }
});

test('invoice linkage is idempotent when invoice_result already matches and rejects conflicts', async () => {
  const snapshot = { linkage: { formId: 'form' } };
  const authority = { version: 1, provider: 'xero', companyId: 'company', connectionId: 'connection', amount: 120, currency: 'GBP', snapshot };
  const makeDb = existingInvoiceResult => {
    let updated = false;
    const source = {
      id: 'submission', form_id: 'form', payment_provider: 'invoice', payment_amount: 120, payment_currency: 'GBP',
      payment_meta: { invoice_order: authority, invoice_result: existingInvoiceResult },
    };
    const db = {
      wasUpdated: () => updated,
      from() {
        const q = {
          select() { return q; },
          update() { updated = true; return q; },
          eq() { return q; },
          is() { return q; },
          async maybeSingle() { return { data: source, error: null }; },
        };
        return q;
      },
    };
    return db;
  };

  const sameDb = makeDb({ id: 'inv-1', invoiceNumber: 'INV-9794' });
  const sameResult = await linkFormInvoiceSource({
    db: sameDb,
    row: { tenant_id: 'tenant', source_id: 'submission', provider: 'xero', company_id: 'company',
      connection_id: 'connection', snapshot, invoice_result: { id: 'inv-1', invoiceNumber: 'INV-9794' } },
  });
  assert.deepEqual(sameResult, { linked: true });
  assert.equal(sameDb.wasUpdated(), false);

  const conflictDb = makeDb({ id: 'inv-other', invoiceNumber: 'INV-9999' });
  await assert.rejects(
    () => linkFormInvoiceSource({
      db: conflictDb,
      row: { tenant_id: 'tenant', source_id: 'submission', provider: 'xero', company_id: 'company',
        connection_id: 'connection', snapshot, invoice_result: { id: 'inv-1', invoiceNumber: 'INV-9794' } },
    }),
    err => err.code === 'FORM_INVOICE_LINK_CONFLICT' && err.permanent === true,
  );
  assert.equal(conflictDb.wasUpdated(), false);
});

test('Stripe form invoice preparation builds both invoice and Xero payment envelopes', async () => {
  const lines = [{ description: 'Bronze Sponsor - Stand 32', quantity: 1, netMinor: 262300, taxMinor: 52460,
    grossMinor: 314760, taxCode: 'OUTPUT2', accountCode: '220', projectCode: 'S2027' }];
  const row = {
    tenant_id: 'tenant', source_type: 'form_invoice_order', source_id: 'sub-stripe',
    provider: 'xero', company_id: 'company',
    snapshot: {
      version: 1, preparation: true,
      linkage: { formId: 'form', paymentProvider: 'stripe', paymentReference: 'pi_test_123' },
      lines,
      invoice: {
        args: { appTenantId: 'tenant', currency: 'GBP', reference: 'pi_test_123' },
        totalMinor: 314760, settings: {},
        recoveryUrl: 'https://example.org/portal', dueDate: '2026-12-05', invoiceDate: '2026-12-05',
      },
      payment: {
        bankSetting: { key: 'xero_stripe_bank_account_code', value: '600' },
        collection: { amountMinor: 314760, currency: 'GBP', date: '2026-12-05', reference: 'pi_test_123' },
      },
    },
  };
  const prepared = await prepareFormInvoiceSource({ row, transport: {} }, {
    prepare: async args => ({
      companyId: 'company', contactId: 'contact-1',
      payload: { Type: 'ACCREC', Reference: args.reference, CurrencyCode: 'GBP',
        Contact: { ContactID: 'contact-1' }, LineItems: [{ UnitAmount: 2623 }] },
    }),
    resolveStripeBankAccountId: async () => 'bank-acct-600',
  });
  assert.equal(prepared.invoice.envelope.payload.Status, 'AUTHORISED');
  assert.equal(prepared.invoice.envelope.expected.totalMinor, 314760);
  assert.equal(prepared.payment.envelope.kind, 'payment');
  assert.equal(prepared.payment.envelope.payload.Invoice.InvoiceID, '$invoice');
  assert.equal(prepared.payment.envelope.payload.Account.AccountID, 'bank-acct-600');
  assert.equal(prepared.payment.envelope.payload.Amount, 3147.6);
  assert.equal(prepared.payment.envelope.expected.invoiceId, '$invoice');
  assert.equal(prepared.payment.envelope.expected.accountId, 'bank-acct-600');
});

test('Stripe form invoice linkage verifies payment_recorded and stores invoice_result + invoice_order', async () => {
  const snapshot = {
    linkage: { formId: 'form', paymentProvider: 'stripe', paymentReference: 'pi_test_123' },
    payment: { collection: { amountMinor: 314760, currency: 'GBP', date: '2026-12-05', reference: 'pi_test_123' } },
  };
  const source = {
    id: 'sub-stripe', form_id: 'form', organization_id: null,
    payment_provider: 'stripe', payment_status: 'paid', payment_reference: 'pi_test_123',
    payment_amount: 3147.6, payment_currency: 'GBP',
    payment_meta: { stripe_feature: 'forms' },
  };
  let written;
  const db = {
    from() {
      const q = {
        select() { return q; },
        update(v) { written = v; return q; },
        eq() { return q; },
        is() { return q; },
        async maybeSingle() { return { data: written ? { id: source.id } : source, error: null }; },
      };
      return q;
    },
  };
  await assert.rejects(
    () => linkFormInvoiceSource({
      db,
      row: {
        tenant_id: 'tenant', source_id: source.id, provider: 'xero', company_id: 'company', connection_id: 'conn',
        snapshot, invoice_result: { id: 'inv-1', invoiceNumber: 'INV-9801' },
        payment_status: 'pending', payment_result: null,
      },
    }),
    err => err.code === 'FORM_INVOICE_PAYMENT_NOT_VERIFIED',
  );
  const res = await linkFormInvoiceSource({
    db,
    row: {
      tenant_id: 'tenant', source_id: source.id, provider: 'xero', company_id: 'company', connection_id: 'conn',
      snapshot, invoice_result: { id: 'inv-1', invoiceNumber: 'INV-9801' },
      payment_status: 'done', payment_result: { id: 'pay-1', payment_recorded: true },
    },
  });
  assert.deepEqual(res, { linked: true });
  assert.equal(written.payment_meta.invoice_result.id, 'inv-1');
  assert.equal(written.payment_meta.invoice_result.payment_recorded, true);
  assert.equal(written.payment_meta.invoice_result.payment_id, 'pay-1');
  assert.equal(written.payment_meta.invoice_order.companyId, 'company');
  assert.equal(written.payment_meta.invoice_order.connectionId, 'conn');
  assert.equal(written.payment_meta.stripe_feature, 'forms');
});

test('enqueueStripeFormInvoice freezes cart lines, nominal/project codes, and Stripe bank clearing account', async () => {
  let submitted;
  const db = {
    from(table) {
      const q = {
        select() { return q; },
        eq() { return q; },
        in() {
          if (table === 'system_settings') {
            return Promise.resolve({
              data: [
                { setting_key: 'xero_invoice_enabled', setting_value: 'true' },
                { setting_key: 'xero_sales_account_code', setting_value: '210' },
                { setting_key: 'xero_stripe_bank_account_code', setting_value: '600' },
              ],
              error: null,
            });
          }
          return q;
        },
        async maybeSingle() {
          if (table === 'sales_settings') return { data: { default_product_tax_code: { id: 'OUTPUT2' } }, error: null };
          return { data: null, error: null };
        },
      };
      return q;
    },
  };
  const submission = {
    id: 'sub-stripe', tenant_id: 'tenant', form_id: 'form',
    created_date: '2026-12-05T15:25:56.454Z',
    payment_provider: 'stripe', payment_status: 'paid',
    payment_amount: 3147.6, payment_currency: 'GBP', payment_reference: 'pi_test_123',
    payment_meta: { price_field_id: 'cart-field', stripe_feature: 'forms' },
    submission_data: {
      __cart_receipt: {
        version: 1, currency: 'GBP', netMinor: 262300, taxMinor: 52460, grossMinor: 314760,
        lines: [{ id: 'b1', kind: 'bundle', name: 'Bronze Sponsor - Stand 32', quantity: 1,
          netMinor: 262300, taxMinor: 52460, grossMinor: 314760, taxRateBps: 2000 }],
      },
    },
  };
  const form = {
    id: 'form', name: 'Spring Meeting Exhibitor Booking',
    fields: [
      { id: 'cart-field', type: 'sales_cart', nominal_code: '220', project_code: 'S2027' },
      { id: 'pay-field', type: 'payment', price_field_id: 'cart-field', payment_providers: ['stripe', 'invoice'] },
    ],
  };
  const outcome = await enqueueStripeFormInvoice({ db, submission, form }, {
    accountingQueueEnabled: () => true,
    resumeAccountingSource: async () => null,
    getActiveAccountingProvider: async () => 'xero',
    resolveAccountingQueueBinding: async () => ({ connectionId: 'conn-1', companyId: 'comp-1' }),
    resolveBilling: async () => ({ billing: { name: 'IsoStock Ltd', email: 'sales@isostock.com', address: null }, organizationCustomer: null }),
    listCatalogueTaxOptions: async () => ({ items: [{ id: 'OUTPUT2', rateBps: 2000 }] }),
    freezeMembershipPreparation: async ({ args, totalMinor }) => ({ args, totalMinor }),
    submitUnpreparedAccountingRequest: async payload => { submitted = payload; return { accounting_state: 'complete' }; },
  });
  assert.equal(outcome.status, 'complete');
  assert.equal(submitted.sourceType, 'form_invoice_order');
  assert.equal(submitted.sourceId, 'sub-stripe');
  assert.equal(submitted.snapshot.lines[0].accountCode, '220');
  assert.equal(submitted.snapshot.lines[0].projectCode, 'S2027');
  assert.equal(submitted.snapshot.payment.bankSetting.value, '600');
  assert.equal(submitted.snapshot.payment.collection.amountMinor, 314760);
  assert.equal(submitted.snapshot.payment.collection.reference, 'pi_test_123');
  assert.equal(submitted.snapshot.linkage.paymentProvider, 'stripe');
});
