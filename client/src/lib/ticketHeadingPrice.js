// Price shown on a collapsed ticket heading in the event editors.
export function ticketHeadingPrice(ticket, { isGroupLimited }) {
  return isGroupLimited || ticket.is_free ? "Free" : `£${ticket.price || "0.00"}`;
}
