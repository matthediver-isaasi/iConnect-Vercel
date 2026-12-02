# Category email policy for manually blocked organisations

## Behaviour

The editable communication-category dialog includes **Send to members of
login-blocked organisations**. The default is enabled for existing and new
categories. Only an explicit boolean `false` adds the restriction.

This uses `organization.member_login_blocked`, the manual **Block member login
access** switch. It never evaluates the configured Organisation Login Gate.
It changes neither portal access nor subscription preferences, consent totals,
subscription reports, inbox delivery, transactional mail or standalone job alerts.
Existing consent bypass authority is unchanged, but cannot bypass this delivery
restriction or turn an individually disabled login into eligibility.

Each category/form-linked category source retains its own category IDs.
An independent source or another eligible category source can still provide
audience membership. The campaign's selected category is an additional
restriction for every source. Checks use all tenant members sharing a normalized
address, including when the surviving recipient is external.

Source evidence survives preview deduplication, database preparation and promotion.
Delivery uses current category policy and current persisted organisation
relationships; no decision is cached between submission checks. Bulk transport
uses set-based database reads; concurrent legacy single-message submissions
coalesce their final checks. A failed/incomplete check does not authorize sending.
Already-sent mail is not changed.

Historical queued recipients without source evidence are evaluated
conservatively against their campaign's category/form/list sources. When a
blocked address has several historical category sources, all must permit
blocked-organisation delivery; an independent source is not invented after
deduplication. A fresh campaign-context preview/preparation records exact source
evidence. Existing categories all default enabled, so this only matters after
an administrator explicitly disables the setting.

## Installation boundary

`supabase/migrations/202712110001_category_organization_email_policy.sql` is a
single additive, transaction-wrapped migration. It adds the default-enabled
column, retained recipient provenance, service-only eligibility RPC and narrowly
patches the installed preparation function. Patch guards abort on unexpected
installed-function drift; the column installation refuses blind replay.

Pinned SHA-256: `095f80c1b2ac0c1e727c0bd23195a0cb8a406e49216af0a2c014d2c2683cc1af`.

It has **not** been applied to any application database. Review its exact bytes,
record `sha256sum` output and obtain separate owner approval before installing
it on the verified destination, before releasing matching application code.
Do not run the historical migration directory or add this to automatic merge
setup. Disposable tests install prerequisites only inside their own temporary
database. Fresh category setup SQL also carries the enabled default.

## Verification

Focused isolated tests (no application databases, real recipients or provider calls):

```sh
node scripts/run-isolated-tests.mjs --allow-local-postgres node --test --test-concurrency=1 \
  api/_lib/campaignCategoryEmailPolicy.test.mjs \
  api/_lib/campaignCategoryEmailPolicy.postgres.test.mjs \
  api/_lib/campaignBulkEligibility.test.mjs \
  api/_lib/campaignPreparation.test.mjs \
  api/_lib/campaignOptionalInboxSend.test.mjs \
  api/email-preferences/blocked-organization.test.mjs \
  api/email-preferences/global-state.test.mjs \
  api/_lib/communicationPreferenceGenericAccess.test.mjs \
  shared/communicationCategoryMembership.test.mjs
```

```sh
npx playwright test --config=tests/category-organization-policy.config.mjs
```

Browser tests use intercepted synthetic APIs, not live tenant configuration.
They cover the actual category dialog, saving/reopening, enabled defaults,
public-only mode and protected system-category controls, plus signed-out
preference controls. Isolated API tests exercise real token handlers, category
and global writes, changed role/visibility, invalid links, and session-free
campaign one-click unsubscribe. PostgreSQL tests exercise the real migration,
preparation and service-role delivery predicates. These are not production
delivery or signed-in live-tenant tests.

The focused command passed **92 tests** and the intercepted browser suite passed
**2 tests**. An additional exploratory sweep of the wider campaign tests was not
clean. Several older VM-based fixtures fail to parse an existing exported
constant even with the unmodified service source; other older worker fixtures
and a TCP-based PostgREST fixture also failed. That wider sweep is not reported
as passing. The task's focused checks include updated inert RPC boundaries for
the new delivery check, without weakening network isolation.
