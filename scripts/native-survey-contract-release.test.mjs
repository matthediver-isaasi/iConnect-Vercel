import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildNativeSurveyRelease, migrationPath, reviewedSha256, projectId } from './native-survey-contract-release.mjs';

const options = { approved: true, reviewSha256: reviewedSha256 };
test('native rollout requires exact approval, mode and reviewed source', () => {
  assert.throws(() => buildNativeSurveyRelease({ mode: 'apply' }), /approval/);
  assert.throws(() => buildNativeSurveyRelease({ ...options, mode: 'unknown' }), /Choose/);
  assert.throws(() => buildNativeSurveyRelease({ ...options, mode: 'apply', reviewSha256: '0'.repeat(64) }), /hash/);
  assert.throws(() => buildNativeSurveyRelease({ ...options, mode: 'apply', source: readFileSync(migrationPath, 'utf8') + '\n' }), /hash/);
});
test('rehearsal rolls back after source, private grants, dependencies and row checks', () => {
  const payload = buildNativeSurveyRelease({ ...options, mode: 'rehearse' });
  assert.equal(payload.projectId, projectId);
  assert.equal(payload.sha256, reviewedSha256);
  assert.match(payload.sql, /NATIVE_SURVEY_REHEARSAL_OK/);
  assert.match(payload.sql, /has_any_column_privilege/);
  assert.match(payload.sql, /before_rows IS DISTINCT FROM after_rows/);
  assert.match(payload.sql, /before_dependencies IS DISTINCT FROM after_dependencies/);
  assert.match(payload.sql, /Transmitted source hash mismatch/);
});
test('commit payload installs only the new migration and cannot replay prerequisites', () => {
  const payload = buildNativeSurveyRelease({ ...options, mode: 'apply' });
  assert.equal(payload.name, 'native_survey_contract');
  assert.doesNotMatch(payload.sql, /NATIVE_SURVEY_REHEARSAL_OK|CREATE FUNCTION public\.session_survey/);
  assert.match(payload.sql, /objects\/history already exist; do not replay/);
  assert.match(payload.sql, /NOTIFY pgrst,'reload schema'/);
  const executedBody = payload.sql.split('EXECUTE $native_survey_body$')[1].split('$native_survey_body$;')[0];
  assert.doesNotMatch(executedBody, /^BEGIN;|^COMMIT;/m);
});
