# Mobile handoff: one QR per attendee ticket

## Full rendered badge presentation

The optional [delegate badge preview contract](DELEGATE-BADGE-PREVIEW.md)
renders the existing booking-QR-v1 identity within the published event badge.
It never prepares a QR. Keep this document's explicit preparation and allocation
rules, and retain the existing QR ticket as the clearly labelled fallback.

**Status: backend/web source implemented; DEST migration installed and verified
on 6 December 2026. Matching application deployment and native rollout remain
outstanding; this installation did not deploy either app.**
Do not enable this flow until the relevant server returns literal `bookingQrV1: true`.
Native builds and publishing remain the responsibility of the separate mobile project.

## Delegate tickets and badges

Continue using authenticated `/api/mobile/conference`.

- GET `action=agenda&eventType=simple|complex&eventId=<uuid>` adds
  `data.bookingQrV1` and `data.bookingTickets: DelegateTicket[]`.
- GET `action=home` adds `data.bookingQrV1`; on a supporting backend its
  `todayTickets` contains booking tickets, not separate complex-session codes.
- POST `{action:"prepare-ticket",eventType,bookingId}` returns
  `data.bookingQrV1`, `data.bookingTickets` and the legacy `data.tickets`.
- `bookingTickets` contains one own confirmed attendee ticket per booking,
  with `sessionId:null` and the existing `qr:{status,payload}` structure.
  Encode `qr.payload` exactly as supplied. Never use a booking UUID/reference,
  image URL or invented code. Null/missing payload is not a scannable ticket.
- `not_prepared`: prepare once per booking, coalescing requests, then replace
  from the POST response or refetch the agenda. `not_available`: no preparation.
- Main cards, agenda cards and the opened delegate badge all use the SAME
  booking ticket QR. Agenda session IDs no longer choose a different code.
- The old `tickets` array is retained for compatibility and contains legacy
  complex session codes; do not select from it once `bookingQrV1 === true`.
- Multiple owned bookings for the same session remain distinct tickets;
  choose the booking, never arbitrarily take the first token.
- Clear viewer/tenant/environment-scoped caches on logout or tenant change.
  Never log tokens, send them to analytics, or put them in shared caches.

## Staff scan context

Use existing desk authentication and permission; this does not grant delegates
staff access.

GET `/api/admin/event-checkin?action=scan-options&eventType=complex&eventId=<uuid>`
returns:

```json
{
  "data": {
    "bookingQrV1": true,
    "event": {"id":"<event-id>","type":"complex","title":"<event-title>"},
    "modes":["arrival","session"],
    "sessions":[{"id":"<session-id>","title":"<session-title>","start_time":"<ISO>","end_time":"<ISO>","location":null}]
  }
}
```

For simple events `modes` contains only `arrival` and `sessions` is empty.
Only in-person sessions are selectable. False capability means keep the old
flow, not send new parameters that an older backend could ignore.

After selecting the event, offer General arrival or Session check-in. Session
mode requires a session. Keep mode/session visible and selected between scans,
but clear it when event/tenant/environment changes. Do not let scanning an
attendee token silently switch the staff-selected event or session.

GET `/api/admin/event-checkin?token=<redacted>&eventType=complex&eventId=<uuid>&scanMode=arrival`
resolves general arrival. For session mode also send
`scanMode=session&sessionId=<uuid>`.

POST `/api/admin/event-checkin`:

```json
{
  "action":"mark",
  "token":"<REDACTED_TICKET_TOKEN>",
  "eventType":"complex",
  "eventId":"<event-id>",
  "scanMode":"session",
  "sessionId":"<session-id>"
}
```

Arrival sends `scanMode:"arrival"` with no sessionId.
Responses retain `{data,alreadyCheckedIn,print?}` and add
`data.bookingId` and `data.scanContext:{eventType,eventId,mode,sessionId}`.
`data.session` is null for arrival and populated for session mode.
`data.checkedInAt` and `alreadyCheckedIn` always describe the chosen context.
Repeat scans preserve original timestamps and do not duplicate attendance.
Successful session check-in establishes general arrival atomically if absent.
Arrival never marks sessions. Session undo does not undo arrival; arrival undo
does not erase session attendance. Undo uses the same context plus required
`reason`.

Send the same context for both resolve and mark; show the chosen session in the
confirmation. Treat 400 as invalid/missing context, 404 as unknown or mismatched
event/ticket, 409 as ineligible/session-code mismatch, and 503 as unavailable.
Never fall back to arrival after a failed session scan.

Existing session-bound QR codes remain accepted only for their original
session when a session context is selected. They may be used to identify the
booking for an explicit general-arrival scan. With no explicit context they
retain legacy session behaviour, never silently target another session.
New booking codes require explicit context for mutation.

## Lists, counts and printing

GET the dashboard with `eventId,eventType,scanMode=arrival` for unique booking
arrival rows/counts. Session mode also requires `sessionId`; counts then describe
that session. `data.attendees[].token` is the booking QR on the new flow.
Keep search input/focus stable across background refreshes.
Arrival records are private and not directly subscribable from the app. Quietly
poll the selected arrival dashboard every five seconds while foregrounded,
stop in the background, and resync on return. Retain existing session live
updates; never remove filters or remount the search input when data refreshes.

Existing analytics retains its documented session-checkin counting policy for
complex events; use the explicit arrival dashboard counts for arrived people.
Do not relabel session scan totals as unique arrivals.

Existing print-preview/print-badge APIs and selected station handling remain.
Print once at arrival; never automatically reprint on each later session scan.
Explicit reprints remain available. Printing outcome remains independent of a
successful attendance mark. Delegate badge display must use the booking QR,
not the legacy first-session code.

## Native acceptance checklist

1. One complex ticket produces one QR across main card, every agenda card and badge.
2. Arrival scan increments arrivals once and creates no session attendance.
3. The same code scans into two entitled sessions; repeats show Already checked in.
4. First scan at a session also establishes arrival once.
5. Wrong event, online session, excluded track/day, cancelled ticket and missing
   context cannot record attendance. A delegate cannot retrieve a ticket
   transferred away from their account; scans identify the ticket's CURRENT
   attendee, not a name cached on the device.
6. Existing printed session codes cannot check in to a different selected session.
7. Session/arrival undo remain independent; no automatic repeated badge printing.
8. Older backend never receives the new flow; auth and desk permission remain enforced.

All examples are placeholders, not real tokens or live-response evidence.
