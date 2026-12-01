# Funnel archive and deletion

## Status

Prepared and tested on disposable PostgreSQL only. **Not installed on DEST or
SOURCE.** Publishing application code does not install this external Supabase
migration. Owner approval of the exact SQL and hash is required before installation.

Source: `supabase/migrations/202712050001_event_funnel_lifecycle.sql`

SHA-256: `1b86e74dcdf6d50bf0099a7ac39dcd2cdffd8426949e6cd4a803e6428165ef1d`

The offline release manifest registers this as `lifecycle`, packaged deployment
version `20271205120001`. Do not replay historical funnel migrations or apply the
whole migration directory. Prerequisites are the installed funnel base, ticket
routing, groups/event links and step-block releases. The generic base installer
is not an installer for this follow-up.

## Behaviour

- Archive is **library-only**, as chosen by the owner. It never removes
  published routing, event/group links, versions, bookings, sessions or payments.
- The Archived folder includes both funnels and step blocks. Restore returns
  each item to its existing group/type; the group assignment is not removed.
- Archived definitions remain available to the designer and dependency loaders.
  Archived blocks still resolve for existing funnels. Duplicating an archived
  definition produces a new, unarchived draft.
- Delete is permanent, confirmed by the administrator, and limited to unused,
  never-published drafts. Any retained version, direct event link, draft block
  reference or historical published block reference blocks deletion. Group
  membership alone is not use and is removed by the existing cascade.
- The API enforces existing tenant/admin/feature/same-origin gates. The
  service-only lifecycle function verifies tenant, actor and expected revision.
  Delete guards also apply to direct table deletes. Existing row locks and FKs
  protect concurrent block references, publication and event linking.
- Without the migration, existing authoring works; Archive/Delete are hidden
  with an explanatory availability message. Unexpected read errors fail
  explicitly rather than presenting an empty archive.

## Installation checks, after separate approval

1. Confirm the exact DEST identity and prerequisite definitions read-only.
   Record the backup/restore position before any live installation.
2. Recheck the source hash and package only the `lifecycle` release. Rehearse
   inside a rolled-back transaction on the verified target.
3. Check the new column, lifecycle/delete guard definitions, enabled trigger
   and service-only grants. New functions must not inherit anon/authenticated
   execution through Supabase defaults.
4. After the separately approved install, verify existing definitions, routing,
   versions and bookings unchanged; no archive or delete is performed as an
   installation test. Confirm PostgREST exposes the new column and RPC.
5. Release matching application code. Normal funnel release verification is
   still separate: do not change `verified_release` or purchasing flags without
   owner approval. Check the signed-in library on the deployed application.

## Offline verification

```sh
node scripts/run-isolated-tests.mjs --allow-local-postgres node --test api/_lib/eventFunnelInventory.postgres.test.mjs
node scripts/run-isolated-tests.mjs node --test api/_lib/eventFunnelAdmin.test.mjs api/_lib/eventFunnelBlocks.admin.test.mjs scripts/event-funnel-deployment-manifest.test.mjs
node --test tests/event-funnel-library.browser.test.mjs
```

The database scenario covers archive/restore, stale revisions, cross-tenant
access, delete protections, linked archived blocks, unchanged routing/session
and version evidence, concurrent new references in both lock orders and
anonymous/authenticated privilege denial. Browser tests use synthetic fixtures
with intercepted API calls, not live customer data or an authenticated tenant.
