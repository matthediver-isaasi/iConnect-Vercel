import {
  isLinkedEventPublished,
  loadMemberGroupLinkedEvents,
} from './memberGroupLinkedEvents.js';
import {
  emailExactIlikePattern,
  normalizeEmail,
} from './viewerBookingMatch.js';

const DELETED_EMAIL_RE = /^deleted_.*@deleted\.local$/i;
const MAX_QR_PAYLOAD_LENGTH = 512;

function isMissingRelationError(error) {
  return error?.code === '42P01' || error?.code === 'PGRST205';
}

function applyExactEmailFilter(query, column, rawEmail) {
  const normalized = normalizeEmail(rawEmail);
  const pattern = normalized && !normalized.includes('*')
    ? emailExactIlikePattern(normalized)
    : null;
  if (pattern) return query.ilike(column, pattern);
  return query.eq(column, String(rawEmail || '').trim());
}

/**
 * Extract the check-in token from a raw scanned QR payload.
 * Accepts either a bare token string (used by mobile conference tickets) or a
 * full/relative check-in URL such as `https://.../EventCheckIn?token=<token>`
 * (used on printed badges and confirmation emails).
 */
export function extractTicketQrToken(rawPayload) {
  if (typeof rawPayload !== 'string') return null;
  const trimmed = rawPayload.trim();
  if (!trimmed || trimmed.length > MAX_QR_PAYLOAD_LENGTH) return null;

  let candidate = trimmed;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/') || /[?&]token=/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed, 'https://placeholder.invalid');
      const fromParam = parsed.searchParams.get('token');
      if (typeof fromParam !== 'string' || !fromParam.trim()) return null;
      candidate = fromParam.trim();
    } catch {
      return null;
    }
  }

  if (!candidate || candidate.length > MAX_QR_PAYLOAD_LENGTH || /[\s\u0000-\u001f]/.test(candidate)) {
    return null;
  }
  return candidate;
}

/**
 * Load all published, in-person, QR-enabled events linked to a Member Group,
 * combining explicit `member_group_linked_event` links (in display order) with
 * any directly owned events (`event.member_group_id` / `complex_event.member_group_id`).
 */
export async function loadGroupLinkedEventScope(db, tenantId, groupId, preloadedLinkedEvents = null) {
  const linked = Array.isArray(preloadedLinkedEvents)
    ? preloadedLinkedEvents
    : await loadMemberGroupLinkedEvents(db, tenantId, groupId, { publishedOnly: true });

  const seen = new Set();
  const ordered = [];

  const pushEvent = (entry) => {
    if (!entry?.eventId || !entry?.eventType) return;
    if (entry.isOnline === true || entry.qrOnConfirmation === false) return;
    const key = `${entry.eventType}:${entry.eventId}`;
    if (seen.has(key)) return;
    seen.add(key);
    ordered.push(entry);
  };

  for (const link of linked || []) {
    if (!link?.event) continue;
    pushEvent({
      eventType: link.eventType === 'complex' ? 'complex' : 'standard',
      eventId: link.eventId,
      title: link.event.title || '',
      startDate: link.event.startDate || null,
      endDate: link.event.endDate || null,
      isOnline: link.event.isOnline === true,
      qrOnConfirmation: link.event.qrOnConfirmation !== false,
    });
  }

  const [ownedComplexRes, ownedStandardRes] = await Promise.all([
    db
      .from('complex_event')
      .select('id,title,start_date,end_date,is_online,qr_on_confirmation,status,event_state')
      .eq('tenant_id', tenantId)
      .eq('member_group_id', groupId),
    db
      .from('event')
      .select('id,title,start_date,end_date,is_online,is_complex,qr_on_confirmation,status,event_state')
      .eq('tenant_id', tenantId)
      .eq('member_group_id', groupId),
  ]);

  if (!ownedComplexRes.error) {
    for (const row of ownedComplexRes.data || []) {
      if (!isLinkedEventPublished(row)) continue;
      pushEvent({
        eventType: 'complex',
        eventId: row.id,
        title: row.title || '',
        startDate: row.start_date || null,
        endDate: row.end_date || null,
        isOnline: row.is_online === true,
        qrOnConfirmation: row.qr_on_confirmation !== false,
      });
    }
  }

  if (!ownedStandardRes.error) {
    for (const row of ownedStandardRes.data || []) {
      if (row.is_complex === true || !isLinkedEventPublished(row)) continue;
      pushEvent({
        eventType: 'standard',
        eventId: row.id,
        title: row.title || '',
        startDate: row.start_date || null,
        endDate: row.end_date || null,
        isOnline: row.is_online === true,
        qrOnConfirmation: row.qr_on_confirmation !== false,
      });
    }
  }

  return {
    allEvents: ordered,
    complexEvents: ordered.filter((e) => e.eventType === 'complex'),
    standardEvents: ordered.filter((e) => e.eventType === 'standard'),
  };
}

function isEventEnded(event, nowMs) {
  const raw = event?.endDate || event?.startDate;
  if (!raw) return false;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) && ts < nowMs;
}

/**
 * Resolve the viewer's own active ticket QR payload for any event linked to
 * `group`, returning `{ payload, label }` or `null`.
 * Matches strictly on normalized `attendee_email` so a booker never displays
 * another delegate's ticket QR.
 */
export async function resolveViewerTicketQrForGroup(
  db,
  viewer,
  group,
  isJoined,
  { linkedEvents = null, now = new Date() } = {},
) {
  if (!isJoined || !viewer?.memberId || viewer?.isMasquerading) return null;
  const viewerEmail = normalizeEmail(viewer.email);
  if (!viewerEmail) return null;

  const scope = await loadGroupLinkedEventScope(db, viewer.tenantId, group.id, linkedEvents);
  if (scope.allEvents.length === 0) return null;

  const complexIds = scope.complexEvents.map((e) => e.eventId);
  const standardIds = scope.standardEvents.map((e) => e.eventId);

  const [complexBookingsRes, standardBookingsRes] = await Promise.all([
    complexIds.length > 0
      ? applyExactEmailFilter(
          db
            .from('complex_event_booking')
            .select('id,tenant_id,event_id,attendee_email,status,ticket_class_name,created_at')
            .eq('tenant_id', viewer.tenantId)
            .in('event_id', complexIds)
            .eq('status', 'confirmed'),
          'attendee_email',
          viewer.email,
        )
      : Promise.resolve({ data: [], error: null }),
    standardIds.length > 0
      ? applyExactEmailFilter(
          db
            .from('booking')
            .select('id,tenant_id,event_id,attendee_email,status,check_in_token,ticket_class_name,created_at')
            .eq('tenant_id', viewer.tenantId)
            .in('event_id', standardIds)
            .eq('status', 'confirmed'),
          'attendee_email',
          viewer.email,
        )
      : Promise.resolve({ data: [], error: null }),
  ]);

  const complexBookings = (!complexBookingsRes.error ? complexBookingsRes.data || [] : [])
    .filter((b) => b && b.tenant_id === viewer.tenantId && b.status === 'confirmed' && normalizeEmail(b.attendee_email) === viewerEmail);
  const standardBookings = (!standardBookingsRes.error ? standardBookingsRes.data || [] : [])
    .filter((b) => b && b.tenant_id === viewer.tenantId && b.status === 'confirmed' && normalizeEmail(b.attendee_email) === viewerEmail);

  const complexTokenByBookingId = new Map();
  if (complexBookings.length > 0) {
    const bookingIds = complexBookings.map((b) => b.id);
    const { data: arrivalRows, error: arrivalErr } = await db
      .from('complex_event_booking_checkin')
      .select('booking_id,complex_event_id,token')
      .eq('tenant_id', viewer.tenantId)
      .in('booking_id', bookingIds);
    if (!arrivalErr) {
      for (const r of arrivalRows || []) {
        if (r?.booking_id && typeof r.token === 'string' && r.token.trim()) {
          complexTokenByBookingId.set(r.booking_id, r.token.trim());
        }
      }
    }

    const missingIds = bookingIds.filter((id) => !complexTokenByBookingId.has(id));
    if (missingIds.length > 0) {
      const { data: sessionRows, error: sessionErr } = await db
        .from('complex_event_session_checkin')
        .select('booking_id,complex_event_id,token')
        .eq('tenant_id', viewer.tenantId)
        .in('booking_id', missingIds);
      if (!sessionErr) {
        for (const r of sessionRows || []) {
          if (r?.booking_id && !complexTokenByBookingId.has(r.booking_id) && typeof r.token === 'string' && r.token.trim()) {
            complexTokenByBookingId.set(r.booking_id, r.token.trim());
          }
        }
      }
    }
  }

  const byRecency = (a, b) => {
    const ta = a.created_at ? Date.parse(a.created_at) : 0;
    const tb = b.created_at ? Date.parse(b.created_at) : 0;
    if (tb !== ta) return tb - ta;
    return String(a.id).localeCompare(String(b.id));
  };

  const candidates = [];
  const nowMs = now instanceof Date ? now.getTime() : Date.now();

  for (const event of scope.allEvents) {
    if (event.eventType === 'complex') {
      const matching = complexBookings
        .filter((b) => b.event_id === event.eventId && complexTokenByBookingId.has(b.id))
        .sort(byRecency);
      if (matching.length > 0) {
        candidates.push({
          payload: complexTokenByBookingId.get(matching[0].id),
          label: event.title || 'Conference Ticket',
          ended: isEventEnded(event, nowMs),
        });
      }
    } else {
      const matching = standardBookings
        .filter((b) => b.event_id === event.eventId && typeof b.check_in_token === 'string' && b.check_in_token.trim())
        .sort(byRecency);
      if (matching.length > 0) {
        candidates.push({
          payload: matching[0].check_in_token.trim(),
          label: event.title || 'Event Ticket',
          ended: isEventEnded(event, nowMs),
        });
      }
    }
  }

  if (candidates.length === 0) return null;
  const preferred = candidates.find((c) => !c.ended) || candidates[0];
  return {
    payload: preferred.payload,
    label: preferred.label,
  };
}

/**
 * Resolve a scanned ticket QR token strictly within `tenantId` and the
 * published in-person linked events of `groupId`, returning `{ memberId }` or
 * `null` when no active member matches.
 */
export async function resolveScannedTicketMemberForGroup(db, tenantId, groupId, token) {
  const scope = await loadGroupLinkedEventScope(db, tenantId, groupId);
  if (scope.allEvents.length === 0) return null;

  let matchedBooking = null;

  const complexIds = scope.complexEvents.map((e) => e.eventId);
  if (complexIds.length > 0) {
    let checkin = null;
    const arrivalRes = await db
      .from('complex_event_booking_checkin')
      .select('booking_id,complex_event_id,tenant_id,token')
      .eq('tenant_id', tenantId)
      .eq('token', token)
      .in('complex_event_id', complexIds)
      .maybeSingle();
    if (!arrivalRes.error && arrivalRes.data) {
      checkin = arrivalRes.data;
    } else if (arrivalRes.error && !isMissingRelationError(arrivalRes.error)) {
      throw arrivalRes.error;
    }

    if (!checkin) {
      const sessionRes = await db
        .from('complex_event_session_checkin')
        .select('booking_id,complex_event_id,tenant_id,token')
        .eq('tenant_id', tenantId)
        .eq('token', token)
        .in('complex_event_id', complexIds)
        .maybeSingle();
      if (!sessionRes.error && sessionRes.data) {
        checkin = sessionRes.data;
      } else if (sessionRes.error && !isMissingRelationError(sessionRes.error)) {
        throw sessionRes.error;
      }
    }

    if (checkin?.booking_id && checkin.tenant_id === tenantId) {
      const { data: booking, error: bookingErr } = await db
        .from('complex_event_booking')
        .select('id,tenant_id,event_id,attendee_email,status')
        .eq('tenant_id', tenantId)
        .eq('id', checkin.booking_id)
        .eq('event_id', checkin.complex_event_id)
        .eq('status', 'confirmed')
        .maybeSingle();
      if (bookingErr) throw bookingErr;
      if (booking && booking.tenant_id === tenantId && booking.status === 'confirmed') {
        matchedBooking = booking;
      }
    }
  }

  const standardIds = scope.standardEvents.map((e) => e.eventId);
  if (!matchedBooking && standardIds.length > 0) {
    const { data: booking, error: bookingErr } = await db
      .from('booking')
      .select('id,tenant_id,event_id,attendee_email,status,check_in_token')
      .eq('tenant_id', tenantId)
      .eq('check_in_token', token)
      .in('event_id', standardIds)
      .eq('status', 'confirmed')
      .maybeSingle();
    if (bookingErr) throw bookingErr;
    if (booking && booking.tenant_id === tenantId && booking.status === 'confirmed') {
      matchedBooking = booking;
    }
  }

  if (!matchedBooking) return null;

  const attendeeEmail = normalizeEmail(matchedBooking.attendee_email);
  if (!attendeeEmail) return null;

  const { data: memberRows, error: memberErr } = await applyExactEmailFilter(
    db
      .from('member')
      .select('id,tenant_id,email,login_enabled')
      .eq('tenant_id', tenantId),
    'email',
    matchedBooking.attendee_email,
  );
  if (memberErr) throw memberErr;

  const activeMembers = (memberRows || []).filter(
    (m) => m
      && m.tenant_id === tenantId
      && normalizeEmail(m.email) === attendeeEmail
      && m.login_enabled !== false
      && !DELETED_EMAIL_RE.test(m.email || ''),
  );

  // Fail closed when no active member matches or multiple active members share the email.
  if (activeMembers.length !== 1) return null;

  return { memberId: activeMembers[0].id };
}
