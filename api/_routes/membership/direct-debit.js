// GoCardless Phase 2 — member-facing Direct Debit checkout endpoint.
//
//   POST { action: 'start', memberId }  -> begin monthly-DD payment for the
//     current membership year. Creates (idempotently) the billing agreement
//     with the immutable terms snapshot, the pending membership-history row,
//     and either:
//       - a GoCardless hosted Billing Request Flow (new mandate), returning
//         { authorisationUrl }, or
//       - if the member already has an active mandate (renewal), reuses it:
//         creates the subscription immediately and returns { reusedMandate: true }.
//
//   GET ?memberId=... -> current DD status for the member's latest agreement.
//
// Approval gating: when membership_require_approval is on and fees are not
// approved, the start action is refused BEFORE any agreement is created.

import { supabase } from '../../_lib/database.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import { simulateMembershipForMember } from '../../_lib/membershipSimulation.js';
import { gocardlessForTenant, buildIdempotencyKey } from '../../_lib/gocardless.js';
import { getGocardlessCredentials } from '../../_lib/gocardlessCredentials.js';
import {
  resolveDdOffer,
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
  isMonthlyConsentPolicyCurrent,
} from '../../_lib/gocardlessDirectDebit.js';
import { sendDdLifecycleEmail } from '../../_lib/gocardlessDdEmails.js';
import { markRenewalConfirmed } from '../../_lib/gocardlessDdRenewals.js';
import { getSessionMember } from '../../_lib/session.js';
import { getTenantContext } from '../../_lib/tenantContext.js';
import { recoverInitialCheckout } from '../../_lib/formInitialCheckoutRecovery.js';
import { RenewalSwitchError } from '../../_lib/renewalPaymentSwitch.js';
import { STATUS } from '../../_lib/gocardlessState.js';
import { authorizeMemberAccess } from './payment-plan.js';
import { hasFormPersonalPaymentOwner } from '../../_lib/formPersonalPaymentAuthority.js';
import { isSampleOwner } from '../../_lib/sampleGuard.js';

export default async function handler(req, res) {
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  try {
    let resolvedTenantId = null;
    try {
      const tenantData = await resolveTenantFromRequest(req);
      resolvedTenantId = tenantData?.id || null;
    } catch { /* fall back to member tenant below */ }

    if (req.method === 'GET') return handleGet(req, res, resolvedTenantId);
    if (req.method === 'POST') return handlePost(req, res, resolvedTenantId);
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('[DirectDebit] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

async function loadMember(memberId, resolvedTenantId, res, req) {
  // Only the member themself (by session) or a tenant admin may start or
  // view a Direct Debit plan for this memberId.
  const auth = await authorizeMemberAccess(req, memberId);
  if (!auth.ok) {
    res.status(403).json({ error: 'Not authorized for this member' });
    return null;
  }
  const { data: member } = await supabase
    .from('member')
    .select('id, organization_id, tenant_id, email, first_name, last_name')
    .eq('id', memberId)
    .maybeSingle();
  if (!member?.tenant_id) {
    res.status(404).json({ error: 'Member not found' });
    return null;
  }
  if (auth.via === 'admin' && auth.tenantId !== member.tenant_id) {
    res.status(403).json({ error: 'Member does not belong to your workspace' });
    return null;
  }
  if (resolvedTenantId && member.tenant_id !== resolvedTenantId) {
    res.status(403).json({ error: 'Member does not belong to this workspace' });
    return null;
  }
  if (member.organization_id && !hasFormPersonalPaymentOwner(req, member)) {
    res.status(400).json({ error: 'Direct Debit is only available for individual memberships' });
    return null;
  }
  return member;
}

async function checkApproval(tenantId, memberId, membershipYearLabel) {
  try {
    const { data: setting } = await supabase
      .from('system_settings')
      .select('setting_value')
      .eq('setting_key', 'membership_require_approval')
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (setting?.setting_value !== 'true') return { blocked: false };

    const { data: invoicing } = await supabase
      .from('member_membership_invoicing')
      .select('fees_approved')
      .eq('tenant_id', tenantId)
      .eq('member_id', memberId)
      .eq('membership_year', membershipYearLabel)
      .maybeSingle();
    if (invoicing?.fees_approved) return { blocked: false };
    return { blocked: true };
  } catch {
    return { blocked: false };
  }
}

async function handleGet(req, res, resolvedTenantId) {
  const { memberId } = req.query;
  if (!memberId) return res.status(400).json({ error: 'memberId is required' });
  const member = await loadMember(memberId, resolvedTenantId, res, req);
  if (!member) return;

  const { data: agreements, error } = await supabase
    .from('membership_billing_agreements')
    .select('id, status, provider, gocardless_mandate_id, metadata, created_at')
    .eq('tenant_id', member.tenant_id)
    .eq('member_id', member.id)
    // New DD agreements always declare their provider. The NULL branch keeps
    // the pre-provider-column DD records readable, and is filtered again by
    // their immutable DD snapshot below so a Stripe agreement is never shown
    // on a Direct Debit return page.
    .or('provider.eq.gocardless,provider.is.null')
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: 'Failed to load agreement' });
  const agreement = selectLatestDirectDebitAgreement(agreements);
  if (!agreement) return res.json({ agreement: null });
  return res.json({
    agreement: {
      id: agreement.id,
      status: agreement.status,
      hasMandate: !!agreement.gocardless_mandate_id,
      terms: agreement.metadata?.dd || null,
    },
  });
}

export function selectLatestDirectDebitAgreement(agreements = []) {
  return agreements.find((agreement) => (
    agreement?.provider === 'gocardless'
    || (!agreement?.provider && !!agreement?.metadata?.dd)
  )) || null;
}

async function handleCancelUnfinishedSetup(req, res, resolvedTenantId) {
  const [member, context] = await Promise.all([getSessionMember(req), getTenantContext(req)]);
  if (!member?.id) return res.status(401).json({ error: 'Member authentication required' });
  const tenantId = member.tenant_id || member.organization?.tenant_id;
  if (context?.tenantMismatch || (tenantId && context?.tenantId && tenantId !== context.tenantId)) {
    return res.status(409).json({ error: 'Workspace context mismatch' });
  }
  if (!tenantId || (resolvedTenantId && tenantId !== resolvedTenantId)) {
    return res.status(403).json({ error: 'Member does not belong to this workspace' });
  }
  try {
    const result = await recoverInitialCheckout({
      db: supabase,
      tenantId,
      memberId: member.id,
      gcForAgreement: async (agreement) => gocardlessForTenant(agreement.tenant_id, {
        requiredEnvironment: agreement.environment,
      }),
    });
    return res.status(200).json(result);
  } catch (error) {
    if (error instanceof RenewalSwitchError) {
      return res.status(error.status || 409).json({ error: error.message, code: error.code });
    }
    throw error;
  }
}

async function handlePost(req, res, resolvedTenantId) {
  const { action, memberId, fieldOverrides = {}, configId = null } = req.body || {};
  if (action === 'cancel_unfinished_setup') {
    return handleCancelUnfinishedSetup(req, res, resolvedTenantId);
  }
  if (action !== 'start') return res.status(400).json({ error: 'Unknown action' });
  if (!memberId) return res.status(400).json({ error: 'memberId is required' });
  if (!fieldOverrides || typeof fieldOverrides !== 'object' || Array.isArray(fieldOverrides)) {
    return res.status(400).json({ error: 'fieldOverrides must be an object' });
  }

  const member = await loadMember(memberId, resolvedTenantId, res, req);
  if (!member) return;
  const tenantId = member.tenant_id;
  if (await isSampleOwner(supabase, { memberId: member.id })) return res.status(409).json({ error: 'This is sample content, so no payment can be set up.' });

  const creds = await getGocardlessCredentials(tenantId);
  if (!creds?.accessToken) {
    return res.status(400).json({ error: 'Direct Debit is not available for this organisation' });
  }

  const simResult = ['form-renewal', 'form-joining'].includes(req.membershipPaymentContext?.source)
    ? req.membershipPaymentContext.simulation : await simulateMembershipForMember(tenantId, member.id, {
    source: 'direct-debit',
    mode: 'manual',
    fieldOverrides,
    configId,
  });
  if (!simResult.success) {
    return res.status(400).json({ error: simResult.error || 'Could not calculate membership fees' });
  }
  const offer = resolveDdOffer(simResult);
  if (!offer) {
    return res.status(400).json({ error: 'Monthly Direct Debit is not available for this membership' });
  }

  const yearLabel = simResult.membershipYear?.label;

  // Approval gate — enforced BEFORE the agreement is created.
  const approval = await checkApproval(tenantId, member.id, yearLabel);
  if (approval.blocked) {
    return res.status(403).json({ error: 'Your membership fees are awaiting approval. Please try again once they have been approved.' });
  }

  // Already paid / already in progress for this year?
  const { data: existingHistory } = await supabase
    .from('member_membership_history')
    .select('id, status, payment_status, payment_method, billing_agreement_id')
    .eq('tenant_id', tenantId)
    .eq('member_id', member.id)
    .eq('membership_year', yearLabel)
    .is('cancelled_for_switch_at', null)
    .neq('status', 'expired_checkout')
    .maybeSingle();
  if (existingHistory && existingHistory.payment_method !== 'direct_debit') {
    return res.status(400).json({ error: 'Membership for this year is already recorded with another payment method' });
  }

  // Double-payment guard (Task #3620): an open monthly-card agreement for
  // the same year blocks starting a DD plan (the reverse guard lives in the
  // monthly-card start).
  const { findOpenAgreementForYear } = await import('./monthly-card.js');
  const openOther = await findOpenAgreementForYear({ tenantId, memberId: member.id, yearLabel });
  if (openOther && openOther.provider === 'stripe') {
    return res.status(400).json({ error: 'A monthly card payment plan is already set up for this membership year' });
  }

  const baseIdempotencyKey = buildIdempotencyKey('dd-agree', tenantId, member.id, yearLabel,
    ...(simResult.initialRecoveryGeneration ? [simResult.initialRecoveryGeneration] : []),
    ...(req.membershipPaymentContext?.electionId ? [req.membershipPaymentContext.electionId] : []));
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

  const { claimMembershipTermPayment } = await import('../../_lib/membershipVoucherSettlement.js');
  await claimMembershipTermPayment(supabase, {
    tenantId, memberId: member.id, membershipYear: yearLabel,
    sourceKey: baseIdempotencyKey, rail: 'start_direct_debit',
  });
  const client = await gocardlessForTenant(tenantId);

  // Renewal path: reuse an existing active mandate — no hosted flow needed.
  const reusable = (staleAgreement || unstartedAgreement)
    ? null
    : await findReusableMandate({ tenantId, memberId: member.id });
  let snapshot = unstartedAgreement?.metadata?.dd || buildAgreementSnapshot({
      offer,
      simResult,
      includeBillingRequestPayment: false,
      billingRequestMode: reusable ? 'reused_mandate' : 'mandate_only',
    });

  if (simResult.formRenewal?.state === 'post_grace_renewal') {
    snapshot = { ...snapshot, activation_rule: 'first_payment',
      post_grace_election_id: req.membershipPaymentContext?.electionId };
    if (!snapshot.post_grace_election_id) throw new Error('Restart election is missing');
  }
  const scheduleError = newDdConsentScheduleError(snapshot);
  if (scheduleError) return res.status(400).json(scheduleError);
  let agreementInsert = {
    ...(req.membershipPaymentContext?.electionId ? { membership_successor_election_id: req.membershipPaymentContext.electionId } : {}),
    ...(snapshot.commitment || {}),
    tenant_id: tenantId,
    member_id: member.id,
    agreement_type: 'member',
    provider: 'gocardless',
    status: STATUS.PAYMENT_SETUP_REQUIRED,
    idempotency_key: idempotencyKey,
    environment: creds.environment || 'sandbox',
    metadata: { dd: snapshot, initialRecoveryGeneration: simResult.initialRecoveryGeneration || null, ...(snapshot.commitment?.term_key ? { commitment: snapshot.commitment } : {}) },
  };
  if (reusable) {
    agreementInsert.gocardless_mandate_id = reusable.mandateId;
    agreementInsert.gocardless_customer_id = reusable.customerId;
    agreementInsert.status = STATUS.MANDATE_PENDING;
  }
  const rotatedAgreement = staleAgreement
    ? await rotateStaleMonthlyConsentAgreement({
        agreement: staleAgreement,
        replacementIdempotencyKey: idempotencyKey,
        snapshot,
        gc: client,
      })
    : unstartedAgreement;
  const claim = rotatedAgreement
    ? { agreement: rotatedAgreement, created: false }
    : await claimMonthlyConsentAgreement({ agreementInsert });
  let agreement = claim.agreement;
  snapshot = agreement.metadata?.dd;
  idempotencyKey = agreement.idempotency_key;

  let authorisationUrl = null;
  if (!agreement.gocardless_mandate_id) {
    const existingConsent = classifyMonthlyConsentAgreement(agreement);
    if (existingConsent.resumable) {
      authorisationUrl = agreement.redirect_url;
    } else {
      const billingRequest = await client.createBillingRequest({
      idempotencyKey: buildIdempotencyKey(
        'dd-br',
        tenantId,
        member.id,
        yearLabel,
        idempotencyKey,
        monthlyBillingRequestFingerprint(snapshot),
      ),
      ...buildMonthlyBillingRequest({
        snapshot,
        metadata: { tenant_id: tenantId, member_id: member.id, membership_year: yearLabel },
      }),
    });
    // Send the payer back to the tenant's own site (the request origin),
    // not the platform-level GOCARDLESS_REDIRECT_BASE_URL default.
    const proto = req.headers['x-forwarded-proto'] || 'https';
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const origin = host ? `${proto}://${host}` : null;
      const flow = await client.createBillingRequestFlow({
      billingRequestId: billingRequest.id,
      redirectUri: origin ? `${origin}/membership/direct-debit/complete?member_id=${member.id}` : undefined,
      exitUri: origin ? `${origin}/membership/direct-debit/cancelled?member_id=${member.id}` : undefined,
      idempotencyKey: buildIdempotencyKey('dd-brf', tenantId, member.id, yearLabel, idempotencyKey, billingRequest.id),
      prefilledCustomer: {
        email: member.email || undefined,
        given_name: member.first_name || undefined,
        family_name: member.last_name || undefined,
      },
    });
      agreement = await attachMonthlyConsentFlow({ agreement, billingRequest, flow });
      authorisationUrl = agreement.redirect_url;
    }
  }

  // Pending membership-history row linked to the agreement. The webhook
  // (or the reuse path below) flips it per the tier's activation rule.
  if (!existingHistory) {
    const { error: histErr } = await supabase.from('member_membership_history').insert({
      ...(snapshot.commitment || {}),
      tenant_id: tenantId,
      member_id: member.id,
      membership_year: yearLabel,
      config_id: simResult.config?.id || null,
      xero_project_code: snapshot.xero_project_code || null,
      band_id: simResult.matchedBand?.id || null,
      tier_label: simResult.tierLabel,
      field_value: simResult.fieldValue,
      annual_cost: simResult.annualCost,
      final_cost: snapshot.commitment?.commitment_snapshot?.amounts?.final_cost ?? snapshot.plan_total,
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
      console.error('[DirectDebit] Failed to create membership history row:', histErr);
      return res.status(500).json({ error: 'Failed to record membership' });
    }
  } else if (existingHistory.billing_agreement_id !== agreement.id) {
    const { error: linkErr } = await supabase
      .from('member_membership_history')
      .update({ billing_agreement_id: agreement.id })
      .eq('id', existingHistory.id);
    if (linkErr) console.error('[DirectDebit] Failed to link history row:', linkErr);
  }

  await sendDdLifecycleEmail('setup_started', agreement, { db: supabase });

  // Phase 5: if a confirmation-required renewal notice is pending for this
  // year, this start IS the member's confirmation. Best-effort, never throws.
  await markRenewalConfirmed({ tenantId, memberId: member.id, yearLabel, newAgreementId: agreement.id });

  if (agreement.gocardless_mandate_id) {
    if (!await isAgreementMandateActive(agreement, { gc: client })) {
      return res.json({ agreementId: agreement.id, status: agreement.status, resumed: true });
    }
    // Mandate is already active: create the subscription now and apply the
    // activation rule immediately (same code path the webhook uses).
    const subResult = await ensureSubscriptionForAgreement(agreement, {});
    const actResult = await activateMembershipForAgreement(agreement, { trigger: 'mandate_active' });
    await sendDdLifecycleEmail('mandate_active', agreement, {
      db: supabase,
      extraContext: { firstChargeDate: subResult.plan?.next_charge_date || subResult.plan?.start_date || null },
    });
    return res.json({
      agreementId: agreement.id,
      reusedMandate: true,
      subscriptionCreated: subResult.created,
      activation: actResult.detail,
      membershipStartDate: snapshot.commitment?.term_start_date || snapshot.membership_year_start,
      expectedFirstCollectionDate: subResult.plan?.next_charge_date || subResult.plan?.start_date || null,
    });
  }

  return res.json({ authorisationUrl, flowId: agreement.gocardless_billing_request_flow_id || null, environment: agreement.environment || 'sandbox', agreementId: agreement.id });
}
