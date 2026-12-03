# Apple metadata, privacy audit and reviewer handoff

**Draft, not submitted.** Owner approval and actual release-build evidence are
required. Privacy and support pages now exist and are filled with the owner's
answers (3 December 2026); they are live only after merge and website
deployment. The owner's icon and splash are in place. The owner reports the App
Store Connect record exists with manual release and Public distribution set
(Apple School Manager volume option off). No screenshots, reviewer account,
synthetic QR, build or submission exists, and none is authorized by this document.

## Proposed listing copy

**Name:** iConnect Check-In  
**Subtitle:** Event check-in for staff  
**Suggested primary category:** Business (owner to confirm)  
**Keywords:** event,check-in,staff,attendance,QR  
**Version:** 1.0.0, subject to existing App Store Connect history  
**Price/territories/copyright/seller/age rating:** owner to supply/approve

**Description draft**

> iConnect Check-In helps authorised staff manage arrival at their
> organisation's in-person events.
>
> Sign in with your existing iConnect staff account, select an organisation
> and event, and scan attendee check-in QR codes with your device camera.
> View attendee and ticket details, mark arrivals, undo a check-in with a
> reason, and monitor arrival totals. Multi-session events include session
> selection. Where an organisation uses iConnect badge printing, choose or
> scan the desk's Print Station once and see each badge's print status
> separately from the check-in, with retry and reprint options.
>
> An existing iConnect account with check-in permission and an internet
> connection are required. This is a staff operations app, not an attendee
> registration or ticket-purchasing app. There is no offline scanning queue.

Do not claim public account creation, offline support, ticket sales, Apple
endorsement, restricted downloading or an approved unlisted link.

### URLs and branding — release blockers

| Requirement | Current state / acceptance |
| --- | --- |
| Support URL | **Page written**: `https://iconn.app/checkin-app/support` (static, no sign-in, apex domain only). Covers support contact, sign-in, organisation choice, camera permission and re-enabling it in iOS Settings, internet requirement, badge printing and lost devices. Support email `hello@isaasi.co.uk` and response time (within two UK working days) **filled** (3 Dec 2026). Owner checks the page loads on a phone without signing in once deployed. |
| Privacy URL | **Page written**: `https://iconn.app/checkin-app/privacy`, based on the source inventory below. **Filled** (3 Dec 2026) with the owner's answers: isaasi Ltd and registered address, privacy contact, roles, Vercel (USA) and Supabase (Frankfurt) only with transfer safeguards, retention for attendance/print records and logs, UK GDPR/ICO, last-updated date. Sign-in/security retention has no owner-defined period; the page describes what the code keeps and says it is not currently deleted automatically. Do not enter the URL until it is live. |
| In-app policy access | **Done in source**: "Privacy policy" and "Support" links on the login screen (before sign-in) and on the event list (after sign-in) open the two pages in the system browser. Confirm on a signed build. |
| Icon | **Owner-supplied** (3 Dec 2026): iConnect mark, 1024×1024 opaque PNG, no alpha, square corners. Confirm on the signed build's home screen. |
| Splash | **Owner-supplied** (3 Dec 2026): event check-in photo with iConnect logo, `cover` on `#211E1E`. Owner confirms launch appearance (edge cropping) on iPhone/iPad. |
| Screenshots | Not captured. Use actual candidate UI, synthetic data only; never fabricated proof or real attendee information. |

### Screenshot capture plan

Tablet support remains enabled, so iPad screenshots and testing are required.
Apple currently lists iPhone Dynamic Island medium-display screenshots
(e.g. **1206×2622** or **1179×2556** portrait) and **13-inch iPad**
(**2064×2752** or **2048×2732** portrait). Confirm sizes accepted by App Store
Connect at submission and follow device scaling rules. Include 1–10 images per
required size, PNG/JPEG without alpha. Capture in portrait to match app orientation.

Suggested sequence for each supported family:

1. Staff login (no entered credentials; no personal autofill).
2. Synthetic organisation/event selection.
3. Synthetic multi-session event/session selection.
4. Camera scanner with no real-world personal information in frame.
5. Resolved synthetic attendee and ticket details.
6. Synthetic marked attendance and counter (not real attendance evidence).
7. Print Station picker with synthetic station names and status.
8. Check-in result with a separate synthetic badge status (e.g. queued/printed).

Store raw captures, device/build details and owner approvals privately, outside
publishing source. A simulator capture can be a screenshot asset; it cannot
prove physical camera or signed-device behaviour.

## Source-based privacy inventory

Inspected mobile dependencies, fetch client, SecureStore, auth context, scanner,
attendee details, mobile login/logout, session creation and check-in service.
This is **not** a final App Privacy declaration or a backend-provider retention
audit. Apple's “collected” means transmitted off device and accessible beyond
servicing the request; purely on-device data differs. Disclose retained data
even if used only for app functionality. Confirm final App Store Connect
categories, linkage and purposes with the privacy owner.

| Flow / source evidence | Observed behaviour | Disclosure decision still required |
| --- | --- | --- |
| Login email/password (`AuthContext`, `api.ts`, mobile-login) | Sent over HTTPS; password retained only in memory for pending organisation selection. Backend verifies password hashes and updates login/lockout evidence. Logs include login email, tenant and success/failure. | Contact Info → Email, Identifiers → User ID and retained login/security evidence, linked to staff identity, app-functionality/security purpose. Do not call this “Data Not Collected.” Confirm password/request-body redaction at all providers. |
| Auth session (`storage.ts`, session backend) | Opaque bearer token + user/tenant metadata in OS secure storage; server session retained with expiry (default seven days). No app-level persisted password. | Server session rows expire after seven days and are deleted when presented after expiry or on sign-out. Account last-sign-in/failed-attempt fields are overwritten at each sign-in; member-level staff sign-ins can add login-evidence rows with no purge in code. Provider logs follow Vercel/Supabase retention. Keychain can survive reinstall; uninstall is not proof of server logout. Do not expose session values in evidence. |
| QR (`ScannerScreen`, `api.ts`) | Camera decodes QR on device. Only extracted token is sent in a GET query, then in mark/undo POST. No code to save/upload camera images, take photos or record audio. | QR token can identify an attendee/booking; review access logs/query-string retention. Do not assume “not collected” solely because camera frames stay local. No Photos/Videos or Audio collection found in app code. |
| Attendance (`checkinService`) | Server persists attendee arrival timestamp and actor label; undo persists reversal timestamp/actor/reason. Free-text reason is transmitted. | Identifiers + appropriate Usage Data / Other User Content categories, linked to staff/attendee records, app functionality. Retention follows the client organisation's policy and instructions (owner, 3 Dec 2026). |
| Attendee details / dashboard | API returns names/emails, booking/ticket/event/session data, dietary/allergy/accessibility details and flags; UI displays these in memory. Dashboard may return profile-photo URLs even though this component does not render photos. React Query is in-memory, no disk persistence configured. | Data downloaded for display is not automatically new collection from the device. Nevertheless explain existing backend processing and assess health/sensitive information (allergies/disability/flags), linkage and any returned/persisted use. Never blanket-claim no sensitive data. |
| Badge printing (`StationSelectScreen`, `ScannerScreen`, `api.ts`, `storage.ts`) | Downloads station names/descriptions, hub/printer status, queue counts and badge template names; sends the selected station ID with check-in and with retry/reprint/print requests. Reprint sends an optional free-text reason. The selected station ID/name is stored in SecureStore per organisation+event and survives sign-out. Job status (no badge contents) is polled while printing. The app does not receive badge render payloads and does not contact printers or hubs. | Reprint reason is staff-entered content retained server-side with actor/time/station (print audit). Confirm backend retention for print jobs and audit, which hold immutable attendee badge data. Station data is operational, not personal. |
| Network / providers | Native HTTPS fetch to configured API; backend database, hosting and logging services process requests. No direct advertising, analytics, location, contacts, IDFA, push or crash-reporting SDK integration found in mobile source. | Owner confirmed (3 Dec 2026) Vercel (server functions, Washington, D.C., USA) and Supabase (database, Frankfurt) are the only providers receiving app data or logs; log retention follows their plans. Still confirm the final native dependency graph. Source absence is not a guarantee about the signed binary or providers. |

**Provisional only:** observed operations serve app functionality, not advertising
or cross-company tracking. No tracking SDK was identified, so do not add an ATT
prompt speculatively; owner must confirm tracking answers after checking all
partners. Do not mark every hypothetical data category as collected either:
distinguish displayed backend data, retained uploads and provider telemetry.

### Camera and SDK manifests

- Camera purpose: “This app uses the camera to scan attendee check-in QR codes
  at the event door.” Request occurs in scanner, not login.
- Config now opts out of the camera plugin's unused microphone permission
  and Android audio recording. No microphone functionality was removed.
- `expo-camera`, `expo-secure-store`, Expo modules and React Native ship native
  code. Inspect included privacy manifests/required-reason API declarations
  and the aggregated **actual release archive** privacy report before upload.
  Local JS export is not privacy-manifest validation.
- SecureStore uses platform storage/crypto and HTTPS uses OS transport. No
  custom cryptography was found in application code. Owner must determine
  export-compliance classification and any required documentation from the
  final binary and Apple's questions. No exemption was asserted in app.json.
- No registration/account creation UI was found. Reassess Apple's account
  deletion rules if account creation is later added; staff access provisioning
  and privacy/data-rights support must be documented now.

## Reviewer access and isolated fixture brief

**Not provisioned.** Owner must approve an ordinary review account and fixture
tenant; do not create one in a real client tenant or bypass existing auth/RBAC.

1. Use a dedicated synthetic organisation, least-privilege staff role with
   `events.event-checkin`, one simple in-person event and one multi-session
   in-person event. Use valid dates/visibility and session eligibility so they
   appear in the normal picker. Add a second synthetic organisation only if
   needed to demonstrate organisation choice.
2. If badge printing is to be reviewed, add a synthetic event with printing
   enabled, a station whose hub is a test/mock hub (never a client printer)
   and its desk QR code. Otherwise state that printing is not enabled in the
   review tenant.
3. Create fictional attendee bookings with synthetic dietary/allergy/flag
   examples, a fresh QR, a checked-in QR and invalid/other-tenant/online-event
   negative cases. No real attendee QR token may be used.
4. Authorise test-only mark/undo explicitly and verify it cannot trigger real
   client messages, CPD, payments, reports or attendance side effects. Preserve
   the ordinary endpoint's tenant and role checks.
5. Deliver username/password **only** through Apple's App Review Information
   secure fields and an approved secure owner channel. Put synthetic QR fixture
   attachments/instructions in the review submission, never in public metadata,
   repository, build, screenshots with credentials, or chat.
6. Record who refreshes/maintains credentials and future-dated synthetic events
   through the review period, how reviewers can contact support, and how access
   is revoked after review. No automatic lockout bypass.

### Proposed Review Notes

> This final app is intended for **Unlisted App distribution**. Please do not
> treat it as intended for searchable public discovery. A separate unlisted
> distribution request will be submitted after this App Review submission.
>
> iConnect Check-In is for authorised client organisation staff performing
> in-person event operations. Anyone may download the binary if they obtain
> its eventual link, but only existing authenticated staff with check-in
> permission may access event data. There is no public sign-up, purchasing or
> offline mode.
>
> Use the demo credentials supplied in App Review Information. The owner will
> supply the synthetic organisation, simple event, multi-session event/session
> names and synthetic QR attachment before submitting these notes. Sign in,
> choose the supplied organisation if prompted, select an event/session,
> permit the camera and scan the provided QR from a second screen or printout.
> Review the attendee/event/session shown, mark attendance, scan again to
> observe already-checked-in status, and undo with a test reason. Select
> “Scan next” for another code; arrival counters refresh after operations.
> Sign out to switch organisation. All review records must be synthetic.
>
> An internet connection and camera-enabled iPhone/iPad are needed for the
> scan flow. If camera permission was denied, enable it in iOS Settings.
> No microphone or photo-library access is needed. If the supplied access or
> fixtures fail, contact the owner-provided review contact.

Replace the fixture-supply sentence with real **synthetic** fixture names before
submission. Do not submit these notes with missing access, missing QR codes or
blank contact details. Keep the version manually held until both approvals.

### Proposed unlisted-request rationale

> The app supports event door operations by staff of client organisations using
> iConnect. It is not useful to the general public: it requires a pre-existing
> authorised staff login and tenant check-in permission. Clients need a standard
> App Store installation link on managed or personally owned devices without
> registering device identifiers. Authentication, not secrecy of the link,
> protects event/attendee information.

Owner supplies actual audience size, regions, participating organisations and
business relationship details requested by Apple's form. Do not invent them.

## Official references (checked 30 November 2026)

- [App Privacy definitions](https://developer.apple.com/app-store/app-privacy-details/)
- [App Review Guidelines, including privacy policy](https://developer.apple.com/app-store/review/guidelines/)
- [Screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/)
- [Encryption/export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/)
- [TestFlight overview](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)
