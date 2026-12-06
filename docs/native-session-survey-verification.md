# Native session survey contract: verification and DEST installation

Date: 2026-12-06.

## Follow-up: persisted-default compatibility

The reported authenticated mobile request at `2026-12-06T20:41:31.625Z`
returned HTTP 200, object-valued top-level native contract, a form and
`session_feedback.canView:true`, with no authentication requested. The screenshot
does not show the compatibility/version/readiness fields.

The dev alias was independently verified READY at `a57e97ac7`. Read-only DEST
inspection of the named BNMS test survey found a published snapshot, two
questions (score and textarea) and native attempt readiness true. Running the
deployed-source assessor over the actual internal form and published snapshot
returned false with 14 unsupported code/path pairs. These included explicitly
empty modern processing configurations, dormant contract settings, no-source
prefill, stock scoring defaults on textarea and column index zero. No customer
form, assignment, published version, response or session was modified.

The source correction narrowly recognises those known dormant values; configured
dependencies and unknown populated settings still fail closed. A mutable
submission counter is omitted from the snapshot guard while processing settings
remain guarded. The existing installed SQL checks the transmitted guard keys, so
no migration change or replay is needed. Synthetic persisted-default fixtures
exercise both the portable assessor and authenticated assignment handler.

These findings are not a successful hosted authenticated request against the new
compatibility correction; it still needs deployment. Native clients using a
copied shared assessor must refresh that implementation, not bypass the gates.

Final validation: the corrected assessor run read-only against that same current
DEST survey and published snapshot returned `compatible:true`, `unsupported:[]`.
The native suite passed 102 checks and session-survey suite passed 266, including
authenticated assignment handling, atomic PostgreSQL acceptance/recovery, active
dependency denials and mutable-counter snapshot stability. No live response was
submitted. The synthetic fixture preserves dormant smiley-style scoring settings
on the textarea, as the builder can retain these after a field-type change.

## Follow-up: member identity reconciliation

### Authoritative linkage audit

A subsequent read-only audit of the previously identified BNMS delegate account
on verified DEST confirmed one unified identity, one active same-tenant
membership, one explicit membership-to-member link and one matching direct
member identity link. The linked record's login flags permitted access and it
had a role. No email-only member match was used: email was only a locator for
the previously identified unified identity; authority came from stored links.
No identity/member IDs, emails, bearer/session values or assignment tokens are
retained in this report.

The actual `messagingLinkedMember` helper resolved that member against current
DEST data with its real portal/organisation/lifecycle checks. The subsequent
member-mode Conference role check also passed. The audit's supplied identity
metadata was injected; it did not replay a bearer, issue a login or prove a
successful hosted authenticated assignment request. Its HTTP client allowed
only GET/HEAD requests to the pinned destination origin; no live data changed.

At that audit, `dev.iconn.app` still resolved to READY revision `ae94bae40`,
before the reconciliation source revision `b40ac53fa`. The source correction
uses the verified linked member consistently for assignment loading, native
submission, initial receipt lookup and recovery. Unlinked tenant-user survey
completion remains unsupported and requires an explicitly coordinated identity
and contract decision, not merely exposure of a native manifest.

The v2 Preview rollout was independently verified as READY at `dev.iconn.app`,
deployment `dpl_DA1KqjYyBqNDhut8e3PtXKxASgvu`, revision
`ae94bae401a5bbef724bba27706e10bb4c15d864`. The recovery route returned 405 on
GET and 401 for an unauthenticated tenant-scoped POST. Those checks did not
verify a successful authenticated hosted questionnaire.

Reported assignment requests at 2026-12-06 19:55:19.695 UTC and 20:00:31.780 UTC
returned `require_authentication` despite `session_feedback.canView:true`.
The log investigation could not correlate those individual requests: no
request-ID strings were supplied, historical Vercel log access has the recorded
403 restriction, and filtered Better Stack source discovery did not locate this
Preview source. The incident cause is therefore **not independently established**.
`canView` is an active-assignment state following attendee allocation checks,
not proof of a member principal. The source supported both missing member
provenance and a swallowed lookup failure followed by an independent later
identity read.

The source correction resolves member identity once for questionnaire/native
authorisation, permits only the existing explicitly linked and gated
staff/member identity path, and propagates lookup failures as retryable 503.
It reuses that identity in form policy and allocation checks and binds native
acceptance/recovery to the same member. Staff-only access is not sufficient.
Safe diagnostics record stage, outcome and a provenance boolean (plus a
validated incoming Vercel request ID when available), never bearer, assignment,
email or member identifiers.

The corrected source is not deployed by these tests. Positive local assignment
GET handler checks use synthetic authenticated member and linked team/member
fixtures. They must not be reported as verification of the real mobile login
against the corrected hosted revision. No migration, real login issuance,
customer survey response or deployment is performed.

Final correction checks:

| Check | Result |
|---|---|
| Native contract/acceptance suite, including authenticated assignment GET tests | 98 passed |
| Existing session-survey suite | 265 passed |
| Actual session-helper continuity plus invitation-enrichment checks | 11 passed |
| Syntax and diff whitespace checks | Passed |
| Application restart | Clean; serving on port 5000 |
| Local screenshot | Existing default-tenant `Tenant not found` state; signed-in UI not verified |

An additional legacy `formAccessPolicyWiring.test.mjs` source-text assertion run
has seven failures. Running those assertions against committed HEAD source,
without this correction, reproduced the same seven failures; they are separate
from the passing behavioural survey suites. The existing session-helper
10 ms deadline assertion was also timing-sensitive under parallel full-suite
load; it passed separately and was not added to the native suite. No isolation
guard was relaxed to obtain the results above.

## Source candidate

- Contract: `native-session-surveys/2.0.0`.
- Profile: `static-session-feedback/1.0.0`.
- Shared rules: `survey-rules/1.0.0`.
- New migration: `supabase/migrations/202712270001_native_survey_contract.sql`.
- SHA-256: `d38e357e9b7c5adedee0a77bdc97a2bede59c44bdc6305ef75a7aea16b0439d4`.
- Owner approved and installed on shared DEST `lvmzliemqnieeoruhkik`
  (`iconn-multi-tenant`), managed `20261206184025` (`native_survey_contract`).
- **Do not replay.**
- Existing session-survey migration is already installed. Do not replay it.

## Checks performed

| Check | Result |
|---|---|
| Named native contract and rollout suite | 88 passed, 0 failed/skipped |
| Existing session-survey regression suite | 259 passed, 0 failed/skipped |
| API syntax, FormView JSX parse, whitespace/diff checks | Passed |
| Application workflow | Restarted; serving on port 5000 |
| Browser screenshot | Existing default-tenant lookup returns Tenant not found |
| Signed-in web/native UI | Not verified |
| Hosted assigned questionnaire/submission | Not verified |

The positive fixture uses a disposable, Unix-socket-only PostgreSQL cluster.
The actual source publisher creates immutable questionnaire versions, the actual
session assignment function assigns one form to two sessions, authenticated
assignment handlers return the questionnaire/assessment, and the new orchestration
calls actual service-only acceptance functions.

Positive checks include separate responses/scored rows for both sessions,
anonymous identity-free persistence/recovery, per-session anonymous duplicate
prevention, ordinary duplicate evidence, changed/cross-context key rejection,
snapshot changes after HTTP preflight, accepted retries after publication and
booking cancellation, a cancellation racing acceptance, receipt expiry/scrubbing,
denied direct receipt reads and an in-flight transaction/recovery lock check.
The lock-only subtest inserts an isolated synthetic receipt to exercise waiting;
it is not counted as another real questionnaire acceptance.

Only HTTP authentication is injected with a synthetic member in this isolated
fixture. That does not establish a working real account, mobile renderer or
hosted session. No provider credentials or actual QR payloads are in fixtures.

## New migration scope

One private RLS table and expiry index, with four service-only RPCs:

- `native_survey_ready()`
- `native_survey_receipt(jsonb)`
- `native_survey_attempt(jsonb,jsonb,jsonb,jsonb,uuid,text)`
- `native_survey_expire()`

No historical table/response rewrite, customer backfill, assignment creation,
invitation, email, push or payment. Only this newly approved migration was
installed on DEST. SOURCE was untouched, and no customer response/assignment
write, Expo, signing or native build change occurred.

Receipts retain private context/MAC for 30 UTC calendar days, then become
unlinkable key tombstones. Context scrubbing runs on expired access and through
the new daily 03:17 UTC cron after deployment. Physical idle cleanup depends on
a successful scheduled pass; failures return explicit errors.

## Hosted database verification

The offline-only builder `scripts/native-survey-contract-release.mjs` pins the
DEST reference, reviewed source SHA-256 and eight prerequisite definition hashes.
It rejects an existing new object/history entry instead of replaying anything.
It verifies the exact transmitted source hash, four new function bodies/security,
all application-role table/column denials and existing-row/function preservation.
Its three safety tests are included in the named native suite.

The rehearsal reached `NATIVE_SURVEY_REHEARSAL_OK` and intentionally raised to
roll back all DDL. An independent query confirmed no new table, function or
migration-history entry remained before installation.

The commit passed the same guards. Inside short, non-waiting shared table locks,
all original row fingerprints/counts matched before and after for six tables:

| Table | Preserved rows |
|---|---:|
| `form` | 155 |
| `event_survey_assignment` | 15 |
| `form_submission` | 4,212 |
| `survey_version` | 20 |
| `survey_answer` | 1,742 |
| `survey_completion` | 33 |

Eight existing acceptance, authorization, readiness, publication and immutability
function definitions/owners/grants/settings retained identical fingerprints.
The old session-survey history entry remained `20261206171840`.

Post-install inspection confirmed an empty private RLS receipt table, no RLS
policies, both valid indexes, no direct table/column access for `anon`,
`authenticated` or `service_role`, and four service-only SECURITY DEFINER
functions with pinned `pg_catalog, public` paths and no PUBLIC execution:

| Function | Body MD5 |
|---|---|
| `native_survey_attempt` | `1911ae556f1914203926e734871f08f6` |
| `native_survey_expire` | `496437ccee5b7b4a3d21a6d803a3e607` |
| `native_survey_ready` | `f7754db18b4915afa6efd55215665840` |
| `native_survey_receipt` | `3de1f62a950270f41313e69606f853ba` |

Actual SQL execution under `service_role` returned both native/session readiness
literal `true`. An unknown-key read returned `unresolved / ATTEMPT_UNKNOWN` and
created no receipt. Real role-switch probes confirmed browser execution denial
and direct receipt-table read denial for all three application roles.
These are SQL database probes, not HTTP or native acceptance.

## Installation and remaining acceptance

1. Completed: obtained separate owner approval for this new migration.
2. Completed: verified DEST identity, prerequisites and checksum, rehearsed with
   rollback, then installed the guarded candidate.
3. Completed: verified RLS, direct access denials, pinned paths, service-only
   execution/readiness and existing-data preservation.
4. Deploy matching backend/web and the scheduled scrub endpoint. Before that,
   clients must not assume `attemptsAvailable` until the matching API returns it.
5. With explicit fixture/account approval, verify an actually assigned published
   questionnaire across two sessions on the intended hosted tenant. Verify
   read-only before end, timing/attendance, ordinary and anonymous submission,
   authenticated recovery and old-client compatibility.
6. The separate mobile project implements the complete recognised profile and
   verifies native rendering; no native build is initiated by this handoff.

No new Vercel deployment, current alias revision or hosted positive result is
claimed by this report. Earlier session-survey Preview evidence does not prove
this new contract is live.
