// Only absent/null legacy values mean all. Unknown authored values fail closed.
export function normalizeEventEmailAudience(value) {
  if (value == null) return { mode: 'all', ticket_ids: [] };
  if (typeof value !== 'object' || Array.isArray(value)) return { mode: 'invalid', ticket_ids: [] };
  if (value.mode === 'all') return { mode: 'all', ticket_ids: [] };
  if (value.mode !== 'selected' || !Array.isArray(value.ticket_ids)
    || value.ticket_ids.some(id => typeof id !== 'string' || !id.trim())) {
    return { mode: 'invalid', ticket_ids: [] };
  }
  return { mode: 'selected', ticket_ids: [...new Set(value.ticket_ids)] };
}

export const emailAudienceTicketId = ticket => ticket._dbId || ticket.id || ticket._localId;

export function eventEmailAudienceError(value, tickets) {
  const audience = normalizeEventEmailAudience(value);
  if (audience.mode === 'all') return null;
  if (audience.mode === 'invalid') return 'Invalid ticket audience. Choose all tickets or select specific tickets.';
  if (!audience.ticket_ids.length) return 'Select at least one ticket.';
  const ids = new Set(tickets.map(emailAudienceTicketId));
  if (audience.ticket_ids.some(id => !ids.has(id))) return 'Selected tickets are missing or deleted. Review the ticket selection.';
  return null;
}

export function eventEmailMatchesBooking(email, booking, tickets = []) {
  const audience = normalizeEventEmailAudience(email?.ticket_audience);
  if (audience.mode === 'all') return true;
  if (audience.mode !== 'selected') return false;
  const id = booking?.ticket_class_id || booking?.ticketClassId;
  return !!id && audience.ticket_ids.includes(id) && tickets.some(ticket => emailAudienceTicketId(ticket) === id);
}

export function remapEventEmailAudiences(emails, references) {
  return emails.map(email => {
    const audience = normalizeEventEmailAudience(email.ticket_audience);
    if (audience.mode !== 'selected') return email;
    return { ...email, ticket_audience: { ...audience,
      ticket_ids: audience.ticket_ids.map(id => references[id] || id) } };
  });
}
