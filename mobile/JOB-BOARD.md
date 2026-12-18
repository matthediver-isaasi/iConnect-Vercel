# Mobile agent handoff: Job Board (Read-Only Search, Filter & View)

**Status:** backend implemented in source (`api/mobile/job-board/index.js`, `api/_lib/mobileJobBoardAccess.js`, `api/_lib/mobileJobBoardService.js`, registered in `api/_lib/mobileNavigation.js` and `api/_lib/mobileAccess.js`). **No database migration is required** — this uses the existing `job_posting` and `system_settings` tables. Deploy the backend before live mobile testing.

**Scope:** strictly read-only front-end search, filter, sort, viewing, sharing, and opening external apply links / email apply / attached job documents matching `/JobBoard` and `/JobDetails` on the web app. **Do not build** job posting creation, editing, payment/checkout, job alerts management, or admin moderation in the mobile app.

---

## 1. Navigation & Capability Gating

### 1.1 Mobile App Navigation (`GET /api/auth/mobile-access`)
`job_board` is now a registered member destination in `navigation.items`:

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
      "jobBoard": true
    },
    "destinations": {
      "checkInDesk": false,
      "conference": true,
      "memberGroups": true,
      "aboutMe": true,
      "news": true,
      "blogs": true,
      "resources": true,
      "jobBoard": true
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
        { "key": "job_board", "label": "Job Board", "section": "member", "order": 7 }
      ]
    }
  }
}
```

- Render the Job Board tab/drawer item **only** when `navigation.items` contains `key === 'job_board'` (and use `item.label` so tenant custom labels are honoured).
- If `job_board` is excluded by RBAC (`jobs.job-board`) or disabled in Mobile App Navigation, it is automatically omitted from `navigation.items` and `GET /api/mobile/job-board` returns `403`.

### 1.2 Endpoint Capabilities (`GET /api/mobile/job-board?action=capabilities`)

```http
GET /api/mobile/job-board?action=capabilities
Authorization: Bearer <token>
```

Response (`200 OK`):

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-or-user-id" },
    "jobBoardV1": true,
    "readOnly": true,
    "features": {
      "search": true,
      "locationFilter": true,
      "jobTypeFilter": true,
      "hoursFilter": true,
      "sort": ["posted-newest", "posted-oldest", "closing-soonest", "closing-latest"],
      "pagination": true,
      "detailById": true,
      "externalApply": true,
      "attachments": true
    }
  }
}
```

---

## 2. API Endpoints

All endpoints require `Authorization: Bearer <token>` and are **`GET`-only** (`POST` / `PUT` / `PATCH` / `DELETE` return `405 Method Not Allowed`). Every response includes `Cache-Control: private, no-store, must-revalidate` and a `data.scope` object (`{ tenantId, userId }`) that the mobile client **must verify** against the active authenticated session before rendering or opening any URL.

### 2.1 List, Search & Filter Jobs

```http
GET /api/mobile/job-board?action=list&q=<search>&location=<city>&jobType=<type>&hours=<hours>&sort=posted-newest&page=1&pageSize=12
Authorization: Bearer <token>
```

**Query parameters:**
| Parameter | Type | Default | Notes |
| --- | --- | --- | --- |
| `action` | string | `"list"` | Optional; defaults to `"list"`. |
| `q` (or `search`) | string | `""` | Case-insensitive substring match against `title`, `companyName`, `location`, and plain-text `description`. |
| `location` | string | `""` | Case-insensitive substring match against `location` (city or town). |
| `jobType` (or `jobTypes`) | string / repeated | `[]` | Comma-separated or repeated exact match against `jobType` (values from `availableJobTypes`; `"all"` ignored). |
| `hours` | string / repeated | `[]` | Comma-separated or repeated exact match against `hours` (values from `availableHours`; `"all"` ignored). |
| `sort` | enum | `"posted-newest"` | One of `"posted-newest"`, `"posted-oldest"`, `"closing-soonest"`, `"closing-latest"`. Featured jobs (`featured: true`) always appear first. |
| `page` | integer >= 1 | `1` | 1-based page index. |
| `pageSize` | integer 1..50 | `12` | Items per page (clamped at 50). |

**Server-enforced visibility rules:**
- Only `status = 'active'` job postings for the authenticated tenant whose `closing_date` is null or today/future (UTC calendar day) are returned.
- Draft, paused, archived, expired, and cross-tenant postings are never returned.
- `availableJobTypes` and `availableHours` reflect the tenant's `system_settings` (`job_types`, `job_hours`) with web-parity defaults.

**Response (`200 OK`):**

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-id" },
    "items": [
      {
        "id": "job-uuid",
        "title": "Head of Nuclear Medicine",
        "companyName": "St Thomas Hospital",
        "companyLogoUrl": "https://cdn.example.org/logo.png",
        "location": "London",
        "salaryRange": "£75,000 - £85,000",
        "jobType": "Permanent",
        "hours": "Full-time",
        "featured": true,
        "createdDate": "2026-12-10T09:00:00.000Z",
        "closingDate": "2026-12-22",
        "daysUntilClosing": 4,
        "closingSoon": true,
        "excerpt": "Lead our clinical physics department & research team.",
        "externalSource": null,
        "sourceAttribution": null
      }
    ],
    "pagination": {
      "page": 1,
      "pageSize": 12,
      "total": 14,
      "totalPages": 2,
      "hasMore": true
    },
    "availableJobTypes": ["Permanent", "Contract", "Secondment"],
    "availableHours": ["Full-time", "Part-time", "Hybrid"],
    "appliedFilters": {
      "q": "",
      "location": "",
      "jobTypes": [],
      "hours": [],
      "sort": "posted-newest"
    }
  }
}
```

### 2.2 View Job Detail

```http
GET /api/mobile/job-board?action=detail&id=<job-uuid>
Authorization: Bearer <token>
```

Returns `{ scope, job: { ...JobSummary, descriptionHtml, descriptionText, applicationMethod, applicationUrl, applicationEmail, contactEmail, externalUrl, attachments, shareUrl } }`.

**Response (`200 OK`):**

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-id" },
    "job": {
      "id": "job-uuid",
      "title": "Head of Nuclear Medicine",
      "companyName": "St Thomas Hospital",
      "companyLogoUrl": "https://cdn.example.org/logo.png",
      "location": "London",
      "salaryRange": "£75,000 - £85,000",
      "jobType": "Permanent",
      "hours": "Full-time",
      "featured": true,
      "createdDate": "2026-12-10T09:00:00.000Z",
      "closingDate": "2026-12-22",
      "daysUntilClosing": 4,
      "closingSoon": true,
      "excerpt": "Lead our clinical physics department & research team.",
      "externalSource": null,
      "sourceAttribution": null,
      "descriptionHtml": "<p>Lead our <strong>clinical physics</strong> department.</p>",
      "descriptionText": "Lead our clinical physics department.",
      "applicationMethod": "url",
      "applicationUrl": "https://jobs.example.org/apply/head-nm",
      "applicationEmail": null,
      "contactEmail": "hr@example.org",
      "externalUrl": null,
      "attachments": [
        { "name": "Job Description.pdf", "url": "https://cdn.example.org/jd.pdf" }
      ],
      "shareUrl": "https://portal.example.org/JobDetails?id=job-uuid"
    }
  }
}
```

- Missing, inactive, expired, or cross-tenant jobs return `404 MOBILE_JOB_BOARD_NOT_FOUND`.
- Unsafe URL schemes (anything other than `http:` / `https:`) are stripped to `null` server-side.

---

## 3. Error Codes & Handling

| HTTP | `code` | Mobile UX |
| --- | --- | --- |
| `401` | `AUTHENTICATION_REQUIRED` | Clear session and route to sign-in. |
| `403` | `MOBILE_JOB_BOARD_ACCESS_FORBIDDEN` | Hide/exit Job Board; refresh `/api/auth/mobile-access`. |
| `403` | `MOBILE_DESTINATION_DISABLED` | Hide/exit Job Board; refresh `/api/auth/mobile-access`. |
| `404` | `MOBILE_JOB_BOARD_NOT_FOUND` | Show "This job posting is no longer available" with a Back to Job Board action. |
| `400` | `MOBILE_JOB_BOARD_INVALID_REQUEST` | Reset invalid filter/sort parameters and retry. |
| `503` | `MOBILE_JOB_BOARD_UNAVAILABLE` | Show retryable offline/unavailable banner. |

---

## 4. Recommended Mobile UX

1. **Job Board List Screen**
   - Search bar (`q`), optional location input (`location`), filter chips/pickers for `jobType` (`availableJobTypes`) and `hours` (`availableHours`), and sort picker (`posted-newest`, `posted-oldest`, `closing-soonest`, `closing-latest`).
   - Show a **Featured** indicator when `featured === true` and an amber **Closing soon** banner (`Closing today` / `Closing in N days`) when `closingSoon === true`.
   - Show `companyLogoUrl` (or a clean fallback building icon), `title`, `companyName`, `location`, `jobType`, `hours`, `salaryRange`, posted/closing dates, and `excerpt`.
   - If `externalSource === 'adzuna'`, display a subtle `Jobs by Adzuna` attribution link (`https://www.adzuna.co.uk/`) matching the web Job Board.
   - Support pull-to-refresh and infinite scroll / "Load more" using `pagination.hasMore`.

2. **Job Detail Screen**
   - Render `descriptionHtml` safely (sanitized rich text / WebView with external links opened in system browser) or `descriptionText` fallback.
   - Primary CTA:
     - If `applicationMethod === 'email'` and `applicationEmail` is present: **Apply via Email** (`mailto:<applicationEmail>?subject=Application%20for%20<title>`).
     - Otherwise if `applicationUrl` is present: **Apply Now** (open `applicationUrl` in in-app browser / system browser).
   - If `attachments.length > 0`, show an **Additional Documents** section that opens each `attachment.url` in the system browser / document viewer.
   - If `shareUrl` is present, expose the native Share Sheet with `title`, `companyName`, `location`, and `shareUrl`.
   - Strictly read-only: no Post a Job button, no edit/delete controls, no Job Alerts form.

---

## 5. TypeScript Types

```ts
export type MobileJobBoardSort =
  | 'posted-newest'
  | 'posted-oldest'
  | 'closing-soonest'
  | 'closing-latest';

export interface MobileJobBoardScope {
  tenantId: string;
  userId: string;
}

export interface MobileJobSummary {
  id: string;
  title: string;
  companyName: string;
  companyLogoUrl: string | null;
  location: string;
  salaryRange: string | null;
  jobType: string | null;
  hours: string | null;
  featured: boolean;
  createdDate: string | null;
  closingDate: string | null;
  daysUntilClosing: number | null;
  closingSoon: boolean;
  excerpt: string;
  externalSource: string | null;
  sourceAttribution: string | null;
}

export interface MobileJobAttachment {
  name: string;
  url: string;
}

export interface MobileJobDetail extends MobileJobSummary {
  descriptionHtml: string;
  descriptionText: string;
  applicationMethod: string | null;
  applicationUrl: string | null;
  applicationEmail: string | null;
  contactEmail: string | null;
  externalUrl: string | null;
  attachments: MobileJobAttachment[];
  shareUrl: string | null;
}

export interface MobileJobBoardListResponse {
  scope: MobileJobBoardScope;
  items: MobileJobSummary[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  availableJobTypes: string[];
  availableHours: string[];
  appliedFilters: {
    q: string;
    location: string;
    jobTypes: string[];
    hours: string[];
    sort: MobileJobBoardSort;
  };
}
```

---

## 6. Security & Session Hygiene

- Verify `response.data.scope.tenantId` and `response.data.scope.userId` match the active authenticated session before rendering list/detail data or opening any external apply/attachment URL.
- Clear all cached Job Board queries and state on logout, token expiry, or tenant/account switch.
- Never allow non-`http:` / non-`https:` schemes when opening `applicationUrl`, `externalUrl`, or `attachments[].url` (and only `mailto:` for `applicationEmail`).

---

## 7. Acceptance Checklist

- [ ] Job Board tab/item appears only when `job_board` is present in `navigation.items` and uses `item.label`.
- [ ] Search (`q`), location filter (`location`), job type filter (`jobType`), hours filter (`hours`), and all 4 sort options work with server pagination.
- [ ] Featured jobs display at the top with a Featured badge; jobs closing within 7 days show the Closing Soon callout.
- [ ] Job detail displays sanitized description, metadata, attachments, Adzuna attribution (when applicable), native Share Sheet (`shareUrl`), and Apply Now (`applicationUrl`) / Apply via Email (`applicationEmail`).
- [ ] `403` (`MOBILE_JOB_BOARD_ACCESS_FORBIDDEN` / `MOBILE_DESTINATION_DISABLED`) hides the destination and refreshes `/api/auth/mobile-access`; `404` shows unavailable state.
- [ ] No write/posting/admin controls exist anywhere in the mobile Job Board flow.
