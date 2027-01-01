// Price shown on a collapsed ticket heading in Create Event and Edit Event.
export function ticketHeadingPrice(ticket, { isGroupLimited }) {
  return isGroupLimited || ticket.is_free ? "Free" : `£${ticket.price || "0.00"}`;
}
