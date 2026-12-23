import { NATIVE_SURVEY_RULES, nativeDefaults, nativeSurveyState, validateNativeSurvey } from '../../../shared/nativeSurveyContract.js';

const usesSharedSurveyRules = form => form?.__assignment?.native_contract?.compatible === true
  && form.__assignment.native_contract.rulesVersion === NATIVE_SURVEY_RULES;
import { applySurveyPresentation, surveySuccessMessage, surveyIntroText, showSurveyProgress, surveyProgress } from '@/lib/surveyPresentation';
import { publicSurveyUnavailableMessage } from '@/lib/surveyLifecycle';
import { SessionSurveyNotice, SessionSurveyAnswerBoundary } from '@/components/surveys/SessionSurveyState';
import { evaluateScoreCondition } from '@/lib/surveyConditions';
import FormConsentNotice from '@/components/forms/FormConsentNotice';
import { useFormConsentSettings } from '@/lib/useFormConsentSettings';
import { mergeSurveyInvitationPrefill } from '../../../shared/surveyInvitationPrefill.js';
import { isEnhancedAnonymousSurvey } from '../../../shared/surveyCompletionPolicy.js';
import {
  anonymousSurveySubmissionPayload,
  isRespondentSignInRequiredError,
  isRespondentEmailOrSignInRequiredError,
  respondentIdentityRequiredSubmitMessage,
  stripPublicApiErrorPrefix,
  RESPONDENT_SIGN_IN_SUBMIT_MESSAGE,
} from '@/lib/anonymousSurveySubmission';
import { surveyHasEmailField, surveyIsAnonymousSettings } from '../../../shared/surveyCompletionPolicy.js';
import { RespondentSignInPrompt, RespondentSignInSubmitError } from '@/components/surveys/RespondentSignInRequired';
import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { base44 } from "@/api/base44Client";
import { publicClient } from "@/api/publicClient";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Loader2, ChevronLeft, ChevronRight, CheckCircle2, Save, Copy, Check, AlertTriangle, Printer, Sparkles } from "lucide-react";
import FormRenderer, { RepeatableAvailabilityProbe } from "../components/forms/PositionedFormRenderer";
import FormPaymentSubmit from "../components/forms/FormPaymentSubmit";
import FormAiJourneyView, { clearSavedAiJourneyState } from "../components/forms/FormAiJourneyView";
import { isFormAiJourneyEnabled, normalizeFormAiJourneySettings } from "../../../shared/formAiJourney.js";
import MemberChangeFormLink from "@/components/MemberChangeFormLink";
import { useFormPaymentReturn, FormPaymentReturnScreen } from "../components/forms/FormPaymentReturn";
import { toast } from "sonner";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { readCertificateSurveyGrant } from "@/lib/certificateSurveyRoute";
import { useLayoutContext } from "@/contexts/LayoutContext";
import { buildMemberResourceCategoryPrefillValues, coerceConditionalSetValue, isFieldValueFilled, parseCustomFieldValue, resolveEffectivePrefillIds, resolveMemberSourceOrgId, shouldFetchViewerBookingPrefill, shouldBlockForMissingViewerBooking, shouldWaitForPrefillCustomValues, shouldWaitForPrefillOrgEntity } from "@/lib/formFieldPrefill";
import { getFormPagination } from "@/lib/formPagination";
import { resolveSubmitControl } from "../../../api/_lib/formSubmitControl.js";
import { evaluateLmicCondition } from "../../../api/_lib/formLmicConditions.js";
import { useSubmissionIdempotencyKey } from "@/lib/useSubmissionIdempotencyKey";
import { useCardSwipeAutoFocus } from "@/lib/cardSwipeAutoFocus";
import { useMembershipFeeQuote } from "@/lib/useMembershipFeeQuote";
import { useFormBundleUnavailable } from "@/lib/useFormBundleUnavailable";
import FormCartCount from "@/components/forms/FormCartCount";
import { COUNTRIES } from "@/data/countries";
import FormAccessRestriction, { resolveFormAccess } from "@/components/forms/FormAccessRestriction";
import { evaluateFormLogicCondition } from "@/lib/formLogicConditions";
import { FORM_NO_RELATIONSHIP_VALUE } from "../../../shared/formNoRelationshipChoice.js";
import {
  resolveFormSubmissionOrganizationId,
  setFormNotListedText,
} from "../../../shared/formNotListedChoice.js";
import { applyFormFieldValueChange } from "@/lib/formFieldValueChange";
import { prepareFormSubmissionValues } from "@/lib/formSubmissionPayload";
import { useFormFieldPrefill } from "@/lib/useFormFieldPrefill";
import { useConditionalFormFieldPrefillState } from "@/lib/useFormFieldPrefill";
import { initialPrefillState, combinePrefillStates } from "@/lib/formPrefillBarrier";
import FormPrefillBoundary from "@/components/forms/FormPrefillBoundary";
import { groupInitialSelectionSurfaceReady, hasGroupInitialSelectionAnswer } from "@/lib/formGroupInitialSelection";
import { useFormOpenTransition } from "@/lib/useFormOpenTransition";
import FormTransitionOverlay from "@/components/forms/FormTransitionOverlay";
import { MembershipCheckoutDraftContext } from "@/components/forms/MembershipCheckoutDraftContext";
import { MembershipPrimaryActionContext, membershipReadyToSubmit } from "@/components/forms/MembershipPrimaryAction";
import {
  createSetValueConvergenceState,
  formValuesSemanticallyEqual,
  legacySetValueActionKey,
  mergeSemanticFormValueUpdates,
  planSemanticFormValueUpdate,
  resetSetValueConvergence,
  setValueActionKey,
} from "@/lib/formValueConvergence";
import { validateFutureDateFields } from "../../../shared/formFutureDates.js";
import { getFormMaxWidth } from "../../../shared/formWidth.js";
import { isProtectedDepartmentForm } from "../../../shared/protectedDepartmentForm.js";
import { schedulePaymentReturnScroll } from "@/lib/formPaymentReturnScroll";
import {
  activeDisplayNameCopyIssues,
  resolveDisplayNameCopyValue,
} from "@/lib/formConditionalCopyMode";
import {
  currentSetSaveBlocked,
  currentSetCommitConfirmed,
  currentSetSubmissionMetadata,
  useDepartmentCurrentSet,
} from "@/lib/departmentCurrentSet";
import DepartmentCurrentSetNotice from "@/components/forms/DepartmentCurrentSetNotice";
import {
  useMemberAffiliations,
  memberAffiliationSubmissionValues,
  affiliationCommitConfirmed,
} from "@/components/forms/useMemberAffiliations";
import { classifyFormMutationContract } from "../../../shared/formMutationContract.js";
import { memberOwnerRequired } from "@/lib/publicMemberSignup";
import { Link, useLocation } from "react-router-dom";
import { formCommunicationCreationRole, formCommunicationRoleSourceAnswers } from "@/lib/formCommunicationCategoryEligibility";
import AwardAmendmentFormView from '@/components/forms/AwardAmendmentFormView';

const EMPTY_FORM_COLLECTION = Object.freeze([]);

// Opaque cache discriminator: never place a bearer credential itself in a
// TanStack query key (query keys can be inspected by developer tooling).
function continuationCredentialDiscriminator(value) {
  if (!value) return 'none';
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${value.length}-${(hash >>> 0).toString(36)}`;
}

function reportFormViewError(context, error) {
  const rawMessage = typeof error?.message === 'string' ? error.message : 'Request failed';
  const message = rawMessage
    .replace(/\s+/g, ' ')
    .replace(/\bhttps?:\/\/\S+/gi, '[url]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
    .replace(/\b(token|secret|password|api[_-]?key)\s*[=:]\s*\S+/gi, '$1=[redacted]')
    .slice(0, 300);
  console.error(`[FormView] ${context}: ${message}`);
}

// A `redirect_url` beginning with this prefix means the redirect target is driven
// by the value the respondent submitted for the field whose id follows the prefix.
const REDIRECT_FIELD_PREFIX = 'field:';

// Only allow http(s) absolute URLs or site-relative paths for the dynamic
// (field-driven) redirect, so a submitted value can't trigger javascript:/data:
// or other unsafe schemes.
function isSafeDynamicRedirect(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (trimmed.startsWith('/')) return true;
  return false;
}

// Resolve the actual URL to redirect to after a successful submission.
// - Static redirect_url: returned unchanged (existing behaviour).
// - Field-driven redirect: resolves to the submitted value of the configured
//   field, guarding against missing/removed fields, empty or unsafe values.
// Returns null when there is nothing safe to redirect to.
function resolveRedirectTarget(form, formValues) {
  const raw = form?.redirect_url;
  if (!raw || typeof raw !== 'string') return null;
  if (raw.startsWith(REDIRECT_FIELD_PREFIX)) {
    const fieldId = raw.slice(REDIRECT_FIELD_PREFIX.length);
    if (!fieldId) return null;
    const field = form?.fields?.find((f) => f.id === fieldId);
    if (!field) return null;
    const value = formValues?.[fieldId];
    if (value == null) return null;
    const str = String(value).trim();
    return isSafeDynamicRedirect(str) ? str : null;
  }
  return raw;
}

// Task #2785: `slug` prop allows the top-level catch-all route (DynamicPage)
// to render a form at its pretty URL (/{form-slug}) without the ?slug= query
// param. All other query-driven behaviour (prefill, drafts, contract signing)
// still reads from the URL search string as before.
// Task #3331: `assignmentToken` renders a survey opened via its event
// assignment link (/survey/:token). The server resolves the survey version,
// event, access mode and open/close window from the token — the client never
// supplies an event id.
export default function FormViewPage({ slug: slugProp = null, assignmentToken = null }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  if (params.has('award_amendment') || params.has('externalApplicant')) return <AwardAmendmentFormView applicationId={params.get('award_amendment')} slug={slugProp || params.get('slug')} externalApplicant={params.has('externalApplicant')}
    incompatibleRoute={!!assignmentToken || (params.has('externalApplicant') && (params.get('externalApplicant') !== '1' || params.getAll('externalApplicant').length !== 1)) || params.getAll('award_amendment').length !== 1 || ['draft', 'resume', 'applicant_token', 'applicantContinuationToken', 'applicant_continuation_token', 'applicant_continuation', 'contract_instance', 'signer_email', 'payment_intent', 'payment_intent_client_secret', 'setup_intent', 'setup_intent_client_secret', 'session_id', 'token'].some(key => params.has(key))} />;
  return <StandardFormViewPage slug={slugProp} assignmentToken={assignmentToken} />;
}

function StandardFormViewPage({ slug: slugProp = null, assignmentToken = null }) {
  const location = useLocation();
  const [certificateGrant] = useState(() => {
    if (!assignmentToken) return null;
    return readCertificateSurveyGrant();
  });
  const {
    memberInfo,
    organizationInfo,
    authResolved,
    sessionValidated,
  } = useMemberAccess();
  const { setForceBlankLayout } = useLayoutContext();

  const [currentStep, setCurrentStep] = useState(0);
  // Task #3515: never autofocus the first card on initial mount (browsers
  // scroll a focused input into view, yanking embedding pages down to the
  // form); step transitions still focus as before.
  const cardSwipeAutoFocusFor = useCardSwipeAutoFocus(currentStep);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [formValues, setFormValues] = useState({});
  const [membershipActionTarget, setMembershipActionTarget] = useState(null);
  const [membershipBackTarget, setMembershipBackTarget] = useState(null);
  const [membershipActions, setMembershipActions] = useState(() => new Set());
  const membershipValidationRef = useRef(null);
  const registerMembershipAction = useCallback((id, mounted) => {
    setMembershipActions(previous => {
      const next = new Set(previous);
      if (mounted) next.add(id); else next.delete(id);
      return next;
    });
  }, []);
  const [recordSelectionOptionStates, setRecordSelectionOptionStates] = useState({});
  const [emptyRepeatableFieldIds, setEmptyRepeatableFieldIds] = useState(() => new Set());
  const lastChangedFieldRef = useRef({ formId: null, fieldId: null, revision: 0 });
  const invitationEditedFieldsRef = useRef(new Set());
  const invitationInitializedRef = useRef(null);
  const [emptyRelationshipParentValues, setEmptyRelationshipParentValues] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [invoiceOrderConfirmed, setInvoiceOrderConfirmed] = useState(false);
  const [fieldValidity, setFieldValidity] = useState({}); // Track format validity for each field
  const [submissionError, setSubmissionError] = useState(null); // Inline error display for validation failures
  const [submissionIdentityRequired, setSubmissionIdentityRequired] = useState(false);
  const [defaultsInitialized, setDefaultsInitialized] = useState(false);
  const [defaultsInitializedFormId, setDefaultsInitializedFormId] = useState(null);
  const paymentReturnScrollTargetRef = useRef(null);
  const paymentReturnScrollDoneRef = useRef(false);

  // Task #3501: page-level payment return-leg handling. Runs BEFORE any
  // wizard/step state matters — a GoCardless or Stripe 3DS redirect lands
  // back at step 0 with empty values, so the old in-component (last-step
  // only) handling never fired and the user saw a blank cleared form.
  // Clear submission error when form values change (user is correcting their input)
  useEffect(() => {
    if (submissionError || submissionIdentityRequired) {
      setSubmissionError(null);
      setSubmissionIdentityRequired(false);
    }
  }, [formValues]);

  // Handler for field validity changes from FormRenderer
  const handleValidityChange = (fieldId, isValid) => {
    setFieldValidity(prev => ({ ...prev, [fieldId]: isValid }));
  };

  const handleRelationshipEmptyStateChange = useCallback((fieldId, parentValue) => {
    setEmptyRelationshipParentValues((previous) => {
      if (parentValue == null) {
        if (!(fieldId in previous)) return previous;
        const next = { ...previous };
        delete next[fieldId];
        return next;
      }
      if (previous[fieldId] === parentValue) return previous;
      return { ...previous, [fieldId]: parentValue };
    });
  }, []);
  const handleRecordSelectionOptionsChange = useCallback((fieldId, state) => {
    setRecordSelectionOptionStates(previous => {
      const next = {
        status: state?.status || 'unavailable',
        options: state?.options || [],
        scope: state?.scope || '',
      };
      const current = previous[fieldId];
      if (current?.status === next.status && current?.scope === next.scope
        && JSON.stringify(current.options) === JSON.stringify(next.options)) return previous;
      return { ...previous, [fieldId]: next };
    });
  }, []);
  const handleRepeatableVisibilityChange = useCallback((fieldId, hidden, status) => {
    setEmptyRepeatableFieldIds(previous => {
      const has = previous.has(fieldId);
      if (has === hidden) return previous;
      const next = new Set(previous);
      if (hidden) next.add(fieldId);
      else next.delete(fieldId);
      return next;
    });
  }, []);
  const queryClient = useQueryClient();
  const urlParams = new URLSearchParams(location.search);
  const formSlug = slugProp || urlParams.get('slug');
  const urlPrefillMemberId = urlParams.get('member_id');
  const urlPrefillOrgId = urlParams.get('organization_id');
  const prefillBookingId = certificateGrant ? null : urlParams.get('booking_id');
  const draftToken = urlParams.get('draft');
  const applicantContinuationStorageKey = `form-applicant-continuation:${formSlug || ''}`;
  const applicantContinuationTokenFromUrl = urlParams.get('applicant_continuation_token');
  const hasApplicantContinuationMarker = urlParams.get('applicant_continuation') === '1';
  const storedApplicantContinuationToken = applicantContinuationTokenFromUrl || (
    hasApplicantContinuationMarker
      ? window.sessionStorage.getItem(applicantContinuationStorageKey)
      : null
  );
  const contractInstanceId = urlParams.get('contract_instance');
  const signerEmail = urlParams.get('signer_email');
  const briefId = urlParams.get('brief_id');
  const vacancyId = urlParams.get('vacancy_id');
  const currentSetDepartmentParam = urlParams.get('department_id');
  const urlModeParam = urlParams.get('mode');
  const [aiJourneyViewOverride, setAiJourneyViewOverride] = useState(null);
  const [selectedCurrentSetDepartment, setSelectedCurrentSetDepartment] = useState(currentSetDepartmentParam);
  const selectCurrentSetDepartment = useCallback((departmentId) => {
    if (!departmentId) return;
    setSelectedCurrentSetDepartment(departmentId);
    const next = new URLSearchParams(window.location.search);
    next.set('department_id', departmentId);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}?${next.toString()}${window.location.hash}`);
  }, []);
  
  // Draft save state
  const [resumeToken, setResumeToken] = useState(draftToken || null);
  const [showResumeLink, setShowResumeLink] = useState(false);
  const [resumeLinkCopied, setResumeLinkCopied] = useState(false);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [schemaChanged, setSchemaChanged] = useState(false);
  const [schemaChangeMessage, setSchemaChangeMessage] = useState(null);
  const [applicantContinuationGrantState, setApplicantContinuationGrantState] = useState({
    identity: null,
    grant: null,
  });

  // Fetch full member record to get job_title (for logged-in user)
  const { data: memberRecord, isLoading: memberRecordLoading, isError: memberRecordError, error: memberRecordFailure, refetch: retryMemberRecord } = useQuery({
    queryKey: ['member-record', memberInfo?.id],
    queryFn: async () => {
      if (memberInfo?.id) {
        return base44.entities.Member.get(memberInfo.id);
      }
      return null;
    },
    enabled: !certificateGrant && !!memberInfo?.id
  });

  const { data: loadedForm, isLoading, error: formError } = useQuery({
    queryKey: assignmentToken
      ? ['public-survey-assignment', assignmentToken, memberInfo?.id || null, certificateGrant ? 'invitation' : 'ordinary']
      : ['public-form-by-slug', formSlug, !!memberInfo || sessionValidated],
    queryFn: async () => {
      // Task #3331: assignment links resolve everything server-side from the
      // token. When the window is closed / auth is required the payload has
      // no form config — carry the metadata through so the guards below can
      // render the right message instead of "not found".
      if (assignmentToken) {
        let completedLocally = false;
        let expiredLocally = false;
        try {
          completedLocally = window.sessionStorage.getItem(`certificate-survey-completed:${window.location.pathname}`) === '1';
          expiredLocally = window.sessionStorage.getItem(`certificate-survey-expired:${window.location.pathname}`) === '1';
        } catch { /* Session storage can be unavailable in restricted browsers. */ }
        if (!certificateGrant && (completedLocally || expiredLocally)) {
          return { __assignmentBlocked: true, fields: [],
            __assignment: { invitation_completed: completedLocally,
              closed_message: completedLocally
                ? 'Your response to this survey has already been received.'
                : 'This survey invitation has expired or is no longer available.' } };
        }
        let payload;
        try {
          payload = await publicClient.getSurveyAssignment(assignmentToken, certificateGrant);
        } catch (error) {
          if (!certificateGrant || error.status !== 403
            || !/Survey invitation unavailable/.test(error.message || '')) throw error;
          try {
            window.sessionStorage.removeItem(`certificate-survey:${window.location.pathname}`);
            window.sessionStorage.setItem(`certificate-survey-expired:${window.location.pathname}`, '1');
          } catch { /* Do not turn a server denial into a storage error. */ }
          return { __assignmentBlocked: true, fields: [],
            __assignment: { closed_message: 'This survey invitation has expired or is no longer available.' } };
        }
        if (!payload) return null;
        if (certificateGrant && payload.invitation_completed) {
          try {
            window.sessionStorage.removeItem(`certificate-survey:${window.location.pathname}`);
            window.sessionStorage.setItem(`certificate-survey-completed:${window.location.pathname}`, '1');
          } catch { /* The server remains the completion authority. */ }
        }
        if (payload.form) {
          return { ...payload.form, __assignment: payload };
        }
        return { __assignment: payload, __assignmentBlocked: true, fields: [] };
      }
      // Use publicClient which handles both subdomain and custom domain resolution.
      // Pass the authenticated flag (matching the embedded Canvas form block) so
      // auth-gated forms return their full shape — including pages / per-field
      // page_id — when the viewer has a valid session.
      return publicClient.getForm(formSlug, { authenticated: !!memberInfo || sessionValidated });
    },
    // Wait for the route's auth probe before loading the public form. This
    // avoids racing an unauthenticated schema against the member-aware
    // request, so the first mounted form tree has the correct access shape.
    enabled: (!!formSlug || !!assignmentToken) && authResolved,
    retry: false
  });

  const {
    activeForm: rawForm,
    initialValues: transitionInitialValues,
    restoreNavigation: transitionRestoreNavigation,
    canReturnToPreviousForm,
    returnToPreviousForm,
    isTransitioning,
    transitionError,
  } = useFormOpenTransition({
    initialForm: loadedForm,
    formValues,
    conditionValues: {
      ...formValues,
      ...Object.fromEntries(
        Object.keys(emptyRelationshipParentValues).map(fieldId => [fieldId, FORM_NO_RELATIONSHIP_VALUE]),
      ),
    },
    assignmentToken,
    authenticated: !!memberInfo,
    enabled: !!loadedForm && defaultsInitialized && !submitted,
    navigationPosition: { currentPageIndex, currentStep },
    lastChangedField: lastChangedFieldRef.current,
  });

  // Assignment metadata (event context + window state) when opened via an
  // assignment link; null for slug-based access.
  // The transition hook deliberately retains the mounted form; invitation
  // confirmation refreshes metadata without replacing that form or its answers.
  const assignmentMeta = loadedForm?.id === rawForm?.id
    && loadedForm?.survey_settings?.current_version === rawForm?.survey_settings?.current_version
    ? loadedForm?.__assignment || rawForm?.__assignment || null
    : rawForm?.__assignment || null;
  const sessionFeedback = assignmentMeta?.session_feedback;
  const sessionReadOnly = !!sessionFeedback && sessionFeedback.canAnswer !== true;
  useEffect(() => {
    if (!assignmentToken || !sessionFeedback || submitted) return;
    // Refresh authoritative timing/attendance without replacing answers.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") queryClient.invalidateQueries({
        queryKey: ["public-survey-assignment", assignmentToken],
      });
    }, 30000);
    return () => clearInterval(timer);
  }, [assignmentToken, !!sessionFeedback, submitted, queryClient]);
  const accessPayload = rawForm || (formError?.errorData?.access
    ? { __access: formError.errorData.access }
    : null);
  const formAccess = resolveFormAccess(accessPayload, !!memberInfo);
  // A return-leg confirms only a server-created pending payment. The server
  // checks the live policy for legacy rows and accepts its own authorization
  // proof for already-started payments, so membership changes cannot strand
  // money after the provider redirect.
  const paymentReturn = useFormPaymentReturn({ onCartReleased: (formId) => {
    rotateIdempotencyKey();
    window.dispatchEvent(new CustomEvent('form-cart-unlocked', { detail: { formId } }));
  } });

  useEffect(() => {
    if (!paymentReturn.active || paymentReturnScrollDoneRef.current) return;
    return schedulePaymentReturnScroll(paymentReturnScrollTargetRef.current, {
      delay: 0,
      onSettled: () => {
        paymentReturnScrollDoneRef.current = true;
      },
    });
  }, [paymentReturn.active]);

  // Task #3364: anonymous visitor on an auth-required form (or an
  // auth-required survey assignment) — send them through login and back to
  // this exact URL (slug/params/assignment token preserved) instead of the
  // static "please log in" dead end. Wait for auth resolution so a valid
  // session is never bounced to /login while the authenticated refetch is
  // still in flight.
  const needsLoginRedirect = !memberInfo && !rawForm?.survey_admin_preview && !!(
    assignmentMeta?.require_authentication ||
    (!assignmentMeta && rawForm?.require_authentication) ||
    formAccess.anonymous
  );
  useEffect(() => {
    if (paymentReturn.active || !authResolved || !needsLoginRedirect) return;
    const returnTo = `${window.location.pathname}${window.location.search}`;
    window.location.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  }, [authResolved, needsLoginRedirect, paymentReturn.active]);

  // Survey presentation (question numbering) — no-op for standard forms
  const form = useMemo(() => applySurveyPresentation(rawForm), [rawForm]);
  const legacyPublicApplication = form?.require_authentication !== true
    && form?.mutation_access_policy?.version === 1
    && form?.mutation_access_policy?.mode === 'legacy_public_application';
  // Legacy links use server-scoped ID admission, never a cached or URL
  // invitation capability (which may be expired or belong to another org).
  const applicantContinuationToken = legacyPublicApplication ? null : storedApplicantContinuationToken;
  useEffect(() => {
    if (!form?.id) return;
    const next = new URL(window.location.href);
    if (legacyPublicApplication) {
      window.sessionStorage.removeItem(applicantContinuationStorageKey);
      next.searchParams.delete('applicant_continuation_token');
      next.searchParams.delete('applicant_continuation');
    } else {
      if (!applicantContinuationToken) return;
      // Keep secure invitation tokens out of referrers and the address bar.
      window.sessionStorage.setItem(applicantContinuationStorageKey, applicantContinuationToken);
      next.searchParams.delete('applicant_continuation_token');
      next.searchParams.set('applicant_continuation', '1');
    }
    if (next.href !== window.location.href) {
      window.history.replaceState(window.history.state, '', `${next.pathname}${next.search}${next.hash}`);
    }
  }, [form?.id, legacyPublicApplication, applicantContinuationStorageKey, applicantContinuationToken]);
  const applicantCredentialIdentity = `${form?.id || 'loading'}:${
    continuationCredentialDiscriminator(applicantContinuationToken)
  }:${continuationCredentialDiscriminator(draftToken)}`;
  const applicantContinuationGrant = !legacyPublicApplication
    && applicantContinuationGrantState.identity === applicantCredentialIdentity
    ? applicantContinuationGrantState.grant
    : null;
  const applicantVerification = useQuery({
    queryKey: [
      'form-applicant-continuation',
      form?.id,
      continuationCredentialDiscriminator(applicantContinuationToken),
    ],
    queryFn: () => publicClient.verifyFormApplicantContinuation({
      formId: form.id,
      applicantContinuationToken,
    }),
    enabled: !!form?.id && !legacyPublicApplication && !!applicantContinuationToken && !formAccess.restricted,
    retry: false,
  });
  const applicantVerificationActive = !!form?.id
    && !legacyPublicApplication
    && !!applicantContinuationToken
    && !formAccess.restricted;
  useEffect(() => {
    if (applicantVerification.data) {
      setApplicantContinuationGrantState({
        identity: applicantCredentialIdentity,
        grant: applicantVerification.data,
      });
    }
  }, [applicantCredentialIdentity, applicantVerification.data]);
  useEffect(() => {
    setApplicantContinuationGrantState(previous => (
      previous.identity === applicantCredentialIdentity
        ? previous
        : { identity: applicantCredentialIdentity, grant: null }
    ));
  }, [applicantCredentialIdentity]);
  useEffect(() => {
    if (!applicantVerificationActive || !applicantVerification.isError) return;
    window.sessionStorage.removeItem(applicantContinuationStorageKey);
  }, [applicantContinuationStorageKey, applicantVerification.isError, applicantVerificationActive]);

  const mutationContract = useMemo(
    () => form?.mutation_contract || classifyFormMutationContract(form || {}),
    [form],
  );
  // A server-validated session may belong to an owner/admin identity that has
  // no portal Member projection. Let that session request submission; the
  // endpoint independently decides whether it has owner/admin authority.
  const publicExistingOrganizationUpdate = !memberInfo && !sessionValidated
    && mutationContract?.mutationTargets?.includes('organization');
  useEffect(() => {
    setRecordSelectionOptionStates({});
    setEmptyRepeatableFieldIds(new Set());
  }, [form?.id]);
  useEffect(() => {
    setEmptyRelationshipParentValues({});
  }, [form?.id]);
  const conditionFormValues = useMemo(() => {
    const next = { ...formValues };
    for (const [fieldId, parentValue] of Object.entries(emptyRelationshipParentValues)) {
      const field = form?.fields?.find(candidate => candidate.id === fieldId);
      if (field?.parent_field_id && formValues[field.parent_field_id] === parentValue) {
        next[fieldId] = FORM_NO_RELATIONSHIP_VALUE;
      }
    }
    return next;
  }, [emptyRelationshipParentValues, form?.fields, formValues]);

  // Task #3336: authenticated fallback — when the form uses member/organisation
  // prefill and no explicit URL param is supplied, prefill from the logged-in
  // member and their associated organisation. Explicit URL params always take
  // precedence; anonymous viewers get no fallback. Gated on the loaded form's
  // prefill_source so forms without prefill behave exactly as before.
  const { prefillMemberId, prefillOrgId } = resolveEffectivePrefillIds({
    urlMemberId: certificateGrant ? null : urlPrefillMemberId,
    // Applicant authority is server-bound to one organisation. Once verified,
    // use that trusted organisation for every prefill query as well as submit.
    urlOrgId: certificateGrant ? null : (applicantContinuationGrant?.organization_id || urlPrefillOrgId),
    prefillSource: form?.prefill_source,
    viewerMemberId: certificateGrant ? null : memberInfo?.id,
    viewerOrgId: certificateGrant ? null : (memberInfo?.organization_id || organizationInfo?.id),
  });


  useEffect(() => {
    if (!isLoading && form) {
      setForceBlankLayout(!!form.blank_layout);
    }
  }, [isLoading, form, setForceBlankLayout]);

  useEffect(() => {
    return () => setForceBlankLayout(false);
  }, [setForceBlankLayout]);

  // Fetch default consent message from public endpoint (works without auth)
  const consentConfiguration = useFormConsentSettings();

  // Load draft if resume token is in URL
  const { data: draftData, isLoading: isDraftLoading, isError: draftFetchError, ...draftQuery } = useQuery({
    queryKey: ['form-draft', draftToken],
    queryFn: async () => {
      // Use publicClient which handles both subdomain and custom domain resolution
      return publicClient.getFormDraft(draftToken);
    },
    enabled: !!draftToken && !draftLoaded && !!rawForm && !formAccess.restricted,
    retry: false
  });
  useEffect(() => {
    if (!legacyPublicApplication && draftData?.applicant_continuation) {
      setApplicantContinuationGrantState({
        identity: applicantCredentialIdentity,
        grant: draftData.applicant_continuation,
      });
    }
  }, [applicantCredentialIdentity, draftData?.applicant_continuation, legacyPublicApplication]);
  // Save draft mutation
  const persistFormDraft = async (values = formValues) => {
      if (prefillState.locked) throw new Error('Please wait while we load some data');
      if (isEnhancedAnonymousSurvey(form)) throw new Error('Drafts are not available for anonymous completion surveys.');
      if (departmentCurrentSet?.active
          && (!departmentCurrentSet.baselineReady || departmentCurrentSet.error)) {
        throw new Error(departmentCurrentSet.error?.message
          || 'Current Department data has not been safely applied. Reload before saving a draft.');
      }
      // Try to find an email field value for contact
      const emailField = form?.fields?.find(f => f.type === 'email');
      const contactEmail = emailField ? formValues[emailField.id] : null;
      
      // Use publicClient which handles tenant resolution via Host header
      const payload = {
        form_slug: form?.slug || formSlug,
        form_id: form?.id,
        draft_data: values,
        current_page_index: currentPageIndex,
        contact_email: contactEmail,
        resume_token: resumeToken, // If we have one, update existing draft
        ...(applicantContinuationToken && {
          applicant_continuation_token: applicantContinuationToken,
        }),
        form_updated_at: form?.updated_at
      };
      
      // Note: tenant param not needed - backend resolves from Host header
      return publicClient.saveFormDraft(payload);
  };
  const saveDraftMutation = useMutation({
    mutationFn: () => persistFormDraft(),
    onSuccess: (result) => {
      setResumeToken(result.resume_token);
      setShowResumeLink(true);
      toast.success('Your progress has been saved!');
    },
    onError: (error) => {
      reportFormViewError('Draft save failed', error);
      toast.error(error.message || 'Failed to save your progress');
    }
  });

  // Generate resume URL - preserve existing query params and add/update draft token
  const getResumeUrl = () => {
    if (!resumeToken) return '';
    const baseUrl = window.location.origin;
    const path = window.location.pathname;
    // Preserve existing query params (like slug, tenant, etc.) and add draft token
    const existingParams = new URLSearchParams(window.location.search);
    existingParams.delete('applicant_continuation_token');
    existingParams.delete('applicant_continuation');
    existingParams.set('draft', resumeToken);
    return `${baseUrl}${path}?${existingParams.toString()}`;
  };

  // Copy resume link to clipboard
  const copyResumeLink = async () => {
    try {
      await navigator.clipboard.writeText(getResumeUrl());
      setResumeLinkCopied(true);
      setTimeout(() => setResumeLinkCopied(false), 2000);
      toast.success('Link copied to clipboard!');
    } catch (err) {
      toast.error('Failed to copy link');
    }
  };

  // Save & Continue Later is enabled per-form via form.allow_save_continue_later
  // (defaults on; treated as on unless explicitly false). Gated at the button render sites.

  // Extract role_id from primary member entity_pipeline for capacity checking
  const primaryMemberRoleId = useMemo(() => {
    const members = form?.entity_pipelines?.members;
    // Try finding by isPrimary (camelCase) or is_primary (snake_case)
    let primaryMember = members?.find(m => m.isPrimary === true || m.is_primary === true);
    if (!primaryMember && members?.length === 1) {
      // Fallback: if only one member config, use it
      primaryMember = members[0];
    }
    return primaryMember?.role_id || null;
  }, [form?.entity_pipelines?.members]);

  const communicationCreationRoleId = useMemo(() => {
    const members = form?.entity_pipelines?.members || [];
    const pipeline = members.find(member => member.isPrimary || member.is_primary)
      || (members.length === 1 ? members[0] : null);
    return pipeline
      ? formCommunicationCreationRole(pipeline, formValues)
      : form?.default_member_role_id || null;
  }, [form?.entity_pipelines?.members, form?.default_member_role_id, formValues]);

  // Extract organization config for per-org capacity checking
  const orgCapacityConfig = useMemo(() => {
    const orgs = form?.entity_pipelines?.organisations;
    if (!orgs || orgs.length === 0) return null;
    
    // Find primary org (or use first one as fallback)
    let primaryOrg = orgs.find(o => o.isPrimary === true || o.is_primary === true);
    if (!primaryOrg && orgs.length >= 1) {
      primaryOrg = orgs[0];
    }
    
    if (!primaryOrg) return null;
    
    // Get the uniqueness key (usually 'name')
    const uniquenessKey = primaryOrg.uniqueness_key || 'name';
    
    // Find which form field maps to the org name
    const nameMapping = primaryOrg.mappings?.find(m => 
      m.target_field === uniquenessKey && m.source_type === 'field'
    );
    
    if (!nameMapping) {
      return null;
    }
    
    return {
      uniquenessKey,
      sourceFieldId: nameMapping.source_field_id,
      hasOrgPipeline: true
    };
  }, [form?.entity_pipelines?.organisations]);

  const { data: prefillMemberData, isLoading: prefillMemberLoading, isError: prefillMemberError, error: prefillMemberFailure, refetch: retryPrefillMember, ...memberPrefillQuery } = useQuery({
    queryKey: ['prefill-member', prefillMemberId, form?.slug || formSlug, !!memberInfo],
    queryFn: async () => {
      if (memberInfo) {
        const [member, resourceCategorySelections] = await Promise.all([
          base44.entities.Member.get(prefillMemberId),
          base44.entities.MemberResourceCategory.list({
            filter: { member_id: prefillMemberId }
          })
        ]);
        return { member, customValues: null, resourceCategorySelections: resourceCategorySelections || [] };
      }
      return publicClient.getPrefillMember(prefillMemberId, form?.slug || formSlug);
    },
    enabled: !!prefillMemberId && form?.prefill_source === 'member'
  });

  const prefillMember = prefillMemberData?.member || null;
  const communicationMemberContext = Boolean(
    memberInfo?.id || prefillMemberId || form?.entity_pipelines?.members?.length || form?.default_member_role_id
      || form?.visibility_rules?.some(rule => rule.actions?.some(action =>
        action.action_type === 'set_role' || action.action_type === 'clear_role'))
  );
  // Existing members and actual member creation both use the form-scoped
  // endpoint. Never use the signed-in viewer's ID for a creation pipeline:
  // they may be creating a different member.
  const communicationCreatesMember = form?.form_type !== 'survey'
    && Boolean(form?.entity_pipelines?.members?.length || form?.member_entity_action === 'create');
  const communicationExistingMemberId = form?.form_type === 'survey'
    ? null
    : prefillMemberId && form?.prefill_source === 'member'
      ? prefillMemberId
      : communicationCreatesMember
        ? null
        : memberInfo?.id || null;
  const communicationAccess = {
    memberId: communicationExistingMemberId,
    createsMember: communicationCreatesMember && !communicationExistingMemberId,
    // Only answers, never a browser-selected role or pipeline config. The
    // endpoint resolves the persisted form's role assignment itself.
    sourceAnswers: communicationCreatesMember
      ? formCommunicationRoleSourceAnswers(form, formValues)
      : null,
    sessionMemberId: memberInfo?.id || null,
    sessionValidated,
    applicantContinuationToken,
    draftToken: draftToken || resumeToken,
  };
  const communicationEligibilityReady = authResolved
    && !(memberInfo?.id && memberRecordLoading)
    && !(prefillMemberId && form?.prefill_source === 'member' && prefillMemberLoading)
    && !memberRecordError && !prefillMemberError;
  const communicationEligibilityError = memberRecordError
    ? { message: memberRecordFailure?.message, retry: retryMemberRecord }
    : prefillMemberError
      ? { message: prefillMemberFailure?.message, retry: retryPrefillMember }
      : null;

  // Task #3357: effective org id for member-source forms — member entity's
  // own organization_id, else the authenticated fallback (prefillOrgId).
  const memberSourceOrgId = resolveMemberSourceOrgId({
    prefillSource: form?.prefill_source,
    memberEntity: prefillMember,
    fallbackOrgId: prefillOrgId,
  });

  // Prefill: Fetch member's organization when prefill_source = 'member'
  // This allows forms to prefill org fields even when primary source is member
  // Uses authenticated API when session exists, public endpoint for embedded/unauthenticated access
  const { data: prefillMemberOrg, isLoading: memberOrgLoading, ...memberOrgPrefillQuery } = useQuery({
    queryKey: ['prefill-member-org', memberSourceOrgId, !!memberInfo],
    queryFn: async () => {
      // Use authenticated API if logged in (full data), public API otherwise (safe subset)
      if (memberInfo) {
        return base44.entities.Organization.get(memberSourceOrgId);
      }
      return publicClient.getOrganization(memberSourceOrgId);
    },
    enabled: !!memberSourceOrgId && form?.prefill_source === 'member'
  });

  // Prefill: Fetch organization entity whenever organization_id URL param is present
  // This is needed for per-org capacity checks regardless of prefill_source setting
  // Uses authenticated API when session exists, public endpoint for embedded/unauthenticated access
  const { data: prefillOrg, isLoading: prefillOrgLoading, ...orgPrefillQuery } = useQuery({
    queryKey: ['prefill-org', prefillOrgId, !!memberInfo],
    queryFn: async () => {
      // Use authenticated API if logged in (full data), public API otherwise (safe subset)
      if (memberInfo) {
        return base44.entities.Organization.get(prefillOrgId);
      }
      return publicClient.getOrganization(prefillOrgId);
    },
    enabled: !!prefillOrgId && !!rawForm && !formAccess.restricted
  });

  // Determine the organization name for display in error messages
  const prefillOrgName = useMemo(() => {
    if (prefillOrg?.name) return prefillOrg.name;
    if (prefillMemberOrg?.name) return prefillMemberOrg.name;
    return null;
  }, [prefillOrg, prefillMemberOrg]);

  const { data: explicitBookingData, isLoading: explicitBookingLoading, ...explicitBookingQuery } = useQuery({
    queryKey: ['prefill-booking', prefillBookingId, form?.slug || formSlug],
    queryFn: async () => {
      return publicClient.getPrefillBooking(prefillBookingId, form?.slug || formSlug);
    },
    enabled: !!prefillBookingId && form?.prefill_source === 'booking'
  });

  // Task #3399: authenticated fallback for event-linked booking-prefill forms.
  // With no booking_id on the URL, resolve the logged-in member's own booking
  // for the form's linked event server-side (session-derived member — never a
  // client-supplied id). Explicit booking_id always wins (this query is
  // disabled when the param is present); anonymous viewers and non-event-linked
  // forms get an empty payload and degrade to blank fields as before. Gated on
  // authResolved so it never races the session check.
  const { data: viewerBookingData, isLoading: viewerBookingLoading, error: viewerBookingError, ...viewerBookingQuery } = useQuery({
    queryKey: ['prefill-booking-viewer', form?.slug || formSlug, memberInfo?.id],
    queryFn: async () => {
      return publicClient.getPrefillBookingForViewer(form?.slug || formSlug);
    },
    enabled: !certificateGrant && shouldFetchViewerBookingPrefill({
      prefillSource: form?.prefill_source,
      urlBookingId: prefillBookingId,
      authResolved,
      viewerMemberId: memberInfo?.id,
      formSlug: form?.slug || formSlug,
    }),
    retry: false
  });

  const prefillBookingData = prefillBookingId ? explicitBookingData : viewerBookingData;
  const bookingPrefillLoading = prefillBookingId ? explicitBookingLoading : viewerBookingLoading;

  const prefillBooking = prefillBookingData?.booking || null;
  const prefillBookingMember = prefillBookingData?.member || null;
  const prefillBookingMemberCustomValues = prefillBookingData?.memberCustomValues || EMPTY_FORM_COLLECTION;
  const prefillBookingOrg = prefillBookingData?.organization || null;
  const prefillBookingOrgCustomValues = prefillBookingData?.orgCustomValues || EMPTY_FORM_COLLECTION;

  const prefillData = useMemo(() => {
    const source = form?.prefill_source;
    if (source === 'booking') {
      return {
        booking: prefillBooking,
        member: prefillBookingMember,
        organization: prefillBookingOrg,
        memberCustomValues: prefillBookingMemberCustomValues,
        orgCustomValues: prefillBookingOrgCustomValues,
      };
    }
    if (source === 'member') {
      return {
        member: prefillMember,
        organization: prefillMemberOrg || prefillOrg,
      };
    }
    if (source === 'organization') {
      return {
        organization: prefillOrg,
      };
    }
    return null;
  }, [form?.prefill_source, prefillBooking, prefillBookingMember, prefillBookingOrg, prefillBookingMemberCustomValues, prefillBookingOrgCustomValues, prefillMember, prefillMemberOrg, prefillOrg]);

  // Effective org ID for capacity checking - works for both prefill cases:
  // 1. Direct org prefill via organization_id URL param
  // 2. Member prefill where org comes from member's organization_id
  const effectiveOrgIdForCapacity = useMemo(() => {
    if (prefillOrgId) {
      return prefillOrgId;
    }
    if (prefillMember?.organization_id) {
      return prefillMember.organization_id;
    }
    if (prefillBooking?.organization_id) {
      return prefillBooking.organization_id;
    }
    if (prefillBookingMember?.organization_id) {
      return prefillBookingMember.organization_id;
    }
    return null;
  }, [prefillOrgId, prefillMember?.organization_id, prefillBooking?.organization_id, prefillBookingMember?.organization_id]);

  // Check role capacity before allowing form submission
  // Role capacity is ALWAYS per-organization - no global fallback
  // Uses effectiveOrgIdForCapacity for lookup (handles both org prefill and member prefill)
  const { data: roleCapacity, isLoading: isCheckingCapacity } = useQuery({
    queryKey: ['role-capacity-check', primaryMemberRoleId, effectiveOrgIdForCapacity],
    queryFn: async () => {
      // Role capacity is always per-organization - use orgId for direct lookup
      if (!effectiveOrgIdForCapacity) {
        return { hasCapacity: false, error: 'Organization context required for capacity check', missingOrgContext: true };
      }
      
      // Use orgId for direct lookup (more reliable than name-based lookup)
      const url = `/api/public/role/${primaryMemberRoleId}/capacity?orgId=${encodeURIComponent(effectiveOrgIdForCapacity)}`;
      
      const response = await fetch(url);
      if (!response.ok) {
        return { hasCapacity: true }; // Allow form on API error (fail open)
      }
      return response.json();
    },
    // Only run capacity check when we have role AND org ID (from any source)
    enabled: !!primaryMemberRoleId && !!effectiveOrgIdForCapacity,
    staleTime: 30 * 1000 // Re-check every 30 seconds
  });

  // Keep the first standalone organisation dropdown available to domain
  // validation and submission-time capacity checks below.
  const orgDropdownField = useMemo(() => {
    return (form?.fields || []).find(f => f.type === 'organisation_dropdown');
  }, [form?.fields]);

  // The organisation the SUBMISSION will carry (Task #3498): must mirror
  // buildSubmissionPayload's resolution exactly, because the membership fee
  // quote and the payment-create both key off prefill_organization_id —
  // priority: prefill org, then org-pipeline dropdown, then standalone
  // org dropdown.
  const resolvedOrgIdForSubmission = useMemo(() => {
    if (applicantContinuationGrant?.organization_id) {
      return applicantContinuationGrant.organization_id;
    }
    return resolveFormSubmissionOrganizationId({
      prefillOrganizationId: effectiveOrgIdForCapacity,
      pipelineSourceFieldId: orgCapacityConfig?.sourceFieldId,
      fields: form?.fields,
      submissionData: formValues,
    });
  }, [applicantContinuationGrant?.organization_id, effectiveOrgIdForCapacity, orgCapacityConfig?.sourceFieldId, formValues, form?.fields]);

  // A verified capability is scoped to exactly one organisation. Pin any
  // organisation selector used by either the legacy or pipeline path so the
  // visible answer agrees with the server-authoritative submission scope.
  useEffect(() => {
    const organizationId = applicantContinuationGrant?.organization_id;
    if (!organizationId) return;
    // A uniqueness mapping can contain a name or custom key, not a record ID.
    // Only reference selectors may be pinned; grant authority is carried
    // separately by resolvedOrgIdForSubmission above.
    const fieldIds = new Set(
      [orgCapacityConfig?.sourceFieldId, orgDropdownField?.id].filter(id =>
        id && form?.fields?.some(field =>
          field.id === id && field.type === 'organisation_dropdown'
        )
      )
    );
    if (!fieldIds.size) return;
    setFormValues(previous => {
      const updates = {};
      for (const id of fieldIds) {
        if (previous[id] !== organizationId) updates[id] = organizationId;
      }
      return Object.keys(updates).length ? { ...previous, ...updates } : previous;
    });
  }, [applicantContinuationGrant?.organization_id, formValues, form?.fields, orgCapacityConfig?.sourceFieldId, orgDropdownField?.id]);

  const applicantContinuationError = useMemo(() => {
    if (legacyPublicApplication) return null;
    if (applicantVerificationActive && applicantVerification.isError) {
      return 'This secure applicant link is invalid or has expired. Ask an administrator for a fresh secure applicant link.';
    }
    if (applicantContinuationGrant
      && urlPrefillOrgId
      && urlPrefillOrgId !== applicantContinuationGrant.organization_id) {
      return 'This secure applicant link belongs to a different organisation. Use the original link, or ask an administrator for a fresh one.';
    }
    // Explicit continuation policy gates the complete form. Legacy forms are
    // blocked dynamically only when this response actually targets an
    // existing organisation; reference-only and Not-listed/new paths remain
    // usable without an applicant capability.
    const explicitlyGated = form?.mutation_access_policy?.mode === 'applicant_continuation';
    if (publicExistingOrganizationUpdate
      && form?.mutation_access_policy?.mode !== 'legacy_public_application'
      && (explicitlyGated || !!resolvedOrgIdForSubmission)
      && !applicantContinuationGrant
      && !(applicantVerificationActive && applicantVerification.isPending)
      && !isDraftLoading) {
      return 'Updating an existing organisation requires a fresh secure applicant link or an authorised login. You can still save this form as a draft.';
    }
    return null;
  }, [
    applicantContinuationGrant,
    legacyPublicApplication,
    applicantVerification.isError,
    applicantVerification.isPending,
    applicantVerificationActive,
    form?.mutation_access_policy?.mode,
    isDraftLoading,
    publicExistingOrganizationUpdate,
    resolvedOrgIdForSubmission,
    urlPrefillOrgId,
  ]);

  // Get the selected org ID from form dropdown, URL prefill, or the
  // logged-in user's own organisation. The third path matters so that a
  // logged-in member submitting a form with a domain-restricted email field
  // also sees the friendly "a guest account will be created…" message when
  // their org accepts guests, instead of an outright domain error.
  const selectedOrgId = useMemo(() => {
    // First priority: org selected in the organisation_dropdown field
    if (orgDropdownField && formValues[orgDropdownField.id]) {
      return formValues[orgDropdownField.id];
    }
    // Second priority: prefilled org from URL (for organization prefill source)
    if (prefillOrgId) {
      return prefillOrgId;
    }
    // Third priority: the logged-in user's own organisation
    if (organizationInfo?.id) {
      return organizationInfo.id;
    }
    return null;
  }, [orgDropdownField, formValues, prefillOrgId, organizationInfo?.id]);

  // Fetch the selected organization for domain validation (uses public endpoint for unauthenticated access)
  const { data: selectedOrg } = useQuery({
    queryKey: ['selected-org-for-validation', selectedOrgId],
    queryFn: async () => await publicClient.getOrganizationDomains(selectedOrgId) || null,
    enabled: !certificateGrant && !!selectedOrgId && !!rawForm && !formAccess.restricted,
    staleTime: 5 * 60 * 1000 // Cache for 5 minutes
  });

  // Compute effective organization for email domain validation
  // Priority: selected org from form > prefill org > logged-in user's org
  const effectiveOrganizationInfo = useMemo(() => {
    if (certificateGrant) return null;
    return selectedOrg || prefillOrg || organizationInfo;
  }, [certificateGrant, selectedOrg, prefillOrg, organizationInfo]);

  // Effective guest-access info for the selected org (only set when an org is
  // actually selected via the form's org dropdown or URL prefill). Used by
  // FormRenderer to bypass the verified-domain check with a friendly message
  // when the org accepts guests. Normalised to a stable shape so FormRenderer
  // doesn't depend on the public endpoint's wire format.
  const selectedOrgGuestAccess = useMemo(() => {
    const ga = selectedOrg?.guest_access;
    if (!ga) return null;
    return {
      accepts_guests: !!ga.enabled,
      enforced: !!ga.enforced,
      unlimited: !!ga.unlimited,
      default_period_days: ga.period_days ?? null,
    };
  }, [selectedOrg]);

  const { data: prefillMemberCustomValuesData, isLoading: memberCustomValuesLoading, ...memberCustomPrefillQuery } = useQuery({
    queryKey: ['prefill-member-custom-values', prefillMemberId, !!memberInfo],
    queryFn: async () => {
      if (memberInfo) {
        const values = await base44.entities.MemberPreferenceValue.list({
          filter: { member_id: prefillMemberId }
        });
        return values || [];
      }
      return prefillMemberData?.customValues || [];
    },
    enabled: !!prefillMemberId && form?.prefill_source === 'member' && (!!memberInfo || !!prefillMemberData)
  });
  const prefillMemberCustomValues = prefillMemberCustomValuesData || EMPTY_FORM_COLLECTION;

  // Prefill: Fetch org custom field values (either from direct org prefill or from member's org)
  // Uses public endpoint to support unauthenticated form viewing
  const effectiveOrgIdForCustomFields = form?.prefill_source === 'organization' 
    ? prefillOrgId 
    : memberSourceOrgId;
  
  const { data: prefillOrgCustomValuesData, isLoading: orgCustomValuesLoading, ...orgCustomPrefillQuery } = useQuery({
    queryKey: ['prefill-org-custom-values', effectiveOrgIdForCustomFields],
    queryFn: async () => publicClient.getOrganizationPreferenceValues(effectiveOrgIdForCustomFields),
    enabled: !!effectiveOrgIdForCustomFields && form?.prefill_source && form.prefill_source !== 'none'
  });
  const prefillOrgCustomValues = prefillOrgCustomValuesData || EMPTY_FORM_COLLECTION;

  // Track if prefill has been applied to prevent overwriting user edits
  const [prefillApplied, setPrefillApplied] = useState(false);
  const bookingPrefillExpected = !certificateGrant && shouldFetchViewerBookingPrefill({
    prefillSource: form?.prefill_source,
    urlBookingId: prefillBookingId,
    authResolved,
    viewerMemberId: memberInfo?.id,
    formSlug: form?.slug || formSlug,
  });
  const entityPrefillExpected = !certificateGrant && (
    (form?.prefill_source === 'member' && !!prefillMemberId)
    || (form?.prefill_source === 'organization' && !!prefillOrgId)
    || (form?.prefill_source === 'booking' && (!!prefillBookingId || bookingPrefillExpected))
  );
  const entityPrefillState = initialPrefillState({
    expected: entityPrefillExpected,
    applied: prefillApplied,
    initialized: defaultsInitialized && String(defaultsInitializedFormId) === String(form?.id),
    queries: [
      { required: form?.prefill_source === 'member' && !!prefillMemberId, query: { ...memberPrefillQuery, refetch: retryPrefillMember }, label: 'member details' },
      { required: form?.prefill_source === 'member' && !!prefillMemberId && (!!memberInfo || !!prefillMemberData), query: memberCustomPrefillQuery, label: 'member custom fields' },
      { required: form?.prefill_source === 'member' && !!memberSourceOrgId, query: memberOrgPrefillQuery, label: 'member organisation' },
      { required: form?.prefill_source === 'organization' && !!prefillOrgId, query: orgPrefillQuery, label: 'organisation details' },
      { required: !!effectiveOrgIdForCustomFields && ['member', 'organization'].includes(form?.prefill_source), query: orgCustomPrefillQuery, label: 'organisation custom fields' },
      { required: form?.prefill_source === 'booking' && !!prefillBookingId, query: explicitBookingQuery, label: 'booking details' },
      { required: bookingPrefillExpected, query: viewerBookingQuery, label: 'your booking' },
    ],
  });
  const memberAffiliationEnabled = form?.member_affiliation_enabled === true;
  const [affiliationSubmissionStatus, setAffiliationSubmissionStatus] = useState(null);
  const memberAffiliations = useMemberAffiliations({
    formId: form?.id,
    tenantId: memberInfo?.tenant_id || memberInfo?.organization?.tenant_id,
    principalId: memberInfo?.id,
    enabled: memberAffiliationEnabled && authResolved && !formAccess.restricted,
    requireActive: true,
    // Fresh affiliations win over initial defaults, draft and entity prefill.
    // Later reactive/conditional prefill must not write these managed fields.
    ready: authResolved && defaultsInitialized
      && String(defaultsInitializedFormId) === String(form?.id)
      && (!draftToken || draftLoaded) && (!entityPrefillExpected || prefillApplied),
    setFormValues,
  });
  
  // Track if boolean defaults have been initialized for this form
  const reactivePrefillState = useFormFieldPrefill({
    form,
    formSlug: form?.slug || formSlug,
    formValues,
    setFormValues,
    enabled: !certificateGrant && !!form && !formAccess.restricted && defaultsInitialized
      && String(defaultsInitializedFormId) === String(form?.id)
      && (!draftToken || draftLoaded),
    protectedFieldIds: [
      ...memberAffiliations.managedFieldIds,
      ...Object.keys(transitionInitialValues || {}),
      ...Object.keys(draftData?.draft?.draft_data || {}),
      ...(transitionRestoreNavigation ? (form?.fields || []).map(field => field.id) : []),
    ],
  });
  const conditionalPrefillState = useConditionalFormFieldPrefillState({
    form,
    formSlug: form?.slug || formSlug,
    formValues,
    enabled: !certificateGrant && !!form && !formAccess.restricted && defaultsInitialized && (!draftToken || draftLoaded),
  });
  const conditionalPrefillValues = conditionalPrefillState.values;
  
  // Reset page navigation state when form changes
  useEffect(() => {
    setCurrentPageIndex(transitionRestoreNavigation?.currentPageIndex ?? 0);
    setCurrentStep(transitionRestoreNavigation?.currentStep ?? 0);
    setSubmitted(false);
    setAffiliationSubmissionStatus(null);
    setPrefillApplied(!!transitionRestoreNavigation);
    invitationInitializedRef.current = null;
    invitationEditedFieldsRef.current = new Set();
    setDefaultsInitialized(false);
    setDefaultsInitializedFormId(null);
    const isTransitionDestination = !!loadedForm?.id && String(form?.id) !== String(loadedForm.id);
    setDraftLoaded(isTransitionDestination);
    if (isTransitionDestination) {
      setResumeToken(null);
      setShowResumeLink(false);
      setResumeLinkCopied(false);
    }
    setFormValues(transitionInitialValues || {});
  }, [form?.id, transitionInitialValues, transitionRestoreNavigation]);
  
  // Initialize all fields with their default values
  // This runs after reset and sets the flag to allow prefill to proceed
  useEffect(() => {
    if (!form?.fields || defaultsInitialized) return;
    
    const fieldDefaults = usesSharedSurveyRules(form) ? nativeDefaults(form) : {};
    for (const field of usesSharedSurveyRules(form) ? [] : form.fields) {
      // Boolean fields - use default_value or false
      if (field.type === 'boolean') {
        fieldDefaults[field.id] = field.default_value === true ? true : false;
        continue;
      }
      
      // Terms conditions - always start unchecked
      if (field.type === 'terms_conditions') {
        fieldDefaults[field.id] = false;
        continue;
      }
      
      // Country fields - use default_country if set; resolve ISO code → display
      // name so that rule comparisons (which use the display name that the
      // combobox stores on user-selection) work correctly on untouched forms.
      if (field.type === 'country' && field.default_country) {
        const resolvedName = COUNTRIES.find(c => c.code === field.default_country)?.name || field.default_country;
        fieldDefaults[field.id] = resolvedName;
        continue;
      }
      
      // Countries (multi-select) fields - use default_countries if set; resolve
      // each ISO code to its display name for rule-evaluation parity.
      if (field.type === 'countries' && field.default_countries?.length > 0) {
        const resolvedNames = field.default_countries.map(
          code => COUNTRIES.find(c => c.code === code)?.name || code
        );
        fieldDefaults[field.id] = resolvedNames;
        continue;
      }
      
      // All other field types - use default_value if set
      if (field.default_value !== undefined && field.default_value !== null && field.default_value !== '') {
        fieldDefaults[field.id] = field.default_value;
        continue;
      }
      
      // Hidden fields need to be initialized even without default_value
      // so that set_value rules can populate them
      if ((field.starts_hidden === true || field.starts_hidden === 'true')) {
        fieldDefaults[field.id] = '';
      }
    }
    
    if (Object.keys(fieldDefaults).length > 0) {
      setFormValues(prev => ({ ...fieldDefaults, ...prev }));
    }
    setDefaultsInitialized(true);
    setDefaultsInitializedFormId(String(form.id));
  }, [form?.id, form?.fields, defaultsInitialized]);

  // Apply draft data when loaded - must wait for defaults to be initialized first
  // This ensures draft values override any defaults, not the other way around
  useEffect(() => {
    if (draftData?.success && draftData?.draft?.draft_data && !draftLoaded && defaultsInitialized) {
      setFormValues(prev => ({ ...prev, ...draftData.draft.draft_data }));
      if (draftData.draft.current_page_index) {
        setCurrentPageIndex(draftData.draft.current_page_index);
      }
      setDraftLoaded(true);
      // Mark prefill as applied so it doesn't overwrite draft values
      setPrefillApplied(true);
      if (draftData.schema_changed) {
        setSchemaChanged(true);
        setSchemaChangeMessage(draftData.message);
      }
      toast.success('Your saved progress has been restored');
    }
  }, [draftData, draftLoaded, defaultsInitialized]);

  const confirmInvitationAttendee = useMutation({
    mutationFn: () => publicClient.confirmSurveyAttendee(assignmentToken, certificateGrant),
    onSuccess: (payload) => {
      if (!payload?.form || !payload.invitation_prefill) {
        toast.error('Member details are not available for this invitation.');
        return;
      }
      if (payload.form.id !== form?.id
        || payload.form.survey_settings?.current_version !== form?.survey_settings?.current_version) {
        toast.error('This survey has changed. Save your answers and reopen the invitation to use the latest version.');
        return;
      }
      queryClient.setQueryData(
        ['public-survey-assignment', assignmentToken, memberInfo?.id || null, 'invitation'],
        { ...payload.form, __assignment: payload },
      );
      toast.success('Your member details are available. Please check your answers.');
    },
    onError: (error) => toast.error(error.message || 'Unable to use your member details.'),
  });

  // Apply each server payload once; confirmation may supply additional fields.
  useEffect(() => {
    const payload = assignmentMeta?.invitation_prefill;
    if (!certificateGrant || !payload || !defaultsInitialized
      || String(defaultsInitializedFormId) !== String(form?.id)
      || (draftToken && !draftLoaded) || invitationInitializedRef.current === payload) return;
    invitationInitializedRef.current = payload;
    const protectedIds = [
      ...invitationEditedFieldsRef.current,
      ...Object.keys(draftData?.draft?.draft_data || {}),
      ...Object.keys(transitionInitialValues || {}),
    ];
    setFormValues(previous => mergeSurveyInvitationPrefill(previous, payload, form.fields, protectedIds));
    if (payload.unavailable?.length) {
      toast.warning('Some details could not be safely prefilled. Please check and complete the remaining fields.');
    }
  }, [certificateGrant, assignmentMeta?.invitation_prefill, defaultsInitialized,
    defaultsInitializedFormId, form?.id, draftToken, draftLoaded, draftData, transitionInitialValues]);

  // Ordinary member/query-id prefill is independent of invitation authority.
  // Must wait for defaultsInitialized to ensure boolean defaults are set first
  // Get the effective org entity (direct prefill org or member's org)
  const effectiveOrgEntity = form?.prefill_source === 'organization' ? prefillOrg : (prefillMemberOrg || prefillOrg);
  
  useEffect(() => {
    if (certificateGrant) return;
    if (!form || !form.prefill_source || form.prefill_source === 'none') return;
    if (!defaultsInitialized) return;
    if (prefillApplied) return;
    if (!entityPrefillState.ready) return;
    
    if (draftToken && !draftLoaded) {
      return;
    }
    
    // Wait for BOTH member and organisation custom values before applying —
    // the entity can resolve first (e.g. member loads before the member-org
    // custom-values query settles), and applying then would latch
    // prefillApplied and permanently skip custom-field prefills.
    // authenticated:true because FormView's custom-value queries also run for
    // anonymous viewers via the public endpoints.
    if (shouldWaitForPrefillCustomValues({
      prefillSource: form.prefill_source,
      authenticated: true,
      memberId: prefillMemberId,
      orgIdForCustomFields: effectiveOrgIdForCustomFields,
      memberCustomValuesLoading,
      orgCustomValuesLoading,
    })) {
      return;
    }

    // Task #3357: also wait while an org-entity fetch that will feed
    // `org:`-mapped fields is still in flight, so the effect can't latch
    // before the organisation resolves.
    if (shouldWaitForPrefillOrgEntity({
      prefillSource: form.prefill_source,
      form,
      effectiveOrgId: form.prefill_source === 'organization' ? prefillOrgId : memberSourceOrgId,
      orgEntityLoading: form.prefill_source === 'organization' ? prefillOrgLoading : memberOrgLoading,
    })) {
      return;
    }
    
    if (form.prefill_source === 'booking' && bookingPrefillLoading) {
      return;
    }
    
    // Resolve entities based on prefill source
    let memberEntity, orgEntity, activeMemberCustomValues, activeOrgCustomValues;
    
    if (form.prefill_source === 'booking') {
      // A successful viewer lookup may legitimately contain no booking for a
      // non-event form. Let the empty-primary-entity branch settle the barrier
      // without writing answers; the separate noBooking render gate still
      // denies event-linked forms whose viewer has no qualifying booking.
      memberEntity = prefillBookingMember;
      orgEntity = prefillBookingOrg;
      activeMemberCustomValues = prefillBookingMemberCustomValues;
      activeOrgCustomValues = prefillBookingOrgCustomValues;
    } else {
      memberEntity = prefillMember;
      orgEntity = effectiveOrgEntity;
      activeMemberCustomValues = prefillMemberCustomValues;
      activeOrgCustomValues = prefillOrgCustomValues;
    }
    
    const primaryEntity = form.prefill_source === 'member' ? memberEntity 
      : form.prefill_source === 'organization' ? orgEntity 
      : prefillBooking;
    if (!primaryEntity) {
      if (entityPrefillExpected) setPrefillApplied(true);
      return;
    }
    
    const newValues = {};
    const categoryValues = buildMemberResourceCategoryPrefillValues({
      form,
      memberResourceCategorySelections: prefillMemberData?.resourceCategorySelections || [],
    });
    Object.assign(newValues, categoryValues);
    for (const field of (form.fields || [])) {
      if (field.type === 'organisation_dropdown') {
        if (form.prefill_source === 'organization' && prefillOrgId) {
          newValues[field.id] = prefillOrgId;
        } else if (form.prefill_source === 'member' && (memberEntity?.organization_id || memberSourceOrgId)) {
          newValues[field.id] = memberEntity?.organization_id || memberSourceOrgId;
        } else if (form.prefill_source === 'booking') {
          const orgId = prefillBooking?.organization_id || prefillBookingMember?.organization_id;
          if (orgId) newValues[field.id] = orgId;
        }
        continue;
      }

      if (field.type === 'organisation_group_dropdown') {
        const groupId = prefillBookingData?.organizationGroupId
          || memberEntity?.organization_group_id
          || orgEntity?.organization_group_id;
        if (groupId) newValues[field.id] = groupId;
        continue;
      }

      // Saved member resource-category associations are authoritative for
      // category fields. Do not let a legacy prefill_field overwrite them.
      if (form.prefill_source === 'member'
        && ['category_multiselect', 'resource_categories', 'category_dropdown'].includes(field.type)) {
        continue;
      }
      
      if (!field.prefill_field) continue;
      
      const prefillField = field.prefill_field;
      let value = null;
      
      if (prefillField.startsWith('booking:')) {
        const fieldName = prefillField.replace('booking:', '');
        value = prefillBooking?.[fieldName];
      } else if (prefillField.startsWith('member:')) {
        const fieldName = prefillField.replace('member:', '');
        value = memberEntity?.[fieldName];
      } else if (prefillField.startsWith('org:')) {
        const fieldName = prefillField.replace('org:', '');
        value = orgEntity?.[fieldName];
      } else if (prefillField.startsWith('member_custom:')) {
        const customFieldId = prefillField.replace('member_custom:', '');
        const cfv = activeMemberCustomValues.find(v => v.field_id === customFieldId);
        value = parseCustomFieldValue(cfv, field.type);
      } else if (prefillField.startsWith('org_custom:')) {
        const customFieldId = prefillField.replace('org_custom:', '');
        const cfv = activeOrgCustomValues.find(v => v.field_id === customFieldId);
        value = parseCustomFieldValue(cfv, field.type);
      } else if (prefillField.startsWith('custom:')) {
        const customFieldId = prefillField.replace('custom:', '');
        const customValues = form.prefill_source === 'member' ? activeMemberCustomValues : activeOrgCustomValues;
        const cfv = customValues.find(v => v.field_id === customFieldId);
        value = parseCustomFieldValue(cfv, field.type);
      } else {
        value = primaryEntity?.[prefillField];
      }
      
      if (value !== null && value !== undefined) {
        newValues[field.id] = value;
      }
    }
    if (Object.keys(newValues).length > 0) {
      setFormValues(prev => {
        const merged = { ...prev };
        for (const [key, value] of Object.entries(newValues)) {
          const field = form.fields?.find(f => f.id === key);
          if (field?.type === 'organisation_group_dropdown'
            && hasGroupInitialSelectionAnswer(field, prev, prev[key])) continue;
          if (field?.type === 'boolean') {
            merged[key] = value;
          } else if (prev[key] === undefined || prev[key] === '' || prev[key] === null) {
            merged[key] = value;
          }
        }
        return merged;
      });
    }
    // Latch even when nothing matched: the target entity and custom values
    // have settled, so an empty result is final. Without this, a later query
    // refetch could re-run prefill and overwrite values the user has since
    // edited.
    setPrefillApplied(true);
  }, [form, prefillMember, prefillMemberData?.resourceCategorySelections, effectiveOrgEntity, prefillMemberCustomValues, prefillOrgCustomValues, prefillApplied, defaultsInitialized, prefillOrgId, prefillMemberId, memberSourceOrgId, memberOrgLoading, prefillOrgLoading, effectiveOrgIdForCustomFields, orgCustomValuesLoading, memberCustomValuesLoading, draftToken, draftLoaded, prefillBooking, prefillBookingMember, prefillBookingOrg, prefillBookingMemberCustomValues, prefillBookingOrgCustomValues, bookingPrefillLoading, entityPrefillState.ready, entityPrefillExpected]);

  // Duplicate-submission guard: shared per-session idempotency key (sent on
  // every attempt, rotated only after a successful submit).
  const { getIdempotencyKey, rotateIdempotencyKey } = useSubmissionIdempotencyKey();
  const departmentCurrentSet = useDepartmentCurrentSet({
    form,
    departmentId: selectedCurrentSetDepartment,
    principalId: memberInfo?.id,
    formValues,
    setFormValues,
    ready: authResolved && defaultsInitialized && (!draftToken || draftLoaded),
    onDepartmentSelect: selectCurrentSetDepartment,
  });
  const departmentCurrentSetBlocked = currentSetSaveBlocked({
    enabled: departmentCurrentSet.active,
    departmentId: departmentCurrentSet.departmentId,
    loading: departmentCurrentSet.loading,
    error: departmentCurrentSet.error,
    currentSet: departmentCurrentSet.currentSet,
    sectionIds: departmentCurrentSet.sectionIds,
    acknowledgements: departmentCurrentSet.acknowledgements,
    baselineReady: departmentCurrentSet.baselineReady,
  });
  const draftPrefillState = {
    pending: !!draftToken && !draftLoaded,
    error: draftToken && !draftLoaded && !draftQuery.isFetching && (draftFetchError || (draftData && (!draftData.success || !draftData.draft?.draft_data))) ? {
      message: "We couldn't restore your saved progress. Please retry loading your draft.",
      retry: () => draftQuery.refetch(),
    } : null,
  };
  const departmentPrefillRequired = departmentCurrentSet.active && !!departmentCurrentSet.departmentId && !!memberInfo?.id;
  const prefillState = combinePrefillStates(
    entityPrefillState, reactivePrefillState, conditionalPrefillState, draftPrefillState,
    memberAffiliations,
    { pending: departmentPrefillRequired && !departmentCurrentSet.baselineReady,
      error: departmentPrefillRequired && departmentCurrentSet.error ? {
        message: departmentCurrentSet.error.message || "We couldn't load current Department data.",
        retry: departmentCurrentSet.retry,
      } : null },
    { pending: !!certificateGrant && !!assignmentMeta?.invitation_prefill
      && (!defaultsInitialized || invitationInitializedRef.current !== assignmentMeta.invitation_prefill) },
    { pending: applicantVerificationActive && !applicantContinuationGrant && !applicantVerification.isError },
  );
  const prefillLockRef = useRef(false);
  prefillLockRef.current = prefillState.locked || isTransitioning;
  const groupInitialSelectionReady = groupInitialSelectionSurfaceReady({
    form,
    initialized: defaultsInitialized,
    initializedFormId: defaultsInitializedFormId,
    authResolved,
    draftToken,
    draftLoaded,
    prefillExpected: !certificateGrant && (
      (form?.prefill_source === 'member' && !!prefillMemberId)
      || (form?.prefill_source === 'organization' && !!prefillOrgId)
      || (form?.prefill_source === 'booking' && !!(prefillBookingId || memberInfo || prefillBooking))
    ),
    prefillApplied,
    currentSetPending: departmentCurrentSet.active && (!departmentCurrentSet.baselineReady || !!departmentCurrentSet.error),
    blocked: formAccess.restricted || submitted
      || (!!certificateGrant && invitationInitializedRef.current !== assignmentMeta?.invitation_prefill),
  });

  // Per-submission side-effect runs (emails, field mappings), keyed by
  // submission id. When the server collapses a double submission and returns
  // the SAME row to both callbacks, only the first callback to claim the id
  // runs the side effects; the other awaits that run before showing the
  // success UI/redirect. Exactly-once: never twice (duplicate emails) and
  // never zero times (duplicate response arriving before the original one).
  const submissionSideEffectRunsRef = useRef(new Map());

  const submitFormMutation = useMutation({
    mutationFn: async (submissionData) => {
      if (sessionReadOnly) throw new Error(sessionFeedback?.message || "This survey is not open for responses.");
      if (prefillLockRef.current) throw new Error('Please wait for your form data before submitting.');
      // Use the shared authenticated public client. Besides preserving session
      // cookies for current-set authorization, it resolves custom-domain
      // tenants consistently with EmbedForm and the canvas form surface.
      const result = await publicClient.submitForm({
        ...anonymousSurveySubmissionPayload(form, submissionData),
        ...(urlParams.get('award_id') && { award_id: urlParams.get('award_id') }),
        ...(assignmentToken
          && String(form?.id || '') === String(loadedForm?.id || '')
          && { assignment_token: assignmentToken }),
        ...(certificateGrant
          && String(form?.id || '') === String(loadedForm?.id || '')
          && { certificate_survey_grant: certificateGrant }),
        idempotency_key: getIdempotencyKey(),
      });
      if (departmentCurrentSet.active && !currentSetCommitConfirmed(result)) {
        throw new Error('Current Department data has not been confirmed as saved. Retry or reload and review it before continuing.');
      }
      if (memberAffiliationEnabled && !affiliationCommitConfirmed(result)) {
        throw new Error('Your affiliation update has not been confirmed. Your answers have been kept. Retry submitting before leaving this page.');
      }
      return result;
    },
    onSuccess: async (submissionResult) => {
      setAffiliationSubmissionStatus(submissionResult?.member_affiliations?.status || null);
      const submissionId = submissionResult?.id || null;

      // Finalize the UI exactly once per callback: rotate the idempotency
      // key so a legitimate NEW submission from this page load isn't
      // collapsed into this one, then show success/redirect.
      const finalize = () => {
        if (certificateGrant && (submissionId || submissionResult?.completion_recorded)) {
          try {
            window.sessionStorage.removeItem(`certificate-survey:${window.location.pathname}`);
            window.sessionStorage.setItem(`certificate-survey-completed:${window.location.pathname}`, '1');
          } catch { /* Submission is already durable; keep the success UI. */ }
        }
        queryClient.invalidateQueries({ queryKey: ['form-by-slug'] });
        rotateIdempotencyKey();
        setSubmitted(true);
        const redirectTarget = resolveRedirectTarget(form, formValues);
        if (redirectTarget) {
          setTimeout(() => {
            window.location.href = redirectTarget;
          }, 2000);
        }
      };

      // Exactly-once side effects: when the server collapses a double
      // submission, both callbacks receive the SAME submission id (the
      // second with a `duplicate: true` marker). Whichever callback claims
      // the id first runs the side effects; the other awaits that run so
      // the redirect can't fire while the email call is still in flight.
      const existingRun = submissionId
        ? submissionSideEffectRunsRef.current.get(submissionId)
        : null;
      if (existingRun) {
        try {
          await existingRun;
        } catch {
          // Side-effect failures never block the success UI.
        }
        finalize();
        return;
      }

      if (isEnhancedAnonymousSurvey(form)) {
        finalize();
        return;
      }
      const runSideEffects = async () => {
      let createdMemberId = submissionResult?.created_member_id || null;
      let createdOrganizationId = submissionResult?.created_organization_id || null;
      
      if (memberInfo) {
        if (form && !isProtectedDepartmentForm(form)) {
          try {
            await base44.entities.Form.update(form.id, {
              submission_count: (form.submission_count || 0) + 1
            });
          } catch {}
        }
        
        const hasEntityPipelines = (form?.entity_pipelines?.members?.length > 0) || (form?.entity_pipelines?.organisations?.length > 0);
        if (!hasEntityPipelines && !memberAffiliationEnabled) {
          const hasMappings = form?.fields?.some(f => f.custom_field_id);
          if (hasMappings) {
            try {
              const response = await fetch('/api/forms/process-field-mappings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  form_values: formValues,
                  fields: form.fields
                })
              });
              await response.text().catch(() => '');
            } catch (error) {
              reportFormViewError('Field mapping failed', error);
            }
          }
        }
      }
      
      // Send submission email if configured
      // ALWAYS call the server endpoint for diagnostic logging (server decides if email is configured)
      try {
        const emailPayload = {
          form_id: form.id,
          submission_id: submissionResult?.id,
          form_values: formValues,
          fields: form.fields,
          created_member_id: createdMemberId,
          created_organization_id: createdOrganizationId,
          _debug_form_email_config: {
            hasSubmissionEmails: !!form?.submission_emails,
            submissionEmailsCount: form?.submission_emails?.length || 0,
            submissionEmailsValue: form?.submission_emails || null,
            legacyTemplateId: form?.submission_email_template_id || null,
            legacyRecipient: form?.submission_email_recipient || null
          }
        };
        
        const emailResponse = await fetch('/api/forms/send-submission-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(emailPayload)
        });
        await emailResponse.text().catch(() => '');
      } catch (error) {
        reportFormViewError('Submission email failed', error);
      }
      };

      // Claim the submission id BEFORE awaiting so a concurrently-arriving
      // duplicate callback finds the run and awaits it instead of re-running.
      const run = runSideEffects();
      if (submissionId) {
        submissionSideEffectRunsRef.current.set(submissionId, run);
      }
      try {
        await run;
      } catch (error) {
        reportFormViewError('Post-submit processing failed', error);
      }
      finalize();
    },
    onError: (error) => {
      reportFormViewError('Submission failed', error);
      if (error.status === 409 && error.errorData?.code === 'BUNDLE_UNAVAILABLE') {
        setSubmissionIdentityRequired(false);
        setSubmissionError('That bundle is no longer available. Your other answers have been kept. Please choose again.');
        return;
      }
      if (isRespondentSignInRequiredError(error)) {
        setSubmissionError(RESPONDENT_SIGN_IN_SUBMIT_MESSAGE);
        setSubmissionIdentityRequired(true);
        return;
      }
      if (isRespondentEmailOrSignInRequiredError(error)) {
        setSubmissionIdentityRequired(true);
        setSubmissionError(respondentIdentityRequiredSubmitMessage({
          anonymous: surveyIsAnonymousSettings(form?.survey_settings),
          hasEmailField: surveyHasEmailField(form?.fields),
        }));
        return;
      }
      setSubmissionIdentityRequired(false);
      const cleanMessage = stripPublicApiErrorPrefix(error?.message);
      setSubmissionError(memberOwnerRequired(error)
        ? `This member record already exists. Sign in as its owner and submit again.${form?.allow_save_continue_later !== false ? ' If you have unsaved answers, save a draft before leaving this page.' : ' Unsaved answers may be lost when leaving this page.'}`
        : cleanMessage || 'Failed to submit form');
    }
  });

  // Helper to evaluate a single condition
  const evaluateSingleCondition = (triggerValue, operator, value, debugInfo = {}) => {
    // LMIC operators on country fields (Task #3477) — compared against the
    // tenant LMIC list delivered with the form payload.
    const lmicResult = evaluateLmicCondition(triggerValue, operator, form?.lmic_country_codes);
    if (lmicResult !== undefined) return lmicResult;
    // Defensive: if a country field value was seeded as an ISO-2 code (e.g.
    // from a legacy in-flight session or server-side code path), resolve it to
    // the display name so comparisons against names like "United Kingdom" work.
    if (typeof triggerValue === 'string' && /^[A-Z]{2}$/.test(triggerValue)) {
      const resolved = COUNTRIES.find(c => c.code === triggerValue)?.name;
      if (resolved) triggerValue = resolved;
    }
    // Survey Score answers ({score}/{na}) + numeric operators (Task #3330)
    const scoreResult = evaluateScoreCondition(triggerValue, operator, value);
    if (scoreResult !== undefined) return scoreResult;
    const conditionField = form?.fields?.find(field => field.id === debugInfo.fieldId);
    const parentFieldId = conditionField?.type === 'relationship_dropdown'
      ? conditionField.parent_field_id
      : null;
    const relationshipEmpty = !!parentFieldId
      && emptyRelationshipParentValues[conditionField.id] === formValues[parentFieldId];
    return evaluateFormLogicCondition(triggerValue, operator, value, { relationshipEmpty });
  };

  // Helper to evaluate all conditions in a rule with AND/OR logic
  const evaluateRuleConditions = (rule, formValues) => {
    // Check for legacy format FIRST - single trigger_field_id takes precedence for backward compat
    // This handles forms saved before the conditions array was introduced
    if (rule.trigger_field_id && (!rule.conditions || !Array.isArray(rule.conditions) || rule.conditions.length === 0)) {
      const triggerValue = formValues[rule.trigger_field_id];
      const result = evaluateSingleCondition(triggerValue, rule.operator, rule.value, {
        ruleId: rule.id,
        fieldId: rule.trigger_field_id,
        format: 'legacy',
      });
      return result;
    }
    
    // New format: rule has conditions array
    if (rule.conditions && Array.isArray(rule.conditions) && rule.conditions.length > 0) {
      const logic = rule.logic || 'and';
      
      const results = rule.conditions.map((condition, idx) => {
        if (!condition.field_id) {
          return false;
        }
        const triggerValue = formValues[condition.field_id];
        return evaluateSingleCondition(triggerValue, condition.operator, condition.value, { 
          ruleId: rule.id, 
          conditionIdx: idx, 
          fieldId: condition.field_id,
          format: 'new'
        });
      });
      
      // AND logic: all conditions must be true
      // OR logic: at least one condition must be true
      let finalResult;
      if (logic === 'and') {
        finalResult = results.every(r => r === true);
      } else {
        finalResult = results.some(r => r === true);
      }
      return finalResult;
    }
    return false;
  };

  // Backward-compatible wrapper for legacy code paths
  const evaluateCondition = (triggerValue, operator, value) => {
    return evaluateSingleCondition(triggerValue, operator, value);
  };

  const formPages = form?.pages || EMPTY_FORM_COLLECTION;
  const pageIdSet = useMemo(() => {
    return new Set(formPages.map(p => p.id));
  }, [formPages]);

  // Compute initial hidden fields from field.starts_hidden property
  // This property is set by FormBuilder when a 'show' rule targets the field
  // Fallback: Also check visibility_rules for legacy forms without starts_hidden
  const initialHiddenFieldIds = useMemo(() => {
    const hidden = new Set();
    
    // First, check field.starts_hidden (newer forms)
    // Handle both boolean true and string "true" for robustness
    for (const field of (form?.fields || [])) {
      if (field.starts_hidden === true || field.starts_hidden === 'true') {
        hidden.add(field.id);
      }
    }
    
    // Fallback: For legacy forms, compute from visibility_rules
    if (hidden.size === 0 && form?.visibility_rules?.length > 0) {
      for (const rule of form.visibility_rules) {
        if (rule.actions && Array.isArray(rule.actions)) {
          for (const action of rule.actions) {
            if (action.action_type === 'visibility' && action.field_states) {
              for (const [fieldId, state] of Object.entries(action.field_states)) {
                if (state.visible === true && !pageIdSet.has(fieldId)) {
                  hidden.add(fieldId);
                }
              }
            }
            else if (action.action_type === 'show' && action.target_field_ids?.length) {
              action.target_field_ids.forEach(id => hidden.add(id));
            }
          }
        }
        else if (rule.action === 'show' && rule.target_field_ids?.length) {
          rule.target_field_ids.forEach(id => hidden.add(id));
        }
      }
    }
    
    return hidden;
  }, [form?.fields, form?.visibility_rules, pageIdSet]);

  const initialHiddenPageIds = useMemo(() => {
    const hidden = new Set();
    for (const page of formPages) {
      if (page.starts_hidden === true || page.starts_hidden === 'true') {
        hidden.add(page.id);
      }
    }
    if (form?.visibility_rules?.length > 0) {
      for (const rule of form.visibility_rules) {
        if (rule.actions && Array.isArray(rule.actions)) {
          for (const action of rule.actions) {
            if (action.action_type === 'visibility' && action.field_states) {
              for (const [id, state] of Object.entries(action.field_states)) {
                if (state.visible === true && pageIdSet.has(id)) {
                  hidden.add(id);
                }
              }
            }
          }
        }
      }
    }
    return hidden;
  }, [formPages, form?.visibility_rules, pageIdSet]);

  // Evaluate visibility rules to determine which fields and pages should be hidden
  // Key principle: Fields with "show" rules START HIDDEN and only become visible when condition is met
  const { hiddenFieldIds, hiddenPageIds } = useMemo(() => {
    if (usesSharedSurveyRules(form)) {
      const hidden = new Set(nativeSurveyState(form, formValues).hiddenIds);
      return { hiddenFieldIds: new Set((form.fields || []).filter(f => hidden.has(f.id)).map(f => f.id)),
        hiddenPageIds: new Set((form.pages || []).filter(p => hidden.has(p.id)).map(p => p.id)) };
    }
    const hiddenFields = new Set(initialHiddenFieldIds);
    const hiddenPages = new Set(initialHiddenPageIds);
    
    if (!form?.visibility_rules || form.visibility_rules.length === 0) {
      if (hiddenPages.size > 0) {
        for (const field of (form?.fields || [])) {
          if (field.page_id && hiddenPages.has(field.page_id)) {
            hiddenFields.add(field.id);
          }
        }
      }
      return { hiddenFieldIds: hiddenFields, hiddenPageIds: hiddenPages };
    }
    
    const fieldVisibility = {};
    const pageVisibility = {};
    
    for (const rule of form.visibility_rules) {
      if (!rule.conditions?.length && !rule.trigger_field_id) continue;
      
      const conditionMet = evaluateRuleConditions(rule, formValues);

      if (rule.actions && Array.isArray(rule.actions)) {
        for (const action of rule.actions) {
          if (action.action_type === 'visibility' && action.field_states) {
            for (const [targetId, state] of Object.entries(action.field_states)) {
              const isPage = pageIdSet.has(targetId);
              const visMap = isPage ? pageVisibility : fieldVisibility;
              if (!visMap[targetId]) {
                visMap[targetId] = { showRules: [], hideRules: [] };
              }
              if (state.visible === true) {
                visMap[targetId].showRules.push(conditionMet);
              } else if (state.visible === false) {
                visMap[targetId].hideRules.push(conditionMet);
              }
            }
          }
          else if (action.action_type === 'show' || action.action_type === 'hide') {
            const targetIds = action.target_field_ids || [];
            targetIds.forEach(fieldId => {
              if (!fieldVisibility[fieldId]) {
                fieldVisibility[fieldId] = { showRules: [], hideRules: [] };
              }
              if (action.action_type === 'show') {
                fieldVisibility[fieldId].showRules.push(conditionMet);
              } else if (action.action_type === 'hide') {
                fieldVisibility[fieldId].hideRules.push(conditionMet);
              }
            });
          }
        }
      }
      else if (rule.target_field_ids?.length) {
        rule.target_field_ids.forEach(fieldId => {
          if (!fieldVisibility[fieldId]) {
            fieldVisibility[fieldId] = { showRules: [], hideRules: [] };
          }
          if (rule.action === 'show') {
            fieldVisibility[fieldId].showRules.push(conditionMet);
          } else if (rule.action === 'hide') {
            fieldVisibility[fieldId].hideRules.push(conditionMet);
          }
        });
      }
    }
    
    for (const [fieldId, { showRules, hideRules }] of Object.entries(fieldVisibility)) {
      const anyShowConditionMet = showRules.some(result => result === true);
      if (anyShowConditionMet) {
        hiddenFields.delete(fieldId);
      }
      const anyHideConditionMet = hideRules.some(result => result === true);
      if (anyHideConditionMet) {
        hiddenFields.add(fieldId);
      }
    }

    for (const [pageId, { showRules, hideRules }] of Object.entries(pageVisibility)) {
      const anyShowConditionMet = showRules.some(result => result === true);
      if (anyShowConditionMet) {
        hiddenPages.delete(pageId);
      }
      const anyHideConditionMet = hideRules.some(result => result === true);
      if (anyHideConditionMet) {
        hiddenPages.add(pageId);
      }
    }

    if (hiddenPages.size > 0) {
      for (const field of (form?.fields || [])) {
        if (field.page_id && hiddenPages.has(field.page_id)) {
          hiddenFields.add(field.id);
        }
      }
    }
    
    return { hiddenFieldIds: hiddenFields, hiddenPageIds: hiddenPages };
  }, [form?.visibility_rules, form?.fields, formValues, emptyRelationshipParentValues, initialHiddenFieldIds, initialHiddenPageIds, pageIdSet,
    form?.__assignment?.native_contract?.rulesVersion, form?.__assignment?.native_contract?.compatible]);

  const visiblePagesForClamp = useMemo(() => {
    return (form?.pages || []).filter(p => !hiddenPageIds.has(p.id));
  }, [form?.pages, hiddenPageIds]);

  useEffect(() => {
    if (visiblePagesForClamp.length > 0 && currentPageIndex >= visiblePagesForClamp.length) {
      setCurrentPageIndex(Math.max(0, visiblePagesForClamp.length - 1));
    }
  }, [visiblePagesForClamp, currentPageIndex]);

  const NON_INPUT_FIELD_TYPES = new Set(['instructions', 'image', 'section_header', 'heading', 'paragraph', 'divider', 'spacer', 'html', 'sales_cart_view']);

  const autoSubmitTimerRef = useRef(null);
  const lastPaymentFieldRef = useRef(null);
  const handleSubmitRef = useRef(null);

  // Task #944: Submitter "email me a copy" feature.
  // When form.allow_submitter_email_copy is true, the form renders an extra
  // block at the bottom with an email input + checkbox. If the checkbox is
  // ticked and the email is valid on submit, the server will email the
  // submitter a DOCX copy of their submission.
  const [submitterCopyEmail, setSubmitterCopyEmail] = useState("");
  const [submitterCopyRequested, setSubmitterCopyRequested] = useState(false);
  const isValidEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());
  const submitterCopyEmailInvalid = submitterCopyRequested && submitterCopyEmail.trim() !== '' && !isValidEmail(submitterCopyEmail);

  useEffect(() => {
    return () => {
      if (autoSubmitTimerRef.current) clearTimeout(autoSubmitTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!form || submitted || submitFormMutation.isPending) return;

    const allVisible = filterVisibleFields(form.fields);
    const paymentFields = allVisible.filter(f => f.type === 'membership_payment');
    if (paymentFields.length === 0) return;

    let sortedVisible = allVisible;
    const formPages = form.pages || [];
    if (formPages.length > 0 && form.layout_type === 'standard') {
      const pageOrder = {};
      formPages.forEach((p, i) => { pageOrder[p.id] = i; });
      sortedVisible = [...allVisible].sort((a, b) => {
        const aPage = a.page_id ? (pageOrder[a.page_id] ?? -1) : -1;
        const bPage = b.page_id ? (pageOrder[b.page_id] ?? -1) : -1;
        return aPage - bPage;
      });
    }

    const lastMeaningful = [...sortedVisible].reverse().find(f => !NON_INPUT_FIELD_TYPES.has(f.type));
    if (!lastMeaningful || lastMeaningful.type !== 'membership_payment') return;

    const val = formValues[lastMeaningful.id];
    if (!val || typeof val !== 'object') return;
    if (val.status !== 'paid' && val.status !== 'already_paid') return;

    const key = `${lastMeaningful.id}:${val.status}:${val.paymentIntentId || ''}`;
    if (lastPaymentFieldRef.current === key) return;
    lastPaymentFieldRef.current = key;

    if (autoSubmitTimerRef.current) clearTimeout(autoSubmitTimerRef.current);
    autoSubmitTimerRef.current = setTimeout(() => {
      if (handleSubmitRef.current) handleSubmitRef.current();
    }, 800);
  }, [formValues, form, submitted, submitFormMutation.isPending]);

  const handleFieldChange = (fieldId, newValue) => {
    invitationEditedFieldsRef.current.add(fieldId);
    departmentCurrentSet.markEdited();
    lastChangedFieldRef.current = {
      formId: form?.id,
      fieldId,
      revision: lastChangedFieldRef.current.revision + 1,
    };
    setFormValues(prev => applyFormFieldValueChange({
      fields: form?.fields,
      currentValues: prev,
      fieldId,
      value: newValue,
    }));
  };

  const handleFormNotListedTextChange = (fieldId, text) => {
    departmentCurrentSet.markEdited();
    setFormValues(prev => setFormNotListedText(prev, fieldId, text));
  };

  const handleImageButtonAutoAdvance = (field) => {
    if (field.type !== 'image_buttons' || field.auto_advance === false) return;
    setTimeout(() => {
      if (form.layout_type === 'card_swipe') {
        const visibleCardFields = filterVisibleFields(form.fields);
        const currentIdx = visibleCardFields.findIndex(f => f.id === field.id);
        if (currentIdx >= 0 && currentIdx < visibleCardFields.length - 1) {
          setCurrentStep(currentIdx + 1);
        }
      } else {
        const vPages = visiblePagesForClamp;
        if (vPages.length > 1 && currentPageIndex < vPages.length - 1) {
          goToNextPage();
        }
      }
    }, 350);
  };

  // Helper to filter visible fields
  // hiddenFieldIds already includes fields with "show" rules as hidden by default
  // Also excludes due_diligence fields which should not be shown to end users
  const filterVisibleFields = (fields) => {
    return fields.filter(field => (
      !hiddenFieldIds.has(field.id)
      && !emptyRepeatableFieldIds.has(field.id)
      && !field.due_diligence
    ));
  };

  const hiddenRepeatableFields = useMemo(() => (
    (form?.fields || []).filter(field => (
      emptyRepeatableFieldIds.has(field.id) && !hiddenFieldIds.has(field.id)
    ))
  ), [emptyRepeatableFieldIds, form?.fields, hiddenFieldIds]);
  const effectiveHiddenFieldIds = useMemo(
    () => new Set([...hiddenFieldIds, ...emptyRepeatableFieldIds]),
    [emptyRepeatableFieldIds, hiddenFieldIds],
  );

  useEffect(() => {
    const count = filterVisibleFields(form?.fields || []).length;
    if (count > 0 && currentStep >= count) {
      setCurrentStep(count - 1);
    }
  }, [currentStep, emptyRepeatableFieldIds, form?.fields, hiddenFieldIds]);

  // Compute initial disabled fields from field.starts_disabled property
  // Only fields with explicit starts_disabled = true start disabled
  const initialDisabledFieldIds = useMemo(() => {
    const disabled = new Set();
    
    // Only check field.starts_disabled - this is the sole source of truth
    for (const field of (form?.fields || [])) {
      if (field.starts_disabled) {
        disabled.add(field.id);
      }
    }
    
    return disabled;
  }, [form?.fields]);

  // Evaluate disable/enable rules to determine which fields should be disabled
  // Key principle: Fields start enabled by default. Disable rules add to disabled set, enable rules remove from it.
  // Conditional-logic submit control (Task #3474): rules can disable/enable
  // the Submit button. Shared evaluator with the server-side enforcement in
  // process-application.js — keep using the shared module, never fork it.
  const submitControl = useMemo(
    () => resolveSubmitControl(form?.visibility_rules, conditionFormValues, { lmicCodes: form?.lmic_country_codes }),
    [form?.visibility_rules, conditionFormValues, form?.lmic_country_codes]
  );

  // Task #3483: generic Payment field. When a payment field is VISIBLE (not
  // hidden by visibility rules), the payment step replaces the plain Submit
  // button. Hidden payment field ⇒ normal submit path.
  const visiblePaymentField = useMemo(() => {
    const pf = (form?.fields || []).find((f) => f?.type === 'payment');
    if (!pf || hiddenFieldIds.has(pf.id)) return null;
    return pf;
  }, [form?.fields, hiddenFieldIds]);

  // Task #3498: server-derived membership fee when a conditional membership
  // rule matches — the payment card/button must show and charge THAT amount,
  // not the (usually absent) price-source answer.
  const returnFromCartPayment = useFormBundleUnavailable(form, setFormValues, setSubmissionError, { getIdempotencyKey, rotateIdempotencyKey });
  const membershipFeeQuote = useMembershipFeeQuote({
    form,
    formValues,
    prefillOrganizationId: resolvedOrgIdForSubmission,
    applicantContinuationToken,
    resumeToken: !applicantContinuationToken && applicantContinuationGrant ? resumeToken : null,
    credentialDiscriminator: `${applicantCredentialIdentity}:${
      applicantContinuationGrant ? 'verified' : 'unverified'
    }`,
    enabled: !!visiblePaymentField,
  });

  const disabledFieldIds = useMemo(() => {
    // Start with fields that have starts_disabled = true
    const disabled = new Set(initialDisabledFieldIds);
    
    if (!form?.visibility_rules || form.visibility_rules.length === 0) {
      return disabled;
    }
    
    // Track which fields should be enabled/disabled based on rule evaluation
    const fieldDisability = {};
    
    for (const rule of form.visibility_rules) {
      // Skip rules without conditions (new format) or trigger_field_id (legacy format)
      if (!rule.conditions?.length && !rule.trigger_field_id) continue;
      
      // Evaluate conditions using AND/OR logic for new format, or single condition for legacy
      const conditionMet = evaluateRuleConditions(rule, formValues);

      // Handle new multi-action format
      if (rule.actions && Array.isArray(rule.actions)) {
        for (const action of rule.actions) {
          // Handle consolidated visibility action format
          if (action.action_type === 'visibility' && action.field_states) {
            for (const [fieldId, state] of Object.entries(action.field_states)) {
              if (!fieldDisability[fieldId]) {
                fieldDisability[fieldId] = { enableRules: [], disableRules: [] };
              }
              // enabled: true means "enable when condition met" (starts disabled)
              // enabled: false means "disable when condition met" (starts enabled)
              if (state.enabled === true) {
                fieldDisability[fieldId].enableRules.push(conditionMet);
              } else if (state.enabled === false) {
                fieldDisability[fieldId].disableRules.push(conditionMet);
              }
            }
          }
          // Handle legacy enable/disable action format
          else if (action.action_type === 'enable' || action.action_type === 'disable') {
            const targetIds = action.target_field_ids || [];
            targetIds.forEach(fieldId => {
              if (!fieldDisability[fieldId]) {
                fieldDisability[fieldId] = { enableRules: [], disableRules: [] };
              }
              if (action.action_type === 'enable') {
                fieldDisability[fieldId].enableRules.push(conditionMet);
              } else if (action.action_type === 'disable') {
                fieldDisability[fieldId].disableRules.push(conditionMet);
              }
            });
          }
        }
      }
    }
    
    // Update disabled set based on evaluated rules
    for (const [fieldId, { enableRules, disableRules }] of Object.entries(fieldDisability)) {
      // For enable rules: if ANY enable rule is satisfied, remove from disabled set
      const anyEnableConditionMet = enableRules.some(result => result === true);
      if (anyEnableConditionMet) {
        disabled.delete(fieldId);
      }
      
      // For disable rules: if ANY disable rule is satisfied, add to disabled set
      const anyDisableConditionMet = disableRules.some(result => result === true);
      if (anyDisableConditionMet) {
        disabled.add(fieldId);
      }
    }
    
    return disabled;
  }, [form?.visibility_rules, formValues, emptyRelationshipParentValues, initialDisabledFieldIds]);

  // Process Set Value rules - when conditions are met, update target field values
  // When conditions become false, revert to original values (undo the action)
  
  // Track original values BEFORE set_value rules modified them
  const originalValuesRef = useRef({});
  // Track which set_value actions are currently active (condition is true)
  const activeSetValueActionsRef = useRef(new Set());
  // Track the triggered role_id from set_role/clear_role actions
  const triggeredRoleIdRef = useRef(null);
  // Track whether a role action was explicitly triggered (to differentiate from initial null)
  const roleActionTriggeredRef = useRef(false);
  // Track which role actions were previously active (for transition detection)
  const previousRoleActionsRef = useRef(new Set());
  const setValueConvergenceRef = useRef(createSetValueConvergenceState());
  const formContainerRef = useRef(null);
  
  // Reset set_value and role tracking when form changes
  useEffect(() => {
    originalValuesRef.current = {};
    activeSetValueActionsRef.current = new Set();
    triggeredRoleIdRef.current = null;
    roleActionTriggeredRef.current = false;
    previousRoleActionsRef.current = new Set();
    resetSetValueConvergence(setValueConvergenceRef.current, form?.id);
  }, [form?.id]);
  
  // Helper to compute the value for a set_value action
  // Coerce a computed set_value to the correct type for the target field.
  // For boolean fields, tolerates "True", "TRUE", "yes", "1", etc.
  const coerceValueForField = (value, fieldId) => {
    return coerceConditionalSetValue(form, value, fieldId);
  };

  const computeSetValue = (action, prefillEntity) => {
    const sourceType = action.set_value_source || 'static';
    
    if (sourceType === 'static') {
      return action.set_value;
    } else if (sourceType === 'field') {
      const displayName = resolveDisplayNameCopyValue({
        action,
        fields: form?.fields,
        values: formValues,
        optionStates: recordSelectionOptionStates,
      });
      if (displayName) return displayName.value;
      return formValues[action.set_value_field_id];
    } else if (sourceType === 'formula') {
      // Calculate formula: Operand A {operator} Operand B
      // Each operand can be either a field reference or a fixed value
      
      // Resolve Operand A
      const operandAMode = action.formula_operand_a_mode || 'field';
      let operandAValue;
      if (operandAMode === 'value') {
        operandAValue = parseFloat(action.formula_operand_a_value || 0);
      } else {
        // Field mode - support both new and legacy field references
        const fieldId = action.formula_operand_a_field_id || action.formula_field_a;
        operandAValue = parseFloat(formValues[fieldId] || 0);
      }
      
      // Resolve Operand B
      const operandBMode = action.formula_operand_b_mode || 'field';
      let operandBValue;
      if (operandBMode === 'value') {
        operandBValue = parseFloat(action.formula_operand_b_value || 0);
      } else {
        // Field mode - support both new and legacy field references
        const fieldId = action.formula_operand_b_field_id || action.formula_field_b;
        operandBValue = parseFloat(formValues[fieldId] || 0);
      }
      
      const operator = action.formula_operator || 'add';
      
      let result;
      switch (operator) {
        case 'add':
          result = operandAValue + operandBValue;
          break;
        case 'subtract':
          result = operandAValue - operandBValue;
          break;
        case 'multiply':
          result = operandAValue * operandBValue;
          break;
        case 'divide':
          // Skip update if dividing by zero
          if (operandBValue === 0) return null;
          result = operandAValue / operandBValue;
          break;
        default:
          result = 0;
      }
      
      // Handle floating point precision - round to 10 decimal places then clean up
      const rounded = Math.round(result * 1e10) / 1e10;
      // Convert to string, removing unnecessary trailing zeros
      return rounded.toString();
    } else if (sourceType === 'prefill' && form?.prefill_source === 'form_field') {
      return conditionalPrefillValues[action.id];
    } else if (sourceType === 'prefill' && prefillEntity) {
      const prefillField = action.set_value_prefill_field || '';
      if (prefillField.startsWith('core.')) {
        const coreFieldName = prefillField.replace('core.', '');
        if (form?.prefill_source === 'booking') {
          const val = prefillBooking?.[coreFieldName];
          if (val !== undefined && val !== null) return val;
          const memberVal = prefillBookingMember?.[coreFieldName];
          if (memberVal !== undefined && memberVal !== null) return memberVal;
          return prefillBookingOrg?.[coreFieldName];
        }
        return prefillEntity[coreFieldName];
      } else if (prefillField.startsWith('custom.')) {
        const customFieldId = prefillField.replace('custom.', '');
        const customValues = form?.prefill_source === 'booking' 
          ? [...prefillBookingMemberCustomValues, ...prefillBookingOrgCustomValues]
          : form?.prefill_source === 'member' ? prefillMemberCustomValues : prefillOrgCustomValues;
        const cfv = customValues.find(v => v.field_id === customFieldId);
        return cfv?.value;
      }
    }
    return null;
  };
  
  const computeLegacySetValue = (rule, prefillEntity) => {
    const sourceType = rule.set_value_source || 'static';
    
    if (sourceType === 'static') {
      return rule.set_value;
    } else if (sourceType === 'field') {
      const displayName = resolveDisplayNameCopyValue({
        action: rule,
        fields: form?.fields,
        values: formValues,
        optionStates: recordSelectionOptionStates,
      });
      if (displayName) return displayName.value;
      return formValues[rule.set_value_field_id];
    } else if (sourceType === 'prefill' && form?.prefill_source === 'form_field') {
      return conditionalPrefillValues[`legacy_${rule.id}`];
    } else if (sourceType === 'prefill' && prefillEntity) {
      const prefillField = rule.set_value_prefill_field || '';
      if (prefillField.startsWith('core.')) {
        const coreFieldName = prefillField.replace('core.', '');
        if (form?.prefill_source === 'booking') {
          const val = prefillBooking?.[coreFieldName];
          if (val !== undefined && val !== null) return val;
          const memberVal = prefillBookingMember?.[coreFieldName];
          if (memberVal !== undefined && memberVal !== null) return memberVal;
          return prefillBookingOrg?.[coreFieldName];
        }
        return prefillEntity[coreFieldName];
      } else if (prefillField.startsWith('custom.')) {
        const customFieldId = prefillField.replace('custom.', '');
        const customValues = form?.prefill_source === 'booking'
          ? [...prefillBookingMemberCustomValues, ...prefillBookingOrgCustomValues]
          : form?.prefill_source === 'member' ? prefillMemberCustomValues : prefillOrgCustomValues;
        const cfv = customValues.find(v => v.field_id === customFieldId);
        return cfv?.value;
      }
    }
    return null;
  };
  const displayNameCopyIssues = useMemo(() => activeDisplayNameCopyIssues({
    rules: form?.visibility_rules,
    fields: form?.fields,
    values: formValues,
    optionStates: recordSelectionOptionStates,
    evaluateRule: evaluateRuleConditions,
  }), [form?.visibility_rules, form?.fields, formValues, recordSelectionOptionStates, emptyRelationshipParentValues]);
  
  useEffect(() => {
    if (!form?.visibility_rules || form.visibility_rules.length === 0) return;
    
    const prefillEntity = form.prefill_source === 'member' ? prefillMember 
      : form.prefill_source === 'booking' ? prefillBooking
      : prefillOrg;
    const updates = {};
    
    // Track which actions are now active and which fields they target
    const nowActiveActions = new Set();
    const activeFieldTargets = new Map(); // fieldId -> Set of actionKeys targeting it
    const actionTargets = new Map(); // actionKey -> target fieldId
    
    // First pass: identify all active actions and build field->action mapping
    for (const [ruleIndex, rule] of form.visibility_rules.entries()) {
      if (rule.actions && Array.isArray(rule.actions)) {
        for (const [actionIndex, action] of rule.actions.entries()) {
          if ((action.action_type || action.rule_type || action.action) === 'set_value'
              && action.target_field_id) {
            actionTargets.set(
              setValueActionKey(rule, action, ruleIndex, actionIndex),
              action.target_field_id,
            );
          }
        }
      } else if ((rule.rule_type || rule.action) === 'set_value' && rule.target_field_id) {
        actionTargets.set(legacySetValueActionKey(rule, ruleIndex), rule.target_field_id);
      }

      // Skip rules without conditions (new format) or trigger_field_id (legacy format)
      if (!rule.conditions?.length && !rule.trigger_field_id) {
        continue;
      }
      
      // Evaluate conditions using AND/OR logic for new format, or single condition for legacy
      const conditionMet = evaluateRuleConditions(rule, formValues);
      
      // Handle new multi-action format
      if (rule.actions && Array.isArray(rule.actions)) {
        for (const [actionIndex, action] of rule.actions.entries()) {
          if ((action.action_type || action.rule_type || action.action) === 'set_value'
              && action.target_field_id) {
            const actionKey = setValueActionKey(rule, action, ruleIndex, actionIndex);
            
            if (conditionMet) {
              nowActiveActions.add(actionKey);
              
              // Track which actions target this field
              if (!activeFieldTargets.has(action.target_field_id)) {
                activeFieldTargets.set(action.target_field_id, new Set());
              }
              activeFieldTargets.get(action.target_field_id).add(actionKey);
              
              // If this action wasn't active before, save original value and apply
              if (!activeSetValueActionsRef.current.has(actionKey)) {
                // Save original value if we haven't already
                if (!(action.target_field_id in originalValuesRef.current)) {
                  originalValuesRef.current[action.target_field_id] = formValues[action.target_field_id] ?? '';
                }
                
                const valueToSet = coerceValueForField(computeSetValue(action, prefillEntity), action.target_field_id);
                if (valueToSet !== null && valueToSet !== undefined) {
                  updates[action.target_field_id] = valueToSet;
                }
              }
              // For field-source actions that are already active, continuously sync with source field
              if ((action.set_value_source || 'static') === 'field' && action.set_value_field_id && activeSetValueActionsRef.current.has(actionKey)) {
                const sourceValue = coerceValueForField(computeSetValue(action, prefillEntity), action.target_field_id);
                const currentTargetValue = formValues[action.target_field_id];
                // Only update if source changed and target doesn't match
                if (!formValuesSemanticallyEqual(sourceValue, currentTargetValue)
                    && sourceValue !== null && sourceValue !== undefined) {
                  updates[action.target_field_id] = sourceValue;
                }
              }
              // For formula-source actions that are already active, continuously recalculate
              else if ((action.set_value_source || 'static') === 'formula') {
                // Check if formula has at least one operand configured (field or value)
                const hasOperandA = (action.formula_operand_a_mode === 'value' && action.formula_operand_a_value !== '') ||
                                    (action.formula_operand_a_mode !== 'value' && (action.formula_operand_a_field_id || action.formula_field_a));
                const hasOperandB = (action.formula_operand_b_mode === 'value' && action.formula_operand_b_value !== '') ||
                                    (action.formula_operand_b_mode !== 'value' && (action.formula_operand_b_field_id || action.formula_field_b));
                
                if (hasOperandA || hasOperandB) {
                  const newValue = coerceValueForField(computeSetValue(action, prefillEntity), action.target_field_id);
                  const currentTargetValue = formValues[action.target_field_id];
                  // Only update if calculated value differs from current
                  if (!formValuesSemanticallyEqual(newValue, currentTargetValue)
                      && newValue !== null && newValue !== undefined) {
                    updates[action.target_field_id] = newValue;
                  }
                }
              }
              else if ((action.set_value_source || 'static') === 'prefill'
                  && activeSetValueActionsRef.current.has(actionKey)) {
                const newValue = coerceValueForField(
                  computeSetValue(action, prefillEntity),
                  action.target_field_id,
                );
                if (newValue === null || newValue === undefined) {
                  if (action.target_field_id in originalValuesRef.current) {
                    updates[action.target_field_id] = originalValuesRef.current[action.target_field_id];
                  }
                } else if (!formValuesSemanticallyEqual(newValue, formValues[action.target_field_id])) {
                  updates[action.target_field_id] = newValue;
                }
              }
            }
          }
        }
      }
      // Handle legacy format (rule_type === 'set_value')
      else if ((rule.rule_type || rule.action) === 'set_value' && rule.target_field_id) {
        const ruleKey = legacySetValueActionKey(rule, ruleIndex);
        
        if (conditionMet) {
          nowActiveActions.add(ruleKey);
          
          // Track which actions target this field
          if (!activeFieldTargets.has(rule.target_field_id)) {
            activeFieldTargets.set(rule.target_field_id, new Set());
          }
          activeFieldTargets.get(rule.target_field_id).add(ruleKey);
          
          // If this rule wasn't active before, save original value and apply
          if (!activeSetValueActionsRef.current.has(ruleKey)) {
            // Save original value if we haven't already
            if (!(rule.target_field_id in originalValuesRef.current)) {
              originalValuesRef.current[rule.target_field_id] = formValues[rule.target_field_id] ?? '';
            }
            
            const valueToSet = coerceValueForField(computeLegacySetValue(rule, prefillEntity), rule.target_field_id);
            if (valueToSet !== null && valueToSet !== undefined) {
              updates[rule.target_field_id] = valueToSet;
            }
          }
          // For field-source rules that are already active, continuously sync with source field
          else if ((rule.set_value_source || 'static') === 'field' && rule.set_value_field_id) {
            const displayName = resolveDisplayNameCopyValue({
              action: rule,
              fields: form?.fields,
              values: formValues,
              optionStates: recordSelectionOptionStates,
            });
            const sourceValue = coerceValueForField(
              displayName ? displayName.value : formValues[rule.set_value_field_id],
              rule.target_field_id,
            );
            const currentTargetValue = formValues[rule.target_field_id];
            // Only update if source changed and target doesn't match
            if (!formValuesSemanticallyEqual(sourceValue, currentTargetValue)
                && sourceValue !== null && sourceValue !== undefined) {
              updates[rule.target_field_id] = sourceValue;
            }
          }
          else if ((rule.set_value_source || 'static') === 'prefill') {
            const newValue = coerceValueForField(
              computeLegacySetValue(rule, prefillEntity),
              rule.target_field_id,
            );
            if (newValue === null || newValue === undefined) {
              if (rule.target_field_id in originalValuesRef.current) {
                updates[rule.target_field_id] = originalValuesRef.current[rule.target_field_id];
              }
            } else if (!formValuesSemanticallyEqual(newValue, formValues[rule.target_field_id])) {
              updates[rule.target_field_id] = newValue;
            }
          }
        }
      }
    }
    
    // Find actions that were active but are now inactive - need to revert
    // But only revert if NO other active action targets the same field
    for (const actionKey of activeSetValueActionsRef.current) {
      if (!nowActiveActions.has(actionKey)) {
        const targetFieldId = actionTargets.get(actionKey);
        if (!targetFieldId) continue;
        const activeActionsForField = activeFieldTargets.get(targetFieldId);
        if ((!activeActionsForField || activeActionsForField.size === 0)
            && targetFieldId in originalValuesRef.current) {
          updates[targetFieldId] = originalValuesRef.current[targetFieldId];
          delete originalValuesRef.current[targetFieldId];
        }
      }
    }
    
    // Update the active actions set
    activeSetValueActionsRef.current = nowActiveActions;
    
    // Apply only semantic changes. Structured values may be regenerated with
    // new object/array identities while carrying identical answers.
    // Affiliation answers belong to the fresh snapshot and subsequent member
    // edits, not conditional set-value rules. Visibility still evaluates them.
    for (const fieldId of memberAffiliations.managedFieldIds) delete updates[fieldId];
    const transition = planSemanticFormValueUpdate(setValueConvergenceRef.current, {
      formId: form.id,
      currentValues: formValues,
      updates,
    });
    if (transition.apply) {
      setFormValues(prev => mergeSemanticFormValueUpdates(prev, updates));
    } else if (transition.shouldWarn) {
      console.warn('[FormView] Conflicting set-value rules did not converge; automatic value updates are paused until an answer changes.');
    }
    
    // Process set_role and clear_role actions with transition detection
    // Only update role when an action transitions from inactive to active
    const nowActiveRoleActions = new Set();
    
    for (const rule of form.visibility_rules) {
      // Skip rules without conditions (new format) or trigger_field_id (legacy format)
      if (!rule.conditions?.length && !rule.trigger_field_id) continue;
      
      // Evaluate conditions using AND/OR logic for new format, or single condition for legacy
      const conditionMet = evaluateRuleConditions(rule, formValues);
      
      if (conditionMet && rule.actions && Array.isArray(rule.actions)) {
        rule.actions.forEach((action, actionIndex) => {
          if (action.action_type === 'set_role' || action.action_type === 'clear_role') {
            // Use action.id if available, otherwise fallback to composite key
            const actionKey = action.id || `${rule.id}:role:${actionIndex}`;
            nowActiveRoleActions.add(actionKey);
            
            // Only apply if this action just became active (transition detection)
            if (!previousRoleActionsRef.current.has(actionKey)) {
              if (action.action_type === 'set_role' && action.role_id) {
                triggeredRoleIdRef.current = action.role_id;
                roleActionTriggeredRef.current = true;
              } else if (action.action_type === 'clear_role') {
                triggeredRoleIdRef.current = null;
                roleActionTriggeredRef.current = true;
              }
            }
          }
        });
      }
    }
    
    // Update previous state for next render
    previousRoleActionsRef.current = nowActiveRoleActions;
  }, [form?.visibility_rules, formValues, recordSelectionOptionStates, emptyRelationshipParentValues, prefillMember, prefillOrg, prefillMemberCustomValues, prefillOrgCustomValues, conditionalPrefillValues, form?.prefill_source, memberAffiliations.managedFieldIds]);

  // History-entry context is presentation only, never submission authority.
  // Open-form rules can switch the active form without changing the URL.
  const previewOrigin = location.state?.formManagementPreview;
  const showManagementReturn = !assignmentToken
    && !!previewOrigin?.formId
    && !!formSlug
    && previewOrigin.slug === formSlug
    && (!form?.id || previewOrigin.formId === form.id);
  const prepareMembershipCheckout = async ({ formId, paymentFieldId, checkoutId, clearCheckout }) => {
    if (formId !== form?.id || !form.fields?.some(f => f.id === paymentFieldId && f.type === 'membership_payment')) {
      throw new Error('The membership payment field could not be verified.');
    }
    const values = clearCheckout ? { ...formValues, [paymentFieldId]: null } : checkoutId ? { ...formValues, [paymentFieldId]: {
      status: 'voucher_checkout_pending', voucherCheckoutId: checkoutId,
    } } : formValues;
    const saved = await persistFormDraft(values);
    if (!saved?.resume_token) throw new Error('Your answers could not be saved. Checkout has not opened.');
    setResumeToken(saved.resume_token);
    if (checkoutId || clearCheckout) setFormValues(values);
    const destination = new URL(window.location.href);
    destination.searchParams.set('draft', saved.resume_token);
    for (const name of ['payment_intent', 'payment_intent_client_secret', 'redirect_status']) destination.searchParams.delete(name);
    const path = destination.pathname + destination.search + destination.hash;
    window.history.replaceState(window.history.state, '', path);
    return path;
  };
  const withManagementReturnContent = (screen) => showManagementReturn ? (
    <>
      <nav aria-label="Form management return" className="bg-slate-50 px-4 py-3 md:px-8 print:hidden">
        <Button asChild variant="outline" size="sm">
          <Link to="/FormManagement">
            <ChevronLeft className="mr-2 h-4 w-4" aria-hidden="true" />
            Back to Form Management
          </Link>
        </Button>
      </nav>
      {screen}
    </>
  ) : screen;
  const withManagementReturn = screen => (
    <MembershipCheckoutDraftContext.Provider value={prepareMembershipCheckout}>
      <MembershipPrimaryActionContext.Provider value={{
        target: membershipActionTarget, backTarget: membershipBackTarget, register: registerMembershipAction,
        blocked: submitControl.disabled || !!departmentCurrentSetBlocked || !!applicantContinuationError
          || (applicantVerificationActive && applicantVerification.isPending) || submitFormMutation.isPending,
        validate: () => membershipValidationRef.current?.(),
      }}>
      {!assignmentToken && urlParams.get("affiliation_profile") === "1" && (
        <nav aria-label="Profile return" className="bg-slate-50 px-4 py-3 md:px-8 print:hidden">
          <Button asChild variant="outline" size="sm">
            <Link to="/about-me"><ChevronLeft className="mr-2 h-4 w-4" aria-hidden="true" />Back to my profile</Link>
          </Button>
        </nav>
      )}
      {withManagementReturnContent(screen)}
      </MembershipPrimaryActionContext.Provider>
    </MembershipCheckoutDraftContext.Provider>
  );

  // Payment return status always wins over current form availability/access.
  // Confirmation is tied to the server-created submission and prior access
  // proof, not to whether the public form can still be loaded now.
  if (paymentReturn.active) {
    return withManagementReturn(
      <div ref={paymentReturnScrollTargetRef} data-testid="payment-return-scroll-target">
        <FormPaymentReturnScreen
          status={paymentReturn.status}
          provider={paymentReturn.provider}
           paymentProvider={paymentReturn.paymentProvider}
           setupAccepted={paymentReturn.setupAccepted}
           paymentCollected={paymentReturn.paymentCollected}
          presentationAccepted={paymentReturn.presentationAccepted}
          error={paymentReturn.error}
          successMessage={form ? surveySuccessMessage(form) : null}
          onReturnToForm={paymentReturn.dismiss}
          onRecheck={paymentReturn.recheck}
          canRecheck={paymentReturn.canRecheck}
          pollingPaused={paymentReturn.pollingPaused}
          continueHref={memberInfo ? '/Dashboard' : '/'}
          continueLabel={memberInfo ? 'Go to member area' : 'Continue to site'}
        />
      </div>
    );
  }

  if (!authResolved || isLoading) {
    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (transitionError) {
    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center">
        <Card className="max-w-md border-red-200">
          <CardContent className="p-8 text-center">
            <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-red-600" />
            <p className="font-medium text-slate-900">This form could not continue</p>
            <p className="mt-2 text-sm text-slate-600">{transitionError}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (formAccess.restricted) {
    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50">
        <FormAccessRestriction
          form={accessPayload}
          isAuthenticated={!!memberInfo}
          standalone
          className="min-h-screen"
        />
      </div>
    );
  }

  const unavailableState = assignmentMeta?.unavailable_state || assignmentMeta?.lifecycle_state
    || assignmentMeta?.state || assignmentMeta?.errorstate || rawForm?.unavailable_state || rawForm?.errorstate
    || formError?.errorData?.unavailable_state || formError?.errorData?.lifecycle_state
    || formError?.errorData?.state || formError?.errorData?.errorstate;
  if (unavailableState && (["draft", "paused", "closed", "archived", "removed", "removed_assignment"].includes(unavailableState)
    || !form || rawForm?.__assignmentBlocked || formError)) {
    return withManagementReturn(
      <div className="min-h-[100dvh] bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center">
        <Card className="w-full max-w-md border-slate-200">
          <CardContent className="p-8 text-center space-y-3" data-testid="survey-unavailable">
            <AlertTriangle className="mx-auto h-8 w-8 text-slate-400" />
            <h1 className="text-xl font-semibold text-slate-900">Survey unavailable</h1>
            <p className="text-sm text-slate-600">{publicSurveyUnavailableMessage(unavailableState)}</p>
            <p className="text-xs text-slate-500">Previously submitted responses are retained. If you need help, contact the organiser who shared your link.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Dedupe-enabled survey without an email field (or enhanced anonymous
  // once-only survey) opened without a same-tenant session or verified
  // invitation — ask for sign-in before any questions.
  if ((assignmentMeta?.respondent_sign_in_required && rawForm?.__assignmentBlocked) || rawForm?.respondent_sign_in_required) {
    const signInAnonymous = assignmentMeta?.respondent_sign_in_required
      ? assignmentMeta.respondent_sign_in_anonymous !== false
      : rawForm?.respondent_sign_in_anonymous !== false;
    return withManagementReturn(
      <div className="min-h-[100dvh] bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center">
        <RespondentSignInPrompt
          eventTitle={assignmentMeta?.event?.title || rawForm?.name || null}
          anonymous={signInAnonymous}
          showInvitationHint={Boolean(assignmentMeta)}
          signedInElsewhere={!!memberInfo}
        />
      </div>
    );
  }

  // Task #3331: assignment link opened outside its window, or requiring
  // authentication — the server returned event context but no form config.
  if (assignmentMeta && (rawForm?.__assignmentBlocked || assignmentMeta.closed_message || assignmentMeta.require_authentication)) {
    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center">
        <Card className="max-w-md">
          <CardContent className="p-6 text-center space-y-2">
            {assignmentMeta.require_authentication && !memberInfo ? (
              <>
                <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto" />
                <p className="text-slate-600">Redirecting to login…</p>
              </>
            ) : (
              <p className="text-slate-600">
                {assignmentMeta.require_authentication
                  ? 'Please log in to access this survey.'
                  : (assignmentMeta.closed_message || 'This survey is not available.')}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (formError?.errorData?.code === 'SURVEY_EVENT_LINK_REQUIRED') {
    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center">
        <Card className="max-w-md">
          <CardContent className="p-6 text-center space-y-2" data-testid="survey-event-link-required">
            <h1 className="text-lg font-semibold">Open this survey from its event link</h1>
            <p className="text-slate-600">This survey is linked to an event. Please use the link supplied by the event organiser. To preview it as an administrator, sign in with access to this organisation.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!form) {
    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center">
        <Card className="max-w-md">
          <CardContent className="p-6 text-center">
            <p className="text-slate-600">Form not found or is not active.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (form.require_authentication && !memberInfo && !rawForm?.survey_admin_preview) {
    // Task #3364: the redirect effect above sends the visitor to
    // /login?returnTo=<this form URL>. Render a transient redirect state
    // (never the old static dead end) while auth resolves / navigation runs.
    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center">
        <Card className="max-w-md">
          <CardContent className="p-6 text-center space-y-2">
            <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto" />
            <p className="text-slate-600">Redirecting to login…</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Viewer booking resolution now keeps the actual form mounted underneath
  // the shared barrier. The settled no-booking denial below remains intact.

  // Task #3400: authenticated member on an event-linked booking-prefill form,
  // but no booking of theirs could be resolved for the event — block the form
  // with a helpful message instead of rendering blank fields. Explicit
  // booking_id URLs, anonymous viewers, non-event-linked forms and transient
  // errors never reach this state.
  if (shouldBlockForMissingViewerBooking({
    prefillSource: form.prefill_source,
    urlBookingId: prefillBookingId,
    authResolved,
    viewerMemberId: memberInfo?.id,
    formSlug: form?.slug || formSlug,
    viewerBookingData,
    viewerBookingError,
  })) {
    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex justify-center pt-8 md:pt-16">
        <Card className="max-w-md h-fit">
          <CardHeader className="text-center">
            <CardTitle className="text-xl text-slate-800">No Booking Found</CardTitle>
          </CardHeader>
          <CardContent className="p-6 pt-0 text-center">
            <p className="text-slate-600">
              We couldn't find a booking for you for this event. If you think this is a mistake, please contact support.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Check if still loading capacity
  // Only show loading if we actually expect to do a pre-load capacity check (i.e., we have effectiveOrgIdForCapacity)
  if (primaryMemberRoleId && effectiveOrgIdForCapacity && isCheckingCapacity && !prefillState.locked) {
    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  // Role capacity is ALWAYS per-organization
  // Determine if we can check capacity now (prefilled org via URL or member org) or must defer to submit time (org collected via form)
  const canCheckCapacityNow = !!effectiveOrgIdForCapacity;
  
  // Block if we have prefilled org AND capacity is exceeded
  const shouldBlockForCapacity = primaryMemberRoleId && canCheckCapacityNow && roleCapacity && !roleCapacity.hasCapacity;
  
  if (shouldBlockForCapacity) {
    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex justify-center pt-8 md:pt-16">
        <Card className="max-w-md h-fit">
          <CardHeader className="text-center">
            <CardTitle className="text-xl text-slate-800">Registration Closed</CardTitle>
          </CardHeader>
          <CardContent className="p-6 text-center">
            <p className="text-slate-600">
              {roleCapacity.roleName && prefillOrgName
                ? `${prefillOrgName} already has ${roleCapacity.currentCount} ${roleCapacity.roleName}(s). Maximum allowed is ${roleCapacity.maxMembers}.`
                : roleCapacity.roleName 
                  ? `The ${roleCapacity.roleName} role has reached its maximum capacity of ${roleCapacity.maxMembers} members for this organization.`
                  : `This registration has reached its maximum capacity for this organization.`
              }
            </p>
            <p className="text-slate-500 text-sm mt-4">
              Please contact the administrator for more information.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Task #3483: all pre-submit validation + payload assembly, shared by the
  // normal submit path and the payment step. Returns the submission payload
  // or null (after toasting) when validation fails.
  const buildSubmissionPayload = async ({ beforeMembershipPayment = false } = {}) => {
    if (prefillState.locked || isTransitioning) return null;
    if (usesSharedSurveyRules(form)) {
      const validation = validateNativeSurvey(form, formValues);
      if (validation.fieldErrors.length) {
        toast.error(validation.fieldErrors[0].message);
        return null;
      }
    }
    if (applicantVerificationActive && applicantVerification.isPending) {
      setSubmissionError('Verifying your secure applicant link. Please wait a moment and try again.');
      return null;
    }
    if (applicantContinuationError) {
      setSubmissionError(applicantContinuationError);
      return null;
    }
    if (departmentCurrentSetBlocked) {
      setSubmissionError(departmentCurrentSetBlocked);
      toast.error(departmentCurrentSetBlocked);
      return null;
    }
    if (displayNameCopyIssues.length) {
      toast.error('A selected record name is still loading or is no longer available. Please wait or choose another record.');
      return null;
    }
    // Conditional-logic submit control: guard here too so the payment
    // auto-submit path (handleSubmitRef) cannot bypass a matched disable rule.
    if (submitControl.disabled) {
      if (submitControl.message) toast.error(submitControl.message);
      return null;
    }
    // For paginated forms, validate all pages before submission
    const pages = form.pages || [];
    const hasPages = pages.length > 0 && form.layout_type === 'standard';
    
    // Get visible fields only (skip hidden fields from validation)
    const visibleFields = filterVisibleFields(form.fields).filter(
      field => !beforeMembershipPayment || field.type !== 'membership_payment'
    );
    
    if (hasPages) {
      // Check each page's required fields (only visible ones)
      for (let i = 0; i < pages.length; i++) {
        const page = pages[i];
        const pageFields = visibleFields.filter(f => f.page_id === page.id);
        const missingFields = pageFields.filter(field => 
          field.required && !isFieldValueFilled(field, formValues[field.id])
        );
        
        if (missingFields.length > 0) {
          toast.error(`Please fill in required fields on "${page.title}": ${missingFields.map(f => f.label).join(', ')}`);
          return null;
        }
      }
      
      // Also check unassigned fields (page_id is null) - only visible ones
      const unassignedFields = visibleFields.filter(f => !f.page_id);
      const missingUnassigned = unassignedFields.filter(field => 
        field.required && !isFieldValueFilled(field, formValues[field.id])
      );
      
      if (missingUnassigned.length > 0) {
        toast.error(`Please fill in required fields: ${missingUnassigned.map(f => f.label).join(', ')}`);
        return null;
      }
    } else {
      // Standard validation for non-paginated forms (only visible fields)
      const missingFields = visibleFields.filter(field => 
        field.required && !isFieldValueFilled(field, formValues[field.id])
      );

      if (missingFields.length > 0) {
        toast.error(`Please fill in all required fields: ${missingFields.map(f => f.label).join(', ')}`);
        return null;
      }
    }

    const futureDateErrors = validateFutureDateFields(
      form.fields || [],
      formValues,
      { now: new Date(), hiddenFieldIds: effectiveHiddenFieldIds },
    );
    if (futureDateErrors.length > 0) {
      const labelsById = new Map((form.fields || []).map(field => [field.id, field.label || 'Date field']));
      const messages = futureDateErrors.map(error => {
        const label = labelsById.get(error.field_id) || 'Date field';
        const childLabel = error.child_id
          ? (form.fields || [])
            .find(field => field.id === error.field_id)
            ?.children?.find(child => child.id === error.child_id)?.label
          : null;
        return `${childLabel ? `${label} — ${childLabel}` : label}: ${error.message}`;
      });
      setSubmissionError(messages.join('\n'));
      toast.error(`Please fix future-date errors: ${messages.join(', ')}`);
      return null;
    }

    const invalidFields = visibleFields.filter(field => fieldValidity[field.id] === false);
    if (invalidFields.length > 0) {
      toast.error(`Please fix validation errors: ${invalidFields.map(f => f.label).join(', ')}`);
      return null;
    }

    const overLimitFields = visibleFields.filter(field => {
      if (field.type !== 'textarea' || !field.max_characters) return false;
      const text = formValues[field.id] || '';
      if (field.limit_type === 'words') {
        const wordCount = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
        return wordCount > field.max_characters;
      }
      return text.length > field.max_characters;
    });
    if (overLimitFields.length > 0) {
      toast.error(`${overLimitFields[0]?.limit_type === 'words' ? 'Word' : 'Character'} limit exceeded: ${overLimitFields.map(f => f.label).join(', ')}`);
      return null;
    }

    const paymentFields = visibleFields.filter(field => field.type === 'membership_payment');
    const unpaidPayments = paymentFields.filter(field => {
      const val = formValues[field.id];
      return !membershipReadyToSubmit(val);
    });
    if (unpaidPayments.length > 0) {
      toast.error('Please complete the membership payment before submitting');
      return null;
    }

    // Validate terms_conditions fields - must be toggled to true before submission
    // Accept both boolean true and string "true" for compatibility
    const termsFields = visibleFields.filter(field => field.type === 'terms_conditions');
    const unacceptedTerms = termsFields.filter(field => {
      const val = formValues[field.id];
      return val !== true && val !== 'true';
    });
    if (unacceptedTerms.length > 0) {
      toast.error(`Please accept the terms and conditions: ${unacceptedTerms.map(f => f.label).join(', ')}`);
      return null;
    }

    // Per-organization capacity check (runs if form assigns a role and no prefill check was done)
    // Skip if we already checked capacity on load with effectiveOrgIdForCapacity
    if (primaryMemberRoleId && !effectiveOrgIdForCapacity) {
      // Try to find org context from multiple sources:
      // 1. Org pipeline's source field (text field mapped to org name/id)
      // 2. Organisation dropdown field (contains org UUID directly)
      
      let orgIdForCheck = null;
      let isOrgDropdown = false;
      
      // Check org pipeline config first
      if (orgCapacityConfig?.sourceFieldId) {
        const sourceField = form?.fields?.find(f => f.id === orgCapacityConfig.sourceFieldId);
        isOrgDropdown = sourceField?.type === 'organisation_dropdown';
        orgIdForCheck = formValues[orgCapacityConfig.sourceFieldId];
      }
      
      // Also check for standalone org dropdown if no org pipeline
      if (!orgIdForCheck && orgDropdownField) {
        isOrgDropdown = true;
        orgIdForCheck = formValues[orgDropdownField.id];
      }
      
      if (orgIdForCheck) {
        try {
          let capacityUrl;
          if (isOrgDropdown) {
            // Organisation dropdown returns org UUID directly - use orgId param
            capacityUrl = `/api/public/role/${primaryMemberRoleId}/capacity?orgId=${encodeURIComponent(orgIdForCheck)}`;
          } else {
            // Text field returns uniqueness key value - use orgKey/orgValue params
            capacityUrl = `/api/public/role/${primaryMemberRoleId}/capacity?orgKey=${encodeURIComponent(orgCapacityConfig?.uniquenessKey || 'name')}&orgValue=${encodeURIComponent(orgIdForCheck)}`;
          }
          
          const capacityResponse = await fetch(capacityUrl);
          if (capacityResponse.ok) {
            const capacityData = await capacityResponse.json();
            
            if (!capacityData.hasCapacity) {
              toast.error(`This organization already has ${capacityData.currentCount} ${capacityData.roleName}(s). Maximum allowed is ${capacityData.maxMembers}.`);
              return null;
            }
          }
        } catch (error) {
          reportFormViewError('Role-capacity check failed', error);
          // Continue on error (fail open)
        }
      }
    }

    // Uniqueness validation (runs if uniqueness checks are configured)
    if (form.uniqueness_checks && form.uniqueness_checks.length > 0) {
      try {
        const response = await fetch('/api/forms/validate-uniqueness', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            application_level: form.application_level || 'member',
            uniqueness_checks: form.uniqueness_checks,
            form_values: formValues,
            fields: form.fields,
            form_id: form.id
          })
        });

        const result = await response.json();
        
        if (!result.valid && result.conflicts && result.conflicts.length > 0) {
          const conflictMessages = result.conflicts.map(c => `${c.field_label}: ${c.message}`);
          toast.error(`Validation failed:\n${conflictMessages.join('\n')}`);
          return null;
        }
      } catch (error) {
        reportFormViewError('Uniqueness validation failed', error);
        toast.error('Unable to validate form. Please try again.');
        return null;
      }
    }

    const preparedFormValues = prepareFormSubmissionValues(form.fields, formValues);
    const filteredFormValues = memberAffiliationEnabled
      ? memberAffiliationSubmissionValues(preparedFormValues, memberAffiliations)
      : preparedFormValues;
    const currentSetMetadata = currentSetSubmissionMetadata({
      form,
      departmentId: departmentCurrentSet.departmentId,
      currentSet: departmentCurrentSet.currentSet,
      acknowledgements: departmentCurrentSet.acknowledgements,
    });

    // Determine organization ID to include with submission.
    // Task #3498: shared memo — MUST stay identical to what the membership
    // fee quote hook uses, or the displayed fee and the charged fee diverge.
    const resolvedOrganizationId = resolvedOrgIdForSubmission;

    const effectiveRoleId = roleActionTriggeredRef.current 
      ? triggeredRoleIdRef.current 
      : (primaryMemberRoleId || form.default_member_role_id || null);

    // Task #944: Block submit if the submitter ticked "email me a copy" but
    // entered an invalid email. Empty + unticked is fine and submits as normal.
    if (form?.allow_submitter_email_copy && submitterCopyRequested) {
      if (!submitterCopyEmail.trim() || !isValidEmail(submitterCopyEmail)) {
        toast.error('Please enter a valid email address to receive a copy of your submission');
        return null;
      }
    }

    const wantsSubmitterCopy =
      !!form?.allow_submitter_email_copy &&
      submitterCopyRequested &&
      isValidEmail(submitterCopyEmail);

    const submissionData = {
      idempotency_key: getIdempotencyKey(),
      form_id: form.id,
      form_name: form.name,
      submitted_by_email: memberInfo?.email || null,
      submitted_by_name: memberInfo ? `${memberInfo.first_name} ${memberInfo.last_name}` : null,
      submission_data: {
        ...filteredFormValues,
        ...(currentSetMetadata && {
          [departmentCurrentSet.sectionIds.workforce]: formValues[departmentCurrentSet.sectionIds.workforce],
          [departmentCurrentSet.sectionIds.equipment]: formValues[departmentCurrentSet.sectionIds.equipment],
        }),
        ...(currentSetMetadata && { __department_current_set: currentSetMetadata }),
        ...(signerEmail && { signer_email: signerEmail })
      },
      created_date: new Date().toISOString(),
      ...(contractInstanceId && { contract_instance_id: contractInstanceId }),
      ...(resolvedOrganizationId && { prefill_organization_id: resolvedOrganizationId }),
      ...(form?.mutation_access_policy?.mode === 'legacy_public_application' && urlPrefillMemberId
        ? { prefill_member_id: urlPrefillMemberId } : {}),
      ...(applicantContinuationToken && {
        applicant_continuation_token: applicantContinuationToken,
      }),
      ...(!applicantContinuationToken && applicantContinuationGrant && resumeToken && {
        resume_token: resumeToken,
      }),
      ...(effectiveRoleId && { role_id: effectiveRoleId }),
      ...(briefId && { brief_id: briefId }),
      ...(vacancyId && { vacancy_id: vacancyId }),
      ...(wantsSubmitterCopy && {
        submitterCopyRequested: true,
        submitterCopyEmail: submitterCopyEmail.trim(),
      })
    };

    return prefillLockRef.current ? null : submissionData;
  };

  const handleSubmit = async () => {
    if (sessionReadOnly) {
      toast.error(sessionFeedback?.message || "This survey is not open for responses.");
      return;
    }
    const payload = await buildSubmissionPayload();
    if (payload && !prefillLockRef.current) submitFormMutation.mutate(payload);
  };

  membershipValidationRef.current = async () => Boolean(
    await buildSubmissionPayload({ beforeMembershipPayment: true })
  );
  const hasMembershipPayment = form && filterVisibleFields(form.fields).some(field => field.type === 'membership_payment');
  const membershipAwaitingPayment = form && filterVisibleFields(form.fields).some(field => {
    if (field.type !== 'membership_payment') return false;
    return !membershipReadyToSubmit(formValues[field.id]);
  });
  const membershipCheckoutLoading = membershipAwaitingPayment && form && filterVisibleFields(form.fields).some(field =>
    field.type === 'membership_payment' && Boolean(formValues[field.id]?.voucherCheckoutId));

  handleSubmitRef.current = handleSubmit;

  if (submitted) {
    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center">
        <Card className="max-w-md border-green-200">
          <CardContent className="p-12 text-center">
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-8 h-8 text-green-600" />
            </div>
            <h3 className="text-xl font-semibold text-slate-900 mb-2">{invoiceOrderConfirmed ? 'Order confirmed' : 'Success!'}</h3>
            <p className="text-slate-600">{invoiceOrderConfirmed
              ? 'Your order is confirmed and your invoice has been requested. Payment remains outstanding; no card or Direct Debit payment has been taken.'
              : surveySuccessMessage(form)}</p>
            {affiliationSubmissionStatus === 'awaiting_review' && <p role="status" className="mt-4 text-sm text-slate-700">
              Your requested affiliation changes have been saved for review. Your existing affiliations remain unchanged until approval.
            </p>}
            {resolveRedirectTarget(form, formValues) && (
              <p className="text-sm text-slate-500 mt-4">Redirecting...</p>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  // Use memberRecord (full data) if available, otherwise fallback to memberInfo
  const memberData = certificateGrant ? null : (memberRecord || memberInfo);

  const rootAiJourneyEnabled = isFormAiJourneyEnabled(loadedForm);
  const rootAiJourneySettings = normalizeFormAiJourneySettings(loadedForm?.ai_journey_settings);
  const showAiJourneyView = rootAiJourneyEnabled
    && !paymentReturn.active
    && !submitted
    && !assignmentToken
    && (
      aiJourneyViewOverride === 'ai'
      || (
        aiJourneyViewOverride !== 'standard'
        && (urlModeParam === 'ai' || (urlModeParam !== 'standard' && rootAiJourneySettings.default_mode === 'ai'))
      )
    );

  if (showAiJourneyView) {
    const visibleMembershipPaymentField = filterVisibleFields(form.fields).find(
      (f) => f.type === 'membership_payment',
    ) || null;

    const renderAiJourneyField = (field) => (
      <SessionSurveyAnswerBoundary key={field.id} readOnly={sessionReadOnly}>
        <FormRenderer
          departmentPlacement={{ form, hiddenIds: hiddenFieldIds, firstPage: currentPageIndex === 0, state: departmentCurrentSet, blockedReason: departmentCurrentSetBlocked }}
          groupInitialSelectionReady={groupInitialSelectionReady}
          membershipPaymentMemberId={applicantContinuationToken ? null : prefillMemberId}
          field={field}
          onCartChange={handleFieldChange}
          value={formValues[field.id]}
          onChange={(value) => handleFieldChange(field.id, value)}
          onFormNotListedTextChange={(text) => handleFormNotListedTextChange(field.id, text)}
          memberInfo={memberData}
          organizationInfo={effectiveOrganizationInfo}
          selectedOrgGuestAccess={selectedOrgGuestAccess}
          disabled={sessionReadOnly || disabledFieldIds.has(field.id)}
          onValidityChange={handleValidityChange}
          onRelationshipEmptyStateChange={handleRelationshipEmptyStateChange}
          onRecordSelectionOptionsChange={handleRecordSelectionOptionsChange}
          onRepeatableVisibilityChange={handleRepeatableVisibilityChange}
          formId={form?.id}
          formSlug={form?.slug}
          formMemberRoleId={prefillMember?.role_id || memberData?.role_id || communicationCreationRoleId}
          communicationMemberContext={communicationMemberContext}
          communicationAccess={communicationAccess}
          communicationEligibilityError={communicationEligibilityError}
          communicationEligibilityReady={communicationEligibilityReady}
          allFormValues={formValues}
          prefillData={prefillData}
          currentSetOptionLabels={departmentCurrentSet.currentSet.optionLabels}
          currentSetExistingBlankFieldsByRow={field.id === departmentCurrentSet.sectionIds.equipment ? departmentCurrentSet.existingBlankRequiredFieldsByRow : null}
          preserveValueWhenUnavailable={memberAffiliations.managedFieldIds.includes(field.id)}
          allFields={form?.fields || []}
          hiddenFieldIds={effectiveHiddenFieldIds}
          membershipFeeQuote={membershipFeeQuote}
          suppressPaymentSummary={field.id === visiblePaymentField?.id}
        />
      </SessionSurveyAnswerBoundary>
    );

    const renderAiJourneyPaymentSection = () => {
      if (visiblePaymentField) {
        return (
          <FormPaymentSubmit
            field={visiblePaymentField}
            formValues={formValues}
            buildPayload={buildSubmissionPayload}
            idempotencyKey={getIdempotencyKey()}
            onNewAttempt={rotateIdempotencyKey}
            disabled={sessionReadOnly || submitControl.disabled || !!departmentCurrentSetBlocked || !!applicantContinuationError || (applicantVerificationActive && applicantVerification.isPending)}
            disabledMessage={departmentCurrentSetBlocked || submitControl.message}
            busy={submitFormMutation.isPending}
            onPaid={() => { clearSavedAiJourneyState(loadedForm?.slug); rotateIdempotencyKey(); setSubmitted(true); }}
            onInvoiceConfirmed={() => { clearSavedAiJourneyState(loadedForm?.slug); setInvoiceOrderConfirmed(true); rotateIdempotencyKey(); setSubmitted(true); }}
            onPaymentAccepted={({ submissionId, provider, status, paymentSucceeded }) => {
              clearSavedAiJourneyState(loadedForm?.slug);
              rotateIdempotencyKey();
              paymentReturn.adoptPaymentAcceptance({
                submissionId, provider, status, paymentSucceeded,
              });
            }}
            onSetupComplete={(setup) => {
              clearSavedAiJourneyState(loadedForm?.slug);
              rotateIdempotencyKey();
              paymentReturn.adoptCompletion(
                typeof setup === 'string'
                  ? { submissionId: setup, provider: 'gocardless' }
                  : setup,
              );
            }}
            onNormalSubmit={async () => {
              clearSavedAiJourneyState(loadedForm?.slug);
              await handleSubmit();
            }}
            submitLabel={form.submit_button_text}
            membershipQuote={membershipFeeQuote}
            cartViewPresent={form.fields.some(f => f.type === 'sales_cart_view' && !effectiveHiddenFieldIds.has(f.id))}
            continueHref={memberInfo ? '/Dashboard' : '/'}
            continueLabel={memberInfo ? 'Go to member area' : 'Continue to site'}
            showFieldDescriptions
          />
        );
      }

      if (visibleMembershipPaymentField) {
        return (
          <div className="space-y-4">
            {renderAiJourneyField(visibleMembershipPaymentField)}
            {!membershipAwaitingPayment && (
              <Button
                type="button"
                className="w-full"
                disabled={submitFormMutation.isPending || submitControl.disabled}
                onClick={async () => {
                  clearSavedAiJourneyState(loadedForm?.slug);
                  await handleSubmit();
                }}
                data-testid="ai-journey-submit-button"
              >
                {submitFormMutation.isPending ? (
                  <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Submitting…</>
                ) : (
                  form.submit_button_text || 'Submit application'
                )}
              </Button>
            )}
          </div>
        );
      }

      return (
        <Button
          type="button"
          className="w-full"
          disabled={submitFormMutation.isPending || submitControl.disabled || !!departmentCurrentSetBlocked || !!applicantContinuationError}
          onClick={async () => {
            clearSavedAiJourneyState(loadedForm?.slug);
            await handleSubmit();
          }}
          data-testid="ai-journey-submit-button"
        >
          {submitFormMutation.isPending ? (
            <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Submitting…</>
          ) : (
            form.submit_button_text || 'Submit application'
          )}
        </Button>
      );
    };

    return withManagementReturn(
      <FormAiJourneyView
        rootForm={loadedForm}
        activeForm={form}
        formValues={formValues}
        fieldValidity={fieldValidity}
        onApplyAnswers={(answers) => {
          for (const [fid, val] of Object.entries(answers || {})) {
            handleFieldChange(fid, val);
          }
        }}
        onSwitchToStandardForm={
          rootAiJourneySettings.allow_standard_fallback
            ? () => setAiJourneyViewOverride('standard')
            : null
        }
        renderField={renderAiJourneyField}
        renderPaymentSection={renderAiJourneyPaymentSection}
        visiblePaymentField={visiblePaymentField || visibleMembershipPaymentField}
        submitControl={submitControl}
        isTransitioning={isTransitioning}
        transitionError={transitionError}
        submissionError={submissionError}
        membershipFeeQuote={membershipFeeQuote}
      />
    );
  }

  if (form.layout_type === 'card_swipe') {
    // Filter visible fields for card swipe layout
    const visibleCardFields = filterVisibleFields(form.fields);
    const currentField = visibleCardFields[currentStep];
    const isLastStep = visibleCardFields.length === 0
      || currentStep === visibleCardFields.length - 1;
    
    // Check if field has a value (for required check)
    const hasValue = formValues[currentField?.id];
    // Check if field passes format validation (default to true if not tracked)
    const isFormatValid = fieldValidity[currentField?.id] !== false;
    // Can proceed if: (not required OR has value) AND format is valid
    const canProceed = !currentField || ((!currentField.required || hasValue) && isFormatValid);

    return withManagementReturn(
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center">
        <FormPrefillBoundary state={prefillState} className="w-full min-w-0" style={{ maxWidth: getFormMaxWidth(form.form_width) }}>
        <Card data-form-cart-shell className="w-full min-w-0 border-slate-200" style={{ maxWidth: getFormMaxWidth(form.form_width) }} data-testid="form-width-container">
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <CardTitle className="min-w-0 break-words">{form.name}</CardTitle>
              <FormCartCount form={form} values={formValues} navigation={{ fields: filterVisibleFields(form.fields), pages: (form.pages || []).filter(p => !hiddenPageIds.has(p.id)), layout: form.layout_type, setPage: setCurrentPageIndex, setStep: setCurrentStep }} />
            </div>
            {form.description && <CardDescription className="whitespace-pre-line">{form.description}</CardDescription>}
            <SessionSurveyNotice feedback={sessionFeedback} sessionTitle={assignmentMeta?.session?.title} />
            <MemberChangeFormLink formId={form.id} disabled={!!urlPrefillMemberId || !!previewOrigin} />
            <div className="mt-3">
              <DepartmentCurrentSetNotice
                placement={{ form, hiddenIds: hiddenFieldIds, firstPage: currentStep === 0 }}
                state={departmentCurrentSet}
                blockedReason={departmentCurrentSetBlocked}
              />
            </div>
            <div className="flex gap-1 mt-4">
              {visibleCardFields.map((_, index) => (
                <div
                  key={index}
                  className={`h-1 flex-1 rounded ${
                    index <= currentStep ? 'bg-blue-600' : 'bg-slate-200'
                  }`}
                />
              ))}
            </div>
          </CardHeader>
          <CardContent className="min-h-[300px]">
            {hiddenRepeatableFields.map(hiddenField => (
              <RepeatableAvailabilityProbe
                key={`empty-probe-${hiddenField.id}`}
                field={hiddenField}
                value={formValues[hiddenField.id]}
                onChange={value => handleFieldChange(hiddenField.id, value)}
                onFormNotListedTextChange={text => handleFormNotListedTextChange(hiddenField.id, text)}
                memberInfo={memberData}
                organizationInfo={effectiveOrganizationInfo}
                selectedOrgGuestAccess={selectedOrgGuestAccess}
                disabled={disabledFieldIds.has(hiddenField.id)}
                onValidityChange={() => {}}
                onRelationshipEmptyStateChange={handleRelationshipEmptyStateChange}
                onRecordSelectionOptionsChange={handleRecordSelectionOptionsChange}
                onRepeatableVisibilityChange={handleRepeatableVisibilityChange}
                formId={form?.id}
                formSlug={form?.slug}
                formMemberRoleId={prefillMember?.role_id || memberData?.role_id || communicationCreationRoleId}
                communicationMemberContext={communicationMemberContext}
                communicationAccess={communicationAccess}
                communicationEligibilityError={communicationEligibilityError}
                communicationEligibilityReady={communicationEligibilityReady}
                allFormValues={formValues}
                prefillData={prefillData}
                currentSetOptionLabels={departmentCurrentSet.currentSet.optionLabels}
                currentSetExistingBlankFieldsByRow={hiddenField.id === departmentCurrentSet.sectionIds.equipment ? departmentCurrentSet.existingBlankRequiredFieldsByRow : null}
                preserveValueWhenUnavailable={memberAffiliations.managedFieldIds.includes(hiddenField.id)}
                allFields={form?.fields || []}
                hiddenFieldIds={effectiveHiddenFieldIds}
                membershipFeeQuote={membershipFeeQuote}
              />
            ))}
            {currentField && (
              <SessionSurveyAnswerBoundary readOnly={sessionReadOnly}><FormRenderer
                groupInitialSelectionReady={groupInitialSelectionReady}
                membershipPaymentMemberId={applicantContinuationToken ? null : prefillMemberId}
                key={currentStep}
                field={currentField}
                onCartChange={handleFieldChange}
                value={formValues[currentField.id]}
                onChange={(value) => {
                  handleFieldChange(currentField.id, value);
                  handleImageButtonAutoAdvance(currentField);
                }}
                onFormNotListedTextChange={(text) => handleFormNotListedTextChange(currentField.id, text)}
                memberInfo={memberData}
                organizationInfo={effectiveOrganizationInfo}
                selectedOrgGuestAccess={selectedOrgGuestAccess}
                disabled={sessionReadOnly || disabledFieldIds.has(currentField.id)}
                onValidityChange={handleValidityChange}
                onRelationshipEmptyStateChange={handleRelationshipEmptyStateChange}
                onRecordSelectionOptionsChange={handleRecordSelectionOptionsChange}
                onRepeatableVisibilityChange={handleRepeatableVisibilityChange}
                autoFocus={cardSwipeAutoFocusFor(currentField.type)}
                formId={form?.id}
                formSlug={form?.slug}
                formMemberRoleId={prefillMember?.role_id || memberData?.role_id || communicationCreationRoleId}
                communicationMemberContext={communicationMemberContext}
                communicationAccess={communicationAccess}
                communicationEligibilityError={communicationEligibilityError}
                communicationEligibilityReady={communicationEligibilityReady}
                allFormValues={formValues}
                prefillData={prefillData}
                currentSetOptionLabels={departmentCurrentSet.currentSet.optionLabels}
                currentSetExistingBlankFieldsByRow={currentField.id === departmentCurrentSet.sectionIds.equipment ? departmentCurrentSet.existingBlankRequiredFieldsByRow : null}
                preserveValueWhenUnavailable={memberAffiliations.managedFieldIds.includes(currentField.id)}
                allFields={form?.fields || []}
                hiddenFieldIds={effectiveHiddenFieldIds}
                membershipFeeQuote={membershipFeeQuote}
                suppressPaymentSummary={isLastStep && currentField.id === visiblePaymentField?.id}
              /></SessionSurveyAnswerBoundary>
            )}
          </CardContent>
          <div className="p-6 pt-0 flex flex-col gap-2">
            {/* Schema change warning */}
            {schemaChanged && schemaChangeMessage && (
              <div className="flex items-start gap-3 p-3 bg-warning/10 border border-warning/30 rounded-md mb-2">
                <AlertTriangle className="w-5 h-5 text-warning shrink-0 mt-0.5" />
                <div className="text-sm text-warning">
                  <p className="font-medium">Form has been updated</p>
                  <p className="text-warning">{schemaChangeMessage}</p>
                </div>
              </div>
            )}
            
            {/* Resume link display */}
            {showResumeLink && resumeToken && (
              <div className="mb-2 p-4 bg-green-50 border border-green-200 rounded-md">
                <p className="text-sm font-medium text-green-800 mb-2">Your progress has been saved!</p>
                <p className="text-xs text-green-700 mb-3">
                  Copy this link to continue later. Your draft will be available for 30 days.
                </p>
                <div className="flex items-center gap-2">
                  <input 
                    type="text" 
                    readOnly 
                    value={getResumeUrl()} 
                    className="flex-1 text-xs bg-white border border-green-300 rounded px-2 py-1.5 text-slate-600"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={copyResumeLink}
                    className="shrink-0"
                  >
                    {resumeLinkCopied ? (
                      <Check className="w-4 h-4 text-green-600" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </Button>
                </div>
              </div>
            )}
            
            {!canProceed && (
              <p className="text-sm text-warning text-center">
                {!isFormatValid 
                  ? 'Please fix the format error above to continue'
                  : 'Please complete the required field above to continue'}
              </p>
            )}
            {applicantContinuationError && !submissionError && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-md" role="alert" data-testid="applicant-continuation-error">
                <p className="text-sm text-amber-800">{applicantContinuationError}</p>
              </div>
            )}
            {(submissionError === RESPONDENT_SIGN_IN_SUBMIT_MESSAGE || (submissionIdentityRequired && submissionError)) ? (
              <RespondentSignInSubmitError message={submissionError} signedInElsewhere={!!memberInfo} />
            ) : submissionError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-md" data-testid="submission-error">
                <p className="text-sm text-red-700">{submissionError}</p>
              </div>
            )}
            {/* Task #944: Submitter "email me a copy" block (card_swipe layout) */}
            {form?.allow_submitter_email_copy && isLastStep && !sessionReadOnly && (
              <div className="p-3 border border-slate-200 rounded-md bg-slate-50 space-y-2" data-testid="block-submitter-copy">
                <label htmlFor="submitter-copy-email" className="block text-sm font-medium text-slate-700">Get a copy of your submission</label>
                <input
                  id="submitter-copy-email"
                  type="email"
                  value={submitterCopyEmail}
                  onChange={(e) => setSubmitterCopyEmail(e.target.value)}
                  placeholder="your.email@example.com"
                  className="w-full text-sm border border-slate-300 rounded px-2 py-1.5"
                  data-testid="input-submitter-copy-email"
                />
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={submitterCopyRequested}
                    onChange={(e) => setSubmitterCopyRequested(e.target.checked)}
                    className="mt-0.5"
                    data-testid="checkbox-submitter-copy-requested"
                  />
                  <span>Email me a Word copy of my submission</span>
                </label>
                {submitterCopyEmailInvalid && (
                  <p className="text-xs text-red-600" data-testid="text-submitter-copy-email-error">
                    Please enter a valid email address.
                  </p>
                )}
              </div>
            )}
            {isLastStep && visiblePaymentField && (
              <div className="w-full border-t pt-5" data-testid="form-payment-area">
                <FormPaymentSubmit
                  field={visiblePaymentField}
                  formValues={formValues}
                  buildPayload={buildSubmissionPayload}
                  idempotencyKey={getIdempotencyKey()}
                  onNewAttempt={rotateIdempotencyKey}
                  disabled={sessionReadOnly || !canProceed || submitControl.disabled || !!departmentCurrentSetBlocked || !!applicantContinuationError || (applicantVerificationActive && applicantVerification.isPending)}
                  disabledMessage={departmentCurrentSetBlocked || submitControl.message}
                  busy={submitFormMutation.isPending}
                  onPaid={() => { rotateIdempotencyKey(); setSubmitted(true); }}
                  onInvoiceConfirmed={() => { setInvoiceOrderConfirmed(true); rotateIdempotencyKey(); setSubmitted(true); }}
                  onPaymentAccepted={({ submissionId, provider, status, paymentSucceeded }) => {
                    rotateIdempotencyKey();
                    paymentReturn.adoptPaymentAcceptance({
                      submissionId, provider, status, paymentSucceeded,
                    });
                  }}
                  onSetupComplete={(setup) => {
                    rotateIdempotencyKey();
                    paymentReturn.adoptCompletion(
                      typeof setup === 'string'
                        ? { submissionId: setup, provider: 'gocardless' }
                        : setup,
                    );
                  }}
                  onNormalSubmit={handleSubmit}
                  submitLabel={form.submit_button_text}
                  membershipQuote={membershipFeeQuote}
                  cartViewPresent={form.fields.some(f => f.type === 'sales_cart_view' && !effectiveHiddenFieldIds.has(f.id))}
                  continueHref={memberInfo ? '/Dashboard' : '/'}
                  continueLabel={memberInfo ? 'Go to member area' : 'Continue to site'}
                  showFieldDescriptions
                />
              </div>
            )}
            <div className="flex justify-between gap-2">
              <Button
                variant="outline"
                onClick={() => returnFromCartPayment(currentStep === 0 ? returnToPreviousForm : () => setCurrentStep(currentStep - 1))}
                disabled={currentStep === 0 && !canReturnToPreviousForm}
                data-testid={currentStep === 0 && canReturnToPreviousForm
                  ? 'button-return-to-source-form'
                  : 'button-previous-step'}
              >
                <ChevronLeft className="w-4 h-4 mr-2" />
                {currentStep === 0 && canReturnToPreviousForm ? 'Back to previous form' : 'Previous'}
              </Button>
              
              <div className="flex gap-2">
                {/* Save & Continue Later button - only show when allowed (default on) */}
                {!isEnhancedAnonymousSurvey(form) && form?.allow_save_continue_later !== false && (
                  <Button
                    variant="outline"
                    onClick={() => saveDraftMutation.mutate()}
                    disabled={saveDraftMutation.isPending}
                  >
                    {saveDraftMutation.isPending ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                  </Button>
                )}
                
                {isLastStep && <span ref={setMembershipBackTarget} data-testid="membership-back-action-slot" />}
                {isLastStep && <span ref={setMembershipActionTarget} data-testid="membership-primary-action-slot" />}
                {membershipActions.size > 0 ? null : isLastStep ? (
                  !visiblePaymentField ? (
                  <Button
                    onClick={handleSubmit}
                    disabled={sessionReadOnly || membershipAwaitingPayment || !canProceed || submitControl.disabled || !!departmentCurrentSetBlocked || !!applicantContinuationError || (applicantVerificationActive && applicantVerification.isPending) || submitFormMutation.isPending}
                    className={hasMembershipPayment ? "bg-black text-white hover:bg-black/90" : "bg-blue-600 hover:bg-blue-700"}
                    data-testid="button-submit-form"
                  >
                    {submitFormMutation.isPending ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Submitting...
                      </>
                    ) : (
                      membershipCheckoutLoading ? 'Loading payment controls…' : membershipAwaitingPayment ? 'Continue to payment' : form.submit_button_text
                    )}
                  </Button>
                  ) : null
                ) : (
                  (sessionReadOnly || !(currentField?.type === 'image_buttons' && currentField?.auto_advance !== false && currentField?.hide_next_button === true && !disabledFieldIds.has(currentField?.id))) && (
                    <Button
                      onClick={() => setCurrentStep(currentStep + 1)}
                      disabled={!sessionReadOnly && (!canProceed || (departmentCurrentSet.active && !departmentCurrentSet.departmentId))}
                    >
                      Next
                      <ChevronRight className="w-4 h-4 ml-2" />
                    </Button>
                  )
                )}
              </div>
            </div>
            {isLastStep && submitControl.disabled && submitControl.message && (
              <p className="text-xs text-warning text-center mt-2" data-testid="text-submit-disabled-message">
                {submitControl.message}
              </p>
            )}
            {isLastStep && departmentCurrentSetBlocked && (
              <p className="text-xs text-warning text-center mt-2" data-testid="text-current-set-submit-blocked">
                {departmentCurrentSetBlocked}
              </p>
            )}
            {isLastStep && <FormConsentNotice configuration={consentConfiguration} />}
          </div>
        </Card>
        </FormPrefillBoundary>
      </div>
    );
  }

  // Standard layout with optional pages.
  // Shared with the embedded Canvas form block (IEditFormElement) via
  // getFormPagination so navigation + per-page validation behave identically.
  const {
    visiblePages,
    hasPages,
    getCurrentPageFields,
    validateCurrentPage,
    scrollToForm,
    goToNextPage,
    goToPreviousPage,
    isFirstPage,
    isLastPage,
    currentPage,
    displayFields,
  } = getFormPagination({
    navigationBlockedReason: departmentCurrentSet.active && !departmentCurrentSet.departmentId ? 'Choose the Department to update before continuing.' : null,
    form,
    formValues,
    hiddenPageIds,
    currentPageIndex,
    setCurrentPageIndex,
    filterVisibleFields,
    formContainerRef,
    toast,
  });

  return withManagementReturn(
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8" ref={formContainerRef}>
      <FormTransitionOverlay active={isTransitioning} prefillState={prefillState}>
      <div className="w-full min-w-0 mx-auto" style={{ maxWidth: getFormMaxWidth(form.form_width) }} data-testid="form-width-container">
        <Card data-form-cart-shell className="border-slate-200">
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <CardTitle className="min-w-0 break-words">{form.name}</CardTitle>
              <div className="flex items-center gap-2 shrink-0">
                {rootAiJourneyEnabled && form?.id === loadedForm?.id && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setAiJourneyViewOverride('ai')}
                    data-testid="button-switch-to-ai-journey"
                  >
                    <Sparkles className="w-3.5 h-3.5 mr-1.5 text-blue-600" aria-hidden="true" />
                    Guided AI chat
                  </Button>
                )}
                <FormCartCount form={form} values={formValues} navigation={{ fields: filterVisibleFields(form.fields), pages: visiblePages, layout: form.layout_type, setPage: setCurrentPageIndex, setStep: setCurrentStep }} />
              </div>
            </div>
            {form.description && <CardDescription className="whitespace-pre-line">{form.description}</CardDescription>}
            <SessionSurveyNotice feedback={sessionFeedback} sessionTitle={assignmentMeta?.session?.title} />
            <MemberChangeFormLink formId={form.id} disabled={!!urlPrefillMemberId || !!previewOrigin} />
            <div className="mt-3">
              <DepartmentCurrentSetNotice
                placement={{ form, hiddenIds: hiddenFieldIds, firstPage: currentPageIndex === 0 }}
                state={departmentCurrentSet}
                blockedReason={departmentCurrentSetBlocked}
              />
            </div>
            {surveyIntroText(form) && (
              <p className="text-sm text-slate-600 whitespace-pre-line mt-2" data-testid="survey-intro-text">{surveyIntroText(form)}</p>
            )}
            {certificateGrant && assignmentMeta?.invitation_prefill?.association?.status === 'unlinked' && assignmentMeta.invitation_prefill.association.can_confirm && (
              <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm" data-testid="survey-attendee-confirmation">
                  <>
                    <p className="mt-1">If you are the attendee, you can use your member profile to fill the configured fields. Saved answers and edits will not be replaced. This also enables prefill when this invitation is reopened.</p>
                    <Button type="button" variant="outline" className="mt-2" disabled={confirmInvitationAttendee.isPending} onClick={() => confirmInvitationAttendee.mutate()}>
                      {confirmInvitationAttendee.isPending ? 'Loading member details…' : 'Use my member details'}
                    </Button>
                  </>
              </div>
            )}
            {showSurveyProgress(form) && (() => {
              const progress = surveyProgress(form, effectiveHiddenFieldIds, formValues);
              return (
                <div className="mt-4" data-testid="survey-progress" role="progressbar" aria-valuenow={progress.answered} aria-valuemin={0} aria-valuemax={progress.total} aria-label="Survey progress">
                  <div className="flex items-center justify-between mb-1 text-sm text-slate-600">
                    <span>Progress</span>
                    <span>{progress.answered} of {progress.total} answered</span>
                  </div>
                  <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                    <div className="h-full bg-blue-600 rounded-full transition-all" style={{ width: `${progress.pct}%` }} />
                  </div>
                </div>
              );
            })()}
            {/* Page progress indicator */}
            {hasPages && (
              <div className="mt-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-600">
                    {currentPage?.title || `Page ${currentPageIndex + 1}`}
                  </span>
                  <span className="text-sm text-slate-500">
                    {currentPageIndex + 1} of {visiblePages.length}
                  </span>
                </div>
                <div className="flex gap-1">
                  {visiblePages.map((_, index) => (
                    <div
                      key={index}
                      className={`h-1.5 flex-1 rounded-full transition-colors ${
                        index <= currentPageIndex ? 'bg-blue-600' : 'bg-slate-200'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}
          </CardHeader>
          <CardContent className="space-y-6">
            {hiddenRepeatableFields.map(hiddenField => (
              <RepeatableAvailabilityProbe
                key={`empty-probe-${hiddenField.id}`}
                field={hiddenField}
                value={formValues[hiddenField.id]}
                onChange={value => handleFieldChange(hiddenField.id, value)}
                onFormNotListedTextChange={text => handleFormNotListedTextChange(hiddenField.id, text)}
                memberInfo={memberData}
                organizationInfo={effectiveOrganizationInfo}
                selectedOrgGuestAccess={selectedOrgGuestAccess}
                disabled={disabledFieldIds.has(hiddenField.id)}
                onValidityChange={() => {}}
                onRelationshipEmptyStateChange={handleRelationshipEmptyStateChange}
                onRecordSelectionOptionsChange={handleRecordSelectionOptionsChange}
                onRepeatableVisibilityChange={handleRepeatableVisibilityChange}
                formId={form?.id}
                formSlug={form?.slug}
                formMemberRoleId={prefillMember?.role_id || memberData?.role_id || communicationCreationRoleId}
                communicationMemberContext={communicationMemberContext}
                communicationAccess={communicationAccess}
                communicationEligibilityError={communicationEligibilityError}
                communicationEligibilityReady={communicationEligibilityReady}
                allFormValues={formValues}
                prefillData={prefillData}
                currentSetOptionLabels={departmentCurrentSet.currentSet.optionLabels}
                currentSetExistingBlankFieldsByRow={hiddenField.id === departmentCurrentSet.sectionIds.equipment ? departmentCurrentSet.existingBlankRequiredFieldsByRow : null}
                preserveValueWhenUnavailable={memberAffiliations.managedFieldIds.includes(hiddenField.id)}
                allFields={form?.fields || []}
                hiddenFieldIds={effectiveHiddenFieldIds}
                membershipFeeQuote={membershipFeeQuote}
              />
            ))}
            {/* Render fields - badge page or standard layout */}
            {(() => {
              const isBadgePage = currentPage?.page_style === 'name_badge';
              const columnCount = currentPage?.column_count || 1;
              
              const unassignedFields = currentPageIndex === 0 
                ? displayFields.filter(f => !f.page_id) 
                : [];
              const pageAssignedFields = displayFields.filter(f => 
                f.page_id === currentPage?.id
              );

              const renderField = (field) => (
                <SessionSurveyAnswerBoundary key={field.id} readOnly={sessionReadOnly}><FormRenderer
                  departmentPlacement={{ form, hiddenIds: hiddenFieldIds, firstPage: currentPageIndex === 0, state: departmentCurrentSet, blockedReason: departmentCurrentSetBlocked }}
                  groupInitialSelectionReady={groupInitialSelectionReady}
                  membershipPaymentMemberId={applicantContinuationToken ? null : prefillMemberId}
                  key={field.id}
                  field={field}
                  onCartChange={handleFieldChange}
                  value={formValues[field.id]}
                  onChange={(value) => {
                    handleFieldChange(field.id, value);
                    handleImageButtonAutoAdvance(field);
                  }}
                  onFormNotListedTextChange={(text) => handleFormNotListedTextChange(field.id, text)}
                  memberInfo={memberData}
                  organizationInfo={effectiveOrganizationInfo}
                  selectedOrgGuestAccess={selectedOrgGuestAccess}
                  disabled={sessionReadOnly || disabledFieldIds.has(field.id)}
                  onValidityChange={handleValidityChange}
                  onRelationshipEmptyStateChange={handleRelationshipEmptyStateChange}
                  onRecordSelectionOptionsChange={handleRecordSelectionOptionsChange}
                  onRepeatableVisibilityChange={handleRepeatableVisibilityChange}
                  formId={form?.id}
                  formSlug={form?.slug}
                  formMemberRoleId={prefillMember?.role_id || memberData?.role_id || communicationCreationRoleId}
                  communicationMemberContext={communicationMemberContext}
                  communicationAccess={communicationAccess}
                  communicationEligibilityError={communicationEligibilityError}
                  communicationEligibilityReady={communicationEligibilityReady}
                  allFormValues={formValues}
                  prefillData={prefillData}
                  currentSetOptionLabels={departmentCurrentSet.currentSet.optionLabels}
                  currentSetExistingBlankFieldsByRow={field.id === departmentCurrentSet.sectionIds.equipment ? departmentCurrentSet.existingBlankRequiredFieldsByRow : null}
                  preserveValueWhenUnavailable={memberAffiliations.managedFieldIds.includes(field.id)}
                  allFields={form?.fields || []}
                  hiddenFieldIds={effectiveHiddenFieldIds}
                  membershipFeeQuote={membershipFeeQuote}
                  suppressPaymentSummary={(isLastPage || !hasPages) && field.id === visiblePaymentField?.id}
                /></SessionSurveyAnswerBoundary>
              );

              if (isBadgePage) {
                const bs = currentPage.badge_style || {};
                const badgeWidth = bs.width || 400;
                const badgeHeight = bs.height || 280;
                const accentColor = bs.accent_color || '#3b82f6';
                const bgColor = bs.background_color || '#ffffff';
                const borderColor = bs.border_color || '#e2e8f0';
                const badgeRef = `badge-page-${currentPage.id}`;

                const handlePrintBadge = () => {
                  const el = document.querySelector(`[data-badge-id="${badgeRef}"]`);
                  if (!el) return;
                  const clone = el.cloneNode(true);
                  clone.querySelectorAll('input, select, button, textarea').forEach(ctrl => {
                    const span = document.createElement('span');
                    span.textContent = ctrl.value || ctrl.textContent || '';
                    span.style.cssText = ctrl.style.cssText;
                    ctrl.parentNode.replaceChild(span, ctrl);
                  });
                  const printWindow = window.open('', '_blank', 'width=600,height=400');
                  if (!printWindow) return;
                  printWindow.document.write(`<!DOCTYPE html><html><head><title>Name Badge</title><style>body{margin:0;display:flex;justify-content:center;align-items:center;min-height:100vh;background:#fff}@media print{body{margin:0;padding:0}@page{size:auto;margin:10mm}}</style></head><body>${clone.outerHTML}</body></html>`);
                  printWindow.document.close();
                  setTimeout(() => { printWindow.print(); }, 250);
                };

                const badgeFields = pageAssignedFields;
                const gridClass = columnCount === 2
                  ? 'grid grid-cols-1 md:grid-cols-2 gap-4'
                  : columnCount === 3
                    ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4'
                    : null;

                return (
                  <div className="flex flex-col items-center gap-4" data-testid="badge-page-wrapper">
                    {unassignedFields.length > 0 && (
                      <div className="w-full space-y-4 mb-2">
                        {unassignedFields.map(renderField)}
                      </div>
                    )}
                    <div
                      data-badge-id={badgeRef}
                      data-testid="badge-page-container"
                      style={{
                        width: `${badgeWidth}px`,
                        minHeight: `${badgeHeight}px`,
                        backgroundColor: bgColor,
                        border: `2px solid ${borderColor}`,
                        borderRadius: '12px',
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column',
                        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                      }}
                    >
                      <div style={{ height: '6px', backgroundColor: accentColor, flexShrink: 0 }} />
                      <div style={{ flex: 1, padding: '16px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {gridClass ? (
                          <div className={gridClass}>
                            {Array.from({ length: columnCount }).map((_, colIndex) => {
                              const colFields = badgeFields.filter(f => (f.column_index || 0) === colIndex);
                              return (
                                <div key={colIndex} className="space-y-3">
                                  {colFields.map(renderField)}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {badgeFields.map(renderField)}
                          </div>
                        )}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handlePrintBadge}
                      data-testid="button-print-badge"
                    >
                      <Printer className="w-4 h-4 mr-2" />
                      Print Badge
                    </Button>
                  </div>
                );
              }

              if (columnCount === 1) {
                return displayFields.map(renderField);
              }
              
              const gridClass = columnCount === 2 
                ? 'grid grid-cols-1 md:grid-cols-2 gap-4' 
                : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4';

              // Payment fields must render full-width regardless of column assignment.
              const isPaymentField = (f) => f.type === 'membership_payment' || f.type === 'payment';
              const unassignedNonPayment = unassignedFields.filter(f => !isPaymentField(f));
              const unassignedPayment = unassignedFields.filter(isPaymentField);
              const assignedPayment = pageAssignedFields.filter(isPaymentField);
              const fullWidthPaymentFields = [...unassignedPayment, ...assignedPayment];
              
              return (
                <>
                  {unassignedNonPayment.length > 0 && (
                    <div className="space-y-4 mb-4">
                      {unassignedNonPayment.map(renderField)}
                    </div>
                  )}
                  <div className={gridClass}>
                    {Array.from({ length: columnCount }).map((_, colIndex) => {
                      const columnFields = pageAssignedFields.filter(f => 
                        !isPaymentField(f) && (f.column_index || 0) === colIndex
                      );
                      return (
                        <div key={colIndex} className="space-y-4">
                          {columnFields.map(renderField)}
                        </div>
                      );
                    })}
                  </div>
                  {fullWidthPaymentFields.length > 0 && (
                    <div className="space-y-4 mt-4">
                      {fullWidthPaymentFields.map(renderField)}
                    </div>
                  )}
                </>
              );
            })()}
            {/* Schema change warning */}
            {schemaChanged && schemaChangeMessage && (
              <div className="flex items-start gap-3 p-3 bg-warning/10 border border-warning/30 rounded-md mb-4">
                <AlertTriangle className="w-5 h-5 text-warning shrink-0 mt-0.5" />
                <div className="text-sm text-warning">
                  <p className="font-medium">Form has been updated</p>
                  <p className="text-warning">{schemaChangeMessage}</p>
                </div>
              </div>
            )}
            
            {/* Resume link display */}
            {showResumeLink && resumeToken && (
              <div className="mb-4 p-4 bg-green-50 border border-green-200 rounded-md">
                <p className="text-sm font-medium text-green-800 mb-2">Your progress has been saved!</p>
                <p className="text-xs text-green-700 mb-3">
                  Copy this link to continue later. Your draft will be available for 30 days.
                </p>
                <div className="flex items-center gap-2">
                  <input 
                    type="text" 
                    readOnly 
                    value={getResumeUrl()} 
                    className="flex-1 text-xs bg-white border border-green-300 rounded px-2 py-1.5 text-slate-600"
                    data-testid="input-resume-link"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={copyResumeLink}
                    className="shrink-0"
                    data-testid="button-copy-resume-link"
                  >
                    {resumeLinkCopied ? (
                      <Check className="w-4 h-4 text-green-600" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </Button>
                </div>
              </div>
            )}
            
            {/* Submission error display */}
            {applicantContinuationError && !submissionError && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-md" role="alert" data-testid="applicant-continuation-error">
                <p className="text-sm text-amber-800">{applicantContinuationError}</p>
              </div>
            )}
            {(submissionError === RESPONDENT_SIGN_IN_SUBMIT_MESSAGE || (submissionIdentityRequired && submissionError)) ? (
              <RespondentSignInSubmitError className="mb-4" message={submissionError} signedInElsewhere={!!memberInfo} />
            ) : submissionError && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-md" data-testid="submission-error">
                <p className="text-sm text-red-700">{submissionError}</p>
              </div>
            )}

            {/* Task #944: Submitter "email me a copy" block (standard layout, last page only) */}
            {form?.allow_submitter_email_copy && (!hasPages || isLastPage) && !sessionReadOnly && (
              <div className="mb-4 p-3 border border-slate-200 rounded-md bg-slate-50 space-y-2" data-testid="block-submitter-copy">
                <label htmlFor="submitter-copy-email" className="block text-sm font-medium text-slate-700">Get a copy of your submission</label>
                <input
                  id="submitter-copy-email"
                  type="email"
                  value={submitterCopyEmail}
                  onChange={(e) => setSubmitterCopyEmail(e.target.value)}
                  placeholder="your.email@example.com"
                  className="w-full text-sm border border-slate-300 rounded px-2 py-1.5"
                  data-testid="input-submitter-copy-email"
                />
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={submitterCopyRequested}
                    onChange={(e) => setSubmitterCopyRequested(e.target.checked)}
                    className="mt-0.5"
                    data-testid="checkbox-submitter-copy-requested"
                  />
                  <span>Email me a Word copy of my submission</span>
                </label>
                {submitterCopyEmailInvalid && (
                  <p className="text-xs text-red-600" data-testid="text-submitter-copy-email-error">
                    Please enter a valid email address.
                  </p>
                )}
              </div>
            )}

            <div className="space-y-5 pt-4" data-testid="form-final-actions">
              {(isLastPage || !hasPages) && visiblePaymentField && (
                <div className="w-full border-t pt-5" data-testid="form-payment-area">
                  <FormPaymentSubmit
                    field={visiblePaymentField}
                    formValues={formValues}
                    buildPayload={buildSubmissionPayload}
                    idempotencyKey={getIdempotencyKey()}
                    onNewAttempt={rotateIdempotencyKey}
                  disabled={sessionReadOnly || submitControl.disabled || !!departmentCurrentSetBlocked || !!applicantContinuationError || (applicantVerificationActive && applicantVerification.isPending)}
                    disabledMessage={departmentCurrentSetBlocked || submitControl.message}
                    busy={submitFormMutation.isPending}
                    onPaid={() => { rotateIdempotencyKey(); setSubmitted(true); }}
                    onInvoiceConfirmed={() => { setInvoiceOrderConfirmed(true); rotateIdempotencyKey(); setSubmitted(true); }}
                    onPaymentAccepted={({ submissionId, provider, status, paymentSucceeded }) => {
                      rotateIdempotencyKey();
                      paymentReturn.adoptPaymentAcceptance({
                        submissionId, provider, status, paymentSucceeded,
                      });
                    }}
                    onSetupComplete={(setup) => {
                      rotateIdempotencyKey();
                      paymentReturn.adoptCompletion(
                        typeof setup === 'string'
                          ? { submissionId: setup, provider: 'gocardless' }
                          : setup,
                      );
                    }}
                    onNormalSubmit={handleSubmit}
                    submitLabel={form.submit_button_text}
                    membershipQuote={membershipFeeQuote}
                    cartViewPresent={form.fields.some(f => f.type === 'sales_cart_view' && !effectiveHiddenFieldIds.has(f.id))}
                    continueHref={memberInfo ? '/Dashboard' : '/'}
                    continueLabel={memberInfo ? 'Go to member area' : 'Continue to site'}
                    showFieldDescriptions
                  />
                </div>
              )}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                {/* Previous button (only show if we have pages and not on first page) */}
                {hasPages && !isFirstPage ? (
                  <Button
                    variant="outline"
                    onClick={() => returnFromCartPayment(goToPreviousPage)}
                    className="w-full sm:w-auto"
                  >
                    <ChevronLeft className="w-4 h-4 mr-2" />
                    Previous
                  </Button>
                ) : canReturnToPreviousForm ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={returnToPreviousForm}
                    className="w-full sm:w-auto"
                    data-testid="button-return-to-source-form"
                  >
                    <ChevronLeft className="w-4 h-4 mr-2" />
                    Back to previous form
                  </Button>
                ) : (
                  <div />
                )}

                <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:justify-end">
                {/* Save & Continue Later button - only show when allowed (default on) */}
                {!isEnhancedAnonymousSurvey(form) && form?.allow_save_continue_later !== false && (
                  <Button
                    variant="outline"
                    onClick={() => saveDraftMutation.mutate()}
                    disabled={saveDraftMutation.isPending}
                    className="w-full sm:w-auto"
                    data-testid="button-save-draft"
                  >
                    {saveDraftMutation.isPending ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4 mr-2" />
                        Save & Continue Later
                      </>
                    )}
                  </Button>
                )}
                
                {/* Next/Submit button */}
                {(!hasPages || isLastPage) && <span ref={setMembershipBackTarget} data-testid="membership-back-action-slot" />}
                {(!hasPages || isLastPage) && <span ref={setMembershipActionTarget} data-testid="membership-primary-action-slot" />}
                {hasPages && !isLastPage ? (
                  sessionReadOnly || !(displayFields.some(f => f.type === 'image_buttons' && f.auto_advance !== false && f.hide_next_button === true && !disabledFieldIds.has(f.id))) ? (
                    <Button
                      onClick={sessionReadOnly ? () => setCurrentPageIndex(currentPageIndex + 1) : goToNextPage}
                      className="bg-blue-600 hover:bg-blue-700"
                    >
                      Next
                      <ChevronRight className="w-4 h-4 ml-2" />
                    </Button>
                  ) : null
                ) : !visiblePaymentField && membershipActions.size === 0 ? (
                  <Button
                    onClick={handleSubmit}
                    disabled={sessionReadOnly || membershipAwaitingPayment || submitControl.disabled || !!departmentCurrentSetBlocked || !!applicantContinuationError || (applicantVerificationActive && applicantVerification.isPending) || submitFormMutation.isPending}
                    className={hasMembershipPayment ? "bg-black text-white hover:bg-black/90" : "bg-blue-600 hover:bg-blue-700"}
                    data-testid="button-submit-form"
                  >
                    {submitFormMutation.isPending ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Submitting...
                      </>
                    ) : (
                      membershipCheckoutLoading ? 'Loading payment controls…' : membershipAwaitingPayment ? 'Continue to payment' : form.submit_button_text
                    )}
                  </Button>
                ) : null}
                </div>
              </div>
            </div>
            {(isLastPage || !hasPages) && submitControl.disabled && submitControl.message && (
              <p className="text-xs text-warning text-center mt-2" data-testid="text-submit-disabled-message">
                {submitControl.message}
              </p>
            )}
            {(isLastPage || !hasPages) && departmentCurrentSetBlocked && (
              <p className="text-xs text-warning text-center mt-2" data-testid="text-current-set-submit-blocked">
                {departmentCurrentSetBlocked}
              </p>
            )}
            {(isLastPage || !hasPages) && <FormConsentNotice configuration={consentConfiguration} />}
          </CardContent>
        </Card>
      </div>
      </FormTransitionOverlay>
    </div>
  );
}