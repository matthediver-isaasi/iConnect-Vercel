# Mobile handoff: session feedback

**Native-first follow-on:** the owner now requests native questionnaire
controls. Read `mobile/NATIVE-SESSION-SURVEYS.md` and
`guides/native-session-surveys-v1.md` for the existing API contract, synthetic
fixtures and compatibility gaps. The WebView transport below remains an
implemented option, not a silent fallback or proof of full native parity.

**Implemented in source, 6 December 2026. Migration installed on DEST;
matching Preview agenda readiness verified with authenticated read-only API
checks. Positive questionnaire/native acceptance remains separate.**
Do not enable this UI unless `data.sessionSurveysV1 === true` on the
authenticated agenda response. The matching backend/web source and independent
native change must be verified separately before claiming hosted acceptance.

## Agenda

Keep the existing authenticated request:

```http
GET /api/mobile/conference?action=agenda&eventType=complex&eventId=<eventId>
```

Additive response excerpt (illustrative, no real tokens):

```json
{
  "data": {
    "sessionSurveysV1": true,
    "entries": [{
      "id": "<session-id>",
      "surveys": [{
        "assignmentId": "<session-specific-assignment-id>",
        "sessionId": "<same-session-id>",
        "title": "Session feedback",
        "path": "/survey/<assignment-token>",
        "canView": true,
        "canAnswer": false,
        "canSubmit": false,
        "reason": "SESSION_NOT_ENDED",
        "sessionEndsAt": "2027-04-12T14:00:00.000Z",
        "attendanceRequired": false
      }]
    }]
  }
}
```

- Missing/false `sessionSurveysV1`: older/unavailable optional feature; keep
  tickets, agenda, sponsors and speakers working.
- `surveys: []`: no applicable active published session feedback.
- Display actions only from that entry's `surveys`. Never infer eligibility
  from track names, event ownership, ticket selection or attendance counts.
- `assignmentId` is deliberately different for each session, even when the
  questionnaire is reused. Completion/duplicate prevention stays independent.
- A thumbs-up/down feedback control opens the questionnaire; it does not submit
  a one-click rating. Offer a chooser if multiple surveys apply.
- Before the scheduled end, allow viewing but not answering/submitting.
  The server is authoritative; refreshing after the end re-evaluates eligibility.
- Reasons include `SESSION_NOT_ENDED`, `SESSION_END_UNAVAILABLE`,
  `SESSION_ATTENDANCE_REQUIRED`, `SURVEY_NOT_OPEN`, and `SURVEY_CLOSED`.
- With attendance required, exact session check-in is necessary. Arrival-only
  check-in is not enough. With it off, current session ticket allocation is
  sufficient, without a scan.

## Reuse the web survey renderer securely

The returned `path` opens the existing questionnaire, including all supported
fields, validation, scoring, pagination and success behaviour. Load it from the
configured application origin with `?mobileSurvey=1&tenant=<currentTenantSlug>`.
The path is event/session-specific already; never construct it from a form slug.

An authenticated native session is NOT automatically a WebView cookie.
The web renderer therefore uses a narrow request bridge in this mode:

```ts
// Web -> native
{
  type: "iconn:survey-request";
  requestId: string;
  path: string; // relative approved API path
  method: "GET" | "POST";
  body?: object;
}
// Native -> web, dispatched as a window MessageEvent with JSON-string data
{
  type: "iconn:survey-response";
  requestId: string;
  status: number;
  body: object;
}
```

The mobile agent must implement the WebView's message handler:

1. Use a session-isolated/incognito WebView without an unrelated browser
   account's cookies. Enable the bridge only for the trusted configured origin
   and exact selected `/survey/<token>` path. Block unrelated navigation;
   open external links outside this authenticated bridge.
2. Accept only GET `/api/public/survey-assignment/<the-selected-token>` and
   POST `/api/public/form-submission`. Reject all other paths/methods.
3. For POST require `assignment_token` to equal the selected token and
   `form_id` to match the successfully fetched survey schema. Pin tenant
   routing to the active tenant; do not trust a message's tenant override.
4. Make the request using the existing **native authenticated API client**,
   with the current bearer session, configured origin and tenant routing.
5. Return only status and parsed response JSON using the response message.
   Never inject a bearer token into page JavaScript, URLs, storage or logs.
6. Handle messages from `window` on iOS and `document` on Android as needed.
   The web listener handles both. Clear outstanding requests on dismissal.

The public assignment response retains its existing top-level
`{ form, assignment, event, ... }` envelope and adds `session_feedback` using the
same state fields as the agenda action. The existing submission endpoint is
used with `assignment_token`; session/event/attendance are always server-resolved.
Do not add a client-provided attendance flag, session override or identity.

Do not use an emailed invitation credential as a mobile login workaround.
No permission to mint invitations, record check-in or send emails is implied.

## Refresh and acceptance

- Refresh agenda on returning from the survey. The questionnaire's successful
  submission screen is the immediate confirmation. Do not infer completion
  from opening/dismissing a WebView or an HTTP timeout.
- A confirmed duplicate is a completion state, not permission to retry with a
  different context/key. Anonymous reporting must remain identity-free.
- A deadline/attendance change while open is rechecked at submission; display
  the returned error and preserve unsent input where appropriate.
- Verify two sessions reusing one form accept one independent response each;
  duplicate responses in the same context remain protected by survey settings.
- Verify read-only before session end, configurable attendance on/off, arrival
  not counting as session attendance, wrong-tenant access, and revoked tickets.
- No Expo project ID, push setup, signing or native build is performed by this
  backend handoff. Native implementation/release belongs to the mobile project.

## Main-app setup and release

In the complex event's **Surveys → Assign a survey** dialog, select **Selected
sessions**, tick the sessions, and optionally enable **Require session check-in
to submit feedback** (off by default). Session feedback requires authenticated
delegates; the access selector reflects that automatically. Assignment cards
and reports identify the individual session.

Owner-approved migration installed on shared DEST on 6 December 2026:
`supabase/migrations/202712260001_session_surveys.sql`, managed version
`20261206171840` (`session_surveys`). **Do not replay.**
Do not run it from the mobile project, enable flags manually, or treat this
handoff as evidence of authenticated acceptance on dev.iconn.app.
See `docs/session-surveys-dest-rollout.md` for installation evidence, completed
read-only Preview API checks and their positive-questionnaire/native limits.

The browser refreshes feedback metadata every 30 seconds while visible.
Submission always rechecks the current server-side state atomically. If
`SESSION_SURVEY_STATE_CHANGED` returns HTTP 409, refresh availability and keep
the delegate's unsent input; do not record local success.

Session assignments are deliberately excluded from parent-event campaign and
certificate survey invitation selection. Existing event-wide invitation links
and surveys retain their previous behaviour.
