# Event Funnels: automatic production release adoption

## Status

Written and tested on disposable PostgreSQL. **Not yet installed on DEST**; it
needs explicit owner approval. The owner approved the policy on 2026-12-01.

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
