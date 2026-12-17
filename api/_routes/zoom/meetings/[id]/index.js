import { supabase } from '../../../../_lib/database.js';
import { getZoomAccessToken, getTenantIdFromSession } from '../../../../_lib/zoomClient.js';
import { getTenantContext, hasAdminAccess } from '../../../../_lib/tenantContext.js';
import { fromZonedTime } from 'date-fns-tz';

function convertLocalTimeToUTC(localTimeStr, timezone) {
  const localDate = new Date(localTimeStr);
  const utcDate = fromZonedTime(localDate, timezone);
  return utcDate.toISOString();
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Supabase not configured' });
  }

  const tenantId = await getTenantIdFromSession(req);
  if (!tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const { id } = req.query;

  if (req.method === 'GET') {
    try {
      const { data: meeting, error: meetingError } = await supabase
        .from('zoom_meeting')
        .select('*')
        .eq('id', id)
        .eq('tenant_id', tenantId)
        .single();
      
      if (meetingError) {
        if (meetingError.code === 'PGRST116') {
          return res.status(404).json({ error: 'Meeting not found' });
        }
        return res.status(500).json({ error: meetingError.message });
      }
      
      return res.json(meeting);
    } catch (error) {
      console.error('[Zoom] Get meeting error:', error);
      return res.status(500).json({ error: error.message || 'Failed to get meeting' });
    }
  }

  if (req.method === 'PATCH') {
    try {
      const context = await getTenantContext(req);
      if (context?.tenantId !== tenantId || !(await hasAdminAccess(context))) {
        return res.status(403).json({ error: 'Administrator access required' });
      }
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ error: 'Meeting updates must be an object' });
      }
      const hasRegistration = Object.prototype.hasOwnProperty.call(body, 'registration_required');
      if (hasRegistration && typeof body.registration_required !== 'boolean') {
        return res.status(400).json({ error: 'registration_required must be a boolean' });
      }
      // Only editable meeting fields may reach either Zoom or the tenant record.
      const updates = Object.fromEntries(
        ['topic', 'agenda', 'start_time', 'duration_minutes', 'timezone', 'registration_required']
          .filter(key => Object.prototype.hasOwnProperty.call(body, key))
          .map(key => [key, body[key]])
      );
      
      const { data: existing, error: fetchError } = await supabase
        .from('zoom_meeting')
        .select('zoom_meeting_id, timezone')
        .eq('id', id)
        .eq('tenant_id', tenantId)
        .single();
      
      if (fetchError) {
        return res.status(404).json({ error: 'Meeting not found' });
      }
      
      let updatedInZoom = false;
      if (updates.topic || updates.start_time || updates.duration_minutes || updates.agenda || updates.timezone || hasRegistration) {
        if (!existing.zoom_meeting_id) {
          return res.status(409).json({ error: 'This meeting has no linked Zoom meeting to update' });
        }
        const token = await getZoomAccessToken(req);
        
        const zoomUpdates = {};
        if (updates.topic) zoomUpdates.topic = updates.topic;
        if (updates.start_time) zoomUpdates.start_time = updates.start_time;
        if (updates.duration_minutes) zoomUpdates.duration = updates.duration_minutes;
        if (updates.agenda) zoomUpdates.agenda = updates.agenda;
        if (updates.timezone) zoomUpdates.timezone = updates.timezone;
        if (hasRegistration) {
          zoomUpdates.settings = {
            approval_type: updates.registration_required ? 0 : 2,
            ...(updates.registration_required ? { registration_type: 1 } : {}),
          };
        }
        
        const zoomResponse = await fetch(
          `https://api.zoom.us/v2/meetings/${existing.zoom_meeting_id}`,
          {
            method: 'PATCH',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify(zoomUpdates)
          }
        );
        
        if (!zoomResponse.ok && zoomResponse.status !== 204) {
          const errorText = await zoomResponse.text();
          console.error('[Zoom] Update meeting error:', errorText);
          return res.status(zoomResponse.status).json({ error: 'Failed to update Zoom meeting' });
        }
        updatedInZoom = true;
      }
      
      const dbUpdates = { ...updates, updated_at: new Date().toISOString() };
      
      if (updates.start_time) {
        const timezone = updates.timezone || existing.timezone || 'Europe/London';
        dbUpdates.start_time = convertLocalTimeToUTC(updates.start_time, timezone);
        console.log('[Zoom] Converted start_time:', updates.start_time, 'in', timezone, '-> UTC:', dbUpdates.start_time);
      }
      
      const { data: meeting, error: updateError } = await supabase
        .from('zoom_meeting')
        .update(dbUpdates)
        .eq('id', id)
        .eq('tenant_id', tenantId)
        .select()
        .single();
      
      if (updateError) {
        console.error('[Zoom] DB update error:', updateError);
        return res.status(500).json({
          error: updatedInZoom
            ? 'Zoom was updated, but the local meeting setting could not be saved. Retry saving to synchronize the application with Zoom.'
            : 'Failed to update meeting',
        });
      }
      
      return res.json(meeting);
    } catch (error) {
      console.error('[Zoom] Update meeting error:', error);
      return res.status(500).json({ error: error.message || 'Failed to update meeting' });
    }
  }

  if (req.method === 'DELETE') {
    try {
      const context = await getTenantContext(req);
      if (context?.tenantId !== tenantId || !(await hasAdminAccess(context))) {
        return res.status(403).json({ error: 'Administrator access required' });
      }
      const { deleteFromZoom = 'true' } = req.query;
      
      const { data: meeting, error: fetchError } = await supabase
        .from('zoom_meeting')
        .select('zoom_meeting_id')
        .eq('id', id)
        .eq('tenant_id', tenantId)
        .single();
      
      if (fetchError) {
        return res.status(404).json({ error: 'Meeting not found' });
      }
      
      if (deleteFromZoom === 'true' && meeting.zoom_meeting_id) {
        const token = await getZoomAccessToken(req);
        
        const zoomResponse = await fetch(
          `https://api.zoom.us/v2/meetings/${meeting.zoom_meeting_id}`,
          {
            method: 'DELETE',
            headers: {
              'Authorization': `Bearer ${token}`
            }
          }
        );
        
        if (!zoomResponse.ok && zoomResponse.status !== 204 && zoomResponse.status !== 404) {
          const errorText = await zoomResponse.text();
          console.error('[Zoom] Delete meeting error:', errorText);
          return res.status(zoomResponse.status).json({ error: 'Failed to delete from Zoom' });
        }
      }

      // Unlink deprovisioned meeting from any connected events, sessions, or schedule days in this tenant.
      const unlinkTables = ['event', 'complex_event_session', 'event_schedule_day'];
      for (const table of unlinkTables) {
        const { error: unlinkError } = await supabase
          .from(table)
          .update({ zoom_meeting_id: null })
          .eq('tenant_id', tenantId)
          .eq('zoom_meeting_id', id);
        if (unlinkError && !['42P01', '42703'].includes(unlinkError.code)) {
          console.error(`[Zoom] Unlink ${table} meeting error:`, unlinkError);
        }
      }
      
      const { error: updateError } = await supabase
        .from('zoom_meeting')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('tenant_id', tenantId);
      
      if (updateError) {
        console.error('[Zoom] DB update error:', updateError);
        return res.status(500).json({ error: 'Failed to cancel meeting' });
      }
      
      return res.json({ success: true, deprovisioned: true });
    } catch (error) {
      console.error('[Zoom] Delete meeting error:', error);
      return res.status(500).json({ error: error.message || 'Failed to delete meeting' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
