---
name: PostgREST large IN filters
description: Why verification reads with hundreds of UUIDs must be batched.
---

Batch PostgREST `.in()` filters when the value set contains hundreds of UUIDs, including post-write verification and relationship reloads.

**Why:** A large UUID list can exceed practical request or proxy limits and surface only as `TypeError: fetch failed`, even while smaller reads and the database itself remain healthy.

**How to apply:** Split IDs into small deterministic batches, paginate each batch with a stable unique order, and combine the results before comparison. Do not interpret this fetch failure as a database outage or blindly replay writes.

Audience resolution must propagate lookup failures rather than returning a successful zero-recipient result. Large-ID requests can surface as Node `UND_ERR_HEADERS_OVERFLOW`; that is not evidence of an empty audience or a 1,000-row truncation.
**Concrete limit (measured on DEST, 2026-11-30):** Supabase echoes the full request URL in a `Content-Location` response header, and Node's fetch rejects response headers over 16 KB. A UUID `in` filter overflows at about 400 IDs (200 IDs ≈ 9 KB header). Keep UUID batches at 200 or fewer. Isolated test runners block loopback fetch, so header-limit fixtures need a plain `node --test` local server.
