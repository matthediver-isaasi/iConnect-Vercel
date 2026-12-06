import { formatInTimeZone } from 'date-fns-tz';
import { agendaInstant } from '../../shared/trainingAgendaBounds.js';
import { canonicalTimezone } from '../../shared/eventDisplayTimezones.js';

export function conferenceTimezone(value) {
  const zone = canonicalTimezone(value || 'Europe/London');
  if (!zone) throw new Error('Event timezone unavailable');
  return zone;
}

/** Never let the runtime/phone timezone interpret an unzoned value. */
export function conferenceInstant(value, timezone) {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
    const day = value.match(/^(\d{4}-\d{2}-\d{2})T/i)?.[1];
    const calendar = day ? new Date(`${day}T00:00:00Z`) : null;
    if (!calendar || !Number.isFinite(+calendar) || calendar.toISOString().slice(0, 10) !== day) return null;
    const d = new Date(value);
    return Number.isFinite(+d) ? d.toISOString() : null;
  }
  const m = value.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/);
  if (!m || Number(m[3] || 0) > 59) return null;
  try {
    const base = +new Date(agendaInstant(m[1], m[2], null, timezone));
    return new Date(base + Number(m[3] || 0) * 1000 + Number((m[4] || '').padEnd(3, '0'))).toISOString();
  } catch { return null; } // DST gaps/repeated minutes have no invented instant.
}

function localDay(value, instant, timezone) {
  if (instant) return formatInTimeZone(instant, timezone, 'yyyy-MM-dd');
  const match = typeof value === 'string' && value.match(/^(\d{4}-\d{2}-\d{2})(?:$|[T ])/);
  if (!match) return null;
  const d = new Date(`${match[1]}T00:00:00Z`);
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === match[1] ? match[1] : null;
}

export function conferenceTiming(start, end, timezone, now, { durationMinutes, session = false } = {}) {
  timezone = conferenceTimezone(timezone);
  const startsAt = conferenceInstant(start, timezone);
  let endsAt = conferenceInstant(end, timezone);
  if (!endsAt && startsAt && Number.isFinite(Number(durationMinutes)) && Number(durationMinutes) > 0) {
    endsAt = new Date(+new Date(startsAt) + Number(durationMinutes) * 60000).toISOString();
  }
  const startsOn = localDay(start, startsAt, timezone);
  const endsOn = localDay(end, endsAt, timezone) || startsOn;
  const timestamp = +new Date(now), today = formatInTimeZone(now, timezone, 'yyyy-MM-dd');
  let state = 'unscheduled';
  if (startsAt && endsAt && endsAt <= startsAt) {
    endsAt = null; // malformed historical range is not evidence of a live slot.
  } else if (endsAt && timestamp >= +new Date(endsAt)) state = 'past';
  else if (startsAt && timestamp < +new Date(startsAt)) state = 'upcoming';
  else if (startsAt && endsAt) state = 'live';
  else if (endsOn && today > endsOn) state = 'past';
  else if (startsOn && today < startsOn) state = 'upcoming';
  else if (!session && startsOn && endsOn && today >= startsOn && today <= endsOn) state = 'live';
  return { timezone, startsAt, endsAt, startsOn, endsOn, state };
}

export function conferenceIsToday(timing, now) {
  const today = formatInTimeZone(now, timing.timezone, 'yyyy-MM-dd');
  // Timed intervals are half-open: ending exactly at local midnight does not
  // make the ticket a ticket for the following day. Date-only ranges remain
  // inclusive because no exact end clock was authored.
  const lastDay = timing.endsAt
    ? formatInTimeZone(new Date(+new Date(timing.endsAt) - 1), timing.timezone, 'yyyy-MM-dd')
    : timing.endsOn || timing.startsOn;
  return !!timing.startsOn && timing.startsOn <= today && lastDay >= today;
}

export function conferenceOrder(a, b) {
  const ta = a.timing || a.event?.timing, tb = b.timing || b.event?.timing;
  const key = t => t?.startsAt || (t?.startsOn ? `${t.startsOn}T00:00:00` : '\uffff');
  return key(ta).localeCompare(key(tb)) || String(a.key || a.id).localeCompare(String(b.key || b.id));
}

export function conferenceNext(candidates) {
  const timed = candidates.filter(x => x.timing.startsAt && ['live', 'upcoming'].includes(x.timing.state));
  timed.sort((a, b) => (a.timing.state === 'live' ? 0 : 1) - (b.timing.state === 'live' ? 0 : 1) || conferenceOrder(a, b));
  if (!timed.length) return null;
  const { key, ...next } = timed[0];
  return { ...next, alternativeCount: timed.slice(1).filter(x => x.eventId === next.eventId &&
    x.eventType === next.eventType && x.sessionId !== next.sessionId &&
    x.timing.startsAt === next.timing.startsAt).length };
}

function upNextIdentity(item) {
  return item.sessionId === null
    ? `event:${item.eventType}:${item.eventId}`
    : `session:${item.eventType}:${item.eventId}:${item.sessionId}`;
}

/** Presentation only: candidates must already have passed server eligibility. */
export function conferenceUpNext(candidates, legacyNext) {
  const unique = new Map();
  for (const item of candidates) {
    if (!['live', 'upcoming'].includes(item.timing.state) ||
        !(item.timing.startsAt || item.timing.startsOn)) continue;
    const id = upNextIdentity(item);
    if (unique.has(id)) continue;
    const { eventId, eventType, sessionId, title, location, timing, basis } = item;
    unique.set(id, { id, eventId, eventType, sessionId, title, location, timing, basis });
  }
  const items = [...unique.values()].sort((a, b) =>
    (a.timing.state === 'live' ? 0 : 1) - (b.timing.state === 'live' ? 0 : 1) || conferenceOrder(a, b));
  // Parent events/date-only items must not change the legacy next selection.
  // If legacy next is null, the new banner can still browse a registered event.
  const initialItemId = legacyNext ? upNextIdentity(legacyNext) : items[0]?.id || null;
  if (initialItemId && !unique.has(initialItemId)) {
    throw new Error('Conference next item missing from browsing feed');
  }
  return { version: 1, complete: true, nextCursor: null, initialItemId, items };
}
