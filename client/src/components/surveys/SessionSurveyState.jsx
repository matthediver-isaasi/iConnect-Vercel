import React from "react";

export function SessionSurveyNotice({ feedback, sessionTitle }) {
  if (!feedback) return null;
  return (
    <div role="status" className="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
      {sessionTitle && <p className="font-medium">Feedback for {sessionTitle}</p>}
      {feedback.message || "Session feedback is open."}
    </div>
  );
}

// Inert covers custom controls as well as native inputs; the fieldset supplies
// native disabled semantics. Page navigation remains outside this boundary.
export function SessionSurveyAnswerBoundary({ readOnly, children }) {
  return <fieldset disabled={readOnly} inert={readOnly ? "" : undefined}
    aria-disabled={readOnly || undefined} className="min-w-0 border-0 p-0 m-0">{children}</fieldset>;
}
