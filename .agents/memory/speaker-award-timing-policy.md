---
name: Speaker award timing compatibility
description: Why historical eligibility must be pinned when introducing independent reward stages.
---

Keep completed historical awards closed, but preserve later scheduled rewards
for legacy published scopes which were still future when the lifecycle changed.
Pin that distinction at installation, not by comparing a mutable event date
against a rollout timestamp on every processing run.

**Why:** Assignment-time badges can legitimately precede a start-time voucher.
Freezing every completed legacy badge loses those future vouchers; using current
dates instead lets a rescheduled historical event reopen completed awards.

**How to apply:** Preserve issued evidence and delivery stamps independently.
Treat incomplete legacy crash recovery separately from historical replay. Never
use an event-wide completion marker to suppress another training appearance.
Installation, worker draining and real provider sends require separate approval.
