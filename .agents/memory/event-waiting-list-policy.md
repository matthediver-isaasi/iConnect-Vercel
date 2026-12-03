---
name: Event waiting-list policy
description: Interest-only scope, shared My Tickets access and payment/report separation.
---

Waiting lists express interest, never reserve a place. Support members and
colleagues across all event types, retaining advertised prices and choices.
Use My Tickets permissions, not a new permission.

Waiting-list joins must not display or require booking terms or Code of Conduct acceptance, even when enabled for confirmed bookings.

**Why:** The owner explicitly distinguishes expressing interest from accepting a place at an event.

**How to apply:** Exempt only waiting-list checkout and its dedicated endpoint. Keep confirmed-booking enforcement, attendee validation, assigned access and separate third-party consent unchanged.

Owner-approved historical guest imports may exist without a member booker or
attendee account. Do not create accounts, invent an administrator as booker, or
automatically attach a later matching member to make these records fit the
member self-service flow. Historical confirmed bookings stay unchanged.

**Why:** The owner explicitly approved importing unmatched guest interest while
prohibiting downstream emails and flows. Import permission is not public guest
signup, account creation, historical conversion, or new ownership authority.

**How to apply:** Retain source evidence, import identity and idempotency; treat
null owners as no access using null-safe permission comparisons. Import only to
interest storage; any later ownership or booking conversion needs separate scope.

**Why:** The owner's brief explicitly excludes ranking, promotion, allocation,
automatic conversion and payment collection.

**How to apply:** Reuse selection UI, but keep interest records separate from
booking/payment/attendance consumers. Withdrawal must remove eligibility from
prepared communications too, without changing unrelated bookings or marketing
consent. Preserve explicit individual versus whole-registration withdrawal.

On event cards, waiting-list mode replaces the attendee metric with active people/entries, not registration groups. The administrative list follows existing event-attendee viewing permissions; My Tickets keeps its separate member permission.

**Why:** The owner wants one card action reflecting the event's current mode, without adding permissions or treating interest as a booking.

**How to apply:** Preserve this distinction when extending counts, exports or administrative actions. Booking mutations must never accept waiting-list entries.

Public guest self-service joins (`guest_self`) are separate from historical
guest imports: one attendee (themselves) per join, only for tickets the
guest-booking audience rule allows, and managed solely by a hashed, expiring
emailed removal token. Never give guests accounts or a portal, and never let a
retry re-send a link whose confirmation email was already delivered.

**Why:** The approved scope allowed public interest for guest-bookable tickets
only; the removal link is the guest's single management credential.

**How to apply:** Reuse the shared guest-ticket helper on client and server;
keep member and import paths/constraints unchanged when extending guest flows.

Registration-report discovery must include TBC interest events, and person
searches must find waiting-list entries without requiring an event selection.
Keep those results in a separate interest section, never in booked places,
attendance or financial totals.

**Why:** The owner requested this after a successfully emailed guest sign-up
could not be found by either event name or email in the registration report.
The earlier TBC exclusion protected reporting totals, not event discovery.

**How to apply:** Apply shared report filters to interest independently of
bookings; retain TBC booking exclusions and never infer booking entitlement
from a waiting-list match.
