import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemberGroupLinkedEventsHandler } from './linked-events.js';
import { loadMemberGroupSponsors } from '../_lib/memberGroupSponsors.js';
import { createPublicGroupContentHandler } from '../_routes/public/member-group-content.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const GROUP_1 = '33333333-3333-4333-8333-333333333331';
const MEMBER_BOOKED = '44444444-4444-4444-8444-444444444441';
const MEMBER_UNBOOKED = '44444444-4444-4444-8444-444444444442';
const EVT_COMPLEX = '55555555-5555-4555-8555-555555555551';
const EVT_TRAINING = '55555555-5555-4555-8555-555555555552';
const EVT_DRAFT = '55555555-5555-4555-8555-555555555553';
const EVT_FOREIGN = '55555555-5555-4555-8555-555555555554';
const TRACK_1 = '66666666-6666-4666-8666-666666666661';
const SESSION_1 = '77777777-7777-4777-8777-777777777771';
const SPEAKER_1 = '88888888-8888-4888-8888-888888888881';
const SPONSOR_DIRECT = '99999999-9999-4999-8999-999999999991';
const SPONSOR_EVENT_ONLY = '99999999-9999-4999-8999-999999999992';
const SPONSOR_DRAFT_EVT = '99999999-9999-4999-8999-999999999993';
const GROUP_CAT_GOLD = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const EVT_CAT_GOLD = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const EVT_CAT_SILVER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const WEBINAR_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

function createMockDb(tables, { missingTables = new Set() } = {}) {
  let seq = 1;
  return {
    from(table) {
      if (!tables[table]) tables[table] = [];
      const state = { filters: [], orders: [], limit: null, action: 'select', payload: null };

      const execute = () => {
        if (missingTables.has(table)) {
          return { data: null, error: { code: '42P01', message: `relation "${table}" does not exist` } };
        }
        const rows = tables[table];
        const match = (row) => state.filters.every((f) => {
          const val = row[f.col];
          if (f.op === 'eq') return val === f.val;
          if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(val);
          if (f.op === 'ilike') {
            const re = new RegExp(`^${String(f.val).replace(/%/g, '.*').replace(/_/g, '.')}$`, 'i');
            return typeof val === 'string' && re.test(val);
          }
          return true;
        });

        if (state.action === 'delete') {
          const matched = rows.filter(match);
          const matchedSet = new Set(matched);
          tables[table] = rows.filter((r) => !matchedSet.has(r));
          return { data: matched, error: null };
        }
        if (state.action === 'insert') {
          const items = (Array.isArray(state.payload) ? state.payload : [state.payload]).map((item) => ({
            id: item.id || `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`,
            created_at: '2026-12-16T12:00:00.000Z',
            ...item,
          }));
          rows.push(...items);
          return { data: items, error: null };
        }

        let result = rows.filter(match).slice();
        if (state.orders.length > 0) {
          result.sort((a, b) => {
            for (const ord of state.orders) {
              const av = a[ord.col];
              const bv = b[ord.col];
              if (av === bv) continue;
              const cmp = typeof av === 'number' && typeof bv === 'number'
                ? av - bv
                : String(av ?? '').localeCompare(String(bv ?? ''));
              return ord.ascending ? cmp : -cmp;
            }
            return 0;
          });
        }
        if (state.limit != null) result = result.slice(0, state.limit);
        return { data: result, error: null };
      };

      const q = {
        select() { return q; },
        eq(col, val) { state.filters.push({ op: 'eq', col, val }); return q; },
        in(col, val) { state.filters.push({ op: 'in', col, val }); return q; },
        ilike(col, val) { state.filters.push({ op: 'ilike', col, val }); return q; },
        order(col, opts = {}) { state.orders.push({ col, ascending: opts.ascending !== false }); return q; },
        limit(n) { state.limit = n; return q; },
        insert(payload) { state.action = 'insert'; state.payload = payload; return q; },
        delete() { state.action = 'delete'; return q; },
        async maybeSingle() {
          const r = execute();
          return r.error ? r : { data: r.data[0] || null, error: null };
        },
        then(resolve, reject) { return Promise.resolve(execute()).then(resolve, reject); },
      };
      return q;
    },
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

function baseTables() {
  return {
    member_group: [
      { id: GROUP_1, tenant_id: TENANT_A, name: 'Conference Group', is_active: true, allow_self_join: true, is_public: true },
    ],
    member_group_assignment: [
      { id: 'ma-1', tenant_id: TENANT_A, group_id: GROUP_1, member_id: MEMBER_BOOKED, is_group_admin: false, expires_at: null },
      { id: 'ma-2', tenant_id: TENANT_A, group_id: GROUP_1, member_id: MEMBER_UNBOOKED, is_group_admin: false, expires_at: null },
    ],
    member_group_linked_event: [],
    complex_event: [
      { id: EVT_COMPLEX, tenant_id: TENANT_A, title: 'Annual Congress 2027', start_date: '2027-05-01T09:00:00Z', end_date: '2027-05-02T17:00:00Z', timezone: 'Europe/London', location: 'Manchester', is_online: false, status: 'published', event_state: 'published' },
      { id: EVT_DRAFT, tenant_id: TENANT_A, title: 'Secret Draft Congress', start_date: '2027-06-01T09:00:00Z', status: 'draft', event_state: 'draft' },
      { id: EVT_FOREIGN, tenant_id: TENANT_B, title: 'Foreign Congress', start_date: '2027-06-01T09:00:00Z', status: 'published', event_state: 'published' },
    ],
    event: [
      { id: EVT_TRAINING, tenant_id: TENANT_A, title: 'Imaging Training Day', start_date: '2027-04-10T09:00:00Z', end_date: '2027-04-10T16:00:00Z', timezone: 'Europe/London', location: 'Online', is_online: true, is_training: true, status: 'published', event_state: 'published' },
    ],
    complex_event_track: [
      { id: TRACK_1, tenant_id: TENANT_A, complex_event_id: EVT_COMPLEX, name: 'Clinical Track', colour: '#2563eb', display_order: 1 },
    ],
    complex_event_session: [
      { id: SESSION_1, tenant_id: TENANT_A, complex_event_id: EVT_COMPLEX, complex_event_track_id: TRACK_1, title: 'Opening Keynote', description: 'Welcome address', start_time: '2027-05-01T09:00:00Z', end_time: '2027-05-01T10:00:00Z', location: 'Main Hall', display_order: 1, speaker_ids: [SPEAKER_1], subcategory_keys: [] },
    ],
    complex_event_session_track: [
      { tenant_id: TENANT_A, complex_event_session_id: SESSION_1, complex_event_track_id: TRACK_1 },
    ],
    speaker: [
      { id: SPEAKER_1, tenant_id: TENANT_A, full_name: 'Dr Jane Smith', job_title: 'Consultant', organization: 'NHS', profile_photo_url: 'https://cdn.example/jane.jpg' },
    ],
    event_agenda_item: [
      {
        id: 'line-1',
        tenant_id: TENANT_A,
        event_id: EVT_TRAINING,
        start_date: '2027-04-10',
        start_time: '09:30:00',
        end_date: '2027-04-10',
        end_time: '11:00:00',
        description: 'PET-CT Fundamentals',
        item_type: 'Workshop',
        location: 'Zoom Room 1',
        zoom_webinar_id: WEBINAR_1,
        lms_url: 'https://lms.example/secret-course',
        speaker_ids: [SPEAKER_1],
        sponsor_ids: [SPONSOR_EVENT_ONLY],
        sort_order: 1,
      },
    ],
    zoom_webinar: [
      { id: WEBINAR_1, tenant_id: TENANT_A, join_url: 'https://zoom.us/j/secret-123', topic: 'PET-CT Webinar' },
    ],
    booking: [
      { id: 'bk-1', tenant_id: TENANT_A, event_id: EVT_TRAINING, member_id: MEMBER_BOOKED, attendee_email: 'booked@example.org', status: 'confirmed' },
    ],
    event_sponsor: [
      { id: SPONSOR_DIRECT, tenant_id: TENANT_A, name: 'Direct Partner', logo_url: 'https://cdn.example/d.png', website_url: 'https://direct.example', description: 'Direct', organization_id: 'internal-org-id' },
      { id: SPONSOR_EVENT_ONLY, tenant_id: TENANT_A, name: 'Congress Sponsor', logo_url: 'https://cdn.example/c.png', website_url: 'https://congress.example', description: 'Congress' },
      { id: SPONSOR_DRAFT_EVT, tenant_id: TENANT_A, name: 'Draft Only Sponsor', logo_url: null, website_url: null, description: 'Should stay hidden' },
    ],
    member_group_sponsor_category: [
      { id: GROUP_CAT_GOLD, tenant_id: TENANT_A, group_id: GROUP_1, name: 'Gold Partners', display_order: 1 },
    ],
    member_group_sponsor_assignment: [
      { tenant_id: TENANT_A, group_id: GROUP_1, sponsor_id: SPONSOR_DIRECT, category_id: GROUP_CAT_GOLD, sponsorship_detail: 'Direct group note' },
    ],
    event_sponsor_category: [
      { id: EVT_CAT_GOLD, tenant_id: TENANT_A, event_id: EVT_COMPLEX, event_type: 'complex', name: 'gold partners', display_order: 1 },
      { id: EVT_CAT_SILVER, tenant_id: TENANT_A, event_id: EVT_COMPLEX, event_type: 'complex', name: 'Silver Partners', display_order: 2 },
    ],
    event_sponsor_assignment: [
      // Duplicate of SPONSOR_DIRECT — direct group assignment must win
      { tenant_id: TENANT_A, event_id: EVT_COMPLEX, event_type: 'complex', sponsor_id: SPONSOR_DIRECT, category_id: EVT_CAT_SILVER, sponsorship_detail: 'Event note should be ignored' },
      // Event-only sponsor in matching-name category (case-insensitive) -> merges into GROUP_CAT_GOLD
      { tenant_id: TENANT_A, event_id: EVT_COMPLEX, event_type: 'complex', sponsor_id: SPONSOR_EVENT_ONLY, category_id: EVT_CAT_GOLD, sponsorship_detail: 'Keynote sponsor' },
      // Sponsor on draft event -> must NOT merge
      { tenant_id: TENANT_A, event_id: EVT_DRAFT, event_type: 'complex', sponsor_id: SPONSOR_DRAFT_EVT, category_id: null, sponsorship_detail: 'Hidden' },
    ],
    resource_category: [],
  };
}

test('PUT /api/member-groups/linked-events enforces portal-admin RBAC, tenant isolation, and saves ordered links', async () => {
  const tables = baseTables();
  const db = createMockDb(tables);

  let ctx = { isAuthenticated: false, tenantId: null };
  let isAdmin = false;
  const handler = createMemberGroupLinkedEventsHandler({
    db,
    getTenantContextFn: async () => ctx,
    hasAdminAccessFn: async () => isAdmin,
  });

  // Unauthenticated -> 401
  let res = createRes();
  await handler({ method: 'PUT', body: { groupId: GROUP_1, items: [] } }, res);
  assert.equal(res.statusCode, 401);

  // Regular member / non-portal admin -> 403
  ctx = { isAuthenticated: true, tenantId: TENANT_A, memberId: MEMBER_BOOKED };
  res = createRes();
  await handler({ method: 'PUT', body: { groupId: GROUP_1, items: [] } }, res);
  assert.equal(res.statusCode, 403);

  // Portal admin cannot link a foreign-tenant event -> 400
  isAdmin = true;
  res = createRes();
  await handler({
    method: 'PUT',
    body: {
      groupId: GROUP_1,
      items: [{ eventType: 'complex', eventId: EVT_FOREIGN, showAgenda: true, includeSponsors: true }],
    },
  }, res);
  assert.equal(res.statusCode, 400);

  // Portal admin cannot submit duplicates -> 400
  res = createRes();
  await handler({
    method: 'PUT',
    body: {
      groupId: GROUP_1,
      items: [
        { eventType: 'complex', eventId: EVT_COMPLEX, showAgenda: true, includeSponsors: true },
        { eventType: 'complex', eventId: EVT_COMPLEX, showAgenda: false, includeSponsors: false },
      ],
    },
  }, res);
  assert.equal(res.statusCode, 400);

  // Valid save persists ordered items and returns hydrated metadata
  res = createRes();
  await handler({
    method: 'PUT',
    body: {
      groupId: GROUP_1,
      items: [
        { eventType: 'complex', eventId: EVT_COMPLEX, showAgenda: true, includeSponsors: true },
        { eventType: 'standard', eventId: EVT_TRAINING, showAgenda: true, includeSponsors: false },
      ],
    },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.items.length, 2);
  assert.equal(res.body.items[0].event.title, 'Annual Congress 2027');
  assert.equal(res.body.items[1].includeSponsors, false);
});

test('loadMemberGroupSponsors merges published linked-event sponsors, deduplicates direct overrides, and tolerates missing table', async () => {
  const tables = baseTables();
  tables.member_group_linked_event.push(
    { id: 'lnk-1', tenant_id: TENANT_A, group_id: GROUP_1, event_type: 'complex', event_id: EVT_COMPLEX, show_agenda: true, include_sponsors: true, display_order: 0 },
    { id: 'lnk-2', tenant_id: TENANT_A, group_id: GROUP_1, event_type: 'complex', event_id: EVT_DRAFT, show_agenda: true, include_sponsors: true, display_order: 1 },
  );

  const db = createMockDb(tables);
  const merged = await loadMemberGroupSponsors(db, TENANT_A, GROUP_1);

  assert.equal(merged.sponsors.length, 2);
  assert.equal(merged.sponsors.some((s) => s.id === SPONSOR_DRAFT_EVT), false);
  assert.equal(merged.sponsors.find((s) => s.id === SPONSOR_DIRECT).organization_id, undefined);

  // Direct assignment kept its note & category; event-only sponsor merged into existing Gold Partners category by name
  const directAssign = merged.assignments.find((a) => a.sponsor_id === SPONSOR_DIRECT);
  const linkedAssign = merged.assignments.find((a) => a.sponsor_id === SPONSOR_EVENT_ONLY);
  assert.equal(directAssign.sponsorship_detail, 'Direct group note');
  assert.equal(directAssign.category_id, GROUP_CAT_GOLD);
  assert.equal(linkedAssign.category_id, GROUP_CAT_GOLD);
  assert.equal(linkedAssign.sponsorship_detail, 'Keynote sponsor');

  // Missing member_group_linked_event table degrades gracefully to direct sponsors only
  const missingDb = createMockDb(tables, { missingTables: new Set(['member_group_linked_event']) });
  const fallback = await loadMemberGroupSponsors(missingDb, TENANT_A, GROUP_1);
  assert.deepEqual(fallback.sponsors.map((s) => s.id), [SPONSOR_DIRECT]);
});

test('GET linked agendas serves full complex & training agendas and strips paid Zoom/LMS links for unbooked members and guests', async () => {
  const tables = baseTables();
  tables.member_group_linked_event.push(
    { id: 'lnk-1', tenant_id: TENANT_A, group_id: GROUP_1, event_type: 'complex', event_id: EVT_COMPLEX, show_agenda: true, include_sponsors: true, display_order: 0 },
    { id: 'lnk-2', tenant_id: TENANT_A, group_id: GROUP_1, event_type: 'standard', event_id: EVT_TRAINING, show_agenda: true, include_sponsors: false, display_order: 1 },
  );
  const db = createMockDb(tables);

  // 1. Booked member sees Zoom & LMS links on training agenda + full complex schedule
  let currentMember = { id: MEMBER_BOOKED, tenant_id: TENANT_A, email: 'booked@example.org' };
  const handler = createMemberGroupLinkedEventsHandler({
    db,
    getTenantContextFn: async () => ({ isAuthenticated: true, tenantId: TENANT_A, memberId: currentMember.id }),
    hasAdminAccessFn: async () => false,
    getSessionMemberFn: async () => currentMember,
  });

  let res = createRes();
  await handler({ method: 'GET', query: { groupId: GROUP_1, action: 'agenda' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.locked, false);
  assert.equal(res.body.agendas.length, 2);
  assert.equal(res.body.agendas[0].sessions[0].title, 'Opening Keynote');
  assert.deepEqual(res.body.agendas[0].sessions[0].track_names, ['Clinical Track']);
  assert.equal(res.body.agendas[1].agendaLines[0].zoom_join_url, 'https://zoom.us/j/secret-123');
  assert.equal(res.body.agendas[1].agendaLines[0].lms_url, 'https://lms.example/secret-course');

  // 2. Unbooked joined member sees full agenda WITHOUT Zoom/LMS links
  currentMember = { id: MEMBER_UNBOOKED, tenant_id: TENANT_A, email: 'unbooked@example.org' };
  res = createRes();
  await handler({ method: 'GET', query: { groupId: GROUP_1, action: 'agenda' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.agendas[1].agendaLines[0].zoom_join_url, null);
  assert.equal(res.body.agendas[1].agendaLines[0].lms_url, null);

  // 3. Non-member on open group sees locked: true
  currentMember = { id: '44444444-4444-4444-8444-444444444499', tenant_id: TENANT_A, email: 'outsider@example.org' };
  res = createRes();
  await handler({ method: 'GET', query: { groupId: GROUP_1, action: 'agenda' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.locked, true);
  assert.deepEqual(res.body.agendas, []);

  // 4. Public guest content endpoint returns public-safe agendas with Zoom/LMS stripped
  const publicHandler = createPublicGroupContentHandler({
    db,
    resolveTenant: async () => ({ id: TENANT_A }),
  });
  res = createRes();
  await publicHandler({ method: 'GET', query: { groupId: GROUP_1, action: 'agendas' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.agendas.length, 2);
  assert.equal(res.body.agendas[1].agendaLines[0].zoom_join_url, null);
  assert.equal(res.body.agendas[1].agendaLines[0].lms_url, null);
});
