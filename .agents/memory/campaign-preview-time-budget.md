---
name: Campaign recipient preview time budget
description: Why the Send-modal recipient count must stay fast, and how it differs from real send preparation.
---

The Send modal's recipient count (`/api/email-campaigns/send` with `preview:true`) resolves the whole audience synchronously inside one 60s Vercel invocation. The real send does not: it only claims the campaign, and background preparation resolves the audience in journaled, resumable chunks.

**Why:** In November 2026, GFI's ~4,900-recipient weekly newsletter preview timed out in production. The causes were per-address lifecycle probes (~500 sequential requests) and sequential 100/200-ID batch loops. Production latency per request is similar to the workspace's (~150–200 ms).

**How to apply:**
- Never add per-recipient or per-small-batch sequential lookups to the preview path.
- Run independent read batches with bounded concurrency. The preparation journal keys reads by query identity, so it tolerates concurrent ordering.
- Profile against DEST read-only by wrapping `globalThis.fetch` to count requests per table.
- Send stays disabled until the count is known, so a preview timeout blocks sending.
