import { ticketAllTracks } from './complexTicketSessionScope.js';

function toTrackSet(values) {
  if (values instanceof Set) return new Set([...values].filter(Boolean));
  if (Array.isArray(values)) return new Set(values.filter(Boolean));
  return new Set();
}

function lookupTicketClass(ticketClassesById, ticketClassId) {
  if (!ticketClassId || !ticketClassesById) return null;
  if (ticketClassesById instanceof Map) return ticketClassesById.get(ticketClassId) || null;
  return ticketClassesById[ticketClassId] || null;
}

/**
 * Distinct authored event tracks that the delegate's confirmed bookings grant
 * access to. A legacy ticketless booking (ticket_class_id == null) or a ticket
 * with all_tracks === true grants access to every authored track on the event.
 */
export function computeAccessibleTrackIds(allTrackIds, bookings, ticketClassesById) {
  const eventTracks = toTrackSet(allTrackIds);
  const accessible = new Set();
  if (!eventTracks.size || !Array.isArray(bookings) || !bookings.length) return accessible;

  for (const booking of bookings) {
    if (!booking || booking.status !== 'confirmed') continue;
    if (!booking.ticket_class_id) {
      for (const id of eventTracks) accessible.add(id);
      continue;
    }
    const ticket = lookupTicketClass(ticketClassesById, booking.ticket_class_id);
    if (!ticket) continue;
    if (ticketAllTracks(ticket)) {
      for (const id of eventTracks) accessible.add(id);
      continue;
    }
    const linked = Array.isArray(ticket.linked_track_ids) ? ticket.linked_track_ids : [];
    for (const id of linked) {
      if (eventTracks.has(id)) accessible.add(id);
    }
  }
  return accessible;
}

/**
 * A delegate can build a personal agenda on a complex event when:
 *   1. The event has at least 2 authored tracks, AND
 *   2. The delegate's confirmed ticket(s) grant access to at least 2 of those tracks.
 */
export function computePersonalAgendaEligibility({ allTrackIds, bookings, ticketClassesById }) {
  const eventTracks = toTrackSet(allTrackIds);
  const accessible = computeAccessibleTrackIds(eventTracks, bookings, ticketClassesById);
  return {
    eligible: eventTracks.size >= 2 && accessible.size >= 2,
    eventTrackCount: eventTracks.size,
    accessibleTrackCount: accessible.size,
  };
}

function parseEntryBounds(entry) {
  const startRaw = entry?.timing?.startsAt ?? entry?.start_time ?? null;
  const endRaw = entry?.timing?.endsAt ?? entry?.end_time ?? null;
  if (!startRaw || !endRaw) return null;
  const startMs = Date.parse(startRaw);
  const endMs = Date.parse(endRaw);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  return { id: entry.id, startMs, endMs };
}

/**
 * Detects strictly overlapping time intervals among a delegate's selected
 * sessions. Back-to-back sessions (endA === startB) do NOT conflict.
 * Sessions without valid start/end timestamps never produce false conflicts.
 *
 * Returns a plain object keyed only by selected session IDs that have at least
 * one conflict: { [sessionId]: [otherSelectedSessionId, ...] }.
 */
export function findSessionTimeOverlaps(entries, selectedSessionIds) {
  const selectedSet = selectedSessionIds instanceof Set
    ? selectedSessionIds
    : new Set(Array.isArray(selectedSessionIds) ? selectedSessionIds : []);
  if (selectedSet.size < 2 || !Array.isArray(entries) || !entries.length) return {};

  const timed = [];
  for (const entry of entries) {
    if (!entry?.id || !selectedSet.has(entry.id)) continue;
    const bounds = parseEntryBounds(entry);
    if (bounds) timed.push(bounds);
  }

  const conflictsBySessionId = {};
  for (let i = 0; i < timed.length; i += 1) {
    const a = timed[i];
    for (let j = i + 1; j < timed.length; j += 1) {
      const b = timed[j];
      if (a.startMs < b.endMs && b.startMs < a.endMs) {
        if (!conflictsBySessionId[a.id]) conflictsBySessionId[a.id] = [];
        if (!conflictsBySessionId[b.id]) conflictsBySessionId[b.id] = [];
        conflictsBySessionId[a.id].push(b.id);
        conflictsBySessionId[b.id].push(a.id);
      }
    }
  }
  return conflictsBySessionId;
}
