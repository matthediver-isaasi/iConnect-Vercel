# Mobile handoff: authoritative UP NEXT browsing

**Contract date:** 6 December 2026. Implemented in main-app source; **not
deployed to `dev.iconn.app` at verification**. No database migration or native
build is required. Native UI belongs in the separate active mobile project.

## Request

```http
GET /api/mobile/conference?action=home
```

Use the configured API origin and existing authenticated Conference transport.
No additional permissions, attendee identifiers, event ownership assertions,
track-name filters, QR preparation or new login flow are needed.

## Existing feed and compatibility

The previous home contract exposes **one** `data.next`, plus registration cards.
There was no complete cross-event list of eligible agenda entries. Registration
cards, ticket ownership by a purchaser, public agendas and staff event lists
must not be combined on the phone to invent that list.

The additive extension is **`data.upNextV1: true`** and **`data.upNext`**.
`data.next` retains its exact previous selection algorithm, fields, null
behaviour and `alternativeCount`; adding parent events must not change it.

## Exact response types

All existing home fields remain unchanged. The additions are:

```ts
type UpNextTiming = {
  timezone: string;              // IANA event timezone
  startsAt: string | null;       // ISO instant, only when unambiguous
  endsAt: string | null;
  startsOn: string | null;       // Event-local YYYY-MM-DD
  endsOn: string | null;
  state: "live" | "upcoming";
};

type UpNextItem = {
  id: string;                   // Opaque stable identity, not an array index
  eventId: string;
  eventType: "simple" | "complex";
  sessionId: string | null;
  title: string;
  location: string | null;
  timing: UpNextTiming;
  basis: "event_registration" | "ticket_entitlement";
};

type UpNextFeed = {
  version: 1;
  complete: true;
  nextCursor: null;
  initialItemId: string | null;
  items: UpNextItem[];
};

// Existing ConferenceHome from CONFERENCE.md, with two additive fields:
type BrowsableConferenceHome = ConferenceHome & {
  upNextV1: true;
  upNext: UpNextFeed;
};
type Response = { data: BrowsableConferenceHome };
```

`version` identifies this list contract, not an application build or database
version. Require **literal `upNextV1 === true`** and supported
`upNext.version === 1` before enabling browsing. A missing flag means an older
backend: retain the single-item `data.next` experience, not a locally inferred
feed. An unsupported/malformed version is unavailable, not an empty list.

Identity construction is currently:

| Item | `id` | `sessionId` | `basis` |
|---|---|---|---|
| Parent event, either type | `event:{eventType}:{eventId}` | `null` | `event_registration` |
| Simple-event agenda row | `session:simple:{eventId}:{agendaRowId}` | Agenda row ID | `event_registration` |
| Complex-event session | `session:complex:{eventId}:{sessionId}` | Session ID | `ticket_entitlement` |

Treat `id` as opaque. A simple agenda row is navigation context, not a
complex-session admission target. Multiple owned tickets covering a shared
complex session produce **one item**, with identity independent of booking IDs,
title changes, QR preparation and display track names. The synthetic
simple-event fallback and its parent event are also one item.

## Eligibility and timing

- Every event comes from the viewer's own tenant-scoped attendee registrations,
  using the existing Conference ownership checks. A parent event needs at least
  one **confirmed** owned registration. Staff/event creator/purchaser status
  alone does not qualify.
- Pending/cancelled bookings, another attendee's tickets, foreign-tenant rows
  and missing/deleted event details do not add items.
- Simple-event agenda rows inherit that confirmed event registration.
- Complex sessions use the existing canonical ticket/session programme
  resolver: ticket tracks **AND event-local valid days**, including direct,
  junction and common-session coverage. No session code needs to exist.
  Combining tickets does not bypass each ticket's day restrictions.
- The list includes only candidates classified `live` or `upcoming` by existing
  server timing, with a known start date or instant. Past and unscheduled
  candidates are excluded. Date-only events remain browsable without inventing
  a clock; date-only sessions are included only when the existing resolver and
  timing rules actually classify them as eligible/upcoming.
- Online events and QR-disabled events can still appear. This is a programme
  feed, not an admission-code availability feed. It contains no QR payloads or
  attendee details.

Parent-event inclusion is **not** permission to attend every session. Likewise,
`ticket_entitlement` describes current ticket coverage, not proof that a
delegate separately reserved a session. Use existing agenda/booking QR
associations for ticket display and admission; do not derive them from this list.

## Ordering and initial selection

The server supplies this order; do not re-sort by phone time or track name:

1. Live items, then upcoming items.
2. Within either group, ascending start key: ISO `startsAt`, otherwise
   `startsOn + "T00:00:00"` as a **sorting key only**, not an authored instant.
3. Equal start keys use ascending stable `id` through the server comparator.

**Use `initialItemId`, not necessarily `items[0]`:**

- When legacy `data.next` is non-null, it points to the item with exactly the
  same event/type/session association, title, location, timing and basis.
  A parent event can precede it in the ordered list.
- When `data.next` is null but browsing items exist, it points to `items[0]`.
  This supports date-only events and a still-live parent after the final
  agenda session, without changing the old null behaviour.
- For an empty list, `initialItemId` is null.

On refresh, the client may retain an explicitly browsed ID only while it
remains in the new authoritative list; otherwise reset to the new
`initialItemId`. Do not union old items with the new list. Open the existing
event agenda using `eventType` and `eventId`; focus `sessionId` when non-null.

## Completeness, errors and refresh

The list is **complete and not client-paginated** for a successful home read.
`complete` is true and `nextCursor` is null, including a genuinely empty list.
There is no list limit, cursor request parameter or per-event fetch needed on
mobile. Internal server reads use complete bounded pages; reaching a safety
limit or failing a later page yields **503 `CONFERENCE_UNAVAILABLE`**, never a
successful truncated or authoritative empty feed.

Use `data.serverTime` and the existing `refreshAfterSeconds: 30`. Share one home
query across delegate screens; refresh on foreground/entry and every 30 seconds
while Conference is active. Cache by origin, viewer and tenant; clear on
logout/tenant change. Existing My Tickets permissions and revocation still
apply. Responses remain private/no-store.

401 expires the signed-in state. 403 denies Conference; neither staff access
nor a public agenda is a fallback. Network/503 errors are unavailable/retry,
not “no eligible events”. Do not display stale eligibility indefinitely.

## Verification and deployment evidence

At verification, Vercel resolved `dev.iconn.app` to READY deployment
`dpl_EeAPeERCsxcnTUeb1NZnf2441e61`, branch `mobapp`, source commit
`319b68c2de1b73dda0e7d79f285e931cf9e6ec0b`. That revision's home implementation
contains only the previous `next: conferenceNext(candidates)` and has no
`upNext` feed. An unauthenticated request to the actual home URL returned
401 `AUTHENTICATION_REQUIRED`; that check confirms the auth boundary only,
not a signed-in response.

**The extension requires a matching backend deployment.** No signed-in hosted
response was fetched. No migration, live data write, application deployment or
native build was performed. Mobile should confirm the capability/version in
its normal authenticated home response after rollout before enabling browsing.

All **52 Conference API checks passed**, including the seven new browsing
checks. The wider `delegate-conference` suite passed **87 of 88** checks: its
existing, unchanged programme/PDF duration-only assertion expects a
`duration_minutes` projection that the canonical session reader intentionally
does not select. That unrelated assertion and its source remain unchanged.
