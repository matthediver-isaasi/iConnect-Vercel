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

**Rollout-control drains:** A tracked operation from a long-replaced deployment can stay unfinished for days and block `set_speaker_rollout_phase('paused')`. With owner approval, close it as failed with `finish_speaker_rollout_operation` and say why in the transition note. Do not bypass the unfinished-operation check.
Phase changes are operator-only (postgres). While the pooler password is rejected, each phase change needs its own managed-migration call, and the pause can go inside the guarded install transaction.
**Why:** The install of independent timings on 2026-12-03 was blocked by a 2-day-old orphaned zoom-sync op; the owner approved reopening right after install instead of waiting for the production release.
