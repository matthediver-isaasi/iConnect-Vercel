---
name: Vercel runtime log access
description: Distinguish historical logs from streams and diagnose Vercel API access according to token scope.
---

The Vercel deployment runtime-log endpoint streams new events; it is not evidence about an earlier incident. An empty stream does not establish that no earlier request occurred.

**Why:** An incident investigation received only new traffic and the stream's five-minute duration-limit message. Historical log access and live-stream access are separate capabilities; success on one does not establish permission for the other.

**How to apply:** Check current provider documentation and connector capabilities before requesting logs. Use a bounded historical query when supported; otherwise request the relevant dashboard log entry rather than waiting on live streams or treating empty build-event results as historical runtime evidence.

**Historical access limitation observed on 2026-12-05:** The then-current public CLI used a bounded observability events API on `api.vercel.com`, so the earlier assumption that historical queries necessarily require `vercel.com` is obsolete. The connected service and existing workspace credential both received `403 forbidden` for a properly team/project-scoped historical runtime query while deployment resolution and live streaming worked. Omitting the team query parameter returned 400, not a scope workaround. Do not repeat these attempts unchanged or interpret the 403 as an empty log search; obtain a redacted matching Preview dashboard event when this limitation persists. Recheck current provider documentation when capabilities change.

**Scoped-token authentication:** Project-scoped Vercel tokens legitimately deny user/team endpoints. Their HTTP 403 responses are not evidence that a token is invalid or lacks project access. The wrong inference comes from treating identity discovery as a universal authentication test despite Vercel's scoped-token contract. Before asking for a replacement, test the exact project with the correct scope: full-account tokens require the owning `teamId` for team resources; team/project-scoped tokens infer scope. Consult current official access-token documentation and distinguish request/runtime failures from credential validity.

Project search can return an empty successful response while a GET for the
documented project ID with its owning `teamId` succeeds through the same
connection.

**Why:** Release verification encountered empty project search results and a
forbidden team-list request, but the existing connection could read the known
team/project and its production deployment.

**How to apply:** Before concluding that a release is inaccessible or requesting
reconnection, try the exact previously documented project/team anchor. Do not
guess project names from branch names or treat search omission as proof that
the project is absent.

Historical Observability-event access is separate from project/deployment
metadata access.

**Why:** A development request investigation could read its exact alias and
deployment, but bounded runtime/request-event queries returned HTTP 403.
Metadata access did not identify the caller's tenant or logged exception.

**How to apply:** On an Observability denial, preserve the exact request's
organisation and exception as unconfirmed. Distinguish independently reproduced
code/schema defects from request-correlated evidence; ask for a redacted matching
server entry rather than substituting live streams or another environment.

A mobile response-stage label is not a server validation branch or evidence of
JSON decoding failure. Alias metadata and exact-commit source matching also do
not establish which branch rejected a historical request.

**Why:** A reported badge-preview 400 had several possible server branches with
the same classification, while exact synthetic bearer HTTP requests succeeded.
Adding agenda parameters would have changed a correct, strict booking contract.

**How to apply:** Request the redacted matching server envelope and request
correlation. Preserve the existing mobile contract unless a defect is actually
reproduced; keep isolated HTTP/auth evidence separate from hosted acceptance.
