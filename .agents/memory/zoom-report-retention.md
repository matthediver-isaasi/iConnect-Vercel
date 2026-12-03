---
name: Zoom report retention
description: How long Zoom attendance evidence stays retrievable and what an unavailable report means.
---

Zoom's Reports API only covers roughly the last six months (user report: "month that falls within the last six months"); older meeting IDs return 3001 "Meeting does not exist" on report, past_meetings and meetings endpoints, and instances come back empty.

**Why:** A March 2026 event investigated in December 2026 could not be recovered: it predated the scheduled auto-sync (the Vercel cron for Zoom attendance was only added 2026-10-28; before that the endpoint needed an external POST caller) and the migration-era backfill only created targets for events with legacy zoom_attendance rows.

**How to apply:** Recover missing Zoom attendance within months, not later. When a report is gone, say so explicitly — never record or imply absence. The current tenant token lacks user:read and dashboard scopes, so those endpoints cannot be used as alternate evidence.
