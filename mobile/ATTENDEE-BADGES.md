# Mobile handoff: attendee corrections and standalone badges

## Delegate access is separate

This document describes **staff-only badge management**. Delegates must instead
use the [Conference rendered badge contract](DELEGATE-BADGE-PREVIEW.md), which
requires neither badge-management nor Check-In Desk/printing permissions.

**Contract version:** `attendeeBadgesV1`  
**Host:** the app's configured backend, currently `https://dev.iconn.app`. Use
the relative endpoint `/api/admin/event-checkin` for every request below.
**Delivery status:** implemented in this repository and covered by isolated API,
mounted web UI and disposable PostgreSQL tests.
**Database installation:** owner-approved and installed on DEST on 4 December
2026 as managed migration `20261204214150` (`attendee_badges`). Both tables,
all four RPCs, service-only permissions and manual print-job identity were
verified. Do not replay the migration.
**Application deployment:** not performed or verified by that installation.
Do not enable native controls until capability discovery returns literal `true`
for both `attendeeBadgesV1` and `canManage` on the app's configured backend.
The native agent can start screens and fixtures against this contract now.

## Authentication and access

Use the existing staff `Authorization: Bearer <session>` header, or the web
session cookie. Never put credentials in URLs. Every action requires the
existing check-in permission and tenant context. Editing additionally requires
existing event-management authority (tenant administrator or an authorised
group event manager). CRM-linked name/title edits additionally require CRM
member-management authority. Check-in access is not CRM write authority.
The server, not the client, decides editability. Never send `token` in these
requests: that property belongs exclusively to check-in mark/undo.

## Shared identity

All new requests carry `eventType: "simple" | "complex"` and `eventId`.
An existing attendee is `{ kind: "booking" | "complex_event_booking", id }`,
where `id` is the dashboard's `bookingId`, NOT a session token or purchaser ID.
A standalone badge is `{ kind: "manual_badge", id }`. A complex booking has one
badge identity even when it appears in several session rows.

GET parameters are URL encoded; POST parameters are JSON. Success is
`{ data: ... }`; errors are `{ error: string, code?: string }`.
All responses are private/no-store.

| Action | Method | Additional parameters | `data` |
| --- | --- | --- | --- |
| `badge-capabilities` | GET | event scope | `{ attendeeBadgesV1, canManage, reason? }` |
| `badge-details` | GET | scope, kind, id | `BadgeDetails` |
| `badge-form` | GET | scope, `printStationId` | `{ fields, template, notes }` |
| `badge-manual-list` | GET | scope, `before?`, `limit?` | `{ badges: BadgeDetails[], nextBefore }` |
| `badge-history` | GET | scope, kind, id, `before?`, `jobBefore?` | `{ entries, jobs, nextBefore, nextJobBefore }` |
| `badge-save` | POST | scope, kind, id, `version`, `requestId`, `fields`, optional `printStationId`, `printAfterSave` | `SaveResult` |
| `badge-manual-create` | POST | scope, `requestId`, `fields`, `printStationId` | `SaveResult` |
| `badge-preview` | POST | scope, kind, id, `printStationId`, `mode?: "current" \| "original"`, `jobId?` | `BadgePreview` |
| `badge-print` | POST | same as preview, plus `requestId`, `previewKey` | `{ job: PrintJob, created }` |

List defaults to 25, maximum 100; retain `nextBefore` until null, never treat
an unsuccessful request as an empty list. Manual badges are deliberately
separate from the registered-attendee endpoint and statistics.
History pages contain 50 amendments and up to 100 print jobs. Follow amendment
`nextBefore` and print `nextJobBefore` independently; deduplicate retained entries
by `id` when combining pages.

## Data contracts

```ts
type Fields = {
  first_name: string; last_name: string;
  job_title: string; organisation: string;
  // Manual badges only, when used by the published template:
  "registration.designation"?: string;
};
type BadgeDetails = {
  kind: "booking" | "complex_event_booking" | "manual_badge";
  id: string; eventId: string; eventType: "simple" | "complex";
  label: "Registered attendee" | "Manual badge";
  version: string; // opaque; never manufacture or increment
  fields: Fields;
  editable: Record<string, boolean>;
  crm: { state: "linked" | "guest" | "ambiguous" | "none"; syncAllowed: boolean };
  createdAt?: string; createdBy?: string;
};
type SaveResult = {
  badge: BadgeDetails;
  requestId: string;
  print: { outcome: "not_requested" | "queued" | "error";
           job?: PrintJob; message?: string };
};
type BadgePreview = {
  previewKey: string; expiresAt: string;
  badge: { imageDataUrl: string; printerOutputImageDataUrl: string | null;
           widthMm: number; heightMm: number; outputMode: string };
  existingJob: PrintJob | null;
};
// PrintJob is the existing PRINT-STATIONS.md contract.
```

The form catalogue returns `{ key, label, editable, required }[]` and
`template: { id, name, version }`. It includes template-derived read-only
fields so staff understand what is calculated rather than editable.

## Correct a registered attendee

1. Discover capability for the selected event, then load `badge-details`.
2. Render fields using `editable`. The four supported corrections are first
   name, last name, job title and organisation text. No email, CRM affiliation,
   membership, ticket, speaker assignment or check-in fields are writable.
3. `crm.state === "linked"` means the actual attendee was matched by an exact
   tenant-scoped email, not by the booking's purchaser reference. Name/title
   changes update that member and the event attendee atomically. If CRM
   authority is absent those fields are read-only. Ambiguous identity also
   makes those fields read-only; never guess or silently save event-only.
4. Organisation is **badge text only**, including an intentional empty string;
   it never renames an organisation or changes CRM affiliation.
5. Submit only changed fields with the returned `version` and one UUID
   `requestId` per deliberate save. Omitted fields stay unchanged. An empty
   string deliberately clears a supported optional field; names require at
   least one non-empty component.

```json
{
  "action": "badge-save",
  "eventType": "simple",
  "eventId": "<event UUID>",
  "kind": "booking",
  "id": "<booking UUID>",
  "version": "<opaque version from details>",
  "requestId": "<new UUID>",
  "fields": { "job_title": "Director", "organisation": "" },
  "printAfterSave": true,
  "printStationId": "<chosen station UUID>"
}
```

Save Changes omits `printAfterSave`; Save and Reprint sets it to literal true.
The latter queues current details (a first badge when none exists, otherwise
an explicitly linked current-details reprint subject to event reprint rules).
The save is durable before printing: HTTP success with `print.outcome:"error"`
means **changes saved, badge not queued**. Do not reapply edits or claim the
save failed. Display the saved record plus the separate print outcome.

## Standalone manual badges

Load `badge-form` for the selected station to discover the published template's
fields. Create with `badge-manual-create`, a UUID requestId and fields.
Creation saves a retained record, **does not print**, and never registers,
checks in or creates a CRM member. Then preview and explicitly print it.
Show a prominent **Manual badge — not an event registration** label.

Reopen records via `badge-manual-list` and `badge-details`; edit through
`badge-save` with `kind:"manual_badge"`. Creation attribution and all amendments
remain available via `badge-history`. Use the existing job status poller.
Do not add manual badges to attendance counts, registration lists or capacity.
Manual badge QR content is non-admitting; do not route it through mark/undo.

## Preview, printing, reprinting and recovery

`badge-preview` defaults to current authoritative details and published station
template; opening it never queues anything. Use the existing complete-badge
and variable-only image presentation. `badge-print` must submit its five-minute
receipt with the identical subject/station/mode/jobId plus a fresh requestId.
It enqueues exactly the approved snapshot. A first print returns its existing
job on repeat. Reprints are linked to the original; `mode:"original"` with a
jobId previews the retained immutable original, whereas `mode:"current"`
previews corrected current details. The server rechecks reprint settings and
in-flight jobs. Keep Retry separate: existing `print-retry` remains unchanged.

Disable buttons in flight. Preserve the same requestId/body after a timeout;
retrying that exact request discovers its durable result, not another print.
Never generate a new requestId for an uncertain submission. A requestId used
with different parameters fails with `IDEMPOTENCY_CONFLICT`. A fresh intentional
reprint requires a fresh requestId and a fresh preview/confirmation.

On `409 BADGE_VERSION_CONFLICT`, reload details and let staff reconcile edits.
On `409 BADGE_PREVIEW_STALE`, refresh the image and require another tap.
On `503 BADGES_NOT_INSTALLED`, hide new controls while preserving scanning.
`401` asks staff to sign in; `403` displays the access restriction; `404`
discards an unavailable/cross-tenant subject. Never fall back to creating an
attendee, changing CRM directly, or marking attendance after any badge error.

Discard all late responses when event, station, attendee or tenant changes.
Reload details after saves and on foreground; reload the manual list after
create/edit. Existing print realtime signals remain wake-ups, not data.
Names/title can change in the CRM separately; reload/version validation protects
against overwriting those changes. Do not cache private images or audit data.

## Release and test checklist for the native agent

- Start native screens using this contract now; no Expo/SDK upgrade is needed.
- Backend readiness requires the new migration and matching application code
  on the configured host. A deployment to a different alias is insufficient.
- Fixtures: linked attendee vs purchaser, guest, ambiguous match, denied CRM
  access, explicit blank organisation, stale version/preview, double taps,
  lost responses, save succeeds/print fails, manual list/history pagination.
- Device: simple and complex events, cross-client refresh, original/current
  reprint selection, scanner untouched, manual badges never admitted/counting.
- Physical printer and live signed-in checks are separate release evidence;
  local test success does not claim either has passed.
