---
name: Print station hub protocol
description: Durable rules for Badge Print Station hubs, jobs and check-in printing.
---
- Realtime is a wake-up signal only (ids in print_hub_job_signal); the HTTPS claim/ack/status API is authoritative and hubs reconcile on connect and on a timer.
  **Why:** missed realtime messages must never lose a job. **How to apply:** never put render payloads or tenant data in realtime rows.
- Hub JWTs use the dedicated NOLOGIN `print_hub` DB role (not granted to authenticator) and need SUPABASE_JWT_SECRET; without it realtime-token returns 503 and hubs fall back to polling.
- The first badge for an attendee has one idempotency key shared by automatic and manual printing; retries/reprints are always new linked jobs, hub status only moves forward.
- Check-in printing never fails or rolls back a mark: print outcome is reported separately in `print`.
- Preview-first clients must require an explicit backend capability before deferring automatic printing; refresh never implies print approval.
  **Why:** Older check-in servers ignore unknown deferral fields and can auto-print, while a changed preview needs renewed operator consent.
  **How to apply:** Gate the preview flow on literal support, bind submission to the displayed snapshot, and retain explicit retry/reprint actions.
- Demo stations are preview-only, never fake online hardware or successful print receipts, and their mode must not be convertible to a real station.
  **Why:** Client demonstrations must not leave queued jobs that could unexpectedly print when hardware is attached later.
  **How to apply:** Keep the no-hardware/no-job boundary enforced in the database as well as the UI; demo mode does not authorize sandboxing or altering real attendance.
- Migration installation requires owner approval (scripts/apply-print-stations-migration.mjs with reviewed sha).
- Hosted Supabase refuses `GRANT <role> TO supabase_realtime_admin` (reserved role), so both print_hub and print_staff grants are skipped on DEST — but no grant is needed: hosted Realtime connects as superuser `supabase_admin` and can switch to any custom JWT role for postgres_changes RLS.
  **Why:** verified on DEST 2026-11-30 (pg_stat_activity + a live `print_hub` join returned "Subscribed to PostgreSQL"); the earlier "wake-ups unavailable" notice was a wrong inference. **How to apply:** keep insufficient_privilege handlers on such grants; when realtime is silent on live, first check SUPABASE_JWT_SECRET exists in the Vercel environment (owner-approved addition to Production/Preview on 2026-11-30) before redesigning roles.
