// Records a payment reconciliation cron cannot fix on its own. Only the
// conditions named here count as "awaiting review"; anything else stays a run
// failure.

/** More than this many newly flagged records in one run still fails the run. */
export const NEW_REVIEW_LIMIT = 5;

export const XERO_IDENTITY_REVIEW_MESSAGE =
  'Xero contact name collision without a unique matching email; identity review required';
export const DYNAMIC_OWNER_REVIEW_MESSAGE =
  'Dynamic collection owner is missing, paused or cancelled';
export const POST_GRACE_REVIEW_REASON =
  'Payment received, but the new membership dates could not be saved because they overlap another arrangement.';
export const EXPIRED_CHECKOUT_REVIEW_REASON =
  'Card payment page expired before the member paid; the unfinished card setup is still reserved.';

const POST_GRACE_OVERLAP = /^Post-grace dates were not finalized: (An overlapping |Confirmed dates overlap )/;

export const isXeroIdentityReview = (message) => String(message || '').includes(XERO_IDENTITY_REVIEW_MESSAGE);
export const isDynamicOwnerReview = (message) => String(message || '').includes(DYNAMIC_OWNER_REVIEW_MESSAGE);
export const isPostGraceOverlap = (message) => POST_GRACE_OVERLAP.test(String(message || ''));

export function recordReview(results, { newlyFlagged, ...detail }) {
  results.review = (results.review || 0) + 1;
  if (newlyFlagged) results.newReview = (results.newReview || 0) + 1;
  results.details.push({ ...detail, review: true });
}

export function enforceReviewLimit(results) {
  if ((results.newReview || 0) <= NEW_REVIEW_LIMIT) return;
  results.errors++;
  results.details.push({ error: `${results.newReview} records were newly flagged for review in one run` });
}

const TRANSIENT_GOCARDLESS = /GoCardless [A-Z]+ \S+ failed \(50[0234]\)/;

/** True when every counted error was a temporary GoCardless server response. */
export function onlyTransientGoCardlessErrors(results) {
  if (!results.errors) return false;
  const transient = results.details.filter(detail => TRANSIENT_GOCARDLESS.test(String(detail?.error || ''))).length;
  return transient === results.errors;
}

/**
 * Flag the payment plan behind a payment whose post-grace dates cannot be saved.
 * Returns whether this run flagged it for the first time.
 */
export async function flagPostGracePlan(db, payment) {
  const { data: plan, error } = await db.from('membership_payment_plans')
    .select('id, needs_attention').eq('id', payment.plan_id).eq('tenant_id', payment.tenant_id).maybeSingle();
  if (error || !plan) throw new Error(`load plan for review failed: ${error?.message || 'not found'}`);
  if (plan.needs_attention) return { planId: plan.id, newlyFlagged: false };
  const { error: flagError } = await db.from('membership_payment_plans')
    .update({ needs_attention: true, attention_reason: POST_GRACE_REVIEW_REASON, updated_at: new Date().toISOString() })
    .eq('id', plan.id).eq('tenant_id', payment.tenant_id);
  if (flagError) throw new Error(`flag plan for review failed: ${flagError.message}`);
  return { planId: plan.id, newlyFlagged: true };
}

/** Clear our post-grace flag once the reservation has actually been settled. */
export async function clearResolvedPostGraceFlags(db) {
  const { data: plans, error } = await db.from('membership_payment_plans')
    .select('id, tenant_id, billing_agreement_id')
    .eq('needs_attention', true).eq('attention_reason', POST_GRACE_REVIEW_REASON).limit(100);
  if (error) throw new Error(`load flagged restart plans failed: ${error.message}`);
  let cleared = 0;
  for (const plan of plans || []) {
    const { data: agreement, error: agreementError } = await db.from('membership_billing_agreements')
      .select('membership_successor_election_id')
      .eq('id', plan.billing_agreement_id).eq('tenant_id', plan.tenant_id).maybeSingle();
    if (agreementError) throw new Error(`load flagged restart agreement failed: ${agreementError.message}`);
    if (!agreement?.membership_successor_election_id) continue;
    const { data: reservation, error: reservationError } = await db.from('membership_post_grace_renewal')
      .select('status').eq('tenant_id', plan.tenant_id)
      .eq('election_id', agreement.membership_successor_election_id).maybeSingle();
    if (reservationError) throw new Error(`load flagged restart reservation failed: ${reservationError.message}`);
    if (reservation?.status !== 'settled') continue;
    const { error: clearError } = await db.from('membership_payment_plans')
      .update({ needs_attention: false, attention_reason: null, updated_at: new Date().toISOString() })
      .eq('id', plan.id).eq('tenant_id', plan.tenant_id).eq('attention_reason', POST_GRACE_REVIEW_REASON);
    if (clearError) throw new Error(`clear restart flag failed: ${clearError.message}`);
    cleared++;
  }
  return cleared;
}
