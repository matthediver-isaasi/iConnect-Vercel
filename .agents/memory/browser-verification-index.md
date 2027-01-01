- [Canvas audit realms](canvas-audit-realms.md) — axe must execute in the preview realm; foreign-node contexts can silently audit the editor instead.
- [Vite fixture imports](vite-browser-fixture-imports.md) — direct browser fixtures need Vite-resolved dependency URLs, Refresh setup and CommonJS interop.
- [Node request header copies](node-request-header-copies.md) — object spread drops inherited request headers; use explicit headers and real IncomingMessage fixtures.
- [Radix test DOM order](radix-test-dom-order.md) — initialise JSDOM before importing dialog components or mounted portals may never appear.
---
name: Verification boundaries
description: Testing modes, route contracts, parallel test artifacts, and stable browser geometry assertions.
---

- [Fixture route contracts](browser-fixture-route-contracts.md) — reject unexpected mutation endpoints; fabricated commit markers can hide a missing transaction.
- [Sales panel test isolation](sales-panel-test-isolation.md) — isolate unrelated browser-client initialization without adding real tenant credentials to fixtures.
- [Parallel test output](parallel-browser-test-output.md) — concurrent Playwright runs need separate output directories to protect active traces.
- [Geometry assertions](browser-geometry-assertions.md) — finish dialog entrance animations before measuring fixed-header geometry.
- [Isolated fixture watchers](isolated-fixture-watchers.md) — static verification fixtures must not exhaust filesystem watchers by scanning workspace caches.
- [Mutation test cleanup](react-query-test-exit.md) — query-only cleanup leaves mutation GC timers keeping otherwise-passing mounted tests alive.
- [Testing mode boundaries](testing-mode-boundaries.md) — retain deliberate production reads; fixture isolation is separate, and validation registration can reattach tests to Run.
- [Login landing verification](login-landing-verification.md) — separate tenant demo policy from ordinary and contextual login fixtures.
- [PDF browser verification](pdf-browser-verification.md) — fixture layout evidence is separate from unshimmed PDF.js compatibility.
- [Consent report verification](consent-report-verification.md) — assert individual matrix cells, not row-wide text.
- [Consent-aware interactions](consent-interaction-verification.md) — use current consent contracts and explicit test boundaries; navigation alone does not prove tracking.
- [New-tab verification](new-tab-browser-verification.md) — observe background tabs through the context and await the destination before document readiness.
- [Excel report validation](excel-report-validation.md) — valid ZIP/XML does not establish Excel compatibility.
- [Validation registration](validation-registration.md) — registering validation may append it to default Run; keep standalone checks without changing application startup.
- [Private audit logging](private-audit-logging.md) — redact assertion failures too; deep-equality errors can expose entire private records.
- [Live import snapshot boundaries](live-import-snapshot-boundaries.md) — separate cohort invariants from concurrent production activity.
- [Validation thread pressure](validation-thread-pressure.md) — concurrent suites can exhaust worker threads; distinguish resource failures from assertions.
- [Node test runtime](node-test-runtime.md) — navigator globals and mixed module contexts can cause harness-only failures.
- Stubbing APIs in a browser run against the dev server: match on a pathname starting `/api/`; a `**/api/**` glob also swallows source modules named `api` and leaves a blank page.
- Isolated editor specs (mounted event editors with in-memory fakes) are not in the regression suite and drift silently: fakes miss new client exports, entity methods and endpoint shapes, so specs fail before testing anything. Take a baseline before editing an editor.
