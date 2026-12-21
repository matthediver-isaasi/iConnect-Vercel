# Mobile Agent Handoff — Push `register-device` Tight Loop Investigation

**Date:** 2026-12-21  
**Severity:** High (~50 req/sec bursts, ~500 Supabase queries/sec per active device)  
**Endpoint affected:** `POST /api/mobile/notifications` (`action: "register-device"`)

---

## 1. Evidence Observed in Production

Supabase logs on shared production (`lvmzliemqnieeoruhkik`) show repeated ~90-second bursts where a single iOS device hammers `POST /api/mobile/notifications` with `action: "register-device"` at **35–94 requests per second**:

- **2026-12-20 10:22–10:23 UTC:** 3,302 calls in ~90 seconds
- **2026-12-21 07:58–07:59 UTC:** 2,934 calls in ~90 seconds (peaking at 94 req/sec at `07:59:40Z`)

Current `public.mobile_push_device` rows confirm `deviceRevision` is being incremented continuously on every call:

| `installation_id` | `platform` | `revision` | `active` | `updated_at` |
| --- | --- | --- | --- | --- |
| `12f9db1b-6ebc-45fd-b72a-5ebb69058454` | `ios` | **37,354** | `true` | `2026-12-21T07:59:50.928Z` |
| `a7f4e73d-ae3a-45a5-b4ea-fd7176e15ab8` | `ios` | **3,544** | `true` | `2026-12-19T17:36:55.865Z` |

Because `deviceRevision` increases on every request, the backend's same-revision idempotency fast-path (`input.deviceRevision === existing.revision`) is bypassed every time, causing each call to run ~10 Supabase queries.

> **Note on backend fix (already completed on backend):**  
> There was also a separate backend bug in `api/_lib/mobileNotificationsService.js` where `viewer.session.sid` (undefined) was hashed instead of `viewer.session.id`, causing `bestEffortSyncEventAnnouncementDevice` to fail with `42501: Session was revoked` (caught silently) and storing `sha256("")` in `mobile_push_device.session_hash`. That backend bug is already fixed and queued for deployment, and it did **not** cause the HTTP error responses to the mobile client (`register-device` still returned `200 OK`). The 50 req/sec loop is on the mobile client side.

---

## 2. What to Check in the Mobile App

Search the mobile codebase for calls to `/api/mobile/notifications` and `register-device` (as well as any legacy `/api/mobile/announcements` `register-device` hooks) and audit the following:

1. **`useEffect` dependency loop (most likely cause):**
   - Check if the registration `useEffect` depends on state that gets updated inside the effect or on the response — for example:
     - `deviceRevision` stored in React state/context and listed in the `useEffect` dependency array.
     - `preferences` / `deviceRegistered` / `session` object recreated with a new reference on every render or focus event.
     - A callback (`registerDevice`, `refreshPreferences`, `apiFetch`) not wrapped in `useCallback` and included in the dependency array.
2. **React Query / SWR / focus-refetch loop:**
   - Check if `register-device` is accidentally triggered inside a `useFocusEffect`, `AppState` listener, or query `onSuccess` callback that triggers a re-render or invalidates a query that re-runs registration.
3. **`Notifications.addPushTokenListener` / permission check:**
   - Ensure the token listener isn't being re-registered without cleanup or firing repeatedly on render.
4. **Unbounded retry loop:**
   - If any error handler retries `register-device` immediately without backoff or a retry cap, add exponential backoff and a max-attempt guard.

---

## 3. Expected Registration Behaviour

1. **Deduplicate in-memory per `(sessionToken, apnsToken)`:**
   - Keep a ref (e.g. `lastRegisteredKeyRef.current = `${sessionId}:${apnsToken}``) and an in-flight lock (`isRegisteringRef.current`).
   - Only call `POST /api/mobile/notifications` (`action: "register-device"`) when:
     - The user logs in or switches tenant/account (new bearer session), **or**
     - The APNs token changes, **or**
     - `GET /api/mobile/notifications?action=preferences&installationId=<uuid>` explicitly reports `deviceRegistered: false` while OS permission is granted and `preferences.allEnabled === true`, **or**
     - The user explicitly toggles Push Notifications ON in Notification Settings.
2. **Only increment `deviceRevision` when sending a genuinely new state change:**
   - Persist `deviceRevision` in AsyncStorage/SecureStore.
   - Increment it only when performing a new `register-device` or `unregister-device` mutation — **never** on render, and **never** inside an unguarded `useEffect`.
   - If retrying the exact same payload after a network timeout, reuse the **same** `deviceRevision` so the backend's idempotent fast-path (`input.deviceRevision === existing.revision`) handles it safely without extra DB writes.
3. **Verify after fixing:**
   - Launch the app, sign in, open Notification Settings, navigate away and back, background and foreground the app.
   - Confirm in network logs that `POST /api/mobile/notifications` (`action: "register-device"`) is called **at most once per login/token change** (0–1 times per session, never repeatedly).
   - Confirm `deviceRevision` increases by at most **1** per login/logout or toggle action.
