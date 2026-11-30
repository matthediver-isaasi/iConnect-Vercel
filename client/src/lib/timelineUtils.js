import { parseISO } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

const DEFAULT_PIXELS_PER_MINUTE = 2;
const DEFAULT_MIN_CARD_HEIGHT = 40;
const DEFAULT_MARKER_INTERVAL = 30;
const DEFAULT_TIMEZONE = "Europe/London";
const DEFAULT_FALLBACK_DURATION = 30;

function toDate(dateStr, timezone = DEFAULT_TIMEZONE) {
  if (!dateStr) return null;
  if (typeof dateStr !== "string") return new Date(dateStr);
  const hasOffset = /[+-]\d{2}(:\d{2})?$/.test(dateStr) || dateStr.endsWith("Z");
  if (hasOffset) {
    return parseISO(dateStr);
  }
  return fromZonedTime(dateStr, timezone);
}

export function computeTimelineLayout(sessions, {
  pixelsPerMinute = DEFAULT_PIXELS_PER_MINUTE,
  minCardHeight = DEFAULT_MIN_CARD_HEIGHT,
  markerInterval = DEFAULT_MARKER_INTERVAL,
  timezone = DEFAULT_TIMEZONE,
  fallbackDuration = DEFAULT_FALLBACK_DURATION,
} = {}) {
  const withStartTime = sessions.filter(s => s.start_time);
  if (withStartTime.length === 0) {
    return { totalHeight: 0, sessionLayouts: {}, timeMarkers: [], startMinutes: 0, endMinutes: 0 };
  }

  function getEffectiveEnd(s) {
    if (s.end_time) return toDate(s.end_time, timezone).getTime();
    const dur = s.duration_minutes || fallbackDuration;
    return toDate(s.start_time, timezone).getTime() + dur * 60000;
  }

  let earliestMs = Infinity;
  let latestMs = -Infinity;

  withStartTime.forEach(s => {
    const start = toDate(s.start_time, timezone).getTime();
    const end = getEffectiveEnd(s);
    if (start < earliestMs) earliestMs = start;
    if (end > latestMs) latestMs = end;
  });

  const earliestMinOfHour = parseInt(formatInTimeZone(new Date(earliestMs), timezone, "m"), 10);
  const snapOffsetMs = (earliestMinOfHour % markerInterval) * 60000;
  const snappedEarliestMs = earliestMs - snapOffsetMs;

  const getMinutesFromOrigin = (ms) => {
    return (ms - snappedEarliestMs) / 60000;
  };

  const totalMinutes = (latestMs - snappedEarliestMs) / 60000;

  // Use one expanded time axis for every track. Giving a short card a minimum
  // height without moving the following start time makes consecutive cards
  // overlap. Instead, constrain each session's end on the shared axis.
  const endMinutesCeiled = Math.ceil(totalMinutes / markerInterval) * markerInterval;
  const timedSessions = withStartTime.map(s => {
    const start = getMinutesFromOrigin(toDate(s.start_time, timezone).getTime());
    const end = getMinutesFromOrigin(getEffectiveEnd(s));
    return { session: s, start, end };
  });
  const boundaries = [...new Set([0, endMinutesCeiled,
    ...timedSessions.flatMap(s => [s.start, s.end])])].sort((a, b) => a - b);
  const endingAt = new Map();
  for (const s of timedSessions) {
    if (s.end > s.start) {
      if (!endingAt.has(s.end)) endingAt.set(s.end, []);
      endingAt.get(s.end).push(s.start);
    }
  }
  const positions = new Map();
  boundaries.forEach((minute, index) => {
    const previous = boundaries[index - 1];
    let position = index === 0 ? 0
      : positions.get(previous) + (minute - previous) * pixelsPerMinute;
    for (const start of endingAt.get(minute) || []) {
      position = Math.max(position, positions.get(start) + minCardHeight);
    }
    positions.set(minute, position);
  });
  function positionAt(minute) {
    if (positions.has(minute)) return positions.get(minute);
    const upper = boundaries.findIndex(boundary => boundary > minute);
    const left = boundaries[upper - 1];
    const right = boundaries[upper];
    return positions.get(left) + (minute - left) / (right - left)
      * (positions.get(right) - positions.get(left));
  }

  const sessionLayouts = {};
  let maxBottom = 0;
  timedSessions.forEach(({ session: s, start: startMin, end: endMin }) => {
    const id = s.id || s._localId;
    const durationMin = endMin - startMin;
    const rawHeight = durationMin * pixelsPerMinute;
    const top = positionAt(startMin);
    const height = Math.max(positionAt(endMin) - top, minCardHeight);
    const bottom = top + height;
    if (bottom > maxBottom) maxBottom = bottom;

    sessionLayouts[id] = { top, height, durationMinutes: durationMin, isCompressed: rawHeight < minCardHeight };
  });

  const totalHeight = Math.max(maxBottom, positionAt(endMinutesCeiled), 100);

  const timeMarkers = [];
  for (let min = 0; min <= endMinutesCeiled; min += markerInterval) {
    const markerDate = new Date(snappedEarliestMs + min * 60000);
    let label;
    try {
      label = formatInTimeZone(markerDate, timezone, "h:mm a");
    } catch {
      label = markerDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    }
    timeMarkers.push({
      top: positionAt(min),
      label,
      minutes: min,
    });
  }

  return {
    totalHeight,
    sessionLayouts,
    timeMarkers,
    startMinutes: 0,
    endMinutes: totalMinutes,
    snappedEarliestMs,
  };
}
