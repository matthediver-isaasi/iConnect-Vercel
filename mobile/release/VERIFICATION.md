# Release verification record

Date: **30 November 2026**. Outcome: **local preparation verified; release held**.
This document is not an Apple approval or physical-device certificate.

## Local checks actually performed

Environment: Linux, Node **24.22.3**, pnpm **10.26.1**.
Independent install root: `mobile/`; website dependencies/lockfile untouched.
No initial mobile lockfile or installed dependency tree existed. The first
resolution stayed within existing declared dependency ranges. SDK remains 54
(resolved Expo **54.0.38**), React **19.1.0**, React Native **0.81.5**.
Remote Launch runtime / Xcode / signing inputs are **not verified**.

| Check | Actual result |
| --- | --- |
| Frozen pnpm install | Passed in mobile and a separate fresh allowlisted source directory |
| SDK-selected dependency check | Passed: `CI=1 pnpm exec expo install --check` |
| TypeScript | Passed: `pnpm run typecheck`, including the fresh source copy |
| Static Expo public configuration | Passed; expected name, bundle ID, initial build number, camera plugin and tablet support |
| Expo configuration introspection | Passed without generating native projects; effective iOS camera purpose present, microphone purpose absent, arbitrary HTTP loads disabled |
| Release-source regression checks | **4 passed**: allowlist boundaries, source symlink rejection, asset-directory symlink rejection and static identity/config/lockfile contract |
| iOS JavaScript/Hermes export | Passed in mobile and independently in the fresh source copy, **888 modules**, ~2.43 MB |
| Android JavaScript/Hermes export | Passed as a preservation check only, **886 modules**, ~2.44 MB; no Android publishing work |
| Mobile-only source candidate | **27 files**, **292,791 bytes**, individual SHA-256 inventory produced; copy hashes matched |
| Lockfile portability | No internal registry URLs or local dependency sources found in the mobile lockfile |
| Original package recovery | Retained pre-change manifest matched original repository JSON; no original mobile lockfile existed |
| Whitespace/diff check | `git diff --check` passed |
| Native visual / Expo Go / signed-in UI | **Not verified** |
| Existing website preview | Opened; showed “Public API Error (404): Tenant not found.” This is not a mobile preview and provides no native verification. No website/runtime/database remediation was attempted. |

### Print Station change — local checks (30 November 2026)

Badge printing screens were added after the record above. Re-run locally:

| Check | Actual result |
| --- | --- |
| Frozen pnpm install | Passed |
| TypeScript (`pnpm run typecheck`) | Passed |
| Unit + release-source tests (`node --test tests/print-station.test.mjs scripts/release-source.test.mjs`) | **23 passed** (19 new: QR classification, payload normalisation, badge status wording/actions, required-station gating, late-response scoping; 4 existing) |
| iOS JavaScript/Hermes export | Passed (~2.48 MB) |
| Mobile-only source candidate | **34 files** listed by the allowlisted inventory; no unexpected files |
| Server endpoints | **Not present in this repository**; app written to [PRINT-STATIONS.md](../PRINT-STATIONS.md). No request was made to any server |
| Native visual / device / printing | **Not verified** |

Evidence identifiers recorded earlier in this document predate this change;
regenerate them for any release candidate.

### Privacy/support links and source refresh — local checks (3 December 2026)

Added the "Privacy policy" / "Support" links (login screen and event list)
and the public website pages. Environment: Linux, Node 24, pnpm 10.26.1.

| Check | Actual result |
| --- | --- |
| Frozen pnpm install | Passed |
| TypeScript (`pnpm run typecheck`) | Passed |
| SDK dependency check (`CI=1 pnpm exec expo install --check`) | Passed: dependencies up to date |
| Unit + release-source tests | **25 passed** (adds checks that both screens render the links with URLs fixed to `iconn.app`, and that icon/splash are opaque PNGs of the expected size wired in `app.json`) |
| iOS JavaScript/Hermes export | Passed (~2.49 MB); Hermes SHA-256 `76a826ed6f8b5ab88c731b84a3e8c4a9c0dc7e2a76d48f1aedfaa6e7189ac3af` |
| Mobile lockfile SHA-256 | Unchanged: `ca749d4ab4367e38bef421fd96c37875e96d9ac1c1d5039eaa0368a1249c28cd` |
| Mobile-only source copy (`--write`) | **35 files**, 2,093,327 bytes; adds `src/components/AppInfoLinks.tsx`; no unexpected files; copy hashes matched; frozen install + typecheck passed inside the copy. `assets/icon.png` SHA-256 `8925d91a067bed89d0c7f9006f057d7b84a69c54d0bf89dc55e4bdcaa843150b`, `assets/splash.png` `57db48fce335cd5080b0ac7070d6f2b39d5560d81a02d7c3466f22117df5b926` |
| Website page routing (`npm run test:checkin-app-pages`) | **5 passed**: apex-only host rewrites before the SPA catch-all; middleware lets browsers and crawlers reach the static pages on the apex; tenant crawlers still prerender; apex `/` still renders the landing page |
| Backend source presence | Present: `api/auth/mobile-login.js`, `api/auth/mobile-logout.js`, `api/admin/event-checkin/index.js` (events/resolve/mark/undo plus `print-stations`, `print-station-qr`, `print-job`, `print-retry`, `print-reprint`, `print-badge` actions used by the app) and `api/print-stations/index.js`. **Deployment on iconn.app not checked**: no request was made to production |
| App icon / splash | **Owner-supplied** artwork: icon 1024×1024 RGB (no alpha, metadata stripped); splash 1024×1536 RGB, `cover` on `#211E1E`; `expo config` resolves both paths. Android adaptive icon/favicon remain placeholders (out of scope) |
| Native visual / device / link opening | **Not verified** |

The regenerated source copy lives in the ignored `generated-artifacts/` folder
and does not travel with a merge. Regenerate it in the main project when the
owner is ready (see the walkthrough in OWNER-CHECKLIST.md).

### Demonstrated blockers repaired

- Expo's installed-SDK resolver identified `babel-preset-expo` 13 as
  incompatible with SDK 54. Used `expo install --fix` under pnpm; now
  **54.0.12**. No SDK major upgrade or unrelated dependency upgrade was made.
- The legacy `node_modules/expo/AppEntry.js` entry failed iOS bundling because
  its relative `../../App` lookup followed pnpm's isolated package layout.
  A local `index.js` calls Expo's normal `registerRootComponent(App)`.
  Both platform exports then passed, including the fresh source copy.
- The source fallback targeted the development backend, while the documented
  and production-profile target was `https://iconn.app`. The default now
  matches that intended production target. Actual backend readiness remains
  a separate release gate; no authenticated requests were made to production.

No screen, auth, tenant selection, QR parser, mark/undo, backend permission,
attendance service or polling behaviour was rewritten.

### Evidence identifiers

These identify local outputs, **not a native IPA, signed release or upload**:

- Mobile lockfile SHA-256:
  `ca749d4ab4367e38bef421fd96c37875e96d9ac1c1d5039eaa0368a1249c28cd`
- Fresh-copy iOS Hermes SHA-256:
  `2b4b13e806a3898edf048170c34e56b20bec58df927a7857f75e71aca8d9723a`
- Fresh-copy Android Hermes SHA-256:
  `8eef1ce009dde445281a8bf9fc942da773a01ab771dd81807dde449a324d2a6d`

Ignored local outputs live under `generated-artifacts/`: source manifest,
introspected config, source candidate and bundle exports. They are not retained
as committed release artifacts or safe inputs for a whole-project upload.
After changing source/config/lockfile, regenerate relevant evidence. The local
source exporter refuses to overwrite an old candidate: use a fresh reviewed
working copy rather than merging stale output.

SDK source inspection found React Native's privacy manifest with file timestamp
reason `C617.1`, UserDefaults reason `CA92.1` and tracking false. No standalone
`.xcprivacy` files were found in the inspected installed camera/SecureStore
package trees. This is **not** a missing-manifest diagnosis or final compliance
pass: native aggregation and required-reason usage must be checked against the
actual release archive. Camera/SecureStore podspecs declare iOS **15.1** minimum;
confirm the final app's actual minimum OS in native build evidence.

## Repeat the focused checks

From `mobile/`:

```sh
pnpm install --frozen-lockfile
CI=1 pnpm exec expo install --check
pnpm run typecheck
node --test scripts/release-source.test.mjs
pnpm exec expo config --type public
pnpm exec expo config --type introspect --json
CI=1 pnpm exec expo export --platform ios --max-workers 2 --output-dir ../generated-artifacts/checkin-ios-bundle
CI=1 pnpm exec expo export --platform android --max-workers 2 --output-dir ../generated-artifacts/checkin-android-bundle
```

These are local configuration/bundle operations, not prebuild, native builds,
signing, submission or publishing. No full doctor run, paid build, Apple/Expo
login, account change, API credential access or deployment was performed.

## Physical-device / TestFlight plan — all NOT RUN

Owner must name a tester, approve isolated test data and provide secure access
before this is scheduled. Minimum coverage: a supported physical **iPhone**
and **iPad**, a fresh installation plus a persisted-session launch; cover the
oldest supported OS/device family and a current OS where available. If a device
is unavailable, mark it untested and keep that release gate open.

For **each device/build**, record privately:

- Tester and date; device model/OS, app version/build, signed build identifier,
  source revision/hash, actual API environment and provisioning distribution.
- Synthetic tenant/event/session IDs and fixture approval reference, with no
  credentials, bearer values, real attendee data or scannable real QR codes.
- Each result: NOT RUN / PASS / FAIL, redacted evidence reference, actual versus
  expected behaviour, issues and retest evidence. No blanket pass from one test.

| Case | Expected observation | iPhone | iPad |
| --- | --- | --- | --- |
| Fresh standalone installation | Opens without Expo Go, development server or device registration, through approved TestFlight or eventual unlisted link | NOT RUN | NOT RUN |
| Valid / invalid login | Ordinary permitted staff login works; invalid credentials rejected without disclosing secrets | NOT RUN | NOT RUN |
| Organisation selection | Eligible organisations only; correct tenant selected; cancel returns safely; denied tenant cannot be selected | NOT RUN | NOT RUN |
| Permission boundaries | Staff without check-in feature and other-tenant accounts cannot read/mark/undo event data | NOT RUN | NOT RUN |
| Simple / multi-session event selection | Eligible in-person events and sessions load; “All sessions” path and counters use selected context | NOT RUN | NOT RUN |
| Camera grant | Purpose prompt and real rear-camera QR decoding work | NOT RUN | NOT RUN |
| Camera denial / permanent denial | No crash/data change; scanner remains unavailable; user can restore access in system Settings | NOT RUN | NOT RUN |
| QR resolve | Valid synthetic raw token/URL resolves correct attendee, organisation, event/session and ticket details | NOT RUN | NOT RUN |
| Invalid / unknown / other-tenant QR | Clear error, no attendance change, “Scan next” recovers | NOT RUN | NOT RUN |
| Same-tenant different-context QR | Check actual resolved event/session shown; do not infer selected picker context constrains scanned token. Report any operational mismatch before release | NOT RUN | NOT RUN |
| Duplicate camera callbacks / repeat mark | One active result; existing attendance shown without duplicate arrival; verify persisted synthetic record | NOT RUN | NOT RUN |
| Mark arrival | Changes the intended synthetic attendance once and updates status/counter | NOT RUN | NOT RUN |
| Undo with reason | Requires nonblank reason; reverses intended synthetic attendance, records actor/reason and refreshes counter | NOT RUN | NOT RUN |
| Counter refresh / polling | Correct selected event/session totals; refresh after mark/undo and nominal 10-second polling | NOT RUN | NOT RUN |
| Background / kill / relaunch | Session survives ordinary restart through SecureStore; app recovers safely; no unintended attendance mutation | NOT RUN | NOT RUN |
| Expired / revoked session | A server 401 clears local session and returns to login; no access after revocation. Use approved synthetic session control, never permanent bypass | NOT RUN | NOT RUN |
| Sign out / change organisation | Local session cleared, server revocation verified online; next login selects correct organisation without prior attendee exposure | NOT RUN | NOT RUN |
| Lost network at login/list/resolve | Error and retry recovery; no invented empty results or false success | NOT RUN | NOT RUN |
| Lost network during mark/undo | No claim that timeout proves no write. Restore network, resolve/refetch authoritative state before retry; no offline queue | NOT RUN | NOT RUN |
| Offline logout | Local sign-out works; record server revocation limitation rather than claiming guaranteed remote revocation | NOT RUN | NOT RUN |
| Print: server without printing | Against a backend/event without badge printing, the Print Station step is skipped, no station bar is shown and check-in works as before | NOT RUN | NOT RUN |
| Print: station picker | Enabled synthetic stations listed with hub status, last seen, printer status and queue; remembered station preselected after relaunch; “Check in without printing” only when not required | NOT RUN | NOT RUN |
| Print: station required | With none selected, attendee codes are refused with “Choose a Print Station first” and nobody is checked in; choosing or scanning a station enables scanning | NOT RUN | NOT RUN |
| Print: desk station QR | Scanning a same-event desk QR selects that station and confirms it; another event's code or a disabled station leaves the selection unchanged; never attempts a check-in | NOT RUN | NOT RUN |
| Print: settings fail to load | With the print-settings request failing (e.g. airplane mode after opening the event), attendee codes are refused with “Badge printing settings unavailable”; Retry recovers; nobody is checked in | NOT RUN | NOT RUN |
| Print: Scan next during a print action | Tap Print/Retry/Reprint, then Scan next and resolve another attendee before it returns; the new attendee never shows the previous badge job | NOT RUN | NOT RUN |
| Print: change station | Scanner **Change** opens the picker, returns to the scanner with the new station, no sign-out; an open result keeps its check-in state | NOT RUN | NOT RUN |
| Print: automatic badge | Mark attended shows “<Name> checked in.” first, then badge queued → printing → printed via polling, naming the station | NOT RUN | NOT RUN |
| Print: hub offline / printer failure | Check-in still shown as successful; badge shows queued — printer temporarily unavailable, then needs attention; Retry and Choose another station work | NOT RUN | NOT RUN |
| Print: network loss during polling or print action | Badge panel shows refresh/action error stating the check-in is not affected; check-in result is not hidden or undone | NOT RUN | NOT RUN |
| Print: reprint | Only when the event allows reprints: Original and Current details each create one new job with optional reason, at the selected station | NOT RUN | NOT RUN |
| Print: manual trigger | No automatic job after mark; **Print badge** creates exactly one job | NOT RUN | NOT RUN |
| Print: duplicate taps / rescans | Repeated Mark/Retry/Print taps do not produce duplicate physical badges (server idempotency) | NOT RUN | NOT RUN |
| Relaunch / layout / accessibility | Icon, splash, keyboard, safe areas, iPad layout and readable attendee details confirmed; no private info in screenshots | NOT RUN | NOT RUN |
| Final unlisted link installation | Only after both approvals and owner release: fresh install from actual link, correct identity and secure login; no Expo Go/TestFlight/UDID | NOT RUN | NOT RUN |

TestFlight approval is not App Review approval, a local Hermes bundle is not a
native build, and a signed build is not proof that a physical camera test passed.

## Signed build / approval ledger — entirely pending

| Evidence | State |
| --- | --- |
| Verified mobile publishing boundary / actual archive inspection | Pending |
| Verified Expo UUID / Apple team / app record | Pending |
| Actual Launch Node/pnpm/Xcode/iOS SDK and clean native build logs | Pending |
| Signed IPA provenance, provisioning and final build number | Pending |
| Aggregated native privacy report and approved export answers | Pending |
| Synthetic reviewer fixtures / stable access | Pending |
| Physical-device matrix / TestFlight pilot | Not run |
| App Review submission and decision | Not submitted |
| Unlisted request and decision | Not submitted |
| App Store Connect “Unlisted App” verification | Pending |
| Explicit owner release authorization | Not given |
| Final Apple-generated installation link and install test | Not available |
