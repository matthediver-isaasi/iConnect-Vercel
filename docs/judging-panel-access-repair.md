# Judging panel access repair

## Status: approved and installed on DEST

The owner explicitly approved the exact dashboard-only live schema repair.
It was rollback-rehearsed, independently checked for restoration, then
installed on verified DEST on 2026-12-05 as managed migration
`20261205121129` (`assessment_panel_dashboard_alias`).
No customer data changes, invitations, provider actions or deployment ran.
The signed-in tenant page has **not** been verified. **Do not replay.**

### Post-install evidence

- The installed body MD5 is `615891b28d42ebde2090a83b7ff13a3b`, matching the
  locally computed exact reviewed replacement.
- The same DEST service-role REST request that previously failed now returns
  `error: null` and
  `{panels:[],total:0,applications:[],applicationTotal:0,page:1,pageSize:25}`.
- Function OID, owner, ACL, SECURITY DEFINER, search path and argument/default
  semantics are unchanged. All nine inspected dependency function body hashes
  and ACLs match the pre-install snapshot.
- Assignment and independent revision counts/hashes match before and after
  installation (both tables had zero rows at capture). Retention of actual
  saved drafts/submissions is covered by populated isolated fixtures, not by
  claiming that this empty live installation contained saved assessments.
- The known direct SQL `28P01` persisted in preflight. Approved rehearsal and
  installation used existing managed schema access, with the exact approved
  payload, baseline/security guards and transaction-scoped timeouts. The
  rehearsal ended with `PANEL_REHEARSAL_OK_ROLLED_BACK`; a separate read-only
  check confirmed full restoration before installation.

## Current evidence (2026-12-05)

- Managed project inspection identified DEST `lvmzliemqnieeoruhkik` as
  `iconn-multi-tenant`, `ACTIVE_HEALTHY`, PostgreSQL 17.
- A service-role REST call through `DEST_SUPABASE_URL` and its existing matching
  credential invoked `assessment_panel_dashboard` with reserved, nonexistent
  tenant/member UUIDs, no external session, no round, page 1. It returned
  SQLSTATE **42702**, `column reference "j.round_id" is ambiguous`, with the
  detail that the reference could denote a PL/pgSQL variable or a table column.
  No application/evidence records were requested or returned.
- The installed function declares local composite variable
  `j public.assessment_appointment` and also aliases the appointment query as
  `j`. PostgreSQL cannot resolve `j.round_id` in the first catalog query.
  This query is planned even for a caller with no appointment; it cannot
  return the legitimate empty catalog until repaired.
- This establishes a current DEST RPC execution defect, **not** a reproduction
  of the reporter's authenticated browser request. No authorised customer
  session or exact tenant page was available. Tenant/session resolution and
  deployed handler behavior for that specific request remain unverified.
- Workspace runtime URL equality check was false against DEST. Nothing was
  repointed. The restarted local `/judging` preview displayed `Tenant not
  found`; this is separate from the demonstrated DEST database error.
- Direct pinned SQL preflight returned `28P01`. Managed read-only metadata
  inspection and the DEST service REST request succeeded. No password,
  connection setting or database target was changed.

Migration-ledger absence was not used to infer schema absence. The dashboard,
its authority/policy columns, conflict/assignment/application dependencies,
round-candidate helper and later evidence readers are installed. Relevant
columns were inspected in `information_schema.columns`; panel conflict,
assignment, revision and round-entry tables have RLS enabled.

Installed bodies matched current source, including the later HTTP-conflict
amendment to the panel conflict command:

| Function | Installed body MD5 |
| --- | --- |
| assessment_panel_dashboard | e07c6dc5896ea24af361369592090adf |
| assessment_panel_authority | e9c292ca6311ed29f7fe2f668511a63f |
| assessment_session_authority | f71036b85f05760f4975e4307e0a5e35 |
| assessment_round_candidate | 1b2322ffc290839053bc36c7dd460800 |
| assessment_panel_evidence | 347a00b7bbce5db25976f1e895c7671b |
| assessment_panel_conflict_command | 116d1fb50fb3029c729a5b0390da2ff8 |
| assessment_panel_moderate | cc0ce64fc308e3e0642f58748b60858b |
| assessment_submitted_history | aee42beb7f700a4ffe15e010e51adee6 |
| assessment_panel_review | b7f759d33e1b9ea8d52bc0a0413f4f98 |
| assessment_panel_attachment | f2f54953d746fd1c4e7897e81824da63 |

Inspected external RPCs are SECURITY DEFINER with pinned
`search_path=pg_catalog, public`, owner `postgres`, and owner/service-role
execution only. Panel authority and round-candidate helpers are internal
(owner-only execution); the candidate helper is invoker, not definer.

## Exact approved schema change

`supabase/migrations/202712200001_assessment_panel_dashboard_alias.sql`

SHA-256:
`a4e5993e31d09f313f69ccec4e0e589565485f31ac34a8f815ab5be2ba05a42b`

The migration renames only the dashboard's local variable to
`panel_appointment` and updates its four references. It leaves the SQL alias
`j` unchanged. There is no table DML, historical chain rollout, access grant,
appointment, scoring, moderation, conflict or independent assessment change.

It takes a transaction-scoped advisory lock and refuses missing functions,
body drift, a second application, or an unexpected security contract.
`CREATE OR REPLACE` preserves the function OID and metadata. The migration
checks all catalog metadata except the changed body and default-expression
parse locations; rendered argument/default semantics are checked separately.
PostgREST schema reload is notified only on commit.

## Operator workflow

Never run the historical `verify-awards-destination.mjs --rehearse` against
this populated installation, or apply the awards chain to resolve this defect.

The new runner is offline by default:

```sh
node scripts/repair-judging-panel-dashboard.mjs
```

Use the reviewed hash above as `HASH`. The runner independently pins DEST and
uses verified TLS with the provider CA:

```sh
node scripts/repair-judging-panel-dashboard.mjs --preflight --review-sha256="$HASH"
node scripts/repair-judging-panel-dashboard.mjs --rehearse --review-sha256="$HASH"
# Only after explicit owner approval of this exact live schema change:
node scripts/repair-judging-panel-dashboard.mjs --apply --review-sha256="$HASH" --approve-live-schema
node scripts/repair-judging-panel-dashboard.mjs --verify --review-sha256="$HASH"
```

The rehearsal replaces and verifies the function inside one transaction, rolls
back and independently confirms restoration. Apply verifies before commit.
None of these commands invokes a customer panel, assessment writer or provider.
Where the known pooler authentication problem persists, use established managed
schema access only after the same explicit approval; keep the exact source hash,
baseline/security checks and one transactional payload. Rehearse with a final
exception to roll back, verify baseline restoration through read-only metadata,
then install once and verify the expected body/security. Do not weaken TLS,
change credentials or substitute SOURCE. Do not retry an uncertain commit
without read-only inspection.

After installation, repeat the reserved-owner read-only REST request: expect
`{panels:[],total:0,applications:[],applicationTotal:0,page:1,pageSize:25}`.
The matching application diagnostics need the normal reviewed code rollout;
this task fork must not deploy itself.

## Error behavior

`api/judging/panel.js` retains private/no-store responses and existing
appointment/policy/conflict authorization. Catalog responses now receive server
contract validation too. A backend or malformed-catalog failure remains a 503,
never an empty successful response. Existing client stale-data suppression is
unchanged.

Each panel request receives a server-generated `X-Judging-Request-Id`.
Unexpected server failures log only that ID, the fixed operation name, HTTP
status and an allowlisted database code. No provider message/details/hint,
request body/query/cookie, tenant/member/appointment IDs, email or evidence is
logged. Operation names distinguish database configuration, tenant lookup,
member lookup, external-session lookup, individual RPCs and catalog validation.
Client error text remains generic for backend failures.

## Verification

- Isolated database fixture first reproduced the exact `42702`, then exercised
  read-only preflight, rollback rehearsal, apply, verify and no-replay refusal.
- Repaired SQL covers authorised chair catalogs and applications, empty
  catalogs, ordinary judges, unrelated members, other tenants, expired
  appointments, rotated/revoked external sessions, evidence conflicts and
  unchanged independent assessment row snapshots. All existing awards
  foundation/command assertions and real isolated PostgREST handler reads pass.
- Focused final SQL/API run: 11 tests passed.
- Full awards command's native/API/SQL section: 86 tests passed.
- Its browser section initially passed 68/71; the three failures were a new
  fixture bundling configuration issue (CSS output path). That was fixed and
  all three tests subsequently passed in the affected browser file. The other
  browser suites were not changed. Includes the existing native browser
  scoring/moderation/publication/certificate fixture journey.
- New real-browser fixture verifies a failed panel reload removes its loaded
  catalog while independent local worksheet inputs remain unchanged. The
  existing desktop/phone draft-save and submit tests also pass.
- New migration conflict-code guard: 3 tests passed. Handler and runner syntax
  checks and focused handler bundling pass.
- `npm run build` exited 139 (segmentation fault) while Vite was transforming.
  A second Vite build with an 8 GiB Node heap also exited 139 at transformation.
  No source error was emitted; full production build is **not verified**.
- App workflow restarted and serves port 5000. Local screenshot reached the
  existing tenant-not-found state, not signed-in judging.

**Remaining:** normal application merge/rollout for diagnostics, a successful
production build, and signed-in verification on the intended tenant. The
dashboard database defect is repaired; those remaining environment checks are
not implied by the successful REST request or isolated fixtures.
