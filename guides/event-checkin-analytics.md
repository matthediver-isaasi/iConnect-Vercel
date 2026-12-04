# Event Check-In Analytics

**Author:** Replit Agent

**Last Updated:** December 2026

**Module:** Events / Check-In API

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Counting and historical coverage](#counting-and-historical-coverage)
4. [API and TypeScript contract](#api-and-typescript-contract)
5. [Example response](#example-response)
6. [Code paths and data flow](#code-paths-and-data-flow)
7. [Safeguards and errors](#safeguards-and-errors)
8. [Database tables and aggregation](#database-tables-and-aggregation)
9. [Configuration and polling](#configuration-and-polling)
10. [Verification results](#verification-results)
11. [Migration status and rollout](#migration-status-and-rollout)
12. [Troubleshooting](#troubleshooting)

---

## Overview

This read-only action supplies the native check-in application's event-wide scanner leaderboard and per-minute activity series. It is independent of the existing attendee dashboard and does not issue tokens, mark or undo attendance, select sessions, print badges, or call external providers. There are no mobile, frontend, SDK, signing, or release changes.

The source is **surviving current attendance**, not an immutable scan log. The event-lifetime leaderboard means all currently surviving eligible check-ins for the event, regardless of when they occurred; it does not mean every scan ever performed. The graph and its peak describe only the requested completed-minute window. Neither represents unique people.

---

## Architecture

| File | Purpose |
|------|---------|
| `api/admin/event-checkin/index.js` | Existing authorization and isolated GET dispatch |
| `api/_lib/checkinAnalytics.js` | Strict parameters, tenant-scoped RPC, private no-store response and errors |
| `api/_lib/checkinAnalytics.types.ts` | Exportable TypeScript response and error contracts |
| `supabase/migrations/202702040001_event_checkin_analytics.sql` | Aggregate function, service-only execute grant and indexes |
| `api/_lib/checkinAnalytics.test.mjs` | Handler, authorization decisions, session transports and failure fixtures |
| `api/_lib/checkinAnalytics.postgres.test.mjs` | Disposable PostgreSQL correctness, concurrency, grants and query plans |
| `scripts/verify-event-checkin-analytics-destination.mjs` | Pinned DEST catalog-only read-only preflight; never installs anything |
| `api/_lib/checkinService.js` | Existing mark/undo writers; unchanged |
| `api/_lib/tenantContext.js`, `api/_lib/session.js` | Existing cookie/bearer and tenant authorization; unchanged |
| `api/_lib/checkinPrint.js` | Existing printing actions; unchanged and not called by analytics |

### Design principles

1. We aggregate inside PostgreSQL so pagination and PostgREST row limits cannot truncate results.
2. We read one statement snapshot so the leaderboard and activity agree during concurrent attendance updates.
3. We use only current timestamps and scanner labels because erased history cannot be recovered reliably.
4. We keep scanner namespaces separate so a member and team user with the same underlying UUID remain distinct.
5. We fail explicitly on schema/query failures instead of returning misleading successful zero counts.

---

## Counting and historical coverage

### Simple events

One **confirmed attendee-booking row** with non-null `booking.checked_in_at` counts once. We do not deduplicate by member, attendee email, booking owner, or identity. Two checked-in attendee bookings for the same person count twice. Simple analytics rejects `event.is_complex=true`; complex events must use their complex event ID and type.

### Complex events

One current **confirmed booking/session pair** counts once. A booking checked into three sessions counts three times. The check-in row, booking and session must all match the requested tenant and event. Orphaned rows, cancelled bookings, mismatched event/session/tenant joins and online sessions are excluded. The existing unique booking/session index prevents duplicate pairs.

Current ticket coverage is not re-evaluated for surviving historical attendance: narrowing a ticket later does not erase already-recorded attendance. This follows the existing check-in service's handling of attended sessions. Unchecked token rows do not contribute, and analytics never creates missing token rows.

### Duplicates, undo and re-check-in

- Duplicate camera reads and repeated mark requests do not add attendance rows. Existing compare-and-set marking retains one current timestamp/actor.
- Undo clears `checked_in_at` and `checked_in_by`; the record immediately stops contributing.
- Re-check-in writes a new timestamp/actor, so the surviving count moves to the new scanner and minute.
- Old reversal metadata may remain after re-check-in. We **never** filter current check-ins on `check_in_reversed_at` or reconstruct old scans from it.
- Cancelling a booking removes it from this current confirmed-booking view even if a timestamp remains.
- These totals can decrease; they are not a cumulative counter.

### Scanner identity and names

An attributed label must match `^(tenant_user|member):[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`. The entire stored label is the stable `scannerId`; namespaces and case are preserved. Invalid, empty or missing labels are not assigned to the current caller, attendee or booker.

Names resolve only for the top five IDs:

1. `member:` resolves `member.first_name` / `last_name` within the same tenant.
2. `tenant_user:` first resolves legacy `tenant_user` within the tenant; if absent or nameless, it resolves `tenant_identity` only with a `tenant_membership` for that tenant. Unified identity IDs are text-compatible; we do not cast them to UUID.
3. Legacy member/team IDs are UUIDs; a syntactically valid opaque ID that cannot resolve there remains attributed with a neutral name.
4. A deleted, nameless, unresolvable or other-tenant ID keeps its namespaced ID, count and `Unknown scanner` display name. Membership status is not an attendance filter: historical staff can remain named through retained tenant membership evidence.
5. No name lookup falls back to email. No attendee PII, token, reversal reason or scanner email is returned.

Ordering is descending `totalScanned`, then ascending `scannerId` using PostgreSQL's deterministic `C` collation; at most five entries are returned. `unattributedTotal` covers **all** current records with invalid/missing actor labels, not scanners excluded by the top-five limit.

### Coverage metadata and genuine zero

`coverage.currentCheckins` is the complete eligible current-record count. `attributedCheckins + missingActorTotal + invalidActorTotal = currentCheckins`. `leaderboard.unattributedTotal = missingActorTotal + invalidActorTotal`; it is not the difference between the top-five sum and the total.

`historicalComplete` is always false, `historicalFrom` is null, and the three reason codes explicitly state that current snapshots cannot establish complete historical scans, attribution, or a coverage start date. A null timestamp is not proof of “never scanned”: it could mean never checked in, undone, or historical evidence not captured. Such rows are not invented as successful scans. Source migration dates are not coverage start dates. Repository writers and schema provide no immutable attendance/scanner scan log suitable for reconstructing these analytics; live audit/schema inspection remains unverified as described below.

`leaderboard.available=true` means current actor totals were queried successfully, not that lifetime history is complete. `attributionComplete` means every current check-in has a structurally valid actor, not that every display name is resolvable.

`activity.available=true` means all current records have finite timestamps and the returned series is available for this current-snapshot definition. Genuine idle/empty buckets contain numeric zero and the peak is numeric zero for an all-zero series. PostgreSQL infinite timestamps make the graph unavailable: the response still returns exactly the requested bucket starts, but every `count` and the peak is **null**, with reason `unusable_current_timestamps`. This never changes the leaderboard. `unusableTimestampTotal` counts those non-finite timestamps. `futureTimestampTotal` separately reports finite timestamps later than `generatedAt`; they remain in current totals but cannot fall within the returned completed-minute window. No timestamps are backfilled or silently corrected.

---

## API and TypeScript contract

```http
GET /api/admin/event-checkin?action=analytics&eventId=11111111-1111-4111-8111-111111111111&eventType=simple&windowMinutes=60
```

| Parameter | Required | Meaning |
|-----------|----------|---------|
| `action` | Yes | Exact scalar `analytics` |
| `eventId` | Yes | Scalar UUID of the selected event |
| `eventType` | Yes | Exact scalar `simple` or `complex` (no implicit default) |
| `windowMinutes` | No | Decimal integer string 1–1440; default 60; no fraction, exponent, sign or whitespace |

Arrays, objects and repeated occurrences of these parameters are rejected, including repeated raw URL parameters that a router collapsed. Event ID/type are not inferred from a QR token. Dashboard filters such as `sessionId`, `trackId` and `search` do not restrict analytics; it always covers the whole selected event.

Use the existing signed `iconnect.sid` cookie or `Authorization: Bearer <opaque mobile session token>`. The existing session reader keeps cookie precedence, verifies bearer provenance, and the endpoint uses the same administrator / `events.event-checkin` feature authorization as other check-in actions. There is no new credential, feature permission or public RPC access.

The exact success contract (also exported from `api/_lib/checkinAnalytics.types.ts`) is:

```ts
interface CheckinAnalyticsResponse {
  data: {
    eventId: string;
    eventType: "simple" | "complex";
    generatedAt: string; // ISO 8601 UTC; +00:00 and Z are equivalent
    countingPolicy: {
      unit: "attendee_booking_checkins" | "session_checkins";
      excludesUndone: true;
      leaderboardScope: "event_lifetime";
      source: "current_attendance_snapshot";
      uniquePeople: false;
    };
    coverage: {
      historicalComplete: false;
      historicalFrom: null;
      reasons: [
        "current_snapshot_only",
        "erased_checkins_not_recoverable",
        "historical_timestamp_and_attribution_coverage_unknown"
      ];
      currentCheckins: number;
      attributedCheckins: number;
      missingActorTotal: number;
      invalidActorTotal: number;
      unusableTimestampTotal: number;
      futureTimestampTotal: number;
    };
    leaderboard: {
      available: true;
      attributionComplete: boolean;
      entries: Array<{
        scannerId: string;
        displayName: string;
        totalScanned: number;
      }>;
      unattributedTotal: number;
    };
    activity: {
      available: boolean;
      unavailableReason: "unusable_current_timestamps" | null;
      timezone: "UTC";
      bucketSeconds: 60;
      from: string; // inclusive
      to: string; // exclusive; start of current minute
      buckets: Array<{ start: string; count: number | null }>;
      peakPerMinute: number | null;
    };
  };
}
```

**Intentional correction to the suggested contract:** simple events use `attendee_booking_checkins`, not `unique_event_arrivals`, because distinct-person evidence does not exist. Availability and coverage fields are additive. Clients must not present either unit as unique people.

---

## Example response

Anonymised illustration for `windowMinutes=3`; no real attendee or staff records:

```json
{
  "data": {
    "eventId": "11111111-1111-4111-8111-111111111111",
    "eventType": "simple",
    "generatedAt": "2026-12-04T12:03:42+00:00",
    "countingPolicy": {
      "unit": "attendee_booking_checkins",
      "excludesUndone": true,
      "leaderboardScope": "event_lifetime",
      "source": "current_attendance_snapshot",
      "uniquePeople": false
    },
    "coverage": {
      "historicalComplete": false,
      "historicalFrom": null,
      "reasons": [
        "current_snapshot_only",
        "erased_checkins_not_recoverable",
        "historical_timestamp_and_attribution_coverage_unknown"
      ],
      "currentCheckins": 7,
      "attributedCheckins": 5,
      "missingActorTotal": 1,
      "invalidActorTotal": 1,
      "unusableTimestampTotal": 0,
      "futureTimestampTotal": 0
    },
    "leaderboard": {
      "available": true,
      "attributionComplete": false,
      "entries": [
        {
          "scannerId": "member:22222222-2222-4222-8222-222222222222",
          "displayName": "Alex Example",
          "totalScanned": 3
        },
        {
          "scannerId": "tenant_user:33333333-3333-4333-8333-333333333333",
          "displayName": "Unknown scanner",
          "totalScanned": 2
        }
      ],
      "unattributedTotal": 2
    },
    "activity": {
      "available": true,
      "unavailableReason": null,
      "timezone": "UTC",
      "bucketSeconds": 60,
      "from": "2026-12-04T12:00:00+00:00",
      "to": "2026-12-04T12:03:00+00:00",
      "buckets": [
        { "start": "2026-12-04T12:00:00+00:00", "count": 2 },
        { "start": "2026-12-04T12:01:00+00:00", "count": 1 },
        { "start": "2026-12-04T12:02:00+00:00", "count": 2 }
      ],
      "peakPerMinute": 2
    }
  }
}
```

The window sum need not equal the event-lifetime current total.

---

## Code paths and data flow

### GET analytics

1. Existing `authorize()` validates the session, tenant and check-in feature permission.
2. Analytics dispatch runs **before** token resolution, attendee loading and printing.
3. `parseAnalyticsQuery()` validates scalars, repeats, type, UUID and integer bounds.
4. `checkinAnalytics()` calls one service RPC with the authorized tenant, never a query-provided tenant.
5. `event_checkin_analytics()` verifies tenant/event/type and aggregates in one statement snapshot.
6. The handler returns `{ data }` or an explicit error; it never substitutes dashboard results or fake zeros.

```text
Cookie / mobile bearer
  → existing session and tenant context
    → check-in permission
      → strict analytics parameters
        → tenant/event-scoped current rows (one snapshot)
          → actor totals → deterministic top five → tenant-scoped names
          → UTC minute counts → zero-filled buckets → peak
            → private no-store JSON response
```

### Time algorithm

```text
generatedAt = statement_timestamp()        // one database anchor
to          = UTC minute floor(generatedAt)
from        = to - windowMinutes minutes
bucket[i]   = [from + i minutes, from + (i+1) minutes)
count       = surviving eligible timestamps in each bucket
peak        = max(returned counts)
```

There are exactly `windowMinutes` ascending buckets. A timestamp exactly at `from` is included; exactly at `to` is excluded. No partial current minute enters the peak. The SQL function sets UTC independently of the database session timezone.

---

## Safeguards and errors

### Tenant and event scope

Every attendance source filters tenant and event; complex joins additionally match booking/session tenant and event:

```sql
JOIN public.complex_event_booking b ON b.id=c.booking_id
  AND b.tenant_id=c.tenant_id
  AND b.event_id=c.complex_event_id
  AND b.status='confirmed'
```

Unknown and other-tenant event IDs both return 404, without revealing whether the event exists elsewhere.

### Server-only reads

The function is `STABLE SECURITY INVOKER` with a pinned search path and qualified tables; it cannot elevate caller table privileges. Execute is revoked from `PUBLIC`, `anon`, and `authenticated`, and granted only to `service_role`. Browser/mobile clients call the authenticated API, **not** Supabase RPC directly. The operation contains no inserts, updates, deletes, token issuance, provider calls or new audit logging.

### Errors

| HTTP | Body | Meaning |
|------|------|---------|
| 400 | `{"error":"Invalid eventId","code":"INVALID_ANALYTICS_PARAMETERS"}` | Example invalid scalar/type/window/repeated parameter; message identifies the invalid parameter |
| 401 | `{"error":"Authentication required"}` | Existing authorization response |
| 400 | `{"error":"Tenant context not found"}` | Existing authorization response |
| 403 | `{"error":"Access denied"}` | Existing authorization response |
| 404 | `{"error":"Event not found","code":"EVENT_NOT_FOUND"}` | Unknown event, wrong kind or wrong tenant |
| 503 | `{"error":"Check-in analytics unavailable","code":"ANALYTICS_UNAVAILABLE"}` | Missing RPC/columns, query timeout, name-query failure, invalid result or database error |

Authorization/session infrastructure retains its existing error handling; analytics does not change other actions' responses. Aggregate-specific logs contain only a failure code, not query text or provider details. All recognized analytics requests set `Cache-Control: private, no-store, max-age=0` and `Vary: Cookie, Authorization, X-Tenant-Id` before authorization, including denials and validation/query errors. Do not cache across sessions or tenants.

---

## Database tables and aggregation

These are the columns analytics reads; existing unrelated columns are not reproduced here.

| Table | Relevant columns and types | Purpose |
|-------|----------------------------|---------|
| `event` | `id uuid`, `tenant_id uuid`, `is_complex boolean` | Simple event identity and kind |
| `complex_event` | `id uuid`, `tenant_id uuid` | Complex event identity |
| `booking` | `tenant_id uuid`, `event_id uuid`, `status text-compatible`, `checked_in_at timestamptz`, `checked_in_by text` | Current simple attendee-booking attendance |
| `complex_event_booking` | `id uuid`, `tenant_id uuid`, `event_id uuid`, `status text-compatible` | Confirmed complex booking eligibility |
| `complex_event_session` | `id uuid`, `tenant_id uuid`, `complex_event_id uuid`, `is_online boolean` | Session/event scope and in-person eligibility |
| `complex_event_session_checkin` | `tenant_id uuid`, `complex_event_id uuid`, `booking_id uuid`, `session_id uuid`, `checked_in_at timestamptz`, `checked_in_by text` | Current session attendance |
| `member`, `tenant_user` | `id uuid`, `tenant_id uuid`, `first_name`, `last_name` text-compatible | Tenant-scoped names |
| `tenant_identity` | `id text/varchar`, `first_name`, `last_name` text-compatible | Unified team identity names |
| `tenant_membership` | `identity_id text/varchar`, `tenant_id uuid` | Tenant evidence for unified name resolution |

**Schema evidence:** attendance columns and pair uniqueness come from the existing check-in migrations; writers and session/name consumers establish repository-level usage. Fixture types exercise these contracts, including varchar unified IDs. They do not establish the installed DEST schema; that preflight failed before catalog reads.

The function materializes only eligible current timestamp/actor rows, reuses that dataset for totals, rankings and activity, and returns one bounded JSON value. It does not return raw attendee rows through PostgREST. `generate_series` is bounded to 1–1440 minutes. Names resolve only after limiting to five actors.

New partial indexes:

```sql
-- Confirmed simple attendance only
(tenant_id, event_id, checked_in_at) INCLUDE (checked_in_by)
WHERE status='confirmed' AND checked_in_at IS NOT NULL

-- Current complex attendance only
(tenant_id, complex_event_id, checked_in_at)
INCLUDE (booking_id, session_id, checked_in_by)
WHERE checked_in_at IS NOT NULL
```

Existing booking/session primary keys and unique pair constraints are prerequisites. Lifetime totals still require work proportional to the event's current attendance, not constant time. The planner may correctly choose a sequential scan when one event occupies most of a small table; index use was also checked for selective tenant/event lookups and joined complex queries.

---

## Configuration and polling

| Setting | Location | Values | Default | Meaning |
|---------|----------|--------|---------|---------|
| `windowMinutes` | GET query / RPC | 1–1440 integer | 60 | Completed UTC minute buckets |
| Refresh interval | Consumer | Approximately 10 seconds | No automatic poller here | Poll only while analytics is visible |
| Leaderboard size | SQL | 5 maximum | 5 | Event-wide, not window-limited |
| Timezone | SQL | UTC only | UTC | Independent of device timezone |

Wait for one request to finish before starting the next. Cancel stale requests when changing event or signing out, pause polling in the background, and back off on 503/network failure. A minute graph may not change on every ten-second refresh; the leaderboard can still change. Hide/label unavailable graphs, retain coverage warnings and never coerce nulls or failed requests to zero. Keep the dashboard and mutations usable if analytics fails.

There is no legacy fallback to client-side attendee aggregation and no new tenant setting, cache, external service or frontend chart.

---

## Verification results

All mutation/concurrency checks used disposable local PostgreSQL via Unix sockets. API tests used a fail-closed network boundary. Browser suites used real components with strict mocked HTTP origins, not live tenant sessions or provider actions.

| Command / check | Actual result |
|-----------------|---------------|
| `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test api/_lib/checkinAnalytics.postgres.test.mjs` | Passed 10 tests including the parent: empty/idle, 1/1440 windows, missing/wrong-tenant events, actor ties/namespaces and top-five cutoff, deleted/other-tenant names, unknown actors, UTC boundaries/session timezone, grants, duplicate concurrent CAS, undo/re-check-in, stale reversal fields, cancellations, complex cross-joins, non-finite timestamps and row-cap/performance checks |
| `node scripts/run-isolated-tests.mjs node --test api/_lib/checkinAnalytics.test.mjs` | Passed 4 tests: validation, independent scoped RPC/errors, real endpoint dispatch/authorization decisions and actual cookie/bearer session parsing |
| Final combined isolated regression run | 10 PostgreSQL tests and 33 analytics/entitlement/token/print backend tests passed; no skipped tests |
| `node scripts/run-isolated-tests.mjs node --test api/_lib/checkinAnalytics.test.mjs api/_lib/complexTicketDays.regression.test.mjs api/_lib/eventFunnelCheckins.test.mjs api/_lib/sessionLookup.continuity.test.mjs` | Initial run passed 21 tests; analytics then gained its fourth session transport test, also passed separately |
| `node scripts/run-isolated-tests.mjs node --test api/_lib/checkinAnalytics.test.mjs api/_lib/printStations.test.mjs` | All 15 existing print tests passed; the initial added session-bundle fixture failed on CommonJS loading and was fixed, then all 4 analytics tests passed separately |
| `node --test tests/print-stations-checkin.browser.test.mjs tests/event-checkin-dashboard-qr.browser.test.mjs` | 11 passed, 2 failed: existing phone/tablet **“an offline printer keeps the check-in successful and explains the badge”** timed out waiting for “Badge printed — Registration Desk A” after retry. Dashboard QR checks passed at desktop/phone sizes. No printing or UI code was changed; these fixtures mock the API and do not run the new analytics action. Do not describe the full print browser suite as passing. |
| 12,057 eligible simple rows | Correct complete totals; approximately 559 ms including psql startup in the recorded local run |
| 12,052 eligible complex rows | Correct complete joined totals; approximately 623 ms including psql and selective joined-plan check in the recorded local run |
| Restricted execution | anon/authenticated privilege checks false, direct calls denied; service-role execute true; invoker, stable function; callable in a read-only transaction |
| Query plans | Selective simple event used `booking_checkin_analytics_event`; selective complex joined plan used `complex_checkin_analytics_event` |
| Pinned DEST catalog preflight | Failed with SQLSTATE `28P01` / password authentication failure before catalog results; no installed-schema or rollout-readiness claim |
| Application startup and unauthenticated preview | Workflow restarted and served port 5000 cleanly. The preview displayed `Public API Error (404): Tenant not found`; no live signed-in analytics response or signed-in UI was verified. No UI changes are part of this feature. |

Local timing is not a production load test or a ten-second polling service guarantee. No live marks, undo, token issuance, printing, emails, payments or backfills were performed.

---

## Migration status and rollout

### Production verification on 2026-12-04

The owner reported production deployment
`dpl_Ahr8Vvdt839vjRvL4a6zyACb1fkc` live and requested release of the mobile
statistics backend. Independent Vercel API checks confirmed this is the active
READY production target for the existing project, serving the analytics commit
`2966d446b47d1ae1da9559d180dfd97abc1a1af5` on `iconn.app`.

DEST catalog access through the existing managed SQL integration confirmed that
the migration was **already installed**, recorded as version `20261204092645`,
name `event_checkin_analytics`. No migration was run or replayed during this
verification. Both expected partial indexes and the existing unique
booking/session index are present. The function body MD5
`8606f072aced18168ed45cdf19934342` matches the reviewed source exactly.
Its STABLE/invoker/search-path/UTC/timeout settings match, anon/authenticated
execute privileges are false, service-role execute is true, and the service role
has SELECT privileges on all ten required tables.

Live service-role REST RPC checks passed for a nonempty simple event (399
current check-ins) and a nonempty complex event (1 current check-in). Both
returned 60 buckets, available activity, consistent coverage totals and no more
than five leaderboard entries. End-to-end database REST request times were
556 ms and 363 ms respectively. Read-only EXPLAIN ANALYZE of the aggregate
reported 49.62 ms and 27.682 ms server execution, with zero shared/temp blocks
written. These are representative single-call timings, not a concurrent polling
load guarantee.

The production API returned 401 for both absent authentication and an invalid
bearer token, preserving private/no-store and cookie/authorization vary
headers. Four isolated analytics tests passed again, including actual endpoint
dispatch and cookie/bearer parsing. **A successful signed-in production API
request and the separate native app UI were not exercised**; no live session
was created or authentication bypass installed for verification.

There is no analytics backend feature flag or polling-enable switch. The
released endpoint is available to authorized check-in clients now; client-side
foreground polling is owned by the separate mobile project. This verification
did not change native code, enable a native polling loop, upload a TestFlight
build, or release an App Store version. No attendance, token, printing, provider
or customer-data mutations occurred.

The table and original failed-preflight notes below record the initial task's
state; their DEST installation status is superseded by this verification.

| Database / destination | Required files | Applied in this work | Status |
|------------------------|----------------|----------------------|--------|
| Disposable local PostgreSQL 16 fixture (ephemeral Unix-socket cluster; destroyed after tests) | `202702040001_event_checkin_analytics.sql`; minimal fixture schema | Yes, including a fixture-only frozen time-anchor version | Correctness/grants/plans tested; not a shared environment |
| **DEST Supabase project `lvmzliemqnieeoruhkik`**, the documented live destination | New analytics migration; verify existing attendance and identity schema first | **None** | New migration pending approval and installation; catalog preflight failed authentication, existing installation unknown |
| Workspace **SOURCE `zkvgzcruhniduuswbfyh`**, identified by the legacy runtime client (not DEST) | No installation targeted | **None** | Analytics schema not inspected or modified; do not substitute SOURCE or claim its schema is ready |
| Any separate staging/development database | No destination established | **None** | Not inspected, installed or verified |

Prerequisite references are `supabase/migrations/20260529_event_qr_checkin.sql` (attendance columns, check-in table and unique pair index) and `20260530_event_checkin_reversal_realtime.sql` (existing reversal behavior). The latter is not read by the aggregate. Verify actual installed columns, types, keys and grants rather than replaying either historical migration because its filename is missing in history. In particular, the original QR migration includes a token backfill, and the reversal migration changes realtime publication: **do not run them as part of analytics installation**.

Before an approved rollout:

1. Restore authorized DEST catalog access and run `node scripts/verify-event-checkin-analytics-destination.mjs`; verify the intended destination and exact schema/identity types against this guide.
2. Reconcile existing function/index definitions, grants and migration history without replaying prerequisites or changing attendance data. If the live schema differs, stop and adapt/retest the new pinned migration.
3. Obtain separate approval to install **only** the reviewed new analytics migration on the explicitly identified database. The migration is transactional; index creation is ordinary, not concurrent, so schedule for acceptable locking on large live tables. A large-table concurrent-index rollout would require a separately reviewed split migration.
4. Reload PostgREST's schema cache through the approved operations process if needed, verify service-only grants and read-only RPC availability, and obtain representative live read-only plans/timings before enabling broad polling.
5. Merge and release matching API code through the normal approved process, then perform separately authorized cookie/bearer read-only API verification against the exact released build.

No production deployment, shared migration, prerequisite replay or mobile release occurred. A code merge alone does not install the migration, and credential presence is not approval to perform live operations.

---

## Troubleshooting

### Problem: Analytics returns 503 while attendance works

**Symptom:** `ANALYTICS_UNAVAILABLE`; the existing dashboard or mark actions still work.

**Cause:** Missing RPC/schema cache, incompatible schema, insufficient service table permissions, timeout or provider error.

**Fix:** Confirm the exact destination and reviewed migration installation; inspect server failure codes and approved catalog checks. Never replace failure with a successful empty series or run old token-backfill migrations.

### Problem: Unknown scanner appears

**Symptom:** Stable ID/count with `Unknown scanner`.

**Cause:** Deleted/nameless staff, opaque unresolved ID, or no same-tenant name evidence.

**Fix:** Keep the neutral label. Do not infer the scanner from attendee details or expose an email as a fallback.

### Problem: Graph and leaderboard totals differ

**Symptom:** Window bucket sum differs from current event total.

**Cause:** The leaderboard spans the event, the graph excludes older records and the current minute, and undo/cancellation can decrease totals.

**Fix:** Label the scopes and units explicitly. Use availability/coverage metadata rather than summing top-five totals as event attendance.

### Problem: Activity is unavailable with null counts

**Symptom:** `unusable_current_timestamps` and nonzero `unusableTimestampTotal`.

**Cause:** Non-finite current attendance timestamps cannot reliably map to a minute.

**Fix:** Show an unavailable state; investigate through separately approved read-only evidence. This feature does not authorize timestamp corrections or backfills.
