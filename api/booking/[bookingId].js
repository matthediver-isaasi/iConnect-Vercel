import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { getSession } from '../_lib/session.js';
import { deleteCalendarEvent, getOutlookConnectionForIdentity } from '../outlook/calendar.js';
import { deleteZoomMeeting } from '../_lib/zoomClient.js';

async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const sessionResult = await getSession(req);
  if (!sessionResult?.data) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  const session = sessionResult.data;
  if (!session.tenantId || !session.identityId) {
    return res.status(401).json({ error: 'Invalid session' });
  }

  const { bookingId } = req.query;
  if (!bookingId) {
    return res.status(400).json({ error: 'Booking ID required' });
  }

  try {
    const { data: booking, error: fetchError } = await supabase
      .from('agent_booking')
      .select('*')
      .eq('id', bookingId)
      .eq('tenant_id', session.tenantId)
      .eq('identity_id', session.identityId)
      .single();

    if (fetchError || !booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    if (req.method === 'GET') {
      return res.json({ booking });
    }

    if (req.method === 'PATCH') {
      const { status, cancellation_reason } = req.body;

      const updateData = {};
      if (status) {
        updateData.status = status;
        if (status === 'cancelled') {
          updateData.cancelled_at = new Date().toISOString();
          updateData.cancelled_by = 'agent';
          if (cancellation_reason) {
            updateData.cancellation_reason = cancellation_reason;
          }
        }
      }

      const { data: updated, error: updateError } = await supabase
        .from('agent_booking')
        .update(updateData)
        .eq('id', bookingId)
        .select()
        .single();

      if (updateError) {
        console.error('[Booking Update] Error:', updateError);
        return res.status(500).json({ error: 'Failed to update booking' });
      }

      let calendarEventDeleted = false;
      let zoomMeetingDeleted = false;
      if (status === 'cancelled') {
        if (booking.outlook_event_id) {
          try {
            const outlookConnection = await getOutlookConnectionForIdentity(session.identityId, session.tenantId);
            if (outlookConnection) {
              await deleteCalendarEvent(outlookConnection, booking.outlook_event_id);
              console.log('[Booking Update] Deleted Outlook calendar event for cancelled booking');
              calendarEventDeleted = true;
            }
          } catch (calendarError) {
            console.error('[Booking Update] Failed to delete calendar event:', calendarError.message);
          }
        }

        if (booking.zoom_meeting_id) {
          try {
            zoomMeetingDeleted = await deleteZoomMeeting(session.tenantId, booking.zoom_meeting_id);
            if (zoomMeetingDeleted) {
              console.log('[Booking Update] Deleted Zoom meeting for cancelled booking');
            }
          } catch (zoomError) {
            console.error('[Booking Update] Failed to delete Zoom meeting:', zoomError.message);
          }
        }
      }

      return res.json({ booking: updated, calendarEventDeleted, zoomMeetingDeleted });
    }

    if (req.method === 'DELETE') {
      if (booking.outlook_event_id) {
        try {
          const outlookConnection = await getOutlookConnectionForIdentity(session.identityId, session.tenantId);
          if (outlookConnection) {
            await deleteCalendarEvent(outlookConnection, booking.outlook_event_id);
            console.log('[Booking Delete] Deleted Outlook calendar event');
          }
        } catch (calendarError) {
          console.error('[Booking Delete] Failed to delete calendar event:', calendarError.message);
        }
      }

      if (booking.zoom_meeting_id) {
        try {
          await deleteZoomMeeting(session.tenantId, booking.zoom_meeting_id);
          console.log('[Booking Delete] Deleted Zoom meeting');
        } catch (zoomError) {
          console.error('[Booking Delete] Failed to delete Zoom meeting:', zoomError.message);
        }
      }

      const { error: deleteError } = await supabase
        .from('agent_booking')
        .delete()
        .eq('id', bookingId);

      if (deleteError) {
        console.error('[Booking Delete] Error:', deleteError);
        return res.status(500).json({ error: 'Failed to delete booking' });
      }

      return res.json({ success: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('[Booking] Error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

export default packageGated(handler);
