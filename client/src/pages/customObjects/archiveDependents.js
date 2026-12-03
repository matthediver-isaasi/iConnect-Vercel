export const ARCHIVE_DEPENDENT_CODES = new Set(["REQUIRED_DEPENDENTS", "REQUIRED_DEPENDENTS_BLOCKED"]);

// Returns the structured dependents preview from a record-archive error, or
// null when the error is unrelated to required dependents.
export function archiveDependentsFromError(error) {
  const details = error?.details;
  return details && ARCHIVE_DEPENDENT_CODES.has(details.code) ? details : null;
}

export function archiveDependentsBlocked(details) {
  return Boolean(details && (details.code === "REQUIRED_DEPENDENTS_BLOCKED" || details.blockers?.length));
}

// Body for the confirmed retry. The token identifies exactly the dependent set
// the admin reviewed; the server rejects it if that set has since changed.
export function archiveCascadeBody(reason, details) {
  return {
    archive_reason: reason || null,
    ...(details && !archiveDependentsBlocked(details)
      ? { confirm_cascade: true, cascade_token: details.cascade_token }
      : {}),
  };
}
