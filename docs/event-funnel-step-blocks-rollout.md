# Reusable funnel step blocks: installation and backout

## Authority and status

Prepared only. `202712010001_event_funnel_step_blocks.sql` is **not installed
on any live database by this work**. Earlier approval for the original funnel
release, membership additions, ticket routing, Funnel Groups or controlled
activation does not authorize this new migration. Obtain explicit owner approval
after reviewing this file and the exact SQL/hash. Do not run the migrations
directory or a generic migration runner. Do not add live database work to merge
setup.

Prepared SQL SHA-256:
`a33c8cac94f2307ae61ceeb662a4b4411f2b413d59c1e8ccbdd7c5ef271916db`.
Recalculate and review it again if the SQL changes before installation.

Prerequisites, in order: the funnel base release, `202702050001_event_funnel_ticket_routing.sql`
and `202711270002_event_funnel_groups_event_links.sql`. The migration fails
closed (`Unexpected funnel version prerequisite`) if the version table's
`(tenant_id, definition_id, definition_revision)` unique constraint is not found.

Like the ticket-routing and Funnel Groups migrations, this file is not yet
listed in the deployment manifest / `FUNNEL_FOLLOW_UP_RELEASES`. Packaging it
for an offline release is part of the separately approved installation.

No real funnels, event toggles, purchasing gates, workers, provider calls or
customer purchases are authorized here.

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

## Application behaviour without the migration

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
