import { bookingQrReady } from './bookingQr.js';
// Server-side badge field resolution for a real attendee. Reads only what the
// template needs (requiredBadgeFields) and always scopes reads to the tenant.
// Preview never creates check-in tokens: a missing token yields a clearly
// marked placeholder QR value instead.
import { BADGE_FIELD_KEYS } from '../../shared/badgeRenderer/contract.js';
import { buildCheckinUrl } from './checkinService.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PREVIEW_PLACEHOLDER_TOKEN = 'PREVIEW-NO-TOKEN';

export class BadgeResolutionError extends Error {
  constructor(message, status = 500) { super(message); this.status = status; }
}

const text = value => (value == null ? '' : String(value)).replace(/\s+/g, ' ').trim();
const lower = value => text(value).toLowerCase();

function listText(value) {
  if (value == null) return '';
  let input = value;
  if (typeof input === 'string') {
    try { input = JSON.parse(input); } catch { return text(input); }
  }
  if (!Array.isArray(input)) input = [input];
  return input.map(item => (item && typeof item === 'object' ? item.label ?? item.name ?? item.value ?? '' : item))
    .map(text).filter(Boolean).join(', ');
}

async function one(query, label) {
  const { data, error } = await query;
  if (error) throw new BadgeResolutionError(`Could not load ${label}`, 502);
  return data;
}

function dateOnly(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  return match ? new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])) : null;
}

function datePart(value, timezone) {
  if (!value) return null;
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return dateOnly(raw);
  const instant = new Date(raw);
  if (Number.isNaN(instant.getTime())) return null;
  const local = new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
  return dateOnly(local);
}

/** "12 March 2027", "12–13 March 2027", "30 March – 2 April 2027", or full dates across years. */
export function formatBadgeEventDate(start, end, timezone) {
  const a = datePart(start, timezone);
  const b = datePart(end, timezone) || a;
  if (!a) return '';
  const fmt = (date, options) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options }).format(date);
  if (!b || b.getTime() <= a.getTime()) return fmt(a, { day: 'numeric', month: 'long', year: 'numeric' });
  if (a.getUTCFullYear() !== b.getUTCFullYear()) {
    return `${fmt(a, { day: 'numeric', month: 'long', year: 'numeric' })} – ${fmt(b, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  }
  if (a.getUTCMonth() !== b.getUTCMonth()) {
    return `${fmt(a, { day: 'numeric', month: 'long' })} – ${fmt(b, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  }
  return `${a.getUTCDate()}–${fmt(b, { day: 'numeric', month: 'long', year: 'numeric' })}`;
}

const SIMPLE_COLUMNS = 'id, tenant_id, event_id, member_id, status, attendee_first_name, attendee_last_name, attendee_email, attendee_job_title, guest_organisation_name, organization_id, ticket_class_name, booking_reference, designation, buddy, dietary_selections, allergy_selections, accessibility_selections, check_in_token';
const COMPLEX_COLUMNS = 'id, tenant_id, event_id, member_id, status, attendee_first_name, attendee_last_name, attendee_email, attendee_job_title, attendee_organization, organization_id, ticket_class_name, booking_reference, designation, buddy, dietary_selections, allergy_selections, accessibility_selections';

async function loadMember(db, tenantId, booking, needs) {
  const needMember = needs.has('membership_type') || needs.has('job_title') || needs.has('organisation');
  if (!needMember) return null;
  const email = lower(booking.attendee_email);
  if (email) {
    const rows = await one(db.from('member').select('id, email, first_name, last_name, job_title, organization_id, membership_paused')
      .eq('tenant_id', tenantId).ilike('email', email).limit(2), 'member');
    if (rows?.length === 1) return rows[0];
    if (rows?.length > 1) return null; // ambiguous: never attribute another person's profile
  }
  return null;
}

/**
 * Job title: stored attendee value wins; otherwise the booker's member title,
 * only when the attendee IS that member (same rule as the registration report).
 */
async function resolveJobTitle(db, tenantId, booking, member) {
  if (Object.hasOwn(booking.badgeOverrides || {}, 'job_title')) return text(booking.badgeOverrides.job_title);
  const stored = text(booking.attendee_job_title);
  if (stored) return stored;
  if (member) return text(member.job_title);
  if (!booking.member_id) return '';
  const booker = await one(db.from('member').select('id, email, first_name, last_name, job_title')
    .eq('tenant_id', tenantId).eq('id', booking.member_id).maybeSingle(), 'booking member');
  if (!booker) return '';
  const sameEmail = lower(booking.attendee_email) && lower(booking.attendee_email) === lower(booker.email);
  const attendeeName = lower(`${booking.attendee_first_name || ''} ${booking.attendee_last_name || ''}`);
  const sameName = attendeeName && attendeeName === lower(`${booker.first_name || ''} ${booker.last_name || ''}`);
  return sameEmail || sameName ? text(booker.job_title) : '';
}

async function resolveOrganisation(db, tenantId, booking, member, kind) {
  if (Object.hasOwn(booking.badgeOverrides || {}, 'organisation')) return text(booking.badgeOverrides.organisation);
  const typed = text(kind === 'simple' ? booking.guest_organisation_name : booking.attendee_organization);
  if (typed) return typed;
  const orgId = booking.organization_id || member?.organization_id;
  if (!orgId) return '';
  const org = await one(db.from('organization').select('id, name').eq('tenant_id', tenantId).eq('id', orgId).maybeSingle(), 'organisation');
  return text(org?.name);
}

async function resolveSpeaker(db, tenantId, kind, booking, event) {
  const email = lower(booking.attendee_email);
  if (!email) return '';
  let ids = [];
  if (kind === 'simple') {
    if (event.is_training) {
      const { data, error } = await db.rpc('training_speaker_ids', { p_tenant: tenantId, p_event: event.id });
      if (error) throw new BadgeResolutionError('Could not load speakers', 502);
      ids = data || [];
    } else ids = event.speaker_ids || [];
  } else {
    const sessions = await one(db.from('complex_event_session').select('id, speaker_ids')
      .eq('complex_event_id', event.id).eq('tenant_id', tenantId), 'sessions');
    ids = [...new Set((sessions || []).flatMap(session => session.speaker_ids || []))];
  }
  ids = ids.filter(id => UUID.test(String(id)));
  if (!ids.length) return '';
  const rows = await one(db.from('speaker').select('id').eq('tenant_id', tenantId).in('id', ids).ilike('email', email).limit(1), 'speakers');
  return rows?.length ? 'Speaker' : '';
}

async function resolveMembershipType(db, tenantId, member, loadMembership) {
  if (!member) return '';
  try {
    const today = new Date().toISOString().slice(0, 10);
    const result = await loadMembership(db, tenantId, member, today);
    return text(result?.membership_type);
  } catch {
    throw new BadgeResolutionError('Membership details for this attendee are unavailable', 502);
  }
}

/**
 * @param {{ db, tenantId, kind: 'simple'|'complex', bookingId, fields: string[], req?, loadMembership? }} input
 * @returns {{ values: object, notes: string[], attendee: object }}
 */
export async function resolveBadgeFieldsForAttendee({ db, tenantId, kind, bookingId, fields, req, loadMembership, admissionQr }) {
  if (!['simple', 'complex'].includes(kind) || !UUID.test(String(bookingId || ''))) throw new BadgeResolutionError('Choose an attendee', 400);
  const needs = new Set((fields || []).filter(key => BADGE_FIELD_KEYS.has(key)));
  const table = kind === 'simple' ? 'booking' : 'complex_event_booking';
  const booking = await one(db.from(table).select(kind === 'simple' ? SIMPLE_COLUMNS : COMPLEX_COLUMNS)
    .eq('tenant_id', tenantId).eq('id', bookingId).maybeSingle(), 'attendee');
  if (!booking) throw new BadgeResolutionError('Attendee not found', 404);
  if (needs.has('organisation') || needs.has('job_title')) {
    const { data: override, error } = await db.from('event_badge_record').select('fields')
      .eq('tenant_id', tenantId).eq('kind', kind === 'simple' ? 'booking' : 'complex_event_booking')
      .eq('subject_id', bookingId).maybeSingle();
    // Existing printing remains available before this additive migration.
    if (error && !['42P01', 'PGRST205'].includes(error.code)) throw new BadgeResolutionError('Could not load badge corrections', 502);
    booking.badgeOverrides = override?.fields || {};
  }
  const event = await one(db.from(kind === 'simple' ? 'event' : 'complex_event')
    .select(kind === 'simple' ? 'id, title, start_date, end_date, timezone, speaker_ids, is_training' : 'id, title, start_date, end_date, timezone')
    .eq('tenant_id', tenantId).eq('id', booking.event_id).maybeSingle(), 'event');
  if (!event) throw new BadgeResolutionError('Event not found', 404);

  const member = await loadMember(db, tenantId, booking, needs);
  const first = text(booking.attendee_first_name), last = text(booking.attendee_last_name);
  const notes = [];
  const values = {};
  const resolvers = {
    first_name: () => first,
    last_name: () => last,
    full_name: () => text(`${first} ${last}`),
    organisation: () => resolveOrganisation(db, tenantId, booking, member, kind),
    job_title: () => resolveJobTitle(db, tenantId, booking, member),
    membership_type: async () => resolveMembershipType(db, tenantId, member,
      loadMembership || (await import('./cmsPopupAudience.js')).loadPopupMembership),
    registration_type: () => text(booking.ticket_class_name),
    attendee_number: () => text(booking.booking_reference),
    speaker: () => resolveSpeaker(db, tenantId, kind, booking, event),
    event_name: () => text(event.title),
    event_date: () => formatBadgeEventDate(event.start_date, event.end_date, event.timezone),
    qr_code: async () => {
      // Conference supplies only its server-verified persisted booking identity.
      // Staff callers retain their existing URL/placeholder preview semantics.
      if (admissionQr !== undefined) {
        if (typeof admissionQr !== 'string' || !admissionQr || admissionQr === PREVIEW_PLACEHOLDER_TOKEN) {
          throw new BadgeResolutionError('Prepared admission identity required', 409);
        }
        return admissionQr;
      }
      let token = kind === 'simple' ? booking.check_in_token : null;
      if (kind === 'complex') {
        const unified = await bookingQrReady(db);
        const rows = await one(db.from(unified ? 'complex_event_booking_checkin' : 'complex_event_session_checkin').select('token')
          .eq('tenant_id', tenantId).eq('booking_id', booking.id).order(unified ? 'booking_id' : 'id').limit(1), 'check-in tokens');
        token = rows?.[0]?.token || null;
      }
      if (!token) {
        notes.push('This attendee has no check-in token yet, so the QR code is a placeholder.');
        token = PREVIEW_PLACEHOLDER_TOKEN;
      }
      return buildCheckinUrl(token, req);
    },
    'registration.designation': () => text(booking.designation),
    'registration.dietary': () => listText(booking.dietary_selections),
    'registration.allergies': () => listText(booking.allergy_selections),
    'registration.accessibility': () => listText(booking.accessibility_selections),
    'registration.buddy': () => (booking.buddy ? 'Buddy' : ''),
  };
  for (const key of needs) values[key] = await resolvers[key]();
  return {
    values,
    notes,
    attendee: { kind, id: booking.id, name: text(`${first} ${last}`), event_title: text(event.title) },
  };
}
