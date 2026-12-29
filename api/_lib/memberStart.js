import { START_CAPABILITIES, normalizeStart, buildStartQuote, startFingerprint, startError } from './memberStartQuote.js';
import { getAccountingProvider } from './accountingProvider.js';
import { accountingMembershipQueueEnabled, queueMembershipInvoice, resolveAccountingQueueBinding } from './accountingQueueIntegration.js';
import { resolveInvoiceAddress } from './invoiceAddressResolver.js';
import { resolveMembershipNominalCode } from './membershipNominalCode.js';
import { fireNewZeroDueMembershipPaidWorkflow } from './zeroDueMembership.js';
import { resolveMemberDateTerm } from './memberDateTermPolicy.js';
import { startPaymentOptions, startQuoteSimulation, SELF_SERVICE_START_MODES } from './memberStartPayment.js';
import { getStripeCredentials } from './stripeCredentials.js';
import { getGocardlessCredentials } from './gocardlessCredentials.js';
import { memberStartInvoiceParties, resolveMemberStartBilling } from './memberStartBilling.js';
import { pendingFunnelMembership } from './funnelMembershipEntitlements.js';
import { funnelMembershipEnabled } from './funnelMembershipRollout.js';

function checked(result) {
  if (result.error) {
    const { code } = result.error;
    if (['42P01', 'PGRST202', 'PGRST205', '42883'].includes(code)) throw startError('The reviewed member-start database migration is required.', 503, 'migration_required');
    if (['40001', '23505', '23P01', 'P0001', 'PT409'].includes(code)) throw startError(result.error.message, 409, 'start_conflict');
    throw startError('Membership start data could not be read or persisted.', 500, 'database_error');
  }
  return result.data;
}
export async function loadStartVatSetting(db, tenantId) {
  // The sync writer scopes this legacy key by its tenant UUID suffix, not
  // tenant_id. Keep exact-key uniqueness and reject contradictory ownership.
  const setting = checked(await db.from('system_settings').select('*')
    .eq('setting_key', `xero_vat_rates_${tenantId}`).maybeSingle());
  if (setting?.tenant_id != null && setting.tenant_id !== tenantId) {
    throw startError('The saved tax rates do not belong to this organisation. Please ask an administrator to review the accounting settings.');
  }
  return setting;
}
export function createMemberStartService({
  db, now = () => new Date(), getProvider = getAccountingProvider,
  queueEnabled = () => accountingMembershipQueueEnabled('member_membership_history'),
  invoice = queueMembershipInvoice, fireFree = fireNewZeroDueMembershipPaidWorkflow,
  address = resolveInvoiceAddress, nominal = resolveMembershipNominalCode, invoiceParties = memberStartInvoiceParties,
  stripeCredentials = getStripeCredentials, ddCredentials = getGocardlessCredentials,
  accountingBinding = resolveAccountingQueueBinding, funnelMemberships = funnelMembershipEnabled,
} = {}) {
  const today = () => now().toISOString().slice(0, 10);
  const one = async (table, tenantId, id) => checked(await db.from(table).select('*').eq('tenant_id', tenantId).eq('id', id).maybeSingle());
  async function rows(table, tenantId, column, value) {
    const output = [];
    for (let offset = 0; ; offset += 500) {
      const page = checked(await db.from(table).select('*').eq('tenant_id', tenantId).eq(column, value).order('id').range(offset, offset + 499));
      output.push(...page);
      if (page.length < 500) return output;
    }
  }
  async function state(tenantId, memberId) {
    return checked(await db.rpc('member_start_state', { p_tenant_id: tenantId, p_member_id: memberId }));
  }
  async function availability(tenantId) {
    const read = async (fn, reason) => { try { return { value: await fn() }; } catch { return { value: null, reason }; } };
    const [stripe, dd, provider, authority] = await Promise.all([
      read(() => stripeCredentials(tenantId, 'membership'), 'Stripe membership availability could not be verified; retry or review the integration.'),
      read(() => ddCredentials(tenantId), 'Direct Debit availability could not be verified; retry or review the integration.'),
      read(async () => {
        if (!queueEnabled()) return null;
        const provider = await getProvider(tenantId);
        if (['xero', 'quickbooks'].includes(provider?.name)) {
          await accountingBinding({ db, tenantId, provider: provider.name });
        }
        return provider;
      }, 'Accounting connection and company selection could not be verified. Review the accounting integration.'),
      read(async () => {
        const result = await db.rpc('member_start_payment_capabilities');
        if (result.error) throw result.error;
        return result.data;
      }, 'The reviewed member-start payment authority migration is required before provider payment links can be created.'),
    ]);
    const ready = authority.value?.version >= 1;
    const migrationReason = ready ? null : authority.reason || 'The reviewed member-start payment authority migration is required.';
    return { stripe: ready && !!(stripe.value?.is_enabled && stripe.value?.secret_key && stripe.value?.publishable_key),
      directDebit: ready && !!dd.value?.accessToken, invoice: queueEnabled() && ['xero', 'quickbooks'].includes(provider.value?.name),
      stripeUnavailableReason: migrationReason || stripe.reason, directDebitUnavailableReason: migrationReason || dd.reason,
      invoiceUnavailableReason: !queueEnabled() ? 'The durable membership accounting queue is not enabled.'
        : provider.reason || (!['xero', 'quickbooks'].includes(provider.value?.name) ? 'A connected Xero or QuickBooks accounting provider is required.' : null),
      noCharge: authority.value?.noCharge === true,
      memberChoice: authority.value?.memberChoice === true,
      paymentAuthorityVersion: ready ? authority.value.version : null };
  }
  async function paymentLink(saved) {
    if (![...SELF_SERVICE_START_MODES, 'member_choice'].includes(saved.request.paymentMode)) return null;
    const token = checked(await db.from('membership_fee_token').select('token,status,expires_at,cost_breakdown')
      .eq('tenant_id', saved.tenant_id).eq('history_record_id', saved.record_id).maybeSingle());
    if (!token?.token) throw startError('Saved member payment link is missing; reconciliation is required.', 409, 'payment_link_missing');
    return { url: `/membership-fees/${encodeURIComponent(token.token)}`, status: token.status,
      paymentMode: token.cost_breakdown?.memberStart?.quote?.paymentMode || saved.request.paymentMode,
      expired: token.expires_at ? Date.parse(token.expires_at) <= now().getTime() : false };
  }
  async function describe(saved) {
    const record = await one('member_membership_history', saved.tenant_id, saved.record_id);
    const payment = await paymentLink(saved);
    const paymentUrl = payment?.url || null;
    let status = record?.payment_status === 'paid' ? 'completed'
      : paymentUrl ? record?.billing_agreement_id || record?.stripe_payment_intent_id ? 'pending_payment' : 'awaiting_member_authorization' : 'pending_invoice';
    let accounting = null;
    if (saved.request.paymentMode === 'invoice') {
      accounting = checked(await db.from('accounting_request_queue').select('id,state,last_error')
        .eq('tenant_id', saved.tenant_id).eq('source_type', 'member_membership_history')
        .eq('source_id', saved.record_id).eq('operation', 'invoice').maybeSingle());
      if (record?.payment_status !== 'paid') status = (record?.accounting_invoice_id || record?.xero_invoice_id) ? 'pending_payment'
        : accounting?.state === 'review' ? 'reconciliation_required' : accounting ? 'accounting_pending' : 'pending_invoice';
    }
    if (payment && record?.payment_status !== 'paid' && record?.payment_status !== 'partial'
        && (payment.expired || ['expired', 'cancelled'].includes(payment.status))) status = 'reconciliation_required';
    return { id: saved.id, record_id: saved.record_id, created_at: saved.created_at, quote: saved.quote,
      reason: saved.request.reason, status, payment_status: record?.payment_status || null,
      paymentMode: payment?.paymentMode || saved.request.paymentMode, paymentUrl,
      paymentLinkExpired: !!payment?.expired,
      accounting_request_id: accounting?.id || null,
      recoveryRequired: accounting?.state === 'review' || status === 'reconciliation_required'
        || status === 'pending_invoice',
      canResume: accounting?.state === 'review' || status === 'reconciliation_required'
        || status === 'pending_invoice',
      accounting_pending: !!accounting && accounting.state !== 'complete', reconciliation_required: status === 'reconciliation_required' };
  }
  async function list(tenantId, memberId) {
    const s = await state(tenantId, memberId);
    if (!s.member) throw startError('Member not found in workspace.', 404, 'member_not_found');
    const configs = await rows('membership_tier_config', tenantId, 'structure_scope_type', 'member');
    const bands = [];
    for (const config of configs) bands.push(...await rows('membership_tier_band', tenantId, 'config_id', config.id));
    const requests = await rows('member_membership_start', tenantId, 'member_id', memberId);
    const available = await availability(tenantId);
    const options = (config, band) => {
      const paymentOptions = startPaymentOptions(config, band, available);
      return { paymentOptions, paymentModes: paymentOptions.filter(p => p.available).map(p => p.mode) };
    };
    return { invoiceParties: await invoiceParties(db, tenantId, memberId),
      member: { id: s.member.id, first_name: s.member.first_name, last_name: s.member.last_name, email: s.member.email },
      structures: configs.filter(c => c.is_active).map(c => {
        const selectedBands = bands.filter(b => b.config_id === c.id).map(b => ({ ...b, ...options(c, b) }));
        const structureOptions = options(c);
        if (c.pricing_model === 'tiered' && selectedBands.length) {
          structureOptions.paymentOptions = structureOptions.paymentOptions.map(option => {
            const eligible = selectedBands.some(b => b.paymentModes.includes(option.mode));
            return { ...option, available: eligible, reason: eligible ? null : selectedBands[0].paymentOptions.find(p => p.mode === option.mode)?.reason || option.reason };
          });
          structureOptions.paymentModes = structureOptions.paymentOptions.filter(p => p.available).map(p => p.mode);
        }
        return { ...c, ...structureOptions, bands: selectedBands };
      }),
      blockers: s.blockers, requests: await Promise.all(requests.map(describe)),
      capabilities: { ...START_CAPABILITIES, invoiceAvailable: available.invoice, invoiceUnavailableReason: available.invoiceUnavailableReason, paymentAuthorityVersion: available.paymentAuthorityVersion } };
  }
  async function preview(tenantId, input) {
    const request = normalizeStart(input);
    const s = await state(tenantId, request.memberId);
    if (!s.member) throw startError('Member not found in workspace.', 404, 'member_not_found');
    if (s.blockers.length) return { canCreate: false, quote: null, expectedQuote: null, blockers: s.blockers };
    if (request.paymentMode === 'member_choice') {
      const available = await availability(tenantId);
      if (!available.memberChoice) throw startError('The reviewed member-choice database migration is required.', 503, 'migration_required');
      const choices = [];
      const reasons = [];
      for (const mode of SELF_SERVICE_START_MODES) {
        const result = await preview(tenantId, { ...input, paymentMode: mode });
        if (result.canCreate) choices.push({ mode, quote: result.quote });
        else reasons.push(...result.blockers);
      }
      if (!choices.length) return { canCreate: false, quote: null, expectedQuote: null,
        blockers: reasons.length ? [...new Set(reasons)] : ['No enabled self-service payment methods can quote this purchase.'] };
      // All alternatives must describe the same owner state and term. Never
      // freeze prices spanning different concurrent configuration/state reads.
      const base = choices[0].quote;
      if (choices.some(({ quote: q }) => q.ownerState !== base.ownerState
          || q.termStart !== base.termStart || q.termEnd !== base.termEnd || q.membershipYear !== base.membershipYear
          || startFingerprint(q.targetSnapshot) !== startFingerprint(base.targetSnapshot))) {
        throw startError('Membership state or configuration changed. Preview again.', 409, 'quote_changed');
      }
      const quote = { ...base, paymentMode: 'member_choice', paymentChoices: choices };
      return { canCreate: true, quote, expectedQuote: startFingerprint({ request, quote }), blockers: [] };
    }
    try {
      const config = await one('membership_tier_config', tenantId, request.configId);
      const band = request.bandId ? await one('membership_tier_band', tenantId, request.bandId) : null;
      const discounts = await rows('membership_tier_discount', tenantId, 'config_id', request.configId);
      const vatOverrides = await rows('membership_tier_vat_override', tenantId, 'config_id', request.configId);
      const overrides = await rows('member_membership_override', tenantId, 'member_id', request.memberId);
      const vatSetting = await loadStartVatSetting(db, tenantId);
      const memberDateTerm = config?.term_end_mode === 'member_date_field'
        ? await resolveMemberDateTerm(db, { tenantId, memberId: request.memberId, config, startDate: request.startDate }) : null;
      const quote = buildStartQuote({ request, config, band, discounts, vatOverrides, overrides, vatSetting, today: today(), memberDateTerm });
      // An unused event booking benefit for this exact tier is consumed by the
      // next created period. It covers the base fee only, so the period is
      // created through No charge; payable modes would charge a covered fee.
      if (funnelMemberships()) {
        const benefit = await pendingFunnelMembership(db, tenantId, 'member', request.memberId, config.id);
        if (benefit) {
          if (request.paymentMode !== 'free') throw startError('This member has a complimentary event booking membership for this tier. Choose No charge to apply it; no payment is due for the base fee.');
          const original = quote.adminWaiver?.originalAmounts || {};
          quote.funnelMembership = { entitlementId: benefit.id, scheduleId: config.id, scope: 'member', orderId: benefit.order_id,
            scheduleName: benefit.benefit_snapshot?.scheduleName || config.name || null,
            originalBaseNetMinor: Math.round(Number(original.finalCost || 0) * 100),
            originalBaseVatMinor: Math.round(Number(original.vatAmount || 0) * 100) };
        }
      }
      const history = await rows('member_membership_history', tenantId, 'member_id', request.memberId);
      if (history.some(row => row.payment_status !== 'voided' && row.term_end_date && (
        (row.term_start_date && row.term_start_date <= quote.termEnd && row.term_end_date >= quote.termStart)
        || (!row.term_start_date && row.term_end_date >= quote.termStart)
      ))) {
        throw startError('These dates overlap an existing membership. Choose a start date after that membership ends.');
      }
      const option = startPaymentOptions(config, band, await availability(tenantId)).find(p => p.mode === request.paymentMode);
      if (!option?.available) throw startError(option?.reason || 'This payment mode is unavailable.');
      if (request.paymentMode === 'stripe_upfront') {
        quote.accounting = {
          organizationName: `${s.member.first_name || ''} ${s.member.last_name || ''}`.trim() || s.member.email,
          invoicingEmail: s.member.email || null,
          invoicingAddress: await address(db, config, request.memberId, 'member'),
          nominalCode: await nominal(db, tenantId, { config, matchedBand: band }),
        };
      }
      if (quote.paymentOffer) {
        const sim = startQuoteSimulation(quote);
        if (request.paymentMode === 'direct_debit') {
          const { buildAgreementSnapshot, newDdConsentScheduleError } = await import('./gocardlessDirectDebit.js');
          const snapshot = buildAgreementSnapshot({ offer: quote.paymentOffer, simResult: sim, acceptedAt: now().toISOString() });
          const error = newDdConsentScheduleError(snapshot, now());
          if (error) throw startError(error.error, 422, error.code);
        } else {
          const { buildCardAgreementSnapshot } = await import('./stripeMonthlyCard.js');
          const { assertMonthlyCollectionsWithinTerm } = await import('./rollingMonthlyRenewal.js');
          try {
            const snapshot = buildCardAgreementSnapshot({ offer: quote.paymentOffer, simResult: sim, acceptedAt: now().toISOString() });
            assertMonthlyCollectionsWithinTerm(snapshot, quote.termStart, quote.paymentOffer.instalmentCount);
          } catch (error) { throw startError(error.message); }
        }
      }
      if (request.paymentMode === 'invoice') {
        if (!queueEnabled()) throw startError('Safe invoice creation requires the membership accounting request queue to be enabled.', 503, 'accounting_queue_required');
        const provider = await getProvider(tenantId);
        if (!['xero', 'quickbooks'].includes(provider?.name)) throw startError('A connected accounting provider is required.', 503, 'accounting_provider_required');
        // Finish all local, fallible preparation before accepting a durable purchase.
        quote.invoice = { provider: provider.name, organizationName: `${s.member.first_name || ''} ${s.member.last_name || ''}`.trim() || s.member.email,
          invoicingEmail: s.member.email || null, invoicingAddress: await address(db, config, request.memberId, 'member'),
          membershipYear: quote.membershipYear, tierLabel: quote.tierLabel, finalCost: quote.finalCost, currency: quote.currency,
          reference: 'TBC', vatRate: quote.taxType, nominalCode: await nominal(db, tenantId, { config, matchedBand: band }),
          invoiceDescription: config.invoice_description || null };
        if (request.billing) Object.assign(quote.invoice, resolveMemberStartBilling(
          await invoiceParties(db, tenantId, request.memberId), request.billing));
      }
      // Membership state as well as prices is part of the confirmation authority.
      quote.ownerState = s.fingerprint;
      return { canCreate: true, quote, expectedQuote: startFingerprint({ request, quote }), blockers: [] };
    } catch (error) {
      if (error.status === 422) return { canCreate: false, quote: null, expectedQuote: null, blockers: [error.message] };
      throw error;
    }
  }
  async function complete(saved, replayed) {
    saved = { ...saved, paymentMode: saved.request.paymentMode, paymentUrl: null };
    let record = await one('member_membership_history', saved.tenant_id, saved.record_id);
    if (!record) throw startError('Saved membership history is missing; reconciliation is required.', 409, 'history_missing');
    if ([...SELF_SERVICE_START_MODES, 'member_choice'].includes(saved.request.paymentMode)) {
      const description = await describe(saved);
      return { request: { ...saved, ...description }, paymentUrl: description.paymentUrl, record, replayed,
        reconciliation_required: description.reconciliation_required,
        ...(description.reconciliation_required ? { message: 'The saved payment link is expired or cancelled. Finance must reconcile this purchase before reissuing payment authority; no second purchase or payment has been created.' } : {}) };
    }
    if (saved.request.paymentMode === 'free') {
      try {
        await fireFree({ table: 'member_membership_history', row: record, paidAt: record.paid_at, client: db, source: 'admin_member_start_free' });
        return { request: { ...saved, status: 'completed' }, paymentUrl: null, record, replayed };
      } catch {
        return { request: { ...saved, status: 'notification_pending' }, paymentUrl: null, record, replayed, reconciliation_required: true,
          message: 'The zero-due purchase is saved. Retry this same confirmation to resume workflow delivery.' };
      }
    }
    // A linked invoice is already the financial document for this purchase.
    // Never reissue it, including after settlement or queue retention cleanup.
    if (record.accounting_invoice_id || record.xero_invoice_id) {
      const work = checked(await db.from('accounting_request_queue').select('id,state')
        .eq('tenant_id', saved.tenant_id).eq('source_type', 'member_membership_history')
        .eq('source_id', record.id).eq('operation', 'invoice').maybeSingle());
      if (!work || work.state === 'complete') {
        return { request: { ...saved, status: record.payment_status === 'paid' ? 'completed' : 'pending_payment' },
          paymentUrl: null, record, replayed };
      }
      // Incomplete queue work still owns notification/link finalization.
    }
    try {
      // Never fall through to legacy non-durable invoicing. The queue resumes its
      // persisted source/provider identity before preparing any new external effect.
      const result = await invoice({ db, provider: saved.quote.invoice.provider, args: {
        ...saved.quote.invoice, appTenantId: saved.tenant_id,
        accountingSource: { sourceType: 'member_membership_history', sourceId: record.id,
          totalMinor: Math.round(saved.quote.totalWithVat * 100), linkage: { recordId: record.id, ownerId: saved.member_id },
          notification: { memberId: saved.member_id, memberName: saved.quote.invoice.organizationName,
            memberEmail: saved.quote.invoice.invoicingEmail, membershipYear: saved.quote.membershipYear,
            finalCost: saved.quote.finalCost, totalWithVat: saved.quote.totalWithVat, vatAmount: saved.quote.vatAmount,
            currency: saved.quote.currency, tierLabel: saved.quote.tierLabel, createdBy: saved.actor_id,
            note: `[Membership Start] ${saved.request.reason}` } },
      } });
      if (!result?.accounting_request_id) throw startError('Accounting queue is unavailable.');
      record = await one('member_membership_history', saved.tenant_id, saved.record_id);
      const review = result.accounting_state === 'review';
      return { request: { ...saved, status: review ? 'reconciliation_required' : result.accounting_pending ? 'accounting_pending' : record.payment_status === 'paid' ? 'completed' : 'pending_payment' },
        paymentUrl: null, record, replayed, accounting_pending: !!result.accounting_pending, reconciliation_required: review,
        accounting_request_id: result.accounting_request_id };
    } catch {
      // History and request deliberately survive any ambiguity. A same-key retry
      // resumes the queue; it cannot insert a second purchase or blindly reissue.
      return { request: { ...saved, status: 'reconciliation_required' }, paymentUrl: null, record, replayed, reconciliation_required: true,
        message: 'Purchase saved but invoice acceptance is unconfirmed. Retry the same confirmation to resume the durable accounting request; do not create another purchase.' };
    }
  }
  async function create(tenantId, actorId, input) {
    const request = { ...normalizeStart(input, true), expectedQuote: input.expectedQuote };
    const existing = checked(await db.from('member_membership_start').select('*').eq('tenant_id', tenantId)
      .eq('member_id', request.memberId).eq('idempotency_key', input.idempotencyKey).maybeSingle());
    if (existing) {
      if (startFingerprint(existing.request) !== startFingerprint(request)) throw startError('Idempotency key belongs to another request.', 409, 'idempotency_conflict');
      return complete(existing, true);
    }
    const result = await preview(tenantId, input);
    if (!result.canCreate || result.expectedQuote !== input.expectedQuote) throw startError('The quote or membership state changed. Preview again before confirming.', 409, 'quote_changed');
    const saved = checked(await db.rpc('create_member_start', { p_tenant_id: tenantId, p_member_id: request.memberId,
      p_actor_id: actorId, p_idempotency_key: input.idempotencyKey, p_request: request, p_quote: result.quote }));
    return complete(saved.request, saved.replayed);
  }
  async function resume(tenantId, input) {
    const saved = await one('member_membership_start', tenantId, input.requestId);
    if (!saved || saved.member_id !== input.memberId) throw startError('Start request not found for this tenant/member.', 404, 'request_not_found');
    // Resume from immutable server authority. Current pricing, blockers and
    // lost browser confirmation state must not reconstruct another purchase.
    return complete(saved, true);
  }
  return { list, preview, create, resume };
}
