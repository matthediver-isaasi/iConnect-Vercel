import {
  computePersonalAgendaEligibility,
  findSessionTimeOverlaps,
} from '../../shared/personalAgenda.js';
import {
  buildSessionTrackLinks,
  ticketCoversSession,
  resolveScopeTimezone,
} from '../../shared/complexTicketSessionScope.js';
import {
  loadTicketClassesById,
  loadSessionJunctions,
} from './complexTicketScope.js';
import { normalizeEmail } from './viewerBookingMatch.js';
import { conferenceError, conferenceUnavailable } from './conferenceAccess.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isMissingSessionIntentionsRelationError(error) {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const text = `${error.message || ''} ${error.details || ''}`;
  return /complex_event_session_intention/i.test(text) && /does not exist|could not find the table/i.test(text);
}

async function readPagedRows(buildQuery) {
  const rows = [];
  for (let offset = 0; offset < 50000; offset += 500) {
    const { data, error } = await buildQuery().range(offset, offset + 499);
    if (error) return { data: null, error };
    if (!Array.isArray(data) || data.length === 0) return { data: rows, error: null };
    rows.push(...data);
    if (data.length < 500) return { data: rows, error: null };
  }
  return { data: rows, error: null };
}

export function emptyPersonalAgenda({ eligible = false } = {}) {
  return {
    eligible: Boolean(eligible),
    selectedSessionIds: [],
    selectedCount: 0,
    conflictsBySessionId: {},
  };
}

/**
 * Loads the delegate's personal agenda state for one complex event.
 * Fails closed (personalAgendaV1: false) if the intentions table is not yet
 * installed or cannot be read, so normal agenda reads are never disrupted.
 */
export async function loadDelegatePersonalAgenda(db, {
  tenantId,
  eventId,
  email,
  bookings,
  ticketClassesById = null,
  allTrackIds,
  entries,
}) {
  const normalizedEmail = normalizeEmail(email);
  if (!db || !tenantId || !eventId || !normalizedEmail) {
    return { personalAgendaV1: false, personalAgenda: emptyPersonalAgenda(), selectedSet: new Set() };
  }

  let ticketsMap = ticketClassesById;
  if (!ticketsMap) {
    const ticketIds = [...new Set((bookings || []).map(b => b.ticket_class_id).filter(Boolean))];
    ticketsMap = ticketIds.length
      ? await loadTicketClassesById(db, ticketIds, { tenantId })
      : new Map();
  }

  const eligibility = computePersonalAgendaEligibility({
    allTrackIds,
    bookings,
    ticketClassesById: ticketsMap,
  });

  if (!eligibility.eligible) {
    // Verify table availability even when ineligible so personalAgendaV1 is truthful.
    const probe = await db
      .from('complex_event_session_intention')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('complex_event_id', eventId)
      .limit(1);
    if (probe.error) {
      return { personalAgendaV1: false, personalAgenda: emptyPersonalAgenda(), selectedSet: new Set() };
    }
    return {
      personalAgendaV1: true,
      personalAgenda: emptyPersonalAgenda({ eligible: false }),
      selectedSet: new Set(),
    };
  }

  const { data, error } = await readPagedRows(() => db
    .from('complex_event_session_intention')
    .select('session_id')
    .eq('tenant_id', tenantId)
    .eq('complex_event_id', eventId)
    .eq('attendee_email', normalizedEmail)
    .order('session_id', { ascending: true }));

  if (error) {
    return { personalAgendaV1: false, personalAgenda: emptyPersonalAgenda(), selectedSet: new Set() };
  }

  const entitledIds = new Set((entries || []).map(e => e.id).filter(Boolean));
  const rawSelected = new Set((data || []).map(r => r.session_id).filter(id => entitledIds.has(id)));
  // Preserve agenda chronological ordering for selectedSessionIds.
  const selectedSessionIds = (entries || [])
    .map(e => e.id)
    .filter(id => rawSelected.has(id));
  const conflictsBySessionId = findSessionTimeOverlaps(entries || [], rawSelected);

  return {
    personalAgendaV1: true,
    personalAgenda: {
      eligible: true,
      selectedSessionIds,
      selectedCount: selectedSessionIds.length,
      conflictsBySessionId,
    },
    selectedSet: rawSelected,
  };
}

/**
 * Idempotently sets or clears a delegate's intention to attend a session on a
 * multi-track complex event. Shared by both mobile and web API handlers.
 */
export async function setDelegateSessionIntention(db, {
  tenantId,
  eventId,
  email,
  memberId = null,
  sessionId,
  attending,
  source = 'mobile',
  bookings,
  ticketClassesById = null,
  allTrackIds,
  entries,
}) {
  if (typeof sessionId !== 'string' || !UUID.test(sessionId)) {
    throw conferenceError(400, 'Valid session identifier required', 'CONFERENCE_INVALID_REQUEST');
  }
  if (typeof attending !== 'boolean') {
    throw conferenceError(400, 'Boolean attending flag required', 'CONFERENCE_INVALID_REQUEST');
  }
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) {
    throw conferenceError(403, 'Attendee identity required', 'CONFERENCE_ACCESS_FORBIDDEN');
  }
  const normalizedSource = source === 'web' ? 'web' : 'mobile';

  let ticketsMap = ticketClassesById;
  if (!ticketsMap) {
    const ticketIds = [...new Set((bookings || []).map(b => b.ticket_class_id).filter(Boolean))];
    ticketsMap = ticketIds.length
      ? await loadTicketClassesById(db, ticketIds, { tenantId })
      : new Map();
  }

  const eligibility = computePersonalAgendaEligibility({
    allTrackIds,
    bookings,
    ticketClassesById: ticketsMap,
  });
  if (!eligibility.eligible) {
    throw conferenceError(
      403,
      'Personal agenda is only available for multi-track events when your ticket covers more than one track',
      'PERSONAL_AGENDA_INELIGIBLE',
    );
  }

  const entitledEntry = (entries || []).find(e => e.id === sessionId);
  if (!entitledEntry) {
    throw conferenceError(
      404,
      'Session not found in your entitled agenda',
      'CONFERENCE_SESSION_NOT_FOUND',
    );
  }

  if (attending) {
    const payload = {
      tenant_id: tenantId,
      complex_event_id: eventId,
      session_id: sessionId,
      attendee_email: normalizedEmail,
      member_id: memberId || null,
      source: normalizedSource,
      updated_at: new Date().toISOString(),
    };
    const { error } = await db
      .from('complex_event_session_intention')
      .upsert(payload, { onConflict: 'tenant_id,complex_event_id,session_id,attendee_email' });
    if (error) {
      if (isMissingSessionIntentionsRelationError(error)) {
        throw conferenceUnavailable('personal-agenda-unavailable', error);
      }
      throw conferenceUnavailable('personal-agenda-write-failed', error);
    }
  } else {
    const { error } = await db
      .from('complex_event_session_intention')
      .delete()
      .eq('tenant_id', tenantId)
      .eq('complex_event_id', eventId)
      .eq('session_id', sessionId)
      .eq('attendee_email', normalizedEmail);
    if (error) {
      if (isMissingSessionIntentionsRelationError(error)) {
        throw conferenceUnavailable('personal-agenda-unavailable', error);
      }
      throw conferenceUnavailable('personal-agenda-write-failed', error);
    }
  }

  const state = await loadDelegatePersonalAgenda(db, {
    tenantId,
    eventId,
    email: normalizedEmail,
    bookings,
    ticketClassesById: ticketsMap,
    allTrackIds,
    entries,
  });
  if (!state.personalAgendaV1) {
    throw conferenceUnavailable('personal-agenda-read-failed');
  }

  return {
    eventId,
    sessionId,
    intendedToAttend: attending,
    conflictingSessionIds: attending
      ? (state.personalAgenda.conflictsBySessionId[sessionId] || [])
      : [],
    personalAgenda: state.personalAgenda,
  };
}

/**
 * Organiser report aggregation: counts distinct confirmed delegates who have
 * marked their intention to attend each session of the given complex events.
 * Only counts intentions for delegates who still hold a confirmed booking
 * covering that session (cancelled or re-scoped bookings are excluded).
 */
export async function loadOrganiserSessionIntentionReport(db, { tenantId, events }) {
  const complexEvents = Array.isArray(events) ? events.filter(e => e?.id) : [];
  if (!complexEvents.length) {
    return { available: true, events: [] };
  }

  const eventIds = complexEvents.map(e => e.id);
  const eventById = new Map(complexEvents.map(e => [e.id, e]));

  // Load intentions first so we can cleanly detect an uninstalled migration.
  const allIntentions = [];
  for (let i = 0; i < eventIds.length; i += 100) {
    const batch = eventIds.slice(i, i + 100);
    const res = await readPagedRows(() => db
      .from('complex_event_session_intention')
      .select('complex_event_id, session_id, attendee_email')
      .eq('tenant_id', tenantId)
      .in('complex_event_id', batch)
      .order('session_id', { ascending: true })
      .order('attendee_email', { ascending: true }));
    if (res.error) {
      if (isMissingSessionIntentionsRelationError(res.error)) {
        return { available: false, events: [] };
      }
      throw res.error;
    }
    allIntentions.push(...res.data);
  }

  // Load tracks, sessions, and confirmed bookings for these complex events.
  const [tracksRes, sessionsRes, bookingsRes] = await Promise.all([
    (async () => {
      const rows = [];
      for (let i = 0; i < eventIds.length; i += 100) {
        const batch = eventIds.slice(i, i + 100);
        const r = await readPagedRows(() => db
          .from('complex_event_track')
          .select('id, complex_event_id, name, colour, display_order')
          .eq('tenant_id', tenantId)
          .in('complex_event_id', batch)
          .order('display_order', { ascending: true })
          .order('id', { ascending: true }));
        if (r.error) throw r.error;
        rows.push(...r.data);
      }
      return rows;
    })(),
    (async () => {
      const rows = [];
      for (let i = 0; i < eventIds.length; i += 100) {
        const batch = eventIds.slice(i, i + 100);
        const r = await readPagedRows(() => db
          .from('complex_event_session')
          .select('id, complex_event_id, complex_event_track_id, title, start_time, end_time, location, is_online')
          .eq('tenant_id', tenantId)
          .in('complex_event_id', batch)
          .order('start_time', { ascending: true })
          .order('id', { ascending: true }));
        if (r.error) throw r.error;
        rows.push(...r.data);
      }
      return rows;
    })(),
    (async () => {
      const rows = [];
      for (let i = 0; i < eventIds.length; i += 100) {
        const batch = eventIds.slice(i, i + 100);
        const r = await readPagedRows(() => db
          .from('complex_event_booking')
          .select('id, event_id, attendee_email, status, ticket_class_id')
          .eq('tenant_id', tenantId)
          .in('event_id', batch)
          .eq('status', 'confirmed')
          .order('id', { ascending: true }));
        if (r.error) throw r.error;
        rows.push(...r.data);
      }
      return rows;
    })(),
  ]);

  const junctions = sessionsRes.length
    ? await loadSessionJunctions(db, sessionsRes.map(s => s.id), { tenantId, strict: false })
    : [];
  const sessionLinks = buildSessionTrackLinks(sessionsRes, junctions, tracksRes);

  const ticketClassIds = [...new Set(bookingsRes.map(b => b.ticket_class_id).filter(Boolean))];
  const ticketClasses = ticketClassIds.length
    ? await loadTicketClassesById(db, ticketClassIds, { tenantId })
    : new Map();

  // Group tracks, sessions, and confirmed bookings by event.
  const tracksByEvent = new Map(eventIds.map(id => [id, []]));
  const trackById = new Map();
  for (const t of tracksRes) {
    if (tracksByEvent.has(t.complex_event_id)) tracksByEvent.get(t.complex_event_id).push(t);
    trackById.set(t.id, t);
  }

  const sessionsByEvent = new Map(eventIds.map(id => [id, []]));
  const sessionById = new Map();
  for (const s of sessionsRes) {
    if (sessionsByEvent.has(s.complex_event_id)) sessionsByEvent.get(s.complex_event_id).push(s);
    sessionById.set(s.id, s);
  }

  // Confirmed bookings indexed by (eventId -> email -> bookings[])
  const confirmedByEventEmail = new Map();
  for (const b of bookingsRes) {
    const email = normalizeEmail(b.attendee_email);
    if (!email) continue;
    let byEmail = confirmedByEventEmail.get(b.event_id);
    if (!byEmail) {
      byEmail = new Map();
      confirmedByEventEmail.set(b.event_id, byEmail);
    }
    let list = byEmail.get(email);
    if (!list) {
      list = [];
      byEmail.set(email, list);
    }
    list.push(b);
  }

  // Count valid intentions per session and unique delegates per event.
  const countBySession = new Map();
  const uniqueDelegatesByEvent = new Map(eventIds.map(id => [id, new Set()]));

  for (const row of allIntentions) {
    const event = eventById.get(row.complex_event_id);
    const session = sessionById.get(row.session_id);
    if (!event || !session || session.complex_event_id !== event.id) continue;

    const email = normalizeEmail(row.attendee_email);
    const delegateBookings = confirmedByEventEmail.get(event.id)?.get(email);
    if (!delegateBookings || !delegateBookings.length) continue;

    const tz = resolveScopeTimezone(event.timezone);
    const trackIds = sessionLinks.get(session.id) || new Set();
    const stillCovered = delegateBookings.some(b => {
      if (!b.ticket_class_id) return true;
      const ticket = ticketClasses.get(b.ticket_class_id);
      if (!ticket) return false;
      return ticketCoversSession(ticket, session, { trackIds, timezone: tz });
    });
    if (!stillCovered) continue;

    countBySession.set(session.id, (countBySession.get(session.id) || 0) + 1);
    uniqueDelegatesByEvent.get(event.id).add(email);
  }

  const reportEvents = complexEvents.map(event => {
    const eventTracks = tracksByEvent.get(event.id) || [];
    const allTrackIds = new Set(eventTracks.map(t => t.id));
    const eventSessions = (sessionsByEvent.get(event.id) || []).map(session => {
      const assigned = [...(sessionLinks.get(session.id) || [])].filter(id => allTrackIds.has(id));
      const isAllTracks = allTrackIds.size > 1 && (assigned.length === 0 || allTrackIds.size === assigned.length);
      const trackNames = assigned.map(id => trackById.get(id)?.name).filter(Boolean);
      const plannedCount = countBySession.get(session.id) || 0;
      return {
        sessionId: session.id,
        title: session.title || 'Session',
        startTime: session.start_time || null,
        endTime: session.end_time || null,
        location: session.location || null,
        isOnline: session.is_online === true,
        trackNames,
        isAllTracks,
        plannedCount,
      };
    });
    const totalIntentions = eventSessions.reduce((sum, s) => sum + s.plannedCount, 0);
    return {
      eventId: event.id,
      eventTitle: event.title || 'Complex event',
      startDate: event.start_date || null,
      endDate: event.end_date || null,
      timezone: resolveScopeTimezone(event.timezone),
      trackCount: eventTracks.length,
      totalIntentions,
      uniqueDelegates: uniqueDelegatesByEvent.get(event.id)?.size || 0,
      sessions: eventSessions,
    };
  });

  return { available: true, events: reportEvents };
}
