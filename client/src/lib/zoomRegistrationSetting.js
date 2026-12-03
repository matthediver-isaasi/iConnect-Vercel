// Zoom "Require Registration" helpers. Attendance tracking can only match a
// Zoom participant to a booking automatically when Zoom reports an email or
// registrant ID, which Zoom gives for guests only when registration is on.

export const REGISTRATION_FILTERS = ['all', 'required', 'off'];

/** true / false from the stored local row; null when unknown. */
export function registrationRequiredOf(item) {
  if (!item || typeof item.registration_required !== 'boolean') return null;
  return item.registration_required;
}

export function matchesRegistrationFilter(item, filter) {
  if (!filter || filter === 'all') return true;
  const required = registrationRequiredOf(item);
  return filter === 'required' ? required === true : required === false;
}

export function countRegistrationOff(items) {
  return (items || []).filter(item => registrationRequiredOf(item) === false).length;
}

/**
 * Registration setting for the meeting/webinar an event or agenda item links.
 * Linked values may be the local row ID or the external Zoom ID.
 */
export function linkedZoomRegistrationRequired({ meetings = [], webinars = [], zoomMeetingId, zoomWebinarId }) {
  const find = (items, id, externalField) => {
    if (!id) return undefined;
    const key = String(id);
    return items.find(item => String(item.id) === key || String(item[externalField] || '') === key);
  };
  const item = zoomWebinarId
    ? find(webinars, zoomWebinarId, 'zoom_webinar_id')
    : find(meetings, zoomMeetingId, 'zoom_meeting_id');
  return item ? registrationRequiredOf(item) : null;
}

export const REGISTRATION_OFF_ATTENDANCE_WARNING =
  'This Zoom meeting does not require registration, so Zoom will not report most attendees’ emails. '
  + 'Attendance cannot be matched to bookings automatically; an administrator will have to link each '
  + 'participant in the Event Registration Report. For a meeting linked to the whole event, turn on '
  + 'Require Registration in Zoom Provisioning (bookers are then registered with Zoom automatically). '
  + 'Agenda-item meetings do not yet register bookers, so leave those unchanged.';
