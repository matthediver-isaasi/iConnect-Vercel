---
name: Custom Object cascade archive
description: How archiving a record with required dependents works and the constraints any change must keep.
---

Archiving a record whose children have a required, final link to it must go through the confirmed cascade (preview 409 with a token, then a confirmed retry). Plain archives and edge-only removals keep the required-edge guard unchanged.

**Why:** The owner chose cascade over relaxing required relationships (Department → Workforce/Equipment). Silent cascades and orphaned children were both rejected. Archive every record in the set with one UPDATE statement. AFTER-row triggers then run only after every record in the set is archived, so the guard's source-archived exemption accepts each retired edge. Archiving leaf-first fails when records require each other in a cycle.

**How to apply:** Dependents that are core records (Member/Organisation) or that the user lacks permission to archive block the whole cascade. Do not skip them. Core blockers are anonymous counts for non-admins, matching the admin-only rule for core relationships. Provenance for a future restore is stored in a separate cascade table, not in a new record column, because a new column would change Department current-set snapshot hashes.

Take the tenant's Department current-set lock before relationship-definition advisory locks in any function that writes records or edges.

**Why:** Current-set reconciliation takes that lock first and retires edges after it. The current-set serialisation trigger on record/edge writes requests the lock too. Taking definition locks first therefore deadlocks against a concurrent reconciliation.

**How to apply:** Test lock order with the real serialisation function sliced from its migration, using two concurrent sessions. A single-session fixture cannot reproduce the deadlock.
