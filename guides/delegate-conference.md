# Delegate Conference API

**Author:** Replit Agent
**Last Updated:** December 2026
**Module:** Mobile Conference / Events

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Ownership and access](#ownership-and-access)
4. [Registration, agenda and QR logic](#registration-agenda-and-qr-logic)
5. [Timing and next item](#timing-and-next-item)
6. [Configuration and defaults](#configuration-and-defaults)
7. [Code paths](#code-paths)
8. [Safeguards and errors](#safeguards-and-errors)
9. [Native UI contract](#native-ui-contract)
10. [Database projections](#database-projections)
11. [Data flows](#data-flows)
12. [Configuration reference](#configuration-reference)
13. [Verification and rollout](#verification-and-rollout)
14. [Troubleshooting](#troubleshooting)

---

## Overview

The delegate Conference API supports the separate native app's personalised
welcome, today's ticket QR carousel, banner-image registration cards, scoped
agenda and persistent next-event/session bar. It is not a check-in desk API.
The native implementation brief and complete response types are in
**`mobile/CONFERENCE.md`**.

We reuse the existing attendee bookings, agenda records, complex-ticket scope
and check-in identities. We do not introduce a second registration system,
programme editor, QR identity scheme, payment action or print capability.
GET requests do not prepare tokens or mutate event/attendance data. An explicit
authorised POST idempotently prepares missing existing admission identities.

---

## Architecture

| File | Purpose |
|---|---|
| `api/mobile/conference/index.js` | Authenticated GET/POST entry point and private error envelope |
| `api/_lib/conferenceAccess.js` | Fresh session/identity, tenant and My Tickets permission checks |
| `api/_lib/conferenceService.js` | Owned records, narrow DTOs, agenda composition and QR preparation |
| `api/_lib/conferenceSpeakers.js` | Optional, bounded event/session speaker enrichment and authenticated profile projection |
| `api/_lib/conferenceTiming.js` | Event-local days, unambiguous instants, status and next selection |
| `api/_lib/session.js` | Existing validated cookie/bearer session and lifecycle authority |
| `api/_lib/viewerBookingMatch.js` | Normalised attendee-email and escaped literal ILIKE patterns |
| `api/_lib/roleVisibility.js` | Existing hierarchy/legacy-alias exclusion evaluation |
| `api/_lib/complexTicketScope.js` | Complete per-ticket programme and visible track projection |
| `shared/complexTicketSessionScope.js` | Canonical tracks AND event-local valid days rule |
| `shared/trainingAgendaBounds.js` | Rejects ambiguous/nonexistent local agenda minutes |
| `api/_lib/checkinService.js` | Existing persisted simple/per-session identity preparation |
| `api/_lib/conference.test.mjs` | Isolated endpoint and timing tests |
| `tests/fixtures/conference.mjs` | Synthetic read-only query adapter and owned-registration fixtures |
| `scripts/regression-suites.json` | `delegate-conference` suite definition |
| `mobile/CONFERENCE.md` | Standalone native agent contract |

Design principles:

1. Attendee ownership is independent of who purchased the ticket.
2. Fresh server access checks remain authoritative despite cached native screens.
3. Existing programme scope is reused to prevent track/day entitlement drift.
4. Complete reads or explicit errors prevent failed discovery looking like no tickets.
5. QR preparation is separate from admission, payment and printing.
6. Unknown dates remain unknown rather than receiving invented clocks.

---

## Ownership and access

`conferenceViewer` validates the existing session and freshly loads its member,
or the validated tenant user if there is no member identity. It never creates
or links a member. The identity's tenant must equal the authenticated session
tenant. A legacy member's existing organisation tenant is accepted only when
that same equality holds.

Members require their current tenant-owned role and existing `events.my-tickets`
access. Parent, legacy-page and member-specific exclusions apply through
`isResourceExcluded`. Validated tenant-user authority keeps its existing
administrative treatment, but ticket ownership still matches only its own email.
The desk permission is neither required nor a way to read other attendees.

Every booking read applies tenant plus attendee-email predicates:

```text
validated identity
  → trusted tenant + current normalised email
  → tenant AND attendee email query
  → exact normalised-email post-check
```

We never use `booking.member_id` as a self-ticket fallback: that field identifies
the purchaser and may include someone else's ticket. Request-supplied member,
email or tenant values cannot redefine ownership.

Normal email matching escapes SQL wildcard characters. PostgREST rewrites
literal `*` even when escaped, so star/punctuation patterns unsupported by the
shared helper use literal equality instead. Those unusual equality cases retain
the database's case-sensitive semantics; they never widen to wildcard matches.

---

## Registration, agenda and QR logic

### Home

Simple and complex bookings are read in complete, stable ID-ordered pages of
500, with a fail-closed limit of 10,000 rows per read. Event IDs are deduplicated
and fetched in batches of 100. Registration cards group tickets by event type
and event ID; each named attendee's separate ticket remains visible.

The response separates upcoming/live, past and unavailable event metadata.
Detached/deleted-event tickets retain `event_name` when available and cannot
open an agenda. Only the known missing `event_name` column permits a legacy
drop-and-retry; unrelated read/schema failures remain 503.

Today's simple tickets and today's entitled in-person complex sessions form the
QR carousel. Cancelled/pending bookings, online events/sessions and events whose
`qr_on_confirmation` is false never disclose QR payloads. Complex programmes are
loaded for current/future events and events ending today; older past cards do not
need full programme/token discovery until their agenda is explicitly opened.

### Agenda

At least one own confirmed registration is required. Simple events read
`event_agenda_item` chronologically. Where no agenda exists, the event itself is
one entry; no agenda records are created. Simple descriptions are returned as
plain text, not executable/renderable HTML. Complex entries currently expose
titles, times, locations and covered display tracks; description is null.

Complex programmes use `resolveBookingSessions(..., { programme: true })`.
Only sessions covered by confirmed own tickets participate. Each ticket's
`display_track_ids` are projected before combining tickets; shared sessions
deduplicate by session ID while retaining only legitimately visible tracks.
Track order follows existing `display_order`. No independent session reservation
is inferred from coverage or from previously created session-check-in rows.

#### “All tracks” session label

Every agenda entry now includes **`isAllTracks: boolean`**. It is a display
hint, not admission authority. **`mobile/CONFERENCE-ALL-TRACKS.md`** is the
native handoff; no migration or additional event setting is required.

For a complex agenda, `agendaEventTrackIds` loads the complete authored parent
event track IDs, scoped to the current tenant and event, using `conferenceRows`
for stable complete pagination. It selects only `id,tenant_id,complex_event_id`;
hidden track names/IDs and a full track count are not added to the DTO.
`scopedEntries` uses each entitled session's canonical `track_ids` from
`resolveBookingSessions` **before** display projection/merging:

```text
isAllTracks =
  authored event track count > 1
  AND (
    canonical session track assignments are empty
    OR every authored event track ID is assigned to the session
  )
```

Empty assignments already mean a common session under the existing shared
ticket rule. Unused authored tracks still count. Identical track names do not
merge IDs. Zero/one-track and simple events always return false, including the
simple event's synthetic fallback entry. A ticket's own `all_tracks` purchase
flag does not make a partially assigned session an all-track session.

Canonical assignments must all exist in the complete event track set; an
inconsistent reference or failed/truncated metadata read returns the existing
503 retry flow, never a fabricated empty/all-track classification. Lookups
remain read-only, private and uncached. Existing day/track entitlement,
visible `tracks`/`trackIds`, deduplication, QR/session associations and speakers
are unchanged.

```text
Authenticated agenda request
  → verify owned confirmed registrations and parent event
    → resolve existing canonical and ticket-projected session assignments
      → read all parent-event track IDs privately
        → classify each eligible session against that full set
          → return scoped entries with isAllTracks
            → mobile replaces individual pills only when literal true
```

The native client must not compare `entry.trackIds` with `data.tracks` to infer
the label: both are scoped to the delegate and can hide other event tracks.
If the field is missing on an older deployment, keep individual pills.
Local ticket filters must not recompute the server's classification.

### QR identity

`DelegateTicket` includes event/session identity, event title, attendee name,
ticket name, booking reference, location, timing and QR state. The QR payload is
the **raw existing check-in token**, supported by the existing native scanner.
There is one simple identity per booking, or one complex identity per booking
and session. Two tickets covering the same session retain distinct identities.

States are `ready`, `not_prepared`, or `not_available`. GET never backfills.
POST invokes the strict existing `ensureBookingToken` or
`ensureComplexSessionTokens` helper, preserving persisted winners on races.
Before disclosure it rechecks ownership, confirmation, event/ticket-class
identity, event QR settings and current complex track/day scope. Changed or
missing entitlements cannot disclose an old token through the prepared response.

---

### Authenticated speaker profiles

The agenda response additionally supplies `speakerProfilesV1`, `speakers`,
`event.speakerIds` and `entries[].speakerIds`. The native contract and complete
profile type are in `mobile/CONFERENCE.md`. Each profile contains only `id`,
`fullName`, `email`, `jobTitle`, `organisation`, `avatarUrl` and `biography`.
Nullable values are explicit. Biography is plain text with paragraph breaks;
avatars allow only HTTP(S) and root-relative paths, without embedded credentials.

After existing attendee ownership and track/day scope succeed, we read speaker
assignments only for the already-authorised agenda entry IDs, constrained again
by tenant and parent event. For complex events we do not assume a
`complex_event.speaker_ids` column: the event aggregate derives solely from
those permitted sessions. Simple events include their explicit parent speakers
and agenda assignments, except training events, where agenda ownership wins.
Synthetic simple-event entries inherit parent assignments. Real agenda entries
never inherit unrelated event speakers.

We preserve authored ID order, deduplicate, batch reads in groups of 100, and use
the existing complete-page reader. Only active speakers in the same tenant
resolve. Dangling, invalid and foreign references are omitted. The event
aggregate and entry lists include only IDs present in the returned dictionary.
Hidden event-level speaker display produces a successful empty collection;
collapsed, expanded and unset modes allow the native presentation.

Speaker profiles, including email, are private delegate data under the existing
agenda ownership checks. This does not change `/api/public/speakers`, expose
profiles through `home`, grant staff permissions or read linked CRM identities.
All responses retain private/no-store headers.

Enrichment is optional and has a three-second total deadline with abortable
queries. Any failed page, schema mismatch, incomplete assignment discovery or
timeout discards the entire speaker result, logs only the existing redacted
diagnostics and returns `speakerProfilesV1: false` with empty speaker arrays.
Agenda, tickets and QR state remain usable. A subsequent agenda read retries
without any data writes. An empty/hidden but successfully verified list instead
returns `speakerProfilesV1: true`. No database migration or new endpoint is needed.

```text
Authenticated own agenda → existing track/day scope → permitted entry IDs
  → tenant/event-scoped assignments → active tenant-scoped speaker profiles
    → ordered event/entry IDs + native profile dictionary
    → optional failure: empty capability result, preserve agenda and tickets
```

## Timing and next item

The authored event timezone is primary; the established legacy default is
`Europe/London`. Explicit invalid zones fail rather than becoming the phone's
timezone. Timestamp offsets establish instants. Unzoned wall clocks are resolved
through `agendaInstant`, rejecting DST gaps/repeated minutes. Date-only values
retain local calendar dates without fabricated midnight admission times.

For timed entries:

```text
now >= end → past
now < start → upcoming
start <= now < end → live
```

A positive authored session duration supplies a missing end instant. Otherwise
we do not assume a session lasts for the rest of the day. Date-only events can
be classified by their calendar span, but do not supply a timed sticky-bar item.

`next` prefers a currently live entitled item, then the earliest upcoming item.
Ties use stable identity. Once a slot ends it drops out. Complex entries have
`basis: ticket_entitlement`, not an invented personal session reservation.
Simultaneous eligible sessions in the same event increment `alternativeCount`.
No timed candidate means null. The native app uses server time and a shared
30-second foreground refresh across delegate pages.

---

## Configuration and defaults

No new environment variables, permissions or database migration are introduced.
Existing authentication, My Tickets exclusions, event timezone, QR opt-out,
online delivery and ticket track/day settings remain authoritative. In
particular, QR opt-out is not overridden just to fill the carousel.

---

## Code paths

### GET `/api/mobile/conference?action=home`

`conferenceHome` loads owned registrations, joins tenant-scoped event summaries,
composes today's existing QR cards, loads current eligible programme/agenda
entries and calculates the next item. `action=home` is the default.

### GET `?action=agenda&eventType=simple|complex&eventId=<uuid>`

`conferenceAgenda` validates the identifier, verifies an own confirmed
registration, loads the event and returns its own scoped entries/tracks/tickets.
Another purchaser's attendee, an unregistered event and a cancelled-only event
all return 404 without exposing whether the target exists.

### POST `{action:"prepare-ticket",eventType,bookingId}`

`conferencePrepare` checks ownership and eligibility, calls existing strict QR
identity helpers, rechecks authority and returns that booking's QR cards.
There is no mark-check-in, undo, email, print, booking creation or payment path.

---

## Safeguards and errors

* All methods, successes and errors use private/no-store cache headers.
* Unsupported methods return 405 with `Allow: GET, POST`.
* Malformed identifiers/actions return 400.
* Missing/revoked authentication returns 401.
* Denied current role/tenant access returns 403.
* Unowned or unavailable registrations return 404.
* Confirmed-ticket/online/QR-setting ineligibility returns 409 on preparation.
* Data, programme, token persistence and completeness failures return 503,
  never a synthetic empty success or raw provider error.
* Explicit projections exclude purchaser contact details, finances, provider
  state, Zoom/LMS links, staff actions and raw entity objects.
* Native caches must clear on logout, identity/tenant/environment changes and
  ignore late responses from earlier authentication generations.

See the mobile brief for exact error codes and response types.

---

## Native UI contract

The **separate mobile project** owns implementation of the welcome/carousel,
banner cards, agenda and sticky bar. This repository's retained native source
was not edited. The initial handoff was supplied before backend completion;
`mobile/CONFERENCE.md` is the current complete contract.

The welcome uses the current viewer's first name. Tickets retain their booking
attendee name. Agenda provides a View ticket entry point for non-today dates.
Past sessions stay accessible with muted styling; live sessions are highlighted.
The next bar navigates to the matching event and session. All native screens
must retain existing light/dark styling, accessibility and safe-area behavior.

| Mutation | Method | Purpose |
|---|---|---|
| `/api/mobile/conference`, action `prepare-ticket` | POST | Prepare missing admission identity only |

After preparation replace only that booking's ticket cards or refetch its
home/agenda queries. Share one viewer/tenant/environment-scoped query/store
across delegate routes; do not refetch solely due to route remounts or create
an independent next-bar clock with divergent authority.

---

## Database projections

These are existing tables, not new DDL. Types below describe the values consumed
by this API; legacy storage representation is not changed.

| Table | Columns used | Projected types / role |
|---|---|---|
| `role` | `id,tenant_id,excluded_features` | String IDs; nullable exclusion array |
| `booking` | `id,tenant_id,event_id,attendee_email,attendee_first_name,attendee_last_name,status,booking_reference,ticket_class_name,check_in_token,event_name` | String/null fields; event_name legacy-optional |
| `complex_event_booking` | Same owned booking fields except `check_in_token`, plus `ticket_class_id` | String/null; purchaser ID deliberately not selected |
| `event`, `complex_event` | `id,tenant_id,title,image_url,start_date,end_date,location,timezone,is_online,qr_on_confirmation`; simple event also `is_complex` | IDs/text/date values; online/QR flags |
| `event_agenda_item` | `id,event_id,tenant_id,start_date,start_time,end_date,end_time,description,item_type,location` | IDs, local dates/clocks, safe text |
| `complex_event_session` | Canonical loader's IDs, title, instants, location, delivery flag, duration | Existing programme input |
| `complex_event_track` | IDs, name, colour, display order | Existing programme input |
| `complex_event_session_track` | Tenant/session/track IDs | Canonical M:N assignments |
| `complex_event_ticket_class` | IDs, all_tracks, linked_track_ids, all_days, valid_days | Canonical entitlement, with existing day-column compatibility |
| `complex_event_session_checkin` | `id,tenant_id,complex_event_id,booking_id,session_id,token` | Existing per-session admission identity; no attendance mutation |

Existing authentication reads are delegated to the shared session layer. No
table grants, RLS policies, event rows or role configuration are changed here.

---

### Additional speaker projections

| Table | Additional projection | Boundary |
|---|---|---|
| `event` | `id,tenant_id,speaker_display_mode,speaker_ids,is_training` | Current authorised simple event only |
| `complex_event` | `id,tenant_id,speaker_display_mode` | Current authorised complex event only; no parent speaker-ID column assumed |
| `event_agenda_item` | `id,tenant_id,event_id,speaker_ids` | Only IDs in the already-loaded simple agenda |
| `complex_event_session` | `id,tenant_id,complex_event_id,speaker_ids` | Only IDs from the existing track/day-scoped agenda |
| `speaker` | `id,tenant_id,is_active,full_name,email,job_title,organization,profile_photo_url,biography` | Explicitly assigned IDs, same tenant, active only; internal scope columns removed from DTO |

## Data flows

```text
Native Conference route / foreground timer
  → existing bearer authentication
  → fresh tenant + My Tickets authority
  → owned attendee bookings
  → tenant-scoped events + canonical programme
  → safe home/agenda DTO
  → native ticket carousel, agenda and shared next bar
```

```text
Eligible ticket has no stored QR
  → explicit prepare-ticket POST
  → verify current attendee and confirmation
  → existing strict identity helper (persist/reuse)
  → recheck attendee/event/scope
  → return existing admission token
  → native encodes raw payload; no check-in/printing occurs
```

No external provider operation is involved. QR preparation accesses the existing
database only; it does not contact payment providers, email delivery or Print Hub.

---

## Configuration reference

| Setting | Location | Default / meaning |
|---|---|---|
| `events.my-tickets` access | Existing role/member exclusions | Existing Role Access semantics |
| `timezone` | Event | Europe/London only when absent |
| `qr_on_confirmation` | Event | Null/true permits; false suppresses QR |
| `is_online` | Event/session | Online admissions do not get physical QR cards |
| Track/day coverage | Existing ticket class | Shared canonical rule |
| Read page size / cap | Conference service | 500 / 10,000, fail closed |
| Event-ID batch size | Conference service | 100 |
| Native foreground refresh | Home contract | 30 seconds |

---

## Verification and rollout

Run `node scripts/run-regression-suite.mjs delegate-conference`. Tests use only
synthetic fixtures and isolated imports; token identity regression tests also
exercise existing CAS/conflict recovery. They do not contact DEST or providers.

Deploy the matching backend before enabling the completed native Conference UI.
No DEST migration is required for this addition. Authenticated deployed
home/agenda/preparation and the separate native UI must be verified with an
authorised test account; an unauthenticated 401 is not that verification.

No native build, TestFlight release, app deployment, customer-data import or
live QR preparation is part of this implementation.

---

## Troubleshooting

### Conference works but desk access is denied

This is expected for a delegate. Do not grant staff rights just to load tickets.

### A purchaser cannot see a ticket

Check the named attendee email. The purchaser's member ID is not ticket ownership.
For literal-star/unusual punctuation emails, also inspect exact stored casing.

### There are cards but no today's QR carousel

Check the event-local day, confirmation, online delivery and QR opt-out.
Missing but eligible identities are `not_prepared`, not fabricated client-side.

### QR preparation returns 503

Investigate strict persistence or incomplete scope discovery. Retry the same
booking; do not rotate tokens or mark attendance to work around it.

### An old registration has unavailable event details

The underlying event may have been deleted/detached. Preserve the ticket history;
do not recreate or guess the event, date or entitlement.

### Next bar is absent or shows alternatives

Date-only/ambiguous timing cannot establish a next timed slot. Parallel covered
tracks are alternatives, not evidence of a personally selected session.

### The endpoint is missing in dev.iconn.app

The separate native project and this source change do not deploy each other.
Verify the intended preview branch contains this backend before native testing.
