import { bundleInvoiceDescription } from '../../shared/salesBundleLabels.js';
import { normalizeMembershipProjectCode } from '../../shared/membershipProjectCode.js';
import { listCatalogueTaxOptions, getDefaultProductTaxCode, resolveSalesTaxCode } from './salesCatalogueTaxOptions.js';
import { getSalesSettings } from './salesSettingsRead.js';
import { createHash } from 'node:crypto';
import { calculateQuoteLine, calculateQuoteTotals, normalizeSalesInvoiceStatus, validateCurrency } from '../../shared/salesContracts.js';
import {
  getAccountingProvider, getAccountingProviderByName, getActiveAccountingProvider, PROVIDER_NONE,
} from './accountingProvider.js';
import { SalesHttpError } from './salesAccess.js';
import { isSampleRecord } from './sampleGuard.js';
import { prepareSalesAccountingEnvelope, productAccountingQueueEnabled } from './accountingProductProducer.js';
import {
  resumeAccountingSource, resolveAccountingQueueBinding, submitPreparedAccountingRequest, submitUnpreparedAccountingRequest,
} from './accountingQueueIntegration.js';
import { preparationTokenDependencies } from './accountingSourcePreparation.js';
import { membershipInvoiceRecoveryUrl } from './membershipInvoiceRecoveryUrl.js';

export function buildSalesProviderIdempotencyKey(tenantId, saleId, provider) {
  const digest = createHash('sha256').update(`${tenantId}:${saleId}:${provider}`).digest('hex');
  return `si_${digest.slice(0, 47)}`;
}

const one = async (query, message) => {
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  if (!data) throw new SalesHttpError(404, message);
  return data;
};
export const customerFrom = (version) => {
  const org = version.organisation_snapshot || {};
  const contact = version.billing_contact_snapshot || version.customer_contact_snapshot || {};
  const addressValue = version.address_snapshot || org.address || org.address_line_1 || null;
  const address = addressValue && typeof addressValue === 'object'
    ? [
      addressValue.line1 || addressValue.addressLine1 || addressValue.address_line_1,
      addressValue.line2 || addressValue.addressLine2 || addressValue.address_line_2,
      addressValue.city, addressValue.postcode || addressValue.postalCode,
      addressValue.country,
    ].filter(Boolean).join('\n')
    : addressValue;
  return {
    organisationId: org.id,
    name: org.name || org.organization_name || org.organisation_name,
    email: contact.email || contact.email_address || org.email || null,
    address,
  };
};
const externalError = (error, provider) => {
  if (error instanceof SalesHttpError) return error;
  if (error?.code === 'ACCOUNTING_UNREPRESENTABLE') {
    const invalid = new SalesHttpError(422, error.message);
    invalid.code = error.code;
    return invalid;
  }
  if (error?.code === 'ACCOUNTING_TOTAL_MISMATCH') {
    const mismatch = new SalesHttpError(502, error.message);
    mismatch.code = error.code;
    mismatch.details = error.details || {};
    return mismatch;
  }
  const wrapped = new SalesHttpError(502, `${provider === 'quickbooks' ? 'QuickBooks' : 'Xero'} invoice operation failed`);
  wrapped.code = 'ACCOUNTING_PROVIDER_ERROR';
  wrapped.cause = error;
  return wrapped;
};
export const mapSalesInvoiceLink = (row) => ({
  id: row.id, saleId: row.sale_id, quoteVersionId: row.quote_version_id,
  scheduleId: row.schedule_id || null,
  provider: row.provider, invoiceId: row.provider_invoice_id,
  invoiceNumber: row.provider_invoice_number, invoiceUrl: row.provider_invoice_url,
  status: row.provider_status, statusRaw: row.provider_status_raw,
  providerCreatedAt: row.provider_created_at, statusRefreshedAt: row.status_refreshed_at,
  createdAt: row.created_at,
});

export function selectSalesInvoiceForProvider(links, activeProvider) {
  return (links || []).find((link) => link.provider === activeProvider) || null;
}

export function salesInvoicePermissions({ canManageAccounting, canView, saleId, activeProvider, invoice, schedules = [] }) {
  const canUseActiveProvider = Boolean(!schedules.length && canManageAccounting && saleId && activeProvider && activeProvider !== PROVIDER_NONE);
  return {
    canCreateInvoice: canUseActiveProvider && !invoice,
    canLinkInvoice: canUseActiveProvider && !invoice,
    // Retrying is the same idempotent conversion command; it is only useful
    // while the active provider has no completed linkage.
    canRetryInvoice: schedules.length ? Boolean(canManageAccounting && saleId) : canUseActiveProvider && !invoice,
    canViewInvoice: Boolean(canView && saleId),
  };
}

export function invoiceClaimOutcome(claim) {
  if (!claim?.state) throw new SalesHttpError(503, 'Could not claim Sales invoice conversion');
  if (claim.state === 'in_progress') {
    const progress = new SalesHttpError(409, 'Sales invoice conversion is already in progress; retry shortly');
    progress.code = 'ACCOUNTING_INVOICE_IN_PROGRESS';
    progress.details = { retryable: true, attemptId: claim.attemptId };
    throw progress;
  }
  return claim;
}

export async function getSalesInvoicePresentation(db, tenantId, {
  saleId = null, quoteId = null, opportunityId = null, activeProvider = null,
} = {}, dependencies = {}) {
  const active = activeProvider || await (dependencies.getActiveAccountingProvider
    || (async (id) => (await getAccountingProvider(id)).name))(tenantId);
  let sale = null;
  if (saleId) {
    const { data, error } = await db.from('sales_commercial_sale').select('*')
      .eq('tenant_id', tenantId).eq('id', saleId).maybeSingle();
    if (error) throw error;
    sale = data;
  } else if (quoteId || opportunityId) {
    let query = db.from('sales_commercial_sale').select('*').eq('tenant_id', tenantId);
    query = quoteId ? query.eq('quote_id', quoteId) : query.eq('opportunity_id', opportunityId);
    // An opportunity can have amended/replaced quotes. Its invoice panel uses
    // the latest confirmed sale without making an older sale disappear from
    // that sale's own quote/accounting history.
    if (opportunityId && !quoteId) query = query.order('created_at', { ascending: false }).limit(1);
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    sale = data;
  }
  if (!sale) return { sale: null, saleId: null, activeProvider: active, invoice: null, invoices: [], acceptedQuote: null };
  const [{ data: links, error: linkError }, { data: version, error: versionError }] = await Promise.all([
    db.from('sales_accounting_invoice_link').select('*').eq('tenant_id', tenantId)
      .eq('sale_id', sale.id).order('created_at'),
    db.from('sales_quote_version').select('id,quote_id,version_number,status,billing_schedule').eq('tenant_id', tenantId)
      .eq('id', sale.quote_version_id).maybeSingle(),
  ]);
  if (linkError) throw linkError;
  if (versionError) throw versionError;
  const invoices = (links || []).map(mapSalesInvoiceLink);
  const schedules = await (await import('./salesInvoiceSchedule.js')).getSalesSchedules(db, tenantId, sale.id);
  return {
    sale, saleId: sale.id, activeProvider: active,
    invoice: selectSalesInvoiceForProvider(invoices, active),
    invoices, schedules, scheduledBilling: Boolean(version?.billing_schedule), acceptedQuote: version ? {
      id: version.quote_id, versionId: version.id, versionNumber: version.version_number,
    } : null,
  };
}

export async function getSalesAccountingConfiguration(db, tenantId, dependencies = {}) {
  const activeProvider = await (dependencies.getActiveAccountingProvider || getActiveAccountingProvider)(tenantId);
  if (!['xero', 'quickbooks'].includes(activeProvider)) {
    const error = new SalesHttpError(409, 'No active accounting provider is configured');
    error.code = 'ACCOUNTING_PROVIDER_NONE';
    throw error;
  }
  const provider = (dependencies.getAccountingProviderByName || getAccountingProviderByName)(activeProvider);
  const [mappingResult, settingsResult, salesResult, saleResult, availableTaxCodes, availableItems] = await Promise.all([
    db.from('sales_accounting_tax_mapping').select('*').eq('tenant_id', tenantId)
      .eq('provider', activeProvider).eq('tax_treatment', 'standard'),
    db.from('system_settings').select('setting_value').eq('tenant_id', tenantId)
      .eq('setting_key', 'quickbooks_sales_item_id').maybeSingle(),
    db.from('sales_settings').select('default_tax_rate_bps').eq('tenant_id', tenantId).maybeSingle(),
    dependencies.saleId ? db.from('sales_commercial_sale').select('quote_version_id').eq('tenant_id', tenantId)
      .eq('id', dependencies.saleId).limit(1) : Promise.resolve({ data: [], error: null }),
    provider.listSalesTaxCodes(tenantId),
    provider.listSalesItems(tenantId),
  ]);
  for (const result of [mappingResult, settingsResult, salesResult, saleResult]) if (result.error) throw result.error;
  const versionIds = [...new Set((saleResult.data || []).map((sale) => sale.quote_version_id).filter(Boolean))];
  let acceptedRates = [];
  if (versionIds.length) {
    const { data, error } = await db.from('sales_quote_line').select('tax_rate_bps,catalogue_snapshot')
      .eq('tenant_id', tenantId).in('quote_version_id', versionIds).limit(2000);
    if (error) throw error;
    acceptedRates = (data || []).filter(line => !line.catalogue_snapshot?.tax_code).map((line) => Number(line.tax_rate_bps));
  }
  const mappings = (mappingResult.data || []).map((row) => ({
    taxRateBps: Number(row.tax_rate_bps), providerTaxCodeId: row.provider_tax_code,
    providerTaxCodeName: row.provider_tax_name,
  }));
  const requiredTaxRates = [...new Set([
    ...acceptedRates,
  ])].filter((rate) => Number.isInteger(rate) && rate >= 0 && rate <= 100000).sort((a, b) => a - b);
  const mappedRates = new Set(mappings.map((mapping) => mapping.taxRateBps));
  const quickbooksSalesItemId = settingsResult.data?.setting_value || null;
  const missing = requiredTaxRates.filter((rate) => !mappedRates.has(rate))
    .map((taxRateBps) => ({ code: 'MISSING_TAX_MAPPING', provider: activeProvider, taxRateBps }));
  if (activeProvider === 'quickbooks' && !quickbooksSalesItemId) {
    missing.push({ code: 'MISSING_SALES_ITEM', provider: activeProvider });
  }
  let productTaxOptions;
  try {
    productTaxOptions = await listCatalogueTaxOptions(db, tenantId, { ...dependencies, getActiveAccountingProvider: async () => activeProvider });
  } catch (error) {
    if (error.status !== 409) throw error;
    productTaxOptions = { provider: activeProvider, items: [], error: error.message };
  }
  const defaultTax = await getDefaultProductTaxCode(db, tenantId, productTaxOptions);
  return {
    productTaxOptions, ...defaultTax,
    activeProvider, isReady: missing.length === 0, missing, requiredTaxRates, mappings,
    availableTaxCodes, quickbooksSalesItemId, availableItems,
  };
}

export async function saveSalesAccountingConfiguration(db, tenantId, input, dependencies = {}) {
  const current = await getSalesAccountingConfiguration(db, tenantId, dependencies);
  const taxCodes = new Map(current.availableTaxCodes.map((code) => [String(code.id), code]));
  const submittedRates = new Set();
  const mappings = input.mappings.map((mapping) => {
    const code = taxCodes.get(String(mapping.providerTaxCodeId));
    if (!code) {
      const error = new SalesHttpError(422, 'Selected tax code is not active in the connected provider');
      error.code = 'ACCOUNTING_TAX_CODE_INVALID';
      error.details = { provider: current.activeProvider, taxRateBps: mapping.taxRateBps };
      throw error;
    }
    submittedRates.add(mapping.taxRateBps);
    return { ...mapping, providerTaxCodeId: String(code.id), providerTaxCodeName: code.name };
  });
  const missingRate = current.requiredTaxRates.find((rate) => !submittedRates.has(rate));
  if (missingRate != null) {
    const error = new SalesHttpError(422, `A provider tax code is required for ${missingRate} basis points`);
    error.code = 'ACCOUNTING_TAX_MAPPING_REQUIRED';
    error.details = { provider: current.activeProvider, taxRateBps: missingRate };
    throw error;
  }
  let itemId = null;
  if (current.activeProvider === 'quickbooks') {
    itemId = String(input.quickbooksSalesItemId || '');
    if (!current.availableItems.some((item) => String(item.id) === itemId)) {
      const error = new SalesHttpError(422, 'Selected QuickBooks sales item is not active or supported');
      error.code = 'ACCOUNTING_SALES_ITEM_INVALID';
      error.details = { provider: current.activeProvider };
      throw error;
    }
  }
  const changeDefault = Object.hasOwn(input, 'defaultProductTaxCode');
  const defaultCode = changeDefault && input.defaultProductTaxCode !== null
    ? await resolveSalesTaxCode(db, tenantId, input.defaultProductTaxCode, dependencies) : null;
  const { error } = await db.rpc(changeDefault ? 'save_sales_accounting_configuration_with_default' : 'save_sales_accounting_configuration', {
    p_tenant_id: tenantId, p_provider: current.activeProvider,
    p_mappings: mappings, p_quickbooks_sales_item_id: itemId,
    ...(changeDefault ? { p_default_tax_code: defaultCode } : {}),
  });
  if (error) throw error;
  return getSalesAccountingConfiguration(db, tenantId, dependencies);
}

async function existingLink(db, tenantId, saleId, provider) {
  const { data, error } = await db.from('sales_accounting_invoice_link').select('*')
    .eq('tenant_id', tenantId).eq('sale_id', saleId).eq('provider', provider).is('schedule_id', null).maybeSingle();
  if (error) throw error;
  return data || null;
}

export async function releaseCustomerMappingClaim(db, tenantId, mappingClaim) {
  if (!mappingClaim?.mappingId || !mappingClaim?.claimToken) {
    throw new SalesHttpError(503, 'Provider customer mapping claim is incomplete');
  }
  const { data, error } = await db.rpc('release_sales_accounting_customer_mapping_claim', {
    p_tenant_id: tenantId, p_mapping_id: mappingClaim.mappingId,
    p_claim_token: mappingClaim.claimToken,
  });
  if (error) throw error;
  // false means the exact token no longer owns a creating row (it was either
  // completed or reclaimed); ownership safety deliberately makes that a no-op.
  return data === true;
}

async function resolveCustomer(db, provider, tenantId, actor, customer, command) {
  if (!customer.organisationId || !customer.name) {
    throw new SalesHttpError(422, 'Accepted quote has no valid organisation snapshot');
  }
  if (await isSampleRecord(db, 'organization', customer.organisationId)) {
    throw new SalesHttpError(409, 'This is sample content, so nothing is sent to accounting.');
  }
  const { data: mappingClaimData, error: mappingClaimError } = await db.rpc('claim_sales_accounting_customer_mapping', {
    p_tenant_id: tenantId, p_organisation_id: customer.organisationId,
    p_provider: provider.name, p_actor_id: actor.actorId,
  });
  if (mappingClaimError) throw mappingClaimError;
  const mappingClaim = Array.isArray(mappingClaimData) ? mappingClaimData[0] : mappingClaimData;
  if (mappingClaim?.state === 'mapped') return mappingClaim.customerId;
  if (mappingClaim?.state === 'in_progress') {
    const progress = new SalesHttpError(409, 'Provider customer creation is already in progress; retry shortly');
    progress.code = 'ACCOUNTING_CUSTOMER_IN_PROGRESS';
    progress.details = { retryable: true, mappingId: mappingClaim.mappingId };
    throw progress;
  }
  if (mappingClaim?.state !== 'claimed') throw new SalesHttpError(503, 'Could not claim provider customer mapping');
  try {
    const candidates = await provider.findSalesCustomers(tenantId, customer);
    let selected;
    let matchKind;
    if (command.providerCustomerId) {
      if (!command.confirmCustomerMatch) throw new SalesHttpError(400, 'Explicit customer confirmation is required');
      selected = candidates.find((item) => String(item.id) === String(command.providerCustomerId));
      if (!selected) throw new SalesHttpError(422, 'Selected provider customer was not found in this workspace connection');
      matchKind = 'confirmed';
    } else if (candidates.length === 0) {
      selected = { id: await provider.createSalesCustomer(tenantId, customer), name: customer.name };
      matchKind = 'created';
    } else if (candidates.length === 1
        && String(candidates[0].name).trim().toLowerCase() === customer.name.trim().toLowerCase()) {
      selected = candidates[0];
      matchKind = 'exact';
    } else {
      const conflict = new SalesHttpError(409, 'Provider customer match requires explicit confirmation');
      conflict.code = 'AMBIGUOUS_CUSTOMER_MATCH';
      conflict.details = { candidates };
      throw conflict;
    }
    const row = {
      tenant_id: tenantId, organisation_id: customer.organisationId, provider: provider.name,
      provider_customer_id: String(selected.id), provider_customer_name: selected.name || customer.name,
      match_kind: matchKind, claim_token: null,
      confirmed_by: matchKind === 'confirmed' ? actor.actorId : null,
      confirmed_at: matchKind === 'confirmed' ? new Date().toISOString() : null,
    };
    const { data, error: updateError } = await db.from('sales_accounting_customer_mapping')
      .update(row).eq('tenant_id', tenantId).eq('id', mappingClaim.mappingId)
      .eq('match_kind', 'creating').eq('claim_token', mappingClaim.claimToken).select('*').single();
    if (updateError) throw updateError;
    return data.provider_customer_id;
  } catch (error) {
    try {
      await releaseCustomerMappingClaim(db, tenantId, mappingClaim);
    } catch (releaseError) {
      const failure = new SalesHttpError(503, 'Provider customer operation failed and its claim could not be released');
      failure.code = 'ACCOUNTING_CUSTOMER_RELEASE_FAILED';
      failure.details = { originalCode: error?.code || null, originalMessage: error?.message || null };
      failure.cause = releaseError;
      throw failure;
    }
    throw error;
  }
}

export function resolveSalesInvoiceDates(version, now = new Date()) {
  const issueDate = now.toISOString().slice(0, 10);
  const terms = String(version?.payment_terms || '').trim();
  let days = 30;
  if (/\b(due\s+on\s+receipt|on\s+receipt|upon\s+receipt|immediate)\b/i.test(terms)) {
    days = 0;
  } else {
    const match = terms.match(/\b(?:net\s*)?(\d+)\s*(?:days?)?\b/i);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 36500) days = parsed;
    }
  }
  const due = new Date(`${issueDate}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + days);
  return { issueDate, dueDate: due.toISOString().slice(0, 10) };
}

export async function buildInvoice(db, tenantId, sale, version, lines, providerName, customerId) {
  if (!validateCurrency(version.currency)) throw new SalesHttpError(422, 'Accepted quote currency is invalid');
  if (!lines.length) throw new SalesHttpError(422, 'Accepted quote has no invoice lines');
  const validatedLines = lines.map((line, index) => {
    let expected;
    try {
      expected = calculateQuoteLine({
        quantity: String(line.quantity), quotedUnitPriceMinor: Number(line.quoted_unit_price_minor),
        discountBps: Number(line.discount_bps), taxRateBps: Number(line.tax_rate_bps),
      });
    } catch (error) {
      throw new SalesHttpError(422, `Accepted quote line ${index + 1} is invalid: ${error.message}`);
    }
    for (const [column, expectedValue] of [['net_minor', expected.netMinor], ['tax_minor', expected.taxMinor], ['gross_minor', expected.grossMinor]]) {
      if (!Number.isSafeInteger(Number(line[column])) || Number(line[column]) !== expectedValue) {
        throw new SalesHttpError(422, `Accepted quote line ${index + 1} ${column} does not match its immutable quantity, price, discount, and tax`);
      }
    }
    return { ...line, expected };
  });
  let expectedTotals;
  try {
    expectedTotals = calculateQuoteTotals(validatedLines.map((line) => ({
      quantity: String(line.quantity), quotedUnitPriceMinor: Number(line.quoted_unit_price_minor),
      discountBps: Number(line.discount_bps), taxRateBps: Number(line.tax_rate_bps),
    })));
  } catch (error) {
    throw new SalesHttpError(422, `Accepted quote totals are invalid: ${error.message}`);
  }
  for (const [column, expectedValue] of [['net_minor', expectedTotals.netMinor], ['tax_minor', expectedTotals.taxMinor], ['gross_minor', expectedTotals.grossMinor]]) {
    if (Number(version[column]) !== expectedValue) throw new SalesHttpError(422, `Accepted quote ${column} does not match immutable lines`);
  }
  for (const line of validatedLines) {
    const code = line.catalogue_snapshot?.tax_code;
    if (code && (code.provider !== providerName || typeof code.id !== 'string' || !code.id
      || code.rateBps !== Number(line.tax_rate_bps))) {
      throw new SalesHttpError(422, 'Accepted quote tax code does not match its provider or frozen tax rate. Do not substitute another code.');
    }
  }
  const rates = [...new Set(validatedLines.filter(line => !line.catalogue_snapshot?.tax_code).map((line) => Number(line.tax_rate_bps)))];
  const { data: taxes, error } = await db.from('sales_accounting_tax_mapping').select('*')
    .eq('tenant_id', tenantId).eq('provider', providerName)
    // Configuration is rate-to-provider-code. Zero/non-tax treatment is an
    // explicit administrator-selected provider code, never inferred here.
    .eq('tax_treatment', 'standard').in('tax_rate_bps', rates);
  if (error) throw error;
  const taxCodes = new Map((taxes || []).map((row) => [Number(row.tax_rate_bps), row.provider_tax_code]));
  const missing = rates.filter((rate) => !Number.isInteger(rate) || rate < 0 || !taxCodes.has(rate));
  if (missing.length) {
    const invalid = new SalesHttpError(422, `No ${providerName} tax mapping for rate(s): ${missing.join(', ')}`);
    invalid.code = 'ACCOUNTING_TAX_MAPPING_REQUIRED';
    invalid.details = { provider: providerName, missingTaxRates: missing };
    throw invalid;
  }
  let itemId = null; let accountCode = null;
  const settingKey = providerName === 'quickbooks' ? 'quickbooks_sales_item_id' : 'xero_sales_account_code';
  const { data: setting, error: settingError } = await db.from('system_settings').select('setting_value')
    .eq('tenant_id', tenantId).eq('setting_key', settingKey).maybeSingle();
  if (settingError) throw settingError;
  if (providerName === 'quickbooks' && !setting?.setting_value) {
    const invalid = new SalesHttpError(422, `${settingKey} is not configured`);
    invalid.code = 'ACCOUNTING_SALES_ITEM_REQUIRED';
    invalid.details = { provider: providerName, settingKey };
    throw invalid;
  }
  if (providerName === 'quickbooks') itemId = String(setting.setting_value);
  else accountCode = String(setting?.setting_value || '200');
  let includeProjectCode = false;
  if (providerName === 'xero') {
    const salesSettings = await getSalesSettings(db, tenantId);
    includeProjectCode = salesSettings.showInternalCode === true;
  }
  const AUTO_COPY_CODE = /^COPY-[0-9A-F]{16,}$/i;
  const resolveLineProjectCode = (line) => {
    if (!includeProjectCode) return null;
    if (line.catalogue_kind && line.catalogue_kind !== 'product' && line.catalogue_kind !== 'bundle') return null;
    const code = normalizeMembershipProjectCode(line.catalogue_snapshot?.code);
    return code && !AUTO_COPY_CODE.test(code) ? code : null;
  };
  const { issueDate, dueDate } = resolveSalesInvoiceDates(version);
  let purchaseOrderReference = typeof version.purchase_order_reference === 'string'
    ? version.purchase_order_reference.trim()
    : '';
  if (!purchaseOrderReference && version.id) {
    try {
      const { data: decision } = await db.from('sales_quote_customer_decision')
        .select('purchase_order_reference')
        .eq('tenant_id', tenantId)
        .eq('quote_version_id', version.id)
        .eq('decision', 'accepted')
        .maybeSingle();
      if (typeof decision?.purchase_order_reference === 'string' && decision.purchase_order_reference.trim()) {
        purchaseOrderReference = decision.purchase_order_reference.trim();
      }
    } catch {
      // Optional fallback for older schemas or focused unit-test DB stubs.
    }
  }
  return {
    customerId, currency: version.currency,
    issueDate, dueDate,
    netMinor: Number(version.net_minor), taxMinor: Number(version.tax_minor),
    grossMinor: Number(version.gross_minor),
    purchaseOrderReference: purchaseOrderReference || null,
    customerReference: version.customer_reference,
    idempotencyKey: null,
    lines: validatedLines.map((line) => {
      const projectCode = resolveLineProjectCode(line);
      return {
        description: bundleInvoiceDescription(line), quantity: String(line.quantity),
        unitPriceMinor: Number(line.quoted_unit_price_minor), netMinor: Number(line.net_minor),
        taxMinor: Number(line.tax_minor), grossMinor: Number(line.gross_minor),
        discountBps: Number(line.discount_bps),
        taxRateBps: Number(line.tax_rate_bps), taxCode: line.catalogue_snapshot?.tax_code?.id || taxCodes.get(Number(line.tax_rate_bps)),
        itemId, accountCode,
        ...(projectCode ? { projectCode } : {}),
      };
    }),
  };
}

export async function prepareQueuedSalesRequest({ row, db, transport }, dependencies = {}) {
  const snapshot = structuredClone(row.snapshot);
  const frozen = snapshot.invoice;
  if (!snapshot.preparation || !frozen.customer || !frozen.payload?.idempotencyKey) {
    throw Object.assign(new Error('ACCOUNTING_SALE_FROZEN_INPUTS_REQUIRED'), { permanent: true });
  }
  const providerDependencies = { ...transport, ...preparationTokenDependencies(transport) };
  const provider = dependencies.provider || (row.provider === 'xero' ? {
    name: 'xero',
    findSalesCustomers: async (tenant, customer) =>
      (await import('./xero.js')).findXeroSalesCustomers(tenant, customer, providerDependencies),
    createSalesCustomer: async (tenant, customer) =>
      (await import('./xero.js')).createXeroSalesCustomer(tenant, customer, providerDependencies),
  } : {
    name: 'quickbooks',
    findSalesCustomers: async (tenant, customer) =>
      (await import('./quickbooks.js')).findQuickBooksSalesCustomers(tenant, customer, providerDependencies),
    createSalesCustomer: async (tenant, customer) =>
      (await import('./quickbooks.js')).createQuickBooksSalesCustomer(tenant, customer, providerDependencies),
  });
  let customerId;
  let command = frozen.command;
  if (row.source_type === 'sales_invoice_schedule') {
    const schedule = await one(db.from('sales_invoice_schedule').select('customer_resolution')
      .eq('tenant_id', row.tenant_id).eq('id', row.source_id), 'Invoice schedule not found');
    if (schedule.customer_resolution?.providerCustomerId) command = {
      providerCustomerId: schedule.customer_resolution.providerCustomerId, confirmCustomerMatch: true,
    };
  }
  try {
    customerId = await resolveCustomer(db, provider, row.tenant_id,
      { actorId: snapshot.linkage.actorId }, frozen.customer, command);
  } catch (error) {
    if (row.source_type === 'sales_invoice_schedule') {
      const { error: saveError } = await db.from('sales_invoice_schedule').update({
        last_error: { code: error.code || 'ACCOUNTING_PREPARATION_FAILED', message: error.message, details: error.details || {} },
      }).eq('tenant_id', row.tenant_id).eq('id', row.source_id).eq('accounting_request_id', row.id);
      if (saveError) throw saveError;
    }
    if (error.code === 'ACCOUNTING_CUSTOMER_IN_PROGRESS') error.retry = true;
    throw error;
  }
  const recoveryUrl = row.provider === 'xero'
    ? (frozen.recoveryUrl || await (dependencies.resolveRecoveryUrl || membershipInvoiceRecoveryUrl)(db, row.tenant_id))
    : undefined;
  snapshot.invoice = { envelope: prepareSalesAccountingEnvelope({
    provider: row.provider, environment: snapshot.environment,
    payload: { ...frozen.payload, customerId },
    recoveryUrl,
  }) };
  delete snapshot.preparation;
  return snapshot;
}

export async function createSalesInvoice(db, tenantId, actor, saleId, command = {}, dependencies = {}) {
  // Before even resuming a legacy request: a scheduled sale has only per-group
  // ownership. Manual retries must not sneak through the old whole-sale path.
  const sale = await one(db.from('sales_commercial_sale').select('*').eq('tenant_id', tenantId).eq('id', saleId),
    'Confirmed commercial sale not found');
  const version = await one(db.from('sales_quote_version').select('*').eq('tenant_id', tenantId).eq('id', sale.quote_version_id),
    'Accepted quote version not found');
  if (version.billing_schedule) {
    const error = new SalesHttpError(409, 'This sale uses scheduled group invoices; retry the individual due group instead');
    error.code = 'SALES_SCHEDULE_OWNS_INVOICING';
    throw error;
  }
  const queue = dependencies.accountingQueue || {
    enabled: productAccountingQueueEnabled,
    resume: resumeAccountingSource,
    resolveBinding: resolveAccountingQueueBinding,
    submit: submitPreparedAccountingRequest,
    submitUnprepared: submitUnpreparedAccountingRequest,
  };
  const sourceType = 'sales_commercial_sale';
  const queued = queue.enabled(sourceType);
  const queueResult = async result => {
    if (result.accounting_pending) {
      const pending = new SalesHttpError(409, 'Invoice request was accepted and is awaiting accounting reconciliation; retry this sale, not a new invoice');
      pending.code = 'ACCOUNTING_REQUEST_PENDING';
      pending.accountingAccepted = true;
      pending.details = { requestId: result.accounting_request_id, state: result.accounting_state, saleId };
      throw pending;
    }
    const link = await existingLink(db, tenantId, saleId, result.provider);
    if (!link || link.provider_invoice_id !== String(result.id || result.invoiceId)) {
      const error = new SalesHttpError(503, 'Accepted invoice linkage is awaiting reconciliation');
      error.accountingAccepted = true;
      throw error;
    }
    return { invoice: mapSalesInvoiceLink(link), existing: true, accountingRequestId: result.accounting_request_id };
  };
  // Resume the accepted snapshot/claim before loading live provider settings,
  // customer mappings, tax mappings or accepted quote line assemblies.
  // Rollout flags control NEW ownership only. An accepted request remains the
  // sole writer after rollback; only an absent table in OFF mode is optional.
  const resumed = await queue.resume({ db, tenantId, sourceType, sourceId: saleId, allowMissingQueue: !queued });
  if (resumed) return queueResult(resumed);
  const getProvider = dependencies.getAccountingProvider || getAccountingProvider;
  const provider = await getProvider(tenantId);
  if (!provider || provider.name === PROVIDER_NONE) throw new SalesHttpError(409, 'No active accounting provider is configured');
  const found = await existingLink(db, tenantId, saleId, provider.name);
  if (found) return { invoice: mapSalesInvoiceLink(found), existing: true };
  if (!['accepted', 'converted'].includes(version.status)) throw new SalesHttpError(409, 'Sale source quote version is not accepted');
  const { data: lines, error: lineError } = await db.from('sales_quote_line').select('*,sales_quote_bundle_component(*)')
    .eq('tenant_id', tenantId).eq('quote_version_id', version.id).order('display_order');
  if (lineError) throw lineError;
  const { data: claimData, error: claimError } = await db.rpc('claim_sales_accounting_invoice_attempt', {
    p_tenant_id: tenantId, p_sale_id: sale.id, p_provider: provider.name, p_actor_id: actor.actorId,
  });
  if (claimError) throw claimError;
  const claim = Array.isArray(claimData) ? claimData[0] : claimData;
  invoiceClaimOutcome(claim);
  if (claim.state === 'linked') {
    const linked = await existingLink(db, tenantId, sale.id, provider.name);
    if (linked) return { invoice: mapSalesInvoiceLink(linked), existing: true };
    throw new SalesHttpError(503, 'Sales invoice linkage is being finalized');
  }
  const attempt = { id: claim.attemptId };
  let accountingAccepted = false;
  try {
    const customer = customerFrom(version);
    if (queued) {
      const binding = await queue.resolveBinding({ db, tenantId, provider: provider.name });
      // This builder reads local accepted economics and tax/account mappings,
      // never the provider. Freeze them before the first customer lookup.
      const payload = await buildInvoice(db, tenantId, sale, version, lines || [], provider.name, null);
      payload.idempotencyKey = claim.providerIdempotencyKey;
      const recoveryUrl = provider.name === 'xero'
        ? await (dependencies.resolveRecoveryUrl || membershipInvoiceRecoveryUrl)(db, tenantId)
        : null;
      const result = await (queue.submitUnprepared || submitUnpreparedAccountingRequest)({
        db, tenantId, provider: provider.name, connectionId: binding.connectionId, companyId: binding.companyId,
        sourceType, sourceId: sale.id, snapshot: { version: 1, preparation: true, environment: binding.environment,
          invoice: { customer, payload, ...(recoveryUrl ? { recoveryUrl } : {}), command: {
            providerCustomerId: command.providerCustomerId || null, confirmCustomerMatch: command.confirmCustomerMatch === true,
          } },
          payment: null, linkage: { saleId: sale.id, quoteVersionId: version.id, attemptId: attempt.id, actorId: actor.actorId },
        },
      });
      accountingAccepted = true;
      return await queueResult(result);
    }
    const customerId = await resolveCustomer(db, provider, tenantId, actor, customer, command);
    const payload = await buildInvoice(db, tenantId, sale, version, lines || [], provider.name, customerId);
    // RPC owns the durable canonical key. This assignment deliberately
    // replaces the locally derived convenience key on retries/crash recovery.
    payload.idempotencyKey = claim.providerIdempotencyKey;
    const external = await provider.createSalesInvoice(tenantId, payload);
    const linkRow = {
      tenant_id: tenantId, sale_id: sale.id, quote_version_id: version.id, provider: provider.name,
      provider_invoice_id: String(external.id), provider_invoice_number: external.number || null,
      provider_invoice_url: external.url || null, provider_status: normalizeSalesInvoiceStatus(external.status),
      provider_status_raw: external.status || null, provider_created_at: external.createdAt || null,
      status_refreshed_at: new Date().toISOString(), created_by: actor.actorId,
    };
    let { data: link, error: linkError } = await db.from('sales_accounting_invoice_link').insert(linkRow).select('*').single();
    if (linkError?.code === '23505') {
      // A retry which lost the race to persist this sale/provider linkage is
      // successful. Do not, however, mistake the distinct unique constraint
      // on (tenant, provider, provider_invoice_id) for that benign race: that
      // means a provider document is already irreversibly linked to another
      // commercial sale and must never be silently associated here.
      link = await existingLink(db, tenantId, sale.id, provider.name);
      if (!link) {
        const conflict = new SalesHttpError(409,
          'Provider invoice is already linked to another commercial sale');
        conflict.code = 'ACCOUNTING_INVOICE_LINK_CONFLICT';
        conflict.details = { provider: provider.name, providerInvoiceId: String(external.id) };
        throw conflict;
      }
    }
    else if (linkError) throw linkError;
    await db.from('sales_accounting_invoice_attempt').update({
      state: 'succeeded', link_id: link.id, completed_at: new Date().toISOString(),
    }).eq('id', attempt.id).eq('tenant_id', tenantId);
    return { invoice: mapSalesInvoiceLink(link), existing: Boolean(linkError) };
  } catch (error) {
    // A durable request, including a completed invoice awaiting source linkage,
    // owns this claim now. Never mark it failed or fall back to the old writer.
    if (accountingAccepted || error.accountingAccepted || error.accountingSourceRetained) throw error;
    await db.from('sales_accounting_invoice_attempt').update({
      state: 'failed', error_code: error.code || 'ACCOUNTING_ERROR',
      error_message: String(error.message || 'Accounting failure').slice(0, 2000),
      completed_at: new Date().toISOString(),
    }).eq('id', attempt.id).eq('tenant_id', tenantId);
    throw externalError(error, provider.name);
  }
}

const formatMinorAmount = (minor, currency) => {
  if (!Number.isSafeInteger(minor)) return 'unavailable';
  const code = currency ? `${currency} ` : '';
  return `${code}${(minor / 100).toFixed(2)}`;
};

export async function linkSalesInvoice(db, tenantId, actor, saleId, command = {}, dependencies = {}) {
  const invoiceNumber = String(command?.invoiceNumber || '').trim();
  if (!invoiceNumber) throw new SalesHttpError(400, 'invoiceNumber is required');
  const sale = await one(db.from('sales_commercial_sale').select('*').eq('tenant_id', tenantId).eq('id', saleId),
    'Confirmed commercial sale not found');
  const version = await one(db.from('sales_quote_version').select('*').eq('tenant_id', tenantId).eq('id', sale.quote_version_id),
    'Accepted quote version not found');
  if (version.billing_schedule) {
    const error = new SalesHttpError(409, 'This sale uses scheduled group invoices; manual whole-sale invoice linking is not available for scheduled billing');
    error.code = 'SALES_SCHEDULE_OWNS_INVOICING';
    throw error;
  }
  if (!['accepted', 'converted'].includes(version.status)) {
    throw new SalesHttpError(409, 'Sale source quote version is not accepted');
  }
  const sourceType = 'sales_commercial_sale';
  const queue = dependencies.accountingQueue || { enabled: productAccountingQueueEnabled };
  const queuedEnabled = typeof queue.enabled === 'function' ? queue.enabled(sourceType) : false;
  const { data: queuedRequest, error: queueLookupError } = await db.from('accounting_request_queue')
    .select('id,state,provider')
    .eq('tenant_id', tenantId).eq('source_type', sourceType).eq('source_id', saleId)
    .eq('operation', 'invoice').maybeSingle();
  if (queueLookupError) {
    const missingTable = queueLookupError.code === '42P01'
      || (queueLookupError.code === 'PGRST205' && String(queueLookupError.message || '').includes('accounting_request_queue'));
    if (!(!queuedEnabled && missingTable)) throw queueLookupError;
  }
  if (queuedRequest && !['failed', 'cancelled'].includes(String(queuedRequest.state || '').toLowerCase())) {
    const pending = new SalesHttpError(409,
      'An invoice creation request is already queued or in progress for this sale; wait for it to finish before manually linking an invoice');
    pending.code = 'ACCOUNTING_REQUEST_PENDING';
    pending.details = { requestId: queuedRequest.id, state: queuedRequest.state, saleId };
    throw pending;
  }
  const getProvider = dependencies.getAccountingProvider || getAccountingProvider;
  const provider = await getProvider(tenantId);
  if (!provider || provider.name === PROVIDER_NONE) throw new SalesHttpError(409, 'No active accounting provider is configured');
  const providerLabel = provider.name === 'quickbooks' ? 'QuickBooks' : 'Xero';
  const found = await existingLink(db, tenantId, saleId, provider.name);
  if (found) {
    const already = new SalesHttpError(409, `An invoice is already linked to this sale in ${providerLabel}`);
    already.code = 'ACCOUNTING_INVOICE_ALREADY_LINKED';
    already.details = { provider: provider.name, invoiceId: found.provider_invoice_id };
    throw already;
  }
  const { data: claimData, error: claimError } = await db.rpc('claim_sales_accounting_invoice_attempt', {
    p_tenant_id: tenantId, p_sale_id: sale.id, p_provider: provider.name, p_actor_id: actor.actorId,
  });
  if (claimError) throw claimError;
  const claim = Array.isArray(claimData) ? claimData[0] : claimData;
  invoiceClaimOutcome(claim);
  if (claim.state === 'linked') {
    const already = new SalesHttpError(409, `An invoice is already linked to this sale in ${providerLabel}`);
    already.code = 'ACCOUNTING_INVOICE_ALREADY_LINKED';
    already.details = { provider: provider.name };
    throw already;
  }
  const attempt = { id: claim.attemptId };
  try {
    let external;
    try {
      external = await provider.findSalesInvoiceByNumber(tenantId, invoiceNumber);
    } catch (lookupError) {
      if (lookupError?.code === 'ACCOUNTING_INVOICE_NOT_FOUND') {
        const notFound = new SalesHttpError(404,
          `Invoice "${invoiceNumber}" was not found in ${providerLabel}. Check the invoice number and try again.`);
        notFound.code = 'ACCOUNTING_INVOICE_NOT_FOUND';
        notFound.details = { provider: provider.name, invoiceNumber };
        throw notFound;
      }
      if (lookupError?.code === 'ACCOUNTING_INVOICE_AMBIGUOUS') {
        const ambiguous = new SalesHttpError(409,
          `Multiple invoices matched "${invoiceNumber}" in ${providerLabel}. Resolve the duplicate invoice number in ${providerLabel} before linking.`);
        ambiguous.code = 'ACCOUNTING_INVOICE_AMBIGUOUS';
        ambiguous.details = { provider: provider.name, invoiceNumber, ...(lookupError.details || {}) };
        throw ambiguous;
      }
      throw lookupError;
    }
    if (!external?.id) {
      const notFound = new SalesHttpError(404,
        `Invoice "${invoiceNumber}" was not found in ${providerLabel}. Check the invoice number and try again.`);
      notFound.code = 'ACCOUNTING_INVOICE_NOT_FOUND';
      notFound.details = { provider: provider.name, invoiceNumber };
      throw notFound;
    }
    const resolvedNumber = external.number || invoiceNumber;
    if (external.type && String(external.type).toUpperCase() !== 'ACCREC') {
      const nonReceivable = new SalesHttpError(422,
        `Invoice "${resolvedNumber}" in ${providerLabel} is not a receivable sales invoice (${external.type}) and cannot be linked.`);
      nonReceivable.code = 'ACCOUNTING_INVOICE_NOT_RECEIVABLE';
      nonReceivable.details = { provider: provider.name, invoiceNumber: resolvedNumber, type: external.type };
      throw nonReceivable;
    }
    const normalizedStatus = normalizeSalesInvoiceStatus(external.status);
    if (normalizedStatus === 'voided' || normalizedStatus === 'deleted') {
      const invalidStatus = new SalesHttpError(422,
        `Invoice "${resolvedNumber}" in ${providerLabel} is ${normalizedStatus} and cannot be linked.`);
      invalidStatus.code = 'ACCOUNTING_INVOICE_VOIDED_OR_DELETED';
      invalidStatus.details = { provider: provider.name, invoiceNumber: resolvedNumber, status: normalizedStatus };
      throw invalidStatus;
    }
    const { data: existingDocLink, error: existingDocError } = await db.from('sales_accounting_invoice_link')
      .select('id,sale_id').eq('tenant_id', tenantId).eq('provider', provider.name)
      .eq('provider_invoice_id', String(external.id)).maybeSingle();
    if (existingDocError) throw existingDocError;
    if (existingDocLink) {
      const conflict = new SalesHttpError(409,
        `Invoice "${resolvedNumber}" is already linked to another commercial sale.`);
      conflict.code = 'ACCOUNTING_INVOICE_LINK_CONFLICT';
      conflict.details = { provider: provider.name, providerInvoiceId: String(external.id), invoiceNumber: resolvedNumber };
      throw conflict;
    }
    const customer = customerFrom(version);
    if (!customer.organisationId || !customer.name) {
      throw new SalesHttpError(422, 'Accepted quote has no valid organisation snapshot');
    }
    const { data: mapping, error: mappingError } = await db.from('sales_accounting_customer_mapping')
      .select('provider_customer_id,provider_customer_name,match_kind')
      .eq('tenant_id', tenantId).eq('organisation_id', customer.organisationId)
      .eq('provider', provider.name).maybeSingle();
    if (mappingError) throw mappingError;
    const mappedCustomerId = mapping?.match_kind !== 'creating' ? mapping?.provider_customer_id : null;
    if (mappedCustomerId) {
      if (String(external.customerId || '') !== String(mappedCustomerId)) {
        const expectedAccount = mapping.provider_customer_name || customer.name;
        const foundAccount = external.customerName || external.customerId || 'an unknown account';
        const mismatch = new SalesHttpError(422,
          `Invoice "${resolvedNumber}" belongs to "${foundAccount}" in ${providerLabel}, which does not match this proposal's organisation "${customer.name}" (expected mapped account "${expectedAccount}"). Update the invoice contact in ${providerLabel} and try again.`);
        mismatch.code = 'ACCOUNTING_INVOICE_CUSTOMER_MISMATCH';
        mismatch.details = {
          provider: provider.name,
          expectedOrganisationName: customer.name,
          expectedCustomerId: String(mappedCustomerId),
          expectedCustomerName: expectedAccount,
          foundCustomerId: external.customerId || null,
          foundCustomerName: external.customerName || null,
        };
        throw mismatch;
      }
    } else {
      const expectedNorm = String(customer.name || '').trim().toLowerCase();
      const foundNorm = String(external.customerName || '').trim().toLowerCase();
      let liveOrgName = null;
      if (foundNorm && foundNorm !== expectedNorm && customer.organisationId) {
        const { data: liveOrg, error: liveOrgError } = await db.from('organization')
          .select('name')
          .eq('tenant_id', tenantId)
          .eq('id', customer.organisationId)
          .maybeSingle();
        if (liveOrgError) throw liveOrgError;
        liveOrgName = typeof liveOrg?.name === 'string' && liveOrg.name.trim() ? liveOrg.name.trim() : null;
      }
      const liveNorm = liveOrgName ? liveOrgName.toLowerCase() : '';
      const matched = Boolean(foundNorm && (foundNorm === expectedNorm || (liveNorm && foundNorm === liveNorm)));
      if (!matched) {
        const foundAccount = external.customerName || external.customerId || 'an unknown account';
        const expectedLabel = liveOrgName && liveNorm !== expectedNorm
          ? `"${liveOrgName}" (or proposal snapshot "${customer.name}")`
          : `"${customer.name}"`;
        const mismatch = new SalesHttpError(422,
          `Invoice "${resolvedNumber}" belongs to "${foundAccount}" in ${providerLabel}, which does not match this proposal's organisation ${expectedLabel}. Update the invoice contact in ${providerLabel} and try again.`);
        mismatch.code = 'ACCOUNTING_INVOICE_CUSTOMER_MISMATCH';
        mismatch.details = {
          provider: provider.name,
          expectedOrganisationName: liveOrgName || customer.name,
          snapshotOrganisationName: customer.name,
          foundCustomerId: external.customerId || null,
          foundCustomerName: external.customerName || null,
        };
        throw mismatch;
      }
    }
    const expectedCurrency = String(version.currency || '').toUpperCase();
    const foundCurrency = String(external.currency || '').toUpperCase();
    if (!validateCurrency(expectedCurrency)) {
      throw new SalesHttpError(422, 'Accepted quote currency is invalid');
    }
    if (!foundCurrency || foundCurrency !== expectedCurrency) {
      const currencyMismatch = new SalesHttpError(422,
        `Invoice "${resolvedNumber}" currency (${foundCurrency || 'unknown'}) does not match the accepted proposal currency (${expectedCurrency}). Update the invoice in ${providerLabel} and try again.`);
      currencyMismatch.code = 'ACCOUNTING_INVOICE_CURRENCY_MISMATCH';
      currencyMismatch.details = {
        provider: provider.name,
        expectedCurrency,
        foundCurrency: foundCurrency || null,
      };
      throw currencyMismatch;
    }
    const expectedNet = Number(version.net_minor);
    const expectedTax = Number(version.tax_minor);
    const expectedGross = Number(version.gross_minor);
    const foundNet = external.netMinor;
    const foundTax = external.taxMinor;
    const foundGross = external.grossMinor;
    const amountMismatches = [];
    if (!Number.isSafeInteger(foundNet) || foundNet !== expectedNet) {
      amountMismatches.push(`subtotal expected ${formatMinorAmount(expectedNet, expectedCurrency)}, found ${formatMinorAmount(foundNet, expectedCurrency)}`);
    }
    if (!Number.isSafeInteger(foundTax) || foundTax !== expectedTax) {
      amountMismatches.push(`tax expected ${formatMinorAmount(expectedTax, expectedCurrency)}, found ${formatMinorAmount(foundTax, expectedCurrency)}`);
    }
    if (!Number.isSafeInteger(foundGross) || foundGross !== expectedGross) {
      amountMismatches.push(`total expected ${formatMinorAmount(expectedGross, expectedCurrency)}, found ${formatMinorAmount(foundGross, expectedCurrency)}`);
    }
    if (amountMismatches.length > 0) {
      const amountMismatch = new SalesHttpError(422,
        `Invoice "${resolvedNumber}" amounts do not match the accepted proposal (${amountMismatches.join('; ')}). Update the invoice in ${providerLabel} and try again.`);
      amountMismatch.code = 'ACCOUNTING_INVOICE_AMOUNT_MISMATCH';
      amountMismatch.details = {
        provider: provider.name,
        currency: expectedCurrency,
        expected: { netMinor: expectedNet, taxMinor: expectedTax, grossMinor: expectedGross },
        found: { netMinor: foundNet ?? null, taxMinor: foundTax ?? null, grossMinor: foundGross ?? null },
      };
      throw amountMismatch;
    }
    const linkRow = {
      tenant_id: tenantId, sale_id: sale.id, quote_version_id: version.id, provider: provider.name,
      provider_invoice_id: String(external.id), provider_invoice_number: resolvedNumber,
      provider_invoice_url: external.url || null, provider_status: normalizedStatus,
      provider_status_raw: external.status || null, provider_created_at: external.createdAt || null,
      status_refreshed_at: new Date().toISOString(), created_by: actor.actorId,
    };
    const { data: link, error: linkError } = await db.from('sales_accounting_invoice_link').insert(linkRow).select('*').single();
    if (linkError?.code === '23505') {
      const alreadyLinked = await existingLink(db, tenantId, sale.id, provider.name);
      if (alreadyLinked) {
        const already = new SalesHttpError(409, `An invoice is already linked to this sale in ${providerLabel}`);
        already.code = 'ACCOUNTING_INVOICE_ALREADY_LINKED';
        already.details = { provider: provider.name, invoiceId: alreadyLinked.provider_invoice_id };
        throw already;
      }
      const conflict = new SalesHttpError(409,
        `Invoice "${resolvedNumber}" is already linked to another commercial sale.`);
      conflict.code = 'ACCOUNTING_INVOICE_LINK_CONFLICT';
      conflict.details = { provider: provider.name, providerInvoiceId: String(external.id), invoiceNumber: resolvedNumber };
      throw conflict;
    }
    if (linkError) throw linkError;
    await db.from('sales_accounting_invoice_attempt').update({
      state: 'succeeded', link_id: link.id, completed_at: new Date().toISOString(),
    }).eq('id', attempt.id).eq('tenant_id', tenantId);
    return { invoice: mapSalesInvoiceLink(link), existing: false };
  } catch (error) {
    await db.from('sales_accounting_invoice_attempt').update({
      state: 'failed', error_code: error.code || 'ACCOUNTING_ERROR',
      error_message: String(error.message || 'Accounting failure').slice(0, 2000),
      completed_at: new Date().toISOString(),
    }).eq('id', attempt.id).eq('tenant_id', tenantId);
    throw externalError(error, provider.name);
  }
}

export async function getSalesInvoices(db, tenantId, saleId) {
  await one(db.from('sales_commercial_sale').select('id').eq('tenant_id', tenantId).eq('id', saleId),
    'Confirmed commercial sale not found');
  const { data, error } = await db.from('sales_accounting_invoice_link').select('*')
    .eq('tenant_id', tenantId).eq('sale_id', saleId).order('created_at');
  if (error) throw error;
  const schedules = await (await import('./salesInvoiceSchedule.js')).getSalesSchedules(db, tenantId, saleId);
  return { items: (data || []).map(mapSalesInvoiceLink), schedules };
}

export async function refreshSalesInvoiceStatus(db, tenantId, saleId, providerName, dependencies = {}) {
  const link = dependencies.scheduleId
    ? await one(db.from('sales_accounting_invoice_link').select('*').eq('tenant_id', tenantId)
      .eq('sale_id', saleId).eq('schedule_id', dependencies.scheduleId).eq('provider', providerName), 'Sales invoice linkage not found')
    : await existingLink(db, tenantId, saleId, providerName);
  if (!link) throw new SalesHttpError(404, 'Sales invoice linkage not found');
  const activeProvider = await (dependencies.getActiveAccountingProvider || getActiveAccountingProvider)(tenantId);
  if (activeProvider !== providerName) {
    const disconnected = new SalesHttpError(409,
      'This invoice belongs to a historical accounting provider that is no longer active; its stored status is retained');
    disconnected.code = 'ACCOUNTING_PROVIDER_HISTORICAL';
    disconnected.details = { invoice: mapSalesInvoiceLink(link), activeProvider, retryable: false };
    throw disconnected;
  }
  if (dependencies.scheduleId) {
    const schedule = dependencies.schedule || await one(db.from('sales_invoice_schedule').select('provider_company_id')
      .eq('tenant_id', tenantId).eq('id', dependencies.scheduleId), 'Invoice schedule not found');
    const binding = await (dependencies.resolveBinding || resolveAccountingQueueBinding)({ db, tenantId, provider: providerName });
    if (binding.companyId !== schedule.provider_company_id) {
      const changed = new SalesHttpError(409, 'Reconnect the original accounting company before refreshing this group invoice');
      changed.code = 'ACCOUNTING_QUEUE_BINDING_CHANGED';
      throw changed;
    }
  }
  const provider = (dependencies.getAccountingProviderByName || getAccountingProviderByName)(providerName);
  try {
    const result = await provider.fetchInvoiceStatus(link.provider_invoice_id, tenantId);
    const raw = result?.status || result?.Status || result;
    const { data, error } = await db.from('sales_accounting_invoice_link').update({
      provider_status: normalizeSalesInvoiceStatus(raw), provider_status_raw: String(raw || ''),
      status_refreshed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }).eq('tenant_id', tenantId).eq('id', link.id).select('*').single();
    if (error) throw error;
    return { invoice: mapSalesInvoiceLink(data) };
  } catch (error) { throw externalError(error, providerName); }
}