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

Speaker email is authorised for the authenticated delegate's event/session
profile, not for publication in the public speaker catalogue. Complex-event
speaker aggregates must not reveal speakers from tracks/days absent from that
delegate's permitted agenda.

**Why:** The owner approved backend work for full native speaker profiles while
the separate mobile project builds the UI; the existing public profile omits email.

**How to apply:** Keep contact details within attendee-owned agenda access and
preserve a usable agenda/tickets view when optional speaker discovery fails.

## Event support messaging

The owner wants a private event/member support conversation between delegates
and event staff, with live updates and named staff responders. In the first
version any tenant team member may respond; there is no staff assignment step.

The web entry uses the Check-In Dashboard's event-finding experience before
opening a separate inbox. Native staff entry is a small unanswered-chat card
above the checked-in count. Delegate entry is Help beside Back at the bottom
of the agenda.

**Why:** The owner explicitly requested concurrent main-app backend/web work and
separate native implementation, while retaining one thread per member.

**How to apply:** Give the native agent an early shared contract. Treat messaging
authority independently from permission to scan/admit attendees, and do not let
ordinary delegates read other members' conversations.

Dual staff/delegate accounts must retain both messaging modes when they have
an eligible linked member identity and their own confirmed event registration.
Staff status alone must never establish delegate eligibility.

**Why:** The owner explicitly confirmed the app must support people who are
both staff and delegates, without automatically granting delegate access to
every staff account.

**How to apply:** Resolve only verified current identity/member relationships,
retain member access restrictions and event-attendee ownership, and keep staff
and delegate permissions independent.

## Event announcements and push

Announcements are a separate, manual parent-event channel, not private-chat
broadcasts or marketing. Sending requires an explicit grant; ordinary team,
administrator or Check-In status must not imply broadcast authority. Audiences
follow confirmed attendee ownership, not purchaser identity, with historical
announcements available to newly eligible delegates.

Push is optional, explicitly opted in for the current account/tenant/session,
and must carry only a generic signal, never private event or message content.
The existing native Expo project is authoritative. Do not replace it or
interpret a public project ID as a sender credential.

**Why:** The owner's announcement brief requires an independent inbox-only
rollout and separately approved push/native activation.

**How to apply:** Require literal scoped capability flags, durable consent,
revocation and worker readiness before enabling registration. Keep migrations,
credentials, deployments, real sends and native builds separately approved.
Provider acceptance is not delivery/read; uncertain Expo submissions must not
be blindly resent because Expo offers no publication idempotency key.
