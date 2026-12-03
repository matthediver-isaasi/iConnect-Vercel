# Independent speaker award timings

## Behavior

Badge timing and Voucher timing each store `on_assignment`, `event_start` or
`event_end`; missing values mean start. The legacy `immediate` assignment alias
and end aliases normalize consistently in the editor, server and SQL.
Per-speaker values, exclusions and certificate opt-outs are unchanged; timing
overrides per speaker are deliberately ignored.

Ordinary and complex events use the parent event. Training uses each explicitly
assigned agenda appearance, never the parent event's first/last day. Agenda
date-only starts are local 00:00 and ends local 23:59; a missing end date uses
that line's start date. Ambiguous/nonexistent DST times, missing dates and ends
before starts remain blocked, not redirected to start.

The database locks live parent/source references before fulfilling an award.
Each reward has its own due, issued, skipped and retry outcome. Each effect is
transactional with its ledger write, and a reward failure rolls back only that
reward. Shared badge credentials retain separate grant entitlements. Issued
voucher/member-badge references, financial recipient/value and delivery stamps
cannot be overwritten. Removal/re-addition never mints replacement evidence.
Removal checks the current assignment again under the same parent lock.

Notifications are per reward and recipient, including recipient-scoped expiring
leases and delivered stamps. An earlier notification never includes a later
unissued reward; the later reward has its own independent delivery. The
organisation is notified only for its voucher, with the existing billing-contact
fallback and same-address deduplication. Delivery is at-least-once: a process
crash after sending but before recording success can cause a retry after lease
expiry. No claim of provider-level exactly-once delivery is made.

Certificates keep their existing start timing, immutable PDF snapshots and
private-access endpoints. The separate speaker-recognition path respects end
badge timing and still recognizes already-issued member-badge evidence.

## Historical and rollout boundaries

**Installed on verified DEST on 2026-12-03** (managed migration
`20261203142134`, SHA-256 `80367540a52d158024916b7c59b447be642f01c0187ef3033761971fc6378868`)
with owner approval, after a rolled-back rehearsal. Rollout control went
open → draining → paused (inside the guarded install) → open (generation 6);
a stale 2026-12-01 tracked operation from an old preview was closed as failed
first. Existing grant/recognition/voucher/badge evidence was fingerprinted
unchanged and 64 still-future legacy scopes were pinned. **Do not replay.** The
owner reopened before production carried the new workers; production's older
workers are equivalent for current start/assignment-only configurations, but
end/independent voucher timing only takes effect after release. No live rewards,
PDFs or email sends were performed by the installation. The new migration is
`supabase/migrations/202712130001_independent_speaker_award_timings.sql`.
It depends on the coordinated training-speaker scope/processing/lifecycle/save/
consumer/deletion migrations and the separate speaker rollout control migration,
plus the existing notification delivery-stamp migration.

The migration requires the rollout control to be **paused**. Separately approved
installation must follow the existing coordinated rollout procedure: enable
admission tracking on every deployment sharing the database, drain all workers
and in-flight provider operations, pause, install, deploy compatible readers and
workers, verify, then reopen. Do not install this file on its own before those
dependencies, bypass the pause, or replay historical migrations during merging.
Missing schema fails explicitly; there is no unsafe JavaScript fulfilment
fallback. Keep normal application startup unchanged.

Completed legacy grants/scopes are not reopened. A read-only installation-time
snapshot identifies still-future published legacy scopes so their existing
assignment badges do not lose a legitimate later start voucher. Subsequent
rescheduling cannot turn completed historical events into live scopes. Legacy
unfinished grants recover using the old deterministic voucher code before any
new issue, preserving create-before-ledger-write crash evidence. Earlier
delivery stamps are copied only to the reward already issued, not to a future
voucher. New-lifecycle completion markers do not suppress later eligible saved
assignments or pending reward/notification work.

No historical training speaker fan-out, manual-allocation backlog conversion,
retrospective certificate generation or retrospective email backfill is included.
Voucher ownership, amounts, expiry, redemption, refunds and financial eligibility
have not been extended.

## Isolated verification

Run `npm run test:speaker-award-timings` independently of application startup.

The suite covers configuration round-tripping, authorization/service contracts,
recipient leases/recovery, all nine combinations in each scope on disposable
PostgreSQL (both UUID-array and JSONB speaker references), single rewards,
boundaries/DST, draft/rollback gates, removal/re-addition races, configuration/
schedule edits, exclusions/overrides, legacy crash recovery, installation-time
compatibility and private certificate preservation.

Browser fixtures mount the shared editor for simple/complex contexts and the
real training agenda editor, save/reload all nine pairs, and check both staged
outcome displays. Every unmocked browser request is aborted. This is isolated
component evidence, **not** an authenticated deployed end-to-end event save or
real provider-delivery test. Live migration installation and controlled deployed
acceptance require separate approval.

Final workspace results: the dedicated command passed **77 isolated checks and
5 browser tests**. Changed event-editor JSX also passed syntax transformation.
The application workflow restarted successfully on port 5000 without changing
its startup command. The unauthenticated preview rendered “Tenant not found”,
so the signed-in tenant UI was not verified there.

`npm run build` failed with native exit code **139** while Vite transformed
dependencies, and reproduced with `GOMAXPROCS=2`. This is a separate unresolved
production-build blocker; feature fixture results are not deployment readiness.
