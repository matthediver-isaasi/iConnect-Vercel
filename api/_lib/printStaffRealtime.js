// Live print updates for staff screens (Print Stations page, check-in screen,
// check-in dashboard). Callers have already checked tenant + capability
// (events.print-stations or events.event-checkin). The token's database role is
// `print_staff`, which can read only ids-only print_staff_signal rows for the
// one tenant + event named in the token (see 202712030001_print_staff_realtime.sql).
// It cannot be used against the REST API. Screens reload through HTTPS on a
// signal and keep a slow polling fallback, so a missed message is never lost data.
import { realtimeConfig, signHs256Jwt } from './printHubProtocol.js';
import { PrintError, UUID, eventTitle, eventTypeOf } from './printStations.js';

export const STAFF_REALTIME_TOKEN_TTL_SECONDS = 5 * 60;

export function issueStaffRealtimeSession({ tenantId, eventType, eventId, subject, scope }, config, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const exp = iat + STAFF_REALTIME_TOKEN_TTL_SECONDS;
  const accessToken = signHs256Jwt({
    iss: 'iconnect-print-staff', sub: `print_staff:${subject}`, role: 'print_staff', aud: 'print_staff',
    tenant_id: tenantId, event_type: eventType, event_id: eventId, scope, iat, exp,
  }, config.secret);
  return {
    supabaseUrl: config.url,
    apiKey: config.apiKey,
    accessToken,
    expiresAt: new Date(exp * 1000).toISOString(),
    refreshAfterSeconds: Math.floor(STAFF_REALTIME_TOKEN_TTL_SECONDS * 0.7),
    // Payload: { kind: 'job'|'station'|'settings', print_station_id, print_job_id } — ids only.
    subscription: { schema: 'public', table: 'print_staff_signal', event: 'INSERT', filter: `event_id=eq.${eventId}` },
  };
}

/**
 * Validates the event scope (must belong to the caller's tenant) and returns a
 * realtime session, or throws PrintError (503 REALTIME_UNAVAILABLE when the
 * environment has no realtime configuration — screens then keep polling).
 */
export async function staffRealtimeSession({ db, context, query, scope, env = process.env, now = Date.now() }) {
  const eventType = eventTypeOf(String(query?.eventType || ''));
  const eventId = String(query?.eventId || '');
  if (!eventType || !UUID.test(eventId)) throw new PrintError(400, 'eventId and eventType are required');
  const config = realtimeConfig(env);
  if (!config) throw new PrintError(503, 'Live print updates are not configured.', 'REALTIME_UNAVAILABLE');
  if ((await eventTitle(db, context.tenantId, eventType, eventId)) == null) throw new PrintError(404, 'Event not found');
  const subject = context.memberId ? `member:${context.memberId}` : context.tenantUserId ? `tenant_user:${context.tenantUserId}` : 'unknown';
  return issueStaffRealtimeSession({ tenantId: context.tenantId, eventType, eventId, subject, scope }, config, now);
}
