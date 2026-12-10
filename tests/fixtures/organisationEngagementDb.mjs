import { readFileSync } from 'node:fs';

const complexEventColumns = new Set([
  'id', 'tenant_id', 'created_date', 'updated_date',
  ...Object.keys(JSON.parse(readFileSync(new URL('../../schema/ComplexEvent.json', import.meta.url), 'utf8')).properties),
]);

export const eid = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const engagementContext = { isAuthenticated: true, tenantId: eid(1), memberId: eid(2), roleId: eid(3), memberExcludedFeatures: [] };
export function engagementFixture() {
  const tenant_id = eid(1), organization_id = eid(10);
  const member = (n, extra = {}) => ({ id: eid(n), tenant_id, organization_id, first_name: `Member ${n}`,
    last_name: 'Fixture', email: `member${n}@example.test`, login_enabled: true, last_activity: '2026-05-01T12:00:00Z', ...extra });
  const tables = {
    role: [{ id: eid(3), tenant_id, excluded_features: [] }], role_access_item: [],
    organization: [
      { id: eid(9), tenant_id, name: 'Primary Tenant Organisation', is_primary: true, created_at: '2020-01-01T00:00:00Z' },
      { id: organization_id, tenant_id, name: 'Fixture Organisation', is_primary: false, created_at: '2020-01-02T00:00:00Z' },
      { id: eid(11), tenant_id: eid(99), name: 'Foreign organisation', is_primary: true, created_at: '2020-01-01T00:00:00Z' },
    ],
    member: [member(20), member(21, { login_enabled: false }), member(22, { email: 'deleted_fixture@deleted.local' }),
      member(23, { organization_id: eid(12) }), member(24, { tenant_id: eid(99) })],
    system_settings: [], member_group_classification: [{ id: eid(40), tenant_id, name: 'Explicit CoP classification' }],
    member_group: [], member_group_assignment: [],
    member_lifecycle_login_evidence: [],
    event: [{ id: eid(50), tenant_id, title: 'Simple fixture event', start_date: '2026-05-10', status: 'published', speaker_ids: [] }],
    complex_event: [{ id: eid(51), tenant_id, title: 'Complex fixture event', start_date: '2026-05-11', status: 'published' }],
    booking: [], complex_event_booking: [], attendance_current_outcome: [], attendance_target: [],
    complex_event_session: [], complex_event_session_checkin: [], event_agenda_item: [],
    blog_post: [], blog_post_author: [], speaker: [], speaker_award_history: [], resource: [], resource_view: [],
    offline_award: [], offline_award_assignment: [], engagement_award: [], engagement_award_assignment: [],
    organisation_award: [], organisation_award_assignment: [],
    crm_member_meeting: [], crm_member_meeting_attendee: [],
    lms_course: [], lms_enrolment: [], lms_course_completion: [],
  };
  const calls = [];
  const db = { tables, calls, fail: {}, cap: 500, member, from(table) {
    if (!Object.hasOwn(tables, table)) throw new Error(`Unexpected source: ${table}`);
    const call = { table, filters: [], orders: [], columns: null };
    calls.push(call);
    let from = 0, to = Infinity, action, payload;
    const query = {
      select(columns) { call.columns = columns; return query; },
      eq(key, value) { call.filters.push(['eq', key, value]); return query; },
      in(key, value) { call.filters.push(['in', key, value]); return query; },
      order(key) { call.orders.push(key); return query; },
      gte(key, value) { call.filters.push(['gte', key, value]); return query; },
      lt(key, value) { call.filters.push(['lt', key, value]); return query; },
      range(a, b) { from = a; to = b; call.range = [a, b]; return query; },
      limit(n) { to = n - 1; return query; },
      insert(value) { action = 'insert'; payload = value; return query; },
      update(value) { action = 'update'; payload = value; return query; },
      async maybeSingle() { const result = await query; return { ...result, data: result.data?.[0] || null }; },
      async single() { return query.maybeSingle(); },
      then(resolve, reject) {
        return Promise.resolve().then(() => {
          if (db.fail[table]) return { data: null, error: { code: db.fail[table], message: 'Fixture source unavailable' } };
          const columns = call.columns?.split(',').map(column => column.trim());
          if (table === 'complex_event' && columns?.some(column => column !== '*' && !complexEventColumns.has(column))) {
            return { data: null, error: { code: '42703', message: 'Selected column is not defined in ComplexEvent schema' } };
          }
          let data = tables[table].filter(row => call.filters.every(([op, key, value]) => {
            if (op === 'eq') return row[key] === value;
            if (op === 'gte' || op === 'lt') {
              if (row[key] == null) return false;
              return op === 'gte' ? +new Date(row[key]) >= +new Date(value) : +new Date(row[key]) < +new Date(value);
            }
            return value.includes(row[key]);
          }));
          for (const key of [...call.orders].reverse()) data = [...data].sort((a, b) => String(a[key]).localeCompare(String(b[key])));
          data = data.slice(from, Math.min(to + 1, from + db.cap));
          if (action === 'insert') {
            if (tables[table].some(r => r.id === payload.id)) return { data: null, error: { code: '23505' } };
            tables[table].push({ ...payload }); data = [payload];
          }
          if (action === 'update') data.forEach(row => Object.assign(row, payload));
          return { data: data.map(row => columns && !columns.includes('*')
            ? Object.fromEntries(columns.map(column => [column, row[column] ?? null]))
            : { ...row }), error: null };
        }).then(resolve, reject);
      },
    };
    return query;
  } };
  return db;
}
