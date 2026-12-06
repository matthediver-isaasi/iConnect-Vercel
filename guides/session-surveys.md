# Session Surveys

**Author:** Replit Agent  
**Last Updated:** December 2026  
**Module:** Complex events, surveys and mobile Conference

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Configuration and response contexts](#configuration-and-response-contexts)
4. [Timing and attendance](#timing-and-attendance)
5. [Entry points](#entry-points)
6. [Safeguards and error handling](#safeguards-and-error-handling)
7. [Frontend UI](#frontend-ui)
8. [Database](#database)
9. [Data flow](#data-flow)
10. [External integrations](#external-integrations)
11. [Configuration reference](#configuration-reference)
12. [Rollout and verification](#rollout-and-verification)
13. [Troubleshooting](#troubleshooting)

## Overview

Complex-event survey setup supports a session multi-select. Each selected
session gets a separate assignment of the same questionnaire. Respondents can
give independent feedback for different sessions without losing the existing
survey engine, immutable published snapshots, scoring or completion protections.

An authorised delegate can view the published questionnaire before the session
ends, but cannot enter answers or submit. After the scheduled end, the ordinary
survey response window applies. An assignment can additionally require recorded
attendance at that exact session.

This is additive: event-wide assignments and historical responses are not
converted. There is no new push dependency, rating service or native renderer.
Native agents should use [the handoff](../mobile/SESSION-SURVEYS.md).

## Architecture

| File | Purpose |
|---|---|
| `api/_lib/sessionSurveys.js` | Readiness, state, attendee allocation and agenda discovery |
| `api/_lib/conferenceService.js` | Additive private agenda projection |
| `api/surveys/event-assignments.js` | Admin session options and atomic assignment creation |
| `api/public/survey-assignment/[token].js` | Published questionnaire and read-only state |
| `api/public/form-submission.js` | Canonical session context and acceptance selection |
| `api/_lib/anonymousSurveyCompletion.js` | Session-aware anonymous acceptance wrapper |
| `client/src/components/surveys/EventSurveysSection.jsx` | Assignment configuration and session labels |
| `client/src/components/surveys/SessionSurveyState.jsx` | Read-only controls and notice |
| `client/src/pages/FormView.jsx` | Existing questionnaire UI, lifecycle refresh and submit guard |
| `client/src/lib/mobileSurveyBridge.js` | Narrow native-authenticated questionnaire transport |
| `api/reports/survey-report.js` | Session-labelled assignment reporting and exports |
| `supabase/migrations/202712260001_session_surveys.sql` | Additive columns, constraints and acceptance fences |

Design principles:
1. Use one assignment per session, because all existing response scopes already
   distinguish assignments.
2. Keep viewing independent from answering, because delegates should be able to
   inspect feedback questions before the session finishes.
3. Keep native credentials in native code, because WebView JavaScript and URLs
   must not hold bearer sessions.
4. Enforce eligibility again in the write transaction, because the session,
   ticket and attendance can change while a questionnaire is open.

## Configuration and response contexts

The default remains **Whole event**. For complex events, **Selected sessions**
supports one or more sessions belonging to that tenant/event. One transaction
creates all assignments; an invalid session or an active duplicate rolls the
whole operation back. An active same-form/same-event/same-session duplicate is
also prevented by a database index.

Session assignments require authenticated delegates. Each receives a separate
unguessable assignment token and session-title snapshot. Existing response
deduplication, anonymous completion and response limits apply independently
to each assignment. Sessions do not share one completion flag.

Removing/reactivating assignments still uses the existing impact-reviewed
survey lifecycle. Existing archive-not-delete and anonymity/reporting rules
remain authoritative. Parent-event campaign/certificate selection excludes
session assignments: a new session link is not a delivered invitation credential.

## Timing and attendance

Availability is evaluated using the server clock and stored session end:

```text
unresolved end                 -> read-only, SESSION_END_UNAVAILABLE
now < session end             -> read-only, SESSION_NOT_ENDED
assignment opens later        -> read-only, SURVEY_NOT_OPEN
assignment closed             -> read-only, SURVEY_CLOSED
attendance required + missing -> read-only, SESSION_ATTENDANCE_REQUIRED
otherwise                     -> answerable/submittable
```

Archived assignments and unpublished/unavailable surveys retain their lifecycle
restrictions; read-only viewing does not create administrator-preview authority.
The scheduled end, not an inferred duration or phone timezone, opens feedback.
Unknown end times never unlock submission automatically.

Attendance is **off by default**. When on, a non-null `checked_in_at` must exist
for an owned, confirmed booking that currently covers the specific session.
An arrival scan, another session's scan, a purchaser relationship or an unrelated
ticket cannot satisfy the requirement. Reversed attendance no longer qualifies.

## Entry points

### Admin setup

`GET /api/surveys/event-assignments?action=session-options&event_id=<uuid>`
requires the existing administrator gate and tenant-valid complex event.
It returns literal `sessionSurveysV1` plus a complete paginated-internally
`sessions` collection. Missing migration disables selected-session setup.

`POST /api/surveys/event-assignments` retains the old event-wide body. Adding
nonempty `session_ids: string[]` and optional
`require_session_attendance: boolean` selects session mode and returns
`{ assignments: [...] }`. Existing event-wide creation keeps its original
single-assignment response. Maximum: 200 selected IDs.

### Mobile agenda

The authenticated Conference agenda adds `sessionSurveysV1` and
`entries[].surveys`. Discovery uses the current private agenda allocation and
attendee identity. Form metadata and attendance are batched in the agenda path;
view/submission separately re-resolve current allocation.

An unavailable optional survey projection returns capability false, not a
successful empty result and not an empty agenda.

### Questionnaire view

`GET /api/public/survey-assignment/<token>` resolves the session from its
assignment, never from a supplied session ID. It adds `session_feedback` and
`session: { id, title }`, while retaining the existing top-level form response.
Authorised active session assignments may return published questions before
the response window; event-wide behaviour is unchanged.

### Submission

`POST /api/public/form-submission` retains `assignment_token`. No attendance,
session or booking assertion is accepted from the respondent.

The server validates current ownership/allocation and state. Identified/legacy
anonymous submissions use `create_session_survey_submission`; enhanced anonymous
completion uses `accept_session_anonymous_survey_completion`. Both revalidate
the exact session, response window, confirmed booking, tracks AND days and
optional attendance in PostgreSQL before invoking the existing acceptance engine.

## Safeguards and error handling

- Current Conference role/member exclusions apply to session feedback as well
  as agenda access.
- Submission wrappers are service-only with pinned search paths. Internal
  authorisation/trigger functions are not directly callable by application roles.
- A trigger blocks older writers from inserting session feedback without the
  transaction-local acceptance context. Event-wide writes remain compatible.
- Session assignment context is immutable, and response updates cannot detach
  historical session attribution.
- Anonymous wrappers return only existing acceptance/completion metadata, not
  response IDs or identity-to-answer links.
- PostgreSQL uses `PT409`, never retryable `40001`, for eligibility conflicts.
  The API returns `SESSION_SURVEY_STATE_CHANGED` on a raced eligibility change.
- Displaying a disabled button is not an authorisation boundary.

## Frontend UI

The event's Surveys dialog provides scope, session checkboxes and optional
attendance. Every session assignment card names its session and attendance rule.
Response/report links retain the assignment ID, so the reports naturally scope
to the selected session. Report assignment labels/export captions include the
retained session title; anonymity suppression remains unchanged.

The questionnaire shows session context and a status notice. Native disabled
fields plus an inert boundary prevent edits to custom controls. Pagination stays
usable in read-only mode without requiring answers. Submission buttons and the
submit mutation also reject read-only use.

While visible, a session questionnaire refreshes metadata every 30 seconds
without replacing authored answers. Server submission checks remain authoritative.

| Mutation | Endpoint | Invalidation |
|---|---|---|
| Assign selected sessions | POST event-assignments | Event assignment list |
| Submit feedback | POST public/form-submission | Existing form success flow; mobile refetches agenda on return |
| Lifecycle actions | Existing impact-reviewed lifecycle | Existing assignment/survey caches |

## Database

Only `event_survey_assignment` gains columns:

| Column | Type | Meaning |
|---|---|---|
| `session_id` | nullable UUID FK | Immutable complex-session association; null remains event-wide |
| `session_title` | nullable text | Title snapshot retained for reporting |
| `require_session_attendance` | boolean, default false | Require exact-session attendance |

Existing `form_submission.survey_assignment_id` and
`complex_event_id` retain response attribution. Existing answer and completion
tables remain in use; there is no new identity-bearing answer table.

Session deletion is restricted while an assignment references it. Removing an
unused assignment must follow the existing lifecycle before deleting its session.
The normal response-preservation guards still protect assignments with history.

## Data flow

```text
Administrator selects questionnaire + sessions
  -> tenant/event validation
    -> atomic service RPC creates independent assignments
      -> private agenda returns eligible session feedback actions
        -> native opens published web questionnaire through authenticated bridge
          -> read-only until session end / availability requirements
            -> server re-resolves current attendee booking
              -> SQL wrapper locks and validates session/ticket/attendance
                -> existing atomic survey acceptance
                  -> session-attributed reports with existing anonymity rules
```

## External integrations

The bridge does not use Expo push, external survey services or new credentials.
The separate native project must implement the origin/path-bound WebView message
handler described in the handoff. Browser cookies are not native authentication;
use a session-isolated WebView and keep bearer tokens out of JavaScript and URLs.

## Configuration reference

| Setting | Location | Default |
|---|---|---|
| Whole event / selected sessions | Assignment dialog | Whole event |
| Session attendance required | Session assignment | Off |
| Response open/close times | Existing assignment | Unbounded if absent |
| Read-only release time | Stored session end | Missing end stays read-only |
| Native availability | Agenda `sessionSurveysV1` | Missing/false means disabled |

## Rollout and verification

The migration was owner-approved, rollback-rehearsed and installed on shared
DEST on 6 December 2026 as managed migration `20261206171840`
(`session_surveys`). Existing assignments and responses were preserved.
**Do not replay it or historical migrations, and do not change SOURCE.**
See [installation evidence](../docs/session-surveys-dest-rollout.md) for the
source hash, permissions, readiness and completed authenticated Preview API
checks. Matching Preview source was verified READY; its authenticated agenda
returned the capability and 37 allocated entries with empty survey actions.
No assignments or responses were created, so successful questionnaire/native
acceptance remains separate.

Run `node scripts/run-regression-suite.mjs session-surveys`. It uses the isolated
test boundary and a disposable local PostgreSQL cluster, never customer data.
The SQL fixture tests acceptance fences against minimal adapters for existing
engines; existing anonymous acceptance and ordinary submission regressions run
separately in the same suite.

## Troubleshooting

### Selected sessions is disabled
The readiness RPC/migration is absent, unavailable, or session options failed.
Check the explicit administrator error before installing anything.

### The survey is visible but cannot be answered
Inspect `session_feedback.reason`, the authored end time, response window and
optional exact-session check-in. Do not use the phone clock to override it.

### Native survey requests require login
Confirm the trusted WebView bridge uses the active native bearer client.
Do not put the token in a query string or enable unrelated API paths.

### An arrival scan did not unlock feedback
Attendance-required mode intentionally needs a scan for this session. Disable
that option for future assignments when the tenant scans arrival only.

### One survey appears as several assignment cards
Each labelled session has its own response/completion context. This is deliberate;
the cards should name different sessions, not represent duplicate event-wide links.
