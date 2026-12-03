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
  + 'participant in the Event Registration Report. To fix this, turn on Require Registration in Zoom '
  + 'Provisioning: bookers are then registered with Zoom automatically, whether the meeting is linked '
  + 'to the whole event or to an agenda item. For an agenda-item meeting, only bookings confirmed after '
  + 'registration is turned on are registered; anyone who booked earlier would need to register in Zoom '
  + 'themselves, so turn it on before bookings open.';

/**
 * Registration setting for a complex-event session's Zoom meeting/webinar.
 * Meeting sessions are always created without registration and bookers are
 * registered with Zoom only for webinar sessions, so an auto-created meeting
 * session is registration-off. Returns null when unknown (Teams, or a linked
 * item that is not in the loaded lists).
 */
export function sessionZoomRegistrationRequired({ session, meetings = [], webinars = [] }) {
  if (!session || (session.online_provider || 'zoom') !== 'zoom') return null;
  const isWebinar = session.zoom_type === 'webinar';
  const linkExisting = session.zoom_link_mode === 'link_existing';
  const linkedId = isWebinar
    ? (session.zoom_webinar_id || (linkExisting ? session.link_existing_zoom_id : null))
    : (session.zoom_meeting_id || (linkExisting ? session.link_existing_zoom_id : null));
  const linked = linkedId
    ? linkedZoomRegistrationRequired({
      meetings, webinars,
      zoomMeetingId: isWebinar ? null : linkedId,
      zoomWebinarId: isWebinar ? linkedId : null,
    })
    : null;
  if (linked !== null) return linked;
  if (linkExisting) return null;
  if (isWebinar) return session.zoom_registration_required === true;
  return linkedId || session.auto_create_zoom ? false : null;
}

export const SESSION_REGISTRATION_OFF_NOTE =
  'For complex-event sessions, bookers are registered with Zoom automatically only for webinar sessions '
  + 'with Require Registration on. Meeting sessions never register bookers, so use a webinar session '
  + 'when attendance must be matched automatically.';

export const SESSION_MEETING_REGISTRATION_NOTE =
  'Require Registration is available for webinar sessions only. Meeting sessions are created without '
  + 'registration and bookers are not registered with Zoom, so tracked attendance has to be matched by an '
  + 'administrator. Choose Webinar to register bookers automatically.';
