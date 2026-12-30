---
name: Public status page scope
description: What status.iconn.app may show, and how to read the membership reconciliation heartbeat.
---

status.iconn.app lists only services customers use (platform, core services, database), owner-approved. Job heartbeats and internal health monitors stay off the page and alert privately.

**Why:** internal job failures made customers see "services down".

**How to apply:** never add a job monitor to the public page; any Better Stack settings change needs owner approval.

The membership reconciliation job bundles several stages, and one failed item anywhere (including the record-only imported-invoice status refresh) turns the whole heartbeat red. A red heartbeat is not evidence that payments stopped; read the per-stage errors in its scheduled task log first.
