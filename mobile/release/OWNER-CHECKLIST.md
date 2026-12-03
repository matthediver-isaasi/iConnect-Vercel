# Owner checklist — unlisted iOS release

Prepared 30 November 2026; updated 3 December 2026. **HOLD: no build,
submission or release authorized.** On 3 December 2026 the owner reported that
an Apple Developer account now exists and chose to publish from a **separate
mobile-only Replit project**. Later the same day the owner reported that the
App Store Connect app record now exists, with **Manually release this version**
set and App Distribution Methods set to **Public** (Apple School Manager volume
purchase option off). These are settings only: they do not authorize a build,
submission or release. All unchecked items below are outstanding, not implied
passes.

## What is done in code (3 December 2026)

| Item | State |
| --- | --- |
| Privacy policy page | `https://iconn.app/checkin-app/privacy`: written from the source audit and **filled with the owner's answers (3 December 2026)**; no placeholders remain (see below) |
| Support page | `https://iconn.app/checkin-app/support`: written; support email `hello@isaasi.co.uk` and "within two UK working days" response time filled (3 December 2026) |
| Public access | Static pages, no sign-in, served on `iconn.app`/`www.iconn.app` only, to browsers and crawlers; tenant sites and the apex landing page unchanged. Live only after this change is merged **and** the website is deployed |
| In-app privacy/support access | Links on the login screen and on the event list after sign-in |
| Backend endpoints | mobile-login, mobile-logout, event-checkin (incl. print actions) and Print Stations admin API **exist in source**. Deployment on `iconn.app` is **not verified**; the owner must check it |
| App icon / splash | **Owner's artwork in place** (icon 1024×1024 opaque; splash photo, `cover`). Check appearance on real devices |
| Mobile-only source copy | Regenerated and checked: 35 allowlisted files (see VERIFICATION.md) |

### Policy answers (owner-confirmed 3 December 2026)

Filled on the pages: provider isaasi Ltd (124–128 City Road, London, EC1V 2NX,
United Kingdom); privacy and support contact hello@isaasi.co.uk; response time
"within two UK working days"; client organisations control attendee/staff data
and isaasi Ltd processes it for them, while being controller of its own
service-security data and logs; providers Vercel (server functions in
Washington, D.C., USA) and Supabase (database in Frankfurt, Germany) only, with
the approved transfer-safeguard wording; UK GDPR / ICO wording; attendance,
undo and print records kept per the client organisation's retention policy;
server and hosting logs kept per Vercel and Supabase log retention; "Last
updated" 3 December 2026.

**Sign-in and security records** (owner had no defined period) were written
from the code, not invented: the account's last-sign-in time and failed-attempt
count/15-minute lock are stored on the credential record and overwritten at
each sign-in; for member-level staff, each successful mobile sign-in can also
create a member login-evidence row (time, organisation, method), and no code
deletes those rows; sign-in requests appear in server logs. The page states
that no fixed deletion period is set and these records are not currently
deleted automatically. If the owner later sets a period, update the page and
implement the deletion first. Whether the login-evidence table is installed
in production was not checked here.

Do not enter the URLs in App Store Connect until the pages are live.

## Owner walkthrough: mobile-only project → App Store Connect → Replit publishing

Every step below is an owner action. Stop at any step that does not match.

**A. Produce the reviewed source copy (in this website project, after merge)**

1. The privacy/support answers are filled (3 December 2026). Re-read both pages
   before continuing. (The owner's icon and splash are already in `mobile/assets/`.)
2. In the Shell, from the project root, remove any old copy and generate a new one:
   `rm -rf generated-artifacts/ios-release-source && node mobile/scripts/release-source.mjs --write`
   It prints a manifest of every file with its SHA-256. Expect about 35 files:
   `App.tsx`, `index.js`, `app.json`, `babel.config.js`, `package.json`,
   `pnpm-lock.yaml`, `tsconfig.json`, four `assets/*.png` and `src/**` only.
3. Open `generated-artifacts/ios-release-source/` and look through it. It must
   contain no `.env` files, keys, spreadsheets, exports, logs or website code.
   Download it (right-click the folder → Download).

**B. Create the mobile-only Replit project**

4. Create a new Replit project for the check-in app (an Expo / mobile app
   project). Name it, for example, "iConnect Check-In". Do not fork this website.
5. Replace its starter app files with the downloaded copy so the project root
   holds exactly the reviewed files (the copy's root becomes the project root).
   Keep only the platform's own hidden config files (for example `.replit`).
6. Check the project contains only mobile files: no `api/`, `client/`,
   `server/`, `.env*`, `attached_assets/`, spreadsheets, `.p8`/`.p12` keys or
   `.mobileprovision` files. Do not copy this project's secrets into it. Only
   set `EXPO_PUBLIC_API_BASE_URL` if it is `https://iconn.app` (it defaults to
   that anyway).
7. In that project's Shell run: `pnpm install --frozen-lockfile`,
   `pnpm run typecheck`, `CI=1 pnpm exec expo install --check`. All must pass.
   Open the app on your phone through the project's preview / Expo Go if
   offered, and check sign-in and the Privacy policy / Support links.

**C. Create the App Store Connect record (owner, in App Store Connect)**

8. **Done by owner (3 December 2026):** the app record exists. Confirm it uses
   the explicit App ID **`app.iconn.checkin`** and record its Apple app ID privately.
9. **Done by owner (3 December 2026):** App Store Connect app record created.
   Check platform iOS, name **iConnect Check-In** and bundle ID
   **app.iconn.checkin**.
10. **Done by owner (3 December 2026):** App Distribution Methods set to
    **Public**, with the Apple School Manager volume purchase option off. This
    is the required start for Apple's unlisted process, **not** permission to release.
11. **Done by owner (3 December 2026):** App Store Version Release →
    **Manually release this version**. Re-check it after every upload.
12. App Information / App Privacy: Privacy Policy URL
    `https://iconn.app/checkin-app/privacy`, Support URL
    `https://iconn.app/checkin-app/support`, only once both pages are live and
    complete. Answer App Privacy from APPLE-REVIEW.md with your privacy owner.

**D. Start Replit's App Store publishing from the mobile-only project**

13. In the **mobile-only** project (never this website project): Publishing →
    **Publish to the App Store**. Connect your Apple account inside that UI
    only. Choose the existing app record for `app.iconn.checkin` when offered.
14. Before confirming the build, check name, bundle ID, build number (`1`
    unless App Store Connect already has builds), and that the API is
    `https://iconn.app`. Stop if any differ or if the flow would release
    automatically.
15. After the build uploads, follow sections 4–5 below: TestFlight / device
    tests, App Review, then the unlisted request, keeping the manual hold.
    An uploaded build is not a release.

### Approvals still outstanding

- Deployment of the filled privacy/support pages on `iconn.app` (and a
  sign-in retention period, if the owner later wants one).
- Confirmation that production `iconn.app` serves the mobile and Print Station endpoints.
- Creation of the mobile-only project.
- Screenshots, listing copy, App Privacy and export-compliance answers.
- Reviewer staff account and synthetic event/QR fixtures.
- Each signed build, TestFlight pilot, App Review submission, unlisted request
  and the final manual release.

## 1. Resolve the publishing prerequisites

- [ ] Owner reported an account exists (3 December 2026). Confirm active Apple Developer Program membership, legal owner/team,
  accepted agreements and two-factor authentication on the owner's trusted
  device. No account purchase, enrolment, transfer or team change is authorized.
- [ ] Confirm Account Holder/Admin/App Manager access for App Store Connect
  distribution and release controls; verify certificate/profile permissions
  required by Launch with the team's administrator.
- [ ] Owner reports the App Store Connect record now exists (3 December 2026)
  with manual release and Public distribution set. Confirm it is for
  **app.iconn.checkin**; record its numeric Apple app ID and team ID in a private
  release record. Verify name, version/build history, current visibility,
  countries, price and any prior private distribution.
- [ ] If already privately distributed through Apple Business/School Manager,
  STOP: Apple requires a new record to switch public/private. Do not invent
  a replacement bundle ID or change developer accounts; obtain a separate
  owner decision. If already public, report that exposure: manual hold of a
  new version cannot make the existing version unlisted retroactively.
- [ ] Confirm supported **Expo Launch** handling of this legacy nested SDK 54
  app and the intended Apple-side unlisted process before starting anything.
  There is no registered mobile artifact / verified Launch project here.
  Replit's guided upload flow does not itself grant unlisted status. Current
  documentation does not establish end-to-end unlisted support for this
  legacy project: treat compatibility as unresolved, not an invitation to
  fall back to manual CLI submission.
- [ ] Where the supported flow permits it, select **Use existing** for the
  verified Expo project and Apple app. Confirm the non-secret project UUID
  and owner from that authenticated flow, then record only verified linkage
  in static config if required. No ID was available to fill during preparation.
- [ ] If a multi-artifact migration or dedicated mobile-only publishing project
  is required, approve it separately. Port the **existing** app, not a redesign
  or a new identity. Preserve the Vercel website and production API. This
  preparation did not migrate the website or create a replacement application.

## 2. Protect publishing contents before any upload

- [ ] Do not upload this mixed monorepo as-is. Launch's app directory is a build
  root, **not** the archive boundary. It uses fixed exclusions, not
  `.easignore`, `.gitignore`, `.vercelignore` or `.replitignore` as an
  owner-defined mobile upload allowlist.
- [ ] Inspect `node mobile/scripts/release-source.mjs` and its manifest.
  Optionally use `--write` to create `generated-artifacts/ios-release-source`.
  It refuses an existing destination to prevent stale files merging in.
- [ ] Content-review that mobile-only candidate before transferring it into
  an approved supported publishing boundary. Do not transfer `.env*`, Apple
  keys/profiles, tenant spreadsheets, private operational files, exports,
  logs, release credentials or the source repository's history.
- [ ] Independently inspect the actual publishing fork/archive contents or
  obtain the supported publisher's explicit content-boundary evidence. Match
  approved source hashes and lockfile. A local candidate is not proof of what
  Launch will upload. Stop if this cannot be verified.
- [ ] Verify the source checkpoint used by Launch. It uses published Replit
  source; this task fork is **not** that published checkpoint. Any required
  source publishing must be separately authorized after merge and must not
  replace the existing Vercel deployment or accidentally publish private files.
  Do not follow a generic “publish the backend first” tutorial here: this app
  reuses an existing external backend.
- [ ] Keep recovery outside publishing payloads. The pre-change package
  manifest is retained under `.local/recovery/iconnect-mobile-release/`;
  `.local` is excluded by Launch's fixed rules and its exact recovery path is
  also excluded for the existing web publishers. Recovery must survive handoff.

## 3. Verify backend, build settings and owner-approved materials

- [ ] Confirm `https://iconn.app` is still the owner-approved production API,
  and mobile-login/mobile-logout/event-checkin routes are deployed. A prior
  code comment reported missing production routes; no live readiness claim
  was made here. Verify unauthenticated rejection and authorized synthetic
  staff access without exercising real event attendance.
- [ ] Confirm the Print Station server endpoints in
  [PRINT-STATIONS.md](../PRINT-STATIONS.md) are deployed to the approved API
  and match that contract exactly (they were not present when the app screens
  were written). In particular, print actions must never accept `token` as a
  mark. If the backend is not ready, the app skips printing; decide whether
  the first release waits for it.
- [ ] Inspect the effective Launch environment: `EXPO_PUBLIC_API_BASE_URL`
  must resolve to the approved production target. `eas.json` environment
  values are **not used by Launch**. Do not inherit a development `.env`.
- [ ] Preserve name, bundle ID, scheme, orientation, tablet support and
  authentication. Compare `1.0.0` and initial local build number `1` with
  actual App Store Connect history; choose a unique increasing build number
  before building if any build already exists.
- [ ] Apple currently requires **Xcode 26+ / iOS 26 SDK+** uploads (since
  28 April 2026) and deployment target iOS 13+ (since 9 September 2026).
  Inspect actual Launch build image/SDK logs; SDK 54 in package.json alone
  proves neither compliance nor incompatibility. No SDK upgrade is approved.
  If the builder cannot satisfy Apple, stop and obtain a scoped upgrade decision.
- [x] Owner supplied the branded 1024×1024 opaque icon and splash
  (3 December 2026). Still check both on real iPhone/iPad builds.
- [x] Privacy/support page answers filled (3 December 2026).
- [ ] Deploy the website and open both URLs on a phone without signing in.
- [ ] Provision a synthetic event with badge printing on, at least two Print
  Stations with paired test/mock hubs, a printable desk QR code per station and
  a station-required setting; run the Print Station rows in
  [VERIFICATION.md](VERIFICATION.md). Never use a live client desk or printer.
- [ ] Capture real iPhone **and iPad** screenshots from the release candidate,
  using only synthetic accounts and attendees. Complete the shot list in
  [APPLE-REVIEW.md](APPLE-REVIEW.md).
- [ ] Approve description, subtitle, category, age-rating answers, copyright,
  support and privacy URLs. Confirm seller details and EU trader obligations
  for selected territories. Do not invent a business address or price.
- [ ] Approve privacy answers from actual backend retention and final binary
  SDK/privacy-manifest evidence. Resolve encryption/export compliance; no
  `usesNonExemptEncryption: false` assertion was guessed in configuration.
- [ ] Provision owner-approved, ordinary least-privilege reviewer staff access
  and isolated fixtures through secure channels. No permanent bypass.

## 4. Owner-authorized build and temporary pilot

Only after the previous gates and explicit approval of any charges:

1. Use the supported Replit **Publishing → Start publishing to the App Store**
   / **Expo Launch** flow in an approved, content-reviewed project boundary.
   Connect accounts within the trusted publishing UI, not source or chat.
2. Verify the selected existing Expo project, Apple team, app identity,
   certificate/profile, build number, API environment, SDK/toolchain and
   source checkpoint. Stop if the UI cannot preserve these or the required
   release hold. Do not improvise manual CLI commands.
3. Only the owner may authorize starting the signed build/upload. An uploaded
   build in App Store Connect is not a public release or unlisted approval.
4. Use TestFlight if approved and available. Internal/external eligibility and
   Beta App Review differ; external testers may need Beta App Review. A
   TestFlight build expires after **90 days**; it is not permanent client
   distribution and requires TestFlight, though not Expo Go or device IDs.
5. Complete the physical iPhone/iPad matrix in [VERIFICATION.md](VERIFICATION.md).
   Record exact build, OS/device, tester, date and result, not just “works.”
   Do not use a live client event to test mark/undo.

## 5. Submit for review without becoming publicly searchable

Apple's required order is: final app ready → submit to App Review → request
unlisted distribution → verify both approvals → owner releases.

1. In App Store Connect **Pricing and Availability → App Distribution Methods**,
   select **Public**, not Private. Public is the required starting *setting*
   for Apple's unlisted process; it is **not permission to release publicly**.
2. In the version's **App Store Version Release** section select and save
   **Manually release this version**. Verify it after any tooling changes.
   Disable automatic release; do not use a scheduled release date or pre-order.
3. Complete all metadata, privacy, export compliance, reviewer account and
   synthetic QR instructions. Add the explicit unlisted intention to Review
   Notes (draft in APPLE-REVIEW.md).
4. The owner submits the final, tested app to **App Review**. Do not submit
   a beta/incomplete app just to request a link.
5. After it is submitted, the owner requests unlisted distribution using
   [Apple's request form](https://developer.apple.com/contact/request/unlisted-app/).
   A TestFlight upload alone does **not** satisfy Apple's App Review prerequisite.
6. Keep the app on manual hold, including **Pending Developer Release** if
   App Review approves first. Do **not** press **Release This Version** while
   unlisted approval is pending or rejected. Approval emails alone do not
   prove the distribution setting has changed.
7. Independently verify App Review approval **and** Apple's unlisted approval;
   confirm **Unlisted App** in Pricing and Availability and the generated
   App Store link. Record redacted evidence in the private release record.
8. Only with separate owner authorization, manually release. Verify the link
   installs the standalone app on a fresh supported device and that a
   non-staff user cannot access event data. Check it is absent from search
   and other public discovery surfaces. Do not promise private-link secrecy.

If approval is declined, keep held and address Apple's response; never silently
switch to searchable public distribution, private-business distribution or ad-hoc.

## 6. Client installation and updates (after release only)

- Share the **verified Apple-generated link**, plus the supported device/OS,
  network requirement, staff sign-in and organisation-selection instructions.
  No final link exists in this handoff.
- Client opens the link on an iPhone/iPad, installs through the App Store and
  signs in using authorised staff credentials. No Expo Go, TestFlight or UDID
  registration is required for the approved released unlisted app.
- Explain camera permission; denied users can enable it in iOS Settings.
  To change organisation, sign out and sign in. No offline scanning queue.
- Publish a verified support contact and privacy policy, provide loss-of-device
  / account revocation assistance, and rotate/revoke reviewer access after review
  under an owner-approved process.
- Updates still need a new supported signed build, unique build number, testing
  and normal Apple review/release. Apple says future versions remain unlisted;
  verify the setting and release controls every time. Do not promise unattended
  updates or treat an earlier approval as approval of new app behaviour.

## Current decision record

| Item | State |
| --- | --- |
| Apple team/account access | Owner reports account exists (3 Dec 2026); roles/agreements unverified |
| Apple app record / build history | Record exists (owner, 3 Dec 2026); manual release set; distribution Public, Apple School Manager volume option off; no builds |
| Publishing boundary | Owner chose a separate mobile-only Replit project; not yet created |
| Expo project UUID / owner / legacy Launch support | Unverified; placeholder removed |
| Support/privacy pages and in-app links | Written and filled with owner answers (3 Dec 2026); sign-in retention stated from code (no fixed period); live only after merge + deploy |
| Artwork | Owner-supplied icon and splash in place; device appearance not checked |
| Screenshots | Not captured |
| Reviewer access and synthetic event/QR fixtures | Not provisioned |
| Production authenticated readiness | Not tested |
| Mobile + Print Station server endpoints | Present in backend source (3 Dec 2026); deployment on iconn.app not verified; synthetic stations not provisioned |
| Signed build / TestFlight / physical devices | Not performed |
| App Review / unlisted request / approval | Not submitted / not approved |
| Release / final client install link | Not available |

## Official sources checked 30 November 2026

Recheck at submission: product UI and Apple requirements can change.

- [Apple unlisted distribution and request order](https://developer.apple.com/support/unlisted-app-distribution/)
- [Apple Public/Private/Unlisted settings](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/set-distribution-methods/)
- [Apple manual release controls](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/select-an-app-store-version-release-option/)
- [Apple current upload requirements](https://developer.apple.com/news/upcoming-requirements/)
- [Replit supported upload flow](https://docs.replit.com/build/mobile-upload-ios)
- [Replit mobile app publishing](https://docs.replit.com/build/mobile-app)
- [Replit older-project migration](https://docs.replit.com/features/projects-and-artifacts/updating-projects-for-multiple-artifacts)
