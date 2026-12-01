# Event funnel mid-journey checkout steps — rollout

Status: **Installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-01** with explicit owner approval, as managed migration `20261201173824` (`event_funnel_staged_checkout`). SOURCE untouched. **Do not replay this migration**: it is non-idempotent (creates objects, renames the finalizer) and the install guard refuses a second run.

## Installation evidence (2026-12-01)

- Pre-install read-only check: no settled-line table, readiness function or renamed finalizer; 32 sessions, 5 orders (2 confirmed, 3 cancelled), no duplicate confirmed orders, no staged orders.
- Pre-install md5 of the 9 patched definitions: session_identity `f1f589ad…`, prepare_order `ef19b71c…`, session_order `c6d54d19…`, maintenance_before_ticket_routing `1ea2f19a…`, replace_holds `f36f530e…`, apply_journey `68346a82…`, switch_source `355b473f…`, read_session `64c2819e…`, finalize_order `f7bd3ae6…`.
- Rehearsal on DEST: the migration body ran in a DO block ending with `RAISE` (`STAGED_CHECKOUT_REHEARSAL_PASSED_ROLLED_BACK`). Afterwards all 9 md5s were unchanged, no new objects existed and no history row was written.
- Install: one DO block with an advisory lock, a no-replay check, an exact-md5 drift check of all 9 definitions, the migration body and in-transaction verification. Managed access was used, as for the other recent funnel installs.
- Post-install read-only verification: `event_funnel_settled_line` exists with RLS on, no grants to anon/authenticated/service_role and the immutable trigger enabled. `event_funnel_staged_checkout_ready()` returns true and only service_role can execute it. The `event_funnel_finalize_order` wrapper is service-only; `event_funnel_finalize_order_unstaged` is internal only. `event_funnel_one_open_order` covers payable/payment_uncertain/confirming, and `event_funnel_one_final_order` covers confirmed unstaged orders. All 9 patched functions reference the settled-line table, and their md5s match the rehearsal (finalize_order `a77f3850…`, session_identity `21fbcd11…`). Sessions/orders are still 32/5, with 0 settled lines.
- Not exercised: a live staged checkout, providers or the signed-in browser flow. Publishing a funnel with a Checkout step needs the matching application code to be deployed.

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

## Cancelling or refunding one checkout (per-order reversal)

Cancellation and refund authority was already bound to the order that owns each registration (`event_funnel_approve_cancellation`, `event_funnel_reversal_*`), so each checkout of a journey is reversed on its own:

- Approving a cancellation for a registration through a different checkout of the same journey is rejected (`PT409`).
- Approving registrations from different checkouts together returns HTTP 409 with: "These registrations were paid in different checkouts of the same booking. Cancel and refund each checkout separately."
- Reversing a stage order leaves the final order confirmed, with no reversal history. Reversing the final order leaves the earlier paid stage confirmed. Settled lines stay as immutable purchase evidence. Card refunds use each order's own payment intent and charge.

Admin visibility: migration `202712080001_event_funnel_session_orders.sql` (release `session-orders`, SHA-256 in `scripts/event-funnel-recovery-readiness.mjs`) adds the read-only, service-only `event_funnel_session_orders(tenant, orders[])`. The registration report and the cancellation review list every checkout in the journey, showing name, payment state, method, amount and registration/cancellation counts, and mark the checkout that paid for the registration. Before the migration is installed, those views keep the single-checkout display. If the listing fails, the views say so instead of implying a single checkout. **Not applied to DEST.** It is independent of the staged-checkout migration and needs owner approval to install.

Tests: the staged scenario (`eventFunnelStagedCheckout.postgres.scenarios.mjs`) reverses a stage order and, in a second journey, the final order, and checks the listing, grants and cross-checkout rejection.
