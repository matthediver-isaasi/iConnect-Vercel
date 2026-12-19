# Mobile App — Member Inbox (`/inbox`)

This document is the backend-to-mobile handoff contract for the native **Member Inbox** destination (`key: "inbox"`), exposing the web `/inbox` experience to authenticated mobile app members over bearer-token authentication.

All routes are live under `/api/mobile/inbox`, require an authenticated **member** session, and enforce tenant-level **Mobile App Navigation** enablement (`inbox`) plus **Role Management** RBAC (`communication.inbox`). No database migrations are required.

---

## 1. Access, Discovery & Navigation

### 1.1 Mobile Access & Navigation Discovery

Call `GET /api/auth/mobile-access` with `Authorization: Bearer <token>`.

The response now includes `inbox` in `permissions`, `destinations`, and `navigation.items`:

```json
{
  "data": {
    "mobileAccessV1": true,
    "navigationV1": true,
    "tenantId": "tenant-uuid",
    "permissions": {
      "inbox": true
    },
    "destinations": {
      "inbox": true
    },
    "navigation": {
      "version": 1,
      "defaultKey": "conference",
      "items": [
        { "key": "inbox", "label": "Inbox", "section": "member", "order": 9 }
      ]
    }
  }
}
```

- **Visibility rule:** Show the Inbox destination only when `navigation.items` contains `{ "key": "inbox" }`.
- **RBAC gate:** `communication.inbox` (Communication → Inbox in Role Management).
- **Member-only:** Inbox is strictly scoped to an authenticated member (`memberId`). Staff tenant-user sessions without a member record receive `permissions.inbox: false` and `403 MOBILE_INBOX_ACCESS_FORBIDDEN`.
- **Admin toggle:** Tenants can enable/disable, rename, and reorder `inbox` in **Mobile App Navigation** (`/MobileNavigationManagement`). When disabled, every `/api/mobile/inbox` call returns `403` with `code: "MOBILE_DESTINATION_DISABLED"` and `destination: "inbox"`.

### 1.2 Common Request & Response Rules

- **Base URL:** `/api/mobile/inbox`
- **Auth header:** `Authorization: Bearer <token>`
- **Response headers:** `Cache-Control: private, no-store, must-revalidate`, `Vary: Cookie, Authorization, Host`
- **Success envelope:** `{ "data": { ... } }`
- **Error envelope:** `{ "error": "<message>", "code": "<ERROR_CODE>" }`

| HTTP | `code` | Meaning |
| --- | --- | --- |
| `400` | `MOBILE_INBOX_INVALID_REQUEST` | Missing/invalid query parameter, action, source, folder name, or item list. |
| `401` | `AUTHENTICATION_REQUIRED` | Missing or expired bearer token. |
| `403` | `MOBILE_INBOX_ACCESS_FORBIDDEN` | `communication.inbox` excluded for the member's role/user, tenant mismatch, or non-member session. |
| `403` | `MOBILE_DESTINATION_DISABLED` | `inbox` is disabled in Mobile App Navigation (includes `destination: "inbox"`). |
| `404` | `MOBILE_INBOX_NOT_FOUND` | Message does not exist, is ineligible, or does not belong to this member. |
| `404` | `MOBILE_INBOX_FOLDER_NOT_FOUND` | Folder does not exist or does not belong to this member. |
| `405` | — | Unsupported HTTP method (`Allow: GET, POST, PATCH, DELETE`). |
| `503` | `MOBILE_INBOX_UNAVAILABLE` | Temporary database/service failure; safe to retry. |

---

## 2. Message Sources & Identity Model

The member inbox merges three independent message backends into a single chronological feed:

| `source` | `sourceGroup` | Origin | Notes |
| --- | --- | --- | --- |
| `"admin"` | `"campaign"` | Tenant-wide email campaigns | Read/pin/archive/favourite/folder state stored in `member_inbox_message_state`. |
| `"group"` | `"campaign"` | Member Group email campaigns | Includes `memberGroupId`. Same state backend as `"admin"`. |
| `"transactional"` | `"transactional"` | Transactional emails opted into inbox delivery | Includes resolved human-readable `label` (Communication Category or built-in label). |
| `"project"` | `"project"` | Project Board `@mentions` | Shared state with Project Board Inbox (`boardId`, `cardId`, `cardTitle`). Reading or archiving here syncs with the board inbox. |

> **Important — Source-qualified keys:** Because IDs come from three separate tables, always key React Native `FlatList` rows and multi-select sets by `item.key` (`"${sourceGroup}:${id}"`, e.g. `"campaign:<uuid>"`, `"transactional:<uuid>"`, `"project:<uuid>"`) — never by bare `id` alone. Pass `source: item.sourceGroup` (or `item.source`) to `detail` and mutation calls.

---

## 3. Endpoints

### 3.1 Capabilities (`GET ?action=capabilities`)

```http
GET /api/mobile/inbox?action=capabilities
Authorization: Bearer <token>
```

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "memberId": "member-uuid" },
    "inboxV1": true,
    "readOnly": false,
    "sources": ["group", "admin", "transactional", "project"],
    "sourceGroups": ["campaign", "transactional", "project"],
    "views": ["inbox", "unread", "pinned", "favourites", "archived", "folder"],
    "actions": ["read", "unread", "pin", "unpin", "archive", "unarchive", "favourite", "unfavourite", "move"],
    "features": {
      "bodySearch": true,
      "folders": true,
      "bulkActions": true,
      "unreadSummary": true
    },
    "limits": {
      "defaultPageSize": 25,
      "maxPageSize": 50,
      "maxMutationItems": 200,
      "folderNameMaxLength": 60
    }
  }
}
```

---

### 3.2 Unread Badge Summary (`GET ?action=unread-count`)

Lightweight database-side aggregation for tab badges, home widgets, and pull-to-refresh headers. Uses the exact same eligibility rules as the message list.

```http
GET /api/mobile/inbox?action=unread-count
Authorization: Bearer <token>
```

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "memberId": "member-uuid" },
    "unreadCount": 4,
    "latestSubject": "December Policy Briefing",
    "latestMessageId": "recipient-uuid",
    "latestSource": "campaign",
    "latestSentAt": "2026-12-18T10:00:00.000Z"
  }
}
```

- `latestSource` is `"campaign" | "transactional" | "project" | null`, allowing direct deep-linking to `GET ?action=detail&id=<latestMessageId>&source=<latestSource>`.

---

### 3.3 List Messages (`GET ?action=list`)

`action=list` is the default when `action` is omitted.

```http
GET /api/mobile/inbox?action=list&view=inbox&source=all&page=1&pageSize=25
Authorization: Bearer <token>
```

#### Query Parameters

| Param | Type | Default | Description |
| --- | --- | --- | --- |
| `view` | string | `"inbox"` | One of `inbox` (all non-archived), `unread`, `pinned`, `favourites`, `archived`, `folder`. |
| `folderId` | UUID | — | Required when `view=folder`. Returns `404 MOBILE_INBOX_FOLDER_NOT_FOUND` if not owned by member. |
| `source` | string | `"all"` | Optional source filter: `all`, `campaign`, `group`, `admin`, `transactional`, `project`. |
| `q` | string | `""` | Instant metadata search across `subject`, `preheader`, `fromName`, `name`, and `label`. |
| `includeBodySearch` | boolean | `false` | When `true` and `q.length >= 2`, also includes full-body HTML/text matches in the filtered list. |
| `page` | integer >= 1 | `1` | 1-based page index. |
| `pageSize` | integer 1..50 | `25` | Items per page (clamped at 50). |

#### Ordering

- All non-archived views sort **pinned messages first** (`isPinned === true`), then **newest first** (`sentAt DESC`).
- The `archived` view sorts strictly by `sentAt DESC`.

#### Response Shape

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "memberId": "member-uuid" },
    "items": [
      {
        "id": "recipient-uuid",
        "key": "campaign:recipient-uuid",
        "source": "admin",
        "sourceGroup": "campaign",
        "campaignId": "campaign-uuid",
        "memberGroupId": null,
        "boardId": null,
        "cardId": null,
        "cardTitle": null,
        "name": "Q4 Policy Digest",
        "subject": "December Policy Briefing",
        "preheader": "Key updates for December",
        "fromName": "GFI Team",
        "fromEmail": "hello@gfi.example.org",
        "label": "Policy Updates",
        "sentAt": "2026-12-18T10:00:00.000Z",
        "isRead": false,
        "isPinned": false,
        "isArchived": false,
        "isFavourite": false,
        "folderId": null,
        "readAt": null
      }
    ],
    "folders": [
      {
        "id": "folder-uuid",
        "name": "Saved",
        "count": 3,
        "createdAt": "2026-12-01T10:00:00.000Z"
      }
    ],
    "counts": {
      "inbox": 42,
      "unread": 4,
      "pinned": 2,
      "favourites": 5,
      "archived": 11
    },
    "pagination": {
      "page": 1,
      "pageSize": 25,
      "total": 42,
      "totalPages": 2,
      "hasMore": true
    },
    "appliedFilters": {
      "view": "inbox",
      "folderId": null,
      "source": "all",
      "q": ""
    }
  }
}
```

---

### 3.4 Message Detail & Auto-Read (`GET ?action=detail`)

Loads the full rendered HTML body and plain-text fallback for a single message.

```http
GET /api/mobile/inbox?action=detail&id=<id>&source=<campaign|group|admin|transactional|project>
Authorization: Bearer <token>
```

| Param | Type | Default | Description |
| --- | --- | --- | --- |
| `id` | string | required | Message ID (`item.id`). |
| `source` | string | `"campaign"` | `item.sourceGroup` (or `item.source`). |
| `markRead` | boolean | `true` | Auto-marks the message as read on open. Pass `markRead=false` to inspect without changing read state. |

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "memberId": "member-uuid" },
    "message": {
      "id": "recipient-uuid",
      "key": "campaign:recipient-uuid",
      "source": "admin",
      "sourceGroup": "campaign",
      "campaignId": "campaign-uuid",
      "memberGroupId": null,
      "boardId": null,
      "cardId": null,
      "cardTitle": null,
      "name": "Q4 Policy Digest",
      "subject": "December Policy Briefing",
      "preheader": "Key updates for December",
      "fromName": "GFI Team",
      "fromEmail": "hello@gfi.example.org",
      "label": "Policy Updates",
      "sentAt": "2026-12-18T10:00:00.000Z",
      "isRead": true,
      "isPinned": false,
      "isArchived": false,
      "isFavourite": false,
      "folderId": null,
      "readAt": "2026-12-19T09:40:00.000Z",
      "html": "<p>Hello Alice, welcome to the December digest.</p>",
      "plainText": "Hello Alice, welcome to the December digest."
    }
  }
}
```

> **Cache invalidation note (avoid refetch loops):** Because `GET ?action=detail` auto-marks the message read, invalidate only the **list** and **unread-count** queries after opening a message — **never** invalidate the currently open detail query key, otherwise an explicit "Mark unread" action followed by a detail refetch would mark it read again.

> **HTML rendering:** Render `message.html` inside a sandboxed `WebView` (`originWhitelist={['http://*', 'https://*']}`, opening external links in the system browser via `Linking.openURL` / `expo-web-browser`). Use `message.plainText` for accessibility / snippet previews.

---

### 3.5 Full-Body Search (`GET ?action=search`)

Optional standalone body search for debounced search bars (matches web `/api/communication/inbox/search` behaviour without blocking instant local/metadata filtering).

```http
GET /api/mobile/inbox?action=search&q=keynote
Authorization: Bearer <token>
```

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "memberId": "member-uuid" },
    "q": "keynote",
    "matches": [
      { "id": "project-msg-uuid", "sourceGroup": "project", "key": "project:project-msg-uuid" }
    ]
  }
}
```

- Queries shorter than 2 characters return `matches: []` immediately.

---

### 3.6 Message Actions — Single & Mixed-Source Bulk (`POST /api/mobile/inbox`)

Supports all 9 inbox actions on either a single message or a mixed-source bulk selection (up to 200 items per request):

- `read` / `unread`
- `pin` / `unpin`
- `archive` / `unarchive`
- `favourite` / `unfavourite`
- `move` (with `folderId: "<folder-uuid>"` to file into a folder, or `folderId: null` to remove from its folder)

#### Single-Message Request

```http
POST /api/mobile/inbox
Authorization: Bearer <token>
Content-Type: application/json

{
  "action": "favourite",
  "id": "recipient-uuid",
  "source": "campaign"
}
```

#### Bulk / Mixed-Source Request

```http
POST /api/mobile/inbox
Authorization: Bearer <token>
Content-Type: application/json

{
  "action": "move",
  "folderId": "folder-uuid",
  "items": [
    { "id": "recipient-uuid", "source": "campaign" },
    { "id": "txn-uuid", "source": "transactional" },
    { "id": "project-msg-uuid", "source": "project" }
  ]
}
```

#### Response (`200 OK`)

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "memberId": "member-uuid" },
    "updated": 3,
    "states": [
      {
        "id": "recipient-uuid",
        "key": "campaign:recipient-uuid",
        "sourceGroup": "campaign",
        "isRead": false,
        "isPinned": false,
        "isArchived": false,
        "isFavourite": false,
        "folderId": "folder-uuid",
        "readAt": null
      }
    ],
    "unreadCount": 3
  }
}
```

- Every item's ownership is verified against the authenticated member and tenant before any write runs. If any item is missing or belongs to another member, the entire request fails with `404 MOBILE_INBOX_NOT_FOUND`.
- Archiving a `project` mention hides it from both the main inbox and the Project Board inbox; unarchiving restores it in both.

---

### 3.7 Personal Folders (`GET`, `POST`, `PATCH`, `DELETE`)

#### List Folders

```http
GET /api/mobile/inbox?action=folders
Authorization: Bearer <token>
```

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "memberId": "member-uuid" },
    "folders": [
      { "id": "folder-uuid", "name": "Saved", "createdAt": "2026-12-01T10:00:00.000Z" }
    ]
  }
}
```

#### Create Folder (`201 Created`)

```http
POST /api/mobile/inbox?action=folder
Authorization: Bearer <token>
Content-Type: application/json

{ "name": "Board Papers" }
```

*(Also accepted via `POST /api/mobile/inbox` with `{ "action": "create-folder", "name": "Board Papers" }`.)*

#### Rename Folder (`200 OK`)

```http
PATCH /api/mobile/inbox?id=<folder-uuid>
Authorization: Bearer <token>
Content-Type: application/json

{ "name": "Committee Papers" }
```

#### Delete Folder (`200 OK`)

```http
DELETE /api/mobile/inbox?id=<folder-uuid>
Authorization: Bearer <token>
```

- Deleting a folder removes only the folder; messages filed in it are preserved and automatically moved back to unfiled (`folderId: null`) via database `ON DELETE SET NULL`.

---

## 4. Recommended Mobile UX Architecture

1. **Navigation entry:** Register destination key `"inbox"` in the app's dynamic navigation registry, using the server-supplied `label` (default `"Inbox"`). Poll or refresh `GET /api/mobile/inbox?action=unread-count` on app foreground to drive the unread badge count.
2. **Inbox Home Screen:**
   - Top search bar (`q`) + horizontally scrollable view chips: **Inbox** (`counts.inbox`), **Unread** (`counts.unread`), **Pinned** (`counts.pinned`), **Favourites** (`counts.favourites`), **Archived** (`counts.archived`), plus user **Folders** (`folders[]` with `+ New Folder` & long-press Rename/Delete).
   - Optional source filter pill (`All`, `Campaigns`, `Notifications`, `Project Mentions`).
   - Swipe actions on rows: swipe left to **Archive / Unarchive**, swipe right to **Read / Unread** or **Favourite**.
   - Long-press multi-select mode keyed by `item.key` with bulk action bar (**Read/Unread**, **Pin**, **Favourite**, **Move to Folder**, **Archive**).
3. **Message Detail Screen:**
   - Header showing `subject`, `fromName`, `label` badge, formatted `sentAt`, and quick action buttons (**Pin**, **Favourite**, **Move**, **Mark Unread**, **Archive**).
   - Sandboxed `WebView` rendering `message.html` with responsive viewport meta injection (`<meta name="viewport" content="width=device-width, initial-scale=1.0">`) and external link interception.
   - If `source === "project"` and `boardId` / `cardId` are present, show a badge/reference for the board (`name`) and card (`cardTitle`).
4. **Query Cache Keys (React Query):**
   - `['mobile-inbox', 'unread']` — unread badge summary
   - `['mobile-inbox', 'list', { view, folderId, source, q, page }]` — list pages
   - `['mobile-inbox', 'detail', item.key]` — individual message body (never invalidate on auto-read!)
   - `['mobile-inbox', 'folders']` — folder list
