# Single-ticket conference QR and scanning context

**Author:** Replit Agent
**Last Updated:** December 2026
**Module:** Event admission, delegate Conference and badge printing

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Identity and attendance](#identity-and-attendance)
4. [Configuration and compatibility](#configuration-and-compatibility)
5. [Code paths and entry points](#code-paths-and-entry-points)
6. [Safeguards and error handling](#safeguards-and-error-handling)
7. [Frontend UI](#frontend-ui)
8. [Database tables](#database-tables)
9. [Data flows](#data-flows)
10. [Rollout and verification](#rollout-and-verification)
11. [Troubleshooting](#troubleshooting)

## Overview

A complex-event attendee ticket has one opaque QR identity. A staff-selected
scan context determines whether a scan records general conference arrival or
attendance at one session. The delegate uses the same code on ticket cards,
agenda cards and their badge; selecting another session never changes the code.

Arrival and session attendance are independent. A successful session mark
establishes arrival if absent, atomically with that session mark. Arrival
does not mark any sessions. Undo affects only its selected context. Previously
issued session codes and historical attendance are retained.

**Installation status:** owner-approved and installed on verified DEST
(`lvmzliemqnieeoruhkik`, `iconn-multi-tenant`) on 6 December 2026, after a
successful rollback-only rehearsal. Managed version `20261206101028`,
name `complex_booking_qr`. SOURCE was not changed. Matching application
deployment, signed-in hosted verification and native rollout remain separate
and were not performed by this installation. **Do not replay this migration.**

Reviewed migration SHA-256:
`da4f1b83ecad77c0187ee5636b732d0d5a80029ac43f3e30ad9a45e6014aa468`.

The DEST preflight corrected two fixture assumptions before installation:
pgcrypto is in `extensions`, and booking `ticket_class_id` is text while class
`id` is UUID. The migration explicitly qualifies the generator and validates
then casts the parameter, without changing stored column types. The disposable
test now models both conditions and the hosted default grants; malformed
legacy class references are denied without writing attendance.

Installation and post-commit checks verified:

- Empty private booking-identity table with RLS and four valid indexes.
- Enabled immutable identity guard; three service-only SECURITY DEFINER RPCs
  with pinned search paths; the guard cannot be called by application roles.
- Actual `service_role` readiness true, SELECT allowed and every direct table
  mutation privilege denied. Browser roles have neither table nor RPC access.
- Transactional before/after hashes preserved all 77 bookings, all 603 legacy
  session-code/attendance rows, and existing parent trigger definitions.
- No attendee, arrival, session attendance, print job or provider action was
  created. Random QR identities remain lazily prepared by the normal app flow.

The provider advisor reports the intentional RLS-with-no-client-policy
informational notice for the new service-only table. Broader existing database
security findings on unrelated objects were not remediated by this migration;
this is not a full security clearance. For example, the existing
`system_settings` RLS warning is covered by the provider's
[RLS remediation guidance](https://supabase.com/docs/guides/database/database-linter?lint=0007_policy_exists_rls_disabled).

## Architecture

| File | Purpose |
|---|---|
| `api/_lib/bookingQr.js` | Readiness, booking identity, explicit context validation and RPC adapter |
| `api/_lib/checkinScan.js` | Staff scan options, context dashboard and attendance dispatch |
| `api/_lib/checkinService.js` | Recognises new booking codes and existing session/simple codes |
| `api/admin/event-checkin/index.js` | Existing authentication, permission gate, printing and endpoint |
| `api/_lib/conferenceService.js` | Own booking tickets and compatible session ticket projection |
| `api/_lib/badgeFieldResolver.js` | Reads booking QR for complex badges on supporting databases |
| `api/_lib/eventConfirmationEmail.js` | One complex ticket QR in new confirmation output |
| `api/_lib/campaignService.js` | Resolves complex recipient QR to booking identity |
| `api/_lib/checkinPrint.js` | Ensures booking identity on explicit badge preview/print POST |
| `client/src/pages/EventCheckInDashboard.jsx` | Arrival/session dashboard, quiet refresh and mark/undo |
| `client/src/pages/EventCheckIn.jsx` | Context-aware token resolution and scan confirmation |
| `supabase/migrations/202712220001_complex_booking_qr.sql` | Private identity/arrival table and service-only RPCs |
| `mobile/SINGLE-TICKET-QR.md` | Separate native project's integration contract |

### Design principles

1. QR identifies a ticket, not an attendance context, so one badge works throughout a conference.
2. Context is explicit and server-validated, so a stale client cannot silently mark another session.
3. Session and arrival writes share one transaction, so failed admission never creates a partial arrival.
4. Existing tokens and attendance remain intact, so rollout does not invalidate printed badges.
5. A literal capability gates the new protocol, so an older server never ignores new write parameters.

## Identity and attendance

### Preparing a booking identity

`complex_booking_qr_prepare(tenant, booking)` locks the current confirmed
booking, checks its tenant/event and offline/QR configuration, and inserts a
48-character random hexadecimal token only if no identity exists. Subsequent
preparation returns the persisted token. The unique booking key and locked
booking serialize concurrent preparation and admission.

GET Conference reads never prepare tokens. POST `prepare-ticket` prepares the
booking identity and retains existing session preparation for older native
clients that still use the original `tickets` array.

### Marking attendance

```text
Verify staff authorization and explicit context
  → Resolve token in the caller's tenant and selected event
  → Lock current confirmed booking
  → Verify offline event and, for session mode, offline session
  → Check CURRENT ticket tracks AND valid days
  → Session mode: mark session if absent, then establish arrival if absent
  → Arrival mode: mark arrival if absent, do not touch sessions
  → Commit, reread selected context, then optionally attempt arrival printing
```

The atomic write guard implements the same track/day predicate as
`shared/complexTicketSessionScope.js`; a disposable PostgreSQL parity matrix
tests restricted/all tracks, common sessions, junction-linked sessions,
day restrictions and empty selections. Session and ticket row locks plus a
SHARE lock on the track-junction table protect admission against concurrent
configuration changes. This briefly blocks junction edits, not other scans.

A repeated mark preserves the first timestamp and actor and returns
`alreadyCheckedIn:true` for that context. If arrival was independently undone,
a subsequent valid session scan can establish arrival again.

### Undo

Undo requires a nonblank reason and writes reversal time/actor/reason. Session
undo does not undo arrival; arrival undo does not erase session attendance.
An existing attended session remains visible in the dashboard if its ticket
is subsequently narrowed, but a new mark still checks current entitlement.
Undo can correct that historical session despite narrowed track/day settings.
Cancelled tickets are not eligible for new scans or identity preparation.
Ownership changes take effect immediately in delegate reads; scanning resolves
the booking's current attendee. This extension does not invent a separate QR
rotation policy for in-place attendee transfers.

## Configuration and compatibility

| Value | Location | Default / behaviour |
|---|---|---|
| `bookingQrV1` | Staff scan-options and Conference responses | Literal true only after database readiness |
| `scanMode` | Staff GET/POST | Explicit `arrival` or `session`; new booking mutations require it |
| `sessionId` | Staff GET/POST | Required for session mode, absent for arrival |
| `qr_on_confirmation` | Existing event setting | False hides/prevents preparation; existing printed tokens remain admissible |
| `is_online` | Event/session | Online event cannot be marked; online session cannot be selected |
| `all_tracks`, `linked_track_ids`, `all_days`, `valid_days` | Current ticket class | Existing entitlement policy; general arrival is not a session entitlement assertion |

Simple events keep their existing booking tokens and arrival behaviour.
The migration is not necessary to preserve the old flow: absent readiness RPC
returns `bookingQrV1:false`. Other database errors fail explicitly rather than
pretending this is an older backend.

A legacy session token without explicit context still targets its original
session. On the new backend its successful session mark also establishes
arrival. With explicit arrival context it can identify its booking. With an
explicit different session it is rejected; it never changes session identity.
Historical session rows are not backfilled into arrivals because we do not
invent historical arrival times or actors.

## Code paths and entry points

### Delegate Conference

All responses remain wrapped in `{data:...}`.

- GET `/api/mobile/conference?action=agenda&eventType=...&eventId=...` adds
  `bookingQrV1` and `bookingTickets`. Each booking ticket has `sessionId:null`.
- GET `action=home` uses booking-level `todayTickets` on a supporting backend.
- POST `{action:"prepare-ticket",eventType,bookingId}` returns `bookingTickets`
  as well as the original `tickets`. It does not record attendance.
- `qr.payload` is the raw scanner token. `not_prepared` needs explicit POST;
  `not_available` must not cause a preparation loop.
- Keep the original complex session `tickets` for older native code. New
  clients use `bookingTickets`, not arbitrary first entries of `tickets`.

All existing own-attendee identity, tenant and My Tickets permission checks
remain. There is no staff-access requirement on delegate Conference.

### Staff endpoint

Existing `/api/admin/event-checkin` authorization and desk permissions remain.

- GET `action=scan-options&eventType&eventId`: capability, event and offline sessions.
- GET `token&eventType&eventId&scanMode[&sessionId]`: resolve selected attendance.
- GET `eventType&eventId&scanMode[&sessionId]`: corresponding attendance list/counts.
- POST `{action:"mark"|"undo",token,eventType,eventId,scanMode,sessionId?,reason?}`:
  mutate only the selected context. Undo requires `reason`.

Resolved data adds `bookingId`, `qrIdentity` and
`scanContext:{eventType,eventId,mode,sessionId}`. Existing attendee/event fields
remain. `checkedInAt`, `checkedInBy` and `alreadyCheckedIn` describe that context.
Arrival rows/counts are unique bookings. Session rows/counts describe the selected
session, not conference arrivals. Search does not change unfiltered totals.

Existing analytics intentionally retains its established complex-event
`session_checkins` policy. Native arrival totals must use the explicit arrival
dashboard counts rather than relabelling session scan statistics.

### Badge and email output

On supporting databases, badge field resolution reads the booking identity,
never the first session token. Preview remains read-only; missing identities
retain an explicit preview-placeholder note. Explicit staff print-preview/print
POST ensures a booking identity before building the badge. Arrival auto-print
runs after the attendance commit; session marks never trigger automatic printing.
Print errors cannot roll back attendance, and normal first-print idempotency
and explicit reprint paths remain unchanged.

New complex confirmation/campaign QR output uses the booking token. Already
sent email links, retained badge PDFs and queued print snapshots are not
rewritten; legacy token resolution preserves their meaning.

## Safeguards and error handling

- The table uses RLS; PUBLIC/anon/authenticated have no access. Service role
  has SELECT only; mutations use narrowly granted SECURITY DEFINER RPCs.
- Functions pin `search_path`; identities cannot be reparented or rotated.
- Tenant, event, booking status and session are checked again in the transaction.
- Explicit new context rejects unknown modes, wrong event/type and absent session.
- `sessionId` alone remains the legacy dashboard filter, not a new-protocol opt-in.
- Current track/day scope is checked even on repeat marks.
- The API returns 400 for bad context/reason, 404 for unknown or mismatched
  event/ticket, 409 for entitlement or legacy-session mismatch, 503 for unavailable
  storage. No failed session scan falls back to arrival.
- Reads are bounded complete pages, and failures never become an empty attendee list.
- Tokens must not enter logs, analytics, shared storage or cross-user caches.

## Frontend UI

The existing event-list view remains separate from the selected event dashboard.
New-mode controls select General arrival or a specific session, visibly retained
between scans. A new event resets context. Session mode cannot mutate before
selection and successful resolution. Failed capability discovery presents retry
rather than silently choosing the legacy write path.

The dashboard quietly polls in the foreground to refresh private arrival
records without remounting attendee inputs or clearing search/focus. Existing
session realtime remains; the new private table is not exposed to public
Supabase subscriptions.

| Mutation | Endpoint | Result |
|---|---|---|
| Mark | POST `/api/admin/event-checkin` | Context attendance, optional arrival print outcome |
| Undo | Same, `action:"undo"` | Selected context reversed with reason |
| Print preview / print | Existing print actions | Published badge snapshot and normal print job |

## Database tables

### `complex_event_booking_checkin`

| Column | Type | Purpose |
|---|---|---|
| `id` | uuid | Stable pagination identity |
| `booking_id` | uuid, unique FK | Exactly one identity per attendee booking |
| `tenant_id`, `complex_event_id` | uuid | Immutable tenant/event scope |
| `token` | text, unique | Immutable random 48-character raw token |
| `checked_in_at`, `checked_in_by` | timestamptz, text | General arrival's current snapshot |
| `check_in_reversed_at/by`, `check_in_reversal_reason` | timestamptz/text | Latest arrival reversal evidence |
| `created_at` | timestamptz | Identity creation, not inferred historical arrival |

`complex_event_session_checkin` remains the session attendance authority and
retains its existing tokens. `booking` remains simple-event attendance authority.
Event, session, ticket-class and session-track tables are read for current scope.

## Data flows

```text
Delegate opens ticket → GET own agenda → bookingTickets
  → not_prepared → POST prepare-ticket → persisted booking QR → same badge/code

Staff chooses Arrival → scans ticket → atomic arrival mark → optional first print

Staff chooses Session → scans same ticket → validate tracks AND day
  → atomic session mark + establish arrival → no automatic reprint
```

## Rollout and verification

1. Completed: owner approval for the new migration on verified DEST.
2. Completed: rollback-only rehearsal and guarded installation, prerequisite/
   grant verification and customer-row preservation. Do not replay this
   migration or historical chains.
3. Deploy the matching backend/web release through the normal reviewed workflow.
4. Verify signed-in capability, own-ticket preparation, context scans, print
   preview and undo in the hosted environment with an approved test attendee.
5. Native enables this contract only on literal capability true; validate on
   both an arrival-only tenant and a multi-track/day event before publishing.

Local checks:

```sh
node scripts/run-regression-suite.mjs single-ticket-qr
node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/202712220001_complex_booking_qr.test.mjs
node scripts/run-isolated-tests.mjs node --test api/_lib/bookingQr.test.mjs api/_lib/bookingQrOutput.test.mjs api/_lib/conference.test.mjs api/_lib/badgeTemplatesApi.test.mjs
node --test tests/event-checkin-context.browser.test.mjs
```

Browser tests use intercepted fixtures, not customer data. They require the
existing browser harness and must not be represented as hosted verification.
The Node isolation guard intentionally disallows browser child processes.

## Troubleshooting

### Capability is false

The database readiness RPC is absent, or this is an older backend. Do not send
new context mutations. Confirm the reviewed migration and matching deployment.

### Session scan is rejected

Confirm selected event/session and current ticket track/day settings. A legacy
session code cannot be reused for a different session. Obtain the booking QR;
never force the write or silently retry as arrival.

### Badge preview shows a QR placeholder

No booking identity has been prepared. Use own-ticket preparation or the
explicit authorised print-preview POST. Generic template preview never issues
admission identities.

### Arrival count differs from complex scan leaderboard

This is expected: arrival counts distinct attendee bookings; existing complex
analytics counts session check-ins. Historical session attendance is preserved
without inventing historical general-arrival evidence.
