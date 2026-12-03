---
name: Check-in iOS release authority
description: Distribution choice, release consent and privacy boundaries for the existing native check-in app.
---

The owner chose an unlisted standalone iOS installation link without device
registration. Do not substitute public search, ad-hoc provisioning, Enterprise,
Apple Business Manager enrolment, Expo Go or a replacement app.

**Why:** Clients need ordinary App Store installation without registering devices;
the link is not an access-control mechanism. Existing tenant/staff authentication
remains the security boundary.

**How to apply:** Prepare locally and hand off owner-controlled account, paid build,
review and release steps. Keep manual release enabled and never release while
either App Review or the separate unlisted approval is outstanding. Verify Apple's
current requirements again before submission. A preparation task does not authorize
publishing, account changes, SDK upgrades or live attendance operations.

A nested mobile build root is not evidence that only mobile source is uploaded.

**Why:** Expo Launch archives the publishing fork with fixed exclusions and does
not use project-authored EAS/replit ignore files as a source allowlist. This
repository also holds unrelated tenant exports and private operational material.

**How to apply:** Confirm the current publisher contract and inspect the actual
publishing boundary before any upload. Require separately approved isolation or
migration when needed; a local mobile-only source candidate is not archive evidence.

The owner chose (Dec 2026) to publish from a separate mobile-only Replit project
seeded from the allowlisted source copy, not from this website repository. The
app's privacy/support pages are static apex-only pages (`/checkin-app/privacy`,
`/checkin-app/support`) whose in-app URLs are fixed to iconn.app, not the API base.

**Why:** Launch archives the whole publishing fork; Apple needs public,
sign-in-free policy/support URLs reachable inside the app regardless of API overrides.

**How to apply:** Keep new mobile source files inside the release allowlist and
its tests; never generate the app icon — request the owner's file. Policy facts
only the owner knows stay as visible `[OWNER TO SUPPLY]` placeholders.

Owner policy answers were filled on 3 Dec 2026 (isaasi Ltd; Vercel + Supabase
only). Sign-in/security retention had no owner-defined period, so the page
describes what code keeps and says it is not automatically deleted.

**Why:** Policy text must match real behaviour; inventing a period would be false.

**How to apply:** If retention behaviour changes (e.g. a purge of login
evidence or expired sessions), update the privacy page in the same change.
