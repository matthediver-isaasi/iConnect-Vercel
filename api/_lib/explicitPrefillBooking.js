// Resolves an explicit ?booking_id= for public booking prefill. Event-email
// form links carry the booking ID of whichever booking table the event uses,
// so a multi-session (complex) event's link holds a complex_event_booking ID.
// Both lookups are tenant-scoped; callers still apply the public field
// whitelist before anything leaves the server.
//
// Returns { booking, eventTable } on success, { booking: null } when no row
// exists in either table, and { error } on a lookup failure.
// A malformed ID (invalid uuid syntax) is simply not a booking.
const isNotFound = error => error?.code === '22P02';

export async function findExplicitPrefillBooking(client, { tenantId, bookingId }) {
  if (!tenantId || !bookingId) return { booking: null };

  const simple = await client.from('booking').select('*')
    .eq('id', bookingId).eq('tenant_id', tenantId).maybeSingle();
  if (isNotFound(simple.error)) return { booking: null };
  if (simple.error) return { error: simple.error };
  if (simple.data) return { booking: simple.data, eventTable: 'event' };

  const complex = await client.from('complex_event_booking').select('*')
    .eq('id', bookingId).eq('tenant_id', tenantId).maybeSingle();
  if (isNotFound(complex.error)) return { booking: null };
  if (complex.error) return { error: complex.error };
  if (!complex.data) return { booking: null };

  const row = complex.data;
  return {
    booking: {
      ...row,
      // complex_event_booking names these differently; map them onto the
      // shared booking prefill vocabulary.
      guest_organisation_name: row.guest_organisation_name ?? row.attendee_organization ?? null,
      is_guest_booking: row.is_guest_booking ?? !row.member_id,
    },
    eventTable: 'complex_event',
  };
}
