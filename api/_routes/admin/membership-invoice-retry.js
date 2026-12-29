// Task #1112 — Admin endpoint to retry accounting-invoice creation for a
// membership history row whose original invoice mint failed (and was
// flagged with `accounting_sync_status='failed'`). Requires tenant admin
// RBAC.
//
// On success: writes invoice id/number onto the row via
// buildInvoiceColumnUpdate, clears accounting_sync_status/error, and
// kicks reconcileMembershipInvoicePayment so payment_status flips to
// 'paid' immediately if the invoice was minted as paid.

import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../../_lib/tenantContext.js';
import { supabase } from '../../_lib/database.js';
import formInvoiceSettlementHandler from './form-invoice-settlement.js';
import { getAccountingProvider, buildInvoiceColumnUpdate } from '../../_lib/accountingProvider.js';
import { reconcileMembershipInvoicePayment } from '../../_lib/membershipPaymentReconciliation.js';
import { resolveMembershipNominalCode } from '../../_lib/membershipNominalCode.js';
import { simulateMembershipForOrg, simulateMembershipForMember } from '../../_lib/membershipSimulation.js';
import {
  resolveStripeAgreementInvoiceAddress,
  shouldSuppressAnnualInvoice,
  isStripePaymentIntentId,
} from '../../_lib/membershipInstalmentInvoicing.js';
import { retrieveTenantPaymentIntent } from '../../_lib/stripeCredentials.js';
import { recoverPaymentIntentInvoiceAddress } from '../../_lib/stripeInvoiceAddress.js';
import { accountingQueueEnabled, resumeAccountingSource } from '../../_lib/accountingQueueIntegration.js';

const ORG_TABLE = 'organisation_membership_history';
const MEMBER_TABLE = 'member_membership_history';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });

  const tenantContext = await getTenantContext(req);
  if (!tenantContext?.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });
  if (!(await hasAdminAccess(tenantContext))) return res.status(403).json({ error: 'Admin access required' });

  const { recordId, table } = req.body || {};
  if (!recordId) return res.status(400).json({ error: 'recordId is required' });
  if (table !== ORG_TABLE && table !== MEMBER_TABLE) {
    return res.status(400).json({ error: 'Invalid table' });
  }

  const appTenantId = tenantContext.tenantId;
  if (!appTenantId) return res.status(400).json({ error: 'Workspace context required' });

  const { data: row, error: rowErr } = await supabase
    .from(table)
    .select('*')
    .eq('id', recordId)
    .maybeSingle();

  if (rowErr) {
    console.error('[admin/membership-invoice-retry] lookup failed:', rowErr);
    return res.status(500).json({ error: 'Failed to load record' });
  }
  if (!row) return res.status(404).json({ error: 'Record not found' });
  if (row.tenant_id !== appTenantId) return res.status(403).json({ error: 'Cross-workspace access denied' });
  if (table === 'member_membership_history' && row.payment_status === 'unverified') {
    return res.status(409).json({ code: 'MEMBERSHIP_PAYMENT_UNVERIFIED',
      error: 'Payment unverified. Financial evidence must be reviewed before creating or retrying an invoice.' });
  }
  if (table === ORG_TABLE && (row.status === 'replaced' || row.replaces_record_id)) {
    return res.status(409).json({ code: 'MEMBERSHIP_REPLACEMENT_OWNED',
      error: 'This year is part of a membership replacement. Use the replacement retry in Membership Fee History.' });
  }
  // An accepted operation owns its original economics even if today's
  // configuration, payment status or selected provider has changed.
  {
    try {
      const queued = await resumeAccountingSource({ db: supabase, tenantId: appTenantId,
        sourceType: table, sourceId: recordId, allowMissingQueue: !accountingQueueEnabled() });
      if (queued) return res.status(queued.accounting_pending ? 202 : 200).json({
        ok: true, ...queued, recovery: 'accounting_request_queue',
      });
    } catch {
      return res.status(503).json({ ok: false,
        error: 'Accounting queue ownership could not be verified. No replacement invoice was created.' });
    }
  }
  if (row.stripe_payment_intent_id && !isStripePaymentIntentId(row.stripe_payment_intent_id)) {
    return res.status(409).json({
      error: 'This retry has a Stripe invoice/reference rather than a verified PaymentIntent. No accounting invoice was created; recover it through the monthly Stripe reconciliation flow.',
      retryable: true,
      recovery: 'stripe_monthly_reconciliation',
    });
  }

  // One-off Stripe memberships created by a paid form must be repaired from
  // their immutable form quote/payment evidence. The generic path below
  // re-simulates current pricing and rebuilds contact/address details, so it
  // must never handle these rows.
  let formSubmission = null;
  if (table === MEMBER_TABLE && row.membership_payment_quote_id && row.payment_status === 'paid'
    && !row.accounting_invoice_id && !row.xero_invoice_id) {
    try {
      const verified = await retrieveTenantPaymentIntent(appTenantId, 'membership', row.stripe_payment_intent_id);
      const { enqueueQuoteAccounting } = await import('../../_lib/quoteMembershipAccounting.js');
      const { processAccountingRequest } = await import('../../_lib/accountingRequestQueue.js');
      const { formatAccountingQueueError } = await import('../../_lib/stripePayoutDiagnosis.js');
      let queued = await enqueueQuoteAccounting({ db: supabase, history: row, ...verified });

      // If an earlier attempt paused in 'review' before any provider write
      // (e.g., Xero contact email mismatch), release it to 'pending' when the
      // admin explicitly retries so we can immediately re-attempt preparation.
      if (queued.state === 'review') {
        try {
          const { data: released, error: relErr } = await supabase.rpc('accounting_request_release_review', {
            p_id: queued.id,
            p_tenant_id: appTenantId,
          });
          if (!relErr && released?.id) {
            queued = released;
          }
        } catch {
          // RPC not installed yet or not eligible (e.g., already past preparation);
          // fall through and report the review hold honestly.
        }
      }

      if (queued.state !== 'complete' && queued.state !== 'review') {
        try {
          const processed = await processAccountingRequest({ db: supabase, requestId: queued.id });
          if (processed?.id) queued = processed;
        } catch {
          // Leave queued in pending/retry for the background worker.
        }
      }

      if (queued.state === 'complete') {
        return res.status(200).json({
          ok: true,
          accounting_pending: false,
          accounting_state: 'complete',
          accounting_request_id: queued.id,
          accounting_invoice_id: queued.invoice_result?.id || null,
          invoiceNumber: queued.invoice_result?.invoiceNumber || queued.invoice_result?.invoice_number || null,
          recovery: 'saved_membership_quote',
        });
      }

      if (queued.state === 'review') {
        return res.status(409).json({
          ok: false,
          code: 'ACCOUNTING_REVIEW_REQUIRED',
          accounting_state: 'review',
          accounting_request_id: queued.id,
          last_error: queued.last_error || null,
          error: formatAccountingQueueError(queued.last_error)
            || 'Invoice recovery is paused for manual review and could not be queued automatically.',
        });
      }

      return res.status(202).json({
        ok: true,
        accounting_pending: true,
        accounting_state: queued.state || 'pending',
        accounting_request_id: queued.id,
        recovery: 'saved_membership_quote',
        message: 'Invoice recovery queued. No additional payment will be collected.',
      });
    } catch {
      return res.status(503).json({ error: 'Saved membership accounting evidence could not be queued. No replacement invoice was created.' });
    }
  }
  if (row.stripe_payment_intent_id) {
    const { data, error: formLookupError } = await supabase
      .from('form_submission')
      .select('id,payment_meta')
      .eq('tenant_id', appTenantId)
      .eq('payment_provider', 'stripe')
      .eq('payment_status', 'paid')
      .eq('payment_reference', row.stripe_payment_intent_id)
      .filter('payment_meta->membership_result->>history_id', 'eq', recordId)
      .maybeSingle();
    if (formLookupError) {
      console.error('[admin/membership-invoice-retry] form origin lookup failed:', formLookupError);
      return res.status(503).json({
        error: 'Could not verify whether this Stripe membership originated from a paid form. No invoice was created; please retry.',
        retryable: true,
      });
    }
    formSubmission = data;
  }

  if (formSubmission) {
    if (tenantContext.roleId
        && !(await hasFeatureAccess(tenantContext.roleId, 'commerce.monthly-finance-report'))) {
      return res.status(403).json({ error: 'Accounting recovery requires finance permission' });
    }
    if (row.accounting_invoice_id || row.xero_invoice_id) {
      req.body = {
        ...(req.body || {}),
        recordId,
        table,
        submissionId: formSubmission.id,
      };
      return formInvoiceSettlementHandler(req, res);
    }
    return res.status(409).json({
      error: 'This paid Stripe membership originated from a form and has no linked accounting invoice. Generic invoice retry is disabled because it would recalculate the original form purchase. Resume paid-form membership finalization instead.',
      retryable: true,
      recovery: 'form_membership_finalize',
      submissionId: formSubmission.id,
    });
  }

  // If the row already has an invoice id, the retry is a no-op — direct
  // the caller to the regular "Check now" reconcile endpoint instead.
  if (row.accounting_invoice_id || row.xero_invoice_id) {
    return res.status(409).json({
      error: 'Record already has an accounting invoice; use the reconcile endpoint to refresh payment status.',
      invoiceId: row.accounting_invoice_id || row.xero_invoice_id,
    });
  }

  // Task #3633: rows on a per-instalment monthly plan are invoiced one small
  // invoice per collection — an annual invoice must never be raised for them.
  try {
    if (await shouldSuppressAnnualInvoice(row)) {
      return res.status(409).json({
        error: 'This membership is on a per-instalment monthly plan — each collection gets its own invoice, so no annual invoice should be created.',
      });
    }
  } catch (suppressErr) {
    // FAIL CLOSED: never raise an annual invoice when the mode is unknowable.
    console.error('[membership-invoice-retry] suppression check failed:', suppressErr.message);
    return res.status(503).json({
      error: `Could not verify this membership's invoicing mode — annual invoice not created. Please retry. (${suppressErr.message})`,
    });
  }

  const isOrg = table === ORG_TABLE;
  let contactName = 'Organisation';
  let invoicingAddress = null;
  let invoicingEmail = null;

  try {
    if (isOrg) {
      const { data: org } = await supabase
        .from('organization')
        .select('name, invoicing_address, invoicing_email')
        .eq('id', row.organization_id)
        .single();
      contactName = org?.name || 'Organisation';
      invoicingAddress = org?.invoicing_address || null;
      invoicingEmail = org?.invoicing_email || null;
    } else {
      const { data: m } = await supabase
        .from('member')
        .select('first_name, last_name, email')
        .eq('id', row.member_id)
        .single();
      contactName = [m?.first_name, m?.last_name].filter(Boolean).join(' ') || 'Member';
      invoicingEmail = m?.email || null;
    }
  } catch (e) {
    console.warn('[admin/membership-invoice-retry] could not load contact info:', e.message);
  }
  if (row.billing_agreement_id) {
    try {
      const agreementAddress = await resolveStripeAgreementInvoiceAddress(row, { db: supabase });
      if (agreementAddress) invoicingAddress = agreementAddress;
    } catch (addressErr) {
      await supabase.from(table).update({
        accounting_sync_status: 'failed',
        accounting_sync_error: `Stripe billing address unavailable: ${String(addressErr.message || addressErr).slice(0, 900)}`,
      }).eq('id', row.id).eq('tenant_id', appTenantId);
      return res.status(503).json({
        error: 'Stripe billing address details are unavailable. No accounting invoice was created; this can be retried.',
        retryable: true,
      });
    }
  }
  if (row.stripe_payment_intent_id) {
    try {
      const found = await retrieveTenantPaymentIntent(
        appTenantId,
        'membership',
        row.stripe_payment_intent_id,
      );
      if (!found?.paymentIntent || found.paymentIntent.status !== 'succeeded') {
        throw new Error('the succeeded Stripe PaymentIntent could not be verified');
      }
      invoicingAddress = await recoverPaymentIntentInvoiceAddress({
        stripe: found.stripe,
        paymentIntent: found.paymentIntent,
      });
    } catch (addressErr) {
      await supabase.from(table).update({
        accounting_sync_status: 'failed',
        accounting_sync_error: `Stripe billing address unavailable: ${String(addressErr.message || addressErr).slice(0, 900)}`,
      }).eq('id', row.id).eq('tenant_id', appTenantId);
      return res.status(503).json({
        error: 'Stripe billing address details are unavailable. No accounting invoice was created; this can be retried.',
        retryable: true,
      });
    }
  }

  const reference = row.purchase_order_number
    ? `Membership ${row.membership_year} - PO: ${row.purchase_order_number}`
    : `Membership ${row.membership_year}`;

  // The history row doesn't store the matched tier's nominal code, so run a
  // best-effort simulation against the CURRENT config to recover a per-tier
  // override. If the sim fails (e.g. config changed since the row was made)
  // fall back to the global membership_nominal_ledger setting via the
  // resolver, which is the pre-override behaviour.
  let retryNominalCode = null;
  try {
    const simResult = isOrg
      ? await simulateMembershipForOrg(appTenantId, row.organization_id, { targetYear: row.membership_year })
      : await simulateMembershipForMember(appTenantId, row.member_id, { targetYear: row.membership_year });
    retryNominalCode = await resolveMembershipNominalCode(supabase, appTenantId, simResult?.success ? simResult : null);
  } catch (e) {
    console.warn('[admin/membership-invoice-retry] nominal code resolution failed (using provider default):', e.message);
  }

  try {
    const provider = await getAccountingProvider(appTenantId);
    let proposalAddons = null;
    if (isOrg && row.proposal_membership) {
      const { loadAddonLines, computeAddonTotals, buildExtraLineItems } = await import('../../_lib/membershipAddons.js');
      const lines = await loadAddonLines(appTenantId, row.organization_id, row.membership_year);
      const total = computeAddonTotals(lines);
      if (Math.round(total.total * 100) !== Math.round(Number(row.total_with_vat ?? row.final_cost) * 100)) {
        return res.status(409).json({ error: 'Approved add-ons changed since proposal coverage was applied. Review the original membership amount before invoicing.' });
      }
      if (total.total === 0) return res.status(409).json({ error: 'The proposal covers this membership; no membership invoice is required.' });
      proposalAddons = buildExtraLineItems(lines);
    }
    const invoice = await provider.createMembershipInvoice({
      ...(row.proposal_membership ? { accountingSource: { sourceType: table, sourceId: row.id } } : {}),
      appTenantId,
      organizationId: isOrg ? row.organization_id : undefined,
      organizationName: contactName,
      invoicingEmail,
      invoicingAddress: invoicingAddress || undefined,
      membershipYear: row.membership_year,
      tierLabel: row.tier_label,
      finalCost: row.proposal_membership ? 0 : parseFloat(row.final_cost),
      ...(proposalAddons ? { extraLineItems: proposalAddons } : {}),
      currency: row.currency || 'GBP',
      reference,
      // The row doesn't store the band's VAT shape, so fall back to the
      // provider's per-Item default (resolveMembershipItemId →
      // SalesTaxCodeRef on Items / Xero default account code).
      vatRate: null,
      nominalCode: retryNominalCode,
      xeroProjectCode: row.xero_project_code || null,
      markAsPaid: !!row.stripe_payment_intent_id,
      stripePaymentIntentId: row.stripe_payment_intent_id || null,
      invoiceDescription: null,
    });

    if (!invoice) throw new Error('Provider returned no invoice payload');

    const update = {
      ...buildInvoiceColumnUpdate({
        invoice_id: invoice.invoice_id,
        invoice_number: invoice.invoice_number,
        provider: provider.name,
      }),
      accounting_sync_status: null,
      accounting_sync_error: null,
    };

    const { error: updErr } = await supabase
      .from(table)
      .update(update)
      .eq('id', recordId);

    if (updErr) {
      console.error('[admin/membership-invoice-retry] failed to persist invoice cols:', updErr);
      return res.status(500).json({
        ok: false,
        error: `Invoice ${invoice.invoice_number} was created at the accounting provider but the membership row could not be updated: ${updErr.message}. Manual reconciliation required.`,
        invoice_number: invoice.invoice_number,
        invoice_id: invoice.invoice_id,
      });
    }

    // Best-effort: if the invoice was marked-as-paid at the provider,
    // flip the row's payment_status immediately.
    try {
      // Task #3253 — pass the request-derived base URL so the
      // membership-paid workflow can mint {{set_password_url}} links.
      const reconcileBaseUrl = req.headers.host
        ? `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}`
        : '';
      await reconcileMembershipInvoicePayment({ table, recordId, baseUrl: reconcileBaseUrl });
    } catch (recErr) {
      console.warn('[admin/membership-invoice-retry] inline reconcile failed (non-fatal):', recErr.message);
    }

    return res.status(200).json({
      ok: true,
      invoice_number: invoice.invoice_number,
      invoice_id: invoice.invoice_id,
    });
  } catch (err) {
    console.error('[admin/membership-invoice-retry] provider createMembershipInvoice failed:', err);
    // Persist the latest error so the badge still reflects reality.
    try {
      await supabase
        .from(table)
        .update({
          accounting_sync_status: 'failed',
          accounting_sync_error: String(err.message || err).slice(0, 1000),
        })
        .eq('id', recordId);
    } catch {}
    return res.status(500).json({ ok: false, error: err.message || 'Invoice creation failed' });
  }
}
