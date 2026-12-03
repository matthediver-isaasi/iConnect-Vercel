---
name: Registration-off Zoom attendance
description: Why registration-off meetings leave everyone absent, the manual-link policy, and how booker registration depends on the live Zoom setting.
---
Zoom reports for registration-off meetings carry no email/registrant ID for most guests, so automatic matching leaves them unmatched and bookings show absent.

Rule: never auto-link by name. Admin-confirmed links (per Zoom join, since each rejoin has its own participant ID) apply only to unresolved `provider:` keys and never override email/registrant matches. Outcomes publish only via the snapshot RPC; owner chose "award CPD as usual" for relinked outcomes.

**Complex-event sessions:** the Require Registration switch stays webinar-only; meeting sessions are created without registration and never register bookers, so tracked meeting sessions always show the registration-off warning with session-specific guidance (use a webinar). **Why:** chose clear copy over building meeting-session registration end-to-end.

Booker registration follows the live Zoom setting only; booking flows never switch a meeting's registration on. Agenda-item meetings now register bookers at confirmation (and cancel/re-register on cancellation/transfer), but there is no backfill: bookings confirmed before registration was turned on stay unregistered, and their confirmation/reminder emails then fail to resolve a personal link.

**Why:** the owner (2026-12-03) chose to leave the 33 upcoming GFI meetings unchanged; switching a live meeting needs owner approval.

**How to apply:** before suggesting a registration switch on a meeting with existing bookings, account for unregistered early bookers. Agenda attendance identity must come from the registration for exactly the synchronized agenda item and Zoom target; a stale registrant ID from a previously linked target blocks the email fallback and marks genuine attendees absent.
