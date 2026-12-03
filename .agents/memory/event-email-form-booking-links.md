---
name: Event email booking-form links
description: Why event emails auto-append booking_id to booking-prefill form links, and the host restriction that comes with it.
---
Rule: event emails append the recipient's booking_id only to links on the tenant's own hosts (relative, custom domain incl. www, `{slug}.iconn.app`, `{slug}.{env}.iconn.app`) that target an active booking-prefill form linked to that event.

**Why:** a booking ID unlocks the public prefill payload (member/org details), so it is effectively a bearer key and must never be appended to third-party URLs. Missing tokens became blocking once logged-in viewer lookup started denying members whose sign-in email differs from the booking's attendee email.

**How to apply:** any new event-email send path must run the shared link augmentation after HTML formatting. Explicit booking_id prefill accepts both booking tables; it never bypasses form login.
