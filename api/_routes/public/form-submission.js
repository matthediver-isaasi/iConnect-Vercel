import { submitNativeSurvey } from '../../_lib/nativeSurvey.js';
import { assessNativeSurvey, validateNativeSurvey } from '../../../shared/nativeSurveyContract.js';
import { attachRetainedRenewalAffiliations } from '../../_lib/retainedRenewalAffiliations.js';
import { resolveAwardIntake, verifySavedAwardContext, finaliseAwardIntake, AwardsIntakeError } from '../../_lib/assessment/intake.js';
import { createLegacyApplicationScope } from '../../_lib/formLegacyApplication.js';
import { usesStandardEmailLimit, submissionEventContext } from '../../_lib/formModeControls.js';
import { createClient } from '@supabase/supabase-js';
import { requiresApplicantContinuation, authorizeApplicantAdmission, bindApplicantContinuation, FormApplicantContinuationError } from '../../_lib/formApplicantContinuation.js';
import { isPublicMemberSignup, preflightPublicMemberSignup, preflightApplicantTargets, FormMemberOwnerError } from '../../_lib/formApplicantPreflight.js';
import { loadPersistedFormEntityCreations } from '../../_lib/formEntityCreationProvenance.js';
import { resolveTenantFromRequest, getHostFromRequest } from '../../_lib/tenantResolver.js';
import { initializeFormDueDiligence } from '../../_lib/formDueDiligence.js';
import { invoiceOrderAuthority } from '../../_lib/formInvoiceOrder.js';
import { invoiceOrderInsertFailure } from '../../_lib/formSubmissionInsertError.js';
import { sendSubmitterCopyEmail } from '../forms/send-submitter-copy.js';
import { getSession, getSessionMember } from '../../_lib/session.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { bundlePayableAmount, resolveFormBundle, FormBundleError } from '../../_lib/formBundles.js';
import {
  markSubmissionEmailPostProcessingComplete,
  markSubmissionEmailReady,
  recordSubmissionEmailInvocationFailure,
  sendSubmissionEmailsGuarded,
} from '../../_lib/formSubmissionEmails.js';
import { scoreSubmission, redactIdentityAnswers, anonymizeSubmissionRecord, activeVersionNumber } from '../../_lib/surveyScoring.js';
import { createHmac } from 'node:crypto';
import { assignmentSubmissionRejection, respondentKeyInput, requiresAssignmentLink } from '../../_lib/surveyAssignment.js';
import { hasPriorSurveyParticipation } from '../../_lib/registrantSurveyEmail.js';
import { resolveCertificateSurveyGrant, resolveCertificateSurveyGrantState, certificateSurveyTokenHash } from '../../_lib/certificateSurveyGrants.js';
import { acceptAnonymousSurveyCompletion } from '../../_lib/anonymousSurveyCompletion.js';
import { sessionSurveyContext, sessionFeedbackMessage } from '../../_lib/sessionSurveys.js';
import { isSurveyInvitationConflict, surveySubmissionDiagnostic } from '../../_lib/surveySubmissionErrors.js';
import { resolveSubmitControl } from '../../_lib/formSubmitControl.js';
import { rulesUseLmicOperators } from '../../_lib/formLmicConditions.js';
import { loadTenantLmicCodes } from '../../_lib/tenantLmicCodes.js';
import { prepareMemberAffiliations, completeMemberAffiliations } from '../../_lib/formMemberAffiliations.js';
import {
  computeAuthoritativeHiddenFieldIds,
  findPaymentField,
  derivePaymentAmount,
} from '../../_lib/formFieldVisibility.js';
import { resolveFormAccess, sendFormAccessDenied } from '../../_lib/formAccessPolicy.js';
import { isFormScheduleAvailable } from '../../_lib/formAvailability.js';
import { createFormRelationshipService, FormRelationshipError } from '../../_lib/formRelationshipOptions.js';
import {
  createFormCommunicationSnapshot,
  collectMemberPipelineCommunicationSelections,
  finalizeFormCommunicationSnapshot,
  prepareInitialMemberCommunicationSnapshot,
  promoteAwaitingMemberCommunicationSnapshot,
  safeSubscriptionDiagnostic,
} from '../../_lib/formCommunicationSubscriptions.js';
import {
  FORM_NOT_LISTED_LABELS_KEY,
  normalizeFormPrefillOrganizationId,
  snapshotFormNotListedLabels,
} from '../../../shared/formNotListedChoice.js';
import {
  validateFormOrganisationGroupAnswers,
  validateOrganisationGroupDependentOrganizationAnswers,
} from '../../_lib/formOrganisationGroups.js';
import {
  effectiveRepeatableRowSubmissionData,
  validateRepeatableRowSubmission,
} from '../../_lib/formRepeatableRowValidation.js';
import { buildFormProcessingHeaders } from '../../_lib/formProcessingAuth.js';
import { buildPublicFormProcessingPayload } from '../../_lib/publicFormProcessingPayload.js';
import { getInternalApiBaseUrl, getTenantTrustedBaseUrl } from '../../_lib/publicBaseUrl.js';
import { hasPersistedFormEntityActions } from '../../_lib/formEntityActionMode.js';
import { invalidRequiredAddressLookupFields } from '../../_lib/idealPostcodes.js';
import { sameFormAnswerValues, validateFutureDateFields } from '../../../shared/formFutureDates.js';
import { validateConditionalDisplayNameCopies } from '../../_lib/formConditionalDisplayNameCopy.js';
import {
  DEPARTMENT_CURRENT_SET_FORM_ID,
  DepartmentCurrentSetError,
  assertCurrentSetFormValues,
  loadDepartmentCurrentSet,
} from '../../_lib/departmentCurrentSet.js';
import { departmentCurrentSetValidationOptions } from '../../_lib/departmentCurrentSetValidation.js';
import { publishedAnonymousCompletion, anonymousCompletionRequestError, enhancedAnonymousAnswers, enhancedRequiredAnswerErrors } from '../../_lib/surveyCompletionBoundary.js';
import { isEnhancedAnonymousSurvey, requiresVerifiedRespondentIdentity, validateAnonymousCompletionConfiguration } from '../../../shared/surveyCompletionPolicy.js';

function idempotencyAnswerValues(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return values || {};
  const normalized = { ...values };
  delete normalized[FORM_NOT_LISTED_LABELS_KEY];
  delete normalized.__bundle_labels;
  delete normalized.__bundle_hidden;
  delete normalized.__cart_receipt;
  delete normalized.__cart_hidden;
  delete normalized.__cart_reservation;
  return normalized;
}

export function certificateInvitationSideEffectRejection(form, request, hasCurrentSetProcessing, organizationId) {
  const configuredPipelines = Object.values(form.entity_pipelines || {})
    .some(value => Array.isArray(value) ? value.length > 0 : Boolean(value));
  return configuredPipelines || hasPersistedFormEntityActions(form)
    || hasCurrentSetProcessing || form.due_diligence_required
    || request.contract_instance_id || request.brief_id || request.vacancy_id
    || request.prefill_organization_id || organizationId
    || request.applicant_continuation_token || request.resume_token
    || request.submitterCopyRequested || form.allow_submitter_email_copy && request.submitterCopyEmail;
}

export function certificateInvitationSideEffectValues({
  invitation, anonymous, surveyVersion, authoritativeData, requestedData,
}) {
  if (!invitation) return requestedData || {};
  return anonymous
    ? redactIdentityAnswers(surveyVersion.fields || [], authoritativeData).data
    : authoritativeData;
}

function sameIdempotencyAnswers(existingValues, requestedValues, {
  anonymousSurvey = false,
  surveyFields = [],
} = {}) {
  const comparableRequestedValues = anonymousSurvey
    ? redactIdentityAnswers(surveyFields, requestedValues || {}).data
    : requestedValues;
  return sameFormAnswerValues(
    idempotencyAnswerValues(existingValues),
    idempotencyAnswerValues(comparableRequestedValues),
  );
}

async function loadSurveySubmissionSnapshot(supabase, {
  formId,
  tenantId,
  submission,
}) {
  if (!submission?.survey_version_id) return null;
  const { data, error } = await supabase
    .from('survey_version')
    .select('id, version_number, fields, pages, visibility_rules, survey_settings')
    .eq('id', submission.survey_version_id)
    .eq('form_id', formId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error || !data) {
    throw new Error('The saved survey snapshot could not be loaded');
  }
  return data;
}

export function hasCurrentSetCommit(result) {
  // `success: true` is a transport/application result, not evidence that the
  // Department transaction committed. The reconciliation RPC returns its
  // durable commit/replay marker together with the resulting concurrency
  // version only after the transaction has completed.
  return ['committed', 'replayed'].includes(result?.current_set?.status)
    && typeof result.current_set?.version === 'string'
    && result.current_set.version.length > 0;
}

export default async function handler(req, res, dependencies = {}) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  console.log('[Public Form Submission] === ENDPOINT CALLED ===');
  
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { form_id, form_name, answers, submission_data, source, tenant, prefill_organization_id: requestedPrefillOrganizationId, contract_instance_id, role_id: clientRoleId, brief_id, vacancy_id, submitterCopyRequested, submitterCopyEmail, idempotency_key, assignment_token, certificate_survey_grant } = req.body || {};
  let prefill_organization_id = normalizeFormPrefillOrganizationId(requestedPrefillOrganizationId);

  if (!form_id) {
    return res.status(400).json({ error: 'Form ID is required' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

  if ((!supabaseUrl || !supabaseServiceKey) && !dependencies.supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const supabase = dependencies.supabase || createClient(supabaseUrl, supabaseServiceKey);

  try {
    const tenantData = dependencies.tenantData || await resolveTenantFromRequest(req);
    // Use host from request, or derive from tenant domain if not available
    const host = getHostFromRequest(req) || (tenantData?.domain) || `${tenantData?.slug}.iconn.app`;

    if (!tenantData) {
      console.error('[Public Form Submission] Tenant not found');
      return res.status(404).json({ error: 'Tenant not found' });
    }
    if (req.body.native_contract !== undefined || req.body.expected_snapshot !== undefined) {
      try { return await submitNativeSurvey(req, res, { db: supabase, tenant: tenantData, ...dependencies }); }
      catch (e) {
        return res.status([400, 401, 403, 404, 409, 503].includes(e.status) ? e.status : 503).json({
          error: e.status ? e.message : 'Survey acceptance unavailable.',
          code: e.code || 'ATTEMPT_UNRESOLVED',
          ...(e.code === 'ATTEMPT_UNRESOLVED' && { outcome: 'unresolved' }),
        });
      }
    }
    const publicBaseUrl = dependencies.publicBaseUrl
      || getTenantTrustedBaseUrl(req, tenantData);
    const emailRequestContext = buildSubmissionEmailRequestContext(req, source);
    const submissionEmailSender = dependencies.sendSubmissionEmailsGuarded
      || sendSubmissionEmailsGuarded;
    const promoteCommunicationSnapshot = dependencies.promoteAwaitingMemberCommunicationSnapshot
      || promoteAwaitingMemberCommunicationSnapshot;
    const initializeDueDiligence = dependencies.initializeFormDueDiligence
      || initializeFormDueDiligence;

    // Verify the form exists and belongs to this tenant
    // Include fields, entity_pipelines, field_mappings for post-submission processing
    // Include due_diligence_required for auto-creating DD records
    // Include communication_category_id for newsletter subscription
    const { data: form, error: formError } = await supabase
      .from('form')
      .select('*')
      .eq('id', form_id)
      .eq('tenant_id', tenantData.id)
      .eq('is_active', true)
      .single();

    if (formError || !form) {
      console.error('[Public Form Submission] Form not found:', { 
        form_id, 
        tenant_id: tenantData.id, 
        error: formError?.message,
        code: formError?.code 
      });
      return res.status(404).json({ error: 'Form not found' });
    }
    const awardBinding = await resolveAwardIntake(supabase, {
      tenantId: tenantData.id, formId: form.id, awardId: req.body.award_id,
    });

    // Scheduled deactivation: reject submissions once the configured time has
    // passed, even though is_active is still true. Mirrors the read-time guard
    // in api/public/form/[slug].js so a known form_id can't be POSTed after the
    // deadline.
    if (!isFormScheduleAvailable(form)) {
      return res.status(404).json({ error: 'Form not found or inactive' });
    }

    // Resolve the authenticated submitter (if any) from the server-side
    // session. Public form submissions are session-OPTIONAL: a logged-in
    // member who applies (e.g. a vacancy "Express interest") should have their
    // real name persisted, but a truly anonymous/public visitor with no
    // session must still succeed. We never trust the client-sent name — it is
    // derived from the session member here. Any session lookup failure is
    // swallowed so it can never block a public submission.
    let sessionMemberName = null;
    let sessionMemberEmail = null;
    let anySessionMemberEmail = null;
    let sessionMemberId = null;
    let verifiedSessionMember = null;
    let hasTenantSession = false;
    let sessionHasAdminAccess = false;
    try {
        const sessionMember = await (dependencies.getSessionMember || getSessionMember)(req);
      anySessionMemberEmail = sessionMember?.email?.trim().toLowerCase() || null;
      // Only honour a session that belongs to THIS tenant, so a member's
      // session for another tenant can't attach their identity here. A member's
      // tenant may be set directly or inherited from their organisation
      // (mirrors api/_lib/tenantContext.js resolution).
      const memberTenantId =
        sessionMember?.tenant_id || sessionMember?.organization?.tenant_id || null;
      if (sessionMember && memberTenantId === tenantData.id) {
        verifiedSessionMember = sessionMember;
        hasTenantSession = true;
        sessionMemberId = sessionMember.id;
        const fullName = [sessionMember.first_name, sessionMember.last_name]
          .filter((p) => typeof p === 'string' && p.trim())
          .join(' ')
          .trim();
        sessionMemberName = fullName || null;
        if (typeof sessionMember.email === 'string' && sessionMember.email.trim()) {
          sessionMemberEmail = sessionMember.email.trim().toLowerCase();
        }
      }
    } catch (sessionErr) {
      console.warn('[Public Form Submission] Session member lookup failed (continuing as anonymous):', sessionErr?.message);
    }
    try {
      // Fixture callers provide the resolved tenant explicitly. Do not make
      // their otherwise in-process handler tests perform a second live tenant
      // or session lookup merely to discover optional administrator access.
      const resolveTenantContext = dependencies.getTenantContext
        || (dependencies.tenantData ? async () => null : getTenantContext);
      const tenantContext = await resolveTenantContext(req);
      sessionHasAdminAccess = tenantContext?.tenantId === tenantData.id
        && await (dependencies.hasAdminAccess || hasAdminAccess)(tenantContext);
    } catch (adminErr) {
      console.warn('[Public Form Submission] Session admin lookup failed (continuing without admin authority):', adminErr?.message);
      sessionHasAdminAccess = false;
    }

    if (isPublicMemberSignup(form)) {
      if (req.body.applicant_continuation_token || req.body.resume_token) {
        throw new FormMemberOwnerError('Member signup does not accept applicant continuation links. Open the public signup form directly.');
      }
      if (prefill_organization_id) {
        const selectedReference = (form.fields || []).some(field =>
          ['organisation_dropdown', 'organization_dropdown'].includes(field?.type)
          && (submission_data || {})[field.id] === prefill_organization_id);
        const sessionReference = verifiedSessionMember?.organization_id === prefill_organization_id;
        if (!selectedReference && !sessionReference) {
          throw new FormMemberOwnerError('Select an organisation from this form before using it as a member reference.');
        }
        const { data: referencedOrganization, error: referenceError } = await supabase
          .from('organization').select('id').eq('tenant_id', tenantData.id)
          .eq('id', prefill_organization_id).maybeSingle();
        if (referenceError) throw referenceError;
        if (!referencedOrganization) {
          throw new FormMemberOwnerError('The selected organisation is unavailable for this form.');
        }
      }
    }
    const enhancedAnonymousCompletion = await publishedAnonymousCompletion(supabase, form);
    if (enhancedAnonymousCompletion) {
      const requestError = anonymousCompletionRequestError(req.body);
      const configurationErrors = validateAnonymousCompletionConfiguration({
        ...form,
        survey_settings: { ...form.survey_settings, anonymous_completion_version: 1, response_identity: 'anonymous' },
      });
      if (requestError || configurationErrors.length) {
        return res.status(400).json({
          error: requestError || configurationErrors.join(' '),
          code: 'ANONYMOUS_COMPLETION_INCOMPATIBLE',
        });
      }
    }
    const admission = await authorizeApplicantAdmission({
      db: supabase, form, token: req.body.applicant_continuation_token,
      resumeToken: req.body.resume_token, requestedOrganizationId: prefill_organization_id,
      verifiedMember: verifiedSessionMember, verifiedAdminAccess: sessionHasAdminAccess,
    });
    const applicantGrant = admission.applicantGrant;
    // A draft or a browser's payment status is not financial authority.
    // Verify saved voucher receipts before any form-driven profile/role effects.
    for (const field of form.fields || []) {
      const answer = submission_data?.[field.id];
      if (field.type !== 'membership_payment' || !answer?.voucherCheckoutId) continue;
      if (!verifiedSessionMember?.id) return res.status(403).json({ error: 'Sign in to verify this membership payment.' });
      try {
        const { readFormVoucherCheckout } = await import('../../_lib/formMembershipVouchers.js');
        const receipt = await readFormVoucherCheckout(supabase, {
          tenantId: form.tenant_id, memberId: verifiedSessionMember.id,
          formId: form.id, paymentFieldId: field.id, checkoutId: answer.voucherCheckoutId,
        });
        const paid = receipt.history?.payment_status === 'paid'
          && ['active', 'scheduled', 'paid'].includes(receipt.history.status);
        if (!paid && !receipt.setup) throw new Error('Finish your membership payment or monthly set-up before submitting.');
        submission_data[field.id] = paid ? {
          status: 'already_paid', voucherCheckoutId: receipt.token.id,
          existingRecordId: receipt.history.id, membershipYear: receipt.token.membership_year,
        } : { ...receipt.setup, voucherCheckoutId: receipt.token.id, membershipYear: receipt.token.membership_year };
      } catch (error) { return res.status(error.status || 409).json({
        error: error.message, code: error.code, retryable: error.retryable === true,
      }); }
    }
    prefill_organization_id = admission.organizationId;
    const legacyApplicationScope = await createLegacyApplicationScope({
      db: supabase, form, organizationId: prefill_organization_id,
      memberId: req.body.prefill_member_id,
    });

    // Only the explicitly configured BNMS form can enter the current-set
    // lifecycle. The separate config table keeps privileged reconciliation
    // mappings out of both the public form projection and submitted payload.
    let currentSetConfiguration = null;
    if (form.id === DEPARTMENT_CURRENT_SET_FORM_ID) {
      const { data: currentSetConfig, error: currentSetConfigError } = await supabase
        .from('department_current_set_config')
        .select('config')
        .eq('tenant_id', tenantData.id)
        .eq('form_id', form.id)
        .maybeSingle();
      if (currentSetConfigError && currentSetConfigError.code !== '42P01') {
        console.error('[Public Form Submission] Current-set configuration lookup failed:', currentSetConfigError.message);
        return res.status(503).json({ error: 'Current Department data is temporarily unavailable' });
      }
      currentSetConfiguration = currentSetConfig?.config || null;
    }
    const hasCurrentSetProcessing = !!currentSetConfiguration;
    const hasMemberAffiliations = form.member_affiliation_enabled === true;
    let memberAffiliationResult = null;

    // Standard forms and surveys both submit through this public endpoint.
    // A verified same-tenant member session satisfies the login requirement,
    // not audience access or mutation ownership (checked separately).
    // Preserve the scoped certificate-survey and applicant exceptions below.
    // Current-set forms remain session-only, with a separate responder check.
    let certificateInvitation = null;
    if (certificate_survey_grant) {
      if (!assignment_token || form.form_type !== 'survey') {
        return res.status(403).json({ error: 'Survey invitation unavailable' });
      }
      const { data: invitationAssignment, error: invitationError } = await supabase
        .from('event_survey_assignment').select('*')
        .eq('tenant_id', tenantData.id).eq('form_id', form.id)
        .eq('token', String(assignment_token)).maybeSingle();
      if (invitationError || !invitationAssignment) {
        return res.status(403).json({ error: 'Survey invitation unavailable' });
      }
      certificateInvitation = await (enhancedAnonymousCompletion ? resolveCertificateSurveyGrantState : resolveCertificateSurveyGrant)(
        supabase, tenantData.id, invitationAssignment, certificate_survey_grant,
      );
      const existingSession = await (dependencies.getSession || getSession)(req);
      if (!certificateInvitation || (existingSession && !anySessionMemberEmail)
        || (anySessionMemberEmail
        && anySessionMemberEmail !== certificateInvitation.grant.recipient_email)) {
        return res.status(403).json({ error: 'Survey invitation unavailable for this attendee' });
      }
      // A booking invitation grants precisely one survey response, never
      // applicant, entity, member, communication or due-diligence actions.
      if (certificateInvitationSideEffectRejection(form, req.body,
        hasCurrentSetProcessing, prefill_organization_id)) {
        return res.status(403).json({ error: 'Certificate survey invitations cannot perform other form actions' });
      }
      // Send Survey links can reach attendees who already answered through
      // the ordinary assignment link; that response must still count once.
      if (certificateInvitation.status === 'active' && certificateInvitation.credential?.registrant_delivery_id) {
        let answered;
        try {
          answered = await (dependencies.hasPriorSurveyParticipation || hasPriorSurveyParticipation)(supabase, {
            tenantId: tenantData.id, formId: form.id, assignmentId: invitationAssignment.id,
            recipient: certificateInvitation.grant.recipient_email,
          });
        } catch {
          return res.status(503).json({ error: 'Your previous responses could not be checked. Please try again.' });
        }
        if (answered) return res.status(409).json({ error: 'You have already responded to this survey.', duplicate: true });
      }
    }
    if (form.require_authentication) {
      const isAuthedSurvey = form.form_type === 'survey' && (hasTenantSession || !!certificateInvitation);
      const isAuthedCurrentSet = hasCurrentSetProcessing && hasTenantSession;
      const isAuthedApplicant = requiresApplicantContinuation(form)
        && (sessionHasAdminAccess || !!verifiedSessionMember?.organization_id);
      if (hasCurrentSetProcessing && !hasTenantSession) {
        return res.status(401).json({
          error: 'A signed-in member is required to update current Department data',
          code: 'CURRENT_SET_AUTHENTICATION_REQUIRED',
        });
      }
      if (!hasTenantSession && !isAuthedSurvey && !isAuthedCurrentSet && !isAuthedApplicant) {
        return res.status(403).json({ error: 'This form requires authentication' });
      }
    }

    const formAccess = certificateInvitation ? { allowed: true } : await resolveFormAccess({
      supabase,
      req,
      tenantId: tenantData.id,
      policy: form.access_policy,
    });
    if (!formAccess.allowed) return sendFormAccessDenied(res, formAccess);

    // --- Event survey assignment (Task #3331) ---------------------------
    // When the survey was opened via an assignment link, the ASSIGNMENT is
    // the source of truth for the event, the response window and the access
    // mode. The client sends only the opaque token — event id, assignment id
    // and version are all stamped server-side from the resolved row.
    let surveyAssignment = null;
    let sessionFeedbackContext = null;
    if (assignment_token) {
      if (form.form_type !== 'survey') {
        return res.status(400).json({ error: 'Assignment links are only valid for surveys' });
      }
      const { data: assignmentRow, error: assignmentErr } = await supabase
        .from('event_survey_assignment')
        .select('*')
        .eq('token', String(assignment_token))
        .eq('tenant_id', tenantData.id)
        .eq('form_id', form.id)
        .maybeSingle();
      if (assignmentErr || !assignmentRow) {
        return res.status(404).json({ error: 'Survey assignment not found' });
      }
      const rejection = assignmentSubmissionRejection(assignmentRow, { hasTenantSession: hasTenantSession || !!certificateInvitation });
      if (rejection) {
        return res.status(rejection.status).json({ error: rejection.error, code: rejection.code });
      }
      surveyAssignment = assignmentRow;
      if (assignmentRow.session_id) {
        // Invitations retain their original event-wide semantics. A session
        // link requires a current authenticated delegate and canonical scope.
        if (certificateInvitation) return res.status(403).json({ error: 'Open this session survey from your signed-in agenda.' });
        try {
          sessionFeedbackContext = await sessionSurveyContext(supabase, req, assignmentRow);
        } catch (error) {
          return res.status([401, 403, 404].includes(error.status) ? error.status : 503).json({
            error: error.message, code: error.code || 'SESSION_SURVEY_UNAVAILABLE',
          });
        }
        if (!sessionFeedbackContext.state.canSubmit) return res.status(403).json({
          error: sessionFeedbackMessage(sessionFeedbackContext.state), code: sessionFeedbackContext.state.reason,
        });
      }
    } else if (form.form_type === 'survey') {
      // Direct-access policy (Task #3331): once a survey has any ACTIVE event
      // assignment, responses are accepted ONLY through an assignment link —
      // the event is always server-resolved and the per-assignment dedupe
      // scope cannot be bypassed via the plain slug URL.
      const { data: activeAssignments, error: activeErr } = await supabase
        .from('event_survey_assignment')
        .select('id')
        .eq('form_id', form.id)
        .eq('tenant_id', tenantData.id)
        .eq('status', 'active')
        .limit(1);
      if (activeErr) {
        console.error('[Public Form Submission] Active-assignment check failed:', activeErr);
        return res.status(500).json({ error: 'Failed to validate submission' });
      }
      if (requiresAssignmentLink(activeAssignments?.length)) {
        return res.status(403).json({
          error: 'This survey collects responses through its event links. Please use the survey link you were given.',
          code: 'ASSIGNMENT_REQUIRED'
        });
      }
    }

    // Recover a same-key submission before answer validation. A successful
    // submission may be retried after a UTC midnight without re-validating its
    // now-historical date. The payload must still match exactly: an old key
    // cannot be used to smuggle altered answers past validation.
    const idemKey = (typeof idempotency_key === 'string' && idempotency_key.trim().length >= 8 && idempotency_key.trim().length <= 128)
      ? idempotency_key.trim()
      : null;
    if (hasMemberAffiliations) {
      await attachRetainedRenewalAffiliations({ db: supabase, form, tenantId: tenantData.id, memberId: sessionMemberId });
      if (form.form_type === 'survey' || !sessionMemberId || !idemKey) {
        return res.status(400).json({ error: 'Sign in and reload this renewal form before submitting.', code: 'AFFILIATION_SUBMISSION_CONTEXT_REQUIRED' });
      }
      try {
        await (dependencies.prepareMemberAffiliations || prepareMemberAffiliations)({ db: supabase, form, tenantId: tenantData.id,
          memberId: sessionMemberId, answers: submission_data || {} });
      } catch (error) {
        return res.status(409).json({ error: error.message, code: 'AFFILIATION_PREFLIGHT_FAILED' });
      }
    }
    let existingIdempotentSubmission = null;
    let anonymousSurveyIdempotency = false;
    if (idemKey && !enhancedAnonymousCompletion) {
      const { data: existing, error: idemErr } = await supabase
        .from('form_submission')
        .select('id, created_member_id, created_organization_id, organization_id, submission_data, submission_email_state, communication_finalization_state, processing_notes, is_anonymous, survey_version_id')
        .eq('form_id', form_id)
        .eq('tenant_id', tenantData.id)
        .eq('idempotency_key', idemKey)
        .maybeSingle();
      if (idemErr && idemErr.code !== '42703') {
        console.error('[Public Form Submission] Idempotency lookup failed:', idemErr);
        return res.status(500).json({ error: 'Failed to validate submission' });
      }
      // Published survey fields/settings are loaded below. Anonymous survey
      // answer redaction is therefore deferred until that immutable snapshot
      // is available; comparing raw identity values to a redacted row would
      // make an otherwise safe same-key retry look like a different payload.
      if (existing && form.form_type !== 'survey'
          && !sameIdempotencyAnswers(existing.submission_data, submission_data || {})) {
        return res.status(409).json({
          error: 'This idempotency key was already used for different answers.',
          code: 'IDEMPOTENCY_KEY_REUSED',
        });
      }
      if (certificateInvitation && existing) {
        return res.status(409).json({ error: 'This survey submission key has already been used' });
      }
      existingIdempotentSubmission = existing || null;
      if (existing) await verifySavedAwardContext(supabase, {
        tenantId: tenantData.id, submissionId: existing.id, binding: awardBinding,
      });
    }

    // --- Survey handling (Task #3330) -----------------------------------
    // For survey forms, answers are validated and scored server-side against
    // the PUBLISHED version snapshot — never client-supplied config. Weights,
    // ranges and reverse-scoring all come from the snapshot.
    const isSurvey = form.form_type === 'survey';
    const surveySettings = (isSurvey && form.survey_settings && typeof form.survey_settings === 'object')
      ? form.survey_settings
      : {};
    let surveyVersion = null;
    let authoritativeSurveyData = submission_data || {};
    let surveyScoring = null;
    let submissionVisibilityOptions = {};
    if (isSurvey) {
      if (surveySettings.status !== 'published') {
        return res.status(403).json({ error: 'This survey is not accepting responses' });
      }
      const { data: versionRow, error: versionError } = await supabase
        .from('survey_version')
        .select('id, version_number, fields, pages, visibility_rules, survey_settings')
        .eq('form_id', form.id)
        .eq('tenant_id', tenantData.id)
        // The ACTIVE snapshot is the one the published form points at
        // (current_version) — never just the highest version_number, which
        // could be a superseded snapshot after an older config is re-published.
        .eq('version_number', activeVersionNumber(surveySettings))
        .limit(1)
        .maybeSingle();
      if (versionError || !versionRow) {
        console.error('[Public Form Submission] Survey has no published version:', versionError?.message);
        return res.status(403).json({ error: 'This survey is not accepting responses' });
      }
      surveyVersion = versionRow;
      if (enhancedAnonymousCompletion !== isEnhancedAnonymousSurvey({
        ...form, survey_settings: surveyVersion.survey_settings,
      })) {
        return res.status(409).json({
          error: 'The published survey privacy policy changed. Reload the survey before submitting.',
          code: 'SURVEY_POLICY_CHANGED',
        });
      }
      if (enhancedAnonymousCompletion) {
        authoritativeSurveyData = enhancedAnonymousAnswers(surveyVersion.fields || [], authoritativeSurveyData);
        const snapshotErrors = validateAnonymousCompletionConfiguration({
          ...form, fields: surveyVersion.fields, visibility_rules: surveyVersion.visibility_rules,
          survey_settings: surveyVersion.survey_settings,
        });
        if (snapshotErrors.length) {
          return res.status(400).json({ error: snapshotErrors.join(' '), code: 'ANONYMOUS_COMPLETION_INCOMPATIBLE' });
        }
      }
      if (certificateInvitation) {
        // The invitation's booking is the identity authority. Submitted
        // identity fields cannot switch the attributed respondent.
        const booking = certificateInvitation.booking;
        authoritativeSurveyData = { ...authoritativeSurveyData };
        for (const field of surveyVersion.fields || []) {
          const label = `${field.id || ''} ${field.label || ''}`.toLowerCase();
          if (field.type === 'email' || field.type === 'user_email' || /\bemail\b/.test(label)) {
            authoritativeSurveyData[field.id] = certificateInvitation.grant.recipient_email;
          } else if (field.type === 'user_name' || /\bfull name\b/.test(label)) {
            authoritativeSurveyData[field.id] = [booking.attendee_first_name, booking.attendee_last_name].filter(Boolean).join(' ');
          }
        }
      }
      // Normalised answer rows are persisted separately from submission_data.
      // Redact BEFORE scoring so an anonymous response can never reintroduce
      // identity through the RPC's p_answers payload or a score field name.
      const scoringSettings = surveyVersion.survey_settings
        && typeof surveyVersion.survey_settings === 'object'
        ? surveyVersion.survey_settings : surveySettings;
      const scoringData = (scoringSettings.response_identity || 'identified') === 'identified'
        ? authoritativeSurveyData
        : redactIdentityAnswers(surveyVersion.fields || [], authoritativeSurveyData).data;
      const sharedProfile = assessNativeSurvey(form, surveyVersion, { sessionAssignment: !!surveyAssignment?.session_id });
      if (sharedProfile.compatible) {
        const validation = validateNativeSurvey(surveyVersion, authoritativeSurveyData);
        if (validation.fieldErrors.length) return res.status(400).json({
          error: 'Survey answers failed validation', code: 'VALIDATION_FAILED',
          details: validation.fieldErrors.map(e => e.message), fieldErrors: validation.fieldErrors,
        });
        const hidden = new Set(validation.hiddenIds);
        authoritativeSurveyData = validation.answers;
        surveyScoring = scoreSubmission({ ...surveyVersion, fields: surveyVersion.fields.filter(f => !hidden.has(f.id)),
          pages: [], visibility_rules: [] }, validation.answers);
      } else surveyScoring = scoreSubmission(surveyVersion, scoringData);
      if (existingIdempotentSubmission) {
        if (!existingIdempotentSubmission.survey_version_id) {
          return res.status(409).json({
            error: 'The saved survey snapshot is unavailable for this retry.',
            code: 'IDEMPOTENCY_SNAPSHOT_MISSING',
          });
        }
        const idempotencySurveyVersion = await loadSurveySubmissionSnapshot(supabase, {
          formId: form.id,
          tenantId: tenantData.id,
          submission: existingIdempotentSubmission,
        });
        const snapshotResponseIdentity = idempotencySurveyVersion.survey_settings?.response_identity
          || 'identified';
        anonymousSurveyIdempotency = existingIdempotentSubmission.is_anonymous === true
          || snapshotResponseIdentity !== 'identified';
        if (!sameIdempotencyAnswers(
          existingIdempotentSubmission.submission_data,
          submission_data || {},
          {
            anonymousSurvey: anonymousSurveyIdempotency,
            surveyFields: idempotencySurveyVersion.fields || [],
          },
        )) {
          return res.status(409).json({
            error: 'This idempotency key was already used for different answers.',
            code: 'IDEMPOTENCY_KEY_REUSED',
          });
        }
      }
      if (!existingIdempotentSubmission && surveyScoring.errors.length > 0) {
        return res.status(400).json({
          error: 'Survey answers failed validation',
          details: surveyScoring.errors
        });
      }
    }

    // Conditional-logic submit control (Task #3474): enforce the STORED
    // rules (published snapshot for surveys, live form otherwise) against
    // the submitted answers BEFORE any submission row or side effect. The
    // client disables the Submit button with the same shared evaluator, so
    // this only fires when the UI was bypassed.
    if (!existingIdempotentSubmission) {
      let submitControlRules = null;
      if (isSurvey) {
        submitControlRules = surveyVersion?.visibility_rules;
      } else {
        const { data: rulesRow, error: rulesError } = await supabase
          .from('form')
          .select('visibility_rules')
          .eq('id', form_id)
          .maybeSingle();
        if (rulesError) {
          console.error('[Public Form Submission] Failed to load visibility rules for submit-control check:', rulesError);
          return res.status(500).json({ error: 'Failed to validate submission rules' });
        }
        submitControlRules = rulesRow?.visibility_rules;
      }
      // Task #3477: LMIC operators compare against the tenant's STORED LMIC
      // list so submit rules can't be bypassed.
      const submitControlOptions = {};
      if (rulesUseLmicOperators(submitControlRules)) {
        submitControlOptions.lmicCodes = await loadTenantLmicCodes(supabase, form?.tenant_id || tenantData?.id);
      }
      submissionVisibilityOptions = submitControlOptions;
      const submitControl = resolveSubmitControl(submitControlRules, submission_data || {}, submitControlOptions);
      if (submitControl.disabled) {
        return res.status(400).json({
          error: submitControl.message || 'This form cannot be submitted with the current answers.',
          code: 'SUBMIT_DISABLED_BY_RULE',
        });
      }

      // Task #3483: generic Payment field — a normal (unpaid) submit is
      // rejected when the form carries a VISIBLE payment field with a
      // positive server-derived amount and at least one enabled provider.
      // Such submissions must go through /api/public/form-payment so the
      // payment is taken; hidden-field / zero-amount cases legitimately
      // fall back to this plain path.
      if (!isSurvey) {
        const paymentField = findPaymentField(form);
        const enabledProviders = Array.isArray(paymentField?.payment_providers)
          ? paymentField.payment_providers : [];
        if (paymentField && enabledProviders.length > 0) {
          const amountDue = await bundlePayableAmount(supabase, form, submission_data || {}, paymentField)
            ?? derivePaymentAmount(paymentField, submission_data || {});
          if (amountDue > 0) {
            const hiddenIds = await computeAuthoritativeHiddenFieldIds({
              db: supabase,
              tenantId: tenantData.id,
              form: { ...form, visibility_rules: submitControlRules },
              formValues: submission_data || {},
              visibilityOptions: submitControlOptions,
            });
            if (!hiddenIds.has(paymentField.id) && !dependencies[invoiceOrderAuthority]) {
              return res.status(400).json({
                error: 'This form requires payment. Please complete payment to submit.',
                code: 'PAYMENT_REQUIRED',
              });
            }
          }
        }
      }
    }

    // A current-set save must be bound to a same-tenant authenticated
    // respondent and a fully loaded Department set before its ordinary
    // submission row is persisted. This is a preflight only: the authoritative
    // RPC revalidates the relationship, version and ownership at commit time.
    let currentSetRepeatableValidation = null;
    if (hasCurrentSetProcessing) {
      try {
        const parsedCurrentSet = assertCurrentSetFormValues({
          values: submission_data || {},
          configuration: currentSetConfiguration,
        });
        const loadedCurrentSet = await loadDepartmentCurrentSet({
          db: supabase,
          req,
          tenantId: tenantData.id,
          formId: form.id,
          departmentId: parsedCurrentSet.departmentId,
          getMember: dependencies.getSessionMember || getSessionMember,
          getActiveSession: dependencies.getActiveSession,
        });
        // These exceptions are computed solely from the fresh, authenticated
        // server prefill. Never derive a baseline from incoming metadata or
        // submitted rows: the commit RPC independently version-checks this
        // exact authorized snapshot.
        currentSetRepeatableValidation = departmentCurrentSetValidationOptions(
          currentSetConfiguration,
          loadedCurrentSet,
        );
      } catch (error) {
        if (error instanceof DepartmentCurrentSetError) {
          return res.status(error.status).json({ error: error.message, code: error.code });
        }
        console.error('[Public Form Submission] Current-set preflight failed:', error);
        return res.status(503).json({ error: 'Current Department data is temporarily unavailable' });
      }
    }

    const relationshipForm = isSurvey ? {
      ...form,
      fields: surveyVersion?.fields || [],
      pages: surveyVersion?.pages || [],
      visibility_rules: surveyVersion?.visibility_rules || [],
    } : form;
    const hiddenRelationshipFieldIds = await computeAuthoritativeHiddenFieldIds({
      db: supabase,
      tenantId: tenantData.id,
      form: relationshipForm,
      formValues: submission_data || {},
      visibilityOptions: submissionVisibilityOptions,
    });
    if (enhancedAnonymousCompletion) {
      const requiredErrors = enhancedRequiredAnswerErrors(
        surveyVersion.fields, authoritativeSurveyData, hiddenRelationshipFieldIds,
      );
      if (requiredErrors.length) {
        return res.status(400).json({ error: 'Complete the required survey questions.', errors: requiredErrors });
      }
    }
    // Only a durable record created by this *same* idempotent submission can
    // be replayed without a session. A draft/resume token is never consulted.
    const signupCreatedRecords = isPublicMemberSignup(form) && existingIdempotentSubmission
      ? await loadPersistedFormEntityCreations({
          db: supabase, tenantId: tenantData.id,
          submissionId: existingIdempotentSubmission.id,
        })
      : null;
    // Run before idempotent/duplicate recovery, which may send mail or
    // finalize subscriptions. A draft or a prior response is not ownership.
    if (legacyApplicationScope) await preflightApplicantTargets({
      db: supabase, form, grant: legacyApplicationScope,
      values: effectiveRepeatableRowSubmissionData(form, submission_data || {}, {
        hiddenFieldIds: hiddenRelationshipFieldIds,
      }),
      hiddenFieldIds: hiddenRelationshipFieldIds,
      memberIds: legacyApplicationScope.member_ids,
      primaryMemberId: legacyApplicationScope.primary_member_id,
    });
    await preflightPublicMemberSignup({
      db: supabase, form,
      values: effectiveRepeatableRowSubmissionData(
        relationshipForm, submission_data || {},
        { hiddenFieldIds: hiddenRelationshipFieldIds },
      ),
      verifiedMember: verifiedSessionMember,
      hiddenFieldIds: hiddenRelationshipFieldIds,
      createdMemberIds: signupCreatedRecords?.member,
    });
    if (!existingIdempotentSubmission) {
      const invalidAddressFields = invalidRequiredAddressLookupFields(
        relationshipForm.fields || [],
        submission_data || {},
        hiddenRelationshipFieldIds,
      );
      if (invalidAddressFields.length) {
        return res.status(400).json({
          error: 'Required address information is missing',
          code: 'ADDRESS_COMPONENTS_REQUIRED',
          fields: invalidAddressFields,
        });
      }
      const futureDateErrors = validateFutureDateFields(
        relationshipForm.fields || [],
        submission_data || {},
        { hiddenFieldIds: hiddenRelationshipFieldIds },
      );
      if (futureDateErrors.length) {
        return res.status(400).json({
          error: 'Form answers failed validation',
          code: 'FUTURE_DATE_INVALID',
          details: futureDateErrors,
        });
      }
    }

    // Relationship dropdowns store record IDs. Validate those IDs against the
    // saved field, its submitted organisation parent, active relationship edge,
    // and active related record before any duplicate handling or side effects.
    if (!existingIdempotentSubmission) {
      try {
        await validateRepeatableRowSubmission({
          db: supabase,
          tenantId: tenantData.id,
          form: relationshipForm,
          submissionData: submission_data || {},
          visibilityOptions: submissionVisibilityOptions,
          hiddenFieldIds: hiddenRelationshipFieldIds,
          ...(currentSetRepeatableValidation || {}),
        });
        await createFormRelationshipService({
          db: supabase,
          tenantId: tenantData.id,
        }).validateSubmission({
          form: relationshipForm,
          submissionData: submission_data || {},
          hiddenFieldIds: hiddenRelationshipFieldIds,
          visibilityOptions: submissionVisibilityOptions,
        });
      } catch (error) {
        if (error instanceof FormRelationshipError && error.status < 500) {
          if (error.details) {
            return res.status(400).json({
              error: 'Invalid repeatable row submission',
              code: error.code,
              details: error.details,
            });
          }
          return res.status(400).json({ error: 'Invalid relationship selection' });
        }
        console.error('[Public Form Submission] Relationship selection validation failed:', error);
        return res.status(500).json({ error: 'Failed to validate submission' });
      }
    }

    if (!existingIdempotentSubmission) {
      try {
        await validateFormOrganisationGroupAnswers({
          db: supabase,
          tenantId: tenantData.id,
          fields: isSurvey ? (surveyVersion?.fields || []) : (form.fields || []),
          submissionData: submission_data || {},
          hiddenFieldIds: hiddenRelationshipFieldIds,
        });
        await validateOrganisationGroupDependentOrganizationAnswers({
          db: supabase,
          tenantId: tenantData.id,
          fields: isSurvey ? (surveyVersion?.fields || []) : (form.fields || []),
          submissionData: submission_data || {},
          hiddenFieldIds: hiddenRelationshipFieldIds,
        });
      } catch (error) {
        if (error?.code === 'INVALID_ORGANISATION_GROUP') {
          return res.status(400).json({ error: 'Invalid organisation group selection' });
        }
        if (error?.code === 'INVALID_ORGANISATION_GROUP_ORGANISATION') {
          return res.status(400).json({ error: 'Invalid organisation selection for the selected group' });
        }
        console.error('[Public Form Submission] Organisation group validation failed:', error);
        return res.status(500).json({ error: 'Failed to validate submission' });
      }
    }

    if (!existingIdempotentSubmission) {
      try {
        await validateConditionalDisplayNameCopies({
          db: supabase,
          tenantId: tenantData.id,
          form: relationshipForm,
          submissionData: submission_data || {},
          visibilityOptions: submissionVisibilityOptions,
          relationshipService: createFormRelationshipService({
            db: supabase,
            tenantId: tenantData.id,
          }),
        });
      } catch (error) {
        if (error instanceof FormRelationshipError && error.status < 500) {
          return res.status(400).json({
            error: error.message || 'Display-name copy could not be validated',
            ...(error.code ? { code: error.code } : {}),
          });
        }
        console.error('[Public Form Submission] Display-name copy validation failed:', error);
        return res.status(500).json({ error: 'Failed to validate display-name copy' });
      }
    }

    // Extract the submitter's email from the submission_data by walking the
    // form's fields and picking the first email-typed field (or any field
    // whose id/label looks email-ish) whose value parses as an email.
    // Returns null if no usable email is present.
    const extractSubmitterEmail = () => {
      const data = submission_data || {};
      // Surveys: derive identity ONLY from the immutable published snapshot's
      // fields (the same source used for validation/scoring/redaction).
      const fields = isSurvey ? (surveyVersion?.fields || []) : (form.fields || []);
      const isEmail = (v) => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
      // Prefer fields explicitly typed as email or named like email.
      for (const field of fields) {
        if (!field || !field.id) continue;
        const idLower = (field.id || '').toLowerCase();
        const labelLower = (field.label || '').toLowerCase();
        const looksLikeEmail =
          field.type === 'email' ||
          idLower.includes('email') || idLower.includes('e-mail') ||
          labelLower.includes('email') || labelLower.includes('e-mail');
        if (!looksLikeEmail) continue;
        const val = data[field.id];
        if (isEmail(val)) return val.trim();
      }
      // Fallback: any string value that parses as an email.
      for (const value of Object.values(data)) {
        if (isEmail(value)) return value.trim();
      }
      return null;
    };

    // Resolve the submitter's canonical email ONCE. We use this both for the
    // duplicate-check below (when the toggle is on) and as the value we
    // persist on the new form_submission row, so future duplicate checks
    // compare against a single canonical column instead of re-scanning
    // arbitrary JSON blobs.
    const resolvedSubmitterEmail = extractSubmitterEmail();
    const canonicalSubmitterEmail = certificateInvitation?.grant.recipient_email || (resolvedSubmitterEmail
      ? resolvedSubmitterEmail.trim().toLowerCase()
      : null);

    // --- Survey respondent identity & duplicate prevention (Task #3330) ---
    // identified          -> identity stored as usual
    // anonymous           -> no identity stored, no dedupe possible
    // anonymous_dedupe    -> no identity stored; a one-way hash of the
    //                        respondent (session/collected email) prevents
    //                        duplicates without being reversible to identity.
    // Identity/dedupe behaviour comes from the IMMUTABLE published snapshot's
    // settings — never the live row, which an admin could mutate after
    // publishing (e.g. flipping anonymous -> identified).
    const snapshotSettings = (isSurvey && surveyVersion?.survey_settings && typeof surveyVersion.survey_settings === 'object')
      ? surveyVersion.survey_settings
      : surveySettings;
    const surveyIdentityMode = isSurvey ? (snapshotSettings.response_identity || 'identified') : null;
    const surveyIsAnonymous = isSurvey && surveyIdentityMode !== 'identified';
    if (enhancedAnonymousCompletion && !certificateInvitation && !sessionMemberId
        && requiresVerifiedRespondentIdentity(snapshotSettings)) {
      return res.status(401).json({
        error: 'Sign in or use your verified survey invitation to submit this survey once. A typed email cannot verify completion.',
        code: 'RESPONDENT_IDENTITY_REQUIRED',
      });
    }
    // Duplicate recovery closures execute before the new-row path reaches
    // submission construction, so derive this gate alongside survey identity.
    const usesSubmissionEmailLifecycle = !surveyIsAnonymous && !isSurvey;
    let surveyRespondentKey = null;
    if (isSurvey && !enhancedAnonymousCompletion && !existingIdempotentSubmission) {
      const respondentIdentity = sessionFeedbackContext?.viewer.email || certificateInvitation?.grant.recipient_email || sessionMemberEmail || canonicalSubmitterEmail || null;
      const wantsDedupe = !!certificateInvitation || surveyIdentityMode === 'anonymous_dedupe' ||
        (snapshotSettings.one_submission_per_respondent === true && surveyIdentityMode !== 'anonymous');
      // Fail CLOSED: dedupe-enabled surveys REQUIRE a canonical respondent
      // identity (verified session email or submitted email). Without one
      // there is no key to dedupe on, so an anonymous caller could submit
      // unlimited responses by simply omitting the email.
      if (wantsDedupe && !respondentIdentity) {
        return res.status(400).json({
          error: 'This survey requires an email address to prevent duplicate responses.',
          code: 'RESPONDENT_IDENTITY_REQUIRED'
        });
      }
      if (wantsDedupe && respondentIdentity) {
        // Keyed HMAC (server secret) rather than a bare hash so the stored
        // key cannot be reversed by offline guessing of common emails.
        // Fail CLOSED if the secret is missing — a predictable key would
        // make the "irreversible" hash guessable.
        if (!process.env.SESSION_SECRET) {
          console.error('[Public Form Submission] SESSION_SECRET missing — cannot derive survey respondent key');
          return res.status(500).json({ error: 'Server is not configured for anonymous duplicate prevention' });
        }
        // Assignment-scoped dedupe (Task #3331): the same reusable survey can
        // be assigned to MANY events — one response per respondent applies
        // per assignment, so the assignment id is part of the key. Direct
        // (non-assignment) responses keep the original per-form key; the two
        // scopes can never be mixed because the direct path is blocked while
        // any assignment is active (ASSIGNMENT_REQUIRED above). Concurrency
        // stays race-proof: same respondent + same assignment produce the
        // SAME key, so the unique partial index on
        // (form_id, survey_respondent_key) rejects the concurrent loser.
        surveyRespondentKey = createHmac('sha256', process.env.SESSION_SECRET)
          .update(respondentKeyInput(tenantData.id, form.id, surveyAssignment?.id || null,
            certificateInvitation
              ? `certificate-booking:${certificateInvitation.grant.booking_source}:${certificateInvitation.grant.booking_id}:${respondentIdentity}`
              : respondentIdentity))
          .digest('hex');
        const { data: priorResponse, error: priorErr } = await supabase
          .from('form_submission')
          .select('id')
          .eq('form_id', form.id)
          .eq('tenant_id', tenantData.id)
          .eq('survey_respondent_key', surveyRespondentKey)
          .limit(1)
          .maybeSingle();
        if (!priorErr && priorResponse) {
          return res.status(409).json({
            error: 'You have already responded to this survey.',
            duplicate: true
          });
        }
      }
    }

    // --- Duplicate-submission guard (Task: prevent duplicate public submissions) ---
    // Builds the success payload for an already-existing submission row so a
    // duplicate attempt gets the ORIGINAL submission's success response
    // instead of creating a second row or surfacing an error.
    const committedCurrentSetMarker = result => (
      hasCurrentSetCommit(result)
        ? {
          current_set: {
            status: result.current_set.status,
            version: result.current_set.version,
          },
        }
        : {}
    );
    const originalSuccessResponse = (row, processingResult = null) => res.status(200).json({
      success: true,
      id: row.id,
      message: 'Form submitted successfully',
      created_member_id: row.created_member_id || null,
      created_organization_id: row.organization_id || null,
      duplicate: true,
      ...(memberAffiliationResult ? { member_affiliations: { status: memberAffiliationResult.status } } : {}),
      ...committedCurrentSetMarker(processingResult),
    });
    const hasIncompleteStructuredActions = (row) => {
      const latestByInvocation = new Map();
      for (const note of Array.isArray(row?.processing_notes) ? row.processing_notes : []) {
        if (note?.kind !== 'structured_action' || !note.invocation_key) continue;
        latestByInvocation.set(String(note.invocation_key), note);
      }
      return [...latestByInvocation.values()].some(note =>
        note.status === 'failed' || note.reason === 'already_running');
    };

    const processSubmissionEmails = async ({
      row,
      trigger,
      createdMemberId = null,
      createdOrganizationId = null,
    }) => {
      if (surveyIsAnonymous) {
        console.log('[Public Form Submission] Anonymous survey — submission emails skipped');
        return { success: true, skipped: true, reason: 'Anonymous survey' };
      }
      try {
        const emailSendResult = await submissionEmailSender({
          supabase,
          form,
          // Duplicate/retry requests must use the persisted answers, not a
          // later caller's body. New submissions pass the same persisted data.
          formValues: row?.submission_data || submission_data || {},
          fields: form.fields || [],
          submissionId: row?.id,
          createdMemberId: createdMemberId || row?.created_member_id || null,
          createdOrganizationId: createdOrganizationId
            || row?.created_organization_id
            || row?.organization_id
            || null,
          baseUrl: publicBaseUrl,
          trigger,
          allowUnguarded: false,
          diagnostics: emailRequestContext,
        });
        console.log('[Public Form Submission] Submission emails processed:', JSON.stringify({
          success: emailSendResult.success,
          skipped: emailSendResult.skipped || false,
          reason: emailSendResult.reason || null,
          emails: (emailSendResult.emails || []).length,
          trigger,
          request_context: emailRequestContext,
        }));
        return emailSendResult;
      } catch (submissionEmailErr) {
        const reason = submissionEmailErr?.message || 'Submission email invocation failed';
        console.error('[Public Form Submission] Submission email send threw (non-fatal):', submissionEmailErr);
        const durable = await recordSubmissionEmailInvocationFailure({
          supabase,
          submissionId: row?.id,
          trigger,
          reason,
          diagnostics: emailRequestContext,
        });
        return { success: false, error: reason, emails: [], durable };
      }
    };

    const finishDuplicate = async (row) => {
      if (hasMemberAffiliations) {
        try {
          memberAffiliationResult = await (dependencies.completeMemberAffiliations || completeMemberAffiliations)({
            db: supabase, form, tenantId: tenantData.id, memberId: sessionMemberId, submission: row,
          });
          prefill_organization_id = memberAffiliationResult.organizationId;
        } catch (error) {
          return res.status(503).json({ error: error.message, code: 'AFFILIATION_PROCESSING_PENDING',
            submission_id: row.id, retryable: true });
        }
      }
      // A lost response may leave a durable current-set submission before its
      // processor reply reached the browser. Retry its idempotent lifecycle
      // operation before reporting success; the database RPC replays a
      // committed outcome instead of applying an older answer set again.
      let currentSetProcessingResult = null;
      if (hasCurrentSetProcessing || hasMemberAffiliations || applicantGrant) {
        const internalApiBaseUrl = dependencies.internalApiBaseUrl || getInternalApiBaseUrl(null);
        if (!internalApiBaseUrl) {
          return res.status(503).json({
            error: 'Current Department data is still being completed. Please retry.',
            code: 'CURRENT_SET_PROCESSING_PENDING',
            submission_id: row.id,
            retryable: true,
          });
        }
        try {
          const processingResponse = await (dependencies.fetchImpl || fetch)(`${internalApiBaseUrl}/api/forms/process-application`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...buildFormProcessingHeaders({
                tenantId: tenantData.id,
                formId: form.id,
                submissionId: row.id,
                verifiedSubmitterMemberId: sessionMemberId,
                verifiedAdminAccess: sessionHasAdminAccess,
              }),
              // The processing endpoint reloads the persisted form and
              // re-evaluates its audience policy. Forward only the caller's
              // existing session credential to our configured internal origin;
              // it is never derived from, or sent to, a client-controlled URL.
              ...(req.headers?.cookie ? { cookie: req.headers.cookie } : {}),
              ...(req.headers?.authorization ? { authorization: req.headers.authorization } : {}),
            },
            body: JSON.stringify(buildPublicFormProcessingPayload({
              form,
              submission: row,
              tenantId: tenantData.id,
              prefillOrganizationId: prefill_organization_id,
              roleId: clientRoleId,
              verifiedSubmitterMemberId: sessionMemberId,
              verifiedAdminAccess: sessionHasAdminAccess,
            })),
          });
          const result = (processingResponse.headers.get('content-type') || '').includes('application/json')
            ? await processingResponse.json() : {};
          if (!processingResponse.ok) {
            return res.status(processingResponse.status).json({
              error: result.error || 'Current Department data could not be completed',
              code: result.code || 'CURRENT_SET_PROCESSING_PENDING',
              retryable: processingResponse.status >= 500,
            });
          }
          if (hasCurrentSetProcessing && !hasCurrentSetCommit(result)) {
            return res.status(503).json({
              error: 'Current Department data is still being completed. Please retry.',
              code: 'CURRENT_SET_PROCESSING_PENDING',
              submission_id: row.id,
              retryable: true,
            });
          }
          currentSetProcessingResult = result;
          if (applicantGrant) {
            if (form.due_diligence_required && !surveyIsAnonymous) {
              const ddInitialization = await initializeDueDiligence({
                db: supabase,
                submissionId: row.id,
                tenantId: tenantData.id,
              });
              if (!ddInitialization.ok) {
                console.error('[Public Form Submission] Applicant retry due diligence initialization failed:',
                  ddInitialization.error || ddInitialization.code);
              }
            }
            if (usesSubmissionEmailLifecycle) {
              const checkpoint = await markSubmissionEmailPostProcessingComplete(
                supabase,
                row.id,
                emailRequestContext,
              );
              if (!checkpoint.completed) {
                return res.status(503).json({
                  error: 'Your form was saved, but record processing could not be completed. Please retry.',
                  code: 'SUBMISSION_EMAIL_PENDING',
                  submission_id: row.id,
                  retryable: true,
                });
              }
            }
            const { data: completedRow, error: completedRowError } = await supabase
              .from('form_submission')
              .select('id, created_member_id, created_organization_id, organization_id, submission_data, submission_email_state, communication_finalization_state, processing_notes')
              .eq('id', row.id)
              .eq('tenant_id', tenantData.id)
              .maybeSingle();
            if (completedRowError || !completedRow) {
              return res.status(503).json({
                error: 'Your form was saved, but its completed record state could not be loaded. Please retry.',
                code: 'SUBMISSION_PROCESSING_PENDING',
                submission_id: row.id,
                retryable: true,
              });
            }
            row = completedRow;
            let retrySnapshot = row.communication_finalization_state;
            if (retrySnapshot?.status === 'awaiting_member') {
              if (!row.created_member_id) {
                return res.status(503).json({
                  error: 'Your form is still being completed. Please retry.',
                  code: 'COMMUNICATION_FINALIZATION_PENDING',
                  submission_id: row.id,
                  retryable: true,
                });
              }
              retrySnapshot = await promoteCommunicationSnapshot(supabase, row, retrySnapshot);
            }
            if (retrySnapshot && retrySnapshot.status !== 'completed') {
              await finalizeFormCommunicationSnapshot({
                database: supabase,
                tenantId: tenantData.id,
                submissionId: row.id,
                formId: form.id,
                snapshot: retrySnapshot,
              });
            }
          }
        } catch (error) {
          console.error('[Public Form Submission] Current-set retry processing failed:', error?.message);
          return res.status(503).json({
            error: 'Current Department data is still being completed. Please retry.',
            code: 'CURRENT_SET_PROCESSING_PENDING',
            submission_id: row.id,
            retryable: true,
          });
        }
      }
      if (row?.submission_email_state?.status === 'pending'
        && !row.submission_email_state.post_processing_completed_at) {
        return res.status(503).json({
          error: 'Your form is still being completed. Please retry.',
          code: 'SUBMISSION_EMAIL_PENDING',
          submission_id: row.id,
          retryable: true,
        });
      }
      if (!applicantGrant && form.due_diligence_required && !surveyIsAnonymous) {
        const ddInitialization = await initializeDueDiligence({
          db: supabase,
          submissionId: row.id,
          tenantId: tenantData.id,
        });
        if (!ddInitialization.ok) {
          console.error('[Public Form Submission] Duplicate retry due diligence initialization failed:',
            ddInitialization.error || ddInitialization.code);
        }
      }
      if (row?.submission_email_state?.status === 'pending') {
        const readyResult = await markSubmissionEmailReady(
          supabase,
          row.id,
          emailRequestContext,
        );
        if (!readyResult.ready) {
          return res.status(503).json({
            error: 'Your form was saved, but email processing is still being completed. Please retry.',
            code: 'SUBMISSION_EMAIL_PENDING',
            submission_id: row.id,
            retryable: true,
          });
        }
        row.submission_email_state = readyResult.state;
      }
      const emailResult = await processSubmissionEmails({ row, trigger: 'server-retry' });
      if (emailResult?.durable === false) {
        return res.status(503).json({
          error: 'Your form was saved, but email processing is still being completed. Please retry.',
          code: 'SUBMISSION_EMAIL_PENDING',
          submission_id: row.id,
          retryable: true,
        });
      }
      await finaliseAwardIntake(supabase, {
        tenantId: tenantData.id, submissionId: row.id, binding: awardBinding,
      });
      return originalSuccessResponse(row, currentSetProcessingResult);
    };

    const resumeDuplicateFinalization = async (row) => {
      if (applicantGrant) await bindApplicantContinuation({
        db: supabase, form, grant: applicantGrant, submissionId: row.id,
      });
      if (hasIncompleteStructuredActions(row)) {
        return res.status(422).json({
          success: false,
          id: row.id,
          error: 'Your form was saved, but its configured record actions did not all complete. An administrator can safely retry processing.',
          code: 'STRUCTURED_ACTION_PROCESSING_INCOMPLETE',
          processing_retryable: true,
        });
      }
      if (applicantGrant) return finishDuplicate(row);
      let state = row.communication_finalization_state;
      if (!state || state.status === 'completed') return finishDuplicate(row);
      if (state.status === 'awaiting_member') {
        if (!row.created_member_id) {
          return res.status(503).json({
            error: 'Your form is still being completed. Please retry.',
            code: 'COMMUNICATION_FINALIZATION_PENDING',
            submission_id: row.id,
            retryable: true,
          });
        }
        try {
          state = await promoteCommunicationSnapshot(supabase, row);
        } catch (error) {
          console.error('[Public Form Submission] Failed to promote awaiting-member snapshot:', {
            submission_id: row.id,
            diagnostic: safeSubscriptionDiagnostic(error),
          });
          return res.status(503).json({
            error: 'Your form was saved, but communication preferences are still being completed. Please retry.',
            code: 'COMMUNICATION_FINALIZATION_PENDING',
            submission_id: row.id,
            retryable: true,
          });
        }
      }
      try {
        await finalizeFormCommunicationSnapshot({
          database: supabase,
          tenantId: tenantData.id,
          submissionId: row.id,
          formId: form.id,
          snapshot: state,
        });
        return finishDuplicate(row);
      } catch (error) {
        console.error('[Public Form Submission] Duplicate communication finalization replay failed:', {
          submission_id: row.id,
          diagnostic: safeSubscriptionDiagnostic(error),
        });
        return res.status(503).json({
          error: 'Your form was saved, but communication preferences are still being completed. Please retry.',
          code: 'COMMUNICATION_FINALIZATION_PENDING',
          submission_id: row.id,
          retryable: true,
        });
      }
    };

    // 1) Idempotency key: the public form generates one key per form-filling
    //    session. If a submission with the same (form_id, key) already exists,
    //    short-circuit with its success payload. A unique partial index on
    //    (form_id, idempotency_key) makes this race-proof — see the 23505
    //    handling on the insert below.
    if (idemKey) {
      if (existingIdempotentSubmission) {
        console.log('[Public Form Submission] Duplicate idempotency key — returning original submission', existingIdempotentSubmission.id);
        return resumeDuplicateFinalization(existingIdempotentSubmission);
      }
    }

    // Run idempotency recovery before enforcing the form's one-per-email
    // policy. A retry of the original request must be allowed to finish its
    // durable email state rather than being rejected as a new duplicate.
    if (!enhancedAnonymousCompletion && !hasCurrentSetProcessing && !hasMemberAffiliations && usesStandardEmailLimit(form) && canonicalSubmitterEmail) {
      const { data: candidates, error: dupErr } = await supabase
        .from('form_submission')
        .select('id')
        .eq('form_id', form_id)
        .eq('tenant_id', tenantData.id)
        .ilike('submitted_by_email', canonicalSubmitterEmail)
        .limit(1);
      if (dupErr) {
        console.error('[Public Form Submission] Duplicate-email check failed:', dupErr);
        return res.status(500).json({ error: 'Failed to validate submission' });
      }
      if (candidates && candidates.length > 0) {
        console.log('[Public Form Submission] Rejecting duplicate-email submission for form', form_id);
        return res.status(409).json({
          error: 'This form has already been submitted using this email address.',
        });
      }
    }

    // 2) Short-window backstop for callers that don't send a key (curl,
    //    automated integrations, old cached clients): the same form + the same
    //    organisation or lowercased email within the last 10 seconds is treated
    //    as a duplicate burst, matching the double-click / retry pattern seen
    //    in production. Legitimate repeat submissions minutes apart are
    //    unaffected. Anonymous submissions with no email AND no organisation
    //    can't be matched and are allowed through unchanged.
    if (!enhancedAnonymousCompletion && !hasCurrentSetProcessing && !hasMemberAffiliations && !idemKey && (canonicalSubmitterEmail || prefill_organization_id)) {
      try {
        const windowStart = new Date(Date.now() - 10 * 1000).toISOString();
        let windowQuery = supabase
          .from('form_submission')
          .select('id, created_member_id, created_organization_id, organization_id, submission_data, submission_email_state, created_date, communication_finalization_state, processing_notes')
          .eq('form_id', form_id)
          .eq('tenant_id', tenantData.id)
          .gte('created_date', windowStart)
          .order('created_date', { ascending: true })
          .limit(1);
        if (prefill_organization_id && canonicalSubmitterEmail) {
          windowQuery = windowQuery.or(
            `organization_id.eq.${prefill_organization_id},submitted_by_email.eq.${canonicalSubmitterEmail}`
          );
        } else if (prefill_organization_id) {
          windowQuery = windowQuery.eq('organization_id', prefill_organization_id);
        } else {
          windowQuery = windowQuery.eq('submitted_by_email', canonicalSubmitterEmail);
        }
        const { data: recent, error: windowErr } = await windowQuery;
        if (windowErr) {
          // Backstop only — never block a legitimate submission on a guard failure.
          console.warn('[Public Form Submission] Duplicate-window check failed (continuing):', windowErr.message);
        } else if (recent && recent.length > 0) {
          console.log('[Public Form Submission] Duplicate within 10s window — returning original submission', recent[0].id);
          return resumeDuplicateFinalization(recent[0]);
        }
      } catch (windowCheckErr) {
        console.warn('[Public Form Submission] Duplicate-window check threw (continuing):', windowCheckErr?.message);
      }
    }

    const hasEntityPipelines = hasPersistedFormEntityActions(form);
    // Survey rows are inserted through a hardened RPC with an explicit column
    // allowlist. Keep their existing null-claim path; this lifecycle guards
    // standard public/embed submissions, which are the paths with entity
    // pipelines and browser-backstop drift.
    const hasMemberPipelines = form.entity_pipelines?.members?.length > 0;
    // The raw payload remains the persisted answer. Rule evaluation above is
    // complete, so subscription snapshots may safely consume the row-effective
    // view and cannot retain a hidden same-row source.
    const sideEffectSubmissionData = effectiveRepeatableRowSubmissionData(
      relationshipForm,
      certificateInvitationSideEffectValues({
        invitation: certificateInvitation, anonymous: surveyIsAnonymous,
        surveyVersion, authoritativeData: authoritativeSurveyData,
        requestedData: submission_data,
      }),
      { hiddenFieldIds: hiddenRelationshipFieldIds },
    );
    await preflightPublicMemberSignup({
      db: supabase, form, values: sideEffectSubmissionData,
      verifiedMember: verifiedSessionMember,
      hiddenFieldIds: hiddenRelationshipFieldIds,
      createdMemberIds: signupCreatedRecords?.member,
    });
    const pipelineCommunicationSelections = collectMemberPipelineCommunicationSelections(
      form.entity_pipelines,
      sideEffectSubmissionData,
      { hiddenFieldIds: hiddenRelationshipFieldIds },
    );
    let initialCommunicationSnapshot = surveyIsAnonymous || certificateInvitation
      ? null
      : createFormCommunicationSnapshot({
          form,
          submissionData: sideEffectSubmissionData,
          mappedSelections: pipelineCommunicationSelections,
          fallbackEmail: canonicalSubmitterEmail || sessionMemberEmail || '',
        });
    initialCommunicationSnapshot = prepareInitialMemberCommunicationSnapshot(
      initialCommunicationSnapshot,
      hasMemberPipelines
    );
    let communicationSnapshot = initialCommunicationSnapshot;

    // Create the form submission - match FormView structure exactly
    // SECURITY: Include tenant_id for proper multi-tenant isolation
    // Persist the resolved submitter email (lowercased) on the row so
    // future duplicate-email checks (and the per-row admin views) have a
    // canonical column to read instead of re-deriving from submission_data.
    try {
      await resolveFormBundle(supabase, form, submission_data || {}, { checkStock: false });
    } catch (error) {
      if (error instanceof FormBundleError) return res.status(error.status).json({ error: error.message, code: error.code });
      throw error;
    }
    const submissionRecord = {
      ...(awardBinding ? {
        awards_binding_id: awardBinding.id,
        awards_applicant_member_id: surveyIsAnonymous ? null : sessionMemberId || null,
      } : {}),
      ...(dependencies[invoiceOrderAuthority] ? {
        payment_provider: 'invoice', payment_status: 'unpaid',
        payment_amount: dependencies[invoiceOrderAuthority].amount,
        payment_currency: dependencies[invoiceOrderAuthority].currency,
        payment_meta: { invoice_order: dependencies[invoiceOrderAuthority],
          verified_submitter_member_id: sessionMemberId || null,
          verified_admin_access: sessionHasAdminAccess === true },
      } : {}),
      form_id,
      form_name,
      // Prefer the email the form itself collected; fall back to the
      // authenticated member's email so logged-in applicants are attributable
      // even when the form has no email field.
      // Anonymous surveys must store NO member identity on the submission
      // (only the irreversible respondent hash when dedupe is enabled).
      submitted_by_email: surveyIsAnonymous ? null : (canonicalSubmitterEmail || sessionMemberEmail),
      // Persist the authenticated member's real name (null for genuinely
      // anonymous/public submissions, which keep falling back to the email /
      // "Anonymous submission" label in admin views).
      submitted_by_name: surveyIsAnonymous ? null : (certificateInvitation
        ? [certificateInvitation.booking.attendee_first_name, certificateInvitation.booking.attendee_last_name]
          .filter(Boolean).join(' ') || null
        : sessionMemberName),
      // Current-set reconciliation authorizes against the immutable,
      // server-resolved actor on this durable submission row. Never use a
      // member ID supplied in form values or metadata.
      ...((hasCurrentSetProcessing || hasMemberAffiliations) && sessionMemberId ? { created_member_id: sessionMemberId } : {}),
      // Anonymous surveys: redact identity-bearing answers (email/phone/name/
      // contact/signature fields) from the stored payload as well — the
      // dedupe key above was already derived before redaction.
      // IMPORTANT: redaction uses the IMMUTABLE published snapshot's fields
      // (same source as validation/scoring) — never the mutable live form
      // config, which an admin could edit after publishing.
      submission_data: snapshotFormNotListedLabels(
        isSurvey ? (surveyVersion?.fields || []) : (form.fields || []),
        surveyIsAnonymous
          ? redactIdentityAnswers(surveyVersion.fields || [], authoritativeSurveyData).data
          : authoritativeSurveyData,
      ),
      created_date: new Date().toISOString(),
      tenant_id: tenantData.id,
      ...(contract_instance_id && { contract_instance_id }),
      ...(prefill_organization_id && { organization_id: prefill_organization_id }),
      ...(legacyApplicationScope && { legacy_application_scope: legacyApplicationScope }),
      // For event-linked forms, associate the submission with the form's
      // chosen event so admins can review submissions per event.
      // Survey assignments (Task #3331) take precedence: the event comes
      // from the SERVER-resolved assignment, never a client-supplied id or
      // the form's single related_event_id link.
      ...submissionEventContext(form, surveyAssignment),
      // Task #1539: when the form was opened from a member-group vacancy
      // ("Express interest"), carry the vacancy association onto the row so the
      // group admin's submissions review modal can find it.
      ...(vacancy_id && { vacancy_id }),
      // Duplicate-submission guard: persist the key so retries/second tabs
      // hit the unique index instead of creating a second row.
      ...(idemKey && { idempotency_key: idemKey }),
      // Survey RPCs accept response data, not ordinary-form lifecycle state.
      ...(!isSurvey && {
        communication_finalization_state: initialCommunicationSnapshot,
      }),
      ...(usesSubmissionEmailLifecycle && {
        submission_email_state: {
          status: 'pending',
          trigger: 'server',
          queued_at: new Date().toISOString(),
          reason: 'Waiting for submission post-processing',
          request_context: emailRequestContext,
        },
      }),
      // The row is durable before processing begins. This explicit state
      // prevents readers from treating a submitted current-set edit as a
      // committed Department reconciliation until the processor updates it.
      // `pending` is intentionally ambiguous after a processor transport
      // failure: the reconciliation ledger/RPC is the commit authority and a
      // retry resolves it idempotently to committed or failed.
      ...(hasCurrentSetProcessing && {
        processing_notes: [{
          kind: 'department_current_set_state',
          status: 'pending',
          at: new Date().toISOString(),
        }],
      }),
      // Survey scoring (computed server-side against the published version)
      ...(isSurvey && {
        survey_version_id: surveyVersion.id,
        survey_score_weighted: surveyScoring.overallWeighted,
        survey_score_unweighted: surveyScoring.overallUnweighted,
        is_anonymous: surveyIsAnonymous,
        ...(surveyRespondentKey && { survey_respondent_key: surveyRespondentKey })
      })
    };

    // Anonymous surveys: final belt-and-braces anonymity pass — nulls member
    // identity AND network metadata (ip_address, user_agent) so no
    // construction path above can reintroduce respondent-identifying columns.
    const finalSubmissionRecord = surveyIsAnonymous
      ? anonymizeSubmissionRecord(submissionRecord)
      : submissionRecord;

    if (enhancedAnonymousCompletion) {
      // The completion transaction accepts only answer-side attributes.
      // Neither retry keys nor participant identifiers are written on answers.
      const allowed = [
        'tenant_id', 'form_id', 'form_name', 'survey_version_id', 'survey_assignment_id',
        'event_id', 'complex_event_id', 'submission_data', 'survey_score_weighted',
        'survey_score_unweighted', 'is_anonymous', 'status', 'source',
      ];
      const anonymousRecord = Object.fromEntries(allowed
        .filter(key => finalSubmissionRecord[key] !== undefined)
        .map(key => [key, finalSubmissionRecord[key]]));
      anonymousRecord.submission_data = authoritativeSurveyData;
      anonymousRecord.form_name = form.name;
      anonymousRecord.source = 'anonymous_survey';
      try {
        const outcome = await acceptAnonymousSurveyCompletion({
          db: supabase, tenantId: tenantData.id, formId: form.id,
          versionId: surveyVersion.id, assignmentId: surveyAssignment?.id || null,
          memberId: certificateInvitation ? null : sessionMemberId,
          sessionBookingId: sessionFeedbackContext?.booking.id || null,
          invitationToken: certificateInvitation ? certificate_survey_grant : null,
          idempotencyKey: idemKey, submission: anonymousRecord,
          answers: surveyScoring.answers.map(answer => ({ ...answer,
            tenant_id: tenantData.id, form_id: form.id, survey_version_id: surveyVersion.id })),
        });
        if (outcome?.accepted !== true) throw new Error('Survey acceptance was not confirmed');
        // Never expose a response ID that a caller could attach to a member.
        return res.status(200).json({ success: true, accepted: true,
          completion_recorded: !!(sessionMemberId || certificateInvitation),
          replayed: outcome.replayed === true });
      } catch (error) {
        if (sessionFeedbackContext && ['PT409', '23514'].includes(error.code)) {
          return res.status(409).json({ error: 'Session feedback eligibility changed. Refresh the survey before submitting.',
            code: 'SESSION_SURVEY_STATE_CHANGED' });
        }
        if (error.code === '23505') {
          return res.status(409).json({ error: 'This survey has already been completed.', code: 'DUPLICATE_SURVEY_RESPONSE' });
        }
        if (error.code === 'SURVEY_RETRY_KEY_REQUIRED') {
          return res.status(400).json({ error: error.message, code: error.code });
        }
        // Do not log answer payloads, request credentials, or participant IDs.
        console.error('[Anonymous survey] Acceptance failed', { code: error.code || 'unknown' });
        return res.status(500).json({ error: 'Failed to save survey response. Please try again.', code: 'SURVEY_SUBMISSION_FAILED' });
      }
    }

    // Surveys write the submission row and normalised answer rows in ONE DB
    // transaction (RPC) — the answers ARE the survey result, so no
    // half-state is ever observable. Standard forms keep the plain insert.
    let submission = null;
    let insertError = null;
    if (isSurvey) {
      const answersPayload = surveyScoring.answers.map((answer) => ({
        ...answer,
        tenant_id: tenantData.id,
        form_id: form.id,
        survey_version_id: surveyVersion.id
      }));
      const { data: rpcRows, error: rpcError } = await supabase
        .rpc(sessionFeedbackContext ? 'create_session_survey_submission'
          : certificateInvitation ? 'create_certificate_survey_submission' : 'create_survey_submission', {
          p_submission: finalSubmissionRecord,
          p_answers: answersPayload,
          ...(certificateInvitation && { p_token_hash: certificateSurveyTokenHash(certificate_survey_grant) }),
          ...(sessionFeedbackContext && { p_booking: sessionFeedbackContext.booking.id }),
        });
      submission = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
      insertError = rpcError;
    } else {
      const insertResult = await supabase
        .from('form_submission')
        .insert(finalSubmissionRecord)
        .select()
        .single();
      submission = insertResult.data;
      insertError = insertResult.error;
    }

    // Race safety: two truly concurrent requests with the same idempotency
    // key both pass the pre-check above; the unique partial index on
    // (form_id, idempotency_key) rejects the loser with 23505. Return the
    // winner's row as the original success payload.
    // Race safety for survey respondent dedupe: the unique partial index on
    // (form_id, survey_respondent_key) rejects the concurrent loser — return
    // the same 409 the pre-insert check would have produced.
    if (isSurvey && insertError) {
      console.error('[Public Form Submission] Survey RPC failed:', {
        ...surveySubmissionDiagnostic(insertError),
        rpc: certificateInvitation ? 'create_certificate_survey_submission' : 'create_survey_submission',
        tenantId: tenantData.id, formId: form.id,
        assignmentId: surveyAssignment?.id || null,
      });
    }
    if (sessionFeedbackContext && insertError && ['PT409', '23514'].includes(insertError.code)) {
      return res.status(409).json({ error: 'Session feedback eligibility changed. Refresh the survey before submitting.',
        code: 'SESSION_SURVEY_STATE_CHANGED' });
    }
    if (certificateInvitation && isSurveyInvitationConflict(insertError)) {
      return res.status(409).json({ error: 'This invitation is no longer available or has already been answered' });
    }
    if (certificateInvitation && insertError) {
      return res.status(500).json({ error: 'Failed to save survey response. Please try again.', code: 'SURVEY_SUBMISSION_FAILED' });
    }
    if (insertError && insertError.code === '23505'
        && surveyRespondentKey
        && /respondent/i.test(`${insertError.message || ''}${insertError.details || ''}`)) {
      return res.status(409).json({
        error: 'A response has already been recorded for this respondent',
        code: 'DUPLICATE_SURVEY_RESPONSE'
      });
    }

    if (insertError && insertError.code === '23505' && idemKey) {
      console.log('[Public Form Submission] Concurrent duplicate (unique violation) — fetching original row');
      const { data: winner, error: winnerErr } = await supabase
        .from('form_submission')
        .select('id, created_member_id, created_organization_id, organization_id, submission_data, submission_email_state, communication_finalization_state, processing_notes, is_anonymous, survey_version_id')
        .eq('form_id', form_id)
        .eq('tenant_id', tenantData.id)
        .eq('idempotency_key', idemKey)
        .maybeSingle();
      if (winner) {
        let winnerSurveyVersion = null;
        let winnerAnonymousSurvey = false;
        if (isSurvey) {
          if (!winner.survey_version_id) {
            return res.status(409).json({
              error: 'The saved survey snapshot is unavailable for this retry.',
              code: 'IDEMPOTENCY_SNAPSHOT_MISSING',
            });
          }
          winnerSurveyVersion = await loadSurveySubmissionSnapshot(supabase, {
            formId: form.id,
            tenantId: tenantData.id,
            submission: winner,
          });
          winnerAnonymousSurvey = winner.is_anonymous === true
            || (winnerSurveyVersion?.survey_settings?.response_identity || 'identified') !== 'identified';
        }
        if (!sameIdempotencyAnswers(
          winner.submission_data,
          submission_data || {},
          {
            anonymousSurvey: winnerAnonymousSurvey,
            surveyFields: winnerSurveyVersion?.fields || [],
          },
        )) {
          return res.status(409).json({
            error: 'This idempotency key was already used for different answers.',
            code: 'IDEMPOTENCY_KEY_REUSED',
          });
        }
        await verifySavedAwardContext(supabase, {
          tenantId: tenantData.id, submissionId: winner.id, binding: awardBinding,
        });
        return resumeDuplicateFinalization(winner);
      }
      console.error('[Public Form Submission] Unique violation but original row not found:', winnerErr);
      return res.status(500).json({ error: 'Failed to save submission' });
    }

    if (insertError) {
      if (!isSurvey) console.error('[Public Form Submission] Insert error:', insertError);
      const invoiceFailure = invoiceOrderInsertFailure(insertError);
      if (invoiceFailure) return res.status(invoiceFailure.status).json(invoiceFailure.body);
      if (form.fields?.some(field => field.type === 'sales_cart') && ['P0001', '40001', 'PT409'].includes(insertError.code)) {
        return res.status(409).json({ error: 'Cart stock or pricing changed. Refresh the cart and try again.', code: 'CART_UNAVAILABLE' });
      }
      if (insertError.code === 'P0001' && /Bundle is sold out/.test(insertError.message || '')) {
        return res.status(409).json({ error: insertError.message, code: 'BUNDLE_UNAVAILABLE' });
      }
      return res.status(500).json({ error: 'Failed to save submission' });
    }

    if (applicantGrant) await bindApplicantContinuation({
      db: supabase, form, grant: applicantGrant, submissionId: submission.id,
    });
    if (hasMemberAffiliations) {
      try {
        memberAffiliationResult = await (dependencies.completeMemberAffiliations || completeMemberAffiliations)({
          db: supabase, form, tenantId: tenantData.id, memberId: sessionMemberId, submission,
        });
        prefill_organization_id = memberAffiliationResult.organizationId;
      } catch (error) {
        return res.status(503).json({ error: error.message, code: 'AFFILIATION_PROCESSING_PENDING',
          submission_id: submission.id, retryable: true });
      }
    }
    console.log('[Public Form Submission] Submission created successfully:', submission.id);
    let emailPostProcessingCheckpointed = false;
    const ensureEmailPostProcessingCheckpoint = async () => {
      if (!usesSubmissionEmailLifecycle || emailPostProcessingCheckpointed) {
        return { completed: true };
      }
      const result = await markSubmissionEmailPostProcessingComplete(
        supabase,
        submission.id,
        emailRequestContext,
      );
      if (result.completed) {
        emailPostProcessingCheckpointed = true;
        return result;
      }
      await recordSubmissionEmailInvocationFailure({
        supabase,
        submissionId: submission.id,
        trigger: 'server',
        reason: `Submission post-processing checkpoint failed: ${result.reason || 'unknown error'}`,
        diagnostics: emailRequestContext,
      });
      return result;
    };

    // Link submission back to article_brief if brief_id context parameter is present.
    // The submitted form may be either the case-study Permission form
    // (case_study_form_id -> case_study_submission_id) or the brief-level
    // Copyright Assignment form (copyright_form_id -> copyright_submission_id).
    // Anonymous surveys never link to article briefs — the brief inbox item
    // is built from unredacted submitted values (email/name/files).
    if (brief_id && !surveyIsAnonymous) {
      try {
        console.log('[Public Form Submission] Linking submission to article_brief:', brief_id);
        const { data: matchingBrief, error: briefLookupError } = await supabase
          .from('article_brief')
          .select('id, case_study_form_id, case_study_form_sent_at, case_study_submission_id, copyright_form_id, copyright_form_sent_at, copyright_submission_id')
          .eq('id', brief_id)
          .eq('tenant_id', tenantData.id)
          .maybeSingle();

        if (briefLookupError) {
          console.error('[Public Form Submission] Failed to look up brief for linking:', briefLookupError);
        } else if (!matchingBrief) {
          console.warn('[Public Form Submission] No matching brief found for linking (brief_id:', brief_id, ')');
        } else {
          // Slot matching is intentionally robust to in-flight form swaps: an
          // editor can change copyright_form_id (or case_study_form_id) on the
          // brief between hitting "Send" and the writer actually submitting,
          // which would otherwise orphan the submission against the *previous*
          // form. The simplest safe heuristic for each slot is to claim the
          // submission when ANY of:
          //   1. the slot's current form_id is null,
          //   2. the slot's current form_id equals the submitted form_id, OR
          //   3. the slot currently has no *_submission_id and *_form_sent_at
          //      is set (a send is outstanding for that slot, so this is the
          //      submission the editor was waiting on — even if they have
          //      since changed which form is selected).
          // Copyright is checked before case-study in the fallback because it
          // is the brief-level slot most likely to have been re-sent.
          const copyrightSlotClaim =
            matchingBrief.copyright_form_id === null ||
            matchingBrief.copyright_form_id === form_id ||
            (
              !matchingBrief.copyright_submission_id &&
              !!matchingBrief.copyright_form_sent_at
            );
          const caseStudySlotClaim =
            matchingBrief.case_study_form_id === null ||
            matchingBrief.case_study_form_id === form_id ||
            (
              !matchingBrief.case_study_submission_id &&
              !!matchingBrief.case_study_form_sent_at
            );

          // Direct form_id matches still take precedence (and case-study wins
          // a direct copyright match because the case-study slot is more
          // specific when the form_id is configured there).
          let updateField = null;
          if (matchingBrief.case_study_form_id === form_id) {
            updateField = 'case_study_submission_id';
          } else if (matchingBrief.copyright_form_id === form_id) {
            updateField = 'copyright_submission_id';
          } else if (copyrightSlotClaim) {
            updateField = 'copyright_submission_id';
          } else if (caseStudySlotClaim) {
            updateField = 'case_study_submission_id';
          }

          if (!updateField) {
            console.warn('[Public Form Submission] Submitted form does not match any brief form slot (brief_id:', brief_id, 'form_id:', form_id, ')');
          } else {
            const { error: briefUpdateError } = await supabase
              .from('article_brief')
              .update({ [updateField]: submission.id })
              .eq('id', brief_id)
              .eq('tenant_id', tenantData.id);

            if (briefUpdateError) {
              console.error('[Public Form Submission] Failed to link submission to brief:', briefUpdateError);
            } else {
              console.log('[Public Form Submission] Successfully linked submission to brief field', updateField, 'for brief:', brief_id);

              // Emit a Brief Management inbox item (permission/copyright). Files
              // attached to the submission ride along on metadata.files (not a
              // separate files_uploaded item) so one event = one inbox row.
              // Non-blocking: failures must not break the public submission.
              try {
                const eventType = updateField === 'copyright_submission_id'
                  ? 'copyright_submitted'
                  : 'permission_submitted';

                const fields = form.fields || [];
                let submitterEmailForInbox = null;
                let submitterFirstNameForInbox = null;
                let submitterLastNameForInbox = null;
                const uploadedFiles = [];

                for (const field of fields) {
                  const value = submission_data?.[field.id];
                  if (value === undefined || value === null || value === '') continue;

                  if (field.type === 'email' || field.id?.toLowerCase().includes('email')) {
                    if (!submitterEmailForInbox && typeof value === 'string') {
                      submitterEmailForInbox = value;
                    }
                  }
                  if (field.type === 'text') {
                    const idLower = (field.id || '').toLowerCase();
                    const labelLower = (field.label || '').toLowerCase();
                    if (idLower.includes('first_name') || labelLower.includes('first name')) {
                      if (!submitterFirstNameForInbox) submitterFirstNameForInbox = value;
                    }
                    if (idLower.includes('last_name') || labelLower.includes('last name')) {
                      if (!submitterLastNameForInbox) submitterLastNameForInbox = value;
                    }
                  }
                  if (field.type === 'file') {
                    try {
                      const parsed = typeof value === 'string' ? JSON.parse(value) : value;
                      // Form file fields can be a single {file_url, file_name}
                      // object or an array of them (multi-file uploads).
                      const entries = Array.isArray(parsed) ? parsed : [parsed];
                      for (const entry of entries) {
                        if (entry && entry.file_url) {
                          uploadedFiles.push({
                            file_name: entry.file_name || null,
                            file_url: entry.file_url,
                            field_label: field.label || null,
                          });
                        }
                      }
                    } catch (parseErr) {
                      // Non-JSON file value; ignore
                    }
                  }
                }

                const submitterName = [submitterFirstNameForInbox, submitterLastNameForInbox]
                  .filter(Boolean)
                  .join(' ')
                  .trim() || null;

                const inboxMetadata = {
                  submission_id: submission.id,
                  form_id,
                  form_title: form.name || null,
                  submitter_email: submitterEmailForInbox,
                  submitter_name: submitterName,
                  file_count: uploadedFiles.length,
                };
                if (uploadedFiles.length > 0) {
                  inboxMetadata.files = uploadedFiles.slice(0, 10);
                }

                const { error: inboxInsertError } = await supabase
                  .from('article_brief_inbox_item')
                  .insert({
                    tenant_id: tenantData.id,
                    article_brief_id: brief_id,
                    event_type: eventType,
                    metadata: inboxMetadata,
                  });

                if (inboxInsertError) {
                  if (inboxInsertError.code === '42P01' || /does not exist/i.test(inboxInsertError.message || '')) {
                    console.warn('[Public Form Submission] article_brief_inbox_item table missing; skipping inbox creation');
                  } else {
                    console.error('[Public Form Submission] Failed to create inbox item:', inboxInsertError);
                  }
                } else {
                  console.log('[Public Form Submission] Created inbox item for brief', brief_id, 'event:', eventType);
                }
              } catch (inboxError) {
                console.error('[Public Form Submission] Error creating inbox item:', inboxError);
              }
            }
          }
        }
      } catch (briefLinkError) {
        console.error('[Public Form Submission] Error linking submission to brief:', briefLinkError);
      }
    }

    // Process entity pipelines if configured (members/organisations creation)
    let pipelineCreatedMemberId = null;
    let pipelineCreatedOrgId = null;
    let pipelineProcessingResult = null;
    // Anonymous surveys never run identity-creating pipelines.
    if ((hasEntityPipelines || hasCurrentSetProcessing) && !surveyIsAnonymous) {
      try {
        // Resolve only when processing is needed. Never follow request Host
        // headers because this call carries an internal authentication proof.
        const internalApiBaseUrl = dependencies.internalApiBaseUrl || getInternalApiBaseUrl(null);
        if (!internalApiBaseUrl) {
          if (!applicantGrant) await supabase.from('form_submission').delete().eq('id', submission.id);
          return res.status(503).json({
            error: 'Form processing service is temporarily unavailable',
            code: 'PROCESSING_ORIGIN_UNAVAILABLE',
          });
        }
        console.log('[Public Form Submission] Processing entity pipelines for tenant:', tenantData.id);
        const pipelineResponse = await (dependencies.fetchImpl || fetch)(`${internalApiBaseUrl}/api/forms/process-application`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...buildFormProcessingHeaders({
              tenantId: tenantData.id,
              formId: form.id,
              submissionId: submission.id,
              verifiedSubmitterMemberId: sessionMemberId,
              verifiedAdminAccess: sessionHasAdminAccess,
            }),
            // Current-set reconciliation rechecks the persisted form audience
            // under the respondent's live session at commit time.
            ...(req.headers?.cookie ? { cookie: req.headers.cookie } : {}),
            ...(req.headers?.authorization ? { authorization: req.headers.authorization } : {}),
          },
          body: JSON.stringify(buildPublicFormProcessingPayload({
            form,
            submission,
            tenantId: tenantData.id,
            prefillOrganizationId: prefill_organization_id,
            roleId: clientRoleId,
            verifiedSubmitterMemberId: sessionMemberId,
            verifiedAdminAccess: sessionHasAdminAccess,
          }))
        });
        
        // Safely parse response - handle empty bodies and non-JSON responses
        const contentType = pipelineResponse.headers.get('content-type') || '';
        const hasJsonBody = contentType.includes('application/json');
        
        if (!pipelineResponse.ok) {
          // Generic pipeline failures retain their historical rollback
          // behaviour. Current-set submissions are a durable idempotent
          // operation, however: retain the row so a retry can safely re-run
          // its submission-id-bound reconciliation rather than losing audit
          // context or accidentally treating a later edit as the same save.
          if (!hasCurrentSetProcessing && !hasMemberAffiliations && !applicantGrant && !form.fields?.some(f => ['sales_bundle', 'sales_cart'].includes(f.type))) {
            console.log('[Public Form Submission] Rolling back submission due to pipeline failure:', submission.id);
            await supabase.from('form_submission').delete().eq('id', submission.id);
          }
          
          if (hasJsonBody) {
            try {
              const errorData = await pipelineResponse.json();
              console.error('[Public Form Submission] Entity pipeline processing failed:', errorData);
              
              // Return uniqueness conflict errors with user-friendly message
              if (pipelineResponse.status === 409 && errorData.code === 'UNIQUENESS_CONFLICT') {
                const conflictMessages = (errorData.conflicts || [])
                  .map(c => c.message || `${c.field_label}: Duplicate value`)
                  .join('. ');
                return res.status(409).json({
                  error: conflictMessages || 'A record with this information already exists',
                  conflicts: errorData.conflicts || [],
                  code: 'UNIQUENESS_CONFLICT'
                });
              }
              
              // Return all other pipeline errors to the frontend (don't swallow them)
              return res.status(pipelineResponse.status).json({
                error: errorData.error || errorData.message || 'Failed to process application',
                code: errorData.code || 'PIPELINE_ERROR'
              });
            } catch (parseErr) {
              console.error('[Public Form Submission] Entity pipeline failed with status:', pipelineResponse.status);
              return res.status(pipelineResponse.status).json({
                error: 'Failed to process application',
                code: 'PIPELINE_ERROR'
              });
            }
          } else {
            console.error('[Public Form Submission] Entity pipeline failed with status:', pipelineResponse.status);
            return res.status(pipelineResponse.status).json({
              error: 'Failed to process application',
              code: 'PIPELINE_ERROR'
            });
          }
        } else {
          if (hasJsonBody) {
            try {
              const result = await pipelineResponse.json();
              pipelineProcessingResult = result;
              console.log('[Public Form Submission] Entity pipeline processed:', result);
              if (hasCurrentSetProcessing && !hasCurrentSetCommit(result)) {
                return res.status(503).json({
                  success: false,
                  id: submission.id,
                  error: 'Current Department data is still being completed. Please retry.',
                  code: 'CURRENT_SET_PROCESSING_PENDING',
                  retryable: true,
                });
              }
              if (result.structured_actions?.success === false) {
                // Keep the submission and structured-action ledger intact:
                // completed parent actions must be reusable by an administrator
                // retry. Do not present a partially processed submission as a
                // successful public submission, and do not delete the durable
                // state as the generic non-2xx pipeline branch does.
                return res.status(422).json({
                  success: false,
                  id: submission.id,
                  error: 'Your form was saved, but its configured record actions did not all complete. An administrator can safely retry processing.',
                  code: 'STRUCTURED_ACTION_PROCESSING_INCOMPLETE',
                  processing_retryable: true,
                });
              }
              
              // If the pipeline resolved an organization (created or existing) and we don't already have an org ID,
              // update the submission record with the organization_id
              const resolvedOrgId = result.organization_id || result.created_organization_id;
              const resolvedMemberId = result.created_member_id || result.member_id;
              pipelineCreatedMemberId = resolvedMemberId || null;
              pipelineCreatedOrgId = resolvedOrgId || null;
              const submissionUpdates = {};
              if (resolvedOrgId && !submissionRecord.organization_id) {
                submissionUpdates.organization_id = resolvedOrgId;
              }
              communicationSnapshot = createFormCommunicationSnapshot({
                form,
                submissionData: sideEffectSubmissionData,
                mappedSelections: pipelineCommunicationSelections,
                resolvedMemberId: pipelineCreatedMemberId,
                fallbackEmail: canonicalSubmitterEmail || sessionMemberEmail || '',
              });
              if (Object.keys(submissionUpdates).length > 0) {
                console.log('[Public Form Submission] Updating submission with:', JSON.stringify(submissionUpdates));
                const { error: updateError } = await supabase
                  .from('form_submission')
                  .update(submissionUpdates)
                  .eq('id', submission.id);
                
                if (updateError) {
                  console.error('[Public Form Submission] Failed to update submission:', updateError);
                } else {
                  console.log('[Public Form Submission] Submission updated successfully');
                }
              }
              if (hasMemberPipelines && resolvedMemberId) {
                try {
                  const checkpointResult = await ensureEmailPostProcessingCheckpoint();
                  if (!checkpointResult.completed) {
                    return res.status(503).json({
                      error: 'Your form was saved, but record processing could not be completed. An administrator can safely retry the email.',
                      code: 'SUBMISSION_EMAIL_FAILED',
                      submission_id: submission.id,
                      retryable: false,
                    });
                  }
                  communicationSnapshot = await promoteCommunicationSnapshot(
                    supabase,
                    {
                      id: submission.id,
                      created_member_id: resolvedMemberId || null,
                      communication_finalization_state: initialCommunicationSnapshot,
                    },
                    communicationSnapshot
                  );
                } catch (promotionError) {
                  console.error('[Public Form Submission] Failed to promote final communication snapshot:', {
                    submission_id: submission.id,
                    diagnostic: safeSubscriptionDiagnostic(promotionError),
                  });
                  return res.status(503).json({
                    error: 'Your form was saved, but communication preferences could not be prepared. Please retry.',
                    code: 'COMMUNICATION_FINALIZATION_PENDING',
                    submission_id: submission.id,
                    retryable: true,
                  });
                }
              }
            } catch (parseErr) {
              console.log('[Public Form Submission] Entity pipeline completed (no JSON body)');
            }
          } else {
            console.log('[Public Form Submission] Entity pipeline completed successfully');
          }
        }
      } catch (err) {
        // A current-set request can have committed after transport failure.
        // Keep its durable idempotency row for an explicit replay rather than
        // deleting the only safe retry handle.
        console.error('[Public Form Submission] Entity pipeline error:', err);
        if (!hasCurrentSetProcessing && !hasMemberAffiliations && !applicantGrant && !form.fields?.some(f => ['sales_bundle', 'sales_cart'].includes(f.type))) {
          console.log('[Public Form Submission] Rolling back submission due to pipeline error:', submission.id);
          try {
            await supabase.from('form_submission').delete().eq('id', submission.id);
          } catch (deleteErr) {
            console.error('[Public Form Submission] Failed to rollback submission:', deleteErr);
          }
        }
        return res.status(502).json({
          error: 'Failed to process application. Please try again.',
          code: 'PIPELINE_NETWORK_ERROR'
        });
      }
    }

    if (usesSubmissionEmailLifecycle) {
      const checkpointResult = await ensureEmailPostProcessingCheckpoint();
      if (!checkpointResult.completed) {
        console.error('[Public Form Submission] Submission checkpoint failed:', checkpointResult.reason);
        return res.status(503).json({
          error: 'Your form was saved, but record processing could not be completed. An administrator can safely retry the email.',
          code: 'SUBMISSION_EMAIL_FAILED',
          submission_id: submission.id,
          retryable: false,
        });
      }
    }

    // Identity must be resolved before subscriber type is chosen. In
    // particular, a member created by the pipeline above must never first be
    // persisted as an external subscriber.
    if (!surveyIsAnonymous) {
      try {
        await finalizeFormCommunicationSnapshot({
          database: supabase,
          tenantId: tenantData.id,
          submissionId: submission.id,
          formId: form.id,
          snapshot: communicationSnapshot,
        });
      } catch (subscriptionError) {
        console.error('[Public Form Submission] Communication finalization incomplete:', {
          submission_id: submission.id,
          diagnostic: safeSubscriptionDiagnostic(subscriptionError),
          state_diagnostic: subscriptionError.finalizationStateError || null,
        });
        return res.status(503).json({
          error: 'Your form was saved, but communication preferences could not be completed. Please retry.',
          code: 'COMMUNICATION_FINALIZATION_PENDING',
          submission_id: submission.id,
          retryable: true,
        });
      }
    }

    // Generate PDF for contract signatures and add history log
    // Anonymous surveys are incompatible with contract signing (a signature
    // IS identity) — never run the contract branch for them.
    if (contract_instance_id && !surveyIsAnonymous) {
      const hasSignatureData = Object.values(submission_data || {}).some(v => 
        v && typeof v === 'object' && (v.type === 'signature' || (v.data && v.signed_at))
      );
      
      if (hasSignatureData) {
        try {
          console.log('[Public Form Submission] Generating PDF for contract signature:', submission.id);
          const INTERNAL_API_SECRET = process.env.INTERNAL_API_SECRET;
          if (!INTERNAL_API_SECRET) {
            console.error('[Public Form Submission] INTERNAL_API_SECRET not configured, skipping PDF generation');
          } else {
            const internalApiBaseUrl = dependencies.internalApiBaseUrl || getInternalApiBaseUrl(null);
            if (!internalApiBaseUrl) {
              throw new Error('Internal API base URL is unavailable');
            }
            const pdfResponse = await (dependencies.fetchImpl || fetch)(`${internalApiBaseUrl}/api/contracts/generate-pdf`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                submissionId: submission.id,
                internalToken: INTERNAL_API_SECRET
              })
            });
          
            if (pdfResponse.ok) {
              const pdfResult = await pdfResponse.json();
              console.log('[Public Form Submission] PDF generated:', pdfResult);
            } else {
              const pdfError = await pdfResponse.json().catch(() => ({}));
              console.error('[Public Form Submission] PDF generation failed:', pdfError);
            }
          }
          
          // Update contract_instance signer status and overall status
          try {
            // Try multiple sources for signer email
            let signerEmail = (submission_data?.signer_email || submission_data?.email || '').toLowerCase();
            
            // If no direct email field, try to extract from signature field metadata
            if (!signerEmail) {
              for (const [key, value] of Object.entries(submission_data || {})) {
                if (value && typeof value === 'object' && (value.type === 'signature' || value.signed_at)) {
                  if (value.signer_email) {
                    signerEmail = value.signer_email.toLowerCase();
                    break;
                  }
                }
              }
            }
            
            // SECURITY: Fetch contract instance with tenant_id filter to prevent cross-tenant access
            const { data: contractInstance, error: ciError } = await supabase
              .from('contract_instance')
              .select('id, form_submission_id, form_id, signers, status, tenant_id')
              .eq('id', contract_instance_id)
              .eq('tenant_id', tenantData.id)
              .single();
            
            if (ciError) {
              console.error('[Public Form Submission] Failed to fetch contract instance:', ciError);
            } else if (contractInstance) {
              const signers = contractInstance.signers || [];
              let signerFound = false;
              
              // Mark the signer who just signed as signed=true
              const updatedSigners = signers.map(signer => {
                if ((signer.email || '').toLowerCase() === signerEmail && !signer.signed) {
                  signerFound = true;
                  return {
                    ...signer,
                    signed: true,
                    signed_at: new Date().toISOString(),
                    signature_submission_id: submission.id
                  };
                }
                return signer;
              });
              
              // If we couldn't match by email but there's only one unsigned signer, mark them
              if (!signerFound && signers.length === 1 && !signers[0].signed) {
                signerFound = true;
                updatedSigners[0] = {
                  ...updatedSigners[0],
                  signed: true,
                  signed_at: new Date().toISOString(),
                  signature_submission_id: submission.id
                };
                console.log(`[Public Form Submission] Single signer contract - marking as signed`);
              }
              
              if (signerFound) {
                // Check if all signers have now signed
                const allSigned = updatedSigners.length > 0 && updatedSigners.every(s => s.signed === true);
                const signedCount = updatedSigners.filter(s => s.signed === true).length;
                
                // Determine new status: 'signed' when all complete, 'received' for partial progress
                let newStatus = contractInstance.status;
                if (allSigned) {
                  newStatus = 'signed';
                } else if (signedCount > 0) {
                  newStatus = 'received';
                }
                
                // SECURITY: Update with tenant_id filter to prevent cross-tenant mutation
                const { error: updateError } = await supabase
                  .from('contract_instance')
                  .update({
                    signers: updatedSigners,
                    status: newStatus,
                    updated_at: new Date().toISOString(),
                    ...(allSigned && { completed_at: new Date().toISOString() })
                  })
                  .eq('id', contract_instance_id)
                  .eq('tenant_id', tenantData.id);
                
                if (updateError) {
                  console.error('[Public Form Submission] Failed to update contract instance:', updateError);
                } else {
                  console.log(`[Public Form Submission] Updated contract instance ${contract_instance_id}: signer marked as signed (${signedCount}/${updatedSigners.length}), status: ${newStatus}`);
                }
              } else {
                console.log(`[Public Form Submission] Signer ${signerEmail || 'unknown'} not found in contract instance signers list or already signed`);
              }
            }
          } catch (contractUpdateError) {
            console.error('[Public Form Submission] Error updating contract instance:', contractUpdateError);
          }
          
          // Add history log entry to related DD submission for contract signature
          try {
            const { data: contractInstance } = await supabase
              .from('contract_instance')
              .select('id, form_submission_id, form_id')
              .eq('id', contract_instance_id)
              .single();
            
            if (contractInstance?.form_submission_id) {
              const { data: ddSubmission } = await supabase
                .from('form_submission_due_diligence')
                .select('id, history_log')
                .eq('form_submission_id', contractInstance.form_submission_id)
                .eq('tenant_id', tenantData.id)
                .single();
              
              if (ddSubmission) {
                const { data: contractForm } = await supabase
                  .from('form')
                  .select('name')
                  .eq('id', contractInstance.form_id)
                  .single();
                
                const signerEmail = submission_data?.signer_email || submission_data?.email || 'Unknown';
                
                const historyLog = ddSubmission.history_log || [];
                historyLog.push({
                  timestamp: new Date().toISOString(),
                  event_type: 'contract_signed',
                  user_email: signerEmail,
                  details: {
                    contract_name: contractForm?.name || 'Contract',
                    signer: signerEmail
                  }
                });
                
                await supabase
                  .from('form_submission_due_diligence')
                  .update({ history_log: historyLog })
                  .eq('id', ddSubmission.id);
                
                console.log('[Public Form Submission] Added contract_signed history log to DD submission');
              }
            }
          } catch (historyError) {
            console.error('[Public Form Submission] Failed to add history log:', historyError);
          }
        } catch (pdfErr) {
          console.error('[Public Form Submission] PDF generation error:', pdfErr);
        }
      }
    }

    // Shared, tenant-bound DD lifecycle. The helper atomically creates the
    // record and persists completed action checkpoints. Anonymous surveys are
    // excluded here and rechecked from persisted data by the database claim.
    if (form.due_diligence_required && !surveyIsAnonymous) {
      const ddInitialization = await initializeDueDiligence({
        db: supabase,
        submissionId: submission.id,
        tenantId: tenantData.id,
      });
      if (!ddInitialization.ok) {
        console.error('[Public Form Submission] Due diligence initialization failed:', ddInitialization.error || ddInitialization.code);
      }
    }

    // Task #3190: send configured submission emails SERVER-SIDE so they fire
    // reliably on every submission path (redirects, embeds, ad-blockers, JS
    // errors can no longer lose them). The shared sender atomically claims
    // form_submission.submission_email_state, so the retained legacy client
    // call to /api/forms/send-submission-email becomes a no-op afterwards
    // (exactly-once). Failures are recorded durably on the row and NEVER
    // return a retryable response if no durable outcome can be recorded.
    // Anonymous surveys send NO configured submission emails at all: the
    // email sender resolves recipients/content from live form config and
    // raw values (field mappings), which could disclose respondent-provided
    // identity. Skipping entirely is the only safe behaviour.
    const readyResult = !usesSubmissionEmailLifecycle
      ? { ready: true }
      : await markSubmissionEmailReady(
          supabase,
          submission.id,
          emailRequestContext,
        );
    if (!readyResult.ready) {
      console.error('[Public Form Submission] Submission email ready-state failed:', readyResult.reason);
      return res.status(503).json({
        error: 'Your form was saved, but email processing could not be completed. Please retry.',
        code: 'SUBMISSION_EMAIL_PENDING',
        submission_id: submission.id,
        retryable: true,
      });
    }

    const emailResult = certificateInvitation ? { durable: true } : await processSubmissionEmails({
      row: {
        ...submission,
        submission_data: submission.submission_data || finalSubmissionRecord.submission_data,
      },
      trigger: 'server',
      createdMemberId: pipelineCreatedMemberId,
      createdOrganizationId: pipelineCreatedOrgId,
    });
    if (emailResult?.durable === false) {
      return res.status(503).json({
        error: 'Your form was saved, but email processing is still being completed. Please retry.',
        code: 'SUBMISSION_EMAIL_PENDING',
        submission_id: submission.id,
        retryable: true,
      });
    }

    // Task #944: If the form allows it AND the submitter ticked the box on
    // the public form, email them a Word (DOCX) copy of their submission.
    // Wrapped in try/catch so any failure here NEVER blocks the submission
    // success response (the user has already submitted successfully).
    if (
      form.allow_submitter_email_copy &&
      !surveyIsAnonymous &&
      submitterCopyRequested === true &&
      typeof submitterCopyEmail === 'string' &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(submitterCopyEmail.trim())
    ) {
      try {
        const protocol = req.headers['x-forwarded-proto'] || 'https';
        const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || '';
        const origin = hostHeader ? `${protocol}://${hostHeader}` : (process.env.VITE_APP_URL || '');
        console.log('[Public Form Submission] Sending submitter Word copy to:', submitterCopyEmail.trim());
        const copyResult = await (dependencies.sendSubmitterCopyEmail || sendSubmitterCopyEmail)({
          form: relationshipForm,
          submission,
          visibilityOptions: submissionVisibilityOptions,
          recipientEmail: submitterCopyEmail.trim(),
          origin,
        });
        if (copyResult?.success) {
          console.log('[Public Form Submission] Submitter copy email sent:', copyResult.messageId || '(no messageId)');
        } else {
          console.warn('[Public Form Submission] Submitter copy email failed (non-fatal):', copyResult?.error);
        }
      } catch (copyErr) {
        console.error('[Public Form Submission] Submitter copy email threw (non-fatal):', copyErr);
      }
    }

    const awardApplication = await finaliseAwardIntake(supabase, {
      tenantId: tenantData.id, submissionId: submission.id, binding: awardBinding,
    });
    return res.status(201).json({
      success: true,
      ...(awardApplication ? { award_application: awardApplication } : {}),
      ...(memberAffiliationResult ? { member_affiliations: { status: memberAffiliationResult.status } } : {}),
      id: submission.id,
      message: 'Form submitted successfully',
      created_member_id: pipelineCreatedMemberId || null,
      created_organization_id: pipelineCreatedOrgId || null,
      ...(pipelineProcessingResult?.structured_actions ? {
        structured_actions: pipelineProcessingResult.structured_actions,
        processing_partial: pipelineProcessingResult.structured_actions.success === false,
      } : {}),
      ...committedCurrentSetMarker(pipelineProcessingResult),
    });
  } catch (error) {
    if (error instanceof AwardsIntakeError) {
      return res.status(error.status).json({ error: error.message, code: error.code, retryable: error.status === 503 });
    }
    if (error instanceof FormMemberOwnerError) {
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
    if (error instanceof FormBundleError) return res.status(error.status).json({ error: error.message, code: error.code });
    if (error instanceof FormApplicantContinuationError) {
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
    console.error('[Public Form Submission] Error:', error);
    return res.status(500).json({ error: 'Failed to process submission' });
  }
}

function firstHeader(value) {
  if (Array.isArray(value)) return value[0] || '';
  return value || '';
}

function safeRequestUrlParts(value) {
  if (!value) return { host: null, path: null };
  try {
    const parsed = new URL(String(value), 'https://invalid.local');
    return {
      host: parsed.hostname === 'invalid.local' ? null : parsed.hostname.slice(0, 255),
      // Never persist query strings: embed URLs can contain assignment or
      // draft tokens. The pathname is sufficient to distinguish surfaces.
      path: parsed.pathname.slice(0, 512),
    };
  } catch {
    return { host: null, path: null };
  }
}

export function buildSubmissionEmailRequestContext(req, source = null) {
  const requestHost = firstHeader(req?.headers?.['x-forwarded-host'])
    || firstHeader(req?.headers?.host)
    || '';
  const referer = safeRequestUrlParts(
    firstHeader(req?.headers?.referer) || firstHeader(req?.headers?.referrer),
  );
  const suppliedSource = typeof source === 'string' ? source.trim().toLowerCase() : '';
  const explicitSource = ['embed', 'native', 'cached-client', 'entity-api'].includes(suppliedSource)
    ? suppliedSource
    : '';
  const surface = explicitSource
    || (referer.path?.startsWith('/embed/') ? 'embed' : 'native-or-api');
  return {
    surface,
    route: '/api/public/form-submission',
    request_host: requestHost.split(',')[0].trim().slice(0, 255) || null,
    referrer_host: referer.host,
    referrer_route: normalizedReferrerRoute(referer.path),
    deployment_id: String(process.env.VERCEL_DEPLOYMENT_ID || '').slice(0, 255) || null,
    git_commit_sha: String(process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 40) || null,
  };
}

function normalizedReferrerRoute(path) {
  if (!path) return null;
  if (/^\/embed\/form\/[^/]+/i.test(path)) return '/embed/form/:form';
  if (/^\/survey\/[^/]+/i.test(path)) return '/survey/:token';
  if (/^\/forms?\/[^/]+/i.test(path)) return '/form/:form';
  return 'other';
}
