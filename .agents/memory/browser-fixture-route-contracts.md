---
name: Browser fixture route contracts
description: Avoid browser fixtures that hide use of the wrong persistence or processing endpoint.
---

For modal-close assertions, scope the dialog by its accessible name rather than counting every dialog on the page.

**Why:** The cookie-consent dialog can become visible to accessibility queries after an application modal closes, making a successful close look like a persistent application modal.

**How to apply:** Keep consent UI intact; assert disappearance of the named application dialog rather than changing animation behavior to fix an unrelated locator failure.

Scope member-card text locators to the main content before clicking.

**Why:** The signed-in viewer's name also appears in the sidebar; an exact name match can select that non-card element and never open the intended dialog.

**How to apply:** Use a card test ID where available, otherwise scope the name to the main landmark.

Browser fixtures must enforce the exact submission route, not merely fabricate the expected success payload for any write.

**Why:** A generic entity-create route can save a submission without running its specialized domain transaction. Returning a fabricated commit marker from that route made a real UI test pass despite no domain update occurring.

**How to apply:** Fail unexpected mutation routes, assert the actual URL and payload, and test missing commit evidence separately from HTTP success. Keep real handler and transaction tests alongside transport-fixture browser tests.

Tenant-policy browser fixtures need a controlled hostname as well as mocked APIs and storage.

**Why:** A proxied development hostname was interpreted as a tenant subdomain and replaced the fixture's cached tenant. Ordinary role redirects still passed, masking that the tenant-specific policy was not exercised.

**How to apply:** Use an isolated local origin or deliberately mapped tenant hostname for tenant-policy tests. Block external provider traffic too: mocking `/api/` alone does not isolate legacy direct-Supabase reads.

Match mocked API requests by root pathname, not only a glob containing `/api/`.

**Why:** Vite serves client source modules under `/src/api/`; a broad interception can return fixture JSON for JavaScript modules and leave the entire app blank before any route test runs.

**How to apply:** In broad Playwright handlers, continue requests whose URL pathname does not start with `/api/` before selecting response fixtures.

Mounted editor fixtures must load the application's utility CSS when testing tab visibility and portalled selectors.

**Why:** Without utility CSS, inactive panels remain visible and Radix select options can sit outside the viewport, producing fixture failures unrelated to the application behavior.

**How to apply:** Compile and inject the real stylesheet, scope repeated editor text to the active panel, and click the visible label for visually hidden radio inputs.

Scope modal assertions by accessible dialog name, not every dialog on the page.

**Why:** Multiple unrelated dialogs may legitimately coexist; counting every dialog cannot establish whether a particular editor closed.

**How to apply:** Select the editor's named dialog for reopen/close assertions; unrelated site notices should not decide whether a save succeeded.

For bundled generic-entity handler fixtures, isolate the session bootstrap graph
as well as database transport, while retaining the authorization policy under test.

**Why:** Loading the full bundled session graph can terminate with Node exit 13
(unsettled top-level await) before any tests register, even with a synthetic
database. That is fixture bootstrap failure, not an endpoint assertion failure.

**How to apply:** Inject a synthetic tenant context and stub session dependencies;
keep the actual permission decision, role hierarchy and tenant-filter-aware
database behavior in the test.

System-settings fixtures must honor the requested setting key, not return
every configured setting to a key-specific lookup.

**Why:** The client takes the first result for a single-setting request.
Returning unrelated social settings to a visibility-settings lookup can block
the entire page with an invalid-configuration error and obscure the UI under test.

**How to apply:** Return only the matching row for key-filtered requests,
and an empty list for a genuinely absent setting; keep unfiltered list reads
separate.