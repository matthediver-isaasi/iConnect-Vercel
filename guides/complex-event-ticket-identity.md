# Complex-event ticket identity

**Author:** Replit Agent  
**Last Updated:** December 2026  
**Module:** Complex-event registration and attendance

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Identity and coverage](#identity-and-coverage)
4. [Code paths](#code-paths)
5. [Safeguards and errors](#safeguards-and-errors)
6. [Frontend UI](#frontend-ui)
7. [Database tables](#database-tables)
8. [Data flow](#data-flow)
9. [External integrations](#external-integrations)
10. [Rollout and configuration](#rollout-and-configuration)
11. [Troubleshooting and verification](#troubleshooting-and-verification)

---

## Overview

A complex event may sell separate day or track ticket classes to the same
attendee. Each ticket remains a separate booking; attendee email is not an
event-wide booking identifier. This applies to ordinary purchases, funnels,
Sales allocations and generic booking writers, not just the funnel interface.

We retain booking IDs, financial allocations and per-ticket session coverage.
We do not merge registrations, widen access or change simple-event rules.
Repeated active ownership of the **same ticket** is rejected. A legacy booking
without a known ticket conflicts with every ticket for that person/event.

---

## Architecture

| File | Purpose |
|---|---|
| `api/_lib/complexBookingIdentity.js` | Shared early duplicate check, normalization and known conflict classification |
| `supabase/migrations/202712180001_complex_event_ticket_identity.sql` | Atomic uniqueness, legacy guard and pinned Sales precheck patches |
| `api/_lib/eventFunnelCommercial.js` | Validates complex tickets before reservation |
| `api/_lib/eventFunnelRecovery.js` | Maps only known booking-identity conflicts to `ALREADY_REGISTERED` |
| `api/public/complex-event-booking.js` | Ordinary purchase validation before funding/capacity work |
| `client/src/pages/ComplexEventDetail.jsx` | Attendee picker duplicates scoped to the selected ticket |
| `shared/complexTicketSessionScope.js` | Canonical tracks-AND-days entitlement rule |
| `api/_lib/complexTicketScope.js` | Loads ticket-specific sessions |
| `api/_lib/complexAttendanceScope.js` | Restricts attendance matching to the target session |
| `api/_lib/zoomAttendanceService.js` | Uses scoped bookings for provider matching and recomputation |
| `api/_lib/attendanceManualLinks.js` | Passes target session to the recomputation loader |
| `scripts/regression-suites.json` | Registers the isolated regression suite |

### Design principles

1. A booking owns one ticket entitlement, so refunds/cancellations and QR/badge history retain their original identity.
2. Duplicate checks agree across writers, with database enforcement rather than a browser-only exception.
3. Legacy unknown coverage remains conservative, because its intended ticket cannot be inferred safely.
4. Session coverage is computed per ticket before any union, preventing a second ticket from broadening another ticket.
5. Schema installation and order recovery are separate approvals, because workers can finalize payable orders automatically.

---

## Identity and coverage

```text
active = status is confirmed or pending
identity = tenant + event + lowercase(trimmed attendee email)

for two active bookings with the same identity:
  conflict when either ticket ID is missing, OR ticket IDs are equal
  otherwise permit both bookings
```

Cancelled bookings do not block a new ticket. Restoring an active status,
changing an email, moving a booking or changing its ticket must satisfy the
same rule as insertion. Existing booking rows are never rewritten by installation.

Coverage remains `ticket tracks AND ticket days`, evaluated separately for
each booking. Common/plenary sessions can legitimately be covered by several
tickets. That does not authorize other tracks on another day.

Dashboard/mobile rows, QR state, badge jobs, invoice allocations, cancellation
and reporting remain booking-ID based. Existing attendance aggregates are
registration/check-in counts, **not newly defined unique-person counts**.
No endpoint response shape changes are required for the mobile app.

---

## Code paths

### Funnel selection and finalization

1. The selection resolver normalizes each ticket's attendee list.
2. The shared checker rejects repeated same-ticket attendees and existing active conflicts.
3. Existing reservations, order snapshots and finalization continue unchanged.
4. Finalization inserts one booking per purchased ticket; the SQL guard handles races.

Unknown uniqueness errors remain retryable reconciliation failures rather
than being falsely described as duplicate attendee registrations.

### Ordinary public purchase

`api/public/complex-event-booking.js` validates the complete `resolvedItems`
list before funding deductions or capacity changes. A discovery failure
returns 503, never an assumed-empty list. Existing insertion compensation
continues to handle a conflict that occurs after preflight.

### Sales roster and staff allocations

The migration narrowly patches `save_sales_purchaser_slot` and
`add_sales_allocation_attendee` when installed. Complex duplicate emails,
pending invitations and advisory name matches are ticket-specific.
Simple-event branches retain their original event-wide behavior.
Exact source anchors abort installation if a present function has drifted.
Function owners, grants and unrelated financial statements are retained.

### Attendance matching and manual recomputation

For a complex session, Zoom matching first loads the canonical programme and
filters confirmed bookings to those whose ticket covers that session.
Missing ticket discovery aborts rather than recording false absence.
Recomputation receives the same target session.

If several legitimate entitlements cover a common session, the existing
multi-candidate/manual-review behavior remains; no arbitrary booking is chosen.

---

## Safeguards and errors

- **Known duplicate:** HTTP 409 / `ALREADY_REGISTERED` in the selection path;
  SQLSTATE `23505` with `idx_ceb_event_ticket_email_unique` at the database boundary.
- **Unknown legacy ticket:** conflicts with typed and untyped active bookings.
- **Discovery failure:** HTTP 503; never permit a booking based on `[]` after an error.
- **Pagination:** early checks read complete, stably ordered pages per attendee.
- **Literal emails:** regex literals avoid PostgREST's LIKE wildcard rewriting.
- **Concurrency:** unique index plus transaction advisory locks serialize
  same-person/event legacy checks, including identity-changing updates.
- **Isolation:** booking writes require read-committed/read-uncommitted semantics;
  repeatable/serializable snapshots are rejected with `PT409`, not retryable `40001`.
- **Migration:** bounded lock timeout, old-index definition check, collision
  preflight and one-time installation guard; all changes are transactional.
- **Privacy:** RLS is retained and the SECURITY DEFINER trigger has a pinned
  search path and no direct PUBLIC/anon/authenticated execute permission.

---

## Frontend UI

In `ComplexEventDetail` the attendee picker receives existing emails for
`modalTicketClassId` only. The same member may therefore be added to a second
ticket class but not twice to the same class. Existing controls, layout,
submission endpoint and query invalidation are unchanged.

| Mutation | Method | Purpose |
|---|---|---|
| `/api/public/complex-event-booking` | POST | Existing ordinary ticket purchase |
| Existing funnel journey/checkout actions | POST | Existing reserved/staged purchases; no new action introduced |

---

## Database tables

### `complex_event_booking`

No columns are added. The changed identity uses:

| Column | Type | Meaning |
|---|---|---|
| `id` | UUID | Existing immutable registration/financial/QR identity |
| `tenant_id` | UUID | Tenant boundary |
| `event_id` | UUID | Complex event |
| `ticket_class_id` | text | One ticket entitlement; blank/null means unknown legacy coverage |
| `attendee_email` | text | Normalized attendee identity within an event |
| `status` | text | Only `confirmed`/`pending` participate in uniqueness |

The new unique index replaces the former event/email-only index. The trigger
also protects legacy-versus-typed conflicts that a normal unique index cannot express.

### Sales allocation tables

Existing `sales_commercial_allocation.ticket_type_id` (text) and its event/tenant
UUIDs determine ticket identity for roster prechecks. Existing invitations retain
their allocation UUID, delegate email and claim/release/expiry timestamps.
No invitation, movement or booking is changed during installation.

---

## Data flow

```text
Ordinary cart / funnel / Sales allocation
  → validate each attendee against the selected ticket
    → existing capacity, payment and immutable order processing
      → atomic booking insert + identity guard
        → separate booking IDs for separate ticket entitlements
          → ticket-specific sessions, QR, badge, invoice and cancellation

Zoom session / manual recomputation
  → confirmed event bookings
    → canonical per-ticket tracks AND days
      → bookings covering this session only
        → existing identity resolution and attendance recording
```

---

## External integrations

No new Stripe, accounting, Mailgun, Zoom or Print Hub operation is introduced.
Payments and invoice/refund allocations retain original booking IDs. Zoom
matching consumes existing provider facts after entitlement filtering.
There is no provider call in the database migration.

**Important:** Existing background recovery can nevertheless finalize an old
payable order after installation, which can subsequently queue invoices and
confirmations. Installation alone is not operationally side-effect-free.

---

## Rollout and configuration

There is no tenant switch that makes the old event/email index support multiple
tickets. Both database and application changes are required.

1. Verify DEST identity and inspect the exact installed index/functions.
2. Obtain explicit approval for a coordinated release and its recovery effects.
3. Stop/drain relevant purchasing and recovery/delivery workers using the existing
   funnel rollout controls; identify payable orders that must remain held.
4. Rehearse the reviewed migration in a transaction that is rolled back. Confirm
   collision preflight, row preservation, grants, indexes and function patches.
5. Install only the reviewed new migration; never replay historical migrations.
6. Release compatible application readers/writers and verify the existing rollout gates.
7. Separately review the original payable order before restoring worker processing.
   Do not retry payment or create a replacement purchase to work around it.

As delivered, the migration is prepared/tested locally, **not installed on DEST**.
No order recovery, invoice, confirmation or application deployment was performed.

---

## Troubleshooting and verification

### Different day ticket still reports already registered

**Cause:** the old event/email-only index or older application checks are still active.
**Fix:** verify the coordinated release; do not delete registration records.

### Legacy booking blocks another ticket

**Cause:** its ticket coverage is unknown.
**Fix:** explicitly review its historical entitlement before any correction;
do not assign an arbitrary ticket or weaken the guard.

### Migration aborts

**Cause:** index/function drift, pre-existing normalized collisions or lock contention.
**Fix:** inspect the error and current schema. No automatic data cleanup is authorized.

### Verification command

```sh
node scripts/run-regression-suite.mjs complex-event-ticket-identity
```

The suite blocks external networks and permits only disposable PostgreSQL over
Unix sockets. It exercises two-ticket finalization-shaped inserts, actual
historical Sales precheck fragments, identity/status updates, legacy conflicts,
concurrent same/different-ticket writers, preserved rows and RLS, per-ticket
session admission and reversal allocation contracts. These tests are not proof
of live Stripe/accounting delivery or authenticated web/native behavior.
