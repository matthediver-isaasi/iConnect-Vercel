import { loadTicketSessionScope } from './complexTicketScope.js';
/**
 * Funnel-only common authority for session QR and reminder targets.
 * Uses the shared ticket entitlement rule (shared/complexTicketSessionScope.js):
 * direct legacy links and junction links form one set, restricted tickets with
 * no tracks (or no days) grant nothing, common untracked sessions accompany a
 * selected track, and day-restricted tickets only cover their valid days in
 * the event timezone. Every read is complete or the call throws.
 */
export async function loadFunnelSessionScope({ db, tenantId, eventId, ticketClassId, timezone = null }) {
  return loadTicketSessionScope({ db, tenantId, eventId, ticketClassId, timezone, strict: true });
}
