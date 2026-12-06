import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { conferenceFixture, complexId } from '../../tests/fixtures/conference.mjs';

const bundled = await build({
  entryPoints: ['api/_lib/sessionSurveys.js'], bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: 'isolation', setup(p) {
    p.onResolve({ filter: /\/(database|session)\.js$/ }, a => ({ path: a.path.match(/([^/]+)\.js$/)[1], namespace: 'isolated' }));
    p.onLoad({ filter: /.*/, namespace: 'isolated' }, a => ({ contents: a.path === 'database'
      ? 'export const supabase=null;' : 'export const getSession=async()=>null,getSessionMember=async()=>null,getSessionTenantUser=async()=>null;' }));
  } }],
});
const { sessionFeedbackState: state, sessionSurveyContext, sessionSurveysReady, conferenceSessionSurveys } =
  await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const now = new Date('2026-05-12T12:00:00Z');
const a = { id: 'assignment', session_id: 'a-tue', event_type: 'complex_event',
  tenant_id: 'programme-tenant', complex_event_id: complexId, status: 'active' };
const ended = { end_time: '2026-05-12T11:00:00Z' };
const viewer = { tenantId: 'programme-tenant', email: 'delegate@example.invalid',
  rawEmail: 'delegate@example.invalid', emailPattern: 'delegate@example.invalid' };

test('read-only before exact end; no phone-derived or invented end time', () => {
  assert.equal(state(a, { end_time: '2026-05-12T12:00:01Z' }, { now }).reason, 'SESSION_NOT_ENDED');
  assert.equal(state(a, { end_time: now.toISOString() }, { now }).canSubmit, true);
  for (const end_time of [null, '', 'invalid']) {
    assert.equal(state(a, { end_time }, { now }).reason, 'SESSION_END_UNAVAILABLE');
  }
});
test('attendance is optional, exact-session and independent of response windows', () => {
  assert.equal(state(a, ended, { now }).canAnswer, true);
  const restricted = { ...a, require_session_attendance: true };
  assert.equal(state(restricted, ended, { now }).reason, 'SESSION_ATTENDANCE_REQUIRED');
  assert.equal(state(restricted, ended, { now, attended: true }).canSubmit, true);
  assert.equal(state({ ...a, opens_at: '2026-05-13' }, ended, { now }).reason, 'SURVEY_NOT_OPEN');
  assert.equal(state({ ...a, closes_at: '2026-05-11' }, ended, { now }).reason, 'SURVEY_CLOSED');
  assert.equal(state({ ...a, status: 'archived' }, ended, { now }).canView, false);
});
test('allocation excludes foreign identities and sessions, including unpurchased track/day', async () => {
  const f = conferenceFixture();
  const context = await sessionSurveyContext(f.db, {}, a, { now, viewer });
  assert.equal(context.session.id, 'a-tue');
  assert.equal(context.booking.attendee_email, viewer.email);
  await assert.rejects(sessionSurveyContext(f.db, {}, { ...a, session_id: 'hidden' }, { now, viewer }), { status: 404 });
  await assert.rejects(sessionSurveyContext(f.db, {}, a, { now, viewer: { ...viewer, tenantId: 'foreign' } }), { status: 404 });
  await assert.rejects(sessionSurveyContext(f.db, {}, a, { now, viewer: { ...viewer,
    email: 'purchaser@example.invalid', emailPattern: 'purchaser@example.invalid' } }), { status: 404 });
  f.tables.complex_event_booking[0].status = 'cancelled';
  await assert.rejects(sessionSurveyContext(f.db, {}, a, { now, viewer }), { status: 404 });
});
test('arrival/other-session scans do not satisfy exact-session attendance', async () => {
  const f = conferenceFixture();
  const assignment = { ...a, require_session_attendance: true };
  f.tables.complex_event_session_checkin.find(s => s.session_id === 'hidden').checked_in_at = now.toISOString();
  let context = await sessionSurveyContext(f.db, {}, assignment, { now, viewer });
  // Session timing may also prevent response; attendance state becomes testable
  // after supplying this fixture's authored end in the past.
  f.tables.complex_event_session.find(s => s.id === 'a-tue').end_time = ended.end_time;
  context = await sessionSurveyContext(f.db, {}, assignment, { now, viewer });
  assert.equal(context.state.reason, 'SESSION_ATTENDANCE_REQUIRED');
  f.tables.complex_event_session_checkin.find(s => s.session_id === 'a-tue').checked_in_at = now.toISOString();
  context = await sessionSurveyContext(f.db, {}, assignment, { now, viewer });
  assert.equal(context.state.canSubmit, true);
});
test('missing readiness never enables controls; successful empty discovery is authoritative', async () => {
  assert.equal(await sessionSurveysReady({}), false);
  const f = conferenceFixture();
  f.db.rpc = async () => ({ data: true, error: null });
  const result = await conferenceSessionSurveys(f.db, viewer, {
    type: 'complex', eventId: complexId, entries: [{ id: 'a-tue' }], req: {}, now,
    bookings: f.tables.complex_event_booking,
    allocation: { sessions: { [f.tables.complex_event_booking[0].id]:
      [f.tables.complex_event_session.find(s => s.id === 'a-tue')] } },
  });
  assert.equal(result.sessionSurveysV1, true);
  assert.equal(result.bySession.size, 0);
});

test('agenda feedback actions are associated only with visible canonically allocated sessions', async () => {
  const f = conferenceFixture();
  f.db.rpc = async () => ({ data: true, error: null });
  f.tables.form = [{ id: 'feedback', tenant_id: viewer.tenantId, name: 'Rate this session',
    is_active: true, form_type: 'survey', survey_settings: { status: 'published', current_version: 1 } }];
  f.tables.event_survey_assignment = [
    { ...a, form_id: 'feedback', token: 'visible-token' },
    { ...a, id: 'hidden', session_id: 'hidden', form_id: 'feedback', token: 'never-return-hidden-token' },
    { ...a, id: 'foreign', tenant_id: 'foreign', form_id: 'feedback', token: 'never-return-foreign-token' },
  ];
  const result = await conferenceSessionSurveys(f.db, viewer, {
    type: 'complex', eventId: complexId, entries: [{ id: 'a-tue' }], req: {}, now,
    bookings: f.tables.complex_event_booking,
    allocation: { sessions: { [f.tables.complex_event_booking[0].id]:
      [f.tables.complex_event_session.find(s => s.id === 'a-tue')] } },
  });
  assert.equal(result.sessionSurveysV1, true);
  assert.deepEqual([...result.bySession.keys()], ['a-tue']);
  assert.equal(result.bySession.get('a-tue')[0].path, '/survey/visible-token');
  assert.equal(result.bySession.get('a-tue')[0].sessionId, 'a-tue');
  assert.doesNotMatch(JSON.stringify([...result.bySession]), /never-return/);
  assert.equal(f.calls.filter(c => c.table === 'form').length, 1);
});
