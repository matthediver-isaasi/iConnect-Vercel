/**
 * Complex-event ticket entitlement: the ONE rule for "which sessions does this
 * ticket cover". Used by the server (check-in, reminders, confirmation email,
 * My Tickets, Zoom, waiting list, follow-ups, resource access, funnel scope,
 * registration report, public event API) and the client (editor, event page).
 *
 * A ticket covers a session when BOTH hold:
 *   Track: `all_tracks === true`, or the session has no track links at all
 *          (common/untracked sessions such as plenaries and lunch), or one of
 *          the session's track links (direct `complex_event_track_id` or
 *          `complex_event_session_track` junction rows) is in
 *          `linked_track_ids`. A restricted ticket with no tracks covers
 *          nothing — not even untracked sessions.
 *   Day:   `all_days !== false` (missing column = all days, so tickets saved
 *          before day restrictions existed behave exactly as before), or the
 *          session's start date in the event timezone is in `valid_days`
 *          (local `YYYY-MM-DD` calendar dates). A day-restricted ticket with no
 *          days covers nothing; a session without a start time cannot be
 *          placed on a day and is not covered by a day-restricted ticket.
 *
 * `ticket == null` means "no ticket class on the booking" (legacy bookings
 * made before ticket classes existed) and covers every session. Callers that
 * must fail closed on a missing ticket (funnel, follow-ups) check that first.
 *
 * This is the funnel session-scope behaviour (eventFunnelSessionScope.js)
 * plus days. Legacy consumers previously differed:
 *   - My Tickets / booking sessions listing / member-content retrieval:
 *     a restricted ticket with no tracks showed ALL sessions (now none);
 *     untracked sessions were dropped (now included); junction links ignored.
 *   - Legacy (non-funnel) check-in: untracked sessions and junction-only links
 *     were excluded (now included).
 *   - Confirmation email/ICS: matched tracks by name; restricted tickets with
 *     no tracks showed ALL sessions (now none).
 *   - Reminders: restricted tickets with no tracks were reminded for every
 *     session (now none); direct track links were ignored (now included).
 *   - Zoom change / waiting list / resource access: untracked sessions were
 *     excluded from restricted tickets (now included as common sessions).
 */

export const DEFAULT_TICKET_DAY_TIMEZONE = 'Europe/London';
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function resolveScopeTimezone(timezone) {
  if (typeof timezone === 'string' && timezone) {
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(0);
      return timezone;
    } catch { /* fall through */ }
  }
  return DEFAULT_TICKET_DAY_TIMEZONE;
}

const dayFormatters = new Map();
/** Local calendar date (YYYY-MM-DD) of an instant in the given timezone. */
export function sessionLocalDate(value, timezone) {
  if (value == null || value === '') return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const tz = resolveScopeTimezone(timezone);
  let fmt = dayFormatters.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    dayFormatters.set(tz, fmt);
  }
  const parts = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function isValidDayKey(day) {
  if (typeof day !== 'string' || !DAY_PATTERN.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/** Unique, sorted, valid YYYY-MM-DD values; anything else is dropped. */
export function normalizeValidDays(days) {
  if (!Array.isArray(days)) return [];
  return [...new Set(days.filter(isValidDayKey))].sort();
}

export function ticketAllDays(ticket) {
  return !ticket || ticket.all_days !== false;
}

export function ticketAllTracks(ticket) {
  return !ticket || ticket.all_tracks === true;
}

/**
 * Map sessionId -> Set(trackId) from direct links, junction rows and (for
 * schemas that only carry a track name) a case-insensitive name match.
 */
export function buildSessionTrackLinks(sessions, junctions = [], tracks = []) {
  const byName = new Map();
  for (const t of tracks || []) {
    if (t?.id && typeof t.name === 'string') byName.set(t.name.trim().toLowerCase(), t.id);
  }
  const links = new Map();
  for (const s of sessions || []) {
    if (!s?.id) continue;
    const set = new Set();
    if (s.complex_event_track_id) set.add(s.complex_event_track_id);
    else if (typeof s.track_name === 'string' && byName.has(s.track_name.trim().toLowerCase())) {
      set.add(byName.get(s.track_name.trim().toLowerCase()));
    }
    links.set(s.id, set);
  }
  for (const j of junctions || []) {
    const set = links.get(j?.complex_event_session_id);
    if (set && j.complex_event_track_id) set.add(j.complex_event_track_id);
  }
  return links;
}

function toSet(value) {
  if (value instanceof Set) return value;
  return new Set(Array.isArray(value) ? value.filter(Boolean) : []);
}

export function ticketCoversTrackLinks(ticket, sessionTrackIds) {
  if (ticketAllTracks(ticket)) return true;
  const selected = Array.isArray(ticket.linked_track_ids) ? ticket.linked_track_ids : [];
  if (!selected.length) return false;
  const ids = toSet(sessionTrackIds);
  if (!ids.size) return true;
  return selected.some(id => ids.has(id));
}

export function ticketCoversDay(ticket, day) {
  if (ticketAllDays(ticket)) return true;
  if (!day) return false;
  return normalizeValidDays(ticket.valid_days).includes(day);
}

/**
 * @param ticket  ticket class row (or null for "no ticket class")
 * @param session { id, start_time, complex_event_track_id? }
 * @param opts    { trackIds?: Set|array, timezone }
 */
export function ticketCoversSession(ticket, session, { trackIds, timezone } = {}) {
  if (!ticket) return true;
  const links = trackIds ?? (session?.complex_event_track_id ? [session.complex_event_track_id] : []);
  if (!ticketCoversTrackLinks(ticket, links)) return false;
  if (ticketAllDays(ticket)) return true;
  return ticketCoversDay(ticket, sessionLocalDate(session?.start_time, timezone));
}

/**
 * Sessions covered by the ticket, in input order.
 * @param opts { links?: Map(sessionId -> Set(trackId)), junctions?, tracks?, timezone }
 */
export function coveredSessions(ticket, sessions, { links, junctions, tracks, timezone } = {}) {
  const list = Array.isArray(sessions) ? sessions : [];
  if (!ticket) return list.slice();
  const map = links || buildSessionTrackLinks(list, junctions, tracks);
  return list.filter(s => ticketCoversSession(ticket, s, { trackIds: map.get(s.id) || new Set(), timezone }));
}

/** Distinct event days from the schedule, sorted, in the event timezone. */
export function eventScheduleDays(sessions, timezone) {
  const days = new Set();
  for (const s of sessions || []) {
    const d = sessionLocalDate(s?.start_time, timezone);
    if (d) days.add(d);
  }
  return [...days].sort();
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Tue 12 May" for a local calendar date key (timezone-independent). */
export function formatTicketDay(day) {
  if (!isValidDayKey(day)) return String(day || '');
  const d = new Date(`${day}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Human label for a ticket's day scope: "All days", "No days", or "Tue 12 May, Wed 13 May". */
export function ticketDaysLabel(ticket) {
  if (ticketAllDays(ticket)) return 'All days';
  const days = normalizeValidDays(ticket.valid_days);
  return days.length ? days.map(formatTicketDay).join(', ') : 'No days';
}

/** Shift each valid day by a whole number of days (event duplication). */
export function shiftValidDays(days, offsetDays) {
  const n = Number(offsetDays);
  const list = normalizeValidDays(days);
  if (!Number.isFinite(n) || n === 0) return list;
  return normalizeValidDays(list.map(day => {
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + Math.round(n));
    return d.toISOString().slice(0, 10);
  }));
}

/**
 * Editor warnings; never rewrites saved choices.
 * - ticket days with no scheduled sessions
 * - schedule days that no day-restricted ticket covers, once any ticket is
 *   day-restricted (`allDaysTicketExists` says whether an all-days ticket
 *   still covers them, so the editor can soften the message)
 */
export function ticketDayWarnings(tickets, sessions, timezone) {
  const scheduleDays = eventScheduleDays(sessions, timezone);
  const scheduleSet = new Set(scheduleDays);
  const staleByTicket = new Map();
  const covered = new Set();
  let restricted = false;
  let allDaysTicketExists = false;
  for (const t of tickets || []) {
    if (ticketAllDays(t)) { allDaysTicketExists = true; continue; }
    restricted = true;
    const days = normalizeValidDays(t.valid_days);
    days.forEach(d => covered.add(d));
    const stale = days.filter(d => !scheduleSet.has(d));
    if (stale.length) staleByTicket.set(t, stale);
  }
  const uncoveredDays = restricted ? scheduleDays.filter(d => !covered.has(d)) : [];
  return { scheduleDays, staleByTicket, uncoveredDays, allDaysTicketExists };
}

/**
 * Public schedule: sessions covered by at least one of the given tickets.
 * Sessions must carry `track_ids` (union of direct and junction links, as
 * returned by the public sessions API); names are never used for matching
 * because track names can repeat.
 */
export function sessionsCoveredByAnyTicket(tickets, sessions, timezone) {
  const list = Array.isArray(sessions) ? sessions : [];
  const ticketList = Array.isArray(tickets) ? tickets : [];
  return list.filter(s => {
    const trackIds = new Set(Array.isArray(s?.track_ids) ? s.track_ids : []);
    return ticketList.some(tc => ticketCoversSession(tc, s, { trackIds, timezone }));
  });
}

/**
 * Public "See tickets" for one schedule day or track: the tickets (in input
 * order) that cover at least one of the given sessions. Sessions carry
 * `track_ids` like sessionsCoveredByAnyTicket.
 */
export function ticketsCoveringAnySession(tickets, sessions, timezone) {
  const list = Array.isArray(sessions) ? sessions : [];
  const ticketList = Array.isArray(tickets) ? tickets : [];
  return ticketList.filter(tc => list.some(s => ticketCoversSession(tc, s, {
    trackIds: new Set(Array.isArray(s?.track_ids) ? s.track_ids : []),
    timezone,
  })));
}
