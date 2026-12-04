// Manual badge identity is never a booking, member or admission token.
import { BadgeResolutionError, formatBadgeEventDate } from './badgeFieldResolver.js';

export async function resolveManualBadgeFields({ db, tenantId, bookingId, fields }) {
  const { data: row, error } = await db.from('event_badge_record').select('*')
    .eq('tenant_id', tenantId).eq('kind', 'manual_badge').eq('subject_id', bookingId).maybeSingle();
  if (error) throw new BadgeResolutionError('Could not load manual badge', 503);
  if (!row) throw new BadgeResolutionError('Manual badge not found', 404);
  const { data: event, error: eventError } = await db.from(row.event_type === 'complex' ? 'complex_event' : 'event')
    .select('id, title, start_date, end_date, timezone').eq('tenant_id', tenantId).eq('id', row.event_id).maybeSingle();
  if (eventError || !event) throw new BadgeResolutionError('Event not found', 404);
  const name = [row.fields.first_name, row.fields.last_name].filter(Boolean).join(' ');
  const source = { ...row.fields, full_name: name, event_name: event.title,
    event_date: formatBadgeEventDate(event.start_date, event.end_date, event.timezone),
    qr_code: '', attendee_number: '', membership_type: '', registration_type: '', speaker: '' };
  return { values: Object.fromEntries(fields.map(key => [key, source[key] || ''])),
    notes: ['Manual badge: no registration, membership, ticket or admission QR code.'],
    attendee: { name, id: row.id, kind: 'manual_badge' } };
}
