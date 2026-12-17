import { supabase } from '../../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../../_lib/tenantContext.js';
import { buildSpeakerSyncReport } from '../../../_lib/zoomSpeakerSync.js';
import { runZoomSpeakerSync } from '../../../_lib/zoomSpeakerSyncService.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveLocalWebinarId(tenantId, webinarRef, allowProviderLookup) {
  if (!webinarRef) return null;
  const ref = String(webinarRef).trim();
  if (!ref) return null;
  if (!allowProviderLookup) return ref;

  if (UUID_RE.test(ref)) {
    const byId = await supabase.from('zoom_webinar').select('id')
      .eq('tenant_id', tenantId).eq('id', ref).maybeSingle();
    if (byId.error) throw new Error('Could not load linked Zoom webinar');
    if (byId.data?.id) return byId.data.id;
  }

  const byProvider = await supabase.from('zoom_webinar').select('id')
    .eq('tenant_id', tenantId).eq('zoom_webinar_id', ref).maybeSingle();
  if (byProvider.error) throw new Error('Could not load linked Zoom webinar');
  return byProvider.data?.id || null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
  const ctx = await getTenantContext(req);
  if (!ctx?.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });
  if (!ctx.tenantId || ctx.tenantMismatch || !await hasAdminAccess(ctx)) return res.status(403).json({ error: 'Admin access required' });
  try {
    const eventId = req.query.id;
    const agendaItemId = req.query.agendaItemId ? String(req.query.agendaItemId).trim() : null;
    const sessionId = req.query.sessionId ? String(req.query.sessionId).trim() : null;

    let webinarRef = null;
    let speakerIds = [];
    let allowProviderLookup = false;

    if (sessionId) {
      const { data: session, error } = await supabase.from('complex_event_session')
        .select('zoom_webinar_id,speaker_ids')
        .eq('id', sessionId).eq('complex_event_id', eventId).eq('tenant_id', ctx.tenantId).maybeSingle();
      if (error) throw new Error('Could not load session');
      if (!session) return res.status(404).json({ error: 'Session not found' });
      webinarRef = session.zoom_webinar_id || null;
      speakerIds = Array.isArray(session.speaker_ids) ? session.speaker_ids : [];
      allowProviderLookup = true;
    } else if (agendaItemId) {
      const { data: agendaItem, error } = await supabase.from('event_agenda_item')
        .select('zoom_webinar_id,speaker_ids')
        .eq('id', agendaItemId).eq('event_id', eventId).eq('tenant_id', ctx.tenantId).maybeSingle();
      if (error) throw new Error('Could not load agenda item');
      if (!agendaItem) return res.status(404).json({ error: 'Agenda item not found' });
      webinarRef = agendaItem.zoom_webinar_id || null;
      if (!webinarRef) {
        const { data: parentEvent, error: parentError } = await supabase.from('event')
          .select('zoom_webinar_id')
          .eq('id', eventId).eq('tenant_id', ctx.tenantId).maybeSingle();
        if (parentError) throw new Error('Could not load event');
        webinarRef = parentEvent?.zoom_webinar_id || null;
      }
      speakerIds = Array.isArray(agendaItem.speaker_ids) ? agendaItem.speaker_ids : [];
    } else {
      const { data: event, error } = await supabase.from('event')
        .select('zoom_webinar_id,speaker_ids')
        .eq('id', eventId).eq('tenant_id', ctx.tenantId).maybeSingle();
      if (error) throw new Error('Could not load event');
      if (!event) return res.status(404).json({ error: 'Event not found' });
      webinarRef = event.zoom_webinar_id || null;
      speakerIds = Array.isArray(event.speaker_ids) ? [...event.speaker_ids] : [];
      if (webinarRef) {
        const inherited = await supabase.from('event_agenda_item')
          .select('speaker_ids')
          .eq('event_id', eventId).eq('tenant_id', ctx.tenantId).is('zoom_webinar_id', null);
        if (inherited.error) throw new Error('Could not load event agenda speakers');
        for (const item of inherited.data || []) {
          if (Array.isArray(item.speaker_ids)) speakerIds.push(...item.speaker_ids);
        }
      }
    }

    if (!webinarRef) {
      return res.json({ job: null, summary: null, speakers: [], speakersById: {}, attentionSpeakers: [] });
    }

    const resolvedWebinarId = await resolveLocalWebinarId(ctx.tenantId, webinarRef, allowProviderLookup);
    if (req.method === 'POST' && resolvedWebinarId) {
      const queued = await supabase.rpc('queue_zoom_speakers', { p_tenant: ctx.tenantId, p_webinar: resolvedWebinarId });
      if (queued.error) throw new Error('Speaker synchronisation database setup is unavailable');
      await runZoomSpeakerSync({ tenantId: ctx.tenantId, webinarId: resolvedWebinarId });
    }

    let rawJob = null;
    const panelistEmails = new Set();
    if (resolvedWebinarId) {
      const result = await supabase.from('zoom_speaker_sync')
        .select('status,summary,managed,last_error,updated_at,lease_until')
        .eq('tenant_id', ctx.tenantId).eq('webinar_id', resolvedWebinarId).maybeSingle();
      if (result.error) throw new Error('Could not load speaker synchronisation status');
      rawJob = result.data;
      if (rawJob?.status === 'running' && (!rawJob.lease_until || Date.parse(rawJob.lease_until) <= Date.now())) {
        rawJob.status = 'pending';
        rawJob.last_error = 'The previous synchronisation was interrupted. It is safe to retry.';
      }

      const panelistsRes = await supabase.from('zoom_webinar_panelist')
        .select('email')
        .eq('webinar_id', resolvedWebinarId);
      if (panelistsRes.error) throw new Error('Could not load Zoom panelist records');
      for (const row of panelistsRes.data || []) {
        if (row?.email) panelistEmails.add(row.email);
      }
    }

    const uniqueSpeakerIds = [...new Set(speakerIds.map(id => String(id || '').trim()).filter(Boolean))];
    const speakersById = new Map();
    if (uniqueSpeakerIds.length > 0) {
      const speakersRes = await supabase.from('speaker')
        .select('id,full_name,email')
        .eq('tenant_id', ctx.tenantId).in('id', uniqueSpeakerIds);
      if (speakersRes.error) throw new Error('Could not load speakers');
      for (const row of speakersRes.data || []) {
        if (row?.id) speakersById.set(String(row.id), row);
      }
    }

    const report = buildSpeakerSyncReport({
      speakerIds: uniqueSpeakerIds,
      speakersById,
      job: rawJob,
      panelistEmails,
    });

    const job = rawJob ? {
      status: rawJob.status,
      summary: rawJob.summary,
      last_error: rawJob.last_error,
      updated_at: rawJob.updated_at,
      lease_until: rawJob.lease_until,
    } : null;

    return res.json({
      job,
      summary: report.counts,
      speakers: report.speakers,
      speakersById: report.speakersById,
      attentionSpeakers: report.attentionSpeakers,
    });
  } catch (error) { return res.status(503).json({ error: error.message }); }
}
