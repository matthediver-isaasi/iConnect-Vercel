# Manual meetings and organisation communications: DEST installation

## Installed scope

The owner explicitly approved both migrations. They were installed atomically
on 2026-12-07 on external Supabase DEST, project `lvmzliemqnieeoruhkik`,
which is shared by Preview and Production.

Managed migration: **20261207184928**
(`member_meetings_and_organisation_communications`).

**Do not replay either source migration or a historical migration chain.**
The single managed entry represents both files:

| Source | SHA-256 |
| --- | --- |
| `supabase/migrations/202712280001_member_meetings.sql` | `addb7b8d9ba3acde1f7dc839ae07d2a20f842c971b79159965fc5a2fe5944d92` |
| `supabase/migrations/20261207120000_organisation_communications_read.sql` | `05fc3014e54b4c26fc7815b2e89da07e003ef2b63a376e7bfbe75e3a000239cf` |

SHA-256 of the exact guarded SQL supplied to the managed migration callback:
`fa3cff26cd912ca5b03275cfc9ee34d37964a4af52dbe7220db7c9886d2df223`.

The source SQL was embedded unchanged except for removing its transaction
boundary statements so both additions could share a single transaction.
The wrapper added absence/replay guards, an advisory lock, a five-second lock
timeout, a ninety-second statement timeout, rollback rehearsal and assertions.

## Verification

- Confirmed existing tenant/member/organisation, Projects and EMS prerequisites
  and service-role source SELECT access before installation.
- Ran both isolated PostgreSQL suites: **19 checks passed**.
- Rehearsed both complete additions in an exception subtransaction, verified
  their objects and reads, then rolled that subtransaction back. Confirmed
  the new objects were absent again and existing metadata was restored.
- Installed both additions and ran the same assertions before commit.
- Confirmed the three meeting tables are empty and RLS-enabled. Browser roles
  cannot read them; the service role has SELECT but no direct write grants.
- Confirmed three enabled immutability triggers and validated constraints.
- Confirmed both meeting indexes and all three reporting indexes are valid
  and ready.
- Confirmed all five function bodies match the reviewed sources. The three
  meeting RPCs are SECURITY DEFINER; the EMS read RPC is SECURITY INVOKER.
  Search paths are pinned. The trigger function is not directly executable
  by application roles.
- Confirmed only service_role can execute the four application RPCs among
  application roles. Actual anon/authenticated calls to both read RPCs were
  denied inside rollback-protected checks.
- Successful actual service-role reads returned empty meeting history and
  zero communications for reserved nonexistent scopes, without creating
  customer fixtures or exposing personal information.
- Existing public function metadata/definitions and source-table owners,
  grants and RLS settings retained matching in-transaction fingerprints.
- Independently re-read the committed migration entry, empty tables, function
  fingerprints, grants and index readiness after successful installation.

## Remaining boundary

No customer meeting, project task, email, provider request, tracking backfill or
consent change was created. SOURCE was not changed. No application deployment
was performed. This establishes database readiness, not successful signed-in
API/UI acceptance for a live tenant; deploy the matching merged application
and verify those paths separately.
