/**
 * Server loaders for the shared complex-event ticket entitlement rule
 * (shared/complexTicketSessionScope.js). Reads tolerate the ticket day columns
 * (`all_days`, `valid_days`) being absent until their migration is installed:
 * a missing column means "all days", i.e. the pre-existing behaviour.
 */
import {
  buildSessionTrackLinks, coveredSessions, ticketAllDays, ticketAllTracks,
  resolveScopeTimezone, ticketCoversSession,
} from '../../shared/complexTicketSessionScope.js';

export const TICKET_DAY_COLUMNS = 'all_days, valid_days';

export function isMissingTicketDayColumn(error) {
  if (!error) return false;
  const text = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`;
  return error.code === '42703' || error.code === 'PGRST204' || /all_days|valid_days/.test(text);
}

/**
 * `run(columns)` must build and execute the whole query. Runs it with the day
 * columns appended, retrying without them when they are not installed.
 */
export async function selectWithTicketDays(run, baseColumns) {
  const result = await run(`${baseColumns}, ${TICKET_DAY_COLUMNS}`);
  if (result?.error && isMissingTicketDayColumn(result.error)) return run(baseColumns);
  return result;
}

const scopeFail = () => { throw new Error('Registered session scope could not be verified completely'); };

async function completeRows(query, key = row => row.id) {
  const rows = [], seen = new Set();
  for (let offset = 0; offset < 10000; offset += 500) {
    const { data, error } = await query().range(offset, offset + 499);
    if (error || !Array.isArray(data)) scopeFail();
    for (const row of data) {
      const id = key(row); if (!id || seen.has(id)) scopeFail(); seen.add(id); rows.push(row);
    }
    if (data.length < 500) return rows;
  }
  scopeFail();
}

/** complex_event id -> timezone (missing/failed lookups fall back to the default). */
export async function loadEventTimezones(db, eventIds, tenantId = null, { strict = false } = {}) {
  const ids = [...new Set((eventIds || []).filter(Boolean))];
  const out = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    let q = db.from('complex_event').select('id, timezone').in('id', ids.slice(i, i + 100));
    if (tenantId) q = q.eq('tenant_id', tenantId);
    const { data, error } = await q;
    if (error || !Array.isArray(data)) {
      if (strict) scopeFail();
      continue;
    }
    for (const row of data) out.set(row.id, resolveScopeTimezone(row.timezone));
  }
  for (const id of ids) if (!out.has(id)) {
    if (strict) scopeFail();
    out.set(id, resolveScopeTimezone(null));
  }
  return out;
}

/** Junction rows for sessions, chunked. Non-strict mode ignores read failures. */
export async function loadSessionJunctions(db, sessionIds, { tenantId = null, strict = false } = {}) {
  const ids = [...new Set((sessionIds || []).filter(Boolean))];
  const rows = [];
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const build = () => {
      let q = db.from('complex_event_session_track')
        .select('complex_event_session_id, complex_event_track_id')
        .in('complex_event_session_id', batch);
      if (tenantId) q = q.eq('tenant_id', tenantId);
      return q.order('complex_event_session_id').order('complex_event_track_id');
    };
    if (strict) {
      const found = await completeRows(build, r => r.complex_event_session_id && r.complex_event_track_id
        ? `${r.complex_event_session_id}:${r.complex_event_track_id}` : null);
      if (found.some(r => !batch.includes(r.complex_event_session_id))) scopeFail();
      rows.push(...found);
    } else {
      const { data, error } = await build();
      if (!error && Array.isArray(data)) rows.push(...data);
    }
  }
  return rows;
}

const SCOPE_SESSION_COLUMNS = 'id,title,start_time,end_time,location,is_online,complex_event_track_id,complex_event_id,tenant_id';

/**
 * Sessions covered by one ticket class on one complex event, with track names.
 * strict: complete paging, tenant/event bound, every failure throws (funnel,
 * strict check-in). Non-strict: legacy best effort (null ticket class = all).
 */
export async function loadTicketSessionScope({
  db, tenantId = null, eventId, ticketClassId = null, timezone = null, strict = false, allowTicketless = false,
}) {
  if (strict && (!db || !tenantId || !eventId || (!ticketClassId && !allowTicketless))) scopeFail();
  if (!db || !eventId) return [];
  let ticket = null;
  if (ticketClassId) {
    const result = await selectWithTicketDays(columns => {
      let q = db.from('complex_event_ticket_class').select(columns).eq('id', ticketClassId);
      if (strict || tenantId) q = q.eq('complex_event_id', eventId);
      if (tenantId) q = q.eq('tenant_id', tenantId);
      return q.maybeSingle();
    }, 'id, all_tracks, linked_track_ids');
    if (strict && (result.error || !result.data)) scopeFail();
    // A booking that names a ticket class whose row cannot be read (error or
    // missing) is not a ticketless booking: never widen it to every session.
    if (result.error || !result.data) return [];
    ticket = result.data;
    if (strict) {
      if (ticket.linked_track_ids != null && !Array.isArray(ticket.linked_track_ids)) scopeFail();
      if (ticket.all_days === false && ticket.valid_days != null && !Array.isArray(ticket.valid_days)) scopeFail();
    }
  }
  if (ticket && !ticketAllTracks(ticket) && !(ticket.linked_track_ids || []).length) return [];
  if (ticket && !ticketAllDays(ticket) && !(ticket.valid_days || []).length) return [];

  const buildSessions = () => {
    let q = db.from('complex_event_session').select(SCOPE_SESSION_COLUMNS).eq('complex_event_id', eventId);
    if (tenantId) q = q.eq('tenant_id', tenantId);
    return strict ? q.order('id') : q.order('start_time', { ascending: true });
  };
  let sessions;
  if (strict) sessions = await completeRows(buildSessions);
  else {
    const { data } = await buildSessions();
    sessions = Array.isArray(data) ? data : [];
  }
  if (!sessions.length) return [];

  const junctions = await loadSessionJunctions(db, sessions.map(s => s.id), { strict });
  const links = buildSessionTrackLinks(sessions, junctions);
  let tz = timezone;
  if (ticket && !ticketAllDays(ticket) && !tz) {
    tz = (await loadEventTimezones(db, [eventId], tenantId, { strict })).get(eventId);
  }
  const covered = coveredSessions(ticket, sessions, { links, timezone: tz });

  const trackIds = [...new Set([...(ticket?.linked_track_ids || []), ...covered.flatMap(s => [...links.get(s.id)])])];
  const names = new Map();
  for (let i = 0; i < trackIds.length; i += 100) {
    const batch = trackIds.slice(i, i + 100);
    let q = db.from('complex_event_track').select('id,name').in('id', batch);
    if (strict || tenantId) q = q.eq('complex_event_id', eventId);
    if (tenantId) q = q.eq('tenant_id', tenantId);
    const { data, error } = await q;
    if (strict && (error || !Array.isArray(data) || data.length !== batch.length)) scopeFail();
    for (const row of data || []) names.set(row.id, row.name);
  }
  return covered.map(s => ({
    ...s,
    track_name: [...links.get(s.id)].map(id => names.get(id)).filter(Boolean).join(' / ') || null,
  }));
}

/**
 * Coverage context for individually-known sessions (resource/session links):
 * Map sessionId -> { session, trackIds:Set, timezone }.
 */
export async function loadSessionCoverageContext(db, tenantId, sessionIds) {
  const ids = [...new Set((sessionIds || []).filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  const sessions = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from('complex_event_session')
      .select('id, complex_event_id, complex_event_track_id, start_time')
      .eq('tenant_id', tenantId).in('id', ids.slice(i, i + 100));
    if (error) throw error;
    sessions.push(...(data || []));
  }
  const junctions = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from('complex_event_session_track')
      .select('complex_event_session_id, complex_event_track_id')
      .eq('tenant_id', tenantId).in('complex_event_session_id', ids.slice(i, i + 100));
    if (error) throw error;
    junctions.push(...(data || []));
  }
  const links = buildSessionTrackLinks(sessions, junctions);
  const timezones = await loadEventTimezones(db, sessions.map(s => s.complex_event_id), tenantId);
  for (const s of sessions) {
    out.set(s.id, { session: s, trackIds: links.get(s.id), timezone: timezones.get(s.complex_event_id) });
  }
  return out;
}

/** True when the ticket covers the session described by a coverage-context entry. */
export function ticketCoversContext(ticket, entry) {
  if (!entry) return false;
  return ticketCoversSession(ticket, entry.session, { trackIds: entry.trackIds, timezone: entry.timezone });
}

/** Read ticket classes by id with day columns when installed. */
export async function loadTicketClassesById(db, ids, { tenantId = null, columns = 'id, linked_track_ids, all_tracks', strict = false } = {}) {
  const list = [...new Set((ids || []).filter(Boolean))];
  const map = new Map();
  for (let i = 0; i < list.length; i += 100) {
    const batch = list.slice(i, i + 100);
    const build = cols => {
      let q = db.from('complex_event_ticket_class').select(cols).in('id', batch);
      if (tenantId) q = q.eq('tenant_id', tenantId);
      return q;
    };
    const { data, error } = strict
      ? { data: await completeRows(() => ({
        range: (start, end) => selectWithTicketDays(cols => build(cols).order('id').range(start, end), columns),
      })) }
      : await selectWithTicketDays(build, columns);
    if (error) throw error;
    for (const row of data || []) map.set(row.id, row);
  }
  return map;
}

const LIVE_SESSION_COLUMNS = 'id, complex_event_id, complex_event_track_id, title, start_time, end_time, location, is_online';
const ALT_SESSION_COLUMNS = 'id, event_id, complex_event_track_id, title, start_time, end_time, track_name, delivery_mode, location';

/**
 * Sessions for several complex events, keyed by event id. Tolerates both the
 * live schema (`complex_event_id`) and the alternative `event_id` schema.
 */
export async function loadSessionsForEvents(db, eventIds, tenantId, { strict = false } = {}) {
  const ids = [...new Set((eventIds || []).filter(Boolean))];
  const byEvent = new Map(ids.map(id => [id, []]));
  if (!ids.length) return byEvent;
  const run = async (columns, parent) => {
    // Strict mode requires complete, scoped rows, not extra schema columns.
    // Sessions store their authored end_time; duration_minutes is not part of
    // the supported session projections on either schema.
    const build = () => db.from('complex_event_session').select(columns)
      .in(parent, ids).eq('tenant_id', tenantId).order(strict ? 'id' : 'start_time', { ascending: true });
    if (!strict) return build();
    // Preserve the schema-compatibility retry, but never accept partial pages.
    const rows = [];
    for (let offset = 0; offset < 10000; offset += 500) {
      const result = await build().range(offset, offset + 499);
      if (result.error) return result;
      if (!Array.isArray(result.data)) scopeFail();
      rows.push(...result.data);
      if (result.data.length < 500) {
        if (new Set(rows.map(s => s.id)).size !== rows.length) scopeFail();
        return { data: rows };
      }
    }
    scopeFail();
  };
  let { data, error } = await run(LIVE_SESSION_COLUMNS, 'complex_event_id');
  if (error && (error.code === '42703' || error.code === 'PGRST204')) {
    ({ data, error } = await run(ALT_SESSION_COLUMNS, 'event_id'));
  }
  if (error) throw error;
  for (const s of data || []) {
    const eventId = s.complex_event_id || s.event_id;
    if (byEvent.has(eventId)) byEvent.get(eventId).push({ ...s, event_id: eventId, complex_event_id: eventId });
  }
  return byEvent;
}

/**
 * bookingId -> covered sessions (shared rule), for listings such as My Tickets
 * and the booking sessions endpoint. A booking without a ticket class sees the
 * whole programme; a booking whose ticket class cannot be found sees nothing.
 */
export async function resolveBookingSessions(db, tenantId, bookings, { programme = false } = {}) {
  const list = (bookings || []).filter(b => b?.id && b.event_id);
  const out = {};
  if (!list.length) return programme ? { sessions: out, programmes: {} } : out;
  const eventIds = [...new Set(list.map(b => b.event_id))];
  const sessionsByEvent = await loadSessionsForEvents(db, eventIds, tenantId, { strict: programme });
  const allSessions = [...sessionsByEvent.values()].flat();
  const [junctions, tickets, timezones] = await Promise.all([
    loadSessionJunctions(db, allSessions.map(s => s.id), { tenantId, strict: programme }),
    loadTicketClassesById(db, list.map(b => b.ticket_class_id), {
      tenantId, strict: programme,
      columns: programme ? 'id, complex_event_id, linked_track_ids, all_tracks' : 'id, linked_track_ids, all_tracks',
    }),
    loadEventTimezones(db, eventIds, tenantId, { strict: programme }),
  ]);
  const links = buildSessionTrackLinks(allSessions, junctions);
  const trackIds = [...new Set([...links.values()].flatMap(set => [...set]))];
  const names = new Map();
  const tracks = new Map();
  for (let i = 0; i < trackIds.length; i += 100) {
    const batch = trackIds.slice(i, i + 100);
    const build = () => db.from('complex_event_track')
      .select(programme ? 'id, name, complex_event_id, colour, display_order' : 'id, name')
      .eq('tenant_id', tenantId).in('id', batch);
    const result = programme ? { data: await completeRows(() => build().order('id')) } : await build();
    if (programme && result.data.length !== batch.length) scopeFail();
    for (const t of result.data || []) { names.set(t.id, t.name); tracks.set(t.id, t); }
  }
  const programmes = {};
  for (const b of list) {
    const sessions = sessionsByEvent.get(b.event_id) || [];
    if (b.ticket_class_id && (!tickets.has(b.ticket_class_id)
      || (programme && tickets.get(b.ticket_class_id).complex_event_id !== b.event_id))) {
      out[b.id] = [];
      programmes[b.id] = { status: 'unavailable' };
      continue;
    }
    const ticket = b.ticket_class_id ? tickets.get(b.ticket_class_id) : null;
    if (programme && ticket) {
      if (ticket.linked_track_ids != null && !Array.isArray(ticket.linked_track_ids)) scopeFail();
      if (ticket.all_days === false && ticket.valid_days != null && !Array.isArray(ticket.valid_days)) scopeFail();
    }
    out[b.id] = coveredSessions(ticket, sessions, { links, timezone: timezones.get(b.event_id) }).map(s => ({
      ...s,
      ...(programme ? {
        // Full canonical assignment is retained, but columns are projected for
        // THIS ticket before grouping. A shared session cannot add other tracks.
        track_ids: [...links.get(s.id)],
        display_track_ids: [...links.get(s.id)].filter(id => ticketAllTracks(ticket) || ticket.linked_track_ids.includes(id)),
      } : {}),
      track_name: (programme
        ? [...(links.get(s.id) || [])].filter(id => ticketAllTracks(ticket) || ticket.linked_track_ids.includes(id)).map(id => names.get(id)).filter(Boolean).join(' / ')
        : s.track_name || [...(links.get(s.id) || [])].map(id => names.get(id)).filter(Boolean).join(' / ')) || null,
    }));
    if (programme) {
      const visibleIds = new Set(out[b.id].flatMap(s => s.display_track_ids));
      const visibleTracks = [...visibleIds].map(id => tracks.get(id));
      if (visibleTracks.some(t => !t || t.complex_event_id !== b.event_id)) scopeFail();
      programmes[b.id] = {
        status: 'ready', timezone: timezones.get(b.event_id),
        tracks: visibleTracks.map(({ id, name, colour, display_order }) => ({ id, name, colour, display_order })),
      };
    }
  }
  return programme ? { sessions: out, programmes } : out;
}
