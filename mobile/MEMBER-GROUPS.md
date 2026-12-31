# Mobile agent handoff: Member Groups API

**Contract defined: 16 December 2026. Backend implementation and automated tests are complete in the main project. Implement native UI screens only in the separate active mobile project. Do not modify bundle IDs, dependencies, signing, or release configuration.**

## Scope and ownership

The main project owns authentication, RBAC enforcement, tenant isolation, privacy redaction, signed download authorization, and all `/api/mobile/member-groups` endpoints. The separate mobile project owns native navigation, screens, loading/error states, and client-side caching.

**In scope (standard member-facing functionality only):**
- Discovering whether the signed-in user can access Member Groups via `GET /api/auth/mobile-access`.
- Browsing, searching, and filtering directory-visible and joined Member Groups (`joinedOnly`).
- Viewing full group details: overview copy, populated detail custom fields, effective Terms of Reference, grouped sponsors, membership status, and section availability.
- Joining open groups (with mandatory Terms of Reference agreement when configured) and leaving groups (respecting managed/automatic groups and sole-active-group-admin protection).
- Browsing paginated group members (leadership-first ordering, anonymized display for directory-hidden members).
- Browsing paginated group resources (group-owned plus linked tenant resources, role-scoped category hiding, group-pinned ordering, non-member locking) and requesting short-lived server-validated signed downloads.
- Browsing paginated group events (simple and complex non-draft events, filters, past toggle, non-member locking).
- Browsing paginated group vacancies (open by default with closed toggle, non-member locking), expressing direct interest, or handing off to a linked application form.
- Reading group forum threads and posts, creating threads, and replying to unlocked threads when permitted by group membership, forum role eligibility, and RBAC.

**Out of scope (never expose in mobile UI or call admin/entity endpoints):**
- All group setup, configuration, and group-admin capabilities: creating or editing groups, editing header images or descriptions, managing members/roles/expiry/guests, configuring custom fields, managing sponsors, creating/editing/pinning/deleting resources, creating/managing group events, posting/closing vacancies, viewing applicants or making award/decline decisions, forum moderation/pinning/locking/hiding/deleting, group email sending, automatic membership rules, and Group Projects boards.

## Authentication and access discovery

Use the existing bearer session from `POST /api/auth/mobile-login` (`Authorization: Bearer <token>`). Never send `memberId`, `tenantId`, or `roleId` as ownership assertions — the server derives identity and tenant authority afresh from the session on every request.

### Access discovery (`GET /api/auth/mobile-access`)

The existing access discovery response includes additive Member Groups capability flags without changing Check-In Desk or Conference behavior:

```json
{
  "data": {
    "mobileAccessV1": true,
    "tenantId": "current-session-tenant-uuid",
    "permissions": {
      "mobileCheckInDesk": false,
      "memberGroups": true
    },
    "destinations": {
      "checkInDesk": false,
      "conference": true,
      "memberGroups": true
    }
  }
}
```

- Show the Member Groups destination **only** when literal `mobileAccessV1 === true`, `permissions.memberGroups === true`, and `destinations.memberGroups === true`.
- If `permissions.memberGroups` is `false` or absent (older backend), hide the Member Groups destination and fail closed. Do not fall back to `/api/entities/*` or `/api/public/member-group-*`.
- Refresh access discovery after login, tenant/environment switch, and app foregrounding. If a subsequent refresh or any `/api/mobile/member-groups` request returns `403` with `code: "MEMBER_GROUPS_ACCESS_FORBIDDEN"`, immediately exit Member Groups screens, clear cached Member Groups data, and return to the destination chooser without logging the user out.

### Self-leave disabled (`allowMembersToLeave`) & scheduled auto-close (`accessClosesAt`)
- **Self-leave control (`allowMembersToLeave`):** Both `action=list` (`MemberGroupCard.allowMembersToLeave`) and `action=detail` (`group.allowMembersToLeave`) return a boolean (`true` by default; `false` when admins disable self-leaving, e.g. for conference/event auto-enrolled groups). On the detail screen, only show/enable the Leave Group action when `membership.canLeave === true` (when `allowMembersToLeave === false`, the server returns `membership.canLeave: false`, `membership.leaveBlockedReason: "managed_membership"`, and rejects `POST action=leave` with HTTP `403` `MEMBER_GROUPS_ACTION_FORBIDDEN`).
- **Scheduled auto-close (`accessClosesAt`):** Both `action=list` and `action=detail` include `accessClosesAt: string | null` (ISO-8601 UTC timestamp, or `null` when no auto-close is scheduled). The server is authoritative: once `serverTime >= accessClosesAt`, the group is omitted from `action=list` (even for joined members) and every group-scoped `GET`/`POST` action (`detail`, `members`, `resources`, `resource-download`, `events`, `vacancies`, `express-vacancy-interest`, `forum-threads`, `forum-posts`, `create-forum-thread`, `reply-forum-thread`, `join`, `leave`) returns HTTP `404` with `code: "MEMBER_GROUPS_NOT_FOUND"`.
- **Client handling for `accessClosesAt`:**
  1. Never render a cached group card whose `accessClosesAt` is in the past (compare against the latest `serverTime` / current UTC clock) and refresh `action=list` on foregrounding.
  2. If the user is already inside a group screen and any endpoint returns `404` with `code: "MEMBER_GROUPS_NOT_FOUND"`, evict that group from local cache, show a brief non-error notice (e.g. "This group is no longer available"), and return to the Member Groups list.

## Endpoint overview

All requests target `/api/mobile/member-groups`. Every response carries `Cache-Control: private, no-store, must-revalidate` and `Vary: Cookie, Authorization, Host`. All successful responses wrap payloads in `{ "data": { "memberGroupsV1": true, "serverTime": "<iso>", ... } }`.

### GET actions

| Action | Query parameters | Purpose |
|---|---|---|
| `list` (default) | `search?`, `joinedOnly?` (`true`\|`1`), `page?` (default 1), `pageSize?` (default 24, max 50) | Browse directory-visible and joined active groups |
| `detail` | `groupId` (UUID, required) | Full group overview, custom fields, effective Terms of Reference, sponsors, membership state, section flags |
| `members` | `groupId`, `search?`, `page?`, `pageSize?` | Paginated group members (leadership-first, directory-hidden anonymized) |
| `resources` | `groupId`, `search?`, `page?`, `pageSize?` | Paginated group + linked tenant resources (group-pinned first, locked for non-members) |
| `resource-download` | `groupId`, `resourceId` (UUIDs) | Mint a 60-second signed download URL for an eligible storage-backed download resource (joined members only) |
| `events` | `groupId`, `search?`, `eventType?`, `deliveryMode?` (`all`\|`online`\|`in_person`), `includePast?`, `sort?` (`date-asc`\|`date-desc`\|`name-asc`\|`name-desc`), `page?`, `pageSize?` | Paginated non-draft simple and complex group events (locked for non-members) |
| `vacancies` | `groupId`, `includeClosed?`, `page?`, `pageSize?` | Paginated group vacancies with closed count, interest status, and active linked form metadata (locked for non-members) |
| `forum-threads` | `groupId`, `search?`, `sort?` (`latest_activity`\|`newest`\|`most_replies`), `page?`, `pageSize?` (default 15, max 50) | Paginated visible group forum threads (pinned first; joined + role-eligible members only) |
| `forum-posts` | `groupId`, `threadId`, `page?`, `pageSize?` | Paginated visible posts in one thread (joined + role-eligible members only) |

### POST actions

Send `Content-Type: application/json` with `{ "action": "...", ... }`.

| Action | Body fields | Purpose |
|---|---|---|
| `join` | `groupId`, `termsAgreed?: boolean` | Self-join an open group under its configured default role; records member activity |
| `leave` | `groupId` | Leave a joined group unless managed or sole active group admin; records member activity |
| `express-vacancy-interest` | `groupId`, `vacancyId`, `message?: string` (max 2000 chars) | Register direct interest or return linked application form handoff (joined members only) |
| `create-forum-thread` | `groupId`, `title` (1–200 chars), `content` (1–20000 chars) | Create a new thread and opening post (requires `forum.threads.create`) |
| `reply-forum-thread` | `groupId`, `threadId`, `content` (1–20000 chars), `parentPostId?: string` | Reply to an unlocked thread (requires `forum.threads.reply`) |

## TypeScript contracts

```ts
export type Pagination = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
};

export type GroupMembershipSummary = {
  isJoined: boolean;
  groupRole: string | null;
  joinedAt: string | null;
  expiresAt: string | null;
};

export type MemberGroupCard = {
  id: string;
  name: string;
  description: string | null; // Rich text HTML; render safely or strip to native text
  headerImageUrl: string | null;
  allowSelfJoin: boolean;
  selfJoinClosed: boolean;
  selfJoinClosedLabel: string;
  defaultSelfJoinRole: string | null;
  allowMembersToLeave: boolean; // false when self-leaving is disabled (e.g. event/conference auto-enrolled groups)
  accessClosesAt: string | null; // Optional ISO-8601 UTC timestamp when group access automatically closes and hides
  openVacancyCount: number;
  canOpen: boolean; // false: members only. Show the card, but do not open it.
  membership: GroupMembershipSummary;
};

export type ListMemberGroupsResponse = {
  memberGroupsV1: true;
  serverTime: string;
  records: MemberGroupCard[];
  pagination: Pagination;
};

export type GroupCustomField = {
  id: string;
  name: string;
  type: 'text' | 'textarea' | 'number' | 'date' | 'select' | 'boolean' | 'email' | 'url';
  value: string | number | boolean;
};

export type GroupSponsor = {
  id: string;
  name: string;
  logoUrl: string | null;
  websiteUrl: string | null;
  description: string | null;
};

export type GroupSponsorEntry = {
  sponsor: GroupSponsor;
  sponsorshipDetail: string | null;
};

export type GroupSponsorCategory = {
  id: string;
  name: string;
  displayOrder: number;
  items: GroupSponsorEntry[];
};

export type MemberGroupDetailResponse = {
  memberGroupsV1: true;
  serverTime: string;
  group: {
    id: string;
    name: string;
    description: string | null;
    whoIsItFor: string | null;
    aboutTheGroup: string | null;
    headerImageUrl: string | null;
    termsOfReference: string | null;
    hasTermsOfReference: boolean;
    allowSelfJoin: boolean;
    selfJoinClosed: boolean;
    selfJoinClosedLabel: string;
    defaultSelfJoinRole: string | null;
    allowMembersToLeave: boolean;
    accessClosesAt: string | null;
    customFields: GroupCustomField[];
    sponsors: {
      categories: GroupSponsorCategory[];
      uncategorized: GroupSponsorEntry[];
    };
  };
  membership: GroupMembershipSummary & {
    canJoin: boolean;
    joinBlockedReason:
      | 'already_joined'
      | 'member_required'
      | 'self_join_disabled'
      | 'self_join_closed'
      | 'no_default_role'
      | null;
    requiresTermsAgreement: boolean;
    canLeave: boolean;
    leaveBlockedReason:
      | 'not_joined'
      | 'member_required'
      | 'managed_membership'
      | 'sole_active_admin'
      | null;
  };
  sections: {
    members: { available: true; locked: false };
    resources: { available: true; locked: boolean };
    events: { available: boolean; locked: boolean };
    vacancies: { available: true; locked: boolean };
    forum: {
      available: boolean;
      locked: boolean;
      canRead: boolean;
      canCreateThread: boolean;
      canReply: boolean;
    };
  };
};

export type JoinGroupResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  joined: true;
  assignmentId: string | null;
  groupRole: string;
};

export type LeaveGroupResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  left: true;
};

export type GroupMemberItem = {
  id: string;
  displayName: string;
  isAnonymized: boolean;
  groupRole: string | null;
  isLeader: boolean;
  profilePhotoUrl: string | null; // Always null when isAnonymized is true
  jobTitle: string | null;        // Always null when isAnonymized is true
  organizationName: string | null;// Always null when isAnonymized is true
};

export type ListGroupMembersResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  records: GroupMemberItem[];
  pagination: Pagination;
};

export type GroupResourceItem = {
  id: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  resourceType: string;
  authorName: string | null;
  publishedDate: string | null;
  subcategories: string[];
  isGroupPinned: boolean;
  locked: boolean;
  canDownload: boolean;   // When true, call action=resource-download
  targetUrl: string | null;
  embedUrl: string | null;
};

export type ListGroupResourcesResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  locked: boolean;
  records: GroupResourceItem[];
  pagination: Pagination;
};

export type ResourceDownloadResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  resourceId: string;
  downloadUrl: string;
  expiresInSeconds: 60;
};

export type GroupEventItem = {
  id: string;
  eventType: 'simple' | 'complex';
  title: string;
  description: string | null;
  imageUrl: string | null;
  startDate: string | null;
  endDate: string | null;
  timezone: string | null;
  location: string | null;
  isOnline: boolean;
  categories: string[];
  status: string | null;
  isPast: boolean;
  locked: boolean;
  canBook: boolean;
};

export type ListGroupEventsResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  locked: boolean;
  pastCount: number;
  records: GroupEventItem[];
  pagination: Pagination;
};

export type VacancyApplicationFormRef = {
  id: string;
  slug: string;
  name: string;
};

export type GroupVacancyItem = {
  id: string;
  roleTitle: string;
  roleDescription: string | null;
  status: string;
  isClosed: boolean;
  closingDate: string | null;
  positionsAvailable: number;
  commitmentValue: number | null;
  commitmentUnit: string | null;
  termValue: number | null;
  termUnit: string | null;
  maxTerms: number | null;
  applicationForm: VacancyApplicationFormRef | null; // Null while locked
  hasApplicationForm: boolean;
  hasExpressedInterest: boolean;
  locked: boolean;
  canExpressInterest: boolean;
};

export type ListGroupVacanciesResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  locked: boolean;
  closedCount: number;
  records: GroupVacancyItem[];
  pagination: Pagination;
};

export type ExpressVacancyInterestResponse =
  | {
      memberGroupsV1: true;
      serverTime: string;
      groupId: string;
      vacancyId: string;
      mode: 'direct_interest';
      applicationId: string | null;
    }
  | {
      memberGroupsV1: true;
      serverTime: string;
      groupId: string;
      vacancyId: string;
      mode: 'application_form';
      applicationForm: VacancyApplicationFormRef & { memberId: string };
    };

export type GroupForumThreadItem = {
  id: string;
  title: string;
  isPinned: boolean;
  isLocked: boolean;
  postCount: number;
  viewCount: number;
  createdAt: string | null;
  lastPostAt: string | null;
  authorName: string;
};

export type ListGroupForumThreadsResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  category: { id: string; name: string; description: string | null };
  permissions: { canCreateThread: boolean; canReply: boolean };
  records: GroupForumThreadItem[];
  pagination: Pagination;
};

export type GroupForumPostItem = {
  id: string;
  content: string;
  parentPostId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  authorName: string;
  imageUrls: string[];
};

export type ListGroupForumPostsResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  thread: {
    id: string;
    title: string;
    isPinned: boolean;
    isLocked: boolean;
    postCount: number;
    createdAt: string | null;
    lastPostAt: string | null;
    authorName: string;
  };
  permissions: { canReply: boolean };
  records: GroupForumPostItem[];
  pagination: Pagination;
};

export type CreateForumThreadResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  thread: {
    id: string;
    title: string;
    isPinned: false;
    isLocked: false;
    postCount: 1;
    createdAt: string;
    lastPostAt: string;
  };
  post: { id: string; content: string; createdAt: string };
};

export type ReplyForumThreadResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  threadId: string;
  post: {
    id: string;
    content: string;
    parentPostId: string | null;
    createdAt: string;
  };
};
```

## Privacy and content-locking rules

1. **Directory-hidden members**: Members with `show_in_directory = false` are anonymized server-side (`isAnonymized: true`, `displayName` reduced to `"First L."` or `"Anonymous member"`, `profilePhotoUrl`, `jobTitle`, and `organizationName` set to `null`). Render initials/placeholder avatar when `isAnonymized === true` or `profilePhotoUrl === null`. Search executes server-side against `displayName` only — never cache or search local surname strings.
2. **Non-member content locking**: When `locked === true` on resources, events, or vacancies, display preview cards with a clear "Join group to unlock" state and disabled action buttons. Never attempt to call `resource-download` or `express-vacancy-interest` while locked.
3. **Signed downloads**: Never construct Supabase Storage URLs client-side or pass bucket/path parameters. Always request `GET /api/mobile/member-groups?action=resource-download&groupId=...&resourceId=...` on tap and open/download the returned 60-second signed URL immediately; do not persist signed URLs in cache.
4. **Terms of Reference**: When `membership.requiresTermsAgreement === true`, present the Terms of Reference modal/sheet with an explicit agreement checkbox before calling `POST action=join` with `termsAgreed: true`.
5. **Managed groups & sole admin**: When `membership.canLeave === false`, disable or hide the Leave action and explain `leaveBlockedReason`:
   - `managed_membership`: "Membership in this group is managed automatically."
   - `sole_active_admin`: "You cannot leave while you are this group's only active admin."
6. **Linked vacancy application forms**: When `applicationForm` is present (or `express-vacancy-interest` returns `mode: "application_form"`), open the tenant web form at `/FormView?slug=<slug>&member_id=<memberId>&vacancy_id=<vacancyId>` in an authenticated/external browser flow as appropriate.
7. **Forum boundaries**: Hide the Forum tab/section when `sections.forum.available === false`. Show a join/eligibility notice when `sections.forum.canRead === false`. Hide "New Thread" when `canCreateThread === false` and hide the reply composer when `canReply === false` or `thread.isLocked === true`. Never render moderation controls.

## Error codes

All error responses use `{ "error": string, "code": string }`:

| HTTP | Code | Meaning & mobile handling |
|---|---|---|
| 400 | `MEMBER_GROUPS_INVALID_REQUEST` | Invalid UUID, missing/overlong field, or unknown action. Show validation message. |
| 400 | `MEMBER_GROUPS_TERMS_REQUIRED` | Group requires Terms of Reference acceptance before joining. Show Terms modal. |
| 401 | `AUTHENTICATION_REQUIRED` | Session missing, expired, or revoked. Clear authenticated state and return to login. |
| 403 | `MEMBER_GROUPS_ACCESS_FORBIDDEN` | User lacks `membership.member-group-access` or tenant mismatch. Exit Member Groups, clear cache, refresh access discovery. |
| 403 | `MEMBER_GROUPS_ACTION_FORBIDDEN` | Specific action blocked (self-join disabled/closed, leave disallowed, non-member locked resource/vacancy/forum, or `forum.threads.create`/`reply` excluded). Show server error message and refetch detail. |
| 404 | `MEMBER_GROUPS_NOT_FOUND` | Group/resource/vacancy/thread missing, inactive, hidden, or cross-tenant. Show unavailable state and navigate back. |
| 409 | `MEMBER_GROUPS_CONFLICT` | Already joined, already expressed interest, or vacancy closed. Show message and refetch current state. |
| 409 | `MEMBER_GROUPS_SOLE_ADMIN` | Sole active group admin cannot leave. Show server error message. |
| 409 | `MEMBER_GROUPS_THREAD_LOCKED` | Thread was locked before reply submitted. Disable reply composer and refetch thread. |
| 503 | `MEMBER_GROUPS_UNAVAILABLE` | Transient backend/database failure. Show retry state — never treat as an authoritative empty list. |

## Caching and invalidation

- Key all queries/caches by `(apiOrigin, tenantId, memberId, action, params)`.
- **Clear all Member Groups caches immediately** on logout, session expiry (401), tenant switch, environment switch, or `MEMBER_GROUPS_ACCESS_FORBIDDEN` (403).
- Ignore responses belonging to an earlier login/tenant/environment generation so late responses cannot overwrite the active user's view.
- After `join` or `leave` succeeds, invalidate the group `list`, `detail`, `members`, `resources`, `events`, `agenda`, `vacancies`, and `forum-threads` caches for that group so locked sections unlock (or relock) immediately.
- After `express-vacancy-interest` (`direct_interest`) succeeds, invalidate `vacancies` for that group.
- After `create-forum-thread` succeeds, invalidate `forum-threads` for that group.
- After `reply-forum-thread` succeeds, invalidate `forum-posts` for that thread and `forum-threads` for that group.
- Never cache signed `resource-download` URLs across taps or offline.

## Acceptance checklist for the mobile project agent

1. **Access discovery**: Users with `membership.member-group-access` see Member Groups; users excluded by role, parent module (`membership`), or member-level exclusions do not see it and cannot deep-link into it. Check-In Desk and Conference destinations remain unchanged.
2. **Directory**: Browse, search, and toggle `joinedOnly`. Inactive and non-joined hidden groups never appear; joined hidden groups appear.
3. **Group detail**: Overview copy, populated detail custom fields, effective Terms of Reference, and categorized sponsors render cleanly with light/dark theme support.
4. **Join & leave**: Joining with Terms requires checkbox confirmation; leaving a managed group or as sole active admin shows the blocked explanation; joining unlocks resources, events, vacancies, and forum immediately.
5. **Members privacy**: Leaders appear first; directory-hidden members render anonymized with no avatar/job/org and cannot be found by surname search.
6. **Resources & downloads**: Group-pinned resources appear first; non-members see locked cards with no URLs; joined members can open external links/videos and download storage files via `action=resource-download`.
7. **Events**: Simple and complex non-draft events display with filters and past toggle; non-members see locked CTAs.
8. **Vacancies**: Open vacancies show by default with closed toggle; direct interest submits once and prevents duplicates; form-linked vacancies hand off to the linked form slug.
9. **Forum**: Visible only when active and eligible; pinned threads appear first; locked threads hide reply UI; creating threads and posting replies respect `forum.threads.create` and `forum.threads.reply` permissions; no moderation UI exists.
10. **Session lifecycle**: Logout, tenant switch, and permission revocation immediately clear caches and prevent stale data flashes.

---

## Linked Events: Agendas & Merged Sponsors (Additive Extension)

Portal administrators can link one or more existing tenant events (complex multi-session events or standard/training events) to a Member Group without changing event ownership.

### 1. Merged Sponsors (Zero Extra Mobile Requests)
- `GET /api/mobile/member-groups?action=detail&groupId=<uuid>` already returns `group.sponsors` (`{ categories, uncategorized }`).
- The server automatically merges sponsors from any published linked event whose `includeSponsors` flag is enabled into `group.sponsors`.
- Direct group sponsor assignments always take precedence on duplicate `sponsor.id`, and linked event categories whose trimmed name matches a direct group category (case-insensitive) are merged into that category.
- No extra mobile API call or separate sponsor UI is needed — continue rendering `group.sponsors` in the existing Sponsors section.

### 2. Group Detail Additions (`action=detail`)
`group.linkedEvents` and `sections.agenda` are additive fields on the existing `detail` response:

```ts
export type MemberGroupLinkedEventSummary = {
  id: string;
  eventType: 'standard' | 'complex';
  eventId: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
  timezone: string;
  location: string | null;
  isOnline: boolean;
  isTraining: boolean;
  imageUrl: string | null;
  status: string | null;
  showAgenda: boolean;
  includeSponsors: boolean;
  displayOrder: number;
};

// Added to MemberGroupDetailResponse.group:
//   linkedEvents: MemberGroupLinkedEventSummary[];
//
// Added to MemberGroupDetailResponse.sections:
//   agenda: {
//     available: boolean;        // true when at least one published linked event has showAgenda === true
//     locked: boolean;           // true when the viewer has not joined the group
//     linkedEventCount: number;  // count of linked events with showAgenda === true
//   };
```

### 3. Linked Event Agenda Endpoint (`GET /api/mobile/member-groups?action=agenda`)
Fetch full published agendas for a group's linked events:

- **Query parameters**:
  - `groupId` (required UUID)
  - `eventId` (optional UUID — narrows to a single linked event)
  - `eventType` (optional `'standard' | 'complex'` — narrows to a specific event type)
- **Locking & auto-close**:
  - Non-members on an open group receive HTTP `200` with `{ locked: true, agendas: [] }`.
  - Auto-closed groups (`serverTime >= accessClosesAt`), inactive groups, and non-joined closed groups return HTTP `404` with `code: "MEMBER_GROUPS_NOT_FOUND"`.
- **Paid-only link protection**:
  - Complex sessions never expose Zoom start/host URLs.
  - Standard/training agenda lines only populate `zoomJoinUrl` and `lmsUrl` when the signed-in member holds a confirmed booking for that event; otherwise both fields are `null`.

```ts
export type MemberGroupAgendaSpeaker = {
  id: string;
  fullName: string;
  jobTitle: string | null;
  organization: string | null;
  bio: string | null;
  profilePhotoUrl: string | null;
};

export type MemberGroupAgendaTrack = {
  id: string;
  name: string;
  description: string | null;
  colour: string | null;
  displayOrder: number;
};

export type MemberGroupComplexSession = {
  id: string;
  title: string;
  description: string | null;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  sessionType: string | null;
  isOnline: boolean;
  displayOrder: number;
  trackIds: string[];
  trackNames: string[];
  trackColours: string[];
  categories: Array<{ id: string; name: string; category_name: string }>;
  speakerIds: string[];
  speakers: MemberGroupAgendaSpeaker[];
};

export type MemberGroupTrainingAgendaLine = {
  id: string;
  startDate: string | null;
  startTime: string | null;
  endDate: string | null;
  endTime: string | null;
  description: string | null;
  itemType: string | null;
  location: string | null;
  sortOrder: number;
  zoomJoinUrl: string | null;
  zoomTopic: string | null;
  lmsUrl: string | null;
  speakerIds: string[];
  speakers: MemberGroupAgendaSpeaker[];
  sponsors: Array<{
    id: string;
    name: string;
    logoUrl: string | null;
    websiteUrl: string | null;
  }>;
};

export type MemberGroupLinkedAgenda = {
  linkId: string;
  eventType: 'standard' | 'complex';
  eventId: string;
  event: {
    id: string;
    title: string;
    startDate: string | null;
    endDate: string | null;
    timezone: string;
    location: string | null;
    isOnline: boolean;
    isTraining: boolean;
    imageUrl: string | null;
    status: string | null;
  };
  tracks: MemberGroupAgendaTrack[];
  sessions: MemberGroupComplexSession[];
  agendaLines: MemberGroupTrainingAgendaLine[];
  speakers: MemberGroupAgendaSpeaker[];
};

export type MemberGroupAgendaResponse = {
  memberGroupsV1: true;
  serverTime: string;
  groupId: string;
  locked: boolean;
  agendas: MemberGroupLinkedAgenda[];
};
```

### 4. Native UI guidelines for Linked Event Agendas
1. **Tab visibility**: Show an **Agenda** tab/section inside Member Group Detail only when `sections.agenda?.available === true`.
2. **Locked state**: When `sections.agenda.locked === true` (or `action=agenda` returns `locked: true`), display a clear "Join group to view event agenda" prompt rather than an empty state.
3. **Multiple linked events**: When `agendas.length > 1`, render a horizontal event selector/segmented control using `agenda.event.title` so members can switch cleanly between linked events.
4. **Complex event schedule**: Group `sessions` by local date in `agenda.event.timezone`, render track colour pills (`trackNames` / `trackColours`) with optional track filter chips, show session times, location, category badges, and speaker avatars/names, and open a bottom sheet/modal for full session description and speaker bios.
5. **Standard/training agenda**: Group `agendaLines` by `startDate`, display `startTime`–`endTime`, `itemType` badge, `description`, `location`, `speakers`, and per-line `sponsors`. Render "Join online session" / "Open learning platform" buttons only when `zoomJoinUrl` / `lmsUrl` is non-null.
6. **Backward compatibility**: If `sections.agenda` or `group.linkedEvents` is absent (older backend), hide the Agenda tab gracefully.

