---
name: Complex-event multi-ticket booking policy
description: Distinct day/track tickets may share an attendee; preserve per-ticket identity and separate live recovery approval.
---
The owner approved separate day/track tickets for the same attendee at one
complex event and explicitly said this is not a funnel-only correction.
Preserve one booking identity per ticket entitlement, including its financial,
QR, badge and cancellation history. Do not merge people or registrations to
work around event-wide email uniqueness.

**Why:** An approved Tuesday-plus-Wednesday checkout failed inside its own
transaction despite having no existing active registration. Both rows rolled
back, so an empty admin attendee search did not disprove the conflict.

**How to apply:** Review ordinary, funnel and allocation writers together.
Duplicate protection belongs to the same attendee/event/ticket; unknown legacy
ticket coverage must remain conservative until explicitly reviewed. Preserve
each ticket's tracks-AND-days rule before combining entitlements, never the
cross-product of several tickets' tracks and days. Session-specific consumers
must not treat another day's entitlement as a second identity match.

Schema correction, live release and recovery of an already-submitted order
require separate operational consideration.

**Why:** Removing the old constraint can make existing recovery workers finish
a payable order automatically, which can subsequently create invoices and
send confirmations even if the schema migration contains no provider calls.
A submitted non-card order cannot be assumed releasable through card-only
release logic.

**How to apply:** Obtain explicit approval for a controlled rollout/recovery,
coordinate existing worker controls and retain the original immutable order.
Never retry payment, discard the submitted order or invoke a reservation page
as a supposedly read-only diagnostic.

During the complex-ticket rollout the owner explicitly chose to keep the
already-submitted orders held, rather than let schema installation recover them.
Treat their release as a separate approval; a later application deployment is
not permission to release them.

**Why:** Checkout status polling can finalize an existing order independently
of scheduled worker admission. A worker-only pause or recovery delay is not
sufficient protection against invoices and confirmations.

**How to apply:** Enforce an order-specific database state-transition hold,
retain the original financial snapshot and record any approved release.
Keep other orders and global checkout operating normally where possible.
