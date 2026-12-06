# Mobile handoff: “All tracks” agenda pill

**Status:** backend implemented in source; deploy the matching main-app backend
to the mobile app's configured API environment before testing. No database
migration, new event setting or native build was performed here.

## Endpoint and field

Use the existing authenticated request:

```http
GET /api/mobile/conference?action=agenda&eventType=complex&eventId=<parent-event-uuid>
Authorization: Bearer <existing-mobile-session>
```

The additive field is **`data.entries[].isAllTracks`**:

```ts
type AgendaEntry = {
  // All existing session, timing, speaker and track fields remain unchanged.
  id: string;
  trackIds: string[];
  isAllTracks?: boolean;
};
```

The new backend always sends a boolean for every agenda entry. It is optional in
the native type only for compatibility with older backend deployments.
There is no additional capability flag.

## Rendering instructions

```ts
if (entry.isAllTracks === true) {
  // Render exactly one pill: “All tracks”.
  // Do not also render the individual track pills for this session card.
} else {
  // Existing track pills: resolve entry.trackIds against data.tracks by ID.
}
```

- **True:** one neutral/shared “All tracks” pill replaces the stack of track
  pills on that session card.
- **False or missing:** retain the current individual-track behaviour. Do not
  infer the flag from array lengths or track names.
- Reuse the same rule wherever that agenda session card is rendered. A local
  ticket selection/filter must not recalculate or overwrite the flag.
- Keep all existing track data for filtering, grouping and track detail views.
  This change only alters the pill presentation, not the session's eligibility.
- No new profile, ticket or track request is needed.

## Exact server meaning

The server checks **all authored tracks for the parent event**, not just the
tracks visible to this delegate:

| Event/session | `isAllTracks` |
|---|---|
| Complex event with two or more tracks; session explicitly assigned to every track | `true` |
| Complex event with two or more tracks; session has no track assignments and is therefore common to all tracks under the existing booking rule | `true` |
| Session assigned to only some event tracks, even if those are every track visible to this delegate | `false` |
| Delegate owns an “all tracks” ticket but the session itself covers only some tracks | `false` |
| Simple event, or complex event with zero/one authored track | `false` |

An unused but authored event track still counts toward “every track”.
Track IDs, not names, are compared; two tracks with identical names remain
distinct. Direct and junction session assignments both count.

The response still returns only entitled sessions and delegate-visible track
IDs/names. The new boolean does not reveal hidden track identities or a total
track count, and does not grant access to any additional session.

## Sanitised examples

These are illustrative excerpts, not live event or attendee data. A delegate
may see one purchased track while an eligible shared session applies to every
event track:

```json
{
  "data": {
    "tracks": [
      { "id": "<visible-track-id>", "name": "Research", "colour": "#234567" }
    ],
    "entries": [
      {
        "id": "<shared-session-id>",
        "title": "Conference welcome",
        "trackIds": ["<visible-track-id>"],
        "isAllTracks": true
      },
      {
        "id": "<track-specific-session-id>",
        "title": "Research workshop",
        "trackIds": ["<visible-track-id>"],
        "isAllTracks": false
      },
      {
        "id": "<common-trackless-session-id>",
        "title": "Lunch",
        "trackIds": [],
        "isAllTracks": true
      }
    ]
  }
}
```

All other fields remain present as previously documented; the excerpt omits
them for clarity.

## QR, filtering and refresh

- Do not use `isAllTracks` to select a booking, derive a QR, admit a delegate,
  register attendance, prepare a ticket or change session eligibility.
- Existing booking/session/QR associations and track/day restrictions are
  unchanged. Ticket selection remains a filter, not new entitlement authority.
- Refetch the normal agenda after changing event context or refreshing it.
  Retain the boolean when mapping/caching API entries.
- There is no separate realtime signal for this field. A fresh agenda read
  reflects saved event/session track edits.
- On an agenda fetch error, use the existing explicit error/retry flow rather
  than treating a failed response as an empty track list.

## Native acceptance checks

1. A session assigned to every track shows one “All tracks” pill on a narrow
   phone screen, with no individual-track stack beside/below it.
2. A track-specific session still shows its proper individual track pill.
3. A delegate restricted to one track does **not** see “All tracks” on every
   session; a genuinely shared session can still show it.
4. A common trackless session gets the shared pill in a multi-track event.
5. Simple and single-track events keep their existing presentation.
6. Multiple tickets, duplicate track names, and day-restricted tickets do not
   change the classification or add duplicate agenda sessions.
7. Older backend responses missing the flag still render normally.
8. Switching tenants/events or refreshing after edited assignments does not
   retain the previous session's boolean.

## Backend verification boundary

Source-level API tests cover the cases above, tenant/event isolation, hidden
track preservation, complete track pagination, failure handling and unchanged
QR/session associations. No authenticated response on `dev.iconn.app`,
TestFlight UI or Android UI was verified by the main-app agent for this change.
