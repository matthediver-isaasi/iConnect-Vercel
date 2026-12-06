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

Display-column scope is narrower than session entitlement: a shared session may
be covered while some of its actual track assignments must remain hidden.

**Why:** a ticket covering one track admits a multi-track session, not the other
tracks. Combining track permissions before applying each ticket's day limits
can also expose columns on days that ticket does not cover.

**How to apply:** project each covered session's display assignments per ticket
first, then merge those projections for a combined booking programme. Preserve
canonical assignments separately; never use joined labels as track identity.

## Shared-session display policy

The owner wants one “All tracks” pill instead of a stack of individual pills
for sessions spanning the conference. This must mean the full event, not just
the subset of tracks visible to a particular ticket holder.

**Why:** A restricted delegate may see only one track; labelling every visible
session “All tracks” would misrepresent the event's programme.

**How to apply:** Keep the display label separate from entitlement. Common
trackless sessions follow the existing shared-session rule; zero/one-track
events retain ordinary labels rather than using a vacuous “all” classification.

## Requested single-badge admission model

The owner wants one QR per attendee ticket for complex events, like standard
events. Staff choose either general arrival or the session being scanned.
The same printed badge must remain usable throughout the conference; general
arrival must work without a session for tenants that do not track sessions.
The owner approved implementation of this product direction. It is not evidence
of database installation, hosted deployment or native rollout.

**Why:** A single badge printed at first arrival should support repeat scans
across conference sessions without requiring different delegate QR codes.

**How to apply:** Separate ticket identity from scanning context and maintain
distinct arrival and per-session attendance records. Preserve current
track/day eligibility checks and historical attendance when planning the
transition from existing session-bound codes.

A successful session scan also establishes general arrival if absent. Arrival
never implies session attendance, and undo changes only its selected context.

**Why:** The owner accepted this recommendation so a person demonstrably
attending a session is not reported as never having arrived.

**How to apply:** Commit session attendance and inferred arrival atomically;
preserve original arrival time/actor on repeat scans and do not backfill an
invented historical arrival from old session records.
