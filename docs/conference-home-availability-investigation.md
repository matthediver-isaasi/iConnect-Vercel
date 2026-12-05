# Conference home availability investigation

## Status

**Authenticated development failures are documented from mobile-client evidence.
Server-side correlation is blocked by historical runtime-log access. The
underlying cause is not established; no repair or authenticated success is
claimed.**

Privacy-limited stage diagnostics are now prepared and tested in the workspace,
but have **not** been released to Vercel Preview or production.

The owner subsequently requested merging this diagnostic work so it can be
pushed from the main workspace. This handoff is diagnostics-only: making the
change available for a Preview release is not a claim that Conference
availability has been repaired or that an authenticated success has been
verified. The remaining investigation and repair require the correlated
post-release evidence described below.

The reported symptom is an authenticated `GET
https://dev.iconn.app/api/mobile/conference?action=home` returning
`503 CONFERENCE_UNAVAILABLE`. Response latency does not identify the cause.

## Development deployment resolved

Read-only Vercel API resolution on 2026-12-05 confirmed:

| Property | Observed value |
| --- | --- |
| Alias | `dev.iconn.app` |
| Deployment | `dpl_Cp2B2Ek3fvzvzAAHpJgJSPxCF1Du` |
| Project | `prj_iPFlb9rOOVNVtbobMRR1vyV934lf` |
| State | `READY` |
| Target | Preview (`target: null`, not production) |
| Git branch | `mobapp` |
| Git commit | `eefdc0eb6d34f105960d0c5f5b2952f55160227c` |

The alias is mutable. Resolve it again before any later reproduction or release.
Older project notes naming another development branch are not current evidence.

The alias was re-resolved at `2026-12-05T14:41:51.005Z` and still pointed to the
same deployment, commit and branch. Its Vercel owner is
`team_6nULXm5hUGvUCNwvc7Axz6GF`. This establishes the alias state when checked,
not independent proof of which deployment served either earlier request.

## Authenticated mobile-client evidence supplied by the owner

The owner reports both requests used the mobile app's existing bearer session.
No bearer credentials, account identifiers or ticket payloads were supplied.
These are reported client observations, not independently retrieved server
request records.

| Request | UTC start | UTC response | HTTP status | Reported elapsed |
| --- | --- | --- | --- | --- |
| 1 | `2026-12-05T14:39:56.683Z` | `2026-12-05T14:39:57.655Z` | 503 | 973 ms |
| 2 | `2026-12-05T14:40:26.694Z` | `2026-12-05T14:40:27.772Z` | 503 | 1078 ms |

Safe correlation identifiers:

```text
1: fra1::iad1::xgvwb-1796481596688-08759c20ae73
2: fra1::iad1::7wcjq-1796481626703-97a5c7533f3a
```

The supplied evidence did not include the response bodies or cache headers.
The earlier measured 401 headers must not be presented as measured headers for
these 503s. An existing bearer session is also not proof that current session
validation or role resolution completed successfully.

## Direct development endpoint checks

Both requests were GETs to the home URL above. Durations are client-observed
wall-clock times including network and any cold start, not function execution
times. The invalid bearer value was deliberately invented and does not identify
an existing user session. No cookies or authorized credentials were used.

| UTC start | Authorization | Status | Duration | `x-vercel-id` |
| --- | --- | --- | --- | --- |
| `2026-12-05T14:36:15.527Z` | Absent | 401 | 1158 ms | `cle1::iad1::vp94r-1796481375635-83e19092b68a` |
| `2026-12-05T14:36:16.685Z` | Deliberately invalid bearer | 401 | 231 ms | `cle1::iad1::vp94r-1796481376740-a892eeea0cab` |

Both returned:

```json
{"error":"Authentication required","code":"AUTHENTICATION_REQUIRED"}
```

Both retained:

```text
Cache-Control: private, no-store, must-revalidate
Vary: Cookie, Authorization, Host
Content-Type: application/json; charset=utf-8
```

`x-vercel-cache` was `MISS` and `BYPASS`, respectively. These results verify only
these two rejection paths. They do not establish authenticated session health,
role enforcement, attendee ownership, programme completeness, or successful
registration delivery.

## Runtime evidence and limitations

The existing connected Vercel service successfully accessed:

```text
GET /v1/projects/{projectId}/deployments/{deploymentId}/runtime-logs
```

The provider documentation describes this as a stream. A bounded 15-second
capture returned HTTP 200 and five runtime events. No authorized Conference
request was correlated. Unrelated event messages were not included in this
report. This stream is not evidence about the previously reported failure and
does not prove its absence.

The current code has several distinct failure possibilities:

- `conferenceViewer` performs fresh session, identity, tenant and member-role
  checks before reading registrations.
- `conferenceRows` replaces database failures and completeness violations with
  the generic Conference error.
- `loadComplex` replaces resolver exceptions and non-ready programmes with the
  same generic error.
- Timezone/timing processing and other unexpected exceptions also become the
  same public 503 envelope in the handler, without server-side diagnostic
  logging there.

These are candidate stages, **not diagnosed causes**. No inference about deployed
credentials, database target, missing columns, canonical entitlement data or
imports can be made from the two unauthenticated checks.

### Historical correlation attempt for the supplied requests

The current public Vercel CLI source documents a bounded historical query:

```text
POST https://api.vercel.com/v1/observability/events?teamId={ownerId}
```

Sources inspected:

- https://github.com/vercel/vercel/blob/main/packages/cli/src/util/observability/events.ts
- https://github.com/vercel/vercel/blob/main/packages/cli/src/commands/logs/sources.ts

The read-only query selected runtime logs (`event: vercel.log`), scoped to the
owner and project above, between `2026-12-05T14:39:54.000Z` and
`2026-12-05T14:40:31.000Z`, with deployment and exact
`/api/mobile/conference` path filters and a 100-entry limit. The initial query
also specified `environment: preview`. It selected only correlation, request,
deployment, severity and message/truncation fields, not request headers or
payloads.

Results:

| Access method | Outcome |
| --- | --- |
| Existing connected Vercel service, explicit owner/team scope | HTTP 403 `forbidden` |
| Same connection, omit query-string team scope | HTTP 400: valid `teamId` query parameter required |
| Existing workspace Vercel credential, explicit owner/team scope, no environment predicate | HTTP 403 `forbidden` |

The workspace credential was consumed programmatically; its value was not
printed, copied into a file or changed. No replacement credential was requested.
The connection does not offer an inline reconnect action.

**No matching runtime events were obtained.** These are access failures, not
empty successful log searches. They neither prove missing logs nor identify the
Conference failure. The deployment-resolution API working while this query is
forbidden is evidence of endpoint-specific access limitations, not evidence that
the Conference service has invalid credentials.

No new live stream was used as a substitute for historical correlation.
No build logs were treated as request runtime evidence.

### Causal conclusion

The client evidence narrows the investigation to two precise request windows,
but does not distinguish session verification, identity/role lookup, owned
booking reads, event reads, canonical programme resolution, token reads or
timing exceptions. The endpoint catches unexpected failures as 503 without
logging the cause; several helpers discard the original error before it reaches
that catch. Therefore neither the exact stage nor the underlying exception can
currently be named responsibly.

### Additional owner-supplied live-log screenshot

A subsequent screenshot shows six `/api/mobile/conference` log entries, displayed
at `15:46:56.97–15:46:57.31` on December 5. The image does not show the viewer's
timezone, deployment, status or request identifiers, so these rows cannot be
independently matched to the two earlier request IDs.

The entries show, in execution order:

1. A bearer session lookup.
2. A found session with `userType: tenant_user`.
3. The member resolver being called.
4. The tenant-user resolver being called.
5. Normal tenant-user session handling.
6. Successful unified-identity verification.

Personal identifiers visible in the supplied image are intentionally not
transcribed here.

These are application log messages, not evidence of six separate HTTP calls.
They are consistent with a request traversing the normal authenticated
tenant-user path. Without request grouping/IDs, adjacent rows alone do not
prove they all belong to one invocation.

Source tracing shows that the successful unified-identity branch returns its
validated tenant-user object immediately after constructing it. For that path,
Conference then checks session/identity tenancy and a usable email, and proceeds
to owned booking reads. The member-role query is not run for a tenant-user
identity. Expected tenant/email denial conditions return 403, not 503.

Consequently the screenshot points toward the Conference data/assembly path
after identity verification, rather than an ordinary missing-token or invalid
session rejection. It still does **not** establish which read, completeness
guard, programme condition or timing exception failed. The current deployed
handler has no diagnostic message at the catch that sends the 503, explaining
why the visible burst can end at successful authentication.

### Workspace-only diagnostic preparation

The prepared change adds:

- A generated, non-identity `X-Conference-Request-Id` response header, matched to
  one server-only `[Conference] unavailable` log entry for each 503.
- Request-isolated stages for session, member, tenant-user and role resolution;
  simple/complex bookings and events; canonical programme, token and simple
  agenda reads; and outer home/agenda/preparation processing.
- Safe SQLSTATE/PostgREST codes and known projected missing-column names for
  failed Conference reads, even when a shared loader discards the original
  provider error. Known transport codes are also allowlisted. Different failed
  schema attempts retain bounded prior codes/column names instead of hiding the
  first failure behind a fallback failure. Successful compatibility retries clear their failed-read
  marker, so tolerated schema differences are not reported as unresolved errors.
- Allowlisted failure reasons, exception classes and static source locations.
  Raw provider messages/details/hints, full stacks, query filters, credentials,
  identity values and ticket/QR data are not logged by these new diagnostics.

Public JSON envelopes, tenant and attendee-email predicates, role checks,
completeness/entitlement guards, QR eligibility and private/no-store plus
`Cookie, Authorization, Host` variation remain unchanged. Diagnostic failures
cannot replace the normal 503 response. Existing session logging is unchanged;
the owner should still redact its messages when sharing a capture.

This is observability preparation, **not an availability repair**. It must not
be described as identifying the deployed exception. In particular, the
`duration_minutes` missing-column regression is an intentionally injected
example, not evidence that the deployed database lacks that column.

Local verification:

| Check | Result |
| --- | --- |
| `node scripts/run-regression-suite.mjs delegate-conference` | 57 passed |
| `node scripts/run-isolated-tests.mjs node --test api/_lib/sessionAvailability.test.mjs api/_lib/sessionLookup.continuity.test.mjs` | 9 passed |

Coverage includes private success/error headers, owner/tenant and role denial,
failures remaining 503, concurrent diagnostic isolation, compatibility-retry
cleanup, a post-authentication required-column failure, sanitized provider
messages, and the actual Supabase query builder with a controlled in-memory
HTTP response. No customer database or real session was used by these tests.

The local application workflow restarted successfully. A real unauthenticated
workspace GET returned 401 with the unchanged authentication envelope,
`private, no-store, must-revalidate`, `Vary: Cookie, Authorization, Host` and a
generated correlation header. Browser capture confirmed the same guest error
envelope. This is a local smoke check, not authenticated Vercel verification;
no signed-in UI was verified.

## Required next evidence

1. In the Vercel project's Logs view, select **Preview** and the deployment above.
   Search `2026-12-05 14:39:54–14:40:31 UTC` for
   `/api/mobile/conference`, using the supplied request identifiers to match
   the two requests. Export or share the redacted request details and associated
   function messages, including any exception/stack or database error code.
   Preserve safe correlation identifiers, timestamps, deployment ID, status and
   stage/error information. Remove bearer tokens, cookies, session identifiers,
   attendee/account identifiers, emails and QR payloads.
2. Capture the 503 body and cache headers if available. There is no need to repeat
   the same reproduction merely to provide timestamps already recorded above.
3. If the matching event contains only the generic error, the prepared
   diagnostics need merge/review and a **Preview-only** release through the
   normal project process. Re-resolve `dev.iconn.app` and confirm it serves that
   change before retrying. Then collect the generated
   `X-Conference-Request-Id` and matching `[Conference] unavailable` entry for an
   existing authorized mobile session. No native change is needed to emit the
   server log. Do not copy sensitive existing session messages unredacted.
4. Only then implement the demonstrated repair, run the delegate-conference and
   relevant bearer/session/scope regression coverage, and verify real owned
   registrations through an authorized development GET.

## Changes and migration status

- Application code: workspace-only, privacy-limited diagnostics prepared; no
  evidence-supported availability repair selected.
- Deployment configuration and environment values: unchanged.
- New application regression checks: passed locally as detailed above.
- Authenticated failures: supplied by the owner for two existing-session mobile
  requests; server-side correlation and successful verification remain blocked,
  not passed.
- Migrations required: undetermined until the cause is known.
- Migrations prepared: none.
- Migrations applied: none.
- Customer-record, event, role and registration changes: none.
- QR preparation, emails, payments, printing and arbitrary session issuance:
  none.
- Preview or production releases: none.
- Pre-existing unrelated working-tree changes: left untouched.
