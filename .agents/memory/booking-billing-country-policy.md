---
name: Booking billing country defaults
description: Approved country defaults for standard unified booking billing and funnels.
---

Standard Unified Booking billing drafts, as well as funnel billing drafts, default a missing country to United Kingdom. This is a booking-local default only; shared invoice address drafts remain blank.

**Why:** The owner explicitly chose United Kingdom rather than a blank default when standard booking country choices were extended beyond funnels.

**How to apply:** Apply the default when creating a billing draft or selecting another invoice customer, not after an explicit country clear. Preserve saved ISO codes, aliases and unknown nonblank values unless the customer chooses a replacement. Do not migrate or update member or organisation addresses, or change billing eligibility.
