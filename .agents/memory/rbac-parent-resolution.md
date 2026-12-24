---
name: RBAC map-driven parent resolution
description: Role exclusion parent lookups must come from ROLE_ACCESS_MAP nesting, never dot-prefix splitting.
---

Preserve the established Role Management model when integrating new reports; an authorised Super Admin being redirected is an integration defect to investigate, not by itself a reason to introduce a new access policy.

**Why:** The owner explicitly corrected the suggestion to redesign access for the NMC report, noting that this form of RBAC has been used since the product's early conception.

**How to apply:** Verify persisted exclusions and asynchronous permission readiness before proposing permission-model changes. Do not relax server-side enforcement to mask a premature browser redirect.

Tenant-specific redirect decisions must wait for tenant branding as well as authenticated role readiness; an unresolved fail-closed permission result is not a settled denial.

**Why:** The owner confirmed the NMC report worked after its premature redirect was corrected without changing the RBAC model.

**How to apply:** Keep data access fail-closed while loading, defer irreversible navigation, and re-evaluate once all required authority has settled.

Many RBAC resource ids nest under parents whose id does NOT match their dot-prefix (e.g. feature `content.guest-writers` under page `content.articles`, page `admin.canvas-links-manager` under module `site-builder`, page `dashboard.view` + `dashboard.*` widget features under module `system`).

**Rule:** any code reasoning about parent/child exclusion (reads, sibling expansion, section counts, server gating) must resolve parents via the real map nesting — client: `getRoleAccessHierarchy()` / map-driven `getModuleForResource`/`getPageForResource`/`isModuleId`/`isPageId` in `roleAccessMap.ts`; server: `api/_lib/roleAccessHierarchy.generated.js` (regen with `npx tsx scripts/generate-role-access-hierarchy.mjs`). Dot-prefix splitting is only a fallback for ids absent from the map.

**Why:** exclusion writes walked the nested map (deleting child entries when a parent is blocked) while reads derived parents by prefix — blocking a section flipped mismatched child toggles off→on and left keys active at runtime.

**How to apply:** after editing ROLE_ACCESS_MAP, re-run the generator; a drift test in `roleAccessMap.test.ts` fails otherwise. Never hand-roll `featureKey.split('.')` exclusion checks — import `isResourceExcluded` from the shared lib (client or `api/_lib/roleVisibility.js`).

**New write capabilities fail closed:** when adding a sensitive leaf capability to this exclusion-based model, seed that leaf into every existing role's `excluded_features`. Do not exclude its parent module if that would revoke unrelated existing access.

**Why:** absence means allowed. Registering a new correction or mutation capability without seeding exclusions silently grants it to existing roles, including roles that only had access to a sibling feature.

**How to apply:** add an idempotent role update in the feature migration and test that existing sibling exclusions remain intact. Tenant-user bypasses must be explicit; member-role admins must still pass the dedicated feature check.

**DB-tree overlay (role_access_item):** the Role Management UI renders from the `role_access_item` table, whose module/page PLACEMENT can differ per prod data from ROLE_ACCESS_MAP (e.g. `events.discount-codes` under module `commerce`). Enforcement matches exclusions as a fail-safe UNION: hardcoded map + any passed accessMap + a DB-tree overlay (client singleton `setDbRoleAccessOverlay` set by Layout from the shared `['role-access-items']` query; server module-level cache with 60s TTL + 2.5s-capped init prime in `api/_lib/roleVisibility.js`, test hook `__setRoleAccessOverlayForTests`). Union only ever ADDS matches, so a missing/stale overlay can never widen access; empty table = old behavior. `LEGACY_TO_NEW_MAPPING` is now emitted into the generated hierarchy file too — the server's hand-copied version had drifted by ~58 entries, producing silently dead toggles. Reconciliation of stored `excluded_features` onto DB keys: `scripts/reconcile-role-exclusions-to-db-keys.mjs` (DEST only, idempotent).

**Parents disagree and names alias:** the live permission tree and the code map place some permissions under different parents (forum lock/move threads), and some permissions are listed twice under legacy and current names. Enforcement takes the union of parents.

**How to apply:** any code that unblocks a permission must normalise ids, open every parent under every name, and verify against the real role rows (read only), not just the code map; fixture maps hid all of these.
