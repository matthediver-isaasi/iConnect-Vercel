# Attendee Corrections and Manual Badges

**Author:** Replit Agent  
**Last Updated:** December 2026  
**Module:** Event check-in and Print Stations

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Identity, corrections and concurrency](#identity-corrections-and-concurrency)
4. [Manual badge lifecycle](#manual-badge-lifecycle)
5. [Printing and recovery](#printing-and-recovery)
6. [Configuration and rollout](#configuration-and-rollout)
7. [Code paths and API](#code-paths-and-api)
8. [Safeguards and errors](#safeguards-and-errors)
9. [Frontend UI](#frontend-ui)
10. [Database tables](#database-tables)
11. [Data flow](#data-flow)
12. [External integration](#external-integration)
13. [Verification and troubleshooting](#verification-and-troubleshooting)
14. [Delegate rendered badge preview](#delegate-rendered-badge-preview)

---

## Overview

Organisers can correct registered attendees' badge details and retain standalone
badges for people who are not registered. Both web and native clients use one
staff API. The separate native project owns its screens and release; its complete
handoff is **[mobile/ATTENDEE-BADGES.md](../mobile/ATTENDEE-BADGES.md)**.

Names and job titles synchronise atomically to the actual attendee's CRM member
when uniquely matched and authorised. **Organisation corrections are badge text
only**, including intentional blanks. Manual badges never create members,
registrations, admission tokens, check-ins or ticket entitlements. Their list,
amendment history and print history remain separate from attendance statistics.

---

## Architecture

| File | Purpose |
| --- | --- |
| `api/admin/event-checkin/index.js` | Existing staff auth and explicit badge action dispatch |
| `api/_lib/checkinBadges.js` | Event/CRM permission gates, forms, reads and saves |
| `api/_lib/badgeOperationPrint.js` | Approved preview snapshots and idempotent queue submission |
| `api/_lib/manualBadgeResolver.js` | Non-admitting values for standalone badges |
| `api/_lib/badgeFieldResolver.js` | Registered badge resolution with presence-aware overrides |
| `api/_lib/printStations.js` | Published templates, immutable jobs and existing retry/reprint |
| `client/src/components/events/AttendeeBadgeTools.jsx` | Shared dashboard correction/manual workflows |
| `client/src/pages/EventCheckInDashboard.jsx` | Capability discovery and attendee entry points |
| `supabase/migrations/202712170001_attendee_badges.sql` | Storage, atomic service-only RPCs and widened job identity |
| `mobile/ATTENDEE-BADGES.md` | Native request/response, permission and recovery contract |

### Design principles

1. A booking's purchaser is not its attendee; match the attendee by literal
   case-insensitive, trimmed email within its tenant.
2. Missing, ambiguous and uniquely matched CRM identities are different states;
   ambiguous identity must never become a writable guest.
3. Retained print payloads are immutable; corrections affect new current-data
   previews/jobs, not a previously issued badge.
4. Save and printing outcomes are independent so printer failure cannot erase
   a successful correction.
5. Request IDs journal uncertain outcomes; a retry must not create another badge
   or cause another physical print.

---

## Identity, corrections and concurrency

Registered subjects use `kind: booking | complex_event_booking`, with the
booking ID, not a session ID or check-in token. Complex session rows therefore
share one correction and badge identity.

`event_badge_snapshot` returns the four supported fields, CRM match state and
an opaque version. The registered version hashes resolved fields, attendee
email, CRM identity/name/title and override revision. Check-in status and payment
columns are intentionally outside it: correcting a badge neither changes nor
overwrites them. Manual versions are retained record revisions.

`event_badge_save` locks the booking (or manual record), locks the associated
CRM member, recomputes authority-relevant data and compares the version. It
updates names/title conditionally, preserving omitted values. CRM and event
writes, audit evidence and the request receipt commit in one transaction.

```text
if request ID already exists:
    require identical fingerprint; return retained save
lock source; resolve and lock actual attendee CRM member
require displayed version == current version
if changing a linked name/title:
    require server-authorised CRM edit permission
if ambiguous identity and changing name/title:
    deny
save supplied fields, append audit, retain receipt atomically
```

Organisation and job-title overrides use JSON key presence, not truthiness.
`organisation: ""` clears badge text without allowing a CRM organisation
fallback to reappear. Organisation records and CRM affiliation are never
written. Other registered fields (email, membership, ticket, speaker, QR,
dietary/medical answers) are not writable through this API.

### Permissions

All actions pass existing staff check-in authentication. New badge reads and
writes additionally reuse `authorizeGroupAdminEventAction`: tenant
administrators or managers of that event's eligible group. Member-level
feature exclusions still apply.

Linked name/title changes require a tenant-user session, or a tenant-valid
role with `crm.members`, `admin.member-role-assignment` and its
`edit-members` control all allowed, including individual exclusions.
The response hides the internal matched member ID and exposes `editable`
flags plus `crm.state` and `syncAllowed`. A client cannot supply `p_can_crm`;
the trusted API computes it and passes it to a service-only RPC.

---

## Manual badge lifecycle

`badge-form` resolves the chosen station's published template (falling back to
the event default), discovers referenced fields, and describes supported editable
fields plus read-only derived fields. The core names/title/organisation fields
are available; manual designation is supported. At least one name is required.
Values are normalised text, maximum 200 characters each.

`badge-manual-create` retains a distinct `manual_badge` subject. It does not
print. A subsequent preview and confirmation queues the badge. The renderer
resolves event name/date but emits empty admission QR, membership, speaker and
ticket-derived values. Existing check-in QR token issuance is never called.

`badge-manual-list` uses stable descending UUID cursors with a maximum page
size of 100. `badge-history` separately pages amendments by audit ID and print
jobs by job number; clients deduplicate IDs when merging pages. List, details
and history are event- and tenant-authorised even after the event.

---

## Printing and recovery

`badge-preview` renders the current published station template, or a selected
original job's retained payload. PNG images are private, complete-badge and,
for preprinted stock, variable-only output. The signed receipt lasts five
minutes and binds the subject/version, payload/assets, template version, station,
assigned hub, printer configuration, event settings and requested original/current
mode. Advisory heartbeat and queue counts are excluded.

`badge-print` rebuilds the candidate once, checks the receipt, then passes that
same payload to `event_badge_enqueue`. The RPC rechecks the source version,
station/event, badge eligibility, enabled printing and reprint rules. A
`manual_badge` is a real distinct print-job identity, not a fake booking or
test print. No printer or Print Hub protocol change is necessary for its payload.

The existing first-badge key is shared with automatic and legacy manual printing.
Explicit new reprints use a request-specific key and link the original job.
Active jobs block another intentional reprint. Existing job retry and
original/current semantics remain available; original snapshots are never edited.

### Combined save and reprint

`badge-save` with `printAfterSave: true` commits the save first, then attempts a
current-details print. A deterministic child request ID separates the queue
receipt from its parent save receipt. Repeating the exact combined request
recovers the same job. If details changed again before queueing, the save remains
successful but printing asks staff to review current data.

The JSON result always distinguishes `not_requested`, `queued` and `error`.
A timeout/5xx may follow a committed transaction, so clients retain the exact
body/request ID. They must not clear a pending operation and generate another
UUID merely because the response was lost. A changed request body with an old
UUID returns `IDEMPOTENCY_CONFLICT`.

---

## Configuration and rollout

**Installed on DEST with owner approval on 4 December 2026**, as managed
migration `20261204214150` (`attendee_badges`) on project
`lvmzliemqnieeoruhkik` (`iconn-multi-tenant`). **Do not replay.** Application
deployment was not performed or verified by this database installation.

Before installation, read-only DEST metadata inspection confirmed the old
two-kind print-job constraint, UUID identity/tenant columns, existing name/title
text columns, and absence of `event_badge_record`. No customer rows were read
or changed by that preflight.

The rollback-only rehearsal passed on DEST and was independently confirmed
to have left none of the new objects behind. The approved installation then
passed the same assertions and a post-commit catalogue verification:

- Both new tables had RLS enabled, service-role SELECT only, no browser-role
  access, and zero records/receipts.
- All four RPCs were SECURITY DEFINER with pinned search paths, service-role
  execution and no anon/authenticated/PUBLIC execution.
- The service-role readiness call returned true during installation.
- Both added indexes were valid/ready, and receipt immutability was enabled.
- The print identity check now permits `manual_badge`.
- Existing print-job triggers and all five checked prerequisite function
  fingerprints were unchanged.
- No customer edits, badge creation, print submission, backfill, deployment
  or native release was performed.

Remaining rollout:

1. Do not reapply `202712170001_attendee_badges.sql` or historical prerequisites.
   The migration is deliberately non-repeatable. Verify installed definitions
   if investigating drift rather than treating the source filename as a missing
   managed version.
2. Deploy matching application code to the intended backend host. The native
   app currently points at `dev.iconn.app` on Vercel's `mobapp` branch; this
   preview alias does not imply a separate database.
3. Confirm `badge-capabilities` returns literal `attendeeBadgesV1:true` and
   appropriate `canManage` for the intended signed-in user.
4. Verify signed-in web/native flows and only separately authorise physical
   printing. Installation sent no live jobs and changed no tenant settings.

| Setting | Location | Values/default |
| --- | --- | --- |
| Capability | `badge-capabilities` | False without the new schema |
| Preview signing | Backend `SESSION_SECRET` | Required, never sent to mobile |
| Template | Station override, then event settings | Published version required |
| Printing/reprints/copies | Existing event badge settings | Existing settings retained |
| Renderer | Existing shared renderer/Print Hub | Check compatibility before release |

This feature does not change the renderer protocol. If the branch already
contains newer flow-rendering payloads, update compatible hubs first; retaining
old jobs does not make an older hub understand a newer payload.

---

## Code paths and API

All paths use `/api/admin/event-checkin`. Badge actions are dispatched before
the historical default mark branch. Even an unknown `badge-*` action fails
closed rather than marking someone in.

| Action | Method | Trigger and result |
| --- | --- | --- |
| `badge-capabilities` | GET | Event selected; explicit readiness/management access |
| `badge-details` | GET | Open registered or manual record; fields/version/editability |
| `badge-form` | GET | Choose station for a manual badge; template-driven catalogue |
| `badge-manual-list` | GET | Open retained manual badges; cursor page |
| `badge-history` | GET | Open audit/printing history; independent cursors |
| `badge-save` | POST | Correct record; durable save plus independent optional print |
| `badge-manual-create` | POST | Save standalone badge; no automatic print |
| `badge-preview` | POST | Current/original display; never queues |
| `badge-print` | POST | Confirm displayed snapshot; durable queue receipt |

See the native handoff for complete JSON examples, field types and error recovery.

---

## Safeguards and errors

| Boundary | Behaviour |
| --- | --- |
| Missing schema | Capability false; new actions `503 BADGES_NOT_INSTALLED`; existing scanning unaffected |
| Missing permission | `401`/`403`; no partial “CRM-synchronised” save |
| Cross-tenant/event subject | `404`; never trust client-supplied event or member association |
| Stale form | `409 BADGE_VERSION_CONFLICT`; reload/reconcile, do not overwrite |
| Stale/tampered preview | `409 BADGE_PREVIEW_STALE`; refresh and require another tap |
| Reused request ID, changed body | `409 IDEMPOTENCY_CONFLICT` |
| Unsupported/oversized field | `400`; no entitlement/email/affiliation escape hatch |
| Print failure after save | HTTP success with `print.outcome:error`; correction remains saved |
| Immutable history/payload | Database guards prevent rewriting request/audit/job evidence |

Business conflicts use `PT409`, never retryable PostgreSQL serialization errors.
RPCs check `auth.role() = service_role`; security-definer search paths are pinned.
No service credential or rendering image is exposed in public metadata.

---

## Frontend UI

The Event Check-In Dashboard only enables the new controls after literal
capability and management access. Per-attendee **Edit details** opens the
four-field correction form. **Save Changes** and **Save and Reprint** share the
same backend; read-only fields explain restrictions and organisation text is
explicitly described as independent of CRM affiliation.

The separate manual-badge section supports create, reopen, edit, current/original
preview, explicit print confirmation, amendments and job history. Creation
attribution is shown separately from print status. Manual rows do not enter
the dashboard's registered/attended counts or filters.

Saves refresh attendee data; manual saves reload details/list/history. The open
manual list refreshes on foreground/focus and every 30 seconds on its first page;
an explicit Refresh list control is available without overwriting edited forms.
Late
results are discarded after tenant/event/subject/station changes, and pending
exact-request retry controls preserve uncertain outcomes. Existing check-in,
QR, deregistration, station selection and legacy printing controls remain.

---

## Database tables

### `event_badge_record`

| Columns | Type | Purpose |
| --- | --- | --- |
| `id`, `tenant_id` | UUID | Internal record and tenant |
| `event_type`, `event_id` | text, UUID | Simple/complex event scope |
| `kind`, `subject_id` | text, UUID | Booking, complex booking or manual identity |
| `fields` | JSONB | Explicit registered overrides or manual values |
| `revision` | bigint | Optimistic manual version and registered version input |
| `created_at/by`, `updated_at/by` | timestamps/text | Retained attribution |

Manual `id = subject_id`; registered subjects have a unique tenant/kind/source
identity. Neither subject type creates or reparents a registration.

### `event_badge_request`

| Columns | Type | Purpose |
| --- | --- | --- |
| `tenant_id`, `request_id` | UUID | Tenant-scoped durable operation identity |
| `fingerprint` | text | Canonical request digest |
| `result` | JSONB | Committed save or print outcome |
| `created_at` | timestamptz | Receipt creation |

Receipts are append-only. Save and queue have separate transaction boundaries
but each receipt is atomic with its own operation.

### Existing tables

`booking`, `complex_event_booking` and (when authorised) `member` retain their
existing identity and unrelated columns. `print_audit_log` stores `badge.created`
and `badge.updated`, including subject, actor, before/after values and matched
member attribution. `print_job` and `print_job_status_history` retain immutable
snapshots, lineage and delivery history. No attendance/registration counter
table is modified for manual badges.

---

## Data flow

```text
Staff opens attendee
  → authenticated tenant/event gate
    → snapshot + CRM match + editable fields
      → versioned save
        → booking + permitted CRM + audit + receipt commit
          → optional print attempt → separate saved/print result

Create manual badge
  → published template catalogue
    → manual record + audit + receipt commit
      → preview → explicit confirmation
        → immutable print job → existing Print Hub queue
          → status polling / retained history
```

---

## External integration

Supabase hosts the existing external database; the application uses its current
server service-role connection, not a new database or Replit migration flow.
Print Hubs receive the existing immutable render payload and report lifecycle
status through the existing protocol. No new direct mobile-to-printer connection
or provider credentials are introduced.

---

## Verification and troubleshooting

Run the dedicated isolated suite:

```sh
node scripts/run-regression-suite.mjs attendee-badges
```

It covers API dispatch/permissions, exact CRM vs purchaser identity, blank
overrides, simple/complex saves, concurrency/idempotency, standalone record/job
identity, immutable audit and unchanged admission/payment/counter fields.
Mounted UI fixtures exercise saving and separate print outcomes. These are not
live signed-in, native-device or hardware evidence.

Original implementation verification recorded on 4 December 2026, before the
separately approved database installation:

- `attendee-badges`: passed (16 checks, including disposable PostgreSQL).
- `print-stations`: passed (26 checks).
- `badge-templates`: passed (39 checks).
- Migration conflict-code guard: passed (3 checks).
- Final changed API/UI tests: passed (14 checks); dashboard esbuild bundle compiled.
- Application restarted successfully on port 5000; unauthenticated badge API
  returned HTTP 401 without reaching badge operations.
- The preview browser rendered the existing **Tenant not found** state from the
  workspace tenant configuration. The real signed-in dashboard was **not**
  visually verified; mounted UI fixture tests are separate evidence.
- No live migration, app deployment, native release or physical print ran.

Installed source migration SHA-256:
`99c810ccdd5fc0f250faeb5865e5be639332cd52cd4761b2e78d08b7b629645a`.
Retain as installation evidence; do not replay the installed migration.

### Controls are absent
Check the capability response, event-management authority and matching deployed
host. Installing a migration alone does not deploy the endpoint.

### Names/title are read-only
The attendee has ambiguous CRM identity or staff lack CRM edit authority.
Resolve identity through authorised CRM workflows, not by selecting the booker.

### Changes saved but printing failed
Keep the saved changes. Inspect station/event settings and queue status, then
preview current details and explicitly print. For an uncertain request, recover
the same request before offering a fresh print.

### A manual badge has no attendee QR
This is intentional. A manual badge is not admission. Register the person through
the normal authorised booking process if they need admission.

---

## Delegate rendered badge preview

Conference delegates use a separate read-only action, not staff badge management
or `/api/admin/event-checkin`. The implementation-ready contract is
[mobile/DELEGATE-BADGE-PREVIEW.md](../mobile/DELEGATE-BADGE-PREVIEW.md);
verification and rollout evidence is in
[docs/delegate-badge-preview-verification.md](../docs/delegate-badge-preview-verification.md).

`api/_lib/delegateBadgePreview.js` reuses `buildAttendeePayload`, the shared
required-field resolver and authoritative renderer. Only the event's enabled
default template and current published version apply. Archived/unpublished/
missing templates return not-configured; station-only configuration is never
selected. Shared conditions choose visible elements; an admission image requires
one visible `qr_code` QR. A server-only resolver argument injects the existing
persisted Conference booking identity without changing staff URL/placeholder
semantics. `target:preview` includes preprinted layers at authored proportions.

The GET derives event/tenant/attendee from the authenticated owned confirmed
booking, requires booking-QR-v1, and never invokes preparation. It rechecks
session/access, booking/event/allocation/QR and template/details after rendering,
then rechecks authority immediately before disclosure. Changed snapshots fail
closed. The least-authority database adapter rejects mutations, operational
tables and all RPCs except existing readiness and training-speaker reads.

A terminable renderer worker has a five-second deadline, a 128 MiB JavaScript
heap limit, no inherited environment/credentials and per-process concurrency of
one. PNG delivery is private/no-store, at most 2 MiB decoded and 3.2 million
pixels with a 60-second lifetime. Asset metadata is bounded before fetching
embedded bytes; the shared builder verifies asset hashes and the delegate path
also checks image dimensions. No image storage, print receipts or jobs exist in
this flow. Rendering failure leaves normal tickets/agenda independent.

**Schema:** no extension or migration is required. Existing settings, published
templates, versions and assets are reused. No printing behavior or retained
print-job snapshot/reprint semantics change. The current event image must not
be represented as an earlier physically printed badge.
