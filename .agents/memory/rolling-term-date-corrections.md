---
name: Rolling term date corrections
description: Constraints that decide which start/expiry pairs a one-off correction to a committed (rolling) membership term can actually use.
---

A committed rolling term's expiry is always the day before its renewal date, and the renewal date must equal start + duration on the anchor day. So "start 8 Aug, expire 8 Aug next year" is impossible without changing the anchor day; the clean 12-month form is start D, expiry D+1y-1d.

**Why:** A CHECK constraint enforces expiry + 1 = renewal date, and the rolling-commitment trigger recomputes renewal from start/anchor on *every* later update. A row that passes the CHECK but not the trigger makes every later automatic update to it fail (e.g. expiry enforcement). The owner accepted the D+1y-1d expiry when this was explained (Dec 2026).

**How to apply:** Explain the off-by-one to the owner before writing. Committed date fields are immutable through normal writes, so an approved correction must narrowly disable only the rolling guard within the same transaction (keep the other guards active), guard on an exact before-row hash and one row, and confirm in a rolled-back test that a later no-op update passes with the guard re-enabled. The pooler password was still rejected, so this went through the managed migration path.
