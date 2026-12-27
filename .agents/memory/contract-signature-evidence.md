---
name: Contract signature evidence and notification policy
description: Why contract status/signer flags cannot prove "unsigned", and the owner's backlog decision for reminders and timeout notices.
---
`contract_instance.status` and `signers[].signed` are not proof a contract is unsigned: many fully signed contracts still read `out_for_signing` (the signing endpoint writes a column the table lacks, so the update fails). Also count linked `form_submission` rows.

**Why:** trusting status alone would have told hundreds of applicants their referee never replied after they had.

**How to apply:** any chaser, report or bulk action on unsigned contracts must check submissions too. `contract_instance` has no FK to `form` (no PostgREST embed), and `contract_reminder_log` is keyed by `form_id`, not contract instance.

Owner decision (Dec 2026): reminders catch up on contracts still in their signing window; no timeout notice for anything that expired before the timeout job first ran; one timeout notice per referee round.
