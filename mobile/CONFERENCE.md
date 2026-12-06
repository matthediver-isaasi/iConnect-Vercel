# Mobile agent brief: delegate welcome, tickets and agenda

**Rendered badge extension:** [DELEGATE-BADGE-PREVIEW.md](DELEGATE-BADGE-PREVIEW.md)
defines `delegateBadgePreviewV1`, the read-only `badge-preview` action, complete
PNG envelopes, synthetic fixtures, lifecycle/fallback rules and rollout evidence.
Integrate only in the existing separate delegate mobile project.

**Single-ticket QR extension:** see `SINGLE-TICKET-QR.md`. When
`bookingQrV1 === true`, use `bookingTickets` from agenda/preparation and the
booking-level home carousel. The session-code instructions below describe the
retained legacy collection, not the new delegate badge selection rule.

**Contract: 5 December 2026. Speaker-profile extension implemented; deployment
and signed-in verification of this extension are separate.**
Implement in the separate active mobile project, not the retained mobile source
copy in the main project. No signing, bundle-ID, build or publishing changes.

## Authentication and separation

Use the existing configured API origin and bearer session. Conference does not
require `events.mobile-checkin-desk`. Keep the desk guard and destination chooser
from `MOBILE-ACCESS.md`; do not use staff endpoints to load delegate information.
Never send member/email/tenant IDs as ownership assertions.

## Endpoint

All requests use `/api/mobile/conference` and private/no-store responses.

| Method | Parameters/body | Purpose |
|---|---|---|
| GET | `action=home` (default) | Welcome, today's QR cards, all own registrations and next item |
| GET | `action=agenda&eventType=simple\|complex&eventId=<uuid>` | Own registered event's scoped agenda |
| POST | `{ "action":"prepare-ticket", "eventType":"simple\|complex", "bookingId":"<uuid>" }` | Idempotently prepare existing check-in QR identities for one own confirmed ticket |

GET never checks anybody in, creates a registration or queues printing/email.
POST only prepares the existing QR identities; it never marks attendance,
creates a booking, charges or prints. Repeated successful preparation reuses
persisted tokens. Never call staff mark/print endpoints from Conference.

All successes wrap the payload in `{ "data": ... }`.

## Speaker profiles (agenda only)

Use the same authenticated `action=agenda` request. No extra speaker request,
new authentication flow or Check-In Desk permission is required. These are
additions to the existing `data` envelope; old agenda fields are unchanged.

```ts
type SpeakerProfile = {
  id: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  organisation: string | null;
  avatarUrl: string | null;
  biography: string | null; // Plain text; render as native Text, not HTML.
};
// data.speakerProfilesV1: boolean
// data.speakers: SpeakerProfile[]
// data.event.speakerIds: string[]
// data.entries[].speakerIds: string[]
```

Require literal `speakerProfilesV1 === true` before showing speaker controls.
Missing means an older backend; false means optional speaker discovery failed
or exceeded its three-second budget. In either case keep agenda/tickets usable.
Refetching the agenda retries discovery. A successful empty or administratively
hidden collection returns true with empty arrays, not an error.

Index `data.speakers` by ID. Preserve the order of `speakerIds`, not alphabetical
order. Event IDs aggregate explicit event assignments and agenda speakers;
complex-event IDs aggregate only sessions in this delegate's track/day scope.
An entry's IDs represent that entry alone. A synthetic simple-event card with
no agenda uses its event-level assignments. Training events use agenda
assignments, not stale event-level arrays. Never copy the whole event list onto
each session. Inactive, deleted and cross-tenant speakers are omitted.

Place small horizontally scrolling avatars **below View ticket**, with names,
initials for missing photos, and an overflow fade/partially visible next avatar.
Tapping opens full name, email, job title, organisation and biography. Omit
null fields. Relative avatar paths resolve against the configured API origin.
Email belongs to this authenticated response; do not fetch it from a public
speaker catalogue or a staff/member endpoint.

Cache by environment, authenticated viewer, tenant, event type and event ID.
Clear on logout/tenant change and refetch with the agenda on access changes.
Respect `speaker_display_mode=hidden`: the backend suppresses all speakers.
Collapsed/default/expanded modes allow the native horizontal presentation.

## Shared types

```ts
type Timing = {
  timezone: string; // IANA event timezone; never substitute the phone's zone
  startsAt: string | null; endsAt: string | null; // ISO instants when unambiguous
  startsOn: string | null; endsOn: string | null; // event-local YYYY-MM-DD
  state: "upcoming" | "live" | "past" | "unscheduled";
};
type EventSummary = {
  id: string; type: "simple" | "complex"; title: string;
  imageUrl: string | null; location: string | null; timing: Timing;
};
type DelegateTicket = {
  key: string; bookingId: string; eventId: string; eventType: "simple" | "complex";
  sessionId: string | null; title: string; ticketName: string | null;
  eventTitle: string; attendeeName: string | null;
  bookingReference: string | null; location: string | null; timing: Timing;
  qr: { status: "ready" | "not_prepared" | "not_available"; payload: string | null };
};
type RegistrationCard = {
  key: string; event: EventSummary;
  tickets: { bookingId: string; ticketName: string | null;
    bookingReference: string | null; status: string }[];
  canOpenAgenda: boolean;
};
type AgendaEntry = {
  id: string; title: string; description: string | null;
  location: string | null; timing: Timing; trackIds: string[];
  isAllTracks?: boolean; // New backend always sends a boolean; older backends omit it.
};
type NextItem = {
  eventId: string; eventType: "simple" | "complex"; sessionId: string | null;
  title: string; location: string | null; timing: Timing;
  basis: "event_registration" | "ticket_entitlement";
  alternativeCount: number;
};
```

`qr.payload` is the existing **raw check-in token**, already accepted by the
scanner. Encode it exactly; do not make a QR from booking IDs, URLs, agenda IDs,
JSON or your own token. Treat it as private: no analytics/logging, shared storage
or cross-user caches. Each complex-session QR remains separate per booking.

## Home response

```ts
type ConferenceHome = {
  conferenceV1: true; serverTime: string; refreshAfterSeconds: 30;
  viewer: { firstName: string; lastName: string };
  todayTickets: DelegateTicket[];
  registrations: { upcoming: RegistrationCard[]; past: RegistrationCard[];
    unavailable: RegistrationCard[] };
  next: NextItem | null;
};
```

The server internally reads complete, bounded pages. Do not infer "no tickets"
from failed requests. Registration cards group the delegate's multiple tickets
for the same event; individual QR identities are never merged.

* Personalise the welcome with `viewer.firstName`.
* Put today's QR carousel first; hide the whole section when empty.
* Use one horizontal page per `DelegateTicket`, with a clear current/total
  indicator. Display `eventTitle`, `title` when different (the complex session),
  attendee/ticket name, dates/time, reference and room/location.
* For `not_prepared`, POST once per distinct booking currently being displayed
  or in today's carousel, then replace its tickets/refetch home. Coalesce
  concurrent requests. Show an explicit retry state on failure; never fabricate
  a QR. `not_available` is not a reason to prepare repeatedly.
* Banner-image cards follow: Upcoming first, Past in a clearly separate section.
  Use a themed fallback when the image is null. Preserve server ordering.
* Render `unavailable` in a separate "Event details unavailable" section.
  These retain an owned historical ticket whose event was deleted/detached;
  do not classify unknown dates as past/future or navigate using its event ID.
* `canOpenAgenda=false` disables agenda navigation and explains registration
  status rather than exposing another purchaser's or cancelled ticket's agenda.

## Agenda and QR preparation

For the authoritative **`entries[].isAllTracks`** field and single-pill native
rendering rule, see [`CONFERENCE-ALL-TRACKS.md`](CONFERENCE-ALL-TRACKS.md).
Do not infer “All tracks” by comparing the delegate-visible track arrays.

```ts
type ConferenceAgenda = {
  conferenceV1: true; serverTime: string;
  event: EventSummary;
  tracks: { id: string; name: string; colour: string | null }[];
  entries: AgendaEntry[];
  tickets: DelegateTicket[];
};
type PreparedTicket = {
  conferenceV1: true; serverTime: string; tickets: DelegateTicket[];
};
```

Simple events use existing chronological agenda rows. Complex events expose
only sessions and display tracks covered by this delegate's confirmed tickets.
Keep track identity by ID, not name. Shared sessions may appear in several
entitled tracks but must not become extra ticket/QR identities.

Offer a **View ticket** control within the agenda using its `tickets` array,
so tickets and QR codes for dates other than today are still accessible.
Prepare missing eligible identities with the same POST flow, not a new QR scheme.

Keep past sessions accessible but muted, mark live sessions clearly, and keep
future sessions prominent. Respect light/dark themes and sufficient contrast.
Render descriptions as safe text, not arbitrary WebView HTML.

## Sticky next-item bar

For the complete authoritative browsing extension, see
[`CONFERENCE-UP-NEXT.md`](CONFERENCE-UP-NEXT.md). New home responses add
`upNextV1: true` and `upNext: { version: 1, complete: true, nextCursor: null,
initialItemId: string | null, items: UpNextItem[] }`. Existing `next` remains
unchanged. The initial selection is explicit and need not be the first list
item. Do not reconstruct eligibility from registration cards or track names.

Keep a single shared home query/store across every delegate screen. The
unobtrusive top bar reads `home.next`; null hides it. Pressing it opens the event
agenda and focuses `sessionId` when supplied. It must not overlap navigation or
scrollable content.

The server prefers a currently live entitled session, then the next eligible
session/event. Complex sessions come from existing ticket coverage: do not claim
the user made a separate session reservation. `alternativeCount > 0` means
simultaneous eligible alternatives; show a small "+N alternatives" indication.

Refresh on entry, app foreground, and every 30 seconds while Conference is
active. Use `serverTime` to account for phone clock drift; do not keep a stale
next item indefinitely after a failed refresh. Event-local dates decide today,
including multi-day events and sessions spanning midnight.

## Errors and cache lifecycle

* 401: expire the authenticated view and return to login.
* 403/404: do not bypass access by opening a public/staff endpoint. The API
  honours existing `events.my-tickets` access, including parent/member-specific
  exclusions; `CONFERENCE_ACCESS_FORBIDDEN` does not mean the desk is allowed.
* 409 on preparation: ticket is not currently eligible; refetch home/agenda.
* 503/network: show unavailable/retry, never an authoritative empty result.
* Unsupported/malformed contract: no invented fallback to raw booking APIs.
* Scope all requests/caches to login, tenant and API environment. Cancel and clear
  them on logout/switch; discard late responses from previous generations.
* Do not display cached QR tokens offline as proof of current entitlement.

Error envelopes are `{ error: string, code?: string }`. Codes are
`AUTHENTICATION_REQUIRED` (401), `CONFERENCE_ACCESS_FORBIDDEN` (403),
`CONFERENCE_NOT_FOUND` (404), `CONFERENCE_TICKET_INELIGIBLE` (409),
`CONFERENCE_INVALID_REQUEST` (400), and `CONFERENCE_UNAVAILABLE` (503).

## Native acceptance checks

Cover no registrations; one/many today's QRs; multiple tickets to one complex
event; purchased-for-someone-else exclusion; cancelled/pending/online tickets;
simple agenda; multi-track/day-limited coverage; past/live/future sessions;
midnight/DST/timezone differences; next-bar navigation from every delegate
screen; access changes, offline/error states and light/dark layouts.

Do not enable against the live API until matching backend deployment is
confirmed. Main-project tests are not native UI verification.
