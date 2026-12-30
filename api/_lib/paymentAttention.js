// Payment records waiting for a person, read from the flags the payment jobs
// already save. Read-only.
import {
  XERO_IDENTITY_REVIEW_MESSAGE, DYNAMIC_OWNER_REVIEW_MESSAGE,
  POST_GRACE_REVIEW_REASON, EXPIRED_CHECKOUT_REVIEW_REASON,
} from './reconciliationReview.js';

const PAGE_SIZE = 500;
// Collections are only attempted on these; a stopped or cancelled plan keeps
// its last refusal forever, so it is no longer waiting for anyone.
const LIVE_PLAN = ['active', 'mandate_pending', 'first_payment_pending'];
const SETUP_PENDING = ['payment_setup_required'];
const CLOSED = ['cancelled', 'expired'];

/** A flag is not cleared everywhere, so check the record still needs someone. */
function agreementStillWaiting(row) {
  const reason = String(row.attention_reason || '');
  const aboutSetup = reason === EXPIRED_CHECKOUT_REVIEW_REASON
    || /^(Billing request|Checkout session) .* still '/.test(reason);
  return aboutSetup ? SETUP_PENDING.includes(row.status) : !CLOSED.includes(row.status);
}
// A plan cancelled with money outstanding (payment_plan_cancelled) still counts.
const planStillWaiting = row => row.status !== 'cancelled';
const collectionStillBlocked = row => LIVE_PLAN.includes(row.status) && !row.collection_stopped_at;

const GENERIC_ACTION = 'Check this member’s payment history, then contact them or isaasi support.';

function describeFlag(record) {
  const reason = String(record.attention_reason || '').trim();
  if (reason === POST_GRACE_REVIEW_REASON) {
    return { reason, nextAction: 'Do not take the payment again. Ask isaasi support to complete the restarted membership.' };
  }
  if (reason === EXPIRED_CHECKOUT_REVIEW_REASON) {
    return { reason, nextAction: 'Contact the member, and ask isaasi support to release the unfinished card setup before they try again.' };
  }
  if (/^Billing request .* still 'pending'/.test(reason)) {
    return { reason: 'The member started a Direct Debit setup but has not finished it.',
      nextAction: 'Ask the member to finish setting up their Direct Debit, or ask isaasi support to close the setup.' };
  }
  return { reason: reason.replace(/tenant/gi, 'workspace') || 'Flagged for review.', nextAction: GENERIC_ACTION };
}

async function checked(query, label) {
  const { data, error } = await query;
  if (error) throw new Error(`${label}: ${error.message}`);
  return data || [];
}

/** Every matching row, so one workspace's backlog cannot hide another's. */
async function everyRow(build, label) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const batch = await checked(build().order('updated_at', { ascending: false }).order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1), label);
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return rows;
  }
}

/** All waiting records, for one workspace or (for the daily email) every one. */
export async function loadPaymentAttention(db, { tenantId = null } = {}) {
  const scoped = (table, columns) => {
    const query = db.from(table).select(columns);
    return (tenantId ? query.eq('tenant_id', tenantId) : query);
  };
  const owned = 'id, tenant_id, member_id, organization_id, provider, updated_at';

  const [flaggedAgreements, flaggedPlans, instalments, refused] = await Promise.all([
    everyRow(() => scoped('membership_billing_agreements', `${owned}, status, attention_reason, metadata`)
      .eq('needs_attention', true), 'load flagged agreements'),
    everyRow(() => scoped('membership_payment_plans', `${owned}, status, attention_reason`)
      .eq('needs_attention', true), 'load flagged plans'),
    everyRow(() => scoped('membership_instalment_invoices', 'id, tenant_id, plan_id, provider, updated_at')
      .eq('accounting_sync_status', 'failed')
      .like('accounting_sync_error', `%${XERO_IDENTITY_REVIEW_MESSAGE}%`), 'load blocked invoices'),
    everyRow(() => scoped('membership_payment_plans', `${owned}, status, collection_stopped_at`)
      .like('dynamic_collection_error', `%${DYNAMIC_OWNER_REVIEW_MESSAGE}%`), 'load blocked collections'),
  ]);
  const agreements = flaggedAgreements.filter(agreementStillWaiting);
  const plans = flaggedPlans.filter(planStillWaiting);
  const blocked = refused.filter(collectionStillBlocked);

  const planOwners = new Map();
  const planIds = [...new Set(instalments.map(row => row.plan_id).filter(Boolean))];
  if (planIds.length) {
    const rows = await checked(db.from('membership_payment_plans')
      .select('id, tenant_id, member_id, organization_id').in('id', planIds), 'load invoice plans');
    for (const row of rows) planOwners.set(row.id, row);
  }

  const owners = [...agreements, ...plans, ...blocked, ...planOwners.values()];
  const load = async (table, columns, key) => {
    const ids = [...new Set(owners.map(row => (typeof key === 'function' ? key(row) : row[key])).filter(Boolean))];
    const found = new Map();
    for (let at = 0; at < ids.length; at += 200) {
      const rows = await checked(db.from(table).select(columns).in('id', ids.slice(at, at + 200)), `load ${table}`);
      for (const row of rows) found.set(row.id, row);
    }
    return found;
  };
  const [members, organisations] = await Promise.all([
    load('member', 'id, tenant_id, first_name, last_name, membership_paused, membership_pause_restart_date', 'member_id'),
    load('organization', 'id, tenant_id, name', 'organization_id'),
  ]);

  // A form applicant has no member record until setup finishes.
  const applicants = await load('form_submission', 'id, tenant_id, submitted_by_email', row => row.metadata?.form_submission_id);

  const item = (kind, record, owner, text) => {
    const found = owner?.organization_id ? organisations.get(owner.organization_id) : members.get(owner?.member_id);
    // Never name a record belonging to another workspace.
    const match = found?.tenant_id === record.tenant_id ? found : null;
    const applicant = applicants.get(record.metadata?.form_submission_id);
    const applicantEmail = applicant?.tenant_id === record.tenant_id ? applicant.submitted_by_email : null;
    return {
      id: `${kind}:${record.id}`,
      tenantId: record.tenant_id,
      type: kind,
      name: match?.name || [match?.first_name, match?.last_name].filter(Boolean).join(' ') 
        || (applicantEmail ? `Applicant ${applicantEmail}` : 'Unknown'),
      memberId: owner?.organization_id ? null : owner?.member_id || null,
      provider: record.provider === 'stripe' ? 'Card' : 'Direct Debit',
      updatedAt: record.updated_at,
      ...text,
    };
  };

  return [
    ...agreements.map(row => item('Payment setup', row, row, describeFlag(row))),
    ...plans.map(row => item('Payment plan', row, row, describeFlag(row))),
    ...instalments.map(row => item('Invoice', row, planOwners.get(row.plan_id), {
      reason: 'The Xero invoice was not created: Xero has a contact with the same name that cannot be matched by email.',
      nextAction: 'In Xero, put the member’s invoice email on the correct contact and rename or archive the others. It is then retried automatically.',
    })),
    ...blocked.map(row => {
      const member = members.get(row.member_id);
      const paused = member?.membership_paused;
      return item('Collection', row, row, {
        reason: paused
          ? `No Direct Debit is being collected because the membership is paused${member.membership_pause_restart_date ? ` until ${member.membership_pause_restart_date}` : ''}.`
          : 'No Direct Debit is being collected because the membership is paused or cancelled, or its owner is missing.',
        nextAction: paused
          ? 'No action if the pause is intended. Otherwise resume the membership.'
          : 'Resume the membership, or cancel its Direct Debit plan.',
      });
    }),
  ];
}
