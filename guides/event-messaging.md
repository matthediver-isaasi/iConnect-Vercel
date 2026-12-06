# Event Support Messaging

**Author:** Replit Agent  
**Last Updated:** December 2026  
**Module:** Events / mobile Conference and Check-In Desk

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Identity and event eligibility](#identity-and-event-eligibility)
4. [Sending, reads and pagination](#sending-reads-and-pagination)
5. [Configuration and rollout](#configuration-and-rollout)
6. [Code paths and entry points](#code-paths-and-entry-points)
7. [Safeguards and error handling](#safeguards-and-error-handling)
8. [Frontend UI](#frontend-ui)
9. [Database tables](#database-tables)
10. [Data flow diagrams](#data-flow-diagrams)
11. [External integrations](#external-integrations)
12. [Configuration reference](#configuration-reference)
13. [Troubleshooting and verification](#troubleshooting-and-verification)

---

## Overview

Delegates can ask event staff for help in one private conversation per tenant,
parent event type, parent event and member. Multiple tickets or complex-event
sessions do not create additional threads. Opening Help does not create an empty
thread: the first successfully persisted message creates it.

The web staff inbox is **`/EventsMessaging`**, with the same Today / Show All /
Show Past / search event-picker UX as Check-In Dashboard, followed by a separate
chat view. Any currently verified tenant team user, or member with authorised
Check-In Desk access, can reply. Each reply records that person's server-verified
name. **Unanswered** means the latest message was from the delegate; **unread**
is a separate per-staff-person read position.

The separate native project owns the Check-In Desk messaging card and agenda
Help dialogue. Its exact HTTP DTOs and realtime contract are in
**`mobile/EVENT-MESSAGING.md`**. There are no push/email notifications,
attachments, assignments, message editing or manual message deletion in this
version.

---

## Architecture

### Key files

| File | Purpose |
|---|---|
| `api/event-messaging/index.js` | Serverless entry point |
| `api/_lib/eventMessagingApi.js` | Authenticated GET/POST action dispatch and token issuance |
| `api/_lib/eventMessagingAuth.js` | Fresh staff/delegate identity and event eligibility |
| `api/_lib/eventMessagingStore.js` | Service RPC adapter, errors, scoped opaque cursors, complete event list |
| `api/_lib/conferenceAccess.js`, `api/_lib/conferenceService.js` | Existing My Tickets gate and strict own-attendee booking reads |
| `api/_lib/mobileAccess.js` | Existing registered Check-In Desk permission for non-team staff |
| `api/_lib/tenantContext.js`, `api/_lib/session.js` | Existing cookie/bearer session and validated tenant/team/member context |
| `api/_lib/printHubProtocol.js` | Existing server-side HS256 signer and public realtime connection configuration |
| `supabase/migrations/202712210001_event_messaging.sql` | New private tables, service RPCs, immutable identities, cleanup and realtime RLS |
| `client/src/pages/EventsMessaging.jsx` | Staff event selection, inbox state, drafts, retries and read-through orchestration |
| `client/src/components/event-messaging/ThreadList.jsx` | Member search, unread/needs-reply states and thread pagination |
| `client/src/components/event-messaging/ConversationPane.jsx` | Scrollable transcript, older history, composer and latest-message navigation |
| `client/src/components/event-messaging/MessageBubble.jsx` | Plain-text messages and named responders |
| `client/src/hooks/useEventMessagingRealtime.js` | Dedicated socket, renewal, foreground reconciliation and polling fallback |
| `client/src/lib/eventMessaging.js` | Same-origin staff HTTP adapter |
| `client/src/components/events/EventCheckInEventPicker.jsx` | Shared event-picker UX; simple/complex IDs are disambiguated by type |
| `client/src/pages/index.jsx`, `Layout.jsx`, `pageRegistry.js` | Route, page classification and capability-controlled default navigation |
| `client/src/lib/roleAccessMap.ts`, `shared/registeredRoutes.js` | Legacy route aliases and registered path |
| `mobile/EVENT-MESSAGING.md` | Complete native integration handoff |
| `api/_lib/eventMessaging.test.mjs` | Isolated API and real Conference-ownership helper tests |
| `supabase/migrations/202712210001_event_messaging.test.mjs` | Disposable PostgreSQL concurrency, grants, RLS and lifecycle tests |
| `scripts/event-messaging.browser.test.mjs` | Actual UI with fully synthetic HTTP/socket peers |
| `scripts/regression-suites.json`, `scripts/run-regression-suite.mjs` | Standalone backend/database regression entry |

### Design principles

1. Authenticate every content request, because a socket subscription is not content authority.
2. Use a per-member event thread, because ticket purchasers and session identities are not necessarily attendees.
3. Serialize writes on the thread row, so sequences, counters and idempotency stay consistent under concurrent staff replies.
4. Advance read positions monotonically, so a delayed acknowledgement cannot hide a newer message.
5. Publish identifiers only, because normal Supabase authenticated clients must never read private message tables.
6. Preserve inputs and selected conversation during refreshes, because live data must not interrupt staff work.

---

## Identity and event eligibility

All successful content requests require a valid cookie or mobile bearer session,
an authenticated tenant context and a matching session tenant. Neither query
strings nor POST bodies can nominate the tenant, member, sender role or name.

**Staff view:** a fresh tenant-user identity matching the validated context is
accepted without requiring a particular team member to be assigned to a thread.
Non-team users must pass the existing registered `mobileCheckInDesk` permission,
including its role/member exclusions and active identity checks. This does not
grant ordinary delegates administrative access. The new web page uses these
server capabilities; it does not silently borrow or broaden admission rights
on other pages.

**Dual staff/delegate sessions:** mobile admin login intentionally issues a team
session without `memberId`. Messaging resolves the current verified staff
identity through an active, tenant-scoped `tenant_membership.member_id` link.
One distinct linked member is required; ambiguous, absent or revoked links do
not confer delegate access. Reads fail explicitly on provider errors. The
member must retain login/lifecycle, portal/organisation and My Tickets access.
No session, permission or customer record is rewritten, and staff access remains
independent when only the member's access is revoked.

**Delegate view:** a current member profile must belong to the session tenant,
have existing Conference/My Tickets access, and have at least one confirmed
registration whose **attendee email** belongs to the viewer. Being the purchaser
or `booking.member_id` alone is insufficient. Existing literal-email matching
and session access rules remain authoritative. Event Help does not require
choosing a complex-event session.

The actual event must match the tenant and type. Simple wrappers for complex
events are not eligible as separate parent events. Messaging's staff picker
includes online and non-QR events too; otherwise a valid agenda Help conversation
could be inaccessible to staff.

---

## Sending, reads and pagination

### Atomic send

```text
Validate text, UUID and current authorisation
  → Delegate: insert-or-find the unique event/member thread
  → Lock the thread row
  → Existing (thread, sender, clientMessageId)?
      → Same text/role: return original message, replayed=true
      → Different content: PT409
  → Enforce maximum 30 new messages / actor / thread / minute
  → Allocate last_sequence + 1 and persist message/name snapshot
  → Update thread's last sender/time/sequence
  → Advance sending actor's own read marker
  → Insert identifiers-only signal
  → Commit all changes together
```

Retries must retain the original UUID and text until the outcome is known.
Idempotent replay is evaluated **before** rate limiting. Concurrent first sends
share one unique thread; concurrent staff replies receive different ordered
sequences. The HTTP/UI limit is 4,000 trimmed JavaScript string units, with a
matching maximum SQL character-length defence. Text is rendered literally,
never as HTML.

### Unanswered versus unread

```text
needsReply = last_sender_role == "delegate"
unread(actor) = last_sequence > saved_read_sequence(actor)
readThrough = max(previous_read_sequence, supplied_through_sequence)
```

Reading does not answer a chat. Another staff member reading does not clear
your unread state. A staff reply clears `needsReply`; the next delegate message
sets it again. A supplied future read position is rejected. Opening Help or
performing a GET never marks messages read.

Only acknowledge messages actually received and visible in a foreground
conversation. The web interface does not acknowledge newly downloaded messages
while the reader is scrolled into older history.

### Pagination

- Threads: newest activity first, 50 rows, opaque cursor containing the exact
  timestamp and UUID tuple. Preserve timestamp microseconds.
- Transcript: newest 50 messages returned in ascending sequence; `nextCursor`
  retrieves the preceding page. Prepend and preserve scroll position.
- Reconnect/catch-up: `afterSequence` retrieves ascending batches; follow
  `nextAfterSequence` until null. Never combine this with a history cursor.
- Cursors are validated against action/event/type and, for messages, thread.
- Live reconciliation refreshes the loaded thread-list window, not just the
  first page, so previously loaded rows do not disappear after a refresh.

---

## Configuration and rollout

**Current status (2026-12-06):** the owner-approved migration was installed once
on verified DEST `lvmzliemqnieeoruhkik` (`iconn-multi-tenant`) as managed version
`20261206025138`, name `event_messaging`. The exact source SHA-256 is
`6cc56879059dc50558812e2dcae7027479a9b06806fed6cd0c90822266e4e863`.
Do not replay it or the historical migration directory.

A rollback-only rehearsal passed before installation. Post-commit verification
confirmed all four RLS tables, the four service-only RPC grants, five enabled
triggers, valid indexes, signal publication and no signal-role membership for
PostgREST's `authenticator`. Actual `service_role` readiness returned
`eventMessagingV1:true` and `realtimeV1:true`. Existing parent trigger definitions
were preserved. All four new tables remained empty; no customer-data imports,
backfills, messages or provider sends occurred.

Matching application deployment and authenticated two-client/socket checks
remain separate and were not performed by this installation.

### Uninstalled schema

`capabilities` reports literal `eventMessagingV1:false` only for a known missing
readiness RPC. Other actions return 503 `EVENT_MESSAGING_NOT_READY`.
Native entry points stay hidden; the web direct route explains unavailability.
Unexpected provider errors are 503, not a fabricated empty inbox.

### Installed schema, live transport unavailable

HTTP chat works. `realtime-token` returns 503 if the JWT/public connection
configuration or publication membership is missing. The client visibly shows
reconnecting and polls while foregrounded; it does not claim that polling is a
working realtime subscription.

### Installed schema and live transport configured

The server issues a scoped five-minute token. A dedicated nonpersistent client
subscribes to the returned ids-only table, renews before expiry, reconciles on
subscribe/reconnect/foreground, and performs a 30-second safety poll. With no
working subscription, the foreground poll is five seconds. Backgrounding,
unmounting or denied access stops that transport and its timers.

### Approved installation sequence

1. Obtain explicit approval for **only**
   `supabase/migrations/202712210001_event_messaging.sql`.
2. Verify the actual external DEST project and schema; never infer target identity
   from preview hostname or replay the historical migration directory.
3. Verify the reviewed file SHA-256:
   `6cc56879059dc50558812e2dcae7027479a9b06806fed6cd0c90822266e4e863`.
4. Rehearse transactionally on the approved target, roll back, verify existing
   data/definitions remain unchanged, then apply once through the approved
   migration mechanism. The file has its own `BEGIN`/`COMMIT`; the rehearsal
   mechanism must wrap/replace these deliberately, not accidentally commit.
5. Verify four new RLS tables, four service RPC grants, no anonymous/authenticated
   content access, immutable-child/parent cleanup triggers and publication entry.
   Do not grant `event_messaging_live` to PostgREST's `authenticator`.
6. Release matching backend/web source through normal reviewed deployment.
   Existing `SUPABASE_JWT_SECRET`, server Supabase URL and public anon key must
   describe the same approved database. No new third-party account is required.
7. Verify authenticated capabilities, two-person own-event messaging, actual
   hosted socket subscription/reconnection and role/registration revocation.
8. The native project can enable its controls via the literal capability.
   Native signing/build/TestFlight/Play publication remain separate.

**Rollback:** before committing installation, roll back the DDL transaction.
After messages exist, do not drop private tables or replay the migration.
Hide entry points or return not-ready at the application boundary while
preserving message history, and review a separate backout.

---

## Code paths and entry points

### Web staff

1. Layout checks `/api/event-messaging?action=capabilities`.
2. `/EventsMessaging` independently checks capability and staff authority.
3. Staff select a tenant event from `events`, then load `summary` and `threads`.
4. Select a thread and fetch `messages`; mark the visible received position via
   POST `read`.
5. Submit POST `send`; reconcile counts/list/messages without remounting inputs.

### Native staff and delegate

The endpoint is relative to the mobile project's existing API origin. Staff use
`view=staff`; delegates explicitly use `view=delegate` even if they also hold
staff privileges. The full actions/types and placement instructions are in the
handoff. An older backend returning 404 or missing the capability disables this
feature only, not Conference or Check-In Desk.

### Server entry

`createEventMessagingHandler` sets private/no-store headers, admits GET/POST,
validates JSON writes, resolves fresh identity/readiness and event eligibility,
then invokes only the relevant service RPC or issues a narrowly scoped token.
There is no cron, email worker or browser-created anonymous database write.

---

## Safeguards and error handling

### Tenant, member and parent fences

HTTP rejects mismatched tenants and unauthorised views before content access.
SQL applies tenant/event/type fences to every thread read/write, with an
additional member fence for delegate operations. Thread identity cannot be
reparented, and new threads lock/check the matching member and real parent event.

### Direct access and immutability

All four tables have RLS. Anonymous/authenticated/service roles have no direct
content-table grants; service can execute only the four intended public RPCs.
Helper functions have no public execution. Sent-message UPDATE/DELETE is
rejected, except legitimate parent cascades.

Deleting the event, member or tenant disposes of its private threads/messages.
Signal emission checks parent tenant existence so tenant cascades cannot be
blocked by an attempted final wake-up.

### Transport

The dedicated NOLOGIN `event_messaging_live` role can SELECT only signals scoped
by tenant, event ID, event type and staff/delegate scope. Delegate JWTs also carry
the own-member fence. The role cannot read message text or names and cannot be
assumed by PostgREST's authenticator. Tokens last five minutes; fresh HTTPS access
is still required for content, including after registration/role revocation.

**Residual bound:** an already-issued socket token can receive its authorised
ids-only wake-ups until expiry. It never independently grants HTTP content
access. This is not instant token revocation.

### Errors

| Status | Meaning / client action |
|---|---|
| 400 | Invalid scope/cursor/position/text; do not silently modify it |
| 401 | Sign-in required; stop chat transport |
| 403 | Current identity/access/registration denied; stop and hide private view |
| 404 | Missing/foreign event or thread; do not substitute another identity |
| 405 / 415 | Unsupported method or non-JSON write |
| 409 | UUID reused with different content; do not blindly create a new retry ID |
| 429 | Rate limited; preserve UUID/draft and wait |
| 503 | Uninstalled schema, unavailable verification or live transport; preserve state |

No request body, contact details, bearer token, session ID, provider exception or
message text is added to logs. Provider failures are not converted into zero
counts. No business conflict raises retryable SQLSTATE `40001`.

---

## Frontend UI

**`EventsMessaging.jsx`** separates event selection from a two-column
conversation list/transcript on desktop and list/detail views on smaller screens.
Read and needs-reply badges use text as well as colour. The message pane scrolls
independently within a viewport-sized inbox, with a latest-messages shortcut
when reading history. Responder names are displayed on each staff bubble.

Default navigation visibility comes from server capabilities; authored custom
menus can link to the registered page. The page is authenticated/admin-classified,
but its own server capability gate implements the first-version "any verified
team member" rule rather than redirecting on an unrelated admission exclusion.

Refreshes retain selected event/thread, search focus and text, per-thread drafts,
history and pending send UUIDs. Responses are fenced by selected scope/thread so
a slow old request cannot paint into a newly selected conversation. Within the
page, returning to the event picker or changing threads preserves uncertain
send intents. A failed acknowledgement is shown as **not confirmed**, not as
proof the server did not receive it.

| Mutation | Method / action | Purpose |
|---|---|---|
| Send message | POST `send` | Persist once or replay original result |
| Mark read | POST `read` | Advance only this actor's received/visible position |

There is no shared React Query message cache: page-owned state reconciles via
`summary`, loaded `threads` pages and `messages?afterSequence=...`. Draft state is
separate from server snapshots. Inputs and the page are not remounted on signals.

---

## Database tables

### `event_message_thread`

One immutable event/member identity and an efficiently indexed activity summary.

| Column | Type | Description |
|---|---|---|
| `id` | uuid | Thread identity |
| `tenant_id` | uuid | Owning tenant, cascade deletion |
| `event_type` | text | `simple` / `complex` |
| `event_id` | uuid | Actual polymorphic parent, trigger-validated |
| `member_id` | uuid | Delegate member, cascade deletion |
| `member_name` | text | Server-derived display snapshot, refreshed by delegate sends |
| `last_sequence` | integer | Ordered latest message position |
| `last_sender_role` | text | `delegate` / `staff`; source of needs-reply |
| `last_message_at` | timestamptz | Activity ordering, microseconds preserved |
| `created_at` | timestamptz | First persisted send |

### `event_message`

Immutable messages; unique sequence and per-actor client UUID per thread.

| Column | Type | Description |
|---|---|---|
| `id` | uuid | Persisted message ID |
| `thread_id` | uuid | Cascade-owned thread |
| `sequence` | integer | Thread order |
| `client_message_id` | uuid | Retry/idempotency key |
| `sender_key` | text | Stable member/team actor identity, never session SID |
| `sender_role` | text | Explicit posting view |
| `sender_name` | text | Server-verified send-time responder/delegate name |
| `body` | text | Trimmed plain text, maximum 4,000 SQL characters |
| `created_at` | timestamptz | Allocated inside the serialized send |

### `event_message_read`

| Column | Type | Description |
|---|---|---|
| `thread_id` | uuid | Thread; part of primary key |
| `actor_key` | text | Reader identity; other part of primary key |
| `last_sequence` | integer | Monotonic acknowledged position |

### `event_messaging_signal`

| Column | Type | Description |
|---|---|---|
| `id` | bigint identity | Wake-up identity |
| `tenant_id` | uuid | Tenant scope, cascade deletion |
| `event_type`, `event_id` | text, uuid | Parent event scope |
| `thread_id`, `member_id` | uuid | Own-thread visibility fence |
| `kind` | text | `message` / `read` / `removed` |
| `created_at` | timestamptz | Retention index |

Signals have no names, email addresses or message bodies. A small fraction of
emissions prunes signals older than one day; this is best-effort wake-up
retention, not message-history deletion or a precise daily cleanup schedule.

---

## Data flow diagrams

```text
Delegate agenda → Help
  → authenticated own-thread (no creation)
  → submit text + stable client UUID
    → own attendee eligibility rechecked
    → atomic service send
      → persisted message + private signal
        → staff socket wakes up
          → staff HTTPS list/count/catch-up
```

```text
Staff reply
  → verified actor + selected event/thread
    → service send records named responder
      → delegate's ids-only signal
        → own-member HTTPS catch-up
          → transcript update
            → explicit visible read-through
```

```text
Socket unavailable / disconnected
  → visible reconnecting state + foreground polling
    → renewed scoped token and resubscription
      → catch up from highest actually received sequence
        → deduplicate message IDs, preserve draft/selection
```

---

## External integrations

**Existing Supabase PostgreSQL / Realtime:** PostgreSQL persists messages through
service-only RPCs. Realtime sends ids-only signals with dedicated scoped JWTs.
No new integration, public message-table policy or service key in the browser
is needed. A reserved hosted `supabase_realtime_admin` grant may be skipped:
hosted Realtime's superuser can assume the dedicated role, but actual socket
subscription must be verified during rollout.

No Stripe, email, SMS, push or other provider operation is part of this feature.

---

## Configuration reference

| Setting | Location | Values | Default | Description |
|---|---|---|---|---|
| Readiness | SQL readiness RPC | Literal boolean | False for missing schema | Native/web availability gate |
| Live publication | `supabase_realtime` | Signal table only | Missing → polling | Do not publish private content tables |
| JWT signing config | Existing server environment | Approved secret + matching URL/public key | Unavailable → 503 token | Never expose the signing/service secret |
| Message limit | API / SQL / UI | 4,000 trimmed string units | Fixed | Plain-text content limit |
| Send rate | SQL | 30 new messages / actor / thread / minute | Fixed | Replay is not a new send |
| Page size | SQL | 50 | Fixed | Both history and thread lists |
| Token lifetime / renewal | API | 300s / 210s | Fixed | Fresh authorisation at renewal |
| Polling | Client hook | 5s degraded, 30s live | Foreground only | Reconnect correctness, not fake live status |
| Event discovery cap | API | 10,000 rows per event table | Explicit error if exceeded | Never silently truncate the picker |

---

## Troubleshooting and verification

### Problem: no messaging entry

**Symptom:** native controls/default web navigation are hidden.  
**Cause:** older backend, uninstalled schema, capability error or missing staff
authority.  
**Fix:** inspect authenticated capabilities, not an anonymous request. A false
flag is not permission to bypass access checks. Custom authored menus need their
own configured page link.

### Problem: a known purchaser cannot open Help

**Symptom:** 403 for that event.  
**Cause:** eligibility follows the actual attendee, not purchaser ownership, or
the attendee's registration/Conference access is no longer current.  
**Fix:** inspect the correct own attendee booking and parent event type.

### Problem: counts differ between staff

**Symptom:** unread counts differ, while unanswered counts agree.  
**Cause:** unread is intentionally per actor; unanswered is event-wide.  
**Fix:** do not replace one with the other or mark a conversation answered by reading.

### Problem: reconnecting but messages still appear

**Symptom:** updates arrive on a delay without a live indicator.  
**Cause:** polling fallback; JWT/config/publication or actual subscription failed.  
**Fix:** verify the signal publication and matching approved JWT configuration,
then observe an actual subscribed channel and a second-client message. A signed
token alone is not evidence of a working hosted subscription.

### Local verification commands

```sh
node scripts/run-regression-suite.mjs event-messaging
node --test scripts/event-messaging.browser.test.mjs
```

The first command is isolated and permits only disposable UNIX-socket PostgreSQL.
The browser fixture runs separately because the generic Node boundary blocks
browser child processes. It intercepts all browser requests and mocks the socket
peer; it never contacts the real tenant, sends a customer chat or bypasses app auth.
Fixture screenshots go to ignored `generated-artifacts/`.

**Verification boundary:** local API/SQL/fixture passes do not establish an
installed DEST migration, a successful production build, a live authenticated
tenant UI or a hosted realtime subscription. Those are separate rollout checks.
