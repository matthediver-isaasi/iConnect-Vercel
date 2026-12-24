import { packageGated } from '../../_lib/packageGate.js';
import { supabase } from '../../_lib/database.js';
import { exhibitionError } from '../../_lib/salesExhibition.js';
import { getTenantContext } from '../../_lib/tenantContext.js';
import {
  SALES_CAPABILITIES, normaliseQuoteInput, validateQuoteDraft, validateQuoteTransition,
  validateSalesInvoiceCommand, validateSalesManualInvoiceLinkCommand,
} from '../../../shared/salesContracts.js';
import { requireSalesContext, SalesHttpError } from '../../_lib/salesAccess.js';
import { quoteSalespersonOptions } from '../../_lib/quoteSalespeople.js';
import { quoteSenderOptions, resolveQuoteSender } from '../../_lib/salesQuoteSenders.js';
import {
  amendQuote, compareQuoteVersions, confirmQuoteSale, getQuote, getQuoteHistory, issueQuote, listQuotes, prepareQuoteDraft,
  saveQuoteDraft, transitionQuote, loadQuoteDraftState,
} from '../../_lib/salesQuote.js';
import { buildBrandedSalesQuotePdf } from '../../_lib/salesQuotePdf.js';
import { hasSalesAgreement, prepareSalesAgreement, getSalesAgreement, agreementDto, agreementPdf, agreementPdfContext, downloadSalesAgreement, finalizeAndNotifySalesAgreement } from '../../_lib/salesAgreement.js';
import { loadSalesQuotePdfContext } from '../../_lib/salesQuotePdfContext.js';
import { listSigningRequests, requestSalesAgreementSignature, validateSigningRequest } from '../../_lib/salesAgreementSigningRequests.js';
import { canonicalQuoteBaseUrl, sendQuote, previewQuoteEmail, validateQuoteEmail } from '../../_lib/salesQuoteDelivery.js';
import { hasActiveQuoteLink, scopeActiveQuoteLinks } from '../../_lib/salesQuoteActiveLink.js';
import { getHistoricalInvoiceStages, recordHistoricalInvoice } from '../../_lib/salesHistoricalInvoices.js';
import {
  createSalesInvoice, getSalesInvoicePresentation, linkSalesInvoice, refreshSalesInvoiceStatus,
  salesInvoicePermissions,
} from '../../_lib/salesAccounting.js';

export function salesQuoteErrorBody(error) {
  const status = error instanceof SalesHttpError ? error.status : 500;
  return {
    status,
    body: {
      error: status === 500 ? 'Failed to handle Sales quote' : error.message,
      ...(error?.code ? { code: error.code } : {}),
      ...(error?.details ? { details: error.details } : {}),
    },
  };
}

function pathParts(req) {
  const pathname = new URL(req.url || '/', 'http://internal').pathname;
  const match = pathname.match(/^\/api\/sales\/quotes\/([^?]+?)\/?$/);
  if (match) return match[1].split('/').map(decodeURIComponent);
  const path = req.query?.path;
  if (path) return Array.isArray(path) ? path : String(path).split('/').filter(Boolean);
  return req.query?.id ? [req.query.id, req.query.action].filter(Boolean) : [];
}

export function createSalesQuotesHandler(dependencies = {}) {
  const db = dependencies.db || supabase;
  const getContext = dependencies.getTenantContext || getTenantContext;
  return async function handler(req, res) {
    try {
      if (!db) throw new SalesHttpError(503, 'Database not configured');
      let [id, action] = pathParts(req);
      action = action || new URL(req.url || '/', 'http://internal').searchParams.get('action')
        || req.query?.action || req.query?.resource;
      const read = req.method === 'GET';
      const context = await getContext(req);
      const actor = await requireSalesContext(context,
        read
          ? SALES_CAPABILITIES.VIEW
          : ['create-invoice', 'link-invoice', 'refresh-invoice-status', 'historical-invoices'].includes(action)
            ? SALES_CAPABILITIES.MANAGE_ACCOUNTING
          : action === 'confirm-sale'
            ? SALES_CAPABILITIES.MANAGE_ALLOCATIONS
            : SALES_CAPABILITIES.MANAGE_QUOTES,
        dependencies);
      const can = async (capability) => {
        try {
          await requireSalesContext(context, capability, dependencies);
          return true;
        } catch (error) {
          if (error instanceof SalesHttpError && error.status === 403) return false;
          throw error;
        }
      };

      if (id && action === 'historical-invoices') {
        res.setHeader('Cache-Control', 'private, no-store');
        if (read) return res.status(200).json(await getHistoricalInvoiceStages(db, actor.tenantId, id));
        if (req.method === 'POST') return res.status(200).json(await recordHistoricalInvoice(db, actor, id, req.body));
        return res.status(405).json({ error: 'Method not allowed' });
      }
      if (read && !id && action === 'salesperson-options') {
        await requireSalesContext(context, SALES_CAPABILITIES.MANAGE_QUOTES, dependencies);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(200).json(await quoteSalespersonOptions(db, actor.tenantId, req.query?.offset, req.query?.opportunityId));
      }
      if (read && id && action === 'sender-options') {
        await requireSalesContext(context, SALES_CAPABILITIES.MANAGE_QUOTES, dependencies);
        const quote = await getQuote(db, actor.tenantId, id);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(200).json(await quoteSenderOptions(db, quote, actor));
      }
      if (read && !id) {
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(200).json({
          ...await listQuotes(db, actor.tenantId, req.query || {}),
          permissions: { canManage: await can(SALES_CAPABILITIES.MANAGE_QUOTES), canViewInvoice: true },
        });
      }
      if (id && ((req.method === 'POST' && ['archive', 'restore'].includes(action))
        || (req.method === 'DELETE' && !action))) {
        if (!Number.isInteger(req.body?.expectedVersion) || req.body.expectedVersion < 1) {
          throw new SalesHttpError(400, 'expectedVersion is required');
        }
        if (req.method === 'DELETE' && req.body?.confirmDelete !== true) {
          throw new SalesHttpError(400, 'Confirm permanent deletion before continuing');
        }
        const { data, error } = await db.rpc('set_sales_quote_archive', {
          p_tenant: actor.tenantId, p_quote: id, p_version: req.body.expectedVersion,
          p_action: req.method === 'DELETE' ? 'delete' : action,
          p_actor: actor.actorId, p_actor_type: actor.actorType,
        });
        if (error) {
          const status = ['PT409', '23503', '23514'].includes(error.code) ? 409
            : error.code === 'P0002' ? 404
            : ['PGRST202', '42883'].includes(error.code) ? 503
            : error.code === '22023' ? 400 : 500;
          throw new SalesHttpError(status, status === 503
            ? 'Proposal archive support requires the database update.' : error.message);
        }
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(200).json(data);
      }
      if (read && id && !action) {
        const quote = await getQuote(db, actor.tenantId, id);
        const [canManage, canOverridePrices, canManageAccounting] = await Promise.all([
          can(SALES_CAPABILITIES.MANAGE_QUOTES),
          can(SALES_CAPABILITIES.MANAGE_CATALOGUE_PRICES),
          can(SALES_CAPABILITIES.MANAGE_ACCOUNTING),
        ]);
        const accounting = await getSalesInvoicePresentation(db, actor.tenantId, { quoteId: id }, dependencies);
        const draft = quote.currentVersion?.status === 'draft';
        const hasActiveDeliveryLink = await hasActiveQuoteLink(db, actor.tenantId, id, quote.currentVersion?.id);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(200).json({
          ...quote,
          hasActiveDeliveryLink,
          ...(hasSalesAgreement(quote.currentVersion) ? { agreement: agreementDto(await getSalesAgreement(db, quote.currentVersion.id)) } : {}),
          permissions: {
            canView: true,
            canEdit: canManage && draft,
            canIssue: canManage && draft,
            canAmend: canManage && !draft && quote.currentVersion?.status !== 'superseded',
            canTransition: canManage,
            canOverridePrices,
            canManageAccounting,
            ...salesInvoicePermissions({
              canManageAccounting, canView: true, saleId: accounting.saleId,
              activeProvider: accounting.activeProvider, invoice: accounting.invoice,
              schedules: accounting.schedules,
            }),
          },
          saleId: accounting.saleId,
          activeProvider: accounting.activeProvider,
          invoice: accounting.invoice,
          invoices: accounting.invoices,
          schedules: accounting.schedules,
          scheduledBilling: accounting.scheduledBilling || Boolean(quote.currentVersion?.billingSchedule),
        });
      }
      if (read && action === 'history') return res.status(200).json({ items: await getQuoteHistory(db, actor.tenantId, id) });
      if (read && id && action === 'signing-requests') {
        await requireSalesContext(context, SALES_CAPABILITIES.MANAGE_QUOTES, dependencies);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(200).json(await listSigningRequests(db, await getQuote(db, actor.tenantId, id), actor));
      }
      if (read && action === 'compare') {
        const from = Number(req.query.from); const to = Number(req.query.to);
        if (!Number.isInteger(from) || !Number.isInteger(to)) throw new SalesHttpError(400, 'from and to versions are required');
        return res.status(200).json(await compareQuoteVersions(db, actor.tenantId, id, from, to));
      }
      if (read && ['pdf', 'preview-pdf', 'download'].includes(action)) {
        const quote = await getQuote(db, actor.tenantId, id);
        const requested = req.query.version ? Number(req.query.version) : quote.current_version;
        const version = quote.versions.find((item) => item.version_number === requested);
        if (!version) throw new SalesHttpError(404, 'Quote version not found');
        const { data: tenant, error } = await db.from('tenant')
          .select('name,slug,domain,logo_url,header_logo_url,primary_color,secondary_color,tagline,description,branding_config,settings,footer_config').eq('id', actor.tenantId).maybeSingle();
        if (error) throw error;
        const envelope = hasSalesAgreement(version) ? await getSalesAgreement(db, version.id) : null;
        const pdf = envelope
          ? envelope.customer ? await downloadSalesAgreement(db, envelope) : await agreementPdf(envelope, await agreementPdfContext(db, envelope))
          : hasSalesAgreement(version)
            ? await agreementPdf({ tenant_id: actor.tenantId, snapshot: { quote, version, tenant }, sender: null, customer: null, document_hash: null },
              await loadSalesQuotePdfContext(db, actor.tenantId, version, { tenant, includeLogo: true }))
            : await buildBrandedSalesQuotePdf({ quote, version, tenant, context: await loadSalesQuotePdfContext(db, actor.tenantId, version) });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${action === 'download' ? 'attachment' : 'inline'}; filename="quote-${quote.quote_number}.pdf"`);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.send(pdf);
      }
      if (read && action === 'delivery-history') {
        await getQuote(db, actor.tenantId, id);
        const { data: expiredTokens, error: expiredTokenError } = await db
          .from('sales_quote_delivery_token')
          .select('id,quote_version_id,recipient_email')
          .eq('tenant_id', actor.tenantId)
          .eq('quote_id', id)
          .not('activated_at', 'is', null)
          .is('revoked_at', null)
          .lte('expires_at', new Date().toISOString());
        if (expiredTokenError) throw expiredTokenError;
        for (const token of expiredTokens || []) {
          const { error: expiryAuditError } = await db.from('sales_quote_delivery_audit').insert({
            tenant_id: actor.tenantId,
            quote_id: id,
            quote_version_id: token.quote_version_id,
            token_id: token.id,
            event_type: 'expired',
            recipient_email: token.recipient_email,
          });
          if (expiryAuditError && expiryAuditError.code !== '23505') throw expiryAuditError;
        }
        const { data, error } = await db.from('sales_quote_delivery_audit').select('*')
          .eq('tenant_id', actor.tenantId).eq('quote_id', id).order('created_at', { ascending: false });
        if (error) throw error;
        return res.status(200).json({ items: (data || []).map((item) => ({
          eventType: item.event_type, recipientEmail: item.recipient_email, actorId: item.actor_id,
          senderDomain: item.sender_domain, providerMessageId: item.provider_message_id,
          errorMessage: item.error_message, createdAt: item.created_at,
        })) });
      }
      if (req.method === 'POST' && action === 'preview') {
        const body = normaliseQuoteInput(req.body || {});
        const validation = validateQuoteDraft(body, { existing: Boolean(id) });
        if (!validation.ok) return res.status(400).json({ error: 'Invalid quote preview', details: validation.errors });
        const { previousLines, previousSalesperson, previousBillingSchedule, previousLegalHtml } = await loadQuoteDraftState(db, actor.tenantId, id);
        try { return res.status(200).json({ quote: await prepareQuoteDraft(db, actor.tenantId, actor, body, false, previousLines, previousSalesperson, previousBillingSchedule, previousLegalHtml), permissions: { canOverridePrices: false } }); }
        catch (error) {
          if (!(error instanceof SalesHttpError) || error.status !== 403) throw error;
          await requireSalesContext(context, SALES_CAPABILITIES.MANAGE_CATALOGUE_PRICES, dependencies);
          return res.status(200).json({ quote: await prepareQuoteDraft(db, actor.tenantId, actor, body, true, previousLines, previousSalesperson, previousBillingSchedule, previousLegalHtml), permissions: { canOverridePrices: true } });
        }
      }
      if ((req.method === 'POST' && !id) || (req.method === 'PATCH' && id && !action)) {
        const body = normaliseQuoteInput(req.body || {});
        const validation = validateQuoteDraft(body, { existing: Boolean(id) });
        if (!validation.ok) return res.status(400).json({ error: 'Invalid quote draft', details: validation.errors });
        let allowOverride = false;
        const { previousLines, previousSalesperson, previousBillingSchedule } = await loadQuoteDraftState(db, actor.tenantId, id);
        try { await prepareQuoteDraft(db, actor.tenantId, actor, body, false, previousLines, previousSalesperson, previousBillingSchedule); } catch (error) {
          if (!(error instanceof SalesHttpError) || error.status !== 403) throw error;
          await requireSalesContext(context, SALES_CAPABILITIES.MANAGE_CATALOGUE_PRICES, dependencies);
          allowOverride = true;
        }
        const result = await saveQuoteDraft(db, actor.tenantId, actor, id,
          body.expectedVersion, body, allowOverride);
        return res.status(id ? 200 : 201).json(result);
      }
       if (req.method === 'POST' && id && ['exhibition-cancel','exhibition-reopen'].includes(action)) {
         if (!Number.isInteger(req.body?.expectedVersion)) throw new SalesHttpError(400, 'expectedVersion is required');
         const result = await db.rpc('sales_exhibition_terminal', { p_tenant: actor.tenantId, p_quote: id,
           p_version: req.body.expectedVersion, p_action: action === 'exhibition-cancel' ? 'cancel' : 'reopen', p_actor: actor.actorId });
         exhibitionError(result.error);
         return res.status(200).json(result.data);
       }
       if (req.method === 'POST' && id && action === 'issue') {
        if (!Number.isInteger(req.body?.expectedVersion) || req.body.expectedVersion < 1) throw new SalesHttpError(400, 'expectedVersion is required');
        return res.status(200).json(await issueQuote(db, actor.tenantId, actor, id, req.body.expectedVersion));
      }
      if (req.method === 'POST' && id && action === 'finalize-agreement') {
        const quote = await getQuote(db, actor.tenantId, id);
        const requested = req.body?.version ? Number(req.body.version) : quote.current_version;
        const version = quote.versions.find(item => item.version_number === requested);
        if (!version) throw new SalesHttpError(404, 'Quote version not found');
        const envelope = await finalizeAndNotifySalesAgreement(db, await getSalesAgreement(db, version.id), dependencies);
        return res.status(envelope.finalization_status === 'complete' ? 200 : 503).json({ agreement: agreementDto(envelope) });
      }
      if (req.method === 'POST' && id && action === 'amend') {
        if (!Number.isInteger(req.body?.expectedVersion) || req.body.expectedVersion < 1) throw new SalesHttpError(400, 'expectedVersion is required');
        return res.status(201).json(await amendQuote(db, actor.tenantId, actor, id, req.body.expectedVersion));
      }
      if (req.method === 'POST' && id && action === 'confirm-sale') {
        if (!Number.isInteger(req.body?.expectedVersion) || req.body.expectedVersion < 1) {
          throw new SalesHttpError(400, 'expectedVersion is required');
        }
        if (typeof req.body?.idempotencyKey !== 'string' || !req.body.idempotencyKey.trim()) {
          throw new SalesHttpError(400, 'idempotencyKey is required');
        }
        return res.status(201).json(await confirmQuoteSale(db, actor.tenantId, actor, id, req.body));
      }
      if (req.method === 'POST' && id && ['create-invoice', 'link-invoice', 'refresh-invoice-status'].includes(action)) {
        const { data: sale, error } = await db.from('sales_commercial_sale').select('id')
          .eq('tenant_id', actor.tenantId).eq('quote_id', id).maybeSingle();
        if (error) throw error;
        if (!sale) throw new SalesHttpError(409, 'Quote has not been confirmed as a commercial sale');
        if (action === 'create-invoice') {
          const validation = validateSalesInvoiceCommand(req.body || {});
          if (!validation.ok) return res.status(400).json({ error: 'Invalid sales invoice request', details: validation.errors });
          const result = await createSalesInvoice(db, actor.tenantId, actor, sale.id, req.body || {}, dependencies);
          return res.status(result.existing ? 200 : 201).json(result);
        }
        if (action === 'link-invoice') {
          const validation = validateSalesManualInvoiceLinkCommand(req.body || {});
          if (!validation.ok) return res.status(400).json({ error: 'Invalid manual invoice link request', details: validation.errors });
          const result = await linkSalesInvoice(db, actor.tenantId, actor, sale.id, req.body || {}, dependencies);
          return res.status(result.existing ? 200 : 201).json(result);
        }
        // Refresh only the currently selected provider link. Historical links
        // remain refreshable through the accounting endpoint with their own
        // provider name and are never redirected to a newly active provider.
        const accounting = await getSalesInvoicePresentation(db, actor.tenantId, { saleId: sale.id }, dependencies);
        if (!accounting.invoice) throw new SalesHttpError(404, 'Sales invoice linkage not found for the active provider');
        return res.status(200).json(await refreshSalesInvoiceStatus(
          db, actor.tenantId, sale.id, accounting.invoice.provider, dependencies,
        ));
      }
      if (req.method === 'POST' && id && ['send', 'preview-email', 'request-signature'].includes(action)) {
        const recipient = String(req.body?.recipient || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) throw new SalesHttpError(400, 'A valid recipient is required');
        const quote = await getQuote(db, actor.tenantId, id);
        const requested = req.body?.version ? Number(req.body.version) : quote.current_version;
        const version = quote.versions.find((item) => item.version_number === requested);
        if (!version) throw new SalesHttpError(404, 'Quote version not found');
        const sender = await resolveQuoteSender(db, quote, actor, req.body?.senderKey, dependencies);
        const emailInput = {
          quote, version, recipient, sender, personalMessage: req.body?.personalMessage,
          attachPdf: req.body?.attachPdf !== false, expiresInDays: Number(req.body?.expiresInDays ?? (action === 'request-signature' ? 30 : undefined)),
        };
        validateQuoteEmail(emailInput);
        let tenant = null;
        if (action === 'send' || hasSalesAgreement(version)) {
          const tenantResult = await db.from('tenant')
            .select('name,slug,domain,logo_url,header_logo_url,primary_color,secondary_color,tagline,description,branding_config,settings,footer_config').eq('id', actor.tenantId).maybeSingle();
          if (tenantResult.error) throw tenantResult.error;
          tenant = tenantResult.data;
        }
        if (action === 'request-signature') {
          return res.status(201).json(await requestSalesAgreementSignature(db, {
            quote, version, tenant, actor, sender, body: req.body || {},
          }, dependencies));
        }
        await validateSigningRequest(db, req.body?.signingRequestId, quote, version, actor);
        const envelope = await prepareSalesAgreement(db, {
          quote, version, tenant, actor, sender, body: req.body || {}, persist: action === 'send',
          requestMetadata: {
            ip: String(req.headers?.['x-vercel-forwarded-for'] || req.headers?.['x-real-ip'] || req.socket?.remoteAddress || '').split(',')[0].trim().slice(0, 100),
            userAgent: String(req.headers?.['user-agent'] || '').slice(0, 500),
          },
        });
        if (action === 'preview-email') {
          res.setHeader('Cache-Control', 'no-store');
          return res.status(200).json(await previewQuoteEmail(emailInput, dependencies));
        }
        const pdf = req.body?.attachPdf === false ? null : envelope
          ? await agreementPdf(envelope, await agreementPdfContext(db, envelope))
          : await buildBrandedSalesQuotePdf({ quote, version, tenant, context: await loadSalesQuotePdfContext(db, actor.tenantId, version) });
        const expiresInDays = Number(req.body?.expiresInDays);
        return res.status(200).json(await sendQuote(db, {
          quote, version, tenant, actor, recipient, sender,
          personalMessage: emailInput.personalMessage,
          attachPdf: req.body?.attachPdf !== false, pdf, expiresInDays,
          baseUrl: (dependencies.canonicalQuoteBaseUrl || canonicalQuoteBaseUrl)(tenant),
          sendEmail: dependencies.sendEmail,
        }));
      }
      if (req.method === 'POST' && id && action === 'revoke') {
        const quote = await getQuote(db, actor.tenantId, id);
        if (req.body?.version != null && Number(req.body.version) !== Number(quote.current_version)) {
          throw new SalesHttpError(409, 'The proposal version has changed. Refresh before revoking its link.');
        }
        if (!quote.currentVersion?.id) throw new SalesHttpError(404, 'Active delivery token not found');
        let query = scopeActiveQuoteLinks(db.from('sales_quote_delivery_token').update({
          revoked_at: new Date().toISOString(), revoked_by: actor.actorId,
        }), actor.tenantId, id, quote.currentVersion.id);
        if (req.body?.tokenId) query = query.eq('id', req.body.tokenId);
        const { data, error } = await query.select('*');
        if (error) throw error;
        if (!data?.length) throw new SalesHttpError(404, 'Active delivery token not found');
        const audits = data.map((token) => ({
          tenant_id: actor.tenantId, quote_id: id, quote_version_id: token.quote_version_id,
          token_id: token.id, event_type: 'revoked', actor_id: actor.actorId,
          recipient_email: token.recipient_email,
        }));
        const { error: auditError } = await db.from('sales_quote_delivery_audit').insert(audits);
        if (auditError) throw auditError;
        return res.status(200).json({ revoked: data.length });
      }
      if (req.method === 'POST' && id && ['status', 'transition'].includes(action)) {
        const validation = validateQuoteTransition(req.body);
        if (!validation.ok) return res.status(400).json({ error: 'Invalid quote transition', details: validation.errors });
        return res.status(200).json(await transitionQuote(db, actor.tenantId, actor, id,
          req.body.expectedVersion, req.body.status, req.body.note));
      }
      res.setHeader('Allow', 'GET, POST, PATCH');
      return res.status(405).json({ error: 'Method not allowed' });
    } catch (error) {
      const response = salesQuoteErrorBody(error);
      return res.status(response.status).json(response.body);
    }
  };
}

const packageHandler = createSalesQuotesHandler();

export default packageGated(packageHandler);
