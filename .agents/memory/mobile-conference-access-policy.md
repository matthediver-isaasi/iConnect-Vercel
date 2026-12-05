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

The approved agenda design includes a horizontally scrolling event-sponsor list
directly above the "View x tickets" button.

Speaker avatars should appear horizontally below the ticket button on the
agenda card, with names underneath and a clear left/right swipe affordance when
the row overflows. Complex events need event/session speaker context. Tapping
an avatar should show full name, email, job title, organisation and biography.

**Why:** The owner confirmed the sponsor strip works in the separate native
project and requested the complementary speaker row and profile interaction.

**Why:** The mobile product serves attendees as well as event staff; a shared
login must not turn attendee access into authority to administer admission.
Delegate pages should help a person find their own tickets and schedule, not
everything they purchased for other people.

**How to apply:** Reuse existing iConnect authentication and Role Access, enforce
desk permission on the server as well as navigation, and reflect revocation
during existing sessions without requiring a native rebuild. Preserve the
separate active mobile project's ownership of native UI/builds and give its
agent an early API contract when backend and native work must proceed together.
