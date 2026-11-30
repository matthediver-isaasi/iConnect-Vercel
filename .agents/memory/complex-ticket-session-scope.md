---
name: Complex ticket session scope
description: Decision that one shared tracks-AND-days rule decides complex-event ticket coverage everywhere, including admission and public display.
---
Ticket→session coverage (tracks AND valid days) is decided by one shared rule on server and client; no consumer may keep its own track filter.

**Why:** consumers had drifted on edge cases (untracked sessions, empty track lists, direct vs junction links); per-ticket days made the drift user-visible.

**How to apply:**
- Coverage is evaluated against the ticket's CURRENT settings at admission time. Previously issued check-in tokens are kept (historical attendance is never deleted) but are not admitted once the ticket stops covering that session.
- Public display must match by track ID (direct + junction union), never by track name — names can repeat.
- Narrowing a ticket never rewrites saved day choices; the editor only warns.
