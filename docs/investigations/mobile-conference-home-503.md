# Development Conference home 503 investigation

## Report and scope

The owner reported that BNMS Conference returned HTTP 503 while GFI Conference
loaded a filtered-empty result:

- Request: `GET https://dev.iconn.app/api/mobile/conference?action=home`
- Started: `2026-12-05T15:26:55.760Z`
- Response: `2026-12-05T15:26:56.930Z`
- Vercel request ID: `arn1::iad1::m5zqr-1796484415766-68a9c27933d4`

Investigation and code changes were limited to development. No deployment,
database migration, attendance change, token preparation, printing, email or
other provider mutation was performed. Development can share the live DEST
database; the database checks below were catalog reads or GET projections
limited to zero rows with an all-zero tenant filter.

## Evidence boundaries

**The owner supplied a matching server entry confirming the programme failure
described below; the tenant and Vercel-to-application request-ID correlation
are not independently verified.** The read-only log investigation attempted historical Vercel runtime
and request events for the exact request ID and the 15:26:50–15:27:05 UTC window,
restricted to the owning project, Preview, `dev.iconn.app` and the Conference
endpoint. Vercel returned HTTP 403 `forbidden`. The connected Better Stack
source was unrelated. No production logs or unbounded live streams were
substituted. The connection cannot be reauthorized through the available
reconnect flow.

Matching project access is not equivalent to permission to read historical
Observability events. The owner subsequently supplied the matching Conference
entry. It confirms the failure stage and final database exception, but has no
tenant field or Vercel request ID. No session credentials were requested again,
extracted from the database or used to impersonate the caller.

### Owner-supplied matching server entry

```text
Application requestId: c3ecfe24-d6ef-4185-81f1-f238cbf93522
Stage: complex-programme
Outer error: CONFERENCE_UNAVAILABLE
Reason: programme-failed
Origin: conferenceAccess.js:7:24
Database error: 42703
Read table: complex_event_session
Missing column: event_id
Prior failures: [Array] (not expanded in supplied entry)
```

This is the same stage, wrapper, SQLSTATE, table and final missing column as
the reproduced schema-fallback failure. The earlier `duration_minutes` failure
was independently reproduced against DEST and follows from the inspected
released code; it is not visible in the entry's abbreviated `priorFailures`.
The application request ID above is distinct from the supplied `x-vercel-id`;
the owner identified this as the matching server entry. The BNMS attribution
remains the owner's reported reproduction, not an independent tenant lookup.

## Development source

The authorized Vercel alias lookup resolved `dev.iconn.app` to:

```text
Deployment: dpl_69KrDmsvj3XkaUFbkgpWyRCkbfXf
State: READY
Branch: mobapp
Commit: 1572b1e25b1d1129c57e6aed8c7f8a8305a1e1aa
URL: https://vite-migrate-replit-6-7b6z2hnk3-isaasi.vercel.app
```

This identifies the observed development deployment, not a historical
request-log match. Its source was inspected with `git show`; the worktree
was not switched or replaced for that inspection. The Conference endpoint
was initially absent from this task's older checkout, but its shared session
loader was present and matched the development commit before the fix.
The owner-requested merge subsequently reconciled this checkout with the main
project, including the existing Conference runtime and fixtures.

## Independently reproduced defect

`conferenceViewer` validates the session, identity, tenant equality and
My Tickets access. `conferenceHome` then reads bookings scoped to the verified
tenant and attendee email. It loads each booking's tenant-scoped event and
resolves active complex-event programmes through `resolveBookingSessions`
with `programme: true`.

That strict path called `loadSessionsForEvents`, which appended
`duration_minutes` to the normal session projection. DEST has authored
`start_time` and `end_time`, but no `duration_minutes`. Its schema fallback
then switched from `complex_event_id` to the alternative `event_id` schema,
which DEST also does not have.

Zero-row PostgREST checks against pinned DEST reproduced:

| Projection | HTTP | Result |
|------------|------|--------|
| Released strict live columns plus `duration_minutes` | 400 | SQLSTATE `42703`, missing `duration_minutes` |
| Released alternative retry, including `event_id` | 400 | SQLSTATE `42703`, missing `event_id` |
| Correct live projection using `complex_event_id` and `end_time` | 200 | Successful empty result, no attendee data read |

For a request reaching this path, the exception propagates from
`loadSessionsForEvents` through `resolveBookingSessions`; `loadComplex`
wraps it as `CONFERENCE_UNAVAILABLE` / `programme-failed`, and the endpoint
returns the generic 503.
The owner-supplied server entry confirms this final programme failure.
A filtered-empty set skips programme loading, explaining how populated versus
empty registrations can differ without an organisation-name branch. This is
consistent with the reported BNMS/GFI contrast, but does not establish either
caller's actual registration set.

## Workspace correction

`api/_lib/complexTicketScope.js` now uses the supported session projection
in strict mode as well as ordinary mode. Strict mode still controls stable
ordering and complete pagination; it no longer invents a duration column.
Authored `end_time` remains available. The existing alternate-schema retry
is preserved.

The change does not alter authentication, tenant/attendee predicates,
track-and-day ticket entitlements, role checks, row completeness checks or
error handling. Missing required columns and provider errors still fail
closed. No new database column or migration is needed.

## Verification

```sh
node scripts/run-isolated-tests.mjs node --test \
  api/_lib/complexTicketScope.schema.test.mjs \
  api/_lib/complexTicketDays.regression.test.mjs \
  api/_lib/checkinAnalytics.test.mjs
```

All 15 tests passed, with no skips. The five new real-Supabase-builder
transport fixtures cover:

- Live-schema strict reads without `duration_minutes`.
- A populated owned programme versus an empty programme that makes no reads.
- Complete pagination beyond 500 sessions, preserving tenant/event filters.
- The existing alternative event-key schema.
- Required-column and provider failures remaining explicit.

The other tests cover existing track/day restrictions, check-in entitlement,
reminders, listings, analytics dispatch/authorization and cookie/bearer parsing.
All test transports were isolated from external services.

The local application restarted and served port 5000. Its unauthenticated
preview displayed the already-observed `Public API Error (404): Tenant not
found`; that preview is not a signed-in Conference verification and was not
used to infer the organisation or reproduce this incident.

For the owner-requested merge, the newer development diagnostic regression in
`api/_lib/conference.test.mjs` named
“post-authentication projection failures retain the stage and safe SQL code
without disclosing provider messages” was brought into this older checkout
and updated to simulate a missing required `start_time` column instead of
`duration_minutes`, including the expected `priorFailures` entry and
response-redaction assertion. Its intended fail-closed assertion remains
valid; the old fixture's duration-based failure is precisely what this
correction removes. The test entry point now resolves relative to its own
file rather than the shell's working directory.

All **36 tests passed**, with no skips, in the final merge verification:
the 21 development Conference tests plus the 15 tests above. Since the newer
Conference runtime and fixtures are absent from this older task checkout,
those unchanged files were extracted from development source commit
`1572b1e25b1d1129c57e6aed8c7f8a8305a1e1aa` into a disposable directory.
That snapshot used this checkout's corrected shared loader and updated
Conference test. The isolated runner was launched from the workspace so its
existing narrowly allowed esbuild service remained usable; the isolation
boundary was not modified or disabled. No runtime feature files were imported
into the tracked task changes merely to run this verification.

After resolving the owner-requested merge against the main project, the same
four test files ran directly against the combined checkout (no extracted
snapshot required): **37 passed, no failures or skips**. The additional test
was the main project's newer same-attendee/two-ticket admission regression,
which was preserved. The guide and log-access notes were reconciled without
discarding the main project's later production-verification evidence or
weakening outstanding authorization/polling gates.

## Remaining checks

1. If independent tenant confirmation is required, obtain authorized
   server-side correlation between the Vercel request, application request and
   verified tenant. The supplied matching entry has confirmed the failure
   stage and final exception but does not contain that tenant/correlation data.
2. Merge the narrow loader change and included diagnostic-fixture adjustment
   into the development branch through the normal process. The owner explicitly
   requested this merge before performing the deployment themselves; no
   deployment is authorized by this handoff.
3. Verify the same authorised BNMS Conference GET and the GFI filtered-empty
   case on the corrected development build, without preparing tickets or
   changing attendance.

No signed-in development response or UI was verified by this investigation.
The original analytics task's authenticated verification and polling approval
remain separate and incomplete. The owner's immediate merge request defers
those checks; merging the Conference correction is not evidence that broad
ten-second analytics polling is approved.
