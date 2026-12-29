import { supabase } from '../../_lib/database.js';
import { bindFormPersonalPaymentOwner } from '../../_lib/formPersonalPaymentAuthority.js';
import { findInitialCheckout, initialRecoveryGeneration, recoverInitialCheckout } from '../../_lib/formInitialCheckoutRecovery.js';
import { authorizeMemberAccess } from '../membership/payment-plan.js';
import { simulateMembershipForOrg, simulateMembershipForMember } from '../../_lib/membershipSimulation.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import { resolveInvoiceAddress } from '../../_lib/invoiceAddressResolver.js';
import { resolveMembershipNominalCode } from '../../_lib/membershipNominalCode.js';
import { resolveEntityAnnualRenewalEligibility, annualRecordSchedule } from '../../_lib/annualRenewalPolicy.js';
import { snapshotFormMembershipPayment, saveFormMembershipPaymentQuote, loadFormMembershipPaymentQuote, formPaymentActivationFields, createReservedFormMembershipIntent } from '../../_lib/formMembershipPaymentQuote.js';
import { membershipIncentiveSnapshot, incentiveFieldsFromSavedQuote } from '../../_lib/membershipIncentiveSnapshot.js';
import { buildInvoiceColumnUpdate } from '../../_lib/accountingProvider.js';
import { resolveDdOffer } from '../../_lib/gocardlessDirectDebit.js';
import { getGocardlessCredentials } from '../../_lib/gocardlessCredentials.js';
import { loadFormMembershipRenewalContext } from '../../_lib/formMembershipRenewalContext.js';
import { resolveFormRenewalSelection, FormRenewalSelectionError } from '../../_lib/formRenewalSelection.js';
import { resolveFormMembershipOrganizationId } from '../../_lib/formMembershipOwner.js';
import { findJoiningVoucherCheckout, bindJoiningVoucherCheckout } from '../../_lib/formJoiningVouchers.js';
import { discoverFormMembershipVouchers, bindFormMembershipVoucherCheckout, findFormVoucherCheckout, formVoucherSetupStatus, formVoucherCheckoutReady, validateFormVoucherSelection, FORM_VOUCHER_MODES } from '../../_lib/formMembershipVouchers.js';
import { reserveMembershipSuccessor } from '../../_lib/membershipSuccessorElection.js';
import { requireFormScope, FormVoucherVerificationError } from '../../_lib/formMembershipVouchers.js';
import { changeRenewalPaymentMethod, RenewalSwitchError, beginRenewalProviderWork, finishRenewalProviderWork } from '../../_lib/renewalPaymentSwitch.js';
import { buildExtraLineItems, computeAddonTotals, loadAddonLines } from '../../_lib/membershipAddons.js';
import {
  fireNewZeroDueMembershipPaidWorkflow,
  getMembershipGrandTotal,
  isZeroDueExistingMembership,
  isZeroDueMembership,
  zeroDuePaymentFields,
} from '../../_lib/zeroDueMembership.js';
import {
  capturePaymentIntentBillingAddress,
  stripeInvoiceAddressFromSnapshot,
} from '../../_lib/stripeInvoiceAddress.js';

export default async function handler(req, res) {
  if (!supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  try {
    let resolvedTenantId = null;
    try {
      const tenantData = await resolveTenantFromRequest(req);
      resolvedTenantId = tenantData?.id || null;
    } catch (e) {
      console.log('[FormMembershipPayment] Tenant resolution failed; payment access will be denied:', e.message);
    }

    // A prefill reference is not payment authority. Apply the same self/admin
    // boundary as the membership plan API before quoting OR creating payment.
    const memberId = req.method === 'GET' ? req.query?.memberId : req.body?.memberId;
    if (!resolvedTenantId) {
      return res.status(403).json({ error: 'Workspace could not be verified' });
    }
    if (!memberId) return res.status(400).json({ error: 'memberId is required' });
    const access = await authorizeMemberAccess(req, memberId);
    if (!access.ok || (access.tenantId && access.tenantId !== resolvedTenantId)) {
      return res.status(403).json({ error: 'Not authorized to access this membership payment' });
    }
    if (req.method === 'GET') {
      return await handleGet(req, res, resolvedTenantId);
    }
    if (req.method === 'POST') {
      return await handlePost(req, res, resolvedTenantId);
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    if (error instanceof FormVoucherVerificationError) return res.status(error.status).json({
      error: error.message, code: error.code, retryable: error.retryable,
    });
    if (error instanceof FormRenewalSelectionError) return res.status(400).json({ error: error.message });
    console.error('[FormMembershipPayment] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

async function getMemberById(memberId) {
  const { data: member, error } = await supabase
    .from('member')
    .select('id, organization_id, tenant_id, email, first_name, last_name')
    .eq('id', memberId)
    .single();
  if (error && error.code !== 'PGRST116') throw new FormVoucherVerificationError(
    'FORM_VOUCHER_VERIFICATION_UNAVAILABLE',
    'Membership details could not be verified right now. Retry checking status; do not start another payment.', 503);
  return member;
}

async function renewalContext(tenantId, member, organizationId, req = null, fieldOverrides = {}) {
  const input = req?.method === 'GET' ? req.query : req?.body;
  const renewalSelection = req?.resolvedFormRenewalSelection ?? (req ? await resolveFormRenewalSelection(supabase, {
    req, tenantId, formId: input?.formId, paymentFieldId: input?.paymentFieldId, fieldOverrides,
    scheduleAnswer: input?.renewalScheduleAnswer,
  }) : null);
  if (!organizationId && renewalSelection?.configId) {
    const selected = await supabase.from('membership_tier_config').select('*')
      .eq('tenant_id', tenantId).eq('id', renewalSelection.configId).maybeSingle();
    if (selected.error) throw new Error('Could not verify the selected membership schedule.');
    if (selected.data?.term_end_mode === 'member_date_field') {
      const simulation = await simulateMembershipForMember(tenantId, member.id, {
        source: 'form-payment', mode: 'manual', configId: selected.data.id, fieldOverrides, memberDateAuthorized: true,
      });
      return { renewal: { state: 'joining', eligible: simulation.success }, simulation, organizationId: null };
    }
  }
  const context = await loadFormMembershipRenewalContext(supabase, {
    tenantId, memberId: member.id, organizationId,
    renewalSelection, fieldOverrides,
    simulate: organizationId ? simulateMembershipForOrg : simulateMembershipForMember,
  });
  if (!organizationId && context.renewal.state === 'renewal_pending'
      && !context.election && !context.renewal.predecessorId) {
    const unfinished = await findInitialCheckout(supabase, tenantId, member.id);
    if (unfinished.agreements.length || unfinished.quotes.length) {
      return { renewal: { state: 'initial_checkout_pending', eligible: false }, simulation: null, organizationId };
    }
  }
  if (context.renewal.state === 'joining' && await findJoiningVoucherCheckout(supabase, { tenantId, memberId: member.id })) {
    return { renewal: { state: 'renewal_pending', eligible: false }, simulation: null, organizationId };
  }
  if (!organizationId && context.renewal.state === 'joining' && context.simulation) {
    const unfinished = await findInitialCheckout(supabase, tenantId, member.id);
    if (unfinished.agreements.length || unfinished.quotes.length) {
      return { renewal: { state: 'initial_checkout_pending', eligible: false }, simulation: null, organizationId };
    }
    context.simulation.initialRecoveryGeneration = await initialRecoveryGeneration(supabase, tenantId, member.id);
  }
  return { ...context, organizationId };
}

async function reserveFormSuccessor(context, tenantId, member, method, addonLines = [], monthlyOffer = null) {
  if (context.renewal.state === 'joining') return null;
  if (context.election) {
    if (context.election.switch_state && context.election.switch_state !== 'idle') {
      throw new Error('Cancellation is being reconciled. Retry Change payment method before starting another checkout.');
    }
    if (context.election.origin !== 'form' || context.election.payment_method !== method) {
      throw new Error('The next term is already reserved by another payment arrangement. Do not pay again.');
    }
    if (context.election.quote?.simulation?.formRenewal?.state === 'post_grace_renewal') {
      const { error } = await supabase.rpc('sync_post_grace_renewal_method', {
        p_tenant_id: tenantId, p_member_id: member.id, p_election_id: context.election.id,
      });
      if (error) throw new Error(error.message || 'Restart payment method could not be verified');
    }
    return context.election;
  }
  if (!context.renewal.eligible || !context.simulation) {
    throw new Error(context.renewal.message || 'Renewal is not currently available.');
  }
  if (context.renewal.state === 'post_grace_renewal') {
    if (context.organizationId) throw new Error('Post-grace restart must belong to the member');
    const amount = method === 'upfront'
      ? Math.round(Number(context.simulation.totalWithVat ?? context.simulation.finalCost) * 100)
      : monthlyOffer?.monthlyAmountMinor;
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new Error('The first restart payment amount must be confirmed before checkout');
    }
    const { data, error } = await supabase.rpc('reserve_post_grace_renewal', {
      p_tenant_id: tenantId, p_member_id: member.id,
      p_previous_term_id: context.renewal.predecessorId, p_config_id: context.renewal.configId,
      p_method: method, p_first_payment_minor: amount,
      p_currency: context.simulation.currency || 'GBP',
      p_quote: { simulation: context.simulation, payerMemberId: member.id, addonLines },
    });
    if (error || !data?.id) throw new Error(error?.message || 'Restart could not be reserved');
    return data;
  }
  return reserveMembershipSuccessor(supabase, {
    tenantId, memberId: context.organizationId ? null : member.id,
    organizationId: context.organizationId || null,
    predecessorId: context.renewal.predecessorId,
    start: context.renewal.successorStart, end: context.renewal.successorEnd,
    paymentMethod: method, quote: { simulation: context.simulation, payerMemberId: member.id, addonLines },
  });
}

async function getStripePublishableKey(tenantId) {
  try {
    const { getStripeCredentials } = await import('../../_lib/stripeCredentials.js');
    const creds = await getStripeCredentials(tenantId, 'membership');
    if (creds?.is_enabled && creds?.publishable_key) {
      return creds.publishable_key;
    }
  } catch (err) {
    console.error('[FormMembershipPayment] Error fetching Stripe publishable key:', err.message);
  }
  return null;
}

async function checkApproval(tenantId, memberId, organizationId, membershipYearLabel) {
  try {
    const { data: setting } = await supabase
      .from('system_settings')
      .select('setting_value')
      .eq('setting_key', 'membership_require_approval')
      .eq('tenant_id', tenantId)
      .maybeSingle();

    if (setting?.setting_value !== 'true') return { blocked: false };

    const table = organizationId ? 'organisation_membership_invoicing' : 'member_membership_invoicing';
    const idCol = organizationId ? 'organization_id' : 'member_id';
    const idVal = organizationId || memberId;

    const { data: invoicing } = await supabase
      .from(table)
      .select('fees_approved')
      .eq('tenant_id', tenantId)
      .eq(idCol, idVal)
      .eq('membership_year', membershipYearLabel)
      .maybeSingle();

    if (invoicing?.fees_approved) return { blocked: false };

    const { data: msgSetting } = await supabase
      .from('system_settings')
      .select('setting_value')
      .eq('setting_key', 'membership_custom_message')
      .eq('tenant_id', tenantId)
      .maybeSingle();

    const message = msgSetting?.setting_value || 'Your membership fees are currently being reviewed. You will be notified when they are ready for payment.';
    return { blocked: true, message };
  } catch {
    return { blocked: false };
  }
}

function buildCostResponse(existingRecord, simResult) {
  let finalCost, currency, tierLabel, costBreakdown, vatRatePercent, vatAmount, totalWithVat;

  if (existingRecord) {
    const recAnnual = parseFloat(existingRecord.annual_cost);
    const recProrata = existingRecord.prorata_cost != null ? parseFloat(existingRecord.prorata_cost) : null;
    const recFreeDiscount = parseFloat(existingRecord.free_period_discount || 0);
    const recRollover = parseFloat(existingRecord.rollover_discount || 0);
    const recCustomTotal = parseFloat(existingRecord.custom_discount_total || 0);
    const hasProRata = recProrata !== null && recProrata !== recAnnual;

    finalCost = parseFloat(existingRecord.final_cost);
    currency = existingRecord.currency || simResult.currency || 'GBP';
    tierLabel = existingRecord.tier_label || simResult.tierLabel;

    vatRatePercent = simResult.vatRatePercent || null;
    vatAmount = existingRecord.vat_amount != null
      ? parseFloat(existingRecord.vat_amount)
      : vatRatePercent ? parseFloat((finalCost * vatRatePercent / 100).toFixed(2)) : 0;
    totalWithVat = existingRecord.total_with_vat != null
      ? parseFloat(existingRecord.total_with_vat)
      : parseFloat((finalCost + vatAmount).toFixed(2));

    costBreakdown = {
      annualCostBeforeDiscounts: recCustomTotal > 0 ? parseFloat((recAnnual + recCustomTotal).toFixed(2)) : recAnnual,
      customDiscountTotal: recCustomTotal,
      customDiscountDetails: existingRecord.custom_discount_details || [],
      annualCost: recAnnual,
      proRataEnabled: hasProRata,
      prorataDays: null,
      prorataCost: hasProRata ? recProrata : null,
      freeDiscount: recFreeDiscount,
      rolloverDiscount: recRollover,
      freePeriodAmount: simResult.freePeriodAmount,
      freePeriodUnit: simResult.freePeriodUnit,
      freePeriodDaysApplied: simResult.freePeriodDaysApplied || 0,
      yearNumber: simResult.yearNumber,
      dailyCost: simResult.dailyCost,
    };
  } else {
    finalCost = simResult.finalCost;
    currency = simResult.currency || 'GBP';
    tierLabel = simResult.tierLabel;
    vatRatePercent = simResult.vatRatePercent || null;
    vatAmount = simResult.vatAmount || 0;
    totalWithVat = simResult.totalWithVat || finalCost;
    costBreakdown = {
      annualCostBeforeDiscounts: simResult.annualCostBeforeDiscounts,
      customDiscountTotal: simResult.customDiscountTotal || 0,
      customDiscountDetails: simResult.customDiscountDetails || [],
      annualCost: simResult.annualCost,
      proRataEnabled: simResult.proRataEnabled,
      prorataDays: simResult.prorataDays,
      prorataCost: simResult.prorataCost,
      freeDiscount: simResult.freeDiscount || 0,
      rolloverDiscount: simResult.rolloverDiscount || 0,
      freePeriodAmount: simResult.freePeriodAmount,
      freePeriodUnit: simResult.freePeriodUnit,
      freePeriodDaysApplied: simResult.freePeriodDaysApplied || 0,
      yearNumber: simResult.yearNumber,
      dailyCost: simResult.dailyCost,
    };
  }

  return { finalCost, currency, tierLabel, costBreakdown, vatRatePercent, vatAmount, totalWithVat };
}

async function handleGet(req, res, resolvedTenantId) {
  const { memberId } = req.query;

  if (!memberId) {
    return res.status(400).json({ error: 'memberId is required' });
  }

  const member = await getMemberById(memberId);
  if (!member?.tenant_id) {
    return res.status(404).json({ error: 'Member not found' });
  }

  if (resolvedTenantId && member.tenant_id !== resolvedTenantId) {
    return res.status(403).json({ error: 'Member does not belong to this workspace' });
  }

  const tenantId = member.tenant_id;
  if (!req.query.voucherCheckoutId) {
    const joining = await findJoiningVoucherCheckout(supabase, { tenantId, memberId: member.id });
    if (joining && joining.breakdown?.formJoiningVoucher?.formId === req.query.formId
        && joining.breakdown?.formJoiningVoucher?.paymentFieldId === req.query.paymentFieldId) {
      const saved = await supabase.from('membership_fee_token').select('status,history_record_id')
        .eq('id', joining.fee_token_id).eq('tenant_id', tenantId).maybeSingle();
      if (saved.error) throw new Error('Saved credit checkout could not be verified.');
      if (saved.data?.status === 'pending') {
        // An ongoing first-term instalment plan must not hide a separately
        // eligible successor. Explicit saved checkout IDs still resume it.
        const later = saved.data.history_record_id ? await renewalContext(tenantId, member, null, req,
          req.query.fieldOverrides ? JSON.parse(req.query.fieldOverrides) : {}) : null;
        if (!later?.renewal?.eligible && !later?.election && later?.renewal?.state !== 'next_term_purchased') {
          req.query.voucherCheckoutId = joining.fee_token_id;
        }
      }
    }
  }
  if (req.query.voucherCheckoutId) {
    try {
      const { readFormVoucherCheckout } = await import('../../_lib/formMembershipVouchers.js');
      const { token, election: savedElection, joining, history, setup } = await readFormVoucherCheckout(supabase, {
        tenantId, memberId: member.id, checkoutId: req.query.voucherCheckoutId,
        formId: req.query.formId, paymentFieldId: req.query.paymentFieldId,
      });
      const election = savedElection || { quote: { simulation: joining.simulation },
        payment_method: Object.keys(FORM_VOUCHER_MODES).find(key => FORM_VOUCHER_MODES[key] === joining.paymentMode),
        term_start_date: joining.simulation.membershipYear.start,
        term_end_date: joining.simulation.membershipYear.end };
      return res.json({
        ...buildCostResponse(history, election.quote.simulation),
        memberScoped: true, membershipYear: token.membership_year,
        entityName: [member.first_name, member.last_name].filter(Boolean).join(' '),
        scheduleName: election.quote.simulation.config?.name,
        stripeEnabled: false, directDebit: null, cardMonthly: null,
        voucherCheckoutId: token.id, voucherCheckoutToken: token.token, voucherSetup: setup,
        existingRecord: history ? { id: history.id, status: history.status, paymentStatus: history.payment_status } : null,
        renewal: { ...election.quote.simulation.formRenewal, state: 'renewal_pending',
          eligible: false, electionId: election.id, selectedMethod: election.payment_method,
          successorStart: history?.term_start_date || election.term_start_date,
          successorEnd: history?.term_end_date || election.term_end_date },
      });
    } catch (error) { return res.status(error.status || 409).json({
      error: error.message, code: error.code, retryable: error.retryable === true,
    }); }
  }
  const organizationId = await resolveFormMembershipOrganizationId(supabase, tenantId, member, req);
  const isMemberScoped = !organizationId;

  let fieldOverrides = {};
  let explicitConfigId = null;
  try {
    if (req.query.fieldOverrides) fieldOverrides = JSON.parse(req.query.fieldOverrides);
  } catch (e) {
    return res.status(400).json({ error: 'Invalid fieldOverrides parameter' });
  }
  if (req.query.configId) explicitConfigId = req.query.configId;

  const context = await renewalContext(tenantId, member, organizationId, req, fieldOverrides);
  if (context.renewal.state !== 'joining' && !context.simulation) {
    if (req.query.action === 'vouchers') return res.status(409).json({
      error: 'Membership details must be confirmed before available renewal credit can be checked.',
    });
    return res.json({ renewal: context.renewal, memberScoped: isMemberScoped,
      stripeEnabled: false, directDebit: null, cardMonthly: null });
  }
  const simOptions = { source: 'form-payment', mode: 'manual', fieldOverrides, configId: explicitConfigId };
  const simResult = context.simulation || (isMemberScoped
    ? await simulateMembershipForMember(tenantId, member.id, simOptions)
    : await simulateMembershipForOrg(tenantId, organizationId, simOptions));

  if (!simResult.success) {
    return res.status(400).json({ error: simResult.error || 'Could not calculate membership fees' });
  }
  if (req.query.action === 'vouchers') {
    try {
      return res.json(await discoverFormMembershipVouchers(supabase, {
        tenantId, memberId: member.id, organizationId, currency: simResult.currency,
      }));
    } catch (error) {
      return res.status(503).json({ error: error.message || 'Could not check available membership credit' });
    }
  }
  const addonLines = isMemberScoped ? [] : await loadAddonLines(tenantId, organizationId, simResult.membershipYear?.label);
  const addonTotals = computeAddonTotals(addonLines);

  const historyTable = isMemberScoped ? 'member_membership_history' : 'organisation_membership_history';
  const historyIdCol = isMemberScoped ? 'member_id' : 'organization_id';
  const historyIdVal = isMemberScoped ? member.id : organizationId;

  const { data: existingRecord } = await supabase
    .from(historyTable)
    .select('id, status, payment_status, term_start_date, term_end_date, payment_method, stripe_payment_intent_id, annual_cost, prorata_cost, free_period_discount, rollover_discount, custom_discount_total, custom_discount_details, final_cost, vat_amount, total_with_vat, tier_label, field_value, currency, billing_period')
    .eq('tenant_id', tenantId)
    .eq(historyIdCol, historyIdVal)
    .eq('membership_year', simResult.membershipYear?.label)
    .neq('status', 'expired_checkout').neq('status', 'replaced')
    .maybeSingle();

  const approvalInfo = await checkApproval(tenantId, member.id, organizationId, simResult.membershipYear?.label);
  const costs = buildCostResponse(existingRecord, simResult);
  const payableCosts = !isMemberScoped && !existingRecord ? withAddonTotals(costs, addonTotals) : costs;
  const { finalCost, currency, tierLabel, costBreakdown, vatRatePercent, vatAmount, totalWithVat } = payableCosts;
  const zeroDue = existingRecord
    ? isZeroDueExistingMembership(existingRecord)
    : isZeroDueMembership(simResult, addonTotals);
  const tierHasOnlineCardPayment = !!simResult.config?.online_card_payment;
  const stripePublishableKey = !zeroDue && tierHasOnlineCardPayment ? await getStripePublishableKey(tenantId) : null;

  let entityName;
  if (isMemberScoped) {
    entityName = [member.first_name, member.last_name].filter(Boolean).join(' ') || 'Member';
  } else {
    const { data: org } = await supabase
      .from('organization')
      .select('name')
      .eq('id', organizationId)
      .single();
    entityName = org?.name || 'Organisation';
  }

  const voucherCheckoutToken = await findFormVoucherCheckout(supabase, {
    tenantId, memberId: member.id, electionId: context.election?.id,
    formId: req.query.formId, paymentFieldId: req.query.paymentFieldId,
  });
  const voucherSetup = await formVoucherSetupStatus(supabase, {
    tenantId, memberId: member.id, electionId: context.election?.id, token: voucherCheckoutToken,
  });
  return res.json({
    renewal: context.renewal,
    voucherCheckoutToken, voucherSetup,
    zeroDue,
    entityName,
    memberScoped: isMemberScoped,
    membershipYear: simResult.membershipYear?.label,
    finalCost,
    vatRatePercent,
    vatAmount,
    totalWithVat,
    currency,
    tierLabel,
    scheduleName: simResult.config?.name || null,
    costBreakdown,
    stripeEnabled: !!stripePublishableKey,
    stripePublishableKey,
    directDebit: zeroDue ? null : await resolveDirectDebitOption(isMemberScoped, tenantId, simResult),
    cardMonthly: zeroDue ? null : await resolveCardMonthlyOption(isMemberScoped, tenantId, simResult),
    existingRecord: existingRecord ? {
      id: existingRecord.id,
      status: existingRecord.status,
      paymentStatus: existingRecord.payment_status,
      termStart: existingRecord.term_start_date,
      termEnd: existingRecord.term_end_date,
      paymentMethod: existingRecord.payment_method,
    } : null,
    approvalPending: approvalInfo.blocked || false,
    approvalMessage: approvalInfo.blocked ? approvalInfo.message : null,
  });
}

// Phase 2 offered monthly Direct Debit to individual memberships; Phase 3
// extends it to organisational memberships (with a payer choice on the
// frontend). Offered when the tier config enables it AND the tenant has
// usable GoCardless credentials. Returns the offer object (tagged with
// scope) or null.
async function resolveDirectDebitOption(isMemberScoped, tenantId, simResult) {
  const offer = resolveDdOffer(simResult);
  if (!offer) return null;
  try {
    const creds = await getGocardlessCredentials(tenantId);
    if (!creds?.accessToken) return null;
  } catch {
    return null;
  }
  return { ...offer, scope: isMemberScoped ? 'member' : 'organization' };
}

// Task #3620 — monthly card (Stripe subscription) option. Member-scoped
// only, offered when the tier config enables it AND the tenant has usable
// Stripe membership credentials.
async function resolveCardMonthlyOption(isMemberScoped, tenantId, simResult) {
  if (!isMemberScoped) return null;
  const { resolveCardMonthlyOffer } = await import('../../_lib/stripeMonthlyCard.js');
  const offer = resolveCardMonthlyOffer(simResult);
  if (!offer) return null;
  try {
    const { getStripeCredentials } = await import('../../_lib/stripeCredentials.js');
    const creds = await getStripeCredentials(tenantId, 'membership');
    if (!creds?.secret_key || creds.is_enabled === false) return null;
  } catch {
    return null;
  }
  const firstChargeDate = simResult.paymentSchedule?.term_start_date;
  return { ...offer, scope: 'member',
    firstChargeDate: firstChargeDate > new Date().toISOString().slice(0, 10) ? firstChargeDate : null };
}

const STRIPE_MIN_CENTS = { gbp: 30, usd: 50, eur: 50, aud: 50, nzd: 50 };

async function handlePost(req, res, resolvedTenantId) {
  const { action, memberId } = req.body;

  if (!memberId) {
    return res.status(400).json({ error: 'memberId is required' });
  }

  const member = await getMemberById(memberId);
  if (!member?.tenant_id) {
    return res.status(404).json({ error: 'Member not found' });
  }

  if (resolvedTenantId && member.tenant_id !== resolvedTenantId) {
    return res.status(403).json({ error: 'Member does not belong to this workspace' });
  }

  const tenantId = member.tenant_id;
  // Confirmations and payment-method switches use their persisted payment /
  // election ownership. Do not block those callbacks on fresh scope discovery.
  const organizationId = ['confirm_payment', 'change_renewal_payment_method', 'recover_initial_checkout'].includes(action)
    ? member.organization_id || null
    : await resolveFormMembershipOrganizationId(supabase, tenantId, member, req);
  const isMemberScoped = !organizationId;

  if (['change_renewal_payment_method', 'recover_initial_checkout'].includes(action)) {
    try {
      const activeCredit = await supabase.from('form_membership_voucher_checkout').select('fee_token_id,membership_fee_token!inner(status)')
        .eq('tenant_id', tenantId).eq('member_id', member.id).is('released_at', null)
        .in('membership_fee_token.status', ['pending', 'expired']).limit(1);
      if (activeCredit.error && !['42P01', 'PGRST205'].includes(activeCredit.error.code)) throw new Error('Could not verify existing credit checkout');
      if (activeCredit.data?.length) throw new Error('Return to the credit checkout and cancel it before changing payment method.');
      const stripeForEnvironment = async environment => {
        const { getStripeIntegrationCredentials } = await import('../../_lib/stripeCredentials.js');
        const credentials = await getStripeIntegrationCredentials(tenantId);
        const key = environment === 'test' ? credentials?.test_secret_key : credentials?.secret_key;
        if (!key) throw new Error('The original payment environment is unavailable');
        const Stripe = (await import('stripe')).default;
        return new Stripe(key, { timeout: 15000, maxNetworkRetries: 1 });
      };
      const recover = action === 'recover_initial_checkout' ? recoverInitialCheckout : changeRenewalPaymentMethod;
      return res.json(await recover({
        db: supabase, tenantId, memberId: member.id, organizationId: organizationId || null,
        electionId: req.body.electionId,
        stripeForQuote: saved => stripeForEnvironment(saved.quote.stripeEnvironment),
        stripeForAgreement: saved => stripeForEnvironment(saved.environment),
        gcForAgreement: async saved => {
          const credentials = await getGocardlessCredentials(tenantId);
          if (!credentials?.accessToken || credentials.environment !== saved.environment) {
            throw new Error('The original Direct Debit environment is unavailable');
          }
          const { createGocardlessClient } = await import('../../_lib/gocardless.js');
          return createGocardlessClient(credentials, { guardMutations: true });
        },
      }));
    } catch (error) {
      if (error instanceof RenewalSwitchError) return res.status(error.status).json({ error: error.message, code: error.code });
      throw error;
    }
  }

  if (action === 'release_unused_renewal') {
    const context = await renewalContext(tenantId, member, organizationId);
    if (!context.election) return res.status(409).json({ error: 'No pending renewal reservation exists.' });
    const result = await supabase.rpc('release_unused_membership_successor', {
      p_tenant_id: tenantId, p_election_id: context.election.id, p_payer_member_id: member.id,
    });
    if (result.error || result.data !== true) {
      return res.status(409).json({ error: 'This reservation cannot be safely restarted based on its age. Use Change payment method to reconcile an unpaid checkout, or contact your membership administrator.' });
    }
    return res.json({ released: true });
  }

  let fieldOverrides = {};
  let explicitConfigId = null;
  try {
    if (req.body.fieldOverrides) {
      fieldOverrides = typeof req.body.fieldOverrides === 'string' ? JSON.parse(req.body.fieldOverrides) : req.body.fieldOverrides;
    }
  } catch (e) {
    return res.status(400).json({ error: 'Invalid fieldOverrides parameter' });
  }
  if (req.body.configId) explicitConfigId = req.body.configId;

  if (action === 'close_voucher_checkout') {
    const joining = await findJoiningVoucherCheckout(supabase, { tenantId, memberId: member.id });
    if (joining) {
      requireFormScope(req.body.formId, req.body.paymentFieldId);
      const { data, error } = await supabase.rpc('release_form_joining_voucher_checkout', {
        p_tenant_id: tenantId, p_member_id: member.id,
        p_form_id: req.body.formId, p_field_id: req.body.paymentFieldId,
      });
      if (error || data !== true) return res.status(409).json({ error: error?.message || 'Credit checkout could not be closed.' });
      return res.json({ released: true });
    }
    const context = await renewalContext(tenantId, member, organizationId, req, fieldOverrides);
    if (!context.election?.id) return res.status(409).json({ error: 'No reserved renewal was found' });
    const { error } = await supabase.rpc('release_form_membership_voucher_checkout', {
      p_tenant_id: tenantId, p_member_id: member.id, p_election_id: context.election.id,
    });
    return error ? res.status(409).json({ error: error.message }) : res.json({ released: true });
  }

  if (action === 'start_voucher_checkout') {
    try {
      requireFormScope(req.body.formId, req.body.paymentFieldId);
      if (!await formVoucherCheckoutReady(supabase)) throw new Error('Credit checkout on this form is not yet enabled. No credit has been reserved.');
      if (!isMemberScoped) throw new Error('Personal credit requires a member-owned membership');
      const method = req.body.paymentMethod;
      if (!FORM_VOUCHER_MODES[method]) throw new Error('Choose a payment method for the remaining balance');
      const context = await renewalContext(tenantId, member, organizationId, req, fieldOverrides);
      if (!context.simulation) {
        throw new Error('This renewal does not yet support the form credit checkout. No credit has been reserved.');
      }
      const sim = context.simulation;
      const offer = method === 'direct_debit' ? await resolveDirectDebitOption(true, tenantId, sim)
        : method === 'monthly_card' ? await resolveCardMonthlyOption(true, tenantId, sim)
          : sim.config?.online_card_payment && await getStripePublishableKey(tenantId);
      if (!offer) throw new Error('This payment method is not offered for this renewal');
      const approval = await checkApproval(tenantId, member.id, null, sim.membershipYear?.label);
      if (approval.blocked) throw new Error(approval.message);
      const discovery = await discoverFormMembershipVouchers(supabase, {
        tenantId, memberId: member.id, currency: sim.currency,
      });
      if (!discovery.vouchers.length) throw new Error('No eligible membership credit is currently available');
      const selected = validateFormVoucherSelection(discovery, req.body.voucherIds);
      if (context.renewal.state === 'joining') {
        const token = await bindJoiningVoucherCheckout(supabase, {
          tenantId, memberId: member.id, simulation: sim, paymentMethod: method,
          formId: req.body.formId, paymentFieldId: req.body.paymentFieldId,
        });
        return res.json({ token: token.token, checkoutId: token.id, voucherIds: selected.map(v => v.id) });
      }
      const election = await reserveFormSuccessor(context, tenantId, member, method, [], offer);
      const token = await bindFormMembershipVoucherCheckout(supabase, {
        tenantId, memberId: member.id, election, formId: req.body.formId, paymentFieldId: req.body.paymentFieldId,
      });
      return res.json({ token: token.token, checkoutId: token.id, voucherIds: selected.map(v => v.id) });
    } catch (error) {
      return res.status(409).json({ error: error.message });
    }
  }

  if (['start_direct_debit', 'start_monthly_card'].includes(action)) {
    // Literal paths let the serverless bundler trace all three handlers.
    // Load before reserving a term or fencing provider work: an import failure
    // cannot have started a provider operation and must not strand a renewal.
    const paymentHandler = action === 'start_monthly_card'
      ? (await import('../membership/monthly-card.js')).default
      : isMemberScoped
        ? (await import('../membership/direct-debit.js')).default
        : (await import('../membership/org-direct-debit.js')).default;
    const context = await renewalContext(tenantId, member, organizationId, req, fieldOverrides);
    const method = action === 'start_direct_debit' ? 'direct_debit' : 'monthly_card';
    if (context.renewal.state !== 'joining') {
      const simulation = context.simulation;
      if (!simulation) return res.status(409).json({ error: 'Renewal is not currently available.', renewal: context.renewal });
      const offer = method === 'direct_debit'
        ? await resolveDirectDebitOption(isMemberScoped, tenantId, simulation)
        : await resolveCardMonthlyOption(isMemberScoped, tenantId, simulation);
      if (!offer) return res.status(409).json({ error: 'This payment method is not available for the successor term.' });
      const approval = await checkApproval(tenantId, member.id, organizationId, simulation.membershipYear?.label);
      if (approval.blocked) return res.status(409).json({ error: approval.message });
      let election;
      try { election = await reserveFormSuccessor(context, tenantId, member, method, [], offer); }
      catch (error) { return res.status(409).json({ error: error.message }); }
      if (election.quote?.payerMemberId !== member.id) return res.status(409).json({ error: 'Another payer owns this renewal checkout.' });
      req.membershipPaymentContext = { source: 'form-renewal', electionId: election.id,
        electionCreatedAt: election.created_at, simulation: election.quote.simulation };
    } else if (context.simulation) {
      req.membershipPaymentContext = { source: 'form-joining', simulation: context.simulation };
    }
    req.body = { ...req.body, action: 'start',
      ...(organizationId ? { organizationId } : {}) };
    bindFormPersonalPaymentOwner(req, { tenantId, memberId: member.id, organizationId });
    const reservation = { tenant_id: tenantId,
      quote: { simResult: { formRenewalElectionId: req.membershipPaymentContext?.electionId } } };
    const operation = await beginRenewalProviderWork(supabase, reservation);
    const result = await paymentHandler(req, res);
    if (res.statusCode < 400) await finishRenewalProviderWork(supabase, reservation, operation);
    return result;
  }

  if (action === 'create_payment') {
    const context = req.membershipPaymentContext?.source === 'member-portal' ? null : await renewalContext(tenantId, member, organizationId, req, fieldOverrides);
    if (context && context.renewal.state !== 'joining' && !context.simulation) {
      return res.status(409).json({ error: 'Renewal is not currently available.', renewal: context.renewal });
    }
    const simOptions = {
      source: 'form-payment-create', mode: 'manual', fieldOverrides, configId: explicitConfigId,
      ...(req.membershipPaymentContext?.source === 'member-portal'
        ? { targetYear: req.membershipPaymentContext.targetYear } : {}),
    };
    let simResult = context?.simulation || (isMemberScoped
      ? await simulateMembershipForMember(tenantId, member.id, simOptions)
      : await simulateMembershipForOrg(tenantId, organizationId, simOptions));

    if (!simResult.success) {
      return res.status(400).json({ error: simResult.error || 'Could not calculate fees' });
    }
    if (req.membershipPaymentContext?.source === 'member-portal') {
      const eligibility = await resolveEntityAnnualRenewalEligibility(supabase, {
        tenantId, ...(isMemberScoped ? { memberId: member.id } : { organizationId }),
        config: simResult.config, membershipYear: simResult.membershipYear,
      });
      if (!eligibility.eligible) {
        return res.status(409).json({ error: eligibility.message, code: eligibility.code, lifecycle: eligibility.lifecycle });
      }
      simResult.paymentSchedule = annualRecordSchedule(eligibility);
    }
    const addonLines = context?.election?.quote?.addonLines
      || (isMemberScoped ? [] : await loadAddonLines(tenantId, organizationId, simResult.membershipYear?.label));
    const addonTotals = computeAddonTotals(addonLines);
    let paymentSnapshot = snapshotFormMembershipPayment(simResult, addonLines);
    simResult = paymentSnapshot.simResult;

    if (simResult.existingRecord) {
      return settleExistingFormZeroDueMembership({
        req, res, tenantId, member, organizationId, isMemberScoped,
        membershipYear: simResult.membershipYear?.label,
      });
    }

    const approvalStatus = await checkApproval(tenantId, member.id, organizationId, simResult.membershipYear?.label);
    if (approvalStatus.blocked) {
      return res.status(400).json({ error: approvalStatus.message });
    }

    if (context && context.renewal.state !== 'joining') {
      if (!isZeroDueMembership(simResult, addonTotals) && !simResult.config?.online_card_payment) {
        return res.status(409).json({ error: 'Upfront card payment is not enabled for the successor structure.' });
      }
      if (!isZeroDueMembership(simResult, addonTotals)) {
        const { getStripeCredentials } = await import('../../_lib/stripeCredentials.js');
        const credentials = await getStripeCredentials(tenantId, 'membership');
        if (!credentials?.secret_key || credentials.is_enabled === false) {
          return res.status(503).json({ error: 'Payment processing is not available' });
        }
      }
      let election;
      try { election = await reserveFormSuccessor(context, tenantId, member, 'upfront', addonLines); }
      catch (error) { return res.status(409).json({ error: error.message }); }
      if (election.quote?.payerMemberId !== member.id) return res.status(409).json({ error: 'Another payer owns this renewal checkout.' });
      paymentSnapshot = snapshotFormMembershipPayment(election.quote.simulation, election.quote.addonLines || []);
      paymentSnapshot.simResult.formRenewalElectionId = election.id;
      simResult = paymentSnapshot.simResult;
    }

    if (isZeroDueMembership(simResult, addonTotals)) {
      if (simResult.commitment?.commitment_snapshot) {
        simResult.commitment.commitment_snapshot.payment_method = 'none';
      }
      return settleFormZeroDueMembership({
        req,
        res,
        simResult,
        tenantId,
        member,
        organizationId,
        isMemberScoped,
        addonTotals,
      });
    }

    // Double-payment guard (provider-independent): an open monthly plan
    // agreement (card OR Direct Debit) for this membership year blocks the
    // one-off annual PaymentIntent.
    if (isMemberScoped) {
      const { annualPaymentBlockedByOpenPlan } = await import('../membership/monthly-card.js');
      const blocked = await annualPaymentBlockedByOpenPlan({
        tenantId,
        memberId: member.id,
        yearLabel: simResult.membershipYear?.label,
      });
      if (blocked) {
        return res.status(409).json({
          error: 'A monthly payment plan already exists for this membership year. Please continue with the plan, or contact your administrator to cancel it before paying annually.',
          code: 'open_plan_exists',
          provider: blocked.provider,
        });
      }
    }

    const { getStripeCredentials, prepareRequiredStripeCustomer } = await import('../../_lib/stripeCredentials.js');
    const Stripe = (await import('stripe')).default;

    const stripeCredentials = await getStripeCredentials(tenantId, 'membership');
    if (!stripeCredentials?.secret_key || stripeCredentials.is_enabled === false) {
      return res.status(503).json({ error: 'Payment processing is not available' });
    }

    const stripe = new Stripe(stripeCredentials.secret_key);
    const chargeAmount = isMemberScoped
      ? (simResult.totalWithVat || simResult.finalCost)
      : getMembershipGrandTotal(simResult, addonTotals);
    const amount = Math.round(chargeAmount * 100);
    const currency = (simResult.currency || 'GBP').toLowerCase();
    const minCents = STRIPE_MIN_CENTS[currency] || 50;
    if (amount < minCents) {
      return res.status(400).json({ error: `Amount is below the minimum charge for ${currency.toUpperCase()}` });
    }

    const memberName = [member.first_name, member.last_name].filter(Boolean).join(' ') || undefined;
    const customerResult = await prepareRequiredStripeCustomer(stripe, {
      email: member.email,
      name: memberName,
      idempotencyKey: `membership-form-customer:${tenantId}:${member.id}`,
      metadata: {
        tenant_id: tenantId,
        member_id: member.id,
        ...(organizationId ? { organization_id: organizationId } : {}),
      },
    });
    if (!customerResult.ok) {
      return res.status(customerResult.status).json({
        error: 'Could not prepare a secure Stripe customer for this membership payment.',
        code: customerResult.code,
      });
    }
    const stripeCustomer = customerResult.customer;

    const description = isMemberScoped
      ? `Membership fee for ${memberName || 'Member'} - ${simResult.membershipYear?.label}`
      : `Membership fee - ${simResult.membershipYear?.label}`;

    paymentSnapshot.paymentIntentParams = {
      amount,
      currency,
      customer: stripeCustomer.id,
      receipt_email: customerResult.email || undefined,
      metadata: {
        member_id: member.id,
        ...(organizationId ? { organization_id: organizationId } : {}),
        membership_year: simResult.membershipYear?.label,
        tenant_id: tenantId,
        source: 'form-membership-payment',
        membership_quote_version: '1',
        ...(simResult.formRenewal?.state === 'post_grace_renewal'
          ? { post_grace_election_id: simResult.formRenewalElectionId } : {}),
      },
      description,
    };
    paymentSnapshot.stripeEnvironment = stripeCredentials.secret_key.startsWith('sk_test_') ? 'test' : 'live';
    paymentSnapshot.stripeAccountId = (await stripe.accounts.retrieve()).id;
    let reservation;
    try {
      reservation = await saveFormMembershipPaymentQuote(supabase, {
        tenantId, memberId: member.id, organizationId, snapshot: paymentSnapshot,
      });
    } catch (error) {
      return res.status(409).json({
        error: error.message,
        code: 'MEMBERSHIP_PAYMENT_RESERVATION_FAILED',
      });
    }
    if (reservation.quote.stripeEnvironment !== paymentSnapshot.stripeEnvironment) {
      return res.status(409).json({ error: 'The Stripe environment changed after this membership payment was prepared. Please contact an administrator; do not start another payment.' });
    }
    simResult = reservation.quote.simResult;
    if (reservation.quote.stripeAccountId && reservation.quote.stripeAccountId !== paymentSnapshot.stripeAccountId) {
      return res.status(409).json({ error: 'The original payment account is unavailable. Please contact your membership administrator.' });
    }
    incentiveFieldsFromSavedQuote(simResult); // Fail closed before payment side effects.
    const paymentIntent = await createReservedFormMembershipIntent(supabase, stripe, reservation);
    if (simResult.formRenewal?.state === 'post_grace_renewal') {
      const { ensurePostGraceUpfrontHistory } = await import('../../_lib/postGraceStripeFinalization.js');
      await ensurePostGraceUpfrontHistory(supabase, { reservation, paymentIntent, tenantId, memberId: member.id });
    }
    const reservedAddonTotals = computeAddonTotals(reservation.quote.addonLines);

    return res.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      renewalElectionId: simResult.formRenewalElectionId || null,
      amount: paymentIntent.amount / 100,
      netAmount: isMemberScoped ? simResult.finalCost : Math.round(((Number(simResult.finalCost) || 0) + reservedAddonTotals.subtotal) * 100) / 100,
      vatAmount: isMemberScoped ? (simResult.vatAmount || 0) : Math.round(((Number(simResult.vatAmount) || 0) + reservedAddonTotals.vat) * 100) / 100,
      vatRatePercent: simResult.vatRatePercent || null,
      currency: simResult.currency || 'GBP',
      membershipYear: simResult.membershipYear?.label,
      membershipStartDate: simResult.commitment?.term_start_date || null,
      membershipRenewalDate: simResult.commitment?.membership_renewal_date || null,
    });
  }

  if (action === 'confirm_payment') {
    const { paymentIntentId } = req.body;
    if (!paymentIntentId) {
      return res.status(400).json({ error: 'paymentIntentId is required' });
    }

    const { retrieveTenantPaymentIntent } = await import('../../_lib/stripeCredentials.js');

    // Task #3278 — mode-flip resilient PI lookup: if the tenant's
    // stripe_mode_membership was flipped mid-session, the PI lives in the
    // other mode's account; retrieve it there instead of 500ing on
    // resource_missing while the card was charged.
    let retrieved;
    try {
      retrieved = await retrieveTenantPaymentIntent(tenantId, 'membership', paymentIntentId);
    } catch (retrieveErr) {
      console.error(`[MEMBERSHIP-CONFIRM-FAILURE] [FormPayment] Could not retrieve PI ${paymentIntentId} in either Stripe mode (tenant ${tenantId}, member ${member.id}): ${retrieveErr.message}`);
      return res.status(500).json({ error: 'We could not verify your payment with Stripe. If your card was charged (you received a Stripe receipt), your membership will be reconciled automatically — please do not pay again. Otherwise, please retry.' });
    }
    if (!retrieved) {
      return res.status(503).json({ error: 'Payment verification not available' });
    }
    const { paymentIntent, stripe } = retrieved;

    if (paymentIntent.status !== 'succeeded') {
      return res.status(400).json({ error: 'Payment has not been completed', status: paymentIntent.status });
    }
    let stripeBillingAddress;
    try {
      stripeBillingAddress = await capturePaymentIntentBillingAddress({ stripe, paymentIntent });
    } catch (addressErr) {
      return res.status(503).json({
        error: 'Your card payment was successful, but Stripe billing address details could not be verified. The accounting sync will retry automatically — please do NOT pay again.',
        paymentSucceeded: true,
        retryable: true,
        code: addressErr.code || 'STRIPE_BILLING_ADDRESS_REQUIRED',
      });
    }

    // From here on the charge HAS succeeded — any rejection below must be
    // logged distinctly and must tell the payer the charge went through and
    // will be reconciled (Task #3278), never imply the payment failed.
    const confirmFailure = (reason, extra = {}) => {
      console.error(`[MEMBERSHIP-CONFIRM-FAILURE] [FormPayment] Succeeded PI ${paymentIntentId} could not be recorded: ${reason}`, JSON.stringify({ tenantId, memberId: member.id, organizationId: paymentIntent.metadata?.organization_id || null, ...extra }));
      return res.status(400).json({
        error: 'Your card payment was successful and you will receive a Stripe receipt, but we could not finish updating your membership record automatically. It will be reconciled by the administrator shortly — please do NOT pay again.',
        paymentSucceeded: true,
        reason,
      });
    };

    if (paymentIntent.metadata?.member_id !== member.id) {
      return confirmFailure('metadata member_id mismatch', { piMemberId: paymentIntent.metadata?.member_id });
    }

    if (paymentIntent.metadata?.tenant_id !== tenantId) {
      return confirmFailure('metadata tenant_id mismatch', { piTenantId: paymentIntent.metadata?.tenant_id });
    }

    // A callback is evidence of payment, not a new quote request. Never let
    // browser config/year/answers or today's pricing replace the accepted terms.
    const targetYear = paymentIntent.metadata?.membership_year;
    let saved;
    let postGraceSettlement = null;
    try {
      saved = await loadFormMembershipPaymentQuote(supabase, paymentIntent);
      if (paymentIntent.metadata?.post_grace_election_id) {
        if (!saved || saved.simResult?.formRenewalElectionId !== paymentIntent.metadata.post_grace_election_id) {
          return confirmFailure('Restart payment does not match its saved purchase');
        }
        const { finalizePostGraceStripePayment } = await import('../../_lib/postGraceStripeFinalization.js');
        postGraceSettlement = await finalizePostGraceStripePayment(supabase, { tenantId, paymentIntent, stripe });
        saved = await loadFormMembershipPaymentQuote(supabase, paymentIntent);
      }
    } catch (error) {
      return confirmFailure(error.message);
    }
    // The payment owns the scope agreed at checkout, even if the member has
    // joined/left an organisation since paying. Browser year is not authority.
    const organizationId = saved ? saved.organizationId : (paymentIntent.metadata?.organization_id || null);
    const isMemberScoped = !organizationId;
    const historyTable = isMemberScoped ? 'member_membership_history' : 'organisation_membership_history';
    const historyIdCol = isMemberScoped ? 'member_id' : 'organization_id';
    const historyIdVal = isMemberScoped ? member.id : organizationId;
    const useQuoteAccounting = isMemberScoped && saved && paymentIntent.livemode
      && (await (await import('../../_lib/accountingProvider.js')).getActiveAccountingProvider(tenantId)) === 'xero';
    const { data: existingByPI } = await supabase.from(historyTable).select('*')
      .eq('tenant_id', tenantId).eq(historyIdCol, historyIdVal)
      .eq('stripe_payment_intent_id', paymentIntentId).maybeSingle();
    if (existingByPI && (!postGraceSettlement || existingByPI.payment_status === 'paid')) {
      if (useQuoteAccounting && !existingByPI.accounting_invoice_id && !existingByPI.xero_invoice_id) {
        try {
          const { enqueueQuoteAccounting } = await import('../../_lib/quoteMembershipAccounting.js');
          await enqueueQuoteAccounting({ db: supabase, history: existingByPI, paymentIntent, stripe });
        } catch (error) {
          console.error('[FormPayment] Quote accounting remains pending:', error.code || error.message);
        }
        return res.json({ success: true, already_processed: true, recordCreated: true,
          accounting_pending: true, message: 'Payment confirmed. Invoice processing is pending; do not pay again.' });
      }
      return res.json({ success: true, already_processed: true, recordCreated: true, message: 'Payment already confirmed' });
    }
    if (!saved) {
      return confirmFailure('Legacy payment has no authoritative saved membership terms; administrator review is required before creating a membership');
    }
    const approvalCheck = await checkApproval(tenantId, member.id, organizationId, targetYear);
    if (approvalCheck.blocked) return confirmFailure(approvalCheck.message || 'Fees have not been approved');
    const simResult = saved.simResult;
    const savedIncentiveFields = incentiveFieldsFromSavedQuote(simResult);

    if (!simResult.success) {
      return confirmFailure(`simulation failed during confirm: ${simResult.error || 'unknown'}`, { simSteps: simResult.steps });
    }
    const addonLines = saved.addonLines;
    const addonTotals = computeAddonTotals(addonLines);

    const confirmChargeTotal = isMemberScoped
      ? (simResult.totalWithVat || simResult.finalCost)
      : getMembershipGrandTotal(simResult, addonTotals);
    const expectedAmount = Math.round(confirmChargeTotal * 100);
    if (paymentIntent.amount !== expectedAmount) {
      return confirmFailure(`amount mismatch: expected ${expectedAmount}, PI charged ${paymentIntent.amount}`);
    }
    if (paymentIntent.currency?.toUpperCase() !== (simResult.currency || 'GBP').toUpperCase()) {
      return confirmFailure('Payment currency does not match saved membership terms');
    }

    let recordCreated = false;
    // True only when THIS request inserted the history row — gates the
    // membership-paid workflow so a retried/concurrent confirm (idempotent
    // return above, or 23505 duplicate below) never fires it twice.
    let newlyCreated = false;
    const paidAtIso = postGraceSettlement?.paidAt || new Date().toISOString();
    if (simResult.success && !simResult.existingRecord) {
      const invoiceTable = isMemberScoped ? 'member_membership_invoicing' : 'organisation_membership_invoicing';

      const { data: invoicingSetting } = await supabase
        .from(invoiceTable)
        .select('purchase_order_number')
        .eq('tenant_id', tenantId)
        .eq(historyIdCol, historyIdVal)
        .eq('membership_year', targetYear)
        .maybeSingle();

      const insertData = {
        ...membershipIncentiveSnapshot(simResult),
        ...savedIncentiveFields,
        ...(simResult.commitment || {}),
        ...(saved?.quoteId ? { membership_payment_quote_id: saved.quoteId } : {}),
        ...(simResult.formRenewalElectionId ? { membership_successor_election_id: simResult.formRenewalElectionId,
          renewal_policy_snapshot: simResult.config } : {}),
        tenant_id: tenantId,
        [historyIdCol]: historyIdVal,
        membership_year: simResult.membershipYear?.label || targetYear,
        config_id: simResult.config?.id || null,
        xero_project_code: simResult.xeroProjectCode || null,
        band_id: simResult.matchedBand?.id || null,
        tier_label: simResult.tierLabel,
        field_value: simResult.fieldValue,
        annual_cost: simResult.annualCost,
        prorata_cost: simResult.prorataCost,
        free_period_discount: simResult.freeDiscount || 0,
        rollover_discount: simResult.rolloverDiscount || 0,
        custom_discount_total: simResult.customDiscountTotal || 0,
        custom_discount_details: simResult.customDiscountDetails?.length > 0 ? simResult.customDiscountDetails : null,
        final_cost: !isMemberScoped ? Math.round(((Number(simResult.finalCost) || 0) + addonTotals.subtotal) * 100) / 100 : simResult.finalCost,
        currency: simResult.currency || 'GBP',
        billing_period: simResult.billingPeriod || 'annual',
        purchase_order_number: invoicingSetting?.purchase_order_number || null,
        vat_rate_percent: simResult.vatRatePercent || null,
        vat_amount: !isMemberScoped ? Math.round(((Number(simResult.vatAmount) || 0) + addonTotals.vat) * 100) / 100 : simResult.vatAmount || 0,
        total_with_vat: !isMemberScoped ? confirmChargeTotal : simResult.totalWithVat || simResult.finalCost,
        year_number: simResult.yearNumber || null,
        prorata_days: simResult.prorataDays || null,
        free_period_days_applied: simResult.freePeriodDaysApplied || 0,
        override_applied: simResult.overrideApplied || false,
        override_type: simResult.overrideType || null,
        payment_method: 'stripe',
        stripe_payment_intent_id: paymentIntentId,
        ...formPaymentActivationFields(simResult.commitment, paidAtIso),
        ...(!simResult.commitment && simResult.paymentSchedule ? simResult.paymentSchedule : {}),
        // Card payments are settled immediately — mark the row paid at
        // creation so the reconciliation cron never re-processes it (and
        // never double-fires the membership-paid workflow).
        payment_status: 'paid',
        paid_at: paidAtIso,
        notes: `Payment received via Stripe (form). PI: ${paymentIntentId}. Member: ${member.id}`,
      };

      const writeResult = postGraceSettlement && existingByPI
        ? await supabase.from(historyTable).update({
          payment_status: 'paid', paid_at: paidAtIso,
          ...formPaymentActivationFields(simResult.commitment, paidAtIso),
        }).eq('tenant_id', tenantId).eq(historyIdCol, historyIdVal).eq('id', existingByPI.id)
          .eq('stripe_payment_intent_id', paymentIntentId).in('payment_status', ['unpaid', 'pending'])
          .select('id')
        : await supabase.from(historyTable).insert(insertData);
      const insertError = writeResult.error;
      if (postGraceSettlement && existingByPI && !insertError && !writeResult.data?.length) {
        return res.json({ success: true, already_processed: true, recordCreated: true,
          message: 'Payment already confirmed' });
      }

      if (!insertError) {
        recordCreated = true;
        newlyCreated = true;
      } else if (insertError.code === '23505') {
        console.log(`[FormPayment] Duplicate constraint hit for PI ${paymentIntentId} - already processed`);
        recordCreated = true;
      } else {
        // Task #3278 — do NOT auto-refund here: the charge succeeded and
        // the Stripe membership webhook / reconcile cron will record it
        // (reconstructing the row if needed). Refunding would race the
        // webhook and could produce a refunded-but-paid membership.
        console.error(`[MEMBERSHIP-CONFIRM-FAILURE] [FormPayment] History insert failed after succeeded PI ${paymentIntentId}: ${insertError.message}`, JSON.stringify({ tenantId, memberId: member.id, code: insertError.code }));
        return res.status(500).json({
          error: 'Your card payment was successful and you will receive a Stripe receipt, but we could not finish updating your membership record automatically. It will be reconciled by the administrator shortly — please do NOT pay again.',
          paymentSucceeded: true,
        });
      }
    }

    let xeroInvoice = null;
    let accountingSyncError = null;
    if (useQuoteAccounting && recordCreated) {
      try {
        const { data: history, error } = await supabase.from(historyTable).select('*')
          .eq('tenant_id', tenantId).eq('stripe_payment_intent_id', paymentIntentId).single();
        if (error) throw error;
        const { enqueueQuoteAccounting } = await import('../../_lib/quoteMembershipAccounting.js');
        await enqueueQuoteAccounting({ db: supabase, history, paymentIntent, stripe });
        accountingSyncError = 'Payment received. Accounting is queued for processing.';
      } catch (error) {
        accountingSyncError = 'Payment received. Accounting recovery is pending.';
        console.error('[FormPayment] Quote accounting capture failed:', error.code || error.message);
      }
    } else if (newlyCreated) {
      try {
        const { getAccountingProvider } = await import('../../_lib/accountingProvider.js');
        const memberName = [member.first_name, member.last_name].filter(Boolean).join(' ') || 'Member';

        let invoiceOrgName, invoicingAddress, invoicingEmail;
        if (isMemberScoped) {
          invoiceOrgName = memberName;
          invoicingEmail = member.email || null;
          invoicingAddress = stripeInvoiceAddressFromSnapshot(stripeBillingAddress);
        } else {
          const { data: org } = await supabase
            .from('organization')
            .select('name, invoicing_address, invoicing_email')
            .eq('id', organizationId)
            .single();
          invoiceOrgName = org?.name || 'Organisation';
          invoicingEmail = org?.invoicing_email || null;
          invoicingAddress = stripeInvoiceAddressFromSnapshot(stripeBillingAddress);
        }

        const reference = `Membership ${targetYear}`;

        const _provider = await getAccountingProvider(tenantId);
        xeroInvoice = await _provider.createMembershipInvoice({
          appTenantId: tenantId,
          organizationId: isMemberScoped ? undefined : organizationId,
          organizationName: invoiceOrgName,
          invoicingEmail,
          invoicingAddress: invoicingAddress || undefined,
          membershipYear: targetYear,
          tierLabel: simResult.tierLabel,
          finalCost: simResult.finalCost,
          currency: simResult.currency || 'GBP',
          reference,
          vatRate: simResult.taxType || simResult.matchedBand?.vat_rate || null,
          nominalCode: await resolveMembershipNominalCode(supabase, tenantId, simResult),
          xeroProjectCode: simResult.xeroProjectCode || null,
          markAsPaid: true,
          stripePaymentIntentId: paymentIntentId,
          idempotencyKey: `membership-upfront-invoice:${tenantId}:${paymentIntentId}`,
          invoiceDescription: simResult.config?.invoice_description || null,
          ...(isMemberScoped ? {} : { extraLineItems: buildExtraLineItems(addonLines) }),
        });
        if (xeroInvoice && xeroInvoice.invoice_id) {
          try {
            await supabase
              .from(historyTable)
              .update(buildInvoiceColumnUpdate(xeroInvoice))
              .eq('stripe_payment_intent_id', paymentIntentId)
              .eq('tenant_id', tenantId);
            console.log(`[FormPayment] Updated history record with invoice ${xeroInvoice.invoice_number}`);
          } catch (updateErr) {
            console.error('[FormPayment] Failed to update history with Xero invoice (non-fatal):', updateErr.message);
          }
        }
      } catch (xeroErr) {
        // Task #1112 — was silently swallowed. Flag the history row so the
        // admin UI shows a retry affordance and the warning surfaces in the
        // API response.
        console.error('[FormPayment] Accounting invoice failed for PI ' + paymentIntentId + ':', xeroErr);
        accountingSyncError = xeroErr?.message || String(xeroErr) || 'Unknown accounting provider error';
        try {
          await supabase
            .from(historyTable)
            .update({
              accounting_sync_status: 'failed',
              accounting_sync_error: accountingSyncError.slice(0, 1000),
            })
            .eq('stripe_payment_intent_id', paymentIntentId)
            .eq('tenant_id', tenantId);
        } catch (flagErr) {
          console.error('[FormPayment] Failed to flag accounting_sync_status on history row:', flagErr.message);
        }
      }
    }

    // Task #3110 — fire admin-configured "membership paid" workflows
    // (field_change on payment_status unpaid->paid) for card payments.
    // Fired on Stripe success regardless of accounting-sync outcome, gated
    // on newlyCreated so retries/concurrent confirms never double-fire.
    // Never allowed to break the payment response.
    if (newlyCreated) {
      try {
        const { fireWorkflowForPaidRow } = await import('../../_lib/membershipPaymentReconciliation.js');
        const { data: historyRow } = await supabase
          .from(historyTable)
          .select('*')
          .eq('stripe_payment_intent_id', paymentIntentId)
          .eq('tenant_id', tenantId)
          .maybeSingle();
        if (historyRow) {
          const baseUrl = req.headers.host
            ? `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}`
            : '';
          await fireWorkflowForPaidRow({
            table: historyTable,
            row: historyRow,
            snapshot: { paidAt: historyRow.paid_at || paidAtIso },
            baseUrl,
            source: 'membership_card_payment_confirm',
          });
        } else {
          console.warn(`[FormPayment] Could not reload history row for PI ${paymentIntentId}; membership-paid workflow not fired`);
        }
      } catch (wfErr) {
        console.error(`[FormPayment] Membership-paid workflow trigger failed for PI ${paymentIntentId} (non-fatal):`, wfErr.message);
      }
    }

    const noteTable = isMemberScoped ? 'member_note' : 'organization_note';
    const noteIdCol = isMemberScoped ? 'member_id' : 'organization_id';
    try {
      const memberName = [member.first_name, member.last_name].filter(Boolean).join(' ') || 'Member';
      const invoiceNote = xeroInvoice
        ? ` Xero invoice ${xeroInvoice.invoice_number} created.`
        : recordCreated ? ` Accounting invoice could not be created${accountingSyncError ? ` (${accountingSyncError})` : ''}; flagged for admin retry.` : '';
      const noteData = {
        [noteIdCol]: isMemberScoped ? member.id : organizationId,
        content: `[Membership Fee - Form Payment] Payment received for ${targetYear}. Amount: ${simResult.currency || 'GBP'} ${confirmChargeTotal.toFixed(2)}${simResult.vatAmount > 0 ? ` (incl. VAT ${simResult.vatAmount.toFixed(2)})` : ''}. Stripe PI: ${paymentIntentId}.${invoiceNote}`,
        attachments: [],
      };
      if (isMemberScoped) {
        noteData.author_member_id = member.id;
      } else {
        noteData.member_id = member.id;
      }
      await supabase.from(noteTable).insert(noteData);
    } catch {}

    return res.json({
      success: true,
      recordCreated,
      historyRecordId: existingByPI?.id || null,
      xeroInvoice: xeroInvoice ? { invoice_number: xeroInvoice.invoice_number } : null,
      accountingSyncError: accountingSyncError || null,
      warning: accountingSyncError
        ? 'Your payment was received and your membership is recorded, but the accounting invoice could not be generated automatically. The administrator has been notified and will issue it manually.'
        : null,
      message: 'Payment confirmed successfully',
    });
  }

  return res.status(400).json({ error: 'Unknown action' });
}

async function settleFormZeroDueMembership({
  req,
  res,
  simResult,
  tenantId,
  member,
  organizationId,
  isMemberScoped,
  addonTotals,
}) {
  const table = isMemberScoped ? 'member_membership_history' : 'organisation_membership_history';
  const idColumn = isMemberScoped ? 'member_id' : 'organization_id';
  const idValue = isMemberScoped ? member.id : organizationId;
  const membershipYear = simResult.membershipYear?.label;
  const paidAt = new Date().toISOString();
  const insertData = {
    ...membershipIncentiveSnapshot(simResult),
    ...(snapshotFormMembershipPayment(simResult, [], 'none').simResult.commitment || {}),
    ...(simResult.formRenewalElectionId ? { membership_successor_election_id: simResult.formRenewalElectionId,
      renewal_policy_snapshot: simResult.config } : {}),
    tenant_id: tenantId,
    [idColumn]: idValue,
    membership_year: membershipYear,
    config_id: simResult.config?.id || null,
    xero_project_code: simResult.xeroProjectCode || null,
    band_id: simResult.matchedBand?.id || null,
    tier_label: simResult.tierLabel,
    field_value: simResult.fieldValue,
    annual_cost: simResult.annualCost,
    prorata_cost: simResult.prorataCost,
    free_period_discount: simResult.freeDiscount || 0,
    rollover_discount: simResult.rolloverDiscount || 0,
    custom_discount_total: simResult.customDiscountTotal || 0,
    custom_discount_details: simResult.customDiscountDetails?.length > 0 ? simResult.customDiscountDetails : null,
    final_cost: !isMemberScoped ? Math.round(((Number(simResult.finalCost) || 0) + addonTotals.subtotal) * 100) / 100 : simResult.finalCost,
    currency: simResult.currency || 'GBP',
    billing_period: simResult.billingPeriod || 'annual',
    purchase_order_number: null,
    vat_rate_percent: simResult.vatRatePercent || null,
    vat_amount: !isMemberScoped ? Math.round(((Number(simResult.vatAmount) || 0) + addonTotals.vat) * 100) / 100 : simResult.vatAmount || 0,
    total_with_vat: !isMemberScoped ? getMembershipGrandTotal(simResult, addonTotals) : simResult.totalWithVat ?? simResult.finalCost,
    year_number: simResult.yearNumber || null,
    prorata_days: simResult.prorataDays || null,
    free_period_days_applied: simResult.freePeriodDaysApplied || 0,
    override_applied: simResult.overrideApplied || false,
    override_type: simResult.overrideType || null,
    status: 'active',
    notes: 'Membership activated with no payment due.',
    ...zeroDuePaymentFields(paidAt),
    ...(!simResult.commitment && simResult.paymentSchedule ? simResult.paymentSchedule : {}),
    ...(simResult.commitment ? formPaymentActivationFields(simResult.commitment, paidAt) : {}),
  };

  const { data: insertedRow, error: insertError } = await supabase
    .from(table)
    .insert(insertData)
    .select('*')
    .single();

  if (insertError) {
    if (insertError.code === '23505') {
      return settleExistingFormZeroDueMembership({
        req, res, tenantId, member, organizationId, isMemberScoped, membershipYear,
      });
    }
    console.error('[FormPayment] Could not create zero-due membership history:', insertError.message);
    return res.status(500).json({ error: 'Could not activate the zero-due membership' });
  }

  if (!await deliverFormZeroDueWorkflow(req, res, table, insertedRow, paidAt)) {
    return;
  }

  return res.json({
    success: true,
    zeroDue: true,
    recordCreated: true,
    historyRecordId: insertedRow.id,
    amount: 0,
    membershipYear,
    message: 'Membership activated successfully; no payment was required',
  });
}

async function settleExistingFormZeroDueMembership({
  req, res, tenantId, member, organizationId, isMemberScoped, membershipYear,
}) {
  const table = isMemberScoped ? 'member_membership_history' : 'organisation_membership_history';
  const idColumn = isMemberScoped ? 'member_id' : 'organization_id';
  const idValue = isMemberScoped ? member.id : organizationId;
  const { data: existingRow, error } = await supabase
    .from(table)
    .select(`id, payment_status, paid_at, total_with_vat, ${idColumn}`)
    .eq('tenant_id', tenantId)
    .eq(idColumn, idValue)
    .eq('membership_year', membershipYear)
    .neq('status', 'expired_checkout').neq('status', 'replaced')
    .maybeSingle();
  if (error) {
    console.error('[FormPayment] Could not reload existing zero-due membership:', error.message);
    return res.status(500).json({ error: 'Could not confirm the existing zero-due membership record', retryable: true });
  }
  if (
    !existingRow
    || existingRow.payment_status !== 'paid'
    || !isZeroDueExistingMembership(existingRow)
  ) {
    return res.status(400).json({ error: 'A membership record already exists for this period' });
  }
  if (!await deliverFormZeroDueWorkflow(req, res, table, existingRow, existingRow.paid_at)) return;
  return res.json({
    success: true, zeroDue: true, already_processed: true, recordCreated: true,
    historyRecordId: existingRow.id, amount: 0, membershipYear,
    message: 'Membership was already activated with no payment required',
  });
}

async function deliverFormZeroDueWorkflow(req, res, table, row, paidAt) {
  try {
    const baseUrl = req.headers.host
      ? `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}`
      : '';
    await fireNewZeroDueMembershipPaidWorkflow({
      table, row, paidAt, baseUrl, source: 'form_membership_zero_due',
    });
    return true;
  } catch (workflowError) {
    console.error('[FormPayment] Zero-due paid workflow delivery failed:', workflowError.message);
    res.status(500).json({
      error: 'Membership was activated, but payment confirmation delivery is pending. Please retry.',
      retryable: true,
    });
    return false;
  }
}

function withAddonTotals(costs, addonTotals) {
  return {
    ...costs,
    finalCost: Math.round(((Number(costs.finalCost) || 0) + addonTotals.subtotal) * 100) / 100,
    vatAmount: Math.round(((Number(costs.vatAmount) || 0) + addonTotals.vat) * 100) / 100,
    totalWithVat: Math.round(((Number(costs.totalWithVat) || 0) + addonTotals.total) * 100) / 100,
  };
}
