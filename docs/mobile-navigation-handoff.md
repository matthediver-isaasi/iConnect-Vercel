# Mobile App Navigation (`navigationV1`) — Return Handoff Summary

This document summarises the backend contract, RBAC model, error codes, per-destination caveats, and rollout status for RBAC-controlled mobile navigation in the main iConnect app.

## 1. `GET /api/auth/mobile-access` Contract (`navigationV1`)

All existing `mobileAccessV1` fields and headers are strictly preserved:
- `Cache-Control: private, no-store, must-revalidate`
- `Vary: Cookie, Authorization, Host`
- `mobileAccessV1: true`
- `tenantId`
- `permissions: { mobileCheckInDesk: boolean, memberGroups: boolean }`
- `destinations: { checkInDesk: boolean, conference: true, memberGroups: boolean }` (`destinations.conference` remains literal `true` for legacy binary compatibility)
- `reason` (`"permission_denied"` | `"setup_required"` when `permissions.mobileCheckInDesk` is `false`)

Additive fields introduced by `navigationV1`:

```json
{
  "data": {
    "mobileAccessV1": true,
    "navigationV1": true,
    "tenantId": "<uuid>",
    "permissions": {
      "mobileCheckInDesk": true,
      "memberGroups": true
    },
    "destinations": {
      "checkInDesk": true,
      "conference": true,
      "memberGroups": true
    },
    "navigation": {
      "version": 1,
      "defaultKey": "conference",
      "items": [
        { "key": "conference", "label": "Conference", "section": "member", "order": 0 },
        { "key": "member_groups", "label": "Member Groups", "section": "member", "order": 1 },
        { "key": "announcements", "label": "Announcements", "section": "member", "order": 2 },
        { "key": "checkin_desk", "label": "Check-In Desk", "section": "staff", "order": 3 }
      ]
    }
  }
}
```

### Resolution Guarantees
- **Unconfigured tenants / pre-migration fallback:** Tenants with no row in `tenant_mobile_navigation` (or before the migration is applied) fall back cleanly to the 4 default destinations in canonical order (`conference`, `member_groups`, `announcements`, `checkin_desk`) with `defaultKey: "conference"`.
- **Sorting:** `navigation.items` is already sorted ascending by `order` (with canonical registry tie-breaking).
- **`defaultKey` fallback:** Uses the tenant's preferred `defaultKey` when it is present in `navigation.items`; otherwise falls back to `navigation.items[0].key`, or `null` when `navigation.items` is empty.
- **Zero eligible destinations:** Returns HTTP `200` with `navigation: { version: 1, defaultKey: null, items: [] }`. The mobile app should render an empty-navigation state while keeping built-in utilities (Organisation switcher, Light/Dark theme toggle, Sign Out) accessible.
- **Labels and sections:** `label` is trimmed and 1–40 characters (default fallback when blank). `section` is `"member"` or `"staff"`.

## 2. Role Management Gating Model

All role and per-member gating stays strictly inside existing Role Management (`role_access_item`, `role.excluded_features`, `member.member_excluded_features`, evaluated via `roleVisibility.js`). No new RBAC tables or role pickers exist on the Mobile App Navigation page.

| Destination Key | Default Label | Default Section | Role Management Permission(s) | Readiness Gate |
| --- | --- | --- | --- | --- |
| `conference` | Conference | `member` | `events.my-tickets` | Always ready |
| `member_groups` | Member Groups | `member` | `membership.member-group-access` (requires non-null `memberId` for member roles) | Always ready |
| `announcements` | Announcements | `member` | `events.my-tickets` | `event_announcement_store` RPC `ready === true` |
| `checkin_desk` | Check-In Desk | `staff` | `events.mobile-checkin-desk` AND `events.event-checkin` | `events.mobile-checkin-desk` active page under active `events` module |

### Admin Page Permission Key
- **Permission key:** `system.mobile-navigation` (page under active `system` module in `role_access_item`)
- **Fail-closed default:** Excluded from all existing and newly inserted non-SuperAdmin roles by migration `supabase/migrations/202801130001_mobile_navigation.sql`.
- **Admin page route:** `/MobileNavigationManagement`
- **Admin API endpoint:** `GET` / `PUT /api/admin/mobile-navigation` (requires active `system.mobile-navigation` registration, admin access, and non-excluded `system.mobile-navigation` for member admins).

## 3. Defense-in-Depth 403 Error Codes

Disabling a destination in Mobile App Navigation is enforced server-side on **bearer-authenticated** mobile requests across all 4 feature endpoints (web/cookie sessions and staff web endpoints are unaffected):

| Endpoint | Disabled Destination Key | HTTP Status | Error Code | Existing RBAC 403 Code |
| --- | --- | --- | --- | --- |
| `/api/admin/event-checkin` | `checkin_desk` | `403` | `MOBILE_DESTINATION_DISABLED` (`destination: "checkin_desk"`) | `MOBILE_CHECKIN_DESK_FORBIDDEN` |
| `/api/mobile/member-groups` | `member_groups` | `403` | `MOBILE_DESTINATION_DISABLED` | `MEMBER_GROUPS_ACCESS_FORBIDDEN` |
| `/api/mobile/conference` | `conference` | `403` | `MOBILE_DESTINATION_DISABLED` | `CONFERENCE_ACCESS_FORBIDDEN` |
| `/api/mobile/announcements` | `announcements` | `403` | `MOBILE_DESTINATION_DISABLED` | `ANNOUNCEMENTS_FORBIDDEN` |

## 4. Per-Destination Caveats
- **`conference` vs `announcements` independence:** Both share the `events.my-tickets` Role Management gate, but disabling `conference` in Mobile Navigation does **not** block `/api/mobile/announcements`, and disabling `announcements` does **not** block `/api/mobile/conference`.
- **Legacy `destinations.conference`:** Remains literal `true` in `GET /api/auth/mobile-access` so older mobile builds do not break. New mobile builds should read `navigation.items` whenever `navigationV1 === true`.
- **Built-in drawer utilities:** Organisation switcher, Light/Dark theme toggle, and Sign Out are intentionally outside `navigation.items` and remain non-configurable.
- **No push policy changes:** Enabling or disabling `announcements` in Mobile Navigation does not change existing announcement push notification policy.

## 5. Live Rollout Status
- **Code status:** Implemented and verified with unit, integration, RBAC hierarchy drift, and real PostgreSQL migration tests in this branch.
- **Live environments (`dev.iconn.app` / `iconn.app`):** Not yet migrated or deployed (out of scope for this task). Until `supabase/migrations/202801130001_mobile_navigation.sql` is applied to live Supabase, `GET /api/auth/mobile-access` safely falls back to default `navigationV1` items, and `/api/admin/mobile-navigation` fails closed with `MOBILE_NAVIGATION_SETUP_REQUIRED` until `system.mobile-navigation` is registered.
