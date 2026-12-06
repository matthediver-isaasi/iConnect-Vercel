# Shared Native Session Survey Contract

**Author:** Replit Agent  
**Last Updated:** December 2026  
**Module:** Event surveys / authenticated mobile conference

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Wire contract](#wire-contract)
4. [Compatibility profile](#compatibility-profile)
5. [Canonical rules and validation](#canonical-rules-and-validation)
6. [Snapshot protection](#snapshot-protection)
7. [Attempts, recovery and privacy](#attempts-recovery-and-privacy)
8. [Code paths and safeguards](#code-paths-and-safeguards)
9. [Web compatibility](#web-compatibility)
10. [Database tables](#database-tables)
11. [Data flows](#data-flows)
12. [Configuration and rollout](#configuration-and-rollout)
13. [Verification](#verification)
14. [Troubleshooting](#troubleshooting)

---

## Overview

This additive contract completes the backend/shared boundary needed before a
native session-survey renderer can safely accept questionnaires. A type list is
not proof that a questionnaire is compatible. We assess the **whole published
snapshot plus internal live configuration**, declare a precise support profile,
and reject dependencies that profile cannot reproduce.

The implementation supplies portable defaults/visibility/validation, immutable
snapshot identity plus a contract stamp, atomic snapshot checks, and authenticated
coarse submission recovery. We retain the existing public web endpoints and
legacy request/response envelopes. New stronger attempt semantics require an
explicit versioned request. The profile is not universal survey support and
is not evidence that any particular mobile build implements its controls.

**Deployment:** the owner-approved migration was rollback-rehearsed and installed
on shared DEST on 2026-12-06, as managed `20261206184025`
(`native_survey_contract`). SQL service-role readiness and permission checks
passed, preserving existing data. Do not replay it or the old session-survey
migration. No matching Preview/Production application deployment or hosted/native
positive acceptance is claimed.

---

## Architecture

### Key files

| File | Purpose |
|---|---|
| `shared/nativeSurveyContract.js` | Pure, versioned assessor, rules/defaults, validators, session boundary |
| `shared/surveyCompletionPolicy.js` | Existing anonymous configuration prohibitions |
| `api/_lib/nativeSurvey.js` | Authenticated orchestration, hashing, metadata, acceptance/recovery |
| `api/public/survey-assignment/[token].js` | Existing GET with additive authenticated metadata |
| `api/public/form-submission.js` | Existing POST; opt-in native path plus compatible web validation |
| `api/mobile/survey-attempt.js` | New authenticated POST recovery |
| `api/cron/native-survey-receipts.js` | Fail-closed scheduled expiry/scrubbing |
| `supabase/migrations/202712270001_native_survey_contract.sql` | Private receipts and atomic RPCs; installed on DEST, do not replay |
| `client/src/pages/FormView.jsx` | Compatible assigned web surveys share defaults, visibility and validation |
| `client/src/lib/formFieldPrefill.js` | Required false/whitespace/consent decisions shared by web surfaces |
| `mobile/NATIVE-SESSION-SURVEYS-V2.md` | Copy-ready native-agent handoff |
| `mobile/contracts/native-session-surveys-v2/fixtures.json` | Synthetic supported/rejected controls and wire examples |

### Design principles

1. Compatibility is server-derived because public projection omits processing dependencies.
2. Unknown populated configuration is unsupported rather than silently discarded.
3. A native attempt never enters generic CRM, payment, mail, draft or workflow processing.
4. A committed receipt is recovered before mutable event/survey eligibility is rechecked.
5. Anonymous receipts contain neither answer identity nor a plain hash join to answer content.
6. Existing web clients do not need new request keys or response parsing.

---

## Wire contract

Versions:

| Signal | Exact value |
|---|---|
| Contract | `native-session-surveys/2.0.0` |
| Renderer profile | `static-session-feedback/1.0.0` |
| Shared semantics | `survey-rules/1.0.0` |

Use the existing trusted, tenant-aware authenticated client. Public endpoints
may use `?tenant=<slug>` when required by the current client. Never forward the
API bearer/cookie credentials to any content URL or redirect. No actual bearer,
assignment or attempt credentials are included in these examples.

### Questionnaire

Identity is resolved once per authorisation pass by
`api/_lib/surveyIdentity.js`, then reused by questionnaire access, session
allocation and native submission/recovery. Ordinary member sessions retain
their existing lifecycle/session fences. A verified team session without member
provenance may use only a unique active `tenant_membership.member_id` link for
its server-verified identity and tenant, with the existing linked-member
portal/organisation/lifecycle gates and Conference role checks. Team status,
client email/member IDs and attendee ownership alone cannot create a survey
member identity. The team session is never promoted or rewritten.

Identity-provider/read failures propagate as
`503 SURVEY_IDENTITY_UNAVAILABLE`, not a successful guest response. A logged-in
session without an eligible member receives `MEMBER_IDENTITY_REQUIRED`
(assignment GET: `200 require_authentication:true`; native acceptance/recovery:
403). Session assignments do not return contradictory `canView` feedback or a
questionnaire on that path. The native contract/profile/rules versions remain
unchanged.

`GET /api/public/survey-assignment/<assignment-token>`

The old unwrapped response still contains `form`, `assignment`, `event` and,
for sessions, `session` and `session_feedback`. For an authenticated same-tenant
member without an invitation override, it additionally contains:

```json
{
  "native_contract": {
    "contractVersion": "native-session-surveys/2.0.0",
    "profileVersion": "static-session-feedback/1.0.0",
    "rulesVersion": "survey-rules/1.0.0",
    "compatible": true,
    "unsupported": [],
    "publishedSnapshot": {
      "id": "REDACTED_IMMUTABLE_VERSION_UUID",
      "hash": "REDACTED_64_HEX_CONTRACT_STAMP"
    },
    "attemptsAvailable": true,
    "recoveryPath": "/api/mobile/survey-attempt",
    "receiptDays": 30
  }
}
```

An incompatible assessment instead has literal `compatible:false` and an array
of `{code,path,message?}` reasons. `path` identifies configuration, not a private
configuration value. It is not an answer error. Public guests/invitation-only
flows do not gain the new native metadata; their existing behaviour is unchanged.
Event-wide assignments receive an unsupported scope reason.

`attemptsAvailable` means the new readiness RPC is present and returned literal
true. It does not override `compatible`, identity checks or `canSubmit`.
`data.sessionSurveysV1` remains discovery readiness, never native readiness.

### Submission

`POST /api/public/form-submission`

```json
{
  "native_contract": "native-session-surveys/2.0.0",
  "form_id": "REDACTED_FORM_UUID",
  "assignment_token": "REDACTED_ASSIGNMENT_TOKEN",
  "expected_snapshot": {
    "id": "REDACTED_IMMUTABLE_VERSION_UUID",
    "hash": "REDACTED_64_HEX_CONTRACT_STAMP"
  },
  "idempotency_key": "REDACTED_FRESH_UUID_V4",
  "submission_data": {
    "rating": { "score": 4 },
    "comment": "Synthetic feedback",
    "again": false
  }
}
```

These are the **only allowed top-level keys**. No caller-selected booking,
session, attendee, member, email, organization, source, copies, analytics,
prefill, signature or processing assertions are accepted. `expected_snapshot`
has exactly `id` and `hash`. Supplying either new opt-in key enters the new
contract branch; malformed/unknown versions cannot fall back to legacy handling.

The new response is not the legacy `{success,id,...}` envelope:

```json
{
  "outcome": "accepted",
  "code": "ACCEPTED",
  "replayed": false,
  "expiresOn": "2027-01-05"
}
```

| Outcome | HTTP | Meaning |
|---|---|---|
| `accepted` / `ACCEPTED` | 200 | This frozen attempt committed |
| `confirmed_duplicate` / `DUPLICATE_SURVEY_RESPONSE` | 200 | Existing scoped completion was independently proven; new answers were not saved |
| `not_accepted` / `STALE_SNAPSHOT` | 409 | No acceptance against a changed published contract |
| `not_accepted` / `VALIDATION_FAILED` | 400 | Correct/refetch and use a new attempt |
| `not_accepted` / `NATIVE_CONFIGURATION_UNSUPPORTED` | 400 | Do not render a reduced questionnaire |
| `not_accepted` / eligibility or access code | 403 | This attempt did not commit |
| `unresolved` / `ATTEMPT_CONTEXT_CONFLICT` | 409 | Key used with another tenant/principal/assignment/snapshot |
| `unresolved` / `ATTEMPT_PAYLOAD_CONFLICT` | 409 | Same key, changed immutable request |
| `unresolved` / `ATTEMPT_UNKNOWN` | 200 | No receipt observed; not proof of non-acceptance |
| `unresolved` / `ATTEMPT_EXPIRED` | 200 | Recovery horizon expired; never automatically send a new attempt |
| `unresolved` / `ATTEMPT_UNRESOLVED` | 503 | Transport/database outcome unknown; keep the same request |

Timing/attendance failures retain their preflight reason where observed
(`SESSION_NOT_ENDED`, `SESSION_ATTENDANCE_REQUIRED`, etc.). A change caught
inside SQL returns `SESSION_SURVEY_STATE_CHANGED`; loss of a visible allocation
may return `SESSION_SURVEY_INELIGIBLE`. These are not retry-with-new-key signals.

Validation rejection includes the familiar safe `error` and `details:string[]`
alongside additive stable errors:

```json
{
  "outcome": "not_accepted",
  "code": "VALIDATION_FAILED",
  "error": "Survey response was not accepted.",
  "fieldErrors": [
    { "questionId": "comment", "code": "REQUIRED", "message": "Please answer this question." }
  ],
  "details": ["Please answer this question."]
}
```

Normal attempt responses also include `replayed` and `expiresOn`. Recovery
retains only coarse outcome/code/expiry; field errors are not stored in receipts.
Global errors use `questionId:null`. Unknown question IDs can have a field error
but must not be mapped to a different control by label or array position.

### Recovery

`POST /api/mobile/survey-attempt`

Send the same four keys `native_contract`, `assignment_token`,
`expected_snapshot`, `idempotency_key`; omit `form_id` and `submission_data`.
No attempt or assignment credentials go in query strings. Recovery returns the
same coarse outcome table, usually with `replayed:true` for existing receipts.
HTTP 200 by itself is never an acceptance signal.

Authentication failures remain 401/403. Tenant/assignment absence is 404 and
does not prove whether an earlier submission committed. No endpoint exposes
responses, answer payloads, score reports, member details or response/answer IDs
through recovery, including for identified responses.

---

## Compatibility profile

### Scope and complete configuration assessment

The profile covers authenticated complex-event **session assignments**, standard
single-column pages, static primitive questions, and the specified visibility
subset. The assessor checks the published fields/pages/rules/settings and the
full internal form row **before** public projection or draft substitution.

The owner has not authorised arbitrary web-to-native degradation. Native must
recognise every version and obtain both literal `compatible:true` and
`attemptsAvailable:true`. A renderer release must implement the entire declared
profile; server compatibility does not certify a mobile build.

Unknown non-empty properties, future flags, nested structures and unsupported
actions produce explicit reasons. Empty/null/false dependencies can be dormant;
configured dependencies cannot be ignored. Remote drafts must be explicitly off.
Prefill must be absent/none. Migrated legacy entity actions are dormant only with
an explicitly empty pipeline. Configured pipelines, mappings, structured actions,
payment, membership, application, due-diligence, mail, communication and CRM
settings are unsupported. Redirects are unsupported. Access policy is still
enforced server-side rather than passed to mobile for eligibility inference.

The supported field/page/settings/rule key allowlists live in the versioned
module. Unknown nonempty keys fail closed. IDs are nonempty strings, distinct
within fields/pages and across both sets; reserved prototype keys are invalid.
There are 1–200 questions. Referenced pages and rule sources/targets must exist.
Field labels/descriptions/placeholders are plain text, not arbitrary HTML.
Widths must be absent/full/100%; other authored layouts are incompatible.

### Controls and exact answer formats

| Types | Answer |
|---|---|
| `text`, `textarea`, `email`, `url` | String; text is preserved, not silently trimmed |
| `tel`, `number` | Digits-only string, matching existing web encodings |
| `percentage` | Digits with at most one decimal point; no implicit 0–100 clamp |
| `currency` | Digits with at most two decimal places |
| `date` | Real calendar date `YYYY-MM-DD`, checked by UTC round trip |
| `time` | `HH:mm`, 00:00–23:59 |
| `boolean` | Actual boolean; false is an answer |
| `terms_conditions` | Actual boolean; required consent must be true |
| `dropdown`, `select`, `radio` | One exact static option value string |
| `checkbox` | Distinct array of exact static option value strings |
| `list` | Distinct array of nonblank strings |
| `score` | Exactly `{score:integer}` or `{na:true}` when allowed |

All six rating styles are covered: stars, smileys, numbers, descriptive, slider,
NPS. Default bounds are 1–5; NPS always uses 0–10. Other bounds must be integers,
max > min and span ≤100. Weight is a positive finite number. Raw ratings are
server-scored using the existing normalized/weighted engine, not mobile-supplied
scores. The score-only attributes cannot be silently configured on other types.
Score labels have only optional string low/high labels and an integer-keyed
string `values` map.

Static options can be strings or objects with only `id,value,label,name`.
Stored value is `String(value ?? id ?? '')`; label precedence is
`label ?? name ?? value ?? id`. Values must be distinct/nonempty. Label/name
must be strings; object values/IDs are strings or numbers. Dynamic dependencies
or contextual option data are incompatible.

### Explicitly unsupported

Nested/repeatable/grouped controls, dynamic/profile-dependent choices, country
catalogues, relationships/CRM selectors, identity-prefill, rich instructions,
images/image buttons, files/photos/signatures, payment/cart controls, custom
disabled/readonly states, transforms/set-value/copy, conditional options,
conditional submit enable/disable, open-form transitions and custom page styles
are rejected, not replaced by text controls.

No generic signed-upload endpoint becomes a native contract. There is no
assignment/field-bound upload authority/lifecycle in this profile, so uploads
remain unsupported. No bearer is sent to content/storage URLs. Anonymous
profiles additionally reuse the full existing anonymous configuration validator,
including identity-bearing labels/IDs and nested prefill restrictions.

---

## Canonical rules and validation

The portable JavaScript implementation is authoritative. It contains no provider
or Node imports; JSON cloning avoids reliance on `structuredClone` in native
runtimes. Its dependency is the existing pure anonymous policy module.

### Initialisation, normalization and cleared answers

`nativeDefaults(snapshot)` runs once for a new fill, never on metadata refresh
or after the user clears/restores answers. Boolean defaults are true only for
literal true; otherwise false. Terms start false and preaccepted terms are
unsupported. Other defaults retain their JSON type/value. `starts_hidden`
questions are not initialized. Defaults are never merged into a submitted map.

`validateNativeSurvey(snapshot,values)`:

```text
reject non-object answer maps and unknown question IDs
evaluate published visibility against the complete local answer map
validate each visible question in authored field order
preserve valid nonempty known answers without coercing strings or booleans
omit null/undefined/blank strings/empty arrays and hidden answers
return answers, fieldErrors, hiddenIds, visiblePageIds and navigation flags
```

Hidden entered values may remain in local state when a branch is reversed but
are not persisted while hidden. To make accepted responses reproducible,
condition sources must always be visible: no source can start hidden or be
targeted by a visibility action, including its containing page. Hidden-source
dependencies/cycles are explicitly incompatible.

An explicit false boolean satisfies required. Whitespace-only text does not.
Required terms require true. These decisions now apply to the shared web
required-value helper and compatible server validation, not just mobile.
Legacy non-compatible forms retain their other historical server behaviour.

### Validation rules and stable codes

Required errors use `REQUIRED`; other stable codes are `INVALID_BOOLEAN`,
`CONSENT_REQUIRED`, `INVALID_SCORE`, `INVALID_LIST`, `INVALID_OPTION`,
`SELECTION_LIMIT`, `INVALID_TEXT`, `INVALID_FORMAT`, `INVALID_DATE`, `INVALID_URL`,
`TEXT_LIMIT`, `UNKNOWN_QUESTION`, `INVALID_ANSWERS`, `UNKNOWN_PAGE`.
Error messages never echo answer values.

- Email is nonwhitespace text containing a local/domain separator and a dotted
  domain; it is format validation, not verification of address ownership.
- URLs must parse as absolute HTTP/HTTPS URLs.
- Digits-only number/telephone, decimal percentage/currency and date/time
  patterns are defined directly in `nativeFieldError`.
- Array values are distinct strings; blank entries are invalid; checkbox values
  must be in authored options. `min_selections`/`max_selections` apply only to
  list/checkbox. Defaults are 0 and 1000, with no contradictory configured range.
- String limits enforce both supplied `max_characters` and `max_words`.
  Character length is JavaScript UTF-16 length, not grapheme count; words split
  trimmed text on Unicode whitespace. Defaults cap each at 100000.
- Raw scores must use exactly one valid object branch, integer bounds and the
  authored NA policy. No client weight, normalization or derived score input.
- Unsupported/malformed defaults, option dependencies, field properties or
  policies fail assessment rather than failing after a delegate starts filling.

### Visibility, branching and progression

The supported rule shape is the existing modern visibility shape:

```json
{
  "id": "rule",
  "rule_type": "visibility",
  "logic": "AND",
  "conditions": [{ "field_id": "rating", "operator": "less_than_or_equal", "value": 2 }],
  "actions": [{ "action_type": "visibility", "field_states": { "suggestions": { "visible": true } } }]
}
```

Conditions use AND by default, or OR. Supported operators: `equals`,
`not_equals`, `is_empty`, `is_not_empty`, `contains`, `greater_than`,
`greater_than_or_equal`, `less_than`, `less_than_or_equal`. Equality is strict
typed equality; no numeric-string/boolean coercion. Contains is case-sensitive
substring or exact array membership. Numeric operators require a score source
and a numeric threshold; the score object is reduced to its integer.
Missing means null/undefined, blank string or empty array, not boolean false.

Targets start visible unless `starts_hidden:true`. Matching hide beats matching
show; matching show beats the initial hidden state. A hidden page hides all its
fields. Unassigned fields belong to the first visible page. Page and field array
orders are authoritative; there is no alphabetical sort or inferred branching.

For Next use `validateNativeSurvey(snapshot,values,{pageId})`: validate only the
selected visible page (and first-page unassigned fields), return `canContinue`;
unknown/hidden pages fail. Page mode never declares the entire form submittable.
At Submit call without pageId to validate all visible pages. Clamp a stored page
selection to an available visible page after visibility changes.

Per-question disabled/readonly states, conditional option and submit actions
are **unsupported**, so supported state returns empty disabled/readonly lists
and no conditional submit override. The separate
`nativeSessionBoundary(session_feedback)` fails closed unless `canAnswer` and
`canSubmit` are literal true. Global read-only timing/attendance cannot be
overridden by visibility or navigation. Browsing before session end remains
allowed; answering and submitting do not.

---

## Snapshot protection

`publishedSnapshot.id` is the immutable `survey_version.id`, not mutable
`form.updated_at` or an arbitrary draft version. The opaque hash is a SHA-256
contract stamp over a canonical sorted-key JSON projection:

```text
published id, fields, pages, visibility_rules, settings, version_number
+ relevant internal live form configuration
+ contract/profile/rules versions
```

Array order is preserved. Internal guard excludes draft fields/pages/rules and
presentation/audit timestamps; it retains internal settings including lifecycle
and processing configuration. Therefore a live internal guard change can change
the stamp even when the immutable version UUID is unchanged. Clients must treat
both as opaque and retain both, never calculate hashes themselves.

At acceptance the RPC takes the shared form advisory lock, locks the live form
row as publication does, verifies the version still equals the current published
pointer, and rechecks the internal guard under lock. Publication between HTTP
preflight and SQL acceptance returns `409 STALE_SNAPSHOT` with no saved answers.
The existing append-only snapshot trigger protects the published contents.

Receipt recovery happens **before** mutable snapshot/eligibility gates. A
previous accepted attempt remains accepted after a new publication; it is not
revalidated or interpreted under the new questionnaire.

---

## Attempts, recovery and privacy

One unpredictable UUID v4 belongs to one immutable fill request, not to a form,
member, session family or reused questionnaire. Freeze the entire request before
POST. Object property order is canonicalized; answer strings/types and array
order remain significant.

The receipt's global key hash is SHA-256 with a fixed namespace. It binds tenant,
authenticated member, exact assignment, snapshot UUID/hash and a keyed request
MAC. Reuse in another context is rejected. Changed same-key requests are rejected,
including anonymous requests. The MAC uses the unpredictable client-held key,
which is never stored in the database; it is not a plain answer digest that can
be joined to answer rows.

Acceptance and receipt insertion share a single SQL transaction. Answer failures
roll back answers and scoring; safe eligibility failures get a terminal
not-accepted receipt. Unexpected failures produce unresolved, never guessed
non-acceptance. A receipt read takes the same key advisory lock as acceptance,
so an in-flight committed transaction is observed after it finishes.

Recovery authenticates the same tenant/member and exact assignment/snapshot/key.
It intentionally does not require the booking to remain confirmed or the session
to remain open; it discloses only the caller's coarse attempt result. Loss of
authentication/tenant/assignment access remains an error, not proof of failure.

No-key/unknown receipt is unresolved because the original network operation
could still arrive. Retry only the identical frozen request/key. Do not create a
new attempt after a timeout or 503. Confirmed duplicate means existing scoped
participation, not proof that the latest edited payload was accepted.

Anonymous answers use the existing enhanced completion engine with no member,
email, respondent key, attempt key or network metadata on answer/submission
rows. The new receipt has no response ID, booking ID, raw answer payload or
precise acceptance timestamp. Recovery never offers answer-linked reporting.
Free text can still voluntarily identify its author; that is not automatically
sanitized into a guarantee of anonymity.

### Retention and expiry

Receipts expire at 00:00 UTC on the UTC acceptance/rejection date plus 30 calendar
days. This is not exactly 30×24 hours after the request. Until then, retained
scope and MAC support coarse recovery and immutable retries.

After expiry, read/retry returns unresolved `ATTEMPT_EXPIRED`, scrubs context/MAC,
and retains only the key hash, expiry date and expired state/code as an unlinkable
tombstone. The tombstone prevents the same old key ever being reused. Tombstones
are retained indefinitely; they contain no tenant/member/assignment/snapshot.

The new authenticated cron invokes `native_survey_expire` daily at 03:17 UTC,
scrubbing idle expired contexts too. Logical access expiry is immediate on read;
physical scrubbing occurs on first read or the next successful scheduled pass.
Failures are explicit 503 and need retry/monitoring; no claim is made that a
failed cron physically removed data. No scheduler/cleanup ran against DEST here.

---

## Code paths and safeguards

### Authenticated assignment GET

Existing tenant/access/lifecycle/ownership/allocation checks run first.
The server loads the current immutable snapshot including UUID, assesses live
internal configuration, and only then projects the public questionnaire.
Capability-readiness errors return attempts unavailable without authorising
native submission. No internal settings or raw private values are exposed.

### New opt-in submission

Resolve tenant and member → validate request scope → look up private receipt →
if unknown, load current published form → assess compatibility/hash →
apply canonical form access and session allocation/timing/attendance →
validate using the shared rules → compute scores on that exact visibility set →
call atomic RPC. Generic post-submission pipelines are never invoked.

The RPC checks tenant/form/version/assignment consistency and member-to-attendee
email ownership, then invokes the existing session-authorized engine. Booking
confirmation, tracks AND days, session end/window and optional exact-session
attendance are rechecked under the established locking rules. Staff status alone
does not confer delegate access.

Unique violations produce confirmed duplicate only when the corresponding
tenant/form/assignment/respondent completion is independently found. An
unrelated constraint collision is not converted into false success.

### Recovery and maintenance

Only service-role RPCs can see/change receipts. `anon`, `authenticated` and
`service_role` have no direct table/column access. SECURITY DEFINER functions
pin `search_path=pg_catalog,public`; the public API derives identity, never trusts
client scope assertions. Responses are private/no-store and vary by auth/host.
The cleanup endpoint fails closed on absent/mismatched cron authorization.

---

## Web compatibility

The existing web form response and legacy success/duplicate envelopes remain.
Old clients are not required to send a snapshot or parse native outcomes.

For server-assessed compatible assignments, current FormView shares the
portable defaults, visibility and complete pre-submit validation. Its page
required-value checks now accept false booleans and reject whitespace-only
required strings; required terms still require true. The compatible legacy
submission path also uses canonical validation/visibility while preserving
its envelope, with additive `fieldErrors` for errors it handles.

Other questionnaires retain their existing paths; incompatible web surveys are
not disabled simply because native cannot render them. Existing legacy submits
do **not** silently gain the stronger native attempt/snapshot guarantees.
Native uses the explicit new wire contract. No native UI, Expo, push, signing or
native build changes were made.

---

## Database tables

### `native_survey_attempt`

New RLS-protected private receipt/tombstone table; no customer rows are seeded.

| Column | Type | Purpose |
|---|---|---|
| `key_hash` | text primary key | Namespaced hash, never raw key |
| `tenant_id`, `member_id` | nullable UUID | Authenticated scope until expiry |
| `assignment_id`, `snapshot_id` | nullable UUID | Exact session feedback context |
| `snapshot_hash` | nullable text | Original opaque contract stamp |
| `payload_mac` | nullable text | Keyed immutable-request check, not plain answer digest |
| `outcome` | text | accepted / confirmed_duplicate / not_accepted / expired |
| `code` | text | Coarse terminal reason |
| `expires_on` | date | UTC calendar-day expiry |

An expiry index covers non-expired receipts. No foreign keys create a reverse
answer/member reporting join or interfere with existing deletion procedures.
Context remains private until expiry even if its underlying record is removed;
the member must still authenticate for recovery.

Existing `survey_version`, `form_submission`, `survey_answer`, session assignment,
booking/check-in and anonymous completion tables are reused without rewriting
historical data or weakening their guards.

---

## Data flows

```text
Agenda session survey action
  → authenticated assignment GET
    → full internal + published assessment
      → supported versions + compatible + attempts ready?
        no → explicit unavailable questionnaire, no silent fallback
        yes → read-only until canonical session state permits input
          → initialize defaults once → shared navigation/validation
            → freeze request and key → submit → atomic receipt + answer commit
```

```text
Submission connection is lost
  → keep exact request/key/snapshot
    → authenticated recovery waits for in-flight acceptance
      → accepted: confirm original attempt
      → confirmed duplicate: show already completed
      → not accepted: review correction/new snapshot, then new attempt
      → unknown/transient: same immutable retry only
      → expired/conflict: unresolved; no automatic new key/resubmission
```

---

## Configuration and rollout

| Setting | Location | Default / meaning |
|---|---|---|
| `native_contract` version | Submission body | Absent: legacy handling |
| Compatibility/profile/rules | Shared module constants | Explicit exact versions required |
| Session timing/attendance | Existing assignment/session | Existing server rules; no new bypass |
| Receipt horizon | SQL + metadata | 30 UTC calendar days |
| Receipt scrub schedule | `vercel.json` | Daily 03:17 UTC after matching deployment |
| Cron authorization | Existing `CRON_SECRET` | Missing secret denies cleanup |
| Identified respondent dedupe | Existing `SESSION_SECRET` | Required for native identified acceptance |

No new external integration or credentials are required. No Expo configuration
is part of this backend contract.

**Installed migration:** `202712270001_native_survey_contract.sql` creates one
private table, its expiry index and four service-only RPCs. It checks existing
session-survey prerequisites rather than replaying them. It has no customer
data backfill, historical snapshot edit, response edit, invitation or send.
Owner approval, DEST preflight, rollback rehearsal and installation completed on
2026-12-06. Managed version `20261206184025`; do not replay. The guarded offline
payload builder is `scripts/native-survey-contract-release.mjs`.

Deploy matching backend/web after installation (or deploy fail-closed while
attempts remain unavailable). The new cron must also be deployed/monitored.
No newly deployed Vercel revision or hosted positive acceptance is claimed.

---

## Verification

Recorded result: **88 native-contract/rollout checks and 259 existing session-survey
checks passed, with no failures or skips.** Evidence and the installed migration
checksum are in `docs/native-session-survey-verification.md`. The running app
served after restart, but the preview's existing default-tenant configuration
shows Tenant not found; signed-in web UI was not verified.

```bash
node scripts/run-regression-suite.mjs native-session-surveys
node scripts/run-regression-suite.mjs session-surveys
```

The isolated PostgreSQL positive test creates a genuine form, invokes the actual
source publisher to create its immutable version, assigns it using the actual
session-assignment RPC to two sessions, reads authenticated assignment handlers,
and submits through the native orchestration and service-only atomic functions.
It verifies separate answers/scored rows, stale publication including a race
after HTTP preflight, immutable retries, context reuse denial, cancellation after
preflight, enhanced anonymous recovery/deduplication, expiry and ACLs.

Only HTTP authentication is injected with a synthetic identity in that fixture.
No live provider/database call, actual member login, hosted questionnaire,
native device, positive browser UI or TestFlight acceptance is inferred from it.
Hosted positive verification must follow the separately approved installation
and matching deployment, using an approved assigned questionnaire.

---

## Troubleshooting

### Types are recognised but compatibility is false
Inspect `unsupported` codes/paths. Remove dependencies only through normal
authoring/republication, or implement a new fully specified profile version.
Do not override the assessment or drop controls.

### Attempts are unavailable
The new migration is absent, readiness failed or the backend is mismatched.
Do not replay the old session-survey migration or send a legacy native payload.

### A saved attempt now has a stale questionnaire
An accepted original attempt should recover before mutable gates. Use its
original snapshot/key, not the latest questionnaire's UUID/hash. A genuinely
unaccepted stale request requires delegate review of a new snapshot/new attempt.

### Recovery returns unknown or expired
Unknown is not proof of absence; retry only the same frozen request if transient.
Expired/conflicting attempts need reconciliation. Never create a fresh retry key
automatically, and never label HTTP 200 alone as success.

### Anonymous answers appear to need an account
Authentication proves session entitlement/completion and receipt ownership.
It does not grant answer-linked recovery or place member identity on anonymous
answer rows. Staff alone remains insufficient delegate eligibility.
