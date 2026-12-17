# Mobile handoff: Personal Agenda ("My Agenda") for Multi-Track Complex Events

**Status:** backend implemented in source (`api/_lib/sessionIntentions.js`, `api/_lib/conferenceService.js`, `api/mobile/conference/index.js`, `shared/personalAgenda.js`). Install migration `supabase/migrations/202801140001_complex_event_session_intentions.sql` and deploy the matching main-app backend to the mobile app's configured API environment before live mobile testing.

This contract is shared with the main web app (`/api/complex-event-bookings/session-intentions`) so delegate selections sync across mobile and web once web UI is added.

---

## 1. Capability gating (fail closed)

Never infer eligibility on the client from track arrays or ticket names. Only render personal agenda controls ("My Agenda" tab/filter and session attend toggles) when **both** conditions are true on the agenda response:

```ts
const canBuildPersonalAgenda =
  agenda.personalAgendaV1 === true &&
  agenda.personalAgenda?.eligible === true;
```

- If `personalAgendaV1` is missing or `false`: the backend does not yet have the personal-agenda table/feature available — hide all "My Agenda" UI cleanly.
- If `personalAgendaV1 === true` and `personalAgenda.eligible === false`: the event is a simple event, a single-track complex event, or this delegate's confirmed ticket(s) only cover one track — hide "My Agenda" UI cleanly.
- When `canBuildPersonalAgenda === true`: the event has 2+ authored tracks AND this delegate's confirmed ticket(s) cover 2+ tracks. The delegate may toggle **any entitled session** in `entries` (including `isAllTracks: true` / plenary sessions) to build a complete personal schedule.

---

## 2. Reading personal agenda state (`GET /api/mobile/conference`)

Use the existing authenticated agenda request:

```http
GET /api/mobile/conference?action=agenda&eventType=complex&eventId=<complex-event-uuid>
Authorization: Bearer <existing-mobile-session>
```

### Additive response fields

```ts
export type PersonalAgendaSummary = {
  /** True only when event has >= 2 tracks AND delegate's confirmed ticket(s) cover >= 2 tracks. */
  eligible: boolean;
  /** Entitled session IDs currently marked as intended to attend, in agenda chronological order. */
  selectedSessionIds: string[];
  /** Convenience count equal to selectedSessionIds.length. */
  selectedCount: number;
  /**
   * Soft time-clash map among currently selected sessions.
   * Present only for selected sessions that strictly overlap another selected session
   * (startA < endB && startB < endA). Back-to-back sessions (endA === startB) do NOT clash.
   */
  conflictsBySessionId: Record<string, string[]>;
};

export type ConferenceAgendaEntry = {
  // All existing fields (id, title, location, trackIds, isAllTracks, timing, speakerIds, surveys) remain unchanged.
  id: string;
  /** True when this delegate has confirmed their intention to attend this session. */
  intendedToAttend?: boolean;
  /** Other currently selected session IDs that overlap this session's time window ([] when none or not selected). */
  conflictingSessionIds?: string[];
};

export type ConferenceAgendaResponseData = {
  // All existing top-level fields remain unchanged.
  personalAgendaV1?: boolean;
  personalAgenda?: PersonalAgendaSummary;
  entries: ConferenceAgendaEntry[];
};
```

### Sanitized `GET` example

```json
{
  "data": {
    "conferenceV1": true,
    "personalAgendaV1": true,
    "personalAgenda": {
      "eligible": true,
      "selectedSessionIds": [
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222"
      ],
      "selectedCount": 2,
      "conflictsBySessionId": {
        "11111111-1111-4111-8111-111111111111": ["22222222-2222-4222-8222-222222222222"],
        "22222222-2222-4222-8222-222222222222": ["11111111-1111-4111-8111-111111111111"]
      }
    },
    "entries": [
      {
        "id": "11111111-1111-4111-8111-111111111111",
        "title": "Clinical Track Keynote",
        "trackIds": ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
        "isAllTracks": false,
        "intendedToAttend": true,
        "conflictingSessionIds": ["22222222-2222-4222-8222-222222222222"]
      },
      {
        "id": "22222222-2222-4222-8222-222222222222",
        "title": "Research Methods Workshop",
        "trackIds": ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"],
        "isAllTracks": false,
        "intendedToAttend": true,
        "conflictingSessionIds": ["11111111-1111-4111-8111-111111111111"]
      },
      {
        "id": "33333333-3333-4333-8333-333333333333",
        "title": "Closing Plenary",
        "trackIds": [
          "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        ],
        "isAllTracks": true,
        "intendedToAttend": false,
        "conflictingSessionIds": []
      }
    ]
  }
}
```

---

## 3. Confirming or removing intention to attend (`POST /api/mobile/conference`)

```http
POST /api/mobile/conference
Authorization: Bearer <existing-mobile-session>
Content-Type: application/json
```

### Request body

```json
{
  "action": "set-session-intention",
  "eventType": "complex",
  "eventId": "<complex-event-uuid>",
  "sessionId": "<session-uuid>",
  "attending": true
}
```

- `attending: true` confirms the delegate's intention to attend (idempotent upsert).
- `attending: false` removes the session from the delegate's personal agenda (idempotent delete).

### Success response (`200 OK`)

```ts
export type SetSessionIntentionResponseData = {
  conferenceV1: true;
  personalAgendaV1: true;
  serverTime: string;
  eventId: string;
  sessionId: string;
  intendedToAttend: boolean;
  /** Other currently selected session IDs that overlap this session (empty when attending === false or no overlap). */
  conflictingSessionIds: string[];
  /** Full updated personal agenda state for immediate client reconciliation without refetching the whole agenda. */
  personalAgenda: PersonalAgendaSummary;
};
```

```json
{
  "data": {
    "conferenceV1": true,
    "personalAgendaV1": true,
    "serverTime": "2026-12-17T09:15:00.000Z",
    "eventId": "<complex-event-uuid>",
    "sessionId": "11111111-1111-4111-8111-111111111111",
    "intendedToAttend": true,
    "conflictingSessionIds": [],
    "personalAgenda": {
      "eligible": true,
      "selectedSessionIds": ["11111111-1111-4111-8111-111111111111"],
      "selectedCount": 1,
      "conflictsBySessionId": {}
    }
  }
}
```

### Error responses

| HTTP | `code` | Meaning & recommended UX |
|---|---|---|
| `400` | `CONFERENCE_INVALID_REQUEST` | Invalid `eventType`, non-UUID `eventId`/`sessionId`, or non-boolean `attending`. |
| `401` | `AUTHENTICATION_REQUIRED` | Session expired — trigger normal sign-in/refresh flow. |
| `403` | `PERSONAL_AGENDA_INELIGIBLE` | Delegate's confirmed ticket(s) no longer cover 2+ tracks on a multi-track event — refetch agenda and hide personal agenda controls. |
| `403` | `CONFERENCE_ACCESS_FORBIDDEN` | Role/tenant no longer allows conference access. |
| `404` | `CONFERENCE_NOT_FOUND` | Confirmed booking or event not found. |
| `404` | `CONFERENCE_SESSION_NOT_FOUND` | Session is not in the delegate's entitled agenda (e.g. session removed or ticket re-scoped) — refetch agenda and show a brief toast. |
| `503` | `CONFERENCE_UNAVAILABLE` | Transient backend/DB failure — rollback optimistic state and offer retry. |

---

## 4. Recommended Mobile UX Specification

1. **Agenda view mode toggle (only when `canBuildPersonalAgenda === true`):**
   - Show a compact segmented control at the top of the complex event agenda screen:
     - **All Sessions** (default)
     - **My Agenda** with a live badge count (`personalAgenda.selectedCount`), e.g. `My Agenda (4)`.
   - When **My Agenda** is active, filter `entries` to those where `intendedToAttend === true` (retaining day grouping and chronological order).
   - Empty state for **My Agenda** (`selectedCount === 0`): explain briefly *"Tap any session to confirm you plan to attend and build your personal schedule."* with a quick button back to **All Sessions**.

2. **Session card & detail confirmation flow:**
   - **On each session card:** display a clear status pill/icon when `intendedToAttend === true` (e.g., checkmark badge *"Attending"* or *"In My Agenda"*), plus a subtle amber warning pill (*"Time clash"*) if `conflictingSessionIds.length > 0`.
   - **Clicking a session:** open the session detail sheet/modal (or inline confirmation action) with a primary action button:
     - When `intendedToAttend === false`: **"Confirm attendance"** / **"Add to My Agenda"** -> sends `POST` with `attending: true`.
     - When `intendedToAttend === true`: **"Remove from My Agenda"** -> sends `POST` with `attending: false`.
   - **Optimistic update & reconciliation:**
     - Toggle locally immediately for snappy responsiveness, disable duplicate taps while in-flight for that `sessionId`, then reconcile `personalAgenda` and every entry's `intendedToAttend` / `conflictingSessionIds` directly from the `POST` response (`data.personalAgenda.selectedSessionIds` and `data.personalAgenda.conflictsBySessionId`).
     - On network or non-200 error, roll back the optimistic toggle and show a non-blocking error toast.

3. **Soft time-clash warning (non-blocking):**
   - Overlapping selections are **allowed** on the server — never prevent a delegate from confirming two concurrent sessions.
   - When `conflictingSessionIds.length > 0` (either on initial load or immediately after a `POST` response), resolve those IDs against `entries` to show a helpful non-blocking note in the session detail sheet (e.g. *"Overlaps with Research Methods Workshop (10:00–11:00)"*) and a subtle clash badge on both overlapping cards in **My Agenda**.

4. **Non-authority boundaries:**
   - Confirming intention to attend is a **planning aid** for the delegate and provides **headcount estimates** for event organisers.
   - It does **not** alter ticket entitlement, QR admission tokens, session capacity, check-in status, or survey eligibility. Do not gate QR display or session check-in on `intendedToAttend`.

---

## 5. QA Checklist for Mobile Agent

- [ ] Simple event: no "My Agenda" toggle or attend CTA rendered.
- [ ] Single-track complex event (or delegate with a 1-track ticket on a multi-track event): `personalAgenda.eligible === false` -> no "My Agenda" toggle or attend CTA rendered.
- [ ] Multi-track complex event with `all_tracks` ticket or 2+ linked tracks: "My Agenda" toggle and attend CTA appear.
- [ ] Delegate can confirm and remove both track-specific sessions and `isAllTracks: true` (plenary) sessions.
- [ ] Selecting two overlapping sessions succeeds on both, and both display the soft time-clash indicator referencing each other; removing one clears the clash indicator on the other.
- [ ] Back-to-back sessions (`10:00–11:00` and `11:00–12:00`) do NOT show a clash indicator.
- [ ] Killing and reopening the app (or pulling to refresh) preserves selections from `GET /api/mobile/conference?action=agenda`.
- [ ] Network failure during `POST` rolls back the optimistic state cleanly and allows retry.
