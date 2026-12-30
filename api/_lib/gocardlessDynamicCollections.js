// Explicit variable-price consent only. Decisions live in the capability-only
// pipeline; this module owns production effects and non-cron integration.
import { supabase } from './database.js';
import { buildIdempotencyKey, gocardlessForTenant } from './gocardless.js';
import { variableMembershipCollectionFunding } from './membershipVariableVoucherAllocation.js';
import {
  DYNAMIC_RESERVATIONS, isDynamicAgreement, dynamicCollectionDate,
  resolveDynamicCollectionPrice as resolvePrice, processDynamicCollection,
  selectDynamicCollections, runDynamicCollection, withoutDynamicCollectionHolds,
} from './directDebitDynamicPipeline.js';
import { isDynamicOwnerReview } from './reconciliationReview.js';

export { DYNAMIC_RESERVATIONS, isDynamicAgreement, dynamicCollectionDate };
export const resolveDynamicCollectionPrice = (agreement, intendedDate, { db = supabase } = {}) =>
  resolvePrice(agreement, intendedDate, { db });
const day = value => new Date(value).toISOString().slice(0, 10);
const equal = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const checked = (result, context) => {
  if (result.error) throw new Error(`${context}: ${result.error.message}`);
  return result.data;
};

export function assertDynamicPayment(reservation, payment, mandateId) {
  if (reservation.amount_minor <= 0 || !payment?.id || payment.amount !== reservation.amount_minor
    || !equal(payment.currency, reservation.currency)
    || payment.links?.mandate !== mandateId || payment.links?.subscription
    || !payment.charge_date || payment.charge_date !== reservation.requested_charge_date) {
    throw new Error('Dynamic collection provider amount, currency, mandate or charge date does not match its reservation');
  }
  if (reservation.gocardless_payment_id && reservation.gocardless_payment_id !== payment.id) {
    throw new Error('Dynamic collection provider payment identity changed');
  }
}

export async function ensureDynamicPlanForAgreement(agreement, deps = {}) {
  const db = deps.db || supabase;
  const gc = typeof deps.gc?.gocardlessForTenant === 'function'
    ? await deps.gc.gocardlessForTenant(agreement.tenant_id, { db })
    : deps.gc || await gocardlessForTenant(agreement.tenant_id, { db });
  if (!isDynamicAgreement(agreement)) throw new Error('Explicit dynamic collection consent is required');
  const terms = agreement.metadata.dd;
  if (terms.voucher_funding?.variable_credit) {
    await (await import('./membershipVoucherMonthly.js')).commitMembershipVoucherMonthly(db, agreement);
  }
  const term = terms.commitment;
  if (!term?.term_key || !term.term_start_date || !term.term_end_date
    || terms.invoicing_mode !== 'per_instalment') throw new Error('Dynamic collection term or invoicing consent is incomplete');
  const idempotencyKey = buildIdempotencyKey('dd-dynamic-plan', agreement.tenant_id, agreement.id, term.term_key);
  let plan = checked(await db.from('membership_payment_plans').select('*')
    .eq('tenant_id', agreement.tenant_id).eq('idempotency_key', idempotencyKey).maybeSingle(), 'Load dynamic plan');
  let created = false;
  if (!plan) {
    const mandate = await gc.getMandate(agreement.gocardless_mandate_id);
    if (mandate?.status !== 'active' || !mandate.next_possible_charge_date) throw new Error('Dynamic collection mandate is not active or has no provider earliest charge date');
    const today = day(typeof deps.now === 'function' ? deps.now() : new Date());
    const align = date => {
      if (terms.first_collection_rule === 'earliest') return date;
      const nominated = terms.first_collection_rule === 'anniversary'
        ? Number(term.term_start_date.slice(8, 10)) : Number(terms.collection_day);
      const wanted = Math.max(1, Math.min(28, nominated || 1));
      const candidate = `${date.slice(0, 8)}${String(wanted).padStart(2, '0')}`;
      return candidate < date ? dynamicCollectionDate(candidate, 2) : candidate;
    };
    let first = align([today, term.term_start_date, mandate.next_possible_charge_date].sort().at(-1));
    const internalDate = align([today, term.term_start_date].sort().at(-1));
    if (terms.voucher_funding?.variable_credit && internalDate <= today && internalDate <= term.term_end_date) {
      const price = await resolvePrice(agreement, internalDate, { db });
      const funding = variableMembershipCollectionFunding({ grossMinor: price.monthly_amount_minor,
        allocatedCreditMinor: terms.voucher_funding.creditSchedule?.find(row => row.ordinal === 1)?.allocatedCreditMinor,
        minimumCashMinor: 100 });
      if (funding.cashMinor === 0) first = internalDate;
    }
    if (first > term.term_end_date) throw new Error('Provider notice window leaves no collection within the purchased term');
    const row = {
      tenant_id: agreement.tenant_id, billing_agreement_id: agreement.id,
      member_id: agreement.member_id || null, organization_id: agreement.organization_id || null,
      provider: 'gocardless', gocardless_mandate_id: agreement.gocardless_mandate_id,
      amount_minor: terms.monthly_amount_minor, currency: terms.currency, interval_unit: 'monthly',
      day_of_month: Number(first.slice(8)), status: 'mandate_pending',
      membership_year: terms.membership_year, start_date: first,
      instalments_total: terms.instalment_count, idempotency_key: idempotencyKey,
      environment: agreement.environment || 'sandbox',
      dynamic_next_collection_date: first,
      metadata: { collection_mode: 'dynamic', dynamic_first_date: first, agreement_id: agreement.id },
    };
    const inserted = await db.from('membership_payment_plans').insert(row).select().single();
    if (inserted.error?.code === '23505') {
      plan = checked(await db.from('membership_payment_plans').select('*')
        .eq('tenant_id', agreement.tenant_id).eq('idempotency_key', idempotencyKey).single(), 'Reload dynamic plan');
    } else {
      plan = checked(inserted, 'Create dynamic plan'); created = true;
    }
  }
  const result = await (deps.collectDynamicPlan || collectDynamicPlan)(plan, { ...deps, db, gc });
  return { created, plan: result.plan || plan, detail: result.detail };
}

export function createLiveDynamicCollectionEffects({ db, getGc, authorizeOperation }) {
  return { async perform(operation) {
    if (authorizeOperation) await authorizeOperation(operation);
    if (operation.type === 'dynamic.finish_schedule') {
      const { tenantId, planId, expectedDate } = operation.payload;
      return checked(await db.from('membership_payment_plans').update({ dynamic_next_collection_date: null })
        .eq('tenant_id', tenantId).eq('id', planId)
        .eq('dynamic_next_collection_date', expectedDate), 'Complete dynamic schedule');
    }
    if (operation.type !== 'dynamic.reserve_collection') throw new Error(`Unknown dynamic effect: ${operation.type}`);
    const { params, existing, plan, agreement, today, bnmsProcessing } = operation.payload;
    let reservation = checked(await db.rpc('reserve_gocardless_dynamic_collection', params),
      existing ? 'Authorize reserved dynamic collection' : 'Reserve dynamic collection');
    // A cron worker may have read before the manual reservation won the lock.
    // Do not turn that stale read into an automatic retry of a manual attempt.
    if (!authorizeOperation && reservation.provider_evidence?.manual_authorization_id) {
      return { plan, skipped: true, persistOutcome: false,
        detail: 'Manual collection reservation requires evidence-only reconciliation; automatic resubmission is disabled' };
    }
    if (!existing) {
      if (bnmsProcessing && reservation.requested_charge_date < today) {
        throw new Error('BNMS pilot reserved charge date is in the past; reconcile before retry');
      }
      reservation = checked(await db.rpc('reserve_gocardless_dynamic_collection', {
        p_tenant_id: plan.tenant_id, p_plan_id: plan.id, p_collection_number: reservation.collection_number,
        p_due_date: reservation.due_date, p_price_snapshot: reservation.price_snapshot,
        p_provider_evidence: reservation.provider_evidence, p_idempotency_key: reservation.idempotency_key,
      }), 'Authorize reserved dynamic collection');
    }
    if (reservation.amount_minor === 0) {
      const { settleVariableVoucherCollection } = await import('./membershipVariableVoucher.js');
      if (reservation.due_date > today) {
        return { plan, skipped: true, detail: 'Voucher-only collection is reserved until its due date' };
      }
      await settleVariableVoucherCollection(db, reservation.id, plan.tenant_id);
      await (await import('./membershipVoucherMonthlyAccounting.js')).postMembershipVoucherMonthlyPayment({
        db, agreement, provider: 'voucher', externalReference: `variable-voucher:${reservation.id}`,
        cashMinor: 0, currency: reservation.currency, collectionDate: reservation.due_date,
      });
      return { plan, submitted: true, detail: 'Collection settled internally by voucher credit; no provider payment created' };
    }
    const client = await getGc(plan.tenant_id);
    if (authorizeOperation && (reservation.amount_minor !== operation.amountMinor
      || reservation.currency !== operation.currency)) {
      throw new Error('Reserved amount changed; review the collection again before submitting');
    }
    const payment = await client.createPayment({
      mandateId: agreement.gocardless_mandate_id, amountMinor: reservation.amount_minor,
      currency: reservation.currency, chargeDate: reservation.requested_charge_date,
      description: `Membership ${agreement.metadata.dd.membership_year} monthly collection`,
      metadata: { tenant_id: plan.tenant_id, plan_id: plan.id, collection_reservation_id: reservation.id },
      idempotencyKey: reservation.idempotency_key,
    });
    assertDynamicPayment(reservation, payment, agreement.gocardless_mandate_id);
    const paymentResult = { id: payment.id, amountMinor: payment.amount,
      currency: payment.currency, date: payment.charge_date, status: payment.status };
    try {
      await attachDynamicPayment(reservation, payment, { db });
    } catch (error) {
      // Validated provider acceptance is still useful evidence when the local
      // transaction fails. It is NOT confirmation of local persistence.
      error.payment = paymentResult;
      throw error;
    }
    return { submitted: true, payment: paymentResult,
    plan: { ...plan, amount_minor: reservation.amount_minor, next_charge_date: payment.charge_date }, detail: 'Dynamic collection scheduled with provider' };
  } };
}

export async function collectDynamicPlan(plan, { db = supabase, gc, now = () => new Date() } = {}) {
  const getGc = async tenantId => gc || (gc = await gocardlessForTenant(tenantId));
  return processDynamicCollection({ db, plan, now: now(), getGc,
    effects: createLiveDynamicCollectionEffects({ db, getGc }) });
}

export async function attachDynamicPayment(reservation, payment, { db = supabase } = {}) {
  return checked(await db.rpc('attach_gocardless_dynamic_payment', {
    p_tenant_id: reservation.tenant_id, p_reservation_id: reservation.id,
    p_payment: payment,
  }), 'Attach dynamic collection provider evidence');
}

export async function resolveDynamicPayment(paymentId, { db = supabase, gc } = {}) {
  const lookup = await db.from(DYNAMIC_RESERVATIONS).select('*').eq('gocardless_payment_id', paymentId).maybeSingle();
  if (['42P01', 'PGRST205'].includes(lookup.error?.code)) return null;
  let reservation = checked(lookup, 'Find dynamic payment reservation');
  let payment = null;
  if (!reservation && typeof gc?.getPayment === 'function' && !gc.gocardlessForTenant) {
    payment = await gc.getPayment(paymentId);
    const metadata = payment?.metadata;
    if (!metadata?.collection_reservation_id) return null;
    reservation = checked(await db.from(DYNAMIC_RESERVATIONS).select('*')
      .eq('id', metadata.collection_reservation_id).eq('tenant_id', metadata.tenant_id)
      .eq('plan_id', metadata.plan_id).maybeSingle(), 'Recover dynamic reservation');
    if (!reservation) throw new Error('Provider dynamic collection has no matching reservation');
  }
  if (!reservation) return null;
  let plan = checked(await db.from('membership_payment_plans').select('*')
    .eq('id', reservation.plan_id).eq('tenant_id', reservation.tenant_id).single(), 'Resolve dynamic payment plan');
  const client = typeof gc?.gocardlessForTenant === 'function'
    ? await gc.gocardlessForTenant(reservation.tenant_id, { db })
    : gc || await gocardlessForTenant(reservation.tenant_id, { db });
  payment ||= await client.getPayment(paymentId);
  if (payment.links?.mandate && payment.links.mandate !== plan.gocardless_mandate_id) {
    const { replacementPaymentPlan } = await import('./gocardlessReplacementHistory.js');
    const historical = await replacementPaymentPlan(db, { plan, paymentId, mandateId: payment.links.mandate });
    if (historical) plan = historical;
  }
  assertDynamicPayment(reservation, payment, plan.gocardless_mandate_id);
  await attachDynamicPayment(reservation, payment, { db });
  return { plan, reservation, payment };
}

// Both cron and the single-plan console action use this exact outcome envelope.
export async function reconcileDynamicCollectionPlan({ db = supabase, plan,
  clientForTenant = gocardlessForTenant, now = () => new Date(), authorizeOperation, manualTiming } = {}) {
  let outcome, failure;
  const errors = [];
  try {
    const getGc = () => clientForTenant(plan.tenant_id);
    outcome = await runDynamicCollection({ db, plan, now: now(), getGc, manualTiming,
      effects: createLiveDynamicCollectionEffects({ db, getGc, authorizeOperation }) });
  } catch (error) {
    failure = error;
    errors.push({ stage: 'dynamic-collection', error: String(error.message) });
  }
  if (outcome?.persistOutcome !== false) {
    const retryAt = now().getTime() + 60 * 60 * 1000;
    const nextCheck = new Date(outcome?.nextCheckAt
      ? Math.min(retryAt, Date.parse(outcome.nextCheckAt)) : retryAt).toISOString();
    try {
      checked(await withoutDynamicCollectionHolds(db.from('membership_payment_plans').update({
        // Console plan reads expose this field too. Keep raw manual provider
        // errors in restricted server diagnostics, not in user-facing records.
        dynamic_collection_error: failure ? (manualTiming
          ? 'Manual collection outcome unconfirmed. Do not retry; finance must reconcile provider evidence.'
          : String(failure.message).slice(0, 1000)) : null,
        dynamic_next_check_at: nextCheck,
      }).eq('id', plan.id).eq('tenant_id', plan.tenant_id)),
      failure ? 'Record dynamic collection error' : 'Clear dynamic collection error');
    } catch (error) {
      errors.push({ stage: 'dynamic-collection-outcome', error: String(error.message) });
    }
  }
  return { outcome, failed: Boolean(failure), payment: outcome?.payment || failure?.payment || null, errors };
}

export async function reconcileDynamicCollections({ db = supabase, clientForTenant = gocardlessForTenant, now = () => new Date(), limit = 100, budgetMs = 45000, clock = Date.now } = {}) {
  const result = { processed: 0, blocked: 0, skipped: 0, review: 0, newReview: 0, errors: 0, details: [] };
  if (budgetMs <= 0) return result;
  const started = clock();
  const plans = checked(await selectDynamicCollections(db, now(), limit), 'Load due dynamic plans');
  let attempted = 0;
  const recordError = (plan, stage, error) => {
    result.errors++;
    result.details.push({ tenant_id: plan.tenant_id, plan: plan.id, stage, error: String(error.message) });
  };
  for (const plan of plans || []) {
    const elapsed = clock() - started;
    if (elapsed >= budgetMs || (attempted > 0 && budgetMs - elapsed < 30000)) break;
    attempted++;
    const { outcome, failed, errors } = await reconcileDynamicCollectionPlan({ db, plan, clientForTenant, now });
    // Only a refusal that was also saved on the plan counts as awaiting review.
    if (errors.length === 1 && errors[0].stage === 'dynamic-collection' && isDynamicOwnerReview(errors[0].error)) {
      result.review++;
      if (!isDynamicOwnerReview(plan.dynamic_collection_error)) result.newReview++;
      result.details.push({ tenant_id: plan.tenant_id, plan: plan.id, review: true, reason: errors[0].error });
      continue;
    }
    if (failed) result.blocked++;
    else if (outcome?.submitted) result.processed++;
    else result.skipped++;
    for (const error of errors) recordError(plan, error.stage, { message: error.error });
  }
  return result;
}