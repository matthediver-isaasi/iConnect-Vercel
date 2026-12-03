# Leadership Conference 2027 — dietary/access form link diagnosis

Read-only checks against the production database on 2026-12-03 for event
`6ffbefa9-7d56-4d1b-9c58-fafb30b11bfa` (GFI). No data was changed.

## Findings

| Question | Answer |
| --- | --- |
| Event type | Regular event (`event` table, `is_complex = false`), 11–13 Jan 2027. Not a multi-session (complex) event; no agenda items. 185 active bookings. |
| Confirmation templates | One enabled `booking_confirmation` email (`c17657a9-…`, last edited 2026-11-16). No funnel confirmation snapshots exist for this event. |
| Booking placeholder in the form link? | **No.** The template links to `https://www.graduatefutures.org/FormView?slug=leadership-2027-dietary-access` with no `{{booking_id}}` / `[[booking.id]]` anywhere in the body. |
| Form linked event / prefill | `leadership-2027-dietary-access` is active, `prefill_source = booking`, `is_event_related = true`, linked to **this** event (not last year's). `require_authentication` is currently `false` (the tenant's workaround). |
| What was actually sent | 39 tracked confirmations (27 Nov – 2 Dec 2026, ordinary confirmation path). Ordinary sends do not store envelopes, but rendering copies template hrefs unchanged, so every one linked to the bare URL above without a booking ID. |

## Cause

The link never carried the booking. With login required, the form then tried
to find the signed-in member's booking for the linked event by attendee email
or booker. That fails for attendees who signed in with a different email from
the one on their booking: 60 of the 185 active bookings were made by another
member, and 41 attendee emails have no member record with that address.
Stale event linking and multi-session lookup are **not** the cause here.

## What changed in code

- Confirmation (including funnel and resend), reminder and follow-up emails now
  append the recipient's booking ID to links on the tenant's own domains that
  point at an active booking-prefill form linked to the email's event
  (`/FormView?slug=…` and `/{slug}`). Links that already carry `booking_id` are
  unchanged.
- An explicit `booking_id` for a multi-session event booking now prefills.
- The event email editor lists `{{booking_id}}` and warns when a booking-form
  link has no booking ID.

## Recommended edits (for the tenant or an admin)

1. Optionally change the template link to
   `https://www.graduatefutures.org/FormView?slug=leadership-2027-dietary-access&booking_id={{booking_id}}`.
   After this release the ID is added automatically, so this only makes it explicit.
2. Once the release is live, turn the form's login requirement back on if
   submissions should be tied to signed-in members. The booking ID never bypasses login.
3. Confirmations already sent keep the old link; resending a confirmation produces the new link.
