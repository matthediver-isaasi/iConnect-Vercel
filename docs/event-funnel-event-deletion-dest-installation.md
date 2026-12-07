# Shared-checkout event deletion: DEST installation

Installed with explicit owner approval on 2026-12-07.

- External Supabase DEST: `lvmzliemqnieeoruhkik`, shared by Preview and Production.
- Source: `supabase/migrations/202712280001_event_funnel_event_deletion_detach.sql`.
- Source SHA-256: `abe81f8be3f67b883b69d89c4bd7d99bf2f217ebcad4038d002a54fc8a4e329b`.
- Managed migration: `20261207092052`, `event_funnel_event_deletion_detach`.
- **Do not replay:** the guarded patch is already installed.

## Verification

Read-only discovery found the existing financial guard without the detach exception and no corresponding migration record. The guard definition MD5 before installation was `05e499af904c30d9a54a57e6db130860`.

The isolated disposable PostgreSQL test passed. It exercises simple/complex cancellation-only detachment and foreign-key detachment while continuing to reject active registrations, re-parenting, financial edits and deletion of protected booking rows.

A full DEST rollback rehearsal passed. The committed payload used the same source body with an advisory lock, exact prerequisite-definition guard, five-second lock timeout and 45-second statement timeout. Transaction-local fingerprints verified preservation of 6,286 existing booking, complex booking, checkout booking-link and reversal records. Function metadata and both attached triggers were also checked for preservation.

The initial rehearsal wrapper assumed the checkout booking-link table had an `id`; that read failed before the migration body ran. The wrapper was corrected to use its booking-source/booking-ID association, then rehearsed successfully. No customer data was changed by either rehearsal.

Independent post-install verification confirmed:

- Detach exception present; definition MD5 `18a03a6f1ca40cd13bf4a7ea47537c4b`.
- Owner remains `postgres`; execution ACL remains owner-only.
- SECURITY DEFINER and pinned search path preserved.
- Both existing triggers remain attached.
- Managed migration history contains the installation.

No event deletion was retried, no refunds were processed, and no booking/event statuses or financial records were changed by this installation. No SOURCE changes or application deployment ran.

The original deletion can now be retried through the normal authorized interface. Successful completion of that specific deletion and provider refund outcomes have not been verified here.
