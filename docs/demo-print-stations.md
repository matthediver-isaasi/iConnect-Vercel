# Demo Print Stations

## Purpose and setup

Demo stations are **preview-only**, event-scoped stations for showing badge layouts without a printer or paired Print Hub.

1. On `/PrintStations`, choose the event and select **Add demo station**.
2. Enter a name and choose a published badge template, or use the event’s default template.
3. Save, then select **Preview badge** on the Demo card.

The preview uses fictional sample details and a non-admission QR payload. A Demo station can be edited, enabled/disabled, deleted, and selected using its desk QR. Its mode cannot be changed into a hardware station, or vice versa: create a separate station instead.

**Demo mode does not sandbox the whole event.** Scanning/marking an attendee still records real attendance, and creating/editing an attendee or manual badge still saves those changes. Only hardware printing is suppressed. Use a demonstration event and fictional attendees when demonstrating those workflows.

## Admin API

Existing authentication, tenant scoping and `events.print-stations` access apply.

```http
POST /api/print-stations?action=station-save
Content-Type: application/json

{
  "eventType": "simple",
  "eventId": "<event UUID>",
  "name": "Client demo",
  "enabled": true,
  "isDemo": true,
  "badgeTemplateId": "<published template UUID>"
}
```

`eventType` also accepts `complex`. `badgeTemplateId: null` uses the event default. Existing station-save response is retained; its `data.station` adds `isDemo: boolean`. Omit mode when editing; changing it returns 409. The internal reserved `printerConfig.is_demo` property is not accepted as a public setter.

```http
POST /api/print-stations?action=demo-preview
Content-Type: application/json

{"stationId":"<Demo station UUID>"}
```

```json
{
  "data": {
    "isDemo": true,
    "station": {"id":"<station UUID>","name":"Client demo"},
    "badge": {
      "imageDataUrl":"<data:image/png;base64,...>",
      "widthMm":90,
      "heightMm":55
    },
    "message":"Demo only — nothing will print."
  }
}
```

The endpoint renders the current published station template (or event default), including assets, using the normal badge renderer at 150 DPI. It does not require event badge printing to be enabled for this sample preview. No job, idempotency receipt, attendee, attendance, printed timestamp or hardware request is created. Ordinary disabled stations, non-Demo stations, unpublished/missing templates and inaccessible station IDs fail explicitly.

## Check-in/mobile additions

Existing `/api/admin/event-checkin` station-list and desk-QR responses add `station.isDemo` (and `stations[].isDemo`). A Demo station deliberately retains `hubStatus: "offline"`; there is no fabricated online hub or ready printer. Clients must prefer the literal `isDemo === true` label over hardware warnings.

- Successful `mark` with a Demo station returns printing separately as:
  `print: {outcome: "demo", isDemo: true, job: null, message: "Demo only — nothing will print. Use the badge preview."}`.
- Both automatic and deferred/manual check-in paths suppress printing. Attendance is still recorded normally.
- Existing `print-preview` and attendee/manual `badge-preview` expose top-level `isDemo: true`, `canPrint: false`. The scan-token preview also adds `station.isDemo`. These previews still require the existing event badge-print settings and normal attendee eligibility.
- Do not enable Confirm and print, poll for a job, report Printed, or increment a printed count for a demo preview. Native clients need to consume these additive fields; the backend does not update the separately maintained mobile UI.
- Attempts to submit real print/test/reprint actions to a Demo station are rejected (409, `DEMO_STATION` where checked in application code). Retrying/moving a job into a Demo station is also blocked at the database boundary; no fake job is returned.
- Existing booking/session QR and admission rules are unchanged.

## Storage and hardware safeguards

The marker is the literal JSON boolean `print_station.printer_config.is_demo = true`; no column or fake hub is added. Existing tenant/event ownership, station-save audit records and realtime signals remain in force.

Migration `supabase/migrations/202712240001_demo_print_stations.sql`:

- Refuses installation if the reserved metadata key already exists; inspect instead of silently converting existing desks.
- Adds immutable-mode/no-hardware guards on station writes.
- Rejects inserting/reassigning any print job to a Demo station, including legacy servers, retries, manual badges and direct service writes.
- Does not add locks to ordinary job status updates.
- Adds service-only `print_demo_stations_ready()` for creation gating.
- Does not modify existing rows, RPC definitions, grants or hardware credentials.

Before installation, creating a Demo station fails safely with HTTP 503 `DEMO_STATIONS_NOT_READY`. Normal station creation is unaffected. A missing published template returns `NO_TEMPLATE`; enabling event printing alone does not publish a template.

**Rollout:** owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`, `iconn-multi-tenant`) on 2026-12-06 as managed migration `20261206145023` (`demo_print_stations`). Source SHA-256: `48b9c47b2ad9158bc510e0ee1e16e91aaeb13ecacd9a8f81719d0941a97e6a8c`. **Do not replay. SOURCE was untouched.** The matching web/backend release is still required; no deployment, real check-in or print request was performed.

The actual-target rollback rehearsal passed, and a subsequent independent query confirmed both functions and migration history were still absent before installation. The guarded install used a transaction, an advisory lock, a 3-second lock timeout and a 30-second statement timeout. In-transaction fingerprints verified that all existing station/job rows, existing print-function definitions/owners/grants and pre-existing station/job triggers were unchanged.

Post-install verification confirmed both enabled safety triggers, SECURITY DEFINER functions with the pinned `pg_catalog, public` path, no direct execution of the trigger helper by application roles, and service-only readiness returning literal `true` as `service_role`. Function-body MD5s: guard `01feb66baf50026638ab9e4ce2bdea39`, readiness `2183d981a469970265c5829622a40f71`. Existing row counts remained one station and one print job; no Demo station was created as part of installation.

## Verification

```bash
node scripts/run-regression-suite.mjs print-stations
node scripts/run-regression-suite.mjs attendee-badges
node --test tests/print-stations-checkin.browser.test.mjs
```

Database checks run on disposable local PostgreSQL. Browser checks mount real components with intercepted fixture APIs, covering Demo creation, immutable edit mode, no hub selector, sample preview, errors, narrow layouts and existing hardware flows. They do not verify an authenticated live tenant; local preview currently encounters the pre-existing tenant-not-found configuration.
