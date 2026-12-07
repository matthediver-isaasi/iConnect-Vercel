---
name: Event deletion of shared-checkout registrations
description: How event deletion must handle Event Funnel shared-checkout bookings (guard, authority, idempotency).
---
Event deletion must route funnel-owned bookings through the allocation-aware cancellation approval (one operation per checkout, full default amounts), never the legacy per-booking path, and must only select the deleted event's registrations.

**Why:** the legacy path refuses funnel bookings and left events stuck in 'cancelling'; the funnel financial guard also blocks clearing booking.event_id (FK ON DELETE SET NULL fires it too), so deleting the event row fails PT409 unless the guard allows detaching cancelled funnel registrations of a 'cancelling'/removed event.

**How to apply:**
- Request rows for funnel bookings must be inserted 'pending'; reuse them on re-run so the deterministic operation ID dedupes refunds. If all are already approved, do not call approval again (replay with a different reviewer is rejected).
- Approval needs a tenant admin with cancellation authority + same-origin JSON; Group Admins are refused before the event is locked.
- Ownership unavailable ⇒ fail closed with no side effects; reader missing (42883/PGRST202) ⇒ legacy path.
- The detach migration's SQL is hash-pinned in the funnel deployment manifest; update the hash when it changes.
