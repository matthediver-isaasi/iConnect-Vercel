# Event announcements and optional Expo push

Source implementation only. The new migration is
`supabase/migrations/202712250001_event_announcements.sql`; it is **not installed**
on a hosted database by this work. No live sends, credential changes, deployment
or native builds are authorized or performed. Private event chat is unchanged.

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

1. Review this migration and rehearse it on the approved development database.
   Do not run the entire historical migrations directory.
2. With separate approval, install the new migration and deploy matching API/web.
   Grant only chosen sender roles access. Verify authenticated tenant/attendee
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
physical iOS/Android acceptance remains outstanding. No hosted migration or
deployment ran.

Provider contract reference:
https://docs.expo.dev/push-notifications/sending-notifications/
