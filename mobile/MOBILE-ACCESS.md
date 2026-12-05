# Mobile agent handoff: RBAC and login destinations

**Contract defined: 5 December 2026. Backend implementation is complete and
tested locally. The owner-approved DEST migration is installed and verified
as `20261205115236` (`mobile_checkin_desk_access`). Backend deployment and explicit
desk-staff role grants remain pending. No native build or publishing is requested.**

## Scope and ownership

The main project owns permission registration, migration and server enforcement.
The separate mobile project owns its navigation, permissions refresh and the
Conference placeholder. Keep the existing authentication and API base URL for
each environment (the preview currently uses `https://dev.iconn.app`).

Do not change bundle IDs, dependencies, signing or release configuration.
Do not implement real conference features.

## Existing authentication stays unchanged

Continue `POST /api/auth/mobile-login` with its current request and tenant chooser.
Keep the opaque bearer token in secure storage and use it on authenticated API
requests. A successful login does **not** imply permission to use Check-In Desk.
Do not derive permissions from the login role name, token, stored user or
`/api/auth/me`. Do not deny ordinary delegates login merely because they lack
check-in permissions.

## New access discovery contract

```http
GET /api/auth/mobile-access
Authorization: Bearer <existing-session-token>
```

An authenticated response is HTTP 200:

```json
{
  "data": {
    "mobileAccessV1": true,
    "tenantId": "current-session-tenant-uuid",
    "permissions": { "mobileCheckInDesk": true },
    "destinations": { "checkInDesk": true, "conference": true }
  }
}
```

A valid delegate response has both `permissions.mobileCheckInDesk` and
`destinations.checkInDesk` false, while Conference remains true.
Optional `reason` is `permission_denied` or `setup_required`. Treat it as
informational, never as permission. Response headers are private/no-store.

Only literal `mobileAccessV1 === true` and
`permissions.mobileCheckInDesk === true` and
`destinations.checkInDesk === true` enable Check-In Desk.

* 401: invalid, expired or revoked session; clear authenticated state and log in.
* 503: authority lookup unavailable; stop desk access and offer retry.
* 404/405, malformed/unsupported response, network error or absent marker:
  fail closed for Check-In Desk; do not fall back to older staff detection.
  Preserve a valid login and show a retry/access-unavailable message. Conference
  may remain a local coming-soon destination without loading protected data.
* Ignore responses from an earlier login, tenant, environment or access-refresh
  generation, and never let a late successful request restore revoked access.

## Login destinations and navigation

After login/tenant selection and access discovery:

* Allowed users see **Check-In Desk** and **Conference**.
* Other authenticated users see **Conference** only.
* Conference opens a screen saying **Conference functionality is coming soon**.
* Check-In Desk opens the existing event-selection workflow. Preserve scanning,
  attendee search/manual check-in, stations, previews, printing/reprinting,
  attendee correction/manual badges, statistics and team activity.
* A route guard must cover the whole desk navigator, nested screens, restored
  navigation state, push/deep links, station QR links and event/scanner links.
  Direct navigation must never start protected queries or activate the camera
  until current access is confirmed.
* The new permission is an **additional** gate. Keep existing per-event badge
  capabilities (`attendeeBadgesV1` / `canManage`), station readiness, ticket/session
  restrictions and backend authorization. Never infer these from desk access.

## Revocation while signed in

Refresh access after login, tenant/environment changes, app foregrounding and
before entering the desk; while desk screens are foregrounded, refresh at least
every 30 seconds. No offline or stale-permission desk mode.

Every bearer GET/POST to `/api/admin/event-checkin` will additionally enforce
the new permission afresh. A denied desk request returns HTTP 403:

```json
{
  "error": "Mobile Check-In Desk access required",
  "code": "MOBILE_CHECKIN_DESK_FORBIDDEN"
}
```

On this code or discovery returning desk false:

1. Stop camera/scanning, statistics/job polling and automatic mutation retries.
2. Cancel pending protected reads; ignore late responses and clear all cached
   attendee, token, badge-preview, station, job and team-activity data.
3. Remove protected screens from navigation history and return to destinations.
4. Keep a valid session so Conference remains accessible.

A badge-specific/event-specific 403 without this code must retain its existing
handling; it does not itself revoke the whole desk. A request already completed
before revocation cannot be undone, and must never be automatically replayed.

## Permission managed in main iConnect Role Access

**Events → Mobile Check-In Desk**, identifier `events.mobile-checkin-desk`.
This is not a second permissions system.

It is additional to existing event check-in and action permissions. Ordinary
existing and newly created roles default to denied until explicitly enabled;
the established Super Admin / active tenant-administrator authority model is
retained. An ordinary member-role administrator must still pass the new check:
role-management access alone must not bypass it.

Do not add role-name allowlists or local permission toggles to the mobile app.
Permission updates are read server-side without requiring a new native build.
The migration was installed on verified DEST on 5 December 2026: 43 ordinary
roles default to denied; the 7 Super Admin role records were unchanged. Before
coordinated rollout, administrators must explicitly grant this new permission
to the intended desk-staff roles. Installation alone does not deploy the API.

## Acceptance tests for the mobile project

1. Staff sees both destinations; delegate sees Conference only.
2. Delegate deep links/restored desk navigation never activate camera or data.
3. Revoking desk permission during scanning stops desk use without logging the
   delegate out; further server desk requests return the specified 403.
4. Granting it is reflected on refresh without reinstalling or rebuilding.
5. Foreground/tenant/environment switches cannot reuse the previous authority
   or another tenant's attendee caches.
6. Backend unavailable/old version does not silently enable desk functionality.
7. Existing check-in, badge and statistics behavior remains unchanged for staff.
