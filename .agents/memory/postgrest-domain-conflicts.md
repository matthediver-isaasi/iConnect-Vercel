---
name: PostgREST domain conflicts
description: Avoid treating optimistic concurrency failures as retryable database serialization failures.
---
Use `PT409` for application-level conflicts (stale version, changed evidence, ownership or state checks) in any function reachable through PostgREST — RPCs and also triggers fired by PostgREST table writes. Reserve `40001` for genuine serialization failures raised by PostgreSQL itself; no live function should raise it explicitly.

**Why:** PostgREST retries 40001 inside the same request indefinitely (about once a second). On 2026-12-03 a stale `issue_sales_quote` call had looped for 27 hours and a member-start ownership trigger looped on four billing-agreement inserts, driving production Supabase to 99% CPU with ~3,600 errors/hour. Each retry also re-took member row locks. Converting all live explicit 40001 raises to PT409 ended the loops within seconds, without terminating any backend: the next retry ran the new definition and returned 409.

**How to apply:** Raise `PT409` in new SQL. API adapters should treat `PT409` and legacy `40001` the same (HTTP 409). The migration guard test rejects new migrations with 40001 raises; its allowlist is historical only and must not grow. Because historical migration files still contain 40001, never replay them onto DEST — that would reintroduce the loop. Verify stale writes through real PostgREST, not only direct PostgreSQL or a mocked client.
