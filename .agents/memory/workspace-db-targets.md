---
name: Workspace DB targets (SUPABASE_URL vs DEST)
description: Which Supabase project the runtime vs migrations actually use, and where group-feature migrations must land.
---

# Workspace DB targets

Vercel capacity3 Preview is intended to use the same live database as Production.

**Why:** On 2026-11-23 the owner explicitly chose live database use after being warned that Preview actions can affect real bookings and member records. They clarified this supports continued code changes and minor database updates during the Supabase cooldown; it is not a decision that future client acceptance testing must use live data. They are considering a separate iconnect-staging workflow, not yet authorising a configuration change.

**How to apply:** Align the Preview database URL and matching service credential with the approved live target; preserve Production settings. Preview is not an isolated test environment. This decision does not authorise test writes, messages or payments.

Follow the documented DEST workflow for awards work; do not require a separate development database as a prerequisite.

**Why:** The owner explicitly corrected the awards work on 2026-11-13: use the DEST Supabase database as documented in `replit.md`. Some `DEV_` aliases point to production; their names do not establish isolation, but this is not grounds to disregard the approved destination workflow.

**How to apply:** Use pinned DEST connections, verified TLS, read-only preflight and rolled-back migration rehearsals before authorised application. Keep destructive/concurrency/provider tests in disposable fixtures; never invoke real emails/payments or alter customer data merely for tests. Do not overwrite shared settings or demand new test credentials.

Provider-evidence runners must select DEST before importing application modules,
including report helpers that indirectly initialize the shared Supabase client.

**Why:** A static report-helper import initialized SOURCE before the runner's
DEST override, so a later Xero token lookup queried the wrong schema.

**How to apply:** Pin the target and set the runtime destination first, then
dynamically import application helpers. A correct SQL target alone does not prove
that provider credential reads use the same database.

The Supabase MCP SQL connection can be read-only while the separately configured DEST SQL connection is writable.

**Why:** An authorized member-role update was rejected by MCP as a read-only transaction, but the existing pinned DEST connection supported the update without credential or database-setting changes.

**How to apply:** For explicitly authorized DEST writes, check the project's verified destination-only SQL runner before reporting that new access is needed. Keep project identity pins and verified TLS; never change a read-only connection's settings or substitute SOURCE.

Large Supabase MCP results can be cut off inside JSON even in the saved output file.

**Why:** A bounded bulk-member read produced a saved response cut off mid-string; the file path did not guarantee complete evidence.

**How to apply:** For reconciliation exports, validate parsing and exact row counts before using the evidence. Prefer the pinned destination SQL connection in a verified read-only transaction for larger snapshots; never treat truncated results as an empty or complete dataset.

MCP callback availability and project discovery are not reliable measures of destination database access.

**Why:** A task agent reported an undefined Supabase callback before reaching the provider, while the main agent could invoke the discovered callback. Project listing omitted the documented destination, but a read-only query using its verified project ID succeeded.

**How to apply:** Discover the current MCP callback names in the main agent and test a bounded read against the destination documented in `replit.md` before requesting reconnection. Do not infer revoked access from a callback ReferenceError or incomplete project listing.

The Supabase MCP SQL callback can enforce read-only transactions even when its migration callback permits schema changes.

**Why:** An explicitly approved cleanup failed with SQLSTATE `25006` at `SELECT FOR UPDATE`; the existing pinned destination connection supported the authorized transaction.

**How to apply:** Use MCP SQL for reads. For explicitly authorized data changes, use the documented destination-only connection with target validation, verified TLS, and transactional scope checks; do not route data cleanup through the migration callback.

In this Replit workspace the runtime `SUPABASE_URL` / `SUPABASE_SERVICE_KEY`
(read by `api/_lib/database.js` → `export const supabase`) point at the **legacy
SOURCE** project (`zkvgzcruhn…`, == `SOURCE_SUPABASE_URL`), NOT the multi-tenant
prod DB. The SOURCE DB is stale: it lacks `member_group.projects_enabled` /
`events_enabled`, so group Projects/Events/Forum features cannot be exercised
against the dev preview here.

**Production** (Vercel) sets `SUPABASE_URL` to the **DEST** project
(`lvmzliem…`, `DEST_SUPABASE_URL` / `DEST_DATABASE_URL`). That is the real prod DB.

**Why:** the dev workspace and prod resolve `SUPABASE_URL` to different projects;
the running dev app talks to the legacy snapshot.

**How to apply:** schema migrations for active features (e.g. member-group
projects/events/forum toggles) go to **DEST only**, via the pooler
(`DEST_DATABASE_URL`) using the matching `scripts/apply-*.mjs` runner. Do not
pollute the SOURCE DB. To test a helper that imports the module-level `supabase`
against the real schema, run the node process with
`SUPABASE_URL=$DEST_SUPABASE_URL SUPABASE_SERVICE_KEY=$DEST_SUPABASE_KEY`.

The Secrets inventory is not a complete inventory of runtime-injected variables.

**Why:** The secret-existence check has reported `DEST_DATABASE_URL` absent while destination migration and validation processes could use it successfully. Treating that inventory result as proof of missing runtime access unnecessarily blocks migration work.

**How to apply:** Before requesting credentials, use the existing destination-only runner or a read-only connection check that never prints connection values. Never substitute SOURCE or the generic database URL.

Destination SQL TLS may require the public Supabase root CA rather than the container's default trust store.

**Why:** The destination pooler has produced `SELF_SIGNED_CERT_IN_CHAIN` with ordinary verified TLS; verification succeeds with Supabase's published CA. Disabling certificate verification is unnecessary.

**How to apply:** Supply the trusted provider CA while retaining certificate and hostname verification, and independently pin the REST project and SQL pooler project identity for live data runners.

Existing managed SQL access can preserve an explicit read-only repeatable-read
snapshot when the known pooler authentication problem persists.

**Why:** With the owner confirming the database password had not changed, the
documented same-project managed connection successfully returned SELECT results
from one `BEGIN ... REPEATABLE READ READ ONLY; ...; ROLLBACK` call. Asking for a
password update was unnecessary; independent paginated REST calls would have
lost the required snapshot guarantee.

**How to apply:** Read the current database-access section of `replit.md` first.
Keep the DEST project pin, verify read-only/isolation/TLS settings inside the
capture, and record any change from a planned raw connection. Keep large private
results out of chat; validate completeness before using them.

For hash-pinned SQL audit/replay runners, normalize PostgreSQL dates identically on initial and replay reads. Prefer `SELECT to_jsonb(row_alias)` when validating JSON manifests with ISO date strings: node-postgres can decode a direct `SELECT *` date column into a JavaScript Date, causing a false immutable-row drift failure even though the database is unchanged. Test a complete zero-write replay, not only the first insert.

Even JSONB timestamp text needs normalization against JavaScript-generated timestamps: PostgreSQL may return `.31+00:00` for the same instant written as `.310Z`.

**Why:** Exact full-row validation rejected an otherwise correct insert and rolled back solely because timestamp spelling differed.

**How to apply:** Normalize only schema-declared timestamp-with-time-zone columns on both expected and returned rows before comparison; preserve exact comparison for all other fields and reject genuinely changed instants.

The Vercel preview database URL may use the custom hostname `vault.iconn.app`
for DEST rather than its `supabase.co` hostname. Compare the configured target
and verify read-only access rather than assuming unequal URL strings mean
different databases.

**Why:** Preview report diagnosis confirmed the custom database hostname while
workspace runtime still targeted SOURCE; confusing these would invalidate a
reproduction.

**Member-auth E2E is impossible in this workspace:** `getSessionMember`
selects `member` with an embedded `organization:organization_id(tenant_id)`
join, and the SOURCE DB's `organization` table has no `tenant_id` column —
the join errors at plan time, so every member session resolves to null (logged
as "Member not found in database", session deleted). Any member-authenticated
endpoint (member AI ask/history, etc.) can only be exercised end-to-end on the
Vercel preview (`dev.iconn.app`), never locally. Verify locally via: routing
(401 not 404), direct table CRUD against DEST with supabase-js, and code
parity with an existing member endpoint.

When the pinned DEST SQL password is rejected, approved DDL can go through the Supabase MCP migration callback as one DO block that EXECUTEs the migration body.

**Why:** From Nov 2026 (still true on 2026-12-02) the destination pooler rejected the password, but the MCP migration callback applied an owner-approved migration cleanly; a final RAISE in the same DO block gave a rolled-back rehearsal with no history row.

**How to apply:** Rehearse with a final RAISE, check that nothing persisted, then apply once with identity, advisory-lock and no-replay guards. Keep MCP SQL for reads only.
A single DO block can EXECUTE a migration body that itself contains nested dollar-quoted functions and DO blocks, provided the outer tags differ; NOTIFY inside it is delivered on commit.
