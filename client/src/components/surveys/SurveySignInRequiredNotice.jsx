import React from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import {
  surveySignInPolicy,
  surveyDedupeAdminWarning,
} from "../../../../shared/surveyCompletionPolicy.js";

function effectiveSurveySnapshot(form, versions = []) {
  if (!form) return null;
  const currentNumber = Number(form.survey_settings?.current_version);
  const current = (versions || []).find(row => row?.form_id === form.id && Number(row.version_number) === currentNumber);
  return {
    settings: current ? current.survey_settings : form.survey_settings,
    fields: current ? current.fields : form.fields,
  };
}

/**
 * Which settings will public respondents actually meet? The published snapshot
 * is authoritative; before first publication the working settings/fields are
 * the best indication of what will be published.
 */
export function surveyRequiresRespondentSignIn(form, versions = []) {
  const effective = effectiveSurveySnapshot(form, versions);
  if (!effective) return false;
  return surveySignInPolicy(effective.settings, effective.fields).requiresSignIn;
}

export function surveySignInNoticePolicy(form, versions = []) {
  const effective = effectiveSurveySnapshot(form, versions);
  if (!effective) return null;
  const policy = surveySignInPolicy(effective.settings, effective.fields);
  if (policy.verifiedOnly) {
    return { kind: "verified_anonymous", anonymous: true };
  }
  const warning = surveyDedupeAdminWarning(effective.settings, effective.fields, {
    requireAuthentication: Boolean(form.require_authentication),
  });
  if (warning === "missing_email") {
    return { kind: "dedupe_without_email", anonymous: policy.anonymous };
  }
  if (warning === "optional_email") {
    return { kind: "dedupe_optional_email", anonymous: policy.anonymous };
  }
  return null;
}

// Shares query keys with AssignmentVersionNotice so lists do not refetch.
export default function SurveySignInRequiredNotice({ formId, accessMode = "public", className = "" }) {
  const formQuery = useQuery({
    queryKey: ["survey-assignment-version-form", formId],
    queryFn: () => base44.entities.Form.filter({ id: formId }),
    enabled: !!formId,
  });
  const versionsQuery = useQuery({
    queryKey: ["survey-assignment-versions", formId],
    queryFn: () => base44.entities.SurveyVersion.filter({ form_id: formId }),
    enabled: !!formId,
  });
  // Members-only links already require sign-in for everyone.
  if (!formId || accessMode === "authenticated") return null;
  const form = formQuery.data?.find(row => row.id === formId);
  const notice = surveySignInNoticePolicy(form, versionsQuery.data);
  if (!notice) return null;

  let text = "";
  if (notice.kind === "verified_anonymous") {
    text = "This survey keeps answers anonymous and allows one response per person, so respondents will be asked to sign in unless they open it from an invitation link. People without a portal account can only respond through an invitation link.";
  } else if (notice.kind === "dedupe_without_email") {
    text = notice.anonymous
      ? "This survey keeps answers anonymous and prevents duplicate responses, but has no email field. Signed-out visitors without an invitation link will be asked to sign in before seeing the questions. Add a required Email field to allow responses without a portal account."
      : "This survey allows one response per person, but has no email field. Signed-out visitors without an invitation link will be asked to sign in before seeing the questions. Add a required Email field to allow responses without a portal account.";
  } else if (notice.kind === "dedupe_optional_email") {
    text = "This survey prevents duplicate responses, but its email field is optional. Signed-out visitors who leave the email blank will not be able to submit unless they sign in or use an invitation link.";
  }

  return (
    <p
      className={`rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800 ${className}`}
      data-testid={`survey-sign-in-required-notice-${formId}`}
    >
      {text}
    </p>
  );
}
