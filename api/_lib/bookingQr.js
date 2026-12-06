import { loadTicketSessionScope } from './complexTicketScope.js';

export const QR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const qrError = (status, message, code = 'BOOKING_QR_UNAVAILABLE') => Object.assign(new Error(message), { status, code });
export function qrDbError(error) {
  if (error?.code === 'P0002') return qrError(404, 'Ticket or event not found', 'CHECKIN_NOT_FOUND');
  if (error?.code === '22023') return qrError(400, 'Valid scan context is required', 'INVALID_SCAN_CONTEXT');
  if (error?.code === 'PT409') return qrError(409, 'Ticket is not eligible for this scan context', 'CHECKIN_NOT_ENTITLED');
  return qrError(503, 'Ticket check-in is temporarily unavailable');
}
export async function bookingQrReady(db) {
  if (!db?.rpc) return false;
  const { data, error } = await db.rpc('complex_booking_qr_ready');
  if (error) {
    if (['42883', 'PGRST202'].includes(error.code)) return false;
    throw qrDbError(error);
  }
  return data === true;
}
export async function ensureComplexBookingToken(bookingId, tenantId, { db } = {}) {
  const { data, error } = await db.rpc('complex_booking_qr_prepare', { p_tenant: tenantId, p_booking: bookingId });
  if (error) throw qrDbError(error);
  if (typeof data !== 'string' || !/^[a-f0-9]{48}$/.test(data)) throw qrDbError();
  return data;
}
async function single(q) {
  const { data, error } = await q.maybeSingle();
  if (error) throw qrDbError(error);
  return data;
}
export async function scanTicketSessions(db, tenantId, eventId, ticketClassId) {
  try {
    return await loadTicketSessionScope({ db, tenantId, eventId, ticketClassId: ticketClassId || null,
      strict: true, allowTicketless: true });
  } catch {
    throw qrError(503, 'Current ticket session coverage could not be verified');
  }
}
/** Preserve staff speaker indicators; this is not a public speaker projection. */
export async function scanSpeakerMap(db, tenantId, eventId, sessionId, readSpeakers) {
  const map = new Map();
  if (!readSpeakers) return map;
  const ids = new Set();
  for (let offset = 0; offset < 10000; offset += 500) {
    let q = db.from('complex_event_session').select('id,speaker_ids')
      .eq('tenant_id', tenantId).eq('complex_event_id', eventId);
    if (sessionId) q = q.eq('id', sessionId);
    const { data, error } = await q.order('id').range(offset, offset + 499);
    if (error || !Array.isArray(data)) throw qrError(503, 'Speaker indicators could not be loaded');
    for (const s of data) for (const id of Array.isArray(s.speaker_ids) ? s.speaker_ids : []) ids.add(id);
    if (data.length < 500) {
      if (ids.size) for (const s of await readSpeakers([...ids], tenantId)) {
        const email = String(s.email || '').trim().toLowerCase();
        if (email) map.set(email, s.full_name || null);
      }
      return map;
    }
  }
  throw qrError(503, 'Speaker indicators exceed the safe limit');
}
export function parseScanContext(input = {}) {
  // sessionId alone is the historical dashboard filter, not an opt-in to the
  // new write contract. Only scanMode explicitly selects the new protocol.
  if (input.scanMode === undefined) return null;
  const { eventType, eventId, scanMode, sessionId } = input;
  if (!['simple', 'complex'].includes(eventType) || typeof eventId !== 'string' || !QR_UUID.test(eventId)
    || !['arrival', 'session'].includes(scanMode)
    || (scanMode === 'session' && (eventType !== 'complex' || typeof sessionId !== 'string' || !QR_UUID.test(sessionId)))
    || (scanMode === 'arrival' && sessionId !== undefined && sessionId !== null && sessionId !== '')) {
    throw qrError(400, 'Select General arrival or a valid session', 'INVALID_SCAN_CONTEXT');
  }
  return { eventType, eventId: eventId.toLowerCase(), mode: scanMode,
    sessionId: scanMode === 'session' ? sessionId.toLowerCase() : null };
}
export async function complexBookingIdentity(db, token, tenantId = null) {
  let q = db.from('complex_event_booking_checkin').select('*').eq('token', token);
  if (tenantId) q = q.eq('tenant_id', tenantId);
  return single(q);
}
/** Add explicit context to an already authorised/tenant-checked resolution. */
export async function resolveScanContext(db, resolved, context) {
  if (!context) return resolved;
  if (resolved.type !== context.eventType || resolved.event?.id !== context.eventId) {
    throw qrError(404, 'Ticket does not belong to the selected event', 'CHECKIN_EVENT_MISMATCH');
  }
  if (resolved.type === 'simple') return { ...resolved, scanContext: context };
  if (resolved.session && context.mode === 'session' && resolved.session.id !== context.sessionId
    && resolved.qrIdentity !== 'booking') {
    throw qrError(409, 'This session code belongs to a different session', 'CHECKIN_SESSION_MISMATCH');
  }
  const b = resolved.booking;
  if (!b || b.status !== 'confirmed') throw qrError(409, 'Ticket is not confirmed', 'CHECKIN_NOT_ENTITLED');
  const arrival = await single(db.from('complex_event_booking_checkin').select('*')
    .eq('tenant_id', resolved.tenantId).eq('complex_event_id', resolved.event.id).eq('booking_id', b.id));
  let session = null, attendance = arrival, entitled = true;
  if (context.mode === 'session') {
    session = await single(db.from('complex_event_session').select('*')
      .eq('tenant_id', resolved.tenantId).eq('complex_event_id', resolved.event.id).eq('id', context.sessionId));
    if (!session || session.is_online) throw qrError(404, 'In-person session not found', 'CHECKIN_NOT_FOUND');
    const sessions = await scanTicketSessions(db, resolved.tenantId, resolved.event.id, b.ticket_class_id);
    entitled = sessions.some(s => s.id === session.id);
    attendance = await single(db.from('complex_event_session_checkin').select('*')
      .eq('tenant_id', resolved.tenantId).eq('complex_event_id', resolved.event.id)
      .eq('booking_id', b.id).eq('session_id', session.id));
  }
  return { ...resolved, session, sessionEntitled: entitled, scanContext: context,
    checkedInAt: attendance?.checked_in_at || null, checkedInBy: attendance?.checked_in_by || null,
    alreadyCheckedIn: !!attendance?.checked_in_at, isOnline: !!resolved.event.is_online };
}

export async function complexBookingResolution(db, identity) {
  const booking = await single(db.from('complex_event_booking').select('*')
    .eq('tenant_id', identity.tenant_id).eq('event_id', identity.complex_event_id).eq('id', identity.booking_id));
  const event = await single(db.from('complex_event').select('*')
    .eq('tenant_id', identity.tenant_id).eq('id', identity.complex_event_id));
  if (!booking || booking.status !== 'confirmed' || !event) return null;
  return { type: 'complex', qrIdentity: 'booking', token: identity.token, tenantId: identity.tenant_id,
    booking, event, session: null, attendee: {
      first_name: booking.attendee_first_name, last_name: booking.attendee_last_name,
      email: booking.attendee_email, designation: booking.designation, buddy: !!booking.buddy,
      badge: booking.badge || null, dietary_selections: booking.dietary_selections || null,
      allergy_selections: booking.allergy_selections || null, accessibility_selections: booking.accessibility_selections || null,
      isSpeaker: false, speakerName: null, profile_photo_url: null,
    }, ticketClassName: booking.ticket_class_name, bookingReference: booking.booking_reference,
    isOnline: !!event.is_online, checkedInAt: identity.checked_in_at, checkedInBy: identity.checked_in_by,
    alreadyCheckedIn: !!identity.checked_in_at, sessionEntitled: true,
    scanContext: { eventType: 'complex', eventId: event.id, mode: 'arrival', sessionId: null },
  };
}
export async function mutateComplexScan(db, resolved, context, actor, operation = 'mark', reason = null) {
  if (!context) throw qrError(400, 'Select an arrival or session scanning mode', 'INVALID_SCAN_CONTEXT');
  const { data, error } = await db.rpc('complex_booking_qr_attendance', {
    p_tenant: resolved.tenantId, p_event: context.eventId, p_token: resolved.token,
    p_mode: context.mode, p_session: context.sessionId, p_actor: actor, p_operation: operation, p_reason: reason,
  });
  if (error) throw qrDbError(error);
  if (!data?.bookingId || typeof data.alreadyCheckedIn !== 'boolean') throw qrDbError();
  return data;
}
