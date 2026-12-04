# Badge printing in the check-in app — API contract and behaviour

The app never talks to printers or Print Hubs. It only calls iConnect, which
owns check-in, print jobs and hub delivery (brief sections 11–13, 42–43, 48).

**Status:** the original printing flow is implemented on both sides. The
preview-first server additions below are implemented in this repository;
they are available on a deployed host only after that host receives this code.
The separate mobile project owns the native preview UI.
Until the print station database migration is installed, the server answers
"printing unavailable" and the app behaves exactly as before (no print UI).

## Preview-first flow

The mobile app currently targets `https://dev.iconn.app`, which Vercel maps to
the `mobapp` preview branch. Deploy this backend code to that branch/alias;
publishing a different web host does not update it. No additional migration is
needed beyond the existing Print Stations schema. `SESSION_SECRET` must be
configured on the backend (never in the mobile app).

All requests below use the same staff bearer authentication and
`events.event-checkin` authorization as the original flow. Images and receipts
are private, `no-store`; do not persist them, log them or use shared caches.

1. Load `GET /api/admin/event-checkin?action=print-stations&eventId=…&eventType=simple|complex`.
   Its existing `data.badgePrinting` and `data.stations` are unchanged. The
   additive `data.capabilities.badgePreviewV1` is `true` when this backend
   supports preview-first printing and its signing secret is configured.
   Require literal `true` before using this flow. Older backends may ignore an
   unknown deferral flag and automatically print.
2. Check in using the existing mark request with `deferBadgePrint: true`:
   `POST { action: "mark", token, printStationId, deferBadgePrint: true }`.
   Attendance is recorded normally but this request never creates an automatic
   print job, even when event printing is automatic. Its print outcome is
   `manual` (or the existing disabled/not-eligible/no-station/error outcome).
   Without literal boolean `true`, previous behavior is preserved.
3. Open a preview with
   `POST { action: "print-preview", attendeeToken, printStationId }`.
   **Never** use a `token` field for non-mark printing actions.
   Opening a preview does not create a print job or change attendance.
   The server uses the station's published template, falling back to the
   event's default published template, and resolves attendee fields server-side.

   ```ts
   {
     data: {
       previewKey: string; // opaque signed receipt, expires in five minutes
       expiresAt: string;  // ISO UTC
       attendeeName: string;
       station: { id: string; name: string };
       badge: {
         imageDataUrl: string; // complete badge PNG, preserve aspect ratio
         printerOutputImageDataUrl: string | null;
         widthMm: number;
         heightMm: number;
         outputMode: "full_badge" | "variable_only";
       };
       existingJob: PrintJob | null;
       canPrint: boolean;
     }
   }
   ```

   When `outputMode` is `variable_only`, explain that variable details print
   onto preprinted stock and offer the actual `printerOutputImageDataUrl`.
   If a first-print job already exists, `canPrint` is false and the preview
   displays the latest job's retained payload, not a newly edited template.
   Use the existing explicit retry/reprint controls; do not make a duplicate
   first print. Offline/unassigned hubs retain the existing queue semantics;
   `canPrint` does not promise that a physical printer is online.
4. The printer-icon CTA submits
   `POST { action: "print-badge", attendeeToken, printStationId, previewKey }`.
   Accept HTTP 200 (existing job) or 201 (new job), both `{ data: PrintJob }`.
   The backend re-resolves authoritative data, validates the receipt against
   the payload, tenant, token, event/attendee, station, hub/config and copies,
   then submits that same validated payload without a second rebuild.
   The original first-print idempotency key is preserved across both flows.
   Clients without a `previewKey` retain the existing manual-print behavior.

   A changed/expired/tampered receipt fails with HTTP 409:
   ```json
   {
     "error": "Badge preview has changed or expired. Refresh the preview.",
     "code": "BADGE_PREVIEW_STALE"
   }
   ```
   Refresh the image and require another operator tap; refreshing must not
   print. Disabled printing/stations and other eligibility/configuration
   failures retain their existing errors. Changing station/attendee discards
   the preview. Disable submission in flight and ignore late responses after
   Scan next. If submission times out, resolve the attendee's latest job
   before offering any further action; do not blindly resubmit.
5. Poll the existing `GET ?action=print-job&jobId=…` while foregrounded/relevant,
   at the existing two-second interval and bounded timeout.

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
