import { resolveBookingSessions } from './complexTicketScope.js';

/** Match attendance only against entitlements for THIS session. Never combine
 * one ticket's days with another ticket's tracks. Legacy untyped coverage keeps
 * its existing semantics; missing/corrupt discovery is an error, not absence.
 */
export async function scopeComplexAttendanceBookings(db, tenantId, eventId, sessionId, bookings) {
  if (!sessionId) throw new Error('Complex attendance requires a session');
  const scoped = await resolveBookingSessions(db, tenantId, bookings, { programme: true });
  if (bookings.some(b => b.event_id !== eventId || scoped.programmes[b.id]?.status !== 'ready')) {
    throw new Error('Complex attendance ticket coverage is unavailable');
  }
  return bookings.filter(b => scoped.sessions[b.id]?.some(s => s.id === sessionId));
}
