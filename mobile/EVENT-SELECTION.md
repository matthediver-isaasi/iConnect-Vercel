# Mobile handoff: check-in event selection

**Status:** The web picker is implemented in this repository. Native UX changes
belong in the separate mobile app project. No native build or publishing is
authorised by this handoff. The matching backend changes have not been deployed
or verified on the mobile host by this work.

## API and identity

Use the app's existing configured backend (currently `https://dev.iconn.app`):

```http
GET /api/admin/event-checkin?action=events
Authorization: Bearer <existing session>
```

Keep existing tenant authentication/context handling. Never embed a session in a
URL. No new endpoint, migration, capability flag, or query parameter is needed
for these filters. Filtering/search is client-side over the returned list.

```ts
type CheckinEvent = {
  id: string;
  title: string | null;
  start_date: string | null;
  end_date: string | null;
  location?: string | null; // older deployed backends may omit it
  type: "simple" | "complex";
};
type EventsResponse = { data: CheckinEvent[] };
```

The current source returns all eligible in-person, QR-enabled tenant events,
including past events, with `location`; it pages both backing tables rather than
silently limiting them to 200 each. Until that backend is deployed, the native
app must not claim it has verified a complete event list. Do not infer or invent
missing locations. API errors have `{ error: string }` and appropriate non-2xx
status; do not convert failed loading to an empty events state.

Use the row's `id` as `eventId` and row's `type` as `eventType` for subsequent
dashboard, scanner, statistics, station and badge requests. Never derive type
from the title. Use `(type, id)` for native list identity.

## Required UX

1. Default heading: **Today’s Events**. Display events whose date range includes
   today. Include multi-day events that started earlier and finish today/later.
2. **Show All Events** switches to the full eligible list with past events
   suppressed. Its return action is **Today’s Events**.
3. **Show Past Events** defaults off and also applies to search. When enabled,
   switch to the full-list view so the toggle actually exposes past events even
   if the user was on Today. Change its label to **Hide Past Events**.
4. Turning past events off keeps the full-list view but removes past results.
   Returning to Today resets the past toggle off. Preserve the search text.
5. Provide a separate event-name search, trimmed and case-insensitive. Search
   across all available dates, not only today's subset, but continue to exclude
   past events unless the past toggle is on. Clearing search returns to the
   chosen Today/All view.
6. Every event card shows title, date (including year), multi-day date range
   where relevant, and location. Use **Date to be confirmed** /
   **Location to be confirmed** when absent. Preserve the multi-session marker.
7. Sort visible events by start date ascending; undated/invalid starts last,
   title as a tie-breaker. Searching or showing past never reverses sorting.
8. Provide distinct loading, load-error/retry, no events today, no available
   events, and no search matches states. When past events are hidden, the
   no-matches state should suggest enabling them.
9. Filtering only changes the picker. Do not mark attendance, print, delete
   records, reset an active scan workflow, or silently select another event.
   Preserve existing station-selection, scanner and statistics navigation.

## Exact date rules

Use the device/browser's **local calendar day**, not UTC and not a trailing
24-hour window. No event/tenant timezone is present in this API contract.
Parse `YYYY-MM-DD` as a local calendar date (do not parse it as UTC midnight);
parse timestamps with their supplied offset, then take the local calendar day.

```text
start = valid parsed start_date, otherwise unknown
end = valid parsed end_date, otherwise start
today = current local calendar day

past = end is known AND localDay(end) < today
runningToday = start is known
               AND localDay(start) <= today <= localDay(end)

base = search is nonempty OR All view ? allEvents : runningTodayEvents
visible = base where (includePast OR NOT past)
                   AND (search empty OR title contains trimmed search)
```

An event ending today remains available until the next local day, even if its
clock time has passed. Missing/invalid end falls back to start. Unknown dates
are not automatically classified as past; they remain in All/search but not
Today without a valid start. Recompute when the app resumes and when the local
day changes while open (the web checks once a minute and on window focus).

Do not send `showPast`, `showAll` or `search` to this endpoint expecting server
filtering; these are local UX state only.

## Acceptance checks for the mobile agent

- Today-only event, spanning event, event ending today, yesterday-only event,
  future event, and missing/invalid date fixtures.
- Default Today includes current/spanning/ending-today, never yesterday/future.
- All includes current/future/unknown dates and excludes yesterday by default.
- Search finds future events without first opening All; past matches require
  Show Past Events. Toggle changes update existing search results immediately.
- Show Past from Today exposes past events; returning to Today resets it.
- Date-only values near UTC offsets do not shift to another calendar day.
- Foreground/day rollover refreshes classification without modifying records.
- Simple and complex event selection sends the correct id/type downstream.
- No attendance or printing POSTs are triggered by any picker interaction.
- Preserve the badge-capability gates and existing native session handling.

Web reference: `client/src/components/events/EventCheckInEventPicker.jsx`.
API reference: `api/_lib/checkinEventList.js` and
`api/admin/event-checkin/index.js`.
Browser regression: `tests/event-checkin-dashboard-qr.browser.test.mjs`.
