/**
 * Builds provider-neutral in-person check-in attendance details for
 * `/EventRegistrationReport` from simple `booking.checked_in_at`, complex
 * `complex_event_booking_checkin`, and `complex_event_session_checkin`.
 */

function isEventEndedForAttendance(eventInfo, nowMs) {
  const raw = eventInfo?.end_date || eventInfo?.start_date;
  if (!raw) return false;
  // Date-only strings (YYYY-MM-DD) should be treated as ended only after that day finishes (UTC).
  const isDateOnly = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim());
  const ts = Date.parse(isDateOnly ? `${raw.trim()}T23:59:59.999Z` : raw);
  return Number.isFinite(ts) && ts < nowMs;
}

function buildInPersonDetail({
  targetId,
  attendanceTargetId,
  targetType,
  targetTitle,
  targetStartAt = null,
  targetEndAt = null,
  bookingType,
  status,
  checkedInAt = null,
  checkedInBy = null,
}) {
  return {
    target_id: targetId,
    attendance_target_id: attendanceTargetId,
    target_type: targetType,
    target_title: targetTitle,
    target_start_at: targetStartAt,
    target_end_at: targetEndAt,
    provider: 'in_person',
    provider_target_type: 'check_in',
    booking_type: bookingType,
    status,
    duration_seconds: null,
    duration_minutes: null,
    threshold_minutes: null,
    joined_at: checkedInAt || null,
    left_at: null,
    checked_in_at: checkedInAt || null,
    checked_in_by: checkedInBy || null,
    interval_count: checkedInAt ? 1 : 0,
    match_status: checkedInAt ? 'matched' : null,
    matched_by: checkedInAt ? 'check_in' : null,
    outcome_updated_at: checkedInAt || null,
    sync_status: null,
    sync_attempted_at: null,
    sync_error_code: null,
    sync_error_message: null,
  };
}

/**
 * Merges in-person check-in attendance into `attendanceByBookingId` for all
 * non-online events in `eventMap`.
 */
export function mergeInPersonCheckinAttendance({
  allBookings = [],
  eventMap = {},
  attendanceByBookingId = {},
  complexArrivalByBookingId = new Map(),
  complexSessionsByBookingId = new Map(),
  sessionLabelById = new Map(),
  now = new Date(),
}) {
  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  let anyInPersonAttendance = false;

  for (const booking of allBookings) {
    const eventInfo = eventMap[booking.event_id];
    if (!eventInfo || eventInfo.is_online === true) continue;

    anyInPersonAttendance = true;
    const isComplex = eventInfo.is_complex === true || booking._report_booking_source === 'complex';
    const bookingType = isComplex ? 'complex_event_booking' : 'booking';
    const eventEnded = isEventEndedForAttendance(eventInfo, nowMs);
    const existing = attendanceByBookingId[booking.id] || [];
    const added = [];

    if (!isComplex) {
      if (booking.checked_in_at) {
        added.push(buildInPersonDetail({
          targetId: booking.event_id,
          attendanceTargetId: `in_person:event:${booking.event_id}`,
          targetType: 'event',
          targetTitle: eventInfo.title || 'Event check-in',
          targetStartAt: eventInfo.start_date || null,
          targetEndAt: eventInfo.end_date || null,
          bookingType,
          status: 'attended',
          checkedInAt: booking.checked_in_at,
          checkedInBy: booking.checked_in_by || null,
        }));
      } else if (booking.status === 'confirmed' && existing.length === 0) {
        added.push(buildInPersonDetail({
          targetId: booking.event_id,
          attendanceTargetId: `in_person:event:${booking.event_id}`,
          targetType: 'event',
          targetTitle: eventInfo.title || 'Event check-in',
          targetStartAt: eventInfo.start_date || null,
          targetEndAt: eventInfo.end_date || null,
          bookingType,
          status: eventEnded ? 'absent' : 'pending',
        }));
      }
    } else {
      const arrival = complexArrivalByBookingId.get(booking.id) || null;
      const sessionRows = (complexSessionsByBookingId.get(booking.id) || []).filter((r) => r?.checked_in_at);

      if (arrival?.checked_in_at) {
        added.push(buildInPersonDetail({
          targetId: booking.event_id,
          attendanceTargetId: `in_person:arrival:${booking.event_id}`,
          targetType: 'event',
          targetTitle: 'Event arrival',
          targetStartAt: eventInfo.start_date || null,
          targetEndAt: eventInfo.end_date || null,
          bookingType,
          status: 'attended',
          checkedInAt: arrival.checked_in_at,
          checkedInBy: arrival.checked_in_by || null,
        }));
      }

      for (const sc of sessionRows) {
        const meta = sessionLabelById.get(sc.session_id);
        added.push(buildInPersonDetail({
          targetId: sc.session_id,
          attendanceTargetId: `in_person:session:${sc.session_id}`,
          targetType: 'complex_event_session',
          targetTitle: meta?.title || 'Session',
          targetStartAt: meta?.start_time || null,
          targetEndAt: meta?.end_time || null,
          bookingType,
          status: 'attended',
          checkedInAt: sc.checked_in_at,
          checkedInBy: sc.checked_in_by || null,
        }));
      }

      if (added.length === 0 && booking.status === 'confirmed' && existing.length === 0) {
        added.push(buildInPersonDetail({
          targetId: booking.event_id,
          attendanceTargetId: `in_person:arrival:${booking.event_id}`,
          targetType: 'event',
          targetTitle: 'Event arrival',
          targetStartAt: eventInfo.start_date || null,
          targetEndAt: eventInfo.end_date || null,
          bookingType,
          status: eventEnded ? 'absent' : 'pending',
        }));
      }
    }

    if (added.length > 0) {
      attendanceByBookingId[booking.id] = [...existing, ...added];
    }
  }

  return anyInPersonAttendance;
}
