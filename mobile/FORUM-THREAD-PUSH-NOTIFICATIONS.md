# Forum & Per-Thread Push Notifications — Backend Contract & Mobile Handoff

## Overview

Members can now manage push notifications for **Forums** at two levels:
1. **Module level (`topics.forums`)** in Push Notification Settings alongside existing topics (`eventAnnouncements`, `inbox`, `news`, `blogs`, `jobs`, `resources`).
2. **Per-thread level (`mobile_push_forum_thread_preference`)** so members who have enabled Forum push notifications can easily silence (mute) or re-enable push alerts on individual threads directly from a thread list, a thread screen, or a "Muted Forum Threads" list in Notification Settings.

### Precedence Model

| `allEnabled` | `topics.forums` | Per-thread override | Push delivered for new replies? |
| --- | --- | --- | --- |
| `false` | any | any | **No** |
| `true` | `false` | any | **No** |
| `true` | `true` | none (`default`) or `enabled: true` | **Yes** (unless viewer is the post author or lacks group/role access) |
| `true` | `true` | `enabled: false` (`muted`) | **No** |

- **No self-notifications:** The backend never pushes a forum post/reply back to its own author.
- **Strict group & role access:** Group-linked forum threads only push to active members of that group (and matching `allowed_group_roles` when configured) or privileged admins.
- **Zero historical spam:** The `forums` discovery cursor initializes to `now()` on first run after rollout, so existing historical forum posts are never pushed retroactively.

---

## Rollout Status

- **Backend & unit tests:** Implemented and passing locally (`api/mobile/notifications/index.js`, `api/_lib/mobileNotificationsAccess.js`, `api/_lib/mobileNotificationsService.js`, `api/_lib/mobilePushPayloads.js`, `api/_lib/mobilePushWorker.js`, `api/_lib/mobileMemberGroupsService.js`).
- **Database migration:** **Installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-21 as managed version `20261221105035` (`mobile_push_forum_threads`).** `mobile_push_preference.forums`, expanded `mobile_push_cursor`/`mobile_push_delivery` CHECK constraints, and private RLS table `public.mobile_push_forum_thread_preference` are live with PostgREST schema reloaded. Backend deployment is required to expose the new `/api/mobile/notifications` actions and start forum push dispatch.

---

## Authentication & Headers

All requests use the standard mobile bearer session:

```http
Authorization: Bearer <session_token>
```

All `POST` requests must send `Content-Type: application/json`.

---

## API Reference

### 1. Capabilities

`GET /api/mobile/notifications?action=capabilities`

New fields added to the existing capabilities response:
- `forumThreadPreferencesV1`: `boolean` — gate per-thread mute controls on this flag.
- `supportedTopics`: now includes `"forums"`.
- `availableTopics.forums`: `boolean` — `true` when the user has access to Member Groups / Forums under live RBAC and Mobile App Navigation settings.

```json
{
  "data": {
    "pushNotificationsV1": true,
    "pushRegistrationV1": true,
    "forumThreadPreferencesV1": true,
    "supportedTopics": [
      "eventAnnouncements",
      "inbox",
      "news",
      "blogs",
      "jobs",
      "resources",
      "forums"
    ],
    "availableTopics": {
      "eventAnnouncements": true,
      "inbox": true,
      "news": true,
      "blogs": true,
      "jobs": true,
      "resources": true,
      "forums": true
    }
  }
}
```

---

### 2. Module Preferences (Existing Endpoint — Extended)

`GET /api/mobile/notifications?action=preferences&installationId=<uuid>`  
`POST /api/mobile/notifications` with `{ "action": "update-preferences", "topics": { "forums": true } }`

Additions to the response:
- `preferences.topics.forums`: `boolean` (defaults to `true`).
- `mutedForumThreadCount`: `number` — count of forum threads the user has currently silenced (handy for a badge/subtitle on a "Muted Forum Threads" row in Settings, e.g. `"3 muted"`).

---

### 3. Inline Thread State on Forum Endpoints (Zero Extra Round Trips)

Both existing mobile group forum endpoints now include two additive fields on every thread object:

- `GET /api/mobile/member-groups?action=forum-threads&groupId=<uuid>` → each item in `data.items[]` includes:
  ```json
  {
    "id": "33333333-3333-3333-3333-333333333333",
    "title": "Annual Conference Ideas",
    "pushMuted": false,
    "pushPreference": "default"
  }
  ```
- `GET /api/mobile/member-groups?action=forum-posts&groupId=<uuid>&threadId=<uuid>` → `data.thread` includes:
  ```json
  {
    "id": "33333333-3333-3333-3333-333333333333",
    "title": "Annual Conference Ideas",
    "pushMuted": true,
    "pushPreference": "muted"
  }
  ```

`pushPreference` is one of `"default" | "muted" | "enabled"`. Use `pushMuted` (`true` when muted, `false` otherwise) to render the bell / muted-bell icon immediately without an extra API call.

---

### 4. List or Look Up Per-Thread Preferences

`GET /api/mobile/notifications?action=forum-thread-preferences`

Optional query parameters:
- `filter=muted|all` (default `"muted"` when no `threadId`/`threadIds` is supplied) — powers the **"Muted Forum Threads"** screen in Notification Settings.
- `groupId=<uuid>` — optional filter to a single member group's forum.
- `threadId=<uuid>` — look up a single thread (returns `override: "default"` if no override row exists).
- `threadIds=<uuid>,<uuid>,...` — batch look up up to 50 threads.

```json
{
  "data": {
    "scope": {
      "tenantId": "11111111-1111-1111-1111-111111111111",
      "userId": "22222222-2222-2222-2222-222222222222"
    },
    "allEnabled": true,
    "forumsTopicEnabled": true,
    "items": [
      {
        "threadId": "33333333-3333-3333-3333-333333333333",
        "title": "Annual Conference Ideas",
        "categoryId": "44444444-4444-4444-4444-444444444444",
        "categoryName": "General",
        "groupId": "55555555-5555-5555-5555-555555555555",
        "groupName": "Scotland Community",
        "lastPostAt": "2026-12-21T10:15:00.000Z",
        "enabled": false,
        "muted": true,
        "override": "muted",
        "effectiveEnabled": false,
        "updatedAt": "2026-12-21T10:20:00.000Z"
      }
    ]
  }
}
```

---

### 5. Silence / Accept One Thread

`POST /api/mobile/notifications`

```json
{
  "action": "set-forum-thread-preference",
  "threadId": "33333333-3333-3333-3333-333333333333",
  "enabled": false
}
```

- `enabled: false` — silences push notifications for this thread.
- `enabled: true` — explicitly accepts push notifications for this thread.
- `enabled: null` — clears the override (reverts to `"default"`).
- Convenience alias: you may send `"muted": true` (equivalent to `enabled: false`) or `"muted": false` (equivalent to `enabled: true`) instead of `enabled`.

Response:
```json
{
  "data": {
    "scope": { "tenantId": "...", "userId": "..." },
    "threadId": "33333333-3333-3333-3333-333333333333",
    "title": "Annual Conference Ideas",
    "categoryId": "44444444-4444-4444-4444-444444444444",
    "allEnabled": true,
    "forumsTopicEnabled": true,
    "enabled": false,
    "muted": true,
    "override": "muted",
    "effectiveEnabled": false,
    "mutedForumThreadCount": 1,
    "updatedAt": "2026-12-21T10:20:00.000Z"
  }
}
```

Returns `404` if the thread does not exist in the current tenant or is hidden.

---

### 6. Bulk Update / Unmute All Threads

`POST /api/mobile/notifications`

**Unmute all muted threads in one tap:**
```json
{
  "action": "bulk-set-forum-thread-preferences",
  "clearAllMuted": true
}
```

**Or update a batch of threads (up to 100):**
```json
{
  "action": "bulk-set-forum-thread-preferences",
  "threadIds": [
    "33333333-3333-3333-3333-333333333333",
    "66666666-6666-6666-6666-666666666666"
  ],
  "enabled": false
}
```

---

## APNs Payload & Deep Linking

When a new reply/post is published in an unmuted forum thread, the backend delivers:

```json
{
  "aps": {
    "alert": {
      "title": "Annual Conference Ideas",
      "subtitle": "Scotland Community · Gina Black",
      "body": "Great point — let us include a workshop track."
    },
    "sound": "default"
  },
  "kind": "forums",
  "version": 1,
  "threadId": "33333333-3333-3333-3333-333333333333",
  "postId": "77777777-7777-7777-7777-777777777777",
  "categoryId": "44444444-4444-4444-4444-444444444444",
  "groupId": "55555555-5555-5555-5555-555555555555"
}
```

**Deep-link routing on tap:**
- When `payload.kind === "forums"` and `payload.groupId` + `payload.threadId` are present, navigate straight to the Group Forum Thread screen for `(groupId, threadId)` (and optionally scroll/highlight `postId`).

---

## Recommended Mobile UX

1. **Thread Detail Header (primary entry point):**
   - Show a compact bell toggle button in the top-right header (`bell` when active, `bell-off` when `thread.pushMuted === true`).
   - Tapping performs an optimistic toggle via `set-forum-thread-preference` (`muted: !pushMuted`) with a brief toast (`"Thread notifications silenced"` / `"Thread notifications on"`), rolling back on error.
   - If `allEnabled === false` or `topics.forums === false`, either show a muted/disabled bell or tapping shows a short prompt linking to Notification Settings ("Forum push notifications are turned off in Settings").
2. **Thread List Row (fast silence without opening):**
   - Show a subtle muted-bell badge on rows where `item.pushMuted === true`.
   - Support a swipe action or overflow menu (`Mute notifications` / `Unmute notifications`) calling `set-forum-thread-preference` and updating the local list item + `mutedForumThreadCount`.
3. **Notification Settings → Forums:**
   - Add the **Forums** toggle (`topics.forums`) alongside existing topics when `availableTopics.forums === true`.
   - Directly beneath the Forums toggle (when `topics.forums === true` and `forumThreadPreferencesV1 === true`), show a **"Muted Forum Threads"** drill-in row displaying `mutedForumThreadCount` (e.g. `"3 muted"` or `"None"`).
   - Inside **Muted Forum Threads**, list items from `GET ?action=forum-thread-preferences&filter=muted` (showing thread title + group/category subtitle), with a one-tap **Unmute** button per row (`enabled: null`) and an **"Unmute all"** header action (`clearAllMuted: true`).

---

## Error Codes

| HTTP | `error.code` | Meaning |
| --- | --- | --- |
| `400` | `MOBILE_NOTIFICATIONS_INVALID_REQUEST` | Invalid UUID, missing `enabled`/`muted`, or batch size > 100 |
| `401` | `AUTHENTICATION_REQUIRED` | Missing/expired bearer session |
| `404` | `MOBILE_NOTIFICATIONS_INVALID_REQUEST` | Thread not found in current tenant or hidden |
| `503` | `MOBILE_NOTIFICATIONS_NOT_READY` | Migration `202801150017_mobile_push_forum_threads.sql` not yet installed |
| `503` | `MOBILE_NOTIFICATIONS_UNAVAILABLE` | Transient database error — retry |

---

## QA Checklist

- [ ] Capabilities reports `forumThreadPreferencesV1: true` and `"forums"` in `supportedTopics` after migration.
- [ ] Toggling `topics.forums` persists across app restarts and suppresses all forum pushes when `false`.
- [ ] Muting Thread A from the thread header immediately flips the bell icon, adds Thread A to Muted Forum Threads, and increments `mutedForumThreadCount`.
- [ ] Posting a reply on Thread A (from another member) does NOT push to the muted member, while posting on Thread B DOES push to them.
- [ ] Posting a reply on Thread B does NOT push to the post's own author.
- [ ] Tapping a forum push notification deep-links directly into `(groupId, threadId)`.
- [ ] "Unmute all" clears all muted rows and resets `mutedForumThreadCount` to `0`.
