# Event announcements: mobile v1 handoff

## Rollout status

Backend/web source is implemented and locally tested against this contract.
**The migration is installed on shared DEST** (2026-12-06, managed version
`20261206153023`). Preview and Production share that database; Preview is not
database-isolated. The matching API deployment has not been verified here.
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
