import { SalesHttpError } from './salesAccess.js';
import { getAccountingProviderByName } from './accountingProvider.js';
import { loadOpportunityAccess } from './opportunityService.js';
import { PDFDocument } from 'pdf-lib';

const unavailable = () => new SalesHttpError(409,
  'The original accounting connection cannot be verified for this invoice. Please contact an administrator.');
const readOne = async query => {
  const { data, error } = await query.maybeSingle();
  if (error) throw new SalesHttpError(503, 'Unable to load the invoice document. Please try again later.');
  return data;
};

export function salesInvoiceFilename(number, id) {
  const reference = String(number || id || 'invoice').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 100);
  return `invoice-${reference || 'document'}.pdf`;
}

// Only persisted links are document authority. No status refresh, dispatch,
// creation, delivery or active-provider discovery belongs on this read path.
export async function getSalesInvoiceDocument(db, tenantId, saleId, linkId, dependencies = {}) {
  if (typeof linkId !== 'string' || !linkId || linkId.length > 200) {
    throw new SalesHttpError(400, 'Select an issued invoice document.');
  }
  const sale = await readOne(db.from('sales_commercial_sale').select('id,opportunity_id')
    .eq('tenant_id', tenantId).eq('id', saleId));
  if (!sale) throw new SalesHttpError(404, 'Invoice document not found for this sale.');
  if (!sale.opportunity_id || !dependencies.documentContext) {
    throw new SalesHttpError(404, 'Invoice document not found for this sale.');
  }
  try {
    await loadOpportunityAccess(db, dependencies.documentContext, sale.opportunity_id, dependencies.hasAdminAccess);
  } catch (error) {
    throw new SalesHttpError([401, 403, 404].includes(error.status) ? 404 : 503,
      'Invoice document is unavailable for this sale.');
  }
  const link = await readOne(db.from('sales_accounting_invoice_link').select('*')
    .eq('tenant_id', tenantId).eq('sale_id', saleId).eq('id', linkId));
  if (!link?.provider_invoice_id || !['xero', 'quickbooks'].includes(link.provider)) {
    throw new SalesHttpError(404, 'An issued invoice document is not available for this sale.');
  }
  // Queue receipts pin both connection identity and company. Legacy links with
  // no such evidence must not silently adopt today's accounting connection.
  let requestQuery = db.from('accounting_request_queue')
    .select('id,connection_id,company_id,snapshot,invoice_result')
    .eq('tenant_id', tenantId).eq('provider', link.provider).eq('operation', 'invoice')
    .eq('source_type', link.schedule_id ? 'sales_invoice_schedule' : 'sales_commercial_sale')
    .eq('source_id', link.schedule_id || saleId);
  if (link.schedule_id) {
    const schedule = await readOne(db.from('sales_invoice_schedule').select('accounting_request_id')
      .eq('tenant_id', tenantId).eq('sale_id', saleId).eq('id', link.schedule_id));
    if (!schedule?.accounting_request_id) throw unavailable();
    requestQuery = requestQuery.eq('id', schedule.accounting_request_id);
  }
  const receipt = await readOne(requestQuery);
  if (!receipt?.connection_id || !receipt.company_id || receipt.company_id === 'PENDING_SELECTION'
    || String(receipt.invoice_result?.id || '') !== String(link.provider_invoice_id)
    || receipt.snapshot?.linkage?.saleId !== saleId
    || receipt.snapshot?.linkage?.quoteVersionId !== link.quote_version_id) throw unavailable();
  const xero = link.provider === 'xero';
  const companyColumn = xero ? 'tenant_id' : 'realm_id';
  const connection = await readOne(db.from(xero ? 'xero_token' : 'quickbooks_token')
    .select(`id,${companyColumn}${xero ? '' : ',environment'}`)
    .eq('app_tenant_id', tenantId).eq('id', receipt.connection_id));
  if (!connection || String(connection[companyColumn]) !== String(receipt.company_id)
    || (!xero && (connection.environment || 'production') !== (receipt.snapshot.environment || 'production'))) {
    throw unavailable();
  }
  const integration = await readOne(db.from('tenant_integrations').select('is_enabled')
    .eq('tenant_id', tenantId).eq('integration_type', link.provider));
  if (!integration?.is_enabled) throw unavailable();
  try {
    const provider = (dependencies.getDocumentProvider || getAccountingProviderByName)(link.provider);
    const pdf = await provider.fetchInvoicePdf(link.provider_invoice_id, tenantId, {
      connectionId: receipt.connection_id, companyId: receipt.company_id,
      ...(!xero ? { environment: receipt.snapshot.environment || 'production' } : {}),
    });
    if (!Buffer.isBuffer(pdf) || pdf.length < 5 || pdf.subarray(0, 5).toString() !== '%PDF-') {
      throw new Error('Invalid PDF');
    }
    // Parse for validity, but return the original bytes, never a re-saved layout.
    const document = await PDFDocument.load(pdf, { updateMetadata: false });
    if (!document.getPageCount()) throw new Error('Empty PDF');
    return { pdf, filename: salesInvoiceFilename(link.provider_invoice_number, link.id) };
  } catch {
    throw new SalesHttpError(502, 'Unable to retrieve the invoice PDF. Please try again later or contact an administrator.');
  }
}
