import { sampleFlag } from './sampleMarker.js';
import {
  PUBLIC_SESSION_FIELDS,
  projectPublicSession,
  resolveSessionCategories,
} from './sessionSubcategories.js';
import { buildSessionTrackLinks } from '../../shared/complexTicketSessionScope.js';
import { emailExactIlikePattern } from './viewerBookingMatch.js';

export const LINKED_EVENT_TYPES = new Set(['standard', 'complex']);
export const MAX_LINKED_EVENTS_PER_GROUP = 50;

const PUBLIC_SPEAKER_COLUMNS = 'id,full_name,job_title,organization,biography,profile_photo_url';
const STANDARD_EVENT_COLUMNS = 'id,title,slug,start_date,end_date,timezone,location,is_online,is_training,qr_on_confirmation,image_url,status,event_state,is_sample';
const COMPLEX_EVENT_COLUMNS = 'id,title,slug,start_date,end_date,timezone,location,is_online,qr_on_confirmation,image_url,image_focal_point,status,event_state';

export function isMissingLinkedEventsRelationError(error) {
  return error?.code === '42P01' || error?.code === 'PGRST205';
}

async function readRows(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export function isLinkedEventPublished(eventRow) {
  if (!eventRow) return false;
  const isDraft = eventRow.event_state === 'draft' || (!eventRow.event_state && eventRow.status === 'draft');
  if (isDraft) return false;
  if (eventRow.status && !['published', 'tbc', 'immediate'].includes(eventRow.status)) return false;
  return true;
}

/**
 * Load raw link rows for a member group, tolerating missing table (42P01/PGRST205)
 * before the migration is installed.
 */
export async function loadRawMemberGroupLinkedEvents(db, tenantId, groupId) {
  try {
    return await readRows(
      db
        .from('member_group_linked_event')
        .select('id,group_id,event_type,event_id,show_agenda,include_sponsors,display_order,created_at')
        .eq('tenant_id', tenantId)
        .eq('group_id', groupId)
        .order('display_order', { ascending: true })
        .order('created_at', { ascending: true }),
    );
  } catch (error) {
    if (isMissingLinkedEventsRelationError(error)) {
      return [];
    }
    throw error;
  }
}

/**
 * Load hydrated linked events for a member group.
 * When publishedOnly is true (member/public reads), draft or missing events are omitted.
 */
export async function loadMemberGroupLinkedEvents(
  db,
  tenantId,
  groupId,
  { publishedOnly = true } = {},
) {
  const links = await loadRawMemberGroupLinkedEvents(db, tenantId, groupId);
  if (links.length === 0) return [];

  const standardIds = [...new Set(links.filter((l) => l.event_type === 'standard').map((l) => l.event_id).filter(Boolean))];
  const complexIds = [...new Set(links.filter((l) => l.event_type === 'complex').map((l) => l.event_id).filter(Boolean))];

  const [standardRows, complexRows] = await Promise.all([
    standardIds.length > 0
      ? readRows(
          db
            .from('event')
            .select(STANDARD_EVENT_COLUMNS)
            .eq('tenant_id', tenantId)
            .in('id', standardIds),
        )
      : Promise.resolve([]),
    complexIds.length > 0
      ? readRows(
          db
            .from('complex_event')
            .select(COMPLEX_EVENT_COLUMNS)
            .eq('tenant_id', tenantId)
            .in('id', complexIds),
        )
      : Promise.resolve([]),
  ]);

  const standardById = new Map(standardRows.map((e) => [e.id, e]));
  const complexById = new Map(complexRows.map((e) => [e.id, e]));

  const hydrated = [];
  for (const link of links) {
    const eventRow = link.event_type === 'complex'
      ? complexById.get(link.event_id)
      : standardById.get(link.event_id);
    if (!eventRow) continue;
    if (publishedOnly && !isLinkedEventPublished(eventRow)) continue;

    hydrated.push({
      id: link.id,
      groupId: link.group_id,
      eventType: link.event_type,
      eventId: link.event_id,
      showAgenda: link.show_agenda !== false,
      includeSponsors: link.include_sponsors !== false,
      displayOrder: link.display_order ?? 0,
      event: {
        id: eventRow.id,
        title: eventRow.title || '',
        ...sampleFlag(eventRow),
        slug: eventRow.slug || null,
        startDate: eventRow.start_date || null,
        endDate: eventRow.end_date || null,
        timezone: eventRow.timezone || 'Europe/London',
        location: eventRow.location || null,
        isOnline: eventRow.is_online === true,
        isTraining: link.event_type === 'standard' ? eventRow.is_training === true : false,
        qrOnConfirmation: eventRow.qr_on_confirmation !== false,
        imageUrl: eventRow.image_url || null,
        imageFocalPoint: eventRow.image_focal_point || null,
        status: eventRow.status || null,
      },
    });
  }

  return hydrated;
}

async function viewerHasConfirmedStandardBooking(db, tenantId, eventId, viewerMember) {
  if (!viewerMember) return false;
  const memberTenantId = viewerMember.tenant_id || viewerMember.organization?.tenant_id || null;
  if (memberTenantId && memberTenantId !== tenantId) return false;

  if (viewerMember.id) {
    const byMember = await readRows(
      db
        .from('booking')
        .select('id')
        .eq('tenant_id', tenantId)
        .eq('event_id', eventId)
        .eq('status', 'confirmed')
        .eq('member_id', viewerMember.id)
        .limit(1),
    );
    if (byMember.length > 0) return true;
  }

  const pattern = emailExactIlikePattern(viewerMember.email);
  if (!pattern) return false;
  const byEmail = await readRows(
    db
      .from('booking')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('event_id', eventId)
      .eq('status', 'confirmed')
      .ilike('attendee_email', pattern)
      .limit(1),
  );
  return byEmail.length > 0;
}

async function loadSpeakersByIds(db, tenantId, speakerIds) {
  const uniqueIds = [...new Set((speakerIds || []).filter(Boolean))];
  if (uniqueIds.length === 0) return [];
  const rows = await readRows(
    db
      .from('speaker')
      .select(PUBLIC_SPEAKER_COLUMNS)
      .eq('tenant_id', tenantId)
      .in('id', uniqueIds),
  );
  return rows.map((s) => ({
    id: s.id,
    full_name: s.full_name || '',
    job_title: s.job_title || null,
    organization: s.organization || null,
    bio: s.biography ?? s.bio ?? null,
    profile_photo_url: s.profile_photo_url || null,
  }));
}

async function loadComplexEventAgendaPayload(db, tenantId, link, { isGuest = false } = {}) {
  const eventId = link.eventId;
  const [tracks, sessions] = await Promise.all([
    readRows(
      db
        .from('complex_event_track')
        .select('id,name,description,colour,display_order')
        .eq('complex_event_id', eventId)
        .eq('tenant_id', tenantId)
        .order('display_order', { ascending: true }),
    ),
    readRows(
      db
        .from('complex_event_session')
        .select([...PUBLIC_SESSION_FIELDS, 'subcategory_keys', 'complex_event_track_id'].join(','))
        .eq('complex_event_id', eventId)
        .eq('tenant_id', tenantId)
        .order('display_order', { ascending: true })
        .order('start_time', { ascending: true }),
    ),
  ]);

  const trackMap = new Map(tracks.map((t) => [t.id, t]));
  const sessionIds = sessions.map((s) => s.id).filter(Boolean);
  const junctions = sessionIds.length > 0
    ? await readRows(
        db
          .from('complex_event_session_track')
          .select('complex_event_session_id,complex_event_track_id')
          .in('complex_event_session_id', sessionIds)
          .eq('tenant_id', tenantId),
      )
    : [];

  const sessionTrackLinks = buildSessionTrackLinks(sessions, junctions);
  const safeSessions = sessions.length > 0
    ? await resolveSessionCategories(db, tenantId, sessions.map(projectPublicSession), { isGuest })
    : [];

  const enrichedSessions = safeSessions.map((session) => {
    const trackIds = [...(sessionTrackLinks.get(session.id) || [])];
    const trackNames = trackIds.map((tid) => trackMap.get(tid)?.name).filter(Boolean);
    const trackColours = trackIds.map((tid) => trackMap.get(tid)?.colour).filter(Boolean);
    return {
      ...session,
      track_ids: trackIds,
      track_names: trackNames,
      track_colours: trackColours,
      track_name: trackNames[0] || null,
      track_colour: trackColours[0] || null,
    };
  });

  const speakerIds = enrichedSessions.flatMap((s) => (Array.isArray(s.speaker_ids) ? s.speaker_ids : []));
  const speakers = await loadSpeakersByIds(db, tenantId, speakerIds);

  return {
    linkId: link.id,
    eventType: 'complex',
    eventId: link.eventId,
    event: link.event,
    tracks: tracks.map((t) => ({
      id: t.id,
      name: t.name || '',
      description: t.description || null,
      colour: t.colour || null,
      display_order: t.display_order ?? 0,
    })),
    sessions: enrichedSessions,
    agendaLines: [],
    speakers,
  };
}

async function loadStandardEventAgendaPayload(db, tenantId, link, { viewerMember = null, isGuest = false } = {}) {
  const eventId = link.eventId;
  let lines = [];
  try {
    lines = await readRows(
      db
        .from('event_agenda_item')
        .select('id,start_date,start_time,end_date,end_time,description,item_type,location,zoom_webinar_id,zoom_meeting_id,lms_url,speaker_ids,sponsor_ids,sort_order')
        .eq('event_id', eventId)
        .eq('tenant_id', tenantId)
        .order('start_date', { ascending: true })
        .order('start_time', { ascending: true, nullsFirst: true })
        .order('sort_order', { ascending: true }),
    );
  } catch (error) {
    if (!isMissingLinkedEventsRelationError(error)) throw error;
    lines = [];
  }

  let entitled = false;
  if (!isGuest && viewerMember && lines.length > 0) {
    try {
      entitled = await viewerHasConfirmedStandardBooking(db, tenantId, eventId, viewerMember);
    } catch {
      entitled = false;
    }
  }

  const joinByWebinar = new Map();
  const joinByMeeting = new Map();
  if (entitled) {
    const webinarIds = [...new Set(lines.map((l) => l.zoom_webinar_id).filter(Boolean))];
    const meetingIds = [...new Set(lines.map((l) => l.zoom_meeting_id).filter(Boolean))];
    const [webinars, meetings] = await Promise.all([
      webinarIds.length > 0
        ? readRows(db.from('zoom_webinar').select('id,join_url,topic,start_time').in('id', webinarIds).eq('tenant_id', tenantId))
        : Promise.resolve([]),
      meetingIds.length > 0
        ? readRows(db.from('zoom_meeting').select('id,join_url,topic,start_time').in('id', meetingIds).eq('tenant_id', tenantId))
        : Promise.resolve([]),
    ]);
    for (const w of webinars) joinByWebinar.set(w.id, w);
    for (const m of meetings) joinByMeeting.set(m.id, m);
  }

  const sponsorIds = [...new Set(lines.flatMap((l) => (Array.isArray(l.sponsor_ids) ? l.sponsor_ids : [])).filter(Boolean))];
  const speakerIds = [...new Set(lines.flatMap((l) => (Array.isArray(l.speaker_ids) ? l.speaker_ids : [])).filter(Boolean))];

  const [sponsorRows, speakers] = await Promise.all([
    sponsorIds.length > 0
      ? readRows(
          db
            .from('event_sponsor')
            .select('id,name,logo_url,website_url')
            .in('id', sponsorIds)
            .eq('tenant_id', tenantId),
        )
      : Promise.resolve([]),
    loadSpeakersByIds(db, tenantId, speakerIds),
  ]);

  const sponsorById = new Map(sponsorRows.map((s) => [s.id, {
    id: s.id,
    name: s.name || '',
    logo_url: s.logo_url || null,
    website_url: s.website_url || null,
  }]));

  const agendaLines = lines.map((l) => {
    const z = entitled
      ? ((l.zoom_webinar_id && joinByWebinar.get(l.zoom_webinar_id))
        || (l.zoom_meeting_id && joinByMeeting.get(l.zoom_meeting_id))
        || null)
      : null;
    return {
      id: l.id,
      start_date: l.start_date || null,
      start_time: l.start_time || null,
      end_date: l.end_date || null,
      end_time: l.end_time || null,
      description: l.description || null,
      item_type: l.item_type || null,
      location: l.location || null,
      lms_url: entitled ? (l.lms_url || null) : null,
      sort_order: l.sort_order ?? 0,
      zoom_join_url: z?.join_url || null,
      zoom_topic: z?.topic || null,
      speaker_ids: Array.isArray(l.speaker_ids) ? l.speaker_ids.filter(Boolean) : [],
      sponsors: (Array.isArray(l.sponsor_ids) ? l.sponsor_ids : [])
        .map((id) => sponsorById.get(id))
        .filter(Boolean),
    };
  });

  return {
    linkId: link.id,
    eventType: 'standard',
    eventId: link.eventId,
    event: link.event,
    tracks: [],
    sessions: [],
    agendaLines,
    speakers,
  };
}

/**
 * Load full published agendas for a member group's linked events (where show_agenda = true).
 * Optional eventId / eventType narrows the result to a single linked event.
 */
export async function loadMemberGroupLinkedAgendas(
  db,
  tenantId,
  groupId,
  { eventId = null, eventType = null, viewerMember = null, isGuest = false } = {},
) {
  const links = await loadMemberGroupLinkedEvents(db, tenantId, groupId, { publishedOnly: true });
  const eligible = links.filter((l) => {
    if (!l.showAgenda) return false;
    if (eventId && l.eventId !== eventId) return false;
    if (eventType && l.eventType !== eventType) return false;
    return true;
  });

  if (eligible.length === 0) return [];

  return Promise.all(
    eligible.map((link) => (
      link.eventType === 'complex'
        ? loadComplexEventAgendaPayload(db, tenantId, link, { isGuest })
        : loadStandardEventAgendaPayload(db, tenantId, link, { viewerMember, isGuest })
    )),
  );
}
