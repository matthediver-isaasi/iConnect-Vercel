# Event Funnels: automatic production release adoption

## Status

**Installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-01** with
explicit owner approval, as managed migration `20261201155554`
(`event_funnel_release_adoption`), after a rolled-back rehearsal on DEST that
reached `RELEASE_ADOPTION_REHEARSAL_PASSED_ROLLED_BACK` with the original
function body unchanged afterwards. The install was guarded by an advisory
lock and an exact-md5 drift check of the previous function, and verified the
new body and service-only grants in the same statement. New function md5:
`912fc7339e50196ddb35d62608a4f940`. Both production workers reported
`a750e04…` at 15:56Z after install; readiness healthy, purchasing on. SOURCE
untouched. **Do not replay** (the drift guard refuses it anyway). The first
real automatic adoption happens on the next production deploy.

Source: `supabase/migrations/202712060001_event_funnel_release_adoption.sql`

SHA-256: `9bcac7498ed66172a51bc8ef338ef0a4ea2ef2424598d713b665064adcd3db7a`

Offline release manifest name: `release-adoption`.

## Why

Funnel workers previously reported health only for the manually recorded
`event_funnel_rollout.verified_release`. Every production deploy therefore
paused funnel checkout and publishing about five minutes after release until
an operator re-verified the new commit.

## Behaviour

`event_funnel_worker_admission` now adopts the reporting release when:

- the caller already passed the application fence: valid `CRON_SECRET` and
  `VERCEL_ENV=production` with a commit SHA (unchanged application code);
- runtime version is 1 and the rollout has reader/worker version 1;
- a verified release already exists and workers are enabled (activation is
  never granted automatically);
- the funnel schema is fully installed (`schemaReady`);
- the release was not replaced in the last ten minutes, so a run finishing on
  the outgoing deployment cannot flip production back. An intentional rollback
  is adopted after that window.

Each adoption appends `{at, from, to, evidence, approvedBy}` to
`verification_evidence.releaseUpdates` (latest 50 kept). The purchasing and
worker switches are never changed. Pausing remains manual: set
`purchasing_enabled=false` (adoption continues for recovery) or
`workers_enabled=false` (stops adoption too).

No application deploy is required: it takes effect once installed.

## Verification

```sh
node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/202712060001_event_funnel_release_adoption.test.mjs
```

The DEST function body before installation matched the original activation
release (md5 `f8afba7b36fcb004027313ff1d27958d`, EXECUTE for `postgres` and
`service_role` only).

Backout: re-create the original function from
`202702040001_event_funnel_controlled_activation.sql` (function block only).
