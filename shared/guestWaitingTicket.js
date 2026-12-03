import { isPrivateTicket } from './ticketAudience.js';
import { ticketRoleAudienceAllowed } from './ticketRoleAudience.mjs';

// Guest waiting-list joins reuse the guest-booking audience rule: an
// unauthenticated visitor may only choose tickets with public visibility that
// are not private (selected members) or organisation-type restricted. Legacy
// simple tickets without visibility_mode use their is_public flag.
export function isGuestWaitingTicket(ticket) {
  if (!ticket) return false;
  if (isPrivateTicket(ticket) || ticket.organization_type_enabled === true) return false;
  return ticketRoleAudienceAllowed(ticket, { authenticated: false });
}

// Events without configured tickets fall back to the event-level rule;
// group events need the stored public-audience flag.
export function isGuestWaitingEvent(event) {
  return !!event && (!event.member_group_id || event.group_event_public === true);
}
