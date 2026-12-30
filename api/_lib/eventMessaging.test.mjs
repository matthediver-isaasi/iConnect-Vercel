import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createHmac } from 'node:crypto';
import { conferenceFixture, simpleId, complexId } from '../../tests/fixtures/conference.mjs';
import {
  decodeMessagingCursor, encodeMessagingCursor, messageSequence,
} from './eventMessagingStore.js';

const T = '70000000-0000-4000-8000-000000000001';
const MEMBER = '70000000-0000-4000-8000-000000000002';
const STAFF = '70000000-0000-4000-8000-000000000003';
const THREAD = '70000000-0000-4000-8000-000000000004';
const INTENT = '70000000-0000-4000-8000-000000000005';
const out = await build({
  entryPoints: [new URL('../event-messaging/index.js', import.meta.url).pathname],
  bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: 'messaging-isolation', setup(p) {
    p.onResolve({ filter: /\/(database|session|tenantContext|mobileAccess|emailService)\.js$/ },
      a => ({ path: a.path.match(/([^/]+)\.js$/)[1], namespace: 'isolated' }));
    p.onLoad({ filter: /.*/, namespace: 'isolated' }, a => ({ loader: 'js', contents: {
      database: 'export const supabase=null;',
      session: 'const fail=()=>{throw new Error("Uninjected identity read")};export const getSession=fail,getSessionMember=fail,getSessionTenantUser=fail;',
      tenantContext: 'export const getTenantContext=()=>{throw new Error("Uninjected context")};export const hasAdminAccess=async()=>false,hasFeatureAccess=async()=>false;',
      mobileAccess: 'export const loadMobileAccess=()=>{throw new Error("Uninjected desk check")};export const MOBILE_MEMBER_GROUPS_FEATURE="mobile.member-groups",MOBILE_MEMBER_GROUPS_DENIED="MOBILE_MEMBER_GROUPS_ACCESS_FORBIDDEN",MOBILE_DESTINATION_DISABLED="MOBILE_DESTINATION_DISABLED";',
      emailService: 'export const sendEmail=async()=>({success:false});',
    }[a.path] }));
  } }],
});
const { default: handler } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
function fixture(staff = false) {
  const f = conferenceFixture();
  for (const rows of Object.values(f.tables)) for (const row of rows) {
    if (row.tenant_id === 'programme-tenant') row.tenant_id = T;
  }
  f.member.tenant_id = T; f.member.id = MEMBER;
  f.session.data.tenantId = T;
  f.context = { isAuthenticated: true, tenantId: T, memberId: MEMBER, roleId: 'delegate-role', memberExcludedFeatures: [] };
  if (staff) {
    f.member = null;
    f.user = { id: STAFF, _sessionTenantId: T, first_name: 'Sam', last_name: 'Responder' };
    f.context = { isAuthenticated: true, tenantId: T, tenantUserId: STAFF, memberId: null };
  }
  f.ready = true; f.live = true; f.rpcCalls = []; f.logs = [];
  f.db.rpc = async (name, args) => {
    f.rpcCalls.push({ name, args });
    if (name === 'event_messaging_ready') return f.readyError
      ? { data: null, error: f.readyError }
      : !f.ready ? { data: null, error: { code: 'PGRST202' } }
      : { data: { eventMessagingV1: true, realtimeV1: f.live, endChatV1: f.endChat === true }, error: null };
    if (f.rpcError) return { data: null, error: f.rpcError };
    if (name === 'event_messaging_saved_answers') {
      if (f.answerError) return { data: null, error: f.answerError };
      const answer = { id: args.p_id || INTENT, text: args.p_text || 'At reception.',
        createdBy: { name: args.p_name }, createdAt: '2026-12-06T12:00:00Z' };
      return { data: args.p_action === 'list' ? { answers: [answer] } : { answer, replayed: false }, error: null };
    }
    if (name === 'event_messaging_send') return { data: {
      threadId: THREAD, replayed: false, message: {
        id: INTENT, threadId: THREAD, sequence: 1, text: args.p_text,
        clientMessageId: args.p_client_message_id,
        sender: { id: args.p_actor, role: args.p_sender_role, name: args.p_sender_name }, createdAt: '2026-12-05T12:00:00Z',
      },
    }, error: null };
    if (name === 'event_messaging_mark_read') return { data: { readThrough: args.p_through }, error: null };
    if (name === 'event_messaging_end_chat') return { data: {
      ended: true, replayed: false, thread: { id: args.p_thread, eventId: args.p_event, eventType: args.p_event_type,
        member: { id: MEMBER, name: 'Ada' }, lastSequence: args.p_through, needsReply: false,
        resolution: { throughSequence: args.p_through, endedAt: '2026-12-06T12:00:00Z',
          endedBy: { id: args.p_actor, name: args.p_name } } },
    }, error: null };
    return { data: f.fetchResult || ({
      summary: { unansweredCount: 2, unreadCount: 1 },
      threads: { threads: [], nextCursor: null, summary: { unansweredCount: 2, unreadCount: 1 } },
      'own-thread': { thread: null },
      messages: { thread: { id: THREAD }, messages: [], nextCursor: null, nextAfterSequence: null },
    })[args.p_action], error: null };
  };
  f.deps = {
    ...f.deps, readContext: async () => f.context,
    readDeskAccess: async () => ({ permissions: { mobileCheckInDesk: f.desk === true } }),
    env: { SUPABASE_URL: 'https://realtime.example.invalid', VITE_SUPABASE_ANON_KEY: 'synthetic-public-key', SUPABASE_JWT_SECRET: 'synthetic-test-secret' },
    now: () => Date.parse('2026-12-05T12:00:00Z'), log: (...args) => f.logs.push(args),
  };
  return f;
}
async function request(f, action, values = {}, method = 'GET') {
  const input = { action, view: f.user ? 'staff' : 'delegate', eventId: simpleId, eventType: 'simple', ...values };
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
    status(status) { this.statusCode = status; return this; }, json(body) { this.body = body; return this; } };
  await handler({ method, headers: { 'content-type': 'application/json' },
    query: method === 'GET' ? input : {}, body: method === 'POST' ? input : undefined }, res, f.deps);
  return res;
}

test('saved answers are staff-only, event scoped and use server creator identity', async () => {
  const delegate = fixture();
  for (const [action, method] of [['saved-answers', 'GET'], ['save-answer', 'POST']]) {
    assert.equal((await request(delegate, action, { text: 'Hello', clientAnswerId: INTENT }, method)).statusCode, 403);
  }
  assert.equal(delegate.rpcCalls.some(c => c.name === 'event_messaging_saved_answers'), false);
  const f = fixture(true);
  const list = await request(f, 'saved-answers');
  assert.equal(list.statusCode, 200);
  assert.equal(list.body.data.answers[0].createdBy.name, 'Sam Responder');
  const saved = await request(f, 'save-answer', {
    clientAnswerId: INTENT, text: '  At reception.  ', creator: 'Forged', senderName: 'Other staff',
  }, 'POST');
  assert.equal(saved.statusCode, 200);
  const args = f.rpcCalls.at(-1).args;
  assert.equal(args.p_text, 'At reception.');
  assert.equal(args.p_actor, `tenant_user:${STAFF}`);
  assert.equal(args.p_name, 'Sam Responder');
  assert.equal(args.p_tenant, T);
  assert.equal(args.p_event, simpleId);
  assert.equal(args.p_action, 'create');
  assert.equal(f.rpcCalls.some(c => c.name === 'event_messaging_send'), false, 'saving cannot send a message');
  const send = await request(f, 'send', { threadId: THREAD, text: saved.body.data.answer.text,
    clientMessageId: INTENT, senderName: 'Answer Author' }, 'POST');
  assert.equal(send.body.data.message.sender.name, 'Sam Responder', 'sending uses actual responding staff');
  const complex = await request(f, 'saved-answers', { eventType: 'complex', eventId: complexId });
  assert.equal(complex.statusCode, 200);
  assert.equal(f.rpcCalls.at(-1).args.p_event_type, 'complex');
  assert.equal((await request(f, 'saved-answers', { eventId: '70000000-0000-4000-8000-000000000099' })).statusCode, 404);
  assert.equal((await request(f, 'save-answer', { text: 'x', clientAnswerId: INTENT }, 'GET')).statusCode, 400);
  assert.equal((await request(f, 'saved-answers', {}, 'POST')).statusCode, 400);
});

test('End chat is staff-only, event-scoped, migration-gated and server-attributed without sending', async () => {
  const f = fixture(true);
  assert.equal((await request(f, 'capabilities')).body.data.endChatV1, false);
  const disabled = await request(f, 'end-chat', { threadId: THREAD, throughSequence: 2 }, 'POST');
  assert.equal(disabled.statusCode, 503);
  assert.equal(disabled.body.code, 'EVENT_MESSAGING_END_CHAT_NOT_READY');
  assert.equal(f.rpcCalls.some(c => c.name === 'event_messaging_end_chat'), false);
  assert.equal((await request(f, 'summary')).statusCode, 200);
  f.endChat = true;
  assert.equal((await request(f, 'capabilities')).body.data.endChatV1, true);
  const ended = await request(f, 'end-chat', { threadId: THREAD, throughSequence: 2,
    actor: 'forged', staffName: 'Another responder', name: 'Forged', senderName: 'Forged' }, 'POST');
  assert.equal(ended.statusCode, 200);
  assert.equal(ended.body.data.ended, true);
  assert.equal(ended.body.data.thread.needsReply, false);
  assert.deepEqual(ended.body.data.thread.resolution.endedBy, { id: `tenant_user:${STAFF}`, name: 'Sam Responder' });
  assert.deepEqual(f.rpcCalls.find(c => c.name === 'event_messaging_end_chat').args, {
    p_tenant: T, p_event_type: 'simple', p_event: simpleId, p_thread: THREAD,
    p_actor: `tenant_user:${STAFF}`, p_name: 'Sam Responder', p_through: 2,
  });
  assert.equal(f.rpcCalls.some(c => ['event_messaging_send', 'event_messaging_mark_read'].includes(c.name)), false);
  assert.equal((await request(f, 'end-chat', { threadId: THREAD, throughSequence: 2,
    eventType: 'complex', eventId: complexId }, 'POST')).statusCode, 200);
  assert.equal((await request(f, 'end-chat', { threadId: THREAD, throughSequence: 2, eventId: INTENT }, 'POST')).statusCode, 404);
  const delegate = fixture(); delegate.endChat = true;
  assert.equal((await request(delegate, 'end-chat', { threadId: THREAD, throughSequence: 2 }, 'POST')).statusCode, 403);
  assert.equal((await request(delegate, 'end-chat', { view: 'staff', threadId: THREAD, throughSequence: 2 }, 'POST')).statusCode, 403);
  assert.equal(delegate.rpcCalls.some(c => c.name === 'event_messaging_end_chat'), false);
});

test('End chat validates observed sequence, handles stale conflicts and preserves existing chat on failure', async () => {
  const f = fixture(true); f.endChat = true;
  for (const values of [
    { throughSequence: 1 }, { threadId: 'bad', throughSequence: 1 }, { threadId: THREAD },
    ...[0,-1,1.5,'bad',2147483648,{},null].map(throughSequence => ({ threadId: THREAD, throughSequence })),
  ]) assert.equal((await request(f, 'end-chat', values, 'POST')).statusCode, 400);
  assert.equal((await request(f, 'end-chat', { threadId: THREAD, throughSequence: 1 }, 'GET')).statusCode, 400);
  assert.equal(f.rpcCalls.some(c => c.name === 'event_messaging_end_chat'), false);
  for (const [code,status] of [['PT409',409],['P0002',404],['42501',403],['22023',400],['ECONNRESET',503],['PGRST202',503]]) {
    f.rpcError = { code, message: 'private-provider-detail' };
    const response = await request(f, 'end-chat', { threadId: THREAD, throughSequence: 1 }, 'POST');
    assert.equal(response.statusCode, status, code);
    assert.doesNotMatch(JSON.stringify(response.body), /private-provider-detail/);
    if (code === 'PT409') assert.equal(response.body.code, 'EVENT_MESSAGING_CHAT_CHANGED');
  }
  f.rpcError = null;
  assert.equal((await request(f, 'summary')).statusCode, 200);
  assert.equal((await request(f, 'send', { threadId: THREAD, text: 'Still available', clientMessageId: INTENT }, 'POST')).statusCode, 200);
  f.context = { isAuthenticated: false };
  assert.equal((await request(f, 'end-chat', { threadId: THREAD, throughSequence: 1 }, 'POST')).statusCode, 403);
  f.session = null;
  assert.equal((await request(f, 'end-chat', { threadId: THREAD, throughSequence: 1 }, 'POST')).statusCode, 401);
});

test('saved answer validation and schema/provider failures do not disable ordinary chat', async () => {
  const f = fixture(true);
  for (const values of [
    { text: '', clientAnswerId: INTENT }, { text: ' \n ', clientAnswerId: INTENT },
    { text: 'x'.repeat(4001), clientAnswerId: INTENT }, { text: 'Fine', clientAnswerId: 'bad' },
    { text: {}, clientAnswerId: INTENT },
  ]) assert.equal((await request(f, 'save-answer', values, 'POST')).statusCode, 400);
  for (const [code, status] of [['PGRST202',503], ['42883',503], ['ECONNRESET',503], ['PT409',409],
    ['PT429',429], ['P0002',404], ['42501',403], ['22023',400]]) {
    f.answerError = { code, message: 'private-provider-detail' };
    const response = await request(f, 'saved-answers');
    assert.equal(response.statusCode, status);
    assert.doesNotMatch(JSON.stringify(response.body), /private-provider-detail/);
    if (['PGRST202','42883'].includes(code)) assert.equal(response.body.code, 'EVENT_MESSAGING_ANSWERS_NOT_READY');
  }
  assert.equal((await request(f, 'summary')).statusCode, 200);
  assert.equal((await request(f, 'capabilities')).body.data.eventMessagingV1, true);
});

test('authenticated message APIs add current avatars without accepting client photo/author assertions', async () => {
  const f = fixture();
  f.tables.member = [{ id: MEMBER, tenant_id: T, profile_photo_url: '/photos/delegate.png' }];
  const body = { text: 'Help please', clientMessageId: INTENT, avatarUrl: 'https://forged.invalid/photo.png' };
  const sent = await request(f, 'send', body, 'POST');
  assert.equal(sent.statusCode, 200);
  assert.equal(sent.body.data.messageAvatarsV1, true);
  assert.equal(sent.body.data.message.sender.avatarUrl, '/photos/delegate.png');
  assert.equal(f.rpcCalls.find(c => c.name === 'event_messaging_send').args.p_avatar_url, undefined);
  f.fetchResult = { thread: { id: THREAD, member: { id: MEMBER, name: 'Ada' } }, messages: [sent.body.data.message] };
  f.tables.member[0].profile_photo_url = '/photos/current.png';
  const history = await request(f, 'messages', { threadId: THREAD });
  assert.equal(history.body.data.messages[0].sender.avatarUrl, '/photos/current.png', 'history uses fresh profile, not stored/client URL');
  assert.equal(history.body.data.thread.member.avatarUrl, '/photos/current.png');
  const staff = fixture(true);
  staff.tables.tenant_membership = [{ id: 'active-link', tenant_id: T, identity_id: STAFF, status: 'active' }];
  staff.tables.tenant_identity = [{ id: STAFF, avatar_url: '/photos/staff.png' }];
  const reply = await request(staff, 'send', { ...body, threadId: THREAD }, 'POST');
  assert.equal(reply.body.data.message.sender.avatarUrl, '/photos/staff.png');
  staff.fail = 'tenant_identity';
  const fallback = await request(staff, 'send', { ...body, threadId: THREAD }, 'POST');
  assert.equal(fallback.statusCode, 200, 'optional profile failure cannot turn an accepted send into an error');
  assert.equal(fallback.body.data.messageAvatarsV1, false);
  assert.equal(fallback.body.data.message.sender.avatarUrl, null);
});

test('capabilities require authentication and a verified matching tenant; schema absence is not an empty inbox', async () => {
  const f = fixture();
  assert.deepEqual((await request(f, 'capabilities')).body.data, { eventMessagingV1: true, canStaff: false, canDelegate: true, endChatV1: false, reportingV1: true });
  f.ready = false;
  assert.equal((await request(f, 'capabilities')).body.data.eventMessagingV1, false);
  assert.equal((await request(f, 'own-thread')).statusCode, 503);
  f.ready = true; f.readyError = { code: 'ECONNRESET', message: 'PRIVATE-TRANSPORT-DETAIL' };
  const failed = await request(f, 'capabilities');
  assert.equal(failed.statusCode, 503);
  assert.equal(failed.body.data, undefined);
  assert.doesNotMatch(JSON.stringify([failed.body, f.logs]), /PRIVATE-TRANSPORT/);
  f.readyError = null; f.session = null;
  assert.equal((await request(f, 'capabilities')).statusCode, 401);
  f.session = { data: { tenantId: T } }; f.context.tenantMismatch = true;
  assert.equal((await request(f, 'capabilities')).statusCode, 403);
});

test('delegate sends use real attendee ownership and server identity, never purchaser/client assertions', async () => {
  const f = fixture();
  const sent = await request(f, 'send', {
    text: '  Please help me find the hall.  ', clientMessageId: INTENT,
    memberId: STAFF, tenantId: STAFF, senderName: 'SPOOFED STAFF', senderRole: 'staff',
  }, 'POST');
  assert.equal(sent.statusCode, 200);
  const rpc = f.rpcCalls.find(r => r.name === 'event_messaging_send');
  assert.equal(rpc.args.p_member, MEMBER);
  assert.equal(rpc.args.p_actor, `member:${MEMBER}`);
  assert.equal(rpc.args.p_tenant, T);
  assert.equal(rpc.args.p_sender_role, 'delegate');
  assert.equal(rpc.args.p_sender_name, 'Ada Delegate');
  assert.equal(rpc.args.p_text, 'Please help me find the hall.');
  assert.deepEqual(f.prepared, []);
  assert.match(sent.headers['Cache-Control'], /private.*no-store/);
  assert.match(sent.headers.Vary, /Authorization/);
  assert.doesNotMatch(JSON.stringify(sent.body), /SPOOFED/);

  f.tables.booking[0].member_id = MEMBER;
  f.tables.booking[0].attendee_email = 'someone-else@example.invalid';
  assert.equal((await request(f, 'send', { text: 'Help', clientMessageId: INTENT }, 'POST')).statusCode, 403);
});

test('delegate eligibility rechecks cancellation, My Tickets exclusions, member validity and event tenancy', async () => {
  for (const change of [
    f => { f.tables.booking[0].status = 'cancelled'; },
    f => { f.tables.role[0].excluded_features = ['events.my-tickets']; },
    f => { f.member = null; },
    f => { f.tables.event[0].tenant_id = STAFF; },
  ]) {
    const f = fixture(); change(f);
    assert.ok([403, 404].includes((await request(f, 'own-thread')).statusCode));
    assert.equal(f.rpcCalls.some(r => r.name === 'event_messaging_fetch'), false);
  }
  const f = fixture(); f.fail = 'booking';
  assert.equal((await request(f, 'own-thread')).statusCode, 503, 'read failure must not imply no registration');
});

test('ordinary delegates cannot read staff lists, counts or impersonate staff', async () => {
  for (const action of ['events', 'summary', 'threads', 'send', 'realtime-token']) {
    const f = fixture();
    const response = await request(f, action, {
      view: 'staff', text: 'Forged reply', clientMessageId: INTENT, threadId: THREAD,
    }, action === 'send' ? 'POST' : 'GET');
    assert.equal(response.statusCode, 403);
    assert.equal(f.rpcCalls.some(r => r.name !== 'event_messaging_ready'), false);
  }
  assert.equal((await request(fixture(), 'summary')).statusCode, 403);
});

test('all verified tenant team users can reply with a server-attributed name; fresh revocation denies', async () => {
  const f = fixture(true);
  assert.equal((await request(f, 'capabilities')).body.data.canStaff, true);
  const reply = await request(f, 'send', { threadId: THREAD, text: 'Use the west entrance', clientMessageId: INTENT, senderName: 'Another responder' }, 'POST');
  assert.equal(reply.statusCode, 200);
  assert.deepEqual(reply.body.data.message.sender, { id: `tenant_user:${STAFF}`, role: 'staff', name: 'Sam Responder', avatarUrl: null });
  assert.equal(f.rpcCalls.at(-1).args.p_member, null);
  f.user = null;
  assert.equal((await request(f, 'summary', { view: 'staff' })).statusCode, 403);
  const memberDesk = fixture(); memberDesk.desk = true;
  assert.equal((await request(memberDesk, 'summary', { view: 'staff' })).statusCode, 200);
  memberDesk.member = null;
  assert.equal((await request(memberDesk, 'summary', { view: 'staff' })).statusCode, 403);
});

function dualAccessFixture() {
  const f = fixture();
  f.tables.member = [{ ...f.member, identity_id: STAFF, login_enabled: true }];
  f.tables.tenant_membership = [{
    id: INTENT, identity_id: STAFF, tenant_id: T, member_id: MEMBER, status: 'active',
  }];
  f.member = null;
  f.user = { id: STAFF, _sessionIdentityId: STAFF, _sessionTenantId: T, first_name: 'Sam', last_name: 'Responder' };
  f.context = { isAuthenticated: true, tenantId: T, tenantUserId: STAFF, memberId: null };
  f.deps.readPortalGate = async () => ({ blocked: f.portalBlocked === true });
  f.deps.readOrganisationAccess = async () => ({ blocked: f.organisationBlocked === true });
  return f;
}

test('staff with an active explicit member link retain both identities without changing the session', async () => {
  const f = dualAccessFixture();
  const originalSession = structuredClone(f.session);
  assert.deepEqual((await request(f, 'capabilities')).body.data,
    { eventMessagingV1: true, canStaff: true, canDelegate: true, endChatV1: false, reportingV1: true });
  const sent = await request(f, 'send', {
    view: 'delegate', text: 'Where is my session?', clientMessageId: INTENT,
  }, 'POST');
  assert.equal(sent.statusCode, 200);
  const args = f.rpcCalls.find(r => r.name === 'event_messaging_send').args;
  assert.equal(args.p_member, MEMBER);
  assert.equal(args.p_actor, `member:${MEMBER}`);
  assert.equal(args.p_sender_role, 'delegate');
  assert.deepEqual(f.session, originalSession);
  assert.equal((await request(f, 'summary', { view: 'staff' })).statusCode, 200);
  f.tables.complex_event_booking.forEach(b => { b.status = 'cancelled'; });
  assert.equal((await request(f, 'own-thread', {
    view: 'delegate', eventType: 'complex', eventId: complexId,
  })).statusCode, 403);
});

test('linked delegate access is freshly fenced without revoking independent team access', async () => {
  for (const change of [
    f => { f.tables.tenant_membership[0].status = 'inactive'; },
    f => { f.tables.tenant_membership[0].identity_id = MEMBER; },
    f => { f.tables.tenant_membership[0].tenant_id = STAFF; },
    f => { f.tables.tenant_membership[0].member_id = null; },
    f => { f.tables.member[0].tenant_id = STAFF; },
    f => { f.tables.member[0].identity_id = MEMBER; },
    f => { f.tables.member[0].login_enabled = false; },
    f => { f.tables.member[0].membership_paused = true; },
    f => { f.tables.member[0].membership_cancelled = true; },
    f => { f.tables.member[0].lifecycle_state = 'archived'; },
    f => { f.tables.member[0].email = 'deleted_example@deleted.local'; },
    f => { f.tables.role[0].excluded_features.push('events.my-tickets'); },
    f => { f.portalBlocked = true; },
    f => { f.organisationBlocked = true; },
    f => { f.tables.tenant_membership.push({
      ...f.tables.tenant_membership[0], id: THREAD, member_id: THREAD,
    }); },
  ]) {
    const f = dualAccessFixture();
    assert.equal((await request(f, 'capabilities')).body.data.canDelegate, true);
    change(f);
    assert.deepEqual((await request(f, 'capabilities')).body.data,
      { eventMessagingV1: true, canStaff: true, canDelegate: false, endChatV1: false, reportingV1: true });
    assert.equal((await request(f, 'own-thread', { view: 'delegate' })).statusCode, 403);
  }
  const f = dualAccessFixture(); f.fail = 'tenant_membership';
  assert.equal((await request(f, 'capabilities')).statusCode, 503);
  const plainStaff = fixture(true);
  assert.equal((await request(plainStaff, 'capabilities')).body.data.canDelegate, false);
});

test('delegate thread reads always pass the current member fence; GET never creates or marks read', async () => {
  const f = fixture();
  assert.deepEqual((await request(f, 'own-thread')).body.data, { thread: null, messageAvatarsV1: true });
  await request(f, 'messages', { threadId: THREAD, memberId: STAFF, afterSequence: '0' });
  const reads = f.rpcCalls.filter(r => r.name === 'event_messaging_fetch');
  assert.ok(reads.every(r => r.args.p_member === MEMBER));
  assert.equal(reads.at(-1).args.p_after, 0);
  assert.ok(f.rpcCalls.every(r => !['event_messaging_send', 'event_messaging_mark_read'].includes(r.name)));
  await request(f, 'read', { threadId: THREAD, throughSequence: 5 }, 'POST');
  assert.equal(f.rpcCalls.at(-1).args.p_through, 5);
  assert.equal(f.rpcCalls.at(-1).args.p_member, MEMBER);
});

test('unanswered and unread counts are distinct and failed reads are not reported as zero', async () => {
  const f = fixture(true);
  assert.deepEqual((await request(f, 'summary')).body.data, { unansweredCount: 2, unreadCount: 1 });
  f.rpcError = { code: 'XX000', message: 'PRIVATE-QUERY-SQL' };
  const failed = await request(f, 'summary');
  assert.equal(failed.statusCode, 503);
  assert.equal(failed.body.data, undefined);
  assert.doesNotMatch(JSON.stringify([failed.body, f.logs]), /PRIVATE-QUERY/);
});

test('safe message validation, conflict/rate outcomes and unsupported mutations remain recoverable', async () => {
  for (const invalid of [
    { text: '' }, { text: ' '.repeat(2) }, { text: 'x'.repeat(4001) },
    { text: ['injected'] }, { clientMessageId: 'not-uuid' },
  ]) {
    assert.equal((await request(fixture(), 'send', { text: 'Help', clientMessageId: INTENT, ...invalid }, 'POST')).statusCode, 400);
  }
  for (const [code, status] of [['PT409', 409], ['PT429', 429], ['P0002', 404], ['22023', 400], ['42501', 403]]) {
    const f = fixture(); f.rpcError = { code, message: 'UNSAFE-PROVIDER-MESSAGE' };
    const response = await request(f, 'send', { text: 'Help', clientMessageId: INTENT }, 'POST');
    assert.equal(response.statusCode, status);
    assert.doesNotMatch(JSON.stringify(response.body), /UNSAFE/);
  }
  assert.equal((await request(fixture(), 'send', {}, 'DELETE')).statusCode, 405);
  assert.equal((await request(fixture(), 'send')).statusCode, 400);
  assert.equal((await request(fixture(), 'erase', {}, 'POST')).statusCode, 400);
});

test('realtime uses an isolated ids-only role, exact event/member scope and a five-minute signed token', async () => {
  for (const staff of [false, true]) {
    const f = fixture(staff);
    const response = await request(f, 'realtime-token');
    assert.equal(response.statusCode, 200);
    const data = response.body.data;
    const [head, body, signature] = data.accessToken.split('.');
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
    assert.equal(signature, createHmac('sha256', 'synthetic-test-secret').update(`${head}.${body}`).digest('base64url'));
    assert.equal(claims.role, 'event_messaging_live');
    assert.equal(claims.event_id, simpleId);
    assert.equal(claims.event_type, 'simple');
    assert.equal(claims.tenant_id, T);
    assert.equal(claims.scope, staff ? 'staff' : 'delegate');
    assert.equal(claims.member_id, staff ? undefined : MEMBER);
    assert.equal(claims.exp - claims.iat, 300);
    assert.equal(data.refreshAfterSeconds, 210);
    assert.equal(data.subscription.table, 'event_messaging_signal');
    assert.equal(data.subscription.filter, `event_id=eq.${simpleId}`);
    assert.doesNotMatch(JSON.stringify(data), /synthetic-test-secret|attendee_email|body_text/);
  }
  const f = fixture(); f.live = false;
  assert.equal((await request(f, 'realtime-token')).statusCode, 503);
  f.live = true; f.deps.env = {};
  assert.equal((await request(f, 'realtime-token')).statusCode, 503);
  f.deps.env = { SUPABASE_URL: 'https://realtime.example.invalid', VITE_SUPABASE_ANON_KEY: 'public', SUPABASE_JWT_SECRET: 'test' };
  f.tables.booking[0].status = 'cancelled';
  assert.equal((await request(f, 'realtime-token')).statusCode, 403);
});

test('event/type/thread cursors and sequence positions cannot be mixed or widened', async () => {
  const scope = { eventId: simpleId, eventType: 'simple' };
  const time = '2026-12-05T12:00:00.123456+00:00';
  const encoded = encodeMessagingCursor({ nextCursor: { id: THREAD, time } }, 'threads', scope);
  assert.deepEqual(decodeMessagingCursor(encoded.nextCursor, 'threads', scope), { id: THREAD, time });
  assert.throws(() => decodeMessagingCursor(encoded.nextCursor, 'threads', { ...scope, eventType: 'complex' }), { status: 400 });
  for (const value of ['not json', 'a'.repeat(800)]) assert.throws(() => decodeMessagingCursor(value, 'threads', scope), { status: 400 });
  for (const value of [-1, '1 OR 1=1', {}, true, 2147483648, 1.5]) assert.throws(() => messageSequence(value), { status: 400 });
  const f = fixture();
  assert.equal((await request(f, 'messages', { threadId: THREAD, afterSequence: '-1' })).statusCode, 400);
  const cursor = encodeMessagingCursor({ nextCursor: { sequence: 10 } }, 'messages', scope, THREAD).nextCursor;
  assert.equal((await request(f, 'messages', { threadId: THREAD, cursor, afterSequence: '1' })).statusCode, 400);
  const res = await request(f, 'messages', { threadId: THREAD, cursor });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(f.rpcCalls.at(-1).args.p_cursor, { sequence: 10 });
});

test('event picker reads complete pages and includes online/non-QR events for Help support', async () => {
  const f = fixture(true);
  f.tables.event[0].is_online = true; f.tables.event[0].qr_on_confirmation = false;
  const base = f.tables.event[0];
  f.tables.event.push(...Array.from({ length: 501 }, (_, i) => ({ ...base,
    id: `80000000-0000-4000-8000-${String(i).padStart(12, '0')}`, title: `Extra ${i}`,
  })));
  const res = await request(f, 'events');
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.data.some(e => e.id === simpleId));
  assert.ok(res.body.data.some(e => e.id === complexId && e.type === 'complex'));
  assert.equal(res.body.data.length, 503);
  assert.ok(f.calls.some(c => c.table === 'event' && c.page?.[0] === 500));
  assert.ok(res.body.data.every(e => !('tenant_id' in e) && !('is_complex' in e)));
});

test('a report emails only the other side’s message, read through the owned conversation', async () => {
  const sent = [];
  const f = fixture();
  f.deps.email = async (message) => { sent.push(message); return { success: true }; };
  f.deps.db.from = ((from) => (table) => (table === 'tenant'
    ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { name: 'Example Society' } }) }) }) }
    : from.call(f.deps.db, table)))(f.deps.db.from);
  f.fetchResult = { messages: [{ id: INTENT, sequence: 4, text: '<b>rude</b>', sender: { id: 'tenant_user:x', role: 'staff', name: 'Sam' }, createdAt: '2026-12-05T12:00:00Z' }] };
  const values = { threadId: THREAD, messageId: INTENT, sequence: 4, reason: 'harassment' };
  const res = await request(f, 'report', values, 'POST');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.reported, true);
  assert.equal(f.rpcCalls.at(-1).args.p_after, 3);
  assert.equal(sent[0].to, 'hello@isaasi.co.uk');
  assert.doesNotMatch(sent[0].html, /<b>rude/);
  assert.equal((await request(f, 'report', { ...values, messageId: THREAD }, 'POST')).statusCode, 404);
  assert.equal((await request(f, 'report', { ...values, reason: 'nope' }, 'POST')).statusCode, 400);
  f.fetchResult.messages[0].sender.role = 'delegate';
  assert.equal((await request(f, 'report', values, 'POST')).statusCode, 404);
  assert.equal(sent.length, 1);
});

test('an offensive message is refused before it is saved; an unavailable check lets it through', async () => {
  const f = fixture(true);
  const values = { threadId: THREAD, text: 'abuse', clientMessageId: INTENT };
  f.deps.moderation = async () => ({ results: [{ categories: { harassment: true } }] });
  const refused = await request(f, 'send', values, 'POST');
  assert.equal(refused.statusCode, 400);
  assert.equal(refused.body.code, 'EVENT_MESSAGING_CONTENT_BLOCKED');
  assert.equal(f.rpcCalls.some((c) => c.name === 'event_messaging_send'), false);
  f.deps.moderation = async () => ({ results: [{ categories: { violence: true } }] });
  assert.equal((await request(f, 'send', values, 'POST')).statusCode, 200);
  f.deps.moderation = async () => { throw new Error('down'); };
  assert.equal((await request(f, 'send', values, 'POST')).statusCode, 200);
});
