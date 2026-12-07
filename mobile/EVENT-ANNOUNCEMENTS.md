# Event announcements: mobile v1 handoff

## Current task: foreground inbox only

Implement the delegate inbox, unread badge and detail/read flow below. **Do not
implement push registration, permission prompts, Expo/APNs/FCM setup, background
fetch or OS/local notifications for this task.** No new database migration is
required. The native app is a separate project: this repository supplies the
backend contract and a portable controller, not a completed native screen.

Web senders can publish inbox-only with `pushRegistrationV1: false`; this flag
does not change confirmed-attendee eligibility or inbox list/detail/read access.
The web preview counts distinct normalized attendee emails on confirmed bookings,
not app installations, purchasers or all registrants. No registered device or
push setup is needed. This correction changes no native contract or build scope:
alerts remain foreground-only and no OS/background notifications are authorised.

Copy **`shared/announcementInbox.js`** and its tests
**`shared/announcementInbox.test.mjs`** into the mobile project. The ES module
has no Node, Expo, React or Supabase dependencies. Its injected request adapter
must use the existing selected-origin authenticated JSON client, honour
`AbortSignal`, apply a finite request timeout (recommended 15 seconds), reject
non-2xx responses with numeric `error.status`, and return the parsed **whole**
response envelope, not only its `data`.

```js
import { AppState } from 'react-native';
import { createAnnouncementInbox } from './shared/announcementInbox.js';

// Inside the authenticated Conference provider's effect:
const inbox = createAnnouncementInbox({
  scope: { tenantId: login.tenantId, userId: login.user.id },
  request: authenticatedRequest, // adapt { method, path, signal } to your client
  onChange: setAnnouncementInbox,
});
const subscription = AppState.addEventListener('change', state => {
  void inbox.setActive(state === 'active');
});
void inbox.setActive(AppState.currentState === 'active');

// Effect cleanup: also run on logout, origin, account, tenant OR session change.
// subscription.remove();
// inbox.dispose();
```

Keep exactly one controller per current authenticated scope/session/origin, not
one per mounted screen. `setActive(false)` cancels its timer and aborts in-flight
reads; generation fencing ignores late results even if transport ignores abort.
Resume fetches immediately. Each subsequent poll occurs 20 seconds after the
previous refresh finishes; overlapping manual refreshes share pending work.
`refresh()` supports pull-to-refresh and refresh after a confirmed read.
`dispose()` clears private content and permanently stops the old controller.
After a terminal forbidden/unsupported state, an explicit Retry can call
`setActive(true)` only if AppState is currently active. A signed-out state instead
returns control to login and a new controller. Do not repeatedly retry terminal
states from a render effect.
Restarting a new controller with the same user is still required after a new
login: response scope does not identify session generations or API origins.

The controller loads capabilities and the **newest page** only. It returns:

```ts
{
  scope: { tenantId: string; userId: string };
  status: "idle" | "loading" | "ready" | "error" |
          "unsupported" | "forbidden" | "signed_out";
  refreshing: boolean;
  items: Announcement[];
  unreadCount: number | null;
  nextCursor: string | null;
  error: { status: number | null; code: string } | null;
}
```

Native UI requirements:

1. Add an **Announcements** entry and server-provided unread badge to Conference.
   The feed covers all the delegate's eligible parent events; show `eventTitle`
   on each item. Do not derive the global count from the newest page's rows.
2. Distinguish loading (`unreadCount:null`), a successful empty feed, a temporary
   error with retained content, unavailable capability, and denied access.
   `401` asks the existing auth owner to reauthenticate; an announcement `403`
   disables this feature only, never the whole app.
3. Display title/body as plain text. Opening detail requires its authenticated
   detail GET and a matching current scope; **then** POST `read`, then refresh
   the inbox. Do not mark read when polling or merely displaying a list row.
4. Implement **Load more** using `nextCursor` and the list endpoint below.
   Validate scope and session/origin generation for these independent requests
   too. Never filter only the first global page and claim an event feed is empty.
   On a new first-page refresh, reset/rebase older pages and discard stale page
   requests. On expired/invalid cursor, restart from the first page.
5. If adding an in-app banner, establish a baseline first and deduplicate newly
   observed unread IDs. Do not alert repeatedly on polling or announce historical
   content on every resume. Use an in-app component only, never local/OS alerts.
6. No direct Supabase table subscription is supported. Private tables remain
   service-only. Foreground polling is sufficient; stop while inactive,
   backgrounded, logged out or terminated.

Existing `eventAnnouncementsV1 === true` is the inbox capability; it is independent
of `pushRegistrationV1`. The additive source capability response now includes:

```json
{
  "data": {
    "scope": { "tenantId": "tenant-example", "userId": "user-example" },
    "eventAnnouncementsV1": true,
    "pushRegistrationV1": false,
    "foregroundInbox": {
      "transport": "polling",
      "pollIntervalSeconds": 20,
      "backgroundPolling": false
    }
  }
}
```

`foregroundInbox` is null without schema readiness or Conference access. It is
optional metadata: older deployed APIs with a true inbox capability still work
with the controller and its conservative 20-second default. Event-specific
eligibility remains enforced by list/detail/read, not by this transport hint.
The additive metadata needs deployment; do not interpret source as hosted proof.

**Acceptance:** test inbox-only publication from an explicitly permitted sender,
an eligible delegate's first load and next poll, unread/detail/read, pagination,
temporary errors, cancellation, team-only versus dual staff/delegate access,
foreground/pause/resume, late responses, logout and account/tenant/origin/session
switches on iOS and Android. No live announcement was published by this work.
At the last read-only audit BNMS had zero publications; an empty feed is expected
until an authorised sender deliberately publishes for an eligible event.

## Rollout status

Backend/web source is implemented and locally tested against this contract.
**The migration is installed on shared DEST** (2026-12-06, managed version
`20261206153023`). Preview and Production share that database; Preview is not
database-isolated. Existing Preview inbox routes were checked and correctly
returned 401 without a login; DEST inbox readiness returned true read-only.
This is not a successful authenticated mobile GET or native UI verification.
The new foreground transport metadata above still requires backend deployment.
Validation for this update: the named event-announcements suite passed all 39
checks, including portable controller lifecycle/scope tests, API capabilities
and the isolated PostgreSQL publication/ownership/read/revocation checks.
The local server restarted successfully; a no-login browser request to mobile
capabilities returned the expected 401. Signed-in hosted/native UI remains
unverified.
Push remains disabled; no credentials, native build or real push were changed,
and sending remains denied until specific roles are explicitly granted access.
Mobile work can proceed behind the capability gates below; installing the schema
does not establish that a given API origin already serves the new contract.
The native app remains a separate project. Use its existing selected API origin
and opaque bearer session; do not create a new Expo project or replace login.

## Identity and availability

Base: `/api/mobile/announcements`. Send the existing `Authorization: Bearer …`.
Never send member, tenant, user or email values as authority.
Every successful response wraps its result in:

```ts
{ data: { scope: { tenantId: string; userId: string }; /* action fields */ } }
```

`scope.userId` is the current mobile-login response's `user.id` (tenant-user ID
for a team login, member ID for a member login), **not** a linked delegate/member
profile substituted for that account. `scope.tenantId` is the login-selected
tenant. Treat all identifiers as opaque, URL-safe strings, at most 128 characters.
Clear scoped caches and device preference UI on account/tenant/environment change.
Ignore delayed responses whose scope no longer matches the current login.

All responses, including errors, are private/no-store and vary on Cookie,
Authorization and Host. A feature/event 403 must not disable other app destinations.
401 requires reauthentication. Do not log bearer or push tokens.

`GET ?action=capabilities`

```json
{"data":{"scope":{"tenantId":"tenant-example","userId":"user-example"},"eventAnnouncementsV1":true,"pushRegistrationV1":false}}
```

Require literal `true` plus a matching scope for each independent feature.
False/absent/404/405/501 is unsupported, not a successful empty inbox.
503 means unavailable/not ready, not “no announcements.”

## Inbox

`GET ?action=list&limit=20[&cursor=<opaque>]`

```ts
type Announcement = {
  id: string;
  eventId: string;
  eventType: "simple" | "complex";
  eventTitle: string;
  title: string;       // plain text
  body: string;        // plain text
  publishedAt: string;// ISO timestamp
  isRead: boolean;
};
// { data: { scope, items: Announcement[], nextCursor: string|null, unreadCount: number } }
```

Newest first by `publishedAt`, then ID descending. Limit 1–20 (default 20).
The list is paginated; follow `nextCursor` until null, without interpreting it.
Cursors are authenticated, collection/account/tenant-scoped, expire after 24 hours,
and must be at most 2048 characters. On an expired cursor, restart from page one.
Fetch errors must not erase a previously successful feed or become an empty state.

`GET ?action=detail&announcementId=<id>`

```ts
// { data: { scope, announcement: Announcement } }
```

`POST` JSON:

```json
{"action":"read","announcementId":"announcement-example"}
```

```ts
// { data: { scope, announcementId: string, isRead: true } }
```

Only mark read after the detail has successfully displayed in the correct account
and tenant. List/detail fetches do not mark read. Read writes are idempotent.
Each request checks current confirmed **attendee** ownership, not purchaser or
staff status. Cancellation removes access; multiple bookings do not duplicate
announcements. A newly eligible confirmed delegate can see earlier announcements
for their parent event. No session-specific audiences in v1.

For wire requests, use the actual opaque UUID identifiers returned by the server;
the illustrative `*-example` strings here are redactions, not valid request IDs.

## Installation binding and opt-in

Securely persist an installation UUID and a monotonically increasing positive
safe-integer `deviceRevision`. Neither is authorization. Keep that revision stream
across logout/account/tenant switching; do not reset it to 1 on a new login.
Server binding is to one installation + existing Expo project + environment,
current user, current tenant **and current bearer session**.

`GET ?action=device&installationId=<uuid>`

```ts
// { data: { scope, pushEnabled: boolean } }
```

Unknown/another owner/session is false and never exposes tokens or identity.
New account/tenant starts off, even on a previously opted-in phone.

After an explicit opt-in and OS permission grant:

```json
{
  "action":"register-device",
  "installationId":"<persistent UUID>",
  "deviceRevision":1,
  "expoPushToken":"<obtained by native Expo notifications>",
  "platform":"ios",
  "appEnvironment":"development"
}
```

```ts
// { data: { scope, pushEnabled: true } }
```

`platform`: ios/android. Environment: development/production, matching the selected
server deployment's configured environment. The server chooses the Expo project;
clients cannot choose a different project or identity.

Explicit disable:

```json
{"action":"unregister-device","installationId":"<same UUID>","deviceRevision":2}
```

```ts
// { data: { scope, pushEnabled: false } }
```

Refresh must never prompt for permission or silently opt in a different account.
Token rotation requires a higher revision. Lower/conflicting equal revision is
409; exact replay is idempotent while the binding has not been revoked.
An old owner cannot unregister a new owner's binding. Switching the same
installation to a newly opted-in user/tenant/session atomically replaces ownership
with a higher revision. The same token cannot be active under a second installation;
disable the old binding first, otherwise registration returns 409.

Unregister before logout when possible, but server-side session revocation also
revokes bindings; expiry and current registration/access are rechecked at dispatch.
An already in-flight provider request cannot be recalled.

## Push signal

```json
{
  "title":"iConnect",
  "body":"You have a new event announcement.",
  "data":{"kind":"event_announcement","version":1,"announcementId":"announcement-example"}
}
```

No private event/message content, attendee names, URLs, app routes, QR codes or
credentials are carried in the notification. Android channel: `event-announcements`.
Expiry: one hour. A tap is only a hint:

1. Restore normal login and selected tenant; never bypass sign-in.
2. Wait for current-session capabilities and a matching scope.
3. Fetch authenticated detail using the announcement ID.
4. Display only if that current scope is eligible. Wrong-tenant taps must not
   silently switch to an unauthorized tenant or show cached content.
5. Mark read only once successfully displayed.

## Native build and acceptance

Reuse the existing Expo project. Install the Expo-SDK-54-compatible
`expo-notifications` package and config plugin in the native project, configure
the existing project's APNs/FCM credentials through approved secure flows, and
make a new appropriately signed native build. Expo project ID is public config;
it is not the backend sender credential. Do not put sender credentials in the app.

Native checks still required on physical iOS **and** Android: opt-in/denial and
disable, token rotation, account/tenant/session switching, logout/revocation,
cancelled attendee access, pagination, foreground/background/closed delivery,
cold-start and wrong-tenant taps. Expo Go/browser previews do not establish push
acceptance. Do not enable production push before these pass.
