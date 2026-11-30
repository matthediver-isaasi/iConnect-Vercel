---
name: Raspberry Pi Print Hub service
description: Durable constraints for the standalone print-hub/ service and where its tests can run.
---

- `print-hub/` must stay standalone (own package and lockfile, excluded from the web deploy, never imported by the web app) so it can move to its own repo.
  **Why:** owner requirement; it ships to Raspberry Pis, not Vercel.
  **How to apply:** keep its lockfile on public registry URLs (Replit's npm rewrites them locally; Pis cannot reach the Replit package firewall). Shared code is vendored with a drift check, never imported across the boundary.
- The repo's isolated regression runner blocks all TCP, including localhost, so only the hub's offline tests can be registered there; socket-based integration/lifecycle/acceptance tests must run inside print-hub itself.
  **Why:** the runner is a fail-closed sandbox by design.
- Never retry a print whose outcome is uncertain (timeout, crash). Only a confirmed "not printed" may be retried; otherwise fail it for an admin to reprint.
  **Why:** a silent duplicate badge is worse than a visible failure at a live event.
