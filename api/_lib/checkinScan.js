import {
  bookingQrReady, parseScanContext, resolveScanContext, mutateComplexScan,
  qrError, QR_UUID, ensureComplexBookingToken,
  scanTicketSessions,
  scanSpeakerMap,
} from './bookingQr.js';

async function conferenceRows(build) {
  const rows = [], seen = new Set();
  for (let offset = 0; offset < 10000; offset += 500) {
    const { data, error } = await build().order('id').range(offset, offset + 499);
    if (error || !Array.isArray(data)) throw qrError(503, 'Complete attendance data could not be loaded');
    for (const row of data) {
      if (!row.id || seen.has(row.id)) throw qrError(503, 'Attendance data changed; please refresh');
      seen.add(row.id); rows.push(row);
    }
    if (data.length < 500) return rows;
  }
  throw qrError(503, 'Attendance data exceeds the safe limit');
}

export async function scanOptions(db, tenantId, eventType, eventId) {
  if (!['simple', 'complex'].includes(eventType) || typeof eventId !== 'string' || !QR_UUID.test(eventId)) {
    throw qrError(400, 'Valid event type and ID required', 'INVALID_SCAN_CONTEXT');
  }
  const { data: event, error } = await db.from(eventType === 'complex' ? 'complex_event' : 'event')
    .select('id,title,is_online').eq('tenant_id', tenantId).eq('id', eventId).maybeSingle();
  if (error) throw qrError(503, 'Event could not be loaded');
  if (!event || event.is_online) throw qrError(404, 'In-person event not found', 'CHECKIN_NOT_FOUND');
  const ready = await bookingQrReady(db);
  const sessions = ready && eventType === 'complex' ? await conferenceRows(() => db.from('complex_event_session')
    .select('id,title,start_time,end_time,location,is_online').eq('tenant_id', tenantId)
    .eq('complex_event_id', eventId)) : [];
  sessions.sort((a, b) => String(a.start_time || '').localeCompare(String(b.start_time || '')) || a.id.localeCompare(b.id));
  return { bookingQrV1: ready, event: { id: event.id, title: event.title, type: eventType },
    modes: ready ? eventType === 'complex' ? ['arrival', 'session'] : ['arrival'] : [],
    sessions: sessions.filter(s => !s.is_online).map(({ is_online, ...s }) => s) };
}

/** A new-mode dashboard is one row per booking, never one per issued code. */
export async function scanDashboard(db, tenantId, context, deps, search = '') {
  const { data: event, error } = await db.from('complex_event').select('id,title,start_date,location,is_online')
    .eq('tenant_id', tenantId).eq('id', context.eventId).maybeSingle();
  if (error) throw qrError(503, 'Event could not be loaded');
  if (!event || event.is_online) throw qrError(404, 'In-person event not found', 'CHECKIN_NOT_FOUND');
  const bookings = await conferenceRows(() => db.from('complex_event_booking').select('*')
    .eq('tenant_id', tenantId).eq('event_id', event.id).eq('status', 'confirmed'));
  const options = await scanOptions(db, tenantId, 'complex', event.id);
  const session = context.mode === 'session' ? options.sessions.find(s => s.id === context.sessionId) : null;
  if (context.mode === 'session' && !session) throw qrError(404, 'In-person session not found', 'CHECKIN_NOT_FOUND');
  const covered = new Map();
  if (session) {
    for (const tc of new Set(bookings.map(b => b.ticket_class_id || null))) {
      const rows = await scanTicketSessions(db, tenantId, event.id, tc);
      covered.set(tc, rows.some(s => s.id === session.id));
    }
  }
  const attendance = await conferenceRows(() => {
    let q = db.from(session ? 'complex_event_session_checkin' : 'complex_event_booking_checkin')
      .select('*').eq('tenant_id', tenantId).eq('complex_event_id', event.id);
    if (session) q = q.eq('session_id', session.id);
    return q;
  });
  const byBooking = new Map(attendance.map(r => [r.booking_id, r]));
  const flagMap = await deps.flags({ tenantId, eventIds: [event.id] });
  const photos = await deps.photos(bookings.map(b => b.attendee_email), tenantId);
  const jobs = await deps.jobs(bookings.map(b => b.id));
  const speakers = await scanSpeakerMap(db, tenantId, event.id, session?.id, deps.speakers);
  const arrivals = await conferenceRows(() => db.from('complex_event_booking_checkin')
    .select('*').eq('tenant_id', tenantId).eq('complex_event_id', event.id));
  const tokens = new Map(arrivals.map(r => [r.booking_id, r.token]));
  const rows = [];
  for (const b of bookings) {
    const a = byBooking.get(b.id);
    const eligible = !session || covered.get(b.ticket_class_id || null) === true;
    if (!eligible && !a?.checked_in_at) continue; // retain attendance history after narrowing
    // Do not issue codes on a dashboard for events whose QR display is disabled.
    let token = tokens.get(b.id);
    if (!token) {
      try { token = await ensureComplexBookingToken(b.id, tenantId, { db }); }
      catch (err) { if (err.status !== 409) throw err; }
    }
    const email = (b.attendee_email || '').trim().toLowerCase();
    rows.push({ token: token || null, bookingId: b.id, sessionId: session?.id || null,
      session_title: session?.title || null, first_name: b.attendee_first_name, last_name: b.attendee_last_name,
      email: b.attendee_email, booking_reference: b.booking_reference, ticket_class_name: b.ticket_class_name,
      checked_in_at: a?.checked_in_at || null, checked_in_by: a?.checked_in_by || null,
      sessionEntitled: eligible, designation: b.designation, buddy: b.buddy, badge: b.badge,
      dietary_selections: b.dietary_selections, allergy_selections: b.allergy_selections,
      accessibility_selections: b.accessibility_selections, flags: flagMap.get(`${event.id}::${email}`) || [],
      isSpeaker: speakers.has(email), speakerName: speakers.get(email) || null,
      profile_photo_url: photos.get(email) || null, badgeJob: jobs.get(b.id) || null,
    });
  }
  const needle = typeof search === 'string' ? search.trim().toLowerCase() : '';
  return { bookingQrV1: true, event: { ...event, type: 'complex' }, scanContext: context,
    counts: { total: rows.length, attended: rows.filter(r => r.checked_in_at).length },
    sessions: options.sessions, tracks: [], attendees: needle ? rows.filter(r =>
      [r.first_name, r.last_name, r.email, r.booking_reference, r.session_title]
        .filter(Boolean).some(v => String(v).toLowerCase().includes(needle))) : rows };
}

export function createTicketScanning(deps) {
  async function withSpeakers(resolved) {
    if (resolved.type !== 'complex') return resolved;
    const speakers = await scanSpeakerMap(deps.db, resolved.tenantId, resolved.event.id, resolved.session?.id, deps.speakers);
    const email = String(resolved.attendee?.email || '').trim().toLowerCase();
    return { ...resolved, attendee: { ...resolved.attendee,
      isSpeaker: speakers.has(email), speakerName: speakers.get(email) || null } };
  }
  return async function dispatch(req, res, tenantContext) {
    const input = req.method === 'GET' ? req.query || {} : req.body || {};
    if (req.method === 'GET' && input.action === 'scan-options') {
      res.status(200).json({ data: await scanOptions(deps.db, tenantContext.tenantId, input.eventType, input.eventId) });
      return true;
    }
    const context = parseScanContext(input);
    if (context && !await bookingQrReady(deps.db)) throw qrError(503, 'Single-ticket scanning is not installed');
    if (req.method === 'GET' && context && !input.token && context.eventType === 'complex') {
      res.status(200).json({ data: await scanDashboard(deps.db, tenantContext.tenantId, context, {
        flags: deps.flags, photos: deps.photos, jobs: ids => deps.jobs(tenantContext, ids), speakers: deps.speakers,
      }, input.search) });
      return true;
    }
    if (!input.token) return false;
    if (typeof input.token !== 'string' || input.token.length > 512 || !input.token.trim()) {
      throw qrError(400, 'A valid check-in token is required', 'INVALID_SCAN_CONTEXT');
    }
    if (!context && req.method === 'GET') return false;
    const resolved = await deps.resolveToken(input.token);
    if (!resolved || resolved.tenantId !== tenantContext.tenantId) throw qrError(404, 'Invalid check-in token', 'CHECKIN_NOT_FOUND');
    // Legacy clients continue targeting the session embedded in their code.
    const effective = context || (resolved.type === 'complex' && resolved.session
      && await bookingQrReady(deps.db) ? { eventType: 'complex', eventId: resolved.event.id,
        mode: 'session', sessionId: resolved.session.id } : null);
    if (resolved.qrIdentity === 'booking' && req.method === 'POST' && !context) {
      throw qrError(400, 'Select General arrival or a session', 'INVALID_SCAN_CONTEXT');
    }
    if (!effective) return false;
    const scoped = await withSpeakers(await resolveScanContext(deps.db, resolved, effective));
    if (req.method === 'GET') {
      const data = deps.present(scoped);
      const job = await deps.print.latestJobFor(tenantContext, scoped);
      if (job) data.print = { latestJob: job };
      res.status(200).json({ data }); return true;
    }
    if (resolved.type === 'simple') {
      if (scoped.booking?.status !== 'confirmed') throw qrError(409, 'Ticket is not confirmed', 'CHECKIN_NOT_ENTITLED');
      return false; // existing simple mark/undo logic; event/context already validated
    }
    if (!['mark', 'manual_mark', 'undo', undefined, ''].includes(input.action)) {
      throw qrError(400, 'Unknown check-in action', 'INVALID_SCAN_CONTEXT');
    }
    if (input.action === 'undo' && (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 2000)) {
      throw qrError(400, 'A reason is required to undo check-in', 'INVALID_SCAN_CONTEXT');
    }
    const mutation = await mutateComplexScan(deps.db, resolved, effective, deps.actor(tenantContext),
      input.action === 'undo' ? 'undo' : 'mark', input.reason);
    const fresh = await deps.resolveToken(input.token);
    if (!fresh || fresh.tenantId !== tenantContext.tenantId) throw qrError(503, 'Attendance recorded; refresh to verify');
    const updated = await withSpeakers(await resolveScanContext(deps.db, fresh, effective));
    const response = { data: deps.present(updated), alreadyCheckedIn: mutation.alreadyCheckedIn };
    if (input.action !== 'undo' && effective.mode === 'arrival' && input.printStationId) {
      response.print = await deps.print.afterMark({ context: tenantContext, resolved: updated,
        printStationId: input.printStationId, deferBadgePrint: input.deferBadgePrint === true, req });
    }
    res.status(200).json(response); return true;
  };
}
