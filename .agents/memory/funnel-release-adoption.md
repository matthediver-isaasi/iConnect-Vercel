---
name: Funnel release adoption policy
description: Owner-approved automatic adoption of new production commits by funnel workers; when manual re-verification is still needed.
---
Production deploys no longer require manually updating `event_funnel_rollout.verified_release`; the authenticated production funnel workers adopt their commit automatically (owner-approved 2026-12-01).

**Why:** every deploy was pausing funnel checkout ~5 minutes after release until someone re-verified the commit, and the owner found this unworkable.

**How to apply:** don't tell the user to re-verify after a deploy. Manual action is still needed only when workers are disabled, verified_release is null, schema is incomplete, or a rollback happens within 10 minutes of being replaced. Redeploying an old Vercel deployment via API re-aliases production when it finishes; confirm the currently aliased production deployment (project targets.production / domain alias) before any redeploy, as the user may deploy other branches meanwhile.
