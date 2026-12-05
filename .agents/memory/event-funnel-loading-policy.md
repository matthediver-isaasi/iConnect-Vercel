---
name: Event funnel loading and booking feedback
description: Owner-required stable step presentation and separate booking versus invoice progress.
---

Optional add-on and further-event steps should appear as complete content, not
successive fragments. Preserve the current modal dimensions while preparing
the next step, then resize once when its content is available.

Both midway and final checkout need a dimmed modal with clear progress while
places are being booked. Authoritative booking confirmation ends that mask
immediately, even if other refreshes are pending. Invoice raising/delivery has
its own progress and must never prolong the booking mask.

**Why:** The owner reported distracting repeated resizing as individual step
requests completed and explicitly distinguished booking progress from invoices.

**How to apply:** Include dependent event data and layout-affecting assets in
initial step readiness. Keep payment input, bank authentication and error
recovery usable; payment-provider success alone is not booking confirmation.
