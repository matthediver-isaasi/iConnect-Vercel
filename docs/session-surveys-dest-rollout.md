# Session surveys: DEST installation evidence

## Status

Owner approved the DEST-only inspection, rolled-back rehearsal and conditional
installation on 6 December 2026. The database installation and owner-approved
read-only authenticated Preview checks are complete. Positive questionnaire
and independent native acceptance were not exercised.

- Target: shared Preview/Production Supabase project `lvmzliemqnieeoruhkik`.
- Only source migration: `supabase/migrations/202712260001_session_surveys.sql`.
- Source SHA-256:
  `3873020e50c6eddba225b62b7df1c48f26631473f9f101b6d8fd38d125717550`.
- Installed managed migration: `20261206171840`, name `session_surveys`.
- SOURCE was not queried or changed. No historical migration was replayed.
- No invitations, customer responses, assignments or check-ins were created.
  One separately approved temporary login was created for hosted read-only
  checks, removed in `finally`, and verified unusable afterward.

**Do not replay:** the original migration uses additive `CREATE FUNCTION` and
`ADD COLUMN`, not replacement operations. Its source filename version differs
from the managed installation version; this is not evidence of a missing install.

## Preflight and rehearsal

Read-only catalog inspection confirmed the three new columns and seven
functions were absent. Existing assignment/acceptance engines, session/ticket/
check-in tables, survey versions, answers, completions, retries and invitation
delivery dependencies were already installed. No prerequisite was reapplied.

The offline-only `scripts/session-surveys-release.mjs` generates one guarded
payload for the verified DEST migration API. It does not connect to any database.
Both modes require explicit approval and the pinned source hash. The payload:

1. Uses transaction-local lock/statement timeouts and an advisory no-concurrency
   guard, and rejects existing feature objects or installation history.
2. Verifies the existing acceptance-engine definitions before execution.
3. Locks assignment/submission writes and fingerprints their original rows.
4. Verifies the exact transmitted source hash, removes only its outer
   `BEGIN`/`COMMIT`, and executes that source inside the enclosing transaction.
5. Compares all seven installed function bodies to source, pinned search paths,
   security-definer flags, permissions, constraints, index and triggers.
6. Verifies existing rows are unchanged and original acceptance engines retained.
7. Executes readiness as `service_role`.

The rehearsal deliberately raised `SESSION_SURVEY_REHEARSAL_OK` after all
assertions passed, rolling back its entire transaction. An independent query
confirmed zero feature columns, functions or history entries remained, and
unchanged existing data. The apply mode then passed the same assertions and
committed once, requesting PostgREST schema reload.

The generated wrapper differs between rehearsal and installation only in the
final rollback marker versus schema-reload notification. The migration body is
identical. The API's `project_id` must be pinned to the exported DEST ref; the SQL
database name alone is not a project identity check.

## Preservation evidence

| Existing rows | Before | After | Original-column fingerprint before and after |
|---|---:|---:|---|
| Assignments | 12 | 12 | `9a4e028925544e82d33a436a6598e04a` |
| Form submissions | 4,212 | 4,212 | `8aa63f52bfe8a06b07c74be614c0b956` |

Fingerprints are ordered by row ID and computed from JSONB row values. Assignment
comparison excludes only the three additive columns. Existing assignments all
retain null session ID/title and `require_session_attendance=false`. There were
zero session assignments after installation.

A later snapshot after hosted verification still counted 12 assignments and
4,212 submissions, with zero session assignments. The assignment fingerprint
remained identical, but the submission fingerprint was
`b4446ac0bea994f608e558c7a0efb671`, different from the installation-time value.
No submissions were newly created or status-updated after installation according
to their recorded timestamps. Aggregate hashes alone cannot identify which other
values changed or attribute the change. The preservation proof above applies
to the locked installation transaction and its immediate post-commit check,
not an assertion that shared live data could not change later. The hosted
verifier writes only its temporary session; no submission writer was invoked.

Existing engine definition fingerprints and ACLs were unchanged:

- `create_survey_submission(jsonb,jsonb)`:
  `ae8e4314c70c76b58adfba976f855be0`.
- `accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)`:
  `b4475885d9abd5031144ac9c2bcb3856`.

## Installed security and readiness

All seven new functions match the source body and use
`search_path=pg_catalog, public` with `SECURITY DEFINER`.

- `session_survey_assign`, `create_session_survey_submission`,
  `accept_session_anonymous_survey_completion` and `session_survey_ready`:
  only the owner and `service_role` can execute.
- `session_survey_assignment_guard`, `session_survey_submission_guard` and
  `session_survey_authorize`: owner-only; not directly executable by
  `service_role`, `anon` or `authenticated`.
- No PUBLIC, `anon` or `authenticated` execute grants on any new function.
- Actual SQL role execution in a read-only transaction confirmed service
  readiness succeeds and `anon`/`authenticated` readiness calls are denied.
- Service-authenticated PostgREST readiness returned literal `true`, and a
  zero-row projection of the three new columns succeeded.
- The parent CHECK and restrictive session FK are validated. The active
  same-session uniqueness index is valid and unique. Both new triggers are
  enabled on the intended tables.

No live submission/assignment writer was called to test permissions.

## Preview coordination and authenticated checks

The provider reported a concurrent Preview build from the matching source
commit `91d33bc9e734c5448b74f812bf685c5679a7275e`, branch `mobapp`:

- Deployment: `dpl_AST47WddB77b1YGHxZVQCLL2AAS6`.
- URL: `https://vite-migrate-replit-6-m2sm8b92v-isaasi.vercel.app`.
- It reached `READY` and the connected provider confirmed `dev.iconn.app`
  resolved to this exact deployment before the test login was issued.
  No duplicate deployment or Production deployment was initiated.
- Current provider domain metadata routes `dev.iconn.app` to `mobapp`; older
  branch descriptions are not authoritative.

The owner identified a test delegate and explicitly approved creating/removing
one temporary login for read-only checks of **Annual Spring Meeting 2027**.
The verifier refused to run until fresh connected-provider evidence confirmed
the matching build and alias. Creation of survey assignments was excluded.
Existing applicable events have no survey assignments, so positive
session-questionnaire checks cannot be claimed from an empty agenda projection.

`scripts/verify-session-surveys-preview.mjs` requires explicit temporary-login
approval and fresh connected-provider metadata confirming the exact READY
deployment/revision at `dev.iconn.app`. The approved account is supplied at
runtime, never stored in this repository. It pins DEST before dynamically
importing session helpers, creates a five-minute bearer session without stamping
genuine-login evidence, performs GET requests only, and deletes/verifies removal
in `finally`. It checks guest denial, authenticated agenda capability/empty
survey arrays, missing-assignment denial, and denial after session removal.
Its output contains no bearer credentials, account details or questionnaire
data. It does not create assignments or submit responses.

Hosted result, 6 December 2026 at approximately 17:34 UTC:

| Check | Result |
|---|---|
| Guest agenda | HTTP 401 |
| Approved delegate's agenda | HTTP 200 |
| Exact session-survey capability | `sessionSurveysV1: true` |
| Allocated agenda entries | 37 |
| Session survey actions | 0, with explicit `surveys: []` on every entry |
| Agenda caching | Private/no-store |
| Authenticated request for an unassigned random survey token | HTTP 404, no questionnaire returned |
| Temporary login deletion | Confirmed no session row remained |
| Agenda with the removed login | HTTP 401 |

The 404 check establishes missing-assignment behavior, not successful
questionnaire authorization. There were no session assignments to view, and none
were created. No POST to the submission or invitation APIs was made. No existing
customer session was read or reused. Signed-in browser UI was not rendered; these
were authenticated API checks, not screenshots or native acceptance.

The connected provider API can read this deployment while the workspace's
separate legacy `VERCEL_API_TOKEN` returns HTTP 403. No credentials or settings
were changed. Use the connected-provider metadata, not that legacy token, for
the verifier's build/alias evidence.

Broader acceptance remains separate:

- A positive session questionnaire requires an approved assignment/test context.
  The completed checks intentionally covered empty/denied behavior only.
- Keep independent native implementation/release verification separate, as
  described in `mobile/SESSION-SURVEYS.md`.

## Isolated checks

- `node scripts/run-regression-suite.mjs session-surveys`: **259 passed**, no
  failures/skips. PostgreSQL fixtures ran in a disposable local cluster.
- `node --test scripts/session-surveys-release.test.mjs`: **2 passed**; covers
  approval/hash rejection, exact migration-body transmission, rollback/apply
  separation and preservation/no-replay guards.
- `node --test scripts/verify-session-surveys-preview.test.mjs`: **2 passed**;
  confirms approval/origin gates and missing/stale/unfinished/mismatched Preview
  evidence fail before issuing any login.

The isolated tests do not establish hosted/native acceptance; hosted read-only
API results are recorded separately above.
