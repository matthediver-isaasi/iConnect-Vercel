import test from 'node:test';
import assert from 'node:assert/strict';

import handler from '../mobile/member-groups/index.js';
import {
  canonicalMemberPair,
  projectConnectionStatusForViewer,
  isConnectionUnreadForViewer,
  CONNECTION_CHAT_PRIVACY_NOTICE,
} from './memberGroupConnections.js';
import {
  ENCRYPTED_PREFIX,
  encryptConnectionText,
  decryptConnectionText,
  isEncryptedConnectionText,
} from './connectionMessageCrypto.js';
import { extractTicketQrToken } from './memberGroupTicketQr.js';

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 16) {
  process.env.SESSION_SECRET = 'test-session-secret-for-connection-chat-unit-tests';
}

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

function createFakeDb(tables, { missingConnectionsTables = false, missingControlsTables = false } = {}) {
  let seq = 1;
  function applyFilters(rows, filters) {
    return rows.filter((row) => filters.every((f) => {
      const val = row[f.col];
      if (f.op === 'eq') return val === f.val;
      if (f.op === 'ilike') {
        const unescaped = String(f.val || '').replace(/\\([%_\\])/g, '$1').toLowerCase();
        return String(val || '').toLowerCase() === unescaped;
      }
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
        if ((missingConnectionsTables || missingControlsTables) && (table === 'member_group_connection_block' || table === 'member_group_connection_preference')) {
          return { data: null, error: { code: '42P01', message: `relation "public.${table}" does not exist` } };
        }
        if (!tables[table]) tables[table] = [];

        if (state.op === 'delete') {
          const matched = new Set(applyFilters(tables[table], state.filters));
          const deleted = [...matched].map((r) => ({ ...r }));
          tables[table] = tables[table].filter((r) => !matched.has(r));
          return { data: deleted, error: null };
        }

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
        delete() { state.op = 'delete'; return builder; },
        eq(col, val) { state.filters.push({ op: 'eq', col, val }); return builder; },
        ilike(col, val) { state.filters.push({ op: 'ilike', col, val }); return builder; },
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

function callAs(db, memberRow, method, { query = {}, body = {}, now = '2027-01-10T10:00:00Z', sessionOverrides = {}, email } = {}) {
  const res = createMockRes();
  return handler(
    { method, query, body },
    res,
    {
      db,
      email,
      now: () => now,
      readSession: async () => ({ data: { tenantId: TENANT_ID, authMethod: 'bearer', ...sessionOverrides } }),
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

  // Bob can report Alice's message; Alice cannot "report" her own.
  const reports = [];
  const report = (who) => callAs(db, who, 'POST', {
    body: { action: 'report-connection-message', groupId: GROUP_ID, connectionId: connId, messageId: bobMsgs.body.data.records[0].id, reason: 'spam' },
    email: async (message) => { reports.push(message); return { success: true }; },
  });
  const reported = await report(bob);
  assert.equal(reported.statusCode, 200, JSON.stringify(reported.body));
  assert.equal(reported.body.data.reported, true);
  assert.match(reports[0].html, /Great to connect!/);
  assert.equal((await report(alice)).statusCode, 404);
  assert.equal((await report(clara)).statusCode, 404);
  assert.equal(reports.length, 1);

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

test('1-to-1 messages and previews are stored encrypted (AES-256-GCM), decrypted for participants, and include privacyNotice', async () => {
  const tables = buildTables();
  const db = createFakeDb(tables);
  const [alice, bob] = tables.member;

  const req = await callAs(db, alice, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_B },
  });
  const connId = req.body.data.connectionId;
  await callAs(db, bob, 'POST', {
    body: { action: 'respond-connection', groupId: GROUP_ID, connectionId: connId, decision: 'accept' },
  });

  const secretText = 'Confidential coffee catch-up at 3pm';
  const send = await callAs(db, alice, 'POST', {
    body: { action: 'send-connection-message', groupId: GROUP_ID, connectionId: connId, content: secretText },
  });
  assert.equal(send.statusCode, 200);
  assert.equal(send.body.data.message.content, secretText);

  // Stored database rows must NOT contain plaintext!
  const storedMsg = tables.member_group_connection_message[0];
  const storedConn = tables.member_group_connection[0];
  assert.equal(isEncryptedConnectionText(storedMsg.content), true);
  assert.ok(storedMsg.content.startsWith(ENCRYPTED_PREFIX));
  assert.equal(storedMsg.content.includes(secretText), false);
  assert.equal(isEncryptedConnectionText(storedConn.last_message_preview), true);
  assert.equal(storedConn.last_message_preview.includes(secretText), false);

  // Reading back via API decrypts cleanly and returns privacyNotice
  const bobConns = await callAs(db, bob, 'GET', { query: { action: 'connections', groupId: GROUP_ID } });
  assert.equal(bobConns.statusCode, 200);
  assert.equal(bobConns.body.data.records[0].lastMessagePreview, secretText);

  const bobMsgs = await callAs(db, bob, 'GET', {
    query: { action: 'connection-messages', groupId: GROUP_ID, connectionId: connId },
  });
  assert.equal(bobMsgs.statusCode, 200);
  assert.equal(bobMsgs.body.data.privacyNotice, CONNECTION_CHAT_PRIVACY_NOTICE);
  assert.equal(bobMsgs.body.data.records[0].content, secretText);

  // Legacy plaintext rows remain readable without migration
  tables.member_group_connection_message.push({
    id: '99999999-9999-4999-8999-000000000999',
    tenant_id: TENANT_ID,
    group_id: GROUP_ID,
    connection_id: connId,
    sender_member_id: MEMBER_B,
    content: 'Legacy unencrypted reply',
    created_at: '2027-01-10T10:05:00Z',
  });
  const afterLegacy = await callAs(db, alice, 'GET', {
    query: { action: 'connection-messages', groupId: GROUP_ID, connectionId: connId },
  });
  assert.equal(afterLegacy.statusCode, 200);
  assert.equal(afterLegacy.body.data.records[1].content, 'Legacy unencrypted reply');
});

test('connection message ciphertext is AAD-bound to its connection and supports key rotation', () => {
  const ctxA = { tenantId: TENANT_ID, groupId: GROUP_ID, connectionId: 'conn-a', field: 'content' };
  const ctxB = { tenantId: TENANT_ID, groupId: GROUP_ID, connectionId: 'conn-b', field: 'content' };
  const ct = encryptConnectionText('Hello A', ctxA, 'old-secret-key-1234567890');

  assert.equal(decryptConnectionText(ct, ctxA, 'old-secret-key-1234567890'), 'Hello A');
  assert.throws(() => decryptConnectionText(ct, ctxB, 'old-secret-key-1234567890'));

  // Key rotation via CONNECTION_CHAT_ENCRYPTION_KEY_PREVIOUS
  const prevKey = process.env.CONNECTION_CHAT_ENCRYPTION_KEY;
  const prevOldKey = process.env.CONNECTION_CHAT_ENCRYPTION_KEY_PREVIOUS;
  try {
    process.env.CONNECTION_CHAT_ENCRYPTION_KEY = 'new-secret-key-9876543210';
    process.env.CONNECTION_CHAT_ENCRYPTION_KEY_PREVIOUS = 'old-secret-key-1234567890';
    assert.equal(decryptConnectionText(ct, ctxA), 'Hello A');
  } finally {
    if (prevKey === undefined) delete process.env.CONNECTION_CHAT_ENCRYPTION_KEY;
    else process.env.CONNECTION_CHAT_ENCRYPTION_KEY = prevKey;
    if (prevOldKey === undefined) delete process.env.CONNECTION_CHAT_ENCRYPTION_KEY_PREVIOUS;
    else process.env.CONNECTION_CHAT_ENCRYPTION_KEY_PREVIOUS = prevOldKey;
  }
});

test('masquerading staff sessions are blocked from reading or sending 1-to-1 connection chats', async () => {
  const tables = buildTables();
  const db = createFakeDb(tables);
  const [alice, bob] = tables.member;

  const req = await callAs(db, alice, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_B },
  });
  const connId = req.body.data.connectionId;
  await callAs(db, bob, 'POST', {
    body: { action: 'respond-connection', groupId: GROUP_ID, connectionId: connId, decision: 'accept' },
  });
  await callAs(db, alice, 'POST', {
    body: { action: 'send-connection-message', groupId: GROUP_ID, connectionId: connId, content: 'Private note' },
  });

  const masq = { isMasquerading: true, masqueradeAdminSessionId: 'admin-sess-1' };

  // Detail hides counts/locks connections while masquerading
  const detail = await callAs(db, alice, 'GET', { query: { action: 'detail', groupId: GROUP_ID }, sessionOverrides: masq });
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.body.data.sections.connections.locked, true);
  assert.equal(detail.body.data.sections.connections.connectedCount, 0);
  assert.equal(detail.body.data.sections.connections.unreadConversationCount, 0);

  // Direct list/read/send actions return 403
  const listConns = await callAs(db, alice, 'GET', { query: { action: 'connections', groupId: GROUP_ID }, sessionOverrides: masq });
  assert.equal(listConns.statusCode, 403);

  const listMsgs = await callAs(db, alice, 'GET', {
    query: { action: 'connection-messages', groupId: GROUP_ID, connectionId: connId },
    sessionOverrides: masq,
  });
  assert.equal(listMsgs.statusCode, 403);

  const sendMsg = await callAs(db, alice, 'POST', {
    body: { action: 'send-connection-message', groupId: GROUP_ID, connectionId: connId, content: 'Snooping' },
    sessionOverrides: masq,
  });
  assert.equal(sendMsg.statusCode, 403);
});

test('extractTicketQrToken parses bare tokens and check-in URLs while rejecting invalid inputs', () => {
  const tok = 'a'.repeat(48);
  assert.equal(extractTicketQrToken(tok), tok);
  assert.equal(extractTicketQrToken(`  ${tok}  `), tok);
  assert.equal(extractTicketQrToken(`https://bnms.iconn.app/EventCheckIn?token=${tok}`), tok);
  assert.equal(extractTicketQrToken(`/EventCheckIn?foo=1&token=${tok}`), tok);
  assert.equal(extractTicketQrToken(''), null);
  assert.equal(extractTicketQrToken('   '), null);
  assert.equal(extractTicketQrToken(null), null);
  assert.equal(extractTicketQrToken('token with spaces'), null);
  assert.equal(extractTicketQrToken('https://bnms.iconn.app/EventCheckIn?other=1'), null);
  assert.equal(extractTicketQrToken('x'.repeat(513)), null);
});

test('detail returns qrConnectV1 and viewerTicketQr for joined members with an active linked-event ticket', async () => {
  const EVENT_COMPLEX = '55555555-5555-4555-8555-555555555551';
  const EVENT_STD = '55555555-5555-4555-8555-555555555552';
  const ALICE_TOKEN = '1'.repeat(48);
  const BOB_TOKEN = '2'.repeat(48);
  const CLARA_STD_TOKEN = '3'.repeat(48);

  const tables = buildTables();
  tables.member_group_linked_event = [
    { id: 'lnk-1', tenant_id: TENANT_ID, group_id: GROUP_ID, event_type: 'complex', event_id: EVENT_COMPLEX, show_agenda: true, include_sponsors: true, display_order: 1 },
    { id: 'lnk-2', tenant_id: TENANT_ID, group_id: GROUP_ID, event_type: 'standard', event_id: EVENT_STD, show_agenda: true, include_sponsors: true, display_order: 2 },
  ];
  tables.complex_event = [
    { id: EVENT_COMPLEX, tenant_id: TENANT_ID, title: 'Annual Congress 2027', status: 'published', is_online: false, qr_on_confirmation: true, start_date: '2027-05-01T09:00:00Z', end_date: '2027-05-03T17:00:00Z' },
  ];
  tables.event = [
    { id: EVENT_STD, tenant_id: TENANT_ID, title: 'Workshop Day', status: 'published', is_online: false, is_complex: false, qr_on_confirmation: true, start_date: '2027-05-04T09:00:00Z', end_date: '2027-05-04T17:00:00Z' },
  ];
  tables.complex_event_booking = [
    { id: 'cb-alice', tenant_id: TENANT_ID, event_id: EVENT_COMPLEX, attendee_email: 'ALICE@example.org', status: 'confirmed', created_at: '2027-01-05T10:00:00Z' },
    // Alice booked for Bob (member_id = MEMBER_A, attendee_email = bob@example.org) -> must NOT leak to Alice
    { id: 'cb-bob', tenant_id: TENANT_ID, event_id: EVENT_COMPLEX, member_id: MEMBER_A, attendee_email: 'bob@example.org', status: 'confirmed', created_at: '2027-01-06T10:00:00Z' },
  ];
  tables.complex_event_booking_checkin = [
    { id: 'chk-alice', tenant_id: TENANT_ID, complex_event_id: EVENT_COMPLEX, booking_id: 'cb-alice', token: ALICE_TOKEN },
    { id: 'chk-bob', tenant_id: TENANT_ID, complex_event_id: EVENT_COMPLEX, booking_id: 'cb-bob', token: BOB_TOKEN },
  ];
  tables.booking = [
    { id: 'sb-clara', tenant_id: TENANT_ID, event_id: EVENT_STD, attendee_email: 'clara@example.org', status: 'confirmed', check_in_token: CLARA_STD_TOKEN, created_at: '2027-01-05T10:00:00Z' },
  ];

  const db = createFakeDb(tables);
  const [alice, , clara, outsider] = tables.member;

  // Alice gets her complex-event ticket QR
  const aliceDetail = await callAs(db, alice, 'GET', { query: { action: 'detail', groupId: GROUP_ID } });
  assert.equal(aliceDetail.statusCode, 200);
  assert.equal(aliceDetail.body.data.qrConnectV1, true);
  assert.deepEqual(aliceDetail.body.data.viewerTicketQr, {
    payload: ALICE_TOKEN,
    label: 'Annual Congress 2027',
  });
  assert.equal(aliceDetail.headers['cache-control'], 'private, no-store, must-revalidate');
  assert.equal(aliceDetail.headers.vary, 'Cookie, Authorization, Host');

  // Clara gets her standard-event ticket QR
  const claraDetail = await callAs(db, clara, 'GET', { query: { action: 'detail', groupId: GROUP_ID } });
  assert.equal(claraDetail.statusCode, 200);
  assert.equal(claraDetail.body.data.qrConnectV1, true);
  assert.deepEqual(claraDetail.body.data.viewerTicketQr, {
    payload: CLARA_STD_TOKEN,
    label: 'Workshop Day',
  });

  // Outsider (not joined) gets viewerTicketQr: null
  const outsiderDetail = await callAs(db, outsider, 'GET', { query: { action: 'detail', groupId: GROUP_ID } });
  assert.equal(outsiderDetail.statusCode, 200);
  assert.equal(outsiderDetail.body.data.qrConnectV1, true);
  assert.equal(outsiderDetail.body.data.viewerTicketQr, null);

  // Masquerading staff gets viewerTicketQr: null
  const masqDetail = await callAs(db, alice, 'GET', {
    query: { action: 'detail', groupId: GROUP_ID },
    sessionOverrides: { isMasquerading: true, masqueradeAdminSessionId: 'admin-1' },
  });
  assert.equal(masqDetail.statusCode, 200);
  assert.equal(masqDetail.body.data.viewerTicketQr, null);

  // Missing connections migration degrades qrConnectV1: false, viewerTicketQr: null
  const missingDb = createFakeDb(tables, { missingConnectionsTables: true });
  const degraded = await callAs(missingDb, alice, 'GET', { query: { action: 'detail', groupId: GROUP_ID } });
  assert.equal(degraded.statusCode, 200);
  assert.equal(degraded.body.data.connectionsV1, false);
  assert.equal(degraded.body.data.qrConnectV1, false);
  assert.equal(degraded.body.data.viewerTicketQr, null);
});

test('connect-by-qr activates immediately, promotes pending requests, is idempotent, and enforces tenant/group/self-scan/privacy rules', async () => {
  const OTHER_TENANT = '99999999-9999-4999-8999-999999999999';
  const EVENT_LINKED = '55555555-5555-4555-8555-555555555551';
  const EVENT_UNLINKED = '55555555-5555-4555-8555-555555555559';
  const ORG_ID = '66666666-6666-4666-8666-666666666661';

  const ALICE_TOKEN = 'a'.repeat(48);
  const BOB_TOKEN = 'b'.repeat(48);
  const CLARA_TOKEN = 'c'.repeat(48);
  const OUTSIDER_TOKEN = 'd'.repeat(48);
  const UNLINKED_TOKEN = 'e'.repeat(48);
  const OTHER_TENANT_TOKEN = 'f'.repeat(48);

  const tables = buildTables();
  tables.organization = [{ id: ORG_ID, tenant_id: TENANT_ID, name: 'Acme Health' }];
  tables.member[1].organization_id = ORG_ID; // Bob -> Acme Health
  tables.member[2].organization_id = ORG_ID; // Clara -> anonymized (show_in_directory: false)

  tables.member_group_linked_event = [
    { id: 'lnk-1', tenant_id: TENANT_ID, group_id: GROUP_ID, event_type: 'complex', event_id: EVENT_LINKED, show_agenda: true, include_sponsors: true, display_order: 1 },
  ];
  tables.complex_event = [
    { id: EVENT_LINKED, tenant_id: TENANT_ID, title: 'Annual Congress 2027', status: 'published', is_online: false, qr_on_confirmation: true },
    { id: EVENT_UNLINKED, tenant_id: TENANT_ID, title: 'Other Event', status: 'published', is_online: false, qr_on_confirmation: true },
  ];
  tables.complex_event_booking = [
    { id: 'cb-alice', tenant_id: TENANT_ID, event_id: EVENT_LINKED, attendee_email: 'alice@example.org', status: 'confirmed' },
    { id: 'cb-bob', tenant_id: TENANT_ID, event_id: EVENT_LINKED, attendee_email: 'bob@example.org', status: 'confirmed' },
    { id: 'cb-clara', tenant_id: TENANT_ID, event_id: EVENT_LINKED, attendee_email: 'clara@example.org', status: 'confirmed' },
    { id: 'cb-outsider', tenant_id: TENANT_ID, event_id: EVENT_LINKED, attendee_email: 'dave@example.org', status: 'confirmed' },
    { id: 'cb-unlinked', tenant_id: TENANT_ID, event_id: EVENT_UNLINKED, attendee_email: 'bob@example.org', status: 'confirmed' },
    { id: 'cb-other-tenant', tenant_id: OTHER_TENANT, event_id: EVENT_LINKED, attendee_email: 'bob@example.org', status: 'confirmed' },
  ];
  tables.complex_event_booking_checkin = [
    { id: 'chk-alice', tenant_id: TENANT_ID, complex_event_id: EVENT_LINKED, booking_id: 'cb-alice', token: ALICE_TOKEN },
    { id: 'chk-bob', tenant_id: TENANT_ID, complex_event_id: EVENT_LINKED, booking_id: 'cb-bob', token: BOB_TOKEN },
    { id: 'chk-clara', tenant_id: TENANT_ID, complex_event_id: EVENT_LINKED, booking_id: 'cb-clara', token: CLARA_TOKEN },
    { id: 'chk-outsider', tenant_id: TENANT_ID, complex_event_id: EVENT_LINKED, booking_id: 'cb-outsider', token: OUTSIDER_TOKEN },
    { id: 'chk-unlinked', tenant_id: TENANT_ID, complex_event_id: EVENT_UNLINKED, booking_id: 'cb-unlinked', token: UNLINKED_TOKEN },
    { id: 'chk-other-tenant', tenant_id: OTHER_TENANT, complex_event_id: EVENT_LINKED, booking_id: 'cb-other-tenant', token: OTHER_TENANT_TOKEN },
  ];

  const db = createFakeDb(tables);
  const [alice, bob, clara, outsider] = tables.member;

  // 1. Self-scan rejected (400)
  const selfScan = await callAs(db, alice, 'POST', {
    body: { action: 'connect-by-qr', groupId: GROUP_ID, qrPayload: ALICE_TOKEN },
  });
  assert.equal(selfScan.statusCode, 400);
  assert.match(selfScan.body.error, /own QR code/i);

  // 2. Empty payload rejected (400)
  const emptyPayload = await callAs(db, alice, 'POST', {
    body: { action: 'connect-by-qr', groupId: GROUP_ID, qrPayload: '   ' },
  });
  assert.equal(emptyPayload.statusCode, 400);

  // 3. Non-member of group cannot scan (403)
  const outsiderScan = await callAs(db, outsider, 'POST', {
    body: { action: 'connect-by-qr', groupId: GROUP_ID, qrPayload: BOB_TOKEN },
  });
  assert.equal(outsiderScan.statusCode, 403);

  // 4. Masquerading staff cannot scan (403)
  const masqScan = await callAs(db, alice, 'POST', {
    body: { action: 'connect-by-qr', groupId: GROUP_ID, qrPayload: BOB_TOKEN },
    sessionOverrides: { isMasquerading: true, masqueradeAdminSessionId: 'admin-1' },
  });
  assert.equal(masqScan.statusCode, 403);

  // 5. Outsider's valid event ticket QR rejected because Dave is not a member of groupId (404)
  const targetNotInGroup = await callAs(db, alice, 'POST', {
    body: { action: 'connect-by-qr', groupId: GROUP_ID, qrPayload: OUTSIDER_TOKEN },
  });
  assert.equal(targetNotInGroup.statusCode, 404);
  assert.match(targetNotInGroup.body.error, /does not match a member of this group/i);

  // 6. Unlinked event QR rejected (404)
  const unlinkedScan = await callAs(db, alice, 'POST', {
    body: { action: 'connect-by-qr', groupId: GROUP_ID, qrPayload: UNLINKED_TOKEN },
  });
  assert.equal(unlinkedScan.statusCode, 404);

  // 7. Cross-tenant QR rejected (404)
  const crossTenantScan = await callAs(db, alice, 'POST', {
    body: { action: 'connect-by-qr', groupId: GROUP_ID, qrPayload: OTHER_TENANT_TOKEN },
  });
  assert.equal(crossTenantScan.statusCode, 404);

  // 8. Alice scans Bob's full badge check-in URL -> immediately connected!
  const firstConnect = await callAs(db, alice, 'POST', {
    body: {
      action: 'connect-by-qr',
      groupId: GROUP_ID,
      qrPayload: `https://bnms.iconn.app/EventCheckIn?token=${BOB_TOKEN}`,
    },
  });
  assert.equal(firstConnect.statusCode, 200);
  assert.equal(firstConnect.headers['cache-control'], 'private, no-store, must-revalidate');
  assert.equal(firstConnect.headers.vary, 'Cookie, Authorization, Host');
  assert.equal(firstConnect.body.data.memberGroupsV1, true);
  assert.equal(firstConnect.body.data.connectionsV1, true);
  assert.equal(firstConnect.body.data.qrConnectV1, true);
  assert.equal(firstConnect.body.data.groupId, GROUP_ID);
  assert.equal(firstConnect.body.data.connectionStatus, 'connected');
  assert.equal(firstConnect.body.data.alreadyConnected, false);
  assert.deepEqual(firstConnect.body.data.otherMember, {
    memberId: MEMBER_B,
    fullName: 'Bob Brown',
    jobTitle: 'Researcher',
    organisation: 'Acme Health',
    avatarUrl: null,
  });

  // 9. Re-scanning Bob (or Bob scanning Alice) returns idempotently with alreadyConnected: true
  const repeatConnect = await callAs(db, bob, 'POST', {
    body: { action: 'connect-by-qr', groupId: GROUP_ID, qrPayload: ALICE_TOKEN },
  });
  assert.equal(repeatConnect.statusCode, 200);
  assert.equal(repeatConnect.body.data.connectionId, firstConnect.body.data.connectionId);
  assert.equal(repeatConnect.body.data.connectionStatus, 'connected');
  assert.equal(repeatConnect.body.data.alreadyConnected, true);
  assert.equal(repeatConnect.body.data.otherMember.memberId, MEMBER_A);
  assert.equal(repeatConnect.body.data.otherMember.fullName, 'Alice Adams');
  assert.equal(repeatConnect.body.data.otherMember.avatarUrl, 'https://cdn.example/a.jpg');

  // 10. Pending connection (Alice -> Clara) is immediately promoted when Alice scans Clara's QR,
  //     and Clara's directory privacy (show_in_directory: false) is respected!
  const pendingReq = await callAs(db, alice, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_ANON },
  });
  assert.equal(pendingReq.statusCode, 200);
  assert.equal(pendingReq.body.data.connectionStatus, 'pending_outgoing');

  const promoted = await callAs(db, alice, 'POST', {
    body: { action: 'connect-by-qr', groupId: GROUP_ID, qrPayload: CLARA_TOKEN },
  });
  assert.equal(promoted.statusCode, 200);
  assert.equal(promoted.body.data.connectionId, pendingReq.body.data.connectionId);
  assert.equal(promoted.body.data.connectionStatus, 'connected');
  assert.equal(promoted.body.data.alreadyConnected, false);
  assert.deepEqual(promoted.body.data.otherMember, {
    memberId: MEMBER_ANON,
    fullName: 'C. Chen',
    jobTitle: null,
    organisation: null,
    avatarUrl: null,
  });

  // Verify Clara can immediately send a 1-to-1 message on the promoted connection
  const msgRes = await callAs(db, clara, 'POST', {
    body: {
      action: 'send-connection-message',
      groupId: GROUP_ID,
      connectionId: promoted.body.data.connectionId,
      content: 'Great meeting you in person!',
    },
  });
  assert.equal(msgRes.statusCode, 200);
});

test('connectionControlsV1: silent disconnect archives chat, preserves message history, and allows reconnecting later', async () => {
  const tables = buildTables();
  const db = createFakeDb(tables);
  const [alice, bob] = tables.member;

  const req = await callAs(db, alice, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_B },
  });
  const connId = req.body.data.connectionId;
  await callAs(db, bob, 'POST', {
    body: { action: 'respond-connection', groupId: GROUP_ID, connectionId: connId, decision: 'accept' },
  });
  await callAs(db, alice, 'POST', {
    body: { action: 'send-connection-message', groupId: GROUP_ID, connectionId: connId, content: 'Before disconnect' },
  });

  // Detail advertises connectionControlsV1 + default visibility/blockedCount
  const detail = await callAs(db, alice, 'GET', { query: { action: 'detail', groupId: GROUP_ID } });
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.body.data.connectionControlsV1, true);
  assert.equal(detail.body.data.sections.connections.isVisible, true);
  assert.equal(detail.body.data.sections.connections.blockedCount, 0);

  // Alice silently disconnects
  const disc = await callAs(db, alice, 'POST', {
    body: { action: 'disconnect-connection', groupId: GROUP_ID, connectionId: connId },
  });
  assert.equal(disc.statusCode, 200);
  assert.equal(disc.body.data.connectionControlsV1, true);
  assert.equal(disc.body.data.isArchived, true);

  // Both Alice and Bob still see the archived conversation in action=connections
  for (const viewer of [alice, bob]) {
    const list = await callAs(db, viewer, 'GET', { query: { action: 'connections', groupId: GROUP_ID } });
    assert.equal(list.statusCode, 200);
    assert.equal(list.body.data.connectionControlsV1, true);
    assert.equal(list.body.data.records.length, 1);
    assert.equal(list.body.data.records[0].isArchived, true);
    assert.equal(list.body.data.records[0].hasUnread, false);

    // Message history remains readable with archived action flags
    const msgs = await callAs(db, viewer, 'GET', {
      query: { action: 'connection-messages', groupId: GROUP_ID, connectionId: connId },
    });
    assert.equal(msgs.statusCode, 200);
    assert.equal(msgs.body.data.connectionControlsV1, true);
    assert.equal(msgs.body.data.connection.isArchived, true);
    assert.equal(msgs.body.data.connection.canMessage, false);
    assert.equal(msgs.body.data.connection.canDisconnect, false);
    assert.equal(msgs.body.data.connection.canBlock, false);
    assert.equal(msgs.body.data.records.length, 1);
    assert.equal(msgs.body.data.records[0].content, 'Before disconnect');

    // Sending new messages is rejected with neutral 403
    const send = await callAs(db, viewer, 'POST', {
      body: { action: 'send-connection-message', groupId: GROUP_ID, connectionId: connId, content: 'After disconnect' },
    });
    assert.equal(send.statusCode, 403);
    assert.match(send.body.error, /archived/i);
  }

  // Bob can send a fresh connection request later (reopens same row, preserves history)
  const reconnectReq = await callAs(db, bob, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_A },
  });
  assert.equal(reconnectReq.statusCode, 200);
  assert.equal(reconnectReq.body.data.connectionId, connId);
  assert.equal(reconnectReq.body.data.connectionStatus, 'pending_outgoing');
});

test('connectionControlsV1: silent block enforces discovery/request/QR/messaging bans without leaking block state, and unblock restores discovery without auto-reconnecting', async () => {
  const EVENT_LINKED = '55555555-5555-4555-8555-555555555551';
  const ALICE_TOKEN = 'a'.repeat(48);
  const tables = buildTables();
  tables.member_group_linked_event = [
    { id: 'lnk-1', tenant_id: TENANT_ID, group_id: GROUP_ID, event_type: 'complex', event_id: EVENT_LINKED, show_agenda: true, include_sponsors: true, display_order: 1 },
  ];
  tables.complex_event = [
    { id: EVENT_LINKED, tenant_id: TENANT_ID, title: 'Congress', status: 'published', is_online: false, qr_on_confirmation: true },
  ];
  tables.complex_event_booking = [
    { id: 'cb-alice', tenant_id: TENANT_ID, event_id: EVENT_LINKED, attendee_email: 'alice@example.org', status: 'confirmed' },
  ];
  tables.complex_event_booking_checkin = [
    { id: 'chk-alice', tenant_id: TENANT_ID, complex_event_id: EVENT_LINKED, booking_id: 'cb-alice', token: ALICE_TOKEN },
  ];

  const db = createFakeDb(tables);
  const [alice, bob] = tables.member;

  const req = await callAs(db, alice, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_B },
  });
  const connId = req.body.data.connectionId;
  await callAs(db, bob, 'POST', {
    body: { action: 'respond-connection', groupId: GROUP_ID, connectionId: connId, decision: 'accept' },
  });
  await callAs(db, bob, 'POST', {
    body: { action: 'send-connection-message', groupId: GROUP_ID, connectionId: connId, content: 'Hi Alice' },
  });

  // Alice silently blocks Bob
  const blockRes = await callAs(db, alice, 'POST', {
    body: { action: 'block-connection', groupId: GROUP_ID, connectionId: connId },
  });
  assert.equal(blockRes.statusCode, 200);
  assert.equal(blockRes.body.data.blockedMemberId, MEMBER_B);
  assert.equal(blockRes.body.data.isArchived, true);

  // Alice sees blockedCount = 1; Bob sees blockedCount = 0 and neutral isArchived = true
  const aliceDetail = await callAs(db, alice, 'GET', { query: { action: 'detail', groupId: GROUP_ID } });
  assert.equal(aliceDetail.body.data.sections.connections.blockedCount, 1);

  const bobConns = await callAs(db, bob, 'GET', { query: { action: 'connections', groupId: GROUP_ID } });
  assert.equal(bobConns.body.data.blockedCount, 0);
  assert.equal(bobConns.body.data.records[0].isArchived, true);
  assert.equal('isBlocked' in bobConns.body.data.records[0], false);

  // API enforcement: Bob cannot see Alice in action=members, cannot request-connection, cannot connect-by-qr, cannot message
  const bobMembers = await callAs(db, bob, 'GET', { query: { action: 'members', groupId: GROUP_ID } });
  assert.equal(bobMembers.body.data.records.some((m) => m.id === MEMBER_A), false);

  const bobReq = await callAs(db, bob, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_A },
  });
  assert.equal(bobReq.statusCode, 404);
  assert.doesNotMatch(bobReq.body.error, /block/i);

  const bobQr = await callAs(db, bob, 'POST', {
    body: { action: 'connect-by-qr', groupId: GROUP_ID, qrPayload: ALICE_TOKEN },
  });
  assert.equal(bobQr.statusCode, 404);
  assert.doesNotMatch(bobQr.body.error, /block/i);

  const bobSend = await callAs(db, bob, 'POST', {
    body: { action: 'send-connection-message', groupId: GROUP_ID, connectionId: connId, content: 'Still there?' },
  });
  assert.equal(bobSend.statusCode, 403);
  assert.doesNotMatch(bobSend.body.error, /block/i);

  // Alice lists blocked members (Bob does not see Alice)
  const blockedList = await callAs(db, alice, 'GET', { query: { action: 'blocked-members', groupId: GROUP_ID } });
  assert.equal(blockedList.statusCode, 200);
  assert.equal(blockedList.body.data.records.length, 1);
  assert.equal(blockedList.body.data.records[0].member.id, MEMBER_B);

  const bobBlockedList = await callAs(db, bob, 'GET', { query: { action: 'blocked-members', groupId: GROUP_ID } });
  assert.equal(bobBlockedList.body.data.records.length, 0);

  // Alice unblocks Bob -> chat stays archived (not auto-reactivated), but Bob can now see Alice and request a fresh connection
  const unblockRes = await callAs(db, alice, 'POST', {
    body: { action: 'unblock-member', groupId: GROUP_ID, targetMemberId: MEMBER_B },
  });
  assert.equal(unblockRes.statusCode, 200);
  assert.equal(unblockRes.body.data.unblocked, true);

  const afterUnblockConns = await callAs(db, alice, 'GET', { query: { action: 'connections', groupId: GROUP_ID } });
  assert.equal(afterUnblockConns.body.data.blockedCount, 0);
  assert.equal(afterUnblockConns.body.data.records[0].isArchived, true);

  const bobMembersAfter = await callAs(db, bob, 'GET', { query: { action: 'members', groupId: GROUP_ID } });
  assert.equal(bobMembersAfter.body.data.records.some((m) => m.id === MEMBER_A), true);
});

test('connectionControlsV1: visibility toggle preserves connections as archived while hidden and restores them automatically when visible again', async () => {
  const tables = buildTables();
  const db = createFakeDb(tables);
  const [alice, bob, clara] = tables.member;

  const req = await callAs(db, alice, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_B },
  });
  const connId = req.body.data.connectionId;
  await callAs(db, bob, 'POST', {
    body: { action: 'respond-connection', groupId: GROUP_ID, connectionId: connId, decision: 'accept' },
  });

  // Alice hides herself in this group
  const hideRes = await callAs(db, alice, 'POST', {
    body: { action: 'set-connection-visibility', groupId: GROUP_ID, isVisible: false },
  });
  assert.equal(hideRes.statusCode, 200);
  assert.equal(hideRes.body.data.isVisible, false);

  // Underlying DB row remains accepted (preserved, not disconnected)
  assert.equal(tables.member_group_connection[0].status, 'accepted');

  // Both Alice and Bob see isArchived = true and cannot message while Alice is hidden
  const bobConnsHidden = await callAs(db, bob, 'GET', { query: { action: 'connections', groupId: GROUP_ID } });
  assert.equal(bobConnsHidden.body.data.records[0].isArchived, true);

  const bobSendHidden = await callAs(db, bob, 'POST', {
    body: { action: 'send-connection-message', groupId: GROUP_ID, connectionId: connId, content: 'Ping' },
  });
  assert.equal(bobSendHidden.statusCode, 403);

  // Clara cannot discover or request Alice while Alice is hidden
  const claraMembers = await callAs(db, clara, 'GET', { query: { action: 'members', groupId: GROUP_ID } });
  assert.equal(claraMembers.body.data.records.some((m) => m.id === MEMBER_A), false);

  const claraReq = await callAs(db, clara, 'POST', {
    body: { action: 'request-connection', groupId: GROUP_ID, targetMemberId: MEMBER_A },
  });
  assert.equal(claraReq.statusCode, 404);

  // Alice becomes visible again -> connection and messaging automatically become active!
  const showRes = await callAs(db, alice, 'POST', {
    body: { action: 'set-connection-visibility', groupId: GROUP_ID, isVisible: true },
  });
  assert.equal(showRes.statusCode, 200);
  assert.equal(showRes.body.data.isVisible, true);

  const bobConnsRestored = await callAs(db, bob, 'GET', { query: { action: 'connections', groupId: GROUP_ID } });
  assert.equal(bobConnsRestored.body.data.records[0].isArchived, false);

  const bobSendRestored = await callAs(db, bob, 'POST', {
    body: { action: 'send-connection-message', groupId: GROUP_ID, connectionId: connId, content: 'Welcome back!' },
  });
  assert.equal(bobSendRestored.statusCode, 200);

  // Missing controls tables degrade gracefully to connectionControlsV1: false
  const degradedDb = createFakeDb(tables, { missingControlsTables: true });
  const degradedDetail = await callAs(degradedDb, alice, 'GET', { query: { action: 'detail', groupId: GROUP_ID } });
  assert.equal(degradedDetail.statusCode, 200);
  assert.equal(degradedDetail.body.data.connectionsV1, true);
  assert.equal(degradedDetail.body.data.connectionControlsV1, false);
});
