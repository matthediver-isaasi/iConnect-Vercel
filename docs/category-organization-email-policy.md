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

### Installed on DEST — 2026-12-02 (owner-approved)

Installed once on verified DEST (`lvmzliemqnieeoruhkik`) through the managed
migration path, deployment version `20261202200657`
(`category_organization_email_policy`). **Do not replay the source file.**
SOURCE was not touched. No category setting, campaign, recipient or email was
changed or sent.

- **File:** `sha256sum` = `095f80c1…2683cc1af`, matching the pinned value.
- **Access:** the pinned pooler password was rejected (`28P01`), so the
  documented managed-migration path was used: one DO block that takes
  `pg_advisory_xact_lock(hashtext('category-organization-email-policy'))`,
  refuses to run if either column, any `campaign_category_%` function or an
  already-patched preparation function exists, then `EXECUTE`s the file body
  (its own `BEGIN`/`COMMIT` stripped) and verifies before finishing.
- **Pre-install (read-only):** PostgreSQL 17.6; both columns absent; 0
  `campaign_category_%` functions; no history row; 18 categories; 288,501
  campaign recipients. `campaign_preparation_step` md5
  `aecebce4cb5ed1f45ecf824a9a0c3cea` contained all five patch fragments
  (inbox-policy, dedup `on conflict do nothing`, accepted counter, recipient
  insert columns and values), each insert fragment once; the
  `(generation,email_key)` unique key the new conflict target needs exists.
- **Rehearsal:** the same block ending in a deliberate
  `RAISE EXCEPTION 'CATEGORY_ORG_EMAIL_REHEARSAL_PASSED_ROLLED_BACK'` passed
  every check with no patch guard firing. Afterwards both columns and all
  functions were absent, the preparation md5 was unchanged and no history row
  existed.
- **Post-install:** `send_to_login_blocked_organizations` is
  `boolean NOT NULL DEFAULT true`; all 18 categories true, none false.
  `email_campaign_recipient.category_email_provenance` is `jsonb` (0 rows set;
  288,501 recipients unchanged). All five functions have ACL
  `{postgres=X,service_role=X}`; anon/authenticated have no EXECUTE.
  `campaign_preparation_step` (new md5 `044cc1c75c32274e1150dad45e9d2c38`,
  ACL unchanged, service-only) now calls
  `public.campaign_category_email_allowed(`, merges duplicates through
  `campaign_category_recipient_merge` and inserts `category_email_provenance`.
- **PostgREST (service role, after schema reload):** category read returned the
  new column for 18 rows, all `true`; a PATCH of the setting filtered to a
  non-existent ID returned 200 with 0 rows (column accepted, nothing written);
  the provenance column was readable; the eligibility RPC with an empty
  recipient list returned 200 `[]`.

Not verified: the signed-in category dialog against the live tenant, and a real
campaign preparation/send. Both would need an authorised session or would write
or send live data.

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
