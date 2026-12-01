---
name: Event funnel worker release gate
description: Every production publish pauses all funnel background workers until the new commit is recorded as verified; and issued-invoice line matching quirk.
---
Rule: funnel workers (recovery, reversals) run only when the production commit equals `event_funnel_rollout.verified_release`. Each publish silently disables invoices, confirmations, reminders and refunds for funnel orders until that is updated.

**Why:** discovered 2026-11-28 after a publish: queues stopped at the deploy time with no errors (admission just returns enabled:false).

**How to apply:** after every publish that touches the app, confirm the live commit (the public JS bundle embeds the commit SHA; the Vercel token is invalid) and, with owner approval, update verified_release and append to verification_evidence.releaseUpdates. Owner approved doing this on 2026-11-28.

Related quirk: Xero invoice creation appends "\nBooking reference: <ref>" to line 0 (checkout orders: the order id customers see, decided 2026-11-28; early invoices such as INV-9820 carry the internal allocation key and must stay accepted). Discovery for checkout invoices requires the whole first line to match because several invoices share one order id. Any comparison of issued lines against the frozen snapshot must allow exactly that suffix, or evidence recording fails forever as an unknown (retrying) error.

**Seen again 2026-11-30:** a morning publish paused checkout for every tenant, including dev.iconn.app because it shares the database. Symptoms:
- Event pages showed "Registration could not be checked".
- The entry API returned 409 REVISION_CONFLICT.
- The resolver RPC raised PT409 "Event funnel checkout is not activated".
- Funnel publishing was also blocked while paused.

Diagnose with `event_funnel_readiness()` (workersHealthy false) and `event_funnel_worker_health.seen_at`. Compare the live bundle's `VITE_VERCEL_GIT_COMMIT_SHA` with `verified_release`. Re-approval needs explicit owner consent each time; the owner approved it in chat on 2026-11-30.

**Packaging rule (2026-12-01):** every new `*_event_funnel_*.sql` migration must be added as its own follow-up release with its reviewed SHA-256 in the offline release gate, or all three funnel release-check test files fail ("Unreviewed funnel migration source"). Editing a listed follow-up SQL file requires updating its pinned hash. Listing is not install approval.
