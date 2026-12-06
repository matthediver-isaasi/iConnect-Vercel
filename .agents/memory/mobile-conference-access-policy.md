---
name: Mobile delegate and desk access boundaries
description: Product scope for shared delegate login and staff-only check-in functionality.
---

## Delegate badge presentation

The delegate ticket page must show the complete authored event badge when
available, not a separately designed native approximation. An ordinary QR
ticket remains a clearly labelled fallback, never evidence of a printed badge.
Native integration belongs to the existing separate delegate mobile project;
the retained staff-only checkout is not authority to build a replacement screen.

**Why:** The owner explicitly required full event branding/static artwork and
existing admission identity without granting delegates desk or print authority.

**How to apply:** Keep badge rendering optional to tickets/agenda and preserve
separate approval for live configuration, deployment and native/device work.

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

Survey answering must retain member-only identity even when Conference access
also permits a team account. An explicitly linked and currently eligible member
may be used; team status and client-supplied email/IDs never establish it.

**Why:** The owner explicitly required survey identity reconciliation without
granting member survey authority to staff-only accounts. A feedback `canView`
flag is not evidence that a member identity was authenticated.

**How to apply:** Preserve this boundary across questionnaire reads, submission
and retry recovery. Distinguish an unavailable identity lookup from a confirmed
guest, and do not claim hosted signed-in success based on unauthenticated probes
or synthetic authentication tests.

Native questionnaire compatibility tests must include sanitised, full persisted
builder configurations, not only hand-minimal supported questionnaires.

**Why:** An eligible two-question survey was rejected after authentication was
fixed because dormant builder defaults were mistaken for active dependencies.
Passing minimal synthetic manifests did not expose the live configuration gap.

**How to apply:** Distinguish verified inactive defaults from configured actions;
retain strict rejection of active or unknown dependencies. Test the shared
client/server assessor and authenticated assignment path against realistic
persisted shapes rather than bypassing compatibility checks to render a form.

## Event announcements and push

The owner has deferred deciding whether to use push notifications. Showing
announcement inbox content in the native app does not authorise resuming push
setup, requesting Expo credentials or changing native build ownership.

Announcements are a separate, manual parent-event channel, not private-chat
broadcasts or marketing. Sending requires an explicit grant; ordinary team,
administrator or Check-In status must not imply broadcast authority. Audiences
follow confirmed attendee ownership, not purchaser identity, with historical
announcements available to newly eligible delegates.

The owner clarified that announcement alerts must not arrive when the app is
closed. Use foreground-only in-app alerts as the conservative delivery default:
only while the app is visible and active, not backgrounded, locked or terminated.
Keep announcements available in the authenticated inbox independently of alerts.

**Why:** On 2026-12-06 the owner explicitly said, "I don't want pushes to arrive
when the user has the app closed." The Expo project-ID investigation must not
drive a native build/account migration for an unwanted background-alert feature.

**How to apply:** Prefer authenticated foreground realtime signals or polling
with app-lifecycle cleanup and an inbox refresh on resume. Do not expose private
announcement tables directly. Keep the existing optional Expo sender disabled;
do not request push credentials or change build ownership for foreground alerts.
Any later remote-push activation needs a new explicit owner decision, existing
project verification, scoped opt-in/revocation and successful worker readiness.
Keep migrations, deployments, real sends and native builds separately approved.
