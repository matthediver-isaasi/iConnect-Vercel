# Mobile agent handoff: Blogs / Articles (Read-Only Search & View)

**Status:** backend implemented in source (`api/mobile/blogs/index.js`, `api/_lib/mobileBlogsAccess.js`, `api/_lib/mobileBlogsService.js`, registered in `api/_lib/mobileNavigation.js` and `api/_lib/mobileAccess.js`). **No database migration is required** — this uses the existing `blog_post`, `member`, `guest_writer`, `resource_category`, and `system_settings` tables. Deploy the backend before live mobile testing.

**Scope:** strictly read-only front-end search, filter, sort, and article viewing matching `/Articles` and `/ArticleView` on the web app. **Do not build** blog creation, editing, deletion, drafts, "My Articles", commenting, or any admin controls in the mobile app.

---

## 1. Navigation & Capability Gating

### 1.1 Mobile App Navigation (`GET /api/auth/mobile-access`)
`blogs` is now a registered member destination in `navigation.items`:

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
      "blogs": true
    },
    "destinations": {
      "checkInDesk": false,
      "conference": true,
      "memberGroups": true,
      "aboutMe": true,
      "news": true,
      "blogs": true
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
        { "key": "blogs", "label": "Blogs", "section": "member", "order": 5 }
      ]
    }
  }
}
```

- Render the Blogs tab/drawer item **only** when `navigation.items` contains `key === 'blogs'` (and use `item.label` so tenant custom labels are honoured).
- If `blogs` is excluded by RBAC (`content.articles`) or disabled in Mobile App Navigation, it is automatically omitted from `navigation.items` and `GET /api/mobile/blogs` returns `403`.

### 1.2 Endpoint Capabilities (`GET /api/mobile/blogs?action=capabilities`)

```http
GET /api/mobile/blogs?action=capabilities
Authorization: Bearer <token>
```

Response (`200 OK`):

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-or-user-id" },
    "blogsV1": true,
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

### 2.1 List, Search & Filter Blogs

```http
GET /api/mobile/blogs?action=list&q=<search>&subcategory=<sub1,sub2>&sort=newest&page=1&pageSize=12
Authorization: Bearer <token>
```

**Query parameters:**
| Parameter | Type | Default | Notes |
| --- | --- | --- | --- |
| `action` | string | `"list"` | Optional; defaults to `"list"`. |
| `q` (or `search`) | string | `""` | Case-insensitive substring match against `title`, `summary`, `tags`, and resolved `author.name`. |
| `subcategory` (or `subcategories`) | string / repeated | `[]` | Comma-separated or repeated query params. Returns articles matching **any** selected subcategory. |
| `sort` | enum | `"newest"` | One of `"newest"`, `"oldest"`, `"title-asc"`, `"title-desc"`. Invalid values return `400`. |
| `page` | integer >= 1 | `1` | 1-based page index. |
| `pageSize` | integer 1..50 | `12` | Items per page (clamped at 50). |

**Server-enforced visibility rules:**
- Only `status = 'published'` blog posts whose `published_date` is null or `<= now` are returned (drafts and future-scheduled posts are never exposed).
- Role-restricted categories and subcategories (`resource_category` where `applies_to_content_types` includes `"Articles"`) are filtered server-side; hidden subcategory names are stripped from both `availableSubcategories` and each article's `subcategories`.
- Primary author is resolved server-side from `member` or `guest_writer`; `author.photoUrl` respects tenant setting `article_show_author_photo`.

**Response (`200 OK`):**

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-id" },
    "items": [
      {
        "id": "blog-uuid",
        "slug": "advances-in-clinical-practice",
        "title": "Advances in Clinical Practice",
        "summary": "Practical lessons from 2026.",
        "featureImageUrl": "https://.../image.jpg",
        "featureImageFocalPoint": { "x": 50, "y": 30 },
        "publishedDate": "2026-12-10T09:00:00.000Z",
        "author": {
          "name": "Ada Lovelace",
          "handle": "adalovelace",
          "photoUrl": "https://.../ada.jpg",
          "isGuestWriter": false
        },
        "subcategories": ["Clinical"],
        "tags": ["clinical", "2026"]
      }
    ],
    "pagination": {
      "page": 1,
      "pageSize": 12,
      "total": 24,
      "totalPages": 2,
      "hasMore": true
    },
    "categories": [
      {
        "id": "cat-uuid",
        "name": "Topics",
        "subcategories": ["Clinical", "Research"],
        "displayOrder": 1
      }
    ],
    "availableSubcategories": ["Clinical", "Research"],
    "displaySettings": {
      "displayName": "Articles",
      "showAuthorBio": true,
      "showAboutAuthorLabel": true,
      "showAuthorPhoto": true
    },
    "appliedFilters": {
      "q": "",
      "subcategories": [],
      "sort": "newest"
    }
  }
}
```

### 2.2 View Blog Article Detail

```http
GET /api/mobile/blogs?action=detail&id=<blog-uuid>
# or by slug:
GET /api/mobile/blogs?action=detail&slug=<blog-slug>
Authorization: Bearer <token>
```

- Provide either `id` (preferred when navigating from `action=list`) or `slug` (useful for deep links). Passing neither returns `400 MOBILE_BLOGS_INVALID_REQUEST`.
- If a draft shares a slug with a published article, the server filters published/live rows first and returns the latest published article.
- Drafts, future-scheduled articles, cross-tenant IDs, and role-restricted articles all return `404 MOBILE_BLOGS_NOT_FOUND`.
- Detail responses also include `article.author.biography` (when `displaySettings.showAuthorBio === true`).

**Response (`200 OK`):**

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "member-id" },
    "article": {
      "id": "blog-uuid",
      "slug": "advances-in-clinical-practice",
      "title": "Advances in Clinical Practice",
      "summary": "Practical lessons from 2026.",
      "contentHtml": "<p>Full rich-text HTML body...</p>",
      "featureImageUrl": "https://.../image.jpg",
      "featureImageFocalPoint": { "x": 50, "y": 30 },
      "publishedDate": "2026-12-10T09:00:00.000Z",
      "author": {
        "name": "Ada Lovelace",
        "handle": "adalovelace",
        "photoUrl": "https://.../ada.jpg",
        "isGuestWriter": false,
        "biography": "Pioneer of analytical engines."
      },
      "subcategories": ["Clinical"],
      "tags": ["clinical", "2026"],
      "shareUrl": "https://tenant.iconn.app/ArticleView?slug=advances-in-clinical-practice"
    },
    "displaySettings": {
      "displayName": "Articles",
      "showAuthorBio": true,
      "showAboutAuthorLabel": true,
      "showAuthorPhoto": true
    }
  }
}
```

---

## 3. TypeScript Types

```ts
export type BlogSortOption = 'newest' | 'oldest' | 'title-asc' | 'title-desc';

export type BlogFocalPoint = { x: number; y: number };

export type BlogDisplaySettings = {
  displayName: string;
  showAuthorBio: boolean;
  showAboutAuthorLabel: boolean;
  showAuthorPhoto: boolean;
};

export type BlogAuthor = {
  name: string;
  handle: string | null;
  photoUrl: string | null;
  isGuestWriter: boolean;
  biography?: string | null;
};

export type BlogCategory = {
  id: string;
  name: string;
  subcategories: string[];
  displayOrder: number;
};

export type BlogListItem = {
  id: string;
  slug: string | null;
  title: string;
  summary: string;
  featureImageUrl: string | null;
  featureImageFocalPoint: BlogFocalPoint | null;
  publishedDate: string | null;
  author: BlogAuthor | null;
  subcategories: string[];
  tags: string[];
};

export type BlogArticleDetail = BlogListItem & {
  contentHtml: string;
  shareUrl: string | null;
};

export type BlogListResponse = {
  scope: { tenantId: string; userId: string };
  items: BlogListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  categories: BlogCategory[];
  availableSubcategories: string[];
  displaySettings: BlogDisplaySettings;
  appliedFilters: {
    q: string;
    subcategories: string[];
    sort: BlogSortOption;
  };
};

export type BlogDetailResponse = {
  scope: { tenantId: string; userId: string };
  article: BlogArticleDetail;
  displaySettings: BlogDisplaySettings;
};
```

---

## 4. Error Codes

| HTTP Status | `code` | Mobile Behaviour |
| --- | --- | --- |
| `400` | `MOBILE_BLOGS_INVALID_REQUEST` | Invalid query parameter (`sort`, `page`, `pageSize`, or missing `id`/`slug`). Reset filters or show inline error. |
| `401` | `AUTHENTICATION_REQUIRED` | Session expired — clear in-memory Blogs state and route to sign-in. |
| `403` | `MOBILE_BLOGS_ACCESS_FORBIDDEN` | Role lost `content.articles` access — refresh `/api/auth/mobile-access` and hide the Blogs destination. |
| `403` | `MOBILE_DESTINATION_DISABLED` | Admin disabled `blogs` in Mobile App Navigation (`destination: "blogs"`) — refresh `/api/auth/mobile-access` and redirect to `navigation.defaultKey`. |
| `404` | `MOBILE_BLOGS_NOT_FOUND` | Show "Article not found" empty state with a "Back" button. |
| `503` | `MOBILE_BLOGS_UNAVAILABLE` | Transient backend error — show retryable error state without overwriting valid cached list state. |

---

## 5. Recommended Mobile UX Specification

### 5.1 Blogs List Screen (`BlogsScreen`)
1. **Header & Controls:**
   - Title uses the tenant's configured `navigation.items` label for `key === 'blogs'` (falling back to `displaySettings.displayName` or `"Blogs"`).
   - **Search bar** with clear (`×`) button, debounced ~300ms, querying `q=<text>` (matches title, summary, tags, and author name) and resetting `page` to `1`.
   - **Subcategory filter chips** built from `availableSubcategories` (multi-select via `subcategory=Sub1,Sub2`, with active count and "Clear filters" action).
   - **Sort control**:
     - `newest` — "Newest first" (default)
     - `oldest` — "Oldest first"
     - `title-asc` — "Title A–Z"
     - `title-desc` — "Title Z–A"
2. **Blog Card:**
   - If `item.featureImageUrl` is present, show a rounded 16:9 cover image (`resizeMode="cover"`), hiding gracefully on load failure.
   - Title (up to 2–3 lines), published date, and author row (`author.photoUrl` avatar if `displaySettings.showAuthorPhoto && author.photoUrl`, plus `author.name`).
   - Summary excerpt (2–3 lines) when `item.summary` is non-empty.
   - Up to 3 subcategory badges (with `+N more` pill if more than 3).
   - Tapping navigates to `BlogDetailScreen` passing `id: item.id`.
3. **Pagination & Refresh:**
   - Pull-to-refresh reloads `page=1` with current filters.
   - Infinite scroll (`onEndReached` when `pagination.hasMore`) appends `page + 1`, deduplicating by `id` and ignoring stale responses if filters changed in-flight.

### 5.2 Blog Detail Screen (`BlogDetailScreen`)
1. Always fetch `GET /api/mobile/blogs?action=detail&id=<id>` (or `slug=<slug>`) on open, verifying `data.scope` before rendering.
2. **Hero & Metadata:**
   - Full-width feature image when `article.featureImageUrl` is present.
   - Title, subcategory badges, formatted `publishedDate`, and author byline.
   - Highlighted `summary` lead paragraph if present.
3. **Rich HTML Body (`article.contentHtml`):**
   - Render `contentHtml` with the same safe HTML renderer used for News (`react-native-render-html` or sandboxed auto-height WebView with `javaScriptEnabled={false}`), constraining images to screen width and allowing only `http:` / `https:` / `mailto:` links.
4. **Author Bio Card (optional):**
   - When `displaySettings.showAuthorBio && article.author?.biography`, render a clean author card at the bottom (with optional "About the author" heading when `displaySettings.showAboutAuthorLabel` is true, avatar if `showAuthorPhoto && photoUrl`, author name, and `biography`).
5. **Tags & Share:**
   - Render `article.tags` as subtle outline chips if non-empty.
   - When `article.shareUrl` is non-null, show a native Share button (`Share.share({ title: article.title, message: article.title, url: article.shareUrl })`).
6. **Strictly Read-Only:**
   - No Add/Create, Edit, Delete, Drafts, "My Articles", commenting, or admin UI anywhere on list or detail screens.

---

## 6. Security & State Hygiene

- **Scope check:** On every response, assert `response.data.scope.tenantId === activeSession.tenantId && response.data.scope.userId === activeSession.userId`. Discard mismatched responses.
- **Session cleanup:** Clear all in-memory Blogs list/detail state and query caches on logout, tenant switch, or `401`/`403`.
- **No persistent sensitive cache:** Do not persist Blogs payloads across accounts or after logout.

---

## 7. Mobile Agent Acceptance Checklist

- [ ] Blogs destination appears in mobile navigation only when `key === 'blogs'` is returned by `/api/auth/mobile-access`, using `item.label`.
- [ ] Search (`q`), multi-select subcategory chips (`subcategory`), sort (`newest`, `oldest`, `title-asc`, `title-desc`), pull-to-refresh, and pagination (`hasMore`) work cleanly with no duplicate rows or stale-filter races.
- [ ] Member and guest-writer author names, optional avatars (`showAuthorPhoto`), and optional detail biography card (`showAuthorBio` / `showAboutAuthorLabel`) render properly.
- [ ] Article detail renders `contentHtml` cleanly with responsive images and safe external link handling.
- [ ] Native Share works when `article.shareUrl` is present.
- [ ] `401`, `403` (`MOBILE_BLOGS_ACCESS_FORBIDDEN` / `MOBILE_DESTINATION_DISABLED`), `404`, and `503` states are handled gracefully.
- [ ] Zero create/edit/delete/draft/comment/admin UI exists.
