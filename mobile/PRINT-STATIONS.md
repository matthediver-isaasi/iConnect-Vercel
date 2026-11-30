# Badge printing in the check-in app — API contract and behaviour

The app never talks to printers or Print Hubs. It only calls iConnect, which
owns check-in, print jobs and hub delivery (brief sections 11–13, 42–43, 48).

**Status:** both sides are implemented (server: `api/_lib/checkinPrint.js`).
Until the print station database migration is installed, the server answers
"printing unavailable" and the app behaves exactly as before (no print UI).

## Endpoints

All requests use the existing `/api/admin/event-checkin` endpoint with the
staff bearer session (`Authorization: Bearer …`) and the existing
`events.event-checkin` permission. Station QR codes carry no credentials.

| Purpose | Request | Success response (`200`) |
| --- | --- | --- |
| Settings + stations | `GET ?action=print-stations&eventId=&eventType=simple\|complex` | `{ data: { badgePrinting: Settings, stations: Station[] } }` |
| Resolve desk QR | `GET ?action=print-station-qr&code=<code>` | `{ data: { station: Station, eventId, eventType, eventTitle } }` |
| Check in + print | `POST { action: 'mark', token, printStationId? }` | existing `{ data, alreadyCheckedIn }` **plus** `print: CheckinPrint` |
| Job status (polled) | `GET ?action=print-job&jobId=` | `{ data: Job }` |
| Live updates (optional) | `GET ?action=print-realtime-token&eventId=&eventType=` | `{ data: { supabaseUrl, apiKey, accessToken, expiresAt, refreshAfterSeconds, subscription } }` or `503 REALTIME_UNAVAILABLE`. Subscribe to `subscription` (ids-only wake-ups for this event) and reload via the endpoints above; keep polling as the fallback. |
| Retry failed job | `POST { action: 'print-retry', jobId, printStationId? }` | `{ data: Job }` |
| Reprint | `POST { action: 'print-reprint', jobId, mode: 'original'\|'current', reason?, printStationId? }` | `{ data: Job }` (new linked job) |
| Manual Print Badge | `POST { action: 'print-badge', attendeeToken, printStationId }` | `{ data: Job }` |

Attendee resolve (`GET ?token=`) may also include `data.print.latestJob: Job`
so already-checked-in attendees show their badge state and Reprint.

```ts
Settings = { enabled: boolean; trigger: 'automatic' | 'manual'; requireStation: boolean;
             allowReprints: boolean; defaultCopies: number }
Station  = { id; name; description?; enabled?; hubStatus: 'online' | 'degraded' | 'offline';
             hubLastSeenAt?; printerStatus?; printerStatusLabel?; queueCount?; templateName?;
             credentialActive?: boolean | null /* false = hub access revoked, cannot print */ }
Job      = { id; status: CREATED | QUEUED | DISPATCHED | RECEIVED_BY_HUB | PRINTING | PRINTED |
             RETRY_WAITING | FAILED | CANCELLED; stationId?; stationName?; isReprint?;
             lastErrorMessage?; updatedAt? }
CheckinPrint = { outcome: 'job_created' | 'existing_job' | 'disabled' | 'no_station' |
                 'not_eligible' | 'manual' | 'error'; job?: Job | null; message? }
```

Only enabled stations should be returned; the app also drops `enabled: false`.

### Compatibility rules the backend must keep

- **Print actions never send `token`.** The current server treats any POST
  carrying `token` without a recognised action as a mark. Print requests use
  `attendeeToken`/`jobId`, so an older server rejects them (`400`) instead of
  checking someone in. Do not add `token` to these bodies.
- An older server answers `?action=print-stations&eventId=` with the attendance
  dashboard. The app requires `data.badgePrinting` and treats anything else
  (or `400`/`404`) as "printing unavailable", then skips every print screen.
- `mark` must succeed and return `data` even if job creation fails; report
  that as `print.outcome = 'error'`. A print problem must never be an HTTP error
  on `mark`.
- Retry/reprint/print may receive a different `printStationId` from the job's
  original station after staff choose another station.

## QR codes

| Kind | Payload |
| --- | --- |
| Attendee (unchanged) | `https://<host>/EventCheckIn?token=<token>` or bare token |
| Desk Print Station | `https://<host>/EventCheckIn?station=<code>` or `iconn-station:<code>` |

`<code>` is the station's QR identifier: 4–128 characters of `A–Z a–z 0–9 _ -`.
A payload with both `token` and `station` is rejected. A station code is never
sent as a check-in.

## App behaviour

1. Event (and session) → **Print Station** step. Skipped automatically when
   printing is unavailable or off. Shows enabled stations with hub status, last
   seen, printer status and queue. The remembered station is preselected.
   "Check in without printing" appears only when a station is not required.
2. The choice is stored on the device per organisation + event (SecureStore).
3. Scanner header shows the station and its live status (10 s refresh) with
   **Change**. If the event requires a station and none is selected, attendee
   codes are refused (nobody is checked in) until a station is chosen or a desk
   code is scanned. The requirement is re-checked immediately before **Mark
   attended**, so a station removed meanwhile blocks the mark. If the settings
   request fails before ever loading, check-in is paused (with Retry) rather
   than assumed to have no printing; only a confirmed "printing unavailable"
   answer lets the app behave as before.
7. Every async result (resolve, mark, undo, print, retry, reprint) is applied
   only to the scan it started from; after **Scan next**, a late response for
   the previous attendee is discarded.
4. Scanning a desk code for the same event selects that station and confirms
   it; a code for another event or a disabled station leaves the selection
   unchanged.
5. After **Mark attended**, the result shows the check-in first ("Jane Smith
   checked in.") and the badge separately (printed / printing / queued — printer
   currently busy / queued — printer temporarily unavailable / needs attention).
   Unfinished jobs are polled every 2 s for up to 3 minutes; then a Refresh link.
6. Badge actions: Retry (failed), Reprint (when allowed: Original or Current
   details, optional reason), Print badge (manual trigger, or no job yet), and
   Choose another station. Errors from these stay in the badge panel and state
   that the check-in is not affected.

## Tests

`node --test tests/print-station.test.mjs` (from `mobile/`) covers QR
classification, payload normalisation, status wording/actions, check-in
gating and discarding of late responses after Scan next.
Device test steps are in [release/VERIFICATION.md](release/VERIFICATION.md).
