# Event funnel mid-journey checkout steps — rollout

Status: written and tested on disposable PostgreSQL. **NOT applied to DEST or SOURCE.** Installing it needs explicit owner approval and a rolled-back rehearsal first.

- Migration: `supabase/migrations/202712070001_event_funnel_staged_checkout.sql`
- SHA-256: `f6d1bed94cc3df8e5d530f1a53b7bb629e52a49c1bd5a0ff69dd302024649e03` (release `staged-checkout` in `scripts/event-funnel-recovery-readiness.mjs`)

## What it does

Admins can add a **Checkout step** (`checkout_stage`) partway through a funnel. When a purchaser reaches it with unpaid items, the journey pauses for a normal checkout of just those items. That checkout is its own order, with its own payment method, billing details, PO, discount code and confirmation email. When it is confirmed:

- its held lines move into `event_funnel_settled_line`, which is immutable and service-only;
- the session goes back to `held` with a fresh, fixed reservation timer;
- the journey continues.

Paid items are locked. They still satisfy later prerequisites and provide the original purchaser evidence. The final checkout is still required. If nothing new was chosen, it shows "Nothing more to pay" and a Finish button, which releases the session; paid orders are not affected. If a customer abandons the journey later, paid stages still stand. Refunds and cancellations are per order.

Funnels without checkout steps behave exactly as before. No `stageNodeId` means no settled lines are written, and the new unique index still allows only one final confirmed order per unstaged session.

## Order of rollout

1. With owner approval, rehearse the migration against verified DEST with rollback, then commit it. It patches installed definitions only when there is exactly one match, so an unexpected definition aborts the whole migration.
2. Deploy the matching application code. Until the migration is installed, publishing a funnel that contains a Checkout step fails closed with HTTP 409, because `event_funnel_staged_checkout_ready()` is missing. Saving drafts still works.

## Verification

- `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test api/_lib/eventFunnelInventory.postgres.test.mjs` runs the staged scenario in `api/_lib/eventFunnelStagedCheckout.postgres.scenarios.mjs`. It covers:
  - company stage, then attendee final checkout, as two orders;
  - a fresh timer after the paid stage;
  - locked paid items and rejected source-only checkout;
  - a paid stage still standing after release;
  - an unchanged single-checkout session.
- `node --test shared/eventFunnelStagedCheckout.test.mjs` covers routing and planning.

Not verified: a live card or invoice stage against providers, and the signed-in browser flow.
