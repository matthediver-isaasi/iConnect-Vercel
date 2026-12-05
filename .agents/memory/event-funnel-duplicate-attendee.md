---
name: Funnel duplicate attendee at finalization
description: Complex-event one-email-per-event uniqueness must be checked before reserving; submitted non-card orders cannot be released.
---
Complex events have a DB unique index on (tenant, event, lower(attendee_email)) for confirmed/pending bookings. The funnel finalizer inserts bookings and hits 23505 if the attendee is already booked, which retries forever.

**Why:** on 2026-12-02 a BNMS account (invoice) order at a staged checkout stuck at "Checkout needs checking": the purchaser already had a confirmed booking for the same event. The live release RPC only releases card orders, so a submitted account order that cannot finalize stays payable with its hold until a DB-level fix (needs owner approval).

**How to apply:** the selection resolver now rejects already-registered/duplicated attendees for complex events before reserving; the finalizer maps 23505 to ALREADY_REGISTERED (409). Any new path that creates funnel bookings must run the same check up front.

The approved same-event day-ticket add-on flow can conflict with this historical
one-registration-per-event rule inside a single checkout, even when there is no
existing active registration. Both attempted registrations roll back, leaving
the admin event list empty and the submitted order unresolved.

**Why:** A read-only investigation of a Tuesday-plus-Wednesday checkout confirmed
two distinct ticket registrations for one attendee in its immutable order
snapshot, no active existing booking and no committed order-booking rows.

**How to apply:** Check all registrations within the original checkout, not just
existing bookings. Do not retry payment, discard the submitted order or remove
duplicate protection indiscriminately. Supporting multiple day tickets requires
an explicitly reviewed booking-identity/database change and separate recovery
of the original order.

Treat this as a complex multi-track event booking-model issue, not a
funnel-only exception.

**Why:** The owner explicitly clarified that multiple day tickets belong to a
complex multi-track event and the correction may affect more than funnels.

**How to apply:** Review ordinary and funnel booking writers and all consumers
of attendee identity before changing uniqueness. Preserve each ticket's
tracks-AND-days coverage; do not combine tracks and dates independently and
thereby grant unintended sessions. Include capacity, session check-in/QR,
web/mobile attendee lists, badges, reporting, billing and per-ticket
cancellation in the compatibility review. This scope clarification does not
authorize a live migration or recovery operation.
