import { resolveBookingSessions } from './complexTicketScope.js';
import { normalizeEmail } from './viewerBookingMatch.js';
import { ownAttendeeQuery, conferenceError, conferenceUnavailable } from './conferenceAccess.js';
import { conferenceStage } from './conferenceDiagnostics.js';
import { conferenceSpeakers } from './conferenceSpeakers.js';
import { conferenceSessionSurveys } from './sessionSurveys.js';
import { conferenceLinkedMemberGroups } from './conferenceLinkedMemberGroups.js';
import {
  emptyPersonalAgenda,
  loadDelegatePersonalAgenda,
  setDelegateSessionIntention,
} from './sessionIntentions.js';
import { bookingQrReady, ensureComplexBookingToken } from './bookingQr.js';
import {
  conferenceTiming, conferenceTimezone, conferenceIsToday, conferenceOrder, conferenceNext, conferenceUpNext,
} from './conferenceTiming.js';

const BOOKING_COLUMNS = 'id,tenant_id,event_id,attendee_email,attendee_first_name,attendee_last_name,status,booking_reference,ticket_class_name';
const EVENT_COLUMNS = 'id,tenant_id,title,image_url,start_date,end_date,location,timezone,is_online,qr_on_confirmation,member_group_id';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function conferenceScope(type, id) {
  if (!['simple', 'complex'].includes(type) || typeof id !== 'string' || !UUID.test(id)) {
    throw conferenceError(400, 'Valid event type and identifier required', 'CONFERENCE_INVALID_REQUEST');
  }
}
function tableFor(type) { return type === 'simple' ? 'booking' : 'complex_event_booking'; }
export async function conferenceRows(build, { bookingSnapshot = false } = {}) {
  const rows = [], seen = new Set();
  let includeSnapshot = bookingSnapshot;
  for (let offset = 0; offset < 10000; offset += 500) {
    let result = await build(includeSnapshot).order('id', { ascending: true }).range(offset, offset + 499);
    if (includeSnapshot && ['42703', 'PGRST204'].includes(result.error?.code) &&
        /event_name/.test(`${result.error.message || ''} ${result.error.details || ''}`)) {
      includeSnapshot = false; rows.length = 0; seen.clear(); offset = 0;
      result = await build(false).order('id', { ascending: true }).range(0, 499);
    }
    const { data, error } = result;
    if (error) throw conferenceUnavailable('read-failed', error);
    if (!Array.isArray(data)) throw conferenceUnavailable('invalid-rows');
    for (const row of data) {
      if (!row.id || seen.has(row.id)) throw conferenceUnavailable('invalid-row-identity');
      seen.add(row.id); rows.push(row);
    }
    if (data.length < 500) return rows;
  }
  throw conferenceUnavailable('read-limit');
}
async function batches(ids, build) {
  const rows = [], unique = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 100) rows.push(...await conferenceRows(() => build(unique.slice(i, i + 100))));
  return rows;
}
const missing = () => conferenceError(404, 'Registration or event not found', 'CONFERENCE_NOT_FOUND');
const eligible = b => b.status === 'confirmed';
const cleanUrl = value => typeof value === 'string' && /^(https?:\/\/|\/(?!\/))/.test(value) ? value : null;

export async function conferenceOwnBookings(db, viewer, type, { eventId, bookingId } = {}) {
  const rows = await conferenceStage(`${type}-bookings`, () => conferenceRows(includeSnapshot => {
    let q = ownAttendeeQuery(db.from(tableFor(type))
      .select(`${BOOKING_COLUMNS}${type === 'complex' ? ',ticket_class_id' : ',check_in_token'}${includeSnapshot ? ',event_name' : ''}`), viewer);
    if (eventId) q = q.eq('event_id', eventId);
    if (bookingId) q = q.eq('id', bookingId);
    return q;
  }, { bookingSnapshot: true }));
  return rows.filter(b => b.tenant_id === viewer.tenantId && normalizeEmail(b.attendee_email) === viewer.email);
}
export async function eventsFor(db, viewer, type, bookings, now) {
  const table = type === 'simple' ? 'event' : 'complex_event';
  const rows = await conferenceStage(`${type}-events`, () => batches(bookings.map(b => b.event_id),
    ids => db.from(table).select(`${EVENT_COLUMNS}${type === 'simple' ? ',is_complex' : ''}`)
      .eq('tenant_id', viewer.tenantId).in('id', ids)));
  return new Map(rows.filter(e => e.tenant_id === viewer.tenantId && !(type === 'simple' && e.is_complex))
    .map(e => [e.id, { raw: e, summary: {
      id: e.id, type, title: e.title || 'Event', imageUrl: cleanUrl(e.image_url),
      location: e.location || null,
      timing: conferenceTiming(e.start_date, e.end_date, conferenceTimezone(e.timezone), now),
    } }]));
}
function ticketInfo(b) {
  return { bookingId: b.id, ticketName: b.ticket_class_name || null,
    bookingReference: b.booking_reference || null, status: b.status };
}
function qrTicket(b, event, session, token, now) {
  const canHaveQr = eligible(b) && !event.raw.is_online && event.raw.qr_on_confirmation !== false && !session?.is_online;
  const timing = session
    ? conferenceTiming(session.start_time, session.end_time, event.summary.timing.timezone, now,
      { durationMinutes: session.duration_minutes, session: true })
    : event.summary.timing;
  return {
    key: `${event.summary.type}:${b.id}:${session?.id || 'event'}`,
    bookingId: b.id, eventId: event.raw.id, eventType: event.summary.type,
    sessionId: session?.id || null, title: session?.title || event.summary.title,
    eventTitle: event.summary.title,
    attendeeName: [b.attendee_first_name, b.attendee_last_name].filter(Boolean).join(' ') || null,
    ticketName: b.ticket_class_name || null, bookingReference: b.booking_reference || null,
    location: session?.location || event.summary.location, timing,
    qr: { status: !canHaveQr ? 'not_available' : token ? 'ready' : 'not_prepared',
      payload: canHaveQr && token ? token : null },
  };
}

export async function loadComplex(db, viewer, bookings) {
  if (!bookings.length) return { sessions: {}, programmes: {} };
  return conferenceStage('complex-programme', async () => {
    try {
      const result = await resolveBookingSessions(db, viewer.tenantId, bookings, { programme: true });
      if (bookings.some(b => result.programmes[b.id]?.status !== 'ready')) throw conferenceUnavailable('programme-not-ready');
      return result;
    } catch (error) {
      if (error?.code === 'CONFERENCE_UNAVAILABLE') throw error;
      throw conferenceUnavailable('programme-failed', error);
    }
  });
}
async function tokenMap(db, viewer, bookings) {
  const rows = await conferenceStage('complex-tokens', () => batches(bookings.map(b => b.id), ids => db.from('complex_event_session_checkin')
    .select('id,tenant_id,complex_event_id,booking_id,session_id,token')
    .eq('tenant_id', viewer.tenantId).in('booking_id', ids)));
  return new Map(rows.filter(r => r.tenant_id === viewer.tenantId)
    .map(r => [`${r.complex_event_id}:${r.booking_id}:${r.session_id}`, r.token]));
}
function complexTickets(bookings, eventMap, scope, tokens, now) {
  return bookings.flatMap(b => {
    const event = eventMap.get(b.event_id);
    if (!event) return [];
    return (scope.sessions[b.id] || []).filter(s => !s.is_online).map(s =>
      qrTicket(b, event, s, tokens.get(`${b.event_id}:${b.id}:${s.id}`), now));
  });
}
async function bookingTickets(db, viewer, bookings, events, type, now) {
  if (type === 'simple') return bookings.map(b => qrTicket(b, events.get(b.event_id), null, b.check_in_token, now));
  const rows = await batches(bookings.map(b => b.id), ids => db.from('complex_event_booking_checkin')
    .select('id,booking_id,tenant_id,complex_event_id,token')
    .eq('tenant_id', viewer.tenantId).in('booking_id', ids));
  const tokens = new Map(rows.map(r => [`${r.complex_event_id}:${r.booking_id}`, r.token]));
  return bookings.map(b => qrTicket(b, events.get(b.event_id), null, tokens.get(`${b.event_id}:${b.id}`), now));
}
async function simpleEntries(db, viewer, event, now) {
  const rows = await conferenceStage('simple-agenda', () => conferenceRows(() => db.from('event_agenda_item')
    .select('id,event_id,tenant_id,start_date,start_time,end_date,end_time,description,item_type,location')
    .eq('tenant_id', viewer.tenantId).eq('event_id', event.raw.id)));
  if (!rows.length) return [{ id: `event:${event.raw.id}`, title: event.summary.title,
    description: null, location: event.summary.location, timing: event.summary.timing, trackIds: [] }];
  const plain = value => String(value || '').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  return rows.map(row => ({
    id: row.id, title: plain(row.description).slice(0, 160) || row.item_type || event.summary.title,
    description: plain(row.description) || null,
    location: row.location || event.summary.location, trackIds: [],
    timing: conferenceTiming(
      row.start_time ? `${row.start_date}T${row.start_time}` : row.start_date,
      row.end_time ? `${row.end_date || row.start_date}T${row.end_time}` : row.end_date,
      event.summary.timing.timezone, now, { session: true }),
  })).sort(conferenceOrder);
}
async function agendaEventTrackIds(db, viewer, eventId) {
  // The delegate-visible track list is intentionally incomplete. Read the full
  // authored event track universe privately; never expose hidden names or ids.
  const rows = await conferenceRows(() => db.from('complex_event_track')
    .select('id,tenant_id,complex_event_id').eq('tenant_id', viewer.tenantId).eq('complex_event_id', eventId));
  if (rows.some(row => row.tenant_id !== viewer.tenantId || row.complex_event_id !== eventId)) {
    throw conferenceUnavailable('invalid-rows');
  }
  return new Set(rows.map(row => row.id));
}
function scopedEntries(bookings, scope, event, now, allTrackIds = null) {
  const entries = new Map(), tracks = new Map();
  for (const b of bookings) {
    for (const t of scope.programmes[b.id]?.tracks || []) {
      tracks.set(t.id, { id: t.id, name: t.name, colour: t.colour || null, order: t.display_order ?? Infinity });
    }
    for (const s of scope.sessions[b.id] || []) {
      const prior = entries.get(s.id);
      const ids = [...new Set([...(prior?.trackIds || []), ...(s.display_track_ids || [])])];
      let isAllTracks = false;
      if (allTrackIds) {
        const assigned = s.track_ids;
        if (!Array.isArray(assigned) || assigned.some(id => !allTrackIds.has(id))) {
          throw conferenceUnavailable('invalid-rows');
        }
        // A trackless session is common to every ticket under the existing
        // entitlement rule. Zero/one-track events keep their ordinary labels.
        isAllTracks = allTrackIds.size > 1 &&
          (assigned.length === 0 || [...allTrackIds].every(id => assigned.includes(id)));
      }
      entries.set(s.id, {
        id: s.id, title: s.title || 'Session', description: null,
        location: s.location || event.summary.location, trackIds: ids,
        ...(allTrackIds ? { isAllTracks } : {}),
        timing: conferenceTiming(s.start_time, s.end_time, event.summary.timing.timezone, now,
          { durationMinutes: s.duration_minutes, session: true }),
      });
    }
  }
  return { tracks: [...tracks.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
    .map(({ order, ...track }) => track), entries: [...entries.values()].sort(conferenceOrder) };
}
function nextFromEntries(event, entries, basis) {
  return entries.map(e => ({
    key: `${event.type}:${event.id}:${e.id}`, eventId: event.id, eventType: event.type,
    sessionId: e.id.startsWith('event:') ? null : e.id, title: e.title,
    location: e.location, timing: e.timing, basis,
  }));
}

export async function conferenceHome(db, viewer, now) {
  const bookingQrV1 = await bookingQrReady(db);
  const [simple, complex] = await Promise.all([
    conferenceOwnBookings(db, viewer, 'simple'), conferenceOwnBookings(db, viewer, 'complex'),
  ]);
  const [se, ce] = await Promise.all([
    eventsFor(db, viewer, 'simple', simple, now), eventsFor(db, viewer, 'complex', complex, now),
  ]);
  const cards = [], unavailable = [], candidates = [];
  for (const [type, bookings, events] of [['simple', simple, se], ['complex', complex, ce]]) {
    for (const [id, event] of events) {
      const own = bookings.filter(b => b.event_id === id);
      cards.push({ key: `${type}:${id}`, event: event.summary, tickets: own.map(ticketInfo),
        canOpenAgenda: own.some(eligible) });
    }
    for (const b of bookings.filter(b => !events.has(b.event_id))) {
      unavailable.push({
        key: `${type}:unavailable:${b.id}`,
        event: { id: b.event_id || `unavailable:${b.id}`, type,
          title: b.event_name || 'Event no longer available', imageUrl: null, location: null,
          timing: { timezone: 'Europe/London', startsAt: null, endsAt: null,
            startsOn: null, endsOn: null, state: 'unscheduled' } },
        tickets: [ticketInfo(b)], canOpenAgenda: false,
      });
    }
  }
  const activeComplex = complex.filter(b => eligible(b) && ce.has(b.event_id) &&
    (ce.get(b.event_id).summary.timing.state !== 'past' || conferenceIsToday(ce.get(b.event_id).summary.timing, now)));
  const scope = await loadComplex(db, viewer, activeComplex);
  const tokens = await tokenMap(db, viewer, activeComplex);
  const legacyTickets = [
    ...simple.filter(b => eligible(b) && se.has(b.event_id)).map(b => qrTicket(b, se.get(b.event_id), null, b.check_in_token, now)),
    ...complexTickets(activeComplex, ce, scope, tokens, now),
  ];
  const tickets = bookingQrV1 ? [
    ...await bookingTickets(db, viewer, simple.filter(b => eligible(b) && se.has(b.event_id)), se, 'simple', now),
    ...await bookingTickets(db, viewer, activeComplex, ce, 'complex', now),
  ] : legacyTickets;
  for (const [id, event] of se) {
    if (event.summary.timing.state !== 'past' && simple.some(b => b.event_id === id && eligible(b))) {
      candidates.push(...nextFromEntries(event.summary, await simpleEntries(db, viewer, event, now), 'event_registration'));
    }
  }
  for (const [id, event] of ce) {
    const own = activeComplex.filter(b => b.event_id === id);
    if (!own.length) continue;
    const { entries } = scopedEntries(own, scope, event, now);
    candidates.push(...nextFromEntries(event.summary, entries, 'ticket_entitlement'));
  }
  const ordered = cards.sort((a, b) => conferenceOrder(
    { key: a.key, timing: a.event.timing }, { key: b.key, timing: b.event.timing }));
  const next = conferenceNext(candidates);
  const eventCandidates = cards.filter(card => card.canOpenAgenda).map(({ event }) => ({
    eventId: event.id, eventType: event.type, sessionId: null,
    title: event.title, location: event.location, timing: event.timing, basis: 'event_registration',
  }));
  return {
    conferenceV1: true, bookingQrV1, delegateBadgePreviewV1: true, serverTime: now.toISOString(), refreshAfterSeconds: 30,
    viewer: { firstName: viewer.firstName, lastName: viewer.lastName },
    todayTickets: tickets.filter(t => t.qr.status !== 'not_available' && conferenceIsToday(t.timing, now)).sort(conferenceOrder),
    registrations: { upcoming: ordered.filter(c => c.event.timing.state !== 'past'),
      past: ordered.filter(c => c.event.timing.state === 'past'), unavailable },
    next,
    upNextV1: true,
    upNext: conferenceUpNext([...eventCandidates, ...candidates], next),
  };
}

export async function conferenceAgenda(db, viewer, type, eventId, now, {
  logFailure, req, readSession, readMember, readUser,
} = {}) {
  const bookingQrV1 = await bookingQrReady(db);
  conferenceScope(type, eventId);
  const bookings = (await conferenceOwnBookings(db, viewer, type, { eventId })).filter(eligible);
  if (!bookings.length) throw missing();
  const events = await eventsFor(db, viewer, type, bookings, now), event = events.get(eventId);
  if (!event) throw missing();
  let entries, tracks = [], tickets, allocation = null, allTrackIds = null;
  if (type === 'simple') {
    entries = await simpleEntries(db, viewer, event, now);
    tickets = bookings.map(b => qrTicket(b, event, null, b.check_in_token, now));
  } else {
    const scope = await loadComplex(db, viewer, bookings);
    allocation = scope;
    allTrackIds = await agendaEventTrackIds(db, viewer, eventId);
    ({ entries, tracks } = scopedEntries(bookings, scope, event, now, allTrackIds));
    tickets = complexTickets(bookings, events, scope, await tokenMap(db, viewer, bookings), now);
  }
  const profiles = await conferenceSpeakers(db, viewer, { type, eventId, entries }, { readRows: conferenceRows, logFailure });
  // Feedback is optional. An unavailable survey projection must never blank
  // tickets/the agenda or masquerade as a successful empty feedback list.
  let feedback = { sessionSurveysV1: false, bySession: new Map() };
  try { feedback = await conferenceSessionSurveys(db, viewer, {
    type, eventId, entries, req, now, bookings, allocation,
  }); }
  catch { /* Capability false explicitly marks unavailable discovery. */ }
  // Personal agenda is optional. An unavailable intention table never blanks
  // the agenda; personalAgendaV1: false tells clients to fail closed.
  let personalAgendaState = {
    personalAgendaV1: type === 'simple',
    personalAgenda: emptyPersonalAgenda({ eligible: false }),
    selectedSet: new Set(),
  };
  if (type === 'complex') {
    try {
      personalAgendaState = await loadDelegatePersonalAgenda(db, {
        tenantId: viewer.tenantId,
        eventId,
        email: viewer.email,
        bookings,
        allTrackIds,
        entries,
      });
    } catch {
      personalAgendaState = {
        personalAgendaV1: false,
        personalAgenda: emptyPersonalAgenda({ eligible: false }),
        selectedSet: new Set(),
      };
    }
  }
  // Linked member groups are optional. A transient failure never blanks the agenda;
  // omitting linkedMemberGroupsV1 causes mobile clients to fail closed.
  const linkedGroups = await conferenceLinkedMemberGroups(db, viewer, {
    type,
    eventId,
    ownerGroupId: event.raw.member_group_id || null,
    now,
    req,
    readSession,
    readMember,
    readUser,
  });
  return {
    conferenceV1: true, bookingQrV1, delegateBadgePreviewV1: true, serverTime: now.toISOString(),
    event: { ...event.summary, speakerIds: profiles.eventSpeakerIds },
    tracks, entries: entries.map(entry => ({ ...entry, isAllTracks: entry.isAllTracks === true,
      speakerIds: profiles.entrySpeakerIds.get(entry.id) || [],
      surveys: feedback.bySession.get(entry.id) || [],
      intendedToAttend: personalAgendaState.selectedSet.has(entry.id),
      conflictingSessionIds: personalAgendaState.personalAgenda.conflictsBySessionId[entry.id] || [] })),
    tickets, bookingTickets: bookingQrV1 ? await bookingTickets(db, viewer, bookings, events, type, now) : [],
    speakerProfilesV1: profiles.speakerProfilesV1, speakers: profiles.speakers,
    sessionSurveysV1: feedback.sessionSurveysV1,
    personalAgendaV1: personalAgendaState.personalAgendaV1,
    ...(personalAgendaState.personalAgendaV1 ? { personalAgenda: personalAgendaState.personalAgenda } : {}),
    ...(linkedGroups.linkedMemberGroupsV1 ? {
      linkedMemberGroupsV1: true,
      linkedMemberGroups: linkedGroups.linkedMemberGroups,
    } : {}),
  };
}

export async function conferenceSetSessionIntention(db, viewer, {
  eventType = 'complex',
  eventId,
  sessionId,
  attending,
  source = 'mobile',
}, now) {
  if (eventType !== 'complex') {
    throw conferenceError(
      400,
      'Personal agenda session intentions are only supported for complex events',
      'CONFERENCE_INVALID_REQUEST',
    );
  }
  conferenceScope('complex', eventId);
  const bookings = (await conferenceOwnBookings(db, viewer, 'complex', { eventId })).filter(eligible);
  if (!bookings.length) throw missing();
  const events = await eventsFor(db, viewer, 'complex', bookings, now);
  const event = events.get(eventId);
  if (!event) throw missing();
  const scope = await loadComplex(db, viewer, bookings);
  const allTrackIds = await agendaEventTrackIds(db, viewer, eventId);
  const { entries } = scopedEntries(bookings, scope, event, now, allTrackIds);
  const result = await setDelegateSessionIntention(db, {
    tenantId: viewer.tenantId,
    eventId,
    email: viewer.email,
    memberId: viewer.memberId || null,
    sessionId,
    attending,
    source,
    bookings,
    allTrackIds,
    entries,
  });
  return {
    conferenceV1: true,
    personalAgendaV1: true,
    serverTime: now.toISOString(),
    ...result,
  };
}

export async function conferencePrepare(db, viewer, type, bookingId, now, { ensureSimple, ensureComplex }) {
  const bookingQrV1 = await bookingQrReady(db);
  conferenceScope(type, bookingId);
  const bookings = await conferenceOwnBookings(db, viewer, type, { bookingId }), b = bookings[0];
  if (!b) throw missing();
  const events = await eventsFor(db, viewer, type, [b], now), event = events.get(b.event_id);
  if (!event) throw missing();
  if (!eligible(b) || event.raw.is_online || event.raw.qr_on_confirmation === false) {
    throw conferenceError(409, 'Ticket is not eligible for an admission QR', 'CONFERENCE_TICKET_INELIGIBLE');
  }
  let token, prepared;
  if (type === 'simple') {
    token = await ensureSimple(b.id, viewer.tenantId, { db, strict: true });
    if (!token) throw conferenceUnavailable();
  } else {
    // Verify current scope before any missing-identity preparation.
    await loadComplex(db, viewer, [b]);
    prepared = await ensureComplex(b, viewer.tenantId, { db, strict: true, allowTicketless: true });
    if (bookingQrV1) await ensureComplexBookingToken(b.id, viewer.tenantId, { db });
  }
  // A concurrently cancelled/transferred/re-scoped ticket cannot disclose its
  // prepared identity to the old viewer.
  const current = (await conferenceOwnBookings(db, viewer, type, { bookingId }))[0];
  if (!current || !eligible(current) || current.event_id !== b.event_id ||
      (current.ticket_class_id ?? null) !== (b.ticket_class_id ?? null)) throw missing();
  const currentEvents = await eventsFor(db, viewer, type, [current], now);
  const currentEvent = currentEvents.get(current.event_id);
  if (!currentEvent || currentEvent.raw.is_online || currentEvent.raw.qr_on_confirmation === false) {
    throw conferenceError(409, 'Ticket is not eligible for an admission QR', 'CONFERENCE_TICKET_INELIGIBLE');
  }
  let tickets;
  if (type === 'simple') tickets = [qrTicket(current, currentEvent, null, token, now)];
  else {
    const scope = await loadComplex(db, viewer, [current]);
    const tokens = new Map(prepared.map(r => [`${b.event_id}:${b.id}:${r.session.id}`, r.token]));
    tickets = complexTickets([current], currentEvents, scope, tokens, now);
    if (tickets.some(t => t.qr.status !== 'ready')) throw conferenceUnavailable();
  }
  return { conferenceV1: true, bookingQrV1, serverTime: now.toISOString(), tickets,
    bookingTickets: bookingQrV1 ? await bookingTickets(db, viewer, [current], currentEvents, type, now) : [] };
}
