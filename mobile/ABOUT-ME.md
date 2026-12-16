# Mobile agent handoff: About Me API

**Contract defined: 16 December 2026. Backend implementation and automated tests are complete in the main project. Implement native UI screens only in the separate active mobile project. Do not modify bundle IDs, dependencies, signing, or release configuration.**

## Scope and ownership

The main project owns authentication, RBAC (`user.about-me` and `user.about-me.*`), per-field role permissions (`role_member_field_permission`), tenant isolation, communication consent enforcement, and all `/api/mobile/about-me` endpoints. The separate mobile project owns native navigation, screens, form UX, loading/error states, and client-side caching.

**In scope (member-facing `/about-me` parity):**
- Discovering whether the signed-in user can access About Me via `GET /api/auth/mobile-access` (`about_me` destination in `navigation`, plus `permissions.aboutMe` and `destinations.aboutMe`).
- Viewing and editing core profile details (`firstName`, `lastName`, `jobTitle`, `mobile`, `landline`, `linkedinUrl`, `showInDirectory`) respecting per-field `edit | view | hidden` permissions.
- Viewing and editing Professional Biography (plain text, max 500 words).
- Viewing and updating Communication Preferences (global opt-out toggle and per-category opt-in/out).
- Viewing and editing Additional Info (member custom `preference_field` entries with validation and per-field `edit | view | hidden` permissions).
- Viewing Engagement Stats, Engagement Awards, Active Member Groups (honouring `accessClosesAt` and `allowMembersToLeave`), Membership Badges (role badges + library/speaker badges), and Earned Awards (online & offline).
- Changing password when `passwordSecurity.available === true` (hidden for Google-authenticated accounts or when `user.about-me.change-password` is excluded).

**Out of scope (web-only; never expose or call web entity endpoints):**
- Outlook OAuth integration (`user.about-me.outlook`), Personal Booking Links / Booking Availability (`user.about-me.booking*`), Resource Interests, and Role Change Request forms.
- Direct calls to `/api/entities/*`, `/api/auth/me`, `/api/my-badges`, `/api/my-member-field-permissions`, or `/api/member/communication-preferences`.

## Authentication and access discovery

Use the existing bearer session from `POST /api/auth/mobile-login` (`Authorization: Bearer <token>`). Dual-access `tenant_user` admins who also have an active member profile in the same tenant are automatically resolved server-side to their linked member record. Pure staff accounts with no member record receive `hasMemberRecord: false` and a read-only basic identity card.

### Access discovery (`GET /api/auth/mobile-access`)

The access discovery payload includes `about_me` in `navigation` (configurable by tenant admins in `/MobileNavigationManagement`) and additive flags:

```json
{
  "data": {
    "mobileAccessV1": true,
    "navigationV1": true,
    "tenantId": "current-session-tenant-uuid",
    "permissions": {
      "mobileCheckInDesk": false,
      "memberGroups": true,
      "aboutMe": true
    },
    "destinations": {
      "checkInDesk": false,
      "conference": true,
      "memberGroups": true,
      "aboutMe": true
    },
    "navigation": {
      "items": [
        { "key": "about_me", "label": "About Me", "section": "member", "order": 3 }
      ]
    }
  }
}
```

- Show the About Me destination **only** when literal `mobileAccessV1 === true`, `permissions.aboutMe === true`, and `destinations.aboutMe === true` (or `about_me` appears in `navigation.items`).
- If `permissions.aboutMe` is `false` or absent (older backend), hide the About Me destination and fail closed.
- If any `/api/mobile/about-me` request returns `403` with `code: "ABOUT_ME_ACCESS_FORBIDDEN"` or `code: "MOBILE_DESTINATION_DISABLED"`, exit About Me screens, clear cached About Me data, and return to the destination chooser without logging the user out.

## Endpoint overview

All requests target `/api/mobile/about-me`. Every response carries `Cache-Control: private, no-store, must-revalidate` and `Vary: Cookie, Authorization, Host`. All successful responses wrap payloads in `{ "data": { "aboutMeV1": true, "serverTime": "<iso>", ... } }`.

### GET actions

| Action | Query parameters | Purpose |
|---|---|---|
| `overview` (default) | none | Full member `/about-me` payload: section order, RBAC flags, profile, field permissions, biography, communication preferences, additional info, engagement stats/awards, groups, badges, awards, password availability |

### POST actions

Send `Content-Type: application/json` with `{ "action": "...", ... }`.

| Action | Body fields | Purpose |
|---|---|---|
| `update-profile` | Any subset of `firstName`, `lastName`, `jobTitle`, `mobile`, `landline`, `linkedinUrl`, `biography`, `showInDirectory` | Update editable core profile fields, directory visibility toggle, and/or biography (max 500 words) |
| `update-communication-preferences` | `{ mode: "toggle_all", optOutAll: boolean }` OR `{ categoryId: uuid, isSubscribed: boolean }` | Toggle global communication opt-out or subscribe/unsubscribe a specific eligible category |
| `update-additional-info` | `{ values: [{ fieldId: uuid, value: string \| string[] }] }` (or `{ fieldId, value }`) | Upsert one or more editable custom member preference field values |
| `change-password` | `{ currentPassword: string, newPassword: string }` (min 8 chars) | Verify current password and set a new password |

## TypeScript contracts

```ts
export type AboutMeSectionId =
  | 'profile_information'
  | 'communications'
  | 'additional_info'
  | 'engagement_stats'
  | 'engagement_awards'
  | 'groups'
  | 'membership_badges'
  | 'awards'
  | 'professional_biography'
  | 'password_security';

export type FieldPermission = 'edit' | 'view' | 'hidden';

export type AboutMePermissions = {
  canEditProfile: boolean;
  canChangePassword: boolean;
  canToggleShowInDirectory: boolean;
  canManageCommunicationPreferences: boolean;
  canManageAdditionalInfo: boolean;
  canViewEngagementStats: boolean;
  canViewEngagementAwards: boolean;
  canViewGroups: boolean;
  canViewMembershipBadges: boolean;
  canViewAwards: boolean;
  canViewBiography: boolean;
  canEditBiography: boolean;
};

export type AboutMeOverviewResponse = {
  aboutMeV1: true;
  serverTime: string;
  hasMemberRecord: boolean;
  sectionOrder: AboutMeSectionId[];
  permissions: AboutMePermissions;
  profile: {
    id: string | null;
    email: string | null;
    firstName: string | null;
    lastName: string | null;
    handle: string | null;
    jobTitle: string | null;
    profilePhotoUrl: string | null;
    mobile: string | null;
    landline: string | null;
    linkedinUrl: string | null;
    showInDirectory: boolean | null;
    roleEffectiveFrom: string | null;
    role: { id: string; name: string; description: string | null } | null;
    organization: { id: string; name: string; logoUrl: string | null } | null;
    organizationGroup: { id: string; name: string } | null;
    suppliedOrganizationName: string | null;
  };
  fieldPermissions: Record<string, FieldPermission>;
  biography: {
    text: string;
    maxWords: number; // 500
    canEdit: boolean;
  } | null;
  communicationPreferences: {
    optedOutAll: boolean;
    categories: Array<{
      id: string;
      name: string;
      description: string | null;
      systemKey: string | null;
      isSubscribed: boolean;
    }>;
  } | null;
  additionalInfo: {
    fields: Array<{
      id: string;
      name: string;
      label: string;
      fieldType: string;
      options: string[];
      isRequired: boolean;
      displayOrder: number;
      minLength: number | null;
      maxLength: number | null;
      minSelections: number | null;
      maxSelections: number | null;
      permission: 'edit' | 'view';
      value: string | null;
    }>;
  } | null;
  engagementStats: {
    eventsAttended: number;
    articlesWritten: number;
    jobsPosted: number;
  } | null;
  engagementAwards: Array<{
    assignmentId: string;
    id: string;
    name: string;
    description: string | null;
    periodText: string | null;
    level: number | null;
    imageUrl: string | null;
    sublevel: { id: string; name: string } | null;
    classification: string | null;
    assignedDate: string | null;
  }>;
  groups: Array<{
    assignmentId: string;
    groupId: string;
    name: string;
    groupRole: string | null;
    isGroupAdmin: boolean;
    joinedAt: string | null;
    expiresAt: string | null;
    allowMembersToLeave: boolean;
    accessClosesAt: string | null;
  }>;
  membershipBadges: {
    roleBadges: Array<{
      id: string;
      name: string;
      imageUrl: string;
      backgroundColour: string | null;
      textColour: string | null;
    }>;
    libraryBadges: Array<{
      id: string;
      name: string;
      description: string | null;
      imageUrl: string | null;
      awardedAt: string | null;
      speakerEvents: Array<{ event_name?: string; event_date?: string }>;
    }>;
  };
  awards: {
    online: Array<{
      id: string;
      name: string;
      description: string | null;
      awardType: string | null;
      threshold: number | null;
      level: number | null;
      imageUrl: string | null;
      classification: string | null;
    }>;
    offline: Array<{
      assignmentId: string;
      id: string;
      name: string;
      description: string | null;
      periodText: string | null;
      level: number | null;
      imageUrl: string | null;
      sublevel: { id: string; name: string } | null;
      classification: string | null;
      assignedDate: string | null;
    }>;
  };
  passwordSecurity: {
    available: boolean;
    isGoogleAccount: boolean;
  };
};
```

## UI & UX requirements

1. **Follow `sectionOrder`:** Render sections in the exact order returned in `sectionOrder`, skipping empty read-only sections (`engagement_awards` when `engagementAwards.length === 0`, `groups` when `groups.length === 0`, `membership_badges` when both `roleBadges` and `libraryBadges` are empty, `awards` when both `online` and `offline` are empty) — matching web `/about-me`.
2. **Job Title placeholder rule:** **Never show a placeholder** in the Job Title input (leave `placeholder` unset / empty string).
3. **Field-level permissions:** For each core field (`first_name`, `last_name`, `job_title`, `mobile`, `landline`, `linkedin_url`, `biography`, `show_in_directory`), look up `fieldPermissions[key] ?? 'edit'`:
   - `'hidden'`: omit the field completely.
   - `'view'`: render read-only.
   - `'edit'`: allow editing only when `permissions.canEditProfile` (or `permissions.canToggleShowInDirectory` / `biography.canEdit`) is `true`.
4. **Group deep links:** Tapping a group in the `groups` section can navigate straight to the existing Member Group detail screen using `groupId` (when the Member Groups destination is enabled).
5. **Communication Preferences:** When `optedOutAll === true`, clearly indicate that the member is opted out of all non-essential emails and disable individual category switches until they opt back in.
6. **Multi-select / list custom fields:** `additionalInfo.fields[].value` for multi-select/list fields is stored as a JSON-encoded string array (e.g. `'["Option A","Option B"]'`); parse safely and send an array `string[]` when saving via `update-additional-info`.

## Error codes

| HTTP | `code` | Meaning / mobile action |
|---|---|---|
| `400` | `ABOUT_ME_INVALID_REQUEST` | Validation failure (e.g. >500 words in biography, required custom field missing, password <8 chars); display `error` inline |
| `401` | `AUTHENTICATION_REQUIRED` | Session expired/invalid; route to login |
| `401` | `ABOUT_ME_INVALID_PASSWORD` | Current password incorrect on `change-password`; show inline error without logging out |
| `403` | `ABOUT_ME_ACCESS_FORBIDDEN` | Role/member excluded from `user.about-me`; exit About Me and clear cache |
| `403` | `MOBILE_DESTINATION_DISABLED` | Tenant disabled `about_me` in Mobile Navigation; exit About Me and refresh `mobile-access` |
| `403` | `ABOUT_ME_ACTION_FORBIDDEN` | Section/field not editable for this role; refresh `overview` |
| `403` | `ABOUT_ME_MEMBER_REQUIRED` | Pure staff account with no member profile attempted a member write |
| `404` | `ABOUT_ME_NOT_FOUND` | Requested field, category, or credentials not found |
| `503` | `ABOUT_ME_UNAVAILABLE` | Temporary database/service failure; show retry button |
