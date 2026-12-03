import { spawnSync } from 'node:child_process';

// No workflow registration or startup changes. The first process is guarded
// against network/provider access; browser fixtures abort every unmocked URL.
const commands = [
  ['scripts/run-isolated-tests.mjs','--allow-local-postgres','node','--test','--test-concurrency=1',
    'client/src/lib/speakerAwardsConfig.test.mjs','client/src/lib/speakerAwardLifecycle.test.mjs',
    'api/_lib/speakerAwards.test.mjs','api/_lib/speakerAwards.grants.test.mjs',
    'api/_lib/speakerAwardEmails.test.mjs','api/_lib/speakerRecognition.test.mjs',
    'api/_lib/trainingSpeakerAwards.test.mjs','api/admin/speaker-award-reconcile.test.mjs',
    'api/admin/speaker-award-contracts.test.mjs',
    'api/cron/grant-speaker-awards.test.mjs','supabase/migrations/independentSpeakerTimings.test.mjs'],
  ['node_modules/@playwright/test/cli.js','test','--config=tests/training-speaker-scope.config.mjs'],
];
for (const args of commands) {
  const result=spawnSync(process.execPath,args,{stdio:'inherit'});
  if(result.error) throw result.error;
  if(result.status!==0) process.exit(result.status||1);
}
