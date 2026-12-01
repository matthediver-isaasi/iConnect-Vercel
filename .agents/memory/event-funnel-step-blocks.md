---
name: Event funnel step blocks
description: Owner-agreed authority rules for reusable funnel step blocks and links to them.
---
- Step blocks are an authoring concept only; published versions stay ordinary version-one graphs.
  **Why:** agreed design so journeys, holds, checkout, invoicing and recovery need no changes.
  **How to apply:** put block features in expansion/publication, never in runtime purchase code.
- Republishing because a block changed must never publish a funnel's unpublished draft edits.
  **Why:** owner requirement. **How to apply:** rebuild from the authored form retained with the published version.
- Block publication is all-or-nothing, and the admin must see the live funnels it will update from a fresh read, never cached usage.
  **Why:** a stale cache let the confirmation be skipped after linking funnels were published in the same session.
- Nesting, linking normal funnels and per-funnel overrides were explicitly out of scope for the first version; installing the migration needs separate owner approval.
- Installed on DEST 1 Dec 2026 under owner approval of the revised hash; never replay. Purchasing was already on beforehand.
- DEST `public` default privileges grant anon/authenticated EXECUTE on every new function, trigger functions included. New funnel SQL must REVOKE every function it creates, or the service-only check fails.
  **Why:** the first live step block rehearsal failed on three unrevoked trigger guards, and the change needed a new hash and a fresh approval.
