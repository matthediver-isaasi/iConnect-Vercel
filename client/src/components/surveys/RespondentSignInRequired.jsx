import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LogIn } from "lucide-react";
import {
  respondentSignInUrl,
  signOutThenSignIn,
  RESPONDENT_SIGN_IN_SUBMIT_MESSAGE,
  RESPONDENT_SIGN_IN_LEAVE_WARNING,
} from "@/lib/anonymousSurveySubmission";

// Shared sign-in action. A visitor signed in to ANOTHER organisation must
// sign out first, otherwise the login page redirects them straight back.
function useRespondentSignIn({ signedInElsewhere, navigate, signOut }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const start = async () => {
    setError(null);
    if (!signedInElsewhere) {
      navigate(respondentSignInUrl());
      return;
    }
    setBusy(true);
    try {
      await signOut({ navigate });
    } catch (err) {
      setError(err?.message || "Unable to sign out of your current account.");
      setBusy(false);
    }
  };
  return { busy, error, start };
}

// Shown BEFORE the questions when a dedupe-enabled survey cannot collect an
// email in the form (or requires verified anonymous completion) and is opened
// without a same-tenant session or verified invitation.
export function RespondentSignInPrompt({
  eventTitle = null,
  anonymous = true,
  showInvitationHint = true,
  signedInElsewhere = false,
  navigate = (url) => window.location.assign(url),
  signOut = signOutThenSignIn,
}) {
  const { busy, error, start } = useRespondentSignIn({ signedInElsewhere, navigate, signOut });
  return (
    <Card className="w-full max-w-md border-slate-200">
      <CardContent className="p-8 text-center space-y-4" data-testid="survey-respondent-sign-in-required">
        <LogIn className="mx-auto h-8 w-8 text-blue-600" />
        <h1 className="text-xl font-semibold text-slate-900">Sign in to complete this survey</h1>
        {eventTitle && <p className="text-sm font-medium text-slate-700">{eventTitle}</p>}
        <p className="text-sm text-slate-600">
          {anonymous
            ? "Each person can respond to this survey once. Your answers stay anonymous: signing in only records that you have completed it."
            : "Each person can respond to this survey once. Signing in verifies your identity so only one response is recorded per person."}
        </p>
        {signedInElsewhere && (
          <p className="text-sm text-slate-600" data-testid="text-survey-signed-in-elsewhere">
            You are signed in with an account that cannot complete this survey. Sign out and sign in with your account for this organisation.
          </p>
        )}
        <Button
          className="w-full bg-blue-600 hover:bg-blue-700"
          onClick={start}
          disabled={busy}
          data-testid="button-survey-sign-in"
        >
          {signedInElsewhere ? "Sign out and sign in" : "Sign in"}
        </Button>
        {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        {showInvitationHint && (
          <p className="text-xs text-slate-500">
            If you were sent a personal invitation link for this survey, open that link instead; you will not need to sign in.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// Shown when the server still rejects a submission because a respondent
// identity is required (for example an optional email field was left blank or
// the session expired while answering). Typed answers cannot be carried across
// sign-in, so the visitor is warned before leaving the page.
export function RespondentSignInSubmitError({
  className = "",
  message = RESPONDENT_SIGN_IN_SUBMIT_MESSAGE,
  signedInElsewhere = false,
  confirm = (msg) => window.confirm(msg),
  navigate = (url) => window.location.assign(url),
  signOut = signOutThenSignIn,
}) {
  const { busy, error, start } = useRespondentSignIn({ signedInElsewhere, navigate, signOut });
  return (
    <div className={`p-3 bg-amber-50 border border-amber-200 rounded-md space-y-2 ${className}`} role="alert" data-testid="submission-sign-in-required">
      <p className="text-sm text-amber-900">{message}</p>
      <p className="text-xs text-amber-800">Answers you have entered on this page will not be kept when you leave to sign in.</p>
      <Button
        type="button"
        size="sm"
        className="bg-blue-600 hover:bg-blue-700"
        disabled={busy}
        onClick={() => { if (confirm(RESPONDENT_SIGN_IN_LEAVE_WARNING)) start(); }}
        data-testid="button-submission-sign-in"
      >
        <LogIn className="mr-2 h-4 w-4" />
        {signedInElsewhere ? "Sign out and sign in to submit" : "Sign in to submit"}
      </Button>
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
