import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../../_lib/tenantContext.js';
import { recomputeZoomAttendanceTarget } from '../../_lib/zoomAttendanceService.js';
import {
  isUnresolvedParticipantKey,
  normalizeParticipantName,
  participantRef,
  suggestBookingsByName,
} from '../../_lib/attendanceManualLinks.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_REFS = 200;

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function requireData(query, message) {
  const { data, error } = await query;
  if (error) throw Object.assign(new Error(message), { cause: error });
  return data;
}

async function readAll(makeQuery, message) {
  const rows = [];
  for (let offset = 0; ; ) {
    const page = await requireData(makeQuery().range(offset, offset + 499), message);
    if (!page?.length) return rows;
    rows.push(...page);
    offset += page.length;
  }
}

export async function authorizeAttendanceLinking(req, deps = {}) {
  const getContext = deps.getTenantContext || getTenantContext;
  const isAdmin = deps.hasAdminAccess || hasAdminAccess;
  const hasFeature = deps.hasFeatureAccess || hasFeatureAccess;
  const context = await getContext(req);
  if (!context?.tenantId || !context.isAuthenticated) throw httpError(401, 'Authentication required');
  if (context.tenantMismatch) throw httpError(409, 'Workspace context changed. Reload this page.');
  if (!(await isAdmin(context))) throw httpError(403, 'Admin access required');
  if (context.roleId && !(await hasFeature(context.roleId, 'events.event-report', context.memberExcludedFeatures))) {
    throw httpError(403, 'You do not have access to the Event Registration Report');
  }
  const actor = context.tenantUserId ? `tenant_user:${context.tenantUserId}`
    : context.memberId ? `member:${context.memberId}`
      : context.isSuperAdmin ? 'super_admin' : null;
  if (!actor) throw httpError(403, 'Admin identity is required to record a link');
  return { tenantId: context.tenantId, actor };
}

function bookingTypeForTarget(target) {
  return target.target_type === 'complex_event_session' ? 'complex_event_booking' : 'booking';
}

async function loadTarget(db, tenantId, attendanceTargetId) {
  if (typeof attendanceTargetId !== 'string' || !UUID.test(attendanceTargetId)) {
    throw httpError(400, 'Invalid attendance target');
  }
  const rows = await requireData(db.from('attendance_target')
    .select('id, provider, target_type, target_id, event_id, tracking_enabled')
    .eq('tenant_id', tenantId).eq('id', attendanceTargetId).limit(1), 'Failed to load attendance target');
  const target = rows?.[0];
  if (!target) throw httpError(404, 'Attendance target not found');
  if (target.provider !== 'zoom') throw httpError(400, 'Only Zoom attendance can be linked manually');
  if (target.tracking_enabled === false) throw httpError(409, 'Attendance tracking is not active for this meeting');
  return target;
}

async function loadConfirmedBookings(db, tenantId, eventId, bookingType) {
  const rows = await readAll(() => db.from(bookingType === 'complex_event_booking' ? 'complex_event_booking' : 'booking')
    .select('id, member_id, attendee_first_name, attendee_last_name, attendee_email')
    .eq('tenant_id', tenantId).eq('event_id', eventId).eq('status', 'confirmed').order('id'),
  'Failed to load bookings');
  return rows.map(row => ({
    id: row.id,
    bookingType,
    memberId: row.member_id || null,
    firstName: row.attendee_first_name || '',
    lastName: row.attendee_last_name || '',
    email: row.attendee_email || '',
  }));
}

async function loadIntervals(db, tenantId, targetId) {
  return readAll(() => db.from('attendance_participant_interval')
    .select('participant_key, interval_key, participant_name, joined_at, left_at, duration_seconds, provider_participant_id, source_metadata')
    .eq('tenant_id', tenantId).eq('attendance_target_id', targetId).order('id'),
  'Failed to load attendance intervals');
}

function toInterval(row) {
  return {
    participantKey: row.participant_key,
    automaticParticipantKey: row.source_metadata?.automaticParticipantKey || row.participant_key,
    intervalKey: row.interval_key,
    providerParticipantId: row.provider_participant_id,
    name: row.participant_name,
    joinedAt: row.joined_at,
    leftAt: row.left_at,
    durationSeconds: row.duration_seconds || 0,
  };
}

function summarizeGroup(nameKey, intervals) {
  const joins = intervals.map(i => i.joinedAt).filter(Boolean).sort();
  const leaves = intervals.map(i => i.leftAt).filter(Boolean).sort();
  return {
    nameKey,
    name: intervals.find(i => i.name)?.name || null,
    participantRefs: intervals.map(participantRef).filter(Boolean),
    joinCount: intervals.length,
    totalSeconds: intervals.reduce((sum, i) => sum + i.durationSeconds, 0),
    firstJoinedAt: joins[0] || null,
    lastLeftAt: leaves[leaves.length - 1] || null,
  };
}

/** Pure view model for one target: unmatched name groups, active links and suggestions. */
export function buildTargetLinkView({ intervals, links, bookings, outcomes = [] }) {
  const bookingById = new Map(bookings.map(b => [b.id, b]));
  const linkedRefs = new Set(links.map(link => link.provider_participant_id));
  const unresolved = intervals.filter(i => isUnresolvedParticipantKey(i.participantKey) && !linkedRefs.has(participantRef(i)));
  const byName = new Map();
  for (const interval of unresolved) {
    const nameKey = normalizeParticipantName(interval.name) || `anonymous:${participantRef(interval)}`;
    if (!byName.has(nameKey)) byName.set(nameKey, []);
    byName.get(nameKey).push(interval);
  }
  const groups = [...byName.entries()].map(([nameKey, rows]) => summarizeGroup(nameKey, rows));
  const suggestions = suggestBookingsByName(groups, bookings);
  for (const group of groups) {
    const suggestion = suggestions.get(group.nameKey);
    group.suggestedBookingId = suggestion?.id || null;
  }
  groups.sort((a, b) => (a.name || '').localeCompare(b.name || '') || b.totalSeconds - a.totalSeconds);

  const intervalByRef = new Map(intervals.map(i => [participantRef(i), i]));
  const linkGroups = new Map();
  for (const link of links) {
    const interval = intervalByRef.get(link.provider_participant_id);
    const nameKey = normalizeParticipantName(link.participant_name || interval?.name) || link.provider_participant_id;
    const key = `${link.booking_id}::${nameKey}`;
    if (!linkGroups.has(key)) {
      const booking = bookingById.get(link.booking_id);
      linkGroups.set(key, {
        bookingId: link.booking_id,
        bookingType: link.booking_type,
        bookingName: booking ? `${booking.firstName} ${booking.lastName}`.trim() : null,
        bookingConfirmed: !!booking,
        name: link.participant_name || interval?.name || null,
        linkIds: [], totalSeconds: 0, joinCount: 0,
        linkedBy: link.linked_by, linkedAt: link.linked_at,
      });
    }
    const group = linkGroups.get(key);
    group.linkIds.push(link.id);
    group.joinCount += 1;
    group.totalSeconds += interval?.durationSeconds || 0;
    if (link.linked_at > group.linkedAt) { group.linkedAt = link.linked_at; group.linkedBy = link.linked_by; }
  }

  const outcomeByBooking = new Map(outcomes.map(o => [o.booking_id, o]));
  return {
    unmatchedParticipantCount: groups.length,
    unmatched: groups,
    linked: [...linkGroups.values()].sort((a, b) => (a.bookingName || '').localeCompare(b.bookingName || '')),
    bookings: bookings
      .map(b => ({
        id: b.id,
        name: `${b.firstName} ${b.lastName}`.trim() || b.email || 'Unnamed attendee',
        email: b.email,
        status: outcomeByBooking.get(b.id)?.status || null,
        durationSeconds: outcomeByBooking.get(b.id)?.duration_seconds ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

async function listForEvent(db, tenantId, eventId) {
  if (typeof eventId !== 'string' || !UUID.test(eventId)) throw httpError(400, 'Invalid event');
  const targets = await requireData(db.from('attendance_target')
    .select('id, provider, target_type, target_id, event_id, tracking_enabled, provider_target_id, provider_target_type, effective_threshold_minutes')
    .eq('tenant_id', tenantId).eq('event_id', eventId).eq('provider', 'zoom').order('id'),
  'Failed to load attendance targets');
  const active = (targets || []).filter(t => t.tracking_enabled !== false);
  const agendaIds = active.filter(t => t.target_type === 'agenda_item').map(t => t.target_id);
  const sessionIds = active.filter(t => t.target_type === 'complex_event_session').map(t => t.target_id);
  const labels = new Map();
  if (agendaIds.length) {
    const items = await requireData(db.from('event_agenda_item').select('id, description, item_type, start_date')
      .eq('tenant_id', tenantId).in('id', agendaIds), 'Failed to load agenda items');
    for (const item of items || []) labels.set(item.id, { title: item.description || item.item_type || 'Agenda item', startAt: item.start_date });
  }
  if (sessionIds.length) {
    const sessions = await requireData(db.from('complex_event_session').select('id, title, start_time')
      .eq('tenant_id', tenantId).in('id', sessionIds), 'Failed to load sessions');
    for (const session of sessions || []) labels.set(session.id, { title: session.title || 'Session', startAt: session.start_time });
  }

  const bookingsByType = new Map();
  const result = [];
  for (const target of active) {
    const bookingType = bookingTypeForTarget(target);
    if (!bookingsByType.has(bookingType)) {
      bookingsByType.set(bookingType, await loadConfirmedBookings(db, tenantId, eventId, bookingType));
    }
    const [intervalRows, links, outcomes] = await Promise.all([
      loadIntervals(db, tenantId, target.id),
      readAll(() => db.from('attendance_manual_match')
        .select('id, provider_participant_id, participant_name, booking_type, booking_id, linked_by, linked_at')
        .eq('tenant_id', tenantId).eq('attendance_target_id', target.id).is('unlinked_at', null).order('id'),
      'Failed to load manual links'),
      readAll(() => db.from('attendance_current_outcome')
        .select('booking_id, status, duration_seconds')
        .eq('tenant_id', tenantId).eq('attendance_target_id', target.id).order('booking_id'),
      'Failed to load attendance outcomes'),
    ]);
    const label = labels.get(target.target_id);
    result.push({
      attendanceTargetId: target.id,
      targetType: target.target_type,
      title: label?.title || 'Event',
      startAt: label?.startAt || null,
      zoomId: target.provider_target_id,
      zoomType: target.provider_target_type,
      thresholdMinutes: target.effective_threshold_minutes,
      ...buildTargetLinkView({
        intervals: intervalRows.map(toInterval), links, bookings: bookingsByType.get(bookingType), outcomes,
      }),
    });
  }
  result.sort((a, b) => String(a.startAt || '').localeCompare(String(b.startAt || '')));
  return { targets: result };
}

/** Validate a link request against stored facts; returns rows to insert. */
export function planManualLinks({ target, intervals, booking, participantRefs, activeLinkRefs, actor }) {
  if (!Array.isArray(participantRefs) || !participantRefs.length) throw httpError(400, 'Choose at least one Zoom participant');
  if (participantRefs.length > MAX_REFS) throw httpError(400, 'Too many Zoom participants in one link');
  if (participantRefs.some(ref => typeof ref !== 'string' || !ref || ref.length > 300)) {
    throw httpError(400, 'Invalid Zoom participant');
  }
  if (new Set(participantRefs).size !== participantRefs.length) throw httpError(400, 'Duplicate Zoom participant');
  if (!booking) throw httpError(404, 'Booking not found for this event');
  const intervalByRef = new Map(intervals.map(i => [participantRef(i), i]));
  return participantRefs.map((ref) => {
    const interval = intervalByRef.get(ref);
    if (!interval) throw httpError(404, 'Zoom participant not found for this meeting');
    if (!isUnresolvedParticipantKey(interval.automaticParticipantKey)) {
      throw httpError(409, 'This Zoom participant was already matched automatically');
    }
    if (activeLinkRefs.has(ref)) throw httpError(409, 'This Zoom participant is already linked to a booking');
    return {
      tenant_id: target.tenant_id,
      provider: 'zoom',
      attendance_target_id: target.id,
      provider_participant_id: ref,
      participant_name: interval.name ? String(interval.name).slice(0, 500) : null,
      booking_type: booking.bookingType,
      booking_id: booking.id,
      linked_by: actor,
    };
  });
}

async function recomputeResponse(tenantId, targetId, recompute) {
  try {
    const result = await recompute(tenantId, targetId);
    return { recomputed: true, unmatchedParticipantCount: result.unmatchedParticipantCount };
  } catch (error) {
    console.error('[AttendanceLinks] Recompute failed', { message: error?.message });
    return {
      recomputed: false,
      warning: 'The link was saved, but attendance results could not be recalculated. Use Recalculate to try again.',
    };
  }
}

export async function handleAttendanceLinks(req, res, deps = {}) {
  const db = deps.db || supabase;
  const recompute = deps.recompute || recomputeZoomAttendanceTarget;
  res.setHeader?.('Cache-Control', 'private, no-store');
  if (!db) return res.status(503).json({ error: 'Database not configured' });
  try {
    const { tenantId, actor } = await authorizeAttendanceLinking(req, deps);
    if (req.method === 'GET') {
      return res.json(await listForEvent(db, tenantId, req.query?.eventId));
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const body = req.body || {};
    const target = { ...(await loadTarget(db, tenantId, body.attendanceTargetId)), tenant_id: tenantId };

    if (body.action === 'link') {
      if (typeof body.bookingId !== 'string' || !UUID.test(body.bookingId)) throw httpError(400, 'Invalid booking');
      const bookingType = bookingTypeForTarget(target);
      const bookings = await loadConfirmedBookings(db, tenantId, target.event_id, bookingType);
      const booking = bookings.find(b => b.id === body.bookingId) || null;
      const intervals = (await loadIntervals(db, tenantId, target.id)).map(toInterval);
      const activeLinks = await readAll(() => db.from('attendance_manual_match').select('provider_participant_id')
        .eq('tenant_id', tenantId).eq('attendance_target_id', target.id).is('unlinked_at', null).order('id'),
      'Failed to load manual links');
      const rows = planManualLinks({
        target, intervals, booking, participantRefs: body.participantRefs,
        activeLinkRefs: new Set(activeLinks.map(l => l.provider_participant_id)), actor,
      });
      const { error } = await db.from('attendance_manual_match').insert(rows);
      if (error) {
        if (error.code === '23505') throw httpError(409, 'This Zoom participant is already linked to a booking');
        throw Object.assign(new Error('Failed to save link'), { cause: error });
      }
      return res.json({ success: true, linked: rows.length, ...(await recomputeResponse(tenantId, target.id, recompute)) });
    }

    if (body.action === 'unlink') {
      const linkIds = body.linkIds;
      if (!Array.isArray(linkIds) || !linkIds.length || linkIds.length > MAX_REFS
        || linkIds.some(id => typeof id !== 'string' || !UUID.test(id))) {
        throw httpError(400, 'Invalid links');
      }
      const { data, error } = await db.from('attendance_manual_match')
        .update({ unlinked_at: new Date().toISOString(), unlinked_by: actor, unlink_reason: 'admin_undo' })
        .eq('tenant_id', tenantId).eq('attendance_target_id', target.id).is('unlinked_at', null)
        .in('id', linkIds).select('id');
      if (error) throw Object.assign(new Error('Failed to undo link'), { cause: error });
      if (!data?.length) throw httpError(404, 'Link not found or already undone');
      return res.json({ success: true, unlinked: data.length, ...(await recomputeResponse(tenantId, target.id, recompute)) });
    }

    if (body.action === 'recompute') {
      const result = await recomputeResponse(tenantId, target.id, recompute);
      return res.status(result.recomputed ? 200 : 502).json({ success: result.recomputed, ...result });
    }

    return res.status(400).json({ error: 'Unknown action' });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (['42P01', 'PGRST205'].includes(error?.cause?.code)) {
      return res.status(503).json({ error: 'Manual attendance linking is not installed yet.' });
    }
    console.error('[AttendanceLinks] Request failed', { message: error?.message, code: error?.cause?.code });
    return res.status(500).json({ error: 'Attendance links request failed' });
  }
}

export default function handler(req, res) {
  return handleAttendanceLinks(req, res);
}
