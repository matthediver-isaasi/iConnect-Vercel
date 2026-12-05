---
name: Mobile delegate and desk access boundaries
description: Product scope for shared delegate login and staff-only check-in functionality.
---

The mobile app is intended to serve both event staff and ordinary delegates.
Lacking Check-In Desk access must not prevent an otherwise eligible delegate
from authenticating or accessing the Conference destination.

The owner has extended Conference beyond the initial placeholder: personalised
welcome, today's own ticket QRs, all own registrations with event banners,
existing simple/complex agendas, and a persistent next-event/session bar across
delegate pages. Event-local time and existing light/dark styling are required.

The agenda should include a horizontally scrolling event-sponsor list directly
above the "View x tickets" button.

**Why:** The owner explicitly requested this placement in the native Conference
agenda, rather than a separate sponsor destination.

**Why:** The mobile product serves attendees as well as event staff; a shared
login must not turn attendee access into authority to administer admission.
Delegate pages should help a person find their own tickets and schedule, not
everything they purchased for other people.

**How to apply:** Reuse existing iConnect authentication and Role Access, enforce
desk permission on the server as well as navigation, and reflect revocation
during existing sessions without requiring a native rebuild. Preserve the
separate active mobile project's ownership of native UI/builds and give its
agent an early API contract when backend and native work must proceed together.
