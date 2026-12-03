// Zoom links are stored under two conventions:
//   - event / event_agenda_item: the local zoom_meeting / zoom_webinar row PK (UUID)
//   - complex_event_session: the external numeric Zoom meeting/webinar ID
// Attendance sync needs the external ID for the Zoom Reports API, so accept
// both forms rather than assuming the local-PK convention everywhere.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZOOM_EXTERNAL_ID_RE = /^\d{9,12}$/;

export async function resolveZoomApiId(db, tenantId, storedId, zoomType) {
  const value = String(storedId ?? '').trim();
  const isWebinar = zoomType === 'webinar';
  const label = isWebinar ? 'webinar' : 'meeting';
  if (!value) throw new Error(`No Zoom ${label} is linked`);

  if (UUID_RE.test(value)) {
    const table = isWebinar ? 'zoom_webinar' : 'zoom_meeting';
    const column = isWebinar ? 'zoom_webinar_id' : 'zoom_meeting_id';
    const { data, error } = await db.from(table).select(column)
      .eq('tenant_id', tenantId).eq('id', value).maybeSingle();
    if (error) throw new Error(`Failed to resolve Zoom ${label}: ${error.message}`);
    if (!data) throw new Error('Zoom record not found in database');
    if (!data[column]) throw new Error('Zoom record exists but has no Zoom API ID');
    return String(data[column]);
  }

  if (ZOOM_EXTERNAL_ID_RE.test(value)) return value;

  throw new Error(`Unrecognised Zoom ${label} identifier`);
}
