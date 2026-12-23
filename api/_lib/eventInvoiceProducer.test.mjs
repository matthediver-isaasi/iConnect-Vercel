import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareAccountingEventSource } from './accountingEventSource.js';
import { readFile } from 'node:fs/promises';
import {
  enqueueCheckoutEventInvoice, eventInvoiceContact, simpleEventInvoiceLines,
  complexEventInvoiceLines, capturedEventSettlement, invoiceBookerLabel,
} from './eventInvoiceProducer.js';
import { validRecoverySnapshot, validRecoveryTaxIntent } from './eventInvoiceRecovery.js';
import { publicInvoicePoBillingContact } from '../../shared/publicInvoicePoAddress.js';
import { publicPoInvoiceLines } from './publicInvoicePoBilling.js';

function fixture({ provider = 'xero', enabled = 'true', invoiceStatus = 'AUTHORISED', settingsError = false, tokens, enqueueError = false } = {}) {
  const calls = [], queued = [];
  const rows = {
    system_settings: [
      ['xero_invoice_enabled', enabled], ['xero_sales_account_code', '200'],
      ['xero_invoice_status', invoiceStatus], ['xero_stripe_bank_account_code', '090'],
    ].map(([setting_key, setting_value]) => ({ setting_key, setting_value })),
    tenant_accounting_settings: { active_provider: provider },
    xero_token: tokens || [{ id: 'connection-a', tenant_id: 'xero-org-a' }],
    event_invoice_payment_binding: { policy_id: 'policy-a' },
    quickbooks_token: [{ id: 'qb-connection', realm_id: 'qb-company', environment: 'production' }],
  };
  const db = {
    from(table) {
      const call = { table, filters: [] }; calls.push(call);
      const query = {
        select(columns) { call.columns = columns; return query; },
        eq(key, value) { call.filters.push([key, value]); return query; },
        in(key, values) { call.filters.push([key, values]); return query; },
        update(value) { call.update = value; return query; },
        maybeSingle() { return query; },
        then(resolve, reject) {
          return Promise.resolve({
            data: table === 'event_invoice_address_policy' ? { snapshot: {
              version: 1, tenantId: 'tenant-a', eventId: 'event-a', memberId: 'member-a',
              source: input.source === 'booking' ? 'simple' : 'complex',
              provider: { connectionId: 'connection-a', xeroTenantId: 'xero-org-a' },
              contact: structuredClone(input.contact), existingContactId: null, mode: 'personal',
              address: { source: 'structured', address: { invoicing_address_line1: 'Selected invoice street',
                invoicing_city: 'London', invoicing_postal_code: 'SW1A 1AA', invoicing_country: 'United Kingdom' } },
            } } : rows[table] || null,
            error: settingsError && table === 'system_settings' ? { message: 'offline' } : null,
          }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const deps = {
    logger: { error() {} },
    enqueue: async args => {
      queued.push(args);
      if (enqueueError) throw new Error('queue unavailable');
      return { status: validRecoverySnapshot(args.snapshot) || validRecoveryTaxIntent(args.snapshot) ? 'pending' : 'needs_review' };
    },
  };
  const event = {
    id: 'event-a', tenant_id: 'tenant-a', title: 'Historical event',
    internal_reference: 'PROJECT-A', xero_account_code: ' 201 ',
    pricing_config: { ticket_classes: [{ id: 'ticket-a', vat_rate_key: 'NONE', vat_rate_percentage: 0 }] },
  };
  const contact = eventInvoiceContact({
    source: 'booking', member: { id: 'member-a', first_name: 'Actual', last_name: 'Purchaser', email: 'purchaser@example.test' },
  });
  const input = {
    db, tenantId: 'tenant-a', source: 'booking', bookingGroupReference: 'BOOK-A',
    event, amount: 25, currency: 'gbp', paymentMethod: 'account', contact,
    purchaseOrderNumber: 'PO-ORIGINAL', now: new Date('2026-01-01T10:00:00Z'),
    buildLines: accountCode => simpleEventInvoiceLines({
      event, bookingAttendees: [{ first_name: 'Different', last_name: 'Attendee', email: 'attendee@example.test' }],
      ticketsRequired: 1, ticketClassName: 'Standard', ticketClassId: 'ticket-a',
      ticketClassPrice: 25, totalCost: 25, voucherAmountApplied: 0,
      validatedTrainingFundAmount: 0, validatedRemainingBalance: 25,
    }, accountCode),
  };
  return { db, deps, input, calls, queued, event };
}

test('manual public PO captures organisation address, Projects tracking and PO in durable Xero evidence', async () => {
  const f=fixture();
  f.input.paymentMethod='invoice';
  f.input.contact=publicInvoicePoBillingContact({
    organization:'Invoice Organisation',invoicing_address_line1:'1 Road',invoicing_address_line2:'',
    invoicing_city:'London',invoicing_region:'London',invoicing_postal_code:'N1 1AA',invoicing_country:'United Kingdom',
  },{first_name:'Original',last_name:'Booker',email:'booker@example.test'},'member-a');
  f.input.booker={first_name:'Original',last_name:'Booker',email:'booker@example.test'};
  f.input.buildLines=accountCode=>publicPoInvoiceLines({
    projectCode:'PROJECT-A',lines:[{description:'Event ticket',amount:25,taxType:'NONE',taxPercentage:0}],
  },accountCode);
  await enqueueCheckoutEventInvoice(f.input,f.deps);
  const snapshot=f.queued[0].snapshot;
  assert.equal(snapshot.invoice.Contact.Name,'Invoice Organisation');
  assert.equal(snapshot.invoice.Contact.Addresses[0].City,'London');
  assert.equal(snapshot.invoice.Contact.Addresses[0].PostalCode,'N1 1AA');
  assert.deepEqual(snapshot.invoice.LineItems[0].Tracking,[{Name:'Projects',Option:'PROJECT-A'}]);
  assert.equal(snapshot.invoice.Reference,'PO-ORIGINAL');
  assert.equal(snapshot.booker.email,'booker@example.test');
  assert.equal(snapshot.settlement,null);
  assert.ok(validRecoverySnapshot(snapshot));
});

function paymentIntent(overrides = {}) {
  return {
    id: 'pi_original', status: 'succeeded', livemode: true, amount: 2500, amount_received: 2500,
    currency: 'gbp', metadata: { event_id: 'event-a', tenant_id: 'tenant-a',
      event_invoice_policy_id: 'policy-a', event_invoice_member_id: 'member-a' }, capture_method: 'automatic',
    created: 1700000000,
    latest_charge: {
      id: 'ch_original', status: 'succeeded', livemode: true, paid: true, captured: true,
      amount_captured: 2500, currency: 'gbp', created: 1767225900,
      payment_intent: 'pi_original', amount_refunded: 0,
      billing_details: { address: { line1: 'Stripe road', city: 'London', postal_code: 'SW1A 1AA', country: 'GB' } },
    },
    ...overrides,
  };
}

for (const enabled of [undefined, 'false']) test(`QuickBooks checkout ignores Xero enable flag (${enabled}) and maps Xero VAT evidence to explicit QBO code`, async () => {
  const f = fixture({ enabled, provider: 'quickbooks' });
  f.input.booker = { id: 'booker', first_name: 'Actual', last_name: 'Booker', email: 'booker@example.test', password_hash: 'private' };
  const originalFrom = f.input.db.from;
  f.input.db.from = table => {
    if (table !== 'system_settings') return originalFrom(table);
    return {
      select() { return this; }, eq() { return this; },
      async in() { return { data: [
        ...(enabled === undefined ? [] : [{ setting_key: 'xero_invoice_enabled', setting_value: enabled }]),
        { setting_key: 'quickbooks_event_item_id', setting_value: '42' },
        { setting_key: 'quickbooks_event_tax_code_id', setting_value: '7' },
      ] }; },
    };
  };
  const ticket = f.event.pricing_config.ticket_classes[0];
  Object.assign(ticket, { vat_rate_key: 'OUTPUT2', vat_rate_percentage: 20 });
  let snapshot;
  f.input.db.rpc = async (name, args) => {
    assert.equal(name, 'accounting_event_capture');
    assert.equal(args.p_company, 'qb-company');
    snapshot = structuredClone(args.p_snapshot);
    return { data: { id: 'queue-id', state: 'pending' } };
  };
  assert.deepEqual(await enqueueCheckoutEventInvoice(f.input, f.deps), { status: 'pending', queued: true });
  assert.equal(f.queued.length, 0, 'Xero writer is never selected');
  assert.equal(snapshot.invoice.lines[0].TaxType, 'OUTPUT2');
  assert.equal(snapshot.invoice.lines[0]._checkoutTaxPercentage, 20);
  assert.deepEqual(snapshot.invoice.booker, { id: 'booker', first_name: 'Actual', last_name: 'Booker', email: 'booker@example.test' });
  assert.match(snapshot.invoice.lines[0].Description, /^Booked by: Actual Booker — booker@example.test/);
  const urls = [];
  const transport = { async fetch(url) {
    urls.push(url);
    if (url.endsWith('/item/42')) return Response.json({ Item: { Id: '42', Type: 'Service' } });
    if (url.endsWith('/taxcode/7')) return Response.json({ TaxCode: { Id: '7', SalesTaxRateList: { TaxRateDetail: [{ TaxRateRef: { value: '9' } }] } } });
    if (url.endsWith('/taxrate/9')) return Response.json({ TaxRate: { Id: '9', RateValue: 20 } });
    if (url.includes('/query?')) return Response.json({ QueryResponse: { Customer: [{ Id: 'buyer', PrimaryEmailAddr: { Address: 'purchaser@example.test' } }] } });
    assert.fail('Unexpected provider request');
  } };
  const row = { tenant_id: 'tenant-a', source_type: 'booking', source_id: 'BOOK-A', company_id: 'qb-company', provider: 'quickbooks', snapshot };
  const resolved = await prepareAccountingEventSource({ db: f.input.db, row, transport });
  assert.equal(resolved.invoice.envelope.payload.Line[0].SalesItemLineDetail.TaxCodeRef.value, '7');
  assert.equal(resolved.invoice.envelope.expected.totalMinor, 2500);
  assert.ok(!urls.some(url => url.includes('OUTPUT2')));
  snapshot.invoice.lines[0]._checkoutTaxPercentage = 5;
  await assert.rejects(prepareAccountingEventSource({ db: f.input.db, row, transport }), { code: 'ACCOUNTING_EVENT_TAX_RATE_UNMAPPED' });
});

test('simple checkout captures historical purchaser, PO, dates, tax, tracking, account and currency without provider calls', async () => {
  const f = fixture();
  assert.deepEqual(await enqueueCheckoutEventInvoice(f.input, f.deps), { status: 'pending', queued: true });
  const { snapshot, ...scope } = f.queued[0];
  assert.equal(scope.tenantId, 'tenant-a');
  assert.equal(scope.source, 'booking');
  assert.equal(scope.bookingGroupReference, 'BOOK-A');
  assert.deepEqual(snapshot.provider, { connectionId: 'connection-a', xeroTenantId: 'xero-org-a' });
  assert.equal(snapshot.invoice.Contact.Name, 'Actual Purchaser');
  assert.equal(snapshot.invoice.Contact.EmailAddress, 'purchaser@example.test');
  assert.equal(snapshot.invoice.Reference, 'PO-ORIGINAL');
  assert.equal(snapshot.invoice.Date, '2026-01-01');
  assert.equal(snapshot.invoice.DueDate, '2026-01-31');
  assert.equal(snapshot.invoice.CurrencyCode, 'GBP');
  assert.equal(snapshot.invoice.Status, 'AUTHORISED');
  assert.equal(snapshot.invoice.LineAmountTypes, 'Inclusive');
  assert.equal(snapshot.invoice.LineItems[0].AccountCode, '201');
  assert.equal(snapshot.invoice.LineItems[0].TaxType, 'NONE');
  assert.equal(snapshot.invoice.LineItems[0].TaxAmount, 0);
  assert.deepEqual(snapshot.invoice.LineItems[0].Tracking, [{ Name: 'Projects', Option: 'PROJECT-A' }]);
  f.event.internal_reference = 'CHANGED';
  f.input.contact.name = 'CHANGED';
  assert.equal(snapshot.contact.name, 'Actual Purchaser');
  assert.equal(snapshot.invoice.LineItems[0].Tracking[0].Option, 'PROJECT-A');
  assert.ok(f.calls.every(call => call.filters.some(([key, value]) => ['tenant_id', 'app_tenant_id'].includes(key) && value === 'tenant-a')));
  assert.equal(f.calls.find(call => call.table === 'xero_token').columns, 'id, tenant_id');
});

test('complex checkout preserves original org address and each ticket/credit line', async () => {
  const f = fixture();
  f.input.source = 'complex_event_booking';
  f.input.contact = eventInvoiceContact({
    source: f.input.source,
    org: { id: 'org-a', name: 'Historical company', invoicing_email: 'billing@example.test', address: 'Street\nTown\nAA1 1AA' },
  });
  const items = [{
    attendees: [{ first_name: 'An', last_name: 'Attendee' }, { email: 'other@example.test' }],
    serverTicket: { name: 'Early ticket' }, authoritativePrice: 20,
    ticketClass: { vat_rate_key: 'NONE', vat_rate_percentage: 0 },
  }];
  f.input.buildLines = account => complexEventInvoiceLines({
    event: f.event, resolvedItems: items, actualVoucherApplied: 10, actualTfApplied: 5,
  }, account);
  const result = await enqueueCheckoutEventInvoice(f.input, f.deps);
  // Future credit defaults are resolved under the durable provider lease.
  assert.equal(result.status, 'pending');
  const snapshot = f.queued[0].snapshot;
  const invoice = snapshot.invoice;
  assert.equal(invoice.Contact.Name, 'Historical company');
  assert.deepEqual(invoice.Contact.Addresses, [{ AddressType: 'POBOX', AddressLine1: 'Street', City: 'Town', PostalCode: 'AA1 1AA' }]);
  assert.deepEqual(invoice.LineItems.map(line => [line.Quantity, line.UnitAmount]), [[2, 20], [1, -10], [1, -5]]);
  assert.match(invoice.LineItems[0].Description, /Early ticket/);
  assert.equal(snapshot.taxResolution.kind, 'future_checkout_provider_tax');
});

test('complex paid cart preserves historical currency and enqueues one operation for multiple attendees', async () => {
  const f = fixture();
  Object.assign(f.input, {
    source: 'complex_event_booking', currency: 'EUR', paymentMethod: 'card', paymentIntentId: 'pi_original',
    paymentIntent: paymentIntent({ currency: 'eur', latest_charge: { ...paymentIntent().latest_charge, currency: 'eur' } }),
  });
  f.input.buildLines = accountCode => complexEventInvoiceLines({
    event: f.event,
    resolvedItems: [{
      serverTicket: { name: 'Historical ticket' }, authoritativePrice: 12.5,
      ticketClass: { vat_rate_key: 'NONE', vat_rate_percentage: 0 },
      attendees: [{ first_name: 'First' }, { first_name: 'Second' }],
    }],
    actualVoucherApplied: 0, actualTfApplied: 0,
  }, accountCode);
  assert.equal((await enqueueCheckoutEventInvoice(f.input, f.deps)).status, 'pending');
  assert.equal(f.queued.length, 1);
  assert.equal(f.queued[0].source, 'complex_event_booking');
  assert.equal(f.queued[0].snapshot.invoice.CurrencyCode, 'EUR');
  assert.equal(f.queued[0].snapshot.invoice.LineItems[0].Quantity, 2);
  assert.equal(f.queued[0].snapshot.settlement.currency, 'EUR');
});

test('explicit guest purchaser is preserved; complex attendee is never invented as purchaser', () => {
  const guestInfo = { first_name: 'Guest', last_name: 'Buyer', email: 'buyer@example.test', organization: ' Guest company ' };
  const contact = eventInvoiceContact({ source: 'booking', isGuestBooking: true, guestInfo });
  assert.equal(contact.name, 'Guest company');
  assert.equal(contact.provenance.kind, 'guest_purchaser');
  assert.equal(eventInvoiceContact({ source: 'complex_event_booking', guestInfo, attendees: [guestInfo] }), null);
});

for (const source of ['booking', 'complex_event_booking']) test(`${source}: Stripe member uses personal details even with an organisation/company card`, async () => {
  const f = fixture();
  const member = { id: 'member-a', first_name: 'Personal', last_name: 'Payer', email: 'payer@example.test',
    address: 'Personal street\nPersonal town\nPP1 1PP' };
  const org = { id: 'org-a', name: 'Employer', invoicing_email: 'employer@example.test', address: 'Company street' };
  f.input.source = source;
  f.input.contact = eventInvoiceContact({ source, member, org, paymentMethod: 'card' });
  Object.assign(f.input, { paymentMethod: 'card', paymentIntentId: 'pi_original', paymentIntent: {
    ...paymentIntent(), latest_charge: { ...paymentIntent().latest_charge,
      billing_details: { name: 'Employer company card', address: { line1: 'Card office', city: 'London', postal_code: 'SW1A 1AA', country: 'GB' } } },
  }, booker: { ...member, password_hash: 'must-not-persist' } });
  assert.equal((await enqueueCheckoutEventInvoice(f.input, f.deps)).status, 'pending');
  const s = f.queued[0].snapshot;
  assert.equal(s.contact.provenance.kind, 'member');
  assert.equal(s.invoice.Contact.Name, 'Personal Payer');
  assert.equal(s.invoice.Contact.EmailAddress, member.email);
  assert.equal(s.invoice.Contact.Addresses[0].AddressLine1, 'Selected invoice street');
  assert.equal(s.invoice.Contact.Addresses[0].City, 'London');
  assert.equal(s.invoice.Contact.Addresses[0].Country, 'United Kingdom');
  assert.equal(member.address, 'Personal street\nPersonal town\nPP1 1PP');
  assert.equal(org.address, 'Company street');
  assert.ok(!f.calls.some(call => call.update && ['member', 'organization'].includes(call.table)));
  assert.equal(s.booker.password_hash, undefined);
  assert.equal(s.settlement.paymentIntentId, 'pi_original');
  assert.equal(eventInvoiceContact({ source, member, org, paymentMethod: 'account' }).name, 'Employer');
  assert.equal(eventInvoiceContact({ source, org, paymentMethod: 'card' }), null);
});

test('explicit complex guest payer is personal for card and has no invented address', () => {
  const guestInfo = { first_name: 'Guest', last_name: 'Payer', email: 'guest@example.test', organization: 'Employer' };
  const c = eventInvoiceContact({ source: 'complex_event_booking', isGuestBooking: true, guestInfo, paymentMethod: 'card' });
  assert.equal(c.name, 'Guest Payer');
  assert.equal(c.isOrganization, false);
  assert.equal(c.address, undefined);
});

test('captured Stripe settlement is exact, uses charge date and never PI initiation/retry date', async () => {
  const f = fixture();
  Object.assign(f.input, { paymentMethod: 'card', paymentIntentId: 'pi_original', paymentIntent: paymentIntent() });
  assert.equal((await enqueueCheckoutEventInvoice(f.input, f.deps)).status, 'pending');
  const settlement = f.queued[0].snapshot.settlement;
  assert.equal(settlement.amount, 25);
  assert.equal(settlement.paidAt, new Date(1767225900 * 1000).toISOString());
  assert.equal(settlement.accountCode, '090');
});

test('captured card invoices are authorised even when account invoice default is draft', async () => {
  const f = fixture({ invoiceStatus: 'DRAFT' });
  Object.assign(f.input, { paymentMethod: 'card', paymentIntentId: 'pi_original', paymentIntent: paymentIntent() });
  assert.equal((await enqueueCheckoutEventInvoice(f.input, f.deps)).status, 'pending');
  assert.equal(f.queued[0].snapshot.invoice.Status, 'AUTHORISED');
});

test('20% checkout freezes gross 200 and VAT 33.33 regardless of legacy policy metadata', async () => {
  for (const legacyPolicy of [undefined, 'Inclusive', 'Exclusive']) {
  for (const paymentMethod of ['account', 'card']) {
    const f = fixture();
    Object.assign(f.event.pricing_config.ticket_classes[0], {
      invoice_line_amount_type: legacyPolicy, vat_rate_key: 'OUTPUT2', vat_rate_percentage: 20,
    });
    Object.assign(f.input, { amount: 200, paymentMethod });
    if (paymentMethod === 'card') Object.assign(f.input, { paymentIntentId: 'pi_original',
      paymentIntent: paymentIntent({ amount: 20000, amount_received: 20000,
        latest_charge: { ...paymentIntent().latest_charge, amount_captured: 20000 } }) });
    f.input.buildLines = accountCode => simpleEventInvoiceLines({
      event: f.event, bookingAttendees: [{ first_name: 'Actual attendee' }], ticketsRequired: 1,
      ticketClassName: 'Early bird', ticketClassId: 'ticket-a', ticketClassPrice: 200,
      totalCost: 200, validatedRemainingBalance: 200,
    }, accountCode);
    const result = await enqueueCheckoutEventInvoice(f.input, f.deps);
    assert.equal(result.status, 'pending');
    const s = f.queued[0].snapshot;
    assert.equal(validRecoverySnapshot(s), true);
    assert.equal(s.amount, 200);
    assert.equal(s.invoice.LineAmountTypes, 'Inclusive');
    assert.equal(s.invoice.LineItems[0].UnitAmount, 200);
    assert.equal(s.invoice.LineItems[0].TaxType, 'OUTPUT2');
    assert.equal(s.invoice.LineItems[0].TaxAmount, 33.33);
    assert.equal(s.invoice.LineItems[0]._invoiceLineAmountType, undefined);
    f.event.pricing_config.ticket_classes[0].invoice_line_amount_type = 'Exclusive';
    assert.equal(s.invoice.LineAmountTypes, 'Inclusive', 'frozen evidence never follows later catalogue edits');
  }
  }
});

test('complex ticket checkout also treats an unlabelled price as tax inclusive', () => {
  const lines = complexEventInvoiceLines({
    event: { title: 'Complex event' },
    resolvedItems: [{
      serverTicket: { name: 'Ticket' }, ticketClass: { vat_rate_key: 'OUTPUT2', vat_rate_percentage: 20 },
      authoritativePrice: 200, attendees: [{ first_name: 'Attendee' }],
    }],
    actualVoucherApplied: 0, actualTfApplied: 0,
  }, '200');
  assert.equal(lines[0].UnitAmount, 200);
  assert.equal(lines[0].TaxAmount, 33.33);
  assert.equal(lines[0]._invoiceLineAmountType, 'Inclusive');
});

test('new checkout prices include tax without policy metadata; builder failures preserve partial original intent', async () => {
  const f = fixture();
  f.event.pricing_config.ticket_classes[0].vat_rate_percentage = 20;
  await enqueueCheckoutEventInvoice(f.input, f.deps);
  const original = structuredClone(f.queued[0].snapshot);
  assert.equal(original.invoice.LineAmountTypes, 'Inclusive');
  assert.equal(validRecoverySnapshot(original), true);
  f.event.pricing_config.ticket_classes[0].invoice_line_amount_type = 'Exclusive';
  assert.deepEqual(f.queued[0].snapshot, original, 'later catalogue changes cannot rewrite frozen evidence');
  await enqueueCheckoutEventInvoice(f.input, f.deps);
  assert.equal(f.queued[1].snapshot.invoice.LineAmountTypes, 'Inclusive', 'legacy Exclusive metadata does not add tax to checkout prices');
  const broken = fixture();
  broken.input.buildLines = () => { throw new Error('line evidence unavailable'); };
  await enqueueCheckoutEventInvoice(broken.input, broken.deps);
  assert.equal(broken.queued[0].snapshot.originalInvoice.Contact.Name, 'Actual Purchaser');
  assert.equal(broken.queued[0].snapshot.originalInvoice.Date, '2026-01-01');
});

test('simple ticket editors retain explicit line-amount policy through load/save', async () => {
  const edit = await readFile(new URL('../../client/src/pages/EditEvent.jsx', import.meta.url), 'utf8');
  const create = await readFile(new URL('../../client/src/pages/CreateEvent.jsx', import.meta.url), 'utf8');
  const helper = await readFile(new URL('../../client/src/lib/ticketVatMetadata.mjs', import.meta.url), 'utf8');
  assert.match(helper, /invoice_line_amount_type/);
  for (const source of [edit, create]) {
    assert.match(source, /preserveTicketVatMetadata\(ticket(?:, true)?\)/);
  }
});

for (const taxKey of ['EXEMPTOUTPUT', 'NONE', null]) test(`unchanged legacy ${taxKey || 'default'} checkout persists unresolved invoice intent`, async () => {
  const f = fixture();
  f.event.pricing_config.ticket_classes[0].vat_rate_percentage = null;
  if (taxKey) f.event.pricing_config.ticket_classes[0].vat_rate_key = taxKey;
  else delete f.event.pricing_config.ticket_classes[0].vat_rate_key;
  const before = structuredClone(f.event);
  assert.equal((await enqueueCheckoutEventInvoice(f.input, f.deps)).status, 'pending');
  assert.equal(validRecoveryTaxIntent(f.queued[0].snapshot), true);
  assert.equal(f.queued[0].snapshot.invoice.LineItems[0].UnitAmount, 25);
  assert.equal(f.queued[0].snapshot.invoice.LineAmountTypes, 'Inclusive');
  assert.equal(f.queued[0].snapshot.invoice.LineItems[0].TaxAmount, undefined);
  assert.deepEqual(f.event, before);
});

for (const [label, change] of [
  ['test-mode payment', { livemode: false }],
  ['unknown payment mode', { livemode: undefined }],
  ['test-mode charge', { latest_charge: { ...paymentIntent().latest_charge, livemode: false } }],
  ['uncaptured authorization', { status: 'requires_capture', amount_received: 0 }],
  ['wrong captured amount including unattributed donation', { amount: 3000, amount_received: 3000 }],
  ['wrong currency', { currency: 'eur' }],
  ['other event', { metadata: { event_id: 'other-event' } }],
  ['missing charge date', { latest_charge: 'ch_unexpanded' }],
  ['manual capture date unavailable', { capture_method: 'manual' }],
]) {
  test(`Stripe ${label} becomes durable review, not a payment`, async () => {
    const f = fixture();
    Object.assign(f.input, { paymentMethod: 'card', paymentIntentId: 'pi_original', paymentIntent: paymentIntent(change) });
    assert.equal((await enqueueCheckoutEventInvoice(f.input, f.deps)).status, 'needs_review');
    assert.equal(f.queued[0].snapshot.invoice, null);
    assert.equal(f.queued[0].snapshot.settlement, null);
    if (!['missing charge date', 'other event'].includes(label)) assert.ok(f.queued[0].snapshot.originalInvoice);
  });
}

for (const provider of ['xero', 'quickbooks']) {
  for (const missing of [false, true]) test(`${provider}: invoice address authority stays provider-scoped without profile writes (${missing})`, async () => {
    const f = fixture({ provider });
    let captured;
    f.db.rpc = async (_name, args) => {
      captured = args.p_snapshot;
      return { data: { id: 'queued', state: captured.invoice.reviewReason ? 'review' : 'pending' } };
    };
    const pi = paymentIntent();
    if (missing) delete pi.latest_charge.billing_details;
    Object.assign(f.input, { paymentMethod: 'card', paymentIntentId: pi.id, paymentIntent: pi });
    const result = await enqueueCheckoutEventInvoice(f.input, f.deps);
    assert.equal(result.status, missing && provider === 'quickbooks' ? 'needs_review' : 'pending');
    const contact = provider === 'quickbooks' ? captured.invoice.contact : f.queued[0].snapshot.contact;
    if (provider === 'xero') {
      assert.equal(contact.stripeBillingAddress, undefined);
      assert.equal(f.queued[0].snapshot.invoice.Contact.Addresses[0].AddressLine1, 'Selected invoice street');
    } else if (!missing) {
      assert.equal(contact.stripeBillingAddress.line1, 'Stripe road');
      assert.equal(contact.address, 'Stripe road\nLondon\nSW1A 1AA\nGB');
    }
    assert.ok(!f.calls.some(c => c.update && ['member', 'organization'].includes(c.table)));
  });
}

test('refunded or missing-bank capture cannot become settlement evidence', () => {
  const args = { paymentIntentId: 'pi_original', amount: 25, currency: 'GBP', eventId: 'event-a', accountCode: '090' };
  const intent = paymentIntent();
  intent.latest_charge.amount_refunded = 1;
  assert.throws(() => capturedEventSettlement({ ...args, paymentIntent: intent }));
  assert.throws(() => capturedEventSettlement({ ...args, paymentIntent: paymentIntent(), accountCode: null }));
});

test('missing purchaser, inconsistent gross and missing context evidence are durably reviewable', async () => {
  for (const failure of ['contact', 'gross', 'context', 'connection']) {
    const f = fixture({ settingsError: failure === 'context', tokens: failure === 'connection' ? [] : undefined });
    if (failure === 'contact') f.input.contact = null;
    if (failure === 'gross') {
      const build = f.input.buildLines;
      f.input.buildLines = account => build(account).map(line => ({ ...line, UnitAmount: line.UnitAmount + 1 }));
    }
    assert.equal((await enqueueCheckoutEventInvoice(f.input, f.deps)).status, 'needs_review');
    assert.equal(validRecoverySnapshot(f.queued[0].snapshot), false);
  }
});

test('PO to follow remains TBC in immutable evidence', async () => {
  const f = fixture(); f.input.poToFollow = true;
  await enqueueCheckoutEventInvoice(f.input, f.deps);
  assert.equal(f.queued[0].snapshot.invoice.Reference, 'TBC');
  assert.equal(f.queued[0].snapshot.purchaseOrderNumber, 'PO-ORIGINAL');
});

test('free, fully funded, public invoice PO, disabled and non-Xero checkouts are excluded', async () => {
  for (const patch of [{ paymentMethod: 'free' }, { amount: 0 }, { paymentMethod: 'public_invoice_po' }]) {
    const f = fixture();
    assert.deepEqual(await enqueueCheckoutEventInvoice({ ...f.input, ...patch }, f.deps), { status: 'not_applicable' });
    assert.equal(f.calls.length, 0); assert.equal(f.queued.length, 0);
  }
  for (const options of [{ enabled: 'false' }, { provider: 'none' }]) {
    const f = fixture(options);
    assert.deepEqual(await enqueueCheckoutEventInvoice(f.input, f.deps), { status: 'not_applicable' });
    assert.equal(f.queued.length, 0);
  }
});

test('queue failure is explicit and cannot reverse booking, debit credits or clear a paid state', async () => {
  const f = fixture({ enqueueError: true });
  const result = await enqueueCheckoutEventInvoice(f.input, f.deps);
  assert.equal(result.status, 'needs_review'); assert.equal(result.queued, false);
  assert.match(result.warning, /Booking confirmed/);
  const updates = f.calls.filter(call => call.update);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].table, 'booking');
  assert.deepEqual(updates[0].update, { invoice_recovery_status: 'needs_review', invoice_recovery_next_attempt_at: null });
  assert.deepEqual(updates[0].filters, [['tenant_id', 'tenant-a'], ['booking_group_reference', 'BOOK-A']]);
});

test('missing durable result is never reported as queued', async () => {
  const f = fixture();
  f.deps.enqueue = async () => null;
  const result = await enqueueCheckoutEventInvoice(f.input, f.deps);
  assert.equal(result.status, 'needs_review');
  assert.equal(result.queued, false);
});

test('uncertain QuickBooks capture and thrown review write never fall through to Xero', async () => {
  for (const source of ['booking', 'complex_event_booking']) {
    const f = fixture({ provider: 'quickbooks' });
    f.input.source = source;
    const from = f.input.db.from.bind(f.input.db);
    let captureCalls = 0;
    let markerCalls = 0;
    f.input.db.from = table => {
      if (table !== source) return from(table);
      return {
        update() { markerCalls++; return this; },
        eq() { return this; },
        then(resolve, reject) { return Promise.reject(new Error('marker unavailable')).then(resolve, reject); },
      };
    };
    f.deps.captureAccountingEvent = async () => {
      captureCalls++;
      throw new Error('capture response lost');
    };
    const outcome = await enqueueCheckoutEventInvoice(f.input, f.deps);
    assert.equal(outcome.status, 'needs_review');
    assert.equal(outcome.queued, false);
    assert.match(outcome.warning, /Booking confirmed/);
    assert.equal(captureCalls, 1);
    assert.equal(markerCalls, 1);
    assert.equal(f.queued.length, 0, 'must not create an operation in another provider queue');
  }
});

test('booker is frozen separately from invoice payer and attendees without changing money', async () => {
  const f = fixture();
  await enqueueCheckoutEventInvoice(f.input, f.deps);
  const original = structuredClone(f.queued[0].snapshot);
  f.input.booker = { first_name: 'Booking', last_name: 'Member', email: 'booker@example.test' };
  await enqueueCheckoutEventInvoice(f.input, f.deps);
  const changed = f.queued[1].snapshot;
  assert.deepEqual(changed.contact, original.contact);
  assert.deepEqual(changed.invoice.Contact, original.invoice.Contact);
  const description = changed.invoice.LineItems[0].Description;
  assert.equal(description, `Booked by: Booking Member — booker@example.test\n\n${original.invoice.LineItems[0].Description}`);
  assert.deepEqual(changed.booker, f.input.booker);
  f.input.booker.first_name = 'Changed after checkout';
  assert.equal(changed.booker.first_name, 'Booking');
  changed.booker = original.booker;
  changed.invoice.LineItems[0].Description = original.invoice.LineItems[0].Description;
  assert.deepEqual(changed, original);
});

test('booker label supports guest names and never invents identity from an attendee', () => {
  assert.equal(invoiceBookerLabel(null), null);
  assert.equal(invoiceBookerLabel({}), null);
  assert.equal(invoiceBookerLabel({ email: 'guest@example.test' }), 'Booked by: guest@example.test');
  assert.equal(invoiceBookerLabel({ firstName: 'Guest', lastName: 'Booker' }), 'Booked by: Guest Booker');
  assert.equal(invoiceBookerLabel({ first_name: 'A\nB', email: 'x@example.test' }), 'Booked by: A B — x@example.test');
});

test('both checkout handlers have exactly one durable producer and no competing raw invoice/payment writer', async () => {
  const simpleFile = await readFile(new URL('../_routes/functions/[functionName].js', import.meta.url), 'utf8');
  const simple = simpleFile.slice(simpleFile.indexOf('async createOneOffEventBooking('), simpleFile.indexOf('async createOneOffEventBooking(') + 140000);
  const simpleCheckout = simple.slice(0, simple.indexOf('\n  async ', 10));
  const complex = await readFile(new URL('../_routes/public/complex-event-booking.js', import.meta.url), 'utf8');
  assert.match(simpleCheckout, /booker: isGuestBooking \? guestInfo : bookingSessionMember/);
  assert.match(complex, /booker: authenticatedMember \|\| purchaserInfo/);
  for (const source of [simpleCheckout, complex]) {
    assert.equal((source.match(/await enqueueCheckoutEventInvoice\(/g) || []).length, 1);
    assert.doesNotMatch(source, /api\.xero\.com\/api\.xro\/2\.0\/(?:Invoices|Payments)/);
    assert.ok(source.indexOf('await enqueueCheckoutEventInvoice(') > source.indexOf('await claimAllocationInvitation('));
    assert.match(source, /invoice_recovery: invoiceRecovery/);
  }
});