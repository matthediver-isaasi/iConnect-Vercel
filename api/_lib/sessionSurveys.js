import { conferenceViewer, ownAttendeeQuery, conferenceError } from './conferenceAccess.js';
import { resolveBookingSessions } from './complexTicketScope.js';
import { assignmentWindowState } from './surveyAssignment.js';
import { surveyLifecycleState } from './surveyLifecycleState.js';
import { isFormScheduleAvailable } from './formAvailability.js';
import { resolveFormAccess } from './formAccessPolicy.js';

export async function sessionSurveysReady(db) {
  try {
    const { data, error } = await db.rpc('session_survey_ready');
    return !error && data === true;
  } catch { return false; }
}

export function sessionFeedbackState(assignment, session, { now = new Date(), attended = false } = {}) {
  const end = session?.end_time ? new Date(session.end_time) : null;
  const endValid = end && Number.isFinite(end.getTime());
  const window = assignmentWindowState(assignment, now);
  const reason = !endValid ? 'SESSION_END_UNAVAILABLE'
    : end > now ? 'SESSION_NOT_ENDED'
      : window === 'not_open_yet' ? 'SURVEY_NOT_OPEN'
        : window !== 'open' ? 'SURVEY_CLOSED'
          : assignment.require_session_attendance && !attended ? 'SESSION_ATTENDANCE_REQUIRED' : null;
  return {
    assignmentId: assignment.id, sessionId: assignment.session_id,
    canView: assignment.status === 'active', canAnswer: !reason, canSubmit: !reason,
    reason, sessionEndsAt: endValid ? end.toISOString() : null,
    attendanceRequired: assignment.require_session_attendance === true,
  };
}

export const sessionFeedbackMessage = state => ({
  SESSION_NOT_ENDED: 'Feedback opens after this session finishes.',
  SESSION_END_UNAVAILABLE: 'Feedback is unavailable until the session end time is confirmed.',
  SESSION_ATTENDANCE_REQUIRED: 'A recorded check-in for this session is required to submit feedback.',
  SURVEY_NOT_OPEN: 'This survey is not open for responses yet.',
  SURVEY_CLOSED: 'This survey is no longer accepting responses.',
}[state?.reason] || null);

async function rows(build) {
  const all = [];
  for (let offset = 0; offset < 10000; offset += 500) {
    const { data, error } = await build().order('id').range(offset, offset + 499);
    if (error || !Array.isArray(data)) throw conferenceError(503, 'Session feedback could not be verified', 'SESSION_SURVEY_UNAVAILABLE');
    all.push(...data);
    if (data.length < 500) return all;
  }
  throw conferenceError(503, 'Session feedback could not be verified', 'SESSION_SURVEY_UNAVAILABLE');
}

// Resolve ownership and allocation independently of supplied session/booking IDs.
// Session assignments carry their own immutable session association.
export async function sessionSurveyContext(db, req, assignment, {
  now = new Date(), viewer: knownViewer, identity,
} = {}) {
  if (identity && (!identity.session || !identity.member)) {
    throw conferenceError(403, 'A verified member profile is required', 'MEMBER_IDENTITY_REQUIRED');
  }
  const viewer = knownViewer || await conferenceViewer(req, { db,
    ...(identity && {
      readSession: async () => identity.session,
      readMember: async () => identity.member,
      readUser: async () => null,
    }),
  });
  const missing = () => conferenceError(404, 'Session survey not found', 'SESSION_SURVEY_NOT_FOUND');
  if (viewer.tenantId !== assignment.tenant_id || !assignment.session_id ||
      assignment.event_type !== 'complex_event') throw missing();
  const bookings = await rows(() => ownAttendeeQuery(db.from('complex_event_booking')
    .select('id,tenant_id,event_id,attendee_email,status,ticket_class_id'), viewer)
    .eq('event_id', assignment.complex_event_id).eq('status', 'confirmed'));
  if (!bookings.length) throw missing();
  const scope = await resolveBookingSessions(db, viewer.tenantId, bookings, { programme: true });
  if (bookings.some(b => scope.programmes[b.id]?.status !== 'ready')) {
    throw conferenceError(503, 'Session feedback could not be verified', 'SESSION_SURVEY_UNAVAILABLE');
  }
  const eligible = bookings.filter(b => (scope.sessions[b.id] || []).some(s => s.id === assignment.session_id));
  if (!eligible.length) throw missing();
  const session = scope.sessions[eligible[0].id].find(s => s.id === assignment.session_id);
  const scans = await rows(() => db.from('complex_event_session_checkin')
    .select('id,booking_id,session_id,checked_in_at').eq('tenant_id', viewer.tenantId)
    .eq('complex_event_id', assignment.complex_event_id).eq('session_id', assignment.session_id)
    .in('booking_id', eligible.map(b => b.id)));
  const attended = new Set(scans.filter(s => s.checked_in_at).map(s => s.booking_id));
  const booking = eligible.find(b => attended.has(b.id)) || eligible[0];
  return { viewer, booking, session, state: sessionFeedbackState(assignment, session, {
    now, attended: attended.has(booking.id),
  }) };
}

export async function conferenceSessionSurveys(db, viewer, { type, eventId, entries, req, now, bookings, allocation }) {
  if (!await sessionSurveysReady(db)) return { sessionSurveysV1: false, bySession: new Map() };
  const bySession = new Map();
  if (type !== 'complex') return { sessionSurveysV1: true, bySession };
  const assignments = await rows(() => db.from('event_survey_assignment').select('*')
    .eq('tenant_id', viewer.tenantId).eq('complex_event_id', eventId).eq('status', 'active'));
  const visible = new Set(entries.map(e => e.id));
  const selected = assignments.filter(a => a.session_id && visible.has(a.session_id));
  if (!selected.length) return { sessionSurveysV1: true, bySession };
  const forms = new Map(), accessByForm = new Map(), attended = new Set();
  const formIds = [...new Set(selected.map(a => a.form_id))];
  for (let i = 0; i < formIds.length; i += 100) {
    for (const form of await rows(() => db.from('form').select('*')
      .eq('tenant_id', viewer.tenantId).in('id', formIds.slice(i, i + 100)))) forms.set(form.id, form);
  }
  // Agenda allocation has already been resolved authoritatively. Reuse it,
  // rather than repeating the full programme query for every survey/session.
  if (allocation && bookings) {
    for (let i = 0; i < bookings.length; i += 100) {
      const scans = await rows(() => db.from('complex_event_session_checkin')
        .select('id,booking_id,session_id,checked_in_at').eq('tenant_id', viewer.tenantId)
        .eq('complex_event_id', eventId).in('booking_id', bookings.slice(i, i + 100).map(b => b.id)));
      for (const scan of scans) if (scan.checked_in_at) attended.add(`${scan.booking_id}:${scan.session_id}`);
    }
  }
  for (const a of selected) {
    const form = forms.get(a.form_id);
    if (!form || surveyLifecycleState(form) !== 'active' || !isFormScheduleAvailable(form)) continue;
    if (!accessByForm.has(form.id)) accessByForm.set(form.id, await resolveFormAccess({
      supabase: db, req, tenantId: viewer.tenantId, policy: form.access_policy,
    }));
    const access = accessByForm.get(form.id);
    if (!access.allowed) continue;
    let state;
    if (allocation && bookings) {
      const eligible = bookings.filter(b => (allocation.sessions[b.id] || []).some(s => s.id === a.session_id));
      if (!eligible.length) continue;
      const session = allocation.sessions[eligible[0].id].find(s => s.id === a.session_id);
      state = sessionFeedbackState(a, session, { now, attended: eligible.some(b => attended.has(`${b.id}:${a.session_id}`)) });
    } else state = (await sessionSurveyContext(db, req, a, { now, viewer })).state;
    const actions = bySession.get(a.session_id) || [];
    actions.push({ ...state, title: form.name || 'Session feedback',
      path: `/survey/${encodeURIComponent(a.token)}` });
    bySession.set(a.session_id, actions);
  }
  for (const actions of bySession.values()) actions.sort((a, b) => a.assignmentId.localeCompare(b.assignmentId));
  return { sessionSurveysV1: true, bySession };
}
