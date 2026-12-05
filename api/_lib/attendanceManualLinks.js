import { createHash } from 'node:crypto';
import {
  persistAttendanceReport,
  buildAttendanceSnapshotIdempotencyKey,
} from './attendanceEngine.js';

// Administrator-confirmed participant → booking links.
//
// A link is keyed by the provider participant ID of one Zoom join. Zoom gives
// every rejoin its own ID, so linking "a person" links each of their joins.
// Links never override automatic (email / registrant) identity: they apply only
// to joins the automatic matcher left unresolved.

export const MANUAL_MATCHED_BY = 'admin';

export function bookingParticipantKey(bookingType, bookingId) {
  return `booking:${bookingType}:${bookingId}`;
}

export function normalizeParticipantName(name) {
  return String(name || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** True when the automatic matcher left this participant key unresolved. */
export function isUnresolvedParticipantKey(participantKey) {
  return typeof participantKey === 'string' && participantKey.startsWith('provider:');
}

/**
 * Stable reference for one provider join: Zoom's per-report participant ID,
 * or the replay-stable interval key when Zoom supplied none.
 */
export function participantRef(interval) {
  return interval.providerParticipantId || (interval.intervalKey ? `interval:${interval.intervalKey}` : null);
}

/**
 * Apply active manual links over automatic intervals/matches.
 *
 * intervals: [{ participantKey, providerParticipantId, intervalKey, metadata?, ... }] (automatic keys)
 * matches:   automatic match rows for those keys
 * links:     [{ id, providerParticipantId (a participantRef), bookingType, bookingId }]
 * bookings:  confirmed bookings in the snapshot [{ id, bookingType, memberId }]
 *
 * Returns { intervals, matches, applied, stale } without mutating inputs.
 */
export function applyManualAttendanceLinks({ intervals, matches, links, bookings }) {
  const bookingByKey = new Map(bookings.map(b => [`${b.bookingType}:${b.id}`, b]));
  const linkByParticipant = new Map();
  for (const link of links || []) {
    if (linkByParticipant.has(link.providerParticipantId)) {
      throw new Error('A provider participant has more than one active manual link');
    }
    linkByParticipant.set(link.providerParticipantId, link);
  }

  const applied = new Set();
  const rekeyedFrom = new Map(); // automatic key -> booking key
  const nextIntervals = intervals.map((interval) => {
    const automaticParticipantKey = interval.metadata?.automaticParticipantKey || interval.participantKey;
    const base = {
      ...interval,
      participantKey: automaticParticipantKey,
      metadata: { ...(interval.metadata || {}), automaticParticipantKey },
    };
    delete base.metadata.manualLinkId;
    const ref = participantRef(interval);
    const link = ref ? linkByParticipant.get(ref) : null;
    if (!link || !isUnresolvedParticipantKey(automaticParticipantKey)) return base;
    const booking = bookingByKey.get(`${link.bookingType}:${link.bookingId}`);
    if (!booking) return base;
    applied.add(link.id);
    const participantKey = bookingParticipantKey(link.bookingType, link.bookingId);
    rekeyedFrom.set(automaticParticipantKey, participantKey);
    return { ...base, participantKey, metadata: { ...base.metadata, manualLinkId: link.id } };
  });

  // Automatic keys whose every interval moved to a booking no longer exist.
  const remainingKeys = new Set(nextIntervals.map(i => i.participantKey));
  const nextMatches = matches.filter(match => remainingKeys.has(match.participantKey));
  const matchedKeys = new Set(nextMatches.filter(m => m.matchStatus === 'matched').map(m => m.participantKey));
  for (const link of links || []) {
    if (!applied.has(link.id)) continue;
    const participantKey = bookingParticipantKey(link.bookingType, link.bookingId);
    if (matchedKeys.has(participantKey)) continue;
    const booking = bookingByKey.get(`${link.bookingType}:${link.bookingId}`);
    nextMatches.push({
      participantKey,
      bookingType: link.bookingType,
      bookingId: link.bookingId,
      memberId: booking?.memberId || null,
      matchStatus: 'matched',
      matchedBy: MANUAL_MATCHED_BY,
    });
    matchedKeys.add(participantKey);
  }

  return {
    intervals: nextIntervals,
    matches: nextMatches,
    applied: [...applied],
    stale: (links || []).filter(link => !applied.has(link.id)).map(link => link.id),
  };
}

/** Unresolved participants left after links, counted as distinct display names. */
export function countUnmatchedParticipants(intervals) {
  const names = new Set();
  let anonymous = 0;
  for (const interval of intervals) {
    if (!isUnresolvedParticipantKey(interval.participantKey)) continue;
    const name = normalizeParticipantName(interval.name);
    if (name) names.add(name); else anonymous += 1;
  }
  return names.size + anonymous;
}

/** Links change the snapshot identity: an undo-then-relink must not reuse an old run. */
export function manualLinkIdempotencySuffix(appliedLinkIds) {
  if (!appliedLinkIds?.length) return '';
  const digest = createHash('sha256').update(JSON.stringify([...appliedLinkIds].sort())).digest('hex');
  return `:manual:${digest}`;
}

/**
 * Exact, unique full-name suggestions. Suggestions are never applied without
 * an administrator confirming each one.
 */
export function suggestBookingsByName(groups, bookings) {
  const bookingsByName = new Map();
  for (const booking of bookings) {
    const name = normalizeParticipantName(`${booking.firstName || ''} ${booking.lastName || ''}`);
    if (!name) continue;
    if (!bookingsByName.has(name)) bookingsByName.set(name, []);
    bookingsByName.get(name).push(booking);
  }
  const groupCountByName = new Map();
  for (const group of groups) groupCountByName.set(group.nameKey, (groupCountByName.get(group.nameKey) || 0) + 1);
  const suggestions = new Map();
  for (const group of groups) {
    if (!group.nameKey || groupCountByName.get(group.nameKey) !== 1) continue;
    const candidates = bookingsByName.get(group.nameKey) || [];
    if (candidates.length === 1) suggestions.set(group.nameKey, candidates[0]);
  }
  return suggestions;
}

async function requireData(query, message) {
  const { data, error } = await query;
  if (error) throw new Error(`${message}: ${error.message}`);
  return data;
}

export async function loadActiveManualLinks(db, { tenantId, attendanceTargetId }) {
  if (!attendanceTargetId) return [];
  const rows = await requireData(db.from('attendance_manual_match')
    .select('id, provider_participant_id, booking_type, booking_id')
    .eq('tenant_id', tenantId).eq('attendance_target_id', attendanceTargetId)
    .is('unlinked_at', null).order('id'), 'Failed to load manual attendance links');
  return (rows || []).map(row => ({
    id: row.id,
    providerParticipantId: row.provider_participant_id,
    bookingType: row.booking_type,
    bookingId: row.booking_id,
  }));
}

export async function findAttendanceTargetId(db, { tenantId, provider, targetType, targetId }) {
  const rows = await requireData(db.from('attendance_target').select('id')
    .eq('tenant_id', tenantId).eq('provider', provider)
    .eq('target_type', targetType).eq('target_id', targetId).limit(1), 'Failed to load attendance target');
  return rows?.[0]?.id || null;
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

/**
 * Rebuild a target's snapshot from stored provider facts plus current links,
 * without calling the provider (Zoom deletes reports after its retention).
 * Publishes through the normal snapshot/revision/transition path.
 */
export async function recomputeAttendanceTargetFromStoredFacts(db, options) {
  // A concurrent link/undo may land between reading links and persisting.
  // Re-check afterwards so the last writer's state is always materialized.
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await recomputeOnce(db, options);
    const current = await loadActiveManualLinks(db, {
      tenantId: options.tenantId, attendanceTargetId: options.attendanceTargetId,
    });
    const sameLinks = current.length === result.linkIdsRead.length
      && current.every(link => result.linkIdsRead.includes(link.id));
    if (sameLinks) return result;
  }
  throw new Error('Manual attendance links kept changing; recompute again');
}

async function recomputeOnce(db, {
  tenantId, attendanceTargetId, resolvePolicy, loadBookings,
}) {
  const targets = await requireData(db.from('attendance_target')
    .select('id, provider, target_type, target_id, event_id, provider_target_id, provider_target_type, scheduled_end_at, tracking_enabled')
    .eq('tenant_id', tenantId).eq('id', attendanceTargetId).limit(1), 'Failed to load attendance target');
  const target = targets?.[0];
  if (!target) throw Object.assign(new Error('Attendance target not found'), { status: 404 });
  if (target.provider !== 'zoom') throw Object.assign(new Error('Only Zoom attendance can be linked manually'), { status: 400 });
  if (target.tracking_enabled === false) {
    throw Object.assign(new Error('Attendance tracking is not active for this meeting'), { status: 409 });
  }

  const isComplex = target.target_type === 'complex_event_session';
  const policy = await resolvePolicy(tenantId, target.event_id,
    isComplex ? target.target_id : null, target.target_type === 'agenda_item' ? target.target_id : null);
  if (!policy.enabled || policy.provider !== 'zoom' || !policy.supported) {
    throw Object.assign(new Error('Attendance tracking is disabled for this meeting'), { status: 409 });
  }

  const storedIntervals = await readAll(() => db.from('attendance_participant_interval')
    .select('participant_key, interval_key, participant_email, participant_name, joined_at, left_at, duration_seconds, provider_participant_id, source_metadata')
    .eq('tenant_id', tenantId).eq('attendance_target_id', target.id).order('id'),
  'Failed to load stored attendance intervals');
  const storedMatches = await readAll(() => db.from('attendance_participant_match')
    .select('participant_key, booking_type, booking_id, member_id, match_status, matched_by')
    .eq('tenant_id', tenantId).eq('attendance_target_id', target.id).order('id'),
  'Failed to load stored attendance matches');

  const automaticIntervals = storedIntervals.map((row) => {
    const metadata = { ...(row.source_metadata || {}) };
    const participantKey = metadata.automaticParticipantKey || row.participant_key;
    delete metadata.manualLinkId;
    return {
      participantKey,
      intervalKey: row.interval_key,
      email: row.participant_email,
      name: row.participant_name,
      joinedAt: row.joined_at,
      leftAt: row.left_at,
      durationSeconds: row.duration_seconds,
      providerParticipantId: row.provider_participant_id,
      metadata: { ...metadata, automaticParticipantKey: participantKey },
    };
  });
  const automaticKeys = new Set(automaticIntervals.map(i => i.participantKey));
  const automaticMatches = storedMatches
    .filter(m => m.matched_by !== MANUAL_MATCHED_BY && automaticKeys.has(m.participant_key))
    .map(m => ({
      participantKey: m.participant_key, bookingType: m.booking_type || undefined,
      bookingId: m.booking_id || undefined, memberId: m.member_id || undefined,
      matchStatus: m.match_status, matchedBy: m.matched_by,
    }));
  const keysWithMatch = new Set(automaticMatches.map(m => m.participantKey));
  for (const key of automaticKeys) {
    if (!keysWithMatch.has(key)) automaticMatches.push({ participantKey: key, matchStatus: 'unmatched', matchedBy: null });
  }

  const bookings = await loadBookings(tenantId, target.event_id, isComplex, isComplex ? target.target_id : null);
  const links = await loadActiveManualLinks(db, { tenantId, attendanceTargetId: target.id });
  const linked = applyManualAttendanceLinks({ intervals: automaticIntervals, matches: automaticMatches, links, bookings });

  const snapshotTarget = {
    type: target.target_type,
    id: target.target_id,
    eventId: target.event_id,
    providerTargetId: target.provider_target_id,
    providerTargetType: target.provider_target_type,
    thresholdMinutes: policy.thresholdMinutes,
    scheduledEndAt: target.scheduled_end_at,
    policy: policy.policy,
  };
  const idempotencyKey = buildAttendanceSnapshotIdempotencyKey({
    provider: 'zoom', target: snapshotTarget,
    intervals: linked.intervals, matches: linked.matches, bookings,
  }) + manualLinkIdempotencySuffix(linked.applied);
  const persisted = await persistAttendanceReport(db, {
    tenantId, provider: 'zoom', target: snapshotTarget,
    intervals: linked.intervals, matches: linked.matches, bookings, idempotencyKey,
    metadata: { source: 'stored_facts_manual_link_recompute', manualLinkCount: linked.applied.length },
  });
  return {
    ...persisted,
    linkIdsRead: links.map(link => link.id),
    appliedLinkIds: linked.applied,
    staleLinkIds: linked.stale,
    unmatchedParticipantCount: countUnmatchedParticipants(linked.intervals),
  };
}
