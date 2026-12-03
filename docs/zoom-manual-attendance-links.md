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
- Bookers are registered with Zoom automatically only for a meeting/webinar linked to the
  whole event, and for complex-event webinar sessions. Agenda-item meetings are not
  registered, so switching them to registration would block unregistered attendees.

## Installation
`supabase/migrations/202712120001_attendance_manual_match.sql`
(SHA-256 `4b2786176f4c5aa79d9180f53d78b6ef9cd7f5e665d13f523615d6dd8e840e6f`).
Rolled-back rehearsal on DEST passed (2 triggers, RLS on). Not installed until the owner
approves. Until installed, the panel cannot load or save links.

## Tests
- `node --test api/zoom/attendance-links.test.mjs client/src/lib/zoomRegistrationSetting.test.js`
- `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/202712120001_attendance_manual_match.test.mjs`
