import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAnnouncementsHandler } from './eventAnnouncementsApi.js';
import { announcementIdentity, announcementError, pushConfiguration } from './eventAnnouncements.js';
import { createAnnouncementPushHandler, runAnnouncementPush, genericPush } from './eventAnnouncementPush.js';
import { __setRoleAccessOverlayForTests } from './roleVisibility.js';

__setRoleAccessOverlayForTests([]);

const T = '10000000-0000-4000-8000-000000000001', U = '20000000-0000-4000-8000-000000000001';
const E = '30000000-0000-4000-8000-000000000001', A = '40000000-0000-4000-8000-000000000001';
const APP = '50000000-0000-4000-8000-000000000001';
const identity = { scope: { tenantId: T, userId: U }, viewer: { tenantId: T, email: 'delegate@example.invalid' },
  canSend: true, memberId: U, sessionHash: 'synthetic-hash', session: { id: 'synthetic-session', data: { authMethod: 'bearer' } }, email: 'delegate@example.invalid' };
const env = { SESSION_SECRET: 'synthetic-test-signing-key', CRON_SECRET: 'synthetic-cron-key' };
const enabledEnv = { ...env, EVENT_ANNOUNCEMENTS_PUSH_ENABLED: 'true', EXPO_ACCESS_TOKEN: 'synthetic-provider-credential',
  EXPO_PROJECT_ID: APP, EVENT_ANNOUNCEMENTS_APP_ENVIRONMENT: 'development' };
function response() {
  return { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(s) { this.statusCode = s; return this; },
    json(b) { this.body = b; return this; } };
}
async function api(action, { method = 'GET', mobile = true, fields = {}, actor = identity, rpc, variables = env, time = 1000 } = {}) {
  const calls = [];
  const db = { rpc: async (_name, args) => {
    calls.push(args);
    return { data: await (rpc || ((a) => a === 'ready' ? { ready: true, pushWorkerReady: true } : {}))(args.p_action, args.p_data), error: null };
  } };
  const handler = createAnnouncementsHandler({ mobile, db, env: variables, identity: async () => actor, now: () => time });
  const res = response(), values = { action, ...fields };
  await handler({ method, headers: { 'content-type': 'application/json' }, ...(method === 'GET' ? { query: values } : { body: values }) }, res);
  return { ...res, calls };
}
test('capabilities are scoped and independently gate inbox and push readiness', async () => {
  const disabled = await api('capabilities');
  assert.equal(disabled.statusCode, 200); assert.equal(disabled.body.data.eventAnnouncementsV1, true);
  assert.deepEqual(disabled.body.data.foregroundInbox,
    { transport: 'polling', pollIntervalSeconds: 20, backgroundPolling: false });
  assert.equal(disabled.body.data.pushRegistrationV1, false); assert.deepEqual(disabled.body.data.scope, identity.scope);
  assert.equal((await api('capabilities', { variables: enabledEnv })).body.data.pushRegistrationV1, true);
  assert.equal((await api('capabilities', { variables: enabledEnv, rpc: () => ({ ready: true, pushWorkerReady: false }) })).body.data.pushRegistrationV1, false);
  assert.equal(pushConfiguration({ ...enabledEnv, EXPO_PROJECT_ID: 'invalid' }).configured, false);
  assert.equal(pushConfiguration({ ...enabledEnv, EVENT_ANNOUNCEMENTS_APP_ENVIRONMENT: 'staging' }).configured, false);
});
test('foreground transport is advertised only with installed inbox and Conference access', async () => {
  const missing = await api('capabilities', { rpc: () => ({ ready: false }) });
  assert.equal(missing.body.data.foregroundInbox, null);
  const forbidden = await api('capabilities', { actor: { ...identity, viewer: null } });
  assert.equal(forbidden.body.data.foregroundInbox, null);
  const staff = await api('capabilities', { mobile: false });
  assert.equal(staff.body.data.foregroundInbox, undefined);
});
test('every private error keeps no-store and auth/tenant Vary headers', async () => {
  for (const options of [{ action: 'bad' }, { action: 'read', fields: { announcementId: A } }, { action: 'capabilities', method: 'DELETE' }]) {
    const result = await api(options.action, options);
    assert.ok(result.statusCode >= 400);
    assert.match(result.headers['Cache-Control'], /private.*no-store/);
    assert.equal(result.headers.Vary, 'Cookie, Authorization, Host');
  }
  const unauth = createAnnouncementsHandler({ identity: async () => { throw announcementError(401, 'Authentication required'); } });
  const res = response(); await unauth({ method: 'GET', query: { action: 'capabilities' } }, res);
  assert.equal(res.statusCode, 401); assert.match(res.headers['Cache-Control'], /no-store/);
});
test('method separation and a fresh explicit permission protect broadcast actions', async () => {
  assert.equal((await api('publish', { method: 'POST' })).statusCode, 400);
  assert.equal((await api('preview', { mobile: false, method: 'POST', actor: { ...identity, canSend: false } })).statusCode, 403);
  assert.equal((await api('read', { method: 'POST', fields: { announcementId: A }, actor: { ...identity, viewer: null } })).statusCode, 403);
});
test('delegate pagination is signed, stable and bound to account, tenant and collection', async () => {
  const items = Array.from({ length: 21 }, (_, i) => ({ id: randomUUID(), publishedAt: '2026-12-06T10:00:00Z', isRead: false }));
  const rpc = a => a === 'ready' ? { ready: true } : { items, unreadCount: 21 };
  const first = await api('list', { rpc });
  assert.equal(first.body.data.items.length, 20); assert.equal(first.body.data.unreadCount, 21);
  const cursor = first.body.data.nextCursor;
  assert.ok(cursor.length < 2048);
  const second = await api('list', { rpc, fields: { cursor, limit: '5' } });
  assert.equal(second.statusCode, 200);
  assert.equal(second.calls.at(-1).p_data.beforeId, items[19].id);
  assert.equal((await api('list', { rpc, fields: { cursor: cursor + 'x' } })).statusCode, 400);
  assert.equal((await api('list', { rpc, fields: { cursor }, actor: { ...identity, scope: { ...identity.scope, userId: 'different-account' } } })).statusCode, 400);
  assert.equal((await api('list', { rpc, fields: { cursor }, time: 1000 + 86400001 })).statusCode, 400);
  for (const limit of ['0', '21', 'abc', '-1', '1.2']) assert.equal((await api('list', { fields: { limit } })).statusCode, 400);
});
test('read/detail IDs and failed list results never become a fabricated successful feed', async () => {
  assert.equal((await api('detail', { fields: { announcementId: 'not-an-id' } })).statusCode, 400);
  const broken = await api('list', { rpc: a => a === 'ready' ? { ready: true } : null });
  assert.equal(broken.statusCode, 503); assert.equal(broken.body.data, undefined);
  const read = await api('read', { method: 'POST', fields: { announcementId: A }, rpc: a => a === 'ready' ? { ready: true } : { announcementId: A, isRead: true } });
  assert.equal(read.body.data.isRead, true); assert.deepEqual(read.body.data.scope, identity.scope);
});
test('preview binds exact publication and current audience; committed retries survive expiry', async () => {
  const fields = { eventType: 'complex', eventId: E, title: '  Venue  ', body: '  Registration open. ', publicationId: randomUUID() };
  const rpc = a => a === 'ready' ? { ready: true } : a === 'preview'
    ? { eligibleDelegates: 12, optedInDevices: 0, fingerprint: 'audience-v1' } : a === 'replay' ? null : { announcementId: A, replayed: false };
  const preview = await api('preview', { method: 'POST', mobile: false, fields, rpc });
  assert.equal(preview.statusCode, 200); assert.equal(preview.body.data.eligibleDelegates, 12);
  const previewKey = preview.body.data.previewKey;
  const sent = await api('publish', { method: 'POST', mobile: false, fields: { ...fields, previewKey }, rpc });
  assert.equal(sent.statusCode, 200); assert.equal(sent.calls.at(-1).p_data.audienceFingerprint, 'audience-v1');
  assert.equal(sent.calls.at(-1).p_data.title, 'Venue');
  assert.equal((await api('publish', { method: 'POST', mobile: false, fields: { ...fields, title: 'Changed', previewKey }, rpc })).statusCode, 409);
  assert.equal((await api('publish', { method: 'POST', mobile: false, fields: { ...fields, previewKey }, rpc, time: 400000 })).statusCode, 409);
  const replayed = await api('publish', { method: 'POST', mobile: false, fields: { ...fields, previewKey }, time: 400000,
    rpc: a => a === 'ready' ? { ready: true } : { announcementId: A, replayed: true } });
  assert.equal(replayed.body.data.announcementId, A); assert.equal(replayed.body.data.replayed, true);
  assert.equal((await api('list', { fields: { cursor: previewKey } })).statusCode, 400, 'preview receipt is not a feed cursor');
});
test('device ownership derives from session; disabled push never registers a device', async () => {
  const fields = { installationId: randomUUID(), deviceRevision: 1, platform: 'ios',
    expoPushToken: 'ExpoPushToken[synthetic-only-device]', appEnvironment: 'development',
    tenantId: 'attacker-selected', userId: 'attacker-selected' };
  assert.equal((await api('register-device', { method: 'POST', fields })).statusCode, 503);
  const registered = await api('register-device', { method: 'POST', fields, variables: enabledEnv });
  assert.equal(registered.statusCode, 200); assert.equal(registered.calls.at(-1).p_user, U);
  assert.equal(registered.calls.at(-1).p_tenant, T); assert.equal(registered.calls.at(-1).p_data.userId, undefined);
  assert.equal(registered.calls.at(-1).p_data.applicationId, APP);
  assert.equal((await api('register-device', { method: 'POST', fields: { ...fields, appEnvironment: 'production' }, variables: enabledEnv })).statusCode, 400);
  assert.equal((await api('unregister-device', { method: 'POST', fields })).statusCode, 200, 'disable remains possible when push flag is off');
  assert.equal((await api('register-device', { method: 'POST', fields, variables: enabledEnv, actor: { ...identity, session: { data: {} } } })).statusCode, 403);
});

test('inbox-only previews preserve populated and true-zero audiences; malformed counts fail closed', async () => {
  for (const eventType of ['simple', 'complex']) {
    const fields = { eventType, eventId: E, title: 'Inbox notice', body: 'Main entrance.', publicationId: randomUUID() };
    for (const eligibleDelegates of [0, 12]) {
      const rpc = a => a === 'ready' ? { ready: true, pushWorkerReady: false } : a === 'preview'
        ? { eligibleDelegates, optedInDevices: 0, fingerprint: 'confirmed-identities' }
        : a === 'replay' ? null : { announcementId: A, counts: { eligibleDelegates, optedInDevices: 0, queued: 0 } };
      const preview = await api('preview', { mobile: false, method: 'POST', fields, rpc });
      assert.equal(preview.statusCode, 200);
      assert.equal(preview.body.data.eligibleDelegates, eligibleDelegates);
      assert.equal(preview.calls.at(-1).p_data.applicationId, '');
      const sent = await api('publish', { mobile: false, method: 'POST', fields: { ...fields, previewKey: preview.body.data.previewKey }, rpc });
      assert.equal(sent.statusCode, 200);
      assert.equal(sent.body.data.counts.queued, 0);
      const denied = await api('publish', { mobile: false, method: 'POST', fields: { ...fields, previewKey: preview.body.data.previewKey },
        actor: { ...identity, canSend: false }, rpc });
      assert.equal(denied.statusCode, 403);
      assert.equal(denied.calls.some(c => c.p_action === 'publish' || c.p_action === 'replay'), false);
    }
    for (const audience of [null, {}, { eligibleDelegates: -1, optedInDevices: 0, fingerprint: 'x' },
      { eligibleDelegates: '12', optedInDevices: 0, fingerprint: 'x' },
      { eligibleDelegates: 12, optedInDevices: -1, fingerprint: 'x' },
      { eligibleDelegates: 12, optedInDevices: 1, fingerprint: 'x' },
      { eligibleDelegates: 12, optedInDevices: 0, fingerprint: '' }]) {
      const result = await api('preview', { mobile: false, method: 'POST', fields,
        rpc: a => a === 'ready' ? { ready: true } : audience });
      assert.equal(result.statusCode, 503);
      assert.equal(result.body.data, undefined);
    }
  }
});
test('ordinary team/Desk status does not confer sender permission', async () => {
  const db = { from: () => { throw new Error('team without a role must not discover a grant by default'); } };
  const result = await announcementIdentity({}, { db,
    readSession: async () => ({ id: 'synthetic-session', data: { tenantId: T, tenantUserId: U } }),
    readContext: async () => ({ isAuthenticated: true, tenantId: T, tenantUserId: U }),
    readMember: async () => null, readUser: async () => ({ id: U, _sessionTenantId: T }),
    readViewer: async () => ({ tenantId: T, email: 'synthetic@example.invalid' }),
  });
  assert.equal(result.canSend, false); assert.equal(result.scope.userId, U);
});
test('sender authorization reads the current role, parent registration and member-specific restrictions', async () => {
  let exclusions = [], memberExclusions = [], active = true;
  const roleId = randomUUID(), parentId = randomUUID();
  const db = { from: table => {
    const filters = {};
    const q = { select() { return q; }, eq(k, v) { filters[k] = v; return q; }, async maybeSingle() {
      return { error: null, data: table === 'role' ? { id: roleId, tenant_id: T, name: 'Super Admin', excluded_features: exclusions }
        : filters.id === parentId ? { id: parentId, item_key: 'events', item_type: 'module', is_active: true }
          : { id: randomUUID(), item_type: 'page', parent_id: parentId, is_active: active } };
    } };
    return q;
  } };
  const deps = { db, readSession: async () => ({ id: 'synthetic-session', data: { tenantId: T, memberId: U } }),
    readContext: async () => ({ isAuthenticated: true, tenantId: T, memberId: U, roleId, memberExcludedFeatures: memberExclusions }),
    readMember: async () => ({ id: U, tenant_id: T, role_id: roleId }),
    readViewer: async () => ({ tenantId: T, email: 'delegate@example.invalid' }) };
  assert.equal((await announcementIdentity({}, deps)).canSend, true);
  exclusions = ['events.announcements'];
  assert.equal((await announcementIdentity({}, deps)).canSend, false, 'administrator label does not bypass denial');
  exclusions = []; memberExclusions = ['events.announcements'];
  assert.equal((await announcementIdentity({}, deps)).canSend, false);
  memberExclusions = []; active = false;
  assert.equal((await announcementIdentity({}, deps)).canSend, false);
  active = true; exclusions = 'malformed';
  assert.equal((await announcementIdentity({}, deps)).canSend, false);
});

function workerFixture({ send, eligible = true, actorError = null, context = true } = {}) {
  const calls = [], claim = { id: randomUUID(), claimId: randomUUID() };
  const db = { rpc: async (_name, args) => {
    calls.push(args);
    const action = args.p_action;
    return { error: null, data: action === 'claim' ? [claim] : action === 'context' ? context ? {
      ...claim, announcementId: A, tenantId: T, userId: U, eventId: E, eventType: 'complex',
      sessionId: 'synthetic-session', token: 'ExpoPushToken[synthetic-device]',
    } : null : action === 'receipts' ? [] : {} };
  } };
  const options = { db, env: enabledEnv, fetch: send || (async () => ({ ok: true, json: async () => ({ data: { status: 'ok', id: randomUUID() } }) })),
    identity: async () => { if (actorError) throw actorError; return identity; }, ownBookings: async () => eligible ? [{ status: 'confirmed' }] : [] };
  return { calls, options };
}
test('generic push contains no private event/message content or routes', () => {
  const payload = genericPush('synthetic-token', A);
  assert.deepEqual(payload.data, { kind: 'event_announcement', version: 1, announcementId: A });
  assert.equal(payload.body, 'You have a new event announcement.');
  assert.equal(payload.channelId, 'event-announcements'); assert.equal(payload.ttl, 3600);
});
test('worker does not call provider without complete configuration', async () => {
  const result = await runAnnouncementPush({ env, fetch: () => { throw new Error('provider must not be used'); } });
  assert.equal(result.enabled, false);
});
test('worker revalidates ownership and session/consent immediately before provider send', async () => {
  let sends = 0;
  for (const extra of [{ eligible: false }, { actorError: announcementError(403, 'revoked') }, { context: false }]) {
    const fixture = workerFixture({ ...extra, send: async () => { sends++; throw new Error('must not send'); } });
    await runAnnouncementPush(fixture.options);
  }
  assert.equal(sends, 0);
  const good = workerFixture();
  await runAnnouncementPush(good.options);
  assert.equal(good.calls.filter(c => c.p_action === 'context').length, 2);
  assert.equal(good.calls.find(c => c.p_action === 'complete').p_data.status, 'accepted');
});
test('uncertain provider submissions are retained as unknown, never blindly queued for retry', async () => {
  for (const send of [async () => { throw new Error('synthetic network loss'); },
    async () => ({ ok: false, status: 500 }), async () => ({ ok: true, json: async () => ({}) })]) {
    const fixture = workerFixture({ send }); await runAnnouncementPush(fixture.options);
    assert.equal(fixture.calls.find(c => c.p_action === 'complete').p_data.status, 'unknown');
  }
  const limited = workerFixture({ send: async () => ({ ok: false, status: 429 }) });
  await runAnnouncementPush(limited.options);
  assert.equal(limited.calls.find(c => c.p_action === 'complete').p_data.status, 'queued');
});
test('worker auth fails closed and never returns transport/session context', async () => {
  const handler = createAnnouncementPushHandler({ env });
  const res = response(); await handler({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 401);
  const off = response(); await handler({ method: 'GET', headers: { authorization: 'Bearer synthetic-cron-key' } }, off);
  assert.deepEqual(off.body, { enabled: false, processed: 0 });
});
test('receipt reconciliation runs before new sends and batches durable updates', async () => {
  const calls = [], ticketId = randomUUID(), deliveryId = randomUUID();
  const db = { rpc: async (_name, args) => {
    calls.push(args);
    return { error: null, data: args.p_action === 'receipts' ? [{ id: deliveryId, ticketId }] : args.p_action === 'claim' ? [] : {} };
  } };
  const result = await runAnnouncementPush({ db, env: enabledEnv, fetch: async url => {
    assert.match(url, /getReceipts$/); return { ok: true, json: async () => ({ data: { [ticketId]: { status: 'error', details: { error: 'DeviceNotRegistered' } } } }) };
  } });
  assert.equal(result.enabled, true);
  assert.deepEqual(calls.map(c => c.p_action), ['receipts', 'receipt-batch', 'claim', 'heartbeat']);
  assert.equal(calls[1].p_data.receipts[0].errorCode, 'DeviceNotRegistered');
  await assert.rejects(runAnnouncementPush({ db, env: enabledEnv, fetch: async () => { throw new Error('synthetic failure'); } }), { status: 503 });
});
