import assert from 'node:assert/strict';
import test from 'node:test';
import { getTimeoutStartAt, planContractNotifications } from './contractNotifications.js';

const DAY = 86_400_000;
const now = new Date('2027-01-20T12:00:00Z');
const daysAgo = (n) => new Date(now.getTime() - n * DAY);

const form = {
  id: 'form-1',
  contract_settings: {
    timeout_days: 30,
    timeout_email_template_id: 'timeout-template',
    reminders: [
      { id: 'r7', days: 7, timing_type: 'after_first_send' },
      { id: 'r14', days: 14, timing_type: 'after_first_send' },
    ],
  },
};
const contract = (id, sentDaysAgo, extra = {}) => ({
  id, form, form_submission_id: `source-${id}`, status: 'out_for_signing', timeout_days: 30,
  sent_at: daysAgo(sentDaysAgo).toISOString(), signers: [{ email: `${id}@example.test` }], ...extra,
});
const plan = (instances, extra = {}) => planContractNotifications({
  instances, submissions: [], dueDiligence: [], reminderLogKeys: [], now, ...extra,
});
const ids = (items) => items.map(item => item.instance.id);

test('sends only the latest due reminder, never both at once', () => {
  const { reminders } = plan([contract('a', 20), contract('b', 8), contract('c', 3)]);
  assert.deepEqual(reminders.map(r => [r.instance.id, r.reminder.id]), [['a', 'r14'], ['b', 'r7']]);
});

test('a logged reminder is not repeated on a later day', () => {
  const { reminders } = plan([contract('a', 9)], { reminderLogKeys: ['a_a@example.test_r7_2027-01-18'] });
  assert.equal(reminders.length, 0);
});

test('a signature submission counts even when the contract still says out for signing', () => {
  const instances = [contract('open', 10), contract('expired', 40)];
  const submissions = instances.map(i => ({
    contract_instance_id: i.id, submission_data: { signer_email: i.signers[0].email.toUpperCase() },
  }));
  const result = plan(instances, { submissions });
  assert.equal(result.reminders.length + result.timeouts.length, 0);
});

test('timeout notice is sent once per round', () => {
  const { timeouts } = plan([
    contract('new', 40),
    contract('done', 40, { status: 'expired', timeout_notification_sent_at: daysAgo(5).toISOString() }),
  ]);
  assert.deepEqual(ids(timeouts), ['new']);
});

test('duplicate instances for one application and signer send once', () => {
  const shared = { form_submission_id: 'same', signers: [{ email: 'same@example.test' }] };
  const { reminders } = plan([contract('older', 10, shared), contract('newer', 8, shared)]);
  assert.deepEqual(ids(reminders), ['newer']);
});

test('closed applications are left alone', () => {
  const instances = [contract('a', 8), contract('b', 40), contract('c', 40)];
  const result = plan(instances, { dueDiligence: [
    { form_submission_id: 'source-a', workflow_status: 'rejected' },
    { form_submission_id: 'source-b', archived_at: now.toISOString() },
    { form_submission_id: 'source-c', workflow_status: 'approved' },
  ] });
  assert.equal(result.reminders.length + result.timeouts.length, 0);
});

test('start dates exclude backlog that fell due earlier', () => {
  const instances = [contract('reminder', 8), contract('timeout', 40)];
  const result = plan(instances, { reminderStartAt: now, timeoutStartAt: now });
  assert.equal(result.reminders.length + result.timeouts.length, 0);
});

test('the timeout start is recorded on first run and reused afterwards', async () => {
  const rows = [];
  const db = {
    from: () => ({
      select() { return this; },
      eq() { return this; },
      order() { return this; },
      limit: async () => ({ data: rows.slice(0, 1) }),
      insert: async (row) => { rows.push(row); return {}; },
    }),
  };
  assert.equal(await getTimeoutStartAt(db, now), now);
  const later = new Date(now.getTime() + 5 * DAY);
  assert.deepEqual(await getTimeoutStartAt(db, later), now);
  assert.equal(rows.length, 1);
});
