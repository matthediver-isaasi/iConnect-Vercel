---
name: Sample content safety
description: Rules for seeded sample records — outbound blocking, "Keep this", and dependency-safe removal.
---

- A sample record never causes an email, notification, payment, recurring instruction, accounting, CRM or meeting-provider call. Real people keep receiving their own messages.
- Editing never makes a sample record genuine; "Keep this" only protects it from removal, so it stays a sample and stays blocked.

**Why:** Sample content is seeded into real tenants, so a single missed path reaches real providers.

**How to apply:**
- A new outbound path calls the shared sample guard. A new table that references a sample type must be added to the removal reference list, or a database cascade can delete genuine rows unreported.
- Block seeded addresses only by their exact shape (the dedicated sample domain, plus the older tenant-tagged form still in seeded workspaces). A blanket block on the reserved `.invalid` domain breaks test fixtures and the deliberately reserved renewal test members.
- Some event/funnel tables are RPC-only for service_role; reference checks on them go through a narrow SECURITY DEFINER function, so a plain select failing with permission denied is expected.

**Library copies:**
- Copied records take ids derived from workspace plus source, never random ones, so a retried batch cannot duplicate.
- A seeded table without an `is_sample` column must be in the register, have a removal rule, and be excluded from "have they done this yet" counts.
- Seeded profile values belong to their owner; a changed or genuine value keeps the field and structure it points at.
- Database triggers queue CPD awards for every booking and check-in, and award audit rows can never be deleted: clear the queued work when seeding, and never seed the CPD ledger.
- One thing made of many rows (conference, course, group) is removed or kept as a whole; an added or edited child keeps it.
- Gate only the content that needs a new database function; gating the whole library would switch off content that already works on installations that lag.
