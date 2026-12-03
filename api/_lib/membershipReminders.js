import { assertRenewalBudget, renewalRows } from './membershipRenewalBudget.js';
import { requestsReminderPaymentLink, resolveReminderPaymentQuote } from './reminderPaymentQuote.js';
import { deriveAnnualTerm } from './annualRenewalPolicy.js';
import { resolveMemberAmendmentReadOverlay, effectiveMemberEntitlement } from './membershipAmendmentReadOverlay.js';

const MS_PER_DAY = 1000 * 60 * 60 * 24;
const MEMBER_REMINDER_COLUMNS = 'id, email, first_name, last_name, role_id';

function formatMemberName(member) {
  return [member?.first_name, member?.last_name]
    .map(part => String(part ?? '').trim()).filter(Boolean).join(' ') || member?.email || '';
}

export function createMembershipReminders({
  db: supabase, simulateMembershipForOrg, simulateMembershipForMember,
  replacePlaceholders, getPausedMemberIdSet, loadAddonLines, computeAddonTotals,
  buildAddonDisplayLines, getStripeCredentials, effects, owner = null,
  now = new Date(), trace = () => {},
} = {}) {
const perform = (type, payload, description) => effects.perform({
  type, stage: 'owner-reminders', description, payload,
  conditional: 'Later delivery, inbox and status changes depend on this unperformed operation succeeding.',
});
const sendTenantEmail = payload => perform('reminder.email', payload, 'Send membership reminder email.');
const buildInboxDelivery = payload => perform('reminder.inbox_delivery', payload, 'Prepare membership reminder inbox delivery.');
const recordTransactionalInboxMessage = payload => perform('reminder.inbox_record', payload, 'Record delivered membership reminder in the inbox.');
const resolveCommunicationCategoryIdForLabel = (tenantId, label) => perform('reminder.category', { tenantId, label }, 'Resolve reminder communication category.');
const prepareMembershipFeeToken = ({ client, ...payload }) => perform('reminder.prepare_token', payload, 'Prepare a membership payment-link token for the resolved renewal quote.');
const ownerQuery = (query, memberScope) => !owner ? query : query.eq(memberScope ? 'member_id' : 'organization_id', owner[memberScope ? 'member_id' : 'organization_id'] || '00000000-0000-0000-0000-000000000000');
const rethrowBoundary = error => { if (error?.code === 'DD_DRY_RUN_EFFECT_BOUNDARY') throw error; };
const skipped = reason => trace({ stage: 'owner-reminders', status: 'skipped', reason });
// supabase-js serialises a null filter value as the text "null", which uuid
// columns reject and which previously failed the whole tenant stage. Treat a
// missing identifier as "nothing to look up" before any query is built.
const hasId = value => typeof value === 'string' && value.length > 0;
// A runner that resumes a long-stuck billing day must not burst reminders that
// fell due while it was stuck. Reminders due before the persisted hold date are
// held for owner approval instead of being sent automatically.
const dateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const utcDateKey = date => date.toISOString().slice(0, 10);
// `delivered` is only consulted for reminders that would be held, so normal
// runs perform no extra reads; already-delivered reminders are never reported.
async function holdStale(results, tenantId, sendDateKey, detail, delivered) {
  const holdBefore = results?.__renewalControl?.reminderHoldBefore;
  if (!holdBefore || !(sendDateKey < holdBefore)) return false;
  if (delivered && await delivered()) return false;
  skipped(`Reminder ${detail.reminderId} due ${sendDateKey} is held for owner approval after a stalled catch-up.`);
  if (results) {
    results.heldReminders = (results.heldReminders || 0) + 1;
    (results.details || []).push({ tenantId, stage: 'reminders', status: 'held', code: 'stale_reminder_held',
      sendDate: sendDateKey, holdBefore, ...detail,
      reason: 'Reminder fell due while the renewal day was stalled; not sent automatically pending owner approval.' });
  }
  return true;
}

// A before-renewal ("expires in N days") reminder is inaccurate once the
// rolling renewal date has passed, e.g. after a delayed run. Record it as a
// visible skip; after-renewal (overdue) reminders are unaffected.
function skipPassedBeforeRenewal(results, tenantId, today, { reminder, renewalDate, sendDate, ...detail }) {
  if (reminder.direction === 'after' || !(renewalDate < today)) return false;
  const renewalKey = utcDateKey(renewalDate);
  const reason = `Before-renewal reminder not sent: the renewal date ${renewalKey} has already passed.`;
  skipped(`Reminder ${reminder.id}: ${reason}`);
  if (results) {
    results.skipped = (results.skipped || 0) + 1;
    (results.details || []).push({ tenantId, type: 'reminder', ...detail, reminderId: reminder.id,
      sendDate: utcDateKey(sendDate), status: 'skipped', code: 'renewal_date_passed', reason });
  }
  return true;
}

async function processPaymentLinkReminders(tenantId, results, today) {
  for (const scope of ['member', 'organization']) {
    const memberScope = scope === 'member';
    const column = memberScope ? 'member_id' : 'organization_id';
    const table = memberScope ? 'member_membership_history' : 'organisation_membership_history';
    for await (const originalHistory of reminderRows(() => ownerQuery(supabase.from(table).select('*').eq('tenant_id', tenantId), memberScope),
      results, `payment-links:${scope}`)) {
      if (!hasId(originalHistory[column])) { skipped(`Membership history ${originalHistory.id} has no ${column}.`); continue; }
      const history = memberScope ? await resolveMemberAmendmentReadOverlay({
        db: supabase, tenantId, history: originalHistory,
        asOf: new Date(today).toISOString().slice(0, 10), renewal: true,
      }) : originalHistory;
      if (['cancelled', 'void', 'expired_checkout', 'replaced'].includes(history.status)) { skipped(`Membership history ${history.id} is ${history.status}.`); continue; }
      const { data: histories, error } = await supabase.from(table).select('*').eq('tenant_id', tenantId).eq(column, history[column]);
      if (error) throw new Error(`Could not load reminder owner terms: ${error.message}`);
      let config = history.effective_commitment_snapshot?.config || history.commitment_snapshot?.config;
      if (!config && !hasId(history.config_id)) { skipped(`Membership history ${history.id} has no reminder configuration.`); continue; }
      if (!config) {
        const loaded = await supabase.from('membership_tier_config').select('*').eq('tenant_id', tenantId).eq('id', history.config_id).maybeSingle();
        if (loaded.error) throw new Error(loaded.error.message);
        config = loaded.data;
      }
      if (!config) { skipped(`Membership history ${history.id} has no reminder configuration.`); continue; }
      let term;
      try { term = deriveAnnualTerm(history, config, today); } catch (error) {
        (results?.details || []).push({ tenantId, historyId: history.id, status: 'blocked', reason: error.message });
        continue;
      }
      if (term.start > today) { skipped(`Membership history ${history.id} has not started.`); continue; }
      const reminderConfigId = history.effective_config_id || history.config_id;
      if (!hasId(reminderConfigId)) { skipped(`Membership history ${history.id} has no reminder structure.`); continue; }
      const reminders = await loadActiveReminders(tenantId, reminderConfigId);
      for (const reminder of reminders) {
        assertRenewalBudget(results?.__renewalControl);
        const template = await loadTemplate(tenantId, reminder.email_template_id);
        if (!requestsReminderPaymentLink(template)) { skipped(`Reminder ${reminder.id} is not a payment-link template.`); continue; }
        const sendDate = computeSendDate(term.nextStart, reminder);
        if (sendDate > today) { skipped(`Reminder ${reminder.id} send date has not arrived.`); continue; }
        if (history.term_key && skipPassedBeforeRenewal(results, tenantId, today, { reminder, renewalDate: term.nextStart,
          sendDate, scope, historyId: history.id, termKey: history.term_key })) continue;
        const identity = { tenant_id: tenantId, reminder_id: reminder.id,
          membership_year: history.term_key || `renewal:${history.membership_year}`,
          scope_type: scope, member_id: memberScope ? history.member_id : null,
          organization_id: memberScope ? null : history.organization_id };
        if (await holdStale(results, tenantId, dateKey(sendDate), { reminderId: reminder.id, scope, historyId: history.id,
          membershipYear: identity.membership_year, memberId: identity.member_id, organizationId: identity.organization_id },
        () => reminderDelivered(supabase, identity))) continue;
        const { data: owner, error: ownerError } = await supabase.from(scope).select('*').eq('tenant_id', tenantId).eq('id', history[column]).maybeSingle();
        if (ownerError) throw new Error(ownerError.message);
        if (!owner) continue;
        let recipients = memberScope
          ? (owner.email && (!(reminder.recipient_role_ids || []).length || reminder.recipient_role_ids.includes(owner.role_id)) ? [owner] : [])
          : await resolveOrgRecipients(tenantId, owner.id, reminder.recipient_role_ids);
        const paused = await getPausedMemberIdSet(tenantId, supabase, recipients.map(row => row.id));
        recipients = recipients.filter(row => !paused.has(row.id));
        if (!recipients.length) { skipped(`Reminder ${reminder.id} has no unpaused recipient matching its role and email rules.`); continue; }
        let prepared;
        try {
          prepared = await resolveReminderPaymentQuote({ client: supabase, tenantId, history, histories, now: today,
            simulate: memberScope ? simulateMembershipForMember : simulateMembershipForOrg,
            prepare: prepareMembershipFeeToken, recipients,
            resolveStripeCredentials: getStripeCredentials,
            loadAddonQuote: async (tenant, ownerId, year) => {
              const lines = await loadAddonLines(tenant, ownerId, year);
              return { ...computeAddonTotals(lines), lines: buildAddonDisplayLines(lines) };
            } });
        } catch (error) {
          rethrowBoundary(error);
          if (error.code === 'RENEWAL_BUDGET_EXHAUSTED') throw error;
          prepared = { success: false, code: 'quote_error', message: error.message };
        }
        if (!prepared.success) {
          if (results) {
            results.skipped = (results.skipped || 0) + 1;
            (results.details || []).push({ tenantId, historyId: history.id, reminderId: reminder.id,
              status: prepared.code === 'annual_renewal_not_open' ? 'deferred' : 'blocked', code: prepared.code, reason: prepared.message });
          }
          continue;
        }
        const claim = await claimRollingReminder(supabase, identity, now);
        if (!claim) continue;
        let status = 'sent', sendError = null;
        try {
          const context = buildOrgContext({ org: memberScope ? {} : owner, member: recipients[0],
            membershipYear: prepared.quote.membershipYear,
            simResult: { ...prepared.quote, finalCost: prepared.finalCost, currency: prepared.currency, tierLabel: prepared.tierLabel },
            renewalDate: prepared.renewalDate, reminder });
          Object.assign(context, { member_id: recipients[0].id, member_email: recipients[0].email });
          // Substitute bearer links after the general renderer, whose diagnostics log values.
          const marker = 'MEMBERSHIP_PAYMENT_LINK_MARKER';
          const sanitized = { subject: template.subject?.replace(/\{\{\s*payment_link\s*\}\}/g, marker),
            body: template.body?.replace(/\{\{\s*payment_link\s*\}\}/g, marker) };
          const rendered = renderTemplate(sanitized, scope, context);
          const subject = rendered.subject.replaceAll(marker, prepared.paymentUrl);
          const html = rendered.html.replaceAll(marker, `<a href="${prepared.paymentUrl}">${prepared.paymentUrl}</a>`);
          const delivery = await sendTenantEmail({ tenantId, to: recipients.map(row => row.email), subject, html });
          if (delivery?.success === false) throw new Error(delivery.error || 'Reminder delivery failed');
          for (const recipient of recipients) await recordTransactionalInboxMessage({
            tenantId, memberId: recipient.id, to: recipient.email, subject, html, fromAddress: null,
            communicationCategoryId: await resolveCommunicationCategoryIdForLabel(tenantId, 'membership'), labelKey: 'membership',
          });
        } catch (error) { rethrowBoundary(error); status = 'error'; sendError = error.message; }
        const { error: finishError } = await perform('reminder.finish', {
          values: { status, error: sendError, recipient_email: recipients.map(row => row.email).join(', ') },
          id: claim.id, tenantId, sentAt: claim.sent_at,
        }, 'Complete payment-link reminder delivery claim.');
        if (finishError) throw new Error(finishError.message);
        if (results) {
          results[status === 'sent' ? 'processed' : 'errors'] = (results[status === 'sent' ? 'processed' : 'errors'] || 0) + 1;
          (results.details || []).push({ tenantId, historyId: history.id, reminderId: reminder.id, status, reason: sendError });
        }
      }
    }
  }
}

// A reminder stage has several independently paged streams. Keep their cursors
// together so a later config/member resumes without replaying earlier scopes.
async function* reminderRows(queryFactory, results, stream) {
  const control = results?.__renewalControl;
  if (!control) {
    const { data, error } = await queryFactory();
    if (error) throw new Error(`Could not load reminder candidates: ${error.message}`);
    yield* data || [];
    return;
  }
  if (control.cursor?.[stream] === true) return;
  const save = async value => {
    const next = { ...(control.cursor || {}), [stream]: value };
    await control.checkpoint(next);
    control.cursor = next;
  };
  yield* renewalRows(queryFactory, {
    results,
    control: {
      cursor: control.cursor?.[stream] || null,
      shouldContinue: control.shouldContinue,
      checkpoint: save,
    },
  });
  await save(true);
}

function rollingReminderSendDate(renewalDate, reminder) {
  const date = new Date(`${String(renewalDate).slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime())) throw new Error('Rolling reminder has no valid saved renewal date.');
  date.setUTCDate(date.getUTCDate() + offsetInDays(reminder) * (reminder.direction === 'after' ? 1 : -1));
  return date;
}

// Term-keyed, recoverable delivery claim. A crashed send can be retried after
// the lease; delivery is at-least-once across the external email crash window.
async function claimRollingReminder(client, record, now = new Date()) {
  const sentAt = now.toISOString();
  const identity = {
    tenant_id: record.tenant_id, reminder_id: record.reminder_id,
    membership_year: record.membership_year, scope_type: record.scope_type,
    organization_id: record.organization_id || null, member_id: record.member_id || null,
  };
  if (!hasId(identity.member_id) && !hasId(identity.organization_id)) {
    trace({ stage: 'owner-reminders', status: 'skipped', reason: 'Reminder claim has no member or organisation identifier.' });
    return null;
  }
  let lookup = client.from('membership_tier_reminder_send').select('id, status, sent_at')
    .eq('tenant_id', identity.tenant_id).eq('reminder_id', identity.reminder_id).eq('membership_year', identity.membership_year);
  lookup = identity.member_id ? lookup.eq('member_id', identity.member_id) : lookup.eq('organization_id', identity.organization_id);
  const { data: prior, error: readError } = await lookup.maybeSingle();
  if (readError) throw new Error(`Could not inspect rolling reminder claim: ${readError.message}`);
  if (prior && (prior.status === 'sent'
    || (prior.status === 'processing' && now - new Date(prior.sent_at) < 15 * 60 * 1000))) {
    trace({ stage: 'owner-reminders', status: 'skipped', reason: 'Reminder was already sent or has a recent in-flight delivery claim.' });
    return null;
  }
  const { data: claimed, error: claimError } = await perform('reminder.claim', {
    identity, sentAt, prior,
  }, prior ? 'Reclaim stale or failed membership reminder delivery.' : 'Reserve membership reminder delivery.');
  if (claimError?.code === '23505') return null;
  if (claimError) throw new Error(`Could not reclaim rolling reminder: ${claimError.message}`);
  return claimed;
}

async function reminderDelivered(client, record) {
  let lookup = client.from('membership_tier_reminder_send').select('id, status')
    .eq('tenant_id', record.tenant_id).eq('reminder_id', record.reminder_id).eq('membership_year', record.membership_year);
  lookup = hasId(record.member_id) ? lookup.eq('member_id', record.member_id) : lookup.eq('organization_id', record.organization_id);
  const { data, error } = await lookup.maybeSingle();
  if (error) throw new Error(`Could not inspect reminder delivery: ${error.message}`);
  return data?.status === 'sent';
}

function rollingReminderCandidates(histories, today) {
  const date = new Date(today).toISOString().slice(0, 10);
  return (histories || []).filter(row =>
    row.term_key && row.commitment_snapshot?.config && row.membership_renewal_date
    && row.term_start_date <= date && !['cancelled', 'void'].includes(row.status)
    && !(histories || []).some(next =>
      next.id !== row.id
      && (next.member_id || next.organization_id) === (row.member_id || row.organization_id)
      && next.tenant_id === row.tenant_id
      && next.term_start_date >= row.membership_renewal_date
      && (next.payment_status === 'paid' || next.paid_at)
      && !['cancelled', 'void'].includes(next.status)));
}

async function processRollingReminders(tenantId, results, today) {
  const paused = results?.__renewalControl ? null : await getPausedMemberIdSet(tenantId);
  for (const scope of ['member', 'organization']) {
    const memberScope = scope === 'member';
    const table = memberScope ? 'member_membership_history' : 'organisation_membership_history';
    const histories = reminderRows(() => ownerQuery(supabase.from(table).select('*')
      .eq('tenant_id', tenantId).not('term_key', 'is', null), memberScope), results, `rolling:${scope}`);
    for await (const originalHistory of histories) {
      if (!hasId(memberScope ? originalHistory.member_id : originalHistory.organization_id)) {
        skipped(`History ${originalHistory.id} has no ${memberScope ? 'member' : 'organisation'} identifier.`); continue;
      }
      const history = memberScope ? await resolveMemberAmendmentReadOverlay({
        db: supabase, tenantId, history: originalHistory,
        asOf: new Date(today).toISOString().slice(0, 10), renewal: true,
      }) : originalHistory;
      if (!rollingReminderCandidates([history], today).length) { skipped(`History ${history.id} is not a current trusted rolling reminder candidate.`); continue; }
      if (memberScope && (paused || await getPausedMemberIdSet(tenantId, supabase, [history.member_id])).has(history.member_id)) continue;
      // Successors may be beyond this page. A tenant/owner-scoped existence
      // query preserves suppression without loading all purchased histories.
      const { data: renewed, error: renewedError } = await supabase.from(table).select('id')
        .eq('tenant_id', tenantId)
        .eq(memberScope ? 'member_id' : 'organization_id', memberScope ? history.member_id : history.organization_id)
        .neq('id', history.id).gte('term_start_date', history.membership_renewal_date)
        .not('status', 'in', '(cancelled,void)')
        .or('payment_status.eq.paid,paid_at.not.is.null').limit(1);
      if (renewedError) throw new Error(`Could not check renewed reminder term: ${renewedError.message}`);
      if (renewed?.length) { skipped(`History ${history.id} already has a paid successor.`); continue; }
      const { data: owner, error: ownerError } = await supabase.from(memberScope ? 'member' : 'organization')
        .select(memberScope ? MEMBER_REMINDER_COLUMNS : 'id, name')
        .eq('tenant_id', tenantId).eq('id', memberScope ? history.member_id : history.organization_id).maybeSingle();
      if (ownerError) throw new Error(`Could not load rolling reminder recipient: ${ownerError.message}`);
      if (!owner) continue;
      const reminders = await loadActiveReminders(tenantId, history.effective_config_id || history.config_id);
      const renewalDate = new Date(`${history.membership_renewal_date}T00:00:00.000Z`);
      for (const reminder of reminders) {
        assertRenewalBudget(results?.__renewalControl);
        const sendDate = rollingReminderSendDate(history.membership_renewal_date, reminder);
        if (sendDate > today) { skipped(`Reminder ${reminder.id} send date has not arrived.`); continue; }
        // Payment-link templates are routed (and expiry-checked) by processPaymentLinkReminders.
        const template = await loadTemplate(tenantId, reminder.email_template_id);
        if (template && requestsReminderPaymentLink(template)) continue;
        if (skipPassedBeforeRenewal(results, tenantId, today, { reminder, renewalDate, sendDate,
          scope, historyId: history.id, termKey: history.term_key })) continue;
        const roles = reminder.recipient_role_ids || [];
        let recipients = memberScope
          ? (owner.email && (!roles.length || roles.includes(owner.role_id)) ? [owner] : [])
          : await resolveOrgRecipients(tenantId, owner.id, roles);
        if (!memberScope && recipients.length) {
          const recipientPauses = paused || await getPausedMemberIdSet(tenantId, supabase, recipients.map(member => member.id));
          recipients = recipients.filter(member => !recipientPauses.has(member.id));
        }
        if (!recipients.length) continue;
        if (!template) continue;
        if (await holdStale(results, tenantId, utcDateKey(sendDate), { reminderId: reminder.id, scope, historyId: history.id,
          membershipYear: history.term_key, memberId: memberScope ? owner.id : null, organizationId: memberScope ? null : owner.id },
        () => reminderDelivered(supabase, { tenant_id: tenantId, reminder_id: reminder.id, membership_year: history.term_key,
          member_id: memberScope ? owner.id : null, organization_id: memberScope ? null : owner.id }))) continue;
        const claim = await claimRollingReminder(supabase, {
          tenant_id: tenantId, reminder_id: reminder.id, membership_year: history.term_key, scope_type: scope,
          member_id: memberScope ? owner.id : null, organization_id: memberScope ? null : owner.id,
        }, now);
        if (!claim) continue;
        const first = recipients[0];
        const data = buildOrgContext({
          org: memberScope ? {} : owner, member: first,
          membershipYear: { label: `${history.term_start_date} – ${history.term_end_date}` },
          simResult: { tierLabel: effectiveMemberEntitlement(history)?.tierLabel || history.tier_label,
            finalCost: history.final_cost, currency: history.currency },
          renewalDate, reminder,
        });
        Object.assign(data, { member_id: first.id, member_email: first.email });
        const { subject, html } = renderTemplate(template, scope, data);
        let status = 'sent';
        let sendError = null;
        try {
          await sendTenantEmail({ tenantId, to: recipients.map(member => member.email), subject, html });
          for (const recipient of recipients) {
            await recordTransactionalInboxMessage({
              tenantId, memberId: recipient.id, to: recipient.email, subject, html,
              fromAddress: null, communicationCategoryId: await resolveCommunicationCategoryIdForLabel(tenantId, 'membership'),
              labelKey: 'membership',
            });
          }
        } catch (error) {
          if (error.code === 'RENEWAL_BUDGET_EXHAUSTED') throw error;
          rethrowBoundary(error);
          status = 'error';
          sendError = error.message;
        }
        const { error: finishError } = await perform('reminder.finish', {
          values: { status, error: sendError, recipient_email: recipients.map(member => member.email).join(', ') },
          id: claim.id, tenantId, sentAt: claim.sent_at,
        }, 'Complete rolling reminder delivery claim.');
        if (finishError) throw new Error(`Could not complete rolling reminder delivery: ${finishError.message}`);
        if (results) {
          results[status === 'sent' ? 'processed' : 'errors'] = (results[status === 'sent' ? 'processed' : 'errors'] || 0) + 1;
          (results.details || []).push({ tenantId, type: 'reminder', scope, historyId: history.id, termKey: history.term_key, status, reason: sendError });
        }
      }
    }
  }
}

function toMidnight(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  d.setHours(0, 0, 0, 0);
  return d;
}

function offsetInDays(reminder) {
  const value = Number(reminder.offset_value) || 0;
  const unit = reminder.offset_unit === 'weeks' ? 7 : 1;
  return value * unit;
}

function computeSendDate(renewalDate, reminder) {
  const days = offsetInDays(reminder);
  const signed = reminder.direction === 'after' ? days : -days;
  return addDays(renewalDate, signed);
}

function formatLabel(reminder) {
  const value = Number(reminder.offset_value) || 0;
  const unit = reminder.offset_unit === 'weeks' ? 'week' : 'day';
  const suffix = value === 1 ? '' : 's';
  if (value === 0) return reminder.direction === 'after' ? 'On renewal day' : 'On renewal day';
  return `${value} ${unit}${suffix} ${reminder.direction}`;
}

async function loadActiveReminders(tenantId, configId) {
  if (!hasId(configId)) return [];
  const { data, error } = await supabase
    .from('membership_tier_reminder')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('config_id', configId)
    .eq('is_active', true);

  if (error) {
    if (error.code === '42P01') return [];
    throw new Error(`Could not load active reminders: ${error.message}`);
  }
  return data || [];
}

async function loadTemplate(tenantId, templateId) {
  if (!templateId) return null;
  const { data, error } = await supabase
    .from('email_template')
    .select('id, subject, body, is_active')
    .eq('id', templateId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) throw new Error(`Could not load reminder template: ${error.message}`);
  if (!data || data.is_active === false) return null;
  return data;
}

async function resolveOrgRecipients(tenantId, organizationId, roleIds) {
  if (!Array.isArray(roleIds) || roleIds.length === 0) return [];
  const { data: members, error } = await supabase
    .from('member')
    .select(MEMBER_REMINDER_COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('organization_id', organizationId)
    .in('role_id', roleIds);
  if (error) throw new Error(`Could not load reminder recipients: ${error.message}`);
  return (members || []).filter(m => m.email);
}

function buildOrgContext({ org, member, membershipYear, simResult, renewalDate, reminder }) {
  const memberName = formatMemberName(member);
  return {
    organization_id: org.id,
    organization_name: org.name,
    organizationName: org.name,
    member_name: memberName,
    memberName,
    membership_year: membershipYear.label,
    membershipYear: membershipYear.label,
    renewal_date: renewalDate.toISOString().split('T')[0],
    renewalDate: renewalDate.toISOString().split('T')[0],
    tier_label: simResult.tierLabel || '',
    tierLabel: simResult.tierLabel || '',
    final_cost: simResult.finalCost != null ? Number(simResult.finalCost).toFixed(2) : '',
    finalCost: simResult.finalCost != null ? Number(simResult.finalCost).toFixed(2) : '',
    currency: simResult.currency || 'GBP',
    reminder_label: reminder.label || formatLabel(reminder),
  };
}

function renderTemplate(template, entityType, data) {
  const subject = replacePlaceholders(template.subject || '', entityType, data, {}) || '';
  const html = replacePlaceholders(template.body || '', entityType, data, {}) || '';
  return { subject, html };
}

async function alreadySent({ tenantId, reminderId, membershipYear, organizationId = null, memberId = null }) {
  let query = supabase
    .from('membership_tier_reminder_send')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('reminder_id', reminderId)
    .eq('membership_year', membershipYear)
    .limit(1);
  if (organizationId) query = query.eq('organization_id', organizationId);
  if (memberId) query = query.eq('member_id', memberId);
  const { data, error } = await query;
  if (error) {
    throw new Error(`Could not check reminder delivery: ${error.message}`);
  }
  return (data || []).length > 0;
}

async function logSend({ tenantId, reminderId, membershipYear, scopeType, organizationId = null, memberId = null, recipientEmail, status, error = null }) {
  try {
    const { error: insertError } = await perform('reminder.log', {
        tenant_id: tenantId,
        reminder_id: reminderId,
        membership_year: membershipYear,
        scope_type: scopeType,
        organization_id: organizationId,
        member_id: memberId,
        recipient_email: recipientEmail,
        status,
        error,
      }, 'Record membership reminder delivery or skip.');
    if (insertError) throw new Error(insertError.message);
  } catch (err) {
    console.error('[membershipReminders] Failed to log send:', err.message);
    throw err;
  }
}

/**
 * Process reminders for all active configs in a tenant.
 * Iterates each config's reminders, computes the next renewal date per
 * target (org or member) via simulation, and sends any reminders whose
 * computed send date is today (or earlier and not yet sent), once per
 * membership year.
 */
async function processTenantReminders(tenantId, results) {
  const today = toMidnight(now);
  await processPaymentLinkReminders(tenantId, results, today);
  await processRollingReminders(tenantId, results, new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`));
  return processFixedReminders(tenantId, results);
}

async function processFixedReminders(tenantId, results) {
  const today = toMidnight(now);
  const configs = reminderRows(() => supabase
    .from('membership_tier_config')
    .select('id, structure_scope_type, name, start_mode')
    .eq('tenant_id', tenantId)
    .is('effective_to', null), results, 'configs');

  for await (const config of configs) {
    // Rolling reminders above only use purchased terms, including retired
    // structures. Never bootstrap an unknown legacy anniversary by simulation.
    if (config.start_mode === 'immediate') continue;
    let reminders;
    try {
      reminders = await loadActiveReminders(tenantId, config.id);
    } catch (err) {
      console.error(`[membershipReminders] Load reminders failed for config ${config.id}:`, err.message);
      throw err;
    }
    if (!reminders || reminders.length === 0) continue;

    const scopeType = config.structure_scope_type || 'organization';

    if (scopeType === 'member') {
      await processMemberConfigReminders(tenantId, config, reminders, today, results);
    } else {
      await processOrgConfigReminders(tenantId, config, reminders, today, results);
    }
  }
}

async function processOrgConfigReminders(tenantId, config, reminders, today, results) {
  const orgs = reminderRows(() => {
    let query = supabase
    .from('organization')
    .select('id, name')
    .eq('tenant_id', tenantId);
    if (owner) query = query.eq('id', owner.organization_id || '00000000-0000-0000-0000-000000000000');
    return query;
  }, results, `fixed:${config.id}`);

  for await (const org of orgs) {
    let simResult;
    try {
      simResult = await simulateMembershipForOrg(tenantId, org.id, {
        source: 'reminder',
        mode: 'automatic',
        configId: config.id,
      });
    } catch (err) {
      if (err.code === 'RENEWAL_BUDGET_EXHAUSTED') throw err;
      throw new Error(`Could not simulate organization reminder: ${err.message}`);
    }
    if (!simResult?.success || !simResult.membershipYear) continue;
    if (simResult.config?.id !== config.id) continue;

    const membershipYear = simResult.membershipYear;
    const renewalDate = toMidnight(membershipYear.start);

    for (const reminder of reminders) {
      assertRenewalBudget(results?.__renewalControl);
      const sendDate = computeSendDate(renewalDate, reminder);
      if (sendDate > today) { skipped(`Reminder ${reminder.id} send date has not arrived.`); continue; }

      const yearLabel = membershipYear.label;
      const already = await alreadySent({
        tenantId,
        reminderId: reminder.id,
        membershipYear: yearLabel,
        organizationId: org.id,
      });
      if (already) { skipped(`Reminder ${reminder.id} already has a delivery record for ${yearLabel}.`); continue; }

      if (reminder.direction === 'after' && simResult.existingRecord) {
        // Renewal completed — skip post-renewal reminders for this cycle.
      }

      const template = await loadTemplate(tenantId, reminder.email_template_id);
      if (requestsReminderPaymentLink(template)) continue;
      if (await holdStale(results, tenantId, dateKey(sendDate), { reminderId: reminder.id, scope: 'organization',
        organizationId: org.id, membershipYear: yearLabel })) continue;
      if (!template) {
        await logSend({
          tenantId,
          reminderId: reminder.id,
          membershipYear: yearLabel,
          scopeType: 'organization',
          organizationId: org.id,
          recipientEmail: null,
          status: 'skipped',
          error: 'Email template missing or inactive',
        });
        continue;
      }

      const recipients = await resolveOrgRecipients(tenantId, org.id, reminder.recipient_role_ids);
      if (recipients.length === 0) {
        await logSend({
          tenantId,
          reminderId: reminder.id,
          membershipYear: yearLabel,
          scopeType: 'organization',
          organizationId: org.id,
          recipientEmail: null,
          status: 'skipped',
          error: 'No members with selected roles',
        });
        continue;
      }

      const data = buildOrgContext({ org, member: recipients[0], membershipYear, simResult, renewalDate, reminder });
      const { subject, html } = renderTemplate(template, 'organization', data);

      const toAddresses = recipients.map(m => m.email);

      try {
        await sendTenantEmail({ tenantId, to: toAddresses, subject, html });
        // This is a single email to multiple org recipients (each a member).
        // Record one inbox copy per member recipient with the Membership label.
        const orgCategoryId = await resolveCommunicationCategoryIdForLabel(tenantId, 'membership');
        for (const rcp of recipients) {
          if (!rcp?.id) continue;
          await recordTransactionalInboxMessage({
            tenantId,
            memberId: rcp.id,
            to: rcp.email,
            subject,
            html,
            fromAddress: null,
            communicationCategoryId: orgCategoryId,
            labelKey: 'membership',
          });
        }
        await logSend({
          tenantId,
          reminderId: reminder.id,
          membershipYear: yearLabel,
          scopeType: 'organization',
          organizationId: org.id,
          recipientEmail: toAddresses.join(', '),
          status: 'sent',
        });
        if (results) {
          results.processed = (results.processed || 0) + 1;
          (results.details || []).push({
            tenantId,
            type: 'reminder',
            scope: 'organization',
            orgId: org.id,
            orgName: org.name,
            reminderId: reminder.id,
            membershipYear: yearLabel,
            recipients: toAddresses.length,
            status: 'sent',
          });
        }
        console.log(`[membershipReminders] Sent reminder ${reminder.id} to ${toAddresses.length} recipients for org ${org.name} (${yearLabel})`);
      } catch (err) {
        rethrowBoundary(err);
        if (err.code === 'RENEWAL_BUDGET_EXHAUSTED') throw err;
        await logSend({
          tenantId,
          reminderId: reminder.id,
          membershipYear: yearLabel,
          scopeType: 'organization',
          organizationId: org.id,
          recipientEmail: toAddresses.join(', '),
          status: 'error',
          error: err.message,
        });
        if (results) {
          results.errors = (results.errors || 0) + 1;
          (results.details || []).push({
            tenantId,
            type: 'reminder',
            scope: 'organization',
            orgId: org.id,
            reminderId: reminder.id,
            status: 'error',
            reason: err.message,
          });
        }
      }
    }
  }
}

async function processMemberConfigReminders(tenantId, config, reminders, today, results) {
  const members = reminderRows(() => {
    let query = supabase
    .from('member')
    .select(MEMBER_REMINDER_COLUMNS)
    .eq('tenant_id', tenantId)
    .is('organization_id', null);
    if (owner) query = query.eq('id', owner.member_id || '00000000-0000-0000-0000-000000000000');
    return query;
  }, results, `fixed:${config.id}`);

  // Task #3586: paused members receive no payment reminders.
  const pausedMemberIds = results?.__renewalControl ? null : await getPausedMemberIdSet(tenantId);

  for await (const member of members) {
    if (!member.email) continue;
    if ((pausedMemberIds || await getPausedMemberIdSet(tenantId, supabase, [member.id])).has(member.id)) continue;

    let simResult;
    try {
      simResult = await simulateMembershipForMember(tenantId, member.id, {
        source: 'reminder',
        mode: 'automatic',
        configId: config.id,
      });
    } catch (err) {
      if (err.code === 'RENEWAL_BUDGET_EXHAUSTED') throw err;
      throw new Error(`Could not simulate member reminder: ${err.message}`);
    }
    if (!simResult?.success || !simResult.membershipYear) continue;
    if (simResult.config?.id !== config.id) continue;

    const membershipYear = simResult.membershipYear;
    const renewalDate = toMidnight(membershipYear.start);

    for (const reminder of reminders) {
      assertRenewalBudget(results?.__renewalControl);
      const roleIds = reminder.recipient_role_ids || [];
      if (roleIds.length > 0 && !roleIds.includes(member.role_id)) continue;

      const sendDate = computeSendDate(renewalDate, reminder);
      if (sendDate > today) continue;

      const yearLabel = membershipYear.label;
      const already = await alreadySent({
        tenantId,
        reminderId: reminder.id,
        membershipYear: yearLabel,
        memberId: member.id,
      });
      if (already) continue;

      const template = await loadTemplate(tenantId, reminder.email_template_id);
      if (requestsReminderPaymentLink(template)) continue;
      if (await holdStale(results, tenantId, dateKey(sendDate), { reminderId: reminder.id, scope: 'member',
        memberId: member.id, membershipYear: yearLabel })) continue;
      if (!template) {
        await logSend({
          tenantId,
          reminderId: reminder.id,
          membershipYear: yearLabel,
          scopeType: 'member',
          memberId: member.id,
          recipientEmail: member.email,
          status: 'skipped',
          error: 'Email template missing or inactive',
        });
        continue;
      }

      const memberName = formatMemberName(member);
      const data = {
        member_id: member.id,
        member_name: memberName,
        memberName,
        member_email: member.email,
        membership_year: yearLabel,
        membershipYear: yearLabel,
        renewal_date: renewalDate.toISOString().split('T')[0],
        renewalDate: renewalDate.toISOString().split('T')[0],
        tier_label: simResult.tierLabel || '',
        tierLabel: simResult.tierLabel || '',
        final_cost: simResult.finalCost != null ? Number(simResult.finalCost).toFixed(2) : '',
        finalCost: simResult.finalCost != null ? Number(simResult.finalCost).toFixed(2) : '',
        currency: simResult.currency || 'GBP',
        reminder_label: reminder.label || formatLabel(reminder),
      };
      const { subject, html } = renderTemplate(template, 'member', data);

      try {
        const inboxDelivery = await buildInboxDelivery({
          tenantId,
          memberId: member.id,
          email: member.email,
          labelKey: 'membership',
        });
        await sendTenantEmail({ tenantId, to: member.email, subject, html, inboxDelivery });
        await logSend({
          tenantId,
          reminderId: reminder.id,
          membershipYear: yearLabel,
          scopeType: 'member',
          memberId: member.id,
          recipientEmail: member.email,
          status: 'sent',
        });
        if (results) {
          results.processed = (results.processed || 0) + 1;
          (results.details || []).push({
            tenantId,
            type: 'reminder',
            scope: 'member',
            memberId: member.id,
            memberName,
            reminderId: reminder.id,
            membershipYear: yearLabel,
            status: 'sent',
          });
        }
        console.log(`[membershipReminders] Sent reminder ${reminder.id} to member ${memberName} (${yearLabel})`);
      } catch (err) {
        rethrowBoundary(err);
        if (err.code === 'RENEWAL_BUDGET_EXHAUSTED') throw err;
        await logSend({
          tenantId,
          reminderId: reminder.id,
          membershipYear: yearLabel,
          scopeType: 'member',
          memberId: member.id,
          recipientEmail: member.email,
          status: 'error',
          error: err.message,
        });
        if (results) {
          results.errors = (results.errors || 0) + 1;
        }
      }
    }
  }
}

async function getRemindersForConfig(configId, tenantId) {
  const { data, error } = await supabase
    .from('membership_tier_reminder')
    .select('*')
    .eq('config_id', configId)
    .eq('tenant_id', tenantId)
    .order('sort_order', { ascending: true });
  if (error) {
    if (error.code === '42P01') return [];
    console.error('[membershipReminders] getRemindersForConfig:', error.message);
    return [];
  }
  return data || [];
}

async function saveRemindersForConfig(configId, tenantId, reminders) {
  try {
    await supabase
      .from('membership_tier_reminder')
      .delete()
      .eq('config_id', configId)
      .eq('tenant_id', tenantId);

    if (!Array.isArray(reminders) || reminders.length === 0) return;

    const rows = reminders.map((r, index) => ({
      config_id: configId,
      tenant_id: tenantId,
      label: r.label || null,
      offset_value: Math.max(0, parseInt(r.offset_value, 10) || 0),
      offset_unit: r.offset_unit === 'weeks' ? 'weeks' : 'days',
      direction: r.direction === 'after' ? 'after' : 'before',
      email_template_id: r.email_template_id || null,
      recipient_role_ids: Array.isArray(r.recipient_role_ids) ? r.recipient_role_ids : [],
      is_active: r.is_active !== false,
      sort_order: index,
    }));

    const { error } = await supabase
      .from('membership_tier_reminder')
      .insert(rows);
    if (error) {
      console.error('[membershipReminders] Error saving reminders:', error.message);
    }
  } catch (err) {
    console.error('[membershipReminders] saveRemindersForConfig:', err.message);
  }
}

return { processTenantReminders, processFixedReminders, processPaymentLinkReminders, processRollingReminders,
  processOrgConfigReminders, processMemberConfigReminders, getRemindersForConfig, saveRemindersForConfig,
  rollingReminderSendDate, rollingReminderCandidates, claimRollingReminder };
}

export const rollingReminderSendDate = (...args) => createMembershipReminders().rollingReminderSendDate(...args);
export const rollingReminderCandidates = (...args) => createMembershipReminders().rollingReminderCandidates(...args);
