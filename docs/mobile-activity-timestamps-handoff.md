# Mobile Login & Activity Timestamps — Mobile App Handoff

This document specifies the backend contract, authentication requirements, recommended mobile client triggers and throttling, error handling, and rollout caveats for tracking member mobile login and mobile activity timestamps in the standalone mobile app repository.

## 1. Automatic Server-Side Mobile Login Tracking (`last_mobile_login`)

No mobile client changes are required to record **Last Mobile App Login**.

- Whenever a member completes `POST /api/auth/mobile-login`, the backend issues a bearer session via `createBearerSession(..., { loginEvidenceSource: 'mobile_password' })`.
- After the access fence and login-evidence session finalization succeed, the backend automatically performs a best-effort update of `member.last_mobile_login` using server time.
- Staff-only (`tenant_user`) bearer logins, masquerading, impersonation, and session refreshes never write to `member.last_mobile_login` or `member.last_login`.
- If the database migration has not yet been applied in an environment, the timestamp write silently degrades without blocking login.

## 2. Mobile Activity Endpoint Contract (`POST /api/auth/mobile-activity`)

### Request

- **Method & Path:** `POST /api/auth/mobile-activity`
- **Authentication:** **Bearer-only.** Must include `Authorization: Bearer <token>`.
  - Cookie-only requests (even with a valid web `iconnect.sid` cookie) and unauthenticated requests are rejected with HTTP `401`.
  - If both a cookie and a bearer header are sent, the cookie is stripped and only the bearer token is verified.
- **Headers:**
  - `Authorization: Bearer <token>` (required)
  - `Content-Type: application/json` (optional)
- **Request Body:** Optional / empty (`{}` or omitted). Any client-supplied timestamp is ignored; the server always records authoritative server time (`new Date().toISOString()`).

### Response Headers

Every response includes:
- `Cache-Control: private, no-store, must-revalidate`
- `Vary: Origin, Authorization, Host`
- `Access-Control-Allow-Origin: <request Origin or *>`
- `Access-Control-Allow-Methods: POST, OPTIONS`
- `Access-Control-Allow-Headers: Content-Type, Authorization`

`OPTIONS /api/auth/mobile-activity` returns HTTP `200` with the CORS headers above.

### Success Responses (`200 OK`)

1. **Activity recorded** (first ping or outside the 5-minute server throttle window):
```json
{
  "success": true,
  "recorded": true,
  "throttled": false,
  "lastMobileActivity": "2026-12-18T10:15:00.000Z",
  "throttleWindowSeconds": 300
}
```

2. **Server-throttled** (within 5 minutes / 300 seconds of the previous recorded `last_mobile_activity`):
```json
{
  "success": true,
  "recorded": false,
  "throttled": true,
  "lastMobileActivity": "2026-12-18T10:15:00.000Z",
  "throttleWindowSeconds": 300
}
```

3. **Staff-only / non-member bearer session no-op** (e.g. `userType: "tenant_user"` without a member session):
```json
{
  "success": true,
  "recorded": false,
  "reason": "non_member_session"
}
```
The mobile app does not need to branch on `userType` before calling this endpoint, though skipping calls for known staff-only sessions is also fine.

4. **Pre-migration environment fallback** (columns not yet present in the target database):
```json
{
  "success": true,
  "recorded": false,
  "reason": "schema_not_ready"
}
```

### Error Responses

| HTTP Status | `code` | Meaning & Client Handling |
| --- | --- | --- |
| `401` | `BEARER_AUTH_REQUIRED` | Missing `Authorization: Bearer <token>` header. |
| `401` | `AUTHENTICATION_REQUIRED` | Bearer token is invalid, expired, revoked, or member access was blocked. Route through the app's existing session-expiry / sign-out handler. |
| `404` | `MEMBER_NOT_FOUND` | Member record referenced by the session no longer exists. |
| `405` | — | Non-`POST`/`OPTIONS` method (`Allow: POST, OPTIONS`). |
| `500` | `MOBILE_ACTIVITY_WRITE_FAILED` / `MOBILE_ACTIVITY_ERROR` | Transient write error. Ignore silently; do not show an error toast or block navigation. |
| `503` | `SERVICE_UNAVAILABLE` / `MOBILE_ACTIVITY_UNAVAILABLE` | Temporary session/database unavailability. Ignore silently and retry on the next trigger. |

## 3. Recommended Client Triggers & Throttling

The server enforces a **5-minute (300-second)** authoritative throttle window per member, so duplicate pings never cause excessive database writes. Even so, the mobile client should apply lightweight client-side throttling (recommended **5 minutes**, or up to 10 minutes to match web `Layout.jsx`) keyed by `(tenantId, token)` to save battery and network traffic.

### Recommended Triggers
1. **Cold start:** Fire once after restoring an authenticated bearer session on app launch.
2. **Foreground resume:** Fire when `AppState` transitions from `background`/`inactive` to `active` while authenticated (subject to the client throttle timer).
3. **Top-level navigation:** Fire on primary tab/screen transitions while authenticated (subject to the client throttle timer).
4. **Organisation switch:** Reset the client-side throttle timestamp whenever the user switches tenants/organisations (or logs in with a new bearer token) and fire once against the newly active bearer session so the newly selected tenant's member record is updated promptly.

### Client Error Handling Rules
- Treat `POST /api/auth/mobile-activity` as **fire-and-forget background telemetry**.
- Never await it before rendering a screen, navigating, or completing login.
- Never show user-facing error alerts on `5xx`, offline, or timeout failures.
- Only advance the client-side throttle timestamp when the request succeeds (`200 OK` with `recorded: true` or `throttled: true`), so a failed offline ping can retry once connectivity returns.
- On `401`, defer to the existing bearer-token invalidation flow (same as `GET /api/auth/mobile-access`).

## 4. Rollout & Migration Caveats

- **Database migration:** `supabase/migrations/202801150009_member_login_mobile_activity_timestamps.sql` adds nullable `timestamptz` columns `last_login`, `last_mobile_login`, and `last_mobile_activity` to `public.member`, conditionally backfills `last_login` and `last_mobile_login` from existing `public.member_lifecycle_login_evidence` rows (without modifying `last_activity` or Auto Archive evidence contracts), and reloads the PostgREST schema cache.
- **Deployment order:** Because both server-side login stamping and `POST /api/auth/mobile-activity` tolerate missing columns gracefully (`schema_not_ready` no-op), backend code and mobile client updates can safely deploy before or after the database migration is applied. Timestamps begin persisting as soon as the migration is installed on the target Supabase environment.
- **Live environments (`dev.iconn.app` / `iconn.app`):** Migration was rollback-rehearsed and installed on shared DEST Supabase (`lvmzliemqnieeoruhkik`) on 2026-12-18 as managed `20261218082059` (`member_login_mobile_activity_timestamps`), with PostgREST schema cache reloaded and existing `last_activity` values preserved (`public.member_lifecycle_login_evidence` is not installed on DEST, so the conditional backfill was a safe no-op).
- **Admin visibility:** Once deployed and migrated, all five values (**Member Since**, **Last Login**, **Last Activity**, **Last Mobile App Login**, and **Last Mobile Activity**) appear in the summary card at the top of a member's **Activity** tab on `/members` (both the standalone member detail page and the embedded member detail view), displaying `Not recorded` until a timestamp exists.
