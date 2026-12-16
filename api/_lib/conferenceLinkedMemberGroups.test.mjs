import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../mobile/conference/index.js';
import { conferenceLinkedMemberGroups } from './conferenceLinkedMemberGroups.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ROLE_MEMBER = '33333333-3333-4333-8333-333333333331';
const MEMBER_1 = '44444444-4444-4444-8444-444444444441';
const EVT_SIMPLE = '55555555-5555-4555-8555-555555555551';
const EVT_COMPLEX = '55555555-5555-4555-8555-555555555552';
const GROUP_JOINED_Z = '66666666-6666-4666-8666-666666666661';
const GROUP_JOINED_A = '66666666-6666-4666-8666-666666666662';
const GROUP_OPEN_B = '66666666-6666-4666-8666-666666666663';
const GROUP_CLOSED_NONMEMBER = '66666666-6666-4666-8666-666666666664';
const GROUP_HIDDEN_NONMEMBER = '66666666-6666-4666-8666-666666666665';
const GROUP_AUTO_CLOSED = '66666666-6666-4666-8666-666666666666';
const GROUP_INACTIVE = '66666666-6666-4666-8666-666666666667';
const GROUP_FOREIGN = '66666666-6666-4666-8666-666666666668';
const BOOKING_SIMPLE = '77777777-7777-4777-8777-777777777771';
const BOOKING_COMPLEX = '77777777-7777-4777-8777-777777777772';
const NOW_ISO = '2026-12-16T12:00:00.000Z';

function createMockDb(tables, { missingTables = new Set(), missingColumns = new Set(), failTables = new Set() } = {}) {
  return {
    from(table) {
      if (!tables[table]) tables[table] = [];
      const state = { filters: [], cols: '*', orders: [], range: null };

      const execute = () => {
        if (failTables.has(table)) {
          return { data: null, error: { code: '08006', message: 'connection failure' } };
        }
        if (missingTables.has(table)) {
          return { data: null, error: { code: '42P01', message: `relation "${table}" does not exist` } };
        }
        for (const col of missingColumns) {
          if (state.cols.includes(col)) {
            return { data: null, error: { code: '42703', message: `column ${table}.${col} does not exist` } };
          }
        }
        let rows = tables[table].filter((row) => state.filters.every((f) => {
          const val = row[f.col];
          if (f.op === 'eq') return val === f.val;
          if (f.op === 'neq') return val !== f.val;
          if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(val);
          if (f.op === 'is') return f.val === null ? (val === null || val === undefined) : val === f.val;
          if (f.op === 'ilike') {
            const re = new RegExp(`^${String(f.val).replace(/%/g, '.*').replace(/_/g, '.')}$`, 'i');
            return typeof val === 'string' && re.test(val);
          }
          return true;
        }));
        if (state.orders.length > 0) {
          rows = rows.slice().sort((a, b) => {
            for (const o of state.orders) {
              const cmp = String(a[o.col] ?? '').localeCompare(String(b[o.col] ?? ''));
              if (cmp !== 0) return o.ascending ? cmp : -cmp;
            }
            return 0;
          });
        }
        if (state.range) {
          rows = rows.slice(state.range[0], state.range[1] + 1);
        }
        if (missingColumns.size > 0) {
          rows = rows.map((r) => {
            const copy = { ...r };
            for (const col of missingColumns) delete copy[col];
            return copy;
          });
        }
        return { data: rows, error: null };
      };

      const q = {
        select(cols = '*') { state.cols = cols; return q; },
        eq(col, val) { state.filters.push({ op: 'eq', col, val }); return q; },
        neq(col, val) { state.filters.push({ op: 'neq', col, val }); return q; },
        in(col, val) { state.filters.push({ op: 'in', col, val }); return q; },
        is(col, val) { state.filters.push({ op: 'is', col, val }); return q; },
        ilike(col, val) { state.filters.push({ op: 'ilike', col, val }); return q; },
        not(col, op, val) { state.filters.push({ op: `not_${op}`, col, val }); return q; },
        order(col, opts = {}) { state.orders.push({ col, ascending: opts.ascending !== false }); return q; },
        range(from, to) { state.range = [from, to]; return q; },
        limit(n) { state.range = [0, n - 1]; return q; },
        async maybeSingle() {
          const r = execute();
          return r.error ? r : { data: r.data[0] || null, error: null };
        },
        then(resolve, reject) { return Promise.resolve(execute()).then(resolve, reject); },
      };
      return q;
    },
    rpc: async () => ({ data: null, error: { code: '42883', message: 'not needed' } }),
  };
}

function baseTables() {
  return {
    role: [{ id: ROLE_MEMBER, tenant_id: TENANT_A, excluded_features: [] }],
    tenant_mobile_navigation: [],
    event: [
      {
        id: EVT_SIMPLE,
        tenant_id: TENANT_A,
        title: 'Nuclear Medicine Workshop',
        start_date: '2026-12-20T09:00:00Z',
        end_date: '2026-12-20T17:00:00Z',
        timezone: 'Europe/London',
        location: 'London',
        is_online: false,
        qr_on_confirmation: true,
        is_complex: false,
        member_group_id: GROUP_JOINED_Z,
      },
    ],
    complex_event: [
      {
        id: EVT_COMPLEX,
        tenant_id: TENANT_A,
        title: 'Annual Congress 2026',
        start_date: '2026-12-21T09:00:00Z',
        end_date: '2026-12-22T17:00:00Z',
        timezone: 'Europe/London',
        location: 'Manchester',
        is_online: false,
        qr_on_confirmation: true,
        member_group_id: GROUP_OPEN_B,
      },
    ],
    booking: [
      {
        id: BOOKING_SIMPLE,
        tenant_id: TENANT_A,
        event_id: EVT_SIMPLE,
        attendee_email: 'alice@example.org',
        attendee_first_name: 'Alice',
        attendee_last_name: 'Smith',
        status: 'confirmed',
        booking_reference: 'REF-1',
        ticket_class_name: 'Delegate',
        check_in_token: 'tok-simple',
      },
    ],
    complex_event_booking: [
      {
        id: BOOKING_COMPLEX,
        tenant_id: TENANT_A,
        event_id: EVT_COMPLEX,
        attendee_email: 'alice@example.org',
        attendee_first_name: 'Alice',
        attendee_last_name: 'Smith',
        status: 'confirmed',
        booking_reference: 'REF-2',
        ticket_class_name: 'Full Pass',
        ticket_class_id: null,
      },
    ],
    event_agenda_item: [],
    complex_event_track: [],
    complex_event_session: [],
    complex_event_session_track: [],
    complex_event_session_checkin: [],
    complex_event_ticket_class: [],
    event_speaker_assignment: [],
    speaker: [],
    member_group: [
      { id: GROUP_JOINED_Z, tenant_id: TENANT_A, name: 'Zeta Attendees', description: '<p>Conference cohort</p>', header_image_url: 'https://cdn.example/z.jpg', is_active: true, hide_on_group_page: true, allow_self_join: false, access_closes_at: '2026-12-30T00:00:00.000Z' },
      { id: GROUP_JOINED_A, tenant_id: TENANT_A, name: 'Alpha Delegates', description: null, header_image_url: null, is_active: true, hide_on_group_page: false, allow_self_join: true, access_closes_at: null },
      { id: GROUP_OPEN_B, tenant_id: TENANT_A, name: 'Beta Open Network', description: 'Open to all', header_image_url: 'https://cdn.example/b.jpg', is_active: true, hide_on_group_page: false, allow_self_join: true, access_closes_at: null },
      { id: GROUP_CLOSED_NONMEMBER, tenant_id: TENANT_A, name: 'Invite Only', description: 'Closed', header_image_url: null, is_active: true, hide_on_group_page: false, allow_self_join: false, access_closes_at: null },
      { id: GROUP_HIDDEN_NONMEMBER, tenant_id: TENANT_A, name: 'Hidden Open', description: 'Hidden', header_image_url: null, is_active: true, hide_on_group_page: true, allow_self_join: true, access_closes_at: null },
      { id: GROUP_AUTO_CLOSED, tenant_id: TENANT_A, name: 'Expired Conference Group', description: 'Past close', header_image_url: null, is_active: true, hide_on_group_page: false, allow_self_join: true, access_closes_at: '2026-12-16T11:59:59.000Z' },
      { id: GROUP_INACTIVE, tenant_id: TENANT_A, name: 'Archived Group', description: 'Inactive', header_image_url: null, is_active: false, hide_on_group_page: false, allow_self_join: true, access_closes_at: null },
      { id: GROUP_FOREIGN, tenant_id: TENANT_B, name: 'Foreign Group', description: 'Other tenant', header_image_url: null, is_active: true, hide_on_group_page: false, allow_self_join: true, access_closes_at: null },
    ],
    member_group_assignment: [
      { id: 'ma-1', tenant_id: TENANT_A, group_id: GROUP_JOINED_Z, member_id: MEMBER_1, guest_id: null, expires_at: null },
      { id: 'ma-2', tenant_id: TENANT_A, group_id: GROUP_JOINED_A, member_id: MEMBER_1, guest_id: null, expires_at: '2027-01-01T00:00:00.000Z' },
      { id: 'ma-3', tenant_id: TENANT_A, group_id: GROUP_AUTO_CLOSED, member_id: MEMBER_1, guest_id: null, expires_at: null },
      // Expired assignment on closed group must not count as joined
      { id: 'ma-4', tenant_id: TENANT_A, group_id: GROUP_CLOSED_NONMEMBER, member_id: MEMBER_1, guest_id: null, expires_at: '2026-12-01T00:00:00.000Z' },
    ],
    member_group_linked_event: [
      // Duplicate of EVT_SIMPLE owner group GROUP_JOINED_Z -> must deduplicate
      { id: 'le-1', tenant_id: TENANT_A, group_id: GROUP_JOINED_Z, event_type: 'standard', event_id: EVT_SIMPLE },
      { id: 'le-2', tenant_id: TENANT_A, group_id: GROUP_JOINED_A, event_type: 'standard', event_id: EVT_SIMPLE },
      { id: 'le-3', tenant_id: TENANT_A, group_id: GROUP_OPEN_B, event_type: 'standard', event_id: EVT_SIMPLE },
      { id: 'le-4', tenant_id: TENANT_A, group_id: GROUP_CLOSED_NONMEMBER, event_type: 'standard', event_id: EVT_SIMPLE },
      { id: 'le-5', tenant_id: TENANT_A, group_id: GROUP_HIDDEN_NONMEMBER, event_type: 'standard', event_id: EVT_SIMPLE },
      { id: 'le-6', tenant_id: TENANT_A, group_id: GROUP_AUTO_CLOSED, event_type: 'standard', event_id: EVT_SIMPLE },
      { id: 'le-7', tenant_id: TENANT_A, group_id: GROUP_INACTIVE, event_type: 'standard', event_id: EVT_SIMPLE },
      { id: 'le-8', tenant_id: TENANT_B, group_id: GROUP_FOREIGN, event_type: 'standard', event_id: EVT_SIMPLE },
      // Complex event link
      { id: 'le-9', tenant_id: TENANT_A, group_id: GROUP_JOINED_A, event_type: 'complex', event_id: EVT_COMPLEX },
    ],
  };
}

function makeDeps(db, memberOverrides = {}) {
  const session = { data: { tenantId: TENANT_A, memberId: MEMBER_1, authMethod: 'bearer' } };
  const member = {
    id: MEMBER_1,
    tenant_id: TENANT_A,
    role_id: ROLE_MEMBER,
    email: 'alice@example.org',
    first_name: 'Alice',
    last_name: 'Smith',
    member_excluded_features: [],
    ...memberOverrides,
  };
  return {
    db,
    now: () => NOW_ISO,
    readSession: async () => session,
    readMember: async () => member,
    readUser: async () => null,
  };
}

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

test('GET /api/mobile/conference?action=agenda returns deduplicated, visibility-filtered, deterministically ordered linkedMemberGroups for simple and complex events', async () => {
  const tables = baseTables();
  const db = createMockDb(tables);

  // Simple event: combines event.member_group_id + member_group_linked_event,
  // deduplicates GROUP_JOINED_Z, filters inactive/auto-closed/closed/hidden/foreign,
  // and orders joined groups first (Alpha Delegates, Zeta Attendees) then Beta Open Network.
  const resSimple = createRes();
  await handler(
    { method: 'GET', query: { action: 'agenda', eventType: 'simple', eventId: EVT_SIMPLE } },
    resSimple,
    makeDeps(db),
  );
  assert.equal(resSimple.statusCode, 200);
  assert.equal(resSimple.headers['Cache-Control'], 'private, no-store, must-revalidate');
  assert.equal(resSimple.headers.Vary, 'Cookie, Authorization, Host');
  assert.equal(resSimple.body.data.linkedMemberGroupsV1, true);
  assert.deepEqual(resSimple.body.data.linkedMemberGroups, [
    {
      groupId: GROUP_JOINED_A,
      name: 'Alpha Delegates',
      description: null,
      headerImageUrl: null,
      isJoined: true,
      accessClosesAt: null,
    },
    {
      groupId: GROUP_JOINED_Z,
      name: 'Zeta Attendees',
      description: '<p>Conference cohort</p>',
      headerImageUrl: 'https://cdn.example/z.jpg',
      isJoined: true,
      accessClosesAt: '2026-12-30T00:00:00.000Z',
    },
    {
      groupId: GROUP_OPEN_B,
      name: 'Beta Open Network',
      description: 'Open to all',
      headerImageUrl: 'https://cdn.example/b.jpg',
      isJoined: false,
      accessClosesAt: null,
    },
  ]);

  // Complex event: combines complex_event.member_group_id (GROUP_OPEN_B) + member_group_linked_event (GROUP_JOINED_A)
  const resComplex = createRes();
  await handler(
    { method: 'GET', query: { action: 'agenda', eventType: 'complex', eventId: EVT_COMPLEX } },
    resComplex,
    makeDeps(db),
  );
  assert.equal(resComplex.statusCode, 200);
  assert.equal(resComplex.body.data.linkedMemberGroupsV1, true);
  assert.deepEqual(
    resComplex.body.data.linkedMemberGroups.map((g) => ({ groupId: g.groupId, isJoined: g.isJoined })),
    [
      { groupId: GROUP_JOINED_A, isJoined: true },
      { groupId: GROUP_OPEN_B, isJoined: false },
    ],
  );
});

test('RBAC exclusion or disabled member_groups destination returns empty linkedMemberGroups without failing the agenda', async () => {
  // 1. Role excludes membership.member-group-access
  const tables1 = baseTables();
  tables1.role[0].excluded_features = ['membership.member-group-access'];
  const res1 = createRes();
  await handler(
    { method: 'GET', query: { action: 'agenda', eventType: 'simple', eventId: EVT_SIMPLE } },
    res1,
    makeDeps(createMockDb(tables1)),
  );
  assert.equal(res1.statusCode, 200);
  assert.equal(res1.body.data.linkedMemberGroupsV1, true);
  assert.deepEqual(res1.body.data.linkedMemberGroups, []);

  // 2. Tenant disables member_groups in tenant_mobile_navigation
  const tables2 = baseTables();
  tables2.tenant_mobile_navigation = [
    {
      tenant_id: TENANT_A,
      items: [
        { key: 'conference', enabled: true, order: 0, label: 'Conference', section: 'member' },
        { key: 'member_groups', enabled: false, order: 1, label: 'Member Groups', section: 'member' },
        { key: 'announcements', enabled: true, order: 2, label: 'Announcements', section: 'member' },
        { key: 'about_me', enabled: true, order: 3, label: 'About Me', section: 'member' },
        { key: 'checkin_desk', enabled: true, order: 4, label: 'Check-In Desk', section: 'staff' },
      ],
      default_key: 'conference',
    },
  ];
  const res2 = createRes();
  await handler(
    { method: 'GET', query: { action: 'agenda', eventType: 'simple', eventId: EVT_SIMPLE } },
    res2,
    makeDeps(createMockDb(tables2)),
  );
  assert.equal(res2.statusCode, 200);
  assert.equal(res2.body.data.linkedMemberGroupsV1, true);
  assert.deepEqual(res2.body.data.linkedMemberGroups, []);
});

test('missing optional schema degrades cleanly and transient DB errors withdraw linkedMemberGroupsV1 without breaking the agenda', async () => {
  // 1. Missing member_group_linked_event (42P01) + missing access_closes_at (42703) still resolves event.member_group_id
  const tables1 = baseTables();
  const db1 = createMockDb(tables1, {
    missingTables: new Set(['member_group_linked_event']),
    missingColumns: new Set(['access_closes_at']),
  });
  const res1 = createRes();
  await handler(
    { method: 'GET', query: { action: 'agenda', eventType: 'simple', eventId: EVT_SIMPLE } },
    res1,
    makeDeps(db1),
  );
  assert.equal(res1.statusCode, 200);
  assert.equal(res1.body.data.linkedMemberGroupsV1, true);
  assert.deepEqual(res1.body.data.linkedMemberGroups, [
    {
      groupId: GROUP_JOINED_Z,
      name: 'Zeta Attendees',
      description: '<p>Conference cohort</p>',
      headerImageUrl: 'https://cdn.example/z.jpg',
      isJoined: true,
      accessClosesAt: null,
    },
  ]);

  // 2. Transient DB failure on member_group omits linkedMemberGroupsV1 so mobile fails closed
  const tables2 = baseTables();
  const db2 = createMockDb(tables2, { failTables: new Set(['member_group']) });
  const res2 = createRes();
  await handler(
    { method: 'GET', query: { action: 'agenda', eventType: 'simple', eventId: EVT_SIMPLE } },
    res2,
    makeDeps(db2),
  );
  assert.equal(res2.statusCode, 200);
  assert.equal(res2.body.data.linkedMemberGroupsV1, undefined);
  assert.equal(res2.body.data.linkedMemberGroups, undefined);

  // 3. Direct helper call without req returns linkedMemberGroupsV1: false
  const direct = await conferenceLinkedMemberGroups(db1, { tenantId: TENANT_A }, { type: 'simple', eventId: EVT_SIMPLE });
  assert.equal(direct.linkedMemberGroupsV1, false);
});
