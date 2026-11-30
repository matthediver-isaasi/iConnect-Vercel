// Handler-level tests for the Print Station backend (hub machine API, admin API
// and check-in hook). Database semantics (idempotency, forward-only status,
// reconciliation, RLS) are covered by the migration test against PostgreSQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  credentialSecretHash, formatHubCredential, generatePairingCode, issueRealtimeSession, normalizePairingCode,
  parseHubCredential, pairingCodeHash, verifyHs256Jwt,
} from './printHubProtocol.js';

// The role-visibility module primes a DB overlay at import; use the hardcoded hierarchy.
process.env.ROLE_ACCESS_OVERLAY_SKIP_PRIME = '1';
const { __setRoleAccessOverlayForTests } = await import('./roleVisibility.js');
__setRoleAccessOverlayForTests([]);
const { createPrintHubHandler } = await import('./printHubApi.js');
const { createPrintStationsAdminHandler } = await import('./printStationsAdminApi.js');
const { HUB_DEGRADED_SECONDS, HUB_ONLINE_SECONDS, deriveHubStatus, printAfterCheckin } = await import('./printStations.js');
const { createCheckinPrint } = await import('./checkinPrint.js');

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';
const HUB = '33333333-3333-4333-8333-333333333333';
const CREDENTIAL = '44444444-4444-4444-8444-444444444444';
const JOB = '55555555-5555-4555-8555-555555555555';
const STATION = '66666666-6666-4666-8666-666666666666';
const EVENT = '77777777-7777-4777-8777-777777777777';
const BOOKING = '88888888-8888-4888-8888-888888888888';
const SECRET = 'a'.repeat(43);

function response() {
  return {
    statusCode: 200, body: null, headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
}

/** Fake Supabase: rpc handlers by name, table results by name (chainable). */
function fakeDb({ rpc = {}, tables = {} } = {}) {
  const calls = [];
  const builder = (table) => {
    const state = { table, filters: [] };
    const result = () => {
      const value = tables[table];
      return typeof value === 'function' ? value(state) : (value || { data: null, error: null });
    };
    const chain = new Proxy({}, {
      get(_target, prop) {
        if (prop === 'then') return (resolve, reject) => Promise.resolve(result()).then(resolve, reject);
        if (prop === 'maybeSingle' || prop === 'single') return () => Promise.resolve(result());
        return (...args) => { state.filters.push([prop, ...args]); return chain; };
      },
    });
    return chain;
  };
  return {
    calls,
    from(table) { calls.push(['from', table]); return builder(table); },
    async rpc(name, args) {
      calls.push(['rpc', name, args]);
      const handler = rpc[name];
      if (!handler) return { data: null, error: { code: 'PGRST202', message: 'missing' } };
      return handler(args);
    },
  };
}

const credentialHeader = { 'x-print-hub-credential': formatHubCredential(CREDENTIAL, SECRET) };
const authenticated = { print_hub_authenticate: ({ p_credential, p_secret_hash }) => (
  p_credential === CREDENTIAL && p_secret_hash === credentialSecretHash(SECRET)
    ? { data: [{ hub_id: HUB, hub_code: 'ICPH-7F29A4B1', tenant_id: TENANT, credential_id: CREDENTIAL, hub_name: 'Desk hub' }], error: null }
    : { data: [], error: null }) };

test('pairing codes look like H7K4-P92M and normalise typed variants', () => {
  const code = generatePairingCode();
  assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(normalizePairingCode('h7k4 p92m'), 'H7K4P92M');
  assert.equal(pairingCodeHash('h7k4-p92m'), pairingCodeHash('H7K4P92M'));
  assert.equal(normalizePairingCode('H7K4-P90M'), null, 'ambiguous 0 is not in the alphabet');
  assert.deepEqual(parseHubCredential(formatHubCredential(CREDENTIAL, SECRET)), { credentialId: CREDENTIAL, secret: SECRET });
  assert.equal(parseHubCredential('Bearer something'), null);
});

test('heartbeat age alone derives Online / Degraded / Offline', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  const ago = s => new Date(now - s * 1000).toISOString();
  assert.equal(deriveHubStatus(ago(3), now), 'online');
  assert.equal(deriveHubStatus(ago(HUB_ONLINE_SECONDS), now), 'online');
  assert.equal(deriveHubStatus(ago(HUB_ONLINE_SECONDS + 1), now), 'degraded');
  assert.equal(deriveHubStatus(ago(HUB_DEGRADED_SECONDS), now), 'degraded');
  assert.equal(deriveHubStatus(ago(240), now), 'offline');
  assert.equal(deriveHubStatus(null, now), 'offline');
  assert.equal(deriveHubStatus('not a date', now), 'offline');
});

test('hub API rejects missing, malformed, unknown and session credentials', async () => {
  const db = fakeDb({ rpc: authenticated });
  const handler = createPrintHubHandler({ db, env: {} });
  for (const headers of [{}, { cookie: 'iconnect.sid=s%3Aabc.def' }, { authorization: 'Bearer member-session-id' },
    { 'x-print-hub-credential': 'icph_nope' }, { 'x-print-hub-credential': formatHubCredential(CREDENTIAL, 'b'.repeat(43)) }]) {
    const res = response();
    await handler({ method: 'POST', query: { action: 'heartbeat' }, headers, body: {} }, res);
    assert.equal(res.statusCode, 401, JSON.stringify(headers));
  }
  assert.ok(!db.calls.some(call => call[1] === 'print_hub_heartbeat'));
});

test('hub actions are always scoped to the authenticated hub and its tenant', async () => {
  const db = fakeDb({ rpc: {
    ...authenticated,
    print_hub_heartbeat: () => ({ data: { hub: { name: 'Desk hub' }, station: null, outstanding: 0, server_time: 'now' }, error: null }),
    print_hub_outstanding: () => ({ data: { jobs: [{ id: JOB, job_number: 7, status: 'QUEUED', job_type: 'badge', copies: 1 }], cancelled: [], server_time: 'now' }, error: null }),
    print_hub_claim_job: () => ({ data: [{ id: JOB, job_number: 7, status: 'DISPATCHED', render_payload: { render_version: 1 } }], error: null }),
    print_hub_report_job_status: () => ({ data: [{ outcome: 'applied', job: { id: JOB, status: 'PRINTED', attempt_count: 1 } }], error: null }),
  } });
  const handler = createPrintHubHandler({ db, env: {} });
  const spoof = { tenantId: OTHER_TENANT, tenant_id: OTHER_TENANT, hubId: 'other', p_tenant: OTHER_TENANT };
  const requests = [
    { method: 'POST', query: { action: 'heartbeat' }, body: { ...spoof, printerStatus: 'ready', softwareVersion: '1.0.0' } },
    { method: 'GET', query: { action: 'outstanding', ...spoof } },
    { method: 'POST', query: { action: 'claim' }, body: { ...spoof, jobId: JOB } },
    { method: 'POST', query: { action: 'status' }, body: { ...spoof, jobId: JOB, status: 'PRINTED', attempt: 1 } },
  ];
  for (const req of requests) {
    const res = response();
    await handler({ ...req, headers: credentialHeader }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  }
  const scoped = db.calls.filter(call => call[0] === 'rpc' && call[1] !== 'print_hub_authenticate');
  assert.equal(scoped.length, 4);
  for (const [, , args] of scoped) {
    assert.equal(args.p_tenant, TENANT);
    assert.equal(args.p_hub, HUB);
  }
  assert.equal(scoped[0][2].p_printer_status, 'READY');
  // The hub API never touches tables directly: only the scoped RPCs.
  assert.ok(!db.calls.some(call => call[0] === 'from'));
});

test('hubs cannot move jobs backwards or into server-only states', async () => {
  const db = fakeDb({ rpc: authenticated });
  const handler = createPrintHubHandler({ db, env: {} });
  for (const status of ['QUEUED', 'CANCELLED', 'CREATED', 'DISPATCHED', 'bogus']) {
    const res = response();
    await handler({ method: 'POST', query: { action: 'status' }, headers: credentialHeader, body: { jobId: JOB, status } }, res);
    assert.equal(res.statusCode, 400, status);
  }
});

test('pairing: request returns the code once and stores only hashes; poll returns the credential once', async () => {
  let stored;
  const db = fakeDb({ rpc: {
    print_hub_request_pairing: (args) => { stored = args; return { data: [{ pairing_id: JOB, hub_id: HUB, expires_at: 'later' }], error: null }; },
    print_hub_collect_credential: (args) => {
      assert.match(args.p_secret_hash, /^[0-9a-f]{64}$/);
      return { data: [{ status: 'paired', credential_id: CREDENTIAL, hub_id: HUB, hub_code: 'ICPH-7F29A4B1', tenant_id: TENANT, hub_name: 'Desk' }], error: null };
    },
  } });
  const handler = createPrintHubHandler({ db, env: {} });
  const res = response();
  await handler({ method: 'POST', query: { action: 'pairing-request' }, headers: {}, body: { hubId: 'ICPH-7F29A4B1', softwareVersion: '1.0.0' } }, res);
  assert.equal(res.statusCode, 201);
  const { pairingCode, pollSecret } = res.body.data;
  assert.equal(stored.p_code_hash, pairingCodeHash(pairingCode));
  assert.ok(!JSON.stringify(stored).includes(pairingCode.replace('-', '')) && !JSON.stringify(stored).includes(pollSecret));

  const bad = response();
  await handler({ method: 'POST', query: { action: 'pairing-request' }, headers: {}, body: { hubId: 'not-a-hub' } }, bad);
  assert.equal(bad.statusCode, 400);

  const poll = response();
  await handler({ method: 'POST', query: { action: 'pairing-poll' }, headers: {}, body: { pairingId: JOB, pollSecret } }, poll);
  assert.equal(poll.body.data.status, 'paired');
  const parsed = parseHubCredential(poll.body.data.credential);
  assert.equal(parsed.credentialId, CREDENTIAL);
  const collect = db.calls.find(call => call[1] === 'print_hub_collect_credential')[2];
  assert.equal(collect.p_secret_hash, credentialSecretHash(parsed.secret));
  assert.ok(!JSON.stringify(poll.body).includes('service'), 'no service keys');
});

test('realtime token is hub-scoped, short-lived and never a service key; 503 when not configured', async () => {
  const env = { SUPABASE_JWT_SECRET: 'jwt-secret', SUPABASE_URL: 'https://proj.supabase.co', VITE_SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_KEY: 'service-key' };
  const handler = createPrintHubHandler({ db: fakeDb({ rpc: authenticated }), env });
  const res = response();
  await handler({ method: 'POST', query: { action: 'realtime-token' }, headers: credentialHeader, body: {} }, res);
  assert.equal(res.statusCode, 200);
  const data = res.body.data;
  assert.equal(data.url, 'wss://proj.supabase.co/realtime/v1/websocket');
  assert.equal(data.subscription.filter, `print_hub_id=eq.${HUB}`);
  assert.ok(!JSON.stringify(res.body).includes('service-key'));
  const claims = verifyHs256Jwt(data.accessToken, 'jwt-secret');
  assert.equal(claims.role, 'print_hub');
  assert.equal(claims.print_hub_id, HUB);
  assert.equal(claims.tenant_id, TENANT);
  assert.equal(claims.print_hub_credential_id, CREDENTIAL);
  assert.ok(claims.exp - claims.iat <= 600);
  assert.equal(verifyHs256Jwt(data.accessToken, 'other'), null);

  const off = response();
  await createPrintHubHandler({ db: fakeDb({ rpc: authenticated }), env: {} })(
    { method: 'POST', query: { action: 'realtime-token' }, headers: credentialHeader, body: {} }, off);
  assert.equal(off.statusCode, 503);
  assert.equal(off.body.code, 'REALTIME_UNAVAILABLE');
  assert.ok(issueRealtimeSession({ hub_id: HUB, tenant_id: TENANT, credential_id: CREDENTIAL },
    { secret: 's', url: 'http://localhost:54321', apiKey: 'a' }).url.startsWith('ws://'));
});

test('admin API rejects hub credentials and roles without the print-stations capability', async () => {
  const unauthenticated = async () => ({ isAuthenticated: false });
  const db = fakeDb({ tables: { role: { data: { excluded_features: ['events.print-stations'] }, error: null } } });
  const res = response();
  await createPrintStationsAdminHandler({ db, getContext: unauthenticated })(
    { method: 'GET', query: { action: 'hubs' }, headers: credentialHeader }, res);
  assert.equal(res.statusCode, 401);

  const excluded = response();
  await createPrintStationsAdminHandler({ db, getContext: async () => ({ isAuthenticated: true, tenantId: TENANT, roleId: 'r1' }) })(
    { method: 'GET', query: { action: 'hubs' }, headers: {} }, excluded);
  assert.equal(excluded.statusCode, 403);

  const noRole = response();
  await createPrintStationsAdminHandler({ db, getContext: async () => ({ isAuthenticated: true, tenantId: TENANT, roleId: null }) })(
    { method: 'GET', query: { action: 'hubs' }, headers: {} }, noRole);
  assert.equal(noRole.statusCode, 403);
});

test('admin pairing uses the caller tenant and a hashed code', async () => {
  const db = fakeDb({
    rpc: { print_hub_approve_pairing: () => ({ data: [{ id: HUB, hub_code: 'ICPH-7F29A4B1', name: 'Desk' }], error: null }) },
    tables: { role: { data: { excluded_features: [] }, error: null }, print_hub: { data: [], error: null },
      print_station: { data: [], error: null }, print_hub_credential: { data: [], error: null } },
  });
  const res = response();
  await createPrintStationsAdminHandler({ db, getContext: async () => ({ isAuthenticated: true, tenantId: TENANT, roleId: 'r1', tenantUserId: 'u1' }) })(
    { method: 'POST', query: { action: 'pair' }, headers: {}, body: { code: 'h7k4-p92m', tenantId: OTHER_TENANT } }, res);
  assert.equal(res.statusCode, 201);
  const call = db.calls.find(c => c[1] === 'print_hub_approve_pairing')[2];
  assert.equal(call.p_tenant, TENANT);
  assert.equal(call.p_code_hash, pairingCodeHash('H7K4P92M'));
  assert.equal(call.p_actor, 'tenant_user:u1');
});

const resolvedSimple = { type: 'simple', tenantId: TENANT, booking: { id: BOOKING }, event: { id: EVENT }, attendee: { badge: true } };
const context = { tenantId: TENANT, tenantUserId: 'u1' };
const settingsRow = (over = {}) => ({ data: { enabled: true, print_trigger: 'automatic', default_template_id: null, require_station: false, allow_reprints: true, default_copies: 1, ...over }, error: null });

test('check-in hook reports print problems without throwing (station offline, database down)', async () => {
  // Database completely unavailable.
  const broken = { from() { throw new Error('connection refused'); }, rpc() { throw new Error('connection refused'); } };
  const quiet = { error() {} };
  const outcome = await printAfterCheckin({ db: broken, context, resolved: resolvedSimple, printStationId: STATION, actor: 'x', log: quiet });
  assert.equal(outcome.outcome, 'error');
  assert.match(outcome.message, /check-in was recorded/);

  // Station offline: the job is still created and queued for later delivery.
  let created;
  const offline = fakeDb({
    rpc: {
      print_station_overview: () => ({ data: [{ id: STATION, name: 'Desk A', enabled: true, event_type: 'simple', event_id: EVENT,
        badge_template_id: '99999999-9999-4999-8999-999999999999', hub_last_heartbeat_at: '2020-01-01T00:00:00Z' }], error: null }),
      print_job_create: (args) => { created = args; return { data: [{ job: { id: JOB, status: 'QUEUED', print_station_id: STATION }, created: true }], error: null }; },
    },
    tables: {
      event_badge_print_settings: settingsRow(),
      print_job: { data: null, error: null },
      badge_template: { data: { id: '99999999-9999-4999-8999-999999999999', name: 'Conference', current_version: 1 }, error: null },
      badge_template_version: { data: { version: 1, definition: { version: 1, width_mm: 86, height_mm: 54, elements: [] } }, error: null },
    },
  });
  const resolveAttendee = async () => ({ values: {}, notes: [], attendee: { name: 'Jane Smith' } });
  const queued = await printAfterCheckin({ db: offline, context, resolved: resolvedSimple, printStationId: STATION, actor: 'tenant_user:u1', resolveAttendee, log: quiet });
  assert.equal(queued.outcome, 'job_created', JSON.stringify(queued));
  assert.equal(queued.job.status, 'QUEUED');
  assert.equal(queued.job.stationName, 'Desk A');
  assert.equal(created.p_key, `badge:${TENANT}:booking:${BOOKING}`);
  assert.equal(created.p_display_name, 'Jane Smith');
});

test('check-in hook respects settings, badge flag, manual trigger and missing tables', async () => {
  const quiet = { error() {} };
  const run = (tables, resolved = resolvedSimple, station = STATION) => printAfterCheckin({ db: fakeDb({ tables, rpc: {} }), context, resolved, printStationId: station, actor: 'x', log: quiet });
  assert.equal((await run({ event_badge_print_settings: { data: null, error: { code: '42P01' } } })).outcome, 'disabled');
  assert.equal((await run({ event_badge_print_settings: settingsRow({ enabled: false }) })).outcome, 'disabled');
  assert.equal((await run({ event_badge_print_settings: settingsRow() }, { ...resolvedSimple, attendee: { badge: false } })).outcome, 'not_eligible');
  assert.equal((await run({ event_badge_print_settings: settingsRow() }, resolvedSimple, null)).outcome, 'no_station');
  assert.equal((await run({ event_badge_print_settings: settingsRow({ print_trigger: 'manual' }), print_job: { data: [], error: null } })).outcome, 'manual');
});

test('check-in print actions: stations list, QR resolution carries no credentials, job polling is tenant-scoped', async () => {
  const overview = [{ id: STATION, name: 'Desk A', enabled: true, event_type: 'simple', event_id: EVENT, qr_code: 'ps_abcdefgh',
    print_hub_id: HUB, hub_last_heartbeat_at: new Date().toISOString(), printer_status: 'READY', queue_count: 2, template_name: 'Conf' },
  { id: '12121212-1212-4212-8212-121212121212', name: 'Off', enabled: false, event_type: 'simple', event_id: EVENT }];
  const db = fakeDb({
    rpc: { print_station_overview: ({ p_station }) => ({ data: p_station ? overview.filter(s => s.id === p_station) : overview, error: null }) },
    tables: {
      event: { data: { title: 'Annual Conference' }, error: null },
      event_badge_print_settings: settingsRow({ require_station: true }),
      print_station: (state) => ({ data: state.filters.some(f => f[0] === 'eq' && f[1] === 'tenant_id' && f[2] === TENANT) ? { id: STATION, event_type: 'simple', event_id: EVENT } : null, error: null }),
      print_job: (state) => ({ data: state.filters.some(f => f[0] === 'eq' && f[1] === 'tenant_id' && f[2] === TENANT) ? { id: JOB, status: 'PRINTED', print_station_id: null } : null, error: null }),
      print_hub_credential: { data: [{ hub_id: HUB }], error: null },
    },
  });
  const print = createCheckinPrint({ db });
  const list = response();
  await print.handleGet('print-stations', { query: { eventId: EVENT, eventType: 'simple' } }, list, context);
  assert.equal(list.statusCode, 200);
  assert.deepEqual(list.body.data.badgePrinting, { enabled: true, trigger: 'automatic', requireStation: true, allowReprints: true, defaultCopies: 1 });
  assert.equal(list.body.data.stations.length, 1);
  assert.equal(list.body.data.stations[0].hubStatus, 'online');
  assert.equal(list.body.data.stations[0].printerStatusLabel, 'Ready');
  assert.equal(list.body.data.stations[0].credentialActive, true);

  const qr = response();
  await print.handleGet('print-station-qr', { query: { code: 'ps_abcdefgh' } }, qr, context);
  assert.equal(qr.statusCode, 200);
  assert.equal(qr.body.data.station.id, STATION);
  assert.equal(qr.body.data.eventTitle, 'Annual Conference');
  assert.ok(!('qrCode' in qr.body.data.station) && !('printHubId' in qr.body.data.station));
  assert.equal(qr.body.data.station.credentialActive, true);

  const job = response();
  await print.handleGet('print-job', { query: { jobId: JOB } }, job, context);
  assert.equal(job.body.data.status, 'PRINTED');
  const foreign = response();
  await print.handleGet('print-job', { query: { jobId: JOB } }, foreign, { tenantId: OTHER_TENANT });
  assert.equal(foreign.statusCode, 404);
});

test('check-in station views flag hubs whose access was revoked, tenant-scoped and fail-soft', async () => {
  const NO_HUB = '13131313-1313-4313-8313-131313131313';
  const overview = [
    { id: STATION, name: 'Desk A', enabled: true, event_type: 'simple', event_id: EVENT, print_hub_id: HUB, hub_last_heartbeat_at: new Date().toISOString(), printer_status: 'READY' },
    { id: NO_HUB, name: 'Desk B', enabled: true, event_type: 'simple', event_id: EVENT },
  ];
  const tables = (credentials) => ({
    event: { data: { title: 'Conf' }, error: null },
    event_badge_print_settings: settingsRow(),
    print_station: { data: { id: STATION, event_type: 'simple', event_id: EVENT }, error: null },
    print_hub_credential: credentials,
  });
  const rpc = { print_station_overview: ({ p_station }) => ({ data: p_station ? overview.filter(s => s.id === p_station) : overview, error: null }) };

  const revokedDb = fakeDb({ rpc, tables: tables({ data: [], error: null }) });
  const print = createCheckinPrint({ db: revokedDb });
  const list = response();
  await print.handleGet('print-stations', { query: { eventId: EVENT, eventType: 'simple' } }, list, context);
  assert.equal(list.statusCode, 200);
  const [desk, unassigned] = list.body.data.stations;
  assert.equal(desk.credentialActive, false);
  assert.equal(unassigned.credentialActive, null);
  const credentialQuery = revokedDb.calls.filter(c => c[0] === 'from' && c[1] === 'print_hub_credential');
  assert.equal(credentialQuery.length, 1);

  const qr = response();
  await print.handleGet('print-station-qr', { query: { code: 'ps_abcdefgh' } }, qr, context);
  assert.equal(qr.body.data.station.credentialActive, false);

  // A failed credential check never blocks the desk: access is reported as unknown.
  const originalError = console.error;
  console.error = () => {};
  try {
    const broken = response();
    await createCheckinPrint({ db: fakeDb({ rpc, tables: tables({ data: null, error: { code: '57014', message: 'timeout' } }) }) })
      .handleGet('print-stations', { query: { eventId: EVENT, eventType: 'simple' } }, broken, context);
    assert.equal(broken.statusCode, 200);
    assert.equal(broken.body.data.stations[0].credentialActive, null);
  } finally {
    console.error = originalError;
  }
});

test('admin hub management: rename, unpair and revoke are tenant-scoped; revoked hubs cannot be assigned', async () => {
  const ctx = async () => ({ isAuthenticated: true, tenantId: TENANT, roleId: 'r1', tenantUserId: 'u1' });
  const baseTables = { role: { data: { excluded_features: [] }, error: null }, print_hub: { data: [], error: null },
    print_station: { data: [], error: null } };
  const db = fakeDb({
    rpc: {
      print_hub_rename: () => ({ data: [{ id: HUB }], error: null }),
      print_hub_unpair: () => ({ data: [{ id: HUB }], error: null }),
      print_hub_revoke_credentials: () => ({ data: 1, error: null }),
      print_station_assign_hub: () => ({ data: [{ id: STATION }], error: null }),
    },
    tables: { ...baseTables, print_hub_credential: { data: [], error: null } },
  });
  const post = async (action, body) => {
    const res = response();
    await createPrintStationsAdminHandler({ db, getContext: ctx })({ method: 'POST', query: { action }, headers: {}, body }, res);
    return res;
  };
  assert.equal((await post('hub-rename', { hubId: HUB, name: '  Front desk  ', tenantId: OTHER_TENANT })).statusCode, 200);
  assert.deepEqual(db.calls.find(c => c[1] === 'print_hub_rename')[2], { p_tenant: TENANT, p_hub: HUB, p_name: 'Front desk', p_actor: 'tenant_user:u1' });
  assert.equal((await post('hub-rename', { hubId: HUB, name: '   ' })).statusCode, 400);
  assert.equal((await post('hub-unpair', { hubId: HUB })).statusCode, 200);
  assert.equal(db.calls.find(c => c[1] === 'print_hub_unpair')[2].p_tenant, TENANT);
  const revoked = await post('hub-revoke', { hubId: HUB });
  assert.equal(revoked.statusCode, 200);
  assert.equal(revoked.body.data.revoked, 1);

  // No active credential -> refused before the assignment RPC runs.
  const blocked = await post('station-assign-hub', { stationId: STATION, hubId: HUB });
  assert.equal(blocked.statusCode, 409);
  assert.equal(blocked.body.code, 'HUB_REVOKED');
  assert.ok(!db.calls.some(c => c[1] === 'print_station_assign_hub'));

  // Clearing the hub never needs a credential check.
  const cleared = await post('station-assign-hub', { stationId: STATION, hubId: null });
  assert.notEqual(cleared.statusCode, 409);
  assert.equal(db.calls.find(c => c[1] === 'print_station_assign_hub')[2].p_hub, null);
});

test('staff realtime token: tenant + event scoped, short-lived, capability-gated, 503/404 fail closed', async () => {
  const env = { SUPABASE_JWT_SECRET: 'jwt-secret', SUPABASE_URL: 'https://proj.supabase.co', VITE_SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_KEY: 'service-key' };
  const eventTable = (state) => ({ data: state.filters.some(f => f[0] === 'eq' && f[1] === 'tenant_id' && f[2] === TENANT) ? { title: 'Conf' } : null, error: null });
  const db = fakeDb({ tables: { event: eventTable, role: { data: { excluded_features: [] }, error: null } } });

  // Check-in screen (events.event-checkin is enforced by the check-in endpoint before handleGet).
  const print = createCheckinPrint({ db, env });
  const res = response();
  await print.handleGet('print-realtime-token', { query: { eventId: EVENT, eventType: 'simple' } }, res, { ...context, tenantId: TENANT });
  assert.equal(res.statusCode, 200);
  const data = res.body.data;
  assert.equal(data.supabaseUrl, 'https://proj.supabase.co');
  assert.deepEqual(data.subscription, { schema: 'public', table: 'print_staff_signal', event: 'INSERT', filter: `event_id=eq.${EVENT}` });
  assert.ok(!JSON.stringify(res.body).includes('service-key'));
  const claims = verifyHs256Jwt(data.accessToken, 'jwt-secret');
  assert.equal(claims.role, 'print_staff');
  assert.equal(claims.tenant_id, TENANT);
  assert.equal(claims.event_type, 'simple');
  assert.equal(claims.event_id, EVENT);
  assert.equal(claims.sub, 'print_staff:tenant_user:u1');
  assert.ok(claims.exp - claims.iat <= 300);

  // Another tenant's event, malformed scope, missing configuration.
  const foreign = response();
  await print.handleGet('print-realtime-token', { query: { eventId: EVENT, eventType: 'simple' } }, foreign, { tenantId: OTHER_TENANT });
  assert.equal(foreign.statusCode, 404);
  const bad = response();
  await print.handleGet('print-realtime-token', { query: { eventId: 'x', eventType: 'simple' } }, bad, context);
  assert.equal(bad.statusCode, 400);
  const off = response();
  await createCheckinPrint({ db, env: {} }).handleGet('print-realtime-token', { query: { eventId: EVENT, eventType: 'simple' } }, off, context);
  assert.equal(off.statusCode, 503);
  assert.equal(off.body.code, 'REALTIME_UNAVAILABLE');

  // Print Stations page: same token shape, behind the events.print-stations capability.
  const admin = response();
  await createPrintStationsAdminHandler({ db, env, getContext: async () => ({ isAuthenticated: true, tenantId: TENANT, roleId: 'r1', memberId: 'm1' }) })(
    { method: 'GET', query: { action: 'realtime-token', eventId: EVENT, eventType: 'simple' }, headers: {} }, admin);
  assert.equal(admin.statusCode, 200);
  assert.equal(verifyHs256Jwt(admin.body.data.accessToken, 'jwt-secret').scope, 'admin');
  const excludedDb = fakeDb({ tables: { event: eventTable, role: { data: { excluded_features: ['events.print-stations'] }, error: null } } });
  const denied = response();
  await createPrintStationsAdminHandler({ db: excludedDb, env, getContext: async () => ({ isAuthenticated: true, tenantId: TENANT, roleId: 'r1' }) })(
    { method: 'GET', query: { action: 'realtime-token', eventId: EVENT, eventType: 'simple' }, headers: {} }, denied);
  assert.equal(denied.statusCode, 403);
});
