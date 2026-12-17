import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { conferenceFixture, complexId } from '../../tests/fixtures/conference.mjs';

const out = await build({
  entryPoints: ['api/_routes/public/survey-assignment/[token].js'], bundle: true, write: false, platform: 'node', format: 'esm',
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
const persistedDefaults = JSON.parse(await readFile(new URL('../../mobile/contracts/native-session-surveys-v2/persisted-defaults.json', import.meta.url)));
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
async function request(f, deps = {}, incoming = { method: 'GET', headers: {}, query: { token: 'fixture-token' } }) {
  globalThis.__sessionSurveyFixture = f;
  const res = { headers: {}, statusCode: 200, setHeader(k,v) { this.headers[k]=v; },
    status(n) { this.statusCode=n; return this; }, json(body) { this.body=body; return this; } };
  try {
    await handler(incoming, res, {
      supabase: f.db, resolveTenant: async () => ({ id: 'programme-tenant' }),
      ...deps,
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
test('one authenticated member lookup supplies both the questionnaire and eligibility checks', async () => {
  const f = fixture();
  f.tables.form[0].layout_type = 'standard';
  f.tables.form[0].allow_save_continue_later = false;
  f.tables.form[0].entity_pipelines = [];
  f.db.rpc = async () => ({ data: true, error: null });
  let sessions = 0, members = 0;
  const res = await request(f, {
    getSession: async () => { sessions++; return f.session; },
    getSessionMember: async (_req, session) => {
      members++;
      assert.equal(session, f.session);
      if (members > 1) throw new Error('Repeated identity lookup');
      return f.member;
    },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.require_authentication, undefined);
  assert.ok(res.body.form);
  assert.equal(res.body.session_feedback.canView, true);
  assert.equal(res.body.native_contract.contractVersion, 'native-session-surveys/2.0.0');
  assert.equal(res.body.native_contract.profileVersion, 'static-session-feedback/1.0.0');
  assert.equal(res.body.native_contract.rulesVersion, 'survey-rules/1.0.0');
  assert.equal(res.body.native_contract.compatible, true);
  assert.equal(res.body.native_contract.attemptsAvailable, true);
  assert.equal(res.body.native_contract.publishedSnapshot.id, 'version');
  assert.match(res.body.native_contract.publishedSnapshot.hash, /^[a-f0-9]{64}$/);
  assert.equal(sessions, 1);
  assert.equal(members, 1);
});
test('failed lookup is a retryable 503, never require_authentication with a contradictory canView', async () => {
  const f = fixture();
  const res = await request(f, {
    getSessionMember: async () => { throw Object.assign(new Error('private provider detail'), { status: 503 }); },
  });
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'SURVEY_IDENTITY_UNAVAILABLE');
  assert.equal(res.body.require_authentication, undefined);
  assert.equal(res.body.form, undefined);
  assert.equal(res.body.session_feedback, undefined);
  assert.equal(JSON.stringify(res.body).includes('private provider detail'), false);
});
test('authenticated assignment exposes a compatible manifest for persisted builder defaults', async () => {
  const f = fixture();
  Object.assign(f.tables.form[0], { ...persistedDefaults.internalForm, id: f.tables.form[0].id });
  Object.assign(f.tables.survey_version[0], persistedDefaults.published);
  f.db.rpc = async () => ({ data: true, error: null });
  const res = await request(f);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.require_authentication, undefined);
  assert.equal(res.body.native_contract.compatible, true);
  assert.deepEqual(res.body.native_contract.unsupported, []);
  assert.equal(res.body.native_contract.attemptsAvailable, true);
  assert.equal(res.body.form.fields.length, 2);
});
test('staff-only identity cannot use attendee canView as member survey authority', async () => {
  const f = fixture();
  const res = await request(f, {
    getSessionMember: async () => null,
    getSessionTenantUser: async () => ({ tenant_id: 'programme-tenant' }),
    readLinkedMember: async () => null,
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.require_authentication, true);
  assert.equal(res.body.code, 'MEMBER_IDENTITY_REQUIRED');
  assert.equal(res.body.session_feedback, undefined);
  assert.equal(res.body.form, undefined);
  assert.equal(res.body.native_contract, undefined);
});
function linkedFixture() {
  const f = fixture();
  f.member.id = '00000000-0000-4000-8000-000000000001';
  const identityId = '00000000-0000-4000-8000-000000000002';
  f.member.identity_id = identityId;
  f.session.data.userType = 'tenant_user';
  f.tables.member = [f.member];
  f.tables.tenant_membership = [{
    id: 'link', member_id: f.member.id, identity_id: identityId,
    tenant_id: f.member.tenant_id, status: 'active',
  }];
  f.tables.form[0].layout_type = 'standard';
  f.tables.form[0].allow_save_continue_later = false;
  f.tables.form[0].entity_pipelines = [];
  f.db.rpc = async () => ({ data: true, error: null });
  const deps = {
    getSessionMember: async () => null,
    getSessionTenantUser: async () => ({
      _sessionTenantId: f.member.tenant_id, _sessionIdentityId: identityId,
    }),
    readPortalGate: async () => ({ blocked: false }),
    readOrganisationAccess: async () => ({ blocked: false }),
  };
  return { f, deps };
}
test('team/delegate login with a unique active database link receives the native questionnaire', async () => {
  const { f, deps } = linkedFixture();
  const res = await request(f, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.require_authentication, undefined);
  assert.equal(res.body.native_contract.compatible, true);
  assert.equal(res.body.native_contract.attemptsAvailable, true);
  assert.equal(res.body.session_feedback.canView, true);
  assert.ok(res.body.form);
  assert.equal(f.session.data.memberId, undefined, 'team session must not be promoted or rewritten');
});
test('linked identity gates, ambiguity and role/allocation restrictions are never bypassed', async () => {
  for (const mutate of [
    f => { f.tables.tenant_membership[0].status = 'inactive'; },
    f => { f.tables.tenant_membership.push({ ...f.tables.tenant_membership[0],
      id: 'second', member_id: '00000000-0000-4000-8000-000000000003' }); },
    f => { f.member.identity_id = '00000000-0000-4000-8000-000000000003'; },
    f => { f.member.login_enabled = false; },
    f => { f.member.membership_paused = true; },
    f => { f.member.membership_cancelled = true; },
    f => { f.member.lifecycle_state = 'archived'; },
  ]) {
    const { f, deps } = linkedFixture();
    mutate(f);
    const res = await request(f, deps);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.code, 'MEMBER_IDENTITY_REQUIRED');
    assert.equal(res.body.native_contract, undefined);
  }
  for (const gate of ['readPortalGate', 'readOrganisationAccess']) {
    const { f, deps } = linkedFixture();
    deps[gate] = async () => ({ blocked: true });
    assert.equal((await request(f, deps)).body.code, 'MEMBER_IDENTITY_REQUIRED');
  }
  for (const [mutate, status] of [
    [f => { f.tables.role[0].excluded_features.push('events.my-tickets'); }, 403],
    [f => { f.tables.complex_event_booking[0].status = 'cancelled'; }, 404],
    [f => { f.tables.event_survey_assignment[0].session_id = 'hidden'; }, 404],
  ]) {
    const { f, deps } = linkedFixture();
    mutate(f);
    const res = await request(f, deps);
    assert.equal(res.statusCode, status);
    assert.equal(res.body.form, undefined);
  }
});
test('linked member discovery failure returns unavailable, not a public or staff fallback', async () => {
  const { f, deps } = linkedFixture();
  f.fail = 'tenant_membership';
  const res = await request(f, deps);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'SURVEY_IDENTITY_UNAVAILABLE');
  assert.equal(res.body.form, undefined);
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
