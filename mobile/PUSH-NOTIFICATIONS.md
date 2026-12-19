# Mobile Push Notifications — Backend Contract & App Handoff

## Overview

iConnect now supports Direct APNs push notifications across six content topics, each with rich iOS banner details (`aps.alert.title`, optional `aps.alert.subtitle`, and plain-text `aps.alert.body`) and versioned deep-link routing keys:

| Topic key | Content | Delivery scope |
| --- | --- | --- |
| `eventAnnouncements` | Event Announcements | Confirmed delegates for the event (existing Conference push) |
| `inbox` | Inbox Communications | New campaign messages, transactional notifications, and project mentions addressed to the member |
| `news` | News | Newly published live news articles visible to the member's role |
| `blogs` | Blogs / Articles | Newly published live blog posts visible to the member's role |
| `jobs` | Job Board | Newly posted active, non-expired job vacancies |
| `resources` | Resources | Newly released active resources **only when at least one visible subcategory matches the member's selected Areas of Interest** (`member_resource_category`) |

Members can:
1. **Turn off all push notifications** with a single master switch (`allEnabled: false`), or
2. **Allow push notifications and toggle individual topics** (`topics.*`).

Preferences are persisted per `(tenantId, userId)` on the backend and enforced before every APNs send (including Event Announcements).

---

## Rollout Status

- **Backend source & unit tests:** Implemented and passing locally (`api/mobile/notifications/index.js`, `api/_lib/mobileNotificationsAccess.js`, `api/_lib/mobileNotificationsService.js`, `api/_lib/mobilePushPayloads.js`, `api/_lib/mobilePushWorker.js`, `api/cron/mobile-push-notifications.js`, `api/_lib/eventAnnouncementPush.js`).
- **Database migration:** `supabase/migrations/202801150016_mobile_push_notifications.sql` is ready for owner approval and installation on shared DEST. Until installed, `GET /api/mobile/notifications?action=capabilities` returns `pushNotificationsV1: false` and `preferences` / device endpoints return `503` with `code: "MOBILE_NOTIFICATIONS_NOT_READY"`.
- **Zero historical spam:** On first run after migration + deployment, the cron worker (`/api/cron/mobile-push-notifications`, scheduled every minute) initializes per-source watermarks to `now()` so previously published items are never pushed retroactively.

---

## Authentication & Headers

All requests to `/api/mobile/notifications` require the standard mobile bearer session:

```http
Authorization: Bearer <session_token>
```

- All `POST` requests MUST send `Content-Type: application/json`.
- Works for both standard `member` sessions and unified-identity `tenant_user` sessions (with automatic linked-member resolution for `inbox` and `resources` areas of interest).
- Unlike `/api/mobile/announcements`, device registration here does **not** require Conference access — any authenticated mobile user can register their device and manage push preferences.
- Calling `register-device` or `unregister-device` on `/api/mobile/notifications` also best-effort syncs `event_announcement_device` when the user has an email address, so the app only needs to register its APNs token in one place.

---

## API Reference (`/api/mobile/notifications`)

### 1. Capabilities

`GET /api/mobile/notifications?action=capabilities`

Checks whether the push notifications schema and APNs credentials are ready, and returns which topics are available to the current user under live RBAC and Mobile App Navigation settings.

```json
{
  "data": {
    "scope": {
      "tenantId": "11111111-1111-1111-1111-111111111111",
      "userId": "22222222-2222-2222-2222-222222222222"
    },
    "pushNotificationsV1": true,
    "pushRegistrationV1": true,
    "pushTransport": "direct_apns",
    "appEnvironment": "production",
    "supportedTopics": [
      "eventAnnouncements",
      "inbox",
      "news",
      "blogs",
      "jobs",
      "resources"
    ],
    "availableTopics": {
      "eventAnnouncements": true,
      "inbox": true,
      "news": true,
      "blogs": true,
      "jobs": true,
      "resources": true
    }
  }
}
```

- Hide or disable the push settings UI if `pushNotificationsV1` is `false`.
- Only show per-topic toggles where `availableTopics[topic] === true`.

---

### 2. Get Preferences & Device Status

`GET /api/mobile/notifications?action=preferences&installationId=<uuid>`

`installationId` is optional (omit if not yet generated; when provided, must be a valid UUID).

```json
{
  "data": {
    "scope": {
      "tenantId": "11111111-1111-1111-1111-111111111111",
      "userId": "22222222-2222-2222-2222-222222222222"
    },
    "pushRegistrationV1": true,
    "pushTransport": "direct_apns",
    "appEnvironment": "production",
    "deviceRegistered": true,
    "deviceRevision": 3,
    "preferences": {
      "allEnabled": true,
      "topics": {
        "eventAnnouncements": true,
        "inbox": true,
        "news": true,
        "blogs": true,
        "jobs": true,
        "resources": true
      },
      "updatedAt": "2026-12-19T12:00:00.000Z"
    },
    "availableTopics": {
      "eventAnnouncements": true,
      "inbox": true,
      "news": true,
      "blogs": true,
      "jobs": true,
      "resources": true
    },
    "resourceInterests": {
      "count": 2,
      "subcategories": ["Clinical Guidelines", "Imaging"],
      "categories": [
        {
          "categoryId": "33333333-3333-3333-3333-333333333333",
          "categoryName": "Clinical",
          "subcategories": ["Clinical Guidelines", "Imaging"],
          "wholeCategory": false
        }
      ]
    }
  }
}
```

**Notes:**
- Default for a new user with no saved row yet is `allEnabled: true` and all topics `true` (pushes only begin once the device is registered with an APNs token).
- Use `resourceInterests` to give the member clear feedback under the **Resources** toggle:
  - If `resourceInterests.count > 0`: show e.g. *"Only for your 2 selected areas of interest"* (or list `resourceInterests.subcategories`).
  - If `resourceInterests.count === 0`: show e.g. *"No areas of interest selected yet — choose categories in About Me to receive resource alerts."*

---

### 3. Update Preferences

`POST /api/mobile/notifications`

Supports partial updates — unmodified flags are preserved.

**Turn off all push notifications:**
```json
{
  "action": "update-preferences",
  "allEnabled": false
}
```

**Update individual topics (or both `allEnabled` and `topics` together):**
```json
{
  "action": "update-preferences",
  "allEnabled": true,
  "topics": {
    "inbox": true,
    "news": true,
    "blogs": false,
    "jobs": true,
    "resources": true,
    "eventAnnouncements": true
  }
}
```

**Response (`200 OK`):**
```json
{
  "data": {
    "scope": { "tenantId": "...", "userId": "..." },
    "preferences": {
      "allEnabled": true,
      "topics": {
        "eventAnnouncements": true,
        "inbox": true,
        "news": true,
        "blogs": false,
        "jobs": true,
        "resources": true
      },
      "updatedAt": "2026-12-19T12:05:00.000Z"
    },
    "availableTopics": { "...": true },
    "resourceInterests": { "count": 2, "subcategories": ["..."], "categories": [] }
  }
}
```

---

### 4. Register iOS APNs Device

`POST /api/mobile/notifications`

```json
{
  "action": "register-device",
  "installationId": "44444444-4444-4444-4444-444444444444",
  "deviceRevision": 1,
  "platform": "ios",
  "appEnvironment": "production",
  "pushTransport": "direct_apns",
  "devicePushToken": "<64-200 hex APNs device token>"
}
```

- `installationId`: persistent UUID generated once per app install and stored in secure local storage.
- `deviceRevision`: positive integer incremented monotonically on every register/unregister mutation for this installation. Repeating the exact same `deviceRevision` with identical fields is idempotent (`200 OK`); a lower revision or conflicting fields at the same revision returns `409 Conflict`.
- `appEnvironment`: must match `capabilities.appEnvironment` (`"development"` on preview/sandbox builds, `"production"` on App Store/TestFlight production builds).
- `pushTransport`: must be `"direct_apns"`.
- `devicePushToken`: raw hexadecimal APNs device token (from `Notifications.getDevicePushTokenAsync()`), NOT an Expo push token.

**Response (`200 OK`):**
```json
{
  "data": {
    "scope": { "tenantId": "...", "userId": "..." },
    "pushEnabled": true,
    "deviceRevision": 1
  }
}
```

---

### 5. Unregister Device (Logout / Account Switch / Opt-Out)

`POST /api/mobile/notifications`

Call before clearing the bearer session on logout, tenant switch, or account switch.

```json
{
  "action": "unregister-device",
  "installationId": "44444444-4444-4444-4444-444444444444",
  "deviceRevision": 2
}
```

**Response (`200 OK`):**
```json
{
  "data": {
    "scope": { "tenantId": "...", "userId": "..." },
    "pushEnabled": false,
    "deviceRevision": 2
  }
}
```

---

## APNs Payload Shapes & Deep-Link Routing

Every push notification uses `aps.sound: "default"` and populates `aps.alert.{ title, subtitle?, body }` with HTML-stripped plain text (title max 100 chars, subtitle max 100 chars, body max 160 chars truncated at word boundary with `…`).

Inspect the top-level `kind` and `version` fields when a user taps a notification to navigate directly to the item:

### 1. Event Announcement (`kind: "event_announcement"`)
```json
{
  "aps": {
    "alert": {
      "title": "Room change for Track B",
      "subtitle": "GFI Annual Conference 2026",
      "body": "Track B has moved to Auditorium 2 on the ground floor."
    },
    "sound": "default"
  },
  "kind": "event_announcement",
  "version": 1,
  "announcementId": "<uuid>"
}
```
- **Route to:** Event Announcement detail (`announcementId`).

### 2. Inbox Communication (`kind: "inbox"`)
```json
{
  "aps": {
    "alert": {
      "title": "Membership Renewal Confirmed",
      "subtitle": "GFI Secretariat · Membership",
      "body": "Thank you! Your 2027 membership is now active."
    },
    "sound": "default"
  },
  "kind": "inbox",
  "version": 1,
  "messageId": "<uuid>",
  "source": "campaign"
}
```
- `source` is one of `"campaign"`, `"transactional"`, or `"project"`.
- **Route to:** Inbox message detail (`GET /api/mobile/inbox?action=detail&id=<messageId>&source=<source>`).

### 3. News (`kind: "news"`)
```json
{
  "aps": {
    "alert": {
      "title": "Annual Policy Update",
      "subtitle": "News · Policy",
      "body": "Key regulatory changes taking effect this quarter across all member clinics."
    },
    "sound": "default"
  },
  "kind": "news",
  "version": 1,
  "postId": "<uuid>",
  "slug": "annual-policy-update"
}
```
- **Route to:** News detail (`postId` / `slug`).

### 4. Blogs / Articles (`kind: "blogs"`)
```json
{
  "aps": {
    "alert": {
      "title": "Clinical Insights 2026",
      "subtitle": "Articles",
      "body": "Reflections and practical guidance from our clinical committee…"
    },
    "sound": "default"
  },
  "kind": "blogs",
  "version": 1,
  "postId": "<uuid>",
  "slug": "clinical-insights-2026"
}
```
- **Route to:** Blog / Article detail (`postId` / `slug`).

### 5. Jobs (`kind: "jobs"`)
```json
{
  "aps": {
    "alert": {
      "title": "Senior Clinical Scientist",
      "subtitle": "Royal Hospital · London",
      "body": "£65,000 - £75,000 · Full-time — Lead our nuclear medicine imaging team."
    },
    "sound": "default"
  },
  "kind": "jobs",
  "version": 1,
  "jobId": "<uuid>"
}
```
- **Route to:** Job Board detail (`jobId`).

### 6. Resources (`kind: "resources"`)
```json
{
  "aps": {
    "alert": {
      "title": "PET-CT Quality Guidelines",
      "subtitle": "Resources · Clinical Guidelines",
      "body": "Updated calibration checklist for clinical departments."
    },
    "sound": "default"
  },
  "kind": "resources",
  "version": 1,
  "resourceId": "<uuid>",
  "matchedCategory": "Clinical Guidelines"
}
```
- **Route to:** Resource detail (`resourceId`).

---

## Recommended Mobile UI & Lifecycle

1. **Notification Settings screen** (accessible from Settings / About Me / Profile):
   - Fetch `GET /api/mobile/notifications?action=preferences&installationId=<uuid>` on mount and focus.
   - **Master switch ("Push Notifications"):**
     - Bound to `preferences.allEnabled` AND iOS permission / `deviceRegistered`.
     - Turning it **ON**:
       1. Request iOS notification permission (`Notifications.requestPermissionsAsync()`). If denied at OS level, prompt to open iOS Settings.
       2. Fetch APNs token (`Notifications.getDevicePushTokenAsync()`) and call `POST register-device` if `!deviceRegistered` or token changed.
       3. If `preferences.allEnabled === false`, call `POST update-preferences` with `{ allEnabled: true }`.
     - Turning it **OFF**:
       - Call `POST update-preferences` with `{ allEnabled: false }` (this immediately stops all pushes across all topics while preserving the user's per-topic selections if they re-enable later).
   - **Per-topic switches** (shown when `preferences.allEnabled === true`, or shown dimmed/disabled when `allEnabled === false`):
     - Render only topics where `availableTopics[key] === true`:
       - **Inbox communications** (`inbox`)
       - **News** (`news`)
       - **Blogs** (`blogs`)
       - **Job Board** (`jobs`)
       - **Resources** (`resources`) — show helper text with `resourceInterests.count` / `resourceInterests.subcategories`, and if `count === 0`, offer a button to open About Me to choose areas of interest.
       - **Event Announcements** (`eventAnnouncements`)
     - Each toggle calls `POST update-preferences` with `{ topics: { [key]: nextValue } }` (optimistic UI with rollback on error).
2. **Token refresh & session lifecycle:**
   - Re-register the APNs token on app launch after login if the OS permission is already granted and `preferences.allEnabled === true` (or if the token changed).
   - Call `POST unregister-device` before logout or switching tenant/account.
3. **Error codes to handle cleanly:**
   - `401` (`AUTHENTICATION_REQUIRED`): hand off to auth re-login flow.
   - `409` (`MOBILE_NOTIFICATIONS_CONFLICT`): refetch `preferences` to read the latest `deviceRevision`, increment it, and retry.
   - `503` (`MOBILE_NOTIFICATIONS_NOT_READY` / `PUSH_NOT_READY`): hide push controls gracefully without breaking the rest of the app.
