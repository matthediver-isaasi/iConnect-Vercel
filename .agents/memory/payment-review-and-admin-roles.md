---
name: Payment review cases and administrator selection
description: Which reconciliation failures count as awaiting a person, and why membership role alone never identifies administrators
---

A reconciliation condition counts as "awaiting review" (not a failed run) only when it is explicitly named and durably saved on the record. Anything unrecognised keeps failing the run, and many newly flagged records at once still fail.

**Why:** two stuck records failed almost every run and hid new faults; a general "ignore permanent errors" rule would hide new ones.

**How to apply:** to quiet a new recurring case, name it, give it an owner action on the needs-attention list, and test it.

To email or list workspace administrators, never select by membership role: imported member links can carry role owner (seen in the hundreds in one workspace). Use team memberships and active team users, and cap the recipient count.

**Why:** a role-based digest would have emailed hundreds of ordinary members.
