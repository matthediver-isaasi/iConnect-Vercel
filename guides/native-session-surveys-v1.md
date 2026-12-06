# Historical audit — superseded

The implementation described in `guides/native-session-surveys-v2.md` now adds
the shared native contract in source, pending its separately approved new
migration and deployment. This v1 audit records the earlier API gaps; it is not
the current implementation or a native readiness signal.

# Native Session Survey Responder Contract

**Author:** Replit Agent  
**Last Updated:** December 2026  
**Module:** Published surveys, complex-event feedback and native mobile  
**Document version:** `native-session-surveys/1.0.0`

---

## Table of Contents

1. [Overview and compatibility status](#overview-and-compatibility-status)
2. [Architecture](#architecture)
3. [Questionnaire request and complete response](#questionnaire-request-and-complete-response)
4. [Identity, ordering and formatting](#identity-ordering-and-formatting)
5. [Supported-question-type checklist and answer encodings](#supported-question-type-checklist-and-answer-encodings)
6. [Defaults and validation](#defaults-and-validation)
7. [Conditions, branching and pagination](#conditions-branching-and-pagination)
8. [Scoring](#scoring)
9. [Exact submission contract](#exact-submission-contract)
10. [Success, errors and duplicate responses](#success-errors-and-duplicate-responses)
11. [Retry safety and questionnaire changes](#retry-safety-and-questionnaire-changes)
12. [Uploads, photos and signatures](#uploads-photos-and-signatures)
13. [Eligibility and privacy safeguards](#eligibility-and-privacy-safeguards)
14. [Native UI and configuration](#native-ui-and-configuration)
15. [Database tables and data flow](#database-tables-and-data-flow)
16. [Required additive work for full parity](#required-additive-work-for-full-parity)
17. [Rollout evidence and migrations](#rollout-evidence-and-migrations)
18. [Fixtures and verification](#fixtures-and-verification)
19. [Troubleshooting](#troubleshooting)

---

## Overview and compatibility status

The existing authenticated assignment GET and public form-submission POST can
transport a native survey response. They expose the **current published survey
snapshot**, not a separate mobile questionnaire definition. Session feedback
already has server-authoritative entitlement, timing and optional attendance
checks. Native code must reuse those rules, not reproduce booking eligibility.

However, these APIs are **not yet a complete, versioned native form platform**:
some options, prefill, transforms, validation and side effects depend on web
code or additional services. This guide describes those facts, supplies a
portable-control fixture, and identifies the work needed for full parity.
It does not enable arbitrary questionnaires for native completion.

**Version distinction:** `native-session-surveys/1.0.0` versions this document
and fixture package only. It is **not an API response field**. Neither
`nativeSurveysV1` nor `nativeResponder` currently exists.
`sessionSurveysV1` proves availability of session-feedback discovery, **not**
native-renderer compatibility.

The owner now requests native controls. The previously documented WebView bridge
remains implemented but must not be assumed to satisfy that request or used as
a silent fallback. Unsupported native questionnaires need an explicit
unavailable state until their contract/implementation is supported.

---

## Architecture

### Key files

| Source | Responsibility |
|---|---|
| `api/public/survey-assignment/[token].js` | Tenant/access/assignment gates and published schema projection |
| `api/public/form-submission.js` | Acceptance, validation, duplicates and success/error envelopes |
| `api/_lib/sessionSurveys.js` | Session state and canonical attendee/ticket allocation |
| `api/_lib/surveyAssignment.js` | Assignment windows and response-context deduplication |
| `api/_lib/surveyScoring.js` | Score config, visibility, normalisation and identity redaction |
| `api/_lib/surveyCompletionBoundary.js` | Enhanced-anonymous answer allowlist and required checks |
| `api/_lib/anonymousSurveyCompletion.js` | Private anonymous acceptance/retry RPC |
| `shared/surveyCompletionPolicy.js` | Privacy settings and incompatible configurations |
| `api/_lib/formSubmitControl.js` | Shared server/browser submit-control evaluator |
| `api/_lib/formFieldVisibility.js` | Authoritative server visibility, including dynamic dependencies |
| `client/src/pages/FormView.jsx` | Defaults, conditions, pagination and web submit preparation |
| `client/src/components/forms/FormRenderer.jsx` | Current control types, options and value encodings |
| `client/src/components/forms/ScoreField.jsx` | Six rating presentations sharing one answer type |
| `client/src/lib/formFieldPrefill.js` | Web required-value checks |
| `client/src/lib/formSubmissionPayload.js` | Exclude display-block answers; preserve other values |
| `client/src/lib/formPagination.js` | Page selection and progression |
| `client/src/lib/formLogicConditions.js` | Primitive web conditions and dynamic option projection |
| `client/src/lib/surveyConditions.js` | Score-object and numeric comparisons |
| `client/src/components/CustomFieldFileUpload.jsx` | Existing web file preparation and PUT |
| `client/src/components/forms/SignatureField.jsx` | Inline typed/drawn/uploaded signature |
| `api/storage/signed-upload-url.js` | Existing upload URL issuer, not session-survey authorisation |
| `supabase/migrations/202712260001_session_surveys.sql` | Installed atomic session acceptance checks |

### Design principles

1. Consume the published canonical fields, because a second definition drifts.
2. Treat response context as assignment-specific, because two sessions can reuse one form.
3. Inspect the whole form before rendering, because a supported field type may carry unsupported dependencies.
4. Keep eligibility and score calculation server-owned, because the client is untrusted.
5. Keep anonymous completion separate from answers, because participation is not answer attribution.
6. Distinguish documented current behaviour from proposed improvements, because this handoff does not deploy new APIs.

---

## Questionnaire request and complete response

Use the existing native authenticated API client, trusted API origin and tenant
routing. Example paths:

```http
GET /api/mobile/conference?action=agenda&eventType=complex&eventId=<eventId>
GET /api/public/survey-assignment/<assignment-token>?tenant=<current-tenant-slug>
Authorization: Bearer <held-only-by-native-client>
```

The tenant parameter is routing context, not entitlement. Use the assignment
token from the agenda's returned `path`; do not manufacture tokens or resolve
assignments by questionnaire/event names. Do not forward credentials across an
unexpected redirect or origin.

**Assignment GET has no `data` wrapper.** Its successful questionnaire shape is:

```text
{
  access,
  access_policy_required,
  assignment: { token, access_mode, opens_at, closes_at, window_state },
  event: { type, id, title, start_date },
  session_feedback?: {
    assignmentId, sessionId, canView, canAnswer, canSubmit, reason,
    sessionEndsAt, attendanceRequired, message
  },
  session?: { id, title },
  form,
  invitation_prefill?       // verified invitation path only, not session feedback
}
```

`event.type` is `event` or `complex_event`, not the Conference query enum
`simple`/`complex`. `access` is an outcome object, not the policy definition.
An unrestricted outcome contains `allowed: true`, `restricted: false`,
`access_policy_required: false`, `requires_authentication: false`,
`code: "UNRESTRICTED"`. It does **not** mean a session survey is anonymous or
guest-accessible: the separate session/member gates still apply.

### Every possible public form key

The projection emits these keys **when present**, plus normalised `form_width`:

| Key | Meaning |
|---|---|
| `id`, `name`, `slug`, `description` | Form identity and display metadata |
| `fields` | Published field objects; arbitrary type-specific configuration is retained |
| `pages` | Published page objects, ordered as stored |
| `visibility_rules` | Published rule objects, not a simplified native rule language |
| `survey_settings` | Published settings plus `status: "published"` and `current_version` |
| `form_type` | Must be `survey` for this contract |
| `is_active` | Live availability metadata; not a substitute for the GET result |
| `layout_type` | Existing `standard` or `card_swipe` presentation |
| `form_width` | `narrow`, `medium`, `wide`; legacy invalid/missing normalises to `narrow` |
| `submit_button_text`, `success_message`, `redirect_url` | Authored presentation/finish settings |
| `blank_layout` | Web chrome setting |
| `updated_at` | Live form metadata timestamp; **not** a published-schema identity |
| `lmic_country_codes` | Added only when rules use LMIC operators |

The API does **not** expose the `survey_version.id`, a schema hash, a full
dynamic-option catalog or a native-support manifest. A field object has no
universal fixed set beyond its authored identifier/type and type-specific
properties. Do not invent `questions`, `answerType`, `sections`,
`validationSchema`, `completed` or `schemaVersion` response fields.

It also omits internal form processing/prefill/CRM configuration. Even a client
that recognises every returned field **cannot prove from this GET alone** that
the form has no unprojected side-effect dependencies. A server-derived native
compatibility assessment is needed before promising arbitrary-survey parity.

### HTTP 200 does not always contain a questionnaire

Handle these before rendering:

| Shape | Meaning |
|---|---|
| Base context + `closed_message`, no `form` | Closed/archived event-wide assignment |
| Base context + `require_authentication: true` | Member-only assignment requires sign-in |
| Base context + `respondent_sign_in_required: true` | Verified identity needed for once-only anonymous completion |
| `{errorstate, unavailable_state, error, closed_message}`, no `form` | Survey paused/closed/archived or schedule unavailable |
| `invitation_completed: true`, `closed_message` | Verified event-wide invitation already completed |
| Full form + `session_feedback.canAnswer: false` | Authorised read-only session questionnaire |

The lifecycle-unavailable branch need not include `assignment`, `event` or
`session_feedback`; it is not the full-form envelope. Session authentication and
allocation failures can instead be HTTP 401/403/404/503 before a form is released.
Unknown assignment returns 404 `{ "error": "Survey not found" }`.
Non-GET methods are not native submission paths: the assignment route's POST
is reserved for explicit certificate-invitation attendee confirmation.

---

## Identity, ordering and formatting

- Use `field.id` as the answer key, `page.id` for `field.page_id`, and
  `rule.id` only as the stored rule identity. Treat IDs as opaque strings.
- These references belong to the published snapshot. Do not assume IDs retain
  the same meaning after an author republishes changed questions.
- There is **no guaranteed separate option ID**. For ordinary static choices,
  a string option uses itself as value and label. An object uses
  `String(option.value ?? option.id ?? "")` as value and
  `option.label ?? option.name ?? option.value ?? option.id` as display label.
  Preserve values, not array indexes or translated labels.
- Field, page and option **array order** is authoritative. Do not alphabetise.
  Standard pages show unassigned fields on the first visible page.
- There is no universal section entity/section ID. A grouped question's field
  ID identifies its container and `sub_questions[].id` identifies its children.
- Labels/descriptions/placeholders and the top-level form description are
  plain text in the ordinary controls; preserve line breaks where applicable.
  There is no universal rendered `help_text` contract. Help is often derived
  from field-specific limits, score labels or terms configuration.
- `instructions.content` is **HTML**, sanitised with DOMPurify by the website.
  Native must sanitise and support its content/links explicitly; do not execute
  HTML/scripts, display raw markup, or silently lose tables/meaningful content.
- Images use `image_url`, `image_alt`, `image_fit`, `image_max_height`.
  Image-button images are in `image_options`. Never attach API authentication
  headers to arbitrary image, terms, redirect or other content URLs.

---

## Supported-question-type checklist and answer encodings

**“Portable” below means its primitive encoding is documented for native
implementation. It does not claim a native control already exists or that
all configurations of that type are safe to render.** Apply whole-form checks.

### Portable primitive controls

| Type identifier | `submission_data[field.id]` | Important configuration/behaviour |
|---|---|---|
| `score` | `{"score": 4}` or `{"na": true}` | Six styles below; no client weight/normalisation |
| `text` | string | `placeholder`, `default_value`, `required` |
| `textarea` | string | `max_characters`, `limit_type: "words"` or character count |
| `email` | string | Web format/domain checks; dynamic organisation restrictions need extra context |
| `url` | string | Web blur-time URL validation; not an arbitrary native URL launcher |
| `tel` | string | Current web control strips **all nondigits**, including `+`, spaces and punctuation |
| `number` | string | Current web control accepts digits only; not a signed/decimal number control |
| `percentage` | string | Digits and one decimal point; no automatic 0–100 clamp in this renderer |
| `currency` | string | Digits, one decimal point, maximum two fraction digits; symbol defaults to `£` |
| `date` | `YYYY-MM-DD` string | Date-only, not a UTC timestamp; future/date restrictions require their shared rules |
| `time` | `HH:mm` string | Time-only, not a date/timezone |
| `boolean` | JSON boolean | Explicit `false` must not become an absent answer |
| `terms_conditions` | JSON boolean | Required means true; `terms_url`, `terms_link_text` |
| `dropdown`, `select` | option value string | Same control aliases; `allow_other` needs the behaviour below |
| `radio` | option value string | Not a boolean |
| `checkbox` | array of option value strings | `min_selections`, `max_selections`; not a single boolean |
| `list` | array of strings | Ordered user-added values, not repeatable field records |
| `image_buttons` | `image_options[].value` | Uses `image_options`, not ordinary `options` |
| `instructions` | **omit** | Display block; HTML `content`, optional label |
| `image` | **omit** | Display block, no uploaded-answer reference |

`score_style` identifiers: **`stars`, `smileys`, `numbers`, `descriptive`,
`slider`, `nps`**. All six use the same integer/NA answer shape. Default style
is stars, default range 1–5; NPS is always 0–10. Respect `score_labels.low`,
`.high`, `.values["<integer>"]`, `allow_na`, `na_label`,
`show_question_number`, `include_in_overall`, `reverse_scoring` and `weight`.
Use explicit integer selection; never silently answer the middle of a slider.
The server tolerates legacy numeric/scalar/`"NA"` answers as well, but native
should generate only the explicit object encodings above.

For `dropdown`/`select` with `allow_other`, the website shows a temporary Other
input and ultimately stores the **free text itself**, not `"other"` or
`{ other: ... }`. Native must implement that interaction or block that
configuration. Conditional option filtering can apply even to static controls;
the plain `options` array alone is not always the final choice set.

### Controls not approved for the portable native subset

| Existing identifier(s) | Existing shape/dependency; reason to block |
|---|---|
| `user_name`, `user_email`, `user_organization`, `user_job_title` | Strings, but profile/default/read-only behaviour needs authorised profile context |
| `address_lookup` | Structured address plus lookup/manual rules; not a plain string |
| `file`, `signature` | See special controls; privacy, entitlement and representation restrictions |
| `organisation_dropdown`, `organisation_group_dropdown` | Tenant-scoped record options and dependent organisation rules |
| `relationship_dropdown` | Record IDs/multi-value/not-listed selections; canonical graph and requiredness |
| `category_dropdown`, `category_multiselect` | Additional category/subcategory catalogs and conditional scope |
| `custom_field` | Requires a custom-field definition; type alone does not identify its control |
| `communication_preferences` | Consent identity, category eligibility and explicit serialisation |
| `country`, `countries` | Country-name strings/string arrays; bundled canonical country list, filtering, ISO defaults and LMIC aliases are not fully in this GET |
| `contact` | Object, e.g. `firstName`, `lastName`, `jobTitle`, `organisation`, `email`; configured child visibility/requiredness and identity |
| `grouped_question` | Object keyed by `sub_questions[].id`, each current web child a textarea string; min/max completed rules and nested validation needed |
| `repeatable_row`, `repeatable_rows`, `repeatable_grid` | Aliases for row structures, child schemas, `_row_id`, dynamic sources, row conditions, uniqueness and upload state |
| `sales_bundle`, `sales_cart`, `sales_cart_view` | Stock/cart/payment lifecycle; not a feedback-only control |
| `membership_payment`, `payment` | Payment authorities and separate processing; not portable survey controls |

There is **no dedicated `matrix` or `calculated` survey control contract** in
this renderer. A repeatable grid is not a scoring matrix. Nested score questions
are not recursively scored by `scoreSubmission`, which traverses top-level
`score` fields. Literal/copy `set_value` rules are not a generic calculation API.

Other display-type names recognised in validation helpers (`heading`,
`section_header`, `paragraph`, `divider`, `spacer`, `html`) do not establish
canonical native rendering support. Unknown types must block native responding,
not silently become text inputs as a generic web fallback might.

---

## Defaults and validation

### Default initialisation

The web page initialises boolean to strict `default_value === true`, otherwise
false; terms always start false. Country defaults resolve ISO codes to stored
country display names. Other non-null/nonempty `default_value` values initialise
their fields. A starts-hidden field without a default starts `""`. Defaults are
initialisation only: do not restore them every time an answer is cleared or
eligibility refreshes. Preserve native draft answers during metadata refresh.

### Actual validation coverage

| Rule | Current enforcement |
|---|---|
| Required score, integer/range/NA validity, unknown answer IDs | Server scoring against published snapshot |
| Session end, exact attendance, allocation and assignment window | Server and atomic SQL acceptance |
| Conditional Submit disabled | Shared submit evaluator, enforced server-side |
| Required non-score answers | Web validation; additional server required checks for enhanced-anonymous mode |
| Textarea word/character count | Web validation; not a universal structured server validator |
| Checkbox min/max selections | Web control validation; not a universal choice-set validator |
| Email/URL format and email-domain rules | Web controls/additional context, not a general published validation schema |
| Future-date constraints | Shared/server validation; do not replace with phone-local comparisons |
| Dynamic relationship/address/row constraints | Additional server/domain validators; not implied by a portable scalar |

Textarea character counts use JavaScript UTF-16 `.length`, not grapheme count.
Word count is zero for trimmed empty text, otherwise `trim().split(/\s+/).length`.

**Known non-equivalence:** web `isFieldValueFilled` checks `if (!value)` before
its boolean branch, so required boolean `false` is treated as missing.
Enhanced-anonymous server required checks accept false for a boolean, but require
true for terms. Whitespace-only required strings also differ: the basic web helper
accepts nonempty length while the enhanced-anonymous helper trims.
Do not silently “fix” these differences only on mobile and call it parity.
A shared validation decision and reviewed compatibility change are needed.

### Missing, hidden, cleared and display answers

- Untouched optional answers may be omitted. Clear primitive text/choice with
  `""`, collections with `[]`, and booleans with false; no universal null
  clear sentinel exists.
- Omit instructions/image answers. The current web payload preparation removes
  those display blocks but does **not generally prune hidden input answers**.
- The website can retain an entered answer when its question becomes hidden.
  Hidden scores are excluded from numeric scoring, but raw known-field answers
  are not universally erased before storage. Do not promise hidden answers
  are automatically deleted.
- Omitting/clearing hidden answers can itself change downstream conditions.
  An eventual shared native rule runner must define the same evaluation state,
  rather than clearing values ad hoc.
- Do not submit unknown question IDs, client scores, weights, booking metadata,
  synthetic section IDs or a parallel `answers` list for survey scoring.
- Enhanced-anonymous handling allowlists question keys and strips identity;
  identified/legacy paths do not provide that same answer allowlist behaviour.

---

## Conditions, branching and pagination

Rules are published under `form.visibility_rules`. Modern rules carry
`conditions: [{field_id, operator, value}]`, `logic: "AND"|"OR"` and `actions`.
Legacy single-condition rules use `trigger_field_id`, `operator`, `value`.
An empty condition set is not an unconditional true rule.

Common primitives include equals/not_equals, contains, not_empty/is_empty and
numeric `greater_than`, `greater_than_or_equal`, `less_than`,
`less_than_or_equal`, `between`. Score-object comparisons unwrap `.score`;
NA is not numeric. Numeric ranges are inclusive. Arrays use membership for
equality/contains. Web logic also has boolean normalisation, country aliases,
LMIC `is_lmic`/`is_not_lmic`, and relationship-empty handling.
The score helper alone is **not** the entire web condition language.

Modern visibility actions:

```json
{
  "action_type": "visibility",
  "field_states": {
    "q_followup": { "visible": true },
    "p_followup": { "visible": true }
  }
}
```

Start with explicit `starts_hidden` (true or `"true"`) and legacy show-rule
initial-hiding behaviour. Evaluate matching show/hide rules against current
values; a matching hide wins if both show and hide match. A hidden page hides
its fields. The server score visibility mirror and web initial-hiding logic
are not one shared implementation; do not claim they are interchangeable for
every legacy configuration.

Other actions include enable/disable, consolidated field-state disabling,
`submit_control`, literal/prefill/copy value setting, role changes, conditional
choice filtering and open-form transitions. Starts-disabled, read-only and
prefill locks also affect editing. Native must not execute unknown actions or
use a visibility-only implementation as if it handled all these behaviours.

For Submit controls, any matching disable blocks submission unless a matching
enable overrides it. The first applicable disable supplies the hint message.
Submission enforces this through `resolveSubmitControl`.

**Standard:** use visible pages in stored order; unassigned fields appear on
the first visible page. Next validates visible required fields and textarea
limits for the current page. Before submitting, validate all visible pages.
When a page disappears, clamp the current index to the remaining visible range.
Special page modes such as `page_style: "name_badge"` introduce additional web
behaviour and are not covered by the ordinary native page contract.

**Card swipe:** use the visible field sequence. Image-button auto-advance and
`hide_next_button` are additional authored navigation behaviour. Read-only
session viewing must permit navigation without entering required answers.
The website refreshes session metadata every 30 seconds while visible.

**Initial native safety recommendation:** support the full primitive-only
fixture without rules first. The conditional fixture demonstrates one explicit
score/visibility branch; it is not proof that all legacy rules are supported.
Block any rule/action/operator/dependency the native implementation has not
implemented and tested.

---

## Scoring

Scoring and persisted results are entirely server-owned:

```text
normalised = (integerScore - minimum) / (maximum - minimum)
if reverse_scoring: normalised = 1 - normalised
weighted = sum(normalised * weight) / sum(included weights)
unweighted = average(included normalised scores)
```

Weights default to 1 when invalid/nonpositive. NA, hidden, optional-unanswered
and `include_in_overall: false` answers are excluded from totals as applicable.
No included answers produces null, not zero. Values are rounded to six decimals.

Submit the raw selection only. The submit response contains **no individual
score, aggregate result, respondent ranking or report URL**. Show confirmation,
not reconstructed scores or suppressed anonymous report data.

---

## Exact submission contract

```http
POST /api/public/form-submission?tenant=<current-tenant-slug>
Authorization: Bearer <native-client-session>
Content-Type: application/json
```

Minimal session-feedback body:

```json
{
  "form_id": "44444444-4444-4444-8444-444444444444",
  "assignment_token": "REDACTED_ASSIGNMENT_TOKEN",
  "idempotency_key": "55555555-5555-4555-8555-555555555555",
  "submission_data": {
    "q_stars": { "score": 4 },
    "q_textarea": "Synthetic feedback only."
  }
}
```

There is no `data` wrapper. `form_name` and `source` are optional legacy inputs,
not required for a native survey response. Use only the minimal four properties
above for session feedback; the full endpoint also serves unrelated forms,
commerce and CRM workflows. That broader request surface is **not permission**
to include linked-record actions, drafts, identity claims or payment fields.

There is no client event/session/attendee selector in this POST contract.
`assignment_token` plus authenticated tenant/member and current allocation
resolve that context on the server. The top-level legacy `answers` input is
not the canonical keyed survey-answer representation.

---

## Success, errors and duplicate responses

See `responses.json` for exact synthetic status/body examples. Do not parse
English messages as stable identifiers.

| Situation | HTTP/body |
|---|---|
| Identified or legacy-path accepted response | 201 `{success:true,id,message,created_member_id,created_organization_id}`; normal survey linkage values are null |
| Same-key ordinary replay | 200 same original success plus `duplicate:true` |
| Enhanced-anonymous acceptance | 200 `{success:true,accepted:true,completion_recorded:true,replayed:false}` for an authenticated delegate |
| Enhanced-anonymous replay | Same, `replayed:true`; no response ID |
| Score validation | 400 `{error:"Survey answers failed validation",details:string[]}` |
| Enhanced-anonymous required check | 400 `{error,errors:[{field_id,message}]}` |
| Future-date validation | 400 `code:"FUTURE_DATE_INVALID"` plus structured `details` |
| Conditional submit blocked | 400 `code:"SUBMIT_DISABLED_BY_RULE"` plus `error` |
| Once-only pre-check | 409 `{error:"You have already responded to this survey.",duplicate:true}`; **no code** |
| Once-only insert race | 409 `code:"DUPLICATE_SURVEY_RESPONSE"` |
| Enhanced-anonymous duplicate | 409 `code:"DUPLICATE_SURVEY_RESPONSE"` |
| Reused ordinary retry key with different answers | 409 `code:"IDEMPOTENCY_KEY_REUSED"` |
| Missing original retry snapshot | 409 `code:"IDEMPOTENCY_SNAPSHOT_MISSING"` |
| Privacy mode changed | 409 `code:"SURVEY_POLICY_CHANGED"` |
| Timing/check-in rejection | 403, e.g. `SESSION_NOT_ENDED` / `SESSION_ATTENDANCE_REQUIRED` |
| Assignment window/auth rejection | 403 `ASSIGNMENT_CLOSED` / `ASSIGNMENT_AUTH_REQUIRED` |
| SQL eligibility changed during acceptance | 409 `SESSION_SURVEY_STATE_CHANGED` |
| Context unavailable | 401/403/404/503, according to authentication/permission/discovery failure |
| Enhanced-anonymous save failure | 500 `SURVEY_SUBMISSION_FAILED` |

**Error-to-question mapping is inconsistent today.** Only entries containing
`field_id` can be safely attached to that field. Score errors are strings with
labels/reporting names, not stable IDs; show them in a form-level summary.
Do not match translated/duplicate labels to guess a question. Other domain
validators have their own shapes. Preserve unknown error information safely
without dumping answers, credentials or identity into logs.

For success, use the authored `form.success_message` where supported and a
plain confirmation otherwise; transport success uses `"Form submitted successfully"`.
Do not follow arbitrary redirects with credentials/answers. Enhanced-anonymous
configuration disallows post-submission redirects.

There is **no edit-existing-response API in this contract**. A fresh key is a
new response attempt, not an edit. Whether that is allowed follows published
settings: identified once-only, legacy anonymous-dedupe and enhanced anonymous
once-only policies dedupe per assignment. Legacy `anonymous` without enhanced
completion does not gain once-only enforcement just from the modern flag.
Retain the distinction instead of treating all anonymous settings identically.

---

## Retry safety and questionnaire changes

### Existing idempotency

`idempotency_key` is a **body property**, not an HTTP header. Valid ordinary
keys are trimmed strings of length 8–128; invalid keys can be treated as absent.
Enhanced-anonymous acceptance requires a valid key. Generate an unpredictable
UUID per fill attempt and keep the **exact payload** for uncertain retries.

Ordinary acceptance uses tenant + form + key lookup and a form/key unique
boundary. It is **not automatically scoped by assignment or logged-in member**.
Never reuse the same key when switching account, tenant, form or session
assignment, even if answers happen to be identical. Current duplicate recovery
compares answers but does not provide a general assignment/principal-bound
idempotency receipt contract.

Enhanced-anonymous retry storage scopes a SHA-256 retry hash by tenant, form,
assignment/scope and canonical principal, separate from answer rows. It stores
no answer fingerprint in that retry ledger. A replay with the same key and
different otherwise-valid answers can return the **original accepted result**;
it does not update those answers. Do not use key reuse as an editing operation.

No fixed retry-key expiry/retention period is advertised. Records provide the
deduplication boundary while retained; there is no promised infinite TTL or
24-hour guarantee.

### Uncertain network outcome

```text
POST timed out / network disconnected
  -> keep frozen payload and same key
    -> retry that identical request after connectivity returns
      -> explicit success/replay: show accepted
      -> confirmed duplicate: show already completed, not edited/replaced
      -> eligibility/window/auth now rejects: outcome may remain uncertain
        -> do NOT mint a new key or automatically submit a second response
```

Eligibility, publication and assignment checks run **before** replay recovery.
A same-key retry after attendance withdrawal, cancellation or survey closure
may therefore be rejected even if the original committed. There is no
authenticated `submission-status`/completion-status endpoint to settle this
for mobile today. An empty agenda survey action list or a successful schema GET
does not establish whether a prior response committed.

For enhanced anonymous mode, a duplicate proves prior participation in that
scope, not that the uncertain payload was the accepted one. Do not expose
answer-linked IDs or promise mobile can retrieve the anonymous response.

### Schema changed while open

GET exposes `form.survey_settings.current_version`, but neither snapshot UUID
nor hash. `form.updated_at` also changes for editable metadata and is not enough.
New POSTs validate against the then-current published snapshot, **not a version
number submitted by mobile**. Sending an invented `survey_version_id` does not
pin it. Privacy-policy drift has a specific 409, but arbitrary question changes
do not have a universal `SCHEMA_CHANGED` rejection.

Refetch before a new attempt and avoid silently moving answers across changed
IDs/types. That reduces stale UI but cannot close the publish-between-read-and-
write race. Full native guarantees require atomic expected-version acceptance.

---

## Uploads, photos and signatures

These are documented existing web behaviours, **not approved native survey
capabilities**. Enhanced-anonymous configuration rejects identity-bearing
`file`, `signature`, address, profile and contact controls.

### Existing ordinary file control

One selected file replaces that field's previous value. `allowed_file_types`
drives extension/MIME checks in the web control (including format groups);
there is no universal MIME/count catalog in the assignment response.

| Group identifier | Current web extension choices |
|---|---|
| `pdf` | `.pdf` |
| `word` | `.doc`, `.docx` |
| `excel` | `.xls`, `.xlsx`, `.csv` |
| `powerpoint` | `.ppt`, `.pptx` |
| `images` | `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`, `.svg` |
| `text` | `.txt`, `.rtf` |
| `zip` | `.zip`, `.rar`, `.7z` |
| `video` | `.mp4`, `.mov`, `.avi`, `.webm` |
| `audio` | `.mp3`, `.wav`, `.m4a`, `.ogg` |

The web picker accepts a matching extension **or** one of that group's MIME
types; an empty group list accepts any file at the client layer. This is not a
server content-inspection or malware-scan guarantee.

The web request is:

```http
POST /api/storage/signed-upload-url
Content-Type: application/json

{
  "fileName": "synthetic.pdf",
  "fileSize": 1234,
  "mimeType": "application/pdf",
  "type": "form-submission",
  "isPrivate": true,
  "formId": "44444444-4444-4444-8444-444444444444"
}
```

Response keys: `success`, `signedUrl`, `token`, `path`, `bucket`, `fileUrl`,
`isPrivate`, `tenantId`, `expiresIn: 3600`.
The UI then PUTs file bytes to `signedUrl` with content type and
`x-upsert: true`. **Do not send the API bearer token or cookies to that URL.**
Do not log or persist a signed URL as the answer.

The answer is a **JSON string**, not a nested object:

```json
{
  "q_attachment": "{\"file_url\":\"/api/storage/secure-url?...\",\"storage_path\":\"REDACTED_PATH\",\"bucket\":\"private-uploads\",\"file_name\":\"synthetic.pdf\",\"file_size\":1234,\"mime_type\":\"application/pdf\",\"is_private\":true,\"uploaded_at\":\"2099-01-01T12:00:00Z\"}"
}
```

Current mismatch: the web file component advertises a 50 MiB ceiling, while
the issuer's ordinary private/public bucket ceilings are **25 MiB / 10 MiB**,
with other feature-specific limits/quota checks. Do not promise 50 MiB uploads.
`public_access` can request public storage in the web form; session feedback
should not silently copy that into a new native security policy.

The issuer supports public form-based tenant lookup when unauthenticated; it
does **not** prove the caller can answer this session survey, bind an upload to
its exact field/assignment, or establish native attachment consumption.
No survey-specific abandoned-upload cleanup/expiry guarantee was established.
URL expiry does not prove an uploaded object was deleted. Do not delete a
shared attachment simply because a user clears an answer.

### Signatures and photos

Signatures are inline objects:

```json
{ "type": "signature", "mode": "drawn", "data": "REDACTED_PNG_DATA_URL", "signed_at": "2099-01-01T12:00:00Z" }
```

Typed mode additionally includes `typedName`; uploaded mode uses `"uploaded"`.
The web upload picker allows PNG/JPEG/WebP up to **2 MiB**, converts locally
to PNG and submits the data URL; it does not use the file-upload endpoint.
Do not treat a mobile scribble/photo as an equivalent legal-signature workflow
without defining the same representation, limits and acceptance.
There is no separate canonical photo question in this survey renderer.

---

## Eligibility and privacy safeguards

1. Require agenda capability literal true, then use only the supplied session
   assignment. The same form on two sessions has two independent assignments.
2. The schema GET rechecks current authenticated delegate ownership and
   canonical confirmed ticket allocation. Staff membership alone is not
   delegate eligibility; purchaser identity is not attendee identity.
3. Honour latest `canView`, `canAnswer`, `canSubmit`, `reason`,
   `attendanceRequired`, `sessionEndsAt`. Reasons include
   `SESSION_END_UNAVAILABLE`, `SESSION_NOT_ENDED`, `SURVEY_NOT_OPEN`,
   `SURVEY_CLOSED`, `SESSION_ATTENDANCE_REQUIRED`.
4. The submission API and installed SQL wrappers recheck the current session
   end, response window, confirmed booking, track AND day coverage and optional
   exact-session attendance. General arrival and another session's scan do
   not qualify. Native never supplies an attendance assertion.
5. Do not ask respondents to type identity to bypass an eligibility failure.
6. Anonymous mobile bodies should contain only the minimal submission keys and
   compatible question answers. Do **not** add member/account/email/name,
   organisation, booking/ticket/QR identifiers, network/device identifiers,
   user agent, metadata, signer email or client-calculated scores.
7. Specifically omit `prefill_member_id`, `prefill_organization_id`,
   `organization_id`, `member_id`, `contract_instance_id`, `brief_id`,
   `vacancy_id`, `role_id`, `applicant_continuation_token`, `resume_token`,
   `submitterCopyEmail`, `submitterCopyRequested`, `current_set`.
   Enhanced-anonymous admission rejects those side-effect contexts.
8. The server still needs native authentication to verify eligibility and
   participation. Enhanced-anonymous completion uses a separate ledger, not
   member-linked answers, and returns no answer/response ID.
9. Free text can still identify someone. Do not promise automatic removal of
   all personal information from prose. Keep draft/analytics/error logs free
   of responses and credentials; avoid identity-linked remote draft sync.

---

## Native UI and configuration

No native controls/build/configuration are changed in this repository by the
handoff. The separate native project owns controls, accessibility, keyboard,
safe rich text, paging, progress, offline/uncertain state and completion UI.
There is no new Expo project, push configuration or signing requirement here.

| Operation | Method/path | Native behaviour |
|---|---|---|
| Discover | GET Conference agenda | Capability and session actions |
| Open/refresh | GET assignment token path | Validate envelope; inspect whole questionnaire; refresh eligibility |
| Submit | POST public/form-submission | Disable double submit; same frozen key on uncertain retry |
| Return to agenda | GET Conference agenda | Refetch; do not invent a per-response completion field |
| Edit or check committed status | **Not provided** | Do not infer from reports or direct database queries |

| Setting | Location | Default/meaning |
|---|---|---|
| Response identity | Published `survey_settings.response_identity` | `identified` if absent |
| Once-only | `one_submission_per_respondent` | Depends on identity/enhanced mode as described |
| Enhanced anonymous completion | `anonymous_completion_version: 1` | Anonymous/anonymous-dedupe modes only |
| Score style/range/NA | Field configuration | Stars, 1–5, NA only when true |
| Attendance | `session_feedback.attendanceRequired` | Off unless explicitly assigned |
| Timing | Session + assignment server state | Unknown session end stays read-only |
| Native compatibility | **No current wire setting** | Do not equate session capability with renderer readiness |

---

## Database tables and data flow

The native contract adds **no tables/columns**. Authoritative existing storage:

| Table | Relevant columns and purpose |
|---|---|
| `form` | `id`, `tenant_id`, `form_type`, `survey_settings`; live availability and active published pointer |
| `survey_version` | `id`, `form_id`, `tenant_id`, `version_number`, JSON fields/pages/rules/settings; immutable published schema |
| `event_survey_assignment` | `id`, tenant/form/event FKs, `token`, windows/status, `session_id`, `session_title`, attendance policy |
| `form_submission` | `id`, tenant/form/version/assignment FKs, JSON answers, scores, anonymity flag; ordinary retry key |
| `survey_answer` | Normalised score rows linked to the submission; never a mobile write target |
| `survey_completion` | Private assignment/principal participation evidence, separate from anonymous answers |
| `survey_completion_retry` | Tenant/form/scope/principal/retry hash; no answer fingerprint |
| `complex_event_booking` | Confirmed attendee booking, email and ticket-class reference |
| `complex_event_session` | Session event, timing and programme association |
| `complex_event_session_checkin` | Exact booking/session `checked_in_at`; not general arrival |

Refer to [session surveys](session-surveys.md) and the installed migration for
the underlying relational constraints. Mobile must not read/write these tables
directly or subscribe to anonymous answers to infer completion.

```text
Private agenda action
  → authenticated published assignment GET
    → native whole-questionnaire compatibility check
      → read-only or answerable native UI
        → minimal keyed-answer POST + stable attempt key
          → current publication, policy and allocation checks
            → atomic session acceptance and existing scoring engine
              → identified success OR anonymous non-linking completion receipt
```

There is no new external integration. Existing storage uploads are the special
case above, not permission to proxy native credentials to storage.

---

## Required additive work for full parity

**Recommendations only—none of these additions is implemented/deployed by
this documentation change.** Preserve existing clients and published schemas.

| Gap | Smallest compatible direction |
|---|---|
| No renderer compatibility declaration | Add opt-in native metadata to existing assignment GET, derived server-side from the published schema and dependency inventory; explicitly unsupported reasons |
| No full schema identity/atomic stale check | Add snapshot ID/hash metadata and optional `expected_version` to POST; reject mismatched versions in the acceptance transaction while leaving old clients unchanged |
| Split rules/defaults/validation | Extract a shared canonical rule/default/validation kernel, including pages, disabled fields, conditional choices, value transforms and nested controls; run the same tests for web/server/native |
| Inconsistent field errors | Add an optional stable `fieldErrors: [{fieldId,code,message}]` envelope without removing legacy `details`/`errors` |
| Retry ambiguity and ordinary cross-context key reuse | Bind new native attempt receipts to authenticated principal + assignment + snapshot, with explicit uncertain/accepted semantics and a privacy-safe status read |
| Anonymous retry cannot compare answer payloads | Specify immutable-attempt semantics; any new receipt/hash design must preserve answer/identity unlinkability and not expose response IDs |
| Dynamic catalogs/profile-dependent controls | Provide bounded authorised option/context endpoints or explicitly mark those configurations unsupported |
| Upload authority and limits | Add assignment/field-bound preparation + consumption, uniform limits/private storage, allowlisted transfer hosts and a reviewed abandoned-upload lifecycle |
| UI-only extra workflows | Explicitly disallow in native feedback or expose reviewed server-owned actions; do not recreate CRM/payment side effects in native code |

The metadata/error/expected-version parts may be additive without new storage;
receipt/status or attachment-consumption designs may require a separately
reviewed migration. No additional migration is prepared by this contract audit.
Full arbitrary-form parity is **not** achieved by publishing a type list alone.

---

## Rollout evidence and migrations

**Recorded verification, not a fresh deployment claim:** the merged rollout
report records DEST installation on 6 December 2026, managed
`20261206171840` (`session_surveys`), from
`supabase/migrations/202712260001_session_surveys.sql`. **Do not replay.**
SOURCE was untouched.

At approximately **17:34 UTC on 6 December 2026**, provider and authenticated
read-only checks verified `dev.iconn.app` served READY deployment
`dpl_AST47WddB77b1YGHxZVQCLL2AAS6`, revision
`91d33bc9e734c5448b74f812bf685c5679a7275e`. Agenda returned HTTP 200, literal
`sessionSurveysV1: true`, 37 entries and empty survey-action arrays; negative
auth/token checks passed. The separately approved temporary login was removed.

There were no session survey assignments for that positive agenda check.
It did **not** verify a published questionnaire, submission, native controls
or signed-in rendered UI. See
[`docs/session-surveys-dest-rollout.md`](../docs/session-surveys-dest-rollout.md).
The domain may advance after that recorded revision.

This handoff changes only documentation/fixtures/tests. No endpoint,
deployment, remote database write, migration, Expo change or native build runs.
**Outstanding migration for the documented existing contract: none.**
Proposed native-specific additions above are not yet implemented.

---

## Fixtures and verification

All examples are synthetic; `REDACTED_*` values are placeholders, `.invalid`
hosts are non-live, UUIDs are fabricated, and no bearer/real assignment
token/personal data is included.

Directory: `mobile/contracts/native-session-surveys-v1/`.

| File | Purpose |
|---|---|
| `question-types.json` | Portable checklist, score styles, blocked types and required whole-form checks |
| `questionnaire-core.json` | Full GET example exercising every portable type and all six score styles |
| `submission-core.json` | Matching per-type answer encodings, display blocks omitted |
| `conditional-anonymous.json` | Anonymous-compatible schema fragment, conditional page, examples and minimal POST |
| `responses.json` | Identified/anonymous success, retry, validation, duplicate and eligibility errors |

Tests exercise the synthetic answers through the actual score engine,
visibility helper, submission preparation, anonymous answer/required checks
and session state helper. They also check renderer-type inventory coverage and
GET projection keys. They are **not** a native implementation, full form
validator or hosted positive-response test.

```sh
node scripts/run-isolated-tests.mjs node --test scripts/native-survey-contract.test.mjs \
  api/_lib/surveyScoring.test.mjs api/_lib/surveyCompletionBoundary.test.mjs
```

---

## Troubleshooting

### Mobile sees `sessionSurveysV1` but cannot render a survey
**Cause:** That flag indicates session feedback discovery, not type/rule
compatibility. Inspect the complete fetched questionnaire. Block unsupported
configurations explicitly; do not submit a partial questionnaire.

### A valid-looking answer receives a form-level error
**Cause:** Some score validators return label strings without question IDs.
Show the exact safe summary; only map actual `field_id` errors to controls.

### Submission timed out, then the assignment closed
**Cause:** Replay runs after eligibility/window gates. No committed-status
endpoint exists. Retain an uncertain outcome, do not mint a new attempt key,
and avoid falsely telling the delegate their answers were lost or accepted.

### The same questionnaire needs feedback for another session
**Fix:** Use that session's separate assignment and a fresh globally unique
attempt key. A form ID alone is not a response context.

### A native upload returns a storage URL
**Cause:** A signed URL is transfer authority, not native API authority.
Use only its transfer headers, never API credentials. File/signature controls
remain outside this portable subset pending an assignment-bound contract.
