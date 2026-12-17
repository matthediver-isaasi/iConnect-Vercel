import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { syncAttendanceForEvent, syncAttendanceForMeeting } from '../../_lib/zoomAttendanceService.js';
import { resolveZoomApiId } from '../../_lib/zoomTargetResolution.js';

export function attendanceSyncMessage(result) {
  const base = `Synced ${result.participantCount} participants (${result.matchedCount} matched to bookings)`;
  const unmatched = result.unmatchedParticipantCount || 0;
  if (!unmatched) return base;
  return `${base}. ${unmatched} Zoom participant${unmatched === 1 ? '' : 's'} could not be matched`
    + ' — link them in the Event Registration Report.';
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const tenantContext = await getTenantContext(req);
  if (!tenantContext?.tenantId || !tenantContext.isAuthenticated) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const isAdmin = await hasAdminAccess(tenantContext);
  if (!isAdmin) {
    return res.status(403).json({ error: 'Admin access required' });
  }

  const tenantId = tenantContext.tenantId;

  const { eventId, sessionId } = req.body;

  if (!eventId) {
    return res.status(400).json({ error: 'eventId is required' });
  }

  try {
    if (sessionId) {
      const { data: session, error: sessionError } = await supabase
        .from('complex_event_session')
        .select('id, title, zoom_meeting_id, zoom_webinar_id, complex_event_id, end_time')
        .eq('id', sessionId)
        .eq('tenant_id', tenantId)
        .single();

      if (sessionError || !session) {
        return res.status(404).json({ error: 'Session not found' });
      }

      const isWebinar = !!session.zoom_webinar_id;
      const zoomRecordId = isWebinar ? session.zoom_webinar_id : session.zoom_meeting_id;
      const zoomType = isWebinar ? 'webinar' : 'meeting';

      if (!zoomRecordId) {
        return res.status(400).json({ error: 'Session is not linked to a Zoom meeting or webinar' });
      }

      let zoomApiId;
      try {
        // Sessions store the external Zoom ID; legacy rows may hold a local PK.
        zoomApiId = await resolveZoomApiId(supabase, tenantId, zoomRecordId, zoomType);
      } catch (resolveError) {
        if (resolveError.message.startsWith('Failed to resolve')) throw resolveError;
        return res.status(404).json({ error: resolveError.message });
      }

      const derivedEventId = session.complex_event_id;

      const result = await syncAttendanceForMeeting({
        tenantId,
        eventId: derivedEventId,
        complexEventSessionId: session.id,
        zoomMeetingId: zoomApiId,
        zoomType,
        isComplexEvent: true,
        scheduledEndAt: session.end_time || null,
      });

      return res.json({
        success: result.success,
        message: result.success ? attendanceSyncMessage(result) : result.error,
        ...result,
      });
    }

    const result = await syncAttendanceForEvent(tenantId, eventId);

    return res.json({
      success: result.success,
      message: result.success ? attendanceSyncMessage(result) : result.error || 'Sync failed',
      ...result,
    });
  } catch (error) {
    console.error('[ZoomAttendance] Sync error:', error);
    return res.status(500).json({ error: error.message || 'Failed to sync attendance' });
  }
}
