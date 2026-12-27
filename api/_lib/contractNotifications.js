/**
 * Who is owed a contract reminder or timeout notice.
 *
 * Shared by both contract cron jobs and by
 * scripts/preview-contract-notifications.mjs, so the preview counts exactly
 * what the jobs would send.
 */

/** Per-run ceiling for each job; the remainder is picked up by the next run. */
export const MAX_SENDS_PER_RUN = 40;
export const RUN_BUDGET_MS = 45_000;

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE = 1000;
const CHUNK = 100;

const lower = (value) => String(value || '').trim().toLowerCase();

export const signerIdentifier = (signer) => signer.id || signer.email;

function expiryOf(instance) {
  const timeoutDays = instance.timeout_days || instance.form?.contract_settings?.timeout_days || 30;
  return new Date(new Date(instance.sent_at).getTime() + timeoutDays * DAY_MS);
}

/**
 * contract_instance.signers is not reliable evidence on its own: a fully
 * signed contract can still read "out_for_signing" with unmarked signers.
 * A linked signature submission counts as signed too.
 */
function signedEmailsOf(instance, submissions) {
  const signers = instance.signers || [];
  const signed = new Set();
  for (const s of signers) {
    if (s.signed || s.signed_at || s.status === 'received') signed.add(lower(s.email));
  }
  for (const sub of submissions) {
    const data = sub.submission_data || {};
    const email = lower(data.signer_email || data.email || sub.submitted_by_email);
    if (email) signed.add(email);
    // Same rule as the signing endpoint: a sole signer owns any submission.
    if (signers.length === 1) signed.add(lower(signers[0].email));
  }
  return signed;
}

/**
 * @param startAt reminders/notices that fell due before this are never sent.
 *                null means no lower bound (send the backlog).
 */
export function planContractNotifications({
  instances, submissions, dueDiligence, reminderLogKeys, now,
  reminderStartAt = null, timeoutStartAt = null,
}) {
  const submissionsByInstance = new Map();
  for (const sub of submissions) {
    const list = submissionsByInstance.get(sub.contract_instance_id) || [];
    list.push(sub);
    submissionsByInstance.set(sub.contract_instance_id, list);
  }
  const ddBySubmission = new Map(dueDiligence.map(d => [d.form_submission_id, d]));
  const logPrefixes = new Set(reminderLogKeys.map(key => key.replace(/_\d{4}-\d{2}-\d{2}$/, '')));

  // The same person can hold several instances of one contract for one
  // application. Treat them as one: newest send wins, any signature counts.
  const groups = new Map();
  for (const instance of instances) {
    if (!instance.form || !instance.sent_at) continue;
    const signed = signedEmailsOf(instance, submissionsByInstance.get(instance.id) || []);
    for (const signer of instance.signers || []) {
      if (!signer.email) continue;
      const key = [instance.form.id, instance.form_submission_id || instance.id, lower(signer.email)].join('|');
      const group = groups.get(key) || { signed: false };
      if (signed.has(lower(signer.email))) group.signed = true;
      if (!group.instance || new Date(instance.sent_at) > new Date(group.instance.sent_at)) {
        Object.assign(group, { instance, signer, anySignature: signed.size > 0 });
      }
      groups.set(key, group);
    }
  }
  const reminders = [];
  const timeouts = new Map();

  for (const { instance, signer, signed, anySignature } of groups.values()) {
    if (signed) continue;
    const dd = ddBySubmission.get(instance.form_submission_id);
    if (dd?.archived_at || dd?.workflow_status === 'rejected') continue;

    const settings = instance.form.contract_settings || {};
    const sentAt = new Date(instance.sent_at);
    const expiryAt = expiryOf(instance);

    if (now <= expiryAt) {
      if (instance.status !== 'out_for_signing') continue;
      // Only the most recently due reminder: never two at once, and an older
      // one is not sent after a newer one has superseded it.
      let latest = null;
      for (const reminder of settings.reminders || []) {
        const days = Number(reminder.days || reminder.days_before_timeout || 7);
        const dueAt = (reminder.timing_type || 'before_timeout') === 'after_first_send'
          ? new Date(sentAt.getTime() + days * DAY_MS)
          : new Date(expiryAt.getTime() - days * DAY_MS);
        if (dueAt > now || dueAt < sentAt) continue;
        if (!latest || dueAt > latest.dueAt) latest = { reminder, dueAt };
      }
      if (!latest || (reminderStartAt && latest.dueAt < reminderStartAt)) continue;
      const keyPrefix = `${instance.id}_${signerIdentifier(signer)}_${latest.reminder.id}`;
      if (logPrefixes.has(keyPrefix)) continue;
      reminders.push({
        instance, signer, reminder: latest.reminder, dueAt: latest.dueAt, expiryAt,
        reminderKey: `${keyPrefix}_${now.toISOString().slice(0, 10)}`,
      });
      continue;
    }

    // Timeout notice: once per signing round. Choosing an alternative signer
    // clears timeout_notification_sent_at and starts the next round.
    if (!['out_for_signing', 'pending', 'expired'].includes(instance.status)) continue;
    if (!settings.timeout_email_template_id || !instance.form_submission_id) continue;
    if (instance.timeout_notification_sent_at || dd?.workflow_status === 'approved') continue;
    // One signature is enough: no alternative signer is needed.
    if (anySignature) continue;
    if (timeoutStartAt && expiryAt < timeoutStartAt) continue;
    timeouts.set(instance.id, { instance, signer, expiryAt });
  }

  reminders.sort((a, b) => a.expiryAt - b.expiryAt);
  return {
    reminders,
    timeouts: [...timeouts.values()].sort((a, b) => b.expiryAt - a.expiryAt),
  };
}

async function readAll(buildQuery) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await buildQuery().order('id').range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
  }
}

async function readIn(db, table, columns, column, values) {
  const rows = [];
  for (let i = 0; i < values.length; i += CHUNK) {
    const chunk = values.slice(i, i + CHUNK);
    rows.push(...await readAll(() => db.from(table).select(columns).in(column, chunk)));
  }
  return rows;
}

/** Every read throws on error: a partial picture must never lead to a send. */
export async function loadContractState(db) {
  const rows = await readAll(() => db
    .from('contract_instance')
    .select('*')
    .in('status', ['out_for_signing', 'pending', 'expired']));
  // No foreign key links contract_instance to form, so it cannot be embedded.
  const forms = await readIn(db, 'form', 'id, name, slug, tenant_id, contract_settings', 'id',
    [...new Set(rows.map(i => i.form_id))]);
  const formById = new Map(forms.map(f => [f.id, f]));
  const instances = rows.map(i => {
    const form = formById.get(i.form_id);
    return { ...i, form: form?.tenant_id === i.tenant_id ? form : null };
  });
  const instanceIds = instances.map(i => i.id);
  const sourceIds = [...new Set(instances.map(i => i.form_submission_id).filter(Boolean))];
  const submissions = await readIn(db, 'form_submission',
    'id, contract_instance_id, submission_data, submitted_by_email', 'contract_instance_id', instanceIds);
  const dueDiligence = await readIn(db, 'form_submission_due_diligence',
    'id, form_submission_id, workflow_status, archived_at', 'form_submission_id', sourceIds);
  const logs = await readAll(() => db.from('contract_reminder_log').select('id, reminder_key'));
  return { instances, submissions, dueDiligence, reminderLogKeys: logs.map(l => l.reminder_key) };
}

const START_TASK = 'contract_timeout_start';

/**
 * Owner decision: reminders catch up on open contracts, but no timeout notice is
 * ever sent for a contract that expired before this job first ran. The first run
 * records that moment, so a delayed publish cannot turn into a backlog.
 */
export async function getTimeoutStartAt(db, now, { record = true } = {}) {
  const { data, error } = await db
    .from('scheduled_task_log')
    .select('details')
    .eq('task_name', START_TASK)
    .order('executed_at', { ascending: true })
    .limit(1);
  if (error) throw error;
  const stored = new Date(data?.[0]?.details?.started_at);
  if (!Number.isNaN(stored.getTime())) return stored;
  if (data?.length) throw new Error('Contract timeout start record is unreadable');
  if (record) {
    const { error: insertError } = await db.from('scheduled_task_log').insert({
      tenant_id: null,
      task_name: START_TASK,
      task_display_name: 'Contract Timeout Notifications Start',
      status: 'success',
      summary: 'Timeout notices apply to contracts expiring from this point',
      details: { started_at: now.toISOString() },
    });
    if (insertError) throw insertError;
  }
  return now;
}
