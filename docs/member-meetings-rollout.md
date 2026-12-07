# Manual member meetings: rollout and verification

## Deployment boundary

This change extends the existing staff CRM member Communications tab for every
tenant. It does not introduce member self-service, calendar invitations, event
registrations, provider calls, reminders or automatic email.

**Installed on shared DEST on 2026-12-07 with explicit owner approval**, together
with Organisation EMS Communications, as managed migration
`20261207184928` (`member_meetings_and_organisation_communications`).
See [installation evidence](crm-meetings-communications-dest-installation.md).
Do not replay this migration. Preview and Production share the destination;
a preview is not isolation.
Do not run a historical migration chain, `db:push`, or broad migration replay.

The installed source is
`supabase/migrations/202712280001_member_meetings.sql`.
It requires the existing `tenant`, `member` and Projects tables, including card
activity, and is compatible with the installed creator-Owner board trigger.
No existing meeting fixtures or customer records need to be written.

Deploy the matching API and frontend together. No new secrets,
provider integrations, scheduled jobs or feature grants are required. Until the
migration exists, meeting reads/saves fail explicitly with a storage-not-ready
message rather than falsely showing an empty successful history. Emails remain
in the existing `MemberEmails` component and use their unchanged endpoints.

## Persistence and authority

Three private RLS tables hold canonical meetings, shared attendee links and
ordered action text. Application database roles cannot read them; the backend
service role has SELECT only and executes three tightly scoped definer RPCs.
All functions pin their search path. Meeting and attendee updates are rejected;
actions allow only the first atomic task-link transition.

`GET/POST /api/crm/member-meetings` uses authenticated tenant context, an explicit
matching `X-Tenant-Id`, and effective `crm.members` permission including individual,
parent and database hierarchy exclusions. Attendee search, history, recording,
board choices and task conversion all pass this boundary. The current CRM
member must be included, duplicates and foreign/deleted attendees are rejected.

Occurrence is stored as a UTC instant, IANA timezone and original local timestamp.
Spring-forward non-existent times are rejected. For a repeated autumn wall time,
PostgreSQL resolves the standard-time occurrence. History displays the authored
calendar date in the user's date format and the clock in the meeting timezone;
creation timestamps display the user's browser timezone.

The server resolves **Recorded by** from the authenticated human, ignoring
request-provided names or IDs. In a masqueraded session the original saved
administrator principal is revalidated for attribution. The viewed principal
still owns all CRM/Projects permission checks. The recorder need not attend and
is never automatically added to attendees.

## Retry and privacy contract

Recording saves meeting, attendees and actions atomically. A per-draft UUID is
scoped to tenant plus recorder, serialized before first insertion, and compared
with the canonical payload on replay. A changed replay returns 409. The client
preserves drafts; uncertain failures lock the exact submitted payload for retry,
while validation rejections allow corrections.

Project conversion is explicit and separate from meeting persistence. It checks
Projects feature exclusions, active principal identity, writable board membership,
non-archived board/list, board/list association and Sales-linked project guards.
Creating a board also requires board/list creation capabilities. A member who
lacks Projects access can still record meeting/action text.

The conversion RPC locks the action, then the destination board, membership and
list before writing. New private board, immediate Owner, initial list, task,
activity and receipt commit together. A failed task transaction leaves the saved
meeting untouched. Replays return the permanent receipt even if the task or board
was subsequently deleted; they never silently recreate either.

Only the explicit follow-up text and minimal member/meeting source reference
reach the project card. Private notes, attendees and creator details are not
copied, and attendees receive no board memberships. Links to project tasks are
returned only after independent Projects access/membership checks; an absent or
inaccessible task is shown as unavailable. The project task links to the same
CRM Communications route with a meeting selector, including records beyond the
first history page. CRM permission is still required there.

## Repeatable checks

```sh
npm run test:member-meetings
npm run test:member-meetings:browser
node --test scripts/migrationConflictCodes.test.mjs
```

The first command runs API/authorization cases and actual PostgreSQL transaction,
permission, timezone, pagination, rollback and concurrent request/conversion
tests in a disposable Unix-socket database under the fail-closed test guard.
It uses the actual Projects table definitions and ownership migration in that
disposable database only.

The browser command bundles the real `MemberDetail` route/tab, unchanged
`MemberEmails`, real meeting composer/history and Projects conversion controls.
Unrelated panels/auth providers are replaced at bundle time and every browser
API request is intercepted. It verifies desktop/mobile composition, shared
history, separate recorder, safe notes, date display, exact retries, correctable
validation, history failures, preserved email, both task destinations and task
navigation. This is an authorized synthetic UI context, **not a live signed-in
tenant or hosted migration acceptance claim**.

After an approved rollout, verify table/function grants and schema readiness
read-only, then use an expressly approved test tenant/account for signed-in
acceptance. Do not create meeting fixtures in customer tenants. No production
publication or hosted database installation is part of this source change.
