---
name: API domain routers & heavy-package tracing
description: Rules for adding new Vercel API routes to consolidated domain routers and keeping heavy native/DOM packages out of shared helpers.
---

New API endpoints under any consolidated domain must be added inside `api/_routes/<domain>/` and synced with `node scripts/sync-api-routers.mjs` — never dropped as standalone files under `api/<domain>/`.

**Why:** Vercel traces and packages every standalone file under `api/` as its own serverless function. Unchecked standalone files and cross-domain static imports into heavy packages (`sharp`, `jsdom`, `pdf-lib`, `@mux/mux-node`) previously pushed Vercel builds to ~21 minutes (1,006 functions, 205 heavy-package traces). Consolidating 31 domains into generated `api/<domain>/router.js` endpoints and extracting pure leaf helpers cut build time to ~6m 49s.

**How to apply:**
- Before adding an endpoint under an existing domain, check `CONSOLIDATED_DOMAINS` in `scripts/sync-api-routers.mjs`. If the domain is listed, place the handler in `api/_routes/<domain>/`, run `node scripts/sync-api-routers.mjs`, and run `node --test scripts/apiRouteConsolidation.test.mjs`.
- If a new endpoint genuinely requires `export const config` (`bodyParser: false`, custom `sizeLimit`), custom `maxDuration`, or a standalone webhook/cron target, keep it standalone in `api/<domain>/` AND add it to that domain's negative-lookahead exclusion in `vercel.json` (and `STANDALONE_EXCEPTION_PATHS`/`URLS` in `scripts/apiRouteConsolidation.test.mjs`) so the domain rewrite never shadows it.
- Never place non-handler helper `.js` files directly under `api/` without a leading `_` (prefix helpers with `_` or put them in `api/_lib/`).
- Keep pure shared helpers (`getTenantBaseUrl`, check-in token helpers, `getSalesSettings`/`allocateSalesNumber`) in lightweight leaf modules rather than importing them from files that also import `sharp`, `jsdom`, `pdf-lib`, or `@mux/mux-node`.
