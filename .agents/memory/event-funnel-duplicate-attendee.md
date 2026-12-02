---
name: Funnel duplicate attendee at finalization
description: Complex-event one-email-per-event uniqueness must be checked before reserving; submitted non-card orders cannot be released.
---
Complex events have a DB unique index on (tenant, event, lower(attendee_email)) for confirmed/pending bookings. The funnel finalizer inserts bookings and hits 23505 if the attendee is already booked, which retries forever.

**Why:** on 2026-12-02 a BNMS account (invoice) order at a staged checkout stuck at "Checkout needs checking": the purchaser already had a confirmed booking for the same event. The live release RPC only releases card orders, so a submitted account order that cannot finalize stays payable with its hold until a DB-level fix (needs owner approval).

**How to apply:** the selection resolver now rejects already-registered/duplicated attendees for complex events before reserving; the finalizer maps 23505 to ALREADY_REGISTERED (409). Any new path that creates funnel bookings must run the same check up front.
