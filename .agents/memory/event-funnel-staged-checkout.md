---
name: Event funnel staged (mid-journey) checkout policy
description: Owner decisions for adding checkout steps partway through a funnel so different payers can pay for different items.
---
Owner-approved rules (2026-12-01) for mid-journey checkout steps:

- A paid mid-journey checkout stands even if the customer abandons the rest of the journey.
- Items bought at an earlier checkout in the SAME journey satisfy later prerequisites (relaxes the old "same-checkout only" rule just for this case; purchases outside the journey still don't count).
- After a mid-journey checkout, the next reserved items get a fresh fixed reservation timer (still never extended by ordinary edits).
- Confirmation emails go out after each checkout, not one at the end.
- Assumed (stated to owner, not objected): each checkout is its own order with its own payment method/billing/PO/discount code; earlier-paid items are locked in the journey; final checkout remains mandatory; refunds/cancellations are per order.

**Why:** motivating case is a company paying for event tickets while the attendee pays personally for linked social events (dinners).

**How to apply:** never let a later order's refund/cancel/invoice touch an earlier order's allocations; a session can have several settled orders but only one open one at a time.

**Settlement model (durable):** a paid stage removes its items from the live reservation, so anything that needs the original purchaser or source ticket (checkout eligibility, purchaser evidence, currency for an empty final checkout) must also consult paid lines, not only current holds. **Why:** checkout eligibility, purchaser evidence and empty-checkout currency all silently broke once a stage settled and its holds disappeared.

## Reversal is per checkout (order)
- Cancelling/refunding a stage order must never touch the final order and vice versa; SQL reversal authority is bound to the owning order and rejects cross-checkout approval (PT409). Mixed-checkout batches fail with 409, telling admins to cancel each checkout separately.
- **Why:** a journey with Checkout steps has several paid orders; a session-wide reversal would undo an earlier paid stage or make the final order look unpaid.
- **How to apply:** admin views list all journey checkouts via a service-only read-only projection; when it fails, say so rather than implying one checkout. Settled lines stay immutable evidence even after a stage is reversed.
