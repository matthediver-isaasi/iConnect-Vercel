import { spawnSync } from 'node:child_process';

const tests = [
  'shared/eventEmailAudience.test.mjs',
  'api/_lib/eventEmailAudience.test.mjs',
  'api/_lib/eventEmailAudience.postgres.test.mjs',
  'api/_lib/eventEmailSave.route.test.mjs',
  'api/_lib/eventEmailResend.test.mjs',
  'api/_lib/eventEmailDelivery.test.mjs',
  'api/_lib/eventEmailChanges.test.mjs',
  'api/_lib/eventEmailFormLinks.test.mjs',
  'api/_lib/eventEmailZoomLinks.test.mjs',
  'api/_lib/eventFollowUps.test.mjs',
  'api/_lib/eventFunnelConfirmations.test.mjs',
  'api/_lib/eventFunnelConfirmationRenderer.test.mjs',
  'api/_lib/eventFunnelConfirmationRetention.test.mjs',
  'api/_lib/eventFunnelIntegrations.test.mjs',
  'api/_lib/scheduleReminders.complexPerDay.test.mjs',
  'api/_lib/complexEventReminders.scheduling.test.mjs',
  'api/_lib/trainingReminders.test.mjs',
  'api/_lib/scheduledReminderBooking.test.mjs',
  'api/_lib/complexTicketDays.regression.test.mjs',
  'client/src/components/events/EventEmailSettingsEditor.followUp.mounted.test.mjs',
  'scripts/migrationConflictCodes.test.mjs',
];
const result = spawnSync(process.execPath, ['scripts/run-isolated-tests.mjs', '--allow-local-postgres',
  'node', '--test', '--test-concurrency=1', ...tests], { stdio: 'inherit' });
process.exit(result.status ?? 1);
