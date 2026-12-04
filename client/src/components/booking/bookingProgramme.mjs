import { resolveScopeTimezone } from "../../../../shared/complexTicketSessionScope.js";

/** Combine server-scoped rows, never infer entitlement from a display name. */
export function buildBookingProgramme(bookings = []) {
  const active = bookings.filter(b => b.status !== "cancelled");
  const sessions = new Map();
  const tracks = new Map();
  let incomplete = false;
  let timezone;
  for (const booking of active) {
    const programme = booking._programme;
    if (programme?.status !== "ready" || !Array.isArray(booking._sessions) || !Array.isArray(programme.tracks)) {
      incomplete = true;
      continue;
    }
    const zone = resolveScopeTimezone(programme.timezone);
    if (timezone && timezone !== zone) { incomplete = true; continue; }
    timezone = zone;
    for (const track of programme.tracks) tracks.set(track.id, { ...track, schedule_key: track.id });
    for (const session of booking._sessions) {
      if (!session.id || !Array.isArray(session.display_track_ids)) { incomplete = true; continue; }
      const previous = sessions.get(session.id);
      sessions.set(session.id, {
        ...session,
        track_keys: [...new Set([...(previous?.track_keys || []), ...session.display_track_ids])],
      });
    }
  }
  const eventTracks = [...tracks.values()].sort((a, b) =>
    (a.display_order ?? 0) - (b.display_order ?? 0) || a.id.localeCompare(b.id));
  const result = [...sessions.values()].sort((a, b) =>
    (Date.parse(a.start_time) || Infinity) - (Date.parse(b.start_time) || Infinity) || a.id.localeCompare(b.id));
  // Bad/incomplete metadata is never an excuse to show an unfiltered schedule.
  if (result.some(s => s.track_keys.some(id => !tracks.has(id)))) incomplete = true;
  for (const session of result) {
    session.track_names = session.track_keys.map(id => tracks.get(id)?.name).filter(Boolean);
    session.track_name = session.track_names[0] || null;
  }
  return { sessions: result, eventTracks, timezone: resolveScopeTimezone(timezone), incomplete, activeCount: active.length, combined: bookings.length > 1 };
}
