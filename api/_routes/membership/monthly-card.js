import { reserveRollingMonthlyRenewal, completeRollingMonthlySetup } from '../../_lib/rollingMonthlyRenewal.js';
// Task #3620 — member-facing monthly card (Stripe subscription) checkout.
//
//   POST { action: 'start', memberId } -> begin monthly-card payment for the
//     current membership year. Creates (idempotently) the billing agreement
//     with the immutable terms snapshot, the pending membership-history row,
//     creates/reuses the Stripe Customer and starts a subscription-mode
//     Checkout Session (fixed number of monthly instalments), returning
//     { checkoutUrl }.
//
//   GET ?memberId=... -> latest card agreement status for the member.
//
// Mirrors api/membership/direct-debit.js: same auth (self-or-admin), same
// approval gate BEFORE any agreement exists, same idempotent re-entry, and
// a mutual-exclusion guard so a member can never pay the same year by card
// plan AND Direct Debit.

import { supabase } from '../../_lib/database.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import { simulateMembershipForMember } from '../../_lib/membershipSimulation.js';
import { getStripeCredentials, findOrCreateStripeCustomer } from '../../_lib/stripeCredentials.js';
import { resolveCardMonthlyOffer, buildCardAgreementSnapshot, CARD_PLAN_KIND } from '../../_lib/stripeMonthlyCard.js';
import { STATUS } from '../../_lib/gocardlessState.js';
import { deferredCardCheckoutOptions } from '../../_lib/stripeDeferredCardTerms.js';
import { authorizeMemberAccess } from './payment-plan.js';
import { hasFormPersonalPaymentOwner } from '../../_lib/formPersonalPaymentAuthority.js';
import { isSampleOwner } from '../../_lib/sampleGuard.js';

const OPEN_AGREEMENT_STATUSES = [
  STATUS.PAYMENT_SETUP_REQUIRED,
  STATUS.MANDATE_PENDING,
  STATUS.FIRST_PAYMENT_PENDING,
  STATUS.ACTIVE,
  STATUS.PAYMENT_GRACE_PERIOD,
  STATUS.PAYMENT_OVERDUE,
];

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
    console.error('[MonthlyCard] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

async function loadMember(memberId, resolvedTenantId, res, req) {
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
  if (resolvedTenantId && member.tenant_id !== resolvedTenantId) {
    res.status(403).json({ error: 'Member does not belong to this workspace' });
    return null;
  }
  if (member.organization_id && !hasFormPersonalPaymentOwner(req, member)) {
    res.status(400).json({ error: 'Monthly card payment is only available for individual memberships' });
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

/**
 * Mutual-exclusion guard: any open agreement of the OTHER provider for the
 * same membership year blocks a new one (double-payment protection both
 * ways). Exported for reuse by the DD start path.
 */
export async function findOpenAgreementForYear({ tenantId, memberId, yearLabel, db = supabase }) {
  const { data, error } = await db
    .from('membership_billing_agreements')
    .select('id, status, provider, metadata')
    .eq('tenant_id', tenantId)
    .eq('member_id', memberId)
    .in('status', OPEN_AGREEMENT_STATUSES)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) {
    console.error('[MonthlyCard] open-agreement lookup failed:', error.message);
    return null;
  }
  return (data || []).find((a) => {
    const snap = a.metadata?.card || a.metadata?.dd;
    return (snap?.membership_year || null) === yearLabel;
  }) || null;
}

/**
 * Annual one-off payment guard: blocked when ANY open monthly-plan agreement
 * (card or Direct Debit) exists for the same membership year. Used by every
 * annual PaymentIntent creation path (public fee token + form field).
 */
export async function annualPaymentBlockedByOpenPlan({ tenantId, memberId, yearLabel, db = supabase }) {
  const open = await findOpenAgreementForYear({ tenantId, memberId, yearLabel, db });
  if (!open) return null;
  return { provider: open.provider || 'gocardless', status: open.status, agreementId: open.id };
}

async function handleGet(req, res, resolvedTenantId) {
  const { memberId } = req.query;
  if (!memberId) return res.status(400).json({ error: 'memberId is required' });
  const member = await loadMember(memberId, resolvedTenantId, res, req);
  if (!member) return;

  const { data: agreements, error } = await supabase
    .from('membership_billing_agreements')
    .select('id, status, provider, stripe_subscription_id, metadata, created_at')
    .eq('tenant_id', member.tenant_id)
    .eq('member_id', member.id)
    .eq('provider', 'stripe')
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) return res.status(500).json({ error: 'Failed to load agreement' });
  const agreement = agreements?.[0] || null;
  if (!agreement) return res.json({ agreement: null });
  return res.json({
    agreement: {
      id: agreement.id,
      status: agreement.status,
      provider: 'stripe',
      hasSubscription: !!agreement.stripe_subscription_id,
      scheduled: agreement.status === STATUS.FIRST_PAYMENT_PENDING
        && !!agreement.stripe_subscription_id
        && agreement.metadata?.card?.deferred_billing?.first_charge_date > new Date().toISOString().slice(0, 10),
      terms: agreement.metadata?.card || null,
    },
  });
}

async function handlePost(req, res, resolvedTenantId) {
  const { action, memberId } = req.body || {};
  if (!['start', 'confirm'].includes(action)) return res.status(400).json({ error: 'Unknown action' });
  if (!memberId) return res.status(400).json({ error: 'memberId is required' });

  const member = await loadMember(memberId, resolvedTenantId, res, req);
  if (!member) return;
  const tenantId = member.tenant_id;
  if (await isSampleOwner(supabase, { memberId: member.id })) return res.status(409).json({ error: 'This is sample content, so no payment can be set up.' });
  if (action === 'confirm') {
    const { data: agreement, error } = await supabase.from('membership_billing_agreements')
      .select('*').eq('tenant_id', tenantId).eq('member_id', member.id).eq('provider', 'stripe')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error('Could not load card setup');
    if (!agreement?.stripe_checkout_session_id) return res.json({ confirmed: false });
    const { reconcileMemberCardCheckout } = await import('../../_lib/reconcileMemberCardCheckout.js');
    return res.json(await reconcileMemberCardCheckout({ agreement, db: supabase }));
  }

  const stripeCredentials = await getStripeCredentials(tenantId, 'membership');
  if (!stripeCredentials?.secret_key || stripeCredentials.is_enabled === false) {
    return res.status(400).json({ error: 'Card payment is not available for this organisation' });
  }

  const simResult = ['form-renewal', 'form-joining'].includes(req.membershipPaymentContext?.source)
    ? req.membershipPaymentContext.simulation
    : await simulateMembershipForMember(tenantId, member.id, { source: 'monthly-card', mode: 'manual' });
  if (!simResult.success) {
    return res.status(400).json({ error: simResult.error || 'Could not calculate membership fees' });
  }
  const offer = resolveCardMonthlyOffer(simResult);
  if (!offer) {
    return res.status(400).json({ error: 'Monthly card payment is not available for this membership' });
  }

  const yearLabel = simResult.membershipYear?.label;

  // Approval gate — enforced BEFORE the agreement is created.
  const approval = await checkApproval(tenantId, member.id, yearLabel);
  if (approval.blocked) {
    return res.status(403).json({ error: 'Your membership fees are awaiting approval. Please try again once they have been approved.' });
  }

  // Already paid / already recorded with another method for this year?
  const { data: existingHistory } = await supabase
    .from('member_membership_history')
    .select('id, status, payment_status, payment_method, billing_agreement_id, stripe_payment_intent_id')
    .eq('tenant_id', tenantId)
    .eq('member_id', member.id)
    .eq('membership_year', yearLabel)
    .is('cancelled_for_switch_at', null)
    .neq('status', 'expired_checkout')
    .maybeSingle();
  if (existingHistory && existingHistory.payment_method !== 'card_monthly') {
    return res.status(400).json({ error: 'Membership for this year is already recorded with another payment method' });
  }
  if (existingHistory && (existingHistory.payment_status === 'paid' || existingHistory.stripe_payment_intent_id)) {
    return res.status(400).json({ error: 'Membership for this year has already been paid' });
  }

  // Double-payment guard: an open Direct Debit agreement for the same year
  // blocks starting a card plan (the reverse guard lives in the DD start).
  const openOther = await findOpenAgreementForYear({ tenantId, memberId: member.id, yearLabel });
  if (openOther && openOther.provider !== 'stripe') {
    return res.status(400).json({ error: 'A monthly Direct Debit plan is already set up for this membership year' });
  }

  const idempotencyKey = `card-agree:${tenantId}:${member.id}:${yearLabel}${req.membershipPaymentContext?.electionId ? `:${req.membershipPaymentContext.electionId}` : ''}${simResult.initialRecoveryGeneration ? `:${simResult.initialRecoveryGeneration}` : ''}`;

  // Idempotent re-entry: reuse the in-flight agreement + its Checkout URL.
  const { data: existingAgreement } = await supabase
    .from('membership_billing_agreements')
    .select('*')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  const isRolling = simResult.config?.start_mode === 'immediate';
  const electedFixed = (!!req.membershipPaymentContext?.electionId && !isRolling)
    || req.membershipPaymentContext?.source === 'form-joining';
  if (existingAgreement && !isRolling && !electedFixed) {
    if (existingAgreement.status === STATUS.PAYMENT_SETUP_REQUIRED && existingAgreement.redirect_url) {
      return res.json({ checkoutUrl: existingAgreement.redirect_url, agreementId: existingAgreement.id, resumed: true });
    }
    return res.json({ agreementId: existingAgreement.id, status: existingAgreement.status, resumed: true });
  }
  if (req.membershipPaymentContext?.electionId && !existingAgreement
      && Date.now() - new Date(req.membershipPaymentContext.electionCreatedAt).getTime() >= 20 * 60 * 60 * 1000) {
    return res.status(409).json({ error: 'The reserved card checkout requires provider reconciliation before retrying.',
      code: 'elected_checkout_review_required' });
  }

  let snapshot = existingAgreement?.metadata?.card || buildCardAgreementSnapshot({ offer, simResult });
  if (simResult.formRenewal?.state === 'post_grace_renewal') {
    snapshot = { ...snapshot, activation_rule: 'first_payment',
      post_grace_election_id: req.membershipPaymentContext?.electionId };
    if (!snapshot.post_grace_election_id) throw new Error('Restart election is missing');
  }
  const Stripe = (await import('stripe')).default;
  const stripe = new Stripe(stripeCredentials.secret_key);
  const environment = stripeCredentials.secret_key.startsWith('sk_test_') ? 'test' : 'live';
  let reservedAgreement = null;
  if (electedFixed) {
    reservedAgreement = existingAgreement;
    if (!reservedAgreement) {
      const result = await supabase.from('membership_billing_agreements').insert({
        ...(snapshot.commitment || {}),
        tenant_id: tenantId, member_id: member.id, agreement_type: 'member',
        provider: 'stripe', status: STATUS.PAYMENT_SETUP_REQUIRED, environment,
        membership_successor_election_id: req.membershipPaymentContext.electionId || null,
        idempotency_key: idempotencyKey, metadata: { card: snapshot, initialRecoveryGeneration: simResult.initialRecoveryGeneration || null,
          ...(snapshot.commitment?.term_key ? { commitment: snapshot.commitment } : {}) },
      }).select().single();
      if (result.error?.code === '23505') {
        const raced = await supabase.from('membership_billing_agreements').select('*')
          .eq('tenant_id', tenantId).eq('idempotency_key', idempotencyKey).single();
        if (raced.error) throw new Error('Could not recover reserved card agreement');
        reservedAgreement = raced.data;
      } else {
        if (['PT409', '40001'].includes(result.error?.code)) return res.status(409).json({ error: result.error.message });
        if (result.error) throw new Error('Could not reserve card agreement');
        reservedAgreement = result.data;
      }
    }
    if ((reservedAgreement.membership_successor_election_id || null) !== (req.membershipPaymentContext.electionId || null)) {
      return res.status(409).json({ error: 'This card agreement belongs to another renewal reservation.' });
    }
    snapshot = reservedAgreement.metadata.card;
    // Save the pending obligation BEFORE a Checkout session can exist.
    if (!existingHistory) {
      const { error } = await supabase.from('member_membership_history').insert({
        tenant_id: tenantId, member_id: member.id, membership_year: yearLabel,
        membership_successor_election_id: req.membershipPaymentContext.electionId,
        term_start_date: simResult.paymentSchedule.term_start_date,
        term_end_date: simResult.paymentSchedule.term_end_date,
        renewal_policy_snapshot: simResult.config,
        config_id: simResult.config.id, band_id: simResult.matchedBand?.id || null,
        xero_project_code: simResult.xeroProjectCode || null,
        tier_label: simResult.tierLabel, field_value: simResult.fieldValue,
        annual_cost: simResult.annualCost, final_cost: snapshot.plan_total,
        currency: offer.currency, billing_period: 'monthly_card',
        vat_rate_percent: simResult.vatRatePercent || null, vat_amount: simResult.vatAmount || 0,
        total_with_vat: snapshot.plan_total, payment_method: 'card_monthly',
        status: 'pending_payment_setup', payment_status: 'unpaid',
        billing_agreement_id: reservedAgreement.id,
      });
      if (error) {
        const recovered = await supabase.from('member_membership_history').select('id')
          .eq('tenant_id', tenantId).eq('member_id', member.id)
          .eq('membership_year', yearLabel).eq('billing_agreement_id', reservedAgreement.id).maybeSingle();
        if (recovered.error || !recovered.data) throw new Error('Could not save the reserved card membership');
      }
    }
    if (reservedAgreement.status !== STATUS.PAYMENT_SETUP_REQUIRED) {
      return res.json({ agreementId: reservedAgreement.id, status: reservedAgreement.status, resumed: true });
    }
    if (reservedAgreement.redirect_url) {
      return res.json({ checkoutUrl: reservedAgreement.redirect_url, agreementId: reservedAgreement.id, resumed: true });
    }
    if (Date.now() - new Date(reservedAgreement.created_at).getTime() >= 20 * 60 * 60 * 1000) {
      return res.status(409).json({ error: 'The interrupted card checkout requires provider reconciliation.',
        code: 'elected_checkout_review_required' });
    }
  }
  if (isRolling) {
    if (snapshot.commitment.term_start_date > new Date().toISOString().slice(0, 10)
        && !snapshot.deferred_billing) {
      return res.status(409).json({ error: `Monthly card payments can begin on ${snapshot.commitment.term_start_date}.`, code: 'rolling_term_not_started' });
    }
    const reservation = await reserveRollingMonthlyRenewal({
      db: supabase, tenantId, memberId: member.id, snapshot, provider: 'stripe', idempotencyKey,
      electionId: req.membershipPaymentContext?.electionId || null,
      previousAgreement: { id: null, environment }, confirmedCheckout: true,
    });
    reservedAgreement = reservation.agreement;
    snapshot = reservation.snapshot;
    if (reservedAgreement.status !== STATUS.PAYMENT_SETUP_REQUIRED) {
      return res.json({ agreementId: reservedAgreement.id, status: reservedAgreement.status, resumed: true });
    }
    if (reservedAgreement.redirect_url) {
      return res.json({ checkoutUrl: reservedAgreement.redirect_url, agreementId: reservedAgreement.id, resumed: true });
    }
    if (Date.now() - new Date(snapshot.accepted_at).getTime() >= 20 * 60 * 60 * 1000) {
      return res.status(409).json({ error: 'The interrupted card checkout requires review before another session can be created.', code: 'rolling_checkout_review_required' });
    }
  }

  const { claimMembershipTermPayment } = await import('../../_lib/membershipVoucherSettlement.js');
  await claimMembershipTermPayment(supabase, {
    tenantId, memberId: member.id, membershipYear: yearLabel,
    sourceKey: idempotencyKey, rail: 'start_monthly_card',
  });
  const customer = await findOrCreateStripeCustomer(stripe, {
    email: member.email,
    name: [member.first_name, member.last_name].filter(Boolean).join(' ') || undefined,
    metadata: { tenant_id: tenantId, member_id: member.id },
    ...((reservedAgreement || req.membershipPaymentContext?.electionId)
      ? { idempotencyKey: `rolling-card-customer:${reservedAgreement?.id || req.membershipPaymentContext.electionId}` } : {}),
  });
  if (!customer?.id) {
    return res.status(502).json({
      error: 'Could not prepare a secure Stripe customer for this membership checkout.',
    });
  }

  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const origin = host ? `${proto}://${host}` : '';

  const currency = (snapshot.currency || 'GBP').toLowerCase();
  const deferredOptions = deferredCardCheckoutOptions(snapshot);
  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      ...(snapshot.deferred_billing ? {
        payment_method_collection: deferredOptions.payment_method_collection,
        payment_method_types: deferredOptions.payment_method_types,
      } : {}),
      // Membership dues are not a Managed Payments digital product. Keep this
      // session on the tenant's direct Stripe subscription integration even
      // when Managed Payments is enabled by default on the Stripe account.
      managed_payments: { enabled: false },
      customer: customer.id,
      billing_address_collection: 'required',
      customer_update: { address: 'auto' },
      line_items: [{
        quantity: 1,
        price_data: {
          currency,
          unit_amount: snapshot.monthly_amount_minor,
          recurring: { interval: 'month' },
          product_data: {
            name: `Membership ${yearLabel || ''}`.trim(),
            description: `${snapshot.instalment_count} monthly instalments of ${snapshot.currency} ${Number(snapshot.monthly_amount).toFixed(2)} (total ${snapshot.currency} ${Number(snapshot.plan_total).toFixed(2)})`,
          },
        },
      }],
      metadata: {
        kind: CARD_PLAN_KIND,
        tenant_id: tenantId,
        member_id: member.id,
        membership_year: yearLabel || '',
        ...(reservedAgreement ? { agreement_id: reservedAgreement.id } : {}),
      },
      subscription_data: {
        metadata: {
          kind: CARD_PLAN_KIND,
          tenant_id: tenantId,
          member_id: member.id,
          membership_year: yearLabel || '',
          agreement_key: idempotencyKey,
        },
        ...deferredOptions.subscription_data,
      },
      success_url: `${origin}/membership/monthly-card/complete?member_id=${member.id}&card=success`,
      cancel_url: `${origin}/membership/monthly-card/cancelled?member_id=${member.id}&card=cancelled`,
    }, (reservedAgreement || req.membershipPaymentContext?.electionId)
      ? { idempotencyKey: `rolling-card-checkout:${reservedAgreement?.id || req.membershipPaymentContext.electionId}` } : undefined);
  } catch (err) {
    console.error('[MonthlyCard] Checkout session creation failed:', err.message);
    return res.status(502).json({ error: 'Could not start card checkout. Please try again.' });
  }

  const agreementInsert = {
    ...(req.membershipPaymentContext?.electionId ? { membership_successor_election_id: req.membershipPaymentContext.electionId } : {}),
    ...(snapshot.commitment || {}),
    tenant_id: tenantId,
    member_id: member.id,
    agreement_type: 'member',
    provider: 'stripe',
    stripe_customer_id: customer?.id || null,
    stripe_checkout_session_id: session.id,
    status: STATUS.PAYMENT_SETUP_REQUIRED,
    idempotency_key: idempotencyKey,
    redirect_url: session.url,
    environment,
    metadata: { card: snapshot, initialRecoveryGeneration: simResult.initialRecoveryGeneration || null, ...(snapshot.commitment?.term_key ? { commitment: snapshot.commitment } : {}) },
  };

  const { data: agreement, error: agreeErr } = reservedAgreement
    ? await supabase.from('membership_billing_agreements').update({
        stripe_customer_id: customer.id, stripe_checkout_session_id: session.id,
        redirect_url: session.url,
      }).eq('id', reservedAgreement.id).eq('tenant_id', tenantId).select().single()
    : await supabase.from('membership_billing_agreements').insert(agreementInsert).select().single();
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
    console.error('[MonthlyCard] Failed to create agreement:', agreeErr);
    const ownershipConflict = ['PT409', '40001'].includes(agreeErr.code);
    // A reserved agreement owns this session even if binding failed. Preserve
    // it for idempotent recovery; it is not an orphan that can be expired.
    if (!reservedAgreement) {
      try { await stripe.checkout.sessions.expire(session.id); } catch {}
    }
    if (ownershipConflict) return res.status(409).json({ error: agreeErr.message });
    return res.status(500).json({ error: 'Failed to start card plan set-up' });
  }

  // Pending membership-history row linked to the agreement (webhook flips it).
  if (!existingHistory && !reservedAgreement) {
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
      billing_period: 'monthly_card',
      vat_rate_percent: simResult.vatRatePercent || null,
      vat_amount: snapshot.commitment?.commitment_snapshot?.amounts?.vat_amount ?? (simResult.vatAmount || 0),
      total_with_vat: snapshot.plan_total,
      payment_method: 'card_monthly',
      status: 'pending_payment_setup',
      payment_status: 'unpaid',
      billing_agreement_id: agreement.id,
      notes: `Monthly card plan: ${offer.instalmentCount} x ${offer.currency} ${offer.monthlyAmount}`,
    });
    if (histErr) {
      console.error('[MonthlyCard] Failed to create membership history row:', histErr);
      return res.status(500).json({ error: 'Failed to record membership' });
    }
  } else if (existingHistory && !existingHistory.billing_agreement_id) {
    const { error: linkErr } = await supabase
      .from('member_membership_history')
      .update({ billing_agreement_id: agreement.id })
      .eq('id', existingHistory.id);
    if (linkErr) console.error('[MonthlyCard] Failed to link history row:', linkErr);
  }
  if (reservedAgreement && isRolling) await completeRollingMonthlySetup(supabase, agreement);

  // Confirm-mode renewal (Task #3621): a member starting a card plan for the
  // renewal year themselves marks any pending 'notice_sent' renewal row
  // confirmed (provider-agnostic; best-effort, mirrors the DD start path).
  try {
    const { markRenewalConfirmed } = await import('../../_lib/gocardlessDdRenewals.js');
    await markRenewalConfirmed({ tenantId, memberId: member.id, yearLabel, newAgreementId: agreement.id });
  } catch {}

  return res.json({ checkoutUrl: session.url, agreementId: agreement.id });
}
