import { conferenceFixture, simpleId, complexId, bookingId, complexBookingId } from './conference.mjs';
import { defaultBadgeDefinition, renderBadge } from '../../shared/badgeRenderer/index.js';

export const templateId = '30000000-0000-4000-8000-000000000001';
export function delegateBadgeFixture(type = 'simple') {
  const f = conferenceFixture();
  f.deps.renderDelegateBadge = async payload =>
    (await renderBadge(payload, { format: 'png', target: 'preview', dpi: 150 })).body;
  f.type = type; f.id = type === 'simple' ? bookingId : complexBookingId;
  f.eventId = type === 'simple' ? simpleId : complexId;
  f.rpcCalls = [];
  f.db.rpc = async name => {
    f.rpcCalls.push(name);
    if (name !== 'complex_booking_qr_ready') throw new Error('Operational RPC forbidden');
    return { data: f.ready !== false, error: null };
  };
  f.tables.complex_event_booking_checkin = [{
    tenant_id: f.member.tenant_id, booking_id: complexBookingId, complex_event_id: complexId,
    token: 'synthetic-complex-booking-qr-v1',
  }];
  for (const table of ['booking', 'complex_event_booking']) Object.assign(f.tables[table][0], {
    attendee_first_name: 'Ada', attendee_last_name: 'Delegate',
    attendee_job_title: 'Clinical Scientist',
    guest_organisation_name: 'Synthetic Research Institute',
    attendee_organization: 'Synthetic Research Institute',
  });
  f.tables.event_badge_print_settings = [{
    tenant_id: f.member.tenant_id, event_type: type, event_id: f.eventId,
    enabled: true, default_template_id: templateId, updated_at: '2026-05-12T08:00:00Z',
  }];
  const definition = defaultBadgeDefinition();
  definition.print_profile = { ...definition.print_profile, output_mode: 'variable_only' };
  definition.elements.unshift({
    id: 'preprinted-brand', type: 'rect', x_mm: 0, y_mm: 0, width_mm: 86, height_mm: 20,
    fill: '#2244cc', print_layer: 'preprinted',
  });
  f.tables.badge_template = [{ id: templateId, tenant_id: f.member.tenant_id, name: 'Synthetic badge', current_version: 1 }];
  f.tables.badge_template_version = [{ template_id: templateId, tenant_id: f.member.tenant_id, version: 1, definition }];
  return f;
}
