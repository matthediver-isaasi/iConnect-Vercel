# Mobile agent handoff: Directories (Organisation, Member & Dynamic Directories)

**Status:** backend implemented in source (`api/mobile/directories/index.js`, `api/_lib/mobileDirectoriesAccess.js`, `api/_lib/mobileDirectoriesService.js`, registered in `api/_lib/mobileNavigation.js` and `api/_lib/mobileAccess.js`). **No database migration is required** — this reuses the existing `organization`, `member`, `dynamic_directory`, `preference_field`, `organization_preference_value`, `member_preference_value`, `role`, and `system_settings` tables and authoritative server-side directory rules. Deploy the backend before live mobile testing.

**Scope:** strictly read-only front-end browsing, searching, filtering, sorting, viewing detail cards, and organisation-to-member drill-down across:
1. Core Organisation Directory (`/OrganisationDirectory`) — `kind: "core_organization"`
2. Core Member Directory (`/MemberDirectory`) — `kind: "core_member"`
3. Dynamic Directory Views (`/directory/:slug`, e.g. `/directory/partner-directory`) — `kind: "dynamic_organization"` and `kind: "dynamic_member"`

**Do not build** directory settings, CSV export, logo editing, member editing, or any admin controls in the mobile app.

---

## 1. Navigation & Capability Gating

### 1.1 Mobile App Navigation (`GET /api/auth/mobile-access`)
`directories` is now a registered member destination in `navigation.items`:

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
      "resources": true,
      "jobBoard": true,
      "directories": true
    },
    "destinations": {
      "checkInDesk": false,
      "conference": true,
      "memberGroups": true,
      "aboutMe": true,
      "news": true,
      "blogs": true,
      "resources": true,
      "jobBoard": true,
      "directories": true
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
        { "key": "resources", "label": "Resources", "section": "member", "order": 6 },
        { "key": "job_board", "label": "Job Board", "section": "member", "order": 7 },
        { "key": "directories", "label": "Directories", "section": "member", "order": 8 }
      ]
    }
  }
}
```

- Render the Directories tab/drawer item **only** when `navigation.items` contains `key === 'directories'` (and use `item.label` so tenant custom labels are honoured).
- `permissions.directories` is granted when the authenticated member has access to `membership.organisation-directory`, `membership.member-directory`, **or** at least one active tenant `dynamic_directory` permitted for their role. If none are permitted, or if `directories` is disabled in Mobile App Navigation, it is omitted from `navigation.items` and `GET /api/mobile/directories` returns `403`.

### 1.2 Endpoint Capabilities (`GET /api/mobile/directories?action=capabilities`)

```http
GET /api/mobile/directories?action=capabilities
Authorization: Bearer <token>
```

Response (`200 OK`):

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-or-user-id" },
    "directoriesV1": true,
    "readOnly": true,
    "supportedKinds": [
      "core_organization",
      "core_member",
      "dynamic_organization",
      "dynamic_member"
    ],
    "features": {
      "catalog": true,
      "search": true,
      "customFieldFilters": true,
      "coreOrganisationFilters": true,
      "sort": ["name-asc", "name-desc"],
      "pagination": true,
      "detailById": true,
      "orgMembersDrilldown": true
    }
  }
}
```

---

## 2. API Endpoints

All endpoints require `Authorization: Bearer <token>` and are **`GET`-only** (`POST` / `PUT` / `PATCH` / `DELETE` return `405 Method Not Allowed`). Every response includes `Cache-Control: private, no-store, must-revalidate` and a `data.scope` object (`{ tenantId, userId }`) that the mobile client **must verify** against the active authenticated session before rendering.

### 2.1 Directory Catalog (`action=catalog`, default)

Returns every core and dynamic directory the authenticated user is authorised to view.

```http
GET /api/mobile/directories?action=catalog
Authorization: Bearer <token>
```

**Response (`200 OK`):**

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-id" },
    "directories": [
      {
        "kind": "core_organization",
        "id": "core_organization",
        "slug": "organisation-directory",
        "name": "Organisation Directory",
        "description": null,
        "entityType": "organization",
        "shareUrl": "https://gfi.example.org/OrganisationDirectory"
      },
      {
        "kind": "core_member",
        "id": "core_member",
        "slug": "member-directory",
        "name": "Member Directory",
        "description": null,
        "entityType": "member",
        "shareUrl": "https://gfi.example.org/MemberDirectory"
      },
      {
        "kind": "dynamic_organization",
        "id": "dir-uuid",
        "slug": "partner-directory",
        "name": "Partner Directory",
        "description": "Official GFI partners.",
        "entityType": "organization",
        "shareUrl": "https://gfi.example.org/directory/partner-directory"
      }
    ]
  }
}
```

- If `directories.length === 1`, the mobile UI may open that directory directly; otherwise show a Directories Hub list / segmented switcher.

### 2.2 List, Search & Filter Directory Entries (`action=list`)

```http
GET /api/mobile/directories?action=list&kind=core_organization&q=alpha&sort=name-asc&page=1&pageSize=12
GET /api/mobile/directories?action=list&kind=core_member&q=alice&sort=name-asc&page=1&pageSize=12
GET /api/mobile/directories?action=list&kind=dynamic&slug=partner-directory&q=alpha&filters=%7B%7D&sort=name-asc&page=1&pageSize=12
Authorization: Bearer <token>
```

**Query parameters:**
| Parameter | Type | Default | Notes |
| --- | --- | --- | --- |
| `kind` | enum | — | `"core_organization"`, `"core_member"`, or `"dynamic"` (`"dynamic_organization"` / `"dynamic_member"` also accepted). |
| `slug` | string | — | Required when `kind` is `"dynamic"` (e.g. `"partner-directory"`). |
| `q` (or `search`) | string | `""` | Case-insensitive search across visible name/title/domain/custom-field text. |
| `filters` | JSON string | `"{}"` | URL-encoded JSON object of active filters. For `core_organization`, keyed by `field.key` with `{ operator, value }` matching `availableFilters`; for `core_member` and `dynamic`, keyed by `field.id` with a string or string array. |
| `organizationId` | string | — | Optional organisation filter for `core_member` or `dynamic_member`. |
| `sort` | enum | `"name-asc"` | `"name-asc"` or `"name-desc"`. |
| `page` | integer >= 1 | `1` | 1-based page index. |
| `pageSize` | integer 1..50 | `12` | Items per page (clamped at 50). |
| `includeFilters` | boolean (`true`/`false`/`0`/`1`) | `true` | Optional; pass `includeFilters=false` on subsequent pages (`page > 1`) for `core_member` / `dynamic_member` to omit `availableFilters` and trim response payload. |

**Server-enforced privacy & eligibility rules:**
- **Organisation directories** apply `organizationDisplayName` (preferring `directory_name` over legal `name`), excluded-org lists, dynamic directory inclusion expressions, `core_field_visibility`, and `org_directory_show_logo` / `org_directory_show_member_count`.
- **Member directories** exclude opt-out (`show_in_directory = false`), disabled (`login_enabled = false`), and deleted (`deleted_*@deleted.local`) accounts, and **redact hidden fields to `null` server-side** according to `member_directory_display` front/back settings and `core_field_visibility`.

### 2.3 View Entry Detail Card (`action=detail`)

```http
GET /api/mobile/directories?action=detail&kind=dynamic&slug=partner-directory&id=<org-uuid>
GET /api/mobile/directories?action=detail&kind=core_member&id=<member-uuid>
Authorization: Bearer <token>
```

- Always pass the source directory (`kind` + `slug` for dynamic) together with `id`. The server re-verifies directory access and item eligibility in **that** directory (returning `404 MOBILE_DIRECTORIES_NOT_FOUND` if missing or ineligible).
- Returns `{ scope, directory, entry }` with back-of-card fields, `customFields`, `backFieldOrder`, and `customFieldsLabel`.
- For members, `biography` is included **only** when both `show_bio_in_popup` is enabled AND the viewer's role is not excluded from `membership.member-directory.view-biography`.
- For organisations, `canViewMembers: true` indicates the mobile UI can offer a **View Members** button calling `action=org-members`.

### 2.4 Organisation Members Drill-Down (`action=org-members`)

```http
GET /api/mobile/directories?action=org-members&kind=dynamic&slug=partner-directory&organizationId=<org-uuid>&q=&departmentId=&page=1&pageSize=12
Authorization: Bearer <token>
```

- Scoped to the source organisation directory (`kind=core_organization` or `kind=dynamic&slug=...`).
- Enforces `org_directory_view_members_role_ids` (or per-directory `view_members_role_ids`), `org_members_list` visibility, member directory opt-out/active rules, and optional `departmentId` filtering.
- Returns `{ scope, organization, items, departments, pagination }`.

### 2.5 Core Organisation Filter Options (`action=filter-options`)

```http
GET /api/mobile/directories?action=filter-options&kind=core_organization&fieldKey=<key>&q=<search>&filters=%7B%7D
Authorization: Bearer <token>
```

- Used for `core_organization` filter fields with `control: "source-choice"` or large option lists.

---

## 3. Error Codes & Handling

| HTTP | `code` | Mobile UX |
| --- | --- | --- |
| `401` | `AUTHENTICATION_REQUIRED` | Clear session and route to sign-in. |
| `403` | `MOBILE_DIRECTORIES_ACCESS_FORBIDDEN` | Hide directory / exit screen; refresh `/api/auth/mobile-access`. |
| `403` | `MOBILE_DESTINATION_DISABLED` | Hide Directories tab; refresh `/api/auth/mobile-access`. |
| `404` | `MOBILE_DIRECTORIES_NOT_FOUND` | Show "Directory or record not found" with Back action. |
| `409` | `MOBILE_DIRECTORIES_CONFLICT` | Directory publication/inclusion changed mid-read — automatically re-fetch once or prompt pull-to-refresh. |
| `400` | `MOBILE_DIRECTORIES_INVALID_REQUEST` | Reset invalid filter/sort parameters and retry. |
| `503` | `MOBILE_DIRECTORIES_UNAVAILABLE` | Show retryable unavailable banner. |

---

## 4. Recommended Mobile UX

1. **Directories Hub Screen (`action=catalog`)**
   - Lists all accessible directories with clear type badges (Organisation Directory, Member Directory, Custom Directory).
   - If only 1 directory is returned, navigate directly into it.
2. **Directory List Screen (`action=list`)**
   - Search bar (`q`), Sort toggle (`A–Z` / `Z–A`), Filter sheet driven by `availableFilters`, and infinite scroll / "Load more" using `pagination.hasMore`.
   - Organisation cards show logo (when `logoUrl` present), `name`, `domain` / `websiteUrl`, `memberCount` badge (when non-null), and front `customFields`.
   - Member cards show avatar (`profilePhotoUrl`), `fullName`, role badge (`role`), `jobTitle`, `organizationName`, `organizationGroupName`, and front `customFields` — rendering only non-null fields.
3. **Detail Screen (`action=detail`)**
   - Renders back-of-card fields in `backFieldOrder` order, grouping custom fields under `customFieldsLabel`.
   - Website / LinkedIn / Email / Phone links open native system handlers (`Linking.openURL`), checking non-null values only.
   - For organisations with `canViewMembers: true`, show a **View Members** button that opens the **Organisation Members** list (`action=org-members`) with search and optional department chips (`departments`).

---

## 5. TypeScript Types

```ts
export type MobileDirectoryKind =
  | 'core_organization'
  | 'core_member'
  | 'dynamic_organization'
  | 'dynamic_member';

export interface MobileDirectoryCatalogItem {
  kind: MobileDirectoryKind;
  id: string;
  slug: string;
  name: string;
  description: string | null;
  entityType: 'organization' | 'member';
  shareUrl: string | null;
}

export interface MobileDirectoryCustomFieldValue {
  id: string;
  key: string;
  label: string;
  fieldType: string;
  values: string[];
  displayValue: string;
}

export interface MobileDirectoryOrganizationItem {
  id: string;
  name: string;
  logoUrl: string | null;
  domain?: string | null;
  websiteUrl: string | null;
  phone: string | null;
  description: string | null;
  invoicingAddress: string | null;
  memberCount: number | null;
  canViewMembers: boolean;
  customFields?: MobileDirectoryCustomFieldValue[];
}

export interface MobileDirectoryMemberItem {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  profilePhotoUrl: string | null;
  role: {
    id: string;
    name: string;
    badgeBackgroundColour: string | null;
    badgeTextColour: string | null;
  } | null;
  jobTitle: string | null;
  organizationId: string | null;
  organizationName: string | null;
  organizationGroupName: string | null;
  linkedinUrl: string | null;
  email: string | null;
  biography?: string | null;
  customFields: MobileDirectoryCustomFieldValue[];
}
```

---

## 6. Security & Session Hygiene

- Verify `response.data.scope.tenantId` and `response.data.scope.userId` match the active authenticated session before rendering directory lists, details, or organisation members.
- Clear all cached directory queries on logout, token expiry, or tenant/account switch.
- Never synthesize or guess hidden member fields (email, biography, photo) if the server returns `null`.
- Always pass the source directory's `kind` and `slug` when opening an organisation's members (`action=org-members`) or detail card (`action=detail`).

---

## 7. Acceptance Checklist

- [ ] Directories tab/item renders only when `directories` is present in `navigation.items` and uses `item.label`.
- [ ] Catalog shows core Organisation Directory, core Member Directory, and all active permitted dynamic directories (e.g. `/directory/partner-directory` on GFI).
- [ ] Search, filters, sort (`name-asc` / `name-desc`), and pagination work for all 4 directory kinds.
- [ ] Organisation detail displays `directory_name` fallback, published core fields, visible custom fields, and View Members drill-down (`action=org-members`) when `canViewMembers: true`.
- [ ] Member cards and detail views respect server-enforced front/back visibility and biography RBAC without exposing hidden fields.
- [ ] `403` hides the destination and refreshes `/api/auth/mobile-access`; `409` retries cleanly.
- [ ] Strictly read-only: no settings, CSV export, editing, or admin controls exist in the mobile directory flow.
