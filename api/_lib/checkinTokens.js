import crypto from 'crypto';
import { supabase } from './database.js';
import { loadFunnelSessionScope } from './eventFunnelSessionScope.js';
import { loadTicketSessionScope } from './complexTicketScope.js';

const defaultCheckinDatabase = supabase;

// A partial or failed list is not evidence that a confirmed attendee has no
// sessions. Strict callers must obtain the complete bounded result.
async function readCompleteCheckinRows(query) {
  const rows = [], seen = new Set();
  for (let offset = 0; offset < 10000; offset += 500) {
    const result = await query.range(offset, offset + 499);
    if (result.error || !Array.isArray(result.data)) throw new Error('Check-in scope could not be loaded completely');
    for (const row of result.data) {
      if (!row.id || seen.has(row.id)) throw new Error('Check-in scope changed during loading');
      seen.add(row.id); rows.push(row);
    }
    if (result.data.length < 500) return rows;
  }
  throw new Error('Check-in scope exceeds the safe batch limit');
}

export function generateCheckinToken() {
  return crypto.randomBytes(24).toString('hex');
}

/**
 * Resolve the public app base URL. Prefer the request host (so per-tenant
 * subdomains keep working), fall back to the configured app URL.
 */
export function getAppBaseUrl(req) {
  if (req) {
    const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (host) {
      return `${proto}://${host}`.replace(/\/$/, '');
    }
  }
  return (process.env.VITE_APP_URL || process.env.APP_URL || 'https://iconn.app').replace(/\/$/, '');
}

/** The staff check-in screen URL the QR encodes. */
export function buildCheckinUrl(token, req) {
  return `${getAppBaseUrl(req)}/EventCheckIn?token=${encodeURIComponent(token)}`;
}

/** Hosted QR PNG URL (safe to embed in email — not a data URI). */
export function buildQrImageUrl(token, req) {
  return `${getAppBaseUrl(req)}/api/public/checkin-qr?token=${encodeURIComponent(token)}`;
}

/** Human-readable label for who performed a check-in. */
export function getActorLabel(context) {
  if (!context) return 'unknown';
  if (context.tenantUserId) return `tenant_user:${context.tenantUserId}`;
  if (context.memberId) return `member:${context.memberId}`;
  return 'unknown';
}

/**
 * Ensure a simple booking has a check-in token, creating one if missing.
 * Returns the token, or null if the booking is ineligible (online or not
 * confirmed).
 */
export async function ensureBookingToken(bookingId, tenantId = null, options = {}) {
  const db = options.db || defaultCheckinDatabase;
  const strict = options.strict === true;
  if (strict && (!db || !bookingId || !tenantId)) throw new Error('Check-in identity unavailable');
  if (!db || !bookingId) return null;

  let query = db
    .from('booking')
    .select('id, event_id, status, check_in_token, tenant_id')
    .eq('id', bookingId);
  if (tenantId) query = query.eq('tenant_id', tenantId);

  const { data: booking, error } = await query.maybeSingle();
  if (error || !booking || booking.status !== 'confirmed') {
    if (strict) throw new Error('Confirmed registration unavailable');
    return null;
  }

  let eventQuery = db
    .from('event')
    .select('id, is_online')
    .eq('id', booking.event_id);
  if (strict) eventQuery = eventQuery.eq('tenant_id', tenantId);
  const { data: event, error: eventError } = await eventQuery.maybeSingle();
  if (strict && (eventError || !event)) throw new Error('Check-in event unavailable');
  if (!event || event.is_online) return null;

  if (booking.check_in_token) return booking.check_in_token;

  const token = generateCheckinToken();
  let update = db
    .from('booking')
    .update({ check_in_token: token })
    .eq('id', booking.id)
    .is('check_in_token', null);
  if (strict) update = update.eq('tenant_id', tenantId).eq('status', 'confirmed');
  const { data: updated, error: updErr } = await update
    .select('check_in_token')
    .maybeSingle();
  if (updErr || !updated) {
    let reread = db
      .from('booking')
      .select('check_in_token')
      .eq('id', booking.id);
    if (strict) reread = reread.eq('tenant_id', tenantId).eq('status', 'confirmed');
    const { data: fresh, error: readError } = await reread.maybeSingle();
    if (strict && (readError || !fresh?.check_in_token)) throw new Error('Check-in token could not be verified');
    return fresh?.check_in_token || null;
  }
  if (strict && !updated.check_in_token) throw new Error('Check-in token could not be verified');
  return updated.check_in_token;
}

/**
 * For a complex booking, return the in-person sessions the attendee is
 * registered for (via their ticket class's linked tracks), each with a
 * track name and the session details. Online sessions are excluded.
 */
export async function getComplexRegisteredSessions(complexEventId, ticketClassId, tenantId = null, options = {}) {
  const db = options.db || defaultCheckinDatabase;
  const strict = options.strict === true;
  const allowTicketless = options.allowTicketless === true;
  if (strict && (!db || !complexEventId || !tenantId)) throw new Error('Session check-in identity unavailable');
  if (strict) {
    const sessions = allowTicketless
      ? await loadTicketSessionScope({
          db, tenantId, eventId: complexEventId, ticketClassId: ticketClassId || null,
          strict: true, allowTicketless: true,
        })
      : await loadFunnelSessionScope({ db, tenantId, eventId: complexEventId, ticketClassId });
    return sessions.filter((session) => !session.is_online);
  }
  if (!db || !complexEventId) return [];
  const sessions = await loadTicketSessionScope({
    db, tenantId, eventId: complexEventId, ticketClassId: ticketClassId || null,
  });
  return sessions.filter((s) => !s.is_online);
}

/**
 * Ensure per-session check-in tokens exist for a complex booking. Returns an
 * array of { session, token, checked_in_at } for the in-person registered
 * sessions. Skips entirely (returns []) when no in-person sessions apply.
 */
export async function ensureComplexSessionTokens(complexBooking, tenantId = null, options = {}) {
  const db = options.db || defaultCheckinDatabase;
  const strict = options.strict === true;
  if (strict && (!db || !complexBooking?.id || !tenantId)) throw new Error('Session check-in identity unavailable');
  if (!db || !complexBooking?.id) return [];
  const complexEventId = complexBooking.event_id;
  const tid = tenantId || complexBooking.tenant_id;
  if (strict) {
    const { data: persisted, error } = await db.from('complex_event_booking')
      .select('id,event_id,ticket_class_id,status').eq('tenant_id', tid).eq('id', complexBooking.id).maybeSingle();
    if (error || !persisted || persisted.status !== 'confirmed' || persisted.event_id !== complexEventId
      || (persisted.ticket_class_id ?? null) !== (complexBooking.ticket_class_id ?? null)) throw new Error('Registered session scope changed');
  }

  const sessions = await getComplexRegisteredSessions(
    complexEventId,
    complexBooking.ticket_class_id || complexBooking.ticketClassId,
    tid, options
  );
  if (sessions.length === 0) return [];

  let existingQuery = db
    .from('complex_event_session_checkin')
    .select('id, session_id, token, checked_in_at')
    .eq('booking_id', complexBooking.id);
  if (strict) existingQuery = existingQuery.eq('tenant_id', tid).eq('complex_event_id', complexEventId).order('id');
  const existingRows = strict ? await readCompleteCheckinRows(existingQuery) : (await existingQuery).data;
  const existingBySession = {};
  for (const r of existingRows || []) existingBySession[r.session_id] = r;

  const result = [];
  for (const session of sessions) {
    let row = existingBySession[session.id];
    if (!row) {
      const token = generateCheckinToken();
      const { data: inserted, error } = await db
        .from('complex_event_session_checkin')
        .insert({
          tenant_id: tid,
          complex_event_id: complexEventId,
          booking_id: complexBooking.id,
          session_id: session.id,
          token,
        })
        .select('id, session_id, token, checked_in_at')
        .maybeSingle();
      if (error) {
        let reread = db
          .from('complex_event_session_checkin')
          .select('id, session_id, token, checked_in_at')
          .eq('booking_id', complexBooking.id)
          .eq('session_id', session.id);
        if (strict) reread = reread.eq('tenant_id', tid).eq('complex_event_id', complexEventId);
        const { data: fresh } = await reread.maybeSingle();
        row = fresh;
      } else {
        row = inserted;
      }
    }
    if (row) {
      if (strict && !row.token) throw new Error('Session token could not be verified');
      result.push({ session, token: row.token, checked_in_at: row.checked_in_at });
    } else if (strict) {
      throw new Error('Session token could not be saved');
    }
  }
  return result;
}
