# Mobile handoff: completed shared native session survey contract

## Persisted-default compatibility correction

The 2026-12-06 screenshot at 20:41:31 UTC shows the assignment now returns its
form and top-level native manifest without an authentication request. Preview
revision `a57e97ac7` was verified READY. The remaining backend failure was
`compatible:false`: strict assessment mistook dormant Form Builder defaults for
active dependencies.

The source correction recognises only explicitly empty modern entity pipelines,
empty v1 structured actions, exact dormant contract defaults, no-source invitation
prefill, single-column index zero and stock scoring defaults on non-score fields.
Active actions, configured signers/prefill, unknown settings and unsupported
layouts remain rejected. Submission counters no longer invalidate the immutable
questionnaire guard; active configuration changes still do.

**Mobile agent:** refresh the shared `shared/nativeSurveyContract.js` used by the
native client rather than weakening or bypassing its compatibility assessment.
The dependency `shared/surveyCompletionPolicy.js` is unchanged. Add the synthetic
`mobile/contracts/native-session-surveys-v2/persisted-defaults.json` fixture to
client parity tests. It must assess compatible with no unsupported reasons.
Non-empty pipelines/actions, configured signers, `column_index:1` and non-default
scoring settings on the text question must remain unsupported.

Contract/profile/rules versions, request shape, identity and session timing/
attendance checks are unchanged. Require literal `compatible:true`,
`attemptsAvailable:true`, recognised exact versions and a valid published
snapshot. Display the existing read-only session state before session end.
For safe DEV diagnostics include these versions, compatibility/readiness,
snapshot presence and unsupported **code/path** pairs, not tokens or answers.

This compatibility correction still needs a matching backend Preview deployment
and updated shared client code wherever a copied validator is used. The previous
authentication correction alone does not contain it. No database migration is
needed or authorised by this correction.

## Authentication correction

The initial v2 Preview deployment (`ae94bae40`) can return
`require_authentication:true` even after session feedback context loads. The
source correction resolves one server-side survey identity per authorisation
pass and reuses it for questionnaire access, allocation, native acceptance and
receipt recovery. A team session may use a uniquely linked, active same-tenant
member after member login/portal/organisation gates and Conference role checks.
Team membership or attendee-email ownership alone does not establish a member.
No identity is inferred from client email/IDs and no team session is rewritten.

No request or contract version changes are needed in mobile.

- `503 SURVEY_IDENTITY_UNAVAILABLE`: identity lookup failed. Retain entered
  answers, offer retry and do not treat the user as signed out or a guest.
- Assignment `200 require_authentication:true` with
  `code:"MEMBER_IDENTITY_REQUIRED"`: a login exists but no eligible linked member
  was verified. No questionnaire, native manifest or `session_feedback.canView`
  is returned on that path.
- Native submission/recovery returns `403 MEMBER_IDENTITY_REQUIRED` for the same
  condition. A genuine absent login remains `401 AUTHENTICATION_REQUIRED`.
- Do not use `session_feedback.canView` alone as identity/native readiness.
  Keep the existing explicit contract/version/compatibility/snapshot gates.

After the correction is deployed, repeat the existing authenticated assignment
GET using the app's existing login. Require HTTP 200 with top-level `form`,
`assignment`, `session_feedback` and object-valued `native_contract`, and no
`require_authentication`. Do not send bearer or assignment tokens to chat.
Successful isolated authenticated GETs are covered; a successful GET with the
reported real mobile login against the corrected hosted revision remains
unverified until that rollout and repeat request.

The owner chose to complete the shared contract before shipping native survey
controls. **Do not implement from the historical v1 portable-type list alone.**
There is no silent WebView fallback or permission to omit unsupported questions.

## Rollout gate

This implementation is in the main-app source. **The owner-approved database
migration was installed on shared DEST on 2026-12-06**, as managed migration
`20261206184025` (`native_survey_contract`). SQL service-role readiness and
privacy/permission checks passed; no customer responses or assignments changed.
Do not replay this migration or `202712260001_session_surveys.sql`.
**A matching backend/web deployment is still required.** No new hosted/native
positive acceptance or application deployment is claimed here.

The native responder can only open when the existing authenticated assignment
GET returns all of:

```json
{
  "native_contract": {
    "contractVersion": "native-session-surveys/2.0.0",
    "profileVersion": "static-session-feedback/1.0.0",
    "rulesVersion": "survey-rules/1.0.0",
    "compatible": true,
    "unsupported": [],
    "attemptsAvailable": true,
    "publishedSnapshot": { "id": "REDACTED_SNAPSHOT_UUID", "hash": "REDACTED_64_HEX_HASH" },
    "recoveryPath": "/api/mobile/survey-attempt",
    "receiptDays": 30
  }
}
```

The metadata is additive to the existing `form`, `assignment`, `event`, `session`
and `session_feedback` response. This is not `data.sessionSurveysV1`.
Unrecognised versions, incompatible questionnaires and unavailable attempts
mean unavailable native answering—not a reduced questionnaire.

## Requests

All requests use the existing trusted authenticated API client, same tenant and
account. If needed use `?tenant=<slug>`. Never forward credentials to content
URLs, redirect targets or uploads.

1. `GET /api/public/survey-assignment/<assignment-token>`
2. `POST /api/public/form-submission`:

```json
{
  "native_contract": "native-session-surveys/2.0.0",
  "form_id": "REDACTED_FORM_UUID",
  "assignment_token": "REDACTED_ASSIGNMENT_TOKEN",
  "expected_snapshot": { "id": "REDACTED_SNAPSHOT_UUID", "hash": "REDACTED_64_HEX_HASH" },
  "idempotency_key": "REDACTED_FRESH_UUID_V4",
  "submission_data": { "rating": { "score": 4 }, "again": false, "comment": "Synthetic feedback" }
}
```

3. Recovery: `POST /api/mobile/survey-attempt` with exactly the same
`native_contract`, `assignment_token`, `expected_snapshot`, `idempotency_key`.
**Omit both `submission_data` and `form_id` from recovery.** Do not put attempt
keys in query strings. Recovery contains no answer payload.

No body assertions for attendee, member, email, session, booking, organization,
source, copies, analytics, prefill or processing are accepted.

## Shared implementation

Source: `shared/nativeSurveyContract.js`; its only dependency is
`shared/surveyCompletionPolicy.js`. It uses JSON-compatible data and has no
Node/provider imports. Main-app web validation, defaults and visibility use the
same implementation for assessed compatible assignments.

- `assessNativeSurvey` is **server-only in authority**: mobile trusts the
  server assessment, not a local type check. Mobile does not receive internal
  configuration and cannot reproduce the full server assessment.
- `nativeDefaults(snapshot)` initialises a new fill once. Never reapply after
  clearing, restoration or metadata refresh.
- `nativeSurveyState(snapshot, values)` provides visible page IDs and hidden IDs.
- `validateNativeSurvey(snapshot, values, {pageId})` validates Next for that page.
- `validateNativeSurvey(snapshot, values)` validates the entire questionnaire at
  Submit and returns the canonical accepted answer map.
- `nativeSessionBoundary(session_feedback)` requires literal `canAnswer: true`
  and `canSubmit: true`; missing metadata fails closed. Read-only browsing stays
  available before the session ends; rules can never override the global gate.

The native implementation must use/port this **entire exact version**, including
the per-type validators and unsupported configurations. The full portable
specification and edge cases are in `guides/native-session-surveys-v2.md`.
The profile has 18 control types and all six rating styles, but is deliberately
not a promise that every existing web questionnaire is compatible. Rich content,
dynamic/profile-dependent options, nested controls, per-question disabled or
readonly states, transforms, conditional option/submit actions, files/signatures
and processing side effects are explicitly rejected.

## Retry UX

Generate a cryptographically unpredictable UUID v4 for each new fill attempt.
Freeze the complete request and preserve its key, snapshot and exact answers
before sending. **Retry only that identical request.** Array order, strings and
answer types matter; object property order does not.

- `accepted`: this attempt committed; show the authored safe confirmation.
- `confirmed_duplicate`: this respondent already completed this assignment;
  show already completed, not “your edited answers were saved”.
- `not_accepted`: this attempt did not commit. The receipt is terminal; after
  correcting/refetching use a new attempt, not an edited same-key retry.
- `unresolved`: do not show success or create another key. Recover or retry the
  exact frozen request for unknown/transient outcomes. Expired/conflicting
  attempts need explicit reconciliation, not automatic resubmission.

An accepted replay is recoverable even after publication, cancellation, window
closure or attendance changes, while the account is still authenticated and the
assignment remains available. No response/answer IDs are returned, even for
identified responses. HTTP 200 alone is not acceptance.

Handle `409 STALE_SNAPSHOT` by keeping a copy locally, refetching and asking the
delegate to review the new questionnaire. Never transplant answers into a new
snapshot without review. Stable errors are
`fieldErrors: [{questionId, code, message}]`; map only real question IDs, not
label text. Replies to recovery carry only coarse outcome/code/expiry metadata.

## Fixtures and verification

- `mobile/contracts/native-session-surveys-v2/fixtures.json` includes all
  supported control types/styles, invalid internal dependencies and safe HTTP
  response examples. All data is synthetic.
- `node scripts/run-regression-suite.mjs native-session-surveys`
- Positive acceptance uses disposable PostgreSQL, the actual source publisher,
  actual session assignment/acceptance functions, an authenticated-handler
  boundary with injected synthetic identity, and two sessions reusing one form.
  It is **not** a hosted or native-device acceptance claim.

Do not change Expo configuration, push, signing or start a native build for this
backend handoff.
