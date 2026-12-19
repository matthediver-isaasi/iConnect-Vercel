import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { generateKeyPairSync, randomUUID, verify as cryptoVerify } from 'node:crypto';
import { createAnnouncementsHandler } from './eventAnnouncementsApi.js';
import {
  announcementIdentity, announcementError, pushConfiguration,
  DEFAULT_APNS_BUNDLE_ID, APNS_PRODUCTION_HOST, APNS_SANDBOX_HOST,
} from './eventAnnouncements.js';
import {
  createAnnouncementPushHandler, runAnnouncementPush, genericPush, announcementPushPayload,
  getApnsJwt, clearApnsJwtCache, createApnsHttp2Sender,
} from './eventAnnouncementPush.js';
import { __setRoleAccessOverlayForTests } from './roleVisibility.js';

__setRoleAccessOverlayForTests([]);

const { privateKey: TEST_EC_PRIVATE_KEY, publicKey: TEST_EC_PUBLIC_KEY } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
});
const TEST_EC_PEM = TEST_EC_PRIVATE_KEY.export({ type: 'pkcs8', format: 'pem' });
const { privateKey: TEST_RSA_PRIVATE_KEY } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_RSA_PEM = TEST_RSA_PRIVATE_KEY.export({ type: 'pkcs8', format: 'pem' });
const { privateKey: TEST_P384_PRIVATE_KEY } = generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
const TEST_P384_PEM = TEST_P384_PRIVATE_KEY.export({ type: 'pkcs8', format: 'pem' });

const T = '10000000-0000-4000-8000-000000000001', U = '20000000-0000-4000-8000-000000000001';
const E = '30000000-0000-4000-8000-000000000001', A = '40000000-0000-4000-8000-000000000001';
const HEX_TOKEN_UPPER = 'A1B2C3D4E5F60718293A4B5C6D7E8F90A1B2C3D4E5F60718293A4B5C6D7E8F90';
const HEX_TOKEN_LOWER = HEX_TOKEN_UPPER.toLowerCase();
const identity = {
  scope: { tenantId: T, userId: U },
  viewer: { tenantId: T, email: 'delegate@example.invalid' },
  canSend: true,
  memberId: U,
  sessionHash: 'synthetic-hash',
  session: { id: 'synthetic-session', data: { authMethod: 'bearer' } },
  email: 'delegate@example.invalid',
};
const env = { SESSION_SECRET: 'synthetic-test-signing-key', CRON_SECRET: 'synthetic-cron-key' };
const enabledEnv = {
  ...env,
  APNS_KEY_ID: 'AB12CD34EF',
  APNS_TEAM_ID: '12345ABCDE',
  APNS_PRIVATE_KEY: TEST_EC_PEM,
};

function response() {
  return {
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(s) { this.statusCode = s; return this; },
    json(b) { this.body = b; return this; },
  };
}

async function api(action, {
  method = 'GET', mobile = true, fields = {}, actor = identity, rpc, variables = env, time = 1000, dispatchPush,
} = {}) {
  const calls = [];
  const db = {
    rpc: async (_name, args) => {
      calls.push(args);
      return { data: await (rpc || ((a) => a === 'ready' ? { ready: true, pushWorkerReady: false } : {}))(args.p_action, args.p_data), error: null };
    },
  };
  const handler = createAnnouncementsHandler({
    mobile, db, env: variables, identity: async () => actor, now: () => time,
    ...(dispatchPush ? { dispatchPush } : {}),
  });
  const res = response(), values = { action, ...fields };
  await handler({ method, headers: { 'content-type': 'application/json' }, ...(method === 'GET' ? { query: values } : { body: values }) }, res);
  return { ...res, calls };
}

test('APNs configuration validates key formats, bundle ID, sandbox flag and deployment environment', () => {
  const base = pushConfiguration(enabledEnv);
  assert.equal(base.configured, true);
  assert.equal(base.transport, 'direct_apns');
  assert.equal(base.applicationId, DEFAULT_APNS_BUNDLE_ID);
  assert.equal(base.bundleId, DEFAULT_APNS_BUNDLE_ID);
  assert.equal(base.environment, 'development');
  assert.equal(base.useSandbox, false);
  assert.equal(base.host, APNS_PRODUCTION_HOST);

  // Escaped-newline PEM and base64-encoded PEM are both accepted.
  const escapedPem = TEST_EC_PEM.replace(/\n/g, '\\n');
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_PRIVATE_KEY: escapedPem }).configured, true);
  const base64Pem = Buffer.from(TEST_EC_PEM, 'utf8').toString('base64');
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_PRIVATE_KEY: base64Pem }).configured, true);

  // Sandbox host is used only when APNS_USE_SANDBOX is literally 'true'.
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_USE_SANDBOX: 'true' }).host, APNS_SANDBOX_HOST);
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_USE_SANDBOX: 'false' }).host, APNS_PRODUCTION_HOST);
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_USE_SANDBOX: 'TRUE' }).host, APNS_PRODUCTION_HOST);
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_USE_SANDBOX: '1' }).host, APNS_PRODUCTION_HOST);

  // Deployment environment resolves from explicit override, then VERCEL_ENV.
  assert.equal(pushConfiguration({ ...enabledEnv, VERCEL_ENV: 'production' }).environment, 'production');
  assert.equal(pushConfiguration({ ...enabledEnv, VERCEL_ENV: 'preview' }).environment, 'development');
  assert.equal(pushConfiguration({ ...enabledEnv, VERCEL_ENV: 'production', EVENT_ANNOUNCEMENTS_APP_ENVIRONMENT: 'development' }).environment, 'development');
  assert.equal(pushConfiguration({ ...enabledEnv, EVENT_ANNOUNCEMENTS_APP_ENVIRONMENT: 'staging' }).configured, false);

  // Optional custom bundle ID.
  const custom = pushConfiguration({ ...enabledEnv, APNS_BUNDLE_ID: 'app.iconn.custom' });
  assert.equal(custom.configured, true);
  assert.equal(custom.applicationId, 'app.iconn.custom');

  // Invalid or missing fields fail closed.
  assert.equal(pushConfiguration(env).configured, false);
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_KEY_ID: 'SHORT' }).configured, false);
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_TEAM_ID: 'BAD-TEAM!!' }).configured, false);
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_BUNDLE_ID: 'not a bundle' }).configured, false);
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_PRIVATE_KEY: 'not-a-key' }).configured, false);
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_PRIVATE_KEY: TEST_RSA_PEM }).configured, false);
  assert.equal(pushConfiguration({ ...enabledEnv, APNS_PRIVATE_KEY: TEST_P384_PEM }).configured, false);
});

test('ES256 APNs JWT signs with ieee-p1363, caches up to 45 minutes and clears on demand', () => {
  clearApnsJwtCache();
  const config = pushConfiguration(enabledEnv);
  let clock = 1_700_000_000_000;
  const jwt1 = getApnsJwt(config, () => clock);
  const parts = jwt1.split('.');
  assert.equal(parts.length, 3);
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  assert.deepEqual(header, { alg: 'ES256', kid: 'AB12CD34EF' });
  assert.deepEqual(claims, { iss: '12345ABCDE', iat: Math.floor(clock / 1000) });

  const verified = cryptoVerify(
    'sha256',
    Buffer.from(`${parts[0]}.${parts[1]}`),
    { key: TEST_EC_PUBLIC_KEY, dsaEncoding: 'ieee-p1363' },
    Buffer.from(parts[2], 'base64url'),
  );
  assert.equal(verified, true);

  // Cached within 45 minutes.
  clock += 44 * 60 * 1000;
  assert.equal(getApnsJwt(config, () => clock), jwt1);

  // Refreshed at 45 minutes.
  clock += 60 * 1000;
  const jwt2 = getApnsJwt(config, () => clock);
  assert.notEqual(jwt2, jwt1);

  // Explicit cache clear forces immediate re-sign.
  clock += 1000;
  clearApnsJwtCache();
  const jwt3 = getApnsJwt(config, () => clock);
  assert.notEqual(jwt3, jwt2);
});

test('capabilities are scoped, advertise direct_apns when configured and do not require cron heartbeat', async () => {
  const disabled = await api('capabilities');
  assert.equal(disabled.statusCode, 200);
  assert.equal(disabled.body.data.eventAnnouncementsV1, true);
  assert.deepEqual(disabled.body.data.foregroundInbox,
    { transport: 'polling', pollIntervalSeconds: 20, backgroundPolling: false });
  assert.equal(disabled.body.data.pushRegistrationV1, false);
  assert.equal(disabled.body.data.pushTransport, undefined);
  assert.deepEqual(disabled.body.data.scope, identity.scope);

  const enabled = await api('capabilities', {
    variables: enabledEnv,
    rpc: () => ({ ready: true, pushWorkerReady: false }),
  });
  assert.equal(enabled.statusCode, 200);
  assert.equal(enabled.body.data.pushRegistrationV1, true);
  assert.equal(enabled.body.data.pushTransport, 'direct_apns');
  assert.deepEqual(enabled.body.data.scope, identity.scope);

  const notInstalled = await api('capabilities', {
    variables: enabledEnv,
    rpc: () => ({ ready: false, pushWorkerReady: false }),
  });
  assert.equal(notInstalled.body.data.eventAnnouncementsV1, false);
  assert.equal(notInstalled.body.data.pushRegistrationV1, false);
  assert.equal(notInstalled.body.data.pushTransport, undefined);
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

test('publish triggers best-effort Direct APNs dispatch when queued devices exist and never fails committed publish', async () => {
  const fields = { eventType: 'simple', eventId: E, title: 'Door open', body: 'Hall A is open.', publicationId: randomUUID() };
  const rpc = a => a === 'ready' ? { ready: true }
    : a === 'preview' ? { eligibleDelegates: 5, optedInDevices: 2, fingerprint: 'fp-1' }
    : a === 'replay' ? null
    : { announcementId: A, counts: { eligibleDelegates: 5, optedInDevices: 2, queued: 2 }, replayed: false };

  const preview = await api('preview', { method: 'POST', mobile: false, fields, rpc, variables: enabledEnv });
  assert.equal(preview.statusCode, 200);
  const previewKey = preview.body.data.previewKey;

  let dispatched = 0;
  let capturedBudget = null;
  const sent = await api('publish', {
    method: 'POST', mobile: false, fields: { ...fields, previewKey }, rpc, variables: enabledEnv,
    dispatchPush: async opts => { dispatched++; capturedBudget = opts.maxDurationMs; return { enabled: true, processed: 2 }; },
  });
  assert.equal(sent.statusCode, 200);
  assert.equal(sent.body.data.announcementId, A);
  assert.equal(dispatched, 1);
  assert.ok(capturedBudget > 0 && capturedBudget <= 5000);

  // Dispatch failure must not fail the committed publication.
  const resilient = await api('publish', {
    method: 'POST', mobile: false, fields: { ...fields, previewKey }, rpc, variables: enabledEnv,
    dispatchPush: async () => { throw new Error('APNs transport unavailable'); },
  });
  assert.equal(resilient.statusCode, 200);
  assert.equal(resilient.body.data.announcementId, A);

  // Replayed or zero-queued publish does not trigger dispatch.
  let skipped = 0;
  await api('publish', {
    method: 'POST', mobile: false, fields: { ...fields, previewKey }, variables: enabledEnv,
    rpc: a => a === 'ready' ? { ready: true } : a === 'replay' ? { announcementId: A, counts: { queued: 2 }, replayed: true } : {},
    dispatchPush: async () => { skipped++; },
  });
  assert.equal(skipped, 0);
});

test('Direct APNs device registration validates hex token, platform, transport, environment and ownership', async () => {
  const fields = {
    installationId: randomUUID(),
    deviceRevision: 1,
    platform: 'ios',
    pushTransport: 'direct_apns',
    devicePushToken: HEX_TOKEN_UPPER,
    appEnvironment: 'development',
    tenantId: 'attacker-selected',
    userId: 'attacker-selected',
  };
  assert.equal((await api('register-device', { method: 'POST', fields })).statusCode, 503);

  const registered = await api('register-device', { method: 'POST', fields, variables: enabledEnv });
  assert.equal(registered.statusCode, 200);
  assert.equal(registered.calls.at(-1).p_user, U);
  assert.equal(registered.calls.at(-1).p_tenant, T);
  assert.equal(registered.calls.at(-1).p_data.userId, undefined);
  assert.equal(registered.calls.at(-1).p_data.applicationId, DEFAULT_APNS_BUNDLE_ID);
  assert.equal(registered.calls.at(-1).p_data.expoPushToken, HEX_TOKEN_LOWER);
  assert.equal(registered.calls.at(-1).p_data.platform, 'ios');

  // Custom APNS_BUNDLE_ID is set server-side.
  const customBundle = await api('register-device', {
    method: 'POST', fields, variables: { ...enabledEnv, APNS_BUNDLE_ID: 'app.iconn.other' },
  });
  assert.equal(customBundle.statusCode, 200);
  assert.equal(customBundle.calls.at(-1).p_data.applicationId, 'app.iconn.other');

  // Invalid configurations are rejected with 400 INVALID_DEVICE.
  for (const invalid of [
    { appEnvironment: 'production' },
    { platform: 'android' },
    { pushTransport: 'expo' },
    { pushTransport: undefined },
    { devicePushToken: 'a'.repeat(63) },
    { devicePushToken: 'a'.repeat(201) },
    { devicePushToken: 'g'.repeat(64) },
    { devicePushToken: 'ExpoPushToken[synthetic-only-device]' },
  ]) {
    const res = await api('register-device', { method: 'POST', fields: { ...fields, ...invalid }, variables: enabledEnv });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'INVALID_DEVICE');
  }

  // Device status check and unregister remain available even when push is unconfigured.
  assert.equal((await api('device', { method: 'GET', fields: { installationId: fields.installationId } })).statusCode, 200);
  assert.equal((await api('unregister-device', { method: 'POST', fields })).statusCode, 200, 'disable remains possible when push is unconfigured');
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

function workerFixture({ sendApns, eligible = true, actorError = null, context = true } = {}) {
  const calls = [], claim = { id: randomUUID(), claimId: randomUUID() };
  const db = {
    rpc: async (_name, args) => {
      calls.push(args);
      const action = args.p_action;
      return {
        error: null,
        data: action === 'claim' ? [claim]
          : action === 'context' ? (context ? {
            ...claim, announcementId: A, tenantId: T, userId: U, eventId: E, eventType: 'complex',
            sessionId: 'synthetic-session', token: HEX_TOKEN_LOWER,
          } : null)
          : {},
      };
    },
  };
  const options = {
    db,
    env: enabledEnv,
    sendApns: sendApns || (async () => ({ status: 200, apnsId: randomUUID(), reason: '' })),
    identity: async () => { if (actorError) throw actorError; return identity; },
    ownBookings: async () => eligible ? [{ status: 'confirmed' }] : [],
  };
  return { calls, options, claim };
}

test('generic APNs payload contains only generic alert and kind/version/announcementId', () => {
  const payload = genericPush(A);
  assert.deepEqual(payload, {
    aps: {
      alert: {
        title: 'iConnect',
        body: 'You have a new event announcement.',
      },
      sound: 'default',
    },
    kind: 'event_announcement',
    version: 1,
    announcementId: A,
  });
});

test('announcementPushPayload populates title, optional subtitle, and truncated plain-text body while preserving routing keys', () => {
  const longBody = '<p>Welcome delegates! &amp; please head to <strong>Main Hall A</strong> for the keynote session starting in 10 minutes. Refreshments are available on the mezzanine level before doors close promptly at 09:00.</p>';
  const payload = announcementPushPayload(A, {
    title: 'Keynote starting soon',
    eventTitle: 'GFI Annual Conference 2026',
    body: longBody,
  });
  assert.equal(payload.kind, 'event_announcement');
  assert.equal(payload.version, 1);
  assert.equal(payload.announcementId, A);
  assert.equal(payload.aps.sound, 'default');
  assert.equal(payload.aps.alert.title, 'Keynote starting soon');
  assert.equal(payload.aps.alert.subtitle, 'GFI Annual Conference 2026');
  assert.ok(payload.aps.alert.body.length <= 160);
  assert.ok(payload.aps.alert.body.endsWith('…'));
  assert.ok(!payload.aps.alert.body.includes('<p>'));
  assert.match(payload.aps.alert.body, /Welcome delegates! & please head to Main Hall A/);

  // Omits subtitle when empty or identical to title
  const sameTitle = announcementPushPayload(A, { title: 'Summit', eventTitle: 'Summit', body: 'Doors open now.' });
  assert.equal(sameTitle.aps.alert.subtitle, undefined);
  assert.equal(sameTitle.aps.alert.body, 'Doors open now.');
});

test('runAnnouncementPush resolves announcement detail via event_announcement_store and passes title/subtitle/body to APNs sender', async () => {
  const sent = [];
  const claim = { id: randomUUID(), claimId: randomUUID() };
  const db = {
    rpc: async (name, args) => {
      if (name === 'event_announcement_store' && args.p_action === 'detail') {
        return {
          error: null,
          data: {
            announcement: {
              id: A,
              title: 'Room change for Track B',
              eventTitle: 'GFI Annual Conference',
              body: 'Track B has moved to Auditorium 2 on the ground floor.',
            },
          },
        };
      }
      const action = args.p_action;
      return {
        error: null,
        data: action === 'claim' ? [claim]
          : action === 'context' ? {
            ...claim, announcementId: A, tenantId: T, userId: U, eventId: E, eventType: 'complex',
            sessionId: 'synthetic-session', token: HEX_TOKEN_LOWER,
          }
          : {},
      };
    },
  };
  await runAnnouncementPush({
    db,
    env: enabledEnv,
    sendApns: async (args) => {
      sent.push(args);
      return { status: 200, apnsId: randomUUID(), reason: '' };
    },
    identity: async () => identity,
    ownBookings: async () => [{ status: 'confirmed' }],
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, 'Room change for Track B');
  assert.equal(sent[0].eventTitle, 'GFI Annual Conference');
  assert.equal(sent[0].body, 'Track B has moved to Auditorium 2 on the ground floor.');
});

test('worker does not call APNs without complete configuration', async () => {
  const result = await runAnnouncementPush({ env, sendApns: () => { throw new Error('provider must not be used'); } });
  assert.equal(result.enabled, false);
});

test('worker revalidates ownership and session/consent immediately before APNs send and records receipt ok on 200', async () => {
  let sends = 0;
  for (const extra of [{ eligible: false }, { actorError: announcementError(403, 'revoked') }, { context: false }]) {
    const fixture = workerFixture({ ...extra, sendApns: async () => { sends++; throw new Error('must not send'); } });
    await runAnnouncementPush(fixture.options);
  }
  assert.equal(sends, 0);

  const apnsId = randomUUID();
  const good = workerFixture({ sendApns: async () => ({ status: 200, apnsId, reason: '' }) });
  const result = await runAnnouncementPush(good.options);
  assert.deepEqual(result, { enabled: true, processed: 1 });
  assert.equal(good.calls.filter(c => c.p_action === 'context').length, 2);
  const completed = good.calls.find(c => c.p_action === 'complete');
  assert.equal(completed.p_data.status, 'accepted');
  assert.equal(completed.p_data.ticketId, apnsId);
  const receipt = good.calls.find(c => c.p_action === 'receipt');
  assert.deepEqual(receipt.p_data, { id: good.claim.id, ticketId: apnsId, receiptStatus: 'ok' });
});

test('APNs 410/400 bad-device outcomes permanently fail and trigger device deactivation hook', async () => {
  for (const apnsRes of [
    { status: 410, reason: 'Unregistered', apnsId: '' },
    { status: 400, reason: 'BadDeviceToken', apnsId: '' },
    { status: 400, reason: 'DeviceTokenNotForTopic', apnsId: '' },
  ]) {
    const fixture = workerFixture({ sendApns: async () => apnsRes });
    await runAnnouncementPush(fixture.options);
    const completed = fixture.calls.find(c => c.p_action === 'complete').p_data;
    assert.equal(completed.status, 'failed');
    assert.equal(completed.errorCode, 'DeviceNotRegistered');
    assert.equal(fixture.calls.some(c => c.p_action === 'receipt'), false);
  }

  // Non-device 400 errors fail permanently without deactivating the device.
  const payloadTooLarge = workerFixture({ sendApns: async () => ({ status: 400, reason: 'PayloadTooLarge', apnsId: '' }) });
  await runAnnouncementPush(payloadTooLarge.options);
  const failed = payloadTooLarge.calls.find(c => c.p_action === 'complete').p_data;
  assert.equal(failed.status, 'failed');
  assert.equal(failed.errorCode, 'PayloadTooLarge');
});

test('APNs 429/500/503 re-queue for retry, 403 clears JWT cache safely, and transport errors record unknown', async () => {
  for (const apnsRes of [
    { status: 429, reason: 'TooManyRequests', apnsId: '' },
    { status: 500, reason: 'InternalServerError', apnsId: '' },
    { status: 503, reason: 'ServiceUnavailable', apnsId: '' },
  ]) {
    const fixture = workerFixture({ sendApns: async () => apnsRes });
    await runAnnouncementPush(fixture.options);
    assert.equal(fixture.calls.find(c => c.p_action === 'complete').p_data.status, 'queued');
  }

  // 403 InvalidProviderToken / ExpiredProviderToken clears JWT cache and logs only safe code.
  clearApnsJwtCache();
  const config = pushConfiguration(enabledEnv);
  const jwtBefore = getApnsJwt(config, () => 1_700_000_000_000);
  const logged = [];
  const origError = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    const rejected = workerFixture({ sendApns: async () => ({ status: 403, reason: 'ExpiredProviderToken', apnsId: '' }) });
    await runAnnouncementPush(rejected.options);
    const completed = rejected.calls.find(c => c.p_action === 'complete').p_data;
    assert.equal(completed.status, 'queued');
    assert.equal(completed.errorCode, 'ExpiredProviderToken');
  } finally {
    console.error = origError;
  }
  const jwtAfter = getApnsJwt(config, () => 1_700_000_001_000);
  assert.notEqual(jwtAfter, jwtBefore, '403 must clear cached APNs JWT');
  assert.equal(logged.length, 1);
  assert.match(logged[0], /ExpiredProviderToken/);
  assert.equal(logged[0].includes(HEX_TOKEN_LOWER), false);
  assert.equal(logged[0].includes('BEGIN PRIVATE KEY'), false);

  // Transport errors and missing apns-id on 200 are retained as unknown.
  for (const sendApns of [
    async () => { throw new Error('synthetic network loss'); },
    async () => ({ status: 200, apnsId: '', reason: '' }),
  ]) {
    const fixture = workerFixture({ sendApns });
    await runAnnouncementPush(fixture.options);
    assert.equal(fixture.calls.find(c => c.p_action === 'complete').p_data.status, 'unknown');
  }
});

test('createApnsHttp2Sender posts generic alert with required APNs HTTP/2 headers and parses apns-id/reason', async () => {
  clearApnsJwtCache();
  const received = [];
  let connectedHost = null;
  let closed = false;
  const fakeConnect = host => {
    connectedHost = host;
    const session = new EventEmitter();
    session.closed = false;
    session.destroyed = false;
    session.close = () => { session.closed = true; closed = true; };
    session.destroy = () => { session.destroyed = true; };
    session.request = headers => {
      const stream = new EventEmitter();
      stream.setTimeout = () => {};
      stream.close = () => {};
      stream.end = body => {
        received.push({ headers, body: JSON.parse(body.toString('utf8')) });
        queueMicrotask(() => {
          if (received.length === 1) {
            stream.emit('response', { ':status': 200, 'apns-id': 'apns-msg-id-001' });
            stream.emit('end');
          } else {
            stream.emit('response', { ':status': 410, 'content-type': 'application/json' });
            stream.emit('data', Buffer.from(JSON.stringify({ reason: 'Unregistered', timestamp: 1700000000000 })));
            stream.emit('end');
          }
        });
      };
      return stream;
    };
    return session;
  };

  const fixedNow = 1_700_000_000_000;
  const config = pushConfiguration(enabledEnv);
  const sender = createApnsHttp2Sender(config, { connect: fakeConnect, now: () => fixedNow });
  try {
    const ok = await sender.send({ token: HEX_TOKEN_UPPER, announcementId: A });
    assert.deepEqual(ok, { status: 200, reason: '', apnsId: 'apns-msg-id-001' });

    const gone = await sender.send({ token: HEX_TOKEN_LOWER, announcementId: A });
    assert.deepEqual(gone, { status: 410, reason: 'Unregistered', apnsId: '' });

    assert.equal(connectedHost, APNS_PRODUCTION_HOST);
    assert.equal(received.length, 2);
    assert.equal(received[0].headers[':method'], 'POST');
    assert.equal(received[0].headers[':path'], `/3/device/${HEX_TOKEN_LOWER}`);
    assert.match(received[0].headers.authorization, /^bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    assert.equal(received[0].headers['apns-topic'], DEFAULT_APNS_BUNDLE_ID);
    assert.equal(received[0].headers['apns-push-type'], 'alert');
    assert.equal(received[0].headers['apns-priority'], '10');
    assert.equal(received[0].headers['apns-expiration'], String(Math.floor(fixedNow / 1000) + 3600));
    assert.equal(received[0].headers['content-type'], 'application/json');
    assert.deepEqual(received[0].body, genericPush(A));
  } finally {
    sender.close();
  }
  assert.equal(closed, true);
});

test('worker auth fails closed and never returns transport/session context', async () => {
  const handler = createAnnouncementPushHandler({ env });
  const res = response(); await handler({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 401);
  const off = response(); await handler({ method: 'GET', headers: { authorization: 'Bearer synthetic-cron-key' } }, off);
  assert.deepEqual(off.body, { enabled: false, processed: 0 });
});
