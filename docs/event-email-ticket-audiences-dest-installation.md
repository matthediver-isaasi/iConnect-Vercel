# Event email ticket audiences: DEST installation

Installed with explicit owner approval on 2026-12-07.

- Target: external Supabase DEST `lvmzliemqnieeoruhkik` (`iconn-multi-tenant`), shared by Preview and Production.
- Source: `supabase/migrations/202712170001_event_email_ticket_audiences.sql`.
- Source SHA-256: `9be8d575b1973555c90afc8e04032614dba39b01366f71f7899674f1893771f5`.
- Managed migration: `20261207081713`, `event_email_ticket_audiences`.
- **Do not replay.** The column and helper functions already exist.

## Safety and verification

Read-only discovery confirmed the column, both new helpers and migration record were absent. Existing confirmation/integration functions were present. Their pre-install definition MD5s were respectively `2a91ec4bf38518f1a03d7fa6451f324b` and `99220cfcbae1b076dcd248e157094c22`.

A full rollback-only rehearsal passed before installation. The committed payload applied the source SQL with an advisory lock, five-second lock timeout, 45-second statement timeout, no-replay check and exact prerequisite-definition guards. In-transaction fingerprints checked 359 existing email/confirmation records, excluding only the newly added column, and preserved both existing functions' ownership, ACLs, security mode and settings. No customer records were edited or queued work executed.

Post-install checks confirmed:

- `event_email.ticket_audience` is JSONB with the all-tickets default.
- Both existing funnel functions include the ticket-audience matcher.
- The matcher is executable by `service_role`, not `anon` or `authenticated`.
- The internal suppression helper is not directly executable by `service_role`.
- Managed migration history contains the installation.
- PostgREST was notified to reload its schema; a real service-role REST projection of `ticket_audience` with zero returned rows succeeded with HTTP 200.

## Test scope and limitations

The four focused audience, PostgreSQL and save-route files passed all 16 tests using the isolated runner.

The broader `npm run test:event-email-ticket-audiences` run passed 137 of 140 tests. Three existing check-in cases in `api/_lib/complexTicketDays.regression.test.mjs` attempted network access through booking-QR readiness and were blocked by isolation. No isolation restriction was bypassed. This broader suite is not reported as passing.

No emails, confirmations, reminders, provider requests, application deployment, SOURCE changes or customer configuration saves ran. The authenticated editor save was not exercised; only database and REST schema readiness were verified.
