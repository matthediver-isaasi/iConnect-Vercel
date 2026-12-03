# Manual Zoom attendance links

## Problem
When a Zoom meeting has **Require Registration** off, Zoom's participant report gives no
email or registrant ID for most guests. Automatic matching uses only email or registrant
ID, so those participants stay unmatched and every booking is recorded as absent.

## What admins can do
In the Event Registration Report, with one event selected, the **Unmatched Zoom
participants** panel lists each tracked Zoom meeting (event or agenda item) with:

- unmatched participants, grouped by display name (each Zoom rejoin is its own
  participant, so one person can have several joins), with minutes and join/leave times;
- a booking picker for each group. An exact, unique full-name match is pre-selected as
  a **suggestion only**; nothing is linked until an admin clicks Link;
- linked groups, with who linked them and when, and an **Undo** button;
- **Recalculate**, which rebuilds results from stored Zoom data if an earlier
  recalculation failed.

Sync messages say "N Zoom participants could not be matched".

## Rules
- Links are stored in `attendance_manual_match` (service-only, RLS on) by Zoom
  participant reference. Evidence is immutable; undo records who/when
  (`unlink_reason = 'admin_undo'`) instead of deleting. One active link per participant.
- Links never override automatic email/registrant matches; they apply only to
  participants left as `provider:` keys.
- Outcomes are rebuilt from stored intervals (no Zoom call) and published only through
  `replace_attendance_report_snapshot`, so CPD, certificates and workflows follow the
  normal transition outbox. Owner decision: award CPD as usual.
- Later Zoom syncs re-apply active links.
- Access: admin plus the Event Registration Report feature (`events.event-report`).

## Preventing a repeat
- New Zoom meetings in Zoom Provisioning default to Require Registration **off** (unchanged),
  but the form explains the consequence; the meeting/webinar lists show a Registration
  Required/Off badge, a filter, and a count of upcoming meetings with registration off.
- Attendance policy editors (event and agenda item) warn when attendance tracking uses a
  linked Zoom meeting with registration off.
- Bookers are registered with Zoom automatically for a meeting/webinar linked to the whole
  event, for complex-event webinar sessions, and for training agenda-item meetings/webinars
  (see below). Registration is only ever used when Require Registration is already on in
  Zoom; booking flows never change a meeting's settings.

## Agenda-item registration
When a simple-event booking is confirmed (`createBooking` program registrations and
`createOneOffEventBooking`), `api/_lib/bookingAgendaZoom.js` registers each confirmed booker
with every Zoom meeting/webinar linked to the event's agenda items whose live Zoom setting
requires registration. It runs after the booking commits and before confirmation emails,
whose agenda schedule then shows each attendee's personal join link
(`api/_lib/eventEmailZoomLinks.js`). Ended one-off meetings and registration-off meetings
get no provider writes; existing Zoom registrations are adopted, not duplicated.

- Registrant IDs are stored per booking and agenda item in
  `booking_agenda_zoom_registration`; attendance sync for an agenda item matches on that
  ID (never the whole-event registrant ID), falling back to email.
- Cancellation (`bookingCancellation.js`, group approval) cancels the booker's agenda
  registrations unless another confirmed booking of the event uses the same email, and
  marks stored rows `cancelled_at`.
- An approved transfer cancels the original attendee and registers the new one.
- Bookings confirmed before registration was turned on are not registered retroactively;
  turn registration on before bookings open.
- Failures are logged as "Agenda Zoom registration needs reconciliation" and never block
  the booking.

Migration `supabase/migrations/202712130001_booking_agenda_zoom_registration.sql` needs owner
approval to install. Until it is installed, bookers are still registered with Zoom and
matched by email; only the stored registrant ID is missing.

## Installation
`supabase/migrations/202712120001_attendance_manual_match.sql`
(SHA-256 `a5fa4a4f7e52b355d1ae272d90e44cad9c497d32098d00956240ad67cf5057ce`).
Owner-approved and installed on DEST on 2026-12-03 (managed migrations `20261203100413`
`attendance_manual_match` and `attendance_manual_match_service_grants`), after a rolled-back
rehearsal. Verified: RLS on, 2 enabled triggers, service_role SELECT/INSERT/UPDATE only.
Do not replay. Outbox baseline before any live linking (2026-12-03): CPD badge 2279,
CPD points 2086, attendance transitions 289. Owner chose to leave the 33 upcoming GFI
meetings unchanged.

## Tests
- `node --test api/zoom/attendance-links.test.mjs client/src/lib/zoomRegistrationSetting.test.js`
- `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/202712120001_attendance_manual_match.test.mjs`
