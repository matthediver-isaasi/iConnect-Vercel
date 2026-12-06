import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const script = new URL('./verify-session-surveys-preview.mjs', import.meta.url);
const approved = [
  '--approved-temporary-login', '--origin=https://dev.iconn.app',
  '--event=00000000-0000-4000-8000-000000000001',
  '--deployment=dpl_fixture', `--revision=${'0'.repeat(40)}`,
];
const env = {
  PATH: process.env.PATH,
  DEST_SUPABASE_URL: 'https://lvmzliemqnieeoruhkik.supabase.co',
  SESSION_SURVEY_TEST_EMAIL: 'approved@example.test',
};
function rejects(args, expected, extraEnv = {}) {
  const r = spawnSync(process.execPath, [script.pathname, ...args], {
    encoding: 'utf8', env: { ...env, ...extraEnv }, timeout: 10000,
  });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, expected);
}
test('hosted verification refuses missing approval and production origins before login issuance', () => {
  rejects([], /Temporary-login approval/);
  rejects(approved.map(a => a === '--origin=https://dev.iconn.app' ? '--origin=https://www.iconn.app' : a),
    /Only the verified Preview origin/);
});
test('hosted verification requires fresh matching ready-build and alias evidence before login issuance', () => {
  rejects(approved, /Fresh connected-provider/);
  rejects(approved, /Fresh connected-provider/, {
    SESSION_SURVEY_PREVIEW_VERIFICATION: JSON.stringify({ verifiedAt: 0, build: {}, alias: {} }),
  });
  for (const readyState of ['BUILDING', 'READY']) {
    rejects(approved, /Matching source is not READY/, {
      SESSION_SURVEY_PREVIEW_VERIFICATION: JSON.stringify({
        verifiedAt: Date.now(),
        build: { id: 'dpl_fixture', readyState, target: null, meta: { githubCommitSha: '0'.repeat(40) } },
        alias: { deployment: { id: 'dpl_old' } },
      }),
    });
  }
});
