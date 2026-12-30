import { createClient } from '../../../_lib/supabaseClient.js';
import { membershipIncentiveSnapshot } from '../../../_lib/membershipIncentiveSnapshot.js';
import { resolveEntityAnnualRenewalEligibility } from '../../../_lib/annualRenewalPolicy.js';
import { resolveMemberFeeApproval } from '../../../_lib/membershipFeeApproval.js';
import { feeTokenCommitment, simulationFromFeeCommitment, reserveRollingFeePayment, reserveRollingMonthlyHistory } from '../../../_lib/rollingFeeCommitment.js';
import { simulationFromMemberStart, assertMemberStartAction, assertMemberStartHistory, SELF_SERVICE_START_MODES } from '../../../_lib/memberStartPayment.js';
import { discoverMembershipVouchers, persistMembershipVoucherQuote, resolveMembershipVoucherAuthority } from '../../../_lib/membershipVoucherQuote.js';
import { loadMembershipVoucherSettlement, reserveMembershipVoucherSettlement, startMembershipVoucherPayment, completeMembershipVoucherSettlement, releaseMembershipVoucherSettlement, claimMembershipFeePayment, createGuardedPortalMembershipIntent } from '../../../_lib/membershipVoucherSettlement.js';
import { loadFormVoucherAuthority, formVoucherMonthlySnapshot } from '../../../_lib/formMembershipVouchers.js';
import { loadJoiningVoucherAuthority } from '../../../_lib/formJoiningVouchers.js';
import { isSampleOwner } from '../../../_lib/sampleGuard.js';

// Reminder quotes are consent-time snapshots, not a request to reprice at
// checkout. Rolling tokens already carry the richer commitment snapshot.
export function simulationFromRenewalQuote(token) {
  const quote = token.cost_breakdown?.renewalQuote;
  if (!quote) return null;
  if (!quote.config || quote.membershipYear?.label !== token.membership_year
      || !quote.membershipYear?.start || !quote.membershipYear?.end
      || !Number.isFinite(Date.parse(quote.membershipYear.start))
      || !Number.isFinite(Date.parse(quote.membershipYear.end))
      || Date.parse(quote.membershipYear.start) > Date.parse(quote.membershipYear.end)) {
    throw new Error('The saved renewal quote is incomplete; please contact an administrator.');
  }
  const cb = token.cost_breakdown;
  return {
    ...cb, success: true, config: quote.config, incentiveConfig: quote.incentiveConfig,
    membershipYear: quote.membershipYear, previousTerm: quote.previousTerm,
    existingRecord: token.history_record_id ? { id: token.history_record_id } : null,
    finalCost: Number(token.final_cost), totalWithVat: Number(cb.totalWithVat ?? token.final_cost),
    currency: token.currency, tierLabel: token.tier_label,
    billingPeriod: quote.config.billing_period || 'annual',
  };
}

function savedFeeSimulation(token) {
  const sim = token.cost_breakdown?.formJoiningVoucher?.simulation || token.cost_breakdown?.formVoucher?.simulation || token.cost_breakdown?.membershipVoucherRequote?.simulation || simulationFromFeeCommitment(token) || simulationFromRenewalQuote(token);
  const withProposal = sim && token.cost_breakdown?.proposalMembership ? { ...sim,
    proposalMembership: { ...token.cost_breakdown.proposalMembership, feeTokenId: token.id } } : sim;
  return withProposal && token.cost_breakdown?.funnelMembership ? { ...withProposal,
    funnelMembership: { ...token.cost_breakdown.funnelMembership, feeTokenId: token.id } } : withProposal;
}

export function publicFeeBreakdown(breakdown = {}) {
  const keys = [
    'annualCost', 'annualCostBeforeDiscounts', 'customDiscountTotal', 'dailyCost',
    'freeDiscount', 'freePeriodAmount', 'freePeriodDaysApplied', 'freePeriodUnit',
    'prorataCost', 'prorataDays', 'proRataEnabled', 'yearNumber', 'rolloverDiscount',
    'vatAmount', 'vatRatePercent', 'totalWithVat',
  ];
  return Object.fromEntries(keys.filter(key => Object.hasOwn(breakdown, key)).map(key => [key, breakdown[key]]));
}

export function renewalQuoteActivationFields(token, now = new Date()) {
  const quote = token.cost_breakdown?.renewalQuote;
  if (!quote) return {};
  const start = String(quote.membershipYear.start).slice(0, 10);
  const early = now.toISOString().slice(0, 10) < start;
  return {
    term_start_date: start, term_end_date: String(quote.membershipYear.end).slice(0, 10),
    status: early ? 'scheduled' : 'active',
    scheduled_activation_date: early ? start : null,
    annual_renewal_state: 'renewed',
  };
}

export function createPublicMembershipFeeHandler(deps = {}) {
return async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

  if (!deps.db && (!supabaseUrl || !supabaseServiceKey)) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const supabase = deps.db || createClient(supabaseUrl, supabaseServiceKey);
  const { token } = req.query;

  if (!token) {
    return res.status(400).json({ error: 'Token is required' });
  }

  try {
    const { data: feeToken, error: tokenError } = await supabase
      .from('membership_fee_token')
      .select('*')
      .eq('token', token)
      .single();

    if (tokenError || !feeToken) {
      return res.status(404).json({ error: 'Fee link not found or has expired' });
    }

    if (new Date(feeToken.expires_at) < new Date()
        && !(req.method === 'POST' && ['confirm_payment', 'release_vouchers'].includes(req.body?.action))) {
      if (feeToken.status === 'pending') {
        await supabase
          .from('membership_fee_token')
          .update({ status: 'expired' })
          .eq('id', feeToken.id);
      }
      return res.status(410).json({ error: 'This fee link has expired' });
    }

    if (feeToken.status === 'cancelled' && !(req.method === 'POST' && req.body?.action === 'release_vouchers')) {
      const replacement = await supabase.from('membership_fee_requote').select('replacement_token_id')
        .eq('tenant_id', feeToken.tenant_id).eq('predecessor_token_id', feeToken.id).maybeSingle();
      if (replacement.data?.replacement_token_id) {
        const next = await supabase.from('membership_fee_token').select('token').eq('tenant_id', feeToken.tenant_id)
          .eq('id', replacement.data.replacement_token_id).single();
        if (next.data?.token) return res.json({ replacementUrl: `/membership-fees/${encodeURIComponent(next.data.token)}` });
      }
      return res.status(410).json({ error: 'This fee link has been cancelled' });
    }

    // Token ownership, never a request-supplied member or organisation, is the
    // authority for personal-credit discovery. This route deliberately exposes
    // no shared organisation balances to bearer-link visitors.
    if (req.method === 'GET' && req.query.action === 'vouchers') {
      try {
        const authority = await resolveMembershipVoucherAuthority(supabase, feeToken, req, deps.voucherAuthority);
        const result = await discoverMembershipVouchers(supabase, feeToken, new Date(), authority);
        return res.json({
          enabled: result.enabled,
          vouchers: result.vouchers.map(({ id, code, ownerType, displayName, value, expires_at }) =>
            ({ id, code, ownerType, displayName, value, expires_at })),
          settlementEnabled: true,
          message: result.enabled ? 'Eligible credit can fund this membership purchase. Personal ownership comes from this link; organisation credit requires your signed-in permissions. Credit is reserved only when you continue to payment.' : null,
        });
      } catch (error) {
        return res.status(503).json({ error: error.message });
      }
    }

    // Task #3211 — member-driven fee tokens (workflow "Create Membership"
    // on member-scoped tier structures) carry member_id instead of
    // organization_id. Their approval checks, history table, notes and
    // Direct Debit option all branch on this flag.
    const formVoucherElection = await loadFormVoucherAuthority(supabase, feeToken);
    const joiningVoucher = await loadJoiningVoucherAuthority(supabase, feeToken);
    const formVoucherMode = joiningVoucher?.paymentMode || (formVoucherElection && feeToken.cost_breakdown.formVoucher.paymentMode);
    const isMemberToken = !!feeToken.member_id;
    if (req.method === 'POST' && await isSampleOwner(supabase, { memberId: feeToken.member_id, organizationId: feeToken.organization_id })) {
      return res.status(409).json({ error: 'This is sample content, so no payment can be taken.' });
    }
    const { resolveFeeTokenInvoiceReference } = await import('../../../_lib/feeTokenInvoiceReference.js');
    if (isMemberToken && feeToken.history_record_id) {
      const { data: historicalPayment, error: historicalPaymentError } = await supabase
        .from('member_membership_history').select('payment_status')
        .eq('id', feeToken.history_record_id).eq('tenant_id', feeToken.tenant_id)
        .eq('member_id', feeToken.member_id).maybeSingle();
      if (historicalPaymentError) return res.status(503).json({ error: 'Could not verify historical payment evidence. No payment was initiated.' });
      if (historicalPayment?.payment_status === 'unverified') return res.status(409).json({
        code: 'MEMBERSHIP_PAYMENT_UNVERIFIED',
        error: 'Payment unverified. Historical membership requires financial review before payment or invoicing.',
      });
    }
    // Never route historical debt through the tenant's current provider.
    const invoiceReference = await resolveFeeTokenInvoiceReference(supabase, feeToken);
    const voucherSettlement = await loadMembershipVoucherSettlement(supabase, feeToken);
    let fundedMonthlySetup = null;
    const isReminderToken = !!feeToken.cost_breakdown?.renewalQuote && !feeToken.cost_breakdown?.isFeeQuote;
    // Reminder checkout is an upfront renewal, not a new recurring agreement.
    // A PO alone cannot buy an unrecorded successor; invoice-backed tokens may
    // still attach a PO to the existing debt through the established path.
    const memberStart = simulationFromMemberStart(feeToken)?.memberStart || null;
    const choiceOptions = async () => {
      if (memberStart?.paymentMode !== 'member_choice') return [];
      const [stripe, dd] = await Promise.all([
        (async () => {
          try {
            const { getStripeCredentials } = await import('../../../_lib/stripeCredentials.js');
            const c = await (deps.getStripeCredentials || getStripeCredentials)(feeToken.tenant_id, 'membership');
            return !!(c?.is_enabled && c?.secret_key && c?.publishable_key);
          } catch { return false; }
        })(),
        (async () => {
          try {
            const { getGocardlessCredentials } = await import('../../../_lib/gocardlessCredentials.js');
            const c = await (deps.getGocardlessCredentials || getGocardlessCredentials)(feeToken.tenant_id);
            return !!c?.accessToken;
          } catch { return false; }
        })(),
      ]);
      return memberStart.paymentOptions.map(option => {
        const available = option.mode === 'direct_debit' ? dd : stripe;
        return { ...option, available, reason: available ? null : 'This payment provider is currently unavailable. Please retry or contact your administrator.' };
      });
    };
    const poAvailable = !memberStart && (!isReminderToken || !!(feeToken.history_record_id && invoiceReference));
    let tokenMember = null;
    if (isMemberToken) {
      const { data: m } = await supabase
        .from('member')
        .select('id, first_name, last_name, email, tenant_id, organization_id')
        .eq('id', feeToken.member_id)
        .maybeSingle();
      tokenMember = m || null;
    }
    const memberDisplayName = tokenMember
      ? (`${tokenMember.first_name || ''} ${tokenMember.last_name || ''}`.trim() || tokenMember.email || 'Member')
      : null;

    // Shared approval gate: when membership_require_approval is on, fees
    // must be approved on the entity's invoicing row before payment.
    const checkApprovalBlocked = async () => {
      if (isMemberToken) {
        try {
          const approval = await resolveMemberFeeApproval(supabase, {
            tenantId: feeToken.tenant_id,
            memberId: feeToken.member_id,
            membershipYear: feeToken.membership_year,
          });
          return approval.required && !approval.approved;
        } catch (error) {
          console.error('[Public Fee] Member approval check failed:', error);
          return true;
        }
      }
      try {
        const { data: approvalSetting } = await supabase
          .from('system_settings')
          .select('setting_value')
          .eq('setting_key', 'membership_require_approval')
          .eq('tenant_id', feeToken.tenant_id)
          .maybeSingle();
        if (approvalSetting?.setting_value !== 'true') return false;
        let q = supabase
          .from('organisation_membership_invoicing')
          .select('fees_approved')
          .eq('tenant_id', feeToken.tenant_id)
          .eq('membership_year', feeToken.membership_year);
        q = q.eq('organization_id', feeToken.organization_id);
        const { data: invoicing } = await q.maybeSingle();
        return !invoicing?.fees_approved;
      } catch {
        return false;
      }
    };
    const annualRenewalGate = async () => {
      if (formVoucherElection) return { eligible: true, lifecycle: 'reserved_form_renewal' };
      if (joiningVoucher) return { eligible: true, lifecycle: 'reserved_form_purchase' };
      if (memberStart) {
        const { data: purchase, error } = await supabase.from('member_membership_history').select('*')
          .eq('tenant_id', feeToken.tenant_id).eq('member_id', feeToken.member_id).eq('id', memberStart.recordId).maybeSingle();
        try {
          if (error || purchase?.payment_status === 'voided') throw new Error('Purchase unavailable');
          assertMemberStartHistory(feeToken, purchase);
        } catch {
          return { eligible: false, code: 'member_start_purchase_conflict', message: 'The saved membership purchase requires administrator review. No new payment has been started.' };
        }
        return { eligible: true, lifecycle: 'new_purchase' };
      }
      const { simulateMembershipForOrg, simulateMembershipForMember } = await import('../../../_lib/membershipSimulation.js');
      const simulation = savedFeeSimulation(feeToken) || (isMemberToken
        ? await simulateMembershipForMember(feeToken.tenant_id, feeToken.member_id, { source: 'fee-token-renewal-gate', mode: 'manual', targetYear: feeToken.membership_year })
        : await simulateMembershipForOrg(feeToken.tenant_id, feeToken.organization_id, { source: 'fee-token-renewal-gate', mode: 'manual', targetYear: feeToken.membership_year }));
      if (!simulation.success) return { eligible: false, error: simulation.error || 'Could not validate annual renewal eligibility', code: 'annual_renewal_unavailable' };
      const eligibility = await resolveEntityAnnualRenewalEligibility(supabase, {
        tenantId: feeToken.tenant_id,
        memberId: isMemberToken ? feeToken.member_id : null,
        organizationId: isMemberToken ? null : feeToken.organization_id,
        config: simulation.config,
        membershipYear: simulation.membershipYear,
      });
      // An invoice-backed history is a debt to settle, not evidence that
      // renewal was paid. Only the exact owned, linked unpaid row qualifies.
      if (eligibility.code === 'annual_renewal_already_exists' && feeToken.history_record_id) {
        const { data: linked, error } = await supabase
          .from(isMemberToken ? 'member_membership_history' : 'organisation_membership_history')
          .select('*').eq('id', feeToken.history_record_id).eq('tenant_id', feeToken.tenant_id)
          .eq(isMemberToken ? 'member_id' : 'organization_id', feeToken.member_id || feeToken.organization_id)
          .eq('membership_year', feeToken.membership_year).maybeSingle();
        if (error) throw new Error(`Could not verify the linked renewal: ${error.message}`);
        if (linked && linked.payment_status !== 'unverified' && linked.payment_status !== 'paid' && !linked.paid_at
            && !linked.billing_agreement_id && !['cancelled', 'void', 'replaced'].includes(linked.status)
            && (linked.xero_invoice_id || linked.accounting_invoice_id || linked.term_key)) {
          const { classifyAnnualRenewal, hasActiveMonthlyBillingAgreement } = await import('../../../_lib/annualRenewalPolicy.js');
          const hasMonthly = await hasActiveMonthlyBillingAgreement(supabase, {
            tenantId: feeToken.tenant_id, memberId: feeToken.member_id, organizationId: feeToken.organization_id,
          });
          const checked = classifyAnnualRenewal({
            previousRecord: feeToken.cost_breakdown?.renewalQuote?.previousTerm || simulation.previousTerm,
            targetMembershipYear: simulation.membershipYear, config: simulation.config,
            hasActiveMonthlyAgreement: hasMonthly,
          });
          return { ...eligibility, ...checked };
        }
      }
      return eligibility;
    };

    if (req.method === 'GET') {
      const { data: org } = isMemberToken
        ? { data: { name: memberDisplayName } }
        : await supabase
            .from('organization')
            .select('name')
            .eq('id', feeToken.organization_id)
            .single();

      let tenantBranding = null;
      try {
        const { data: tenant } = await supabase
          .from('tenant')
          .select('name, slug, logo_url, primary_color, secondary_color')
          .eq('id', feeToken.tenant_id)
          .single();
        tenantBranding = tenant;
      } catch {}

      let stripePublishableKey = null;
      let tierConfig = null;
      let renewalLifecycle = null;
      try {
        const { getConfigForOrganisation, getConfigForMember } = await import('../../../_lib/membershipConfigResolver.js');
        tierConfig = savedFeeSimulation(feeToken)?.config || (isMemberToken
          ? await getConfigForMember(feeToken.tenant_id, feeToken.member_id)
          : await getConfigForOrganisation(feeToken.tenant_id, feeToken.organization_id));
        if (tierConfig?.online_card_payment) {
          const { getStripeCredentials } = await import('../../../_lib/stripeCredentials.js');
          const creds = await (deps.getStripeCredentials || getStripeCredentials)(feeToken.tenant_id, 'membership');
          if (creds?.is_enabled && creds?.publishable_key) {
            stripePublishableKey = creds.publishable_key;
          }
        }
      } catch {}
      // A token can live longer than its payment window. Resolve the same
      // annual policy used by authenticated payment endpoints so the public
      // surface explains why its payment controls are unavailable.
      try {
        const { simulateMembershipForOrg, simulateMembershipForMember } = await import('../../../_lib/membershipSimulation.js');
        const lifecycleSimulation = savedFeeSimulation(feeToken) || (isMemberToken
          ? await simulateMembershipForMember(feeToken.tenant_id, feeToken.member_id, { source: 'token-lifecycle', mode: 'manual', targetYear: feeToken.membership_year })
          : await simulateMembershipForOrg(feeToken.tenant_id, feeToken.organization_id, { source: 'token-lifecycle', mode: 'manual', targetYear: feeToken.membership_year }));
        if (lifecycleSimulation.success) {
          renewalLifecycle = await annualRenewalGate();
        }
      } catch (error) {
        renewalLifecycle = { eligible: false, message: error.message };
      }

      const breakdown = feeToken.cost_breakdown || {};

      if (breakdown.freeDiscount > 0 && !breakdown.freePeriodUnit) {
        try {
          const { simulateMembershipForOrg, simulateMembershipForMember } = await import('../../../_lib/membershipSimulation.js');
          const simResult = isMemberToken
            ? await simulateMembershipForMember(feeToken.tenant_id, feeToken.member_id, {
                source: 'token-enrich',
                targetYear: feeToken.membership_year,
              })
            : await simulateMembershipForOrg(feeToken.tenant_id, feeToken.organization_id, {
                source: 'token-enrich',
                targetYear: feeToken.membership_year,
              });
          if (simResult.success) {
            breakdown.freePeriodUnit = simResult.freePeriodUnit;
            breakdown.freePeriodAmount = simResult.freePeriodAmount;
            breakdown.yearNumber = simResult.yearNumber;
            if (!breakdown.freePeriodDaysApplied) {
              breakdown.freePeriodDaysApplied = simResult.freePeriodDaysApplied || 0;
            }
          }
        } catch {}
      }

      const tokenVatRate = breakdown.vatRatePercent || null;
      const tokenVatAmount = breakdown.vatAmount || 0;
      const tokenTotalWithVat = breakdown.totalWithVat || parseFloat(feeToken.final_cost);

      // Add-on lines (Training Fund top-ups, freeform) shown on the fee
      // summary. New tokens carry a display-ready list in the stored
      // breakdown. Older tokens don't — for those, resolve the invoicing
      // record's add-on lines server-side, but ONLY when the linked history
      // record confirms the add-ons are baked into its totals (otherwise the
      // rows wouldn't reconcile to the token's total).
      let addonLines = Array.isArray(breakdown.addonLines) ? breakdown.addonLines : null;
      if (!addonLines && feeToken.history_record_id && !isMemberToken) {
        try {
          const { data: hist } = await supabase
            .from('organisation_membership_history')
            .select('notes, final_cost')
            .eq('id', feeToken.history_record_id)
            .maybeSingle();
          if (hist && /add-on line\(s\) included/.test(hist.notes || '')
            && Math.abs(parseFloat(hist.final_cost) - parseFloat(feeToken.final_cost)) < 0.005) {
            const { loadAddonLines, buildAddonDisplayLines } = await import('../../../_lib/membershipAddons.js');
            const stored = await loadAddonLines(feeToken.tenant_id, feeToken.organization_id, feeToken.membership_year);
            if (stored.length > 0) addonLines = buildAddonDisplayLines(stored);
          }
        } catch {}
      }
      if (addonLines && addonLines.length > 0) breakdown.addonLines = addonLines;

      // Provider-hosted links are optional. The scoped PDF token also works
      // for QuickBooks invoices without online invoicing or a DocNumber.
      let invoiceUrl = invoiceReference?.onlineInvoiceUrl || null;
      if (invoiceReference && !invoiceUrl && feeToken.history_record_id) {
        const { getOrCreateInvoicePdfToken, buildInvoicePdfUrl } = await import('../../../_lib/invoicePdfToken.js');
        const pdfToken = await getOrCreateInvoicePdfToken({
          client: supabase, tenantId: feeToken.tenant_id,
          historyTable: isMemberToken ? 'member_membership_history' : 'organisation_membership_history',
          recordId: feeToken.history_record_id,
        });
        invoiceUrl = buildInvoicePdfUrl(pdfToken, tenantBranding?.slug || null);
      }

      // Direct Debit option (member tokens only): offered when the member's
      // tier has DD enabled with a resolvable monthly amount AND the tenant
      // has GoCardless credentials. Also surfaces any in-flight agreement so
      // the page can show progress after the hosted-flow redirect.
      let ddEnabled = false;
      let ddOffer = null;
      let ddStatus = null;
      let cardMonthly = null;
      let cardStatus = null;
      let openPlan = null;
      let renewal = null;
      if (isMemberToken && tokenMember) {
        // Monthly card option (Task #3620): offered when the tier enables it
        // AND the tenant has usable Stripe membership credentials.
        try {
          if (!isReminderToken && (!memberStart || memberStart.paymentMode === 'stripe_monthly') && tierConfig?.card_monthly_enabled) {
            const { getStripeCredentials } = await import('../../../_lib/stripeCredentials.js');
            const stripeCreds = await (deps.getStripeCredentials || getStripeCredentials)(feeToken.tenant_id, 'membership');
            if (stripeCreds?.secret_key) {
              const { simulateMembershipForMember } = await import('../../../_lib/membershipSimulation.js');
              const { resolveCardMonthlyOffer } = await import('../../../_lib/stripeMonthlyCard.js');
              const cardSim = simulationFromFeeCommitment(feeToken) || await simulateMembershipForMember(feeToken.tenant_id, feeToken.member_id, {
                source: 'token-card-monthly',
                mode: 'manual',
                targetYear: feeToken.membership_year,
              });
              const offer = resolveCardMonthlyOffer(cardSim);
              if (offer) {
                cardMonthly = {
                  monthlyAmount: offer.monthlyAmount,
                  instalmentCount: offer.instalmentCount,
                  planTotal: offer.planTotal,
                  currency: offer.currency,
                  activationRule: offer.activationRule,
                };
              }
            }
          }
        } catch (cardErr) {
          console.warn('[Public Fee] Card-monthly availability check failed (non-fatal):', cardErr.message);
        }
        try {
          const { getGocardlessCredentials } = await import('../../../_lib/gocardlessCredentials.js');
          const creds = await (deps.getGocardlessCredentials || getGocardlessCredentials)(feeToken.tenant_id);
          if (!isReminderToken && (!memberStart || memberStart.paymentMode === 'direct_debit') && creds?.accessToken && tierConfig?.dd_enabled) {
            const { simulateMembershipForMember } = await import('../../../_lib/membershipSimulation.js');
            const { resolveDdOffer, publicDdConsentTerms } = await import('../../../_lib/gocardlessDirectDebit.js');
            const ddSim = simulationFromFeeCommitment(feeToken) || await simulateMembershipForMember(feeToken.tenant_id, feeToken.member_id, {
              source: 'token-dd',
              mode: 'manual',
              targetYear: feeToken.membership_year,
            });
            const offer = resolveDdOffer(ddSim);
            if (offer) {
              ddEnabled = true;
              ddOffer = publicDdConsentTerms({
                monthlyAmount: offer.monthlyAmount,
                instalmentCount: offer.instalmentCount,
                planTotal: offer.planTotal,
                currency: offer.currency,
                firstCollectionRule: offer.firstCollectionRule,
                collectionDay: offer.collectionDay,
                collectionPolicy: offer.collectionPolicy,
              });
              ddOffer.activationRule = offer.activationRule;
            }
          }
          const { data: agreements } = await supabase
            .from('membership_billing_agreements')
            .select('id, status, provider, gocardless_mandate_id, stripe_subscription_id, created_at')
            .eq('tenant_id', feeToken.tenant_id)
            .eq('member_id', feeToken.member_id)
            .order('created_at', { ascending: false })
            .limit(5);
          const latestGc = (agreements || []).find((a) => (a.provider || 'gocardless') !== 'stripe');
          if (latestGc) {
            ddStatus = { status: latestGc.status, hasMandate: !!latestGc.gocardless_mandate_id };
          }
          const latestCard = (agreements || []).find((a) => a.provider === 'stripe');
          if (latestCard) {
            cardStatus = { status: latestCard.status, hasSubscription: !!latestCard.stripe_subscription_id };
          }
          // Provider-independent open-plan flag for THIS membership year — the
          // page uses it to suppress the one-off annual "Pay Now" option
          // (server-side create_payment guard remains authoritative).
          const { findOpenAgreementForYear } = await import('../../membership/monthly-card.js');
          const open = await findOpenAgreementForYear({
            db: supabase,
            tenantId: feeToken.tenant_id,
            memberId: feeToken.member_id,
            yearLabel: feeToken.membership_year,
          });
          if (open) openPlan = { provider: open.provider || 'gocardless', status: open.status };
        } catch (ddErr) {
          console.warn('[Public Fee] DD availability check failed (non-fatal):', ddErr.message);
        }
        // Task #3621 — renewal state for THIS membership year (DD or card):
        // lets the page show "awaiting your confirmation" / "renewal failed —
        // pay with an up-to-date card" states.
        try {
          const { data: renewalRow } = await supabase
            .from('membership_dd_renewals')
            .select('status, mode, failure_reason, previous_agreement_id')
            .eq('tenant_id', feeToken.tenant_id)
            .eq('member_id', feeToken.member_id)
            .eq('renewal_year', feeToken.membership_year)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (renewalRow) {
            let provider = 'gocardless';
            try {
              const { data: prevAgree } = await supabase
                .from('membership_billing_agreements')
                .select('provider')
                .eq('id', renewalRow.previous_agreement_id)
                .maybeSingle();
              if (prevAgree?.provider === 'stripe') provider = 'stripe';
            } catch {}
            renewal = {
              status: renewalRow.status,
              mode: renewalRow.mode,
              provider,
              failureReason: renewalRow.failure_reason || null,
            };
          }
        } catch (renewErr) {
          console.warn('[Public Fee] Renewal state lookup failed (non-fatal):', renewErr.message);
        }
      }

      return res.json({
        formVoucher: formVoucherMode ? { paymentMode: formVoucherMode } : null,
        voucherFunding: voucherSettlement?.funding || null,
        voucherSettlementState: voucherSettlement?.state || null,
        voucherRequote: feeToken.cost_breakdown?.membershipVoucherRequote ? {
          paymentMode: feeToken.cost_breakdown.membershipVoucherRequote.paymentMode,
          creditRequired: !!feeToken.cost_breakdown.membershipVoucherRequote.creditRequired,
          regeneratedAt: feeToken.cost_breakdown.membershipVoucherRequote.regeneratedAt,
        } : null,
        voucherMonthly: voucherSettlement?.monthly_snapshot ? {
          paymentMode: voucherSettlement.monthly_snapshot.payment_mode,
          instalmentCount: voucherSettlement.monthly_snapshot.instalment_count,
          invoicingMode: voucherSettlement.monthly_snapshot.invoicing_mode,
        } : null,
        memberStart: memberStart?.paymentMode === 'member_choice'
          ? { ...memberStart, paymentOptions: await choiceOptions() } : memberStart,
        status: feeToken.status,
        isMember: isMemberToken,
        memberName: memberDisplayName,
        ddEnabled,
        ddOffer,
        ddStatus,
        cardMonthlyEnabled: !!cardMonthly,
        cardMonthly,
        cardStatus,
        openPlan,
        renewal,
        renewalLifecycle: renewalLifecycle?.lifecycle || null,
        renewalAvailable: renewalLifecycle?.eligible !== false,
        renewalMessage: renewalLifecycle?.eligible === false ? (renewalLifecycle.message || renewalLifecycle.error) : null,
        organizationName: org?.name || 'Organisation',
        membershipYear: feeToken.membership_year,
        commitment: feeTokenCommitment(feeToken) ? {
          term_start_date: feeTokenCommitment(feeToken).term_start_date,
          term_end_date: feeTokenCommitment(feeToken).term_end_date,
          membership_renewal_date: feeTokenCommitment(feeToken).membership_renewal_date,
        } : null,
        finalCost: parseFloat(feeToken.final_cost),
        vatRatePercent: tokenVatRate,
        vatAmount: tokenVatAmount,
        totalWithVat: tokenTotalWithVat,
        currency: feeToken.currency || 'GBP',
        tierLabel: feeToken.tier_label,
        costBreakdown: publicFeeBreakdown(breakdown),
        addonLines: (addonLines || []).map(line => ({
          description: line.description, quantity: line.quantity, line_total: line.line_total,
        })),
        poAvailable,
        paymentMethodsMessage: memberStart
          ? ((memberStart.paymentMode === 'stripe_upfront' && !stripePublishableKey)
              || (memberStart.paymentMode === 'stripe_monthly' && !cardMonthly)
              || (memberStart.paymentMode === 'direct_debit' && !ddEnabled)
            ? 'The selected payment method is currently unavailable. Contact your administrator; this purchase cannot switch to another payment method.'
            : null)
          : isReminderToken
          ? 'This renewal link supports upfront card payment only. Monthly payment plans cannot be started here.'
            + (poAvailable ? ' You may add a purchase order number to the existing invoice.' : ' To renew by purchase order or invoice, please contact your administrator.')
          : null,
        poNumber: feeToken.po_number || null,
        stripeEnabled: !!stripePublishableKey && (!memberStart || memberStart.paymentMode === 'stripe_upfront'),
        stripePublishableKey,
        invoiceProvider: invoiceReference?.provider || null,
        invoiceNumber: invoiceReference?.invoiceNumber || null,
        invoiceUrl,
        xeroInvoiceNumber: invoiceReference?.invoiceNumber || null,
        xeroOnlineInvoiceUrl: invoiceUrl,
        tenant: tenantBranding ? {
          name: tenantBranding.name,
          logoUrl: tenantBranding.logo_url,
          primaryColor: tenantBranding.primary_color || '#5C0085',
        } : null,
        ...(await (async () => {
          try {
            const blocked = await checkApprovalBlocked();
            if (!blocked) return { approvalPending: false, approvalMessage: null };
            const { data: msgSetting } = await supabase.from('system_settings').select('setting_value').eq('setting_key', 'membership_custom_message').eq('tenant_id', feeToken.tenant_id).maybeSingle();
            return { approvalPending: true, approvalMessage: msgSetting?.setting_value || null };
          } catch { return { approvalPending: false, approvalMessage: null }; }
        })()),
      });
    }

    if (req.method === 'POST') {
      const { action } = req.body;
      if (action === 'regenerate_voucher_quote') {
        if (await checkApprovalBlocked()) return res.status(403).json({ error: 'Membership fees need approval before a replacement quote' });
        try {
          const { regenerateMembershipVoucherQuote } = await import('../../../_lib/membershipVoucherRequote.js');
          return res.json(await regenerateMembershipVoucherQuote(supabase, feeToken, req.body.paymentMode || 'stripe_upfront', deps.requote));
        } catch (error) { return res.status(409).json({ error: error.message, code: error.code || 'membership_requote_unavailable' }); }
      }
      const replacementMode = feeToken.cost_breakdown?.membershipVoucherRequote?.paymentMode;
      if (feeToken.cost_breakdown?.membershipVoucherRequote?.creditRequired
          && ['start_monthly_card','start_direct_debit'].includes(action) && !req.body.voucherQuoteId && !voucherSettlement) {
        return res.status(409).json({ error: 'Apply credit to the payment summary first so the original invoice rounds exactly into fixed cash instalments, or create an upfront replacement quote.' });
      }
      if (replacementMode && ['create_payment','start_monthly_card','start_direct_debit'].includes(action)
          && action !== { stripe_upfront: 'create_payment', stripe_monthly: 'start_monthly_card', direct_debit: 'start_direct_debit' }[replacementMode]) {
        return res.status(409).json({ error: 'Use the payment method in this replacement quote, or create another saved quote before paying.' });
      }
      if (action === 'quote_vouchers') {
        if (await checkApprovalBlocked()) {
          return res.status(403).json({ error: 'Membership fee approval is required before quoting credit.' });
        }
        try {
          const authority = await resolveMembershipVoucherAuthority(supabase, feeToken, req, deps.voucherAuthority);
          const paymentMode = req.body.paymentMode || replacementMode || memberStart?.paymentMode || 'stripe_upfront';
          if (formVoucherMode && paymentMode !== formVoucherMode) {
            throw new Error('Use the payment method selected on your renewal form.');
          }
          let monthlySnapshot = null;
          if (paymentMode !== 'stripe_upfront') {
            if (!isMemberToken || isReminderToken || !['stripe_monthly', 'direct_debit'].includes(paymentMode)
                || (memberStart && memberStart.paymentMode !== paymentMode)) {
              throw new Error('Select an offered monthly membership payment option first.');
            }
            const { simulateMembershipForMember } = await import('../../../_lib/membershipSimulation.js');
            const simulation = simulationFromMemberStart(feeToken) || savedFeeSimulation(feeToken)
              || await simulateMembershipForMember(feeToken.tenant_id, feeToken.member_id, { source: 'voucher-quote', mode: 'manual', targetYear: feeToken.membership_year });
            if (paymentMode === 'stripe_monthly') {
              const { resolveCardMonthlyOffer, buildCardAgreementSnapshot } = await import('../../../_lib/stripeMonthlyCard.js');
              const offer = resolveCardMonthlyOffer(simulation);
              if (!offer) throw new Error('Monthly card payment is not offered for this purchase');
              monthlySnapshot = { ...buildCardAgreementSnapshot({ offer, simResult: simulation }), payment_mode: paymentMode };
            } else {
              const { resolveDdOffer, buildAgreementSnapshot } = await import('../../../_lib/gocardlessDirectDebit.js');
              const offer = resolveDdOffer(simulation);
              if (!offer) throw new Error('Direct Debit is not offered for this purchase');
              monthlySnapshot = { ...buildAgreementSnapshot({ offer, simResult: simulation, includeBillingRequestPayment: false,
                billingRequestMode: 'mandate_only' }), payment_mode: paymentMode };
            }
          }
          if (feeToken.cost_breakdown?.membershipVoucherRequote?.monthlySnapshot && paymentMode === replacementMode) {
            monthlySnapshot = feeToken.cost_breakdown.membershipVoucherRequote.monthlySnapshot;
          }
          if (monthlySnapshot?.commitment) {
            if (paymentMode === 'direct_debit') {
              const { assertDdConsentScheduleWithinTerm } = await import('../../../_lib/gocardlessDirectDebit.js');
              assertDdConsentScheduleWithinTerm(monthlySnapshot);
            } else {
              const { assertMonthlyCollectionsWithinTerm } = await import('../../../_lib/rollingMonthlyRenewal.js');
              const first = monthlySnapshot.deferred_billing?.first_charge_date || monthlySnapshot.commitment.term_start_date;
              assertMonthlyCollectionsWithinTerm(monthlySnapshot,
                first && first > new Date().toISOString().slice(0, 10) ? `${first}T00:00:00Z` : new Date(),
                monthlySnapshot.instalment_count);
            }
          }
          const quote = await persistMembershipVoucherQuote(supabase, feeToken, req.body.voucherIds, new Date(), authority, monthlySnapshot);
          return res.json({ quote, message: 'Preview only. Credit has not been reserved or applied.' });
        } catch (error) {
          return res.status(409).json({ error: error.message, canRegenerate: !memberStart && !voucherSettlement });
        }
      }
      if (formVoucherMode && !['quote_vouchers', 'release_vouchers', 'confirm_payment', 'retry_voucher_accounting',
        'create_payment', 'complete_with_vouchers', 'start_monthly_card', 'start_direct_debit'].includes(action)) {
        return res.status(409).json({ error: 'This checkout is reserved for membership credit.' });
      }
      if (formVoucherMode && ['create_payment', 'complete_with_vouchers', 'start_monthly_card', 'start_direct_debit'].includes(action)
          && !voucherSettlement && !req.body.voucherQuoteId) {
        return res.status(409).json({ error: 'Select your credit and apply it before continuing to payment.' });
      }
      if (voucherSettlement || req.body.voucherQuoteId || action === 'complete_with_vouchers') {
        const creditDeps = {
          ...deps.voucherSettlement,
          getStripe: async () => {
            if (deps.stripe) return deps.stripe;
            const { getStripeCredentials } = await import('../../../_lib/stripeCredentials.js');
            const credentials = await (deps.getStripeCredentials || getStripeCredentials)(feeToken.tenant_id, 'membership');
            if (!credentials?.secret_key) throw new Error('Membership card payments are unavailable');
            const Stripe = (await import('stripe')).default;
            return new Stripe(credentials.secret_key);
          },
        };
        try {
          if (action === 'release_vouchers') {
            if (voucherSettlement?.monthly_snapshot) {
              const { releaseMembershipVoucherMonthly } = await import('../../../_lib/membershipVoucherMonthly.js');
              return res.json(await releaseMembershipVoucherMonthly(supabase, feeToken, voucherSettlement, {
                getStripe: creditDeps.getStripe, gc: deps.gc,
              }));
            }
            const stripe = voucherSettlement?.provider_attempted_at ? await creditDeps.getStripe() : null;
            return res.json(await releaseMembershipVoucherSettlement(supabase, feeToken, voucherSettlement, stripe));
          }
          if (action === 'confirm_payment') {
            if (!voucherSettlement || req.body.paymentIntentId !== voucherSettlement.provider_payment_id) {
              return res.status(409).json({ error: 'Payment does not match the saved credit commitment' });
            }
            const stripe = await creditDeps.getStripe();
            const pi = await stripe.paymentIntents.retrieve(req.body.paymentIntentId);
            return res.json(await completeMembershipVoucherSettlement(supabase, feeToken, voucherSettlement, pi, creditDeps));
          }
          if (!['create_payment', 'complete_with_vouchers', 'retry_voucher_accounting', 'start_monthly_card', 'start_direct_debit'].includes(action)) {
            return res.status(409).json({ error: voucherSettlement
              ? 'An upfront credit purchase is in progress. Complete it or cancel its payment before changing method.'
              : 'Personal credit currently supports upfront payment only. Remove the credit quote before choosing a monthly plan.' });
          }
          if (action === 'retry_voucher_accounting' && voucherSettlement?.state !== 'committed') {
            return res.status(409).json({ error: 'Only a completed funded purchase can retry its accounting.' });
          }
          const quoteResult = await supabase.from('membership_voucher_quote').select('*')
            .eq('id', voucherSettlement?.quote_id || req.body.voucherQuoteId)
            .eq('fee_token_id', feeToken.id).eq('tenant_id', feeToken.tenant_id).single();
          if (quoteResult.error || !quoteResult.data) throw new Error('Saved membership credit quote is unavailable');
          const acceptedQuote = quoteResult.data.quote;
          const acceptedMode = acceptedQuote.paymentMode || 'stripe_upfront';
          if (formVoucherMode && acceptedMode !== formVoucherMode) throw new Error('Credit quote does not match the saved form payment method');
          if (memberStart && memberStart.paymentMode !== acceptedMode) throw new Error('Credit quote does not match the saved membership payment mode');
          if (acceptedMode !== 'stripe_upfront' && action !== (acceptedMode === 'stripe_monthly' ? 'start_monthly_card' : 'start_direct_debit')
              && !(acceptedQuote.cashMinor === 0 && ['complete_with_vouchers','retry_voucher_accounting'].includes(action))) {
            throw new Error('Continue with the monthly payment method accepted in this credit quote');
          }
          if (acceptedMode === 'stripe_upfront' && ['start_monthly_card','start_direct_debit'].includes(action)) {
            throw new Error('Review a monthly credit quote before setting up monthly payments');
          }
          if (!voucherSettlement) {
            creditDeps.authority = await resolveMembershipVoucherAuthority(supabase, feeToken, req, deps.voucherAuthority);
            if (await checkApprovalBlocked()) return res.status(403).json({ error: 'Membership fee approval is required.' });
            const annualEligibility = await annualRenewalGate();
            if (!annualEligibility.eligible) return res.status(409).json({ error: annualEligibility.message, code: annualEligibility.code });
            const { annualPaymentBlockedByOpenPlan } = await import('../../membership/monthly-card.js');
            const blocked = isMemberToken ? await annualPaymentBlockedByOpenPlan({ db: supabase, tenantId: feeToken.tenant_id,
              memberId: feeToken.member_id, yearLabel: feeToken.membership_year }) : null;
            if (blocked) return res.status(409).json({ error: 'A monthly plan already exists; do not pay upfront.', code: 'open_plan_exists' });
          }
          const settlement = voucherSettlement || await reserveMembershipVoucherSettlement(supabase, feeToken, req.body.voucherQuoteId, creditDeps);
          if (acceptedMode === 'stripe_upfront') {
            return res.json(await startMembershipVoucherPayment(supabase, feeToken, settlement, creditDeps));
          }
          const { prepareMembershipVoucherMonthly } = await import('../../../_lib/membershipVoucherMonthly.js');
          fundedMonthlySetup = await prepareMembershipVoucherMonthly(supabase, feeToken, settlement);
          feeToken.history_record_id = fundedMonthlySetup.settlement.history_record_id;
          if (settlement.funding.remainingMinor === 0) {
            return res.json(await completeMembershipVoucherSettlement(supabase, feeToken, fundedMonthlySetup.settlement, null, creditDeps));
          }
        } catch (error) {
          return res.status(409).json({ error: error.message, code: 'membership_credit_reconciliation_required' });
        }
      }
      if (req.body.voucherIds?.length) {
        return res.status(409).json({ error: 'Review and accept a saved membership credit quote before paying.' });
      }
      try { assertMemberStartAction(feeToken, action); } catch (error) {
        return res.status(error.status || 409).json({ error: error.message, code: error.code || 'member_start_snapshot_invalid' });
      }
      if (action === 'select_payment_method') {
        const paymentMode = req.body.paymentMode;
        if (!memberStart || !SELF_SERVICE_START_MODES.includes(paymentMode)) {
          return res.status(400).json({ error: 'Select an offered self-service payment method.', code: 'invalid_payment_method' });
        }
        if (memberStart.paymentMode === 'member_choice') {
          const option = (await choiceOptions()).find(p => p.mode === paymentMode);
          if (!option) return res.status(409).json({ error: 'This payment method was not offered in the confirmed purchase.', code: 'payment_method_not_offered' });
          if (!option.available) return res.status(503).json({ error: option.reason, code: 'payment_method_unavailable' });
          if (await checkApprovalBlocked()) return res.status(403).json({ error: 'Membership fee approval is required before selecting a payment method.' });
          const eligibility = await annualRenewalGate();
          if (!eligibility.eligible) return res.status(409).json({ error: eligibility.message, code: eligibility.code });
        }
        const { data, error } = await supabase.rpc('select_member_start_payment_method', {
          p_token_id: feeToken.id, p_payment_mode: paymentMode,
        });
        if (error) return res.status(['42883', 'PGRST202', '42P01'].includes(error.code) ? 503 : 409).json({
          error: ['42883', 'PGRST202', '42P01'].includes(error.code)
            ? 'The reviewed member-choice database migration is required.' : error.message,
          code: ['42883', 'PGRST202', '42P01'].includes(error.code) ? 'migration_required' : 'member_start_selection_conflict',
        });
        return res.json({ success: true, ...data, reload: true });
      }
      if (isReminderToken && ['start_direct_debit', 'start_monthly_card'].includes(action)) {
        return res.status(409).json({ code: 'renewal_upfront_only', error: 'This renewal link supports upfront payment only. Please contact your administrator about monthly payment plans.' });
      }
      if (action === 'submit_po' && !poAvailable) {
        return res.status(409).json({ code: 'renewal_po_requires_invoice', error: 'A purchase order cannot activate this renewal. Please contact your administrator to arrange an invoice.' });
      }

      // Task #1112 — confirm_payment must be able to recover a stuck-paid
      // token (status='paid' but no history row). Skip the "already paid"
      // short-circuit for that action and let its own idempotency probe
      // (further down) decide whether to return success or surface a 409.
      if (feeToken.status === 'paid' && action !== 'confirm_payment') {
        return res.status(400).json({ error: 'This membership fee has already been paid' });
      }

      if (action === 'submit_po') {
        const annualEligibility = await annualRenewalGate();
        if (!annualEligibility.eligible) {
          return res.status(409).json({ error: annualEligibility.message, code: annualEligibility.code, lifecycle: annualEligibility.lifecycle });
        }
        const { poNumber } = req.body;
        if (!poNumber || !poNumber.trim()) {
          return res.status(400).json({ error: 'Purchase order number is required' });
        }

        if (await checkApprovalBlocked()) {
          return res.status(400).json({ error: 'Fees have not yet been approved. Please contact your administrator.' });
        }

        const { error: updateError } = await supabase
          .from('membership_fee_token')
          .update({
            po_number: poNumber.trim(),
            status: 'po_submitted',
            updated_at: new Date().toISOString(),
          })
          .eq('id', feeToken.id);

        if (updateError) {
          console.error('[Public Fee] Error updating PO:', updateError);
          return res.status(500).json({ error: 'Failed to save purchase order number' });
        }

        let poSyncWarning = null;
        const invoicingTable = isMemberToken ? 'member_membership_invoicing' : 'organisation_membership_invoicing';
        const entityColumn = isMemberToken ? 'member_id' : 'organization_id';
        const entityId = isMemberToken ? feeToken.member_id : feeToken.organization_id;
        try {
          try {
            await supabase.rpc('exec_sql', {
              sql_text: `
                ALTER TABLE ${invoicingTable} ADD COLUMN IF NOT EXISTS purchase_order_number TEXT;
                ALTER TABLE ${invoicingTable} ADD COLUMN IF NOT EXISTS membership_year TEXT;
                ALTER TABLE ${invoicingTable} ADD COLUMN IF NOT EXISTS po_source TEXT;
              `
            });
          } catch (colErr) {
            console.warn('[Public Fee] exec_sql unavailable for column ensure:', colErr?.message || colErr);
          }

          const { data: existingInvoicing, error: lookupErr } = await supabase
            .from(invoicingTable)
            .select('id')
            .eq('tenant_id', feeToken.tenant_id)
            .eq(entityColumn, entityId)
            .eq('membership_year', feeToken.membership_year)
            .maybeSingle();

          if (lookupErr) {
            console.error('[Public Fee] Error looking up invoicing row:', lookupErr);
            poSyncWarning = 'PO number saved on token but could not sync to admin invoicing tab. The admin may need to add the purchase_order_number column manually.';
          } else if (existingInvoicing) {
            const { error: updErr } = await supabase
              .from(invoicingTable)
              .update({ purchase_order_number: poNumber.trim(), po_source: 'member', updated_at: new Date().toISOString() })
              .eq('id', existingInvoicing.id);
            if (updErr) {
              console.error('[Public Fee] Error updating PO on invoicing row:', updErr);
              poSyncWarning = 'PO number saved on token but failed to sync to admin invoicing tab.';
            }
          } else {
            const { error: insErr } = await supabase
              .from(invoicingTable)
              .insert({
                tenant_id: feeToken.tenant_id,
                [entityColumn]: entityId,
                membership_year: feeToken.membership_year,
                invoicing_mode: 'manual',
                purchase_order_number: poNumber.trim(),
                po_source: 'member',
              });
            if (insErr) {
              console.error('[Public Fee] Error inserting invoicing row with PO:', insErr);
              poSyncWarning = 'PO number saved on token but failed to sync to admin invoicing tab.';
            }
          }
        } catch (syncErr) {
          console.error('[Public Fee] Error syncing PO to invoicing:', syncErr);
          poSyncWarning = 'PO number saved on token but could not sync to admin invoicing tab.';
        }

        // Update the original debt, even if the active provider has changed.
        let xeroPoWarning = null;
        if (invoiceReference) {
          try {
            const { getAccountingProviderByName } = await import('../../../_lib/accountingProvider.js');
            const _provider = getAccountingProviderByName(invoiceReference.provider);
            const reference = `Membership ${feeToken.membership_year} - PO: ${poNumber.trim()}`;
            const xeroResult = await _provider.pushPurchaseOrder({
              appTenantId: feeToken.tenant_id,
              xeroInvoiceId: invoiceReference.invoiceId,
              invoiceId: invoiceReference.invoiceId,
              purchaseOrderNumber: reference,
              contextLabel: 'Public Fee PO',
            });
            if (!xeroResult.xeroUpdated && xeroResult.xeroError) {
              xeroPoWarning = `PO saved but could not be pushed to the invoice: ${xeroResult.xeroError}`;
            }
          } catch (xeroErr) {
            console.error('[Public Fee] Xero PO push failed:', xeroErr.message);
            xeroPoWarning = 'PO saved but could not be pushed to the invoice.';
          }
        }

        // Mirror PO onto the membership history record so admin views show it.
        if (feeToken.history_record_id) {
          try {
            await supabase
              .from(isMemberToken ? 'member_membership_history' : 'organisation_membership_history')
              .update({ purchase_order_number: poNumber.trim() })
              .eq('id', feeToken.history_record_id)
              .eq('tenant_id', feeToken.tenant_id)
              .eq(entityColumn, entityId);
          } catch (histErr) {
            console.warn('[Public Fee] history PO update failed:', histErr.message);
          }
        }

        // Invoice IDs can collide across providers. Scope generic references
        // by provider, while retaining genuine legacy Xero purchase support.
        if (invoiceReference) {
          const invoiceId = String(invoiceReference.invoiceId);
          for (const invoiceColumn of invoiceReference.provider === 'xero'
            ? ['accounting_invoice_id', 'xero_invoice_id'] : ['accounting_invoice_id']) {
            try {
              let purchaseQuery = supabase
                .from('training_fund_purchase')
                .update({ purchase_order_number: poNumber.trim(), po_to_follow: false })
                .eq('tenant_id', feeToken.tenant_id)
                .eq(invoiceColumn, invoiceId)
                .eq('payment_method', 'invoice');
              purchaseQuery = invoiceColumn === 'accounting_invoice_id'
                ? purchaseQuery.eq('accounting_provider', invoiceReference.provider)
                : purchaseQuery.or('accounting_provider.is.null,accounting_provider.eq.xero');
              const { error: tfpErr } = await purchaseQuery;
              if (tfpErr) {
                console.warn(`[Public Fee] Failed to apply PO to linked training fund purchases (${invoiceColumn}):`, tfpErr.message || tfpErr);
              }
            } catch (tfpErr) {
              console.warn(`[Public Fee] Failed to apply PO to linked training fund purchases (${invoiceColumn}):`, tfpErr?.message || tfpErr);
            }
          }
        }

        try {
          const poNoteContent = `[Membership Fee - PO Submitted] Purchase order ${poNumber.trim()} submitted via fee link for ${feeToken.membership_year}.${invoiceReference?.invoiceNumber ? ` Invoice: ${invoiceReference.invoiceNumber}.` : ''}`;
          if (isMemberToken) {
            await supabase.from('member_note').insert({
              member_id: feeToken.member_id,
              created_by: null,
              content: poNoteContent,
            });
          } else {
            await supabase.from('organization_note').insert({
              organization_id: feeToken.organization_id,
              member_id: null,
              content: poNoteContent,
              attachments: [],
            });
          }
        } catch {}

        const response = {
          success: true,
          message: 'Purchase order number submitted successfully',
          invoiceProvider: invoiceReference?.provider || null,
          invoiceNumber: invoiceReference?.invoiceNumber || null,
          invoiceUrl: invoiceReference?.onlineInvoiceUrl || null,
          xeroInvoiceNumber: invoiceReference?.invoiceNumber || null,
          xeroOnlineInvoiceUrl: invoiceReference?.onlineInvoiceUrl || null,
        };
        if (poSyncWarning) response.warning = poSyncWarning;
        if (xeroPoWarning) response.accountingWarning = response.xeroWarning = xeroPoWarning;
        return res.json(response);
      }

      if (action === 'create_payment') {
        if (!isMemberToken && !feeToken.history_record_id && !savedFeeSimulation(feeToken)) {
          return res.status(409).json({
            code: 'new_member_incentive_review_required',
            error: 'Original organisation payment terms are unavailable. Ask an administrator to issue a new fee quote before paying.',
          });
        }
        if (await checkApprovalBlocked()) {
          return res.status(400).json({ error: 'Fees have not yet been approved for payment. Please contact your administrator.' });
        }
        const annualEligibility = await annualRenewalGate();
        if (!annualEligibility.eligible) {
          return res.status(409).json({ error: annualEligibility.message, code: annualEligibility.code, lifecycle: annualEligibility.lifecycle });
        }
        let reservedTerm = null;
        try {
          reservedTerm = await reserveRollingFeePayment(supabase, feeToken);
          if (reservedTerm) {
            const { error } = await supabase.from('membership_fee_token')
              .update({ history_record_id: reservedTerm.id })
              .eq('id', feeToken.id).eq('tenant_id', feeToken.tenant_id);
            if (error) throw new Error(`Could not link membership reservation: ${error.message}`);
            feeToken.history_record_id = reservedTerm.id;
          }
        } catch (error) {
          return res.status(409).json({ error: error.message, code: 'rolling_payment_conflict' });
        }

        // Double-payment guard (provider-independent): an open monthly plan
        // agreement (card OR Direct Debit) for this membership year blocks
        // the one-off annual PaymentIntent, or the member could pay annually
        // while the plan keeps charging monthly.
        if (isMemberToken) {
          const { annualPaymentBlockedByOpenPlan } = await import('../../membership/monthly-card.js');
          const blocked = await annualPaymentBlockedByOpenPlan({
            db: supabase,
            tenantId: feeToken.tenant_id,
            memberId: feeToken.member_id,
            yearLabel: feeToken.membership_year,
          });
          if (blocked) {
            return res.status(409).json({
              error: 'A monthly payment plan already exists for this membership year. Please continue with the plan, or contact your administrator to cancel it before paying annually.',
              code: 'open_plan_exists',
              provider: blocked.provider,
            });
          }
        }

        const { getStripeCredentials, findOrCreateStripeCustomer } = await import('../../../_lib/stripeCredentials.js');
        const Stripe = (await import('stripe')).default;

        const stripeCredentials = await (deps.getStripeCredentials || getStripeCredentials)(feeToken.tenant_id, 'membership');
        if (!stripeCredentials?.secret_key) {
          return res.status(503).json({ error: 'Payment processing is not available' });
        }

        const stripe = deps.stripe || new Stripe(stripeCredentials.secret_key);
        const tokenBreakdown = feeToken.cost_breakdown || {};
        const chargeTotal = tokenBreakdown.totalWithVat || parseFloat(feeToken.final_cost);
        const amount = Math.round(chargeTotal * 100);
        if ((reservedTerm || feeToken.cost_breakdown?.renewalQuote)
            && (feeToken.stripe_payment_intent_id || reservedTerm?.stripe_payment_intent_id)) {
          const { retrieveTenantPaymentIntent } = await import('../../../_lib/stripeCredentials.js');
          const recovered = await (deps.retrieveTenantPaymentIntent || retrieveTenantPaymentIntent)(feeToken.tenant_id, 'membership',
            feeToken.stripe_payment_intent_id || reservedTerm?.stripe_payment_intent_id);
          const existingIntent = recovered?.paymentIntent || recovered?.payment_intent || recovered;
          if (!existingIntent?.id || existingIntent.status === 'canceled'
              || existingIntent.amount !== amount
              || existingIntent.metadata?.token_id !== feeToken.id) {
            return res.status(409).json({ error: 'The saved membership payment needs review; a second payment has not been created' });
          }
          return res.json({ clientSecret: existingIntent.client_secret, paymentIntentId: existingIntent.id });
        }
        if (reservedTerm) {
          if (feeToken.stripe_payment_attempted_at
              && Date.now() - new Date(feeToken.stripe_payment_attempted_at).getTime() > 23 * 60 * 60 * 1000) {
            return res.status(409).json({ error: 'The previous payment setup has an unknown outcome and needs review; a second payment has not been created' });
          }
          if (!feeToken.stripe_payment_attempted_at) {
            const { error } = await supabase.from('membership_fee_token')
              .update({ stripe_payment_attempted_at: new Date().toISOString() })
              .eq('id', feeToken.id).eq('tenant_id', feeToken.tenant_id)
              .is('stripe_payment_attempted_at', null);
            if (error) return res.status(503).json({ error: 'Could not reserve the payment setup attempt; no payment has been started' });
          }
        }
        const STRIPE_MIN_CENTS = { gbp: 30, usd: 50, eur: 50, aud: 50, nzd: 50 };
        const cur = (feeToken.currency || 'GBP').toLowerCase();
        const minCents = STRIPE_MIN_CENTS[cur] || 50;
        if (amount < minCents) {
          return res.status(400).json({ error: `Amount is below the minimum charge for ${cur.toUpperCase()}` });
        }

        let payerName = memberDisplayName;
        if (!isMemberToken) {
          const { data: org } = await supabase
            .from('organization')
            .select('name')
            .eq('id', feeToken.organization_id)
            .single();
          payerName = org?.name || 'Organisation';
        }

        const stripeCustomer = feeToken.recipient_email
          ? await findOrCreateStripeCustomer(stripe, {
              email: feeToken.recipient_email,
              name: payerName || undefined,
              metadata: isMemberToken
                ? { tenant_id: feeToken.tenant_id, member_id: feeToken.member_id, member_name: payerName || '' }
                : { tenant_id: feeToken.tenant_id, organization_id: feeToken.organization_id, organization_name: payerName || '' },
            })
          : null;

        const paymentIntent = await createGuardedPortalMembershipIntent(supabase, stripe, {
          tenantId: feeToken.tenant_id, memberId: feeToken.member_id, organizationId: feeToken.organization_id,
          token: feeToken,
          membershipYear: feeToken.membership_year, sourceKey: `fee:${feeToken.id}`,
          providerIdempotencyKey: reservedTerm ? `rolling-fee-payment:${feeToken.tenant_id}:${reservedTerm.id}`
            : feeToken.cost_breakdown?.renewalQuote ? `renewal-fee-payment:${feeToken.tenant_id}:${feeToken.id}`
              : `membership-fee-payment:${feeToken.tenant_id}:${feeToken.id}`,
        }, {
          amount,
          currency: (feeToken.currency || 'GBP').toLowerCase(),
          customer: stripeCustomer?.id || undefined,
          receipt_email: feeToken.recipient_email || undefined,
          metadata: {
            token_id: feeToken.id,
            ...(isMemberToken
              ? { member_id: feeToken.member_id }
              : { organization_id: feeToken.organization_id }),
            membership_year: feeToken.membership_year,
            tenant_id: feeToken.tenant_id,
          },
          description: `Membership fee for ${payerName || 'Member'} - ${feeToken.membership_year}`,
        });

        const { error: paymentLinkError } = await supabase
          .from('membership_fee_token')
          .update({
            stripe_payment_intent_id: paymentIntent.id,
            stripe_client_secret: paymentIntent.client_secret,
            updated_at: new Date().toISOString(),
          })
          .eq('id', feeToken.id);
        if (paymentLinkError) {
          return res.status(503).json({ error: 'Payment setup needs reconciliation before it can be opened; please retry without starting another payment' });
        }

        return res.json({
          clientSecret: paymentIntent.client_secret,
          paymentIntentId: paymentIntent.id,
        });
      }

      if (action === 'confirm_payment') {
        // A succeeded payment completes the bought quote, not today's offer.
        const annualEligibility = savedFeeSimulation(feeToken)
          ? { eligible: true } : await annualRenewalGate();
        if (!annualEligibility.eligible) {
          return res.status(409).json({ error: annualEligibility.message, code: annualEligibility.code, lifecycle: annualEligibility.lifecycle });
        }
        // -----------------------------------------------------------------
        // Task #1112 — Hardened confirm_payment flow.
        //
        // Failure-mode policy (documented per task spec): on any error
        // between Stripe capture and history-row insert, the system AUTO-
        // REFUNDS the Stripe payment and resets the fee token so the user
        // can retry from scratch. We deliberately do NOT leave a paid
        // token without a backing history row.
        //
        // Sequencing (was: token→paid, then sim, then insert):
        //   1. Verify Stripe PI succeeded + amount matches.
        //   2. Stamp the PI onto the token (status still pending) so a
        //      refund/cron can recover even if this process dies mid-flow.
        //   3. Run the simulator. If success=false → log full error+steps
        //      at error level, auto-refund, clear PI, return 500.
        //   4. Insert the history row.
        //   5. Only NOW flip the token to status='paid'.
        //   6. Attempt to create/apply the accounting invoice. Failures
        //      here are NOT silently swallowed — the history row is
        //      flagged with accounting_sync_status='failed' +
        //      accounting_sync_error and the API response carries a
        //      warning so the admin UI can show a retry affordance.
        //
        // Idempotency (was: only checked history_history.stripe_payment_intent_id):
        //   The new probe consults BOTH the history table AND the fee
        //   token. A stuck-paid token (status='paid', PI set, no history
        //   row) returns 409 with a recovery hint instead of silently
        //   re-running the entire flow.
        // -----------------------------------------------------------------

        const { paymentIntentId } = req.body;
        if (!paymentIntentId) {
          return res.status(400).json({ error: 'paymentIntentId is required' });
        }

        const historyTable = isMemberToken ? 'member_membership_history' : 'organisation_membership_history';
        const noteTable = isMemberToken ? 'member_note' : 'organization_note';

        // Idempotency probe — by history row first (the original path).
        const { data: existingByPI } = await supabase
          .from(historyTable)
          .select('id, payment_status')
          .eq('stripe_payment_intent_id', paymentIntentId)
          .eq('tenant_id', feeToken.tenant_id)
          .eq(isMemberToken ? 'member_id' : 'organization_id', isMemberToken ? feeToken.member_id : feeToken.organization_id)
          .maybeSingle();

        if (existingByPI?.payment_status === 'paid' && !isReminderToken && !memberStart) {
          console.log(`[Public Fee] Idempotent return: history row already exists for PI ${paymentIntentId}`);
          if (feeToken.status !== 'paid') {
            await supabase.from('membership_fee_token').update({ status: 'paid', paid_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', feeToken.id);
          }
          return res.json({ success: true, already_processed: true, recordCreated: true, message: 'Payment already confirmed' });
        }

        // Idempotency probe — token already paid with this PI but no
        // history row. This is the stuck-token state. Surface it loudly
        // instead of silently re-driving Stripe verification + simulator
        // on every retry.
        if (!isReminderToken && !memberStart && feeToken.status === 'paid' && feeToken.stripe_payment_intent_id === paymentIntentId) {
          console.error(`[Public Fee] STUCK TOKEN: token ${feeToken.id} is paid with PI ${paymentIntentId} but no history row exists. Manual recovery required (admin can run scripts/backfill-stuck-membership-fee-tokens.mjs).`);
          return res.status(409).json({
            error: 'This payment was received but the membership record was not created. The administrator has been notified and will resolve this within one business day; please do not retry.',
            stuckTokenId: feeToken.id,
          });
        }

        if (await checkApprovalBlocked()) {
          return res.status(400).json({ error: 'Fees have not yet been approved for payment. Please contact your administrator.' });
        }

        const { retrieveTenantPaymentIntent } = await import('../../../_lib/stripeCredentials.js');

        // Task #3278 — mode-flip resilient PI lookup. If the tenant's
        // stripe_mode_membership flipped mid-session (the live incident on
        // 2026-07-31), the PI lives in the other mode's Stripe account;
        // retrieve it there rather than failing resource_missing after the
        // card was charged.
        let retrieved;
        try {
          retrieved = await (deps.retrieveTenantPaymentIntent || retrieveTenantPaymentIntent)(feeToken.tenant_id, 'membership', paymentIntentId);
        } catch (retrieveErr) {
          console.error(`[MEMBERSHIP-CONFIRM-FAILURE] [Public Fee] Could not retrieve PI ${paymentIntentId} in either Stripe mode (tenant ${feeToken.tenant_id}, token ${feeToken.id}): ${retrieveErr.message}`);
          return res.status(500).json({ error: 'We could not verify your payment with Stripe. If your card was charged (you received a Stripe receipt), your membership will be reconciled automatically — please do not pay again. Otherwise, please retry.' });
        }
        if (!retrieved) {
          return res.status(503).json({ error: 'Payment verification not available' });
        }
        const { paymentIntent, stripe } = retrieved;

        if (paymentIntent.status !== 'succeeded') {
          return res.status(400).json({ error: 'Payment has not been completed', status: paymentIntent.status });
        }

        // From here on the charge HAS succeeded — rejections must be logged
        // distinctly and must tell the payer the money was taken and will be
        // reconciled (Task #3278), never imply the payment failed.
        const confirmFailure = (reason, extra = {}) => {
          console.error(`[MEMBERSHIP-CONFIRM-FAILURE] [Public Fee] Succeeded PI ${paymentIntentId} could not be recorded: ${reason}`, JSON.stringify({ tenantId: feeToken.tenant_id, tokenId: feeToken.id, memberId: feeToken.member_id || null, organizationId: feeToken.organization_id || null, ...extra }));
          return res.status(400).json({
            error: 'Your card payment was successful and you will receive a Stripe receipt, but we could not finish updating your membership record automatically. It will be reconciled by the administrator shortly — please do NOT pay again.',
            paymentSucceeded: true,
            reason,
          });
        };

        // Task #3278 — a re-initialised fee page stamps a NEWER PI onto the
        // token; a payer completing the OLDER (or a concurrent) PI must not
        // be rejected after their card was charged. Trust the PI's own
        // metadata binding instead of the last-stamped id.
        if (paymentIntent.metadata?.token_id !== feeToken.id) {
          return confirmFailure('PI metadata token_id does not match this fee token', { piTokenId: paymentIntent.metadata?.token_id, stampedPI: feeToken.stripe_payment_intent_id });
        }

        const confirmBreakdown = feeToken.cost_breakdown || {};
        const confirmTotal = confirmBreakdown.totalWithVat || parseFloat(feeToken.final_cost);
        const expectedAmount = Math.round(confirmTotal * 100);
        if (paymentIntent.amount !== expectedAmount) {
          return confirmFailure(`amount mismatch: expected ${expectedAmount}, PI charged ${paymentIntent.amount}`);
        }

        if (isReminderToken || memberStart) {
          const { recordSucceededMembershipPaymentIntent } = await import('../../../_lib/membershipPaymentReconciliation.js');
          const result = await recordSucceededMembershipPaymentIntent({
            tenantId: feeToken.tenant_id, paymentIntent,
            baseUrl: req.headers.host ? `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}` : '',
            source: 'public_reminder_fee_confirm',
          }, { db: supabase, ...deps.reconciliation });
          if (!['recorded', 'already-recorded', 'raced', 'accounting-pending'].includes(result.status)) {
            return confirmFailure(result.detail || 'The captured membership payment needs reconciliation');
          }
          const pending = result.status === 'accounting-pending';
          const reference = await resolveFeeTokenInvoiceReference(supabase, feeToken);
          return res.json({
            success: true, recordCreated: true, already_processed: existingByPI?.payment_status === 'paid',
            invoiceProvider: reference?.provider || null, invoiceNumber: reference?.invoiceNumber || null,
            invoiceUrl: reference?.onlineInvoiceUrl || null,
            xeroInvoiceNumber: reference?.invoiceNumber || null, xeroOnlineInvoiceUrl: reference?.onlineInvoiceUrl || null,
            accountingSyncError: pending ? (result.detail || 'Invoice accounting is pending reconciliation.') : null,
            warning: pending ? 'Your payment was received and your membership is recorded, but invoice accounting is pending reconciliation. Please do not pay again.' : null,
            message: 'Payment confirmed successfully',
          });
        }

        // Task #1112 — stamp the PI on the token (status still pending) so
        // any subsequent failure path can locate this payment for refund/
        // recovery. DO NOT flip status to 'paid' yet — that only happens
        // after the history row has been successfully inserted below.
        await supabase
          .from('membership_fee_token')
          .update({
            stripe_payment_intent_id: paymentIntentId,
            updated_at: new Date().toISOString(),
          })
          .eq('id', feeToken.id);

        const acceptedSimulation = savedFeeSimulation(feeToken);
        if (!acceptedSimulation && !isMemberToken && !feeToken.history_record_id) {
          return confirmFailure('Original organisation payment terms are unavailable; administrator review is required. Do not pay again.');
        }
        const { simulateMembershipForOrg, simulateMembershipForMember } = await import('../../../_lib/membershipSimulation.js');
        const simResult = acceptedSimulation || (isMemberToken
          ? await simulateMembershipForMember(feeToken.tenant_id, feeToken.member_id, {
              source: 'stripe-payment',
              mode: 'manual',
              targetYear: feeToken.membership_year,
            })
          : await simulateMembershipForOrg(feeToken.tenant_id, feeToken.organization_id, {
              source: 'stripe-payment',
              mode: 'manual',
              targetYear: feeToken.membership_year,
            }));

        // Task #1112 — explicit handling of simResult.success === false.
        // Previously this dropped through to the (recordCreated=false)
        // branch which returned success:true with no history row + no
        // invoice — silent loss. We now auto-refund (consistent with the
        // history-insert failure path further down) and surface a 500.
        if (!simResult.success) {
          // Task #3278 — no auto-refund: the charge succeeded, and the
          // Stripe membership webhook / reconcile cron will record the
          // payment from the token snapshot. Refunding here would race
          // the webhook and could produce a refunded-but-paid membership.
          // Keep the PI stamped on the token so reconciliation can find it.
          return confirmFailure(`simulation failed during confirm: ${simResult.error || 'unknown'}`, { simSteps: simResult.steps });
        }

        let recordCreated = false;
        let historyRecord = null;
        if (simResult.success && simResult.existingRecord) {
          // Cron-created path (Task #990): a history record already exists
          // (created by the auto-renewal cron). Load it and stamp the Stripe
          // PI for traceability so confirm-payment is idempotent against
          // existing-record tokens too.
          try {
            const { data: existing } = await supabase
              .from(historyTable)
              .select('*')
              .eq('id', feeToken.history_record_id || '00000000-0000-0000-0000-000000000000')
              .eq('tenant_id', feeToken.tenant_id)
              .eq(isMemberToken ? 'member_id' : 'organization_id', isMemberToken ? feeToken.member_id : feeToken.organization_id)
              .maybeSingle();
            historyRecord = existing
              || (await supabase
                .from(historyTable)
                .select('*')
                .eq('tenant_id', feeToken.tenant_id)
                .eq(isMemberToken ? 'member_id' : 'organization_id', isMemberToken ? feeToken.member_id : feeToken.organization_id)
                .eq('membership_year', feeToken.membership_year)
                .maybeSingle()).data;
            if (historyRecord && (historyRecord.payment_status === 'paid' || historyRecord.paid_at)
                && historyRecord.stripe_payment_intent_id !== paymentIntentId) {
              return confirmFailure('The linked renewal was already paid by another payment');
            }
            if (historyRecord && !historyRecord.stripe_payment_intent_id) {
              await supabase
                .from(historyTable)
                .update({ payment_method: historyRecord.term_key ? historyRecord.payment_method : 'stripe', stripe_payment_intent_id: paymentIntentId })
                .eq('id', historyRecord.id).eq('tenant_id', feeToken.tenant_id);
            }
            recordCreated = !!historyRecord;
          } catch (linkErr) {
            console.warn('[Public Fee] Could not link existing history record:', linkErr.message);
          }
        }
        if (simResult.success && !simResult.existingRecord) {
          if (!acceptedSimulation && !isMemberToken) {
            return confirmFailure('Original organisation payment terms are unavailable; cannot create history from current pricing.');
          }
          // If the token snapshot includes add-on lines, its final_cost /
          // totals are addon-inclusive — store the record with the token's
          // totals and the "add-on line(s) included." marker so any later
          // invoicing path knows not to add them again.
          const cbForRecord = feeToken.cost_breakdown || {};
          const tokenAddons = Array.isArray(cbForRecord.addonLines) ? cbForRecord.addonLines : [];
          const { data: insertedRecord, error: insertError } = await supabase
            .from(historyTable)
            .insert({
              ...membershipIncentiveSnapshot(simResult),
              ...(feeTokenCommitment(feeToken) || {}),
              tenant_id: feeToken.tenant_id,
              ...(isMemberToken
                ? { member_id: feeToken.member_id }
                : { organization_id: feeToken.organization_id }),
              membership_year: simResult.membershipYear.label,
              config_id: simResult.config?.id || null,
              xero_project_code: acceptedSimulation ? acceptedSimulation.xeroProjectCode || null : feeToken.cost_breakdown?.xeroProjectCode || null,
              band_id: simResult.matchedBand?.id || null,
              tier_label: simResult.tierLabel,
              field_value: simResult.fieldValue,
              annual_cost: simResult.annualCost,
              prorata_cost: simResult.prorataCost,
              free_period_discount: simResult.freeDiscount || 0,
              rollover_discount: simResult.rolloverDiscount || 0,
              custom_discount_total: simResult.customDiscountTotal || 0,
              custom_discount_details: simResult.customDiscountDetails?.length > 0 ? simResult.customDiscountDetails : null,
              final_cost: parseFloat(feeToken.final_cost),
              currency: feeToken.currency || 'GBP',
              billing_period: simResult.billingPeriod || 'annual',
              purchase_order_number: feeToken.po_number || null,
              vat_rate_percent: simResult.vatRatePercent || null,
              vat_amount: tokenAddons.length > 0
                ? (cbForRecord.vatAmount || 0)
                : (simResult.vatAmount || 0),
              total_with_vat: tokenAddons.length > 0
                ? (cbForRecord.totalWithVat || parseFloat(feeToken.final_cost))
                : (simResult.totalWithVat || parseFloat(feeToken.final_cost)),
              year_number: simResult.yearNumber || null,
              prorata_days: simResult.prorataDays || null,
              free_period_days_applied: simResult.freePeriodDaysApplied || 0,
              override_applied: simResult.overrideApplied || false,
              override_type: simResult.overrideType || null,
              payment_method: 'stripe',
              stripe_payment_intent_id: paymentIntentId,
              status: 'active',
              ...renewalQuoteActivationFields(feeToken),
              ...(feeTokenCommitment(feeToken)
                ? (await import('../../../_lib/formMembershipPaymentQuote.js')).formPaymentActivationFields(feeTokenCommitment(feeToken))
                : {}),
              notes: `Payment received via Stripe (${paymentIntentId}). Fee link: ${token.substring(0, 8)}...${tokenAddons.length > 0 ? ` ${tokenAddons.length} add-on line(s) included.` : ''}`,
            })
            .select()
            .single();

          if (!insertError) {
            recordCreated = true;
            historyRecord = insertedRecord;
          } else if (insertError.code === '23505') {
            console.log(`[Public Fee] Duplicate constraint hit for PI ${paymentIntentId} - already processed`);
            recordCreated = true;
          } else {
            // Task #3278 — no auto-refund: the charge succeeded and the
            // Stripe membership webhook / reconcile cron will record it
            // (reconstructing the row from the token if needed). Refunding
            // would race the webhook and could produce a refunded-but-paid
            // membership. Keep the PI stamped on the token for recovery.
            console.error(`[MEMBERSHIP-CONFIRM-FAILURE] [Public Fee] History insert failed after succeeded PI ${paymentIntentId}: ${insertError.message}`, JSON.stringify({ tenantId: feeToken.tenant_id, tokenId: feeToken.id, code: insertError.code }));
            return res.status(500).json({
              error: 'Your card payment was successful and you will receive a Stripe receipt, but we could not finish updating your membership record automatically. It will be reconciled by the administrator shortly — please do NOT pay again.',
              paymentSucceeded: true,
            });
          }
        }

        // Task #1112 — history row is now safely persisted (or already
        // existed). NOW we can flip the token to 'paid'. Doing this
        // earlier would have left the token in a misleading state if any
        // of the steps above failed.
        if (recordCreated && feeToken.status !== 'paid') {
          await supabase
            .from('membership_fee_token')
            .update({
              status: 'paid',
              paid_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq('id', feeToken.id);
        }

        let xeroInvoice = null;
        let accountingSyncError = null;
        if (recordCreated) {
          try {
            if (isReminderToken) {
              // The recorder below owns all reminder accounting, including
              // webhook-first creation and retries through its durable journal.
            } else if (invoiceReference) {
              // Cron-created invoice already exists (Task #990). Apply the
              // Stripe payment to it instead of minting a duplicate. Route
              // through the provider facade so the same flow works for both
              // Xero and QuickBooks (the column is named xero_invoice_id for
              // legacy reasons, but holds whichever provider's invoice id
              // was minted by the cron).
              const { getAccountingProviderByName, buildInvoiceColumnUpdate } = await import('../../../_lib/accountingProvider.js');
              const provider = getAccountingProviderByName(invoiceReference.provider);
              xeroInvoice = await provider.applyStripePaymentToInvoice({
                appTenantId: feeToken.tenant_id,
                invoiceId: invoiceReference.invoiceId,
                xeroInvoiceId: invoiceReference.invoiceId,
                stripePaymentIntentId: paymentIntentId,
              });
              if (xeroInvoice?.online_invoice_url) {
                try {
                  await supabase
                    .from('membership_fee_token')
                    .update({ accounting_online_invoice_url: xeroInvoice.online_invoice_url,
                      ...(invoiceReference.provider === 'xero' ? { xero_online_invoice_url: xeroInvoice.online_invoice_url } : {}),
                      updated_at: new Date().toISOString() })
                    .eq('id', feeToken.id);
                } catch {}
              }
              if (historyRecord && !historyRecord.xero_invoice_id && !historyRecord.accounting_invoice_id) {
                try {
                  await supabase
                    .from(historyTable)
                    .update(buildInvoiceColumnUpdate({
                      invoice_id: invoiceReference.invoiceId,
                      invoice_number: invoiceReference.invoiceNumber,
                      provider: provider.name,
                    }))
                    .eq('id', historyRecord.id);
                } catch {}
              }
            } else if (await (async () => {
              // Task #3633: a history row linked to a per-instalment monthly
              // plan gets one small invoice per collection — never an annual
              // invoice. FAIL CLOSED: if the mode can't be verified, withhold
              // the invoice (the reconcile cron re-checks later) rather than
              // risk double-invoicing.
              const { annualInvoiceSuppressionDecision } = await import('../../../_lib/membershipInstalmentInvoicing.js');
              const decision = await annualInvoiceSuppressionDecision(historyRecord);
              if (decision.indeterminate) {
                console.error('[Public Fee] Invoicing-mode check failed — annual invoice withheld:', decision.error);
                accountingSyncError = `annual invoice withheld — could not verify invoicing mode: ${decision.error}`;
              }
              return decision.suppress;
            })()) {
              console.log('[Public Fee] Annual invoice suppressed (per-instalment monthly plan or unverifiable mode)');
            } else {
              const { getAccountingProvider, buildInvoiceColumnUpdate } = await import('../../../_lib/accountingProvider.js');
              let invoicingName;
              let invoicingEmail;
              let invoicingAddress;
              if (isMemberToken) {
                const { resolveInvoiceAddress } = await import('../../../_lib/invoiceAddressResolver.js');
                invoicingName = memberDisplayName || 'Member';
                invoicingEmail = tokenMember?.email || null;
                invoicingAddress = await resolveInvoiceAddress(supabase, simResult.config, feeToken.member_id, 'member');
              } else {
                const { data: org } = await supabase
                  .from('organization')
                  .select('name, invoicing_address, invoicing_email')
                  .eq('id', feeToken.organization_id)
                  .single();
                invoicingName = org?.name || 'Organisation';
                invoicingEmail = org?.invoicing_email || null;
                invoicingAddress = org?.invoicing_address;
              }

              const reference = feeToken.po_number
                ? `Membership ${feeToken.membership_year} - PO: ${feeToken.po_number}`
                : `Membership ${feeToken.membership_year}`;

              // If the token's totals include add-on lines, the invoice must
              // itemise them: membership fee line = final_cost minus the
              // add-on subtotal, add-ons as their own extra line items.
              let invoiceAddonLines = [];
              let invoiceMembershipCost = parseFloat(feeToken.final_cost);
              if (!isMemberToken && Array.isArray(feeToken.cost_breakdown?.addonLines) && feeToken.cost_breakdown.addonLines.length > 0) {
                try {
                  const { loadAddonLines, computeAddonTotals } = await import('../../../_lib/membershipAddons.js');
                  const storedAddons = await loadAddonLines(feeToken.tenant_id, feeToken.organization_id, feeToken.membership_year);
                  if (storedAddons.length > 0) {
                    const storedTotals = computeAddonTotals(storedAddons);
                    invoiceAddonLines = storedAddons;
                    invoiceMembershipCost = Math.max(0, Math.round((invoiceMembershipCost - storedTotals.subtotal) * 100) / 100);
                  }
                } catch {}
              }

              const _provider = await getAccountingProvider(feeToken.tenant_id);
              const { buildExtraLineItems: _buildExtra } = await import('../../../_lib/membershipAddons.js');
              xeroInvoice = await _provider.createMembershipInvoice({
                appTenantId: feeToken.tenant_id,
                organizationId: feeToken.member_id ? undefined : feeToken.organization_id,
                organizationName: invoicingName,
                invoicingEmail,
                invoicingAddress,
                membershipYear: feeToken.membership_year,
                tierLabel: feeToken.tier_label,
                finalCost: invoiceMembershipCost,
                currency: feeToken.currency || 'GBP',
                reference,
                vatRate: simResult.taxType || simResult.matchedBand?.vat_rate || null,
                xeroProjectCode: acceptedSimulation ? acceptedSimulation.xeroProjectCode || null : feeToken.cost_breakdown?.xeroProjectCode || null,
                nominalCode: await (await import('../../../_lib/membershipNominalCode.js'))
                  .resolveMembershipNominalCode(supabase, feeToken.tenant_id, simResult),
                markAsPaid: true,
                stripePaymentIntentId: paymentIntentId,
                invoiceDescription: simResult.config?.invoice_description || null,
                extraLineItems: _buildExtra(invoiceAddonLines),
              });
              if (xeroInvoice && invoiceAddonLines.length > 0) {
                try {
                  const { processTrainingFundAddons } = await import('../../../_lib/membershipAddons.js');
                  await processTrainingFundAddons({
                    tenantId: feeToken.tenant_id,
                    organizationId: feeToken.organization_id,
                    invoice: xeroInvoice,
                    addonLines: invoiceAddonLines,
                  });
                } catch (tfErr) {
                  console.error('[Public Fee] Training fund add-on processing failed (non-fatal):', tfErr.message);
                }
              }
              // Task #1017 — persist invoice id/number on the history row so
              // the inline reconciliation below (and the cron, if it falls
              // through) can locate it.
              if (xeroInvoice && historyRecord) {
                try {
                  await supabase
                    .from(historyTable)
                    .update(buildInvoiceColumnUpdate({
                      invoice_id: xeroInvoice.invoice_id,
                      invoice_number: xeroInvoice.invoice_number,
                      provider: _provider.name,
                    }))
                    .eq('id', historyRecord.id);
                } catch {}
              }
            }
          } catch (xeroErr) {
            // Task #1112 — was previously logged and silently swallowed.
            // The membership payment is captured AND the history row is
            // persisted; only the accounting-side invoice failed. Flag
            // the history row so the admin UI can show a warning + retry
            // button instead of pretending everything succeeded.
            console.error('[Public Fee] Accounting invoice failed for PI ' + paymentIntentId + ':', xeroErr);
            accountingSyncError = xeroErr?.message || String(xeroErr) || 'Unknown accounting provider error';
            if (historyRecord?.id) {
              try {
                await supabase
                  .from(historyTable)
                  .update({
                    accounting_sync_status: 'failed',
                    accounting_sync_error: accountingSyncError.slice(0, 1000),
                  })
                  .eq('id', historyRecord.id);
              } catch (flagErr) {
                console.error('[Public Fee] Failed to flag accounting_sync_status on history row:', flagErr.message);
              }
            }
          }

          // Task #1017 — fire workflow immediately for both the pre-created
          // invoice path AND the newly-created-on-confirm path. The helper
          // is idempotent and a no-op when the row is already in a terminal
          // payment state.
          if (isReminderToken || historyRecord?.term_key) {
            try {
              const { recordSucceededMembershipPaymentIntent } = await import('../../../_lib/membershipPaymentReconciliation.js');
              const result = await recordSucceededMembershipPaymentIntent({
                tenantId: feeToken.tenant_id,
                paymentIntent,
                baseUrl: req.headers.host ? `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}` : '',
                source: 'public_rolling_fee_confirm',
              }, {
                db: supabase,
                ...(!isReminderToken && xeroInvoice && !accountingSyncError ? { applyPayment: async () => xeroInvoice } : {}),
              });
              if (result.status === 'accounting-pending') {
                accountingSyncError = result.detail || 'Your payment is recorded, but invoice accounting is pending reconciliation.';
              } else if (!['recorded', 'already-recorded', 'raced'].includes(result.status)) {
                return confirmFailure(result.detail || 'The captured membership payment needs reconciliation');
              }
            } catch (error) {
              return confirmFailure(`The captured membership payment needs reconciliation: ${error.message}`);
            }
          } else if (xeroInvoice && historyRecord?.id) {
            try {
              const { reconcileMembershipInvoicePayment } = await import('../../../_lib/membershipPaymentReconciliation.js');
              // Task #3253 — pass the request-derived base URL so the
              // membership-paid workflow can mint {{set_password_url}} links.
              const reconcileBaseUrl = req.headers.host
                ? `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}`
                : '';
              await reconcileMembershipInvoicePayment({
                table: historyTable,
                recordId: historyRecord.id,
                baseUrl: reconcileBaseUrl,
              });
            } catch (reconcileErr) {
              console.warn('[Public Fee] inline payment reconciliation failed (non-fatal):', reconcileErr.message);
            }
          }

          if (xeroInvoice && historyRecord && !isMemberToken) {
            try {
              const { sendMembershipInvoiceEmail } = await import('../../../_lib/membershipInvoiceEmail.js');
              const { data: emailOrg } = await supabase
                .from('organization')
                .select('name')
                .eq('id', feeToken.organization_id)
                .single();

              const tokenBreakdownForEmail = feeToken.cost_breakdown || {};
              await sendMembershipInvoiceEmail({
                tenantId: feeToken.tenant_id,
                organizationId: feeToken.organization_id,
                organizationName: emailOrg?.name || 'Organisation',
                membershipYear: feeToken.membership_year,
                finalCost: parseFloat(feeToken.final_cost),
                currency: feeToken.currency || 'GBP',
                tierLabel: feeToken.tier_label,
                xeroInvoiceNumber: xeroInvoice.invoice_number,
                xeroInvoiceId: xeroInvoice.invoice_id,
                historyRecordId: historyRecord.id,
                vatAmount: tokenBreakdownForEmail.vatAmount || 0,
                totalWithVat: tokenBreakdownForEmail.totalWithVat || parseFloat(feeToken.final_cost),
                onlineInvoiceUrl: xeroInvoice.online_invoice_url || null,
                tierConfig: simResult?.config,
              });
            } catch (emailErr) {
              console.error('[Public Fee] Invoice email failed (non-fatal):', emailErr.message);
            }
          }
          // Member tokens: Stripe's receipt_email already covers the payment
          // receipt; the tenant invoice email templates/recipients are
          // organisation-shaped, so we skip the separate invoice email here.
        }

        try {
          const invoiceNote = xeroInvoice
            ? ` Accounting invoice${xeroInvoice.invoice_number ? ` ${xeroInvoice.invoice_number}` : ''} recorded.`
            : recordCreated ? ` Accounting invoice could not be created${accountingSyncError ? ` (${accountingSyncError})` : ''}; flagged for admin retry.` : '';
          const paymentNoteContent = `[Membership Fee - Stripe Payment] Payment received for ${feeToken.membership_year}. Amount: ${feeToken.currency} ${parseFloat(confirmTotal).toFixed(2)}${confirmBreakdown.vatAmount > 0 ? ` (incl. VAT ${parseFloat(confirmBreakdown.vatAmount).toFixed(2)})` : ''}. Stripe PI: ${paymentIntentId}.${invoiceNote}`;
          if (isMemberToken) {
            await supabase.from('member_note').insert({
              member_id: feeToken.member_id,
              created_by: null,
              content: paymentNoteContent,
            });
          } else {
            await supabase.from('organization_note').insert({
              organization_id: feeToken.organization_id,
              member_id: null,
              content: paymentNoteContent,
              attachments: [],
            });
          }
        } catch {}

        return res.json({
          success: true,
          recordCreated,
          xeroInvoice: xeroInvoice ? { invoice_number: xeroInvoice.invoice_number } : null,
          invoiceProvider: xeroInvoice?.provider || invoiceReference?.provider || null,
          invoiceNumber: xeroInvoice?.invoice_number || invoiceReference?.invoiceNumber || null,
          invoiceUrl: xeroInvoice?.online_invoice_url || invoiceReference?.onlineInvoiceUrl || null,
          xeroInvoiceNumber: xeroInvoice?.invoice_number || invoiceReference?.invoiceNumber || null,
          xeroOnlineInvoiceUrl: xeroInvoice?.online_invoice_url || invoiceReference?.onlineInvoiceUrl || null,
          accountingSyncError: accountingSyncError || null,
          warning: accountingSyncError
            ? 'Your payment was received and your membership is recorded, but the accounting invoice could not be generated automatically. The administrator has been notified and will issue it manually.'
            : null,
          message: 'Payment confirmed successfully',
        });
      }

      // Task #3211 — start GoCardless Direct Debit set-up from the public
      // fee page. Authorised by possession of the fee token (member tokens
      // only). Mirrors POST /api/membership/direct-debit action=start, with
      // one difference: a workflow-recorded (unpaid, non-DD) history row for
      // the year is ADOPTED (linked to the agreement and switched to
      // direct_debit) rather than refused.
      if (action === 'start_direct_debit') {
        if (!isMemberToken || !tokenMember) {
          return res.status(400).json({ error: 'Direct Debit is only available for individual memberships' });
        }

        if (await checkApprovalBlocked()) {
          return res.status(403).json({ error: 'Your membership fees are awaiting approval. Please try again once they have been approved.' });
        }

        const { getGocardlessCredentials } = await import('../../../_lib/gocardlessCredentials.js');
        const creds = await (deps.getGocardlessCredentials || getGocardlessCredentials)(feeToken.tenant_id);
        if (!creds?.accessToken) {
          return res.status(400).json({ error: 'Direct Debit is not available for this organisation' });
        }

        const { simulateMembershipForMember } = await import('../../../_lib/membershipSimulation.js');
        const simResult = savedFeeSimulation(feeToken) || await simulateMembershipForMember(feeToken.tenant_id, feeToken.member_id, {
          source: 'fee-token-dd',
          mode: 'manual',
          targetYear: feeToken.membership_year,
        });
        if (!simResult.success) {
          return res.status(400).json({ error: simResult.error || 'Could not calculate membership fees' });
        }
        const {
          resolveDdOffer,
          isMonthlyConsentPolicyCurrent,
          buildAgreementSnapshot,
          newDdConsentScheduleError,
          buildMonthlyBillingRequest,
          monthlyBillingRequestFingerprint,
          findReusableMandate,
          ensureSubscriptionForAgreement,
          activateMembershipForAgreement,
          classifyMonthlyConsentAgreement,
          monthlyConsentReplacementKey,
          rotateStaleMonthlyConsentAgreement,
          claimMonthlyConsentAgreement,
          attachMonthlyConsentFlow,
          isAgreementMandateActive,
        } = await import('../../../_lib/gocardlessDirectDebit.js');
        const offer = resolveDdOffer(simResult);
        if (!offer) {
          return res.status(400).json({ error: 'Monthly Direct Debit is not available for this membership' });
        }

        const yearLabel = simResult.membershipYear?.label || feeToken.membership_year;

        let { data: existingHistory } = await supabase
          .from('member_membership_history')
          .select('id, status, payment_status, payment_method, billing_agreement_id, stripe_payment_intent_id')
          .eq('tenant_id', feeToken.tenant_id)
          .eq('member_id', feeToken.member_id)
          .eq('membership_year', yearLabel)
          .maybeSingle();
        if (existingHistory && (existingHistory.payment_status === 'paid' || existingHistory.stripe_payment_intent_id)) {
          return res.status(400).json({ error: 'Membership for this year has already been paid' });
        }

        // Double-payment guard (Task #3620): an open monthly-card plan for
        // this year blocks starting a Direct Debit plan.
        {
          const { findOpenAgreementForYear } = await import('../../membership/monthly-card.js');
          const openOther = await findOpenAgreementForYear({ tenantId: feeToken.tenant_id, memberId: feeToken.member_id, yearLabel, db: supabase });
          if (openOther && openOther.provider === 'stripe') {
            return res.status(400).json({ error: 'A monthly card payment plan is already set up for this membership year' });
          }
        }

        const { gocardlessForTenant, buildIdempotencyKey } = await import('../../../_lib/gocardless.js');
        const { STATUS } = await import('../../../_lib/gocardlessState.js');
        const { sendDdLifecycleEmail } = await import('../../../_lib/gocardlessDdEmails.js');
        const { markRenewalConfirmed } = await import('../../../_lib/gocardlessDdRenewals.js');

        const baseIdempotencyKey = buildIdempotencyKey('dd-agree', feeToken.tenant_id, feeToken.member_id, yearLabel,
          ...(fundedMonthlySetup ? [fundedMonthlySetup.settlement.id] : []));
        const replacementKey = monthlyConsentReplacementKey(baseIdempotencyKey);

        const { data: replacementAgreement } = await supabase
          .from('membership_billing_agreements')
          .select('*')
          .eq('idempotency_key', replacementKey)
          .maybeSingle();
        const { data: originalAgreement } = replacementAgreement ? { data: null } : await supabase
          .from('membership_billing_agreements')
          .select('*')
          .eq('idempotency_key', baseIdempotencyKey)
          .maybeSingle();
        const existingAgreement = replacementAgreement || originalAgreement;
        let idempotencyKey = baseIdempotencyKey;
        let staleAgreement = null;
        let unstartedAgreement = null;
        if (existingAgreement) {
          if ([STATUS.PAYMENT_SETUP_REQUIRED, STATUS.MANDATE_PENDING].includes(existingAgreement.status)
              && !isMonthlyConsentPolicyCurrent(existingAgreement, offer)) {
            return res.status(409).json({ error: 'This Direct Debit setup has different saved terms. Review or cancel it before starting a new authorisation.', code: 'DD_CONSENT_CHANGED' });
          }
          const consent = classifyMonthlyConsentAgreement(existingAgreement);
          const reusableMandateRecovery = existingAgreement.status === STATUS.MANDATE_PENDING
            && !!existingAgreement.gocardless_mandate_id
            && !existingAgreement.gocardless_billing_request_id;
          if (consent.resumable || reusableMandateRecovery) {
            idempotencyKey = existingAgreement.idempotency_key;
            unstartedAgreement = existingAgreement;
          } else if (consent.kind === 'current_unstarted') {
            idempotencyKey = existingAgreement.idempotency_key;
            unstartedAgreement = existingAgreement;
          } else if (!consent.rotatable) {
            return res.json({ agreementId: existingAgreement.id, status: existingAgreement.status, resumed: true });
          } else {
            idempotencyKey = replacementKey;
            staleAgreement = existingAgreement;
          }
        }

        const gcClient = deps.gc || await gocardlessForTenant(feeToken.tenant_id);
        const reusable = (staleAgreement || unstartedAgreement)
          ? null
          : await findReusableMandate({ tenantId: feeToken.tenant_id, memberId: feeToken.member_id, db: supabase });
        let snapshot = unstartedAgreement?.metadata?.dd || fundedMonthlySetup?.snapshot || feeToken.cost_breakdown?.membershipVoucherRequote?.monthlySnapshot || buildAgreementSnapshot({
            offer,
            simResult,
            includeBillingRequestPayment: false,
            billingRequestMode: reusable ? 'reused_mandate' : 'mandate_only',
          });

        snapshot = formVoucherMonthlySnapshot(snapshot, formVoucherElection);
        const scheduleError = newDdConsentScheduleError(snapshot);
        if (scheduleError) return res.status(400).json(scheduleError);
        if (!fundedMonthlySetup) await claimMembershipFeePayment(supabase, feeToken, 'start_direct_debit');
        if (fundedMonthlySetup) {
          const attempt = await supabase.from('membership_voucher_settlement').update({
            state: 'provider_pending', provider_attempted_at: fundedMonthlySetup.settlement.provider_attempted_at || new Date().toISOString(),
          }).eq('id', fundedMonthlySetup.settlement.id).eq('state', 'reserved');
          if (attempt.error) throw new Error('Could not persist Direct Debit setup attempt');
        }
        const agreementInsert = {
          ...(snapshot.commitment || {}),
          ...(formVoucherElection ? { membership_successor_election_id: formVoucherElection.id } : {}),
          tenant_id: feeToken.tenant_id,
          member_id: feeToken.member_id,
          agreement_type: 'member',
          status: STATUS.PAYMENT_SETUP_REQUIRED,
          idempotency_key: idempotencyKey,
          environment: creds.environment || 'sandbox',
          metadata: { dd: snapshot, ...(memberStart ? { member_start: memberStart } : {}), ...(snapshot.commitment?.term_key ? { commitment: snapshot.commitment } : {}) },
        };
        if (reusable) {
          agreementInsert.gocardless_mandate_id = reusable.mandateId;
          agreementInsert.gocardless_customer_id = reusable.customerId;
          agreementInsert.status = STATUS.MANDATE_PENDING;
        }
        const rotatedAgreement = staleAgreement
          ? await rotateStaleMonthlyConsentAgreement({
              db: supabase,
              agreement: staleAgreement,
              replacementIdempotencyKey: idempotencyKey,
              snapshot,
              gc: gcClient,
            })
          : unstartedAgreement;
        const claim = rotatedAgreement
          ? { agreement: rotatedAgreement, created: false }
          : await claimMonthlyConsentAgreement({ db: supabase, agreementInsert });
        let agreement = claim.agreement;
        if (agreement.tenant_id !== feeToken.tenant_id || agreement.member_id !== feeToken.member_id || agreement.organization_id) {
          return res.status(409).json({ error: 'The saved billing agreement does not match this fee link owner' });
        }
        snapshot = agreement.metadata?.dd;
        idempotencyKey = agreement.idempotency_key;
        if (snapshot.commitment?.term_key && !(formVoucherElection && fundedMonthlySetup)) {
          try {
            existingHistory = await reserveRollingMonthlyHistory(supabase, agreement, snapshot, simResult);
          } catch (error) {
            return res.status(409).json({ error: error.message });
          }
        }

        let authorisationUrl = null;
        if (!agreement.gocardless_mandate_id) {
          const existingConsent = classifyMonthlyConsentAgreement(agreement);
          if (existingConsent.resumable) {
            authorisationUrl = agreement.redirect_url;
          } else {
            const billingRequest = await gcClient.createBillingRequest({
            idempotencyKey: buildIdempotencyKey(
              'dd-br',
              feeToken.tenant_id,
              feeToken.member_id,
              yearLabel,
              idempotencyKey,
              monthlyBillingRequestFingerprint(snapshot),
            ),
            ...buildMonthlyBillingRequest({
              snapshot,
              metadata: { tenant_id: feeToken.tenant_id, member_id: feeToken.member_id, membership_year: yearLabel },
            }),
          });
          const proto = req.headers['x-forwarded-proto'] || 'https';
          const host = req.headers['x-forwarded-host'] || req.headers.host;
          const origin = host ? `${proto}://${host}` : null;
            const flow = await gcClient.createBillingRequestFlow({
            billingRequestId: billingRequest.id,
            redirectUri: origin ? `${origin}/membership-fees/${token}?dd=complete` : undefined,
            exitUri: origin ? `${origin}/membership-fees/${token}?dd=cancelled` : undefined,
            idempotencyKey: buildIdempotencyKey(
              'dd-brf',
              feeToken.tenant_id,
              feeToken.member_id,
              yearLabel,
              idempotencyKey,
              billingRequest.id,
            ),
            prefilledCustomer: {
              email: tokenMember.email || undefined,
              given_name: tokenMember.first_name || undefined,
              family_name: tokenMember.last_name || undefined,
            },
          });
            agreement = await attachMonthlyConsentFlow({
              db: supabase,
              agreement,
              billingRequest,
              flow,
            });
            authorisationUrl = agreement.redirect_url;
          }
        }

        if (!existingHistory) {
          const { error: histErr } = await supabase.from('member_membership_history').insert({
            ...(snapshot.commitment || {}),
            tenant_id: feeToken.tenant_id,
            member_id: feeToken.member_id,
            membership_year: yearLabel,
            config_id: simResult.config?.id || null,
            xero_project_code: savedFeeSimulation(feeToken)?.xeroProjectCode || feeToken.cost_breakdown?.xeroProjectCode || null,
            band_id: simResult.matchedBand?.id || null,
            tier_label: simResult.tierLabel,
            field_value: simResult.fieldValue,
            annual_cost: simResult.annualCost,
            final_cost: snapshot.final_cost,
            currency: offer.currency,
            billing_period: 'monthly_direct_debit',
            vat_rate_percent: simResult.vatRatePercent || null,
            vat_amount: snapshot.vat_amount,
            total_with_vat: snapshot.plan_total,
            payment_method: 'direct_debit',
            status: 'pending_payment_setup',
            payment_status: 'unpaid',
            billing_agreement_id: agreement.id,
            notes: `Monthly Direct Debit: ${offer.instalmentCount} x ${offer.currency} ${offer.monthlyAmount}`,
          });
          if (histErr) {
            console.error('[Public Fee] Failed to create DD membership history row:', histErr);
            return res.status(500).json({ error: 'Failed to record membership' });
          }
        } else {
          // Adopt the workflow-recorded fee row: link the agreement and
          // switch its payment method so DD activation/webhooks find it via
          // billing_agreement_id. The already-raised accounting invoice (if
          // any) stays attached; a note records the switch for finance.
          const { error: linkErr } = await supabase
            .from('member_membership_history')
            .update({
              billing_agreement_id: agreement.id,
              payment_method: 'direct_debit',
              billing_period: 'monthly_direct_debit',
            })
            .eq('id', existingHistory.id);
          if (linkErr) {
            console.error('[Public Fee] Failed to link DD agreement onto existing history row:', linkErr);
            return res.status(500).json({ error: 'Failed to record membership' });
          }
          try {
            await supabase.from('member_note').insert({
              member_id: feeToken.member_id,
              created_by: null,
              content: `[Membership Fee - Direct Debit] Member started monthly Direct Debit set-up via fee link for ${yearLabel} (${offer.instalmentCount} x ${offer.currency} ${offer.monthlyAmount}).${feeToken.xero_invoice_number ? ` Existing invoice ${feeToken.xero_invoice_number} remains attached.` : ''}`,
            });
          } catch {}
        }

        await (deps.sendDdLifecycleEmail || sendDdLifecycleEmail)('setup_started', agreement, { db: supabase });
        if (!memberStart) await markRenewalConfirmed({ tenantId: feeToken.tenant_id, memberId: feeToken.member_id, yearLabel, newAgreementId: agreement.id });

        if (agreement.gocardless_mandate_id) {
          if (!await isAgreementMandateActive(agreement, { gc: gcClient })) {
            return res.json({ agreementId: agreement.id, status: agreement.status, resumed: true });
          }
          const subResult = await ensureSubscriptionForAgreement(agreement, { db: supabase, gc: gcClient });
          const actResult = await activateMembershipForAgreement(agreement, { trigger: 'mandate_active', db: supabase });
          await (deps.sendDdLifecycleEmail || sendDdLifecycleEmail)('mandate_active', agreement, {
            db: supabase,
            extraContext: { firstChargeDate: subResult.plan?.next_charge_date || subResult.plan?.start_date || null },
          });
          return res.json({
            agreementId: agreement.id,
            reusedMandate: true,
            subscriptionCreated: subResult.created,
            activation: actResult.detail,
          });
        }

        return res.json({ authorisationUrl, flowId: agreement.gocardless_billing_request_flow_id || null, environment: agreement.environment || 'sandbox', agreementId: agreement.id });
      }

      // Task #3620 — start a monthly-card (Stripe subscription) plan from the
      // public fee page. Authorised by possession of the fee token (member
      // tokens only). Mirrors start_direct_debit, including adopting a
      // workflow-recorded unpaid history row.
      if (action === 'start_monthly_card') {
        if (!isMemberToken || !tokenMember) {
          return res.status(400).json({ error: 'Monthly card payment is only available for individual memberships' });
        }
        if (await checkApprovalBlocked()) {
          return res.status(403).json({ error: 'Your membership fees are awaiting approval. Please try again once they have been approved.' });
        }

        const { getStripeCredentials, findOrCreateStripeCustomer } = await import('../../../_lib/stripeCredentials.js');
        const stripeCredentials = await (deps.getStripeCredentials || getStripeCredentials)(feeToken.tenant_id, 'membership');
        if (!stripeCredentials?.secret_key) {
          return res.status(400).json({ error: 'Card payment is not available for this organisation' });
        }

        const { simulateMembershipForMember } = await import('../../../_lib/membershipSimulation.js');
        const simResult = savedFeeSimulation(feeToken) || await simulateMembershipForMember(feeToken.tenant_id, feeToken.member_id, {
          source: 'fee-token-card-monthly',
          mode: 'manual',
          targetYear: feeToken.membership_year,
        });
        if (!simResult.success) {
          return res.status(400).json({ error: simResult.error || 'Could not calculate membership fees' });
        }
        const { resolveCardMonthlyOffer, buildCardAgreementSnapshot, CARD_PLAN_KIND } = await import('../../../_lib/stripeMonthlyCard.js');
        const offer = resolveCardMonthlyOffer(simResult);
        if (!offer) {
          return res.status(400).json({ error: 'Monthly card payment is not available for this membership' });
        }

        const yearLabel = simResult.membershipYear?.label || feeToken.membership_year;

        let { data: existingHistory } = await supabase
          .from('member_membership_history')
          .select('id, status, payment_status, payment_method, billing_agreement_id, stripe_payment_intent_id')
          .eq('tenant_id', feeToken.tenant_id)
          .eq('member_id', feeToken.member_id)
          .eq('membership_year', yearLabel)
          .maybeSingle();
        if (existingHistory && (existingHistory.payment_status === 'paid' || existingHistory.stripe_payment_intent_id)) {
          return res.status(400).json({ error: 'Membership for this year has already been paid' });
        }

        // Double-payment guard: an open DD agreement for this year blocks card.
        {
          const { findOpenAgreementForYear } = await import('../../membership/monthly-card.js');
          const openOther = await findOpenAgreementForYear({ tenantId: feeToken.tenant_id, memberId: feeToken.member_id, yearLabel, db: supabase });
          if (openOther && openOther.provider !== 'stripe') {
            return res.status(400).json({ error: 'A monthly Direct Debit plan is already set up for this membership year' });
          }
        }

        const { STATUS } = await import('../../../_lib/gocardlessState.js');
        const idempotencyKey = `card-agree:${feeToken.tenant_id}:${feeToken.member_id}:${yearLabel}${fundedMonthlySetup ? `:credit:${fundedMonthlySetup.settlement.id}` : ''}`;

        const { data: existingAgreement } = await supabase
          .from('membership_billing_agreements')
          .select('*')
          .eq('idempotency_key', idempotencyKey)
          .maybeSingle();
        if (existingAgreement && (!feeTokenCommitment(feeToken) || existingAgreement.redirect_url
            || existingAgreement.status !== STATUS.PAYMENT_SETUP_REQUIRED)) {
          if (existingAgreement.status === STATUS.PAYMENT_SETUP_REQUIRED && existingAgreement.redirect_url) {
            return res.json({ checkoutUrl: existingAgreement.redirect_url, agreementId: existingAgreement.id, resumed: true });
          }
          return res.json({ agreementId: existingAgreement.id, status: existingAgreement.status, resumed: true });
        }

        const snapshot = formVoucherMonthlySnapshot(existingAgreement?.metadata?.card || fundedMonthlySetup?.snapshot || feeToken.cost_breakdown?.membershipVoucherRequote?.monthlySnapshot || buildCardAgreementSnapshot({ offer, simResult }), formVoucherElection);
        if (fundedMonthlySetup) {
          if (!existingAgreement?.stripe_checkout_session_id && fundedMonthlySetup.settlement.provider_attempted_at
              && Date.now() - Date.parse(fundedMonthlySetup.settlement.provider_attempted_at) > 23 * 60 * 60 * 1000) {
            throw new Error('Previous monthly card setup has an uncertain outcome; reconcile it before starting another checkout');
          }
          const attempt = await supabase.from('membership_voucher_settlement').update({
            state: 'provider_pending', provider_attempted_at: fundedMonthlySetup.settlement.provider_attempted_at || new Date().toISOString(),
          }).eq('id', fundedMonthlySetup.settlement.id).eq('state', 'reserved');
          if (attempt.error) throw new Error('Could not persist monthly card setup attempt');
        }
        if (memberStart && existingAgreement && !existingAgreement.redirect_url
            && Date.now() - Date.parse(existingAgreement.created_at || snapshot.accepted_at) >= 20 * 60 * 60 * 1000) {
          return res.status(409).json({ code: 'member_start_checkout_reconciliation_required',
            error: 'The previous card checkout has an unconfirmed outcome and requires reconciliation. No second checkout has been created.' });
        }
        const Stripe = (await import('stripe')).default;
        const stripe = deps.stripe || new Stripe(stripeCredentials.secret_key);
        const environment = stripeCredentials.secret_key.startsWith('sk_test_') ? 'test' : 'live';
        let rollingAgreement = null;
        if (snapshot.commitment?.term_key) {
          try {
            const { assertMonthlyCollectionsWithinTerm } = await import('../../../_lib/rollingMonthlyRenewal.js');
            assertMonthlyCollectionsWithinTerm(snapshot,
              memberStart ? new Date(`${snapshot.deferred_billing?.first_charge_date || memberStart.termStart}T00:00:00Z`) > new Date()
                ? `${snapshot.deferred_billing?.first_charge_date || memberStart.termStart}T00:00:00Z` : new Date() : new Date(),
              snapshot.instalment_count || offer.instalmentCount);
          } catch (error) {
            return res.status(409).json({ error: error.message, code: 'monthly_collection_outside_commitment' });
          }
          rollingAgreement = existingAgreement;
          if (rollingAgreement && (rollingAgreement.tenant_id !== feeToken.tenant_id
              || rollingAgreement.member_id !== feeToken.member_id || rollingAgreement.organization_id)) {
            return res.status(409).json({ error: 'The saved card agreement does not match this fee link owner' });
          }
          if (!rollingAgreement) {
            const { data, error } = await supabase.from('membership_billing_agreements').insert({
              ...snapshot.commitment,
              ...(formVoucherElection ? { membership_successor_election_id: formVoucherElection.id } : {}),
              tenant_id: feeToken.tenant_id,
              member_id: feeToken.member_id,
              agreement_type: 'member',
              provider: 'stripe',
              status: STATUS.PAYMENT_SETUP_REQUIRED,
              idempotency_key: idempotencyKey,
              environment,
              metadata: { card: snapshot, commitment: snapshot.commitment, ...(memberStart ? { member_start: memberStart } : {}) },
            }).select('*').single();
            if (error) return res.status(409).json({ error: 'Another payment setup already reserves this term. Please reload to continue.' });
            rollingAgreement = data;
          }
          try {
            if (!(formVoucherElection && fundedMonthlySetup)) existingHistory = await reserveRollingMonthlyHistory(supabase, rollingAgreement, snapshot, simResult);
          } catch (error) {
            return res.status(409).json({ error: error.message });
          }
        }

        if (!fundedMonthlySetup) await claimMembershipFeePayment(supabase, feeToken, 'start_monthly_card');
        const customer = await findOrCreateStripeCustomer(stripe, {
          email: tokenMember.email,
          name: [tokenMember.first_name, tokenMember.last_name].filter(Boolean).join(' ') || undefined,
          metadata: { tenant_id: feeToken.tenant_id, member_id: feeToken.member_id },
        });

        const proto = req.headers['x-forwarded-proto'] || 'https';
        const host = req.headers['x-forwarded-host'] || req.headers.host;
        const origin = host ? `${proto}://${host}` : '';

        let session;
        const { deferredCardCheckoutOptions } = await import('../../../_lib/stripeDeferredCardTerms.js');
        const deferredOptions = memberStart ? deferredCardCheckoutOptions(snapshot) : {};
        try {
          session = await stripe.checkout.sessions.create({
            mode: 'subscription',
            // Membership dues are not a Managed Payments digital product. Keep
            // this on the tenant's direct Stripe subscription integration.
            managed_payments: { enabled: false },
            ...(memberStart && snapshot.deferred_billing ? {
              payment_method_collection: deferredOptions.payment_method_collection,
              payment_method_types: deferredOptions.payment_method_types,
            } : {}),
            customer: customer?.id || undefined,
            customer_email: customer ? undefined : (tokenMember.email || undefined),
            line_items: [{
              quantity: 1,
              price_data: {
                currency: (snapshot.currency || 'GBP').toLowerCase(),
                unit_amount: snapshot.monthly_amount_minor,
                recurring: { interval: 'month' },
                product_data: {
                  name: `Membership ${yearLabel || ''}`.trim(),
                  description: `${snapshot.instalment_count} monthly cash instalments of ${snapshot.currency} ${(snapshot.monthly_amount_minor / 100).toFixed(2)}${
                    snapshot.voucher_funding ? `; gross membership ${snapshot.currency} ${(snapshot.voucher_funding.gross_minor / 100).toFixed(2)}, voucher funding ${snapshot.currency} ${(snapshot.voucher_funding.credit_minor / 100).toFixed(2)} (this term only)`
                      : ` (total ${snapshot.currency} ${Number(snapshot.plan_total).toFixed(2)})`}`,
                },
              },
            }],
            metadata: { kind: CARD_PLAN_KIND, tenant_id: feeToken.tenant_id, member_id: feeToken.member_id, membership_year: yearLabel || '',
              ...(memberStart ? { agreement_id: rollingAgreement.id } : {}) },
            subscription_data: {
              // Stripe-side finite-billing boundary (see api/membership/monthly-card.js):
              // 15 days past the final (Nth) monthly invoice, safely before an N+1th.
              ...(!memberStart ? { cancel_at: snapshot.commitment?.membership_renewal_date
                ? Math.floor(new Date(`${snapshot.commitment.membership_renewal_date}T00:00:00Z`).getTime() / 1000)
                : (() => {
                const d = new Date();
                d.setUTCMonth(d.getUTCMonth() + (offer.instalmentCount - 1));
                d.setUTCDate(d.getUTCDate() + 15);
                return Math.floor(d.getTime() / 1000);
              })() } : deferredOptions.subscription_data),
              metadata: { kind: CARD_PLAN_KIND, tenant_id: feeToken.tenant_id, member_id: feeToken.member_id, membership_year: yearLabel || '',
                ...(memberStart ? { agreement_id: rollingAgreement.id } : {}) },
            },
            success_url: `${origin}/membership-fees/${token}?card=success`,
            cancel_url: `${origin}/membership-fees/${token}?card=cancelled`,
          }, rollingAgreement ? { idempotencyKey: `rolling-fee-checkout:${rollingAgreement.id}` }
            : fundedMonthlySetup ? { idempotencyKey: `membership-credit-checkout:${fundedMonthlySetup.settlement.id}` } : undefined);
        } catch (err) {
          console.error('[Public Fee] Card checkout session creation failed:', err.message);
          return res.status(502).json({ error: 'Could not start card checkout. Please try again.' });
        }

        const { data: agreement, error: agreeErr } = rollingAgreement
          ? await supabase.from('membership_billing_agreements').update({
              stripe_customer_id: customer?.id || null,
              stripe_checkout_session_id: session.id,
              redirect_url: session.url,
            }).eq('id', rollingAgreement.id).eq('tenant_id', feeToken.tenant_id).select('*').single()
          : await supabase
          .from('membership_billing_agreements')
          .insert({
            ...(formVoucherElection ? { membership_successor_election_id: formVoucherElection.id } : {}),
            tenant_id: feeToken.tenant_id,
            member_id: feeToken.member_id,
            agreement_type: 'member',
            provider: 'stripe',
            stripe_customer_id: customer?.id || null,
            stripe_checkout_session_id: session.id,
            status: STATUS.PAYMENT_SETUP_REQUIRED,
            idempotency_key: idempotencyKey,
            redirect_url: session.url,
            environment,
            metadata: { card: snapshot },
          })
          .select()
          .single();
        if (agreeErr) {
          if (agreeErr.code === '23505') {
            const { data: raced } = await supabase
              .from('membership_billing_agreements')
              .select('*')
              .eq('idempotency_key', idempotencyKey)
              .maybeSingle();
            if (raced?.redirect_url) return res.json({ checkoutUrl: raced.redirect_url, agreementId: raced.id, resumed: true });
            if (raced) return res.json({ agreementId: raced.id, status: raced.status, resumed: true });
          }
          console.error('[Public Fee] Failed to create card agreement:', agreeErr);
          try { await stripe.checkout.sessions.expire(session.id); } catch {}
          return res.status(500).json({ error: 'Failed to start card plan set-up' });
        }

        if (!existingHistory) {
          const { error: histErr } = await supabase.from('member_membership_history').insert({
            ...(snapshot.commitment || {}),
            tenant_id: feeToken.tenant_id,
            member_id: feeToken.member_id,
            membership_year: yearLabel,
            config_id: simResult.config?.id || null,
            xero_project_code: savedFeeSimulation(feeToken)?.xeroProjectCode || feeToken.cost_breakdown?.xeroProjectCode || null,
            band_id: simResult.matchedBand?.id || null,
            tier_label: simResult.tierLabel,
            field_value: simResult.fieldValue,
            annual_cost: simResult.annualCost,
            final_cost: snapshot.plan_total,
            currency: offer.currency,
            billing_period: 'monthly_card',
            vat_rate_percent: simResult.vatRatePercent || null,
            vat_amount: simResult.vatAmount || 0,
            total_with_vat: snapshot.plan_total,
            payment_method: 'card_monthly',
            status: 'pending_payment_setup',
            payment_status: 'unpaid',
            billing_agreement_id: agreement.id,
            notes: `Monthly card plan: ${offer.instalmentCount} x ${offer.currency} ${offer.monthlyAmount}`,
          });
          if (histErr) {
            console.error('[Public Fee] Failed to create card membership history row:', histErr);
            return res.status(500).json({ error: 'Failed to record membership' });
          }
        } else {
          // Adopt the workflow-recorded fee row (parity with the DD path).
          const { error: linkErr } = await supabase
            .from('member_membership_history')
            .update({
              billing_agreement_id: agreement.id,
              payment_method: 'card_monthly',
              billing_period: 'monthly_card',
            })
            .eq('id', existingHistory.id);
          if (linkErr) {
            console.error('[Public Fee] Failed to link card agreement onto existing history row:', linkErr);
            return res.status(500).json({ error: 'Failed to record membership' });
          }
          try {
            await supabase.from('member_note').insert({
              member_id: feeToken.member_id,
              created_by: null,
              content: `[Membership Fee - Monthly Card] Member started monthly card plan set-up via fee link for ${yearLabel} (${offer.instalmentCount} x ${offer.currency} ${offer.monthlyAmount}).${feeToken.xero_invoice_number ? ` Existing invoice ${feeToken.xero_invoice_number} remains attached.` : ''}`,
            });
          } catch {}
        }

        // Confirm-mode renewal (Task #3621): starting a card plan for the
        // renewal year marks a pending 'notice_sent' renewal row confirmed.
        try {
          const { markRenewalConfirmed } = await import('../../../_lib/gocardlessDdRenewals.js');
          if (!memberStart) await markRenewalConfirmed({ tenantId: feeToken.tenant_id, memberId: feeToken.member_id, yearLabel, newAgreementId: agreement.id });
        } catch {}

        return res.json({ checkoutUrl: session.url, agreementId: agreement.id });
      }

      return res.status(400).json({ error: 'Unknown action' });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('[Public Fee] Error:', error);
    return res.status(error.status || 500).json({ error: error.status ? error.message : 'Internal server error',
      ...(error.code && error.status ? { code: error.code } : {}) });
  }
};
}
export default createPublicMembershipFeeHandler();
