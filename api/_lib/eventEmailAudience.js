import { normalizeEventEmailAudience, eventEmailMatchesBooking } from '../../shared/eventEmailAudience.js';

export async function loadEventEmailTickets(db, eventId, complex = false) {
  if (!complex) {
    const { data, error } = await db.from('event').select('pricing_config').eq('id', eventId).maybeSingle();
    if (error) throw error;
    return data?.pricing_config?.ticket_classes || [];
  }
  const tickets = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from('complex_event_ticket_class').select('id, name')
      .eq('complex_event_id', eventId).order('id').range(offset, offset + 499);
    if (error) throw error;
    tickets.push(...(data || []));
    if ((data || []).length < 500) return tickets;
  }
}

export async function eventEmailBookingEligible(db, email, booking) {
  if (normalizeEventEmailAudience(email?.ticket_audience).mode === 'all') return true;
  const tickets = await loadEventEmailTickets(db, email.event_id, email.is_complex_event === true);
  return eventEmailMatchesBooking(email, booking, tickets);
}

// One authoritative ticket read per scheduling pass, not one query per
// booking/configuration pair. Never cache across requests or delivery attempts.
export async function loadEventEmailAudienceMatcher(db, emails, eventId, complex = false) {
  const tickets = emails.some(email => normalizeEventEmailAudience(email?.ticket_audience).mode !== 'all')
    ? await loadEventEmailTickets(db, eventId, complex) : [];
  return (email, booking) => eventEmailMatchesBooking(email, booking, tickets);
}
