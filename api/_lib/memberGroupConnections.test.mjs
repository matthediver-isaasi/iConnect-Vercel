import test from 'node:test';
import assert from 'node:assert/strict';

import handler from '../mobile/member-groups/index.js';
import {
  canonicalMemberPair,
  projectConnectionStatusForViewer,
  isConnectionUnreadForViewer,
} from './memberGroupConnections.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const GROUP_ID = '22222222-2222-4222-8222-222222222222';
const ROLE_ID = '33333333-3333-4333-8333-333333333331';
const MEMBER_A = '44444444-4444-4444-8444-444444444441';
const MEMBER_B = '44444444-4444-4444-8444-444444444442';
const MEMBER_ANON = '44444444-4444-4444-8444-444444444443';
const MEMBER_OUTSIDER = '44444444-4444-4444-8444-444444444444';

function createMockRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  return {
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    status(code) { statusCode = code; return this; },
    json(payload) { body = payload; return this; },
    end() { return this; },
    get result() { return { statusCode, headers, body }; },
  };
}

function createFakeDb(tables, { missingConnectionsTables = false } = {}) {
  let seq = 1;
  function applyFilters(rows, filters) {
    return rows.filter((row) => filters.every((f) => {
      const val = row[f.col];
      if (f.op === 'eq') return val === f.val;
      if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(val);
      if (f.op === 'is') return f.val === null ? val == null : val === f.val;
      if (f.op === 'not_is') return f.val === null ? val != null : val !== f.val;
      return true;
    }));
  }

  return {
    from(table) {
      const state = {
        table,
        op: 'select',
        payload: null,
        filters: [],
        orders: [],
        range: null,
        limit: null,
        single: false,
      };
      const exec = async () => {
        if (missingConnectionsTables && (table === 'member_group_connection' || table === 'member_group_connection_message')) {
          return { data: null, error: { code: '42P01', message: `relation "public.${table}" does not exist` } };
        }
        if (!tables[table]) tables[table] = [];

        if (state.op === 'insert') {
          const items = Array.isArray(state.payload) ? state.payload : [state.payload];
          const inserted = items.map((item) => {
            const row = {
              id: item.id || `99999999-9999-4999-8999-${String(seq++).padStart(12, '0')}`,
              ...item,
            };
            tables[table].push(row);
            return { ...row };
          });
          return { data: state.single ? inserted[0] : inserted, error: null };
        }

        if (state.op === 'update') {
          const matched = applyFilters(tables[table], state.filters);
          const updated = [];
          for (const row of matched) {
            Object.assign(row, state.payload);
            updated.push({ ...row });
          }
          return { data: state.single ? (updated[0] || null) : updated, error: null };
        }

        let rows = applyFilters(tables[table], state.filters).map((r) => ({ ...r }));
        if (state.orders.length) {
          rows.sort((a, b) => {
            for (const o of state.orders) {
              const av = a[o.col] ?? '';
              const bv = b[o.col] ?? '';
              if (av < bv) return o.ascending ? -1 : 1;
              if (av > bv) return o.ascending ? 1 : -1;
            }
            return 0;
          });
        }
        if (state.range) rows = rows.slice(state.range[0], state.range[1] + 1);
        if (state.limit != null) rows = rows.slice(0, state.limit);
        if (state.single) return { data: rows[0] || null, error: null };
        return { data: rows, error: null };
      };

      const builder = {
        select() { return builder; },
        insert(payload) { state.op = 'insert'; state.payload = payload; return builder; },
        update(payload) { state.op = 'update'; state.payload = payload; return builder; },
        eq(col, val) { state.filters.push({ op: 'eq', col, val }); return builder; },
        in(col, val) { state.filters.push({ op: 'in', col, val }); return builder; },
        is(col, val) { state.filters.push({ op: 'is', col, val }); return builder; },
        not(col, op, val) {
          if (op === 'is') state.filters.push({ op: 'not_is', col, val });
          return builder;
        },
        order(col, opts = {}) { state.orders.push({ col, ascending: opts.ascending !== false }); return builder; },
        range(from, to) { state.range = [from, to]; return builder; },
        limit(n) { state.limit = n; return builder; },
        maybeSingle() { state.single = true; return exec(); },
        single() { state.single = true; return exec(); },
        then(resolve, reject) { return exec().then(resolve, reject); },
      };
      return builder;
    },
  };
}

function buildTables() {
  return {
    role: [{ id: ROLE_ID, tenant_id: TENANT_ID, excluded_features: [] }],
    tenant_mobile_navigation: [],
    member_group: [{
      id: GROUP_ID,
      tenant_id: TENANT_ID,
      name: 'Annual Congress Group',
      description: 'Connect with peers',
      is_active: true,
      hide_on_group_page: false,
      allow_self_join: true,
      default_self_join_role: 'Member',
      roles: ['Chair', 'Member'],
      leadership_roles: ['Chair'],
      forum_enabled: true,
      events_enabled: true,
      access_closes_at: null,
      custom_field_values: {},
    }],
    member: [
      { id: MEMBER_A, tenant_id: TENANT_ID, role_id: ROLE_ID, first_name: 'Alice', last_name: 'Adams', email: 'alice@example.org', job_title: 'Lead', profile_photo_url: 'https://cdn.example/a.jpg', show_in_directory: true, login_enabled: true, organization_id: null },
      { id: MEMBER_B, tenant_id: TENANT_ID, role_id: ROLE_ID, first_name: 'Bob', last_name: 'Brown', email: 'bob@example.org', job_title: 'Researcher', profile_photo_url: null, show_in_directory: true, login_enabled: true, organization_id: null },
      { id: MEMBER_ANON, tenant_id: TENANT_ID, role_id: ROLE_ID, first_name: 'Clara', last_name: 'Chen', email: 'clara@example.org', job_title: 'Director', profile_photo_url: 'https://cdn.example/c.jpg', show_in_directory: false, login_enabled: true, organization_id: null },
      { id: MEMBER_OUTSIDER, tenant_id: TENANT_ID, role_id: ROLE_ID, first_name: 'Dave', last_name: 'Diaz', email: 'dave@example.org', job_title: 'Guest', profile_photo_url: null, show_in_directory: true, login_enabled: true, organization_id: null },
    ],
    member_group_assignment: [
      { id: 'a1', tenant_id: TENANT_ID, group_id: GROUP_ID, member_id: MEMBER_A, guest_id: null, group_role: 'Chair', expires_at: null },
      { id: 'a2', tenant_id: TENANT_ID, group_id: GROUP_ID, member_id: MEMBER_B, guest_id: null, group_role: 'Member', expires_at: null },
      { id: 'a3', tenant_id: TENANT_ID, group_id: GROUP_ID, member_id: MEMBER_ANON, guest_id: null, group_role: 'Member', expires_at: null },
    ],
    organization: [],
    member_group_custom_field_definition: [],
    member_group_sponsor_category: [],
    member_group_sponsor_assignment: [],
    member_group_linked_event: [],
    forum_category: [],
    member_group_connection: [],
    member_group_connection_message: [],
  };
}

function callAs(db, memberRow, method, { query = {}, body = {}, now = '2027-01-10T10:00:00Z' } = {}) {
  const res = createMockRes();
  return handler(
    { method, query, body },
    res,
    {
      db,
      now: () => now,
      readSession: async () => ({ data: { tenantId: TENANT_ID, authMethod: 'bearer' } }),
      readMember: async () => ({ ...memberRow, member_excluded_features: [] }),
      readUser: async () => null,
    },
  ).then(() => res.result);
}

test('pure helpers enforce canonical pair ordering, silent-rejection projection, and unread logic', () => {
  assert.deepEqual(canonicalMemberPair(MEMBER_B, MEMBER_A), [MEMBER_A, MEMBER_B]);

  const declinedRow = {
    id: 'c1',
    member_a_id: MEMBER_A,
    member_b_id: MEMBER_B,
    requester_id: MEMBER_A,
    recipient_id: MEMBER_B,
    status: 'declined',
  };
  // Sender still sees pending_outgoing (silent rejection!)
  assert.deepEqual(projectConnectionStatusForViewer(declinedRow, MEMBER_A), {
    connectionStatus: 'pending_outgoing',
    connectionId: 'c1',
  });
  // Recipient sees none (notification gone)
  assert.deepEqual(projectConnectionStatusForViewer(declinedRow, MEMBER_B), {
    connectionStatus: 'none',
    connectionId: null,
  });

  const unreadConn = {
    status: 'accepted',
    member_a_id: MEMBER_A,
    member_b_id: MEMBER_B,
    last_message_at: '2027-01-10T10:05:00Z',
    member_a_last_read_at: '2027-01-10T10:05:00Z',
    member_b_last_read_at: '2027-01-10T10:00:00Z',
  };
  assert.equal(isConnectionUnreadForViewer(unreadConn, MEMBER_A), false);
  assert.equal(isConnectionUnreadForViewer(unreadConn, MEMBER_B), true);
});

test('full lifecycle: request -> notification -> accept -> 1-to-1 chat -> unread tracking -> anonymized member connect', async () => {
  const tables = buildTables();
  const db = createFakeDb(tables);
  const [alice, bob, clara, outsider] = tables.member;

  // Alice views members: sees Bob and anonymized Clara both connectable, herself not connectable
  const membersRes = await callAs(db, alice, 'GET', { query: { action: 'members', groupId: GROUP_ID } });
  assert.equal(membersRes.statusCode, 200);
  assert.equal(membersRes.body.data.connectionsV1, true);
  const byId = new Map(membersRes.body.data.records.map((r) => [r.id, r]));
  assert.equal(byId.get(MEMBER_A).isSelf, true);
  assert.equal(byId.get(MEMBER_A).canConnect, false);
  assert.equal(byId.get(MEMBER_B).canConnect, true);
  assert.equal(byId.get(MEMBER_B).connectionStatus, 'none');
  assert.equal(byId.get(MEMBER_ANON).isAnonymized, true);
  assert.equal(byId.get(MEMBER_ANON).canConnect, true);

  // Outsider cannot request connection
  const outsiderReq = await callAs(db, outsider, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_B },
  });
  assert.equal(outsiderReq.statusCode, 403);

  // Alice requests connection with Bob
  const reqRes = await callAs(db, alice, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_B },
  });
  assert.equal(reqRes.statusCode, 200);
  assert.equal(reqRes.body.data.connectionStatus, 'pending_outgoing');
  const connId = reqRes.body.data.connectionId;

  // Bob opens Group detail -> sees pendingIncomingCount = 1
  const bobDetail = await callAs(db, bob, 'GET', { query: { action: 'detail', groupId: GROUP_ID } });
  assert.equal(bobDetail.statusCode, 200);
  assert.equal(bobDetail.body.data.connectionsV1, true);
  assert.equal(bobDetail.body.data.sections.connections.pendingIncomingCount, 1);

  // Bob lists incoming notifications -> sees Alice
  const bobNotifs = await callAs(db, bob, 'GET', { query: { action: 'connection-requests', groupId: GROUP_ID } });
  assert.equal(bobNotifs.statusCode, 200);
  assert.equal(bobNotifs.body.data.records.length, 1);
  assert.equal(bobNotifs.body.data.records[0].requester.id, MEMBER_A);

  // Messages blocked before accept
  const prematureMsg = await callAs(db, alice, 'POST', {
    body: { action: 'send-connection-message', groupId: GROUP_ID, connectionId: connId, content: 'Hi!' },
  });
  assert.equal(prematureMsg.statusCode, 403);

  // Bob accepts connection
  const acceptRes = await callAs(db, bob, 'POST', {
    body: { action: 'respond-connection', groupId: GROUP_ID, connectionId: connId, decision: 'accept' },
  });
  assert.equal(acceptRes.statusCode, 200);
  assert.equal(acceptRes.body.data.connectionStatus, 'connected');

  // Alice sends a message to Bob
  const send1 = await callAs(db, alice, 'POST', {
    body: { action: 'send-connection-message', groupId: GROUP_ID, connectionId: connId, content: 'Great to connect!' },
    now: '2027-01-10T10:05:00Z',
  });
  assert.equal(send1.statusCode, 200);
  assert.equal(send1.body.data.message.isMine, true);
  assert.equal(send1.body.data.message.content, 'Great to connect!');

  // Bob checks connections list -> sees unread conversation with preview
  const bobConns = await callAs(db, bob, 'GET', {
    query: { action: 'connections', groupId: GROUP_ID },
    now: '2027-01-10T10:06:00Z',
  });
  assert.equal(bobConns.statusCode, 200);
  assert.equal(bobConns.body.data.records.length, 1);
  assert.equal(bobConns.body.data.records[0].hasUnread, true);
  assert.equal(bobConns.body.data.records[0].lastMessagePreview, 'Great to connect!');

  // Bob reads messages -> marks as read
  const bobMsgs = await callAs(db, bob, 'GET', {
    query: { action: 'connection-messages', groupId: GROUP_ID, connectionId: connId },
    now: '2027-01-10T10:07:00Z',
  });
  assert.equal(bobMsgs.statusCode, 200);
  assert.equal(bobMsgs.body.data.records.length, 1);
  assert.equal(bobMsgs.body.data.records[0].isMine, false);

  // Bob checks connections again -> hasUnread is now false
  const bobConnsAfter = await callAs(db, bob, 'GET', {
    query: { action: 'connections', groupId: GROUP_ID },
    now: '2027-01-10T10:08:00Z',
  });
  assert.equal(bobConnsAfter.body.data.records[0].hasUnread, false);

  // Alice can also connect with directory-hidden Clara
  const anonReq = await callAs(db, alice, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_ANON },
  });
  assert.equal(anonReq.statusCode, 200);
  assert.equal(anonReq.body.data.connectionStatus, 'pending_outgoing');
});

test('silent rejection hides notification for recipient, keeps pending for sender, prevents re-spam, and auto-connects if recipient later initiates', async () => {
  const tables = buildTables();
  const db = createFakeDb(tables);
  const [alice, bob] = tables.member;

  const req = await callAs(db, alice, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_B },
  });
  const connId = req.body.data.connectionId;

  // Bob silently rejects
  const reject = await callAs(db, bob, 'POST', {
    body: { action: 'respond-connection', groupId: GROUP_ID, connectionId: connId, decision: 'reject' },
  });
  assert.equal(reject.statusCode, 200);
  assert.equal(reject.body.data.connectionStatus, 'none');

  // Bob has 0 incoming notifications
  const bobNotifs = await callAs(db, bob, 'GET', { query: { action: 'connection-requests', groupId: GROUP_ID } });
  assert.equal(bobNotifs.body.data.records.length, 0);

  // Alice STILL sees pending_outgoing on Bob's member card (never told she was rejected)
  const aliceMembers = await callAs(db, alice, 'GET', { query: { action: 'members', groupId: GROUP_ID } });
  const bobCardForAlice = aliceMembers.body.data.records.find((r) => r.id === MEMBER_B);
  assert.equal(bobCardForAlice.connectionStatus, 'pending_outgoing');
  assert.equal(bobCardForAlice.canConnect, false);

  // If Alice attempts to re-request, it returns pending_outgoing without re-notifying Bob
  const repeatReq = await callAs(db, alice, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_B },
  });
  assert.equal(repeatReq.statusCode, 200);
  assert.equal(repeatReq.body.data.connectionStatus, 'pending_outgoing');
  const bobNotifsStillEmpty = await callAs(db, bob, 'GET', { query: { action: 'connection-requests', groupId: GROUP_ID } });
  assert.equal(bobNotifsStillEmpty.body.data.records.length, 0);

  // If Bob later changes his mind and clicks "Connect with" on Alice's card -> immediately connected!
  const bobReconnect = await callAs(db, bob, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_A },
  });
  assert.equal(bobReconnect.statusCode, 200);
  assert.equal(bobReconnect.body.data.connectionStatus, 'connected');
});

test('detail and members degrade gracefully (connectionsV1: false) when migration is not installed', async () => {
  const tables = buildTables();
  const db = createFakeDb(tables, { missingConnectionsTables: true });
  const [alice] = tables.member;

  const detail = await callAs(db, alice, 'GET', { query: { action: 'detail', groupId: GROUP_ID } });
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.body.data.connectionsV1, false);
  assert.equal(detail.body.data.sections.connections, undefined);

  const members = await callAs(db, alice, 'GET', { query: { action: 'members', groupId: GROUP_ID } });
  assert.equal(members.statusCode, 200);
  assert.equal(members.body.data.connectionsV1, false);
});
