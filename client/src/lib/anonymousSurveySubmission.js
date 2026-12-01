import { isEnhancedAnonymousSurvey } from '../../../shared/surveyCompletionPolicy.js';

// Identity authority is the session or the verified invitation, never a URL
// prefill ID, collected email, CRM context, or browser-side side effect.
export function anonymousSurveySubmissionPayload(form, payload) {
  if (!isEnhancedAnonymousSurvey(form)) return payload;
  return {
    form_id: form.id,
    form_name: form.name,
    submission_data: payload.submission_data,
  };
}
// Task #5998: anonymous once-only surveys need a signed-in member or verified
// invitation to submit. The return URL is the survey path and query only; the
// invitation fragment (if any) never travels to the login page or analytics.
export function respondentSignInUrl(location = window.location) {
  return `/login?returnTo=${encodeURIComponent(`${location.pathname}${location.search}`)}`;
}

export function isRespondentSignInRequiredError(error) {
  return error?.status === 401 && error?.errorData?.code === 'RESPONDENT_IDENTITY_REQUIRED';
}

export const RESPONDENT_SIGN_IN_SUBMIT_MESSAGE =
  'Please sign in to submit this survey. Your answers stay anonymous: signing in only records that you completed it, so each person responds once. If you were sent an invitation link, open that link instead.';

export const RESPONDENT_SIGN_IN_LEAVE_WARNING =
  'Signing in will leave this page, and the answers you have entered here will not be kept. You will return to this survey after signing in and will need to enter your answers again. Continue to sign in?';

// A session for another organisation is still recognised by the login page,
// which would bounce the visitor straight back to this survey. End that
// session first so the login form is usable, then return here. Fails closed:
// if sign-out does not succeed we do not navigate into a redirect loop.
export async function signOutThenSignIn({
  fetchImpl = (...args) => fetch(...args),
  storage = window.localStorage,
  navigate = (url) => window.location.assign(url),
  location = window.location,
} = {}) {
  const response = await fetchImpl('/api/auth/logout', { method: 'POST', credentials: 'include' });
  if (!response?.ok) throw new Error('Unable to sign out of your current account. Please sign out and try again.');
  try {
    storage?.removeItem('agcas_member');
    storage?.removeItem('agcas_organization');
  } catch { /* Storage can be unavailable; the server session is already ended. */ }
  navigate(respondentSignInUrl(location));
}
