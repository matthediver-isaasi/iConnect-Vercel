# Mobile agent handoff: News (Read-Only Search & View)

**Status:** backend implemented in source (`api/mobile/news/index.js`, `api/_lib/mobileNewsAccess.js`, `api/_lib/mobileNewsService.js`, registered in `api/_lib/mobileNavigation.js` and `api/_lib/mobileAccess.js`). **No database migration is required** — this uses the existing `news_post`, `resource_category`, and `system_settings` tables. Deploy the backend before live mobile testing.

**Scope:** strictly read-only front-end search, filter, sort, and article viewing matching `/News` and `/NewsView` on the web app. **Do not build** news creation, editing, deletion, drafts, "My News", or any admin controls in the mobile app.

---

## 1. Navigation & Capability Gating

### 1.1 Mobile App Navigation (`GET /api/auth/mobile-access`)
`news` is now a registered member destination in `navigation.items`:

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
      "news": true
    },
    "destinations": {
      "checkInDesk": false,
      "conference": true,
      "memberGroups": true,
      "aboutMe": true,
      "news": true
    },
    "navigation": {
      "version": 1,
      "defaultKey": "conference",
      "items": [
        { "key": "conference", "label": "Conference", "section": "member", "order": 0 },
        { "key": "member_groups", "label": "Member Groups", "section": "member", "order": 1 },
        { "key": "announcements", "label": "Announcements", "section": "member", "order": 2 },
        { "key": "about_me", "label": "About Me", "section": "member", "order": 3 },
        { "key": "news", "label": "News", "section": "member", "order": 4 }
      ]
    }
  }
}
```

- Render the News tab/drawer item **only** when `navigation.items` contains `key === 'news'` (and use `item.label` so tenant custom labels are honoured).
- If `news` is excluded by RBAC (`content.news`) or disabled in Mobile App Navigation, it is automatically omitted from `navigation.items` and `GET /api/mobile/news` returns `403`.

### 1.2 Endpoint Capabilities (`GET /api/mobile/news?action=capabilities`)

```http
GET /api/mobile/news?action=capabilities
Authorization: Bearer <token>
```

Response (`200 OK`):

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-or-user-id" },
    "newsV1": true,
    "readOnly": true,
    "features": {
      "search": true,
      "subcategoryFilter": true,
      "sort": ["newest", "oldest", "title-asc", "title-desc"],
      "pagination": true,
      "detailByIdOrSlug": true
    }
  }
}
```

---

## 2. API Endpoints

All endpoints require `Authorization: Bearer <token>` and are **`GET`-only** (`POST` / `PUT` / `PATCH` / `DELETE` return `405 Method Not Allowed`). Every response includes `Cache-Control: private, no-store, must-revalidate` and a `data.scope` object (`{ tenantId, userId }`) that the mobile client **must verify** against the active authenticated session before rendering or caching in memory.

### 2.1 List, Search & Filter News

```http
GET /api/mobile/news?action=list&q=<search>&subcategory=<sub1,sub2>&sort=newest&page=1&pageSize=12
Authorization: Bearer <token>
```

**Query parameters:**
| Parameter | Type | Default | Notes |
| --- | --- | --- | --- |
| `action` | string | `"list"` | Optional; defaults to `"list"`. |
| `q` (or `search`) | string | `""` | Case-insensitive substring match against `title`, `summary`, and `tags` (matches web `/News`). |
| `subcategory` (or `subcategories`) | string / repeated | `[]` | Comma-separated or repeated query params. Returns articles matching **any** selected subcategory. |
| `sort` | enum | `"newest"` | One of `"newest"`, `"oldest"`, `"title-asc"`, `"title-desc"`. Invalid values return `400`. |
| `page` | integer >= 1 | `1` | 1-based page index. |
| `pageSize` | integer 1..50 | `12` | Items per page (clamped at 50). |

**Server-enforced visibility rules:**
- Only `status = 'published'` articles whose `published_date` is null or `<= now` are returned (drafts and future-scheduled posts are never exposed).
- Role-restricted categories and subcategories (`resource_category.excluded_role_ids` / `subcategory_excluded_role_ids`) are filtered server-side; hidden subcategory names are stripped from both `availableSubcategories` and each article's `subcategories`.
- When tenant setting `news_show_author` is `false`, `authorName` is returned as `null`.

**Response (`200 OK`):**

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-id" },
    "items": [
      {
        "id": "article-uuid",
        "slug": "annual-conference-highlights",
        "title": "Annual Conference Highlights",
        "summary": "Key takeaways from this year's conference.",
        "featureImageUrl": "https://.../image.jpg",
        "featureImageFocalPoint": { "x": 50, "y": 40 },
        "publishedDate": "2026-12-10T09:00:00.000Z",
        "authorName": "Jane Editor",
        "subcategories": ["Announcements"],
        "tags": ["conference", "2026"]
      }
    ],
    "pagination": {
      "page": 1,
      "pageSize": 12,
      "total": 28,
      "totalPages": 3,
      "hasMore": true
    },
    "categories": [
      {
        "id": "cat-uuid",
        "name": "General",
        "subcategories": ["Announcements", "Policy"],
        "displayOrder": 1
      }
    ],
    "availableSubcategories": ["Announcements", "Policy"],
    "displaySettings": {
      "showImage": true,
      "showAuthor": true
    },
    "appliedFilters": {
      "q": "",
      "subcategories": [],
      "sort": "newest"
    }
  }
}
```

### 2.2 View News Article Detail

```http
GET /api/mobile/news?action=detail&id=<article-uuid>
# or by slug:
GET /api/mobile/news?action=detail&slug=<article-slug>
Authorization: Bearer <token>
```

- Provide either `id` (preferred when navigating from `action=list`) or `slug` (useful for deep links). Passing neither returns `400 MOBILE_NEWS_INVALID_REQUEST`.
- If a draft shares a slug with a published article, the server filters published/live rows first and returns the latest published article.
- Drafts, future-scheduled articles, cross-tenant IDs, and role-restricted articles all return `404 MOBILE_NEWS_NOT_FOUND`.

**Response (`200 OK`):**

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-id" },
    "article": {
      "id": "article-uuid",
      "slug": "annual-conference-highlights",
      "title": "Annual Conference Highlights",
      "summary": "Key takeaways from this year's conference.",
      "contentHtml": "<p>Full rich-text HTML body...</p>",
      "featureImageUrl": "https://.../image.jpg",
      "featureImageFocalPoint": { "x": 50, "y": 40 },
      "publishedDate": "2026-12-10T09:00:00.000Z",
      "authorName": "Jane Editor",
      "subcategories": ["Announcements"],
      "tags": ["conference", "2026"],
      "shareUrl": "https://tenant.iconn.app/NewsView?slug=annual-conference-highlights"
    },
    "displaySettings": {
      "showImage": true,
      "showAuthor": true
    }
  }
}
```

---

## 3. TypeScript Types

```ts
export type NewsSortOption = 'newest' | 'oldest' | 'title-asc' | 'title-desc';

export type NewsFocalPoint = { x: number; y: number };

export type NewsDisplaySettings = {
  showImage: boolean;
  showAuthor: boolean;
};

export type NewsCategory = {
  id: string;
  name: string;
  subcategories: string[];
  displayOrder: number;
};

export type NewsListItem = {
  id: string;
  slug: string | null;
  title: string;
  summary: string;
  featureImageUrl: string | null;
  featureImageFocalPoint: NewsFocalPoint | null;
  publishedDate: string | null;
  authorName: string | null;
  subcategories: string[];
  tags: string[];
};

export type NewsArticleDetail = NewsListItem & {
  contentHtml: string;
  shareUrl: string | null;
};

export type NewsListResponse = {
  scope: { tenantId: string; userId: string };
  items: NewsListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  categories: NewsCategory[];
  availableSubcategories: string[];
  displaySettings: NewsDisplaySettings;
  appliedFilters: {
    q: string;
    subcategories: string[];
    sort: NewsSortOption;
  };
};

export type NewsDetailResponse = {
  scope: { tenantId: string; userId: string };
  article: NewsArticleDetail;
  displaySettings: NewsDisplaySettings;
};
```

---

## 4. Error Codes

| HTTP Status | `code` | Mobile Behaviour |
| --- | --- | --- |
| `400` | `MOBILE_NEWS_INVALID_REQUEST` | Invalid query parameter (`sort`, `page`, `pageSize`, or missing `id`/`slug`). Reset filters or show inline error. |
| `401` | `AUTHENTICATION_REQUIRED` | Session expired — clear in-memory News state and route to sign-in. |
| `403` | `MOBILE_NEWS_ACCESS_FORBIDDEN` | Role lost `content.news` access — refresh `/api/auth/mobile-access` and hide the News destination. |
| `403` | `MOBILE_DESTINATION_DISABLED` | Admin disabled `news` in Mobile App Navigation (`destination: "news"`) — refresh `/api/auth/mobile-access` and redirect to `navigation.defaultKey`. |
| `404` | `MOBILE_NEWS_NOT_FOUND` | Show "Article not found" empty state with a "Back to News" button. |
| `503` | `MOBILE_NEWS_UNAVAILABLE` | Transient backend error — show retryable error state without overwriting valid cached list state. |

---

## 5. Recommended Mobile UX Specification

### 5.1 News List Screen (`NewsScreen`)
1. **Header & Controls:**
   - Title uses the tenant's configured `navigation.items` label for `key === 'news'` (default `"News"`).
   - **Search bar** with clear (`×`) button, debounced ~300ms, querying `q=<text>` and resetting `page` to `1`.
   - **Subcategory filter chips** built from `availableSubcategories` (horizontally scrollable chip row or filter sheet when many exist). Multi-select supported (`subcategory=Sub1,Sub2`); show an active count and a "Clear filters" button when any filter or search query is active.
   - **Sort control** (compact picker/action sheet):
     - `newest` — "Newest first" (default)
     - `oldest` — "Oldest first"
     - `title-asc` — "Title A–Z"
     - `title-desc` — "Title Z–A"
2. **Article Card:**
   - If `displaySettings.showImage && item.featureImageUrl`, show a rounded 16:9 cover image (`resizeMode="cover"`). If the image fails to load, hide the image frame gracefully.
   - Title (up to 2–3 lines), published date (formatted e.g. `10 Dec 2026`), optional author line when `displaySettings.showAuthor && item.authorName`.
   - Summary excerpt (2–3 lines) when `item.summary` is non-empty.
   - Up to 3 subcategory badges (with `+N more` pill if more than 3).
   - Tapping the card navigates to `NewsDetailScreen` passing `id: item.id` (and optionally `preview: item` for instant header skeleton while `contentHtml` loads).
3. **Pagination & Refresh:**
   - Pull-to-refresh reloads `page=1` with current filters.
   - Infinite scroll (`onEndReached` when `pagination.hasMore`) appends `page + 1`, deduplicating by `id` and ignoring stale responses if filters changed in-flight.
4. **Empty States:**
   - Active search/filters with 0 results: "No news articles match your search" + "Clear filters" button.
   - Unfiltered 0 results: "No news articles available yet."

### 5.2 News Detail Screen (`NewsDetailScreen`)
1. Always fetch `GET /api/mobile/news?action=detail&id=<id>` (or `slug=<slug>`) on open, and verify `data.scope` matches the active session before rendering.
2. **Hero & Metadata:**
   - Full-width feature image when `displaySettings.showImage && article.featureImageUrl`.
   - Title, subcategory badges, formatted `publishedDate`, and `authorName` (when `displaySettings.showAuthor && article.authorName`).
   - Highlighted `summary` lead paragraph if present.
3. **Rich HTML Body (`article.contentHtml`):**
   - Render `contentHtml` using the mobile app's standard HTML renderer (e.g. `react-native-render-html` or a sandboxed auto-height WebView with `javaScriptEnabled={false}` / link interception).
   - Intercept link taps so only `http:` / `https:` / `mailto:` URLs open via `Linking.openURL` / in-app browser; block `javascript:` or unknown schemes.
   - Constrain embedded images to screen width (`max-width: 100%; height: auto`).
4. **Tags & Share:**
   - Render `article.tags` as subtle outline chips at the bottom if non-empty.
   - When `article.shareUrl` is non-null, show a native Share button (`Share.share({ title: article.title, message: article.title, url: article.shareUrl })`).
5. **Strictly Read-Only:**
   - No Add News, Edit, Delete, Drafts, or "My News" controls anywhere on list or detail screens.

---

## 6. Security & State Hygiene

- **Scope check:** On every response, assert `response.data.scope.tenantId === activeSession.tenantId && response.data.scope.userId === activeSession.userId`. Discard mismatched responses.
- **Session cleanup:** Clear all in-memory News list/detail state and query caches on logout, tenant switch, or `401`/`403`.
- **No persistent sensitive cache:** Do not persist News payloads across accounts or after logout.

---

## 7. Mobile Agent Acceptance Checklist

- [ ] News destination appears in mobile navigation only when `key === 'news'` is returned by `/api/auth/mobile-access`, using `item.label`.
- [ ] Search (`q`), multi-select subcategory chips (`subcategory`), sort (`newest`, `oldest`, `title-asc`, `title-desc`), pull-to-refresh, and pagination (`hasMore`) work cleanly with no duplicate rows or stale-filter races.
- [ ] `displaySettings.showImage` and `displaySettings.showAuthor` are respected on both list cards and article detail.
- [ ] Article detail renders `contentHtml` cleanly with responsive images and safe external link handling.
- [ ] Native Share works when `article.shareUrl` is present.
- [ ] `401`, `403` (`MOBILE_NEWS_ACCESS_FORBIDDEN` / `MOBILE_DESTINATION_DISABLED`), `404`, and `503` states are handled gracefully.
- [ ] Zero create/edit/delete/draft/admin UI exists.
