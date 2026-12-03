---
name: Zoom report retention
description: How long Zoom attendance evidence stays retrievable and what an unavailable report means.
---

Zoom's Reports API only covers roughly the last six months (user report: "month that falls within the last six months"); older meeting IDs return 3001 "Meeting does not exist" on report, past_meetings and meetings endpoints, and instances come back empty.

**Why:** events older than that window cannot be recovered from Zoom at all, so late recovery attempts fail permanently.

**How to apply:** Recover missing Zoom attendance within months, not later. When a report is gone, say so explicitly — never record or imply absence. Check token scopes before relying on alternate Zoom endpoints as evidence.
