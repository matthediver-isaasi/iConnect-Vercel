---
name: Mobile Expo check-in subproject
description: Conventions/gotchas for the standalone Expo app under mobile/
---

## Android distribution choice

The owner chose a signed APK for device testing first, followed by Google Play distribution.

**Why:** A directly installable build enables Android hardware testing without Expo Go before store submission.

**How to apply:** Continue in the separate mobile-only project, preserving the iOS release configuration. This choice does not determine Google Play visibility or authorize chargeable builds or store release.

## Separate mobile and website work

Use the separate mobile-only project for iOS builds; this project remains the main website build.

**Why:** The owner explicitly assigned iOS work to the separate project after installing the app through TestFlight.

**How to apply:** Implement website requests here without changing the mobile release unless explicitly requested. Mobile testing helpers on the website must use existing attendee/session tokens and must not record attendance merely by displaying a QR code.

## Native build ownership

The owner's current native workflow is development and iOS/Android previews in
Replit, with iOS builds published through Launch and installed through TestFlight.
Do not assume that the owner directly manages an Expo/EAS project or can obtain
its identity from Expo Go. Changing build ownership requires explicit approval.

**Why:** The owner repeatedly clarified this workflow while generic Expo project
instructions failed to establish the existing build's identity and push credentials.

**How to apply:** Distinguish preview, build ownership and TestFlight distribution.
Verify the actual Launch project and credential access before enabling Expo push;
do not invent a UUID or silently create/relink an EAS project.

## Mobile backend release target

The separate mobile app targets `https://dev.iconn.app`, the Vercel preview
alias for the `mobapp` branch (confirmed by the owner and Vercel configuration).

**Why:** A backend change in this workspace, the production web deployment, or
the Replit published preview does not by itself update the server the mobile app
uses.

**How to apply:** Recheck the alias mapping before releases and verify deployed
capabilities on the actual mobile API host. A preview branch does not imply an
isolated database; do not create attendance or print jobs merely to test release
availability.

## Existing project guidance

The event check-in mobile app lives in `mobile/` as a **fully isolated Expo
subproject** with its own `package.json`. It is deliberately NOT part of the
Vercel web build and must not be imported by the web app. It talks to the
existing iConnect REST API over HTTPS with bearer-token auth (see
bearer-token-auth.md). Native `fetch` is not subject to CORS, so reusing the
web check-in endpoint (`/api/admin/event-checkin`) required zero backend changes.

**Gotcha — TS path aliases don't resolve at runtime.** `@/*` in `tsconfig.json`
only satisfies the type-checker. Metro (the RN bundler) ignores tsconfig paths,
so the same alias MUST also be declared in `babel.config.js` via
`babel-plugin-module-resolver` (alias `{'@':'./src'}`) or every `@/...` import
throws "unable to resolve module" at bundle time.
**Why:** two independent resolvers — tsc for types, Metro/Babel for the bundle.
**How to apply:** when adding aliases, update BOTH tsconfig paths and the babel
module-resolver alias in lockstep.

**pnpm checks do run from `mobile/`** (commands in mobile/README.md); only
native builds and devices are unavailable here. Pure logic can be unit-tested with `node --test` importing `.ts`
directly (Node 24 strips types) if the module has only `import type` imports.
Tests must live outside `src/`: the release-source inventory throws on any
unexpected (e.g. `*.test.ts`) file under `src/`.

**Never send `token` in non-check-in POSTs to `/api/admin/event-checkin`.**
The server's default POST branch marks attendance for any body with `token`
and an unrecognised action, so new actions (badge printing) use other field
names so older servers reject them instead of checking someone in.
**Why:** a print request misread as a mark would silently record attendance.
**How to apply:** any new POST action on that endpoint; contract in
`mobile/PRINT-STATIONS.md`.

For the owner-approved single-badge model and explicit arrival/session scan
context, follow [Complex ticket session scope](complex-ticket-session-scope.md).
Legacy session-code behaviour must not redefine the current native contract.

Org switching post-login in v1 = sign out and back in (the cookie-based
tenant-switch flow is not used by mobile).

**Upgrading the Expo SDK** — not approved without an owner decision; if ever
needed, get the exact aligned dependency
versions from `expo@<sdk>/bundledNativeModules.json` (e.g. via
`unpkg.com/expo@54.0.35/bundledNativeModules.json`) as the authoritative pins (react, react-native, expo-* and RN community packages).
