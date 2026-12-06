import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildSessionSurveyRelease, reviewedSha256, projectId } from './session-surveys-release.mjs';

const approved = { approved: true, reviewSha256: reviewedSha256 };

test('session survey release refuses unapproved, changed or unreviewed payloads', () => {
  assert.throws(() => buildSessionSurveyRelease({ mode: 'apply' }), /approval/);
  assert.throws(() => buildSessionSurveyRelease({ mode: 'apply', approved: true }), /approval/);
  assert.throws(() => buildSessionSurveyRelease({ mode: 'apply', ...approved,
    source: readFileSync(new URL('../supabase/migrations/202712260001_session_surveys.sql', import.meta.url), 'utf8') + '\n' }), /hash/);
  assert.throws(() => buildSessionSurveyRelease({ mode: 'other', ...approved }), /Choose/);
});

test('rehearsal and install transmit only the pinned migration with preservation guards', () => {
  const rehearsal = buildSessionSurveyRelease({ mode: 'rehearse', ...approved });
  const install = buildSessionSurveyRelease({ mode: 'apply', ...approved });
  assert.equal(rehearsal.projectId, 'lvmzliemqnieeoruhkik');
  assert.equal(install.projectId, projectId);
  assert.equal(install.name, 'session_surveys');
  const body = install.sql.split('EXECUTE $session_survey_body$')[1].split('$session_survey_body$;')[0];
  const source = readFileSync(new URL('../supabase/migrations/202712260001_session_surveys.sql', import.meta.url), 'utf8');
  assert.equal(createHash('sha256').update(source).digest('hex'), reviewedSha256);
  assert.equal(body, source.replace(/^BEGIN;\r?\n/m, '').replace(/^COMMIT;\s*$/m, ''));
  assert.doesNotMatch(body, /^BEGIN;|^COMMIT;/m);
  assert.match(rehearsal.sql, /RAISE EXCEPTION 'SESSION_SURVEY_REHEARSAL_OK/);
  assert.doesNotMatch(install.sql, /RAISE EXCEPTION 'SESSION_SURVEY_REHEARSAL_OK/);
  assert.match(install.sql, /NOTIFY pgrst,'reload schema'/);
  assert.match(install.sql, /objects\/history already exist; do not replay/);
  assert.match(install.sql, /Transmitted migration hash mismatch/);
  assert.match(install.sql, /Existing assignments\/responses changed/);
  assert.match(install.sql, /Acceptance engines were modified/);
  assert.match(install.sql, /SET LOCAL ROLE service_role/);
  assert.equal((install.sql.match(/Function source\/security mismatch:/g) || []).length, 7);
  assert.equal((install.sql.match(/Function grants mismatch:/g) || []).length, 7);
});
