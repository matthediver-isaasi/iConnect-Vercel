# Competition retention fields

The owner removed the text-only **Permitted disposal authority** and
**Legal-hold policy** inputs. The retention period remains configurable, and a
positive period is still required before opening applications.

## Behaviour

- The editor no longer renders or requires either policy-text field.
- Ordinary saves retain previously stored policy text and other policy keys.
- New configurations send only the selected retention days, without invented
  disposal or legal-hold statements.
- Expiry and archiving do not trigger evidence deletion.

## Database rollout

`supabase/migrations/202712290001_awards_retention_period_only.sql` is prepared
and tested but **has not been installed on DEST by this change**.
It requires separately authorised installation alongside the editor rollout;
otherwise the old database check can still prevent opening a competition.

The migration inspects the installed `awards_configure` function, verifies the
reviewed validation block, and removes only the two text checks. It preserves
the positive retention-days check, lifecycle, authority, concurrency and audit
behaviour. It does not replace the function with an older source definition,
change grants, update competition records or delete stored policy text.
It fails closed on an unexpected prerequisite and is a no-op if already applied.
Never replay the historical awards migration chain to install this change.

## Verification

- The disposable PostgreSQL awards-foundation journey passed, including
  period-only opening, invalid-days denial, legacy-policy preservation,
  metadata/grant preservation and migration replay.
- Four browser checks passed, covering desktop/mobile removal, saving without
  hidden policy placeholders, invalid days, existing policy preservation,
  read-only access and stale-version recovery.
- These are isolated checks, not a claim of live DEST installation or
  authenticated hosted acceptance.
