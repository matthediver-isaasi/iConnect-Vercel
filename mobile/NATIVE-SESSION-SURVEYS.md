# Superseded by the completed shared contract

For current implementation use `mobile/NATIVE-SESSION-SURVEYS-V2.md` and
`guides/native-session-surveys-v2.md`. The following v1 document is the historical
API audit, not native readiness or the current native submission contract.

# Native session-survey handoff

**Contract document:** `native-session-surveys/1.0.0`  
**Date:** 6 December 2026  
**Status:** source-verified documentation and synthetic fixtures; not a new API release.

The owner now wants **native iOS/Android questionnaire controls**, rather than
making an embedded web questionnaire the final mobile experience.

Read **[the full contract](../guides/native-session-surveys-v1.md)** first.
Fixtures and the machine-readable question-type checklist are under
**[`contracts/native-session-surveys-v1/`](contracts/native-session-surveys-v1/)**.

## Start here

1. Preserve literal agenda `data.sessionSurveysV1 === true` gating and use the
   assignment supplied on that session. It is **not** a native-renderer
   compatibility flag.
2. Fetch the existing assignment GET using the normal native authenticated API
   client and tenant routing. Its response is `{ form, assignment, event, ... }`,
   **not** `{ data: { form } }`. Questions are in `form.fields`.
3. Build the basic native controls and six `score` styles against
   `questionnaire-core.json` and `submission-core.json`. These are synthetic
   examples, not an assertion that those surveys exist on Preview.
4. Inspect the **whole questionnaire**, including rules, nested fields and
   dependencies, before enabling a native response. Do not silently skip unknown
   types, drop conditions, replace a complex field with a text box, or infer
   support solely from `field.type`.
5. Keep viewing separate from answering. Use the assignment GET's latest
   `session_feedback` state, periodically refresh while visible, and honour POST
   eligibility failures. Do not unlock using the device clock.
6. POST `submission_data` keyed by the actual question IDs, with `form_id`,
   `assignment_token` and a high-entropy `idempotency_key`. Freeze that payload
   for uncertain retries. Never recycle a key across assignments/accounts.
7. No editing/resubmission endpoint or safe completion-status endpoint is
   provided by this handoff. Read the retry limitations before implementing
   automatic retry or “Already submitted” UI.
8. Do not send identity/prefill/attendance/booking assertions in anonymous
   responses, and never forward bearer credentials to attachment/image URLs.

## Important limits

Existing endpoints expose the published schema, but some behaviour still lives
only in web controls. There is no native-readiness signal, common structured
validation envelope, or atomic expected-version check. Upload preparation also
does not establish session-survey upload entitlement.

The full guide distinguishes:

- **Existing API facts** which mobile can rely on now.
- **Portable control encodings** documented for native implementation.
- **Unsupported/dependency-bearing cases** that must block a native response.
- **Proposed additive API/shared-rule work**, which is not implemented or
  deployed by this documentation request.

Do not claim full arbitrary-survey parity until those compatibility gaps are
closed. The previous WebView bridge remains an existing option, but is not a
silent fallback authorised by this native-first request.

## Rollout evidence

The session-survey migration **is installed on DEST**; do not replay it.
Recorded Preview verification on 6 December 2026 at approximately 17:34 UTC
confirmed matching source, `sessionSurveysV1: true` and an authenticated agenda.
That event had **no session survey assignments**, so it did not prove a positive
questionnaire or submission. See
[`docs/session-surveys-dest-rollout.md`](../docs/session-surveys-dest-rollout.md).

This handoff adds no endpoint, migration, credentials, Expo configuration,
native build or deployment. Native behaviour and a real assigned questionnaire
remain to be acceptance-tested.
