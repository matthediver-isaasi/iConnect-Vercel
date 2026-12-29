import { nativeSurveyMetadata } from '../../../_lib/nativeSurvey.js';
import { resolveSurveyIdentity } from '../../../_lib/surveyIdentity.js';
import { surveyLifecycleState, surveyUnavailable } from '../../../_lib/surveyLifecycleState.js';
import { createClient } from '../../../_lib/supabaseClient.js';
import { resolveTenantFromRequest } from '../../../_lib/tenantResolver.js';
import { assignmentWindowState, assignmentClosedMessage } from '../../../_lib/surveyAssignment.js';
import { rulesUseLmicOperators } from '../../../_lib/formLmicConditions.js';
import { loadTenantLmicCodes } from '../../../_lib/tenantLmicCodes.js';
import { resolveFormAccess, sendFormAccessDenied } from '../../../_lib/formAccessPolicy.js';
import { isFormScheduleAvailable } from '../../../_lib/formAvailability.js';
import { getPublicFormWidth } from '../../../../shared/formWidth.js';
import { resolveCertificateSurveyGrantState } from '../../../_lib/certificateSurveyGrants.js';
import { resolveInvitationPrefill } from '../../../_lib/surveyInvitationEnrichment.js';
import { surveySignInPolicy } from '../../../../shared/surveyCompletionPolicy.js';
import { sessionSurveyContext, sessionFeedbackMessage } from '../../../_lib/sessionSurveys.js';

/**
 * Task #3331: serve a survey via its event-assignment token.
 *
 * GET /api/public/survey-assignment/:token
 *
 * The server resolves EVERYTHING from the assignment: tenant match, survey
 * form, the CURRENT published version snapshot, the event and the access
 * mode. Clients never supply an event id. Event-wide assignments return no
 * questions outside their window. Session assignments may expose a published,
 * authenticated read-only questionnaire before answering is permitted.
 */
const PUBLIC_FORM_FIELDS = [
  'id', 'name', 'slug', 'description', 'fields', 'is_active',
  'layout_type', 'form_width', 'submit_button_text', 'success_message', 'redirect_url',
  'visibility_rules', 'pages', 'blank_layout', 'updated_at',
  'form_type', 'survey_settings'
];

export default async function handler(req, res, dependencies = {}) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (!['GET', 'POST'].includes(req.method)) {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const confirm = req.method === 'POST';
  if (confirm && (req.body?.action !== 'confirm_attendee' || Object.keys(req.body || {}).some(key => key !== 'action'))) {
    return res.status(400).json({ error: 'Explicit attendee confirmation is required' });
  }
  if (confirm && !req.headers?.['x-certificate-survey-grant']) return res.status(403).json({ error: 'Active survey invitation required' });
  const { token } = req.query;
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ error: 'Assignment token is required' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;
  if ((!supabaseUrl || !supabaseServiceKey) && !dependencies.supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }
  const supabase = dependencies.supabase || createClient(supabaseUrl, supabaseServiceKey);

  try {
    const tenant = await (dependencies.resolveTenant || resolveTenantFromRequest)(req);
    if (!tenant) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    // Token is unguessable; STILL pin the row to the requesting tenant so a
    // leaked token can never be served on another tenant's domain.
    const { data: assignment, error: assignErr } = await supabase
      .from('event_survey_assignment')
      .select('*')
      .eq('token', token)
      .eq('tenant_id', tenant.id)
      .maybeSingle();
    if (assignErr || !assignment) {
      return res.status(404).json({ error: 'Survey not found' });
    }
    const grantToken = req.headers?.['x-certificate-survey-grant'];
    const invitationState = grantToken
      ? await resolveCertificateSurveyGrantState(supabase, tenant.id, assignment, grantToken)
      : null;
    if (grantToken && !invitationState) return res.status(403).json({ error: 'Survey invitation unavailable' });
    const surveyIdentity = await resolveSurveyIdentity(req, { ...dependencies, db: supabase });
    const sessionMember = surveyIdentity.member;
    const existingSession = surveyIdentity.session;
    if (confirm && (!sessionMember || invitationState?.status !== 'active')) {
      return res.status(403).json({ error: 'Matching authenticated attendee and active invitation required' });
    }
    if (invitationState && ((existingSession && !sessionMember)
      || sessionMember && ((sessionMember.tenant_id || sessionMember.organization?.tenant_id) !== tenant.id
      || sessionMember.email?.trim().toLowerCase() !== invitationState.grant.recipient_email))) {
      return res.status(403).json({ error: 'This invitation belongs to another attendee' });
    }
    if (invitationState?.status === 'completed') {
      return res.status(200).json({
        invitation_completed: true,
        closed_message: 'Your response to this survey has already been received.',
      });
    }

    // Resolve and authorize the form before returning even closed-window event
    // context. Otherwise an assignment token for a restricted survey could
    // disclose its event metadata without satisfying the form policy.
    const { data: form, error: formErr } = await supabase
      .from('form')
      .select('*')
      .eq('id', assignment.form_id)
      .eq('tenant_id', tenant.id)
      .maybeSingle();
    if (formErr || !form || form.form_type !== 'survey') {
      return res.status(404).json({ error: 'Survey not found' });
    }
    const invited = invitationState?.status === 'active' ? invitationState : null;
    const access = invited ? { allowed: true, restricted: false, code: 'CERTIFICATE_INVITATION' }
      : await resolveFormAccess({
        supabase, req, tenantId: tenant.id, policy: form.access_policy,
        session: existingSession, member: sessionMember,
      });
    if (!access.allowed) return sendFormAccessDenied(res, access);

    const hasTenantSession = !!sessionMember &&
      (sessionMember.tenant_id || sessionMember.organization?.tenant_id) === tenant.id;
    if (assignment.session_id && !hasTenantSession && !invited) {
      return res.status(200).json({
        require_authentication: true,
        code: existingSession ? 'MEMBER_IDENTITY_REQUIRED' : 'AUTHENTICATION_REQUIRED',
      });
    }
    const windowState = assignmentWindowState(assignment);
    const sessionContext = assignment.session_id
      ? await (dependencies.sessionSurveyContext || sessionSurveyContext)(supabase, req, assignment, {
        identity: surveyIdentity,
      })
      : null;

    // Resolve live event context (title may have changed since the snapshot;
    // prefer live, fall back to the snapshot so deleted events still label).
    let eventInfo = {
      type: assignment.event_type,
      id: assignment.event_type === 'complex_event' ? assignment.complex_event_id : assignment.event_id,
      title: assignment.event_title,
      start_date: assignment.event_start_date,
    };
    try {
      if (eventInfo.id) {
        const table = assignment.event_type === 'complex_event' ? 'complex_event' : 'event';
        const { data: ev } = await supabase
          .from(table)
          .select('id, title, start_date')
          .eq('id', eventInfo.id)
          .eq('tenant_id', tenant.id)
          .maybeSingle();
        if (ev) {
          eventInfo.title = ev.title || eventInfo.title;
          eventInfo.start_date = ev.start_date || eventInfo.start_date;
        }
      }
    } catch {
      // Live event lookup is best-effort; snapshot values remain.
    }

    const baseResponse = {
      access,
      access_policy_required: access.restricted,
      assignment: {
        token: assignment.token,
        access_mode: assignment.access_mode,
        opens_at: assignment.opens_at,
        closes_at: assignment.closes_at,
        window_state: windowState,
      },
      event: eventInfo,
      ...(sessionContext && {
        session_feedback: { ...sessionContext.state, message: sessionFeedbackMessage(sessionContext.state) },
        session: { id: sessionContext.session.id, title: sessionContext.session.title },
      }),
    };

    if (windowState !== 'open' && (!sessionContext || windowState === 'archived')) {
      return res.status(200).json({
        ...baseResponse,
        closed_message: assignmentClosedMessage(windowState),
      });
    }

    // Authenticated-only assignments require a valid SAME-TENANT member
    // session before the form config is released.
    if (assignment.access_mode === 'authenticated' && !hasTenantSession && !invited) {
      return res.status(200).json({
        ...baseResponse,
        require_authentication: true,
      });
    }

    // The survey form was loaded and access-checked before any assignment or
    // event context was released; it must also remain published.
    if (surveyLifecycleState(form) !== 'active' || !isFormScheduleAvailable(form)) {
      return res.status(200).json({
        ...surveyUnavailable(surveyLifecycleState(form) !== 'active' ? surveyLifecycleState(form) : 'closed'),
        closed_message: surveyUnavailable(surveyLifecycleState(form)).error,
      });
    }
    const currentVersion = Number(form.survey_settings?.current_version);
    if (!Number.isInteger(currentVersion) || currentVersion < 1) {
      return res.status(404).json({ error: 'Survey not found' });
    }
    // Serve the IMMUTABLE current published snapshot — the same config the
    // submission endpoint validates/scores against.
    const { data: snapshot } = await supabase
      .from('survey_version')
      .select('id, fields, pages, visibility_rules, survey_settings, version_number')
      .eq('form_id', form.id)
      .eq('tenant_id', tenant.id)
      .eq('version_number', currentVersion)
      .maybeSingle();
    if (!snapshot) {
      return res.status(404).json({ error: 'Survey not found' });
    }
    // Dedupe-enabled surveys that cannot collect an email in the form (or
    // enhanced-anonymous once-only surveys where typed emails never count)
    // require a same-tenant signed-in member or verified invitation. Prompt
    // signed-out visitors BEFORE releasing questions so answers are not lost.
    const signInPolicy = surveySignInPolicy(snapshot.survey_settings, snapshot.fields);
    if (!hasTenantSession && !invited && signInPolicy.requiresSignIn) {
      return res.status(200).json({
        ...baseResponse,
        respondent_sign_in_required: true,
        respondent_sign_in_anonymous: signInPolicy.anonymous,
      });
    }
    // Assess internal live configuration before projecting/overwriting it.
    const nativeContract = hasTenantSession && !invited
      ? await nativeSurveyMetadata(supabase, form, snapshot, assignment) : null;
    form.fields = snapshot.fields || [];
    form.pages = snapshot.pages || [];
    form.visibility_rules = snapshot.visibility_rules || [];
    form.survey_settings = {
      ...(snapshot.survey_settings || {}),
      status: 'published',
      current_version: currentVersion,
    };

    const publicForm = {};
    for (const field of PUBLIC_FORM_FIELDS) {
      if (form[field] !== undefined) publicForm[field] = form[field];
    }
    publicForm.form_width = getPublicFormWidth(form);

    // Task #3477: LMIC conditional operators. When any snapshot rule uses
    // is_lmic / is_not_lmic, deliver the tenant's saved LMIC code list so the
    // renderer can evaluate the rules live. Loaded fresh on every load, so
    // admin edits to the LMIC list apply on next load.
    if (rulesUseLmicOperators(publicForm.visibility_rules)) {
      publicForm.lmic_country_codes = await loadTenantLmicCodes(supabase, tenant.id);
    }

    return res.status(200).json({
      ...baseResponse,
      form: publicForm,
      ...(nativeContract && { native_contract: nativeContract }),
      ...(invited && { invitation_prefill: await resolveInvitationPrefill({
        db: supabase, tenantId: tenant.id, invited, fields: publicForm.fields,
        settings: snapshot.survey_settings, sessionMember, confirm,
      }) }),
    });
  } catch (err) {
    console.error('[Survey Assignment API] Failed to load survey');
    const status = [401, 403, 404, 503].includes(err.status) ? err.status : 500;
    return res.status(status).json({ error: status === 500 ? 'Failed to load survey' : err.message,
      ...(err.code && { code: err.code }) });
  }
}
