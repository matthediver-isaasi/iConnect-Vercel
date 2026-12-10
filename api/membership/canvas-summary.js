import { membershipPaymentWarning } from '../../shared/membershipPaymentWarning.js';
import { supabase } from '../_lib/database.js';
import { attachAlphaMembershipRecognition, currentMembershipRecognition } from '../_lib/alphaMembershipRecognition.js';
import { getSessionMember } from '../_lib/session.js';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../_lib/tenantContext.js';
import { shapePersistedCommitment, shapeLegacyCurrentMembership } from './member-membership.js';
import { shapePlan } from './payment-plan.js';
import { loadMigratedMandatePresentation, migratedMandatePresentation } from '../_lib/migratedMandatePresentation.js';
import { canvasDirectDebitCollection } from '../_lib/canvasDirectDebitCollection.js';
import { isRetiredCanvasCheckout, loadCanvasRenewalEligibility } from '../_lib/canvasRenewalEligibility.js';
import { signupMonthlyPriceFromAgreement, completedPendingBankActivation } from '../_lib/membershipSignupEvidence.js';
import { resolveMemberAmendmentReadOverlays } from '../_lib/membershipAmendmentReadOverlay.js';
import { applyRenewalJourney, readRenewalJourney } from '../_lib/membershipRenewalJourney.js';
import { loadCanvasRenewalRecovery } from '../_lib/canvasRenewalRecovery.js';
import { loadJoiningJourney } from '../_lib/membershipJoiningJourney.js';
import { loadMembershipEntryOnly } from '../_lib/membershipEntryOnly.js';
import { resolveSavedCollectionPolicy } from '../../shared/gocardlessCollectionPolicy.js';

// This endpoint is deliberately self-only, including for administrators. It
// reads retained commitments and read-only dynamic pricing projections, never
// provider APIs, collection orchestration or payment simulations.
const HISTORY_COLUMNS = 'id, tenant_id, membership_year, tier_label, status, payment_method, billing_period, term_key, term_start_date, term_end_date, membership_renewal_date, commitment_snapshot';
// Only personal billing is supported here. Do not require organisation billing
// columns (or invoice settlement columns) to display an organisation membership.
const PERSONAL_HISTORY_COLUMNS = `${HISTORY_COLUMNS}, member_id, billing_agreement_id, payment_status, notes, currency, config_id, term_duration_months, final_cost, total_with_vat, previous_term_id, cancelled_for_switch_at, renewal_policy_snapshot, payment_grace_exit_id, membership_successor_election_id, membership_payment_quote_id`;
// Restart supersession evidence arrives with a later migration. Before it is
// installed the column cannot exist, and nothing can have been superseded.
const RESTART_HISTORY_COLUMNS = `${PERSONAL_HISTORY_COLUMNS}, membership_successor_election_id, restart_supersession_id`;
const ORGANISATION_HISTORY_COLUMNS = `${HISTORY_COLUMNS}, organization_id`;
const pending = new Set(['pending', 'pending_activation', 'pending_payment', 'pending_payment_setup', 'payment_setup_required', 'mandate_pending', 'first_payment_pending', 'scheduled', 'unpaid']);
const failed = new Set(['failed', 'payment_failed', 'payment_overdue', 'payment_grace_period']);
const stopped = new Set(['paused', 'cancelled', 'canceled', 'payment_plan_cancelled']);
const text = (value) => typeof value === 'string' && value.trim() ? value.trim() : null;
const missingRelation = error => ['42P01', '42703', 'PGRST205'].includes(error?.code);
const currency = value => typeof value === 'string' && /^[A-Za-z]{3}$/.test(value.trim())
  ? value.trim().toUpperCase() : null;
const amount = value => value !== null && value !== undefined && value !== ''
  && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const mandateStatuses = new Set([
  'active', 'pending', 'submitted', 'cancelled', 'canceled', 'expired', 'failed',
]);

export function canvasDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)) return null;
  if (value.includes('T') && !Number.isFinite(Date.parse(value))) return null;
  const day = value.slice(0, 10);
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day ? day : null;
}

function dated(record, today) {
  const commitment = shapePersistedCommitment(record, new Date(`${today}T00:00:00Z`));
  // The report and member tab already recognise this narrowly attested cohort.
  // This is display evidence, never a reconstructed rolling commitment.
  const legacy = shapeLegacyCurrentMembership(record, record.tenant_id, new Date(`${today}T00:00:00Z`));
  // Legacy dated terms need not carry the newer rolling commitment key or
  // snapshot. Explicit retained term dates are evidence; year/created_at aren't.
  const start = canvasDate(commitment?.startDate || record.term_start_date);
  const renewal = canvasDate(commitment?.renewalDate || record.membership_renewal_date);
  const end = canvasDate(commitment?.endDate || record.term_end_date);
  const invalidOrder = start && ((renewal && renewal <= start) || (end && end < start));
  let lifecycle = 'unknown';
  if (!invalidOrder && start) {
    if (start > today || record.status === 'scheduled') lifecycle = 'scheduled';
    else if (renewal ? today < renewal : end && today <= end) lifecycle = 'current';
    else if (renewal || end) lifecycle = 'past';
  }
  if (lifecycle === 'current' && ['expired', 'cancelled', 'canceled'].includes(record.status)) lifecycle = 'past';
  if (currentMembershipRecognition(record, today)) lifecycle = 'current';
  if (legacy) lifecycle = 'current';
  return { record, commitment, legacy, start, renewal: invalidOrder ? null : renewal, lifecycle, validCommencement: !invalidOrder };
}

export function selectCanvasCommitment(personal, organisation, today) {
  const sources = [personal, organisation].map(rows =>
    rows.filter(row => row.payment_status !== 'unverified' && !isRetiredCanvasCheckout(row)).map(row => dated(row, today)));
  const descending = (a, b) => (b.start || '').localeCompare(a.start || '')
    || String(a.record.id).localeCompare(String(b.record.id));
  // Source priority applies to today's term, not the newest recorded row.
  for (const source of sources) {
    const current = source.filter(row => row.lifecycle === 'current').sort(descending)[0];
    if (current) return { ...current, source: source.map(row => row.record) };
  }
  for (const lifecycle of ['scheduled', 'past', 'unknown']) {
    for (const source of sources) {
      const candidates = source.filter(row => row.lifecycle === lifecycle).sort(descending);
      const chosen = lifecycle === 'scheduled' ? candidates.at(-1) : candidates[0];
      if (chosen) return { ...chosen, source: source.map(row => row.record) };
    }
  }
  return null;
}

function paymentMethod(record, commitment, plan) {
  const method = text(commitment?.paymentMethod || record.payment_method);
  const monthly = commitment?.paymentFrequency === 'monthly'
    || ['monthly', 'monthly_direct_debit'].includes(record.billing_period) || plan?.interval_unit === 'monthly';
  if (['manual', 'upfront'].includes(method) && !monthly
      && (commitment?.paymentFrequency === 'upfront' || ['annual', 'one_off'].includes(record.billing_period))) return 'upfront';
  if (['monthly_direct_debit', 'gocardless_monthly', 'direct_debit_monthly'].includes(method)) return 'monthly_direct_debit';
  if (['monthly_card', 'card_monthly', 'stripe_monthly_card'].includes(method)) return 'monthly_card';
  if (['direct_debit', 'gocardless'].includes(method)) return monthly ? 'monthly_direct_debit' : 'direct_debit';
  if (['card', 'stripe'].includes(method)) return monthly ? 'monthly_card' : 'card';
  if (['bank_transfer', 'invoice'].includes(method)) return method;
  if (plan?.provider === 'gocardless') return monthly ? 'monthly_direct_debit' : 'direct_debit';
  if (plan?.provider === 'stripe') return monthly ? 'monthly_card' : 'card';
  return 'unavailable';
}

export function buildCanvasSummary({ selected, plan = null, paused = false, today }) {
  if (!selected) return {
    membership: {
      state: 'none', memberSince: null, membershipType: null, renewalDate: null,
      paymentHistoryFrom: null,
    },
    payment: {
      state: 'none', method: 'unavailable', nextPayment: null, amount: null,
      currency: null, collectionStatus: 'unavailable', plannedPayment: null,
      confirmedPayment: null, nextCollection: null, mandateStatus: null,
    },
  };
  const {
    record, commitment, lifecycle,
    historicalPayment = null, confirmedPayment = null, plannedCollection = null,
  } = selected;
  // A partial/unpaid ledger is a payment fact, not evidence that access ended.
  let membershipState = lifecycle === 'current' ? 'active'
    : lifecycle === 'scheduled' ? 'pending' : lifecycle === 'past' ? 'expired' : 'unavailable';
  if (lifecycle === 'current') {
    if (paused || record.status === 'paused') membershipState = 'paused';
    else if (['expired', 'cancelled', 'canceled'].includes(record.status)) membershipState = 'expired';
    else if (currentMembershipRecognition(record, today)) membershipState = 'active';
    else if (pending.has(record.status)) membershipState = 'pending';
    else if (['failed', 'activation_failed'].includes(record.status)) membershipState = 'failed';
    // Payment grace/overdue is not an access entitlement. Those statuses
    // belong to billing plans, whose arrears policy can preserve or revoke
    // access independently. Unknown history lifecycle values fail closed.
    else if (!['active', 'paid', 'partial', 'partially_paid'].includes(record.status)) membershipState = 'unavailable';
  }
  const membership = {
    source: record.membership_source === 'personal' ? 'personal' : 'organisation',
    state: membershipState,
    ...(currentMembershipRecognition(record, today) ? {
      recognition: { effectiveFrom: record.membershipRecognition.effective_from,
        effectiveUntil: record.membershipRecognition.effective_until },
    } : {}),
    // No current persisted writer records original membership commencement
    // provenance. A retained term start (including a cutover) is insufficient.
    memberSince: null,
    ...(record.membership_source === 'personal' && selected.validCommencement
      && (selected.commitment || (record.billing_period === 'one_off'
        && selected.start && canvasDate(record.term_end_date))) ? {
      termStartDate: canvasDate(record.term_start_date),
      expiryDate: canvasDate(record.term_end_date),
    } : {}),
    membershipType: text(commitment?.tierLabel) || text(commitment?.structureName) || text(record.tier_label),
    renewalDate: selected.renewal || null,
    ...(selected.legacy ? { expiryDate: selected.legacy.endDate } : {}),
    paymentHistoryFrom: canvasDate(historicalPayment?.from),
  };
  const emptyPayment = {
    state: 'unavailable', method: 'unavailable', nextPayment: null, amount: null,
    currency: null, collectionStatus: 'unavailable', plannedPayment: null,
    confirmedPayment: null, nextCollection: null, mandateStatus: null,
  };
  // Organisation payer details are not supported by the member billing cards.
  if (record.membership_source === 'organisation') {
    return { membership, payment: emptyPayment };
  }
  const method = selected.legacy ? 'upfront' : paymentMethod(record, commitment, plan);
  if (!plan) {
    if (selected.legacy) return {
      membership,
      payment: { ...emptyPayment, state: paused ? 'paused' : 'paid', method },
    };
    // Settlement and recurring setup are different facts. A confirmed upfront
    // payment needs no billing agreement. Never use access status, an invoice
    // reference or one paid monthly instalment as evidence of full settlement.
    const frequency = commitment?.paymentFrequency;
    const annual = (record.billing_period || commitment?.billingPeriod) === 'annual';
    const datedOneOff = record.billing_period === 'one_off' && selected.validCommencement
      && !!selected.start && !!canvasDate(record.term_end_date);
    const upfront = frequency === 'upfront' || (!frequency && (annual || datedOneOff));
    const monthly = record.billing_period === 'monthly' || commitment?.billingPeriod === 'monthly'
      || frequency === 'monthly';
    const paidUpfront = lifecycle === 'current' && record.payment_status === 'paid'
      && !record.billing_agreement_id && upfront && !monthly
      && ['card', 'invoice', 'bank_transfer', 'upfront'].includes(method);
    return {
      membership,
      payment: {
        ...emptyPayment, state: paidUpfront ? 'paid' : 'unavailable', method,
      },
    };
  }
  const status = plan.status;
  const agreementStatus = plan?.membership_billing_agreements?.status;
  let state = 'unavailable';
  if (paused || plan?.collection_stopped_at || stopped.has(status) || stopped.has(agreementStatus)) state = 'paused';
  else if (agreementStatus === 'expired') state = 'expired';
  else if (failed.has(status) || failed.has(plan?.last_payment_status)) state = 'failed';
  else if (status === 'expired' || status === 'completed') state = 'expired';
  else if (pending.has(status)) state = 'pending';
  else if (status === 'active') state = 'active';
  const mandate = migratedMandatePresentation(plan);
  if (mandate?.collectionHeld && state === 'pending') state = 'paused';
  if (state === 'pending' && mandate?.awaitingFirstPayment) state = 'first_payment_pending';
  const shaped = shapePlan(plan);
  let nextPayment = null;
  let plannedPayment = null;
  let nextCollection = null;
  const providerDate = canvasDate(plannedCollection?.date);
  if (providerDate && providerDate > today) {
    nextPayment = providerDate;
    nextCollection = {
      date: providerDate,
      amount: amount(plannedCollection.amount),
      currency: currency(plannedCollection.currency),
      status: 'confirmed',
    };
  } else if (plan && ['active', 'pending', 'first_payment_pending', 'failed'].includes(state)) {
    const planDate = canvasDate(shaped.nextPlannedCollectionDate);
    if (planDate && planDate >= today) {
      nextPayment = planDate;
      plannedPayment = {
        date: planDate,
        amount: amount(shaped.nextPlannedCollectionAmount),
        currency: currency(shaped.currency),
      };
      nextCollection = { ...plannedPayment, status: 'planned' };
    }
  }
  const confirmed = confirmedPayment?.date ? {
    date: canvasDate(confirmedPayment.date),
    amount: amount(confirmedPayment.amount),
    currency: currency(confirmedPayment.currency),
    historical: confirmedPayment.historical === true,
  } : null;
  const safeConfirmed = confirmed?.date ? confirmed : null;
  const collectionStatus = nextCollection?.status
    || (['active', 'pending', 'first_payment_pending', 'failed', 'paused'].includes(state)
      ? 'unscheduled' : 'unavailable');
  const retainedAmount = ['active', 'pending', 'first_payment_pending', 'failed'].includes(state)
    ? amount(shaped.nextPlannedCollectionAmount) : null;
  const rawMandateStatus = text(plan.migratedMandateStatus);
  return {
    membership,
    payment: {
      state, method, nextPayment,
      // This is the authoritative next/retained collection amount, never a
      // previous payment amount. Confirmed amounts stay in confirmedPayment.
      amount: nextCollection?.amount ?? retainedAmount,
      currency: nextCollection?.currency || currency(plan.currency),
      collectionStatus,
      plannedPayment,
      confirmedPayment: safeConfirmed,
      nextCollection,
      mandateStatus: mandateStatuses.has(rawMandateStatus) ? rawMandateStatus : null,
    },
  };
}

function belongsTo(row, tenantId, column, ownerId) {
  return row?.tenant_id === tenantId && row[column] === ownerId;
}

// Presentation only: fixed-price annual instalments (including auto-renewing
// ones) are not rolling monthly collections. Never consult today's tier.
function hidesRollingDirectDebitTermEnd(selected, agreement, method) {
  if (selected?.record?.membership_source !== 'personal'
      || method !== 'monthly_direct_debit' || agreement?.provider !== 'gocardless') return false;
  const policy = resolveSavedCollectionPolicy(agreement.metadata?.dd);
  if (policy.evidence !== 'explicit' || policy.end_policy !== 'continue'
      || policy.pricing_policy !== 'dynamic') return false;
  const retained = resolveSavedCollectionPolicy(selected.record.commitment_snapshot);
  // Missing older snapshots are allowed; contradictory or malformed saved
  // policy is not permission to remove a date.
  return retained.evidence === 'missing' || (retained.evidence === 'explicit'
    && retained.end_policy === 'continue' && retained.pricing_policy === 'dynamic');
}

async function readHistory(db, tenantId, column, ownerId, table, source) {
  // Explicit paging prevents PostgREST's default row cap losing commencement.
  let rows = [];
  let columns = source === 'personal' ? RESTART_HISTORY_COLUMNS : ORGANISATION_HISTORY_COLUMNS;
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from(table).select(columns)
      .eq('tenant_id', tenantId).eq(column, ownerId)
      .order('id', { ascending: true }).range(offset, offset + 499);
    if (error?.code === '42703' && columns === RESTART_HISTORY_COLUMNS) {
      columns = PERSONAL_HISTORY_COLUMNS; rows = []; offset = -500; continue;
    }
    if (error) throw error;
    if (!Array.isArray(data) || data.some(row => !belongsTo(row, tenantId, column, ownerId))) {
      throw new Error('Membership history ownership mismatch');
    }
    rows.push(...data.map(row => ({ ...row, membership_source: source })));
    if (data.length < 500) return source === 'personal'
      ? resolveMemberAmendmentReadOverlays({ db, tenantId, history: rows }) : rows;
  }
}

// A scheduled or completed member cancellation is shown truthfully: no future
// collection is promised, and the fenced plan is not described as "paused".
export function withSelfCancellation(summary) {
  const request = summary?.selfCancellation?.request;
  if (request?.state !== 'scheduled') return summary;
  return {
    ...summary,
    payment: {
      ...summary.payment,
      state: 'cancellation_scheduled',
      nextPayment: null, nextCollection: null, plannedPayment: null, plannedCollection: null,
    },
  };
}

export async function matchingBillingEvidence(db, selected, tenantId, memberId) {
  const record = selected?.record;
  if (!record || record.membership_source !== 'personal' || !record.billing_agreement_id) return null;
  const { data: agreement, error } = await db.from('membership_billing_agreements')
    .select('id, tenant_id, member_id, organization_id, provider, status, environment, gocardless_billing_request_id, gocardless_mandate_id, gocardless_subscription_id, redirect_url, cancelled_for_switch_at, membership_successor_election_id, previous_term_id, metadata, term_key, term_start_date, commitment_snapshot')
    .eq('tenant_id', tenantId).eq('member_id', memberId)
    .eq('id', record.billing_agreement_id).maybeSingle();
  if (error) throw error;
  if (!agreement) return null;
  if (!belongsTo(agreement, tenantId, 'member_id', memberId) || agreement.organization_id
      || agreement.id !== record.billing_agreement_id) throw new Error('Billing agreement ownership mismatch');
  const key = agreement.term_key || agreement.commitment_snapshot?.term_key;
  const start = canvasDate(agreement.term_start_date || agreement.commitment_snapshot?.term_start_date);
  // Do not attach the latest member plan (or a renewed agreement) to an old term.
  const selectedKey = selected.commitment?.termKey;
  if ((key && selectedKey && key !== selectedKey) || (start && selected.start && start !== selected.start)) return null;
  if (!(key && selectedKey === key) && !(start && start === selected.start)) return null;
  const { data: plans, error: planError } = await db.from('membership_payment_plans')
    .select('id, tenant_id, member_id, organization_id, billing_agreement_id, provider, status, environment, gocardless_mandate_id, gocardless_subscription_id, interval_unit, membership_year, next_charge_date, dynamic_next_collection_date, last_payment_status, grace_expires_at, collection_stopped_at, amount_minor, currency, metadata')
    .eq('tenant_id', tenantId).eq('member_id', memberId)
    .eq('billing_agreement_id', agreement.id)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1);
  if (planError) throw planError;
  const plan = plans?.[0];
  if (!plan) return { agreement, plan: null };
  if (!belongsTo(plan, tenantId, 'member_id', memberId) || plan.organization_id
      || plan.billing_agreement_id !== agreement.id) throw new Error('Payment plan ownership mismatch');
  if (agreement.provider && plan.provider && agreement.provider !== plan.provider) return null;
  if (plan.membership_year && record.membership_year && plan.membership_year !== record.membership_year) return null;
  const arrears = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error: arrearsError } = await db.from('membership_monthly_arrears_period')
      .select('id, tenant_id, plan_id, amount_minor, settled_at')
      .eq('tenant_id', tenantId).eq('plan_id', plan.id).is('settled_at', null)
      .order('id', { ascending: true }).range(offset, offset + 499);
    if (arrearsError) throw arrearsError;
    if (!Array.isArray(data)
        || data.some(row => !belongsTo(row, tenantId, 'plan_id', plan.id) || row.settled_at !== null)) {
      throw new Error('Arrears ownership mismatch');
    }
    arrears.push(...data);
    if (data.length < 500) break;
  }
  return { agreement, plan: await loadMigratedMandatePresentation(db, {
    ...plan, membership_billing_agreements: agreement, membership_monthly_arrears_period: arrears,
  }) };
}

// A fulfilled, processed billing request establishes authorisation, not an
// active mandate, first payment, or scheduled collection. Never substitute
// this historic signup quote for a current plan's amount.
export async function pendingSignupPrice(db, { selected, agreement, plan, owner, tenantId, today }) {
  const record = selected?.record;
  if (plan || !agreement || !record || record.membership_source !== 'personal'
      || record.tenant_id !== tenantId || record.member_id !== owner.id
      || record.billing_agreement_id !== agreement.id || agreement.tenant_id !== tenantId
      || agreement.member_id !== owner.id || agreement.organization_id
      || agreement.provider !== 'gocardless'
      || !['live', 'sandbox'].includes(agreement.environment)
      || !['current', 'scheduled'].includes(selected.lifecycle)
      || !['pending_payment_setup', 'payment_setup_required', 'mandate_pending'].includes(record.status)
      || record.payment_status !== 'unpaid' || owner.membership_paused
      || agreement.status !== 'mandate_pending'
      || !agreement.gocardless_billing_request_id || !agreement.gocardless_mandate_id
      || agreement.metadata?.dd?.billing_request_mode === 'migration_existing_mandate'
      || agreement.metadata?.dd?.migration_invite_id
      || !['direct_debit', 'gocardless'].includes(record.payment_method)
      || !['monthly', 'monthly_direct_debit'].includes(record.billing_period)
      || selected.start == null) return null;
  // Reject ambiguous retained events before the shared evidence check, which
  // intentionally accepts any exact matching processed fulfillment.
  const { data: events, error } = await db.from('payment_webhook_events')
    .select('event_id')
    .eq('tenant_id', tenantId).eq('provider', 'gocardless')
    .eq('resource_type', 'billing_requests').eq('action', 'fulfilled')
    .eq('resource_id', agreement.gocardless_billing_request_id)
    .eq('processing_status', 'processed').limit(2);
  if (error || !Array.isArray(events) || events.length !== 1) return null;
  return await completedPendingBankActivation(db, tenantId, agreement)
    ? { expectedMonthlyPrice: signupMonthlyPriceFromAgreement(agreement) } : null;
}

export async function collectionEvidence(db, plan, tenantId, memberId, today) {
  if (!plan || plan.provider !== 'gocardless') return null;
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from('gocardless_payments')
      .select('tenant_id, plan_id, amount_minor, currency, charge_date, confirmed_at, status')
      .eq('tenant_id', tenantId).eq('plan_id', plan.id)
      .in('status', ['pending_submission', 'submitted', 'confirmed', 'paid_out'])
      .order('charge_date', { ascending: false }).range(offset, offset + 499);
    if (error) throw error;
    if (!Array.isArray(data) || data.some(row => !belongsTo(row, tenantId, 'plan_id', plan.id))) {
      throw new Error('Collection ownership mismatch');
    }
    rows.push(...data);
    if (data.length < 500) break;
  }
  const dated = rows.map(row => ({ row, chargeDate: canvasDate(row.charge_date) }))
    .filter(item => item.chargeDate).sort((a, b) => a.chargeDate.localeCompare(b.chargeDate));
  const past = dated.filter(item => item.chargeDate <= today
    && ['confirmed', 'paid_out'].includes(item.row.status)).at(-1);
  const future = dated.find(item => item.chargeDate > today);
  const shape = (item, historical = false, isConfirmed = false) => item ? {
    date: isConfirmed && canvasDate(item.row.confirmed_at)
      && canvasDate(item.row.confirmed_at) <= today
      ? canvasDate(item.row.confirmed_at) : item.chargeDate,
    amount: amount(item.row.amount_minor) === null ? null : Number(item.row.amount_minor) / 100,
    currency: item.row.currency,
    historical,
  } : null;
  return { confirmed: shape(past, false, true), planned: shape(future) };
}

export async function pilotHistoricalEvidence(db, selected, plan, tenantId, memberId) {
  if (!selected || !plan || plan.provider !== 'gocardless'
      || plan.membership_billing_agreements?.metadata?.dd?.billing_request_mode !== 'migration_existing_mandate') {
    return null;
  }
  const record = selected.record;
  const adoptionResult = await db.from('bnms_dd_pilot_adoption')
    .select('tenant_id, member_id, agreement_id, plan_id, history_id, historical_import_id')
    .eq('tenant_id', tenantId).eq('member_id', memberId)
    .eq('agreement_id', record.billing_agreement_id).eq('plan_id', plan.id)
    .eq('history_id', record.id).maybeSingle();
  if (adoptionResult.error) {
    if (missingRelation(adoptionResult.error)) return null;
    throw adoptionResult.error;
  }
  const adoption = adoptionResult.data;
  if (!adoption) return null;
  if (!belongsTo(adoption, tenantId, 'member_id', memberId)
      || adoption.agreement_id !== record.billing_agreement_id
      || adoption.plan_id !== plan.id || adoption.history_id !== record.id) {
    throw new Error('Historical adoption ownership mismatch');
  }
  const historyResult = await db.from('bnms_dd_historical_payment')
    .select('tenant_id, member_id, import_id, period, charge_date, amount_minor, currency, provider_status, historical_only')
    .eq('tenant_id', tenantId).eq('member_id', memberId)
    .eq('import_id', adoption.historical_import_id).eq('historical_only', true)
    .order('period', { ascending: true });
  if (historyResult.error) {
    if (missingRelation(historyResult.error)) return null;
    throw historyResult.error;
  }
  const rows = historyResult.data || [];
  if (rows.some(row => !belongsTo(row, tenantId, 'member_id', memberId)
      || row.import_id !== adoption.historical_import_id || row.historical_only !== true)) {
    throw new Error('Historical payment ownership mismatch');
  }
  const confirmed = rows.filter(row => row.provider_status === 'paid_out'
      && canvasDate(row.charge_date)).at(-1);
  const first = rows.map(row => canvasDate(row.period || row.charge_date)).filter(Boolean).sort()[0] || null;
  return {
    from: first,
    latest: confirmed ? {
      date: confirmed.charge_date,
      amount: amount(confirmed.amount_minor) === null ? null : Number(confirmed.amount_minor) / 100,
      currency: confirmed.currency,
      historical: true,
    } : null,
  };
}

export function createCanvasSummaryHandler(dependencies = {}) {
  const db = dependencies.db === undefined ? supabase : dependencies.db;
  const getMember = dependencies.getSessionMember || getSessionMember;
  const getContext = dependencies.getTenantContext || getTenantContext;
  const checkAdmin = dependencies.hasAdminAccess || hasAdminAccess;
  const checkFeature = dependencies.hasFeatureAccess || hasFeatureAccess;
  const now = dependencies.now || (() => new Date());
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Vary', 'Cookie, Authorization, Host');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).json({ error: 'Method not allowed' });
    }
    // No selectors are accepted, even when they repeat the session's own IDs.
    if (Object.keys(req.query || {}).length || Object.keys(req.body || {}).length) {
      return res.status(400).json({ error: 'Membership summary does not accept identity overrides or parameters' });
    }
    if (!db) return res.status(503).json({ error: 'Database not configured' });
    try {
      const [member, context] = await Promise.all([getMember(req), getContext(req)]);
      if (!member?.id) return res.status(401).json({ error: 'Member authentication required' });
      const tenantId = member.tenant_id || member.organization?.tenant_id;
      if (context?.tenantMismatch || (tenantId && context?.tenantId && tenantId !== context.tenantId)) {
        return res.status(409).json({ error: 'Tenant context mismatch' });
      }
      if (!tenantId || !context?.tenantId) return res.status(403).json({ error: 'Membership tenant context required' });
      const adminContext = !context.tenantUserId
        ? { ...context, tenantId, memberId: member.id, roleId: member.role_id || null } : context;
      const isAdmin = await checkAdmin(adminContext);
      if (!isAdmin && !member.role_id) return res.status(403).json({ error: 'Membership role could not be verified' });
      const canViewHistory = isAdmin || (member.role_id
          && await checkFeature(member.role_id, 'commerce.history', member.member_excluded_features));
      const { data: owner, error } = await db.from('member')
        .select('id, tenant_id, organization_id, membership_paused, membership_cancelled')
        .eq('tenant_id', tenantId).eq('id', member.id).maybeSingle();
      if (error) throw error;
      if (!owner) return res.status(404).json({ error: 'Member not found' });
      if (!belongsTo(owner, tenantId, 'id', member.id)) throw new Error('Member ownership mismatch');
      if (!canViewHistory) {
        if (!dependencies.renewalPriceOnly) {
          const joining = await (dependencies.loadJoiningJourney || loadJoiningJourney)(db, { tenantId, owner });
          if (joining.eligible || joining.recovery) return res.json({ membership: { state: 'none' }, payment: { state: 'none' }, joining });
          const paymentRecovery = await (dependencies.loadRenewalRecovery || loadCanvasRenewalRecovery)(db, {
            owner, today: now().toISOString().slice(0, 10),
          });
          if (paymentRecovery.available) return res.json({
            membership: { state: 'unavailable' }, payment: { state: 'unavailable' }, paymentRecovery,
          });
          const { loadFormMembershipRenewalContext } = await import('../_lib/formMembershipRenewalContext.js');
          const { createMembershipSimulator } = await import('../_lib/membershipSimulationCore.js');
          const entry = await loadMembershipEntryOnly(db, { tenantId, owner, now: now(),
            loadContext: dependencies.loadRenewalContext || loadFormMembershipRenewalContext,
            simulate: dependencies.simulate || createMembershipSimulator(db).simulateMembershipForMember });
          if (entry) return res.json(entry);
        }
        return res.status(403).json({ error: 'Membership history access permission required' });
      }
      if (dependencies.renewalPriceOnly) {
        const journey = await (dependencies.readRenewalJourney || readRenewalJourney)(db, tenantId);
        if (journey.mode === 'questionnaire') return res.json({ price: null });
        const { loadFormMembershipRenewalContext } = await import('../_lib/formMembershipRenewalContext.js');
        const { createMembershipSimulator } = await import('../_lib/membershipSimulationCore.js');
        const result = await (dependencies.loadRenewalContext || loadFormMembershipRenewalContext)(db, {
          tenantId, memberId: member.id, now: now(),
          simulate: dependencies.simulate || createMembershipSimulator(db).simulateMembershipForMember,
        });
        const amount = result.simulation?.totalWithVat;
        const currency = result.simulation?.config?.currency;
        const valid = result.simulation?.success === true && result.renewal?.eligible === true && !result.renewal.currentAgreementId
          && Number.isFinite(amount) && amount >= 0 && /^[A-Z]{3}$/.test(currency || '');
        return res.json({ price: valid ? {
          amount, currency, termStart: result.renewal.successorStart, termEnd: result.renewal.successorEnd,
        } : null, state: result.renewal?.state || 'unavailable' });
      }
      // Organisation entitlement comes only from the current scoped member row.
      const [personal, organisation] = await Promise.all([
        readHistory(db, tenantId, 'member_id', member.id, 'member_membership_history', 'personal'),
        owner.organization_id
          ? readHistory(db, tenantId, 'organization_id', owner.organization_id, 'organisation_membership_history', 'organisation')
          : Promise.resolve([]),
      ]);
      const today = now().toISOString().slice(0, 10);
      await attachAlphaMembershipRecognition(db, tenantId, member.id, personal, today);
      const selected = selectCanvasCommitment(personal, organisation, today);
      const billing = await matchingBillingEvidence(db, selected, tenantId, member.id);
      const plan = billing?.plan || null;
      const [managed, historical] = await Promise.all([
        plan?.metadata?.collection_mode === 'dynamic' ? null : collectionEvidence(db, plan, tenantId, member.id, today),
        pilotHistoricalEvidence(db, selected, plan, tenantId, member.id),
      ]);
      const selectedWithEvidence = selected ? {
        ...selected,
        historicalPayment: historical,
        confirmedPayment: managed?.confirmed || historical?.latest || null,
        plannedCollection: managed?.planned || null,
      } : null;
      const summary = buildCanvasSummary({
        selected: selectedWithEvidence, plan, paused: owner.membership_paused === true, today,
      });
      const paymentWarning = membershipPaymentWarning({ agreement: billing?.agreement, plan });
      if (paymentWarning) summary.payment.warning = paymentWarning;
      if (hidesRollingDirectDebitTermEnd(selected, billing?.agreement, summary.payment.method)) {
        summary.payment.hideTermEndDate = true;
      }
      try {
        const completedSetup = await pendingSignupPrice(db, {
          selected, agreement: billing?.agreement, plan, owner, tenantId, today,
        });
        if (completedSetup && summary.membership.state === 'pending') {
          summary.payment = { ...summary.payment, state: 'bank_setup_pending',
            expectedMonthlyPrice: completedSetup.expectedMonthlyPrice };
        }
      } catch {
        // Optional read evidence fails closed without hiding ordinary membership.
      }
      summary.renewal = await loadCanvasRenewalEligibility(db, { selected, owner, history: personal, today, plan });
      if (summary.payment.state === 'bank_setup_pending') summary.renewal = { eligible: false };
      if (summary.renewal.inGrace) {
        summary.membership.grace = summary.renewal;
        summary.membership.membershipYear = selected.record.membership_year;
        summary.membership.expiryDate = selected.record.term_end_date;
        // Payment remains the recorded prior term, never the unpaid renewal.
        summary.payment.state = 'paid';
      }
      summary.renewal = await (dependencies.applyRenewalJourney || applyRenewalJourney)(db, tenantId, summary.renewal,owner.id);
      const paymentRecovery = await (dependencies.loadRenewalRecovery || loadCanvasRenewalRecovery)(db, {
        selected, owner, today,
      });
      if (paymentRecovery.available) summary.paymentRecovery = paymentRecovery;
      const agreement = billing?.agreement;
      if (!plan && agreement && selected?.record?.membership_source === 'personal'
          && selected.record.status === 'pending_payment_setup'
          && selected.record.payment_status === 'unpaid'
          && !owner.membership_paused
          && summary.payment.state !== 'bank_setup_pending'
          && !summary.paymentRecovery?.available
          && agreement.provider === 'gocardless'
          && agreement.status === 'payment_setup_required'
          && !agreement.gocardless_mandate_id
          && !agreement.gocardless_subscription_id
          && !agreement.cancelled_for_switch_at
          && !agreement.membership_successor_election_id
          && !agreement.previous_term_id
          && agreement.gocardless_billing_request_id) {
        const resumeUrl = typeof agreement.redirect_url === 'string'
          && /^https:\/\/pay(?:-sandbox)?\.gocardless\.com\//.test(agreement.redirect_url)
          ? agreement.redirect_url : null;
        summary.unfinishedSetup = {
          available: true,
          provider: 'gocardless',
          resumeUrl,
          canRestart: true,
        };
      }
      // Member self-cancellation: database evidence only, never a provider call.
      // Also checked with no current commitment so a recently completed
      // cancellation is still explained after the purchase is retired.
      if ((plan?.provider === 'gocardless' && selected?.record?.membership_source === 'personal') || !selected) {
        try {
          const loadSelfCancellation = dependencies.loadSelfCancellation || (async actor => {
            const { createMemberDdCancellation } = await import('../_lib/memberDdCancellation.js');
            return createMemberDdCancellation({ db, now }).status(actor);
          });
          const self = await loadSelfCancellation({ tenantId, memberId: member.id, actorId: member.id, actorKind: 'member' });
          if (self?.request || self?.eligible) {
            summary.selfCancellation = { eligible: self.eligible === true, request: self.request || null };
            // A scheduled stop must not be bypassed by renewing; once effective,
            // the normal restart/joining journeys apply again.
            if (self.request?.state === 'scheduled') summary.renewal = { eligible: false };
          }
        } catch {
          // Unknown eligibility never exposes a working cancellation action.
        }
      }
      if (!selected && summary.payment.state === 'none') {
        summary.joining = await (dependencies.loadJoiningJourney || loadJoiningJourney)(db, { tenantId, owner });
      }
      const collected = await canvasDirectDebitCollection(db, { tenantId, owner, plan, summary, today });
      return res.json(withSelfCancellation(collected));
    } catch {
      return res.status(500).json({ error: 'Unable to load membership summary' });
    }
  };
}

export default createCanvasSummaryHandler();