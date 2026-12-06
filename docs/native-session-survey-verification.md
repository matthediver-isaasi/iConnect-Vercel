# Native session survey contract: verification and proposed rollout

Date: 2026-12-06.

## Source candidate

- Contract: `native-session-surveys/2.0.0`.
- Profile: `static-session-feedback/1.0.0`.
- Shared rules: `survey-rules/1.0.0`.
- New migration: `supabase/migrations/202712270001_native_survey_contract.sql`.
- SHA-256: `d38e357e9b7c5adedee0a77bdc97a2bede59c44bdc6305ef75a7aea16b0439d4`.
- **Not installed on DEST; separate owner approval required.**
- Existing session-survey migration is already installed. Do not replay it.

## Checks performed

| Check | Result |
|---|---|
| Named native contract suite | 85 passed, 0 failed/skipped |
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
invitation, email, push or payment. No SOURCE/DEST migration or customer write was
performed. No Expo, signing or native build change occurred.

Receipts retain private context/MAC for 30 UTC calendar days, then become
unlinkable key tombstones. Context scrubbing runs on expired access and through
the new daily 03:17 UTC cron after deployment. Physical idle cleanup depends on
a successful scheduled pass; failures return explicit errors.

## Proposed installation and acceptance

1. Obtain separate owner approval for this new migration.
2. Reconfirm the intended DEST identity, installed prerequisite definitions and
   candidate checksum; perform a rollback-only rehearsal before commit.
3. Verify RLS, direct column/table denial, pinned SECURITY DEFINER paths,
   service-only execution and readiness. Confirm customer data stayed unchanged.
4. Deploy matching backend/web and the scheduled scrub endpoint. Before that,
   `attemptsAvailable` remains false on the old backend/schema.
5. With explicit fixture/account approval, verify an actually assigned published
   questionnaire across two sessions on the intended hosted tenant. Verify
   read-only before end, timing/attendance, ordinary and anonymous submission,
   authenticated recovery and old-client compatibility.
6. The separate mobile project implements the complete recognised profile and
   verifies native rendering; no native build is initiated by this handoff.

No new Vercel deployment, current alias revision or hosted positive result is
claimed by this report. Earlier session-survey Preview evidence does not prove
this new contract is live.
