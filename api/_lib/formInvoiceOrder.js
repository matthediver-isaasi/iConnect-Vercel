import { getActiveAccountingProvider } from './accountingProvider.js';
import {
  accountingQueueEnabled,
  resolveAccountingQueueBinding,
  resumeAccountingSource,
  submitUnpreparedAccountingRequest,
} from './accountingQueueIntegration.js';
import { prepareAccountingRequestEnvelope } from './accountingRequestProviders.js';
import { freezeMembershipPreparation, prepareMembershipSourceRequest } from './accountingSourcePreparation.js';
import { listCatalogueTaxOptions } from './salesCatalogueTaxOptions.js';
import { resolveFormCart } from './formCart.js';
import { buildXeroSalesInvoiceLine } from './xero.js';
import { isValidXeroBankAccountSetting, selectXeroBankAccount, xeroBankAccountLookupPath } from './xeroBankAccountLookup.js';
import { isDeepStrictEqual } from 'node:util';
import { cartAccountingSettings } from '../../shared/formCartAccounting.js';
import { membershipProjectTracking } from '../../shared/membershipProjectCode.js';
import { freezeFormOrganizationCustomer, verifyFrozenOrganizationContact } from './formInvoiceOrganization.js';
import { createXeroMembershipInvoice, findOrCreateXeroContact } from './xero.js';
import { invoiceBillingConfigurationError, mappedInvoiceAddress } from '../../shared/formInvoiceBilling.js';
import { invoicingAddressToXero } from '../../shared/invoicingAddress.js';
import { CHECKOUT_PURCHASE_ORDER_KEY, invoicePurchaseOrderReference } from '../../shared/formCheckoutPurchaseOrder.js';

export const FORM_INVOICE_SOURCE = 'form_invoice_order';
// This object is supplied only by the server payment handler, never req.body.
export const invoiceOrderAuthority = Symbol('invoiceOrderAuthority');
const fail = (message, code = 'FORM_INVOICE_UNAVAILABLE', status = 409) => {
  throw Object.assign(new Error(message), { code, status });
};

export async function formInvoiceReady(db) {
  if (!accountingQueueEnabled()) return false;
  const { data, error } = await db.rpc('form_invoice_order_version');
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) return false;
    throw error;
  }
  return data === 1;
}

export function invoiceBillingDetails(field, fields, values) {
  const value = (id, allowed) => {
    const source = fields.find(f => f.id === id && allowed.includes(f.type));
    const answer = source && values[source.id];
    return typeof answer === 'string' ? answer.trim() : '';
  };
  const organizationField = fields.find(f => f.id === field.invoice_billing_name_field_id && f.type === 'organisation_dropdown');
  const name = value(field.invoice_billing_name_field_id, ['text', 'short_text', 'full_name']);
  const email = value(field.invoice_billing_email_field_id, ['email']);
  if ((!name && !organizationField) || name.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    fail('Enter the billing name and email address before requesting an invoice.', 'INVOICE_BILLING_REQUIRED', 400);
  }
  if (field.invoice_billing_source === 'fields' || field.invoice_address_fields) {
    try { return { name, email, address: mappedInvoiceAddress(field, fields, values) }; }
    catch (error) { fail(error.message, 'INVOICE_ADDRESS_INVALID', 400); }
  }
  // Historical configurations retain their original multiline contract.
  const address = field.invoice_address_field_id ? values[field.invoice_address_field_id] : null;
  if (address != null && typeof address !== 'string') {
    fail('Use a Text or Long text field for the invoice address.', 'INVOICE_ADDRESS_INVALID', 400);
  }
  return { name, email, address: typeof address === 'string' ? address.slice(0, 2000) : null };
}

export function invoiceLines({ cartTerms, amount, label, taxOptions, defaultCode, accountCode, projectCode }) {
  if (!accountCode) fail('Set the accounting sales account before enabling invoice checkout.');
  if (cartTerms) {
    return cartTerms.lines.map(line => {
      const matches = taxOptions.filter(code => code.rateBps === line.taxRateBps);
      const code = matches.length === 1 ? matches[0] : null;
      if (!code) fail('The cart tax rate needs an unambiguous accounting tax code before invoice checkout.');
      return { description: line.name, quantity: line.quantity,
        netMinor: line.netMinor, taxMinor: line.taxMinor, grossMinor: line.grossMinor,
        taxCode: code.id, accountCode, ...(projectCode ? { projectCode } : {}) };
    });
  }
  const code = taxOptions.find(code => code.id === defaultCode);
  if (!code) fail('Select a default sales tax code in accounting settings before invoice checkout.');
  const grossMinor = Math.round(amount * 100);
  const netMinor = Math.round(grossMinor * 10000 / (10000 + code.rateBps));
  return [{ description: label, quantity: 1, netMinor, taxMinor: grossMinor - netMinor, grossMinor,
    taxCode: code.id, accountCode }];
}

export async function prepareFormInvoiceOrder({ db, tenantId, form, field, values, amount, currency, membershipMeta }) {
  if (membershipMeta) fail('Pay by invoice on this field is for ordinary orders, not membership schedule payments.');
  if (form.fields?.some(f => f.type === 'sales_bundle')) {
    fail('Use a Cart field for bundle orders paid by invoice.');
  }
  if (!await formInvoiceReady(db)) fail('Invoice checkout requires the accounting queue and database update.', undefined, 503);
  // Other accounting providers retain their existing flows until this source
  // has an exact, tested payload adapter for them.
  if (await getActiveAccountingProvider(tenantId) !== 'xero') fail('Invoice checkout requires a connected Xero account.');
  const binding = await resolveAccountingQueueBinding({ db, tenantId, provider: 'xero' });
  const configurationError = invoiceBillingConfigurationError(field, form.fields || []);
  if (configurationError) fail(configurationError, 'INVOICE_BILLING_CONFIGURATION_INVALID', 400);
  let billing = field.invoice_billing_source === 'organization' ? null : invoiceBillingDetails(field, form.fields || [], values);
  const organizationCustomer = field.invoice_billing_source === 'organization' || form.fields?.some(f => f.id === field.invoice_billing_name_field_id && f.type === 'organisation_dropdown')
    ? await freezeFormOrganizationCustomer({ db, tenantId, form, field, values, binding }) : null;
  if (field.invoice_billing_source === 'organization') billing = organizationCustomer.billing;
  if (organizationCustomer) billing.name = organizationCustomer.organizationName;
  const taxes = await listCatalogueTaxOptions(db, tenantId);
  const { data: settings, error } = await db.from('system_settings').select('setting_key,setting_value')
    .eq('tenant_id', tenantId).in('setting_key', ['xero_sales_account_code']);
  if (error) throw error;
  const { data: sales, error: salesError } = await db.from('sales_settings')
    .select('default_product_tax_code').eq('tenant_id', tenantId).maybeSingle();
  if (salesError) throw salesError;
  const cart = await resolveFormCart(db, form, values);
  let accounting;
  try {
    accounting = cartAccountingSettings(form, values);
  } catch (error) {
    fail(error.message, 'CART_ACCOUNTING_INVALID', 400);
  }
  const lines = invoiceLines({
    cartTerms: cart || null, amount, label: field.payment_label || form.name,
    taxOptions: taxes.items, defaultCode: sales?.default_product_tax_code?.id,
    accountCode: accounting?.nominalCode || settings?.find(s => s.setting_key === 'xero_sales_account_code')?.setting_value,
    projectCode: accounting?.projectCode,
  });
  const totalMinor = lines.reduce((sum, line) => sum + line.grossMinor, 0);
  if (totalMinor !== Math.round(amount * 100)) fail('Invoice total changed. Refresh the payment summary.');
  const invoice = await freezeMembershipPreparation({ db, totalMinor, args: {
    appTenantId: tenantId, organizationName: billing.name, invoicingEmail: billing.email,
    invoicingAddress: typeof billing.address === 'string' ? billing.address : null, finalCost: amount, currency,
    invoiceDescription: field.payment_label || form.name, reference: accounting?.reference
      ?? invoicePurchaseOrderReference(values?.[CHECKOUT_PURCHASE_ORDER_KEY]),
    ...(accounting ? { nominalCode: accounting.nominalCode, xeroProjectCode: accounting.projectCode } : {}),
  } });
  return {
    version: 1, provider: binding.provider, connectionId: binding.connectionId, companyId: binding.companyId,
    amount, currency, snapshot: {
      version: 1, preparation: true, invoice, payment: null,
      linkage: { formId: form.id }, lines, billingDetails: billing, ...(organizationCustomer ? { organizationCustomer } : {}),
    },
  };
}

export async function assertFormInvoiceSource({ db, row }) {
  const { data, error } = await db.from('form_submission')
    .select('id,form_id,organization_id,payment_provider,payment_status,payment_reference,payment_meta,payment_amount,payment_currency')
    .eq('tenant_id', row.tenant_id).eq('id', row.source_id).maybeSingle();
  if (error || !data || data.form_id !== row.snapshot?.linkage?.formId) {
    fail('Invoice order authority changed.', 'FORM_INVOICE_AUTHORITY_CHANGED');
  }
  if (data.payment_provider === 'stripe' && row.snapshot?.linkage?.paymentProvider === 'stripe') {
    const collection = row.snapshot?.payment?.collection;
    const expectedCurrency = String(collection?.currency || '').toUpperCase();
    const actualCurrency = String(data.payment_currency || '').toUpperCase();
    if (data.payment_status !== 'paid'
      || data.payment_meta?.membership
      || !collection
      || Math.round(Number(data.payment_amount) * 100) !== collection.amountMinor
      || actualCurrency !== expectedCurrency
      || (row.snapshot.linkage.paymentReference && data.payment_reference !== row.snapshot.linkage.paymentReference)) {
      fail('Stripe invoice order authority changed.', 'FORM_INVOICE_AUTHORITY_CHANGED');
    }
    return data;
  }
  const authority = data.payment_meta?.invoice_order;
  if (data.payment_provider !== 'invoice' || authority?.version !== 1
    || authority.provider !== row.provider || authority.companyId !== row.company_id
    || authority.connectionId !== row.connection_id || authority.amount !== Number(data.payment_amount)
    || authority.currency !== data.payment_currency || !isDeepStrictEqual(authority.snapshot, row.snapshot)) {
    fail('Invoice order authority changed.', 'FORM_INVOICE_AUTHORITY_CHANGED');
  }
  return data;
}

export async function isConfirmedFormInvoice(db, submission) {
  if (submission?.payment_provider !== 'invoice' || submission.payment_status !== 'unpaid'
    || submission.payment_meta?.invoice_order?.version !== 1) return false;
  const { data, error } = await db.from('accounting_request_queue').select('*')
    .eq('tenant_id', submission.tenant_id).eq('source_type', FORM_INVOICE_SOURCE)
    .eq('source_id', submission.id).eq('operation', 'invoice').maybeSingle();
  if (error) throw error;
  if (!data) return false;
  await assertFormInvoiceSource({ db, row: data });
  return true;
}

async function resolveXeroStripeBankAccountId({ row, providers, transport, currency }) {
  const setting = row.snapshot?.payment?.bankSetting;
  if (setting?.key !== 'xero_stripe_bank_account_code' || typeof setting.value !== 'string' || !setting.value.trim()) {
    fail('Stripe Xero bank account setting is required.', 'FORM_INVOICE_STRIPE_BANK_REQUIRED');
  }
  const value = setting.value.trim();
  if (!isValidXeroBankAccountSetting(value)) {
    fail('Stripe Xero bank account setting is invalid.', 'FORM_INVOICE_STRIPE_BANK_INVALID');
  }
  const url = `https://api.xero.com/api.xro/2.0${xeroBankAccountLookupPath(value)}`;
  let response;
  if (providers?.preparationTransport) {
    response = await providers.preparationTransport(row).fetch(url);
  } else if (transport?.resolveConnection) {
    const connection = await transport.resolveConnection();
    response = await transport.fetch(url, {
      headers: {
        Authorization: `Bearer ${connection.accessToken}`,
        'xero-tenant-id': connection.companyId,
        Accept: 'application/json',
      },
    });
  } else {
    response = await transport.fetch(url);
  }
  if (response.status === 429) {
    throw Object.assign(new Error('Xero bank lookup rate limited'), {
      status: 429,
      retryAfter: response.headers?.get?.('retry-after') || '60',
      definitelyNotWritten: true,
    });
  }
  if (!response.ok) fail('Unable to look up Stripe bank account in Xero.', 'FORM_INVOICE_STRIPE_BANK_LOOKUP_FAILED');
  const data = await response.json();
  const account = data?.Accounts?.length === 1 && selectXeroBankAccount(data.Accounts, value);
  if (!account?.AccountID || account.Type !== 'BANK' || account.Status !== 'ACTIVE') {
    fail('Stripe Xero bank account is missing or inactive.', 'FORM_INVOICE_STRIPE_BANK_INVALID');
  }
  if (account.CurrencyCode && account.CurrencyCode !== currency) {
    fail('Stripe Xero bank account currency does not match payment currency.', 'FORM_INVOICE_STRIPE_BANK_CURRENCY_MISMATCH');
  }
  return account.AccountID;
}

export async function prepareFormInvoiceSource({ row, db, providers, transport }, dependencies = {}) {
  const originalRow = row;
  if (row.snapshot.linkage?.paymentProvider === 'stripe' && !row.snapshot.invoice?.args?.organizationName && db) {
    const addr = row.snapshot.invoice?.args?.invoicingAddress;
    if (typeof addr === 'string' && UUID_RE.test(addr.trim())) {
      const { data: org } = await db.from('organization').select('id,name')
        .eq('tenant_id', row.tenant_id).eq('id', addr.trim()).maybeSingle();
      if (org?.name) {
        row = {
          ...row,
          snapshot: {
            ...row.snapshot,
            invoice: {
              ...row.snapshot.invoice,
              args: {
                ...row.snapshot.invoice.args,
                organizationName: String(org.name).trim(),
                invoicingAddress: null,
                reference: row.snapshot.invoice.args.reference === 'TBC' && row.snapshot.linkage.paymentReference
                  ? row.snapshot.linkage.paymentReference
                  : row.snapshot.invoice.args.reference,
              },
            },
          },
        };
      }
    }
  }
  // Reuse the fenced contact-resolution preparation, never the membership
  // finalizer. Replace its single line with our frozen ordinary-order lines.
  const customer = row.snapshot.organizationCustomer;
  const frozenAddress = row.snapshot.billingDetails?.address;
  const preparation = customer || frozenAddress?.source === 'structured' ? {
    ...dependencies,
    prepare: async (args, options) => {
      if (customer && (customer.connectionId !== row.connection_id || customer.companyId !== row.company_id)) {
        fail('Organisation accounting binding changed.', 'INVOICE_ORGANIZATION_BINDING_INVALID');
      }
      return (dependencies.prepare || createXeroMembershipInvoice)(args, {
        ...options,
        findOrCreateXeroContact: async (token, companyId, info, transportOptions) => {
          const contactId = customer ? await verifyFrozenOrganizationContact(customer, companyId, async path => {
          const response = await transport.fetch(`https://api.xero.com/api.xro/2.0/${path}`, {
            headers: { Authorization: `Bearer ${token}`, 'xero-tenant-id': companyId, Accept: 'application/json' },
          });
          if (!response.ok) fail('Unable to verify saved Xero contact.', 'XERO_ORGANIZATION_CONTACT_UNAVAILABLE');
          return response.json();
          }) : await findOrCreateXeroContact(token, companyId, info, transportOptions);
          if (frozenAddress?.source === 'structured') {
            // Xero invoices use the contact's POBOX address. Apply only the
            // explicitly selected, frozen address; never update its email.
            const address = invoicingAddressToXero(frozenAddress);
            const response = await transport.fetch('https://api.xero.com/api.xro/2.0/Contacts', {
              method: 'POST', headers: { Authorization: `Bearer ${token}`, 'xero-tenant-id': companyId,
                Accept: 'application/json', 'Content-Type': 'application/json' },
              body: JSON.stringify({ Contacts: [{ ContactID: contactId, Addresses: [address] }] }),
            });
            if (!response.ok) fail('The selected invoice address could not be saved in Xero.', 'INVOICE_ADDRESS_SYNC_FAILED');
            const saved = (await response.json()).Contacts?.find(c => c.ContactID === contactId);
            const actual = saved?.Addresses?.find(a => a.AddressType === 'POBOX');
            if (!actual || saved.HasValidationErrors || saved.HasErrors || Object.entries(address).some(([key,value]) =>
              String(actual[key] ?? '').trim() !== String(value ?? '').trim())) {
              fail('The selected invoice address could not be verified in Xero.', 'INVOICE_ADDRESS_SYNC_FAILED');
            }
          }
          return contactId;
        },
      });
    },
  } : dependencies;
  const prepared = await prepareMembershipSourceRequest({ row, transport }, preparation);
  const envelope = prepared.invoice.envelope;
  const payload = { ...envelope.payload, Status: 'AUTHORISED', LineAmountTypes: 'Exclusive',
    LineItems: row.snapshot.lines.map(line => ({
      ...buildXeroSalesInvoiceLine(line), ...membershipProjectTracking(line.projectCode),
    })) };
  // Keep the already-created stable recovery marker without appending another.
  const totalMinor = row.snapshot.lines.reduce((sum, line) => sum + line.grossMinor, 0);
  prepared.invoice.envelope = { ...envelope, payload, expected: {
    ...envelope.expected, totalMinor,
    fields: { ...envelope.expected.fields, Type: payload.Type, Status: payload.Status,
      LineAmountTypes: payload.LineAmountTypes, LineItems: payload.LineItems },
  } };
  const address = row.snapshot.billingDetails?.address;
  if (address?.source === 'structured') {
    payload.Contact = { ...payload.Contact, Addresses: [invoicingAddressToXero(address)] };
  }
  if (row.snapshot.payment?.collection) {
    const collection = row.snapshot.payment.collection;
    const bankAccountId = dependencies.resolveStripeBankAccountId
      ? await dependencies.resolveStripeBankAccountId({ row: originalRow, providers, transport, currency: collection.currency })
      : await resolveXeroStripeBankAccountId({ row: originalRow, providers, transport, currency: collection.currency });
    const amount = collection.amountMinor / 100;
    const operationKey = `${row.tenant_id}:${FORM_INVOICE_SOURCE}:${row.source_id}:invoice`;
    const paymentPayload = {
      Invoice: { InvoiceID: '$invoice' },
      Account: { AccountID: bankAccountId },
      Amount: amount,
      Date: collection.date,
      Reference: collection.reference,
    };
    prepared.payment = {
      ...row.snapshot.payment,
      collection: { ...collection, bankAccountId },
      envelope: prepareAccountingRequestEnvelope({
        provider: row.provider,
        operationKey,
        kind: 'payment',
        payload: paymentPayload,
        environment: row.snapshot.environment,
        expected: {
          contactId: prepared.invoice.envelope.expected.contactId,
          currency: collection.currency,
          totalMinor: collection.amountMinor,
          invoiceId: '$invoice',
          accountId: bankAccountId,
          date: collection.date,
          fields: { Amount: amount },
        },
      }),
    };
  }
  return prepared;
}

export async function linkFormInvoiceSource({ db, row }) {
  const source = await assertFormInvoiceSource({ db, row });
  if (!row.invoice_result?.id) fail('Invoice result is missing.');
  const isStripe = source.payment_provider === 'stripe' && row.snapshot?.linkage?.paymentProvider === 'stripe';
  if (isStripe && (row.payment_status !== 'done' || row.payment_result?.payment_recorded !== true || !row.payment_result?.id)) {
    fail('Stripe invoice payment is not verified yet.', 'FORM_INVOICE_PAYMENT_NOT_VERIFIED');
  }
  const organizationId = row.snapshot.organizationCustomer?.organizationId;
  if (organizationId && source.organization_id && source.organization_id !== organizationId) {
    fail('Submission organisation differs from the invoice customer.', 'FORM_INVOICE_ORGANIZATION_CONFLICT');
  }
  const invoiceResultToStore = isStripe
    ? {
      ...row.invoice_result,
      provider: row.provider,
      payment_recorded: true,
      payment_id: row.payment_result.id,
    }
    : row.invoice_result;
  const existingInvoice = source.payment_meta?.invoice_result;
  if (existingInvoice) {
    if (existingInvoice.id !== row.invoice_result.id) {
      const conflict = new Error('Submission is already linked to a different invoice.');
      conflict.code = 'FORM_INVOICE_LINK_CONFLICT';
      conflict.permanent = true;
      throw conflict;
    }
    if (isDeepStrictEqual(existingInvoice, invoiceResultToStore) && (!organizationId || source.organization_id === organizationId)) {
      return { linked: true };
    }
  }
  const linkOrganization = organizationId && !source.organization_id;
  if (linkOrganization) {
    const organization = await db.from('organization').select('id')
      .eq('tenant_id', row.tenant_id).eq('id', organizationId).maybeSingle();
    if (organization.error) throw organization.error;
    if (!organization.data) fail('Invoice organisation is unavailable.', 'FORM_INVOICE_ORGANIZATION_UNAVAILABLE');
  }
  const nextMeta = {
    ...source.payment_meta,
    invoice_result: invoiceResultToStore,
    ...(isStripe && !source.payment_meta?.invoice_order ? {
      invoice_order: {
        version: 1,
        provider: row.provider,
        companyId: row.company_id,
        connectionId: row.connection_id,
        amount: row.snapshot.payment.collection.amountMinor / 100,
        currency: row.snapshot.payment.collection.currency,
      },
    } : {}),
  };
  let update = db.from('form_submission').update({
    payment_meta: nextMeta,
    ...(linkOrganization ? { organization_id: organizationId } : {}),
  }).eq('tenant_id', row.tenant_id).eq('id', row.source_id)
    .eq('payment_meta', JSON.stringify(source.payment_meta));
  // Do not overwrite an association changed while the invoice was linking.
  if (organizationId) update = source.organization_id
    ? update.eq('organization_id', source.organization_id) : update.is('organization_id', null);
  const { data, error } = await update.select('id').maybeSingle();
  if (error || !data) throw error || new Error('Invoice linkage changed; retry required.');
  return { linked: true };
}

function formatStripeBillingAddress(addr) {
  if (!addr || typeof addr !== 'object') return null;
  const parts = [addr.line1, addr.line2, addr.city, addr.state, addr.postal_code, addr.country]
    .map(v => typeof v === 'string' ? v.trim() : '')
    .filter(Boolean);
  return parts.length ? parts.join('\n') : null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveStripeFormBilling({ db, tenantId, form, paymentField, submission, values, binding }) {
  const fields = Array.isArray(form?.fields) ? form.fields : [];
  const orgBillingField = fields.find(f => f.id === paymentField?.invoice_billing_name_field_id && f.type === 'organisation_dropdown');
  const hasOrgBillingField = paymentField?.invoice_billing_source === 'organization' || !!orgBillingField;
  if (paymentField && hasOrgBillingField) {
    try {
      const organizationCustomer = await freezeFormOrganizationCustomer({
        db, tenantId, form, field: paymentField, values, binding,
      });
      const billing = paymentField.invoice_billing_source === 'organization'
        ? { ...organizationCustomer.billing, name: organizationCustomer.organizationName }
        : { ...invoiceBillingDetails(paymentField, fields, values), name: organizationCustomer.organizationName };
      if (typeof billing.address === 'string' && UUID_RE.test(billing.address.trim())) {
        billing.address = null;
      }
      if (billing.name && billing.email) {
        return { billing, organizationCustomer };
      }
    } catch {
      // Fall through to direct organisation / Stripe / submitter billing resolution.
    }
  }
  if (paymentField?.invoice_billing_name_field_id && paymentField?.invoice_billing_email_field_id && !orgBillingField) {
    try {
      const billing = invoiceBillingDetails(paymentField, fields, values);
      if (billing.name && billing.email) {
        return { billing, organizationCustomer: null };
      }
    } catch {
      // Fall through to Stripe/submitter billing details.
    }
  }
  const stripeAddr = submission.payment_meta?.stripe_billing_address || null;
  let email = typeof stripeAddr?.email === 'string' ? stripeAddr.email.trim() : '';
  let name = typeof stripeAddr?.name === 'string' ? stripeAddr.name.trim() : '';
  let address = formatStripeBillingAddress(stripeAddr);

  if (!email && paymentField?.invoice_billing_email_field_id) {
    const configuredEmail = values[paymentField.invoice_billing_email_field_id];
    if (typeof configuredEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configuredEmail.trim())) {
      email = configuredEmail.trim();
    }
  }

  const orgDropdownAnswer = orgBillingField && typeof values[orgBillingField.id] === 'string' && UUID_RE.test(values[orgBillingField.id].trim())
    ? values[orgBillingField.id].trim()
    : null;
  const fallbackOrgId = submission.organization_id || orgDropdownAnswer;
  if (fallbackOrgId) {
    const { data: org } = await db.from('organization')
      .select('id,name,invoicing_email')
      .eq('tenant_id', tenantId).eq('id', fallbackOrgId).maybeSingle();
    if (org) {
      if (!name && org.name) name = String(org.name).trim();
      if (!email && org.invoicing_email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(org.invoicing_email).trim())) {
        email = String(org.invoicing_email).trim();
      }
    }
  }
  if (!email) {
    for (const f of fields) {
      if (f.type === 'email' && typeof values[f.id] === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values[f.id].trim())) {
        email = values[f.id].trim();
        break;
      }
    }
  }
  if (!name) {
    for (const f of fields) {
      if (['full_name', 'short_text', 'text'].includes(f.type) && /name|company|organisation|organization/i.test(f.label || '')) {
        const answer = values[f.id];
        if (typeof answer === 'string' && answer.trim()) {
          name = answer.trim().slice(0, 200);
          break;
        }
      }
    }
  }
  const memberId = submission.created_member_id || submission.payment_meta?.verified_submitter_member_id || null;
  if ((!email || !name) && memberId) {
    const { data: member } = await db.from('member')
      .select('first_name,last_name,email')
      .eq('tenant_id', tenantId).eq('id', memberId).maybeSingle();
    if (member) {
      if (!email && member.email) email = String(member.email).trim();
      if (!name) {
        const full = [member.first_name, member.last_name].map(v => typeof v === 'string' ? v.trim() : '').filter(Boolean).join(' ');
        if (full) name = full.slice(0, 200);
      }
    }
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return null;
  if (!name) name = email.split('@')[0].slice(0, 200) || 'Customer';
  return { billing: { name, email, address }, organizationCustomer: null };
}

export async function enqueueStripeFormInvoice({ db, submission, form }, dependencies = {}) {
  if (!submission?.id || !submission.tenant_id || submission.payment_provider !== 'stripe'
    || submission.payment_status !== 'paid' || submission.payment_meta?.membership) {
    return { status: 'skipped', reason: 'not_eligible' };
  }
  if (submission.payment_meta?.invoice_result?.id) {
    return { status: 'complete', invoiceId: submission.payment_meta.invoice_result.id };
  }
  const amount = Number(submission.payment_amount);
  const currency = String(submission.payment_currency || 'GBP').toUpperCase();
  if (!Number.isFinite(amount) || amount <= 0 || !submission.payment_reference) {
    return { status: 'skipped', reason: 'missing_payment_evidence' };
  }
  const queueEnabled = dependencies.accountingQueueEnabled ?? accountingQueueEnabled;
  if (!queueEnabled()) return { status: 'skipped', reason: 'queue_disabled' };

  const resume = dependencies.resumeAccountingSource || resumeAccountingSource;
  const resumed = await resume({
    db, tenantId: submission.tenant_id, sourceType: FORM_INVOICE_SOURCE, sourceId: submission.id,
    ...(dependencies.adapters ? { adapters: dependencies.adapters } : {}),
  });
  if (resumed) return { status: resumed.accounting_state || 'queued', resumed: true, result: resumed };

  const activeProvider = await (dependencies.getActiveAccountingProvider || getActiveAccountingProvider)(submission.tenant_id);
  if (activeProvider !== 'xero') return { status: 'skipped', reason: 'provider_not_xero' };

  const { data: settings, error: settingsError } = await db.from('system_settings')
    .select('setting_key,setting_value')
    .eq('tenant_id', submission.tenant_id)
    .in('setting_key', ['xero_invoice_enabled', 'xero_sales_account_code', 'xero_stripe_bank_account_code']);
  if (settingsError) throw settingsError;
  const settingVal = key => settings?.find(s => s.setting_key === key)?.setting_value;
  if (settingVal('xero_invoice_enabled') === 'false') {
    return { status: 'skipped', reason: 'xero_invoice_disabled' };
  }
  const stripeBankCode = typeof settingVal('xero_stripe_bank_account_code') === 'string'
    ? settingVal('xero_stripe_bank_account_code').trim() : '';
  if (!stripeBankCode || !isValidXeroBankAccountSetting(stripeBankCode)) {
    return { status: 'skipped', reason: 'missing_stripe_bank_account' };
  }

  const binding = await (dependencies.resolveAccountingQueueBinding || resolveAccountingQueueBinding)({
    db, tenantId: submission.tenant_id, provider: 'xero',
  });
  const fields = Array.isArray(form?.fields) ? form.fields : [];
  const priceFieldId = submission.payment_meta?.price_field_id || null;
  const paymentField = fields.find(f => f.type === 'payment' && (!priceFieldId || f.price_field_id === priceFieldId))
    || fields.find(f => f.type === 'payment') || null;
  const values = submission.submission_data && typeof submission.submission_data === 'object'
    ? submission.submission_data : {};

  const resolvedBilling = await (dependencies.resolveBilling || resolveStripeFormBilling)({
    db, tenantId: submission.tenant_id, form, paymentField, submission, values, binding,
  });
  if (!resolvedBilling) return { status: 'skipped', reason: 'missing_billing_details' };
  const { billing, organizationCustomer } = resolvedBilling;

  const taxes = await (dependencies.listCatalogueTaxOptions || listCatalogueTaxOptions)(db, submission.tenant_id);
  const { data: sales, error: salesError } = await db.from('sales_settings')
    .select('default_product_tax_code').eq('tenant_id', submission.tenant_id).maybeSingle();
  if (salesError) throw salesError;

  const cartReceipt = values.__cart_receipt?.version === 1 && Array.isArray(values.__cart_receipt.lines)
    ? values.__cart_receipt : null;
  const cartTerms = cartReceipt || (fields.some(f => f.type === 'sales_cart') ? await resolveFormCart(db, form, values) : null);
  let accounting = null;
  if (fields.some(f => f.type === 'sales_cart')) {
    try { accounting = cartAccountingSettings(form, values); } catch { accounting = null; }
  }
  const lines = invoiceLines({
    cartTerms,
    amount,
    label: paymentField?.payment_label || form?.name || 'Form payment',
    taxOptions: taxes.items,
    defaultCode: sales?.default_product_tax_code?.id,
    accountCode: accounting?.nominalCode || settingVal('xero_sales_account_code'),
    projectCode: accounting?.projectCode,
  });
  const totalMinor = lines.reduce((sum, line) => sum + line.grossMinor, 0);
  const expectedMinor = Math.round(amount * 100);
  if (totalMinor !== expectedMinor) {
    fail('Stripe invoice total does not match payment amount.', 'FORM_INVOICE_TOTAL_MISMATCH');
  }
  const paidDate = typeof submission.created_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(submission.created_date)
    ? submission.created_date.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const invoiceReference = accounting?.reference && accounting.reference !== 'TBC'
    ? accounting.reference
    : submission.payment_reference;
  const invoice = await (dependencies.freezeMembershipPreparation || freezeMembershipPreparation)({
    db,
    totalMinor,
    args: {
      appTenantId: submission.tenant_id,
      organizationName: billing.name,
      invoicingEmail: billing.email,
      invoicingAddress: typeof billing.address === 'string' ? billing.address : null,
      finalCost: amount,
      currency,
      invoiceDescription: paymentField?.payment_label || form?.name || 'Form payment',
      reference: invoiceReference,
    },
  });
  const snapshot = {
    version: 1,
    preparation: true,
    invoice,
    payment: {
      bankSetting: { key: 'xero_stripe_bank_account_code', value: stripeBankCode },
      collection: {
        amountMinor: totalMinor,
        currency,
        date: paidDate,
        reference: submission.payment_reference,
      },
    },
    linkage: {
      formId: submission.form_id,
      paymentProvider: 'stripe',
      paymentReference: submission.payment_reference,
    },
    lines,
    ...(organizationCustomer ? { organizationCustomer } : {}),
    ...(billing.address && typeof billing.address === 'object' ? { billingDetails: { address: billing.address } } : {}),
  };
  const submit = dependencies.submitUnpreparedAccountingRequest || submitUnpreparedAccountingRequest;
  const result = await submit({
    db,
    tenantId: submission.tenant_id,
    provider: 'xero',
    connectionId: binding.connectionId,
    companyId: binding.companyId,
    sourceType: FORM_INVOICE_SOURCE,
    sourceId: submission.id,
    snapshot,
    ...(dependencies.adapters ? { adapters: dependencies.adapters } : {}),
  });
  return { status: result?.accounting_state || 'queued', result };
}
