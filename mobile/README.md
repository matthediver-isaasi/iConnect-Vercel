# iConnect Check-In

## Delegate rendered badge handoff

See [DELEGATE-BADGE-PREVIEW.md](DELEGATE-BADGE-PREVIEW.md) for the read-only
Conference capability, request/status types and synthetic PNG fixtures.
No replacement delegate UI, native dependency or native build was added here.

Existing standalone Expo / React Native staff check-in app, isolated from the
Vercel website. Online only; no offline queue. Its existing login, organisation
selection, event/session selection, QR scanner, attendee details, mark/undo and
10-second attendance counter have not been redesigned.

**Badge printing (Print Stations)** has been added before first release: a
Print Station step after event/session selection, a station bar with
**Change** on the scanner, desk station QR scanning, and a separate badge
status panel (Retry / Reprint / Print badge / Choose another station) under
the check-in result. The app never contacts printers directly. See
[PRINT-STATIONS.md](PRINT-STATIONS.md) for the server contract. The matching
server endpoints were **not** in this repository when the app was written;
against a server or event without badge printing, the print screens are
skipped and the app behaves as before. The matching server endpoints are now
present in this repository's backend source (see the verification record);
whether they are deployed on `iconn.app` must still be checked by the owner.

**Privacy and support links** appear on the login screen and the event list
(after sign-in). They open the public pages
`https://iconn.app/checkin-app/privacy` and
`https://iconn.app/checkin-app/support` in the system browser. These URLs are
fixed in `src/config.ts`, independent of the API base URL, and are served by
the website as static, sign-in-free pages on the apex domain only.

## Release status: preparation only — NOT ready to submit

The intended iOS distribution is **Unlisted App Store distribution**, not public
search, ad-hoc provisioning or an Expo Go installation. After **both** App Review
and Apple's separate unlisted approval, clients install the standalone app from
an App Store link, without Expo Go or registering device IDs. Anyone with that
link can download it; authenticated tenant/staff permissions still control use.

No signed build, TestFlight pilot, physical-device test, Apple submission,
approval or final installation link is claimed by this preparation.

Publishing is planned from a **separate mobile-only Replit project**, not this
website repository. Start with:

- [Owner checklist, publishing safeguards and step-by-step walkthrough](release/OWNER-CHECKLIST.md)
- [Draft metadata, privacy audit and reviewer handoff](release/APPLE-REVIEW.md)
- [Local evidence and physical-device test record](release/VERIFICATION.md)

## Local setup / checks

Use **pnpm 10.26.1** (pinned in this subproject). This is a separate install root:
there is no root pnpm workspace. Do not convert the website's package manager.
SDK **54**, React **19.1.0** and React Native **0.81.5** are retained. Use a
Node runtime supported by SDK 54; local verification records its actual runtime
and is not proof of the remote builder's runtime.

```sh
cd mobile
pnpm install --frozen-lockfile
pnpm run typecheck
CI=1 pnpm exec expo install --check
pnpm exec expo config --type public
node --test scripts/release-source.test.mjs tests/print-station.test.mjs
```

The website-side check for the public privacy/support pages runs from the
repository root: `npm run test:checkin-app-pages`.

Development previews must use a configured mobile workflow / device preview.
This legacy subproject is not yet a registered mobile artifact; the website's
Run workflow is unchanged. Do not assume its web preview is a native preview.
The iOS camera flow requires a physical device. Current stock Expo Go
compatibility must be checked separately; do not upgrade SDKs just to prepare a
release.

### Backend and authentication

`EXPO_PUBLIC_API_BASE_URL` defaults to the existing intended production target,
`https://iconn.app`, matching `.env.example` and the retained legacy production
profile. The earlier source fallback to `dev.iconn.app` conflicted with those
settings; it is now consistent. This is **not** evidence that production mobile
endpoints are deployed or ready. Verify that before building. A development
override may use an isolated approved test backend.

`EXPO_PUBLIC_*` values are embedded in the bundle and are **not secrets**.
Never put Apple/Expo credentials, service keys or reviewer passwords in them.
Do not copy the website's environment into the mobile project.

- Login: `POST /api/auth/mobile-login`; multi-organisation login asks for a
  selection and repeats login with `tenantId`.
- Existing opaque bearer session is stored with user/tenant metadata in
  `expo-secure-store`; passwords are not persisted (temporarily held in memory
  during organisation selection).
- Requests use `Authorization: Bearer …`; server expiry and permissions remain
  authoritative. `401` handling returns to login.
- Event operations use `/api/admin/event-checkin`. The selected event/session
  sets context/counters; the scanned token resolves its own event/session.
  Do not assume the picker restricts which same-tenant code can be resolved.
- Badge printing uses the same endpoint and bearer session (contract in
  [PRINT-STATIONS.md](PRINT-STATIONS.md)). The chosen Print Station is stored
  in SecureStore per organisation and event; it is not a credential and is
  kept after sign-out so a shared desk device stays on its station.
- Sign out clears local credentials then attempts server revocation. If offline,
  server revocation may not complete; this is not an offline attendance mode.
- To switch organisations, sign out and sign in again.

## Publishing boundaries

Use the **supported Replit Expo Launch flow**, subject to the blockers in the
owner checklist. Do not revive the old manual CLI build/submit instructions.
`eas.json` is retained as historical configuration, not an Expo Launch input;
its internal profiles are not a client installation solution. Obsolete CLI
build shortcuts have been removed.

`app.json` stays static. Name `iConnect Check-In`, bundle ID `app.iconn.checkin`,
scheme and tablet support are preserved. Build number `1` is only an initial
local value: compare App Store Connect history before the first authorized
build and verify the final signed number. The invalid placeholder project ID
was removed, **not replaced with a guessed account/project**.
Camera-only permissions and HTTPS transport are explicit in static configuration;
the signed binary still needs independent permission/transport verification.

**Do not launch from this mixed website repository yet.** Expo Launch archives
the publishing fork, not just `mobile/`, and ignores `.easignore` and
`.replitignore`. `.vercelignore` protects Vercel only. A narrow asset glob does
not protect the publishing source archive.

For an inspectable local-only source candidate, run from the repository root:

```sh
node mobile/scripts/release-source.mjs
# Optional: write once to an ignored directory; refuses an existing output.
node mobile/scripts/release-source.mjs --write
```

This allowlists only required mobile source/config/lockfile and known images,
rejects symlinks/unexpected source files/private-key signatures, and hashes
each file. It excludes environment files, tenant exports, backend files,
operational evidence, credentials, dependencies and recovery data. It does
**not** certify an actual Launch archive or scan for every possible secret.
Inspect content before any transfer. The output is a handoff source candidate,
not a new app, a signed binary or permission to upload.

## Artwork

`app.json` points at `assets/icon.png` (app icon) and `assets/splash.png`
(splash). Both are the **owner-supplied artwork** (3 December 2026): the
pink iConnect mark on black as a 1024×1024 opaque PNG (no transparency, square
corners), and the iConnect event check-in photo (1024×1536, opaque) shown
with `cover` on `#211E1E`, so it fills iPhone and iPad screens and crops the
edges rather than adding bars. Confirm the launch appearance on a real iPhone
and iPad. Android `adaptive-icon.png` and `favicon.png` are still
placeholders (Android publishing is a later step). Do not manufacture device
screenshots or expose real attendee records.
