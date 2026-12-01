# Reusable funnel step blocks: installation and backout

## Authority and status

**Installed on verified DEST on 1 December 2026** with explicit owner approval
of the exact revised SQL. Do not replay it: the installer refuses when the
step block columns or functions already exist.

Installed SQL SHA-256:
`cdc34b06101be465bc93d2046717d230ed87cad324ab97e3f51bf2d3799dec22`.
The originally prepared hash (`a33c8cac…16db`) was not installed. Its live
rollback-only rehearsal failed the service-only check: the three trigger guard
functions kept the schema's default `anon`/`authenticated` EXECUTE grant. The
revision adds them to the existing REVOKE; nothing else changed. The owner
approved the new hash after a second rehearsal passed.

Release manifest: `FUNNEL_FOLLOW_UP_RELEASES['step-blocks']` (hash pinned in `FUNNEL_FOLLOW_UP_SHA256`), deployment version
`20271201120001` (`--release=step-blocks`). It was not appended to the immutable base batch.

Installation evidence:

* Prerequisites verified read-only before installation: base release, ticket
  routing (`event_funnel_ticket_entry`), Funnel Groups and event links, and the
  original `(tenant_id, definition_id, definition_revision)` unique constraint.
  No installed function used that constraint as an `ON CONFLICT` target.
* Installed through the managed migration connection as one DO statement.
  It checks destination identity, takes the funnel schema advisory lock and
  refuses a replay or a used deployment version. The rehearsal ended with a
  deliberate exception and was confirmed to leave no columns or history.
* Post-install: `kind`, `authored_graph`, `block_revisions` and the
  `event_funnel_version_revision_blocks` index present; publish functions are
  service-only; no funnel routine is executable by `anon`/`authenticated`;
  7 existing versions unchanged (no authored graph, empty block revisions);
  0 block definitions; `event_funnel_readiness()` identical before and after.
  PostgREST serves `authored_graph` (HTTP 200), so `blocksAvailable` is true.
* Migration history contains the deployment version plus the provider's own
  timestamped entry for the same apply.

Purchasing was already enabled on DEST before this installation and was not
changed. No funnels, blocks, event toggles, workers, provider calls or
purchases were created or exercised. The signed-in `/EventFunnels` builder was
not checked in a browser (preview sign-in is not available here).

Prerequisites, in order: the funnel base release, `202702050001_event_funnel_ticket_routing.sql`
and `202711270002_event_funnel_groups_event_links.sql`. The migration fails
closed (`Unexpected funnel version prerequisite`) if the version table's
`(tenant_id, definition_id, definition_revision)` unique constraint is not found.

## What it changes

* `event_funnel_definition.kind` — a stored generated column: `block` when
  `graph.kind = 'block'`, otherwise `funnel`. No existing definition changes kind.
* `event_funnel_version.authored_graph` (nullable) and `block_revisions`
  (default `{}`). Existing versions keep `NULL` / `{}`; nothing is rewritten.
* The version uniqueness key becomes tenant + definition + definition revision +
  block revisions, so a block publication can republish the same authored
  revision of a funnel with new block content. Existing rows are unique under
  the new key by construction.
* Guards (triggers) that reject, in SQL, not only in the application:
  * a block as a purchaser session, entry, ticket entry, event link or Funnel
    Group member;
  * a link step that targets anything but a same-tenant block, and nested links;
  * deleting a block, or converting it to a normal funnel, while any funnel
    draft or current publication links to it;
  * converting a published, event-linked or grouped funnel into a block;
  * publishing a graph that still contains link steps.
* `event_funnel_publish_expanded` publishes a server-expanded graph for a funnel
  draft with link steps. The authored graph is read from the locked definition,
  never from the caller. Every safeguard of `event_funnel_publish` is repeated:
  readiness gate, tenant publish lock, revision check, ticket-routing conflicts,
  event locks and existence, entry and ticket-entry rows, and offer policies. Each
  linked block must be published at exactly the revision the caller expanded.
* `event_funnel_publish_block` publishes a block and, in the same transaction,
  republishes every currently published funnel whose retained authored graph
  links to it. The caller must supply exactly that set (locked server-side) with
  each funnel's current version ID. Each funnel is republished from its retained
  authored graph; its unpublished draft is never read or published. Any failure
  rolls everything back.

Both RPCs are service-role only. No runtime journey, hold, checkout, invoicing or
recovery function changes: published graphs remain ordinary version-one graphs.

## Application behaviour without the migration (other databases)

The admin endpoint probes `event_funnel_version.authored_graph`. When it is
absent, `blocksAvailable` is false, the builder hides step block authoring, and
any save, preview or publish of a block or link returns 503. Ordinary funnels
are unaffected.

## Backout

Prefer leaving the schema in place and not authoring blocks. If removal is
required and **no** definition has `kind = 'block'` and no version has a
non-null `authored_graph`: drop the triggers and functions this file creates,
restore the original unique constraint, then drop the three columns. If blocks
or expanded publications exist, do not drop columns: published versions remain
valid ordinary graphs, but their retained authored graphs are needed for future
block republication. Removing blocks then requires an explicit owner decision.

## Verification commands

```
node --test shared/eventFunnelBlocks.test.mjs shared/eventFunnelGraph.test.mjs api/_lib/eventFunnelBlocks.admin.test.mjs api/_lib/eventFunnelAdmin.test.mjs
node --test api/_lib/eventFunnelInventory.postgres.test.mjs   # disposable PostgreSQL; includes the step block scenario
node --test tests/event-funnel-builder.browser.test.mjs
```
