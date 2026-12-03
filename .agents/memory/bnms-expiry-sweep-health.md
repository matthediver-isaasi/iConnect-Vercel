---
name: BNMS annual expiry sweep health
description: Why BNMS post-grace role changes never happened, how missing-policy rows and stalled reminder days are now held, and how to audit read-only.
---
From 2026-10-14 the BNMS annual expiry sweep failed every run with "Expiry policy missing". This was caused by 14 imported member rows that have no config, snapshot or assigned policy. As a result, no expiry journal rows were written up to 2026-12-03. Member- and organisation-scope rows without a policy are now held for review (code `expiry_policy_missing`) and the cursor moves on. Review revalidation runs before normal traversal, so any revalidation fan-out must resume across bounded invocations without touching the traversal cursor; otherwise one large repaired organisation starves the tenant's whole sweep.

The BNMS billing day was stuck on 2026-09-18 at the reminders stage. The cause was a payment-link history with a null `config_id`: supabase-js sends a null `.eq` as the text "null", which uuid columns reject. AESP was stuck the same way from 2026-12-01.

**Why:** A tenant-level error stops the cursor completely. A catch-up after an unstuck day would otherwise burst many due reminders at once. Policy: a before-renewal ("expires in N days") reminder must never send after its rolling renewal date, even inside grace; overdue reminders may.

**How to apply:**
- Never default a held row. It clears only after an explicit policy passes revalidation.
- A billing day more than 2 days stale persists `reminderHolds[tenant].holdBefore` in the cron state. Reminders due before that date are reported as `stale_reminder_held` and are never cleared automatically. Releasing them needs owner approval.
- Before blaming the policy for missing CPD Guest moves, check scheduled_task_log and membership_renewal_cron_state.
- The MCP SQL helper can write unless each query is prefixed with `set transaction read only;`.

## Post-grace CPD Guest overrides (owner decision 2026-12-03)
The owner wants lapsed BNMS members on CPD Guest even where the immutable purchase snapshot or expiry-only assignment says `renewal_change_role=false`. Assignments are insert-only and unique per history, so they cannot be re-issued with the CPD Guest variant; an owner-approved, dated override row per history changes only the role decision at journal time (login outcome still follows the source policy) and is recorded in the journal details.

**Why:** snapshots and assignments are purchase/consent evidence and must never be edited; a separate dated row keeps the differing outcome explainable.

**How to apply:**
- Never edit snapshots or assignments to change an outcome; add a dated override instead. Live overrides cover only the owner-approved list.
- Overrides apply only from `effective_from`; before then the history is skipped so a login-only journal cannot be written first and lock the outcome.
- Any new approved expiry-only policy variant must also be accepted by the database form-renewal validator, or renewal reservations reject those members.
