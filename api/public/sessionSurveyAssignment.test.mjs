import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { conferenceFixture, complexId } from '../../tests/fixtures/conference.mjs';

const out = await build({
  entryPoints: ['api/public/survey-assignment/[token].js'], bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: 'local-auth', setup(p) {
    p.onResolve({ filter: /\/(database|session)\.js$/ }, a => ({ path: a.path.match(/([^/]+)\.js$/)[1], namespace: 'isolated' }));
    p.onLoad({ filter: /.*/, namespace: 'isolated' }, a => ({ contents: a.path === 'database'
      ? 'export const supabase=null;'
      : `export const getSession=async()=>globalThis.__sessionSurveyFixture?.session || null;
         export const getSessionMember=async()=>globalThis.__sessionSurveyFixture?.member || null;
         export const getSessionTenantUser=async()=>null;` }));
  } }],
});
const { default: handler } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
function fixture() {
  const f = conferenceFixture();
  f.tables.event_survey_assignment = [{
    id: 'assignment', tenant_id: f.member.tenant_id, form_id: 'survey', event_type: 'complex_event',
    complex_event_id: complexId, token: 'fixture-token', session_id: 'a-tue',
    status: 'active', access_mode: 'authenticated', require_session_attendance: false,
  }];
  f.tables.form = [{
    id: 'survey', tenant_id: f.member.tenant_id, name: 'Feedback', form_type: 'survey', is_active: true,
    survey_settings: { status: 'published', current_version: 1 }, access_policy: null,
  }];
  f.tables.survey_version = [{
    id: 'version', tenant_id: f.member.tenant_id, form_id: 'survey', version_number: 1,
    fields: [{ id: 'score', type: 'score', label: 'Session feedback' }], pages: [], visibility_rules: [],
    survey_settings: { response_identity: 'identified' },
  }];
  return f;
}
async function request(f) {
  globalThis.__sessionSurveyFixture = f;
  const res = { headers: {}, statusCode: 200, setHeader(k,v) { this.headers[k]=v; },
    status(n) { this.statusCode=n; return this; }, json(body) { this.body=body; return this; } };
  try {
    await handler({ method: 'GET', headers: {}, query: { token: 'fixture-token' } }, res, {
      supabase: f.db, resolveTenant: async () => ({ id: 'programme-tenant' }),
    });
    return res;
  } finally { delete globalThis.__sessionSurveyFixture; }
}
test('authenticated session survey GET returns questions read-only before end, including before response window', async () => {
  const f = fixture();
  f.tables.complex_event_session.find(s=>s.id==='a-tue').end_time = '2099-01-01T12:00:00Z';
  f.tables.event_survey_assignment[0].opens_at = '2099-01-01T12:00:00Z';
  const res = await request(f);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.form.fields[0].id,'score');
  assert.equal(res.body.session_feedback.canAnswer,false);
  assert.equal(res.body.session_feedback.reason,'SESSION_NOT_ENDED');
  assert.equal(res.body.session.id,'a-tue');
  assert.match(res.headers['Cache-Control'],/private.*no-store/);
});
test('exact attendance and current allocation control public session survey state, not client claims', async () => {
  const f = fixture();
  f.tables.complex_event_session.find(s=>s.id==='a-tue').end_time = '2000-01-01T12:00:00Z';
  f.tables.event_survey_assignment[0].require_session_attendance = true;
  let res = await request(f);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.session_feedback.reason,'SESSION_ATTENDANCE_REQUIRED');
  f.tables.complex_event_session_checkin.find(s=>s.session_id==='a-tue').checked_in_at='2000-01-01T11:00:00Z';
  res = await request(f);
  assert.equal(res.body.session_feedback.canSubmit,true);
  f.tables.complex_event_booking[0].status='cancelled';
  res = await request(f);
  assert.equal(res.statusCode,404);
  assert.equal(res.body.form,undefined);
});
test('event-wide window behaviour is unchanged; hidden sessions and role revocation fail closed', async () => {
  const f = fixture();
  f.tables.event_survey_assignment[0].session_id = 'hidden';
  assert.equal((await request(f)).statusCode,404);
  f.tables.event_survey_assignment[0].session_id = 'a-tue';
  f.tables.role[0].excluded_features.push('events.my-tickets');
  assert.equal((await request(f)).statusCode,403);
  f.tables.role[0].excluded_features = [];
  f.tables.event_survey_assignment[0].session_id = null;
  f.tables.event_survey_assignment[0].opens_at = '2099-01-01';
  const res = await request(f);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.form,undefined);
  assert.equal(res.body.assignment.window_state,'not_open_yet');
});
