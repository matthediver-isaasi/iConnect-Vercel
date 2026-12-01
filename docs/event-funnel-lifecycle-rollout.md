# Funnel archive and deletion

## Status

**Installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-01 with explicit
owner approval of the exact SQL and hash below. SOURCE was untouched. Do not
replay.** Matching application code still needs publishing; the signed-in live
library has not been verified. Publishing code does not install external
Supabase migrations or independently approve the funnel release gate.

Source: `supabase/migrations/202712050001_event_funnel_lifecycle.sql`

SHA-256: `1b86e74dcdf6d50bf0099a7ac39dcd2cdffd8426949e6cd4a803e6428165ef1d`

The offline release manifest registers this as `lifecycle`, packaged deployment
version `20271205120001`. Do not replay historical funnel migrations or apply the
whole migration directory. Prerequisites are the installed funnel base, ticket
routing, groups/event links and step-block releases. The generic base installer
is not an installer for this follow-up.

## Installation evidence

- DEST was independently identified by the managed project reference and the
  pinned tenant identity in SQL and REST. Project status was `ACTIVE_HEALTHY`.
  Installed prerequisites included the block-reference `FOR SHARE` guard,
  immutable version trigger and definition RLS.
- Pre-change position: `2026-12-01T14:19:58.840287Z`,
  WAL `35C/9803D6B8`. The owner had previously reported two-minute PITR;
  backup availability was not independently reverified and no restore test or
  separate backup was performed for this installation.
- The migration ran as one guarded DO statement through managed Supabase
  migration access, with an advisory schema lock, two-second lock timeout,
  destination/prerequisite checks, a no-replay guard and privilege verification.
  A deliberate final exception completed the rollback rehearsal. A subsequent
  read confirmed the archive column, lifecycle function and history entries
  were all absent and the definition checksum was unchanged.
- The approved statement was then committed once, recorded as packaged version
  `20271205120001` and provider version `20261201142112`, both named
  `event_funnel_lifecycle`. Post-install verification completed at
  `2026-12-01T14:21:28.867446Z`.
- All 8 definition records (excluding the new null column), 14 immutable
  versions and 3 event links retained their pre-install checksums. Counts
  remained 32 sessions and 5 orders. No funnel was archived or deleted:
  `archived_at` was null for all definitions.
- Verified the nullable `timestamptz` column, enabled delete trigger, service-role
  execution/read grants and denial of execution to anon/authenticated.
  Read-only REST checks returned HTTP 200 for the archive column and confirmed
  the lifecycle RPC in PostgREST's OpenAPI schema; no lifecycle RPC was invoked.
- No event, booking, purchase, email, provider or rollout-flag operation was
  performed. No application deployment occurred. Local preview remains blocked
  by its legacy SOURCE tenant configuration, not a verified signed-in page.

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
