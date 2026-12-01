import React from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { requiresVerifiedRespondentIdentity } from "../../../../shared/surveyCompletionPolicy.js";

/**
 * Task #5998: which settings will public respondents actually meet? The
 * published snapshot is authoritative; before first publication the working
 * settings are the best indication of what will be published.
 */
export function surveyRequiresRespondentSignIn(form, versions = []) {
  if (!form) return false;
  const currentNumber = Number(form.survey_settings?.current_version);
  const current = (versions || []).find(row => row?.form_id === form.id && Number(row.version_number) === currentNumber);
  return requiresVerifiedRespondentIdentity(current ? current.survey_settings : form.survey_settings);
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
  if (!surveyRequiresRespondentSignIn(form, versionsQuery.data)) return null;
  return (
    <p
      className={`rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800 ${className}`}
      data-testid={`survey-sign-in-required-notice-${formId}`}
    >
      This survey keeps answers anonymous and allows one response per person, so respondents will be asked to sign in
      unless they open it from an invitation link. People without a portal account can only respond through an invitation link.
    </p>
  );
}
