import { supabase } from '../../../_lib/database.js';
import { getTenantContext, hasFeatureAccess, hasAdminAccess } from '../../../_lib/tenantContext.js';
import {
  resolveCheckinToken,
  markCheckin,
  undoCheckin,
  getActorLabel,
  ensureComplexSessionTokens,
  ensureBookingToken,
  getSpeakersByIds,
  getMemberPhotosByEmails,
  buildEventCheckinFlagMap,
  getComplexRegisteredSessions,
} from '../../../_lib/checkinService.js';

import { CHECKIN_PRINT_GET_ACTIONS, CHECKIN_PRINT_POST_ACTIONS, createCheckinPrint } from '../../../_lib/checkinPrint.js';
import { latestAttendeeJobsByBooking } from '../../../_lib/printStations.js';
import { checkinAnalytics, isAnalyticsRequest, setAnalyticsHeaders } from '../../../_lib/checkinAnalytics.js';
import { createCheckinBadges } from '../../../_lib/checkinBadges.js';
import { listCheckinEvents } from '../../../_lib/checkinEventList.js';
import { requireMobileCheckinDesk, mobileAccessHeaders } from '../../../_lib/mobileAccess.js';
import { createTicketScanning } from '../../../_lib/checkinScan.js';
import { parseScanContext } from '../../../_lib/bookingQr.js';

/** Best-effort: badge status must never break the attendance dashboard. */
async function badgeJobsFor(context, eventType, bookingIds) {
  try {
    return await latestAttendeeJobsByBooking(supabase, context.tenantId, eventType, bookingIds);
  } catch (err) {
    console.error('[event-checkin] badge status lookup failed:', err.message);
    return new Map();
  }
}

const checkinPrint = createCheckinPrint();
const checkinBadges = createCheckinBadges();

const FEATURE_ID = 'events.event-checkin';

async function authorize(req, res) {
  const context = await getTenantContext(req);
  if (!context.isAuthenticated) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  if (!context.tenantId) {
    res.status(400).json({ error: 'Workspace context not found' });
    return null;
  }
  if (await hasAdminAccess(context)) {
    return context;
  }
  if (!context.roleId) {
    res.status(403).json({ error: 'Access denied' });
    return null;
  }
  const allowed = await hasFeatureAccess(context.roleId, FEATURE_ID, context.memberExcludedFeatures || []);
  if (!allowed) {
    res.status(403).json({ error: 'Access denied' });
    return null;
  }
  return context;
}

function sanitizeResolved(resolved) {
  if (!resolved) return null;
  return {
    type: resolved.type,
    bookingId: resolved.booking?.id || null,
    qrIdentity: resolved.qrIdentity || (resolved.type === 'complex' ? 'legacy_session' : 'booking'),
    scanContext: resolved.scanContext || null,
    token: resolved.token,
    attendee: resolved.attendee,
    event: resolved.event
      ? {
          id: resolved.event.id,
          title: resolved.event.title,
          start_date: resolved.event.start_date,
          location: resolved.event.location,
          is_online: resolved.event.is_online,
        }
      : null,
    session: resolved.session
      ? {
          id: resolved.session.id,
          title: resolved.session.title,
          start_time: resolved.session.start_time,
          end_time: resolved.session.end_time,
          location: resolved.session.location,
          track_name: resolved.session.track_name,
          is_online: resolved.session.is_online,
        }
      : null,
    ticketClassName: resolved.ticketClassName,
    bookingReference: resolved.bookingReference,
    isOnline: resolved.isOnline,
    checkedInAt: resolved.checkedInAt,
    checkedInBy: resolved.checkedInBy,
    alreadyCheckedIn: resolved.alreadyCheckedIn,
    sessionEntitled: resolved.type === 'complex' ? resolved.sessionEntitled === true : true,
    flags: Array.isArray(resolved.flags) ? resolved.flags : [],
  };
}

const ticketScanning = createTicketScanning({
  db: supabase, resolveToken: resolveCheckinToken, present: sanitizeResolved, actor: getActorLabel,
  flags: buildEventCheckinFlagMap, photos: getMemberPhotosByEmails,
  speakers: getSpeakersByIds,
  jobs: (context, ids) => badgeJobsFor(context, 'complex', ids), print: checkinPrint,
});

/** Assert a resolved token belongs to the caller's tenant. */
function tokenInTenant(resolved, context) {
  return resolved && resolved.tenantId && resolved.tenantId === context.tenantId;
}

export default async function handler(req, res) {
  mobileAccessHeaders(res);
  const analyticsRequested = isAnalyticsRequest(req);
  if (analyticsRequested) setAnalyticsHeaders(res);

  try {
    const context = await authorize(req, res);
    if (!context) return;
    if (!await requireMobileCheckinDesk(req, res, context)) return;
    if (req.method === 'GET') {
      const action = (req.query.action || '').toString();
      if (action.startsWith('badge-')) return await checkinBadges(action, req, res, context);

      // Analytics must never fall through to token issuance or dashboard reads,
      // including when the router represents repeated action values as arrays.
      if (analyticsRequested) {
        return await checkinAnalytics(req, res, context, supabase);
      }
      if (action === 'events') {
        return await listEvents(req, res, context);
      }
      if (CHECKIN_PRINT_GET_ACTIONS.has(action)) {
        return await checkinPrint.handleGet(action, req, res, context);
      }
      if (await ticketScanning(req, res, context)) return;

      const token = (req.query.token || '').toString().trim();
      if (token) {
        const resolved = await resolveCheckinToken(token);
        if (!resolved || !tokenInTenant(resolved, context)) {
          return res.status(404).json({ error: 'Invalid check-in token' });
        }
        const data = sanitizeResolved(resolved);
        const latestJob = await checkinPrint.latestJobFor(context, resolved);
        if (latestJob) data.print = { latestJob };
        return res.status(200).json({ data });
      }

      const eventId = (req.query.eventId || '').toString().trim();
      if (eventId) {
        return await dashboard(req, res, context);
      }

      return res.status(400).json({ error: 'Missing token, eventId, or action' });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const action = (body.action || '').toString();
      if (action.startsWith('badge-')) return await checkinBadges(action, req, res, context);
      // Print actions carry attendeeToken/jobId, never `token`, so they can
      // never be mistaken for a check-in mark.
      if (CHECKIN_PRINT_POST_ACTIONS.has(action)) {
        return await checkinPrint.handlePost(action, body, req, res, context);
      }
      if (await ticketScanning(req, res, context)) return;
      const token = (body.token || '').toString().trim();
      if (!token) return res.status(400).json({ error: 'Missing token' });

      const resolved = await resolveCheckinToken(token);
      if (!resolved || !tokenInTenant(resolved, context)) {
        return res.status(404).json({ error: 'Invalid check-in token' });
      }

      if (action === 'undo') {
        const reason = (body.reason || '').toString().trim();
        if (!reason) {
          return res.status(400).json({ error: 'A reason is required to deregister an attendee' });
        }
        const result = await undoCheckin(token, {
          reason,
          actorLabel: getActorLabel(context),
        });
        return res.status(200).json({ data: sanitizeResolved({ ...result.resolved, scanContext: parseScanContext(body) }) });
      }

      // default: mark / manual_mark
      const result = await markCheckin(token, getActorLabel(context));
      if (!result.ok) {
        if (result.reason === 'online_event') {
          return res.status(400).json({ error: 'Online events cannot be checked in' });
        }
        if (result.reason === 'not_entitled') {
          return res.status(409).json({
            error: "This attendee's ticket does not cover this session (track or day)",
            data: sanitizeResolved(result.resolved),
          });
        }
        return res.status(404).json({ error: 'Invalid check-in token' });
      }
      const response = {
        data: sanitizeResolved({ ...result.resolved, scanContext: parseScanContext(body) }),
        alreadyCheckedIn: result.alreadyCheckedIn,
      };
      // Printing is attempted only when the device selected a station, after
      // the check-in is final; its outcome never changes the check-in result.
      if (body.printStationId) {
        response.print = await checkinPrint.afterMark({
          context, resolved: result.resolved, printStationId: body.printStationId,
          deferBadgePrint: body.deferBadgePrint === true, req,
        });
      }
      return res.status(200).json(response);
    }

    res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    if ([400, 404, 409, 503].includes(err?.status)) {
      return res.status(err.status).json({ error: err.message, code: err.code || 'CHECKIN_UNAVAILABLE' });
    }
    console.error('[event-checkin] Error:', err.message);
    if (err?.code === 'SESSION_UNAVAILABLE') {
      return res.status(503).json({ error: 'Session verification unavailable. Please retry.', code: 'MOBILE_ACCESS_UNAVAILABLE' });
    }
    res.status(500).json({ error: 'Internal server error' });
  }
}

/** Picker data: in-person simple events + in-person complex events. */
async function listEvents(req, res, context) {
  return res.status(200).json({ data: await listCheckinEvents(supabase, context.tenantId) });
}

async function dashboard(req, res, context) {
  const eventId = (req.query.eventId || '').toString().trim();
  const eventType = (req.query.eventType || 'simple').toString();
  const search = (req.query.search || '').toString().trim().toLowerCase();
  const sessionFilter = (req.query.sessionId || '').toString().trim();
  const trackFilter = (req.query.trackId || '').toString().trim();

  if (eventType === 'complex') {
    return await complexDashboard(req, res, context, eventId, { search, sessionFilter, trackFilter });
  }

  const { data: event } = await supabase
    .from('event')
    .select('id, title, start_date, location, is_online, tenant_id, speaker_ids, is_training')
    .eq('id', eventId)
    .eq('tenant_id', context.tenantId)
    .maybeSingle();
  if (!event) return res.status(404).json({ error: 'Event not found' });

  const { data: bookings } = await supabase
    .from('booking')
    .select('id, member_id, attendee_first_name, attendee_last_name, attendee_email, designation, buddy, badge, dietary_selections, allergy_selections, accessibility_selections, ticket_class_name, booking_reference, check_in_token, checked_in_at, checked_in_by')
    .eq('event_id', eventId)
    .eq('tenant_id', context.tenantId)
    .eq('status', 'confirmed')
    .order('attendee_last_name', { ascending: true });

  // Build an email -> speaker-name lookup once for the event's speakers, so we
  // can flag speaker attendees in the list without a per-attendee query.
  if (event.is_training) {
    const { data: ids, error } = await supabase.rpc('training_speaker_ids', { p_tenant: context.tenantId, p_event: event.id });
    if (error) throw error;
    event.speaker_ids = ids;
  }
  const speakers = await getSpeakersByIds(event.speaker_ids, context.tenantId);
  const speakerByEmail = new Map();
  for (const s of speakers) {
    const e = (s.email || '').trim().toLowerCase();
    if (e) speakerByEmail.set(e, s.full_name || null);
  }

  // Lazily ensure every confirmed in-person booking has a check-in token, so a
  // booking created before tokens existed (or whose token generation failed)
  // can still be checked in from the dashboard. Online events stay token-free.
  if (!event.is_online) {
    const missing = (bookings || []).filter((b) => !b.check_in_token);
    for (const b of missing) {
      const token = await ensureBookingToken(b.id, context.tenantId);
      if (token) b.check_in_token = token;
    }
  }

  const [flagMap, photoByEmail] = await Promise.all([
    buildEventCheckinFlagMap({ tenantId: context.tenantId, eventIds: [eventId] }),
    getMemberPhotosByEmails(
      (bookings || []).map((b) => b.attendee_email),
      context.tenantId
    ),
  ]);

  const badgeJobs = await badgeJobsFor(context, 'simple', (bookings || []).map((b) => b.id));

  let attendees = (bookings || []).map((b) => {
    const email = (b.attendee_email || '').trim().toLowerCase();
    const isSpeaker = speakerByEmail.has(email);
    return {
      token: b.check_in_token,
      bookingId: b.id,
      ...(b.member_id ? { member_id: b.member_id } : {}),
      first_name: b.attendee_first_name,
      last_name: b.attendee_last_name,
      email: b.attendee_email,
      designation: b.designation || null,
      buddy: !!b.buddy,
      badge: b.badge !== false,
      dietary_selections: b.dietary_selections || null,
      allergy_selections: b.allergy_selections || null,
      accessibility_selections: b.accessibility_selections || null,
      isSpeaker,
      speakerName: isSpeaker ? speakerByEmail.get(email) : null,
      profile_photo_url: photoByEmail.get(email) || null,
      ticket_class_name: b.ticket_class_name,
      booking_reference: b.booking_reference,
      checked_in_at: b.checked_in_at,
      checked_in_by: b.checked_in_by,
      flags: flagMap.get(`${eventId}::${email}`) || [],
      badgeJob: badgeJobs.get(b.id) || null,
    };
  });

  const total = attendees.length;
  const attended = attendees.filter((a) => a.checked_in_at).length;

  if (search) {
    attendees = attendees.filter((a) =>
      [a.first_name, a.last_name, a.email, a.booking_reference]
        .filter(Boolean)
        .some((v) => v.toLowerCase().includes(search))
    );
  }

  return res.status(200).json({
    data: {
      event: { id: event.id, title: event.title, start_date: event.start_date, location: event.location, type: 'simple' },
      counts: { total, attended },
      tracks: [],
      sessions: [],
      attendees,
    },
  });
}

async function complexDashboard(req, res, context, eventId, filters) {
  const { search, sessionFilter, trackFilter } = filters;

  const { data: event } = await supabase
    .from('complex_event')
    .select('id, title, start_date, location, is_online, tenant_id')
    .eq('id', eventId)
    .eq('tenant_id', context.tenantId)
    .maybeSingle();
  if (!event) return res.status(404).json({ error: 'Event not found' });

  // Lazily ensure per-session tokens exist for all confirmed bookings so the
  // dashboard reflects every registered attendee/session.
  const { data: confirmedBookings } = await supabase
    .from('complex_event_booking')
    .select('id, member_id, tenant_id, event_id, ticket_class_id, attendee_first_name, attendee_last_name, attendee_email, designation, buddy, badge, dietary_selections, allergy_selections, accessibility_selections, ticket_class_name, booking_reference')
    .eq('event_id', eventId)
    .eq('tenant_id', context.tenantId)
    .eq('status', 'confirmed');

  for (const cb of confirmedBookings || []) {
    await ensureComplexSessionTokens(cb, context.tenantId);
  }

  const [{ data: tracks }, { data: sessions }] = await Promise.all([
    supabase.from('complex_event_track').select('id, name').eq('complex_event_id', eventId).eq('tenant_id', context.tenantId),
    supabase
      .from('complex_event_session')
      .select('id, title, start_time, complex_event_track_id, is_online, speaker_ids')
      .eq('complex_event_id', eventId)
      .eq('tenant_id', context.tenantId)
      .eq('is_online', false)
      .order('start_time', { ascending: true }),
  ]);

  // Speakers are configured per-session for complex events. Batch-fetch every
  // speaker referenced across the in-person sessions, then resolve per row by
  // matching the attendee's email against that session's speakers.
  const allSpeakerIds = [
    ...new Set(
      (sessions || []).flatMap((s) => (Array.isArray(s.speaker_ids) ? s.speaker_ids : []))
    ),
  ];
  const speakerRows = await getSpeakersByIds(allSpeakerIds, context.tenantId);
  const speakerById = new Map(speakerRows.map((s) => [s.id, s]));

  let checkinQuery = supabase
    .from('complex_event_session_checkin')
    .select('id, booking_id, session_id, token, checked_in_at, checked_in_by')
    .eq('complex_event_id', eventId)
    .eq('tenant_id', context.tenantId);
  if (sessionFilter) checkinQuery = checkinQuery.eq('session_id', sessionFilter);
  const { data: checkins } = await checkinQuery;

  const [flagMap, photoByEmail] = await Promise.all([
    buildEventCheckinFlagMap({ tenantId: context.tenantId, eventIds: [eventId] }),
    getMemberPhotosByEmails(
      (confirmedBookings || []).map((cb) => cb.attendee_email),
      context.tenantId
    ),
  ]);

  const bookingById = {};
  for (const cb of confirmedBookings || []) bookingById[cb.id] = cb;
  const sessionById = {};
  for (const s of sessions || []) sessionById[s.id] = s;
  const trackNameById = {};
  for (const t of tracks || []) trackNameById[t.id] = t.name;

  // Current ticket coverage (tracks AND valid days) per ticket class. Tokens
  // issued before a ticket was narrowed are hidden unless already attended,
  // so historical attendance is kept but excluded sessions are not admitted.
  const coveredByTicket = new Map();
  for (const tcId of new Set((confirmedBookings || []).map((cb) => cb.ticket_class_id || null))) {
    const covered = await getComplexRegisteredSessions(eventId, tcId, context.tenantId);
    coveredByTicket.set(tcId, new Set(covered.map((s) => s.id)));
  }
  const isCovered = (c) => coveredByTicket.get(bookingById[c.booking_id].ticket_class_id || null)?.has(c.session_id) === true;

  const badgeJobs = await badgeJobsFor(context, 'complex', (confirmedBookings || []).map((cb) => cb.id));

  let rows = (checkins || [])
    .filter((c) => sessionById[c.session_id]) // in-person sessions only
    .filter((c) => bookingById[c.booking_id]) // confirmed bookings only
    .filter((c) => c.checked_in_at || isCovered(c))
    .map((c) => {
      const cb = bookingById[c.booking_id];
      const s = sessionById[c.session_id];
      const email = (cb.attendee_email || '').trim().toLowerCase();
      const sessSpeakerIds = Array.isArray(s.speaker_ids) ? s.speaker_ids : [];
      let isSpeaker = false;
      let speakerName = null;
      for (const sid of sessSpeakerIds) {
        const sp = speakerById.get(sid);
        if (sp && (sp.email || '').trim().toLowerCase() === email && email) {
          isSpeaker = true;
          speakerName = sp.full_name || null;
          break;
        }
      }
      return {
        token: c.token,
        bookingId: c.booking_id,
        ...(cb.member_id ? { member_id: cb.member_id } : {}),
        sessionId: c.session_id,
        session_title: s.title,
        track_id: s.complex_event_track_id,
        track_name: trackNameById[s.complex_event_track_id] || null,
        first_name: cb.attendee_first_name,
        last_name: cb.attendee_last_name,
        email: cb.attendee_email,
        designation: cb.designation || null,
        buddy: !!cb.buddy,
        badge: cb.badge !== false,
        dietary_selections: cb.dietary_selections || null,
        allergy_selections: cb.allergy_selections || null,
        accessibility_selections: cb.accessibility_selections || null,
        isSpeaker,
        speakerName,
        profile_photo_url: photoByEmail.get(email) || null,
        ticket_class_name: cb.ticket_class_name,
        booking_reference: cb.booking_reference,
        checked_in_at: c.checked_in_at,
        checked_in_by: c.checked_in_by,
        flags: flagMap.get(`${eventId}::${email}`) || [],
        badgeJob: badgeJobs.get(c.booking_id) || null,
      };
    });

  if (trackFilter) rows = rows.filter((r) => r.track_id === trackFilter);
  if (sessionFilter) rows = rows.filter((r) => r.sessionId === sessionFilter);

  const total = rows.length;
  const attended = rows.filter((r) => r.checked_in_at).length;

  if (search) {
    rows = rows.filter((r) =>
      [r.first_name, r.last_name, r.email, r.booking_reference, r.session_title]
        .filter(Boolean)
        .some((v) => v.toLowerCase().includes(search))
    );
  }

  return res.status(200).json({
    data: {
      event: { id: event.id, title: event.title, start_date: event.start_date, location: event.location, type: 'complex' },
      counts: { total, attended },
      tracks: (tracks || []).map((t) => ({ id: t.id, name: t.name })),
      sessions: (sessions || []).map((s) => ({ id: s.id, title: s.title, track_id: s.complex_event_track_id })),
      attendees: rows,
    },
  });
}
