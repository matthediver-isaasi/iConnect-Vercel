---
name: Print station hub protocol
description: Durable rules for Badge Print Station hubs, jobs and check-in printing.
---
- Realtime is a wake-up signal only (ids in print_hub_job_signal); the HTTPS claim/ack/status API is authoritative and hubs reconcile on connect and on a timer.
  **Why:** missed realtime messages must never lose a job. **How to apply:** never put render payloads or tenant data in realtime rows.
- Hub JWTs use the dedicated NOLOGIN `print_hub` DB role (not granted to authenticator) and need SUPABASE_JWT_SECRET; without it realtime-token returns 503 and hubs fall back to polling.
- The first badge for an attendee has one idempotency key shared by automatic and manual printing; retries/reprints are always new linked jobs, hub status only moves forward.
- Check-in printing never fails or rolls back a mark: print outcome is reported separately in `print`.
- Migration installation requires owner approval (scripts/apply-print-stations-migration.mjs with reviewed sha).
- Hosted Supabase refuses `GRANT <role> TO supabase_realtime_admin` (reserved role, superuser only) even via managed migrations; custom-role realtime RLS cannot be enabled by us. Both print_hub and print_staff grants are skipped on DEST.
  **Why:** the reviewed Print Stations install failed on that grant on 2026-11-30; owner approved skipping it with a notice. **How to apply:** wrap such grants in an insufficient_privilege handler; any new realtime custom-role design needs another path or Supabase support.
- On DEST, Realtime connects as superuser `supabase_admin` (not supabase_realtime_admin), so the skipped grant may not actually block wake-ups; verify end-to-end before redesigning.
