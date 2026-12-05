---
name: Vercel runtime log access
description: Distinguish historical logs from streams and diagnose Vercel API access according to token scope.
---

The Vercel deployment runtime-log endpoint streams new events; it is not evidence about an earlier incident. An empty stream does not establish that no earlier request occurred.

**Why:** An incident investigation received only new traffic and the stream's five-minute duration-limit message. Historical log access and live-stream access are separate capabilities; success on one does not establish permission for the other.

**How to apply:** Check current provider documentation and connector capabilities before requesting logs. Use a bounded historical query when supported; otherwise request the relevant dashboard log entry rather than waiting on live streams or treating empty build-event results as historical runtime evidence.

**Historical access limitation observed on 2026-12-05:** The then-current public CLI used a bounded observability events API on `api.vercel.com`, so the earlier assumption that historical queries necessarily require `vercel.com` is obsolete. The connected service and existing workspace credential both received `403 forbidden` for a properly team/project-scoped historical runtime query while deployment resolution and live streaming worked. Omitting the team query parameter returned 400, not a scope workaround. Do not repeat these attempts unchanged or interpret the 403 as an empty log search; obtain a redacted matching Preview dashboard event when this limitation persists. Recheck current provider documentation when capabilities change.

**Scoped-token authentication:** Project-scoped Vercel tokens legitimately deny user/team endpoints. Their HTTP 403 responses are not evidence that a token is invalid or lacks project access. The wrong inference comes from treating identity discovery as a universal authentication test despite Vercel's scoped-token contract. Before asking for a replacement, test the exact project with the correct scope: full-account tokens require the owning `teamId` for team resources; team/project-scoped tokens infer scope. Consult current official access-token documentation and distinguish request/runtime failures from credential validity.