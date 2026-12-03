---
name: Zoom report retention
description: How long Zoom attendance evidence stays retrievable and what an unavailable report means.
---

Zoom's Reports API only covers roughly the last six months (user report: "month that falls within the last six months"); older meeting IDs return 3001 "Meeting does not exist" on report, past_meetings and meetings endpoints, and instances come back empty.

**Why:** events older than that window cannot be recovered from Zoom at all, so late recovery attempts fail permanently.

**How to apply:** Recover missing Zoom attendance within months, not later. When a report is gone, say so explicitly — never record or imply absence. Check token scopes before relying on alternate Zoom endpoints as evidence.

GFI's Zoom app (Dec 2026) lacks `dashboard:read:list_meeting_participants:admin` and cloud-recording scopes, so Dashboard and recording endpoints cannot serve as alternate evidence without the tenant adding scopes in Zoom Marketplace. Report retention is by calendar month: a whole month drops out at once.

Zoom reports omit emails for participants outside the host's Zoom account unless the meeting uses registration. GFI meetings with registration off therefore sync intervals but match nobody, so every booking is recorded absent.
**How to apply:** when a report shows all-absent despite stored participant intervals, check `registration_required` before suspecting the sync.
