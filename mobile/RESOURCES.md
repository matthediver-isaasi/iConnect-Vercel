# Mobile agent handoff: Resources Library (Read-Only Search, View & Download)

**Status:** backend implemented in source (`api/mobile/resources/index.js`, `api/_lib/mobileResourcesAccess.js`, `api/_lib/mobileResourcesService.js`, registered in `api/_lib/mobileNavigation.js` and `api/_lib/mobileAccess.js`). **No database migration is required** — this uses the existing `resource`, `resource_category`, `system_settings`, `booking`, and `complex_event_booking` tables. Deploy the backend before live mobile testing.

**Scope:** strictly read-only front-end search, filter, sort, viewing, and opening/downloading published library resources matching `/Resources` on the web app. **Do not build** resource creation, editing, deletion, pinning, folder management, or any admin controls in the mobile app. (Member Group-private resources remain under `/api/mobile/member-groups`.)

---

## 1. Navigation & Capability Gating

### 1.1 Mobile App Navigation (`GET /api/auth/mobile-access`)
`resources` is now a registered member destination in `navigation.items`:

```json
{
  "data": {
    "mobileAccessV1": true,
    "navigationV1": true,
    "tenantId": "tenant-uuid",
    "permissions": {
      "mobileCheckInDesk": false,
      "memberGroups": true,
      "aboutMe": true,
      "news": true,
      "blogs": true,
      "resources": true
    },
    "destinations": {
      "checkInDesk": false,
      "conference": true,
      "memberGroups": true,
      "aboutMe": true,
      "news": true,
      "blogs": true,
      "resources": true
    },
    "navigation": {
      "version": 1,
      "defaultKey": "conference",
      "items": [
        { "key": "conference", "label": "Conference", "section": "member", "order": 0 },
        { "key": "member_groups", "label": "Member Groups", "section": "member", "order": 1 },
        { "key": "announcements", "label": "Announcements", "section": "member", "order": 2 },
        { "key": "about_me", "label": "About Me", "section": "member", "order": 3 },
        { "key": "news", "label": "News", "section": "member", "order": 4 },
        { "key": "blogs", "label": "Blogs", "section": "member", "order": 5 },
        { "key": "resources", "label": "Resources", "section": "member", "order": 6 }
      ]
    }
  }
}
```

- Render the Resources tab/drawer item **only** when `navigation.items` contains `key === 'resources'` (and use `item.label` so tenant custom labels are honoured).
- If `resources` is excluded by RBAC (`content.resources`) or disabled in Mobile App Navigation, it is automatically omitted from `navigation.items` and `GET /api/mobile/resources` returns `403`.

### 1.2 Endpoint Capabilities (`GET /api/mobile/resources?action=capabilities`)

```http
GET /api/mobile/resources?action=capabilities
Authorization: Bearer <token>
```

Response (`200 OK`):

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-or-user-id" },
    "resourcesV1": true,
    "readOnly": true,
    "features": {
      "search": true,
      "subcategoryFilter": true,
      "resourceTypeFilter": true,
      "sort": ["newest", "oldest", "title-asc", "title-desc"],
      "pagination": true,
      "detailById": true,
      "signedDownload": true
    }
  }
}
```

---

## 2. API Endpoints

All endpoints require `Authorization: Bearer <token>` and are **`GET`-only** (`POST` / `PUT` / `PATCH` / `DELETE` return `405 Method Not Allowed`). Every response includes `Cache-Control: private, no-store, must-revalidate` and a `data.scope` object (`{ tenantId, userId }`) that the mobile client **must verify** against the active authenticated session before rendering or opening any URL.

### 2.1 List, Search & Filter Resources

```http
GET /api/mobile/resources?action=list&q=<search>&subcategory=<sub1,sub2>&resourceType=<type>&sort=newest&page=1&pageSize=12
Authorization: Bearer <token>
```

**Query parameters:**
| Parameter | Type | Default | Notes |
| --- | --- | --- | --- |
| `action` | string | `"list"` | Optional; defaults to `"list"`. |
| `q` (or `search`) | string | `""` | Case-insensitive substring match against `title`, `description`, `tags`, and `authorName`. |
| `subcategory` (or `subcategories`) | string / repeated | `[]` | Comma-separated or repeated query params. Returns resources matching **any** selected subcategory. |
| `resourceType` (or `type`) | string / repeated | `[]` | Optional filter by resource type (e.g. `download`, `external_link`, `video`, `form`). Values come from `availableResourceTypes`. |
| `sort` | enum | `"newest"` | One of `"newest"`, `"oldest"`, `"title-asc"`, `"title-desc"`. Pinned resources (`isPinned: true`) always appear first. |
| `page` | integer >= 1 | `1` | 1-based page index. |
| `pageSize` | integer 1..50 | `12` | Items per page (clamped at 50). |

**Server-enforced visibility rules:**
- Only `status = 'active'` library resources (without a `member_group_id`) whose `release_date` is null or `<= now` are returned.
- Per-resource `allowed_role_ids`, category/subcategory role exclusions (`resource_category` applying to `"Resources"`), and event-attendance gates (`linked_events`) are all enforced server-side.
- Private storage files (`private-uploads`) **never** expose a raw storage path in `targetUrl`: instead `targetUrl` is `null` and `requiresSignedDownload` is `true` (use `action=download` to open/download).

**Response (`200 OK`):**

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-id" },
    "items": [
      {
        "id": "resource-uuid",
        "title": "Member Handbook 2026",
        "description": "Essential guide for members.",
        "resourceType": "download",
        "imageUrl": "https://.../handbook.jpg",
        "releaseDate": "2026-12-01T09:00:00.000Z",
        "authorName": "Editorial Team",
        "subcategories": ["Guides"],
        "tags": ["handbook", "pdf"],
        "isPinned": true,
        "targetUrl": null,
        "requiresSignedDownload": true,
        "openInNewTab": true
      }
    ],
    "pagination": {
      "page": 1,
      "pageSize": 12,
      "total": 18,
      "totalPages": 2,
      "hasMore": true
    },
    "categories": [
      {
        "id": "cat-uuid",
        "name": "Library",
        "subcategories": ["Guides", "Webinars"],
        "displayOrder": 1
      }
    ],
    "availableSubcategories": ["Guides", "Webinars"],
    "availableResourceTypes": ["download", "external_link", "video"],
    "displaySettings": {
      "showAuthor": true
    },
    "appliedFilters": {
      "q": "",
      "subcategories": [],
      "resourceTypes": [],
      "sort": "newest"
    }
  }
}
```

### 2.2 View Resource Detail

```http
GET /api/mobile/resources?action=detail&id=<resource-uuid>
Authorization: Bearer <token>
```

Returns `{ scope, resource: { ...ResourceItem, shareUrl }, displaySettings }`. Missing, unreleased, group-private, role-restricted, or event-gated resources return `404 MOBILE_RESOURCES_NOT_FOUND`.

### 2.3 Download Private Resource File (60-second signed URL)

```http
GET /api/mobile/resources?action=download&id=<resource-uuid>
Authorization: Bearer <token>
```

Re-verifies all tenant, role, category, release-date, and event-attendance gates on the resource before minting a 60-second signed download URL.

**Response (`200 OK`):**

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-id" },
    "resourceId": "resource-uuid",
    "downloadUrl": "https://.../storage/v1/object/sign/private-uploads/...",
    "expiresInSeconds": 60
  }
}
```

- Always verify `response.data.scope` matches the active session before opening `downloadUrl`.
- Never cache or persist signed URLs across sessions or logout.

---

## 3. TypeScript Types

```ts
export type ResourceSortOption = 'newest' | 'oldest' | 'title-asc' | 'title-desc';

export type ResourceDisplaySettings = {
  showAuthor: boolean;
};

export type ResourceCategory = {
  id: string;
  name: string;
  subcategories: string[];
  displayOrder: number;
};

export type ResourceListItem = {
  id: string;
  title: string;
  description: string;
  resourceType: string;
  imageUrl: string | null;
  releaseDate: string | null;
  authorName: string | null;
  subcategories: string[];
  tags: string[];
  isPinned: boolean;
  targetUrl: string | null;
  requiresSignedDownload: boolean;
  openInNewTab: boolean;
};

export type ResourceDetail = ResourceListItem & {
  shareUrl: string | null;
};

export type ResourceListResponse = {
  scope: { tenantId: string; userId: string };
  items: ResourceListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  categories: ResourceCategory[];
  availableSubcategories: string[];
  availableResourceTypes: string[];
  displaySettings: ResourceDisplaySettings;
  appliedFilters: {
    q: string;
    subcategories: string[];
    resourceTypes: string[];
    sort: ResourceSortOption;
  };
};

export type ResourceDetailResponse = {
  scope: { tenantId: string; userId: string };
  resource: ResourceDetail;
  displaySettings: ResourceDisplaySettings;
};

export type ResourceDownloadResponse = {
  scope: { tenantId: string; userId: string };
  resourceId: string;
  downloadUrl: string;
  expiresInSeconds: number;
};
```

---

## 4. Error Codes

| HTTP Status | `code` | Mobile Behaviour |
| --- | --- | --- |
| `400` | `MOBILE_RESOURCES_INVALID_REQUEST` | Invalid query parameter (`sort`, `page`, `pageSize`, or missing `id`). |
| `401` | `AUTHENTICATION_REQUIRED` | Session expired — clear in-memory Resources state and route to sign-in. |
| `403` | `MOBILE_RESOURCES_ACCESS_FORBIDDEN` | Role lost `content.resources` access — refresh `/api/auth/mobile-access` and hide the Resources destination. |
| `403` | `MOBILE_DESTINATION_DISABLED` | Admin disabled `resources` in Mobile App Navigation (`destination: "resources"`) — refresh `/api/auth/mobile-access` and redirect to `navigation.defaultKey`. |
| `404` | `MOBILE_RESOURCES_NOT_FOUND` | Show "Resource not found" empty state with a "Back" button (or toast if download is unavailable). |
| `503` | `MOBILE_RESOURCES_UNAVAILABLE` | Transient backend error — show retryable error state without overwriting valid cached list state. |

---

## 5. Recommended Mobile UX Specification

### 5.1 Resources List Screen (`ResourcesScreen`)
1. **Header & Controls:**
   - Title uses the tenant's configured `navigation.items` label for `key === 'resources'` (default `"Resources"`).
   - **Search bar** with clear (`×`) button, debounced ~300ms, querying `q=<text>` and resetting `page` to `1`.
   - **Subcategory filter chips** from `availableSubcategories` (multi-select via `subcategory=Sub1,Sub2`) + optional **Resource Type chips** from `availableResourceTypes` (e.g. Download, Video, Link, Form) when `availableResourceTypes.length > 1`.
   - **Sort control**: `newest` ("Newest first", default), `oldest`, `title-asc`, `title-desc`.
2. **Resource Card:**
   - Optional cover thumbnail when `item.imageUrl` is present (graceful hide on load error).
   - Subtle **Pinned** badge when `item.isPinned === true`, plus a compact **Type** badge (`Download`, `Video`, `Link`, etc.).
   - Title, formatted `releaseDate`, optional `authorName` (when `displaySettings.showAuthor && item.authorName`), 2–3 line `description`, and up to 3 `subcategories` chips.
   - Tapping the card opens `ResourceDetailScreen` (or directly provides a quick Open / Download button).
3. **Pagination & Refresh:**
   - Pull-to-refresh reloads `page=1`; infinite scroll appends `page + 1` when `pagination.hasMore`, deduplicating by `id`.

### 5.2 Resource Detail & Open/Download Flow (`ResourceDetailScreen`)
1. Fetch `GET /api/mobile/resources?action=detail&id=<id>` and verify `data.scope`.
2. Display cover image (if present), title, pinned/type/subcategory badges, `releaseDate`, `authorName`, full `description`, and `tags`.
3. **Primary Action Button:**
   - If `resource.requiresSignedDownload === true`: show **"Download / Open File"**. Tapping calls `GET /api/mobile/resources?action=download&id=<id>`, shows a button spinner, verifies `data.scope`, and opens `data.downloadUrl` via the native browser/document viewer or share/save sheet (matching Member Groups `resource-download` and Announcements `attachment-download`).
   - Else if `resource.targetUrl` is present (`http:` / `https:`): show **"Open Resource"** (or **"Watch Video"** when `resourceType === 'video'`) and open `resource.targetUrl` via `Linking.openURL` / in-app browser.
4. **Native Share:** when `resource.shareUrl` is present, offer a native Share button (`Share.share({ title: resource.title, message: resource.title, url: resource.shareUrl })`).
5. **Strictly Read-Only:** no create, edit, delete, pin, or admin UI anywhere.

---

## 6. Security & State Hygiene

- **Scope check:** Assert `response.data.scope.tenantId === activeSession.tenantId && response.data.scope.userId === activeSession.userId` on every response (especially before opening any `downloadUrl`).
- **Session cleanup:** Clear all in-memory Resources state and query caches on logout, tenant switch, or `401`/`403`.
- **No persistent signed URLs:** Never store `downloadUrl` in persistent storage.

---

## 7. Mobile Agent Acceptance Checklist

- [ ] Resources destination appears in mobile navigation only when `key === 'resources'` is returned by `/api/auth/mobile-access`, using `item.label`.
- [ ] Search (`q`), multi-select subcategory chips (`subcategory`), resource type filter (`resourceType`), sort (`newest`, `oldest`, `title-asc`, `title-desc`), pinned-first ordering, pull-to-refresh, and pagination (`hasMore`) work cleanly.
- [ ] Private files (`requiresSignedDownload: true`) mint a fresh 60-second URL via `action=download`, verify `scope`, and open natively; external links/videos open `targetUrl` safely (`http:`/`https:` only).
- [ ] `displaySettings.showAuthor` is respected on list and detail views.
- [ ] Native Share works when `resource.shareUrl` is present.
- [ ] `401`, `403` (`MOBILE_RESOURCES_ACCESS_FORBIDDEN` / `MOBILE_DESTINATION_DISABLED`), `404`, and `503` states are handled gracefully.
- [ ] Zero create/edit/delete/pin/admin UI exists.
