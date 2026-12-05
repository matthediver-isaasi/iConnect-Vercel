# Mobile Check-In Desk Access

**Author:** iConnect engineering  
**Last Updated:** December 2026  
**Module:** Authentication, Events and Role Access

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Permission evaluation](#permission-evaluation)
4. [Code paths and API contract](#code-paths-and-api-contract)
5. [Safeguards and error handling](#safeguards-and-error-handling)
6. [Mobile frontend](#mobile-frontend)
7. [Database and configuration](#database-and-configuration)
8. [Rollout](#rollout)
9. [Verification and troubleshooting](#verification-and-troubleshooting)

---

## Overview

We separate authentication from permission to operate a mobile Check-In Desk.
Delegates may log in to the same application and use a forthcoming Conference
area without gaining access to attendee data, scanning, manual check-in, badge
operations, statistics or team activity.

The existing RBAC model remains the only permission authority. We add
**Events → Mobile Check-In Desk**, `events.mobile-checkin-desk`, as an additional
admission gate for bearer-authenticated requests to the shared desk endpoint.
Web cookie access retains its established authorization path.

---

## Architecture

| File | Responsibility |
|---|---|
| `api/_lib/mobileAccess.js` | Fresh access evaluation, bearer gate and private responses |
| `api/auth/mobile-access.js` | Read-only authenticated discovery |
| `api/admin/event-checkin/index.js` | Gate every mobile action before dispatch |
| `client/src/lib/roleAccessMap.ts` | Canonical Role Access registration |
| `api/_lib/roleAccessHierarchy.generated.js` | Generated server hierarchy |
| `supabase/migrations/202712190001_mobile_checkin_desk_access.sql` | Install permission and deny-by-default role seed/trigger |
| `mobile/MOBILE-ACCESS.md` | Standalone separate-mobile-project implementation brief |
| `api/_lib/mobileAccess.test.mjs` | Discovery, revocation and actual endpoint dispatch tests |
| `supabase/migrations/202712190001_mobile_checkin_desk_access.test.mjs` | Disposable PostgreSQL installation/replay checks |

Design principles:

1. Login success is not authorization to operate a desk.
2. Unknown/uninstalled capabilities never default to allowed in exclusion-based RBAC.
3. Role authority is read on each request, not snapshotted in the bearer token.
4. The dedicated permission adds restrictions; it never replaces event, badge,
   station or tenant checks.
5. Discovery is informational; every protected request performs enforcement.

---

## Permission evaluation

```text
Validated current session + current tenant context
  → session tenant must exactly match context tenant
    → active Mobile Check-In Desk page under the active Events module exists?
      → no: desk denied, Conference available, setup_required
      → yes: freshly validated tenant-user administrator?
        → yes: retain existing administrative authority
        → no: read current role in this tenant
          → merge role exclusions and current member-specific exclusions
            → both mobile-checkin-desk and event-checkin allowed?
              → yes: allow desk
              → no: Conference only
```

Member-role administrators do not bypass the dedicated permission merely
because they can manage roles. Tenant-user authority is obtained through the
existing live session/team validation, never from a claimed role string.
Canonical Super Admin roles retain their established default permissions.

Role reads include `tenant_id`; missing or foreign roles deny access.
Null exclusions retain the existing empty-list meaning; malformed non-array
metadata does not grant permission. Existing hierarchy/DB-overlay exclusion
semantics remain in use.

No permission result is shared between requests. Revocation is enforced on the
next request after its authority read; a request already completed cannot be
undone. Native frontend refresh and cancellation are also required to remove
already rendered sensitive data.

---

## Code paths and API contract

### Login

`POST /api/auth/mobile-login` is unchanged. Existing password, tenant selection,
session expiry, lockout and member-login gates remain authoritative. Delegates
are not refused login for lacking the new permission.

### Access discovery

`GET /api/auth/mobile-access` returns:

```json
{
  "data": {
    "mobileAccessV1": true,
    "tenantId": "validated-tenant-id",
    "permissions": { "mobileCheckInDesk": true },
    "destinations": { "checkInDesk": true, "conference": true }
  }
}
```

Denied desk access is HTTP 200 with both desk booleans false and optional
`reason: "permission_denied"` or `"setup_required"`. Conference is still true.
The endpoint performs no writes, token issuance or event/attendee queries.

### Protected desk dispatch

Every GET/POST to `/api/admin/event-checkin` retains its existing outer staff
authorization, then calls `requireMobileCheckinDesk` before selecting an action.
We inspect the **validated session's** `authMethod`, not an untrusted request
header, to distinguish bearer clients from cookie clients.

The gate covers event lists, attendee dashboards, token resolution, mark/undo,
printing/stations/jobs, attendee/manual-badge operations and analytics.
No denied request reaches those services. Existing nested badge permissions,
event ownership, complex-session entitlement and print guards are unchanged.

---

## Safeguards and error handling

| Condition | Result |
|---|---|
| Invalid/expired/revoked session | 401; no desk authority |
| Session/context tenant mismatch in discovery | 403 `MOBILE_ACCESS_TENANT_FORBIDDEN` |
| Mobile desk permission denied at operation endpoint | 403 `MOBILE_CHECKIN_DESK_FORBIDDEN` |
| Missing/inactive/misplaced permission registration | Discovery denies with `setup_required`; desk request forbidden |
| Failed role/registration/session lookup | 503 `MOBILE_ACCESS_UNAVAILABLE`; no stale fallback |
| Unsupported discovery method | 405, `Allow: GET` |

Discovery and desk responses use private/no-store headers and vary by
authentication. Existing event-specific errors remain distinct from whole-desk
revocation. The module does not turn failed database reads into allowed access.

---

## Mobile frontend

The separate mobile project must implement the chooser, Conference placeholder
and full navigator guard according to `mobile/MOBILE-ACCESS.md`.
Only literal contract/version and permission booleans enable desk use.

Refresh after login, tenant/environment changes, foregrounding and before desk
entry, plus at least every 30 seconds while operating a desk. On revocation stop
camera/polling/retries, discard late results, clear protected caches and reset
navigation without logging an otherwise valid delegate out.

All protected caches and in-flight requests must be scoped to the current
session, tenant, environment and access-refresh generation. No offline/stale
desk admission or automatic replay of uncertain printing/check-in mutations.

Actual conference features, native implementation, builds and releases are
outside this main-project change.

---

## Database and configuration

No new permissions table or session columns are introduced.

| Existing table | Fields used | Change |
|---|---|---|
| `role_access_item` | `id`, `item_key`, `item_type`, `label`, `parent_id`, `display_order`, `is_active` | Add active page under Events |
| `role` | `id`, `tenant_id`, `name`, `excluded_features` | Add new leaf exclusion to non-Super Admin roles |
| Existing session/member/team tables | Existing authentication and live context | No schema change |

The role-insert trigger defaults future non-Super Admin roles to excluded as
well. Explicit subsequent Role Access updates may grant it; no update trigger
silently removes that grant. Existing exclusions and web check-in permissions
are preserved.

| Setting | Location | Default |
|---|---|---|
| Mobile Check-In Desk | Existing Role Access → Events | Denied to ordinary roles |
| Existing Event Check-In | Existing Role Access → Events | Unchanged; still required for member roles |
| Native refresh interval | Separate mobile project | At most 30 seconds while foreground desk active |

---

## Rollout

The owner-approved migration was **installed on verified DEST**
(`lvmzliemqnieeoruhkik`, `iconn-multi-tenant`) on 2026-12-05 as managed migration
`20261205115236`, `mobile_checkin_desk_access`. Reviewed source:
`202712190001_mobile_checkin_desk_access.sql`, SHA-256
`94614720e102e37b671400f984d5d791e2de0f7f2673d2424de41afb2f88dfaf`.

A rollback-only rehearsal passed before committing. Transactional assertions
verified unrelated role fields/exclusions, all 7 Super Admin records, existing
access-tree rows and existing role trigger definitions/security were preserved.
Independent post-commit checks confirmed the active Events child, all 43
ordinary roles excluded, the enabled new-role trigger, pinned function path
and no anon/authenticated/service-role direct execution of its helper.

Only registration/default exclusions were installed. No explicit staff grant,
application deployment or native release was performed.

1. The mobile agent may implement against the handoff now, with fail-closed
   behavior while the endpoint is unavailable.
2. Completed: owner-approved installation of only the reviewed migration after
   actual-target rollback rehearsal and preservation checks. Do not replay it
   or run the migration directory.
3. Explicitly grant the new permission to intended desk-staff roles using
   existing Role Access. Installing the seed alone does not preserve admission
   for non-Super Admin staff roles; the explicit grants are necessary.
4. Deploy matching backend and mobile code in a coordinated release. The old
   native app is still protected by the backend gate once deployed.
5. Verify a signed-in staff user and delegate on the real deployed API, including
   revocation during an existing session and separate tenants.

**Do not replay the seed:** it intentionally refuses an already registered
permission so that later operator grants cannot accidentally be reset.
This migration has no payment, order recovery, invoice, email or print action.

---

## Verification and troubleshooting

```sh
node scripts/run-regression-suite.mjs mobile-checkin-access
node --import tsx --test client/src/lib/roleAccessMap.test.ts
```

Tests use mocked session authority for API dispatch and an isolated local
PostgreSQL cluster for installation; they are not signed-in production/native
verification.

### Desk vanished after release

Check discovery. `setup_required` means registration/migration is missing,
inactive or not under Events. `permission_denied` means the current member role,
its parent exclusions or member-specific exclusions deny one of the required
permissions. Reinstalling the app cannot fix either condition.

### Delegate can still see an old screen

Server requests remain denied, but the native agent must implement navigator
reset, cache clearing, camera/poller cancellation and late-response fencing.
Hiding the destination button alone is incomplete.

### Unexpected 503

Check session, role and permission-registration availability. Do not grant desk
access from old login payloads or cached role names to mask a failed lookup.
