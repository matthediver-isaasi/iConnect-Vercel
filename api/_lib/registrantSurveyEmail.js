import { createHash, createHmac } from 'node:crypto';
import { assignmentWindowState, respondentKeyInput } from './surveyAssignment.js';
import { isFormScheduleAvailable } from './formAvailability.js';
import { surveyLifecycleState } from './surveyLifecycleState.js';
import { resolveInheritedPolicy } from './attendancePolicy.js';

const checked = result => { if (result.error) throw new Error('Survey or attendance details could not be verified. Please retry.'); return result.data; };
export const escapeSurveyEmail = value => String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const surveyEmailFingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function surveyAcceptsResponses(form, assignment, published) {
  return !!(form && form.form_type === 'survey' && form.is_active
    && surveyLifecycleState(form) === 'active' && isFormScheduleAvailable(form)
    && assignmentWindowState(assignment) === 'open' && assignment.token && published);
}

// Resolve from source policy too: absence of a materialized attendance target
// does not mean that attendance controls were never configured.
export async function loadRegistrantSurveyEvent(db, tenantId, eventId, source) {
  const complex = source === 'complex';
  const event = checked(await db.from(complex ? 'complex_event' : 'event').select('*')
    .eq('tenant_id', tenantId).eq('id', eventId).maybeSingle());
  if (!event) throw new Error('Event unavailable.');
  const targets = checked(await db.from('attendance_target').select('id,tracking_enabled')
    .eq('tenant_id', tenantId).eq('event_id', eventId));
  const children = checked(await db.from(complex ? 'complex_event_session' : 'event_agenda_item').select('*')
    .eq('tenant_id', tenantId).eq(complex ? 'complex_event_id' : 'event_id', eventId));
  if (targets.length >= 1000 || children.length >= 1000) throw new Error('Attendance configuration is too large to verify safely.');
  const onlineTracking = !!event.attendance_tracking_enabled
    || targets.length > 0
    || children.some(child => resolveInheritedPolicy(event, child).enabled);
  // In-person bookings have the existing QR/check-in facility.
  const qrTracking = complex ? children.some(child => child.is_online !== true) : event.is_online !== true;
  const assignments = checked(await db.from('event_survey_assignment').select('*')
    .eq('tenant_id', tenantId).eq(complex ? 'complex_event_id' : 'event_id', eventId).eq('status', 'active'));
  const surveys = [];
  if (assignments.length >= 1000) throw new Error('Survey assignments could not be fully verified.');
  for (const assignment of assignments) {
    // Session feedback is authenticated agenda-only, not a parent-event
    // invitation or certificate entitlement.
    if (assignment.session_id) continue;
    const form = checked(await db.from('form').select('*').eq('tenant_id', tenantId).eq('id', assignment.form_id).maybeSingle());
    const version = Number(form?.survey_settings?.current_version);
    const published = Number.isInteger(version) && version > 0
      ? checked(await db.from('survey_version').select('id').eq('tenant_id', tenantId)
        .eq('form_id', assignment.form_id).eq('version_number', version).maybeSingle()) : null;
    if (surveyAcceptsResponses(form, assignment, published)) surveys.push({
      id: assignment.id, name: form.name, token: assignment.token, form_id: assignment.form_id,
      requires_login: assignment.access_mode === 'authenticated',
    });
  }
  return { event, children, targets, surveys, tracking: onlineTracking || qrTracking };
}

export async function resolveRegistrantSurveyEmail(db, tenantId, input) {
  const source = input.booking_source;
  const booking = checked(await db.from(source === 'complex' ? 'complex_event_booking' : 'booking').select('*')
    .eq('tenant_id', tenantId).eq('id', input.booking_id).maybeSingle());
  if (!booking || booking.status !== 'confirmed') throw new Error('Only confirmed registrations can receive a survey invitation.');
  const eventId = booking.event_id || booking.complex_event_id;
  const context = await loadRegistrantSurveyEvent(db, tenantId, eventId, source);
  const survey = context.surveys.find(row => row.id === input.assignment_id);
  if (!survey) throw new Error('This survey is no longer open for responses. Reload the survey choices.');
  let attended = !!booking.checked_in_at;
  if (source === 'complex') {
    const checkins = checked(await db.from('complex_event_session_checkin').select('checked_in_at,session_id')
      .eq('tenant_id', tenantId).eq('booking_id', booking.id));
    attended ||= checkins.some(row => !!row.checked_in_at
      && context.children.some(session => session.id === row.session_id && session.is_online !== true));
  }
  const activeTargetIds = new Set(context.targets.filter(t => t.tracking_enabled !== false).map(t => t.id));
  const outcomes = checked(await db.from('attendance_current_outcome').select('attendance_target_id,status,outcome_revision_id,provider')
    .eq('tenant_id', tenantId).eq('booking_id', booking.id)
    .eq('booking_type', source === 'complex' ? 'complex_event_booking' : 'booking'));
  attended ||= outcomes.some(row => activeTargetIds.has(row.attendance_target_id) && row.status === 'attended'
    && row.outcome_revision_id && ['zoom', 'teams'].includes(row.provider));
  const tracking = context.tracking || !!booking.check_in_token;
  if (tracking && !attended) throw new Error('Attendance has not been verified for this registrant. A survey invitation cannot be sent.');
  const recipient = String(booking.attendee_email || '').trim().toLowerCase();
  if (!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(recipient)) throw new Error('The registrant does not have a valid email address.');
  const tenant = checked(await db.from('tenant').select('id,name,slug,domain').eq('id', tenantId).maybeSingle());
  if (!tenant?.slug) throw new Error('The event organisation could not be verified.');
  // Read-only: preview never creates entitlements, credentials or deliveries.
  const entitlement = checked(await db.from('certificate_survey_entitlement').select('completed_at,revoked_at')
    .eq('tenant_id', tenantId).eq('booking_source', source).eq('booking_id', booking.id)
    .eq('assignment_id', survey.id).maybeSingle());
  if (entitlement?.revoked_at) throw new Error('This registrant\'s survey invitation has been withdrawn.');
  // A response through ANY route (invitation, member link, anonymous
  // completion ledger) counts, so a new link never enables a second answer.
  const completed = !!entitlement?.completed_at
    || await hasPriorSurveyParticipation(db, { tenantId, formId: survey.form_id, assignmentId: survey.id, recipient });
  const deliveries = () => db.from('registrant_survey_delivery').select('id,status,created_at')
    .eq('tenant_id', tenantId).eq('booking_source', source).eq('booking_id', booking.id)
    .eq('assignment_id', survey.id).order('created_at', { ascending: false });
  // Unresolved attempts block sending; any earlier accepted email (even if a
  // later resend failed) still makes the next send an explicit resend.
  const unresolved = checked(await deliveries().in('status', ['pending', 'unknown']).limit(1))?.[0] || null;
  const lastAccepted = checked(await deliveries().eq('status', 'accepted').limit(1))?.[0] || null;
  const details = {
    name: [booking.attendee_first_name, booking.attendee_last_name].filter(Boolean).join(' ') || 'attendee',
    eventTitle: context.event.title, surveyName: survey.name, tenantName: tenant.name,
  };
  const subject = `Share your feedback: ${context.event.title}`.replace(/[\r\n]/g, ' ');
  // The preview shows a placeholder: the personal link only exists once sent.
  const { html, text } = renderRegistrantSurveyMessage({ ...details, url: null, completed });
  return { recipient, subject, html, text, attendance_verified: attended, attendance_warning: !tracking,
    already_responded: completed, personal_link: true,
    previous_delivery: unresolved ? { id: unresolved.id, status: unresolved.status, sent_at: unresolved.created_at }
      : lastAccepted ? { status: 'accepted', sent_at: lastAccepted.created_at } : null,
    fingerprint: surveyEmailFingerprint({ recipient, subject, html, tracking, attended, assignment: survey.id, completed }),
    // Server-only send context; the handler strips these before responding.
    render: url => ({ subject, ...renderRegistrantSurveyMessage({ ...details, url, completed }) }),
    invitation: { tenant, eventId, eventType: source === 'complex' ? 'complex_event' : 'event',
      bookingSource: source, bookingId: booking.id, assignmentId: survey.id, completed },
  };
}

// Respondent key used by ordinary (non-invitation) once-only responses.
export function plainRespondentKey(tenantId, formId, assignmentId, recipient) {
  if (!process.env.SESSION_SECRET) throw new Error('Survey duplicate checks are not configured. No email was sent.');
  return createHmac('sha256', process.env.SESSION_SECRET)
    .update(respondentKeyInput(tenantId, formId, assignmentId, recipient)).digest('hex');
}

// Read-only. Anonymous answers stay unlinked: only the separate completion
// ledger and identified submission metadata are consulted, never answers.
export async function hasPriorSurveyParticipation(db, { tenantId, formId, assignmentId, recipient }) {
  if (!formId) throw new Error('Survey or attendance details could not be verified. Please retry.');
  const completion = checked(await db.from('survey_completion').select('id').eq('tenant_id', tenantId)
    .eq('form_id', formId).eq('assignment_id', assignmentId).eq('recipient_email', recipient).limit(1));
  if (completion?.length) return true;
  const responses = () => db.from('form_submission').select('id').eq('tenant_id', tenantId)
    .eq('form_id', formId).eq('survey_assignment_id', assignmentId);
  const keyed = checked(await db.from('form_submission').select('id').eq('tenant_id', tenantId).eq('form_id', formId)
    .eq('survey_respondent_key', plainRespondentKey(tenantId, formId, assignmentId, recipient)).limit(1));
  if (keyed?.length) return true;
  // Identified responses (including signed-in members) persist the
  // normalised respondent email; form_submission has no member column.
  const byEmail = checked(await responses().eq('submitted_by_email', recipient).limit(1));
  return !!byEmail?.length;
}

export const SURVEY_LINK_PLACEHOLDER = '[Personal survey link — created when this email is sent]';
// A personal link carries the attendee's invitation, so it works without a
// portal account. An attendee who has already answered gets no new link.
export function renderRegistrantSurveyMessage({ name, eventTitle, surveyName, tenantName, url, completed }) {
  const e = escapeSurveyEmail;
  const signoff = tenantName || 'The events team';
  if (completed) {
    return {
      text: `Hello ${name},\n\nWe have already received your response to ${surveyName} for ${eventTitle}. Thank you — there is nothing more you need to do.\n\nThank you,\n${signoff}`,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.6"><p>Hello ${e(name)},</p><p>We have already received your response to ${e(surveyName)} for <strong>${e(eventTitle)}</strong>. Thank you — there is nothing more you need to do.</p><p>Thank you,<br>${e(signoff)}</p></div>`,
    };
  }
  const link = url
    ? `<a href="${e(url)}">Complete the survey</a>`
    : `<span style="color:#555">${e(SURVEY_LINK_PLACEHOLDER)}</span>`;
  return {
    text: `Hello ${name},\n\nPlease share your feedback on ${eventTitle} by completing ${surveyName}.\n\n${url || SURVEY_LINK_PLACEHOLDER}\n\nThis link is personal to you, so please do not forward it. You do not need to sign in to respond.\n\nThank you,\n${signoff}`,
    html: `<div style="font-family:Arial,sans-serif;line-height:1.6"><p>Hello ${e(name)},</p><p>Please share your feedback on <strong>${e(eventTitle)}</strong> by completing ${e(surveyName)}.</p><p>${link}</p><p>This link is personal to you, so please do not forward it. You do not need to sign in to respond.</p><p>Thank you,<br>${e(signoff)}</p></div>`,
  };
}
