# Event announcements and optional Expo push

## Foreground-only mobile delivery

The current native implementation scope excludes push, background fetch and
local/OS notifications. The existing mobile list/detail/read API is sufficient.
`createAnnouncementsHandler` in `api/_lib/eventAnnouncementsApi.js` adds optional
`foregroundInbox` transport metadata to mobile capabilities, independently from
push readiness. With schema readiness and Conference access it advertises polling
every 20 seconds with `backgroundPolling:false`; otherwise the metadata is null.
Existing inbox capability and response shapes remain compatible.

`shared/announcementInbox.js` supplies a dependency-free native controller for
the newest inbox page and total unread count. The native project provides the
existing authenticated, scoped, finite-timeout JSON request adapter and binds
React Native AppState to `setActive`. The controller checks capabilities and
response scope on each refresh, serialises refreshes, schedules after completion,
cancels on backgrounding, and rejects late responses from retired generations.
Dispose and recreate it on account, tenant, origin or session change.

Failures do not become empty feeds: transient errors preserve the last successful
data; 401/403/unsupported endpoints clear private content and stop automatic
polling. Manual retry or a later active transition may recheck access. Detail
and read writes, paginated older pages and native UI are deliberately owned by
the separate mobile project, using the existing API contract. Polling never
marks messages read. No realtime publication or direct table access was added.

The current handoff, adapter contract, screen requirements, read sequencing,
pagination and acceptance cases are in `mobile/EVENT-ANNOUNCEMENTS.md`. This
source change does not publish announcements, enable Expo or deploy the app.
No migration is needed; do not replay the installed migration.

The migration `supabase/migrations/202712250001_event_announcements.sql` was
owner-approved, rollback-rehearsed and installed on verified DEST
(`lvmzliemqnieeoruhkik`, `iconn-multi-tenant`) on 2026-12-06 as managed version
`20261206153023` (`event_announcements`). **Do not replay.**
Preview and Production share this database under the existing approved setup;
the Preview branch is not an isolated database.

Matching API/web deployment is separate and has not been verified here. No live
sends, credential changes or native builds were performed. Push remains disabled,
and no role was granted announcement-sending permission. Private event chat is
unchanged.

## Database installation evidence

Reviewed source SHA-256:
`c3199d0926977efa038e0c86d111d91f6cf17f5a3f37202a5370fc4e98197dec`.
The rollback rehearsal caught a live-schema difference: `role_access_item.item_key`
has no unique constraint. Registration now serializes on that table, validates the
Events parent and any existing leaf, and does not assume a new uniqueness rule.
The disposable PostgreSQL fixture also omits that constraint.

The corrected migration passed the 19-check suite and a full rollback rehearsal
against DEST. An independent read confirmed no objects, history entry or permission
changes survived rehearsal. Installation used a transaction-scoped advisory lock,
short lock timeout, no-replay guards and preservation assertions.

Verified after commit:
- Five empty RLS tables; no direct table or column access for `anon`,
  `authenticated` or `service_role`.
- Ten source-matching function-body hashes and pinned search paths; only the two
  application/worker RPCs are executable by `service_role`.
- Twelve valid indexes, six validated foreign keys and three enabled triggers.
- One correctly parented permission leaf; all 50 existing roles remain excluded.
- Actual service-role readiness returned `ready: true`, `pushWorkerReady: false`
  inside the installation transaction. Worker, device and delivery tables remain
  empty after commit.
- Existing function definitions/metadata, triggers, table access, permission rows
  and session row fingerprints were preserved. Existing role values changed only
  by appending the new exclusion; their existing cache-invalidation triggers were
  left enabled.

No customer announcements, device registrations, provider requests or sender
grants were created. SOURCE was untouched.

## Web and authorization

`/EventAnnouncements` is linked from both event editors. The dedicated
`events.announcements` permission must be explicitly granted to an appropriate
member role. Migration adds it to every existing role's exclusions (including
administrator roles), and a role-insert trigger excludes it on new roles.
Ordinary team/administrator/Check-In authority does not bypass it. A team session
with no role grant is deliberately denied; use an explicitly authorized member
role/session. Review this choice when configuring the initial senders.

The composer is plain text, title 1–160/body 1–4000 characters. A deliberate
preview and Send are separate. Preview receipts are authenticated and bound to
the sender, exact draft, publication UUID, application/environment and audience.
They expire after five minutes. A changed audience requires another preview.
Exact retries of a committed publication return the retained original even after
preview expiry. Reusing its UUID with different text/event returns 409.

History currently returns the latest 100 publications per event. Delegate feed
pagination is independent and complete when its cursor reaches null.
Read counts are unique authenticated readers, not claimed device delivery.
Provider-accepted counts describe Expo acceptance, not APNs/FCM/device receipt.
Accepted, failed and cancelled can overlap: a later receipt failure or a logout
during an already in-flight submission does not erase the provider's acceptance.
Unknown submissions are visible and never silently retried.

## Storage and delivery

Service-only RPCs mediate five private RLS tables. Unprivileged clients and generic
entity APIs have no table grants. Audience selection uses confirmed bookings'
normalized attendee emails, tenant and parent event; it never uses purchaser IDs
or track labels. People are deduplicated by the same attendee-email identity used
by Conference. No session-specific audiences, scheduling, marketing, reminders
or private-chat push.

Publication and its device outbox commit together. Installation changes serialize
with publication. Bindings have monotonic revisions, per-application/environment
uniqueness and one active owner/session/tenant. Revocation tombstones prevent
stale revisions from restoring consent. Session deletion/replacement revokes
bindings in the database; expiry is checked at dispatch.

Worker: authenticated `/api/cron/event-announcements`, bounded to ten claims per
invocation. It checks live session/account/Conference permissions and current
confirmed attendee ownership, then fences consent/revision again just before
submitting generic content to Expo. Provider requests have eight-second timeouts.
Known rejection/rate-limit retries use bounded exponential backoff (at most five
claims). Timeout, network failure, 5xx and malformed acceptance are **unknown**,
not automatic resend candidates: Expo provides no idempotency key. Expired
in-flight claims become unknown. An in-flight external request cannot be recalled
by logout/disable; future dispatch is stopped.

Receipts are polled after 15 minutes, with five-minute checks and a 24-hour
deadline; no announcement is resent during receipt recovery.
Receipt polling precedes new sends to prevent a busy queue starving reconciliation,
and database receipt updates are batched. Failed receipt processing does not
refresh worker readiness.
`DeviceNotRegistered` removes the exact revision's token and cancels pending
deliveries without revoking a newer replacement binding.

## Controlled rollout

1. The approved DEST migration is installed. Do not replay it or run the entire
   historical migrations directory. Preview and Production share DEST; do not
   treat a Preview deployment as authorization for customer test writes or sends.
2. Deploy matching API/web. Grant only explicitly chosen sender roles access
   with owner approval. Verify authenticated tenant/attendee
   boundaries and preview/publication/retry/read behavior.
3. Inbox-only rollout is supported: leave push disabled. No provider credentials
   are needed for the mobile inbox or web publication.
4. Separately approve the existing Expo project's push configuration and sender
   credential. The authorized Expo integration handles project management, but
   is not an application-runtime push sender credential. Use secure secret
   configuration, not pasted credentials. Do not create a replacement project.
5. Backend configuration names (not values):
   `EVENT_ANNOUNCEMENTS_PUSH_ENABLED`, `EVENT_ANNOUNCEMENTS_APP_ENVIRONMENT`,
   `EXPO_PROJECT_ID`, `EXPO_ACCESS_TOKEN`; existing `SESSION_SECRET` authenticates
   preview/cursor receipts and `CRON_SECRET` authenticates the worker.
   Separate environment-specific credentials and flags; a preview domain alone
   does not establish database isolation. Native credentials stay in Expo,
   never in mobile JS or this repository.
6. Enable only in an approved test environment, run the authenticated worker
   successfully, then verify readiness. Push registration requires configured
   sender credentials, explicit enabled flag, installed schema and a successful
   matching-project worker heartbeat within five minutes.
7. Complete physical-device acceptance in the mobile handoff before separately
   approving production enablement. No Expo Go/browser-only acceptance.

Mobile API and native checklist: `mobile/EVENT-ANNOUNCEMENTS.md`.

## Verification and limits

Passed locally: the named `event-announcements` suite (19 checks, including a
disposable PostgreSQL exercise with independent concurrent publishers), five
actual-component browser checks, 28 role-map checks, 68 existing Conference/Desk/
session-role regressions and three startup-safety checks.

```sh
node scripts/run-regression-suite.mjs event-announcements
node --test tests/event-announcements.browser.test.mjs
```

The application restarted cleanly. The actual preview API denies unauthenticated
mobile, staff and worker requests with private/no-store responses. The signed-in
hosted UI was **not** verified: the preview retains its existing default-tenant
“Tenant not found” configuration. Browser checks used intercepted local fixtures,
not customer sessions or hosted writes. Provider sends/receipts were mocked;
physical iOS/Android acceptance remains outstanding. The hosted migration is
installed as recorded above; this work did not deploy the application or verify
the user's concurrent Preview deployment.

Provider contract reference:
https://docs.expo.dev/push-notifications/sending-notifications/
