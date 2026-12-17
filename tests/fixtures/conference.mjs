import { programmeTables } from './bookingProgramme.mjs';
export const simpleId = '10000000-0000-4000-8000-000000000001';
export const complexId = '10000000-0000-4000-8000-000000000002';
export const bookingId = '20000000-0000-4000-8000-000000000001';
export const complexBookingId = '20000000-0000-4000-8000-000000000002';
export const otherBookingId = '20000000-0000-4000-8000-000000000003';
export const now = '2026-05-12T09:30:00Z';
export function conferenceFixture() {
  const tables = programmeTables();
  for (const rows of Object.values(tables)) for (const row of rows) {
    if (row.id === 'programme-event') row.id = complexId;
    if (row.complex_event_id === 'programme-event') row.complex_event_id = complexId;
  }
  tables.role = [{ id: 'delegate-role', tenant_id: 'programme-tenant',
    excluded_features: ['events.mobile-checkin-desk', 'events.event-checkin'] }];
  tables.event = [{
    id: simpleId, tenant_id: 'programme-tenant', title: 'Delegate workshop',
    start_date: '2026-05-12T08:00:00Z', end_date: '2026-05-12T16:00:00Z',
    timezone: 'Europe/London', location: 'Workshop room', image_url: 'https://images.example.invalid/banner.png',
    is_online: false, qr_on_confirmation: true,
  }];
  const base = { tenant_id: 'programme-tenant', status: 'confirmed', member_id: 'a-different-purchaser',
    attendee_email: 'delegate@example.invalid', ticket_class_name: 'Delegate', booking_reference: 'OWN-REGISTRATION',
    provider_secret: 'must-never-leak', attendee_phone: 'must-never-leak', total_paid: '123.00' };
  tables.booking = [{ ...base, id: bookingId, event_id: simpleId, check_in_token: 'simple-existing-token' }];
  tables.complex_event_booking = [{
    ...base, id: complexBookingId, event_id: complexId, ticket_class_id: 'a-tue',
  }];
  tables.complex_event_session_checkin = [
    { id: 'checkin-owned', tenant_id: 'programme-tenant', complex_event_id: complexId,
      booking_id: complexBookingId, session_id: 'a-tue', token: 'complex-existing-token' },
    { id: 'checkin-hidden', tenant_id: 'programme-tenant', complex_event_id: complexId,
      booking_id: complexBookingId, session_id: 'hidden', token: 'must-never-leak' },
  ];
  tables.event_agenda_item = [{
    id: 'simple-line', tenant_id: 'programme-tenant', event_id: simpleId,
    start_date: '2026-05-12', end_date: '2026-05-12', start_time: '10:00:00', end_time: '11:00:00',
    item_type: 'In person', description: '<p>Clinical workshop</p>', location: 'Lab',
    zoom_join_url: 'must-never-leak',
  }];
  const f = { tables, calls: [], prepared: [], diagnostics: [], fail: null, missingSnapshot: false };
  f.db = { from(table) {
    let columns = '*', page, single = false, limit, inserted = null;
    const filters = [], orders = [];
    const q = {
      select(value) { columns = value; return q; },
      insert(value) { inserted = value; return q; },
      abortSignal() { return q; },
      eq(key, value) { filters.push(row => row[key] === value); return q; },
      in(key, values) { filters.push(row => values.includes(row[key])); return q; },
      ilike(key, pattern) {
        let regex = '';
        for (let i = 0; i < pattern.length; i++) {
          const c = pattern[i];
          if (c === '\\' && i + 1 < pattern.length) regex += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          else regex += c === '%' || c === '*' ? '.*' : c === '_' ? '.' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
        const match = new RegExp(`^${regex}$`, 'i');
        filters.push(row => match.test(row[key] || '')); return q;
      },
      order(key, options) { orders.push([key, options?.ascending !== false]); return q; },
      range(start, end) { page = [start, end]; return q; },
      limit(value) { limit = value; return q; },
      maybeSingle() { single = true; return q; },
      then(resolve, reject) {
        f.calls.push({ table, columns, page });
        if (f.fail === table) return Promise.resolve({ data: null, error: f.providerError || { code: 'UNAVAILABLE' } }).then(resolve, reject);
        if (inserted) {
          const row = { id: `inserted-${table}-${(tables[table] || []).length + 1}`, checked_in_at: null, ...inserted };
          tables[table] ||= [];
          tables[table].push(row);
          const projected = columns === '*' ? row : Object.fromEntries(columns.split(',')
            .map(c => c.trim()).filter(c => c in row).map(c => [c, row[c]]));
          return Promise.resolve({ data: single ? projected : [projected], error: null }).then(resolve, reject);
        }
        const missing = columns.split(',').map(c => c.trim()).find(c => f.missingColumns?.[table]?.includes(c));
        if (missing) return Promise.resolve({
          data: null, error: { code: '42703', message: `column ${table}.${missing} does not exist` },
        }).then(resolve, reject);
        if (f.missingSnapshot && columns.includes('event_name')) return Promise.resolve({
          data: null, error: { code: '42703', message: 'event_name does not exist' },
        }).then(resolve, reject);
        let data = (tables[table] || []).filter(row => filters.every(filter => filter(row)))
          .sort((a, b) => {
            for (const [key, ascending] of orders) {
              if (a[key] === b[key]) continue;
              return (a[key] > b[key] ? 1 : -1) * (ascending ? 1 : -1);
            } return 0;
          });
        if (page) data = data.slice(page[0], page[1] + 1);
        if (limit !== undefined) data = data.slice(0, limit);
        if (columns !== '*') data = data.map(row => Object.fromEntries(columns.split(',')
          .map(c => c.trim()).filter(c => c in row).map(c => [c, row[c]])));
        return Promise.resolve({ data: single ? data[0] || null : data, error: null }).then(resolve, reject);
      },
    };
    return q;
  } };
  f.session = { data: { tenantId: 'programme-tenant', authMethod: 'bearer' } };
  f.member = { id: 'delegate-member', tenant_id: 'programme-tenant', role_id: 'delegate-role',
    email: 'delegate@example.invalid', first_name: 'Ada', last_name: 'Delegate' };
  f.deps = {
    db: f.db, now: () => now, readSession: async () => f.session,
    logConferenceFailure: (...args) => f.diagnostics.push(args),
    readMember: async () => f.member, readUser: async () => f.user || null,
    ensureSimple: async (id, tenant, opts) => {
      f.prepared.push({ type: 'simple', id, tenant, strict: opts.strict });
      const b = tables.booking.find(b => b.id === id);
      b.check_in_token ||= 'prepared-simple';
      return b.check_in_token;
    },
    ensureComplex: async (b, tenant, opts) => {
      f.prepared.push({ type: 'complex', id: b.id, tenant, strict: opts.strict });
      return tables.complex_event_session.map(session => ({ session, token: `prepared:${b.id}:${session.id}` }));
    },
  };
  return f;
}
