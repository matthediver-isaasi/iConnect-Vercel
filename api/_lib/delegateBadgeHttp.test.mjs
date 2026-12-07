import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Duplex } from 'node:stream';
import express from 'express';
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { delegateBadgeFixture } from '../../tests/fixtures/delegateBadge.mjs';

// Keep the real session parser, durable fences, member reader, Conference
// handler, query adaptation, badge authority and renderer. Only provider I/O
// and operational services are replaced. No credentials or listening sockets.
const directory = await mkdtemp(new URL('../../tests/.badge-http-', import.meta.url));
after(() => rm(directory, { recursive: true, force: true }));
const output = await build({
  stdin: { contents: `export {default as handler} from './api/mobile/conference/index.js';
    export {adaptRequest} from './server/vercel-api-adapter.ts';
    export {setDatabase} from './api/_lib/database.js';`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm', packages: 'external',
  plugins: [{ name: 'synthetic-providers-only', setup(p) {
    p.onResolve({ filter: /\/database\.js$/ }, () => ({ path: 'database', namespace: 'isolated' }));
    p.onResolve({ filter: /\/checkinService\.js$/ }, () => ({ path: 'checkin', namespace: 'isolated' }));
    for (const name of ['delegateBadgeRender', 'cmsPopupAudience']) {
      p.onResolve({ filter: new RegExp(`/${name}\\.js$`) },
        () => ({ path: new URL(`./${name}.js`, import.meta.url).href, external: true }));
    }
    p.onLoad({ filter: /.*/, namespace: 'isolated' }, a => ({ loader: 'js', contents: a.path === 'database'
      ? 'export let supabase; export function setDatabase(db) { supabase=db; }'
      : `const forbidden=()=>{throw new Error('Operational service forbidden');};
         export const ensureBookingToken=forbidden,ensureComplexSessionTokens=forbidden,buildCheckinUrl=forbidden;` }));
  } }],
});
await writeFile(`${directory}/bundle.mjs`, output.outputFiles[0].text);
const { handler, adaptRequest, setDatabase } = await import(`${directory}/bundle.mjs`);
const token = 'synthetic-bearer-session-only-not-a-live-credential';

function fixture(type = 'complex') {
  const f = delegateBadgeFixture(type);
  f.tables.member = [f.member];
  f.tables.session = [{ sid: token, expire: '2099-01-01T00:00:00Z',
    sess: { userType: 'member', memberId: f.member.id, tenantId: f.member.tenant_id, authMethod: 'bearer' } }];
  f.sessionCleanup = [];
  const rpc = f.db.rpc;
  f.db.rpc = async (name, args) => {
    if (name === 'training_speaker_ids') {
      f.rpcCalls.push(name);
      return { data: [], error: null };
    }
    if (name === 'session_survey_ready') {
      f.rpcCalls.push(name);
      return { data: false, error: null };
    }
    return rpc(name, args);
  };
  const from = f.db.from.bind(f.db);
  f.db.from = table => {
    const q = from(table);
    const select = q.select;
    // This in-memory provider has no relation joins. The synthetic member has
    // direct tenant authority; preserve the '*' fields for the real reader.
    q.select = columns => select(columns === '*, organization:organization_id(tenant_id)' ? '*' : columns);
    if (table === 'session') q.delete = () => ({
      async eq(key, value) {
        assert.equal(key, 'sid'); assert.equal(value, token);
        f.sessionCleanup.push('session-only');
        f.tables.session = [];
        return { error: null };
      },
    });
    return q; // every other mutation method is absent
  };
  return f;
}

// Feed actual bodyless HTTP bytes through Node's HTTP parser over a memory
// duplex. No fetch/request/connect/listen override and no isolation exception.
async function request(f, query = `action=badge-preview&eventType=${f.type}&bookingId=${f.id}`, authorization = `Bearer ${token}`) {
  setDatabase(f.db);
  const before = structuredClone(f.tables);
  const app = express();
  app.get('/api/mobile/conference', async (req, res) => {
    assert.ok(req instanceof http.IncomingMessage);
    assert.equal(req.body, undefined);
    const deps = { db: f.db, now: f.deps.now, renderDelegateBadge: f.deps.renderDelegateBadge,
      logConferenceFailure: f.deps.logConferenceFailure };
    // Deliberately no readSession/readMember/readUser overrides.
    await handler(adaptRequest(req, {}), res, deps);
  });
  const server = http.createServer(app);
  const chunks = [];
  const socket = new Duplex({
    read() {},
    write(chunk, _encoding, callback) { chunks.push(Buffer.from(chunk)); callback(); },
  });
  const finished = new Promise((resolve, reject) => {
    socket.on('error', reject);
    socket.on('finish', resolve);
  });
  server.emit('connection', socket);
  socket.push(`GET /api/mobile/conference?${query} HTTP/1.1\r\nHost: synthetic.example.invalid\r\nConnection: close\r\n${authorization === null ? '' : `Authorization: ${authorization}\r\n`}\r\n`);
  await finished;
  socket.destroy();
  const raw = Buffer.concat(chunks).toString();
  const split = raw.indexOf('\r\n\r\n');
  const headers = Object.fromEntries(raw.slice(0, split).split('\r\n').slice(1).map(line => {
    const i = line.indexOf(':'); return [line.slice(0, i).toLowerCase(), line.slice(i + 1).trim()];
  }));
  const status = Number(raw.match(/^HTTP\/1.1 (\d+)/)?.[1]);
  const body = JSON.parse(raw.slice(split + 4));
  assert.match(headers['cache-control'], /private, no-store, must-revalidate/);
  assert.equal(headers.vary, 'Cookie, Authorization, Host');
  assert.match(headers['x-conference-request-id'], /^[0-9a-f-]{36}$/);
  const { session: _beforeSession, member_login_session_revocation: _beforeFence, ...beforeOperational } = before;
  const { session: _afterSession, member_login_session_revocation: _afterFence, ...afterOperational } = f.tables;
  assert.deepEqual(afterOperational, beforeOperational, 'No operational data changed during the GET');
  assert.deepEqual(f.prepared, []);
  const allowedRpc = query.startsWith('action=agenda')
    ? ['complex_booking_qr_ready', 'training_speaker_ids', 'session_survey_ready']
    : ['complex_booking_qr_ready'];
  assert.ok(f.rpcCalls.every(name => allowedRpc.includes(name)));
  assert.equal(f.calls.some(c => /print_job|print_station|attendance|payment|email/.test(c.table)), false);
  return { status, body, headers };
}

test('exact complex and simple bearer GETs return ready through raw HTTP, adapter and real auth', async () => {
  for (const type of ['complex', 'simple']) {
    const f = fixture(type);
    const res = await request(f);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.status, 'ready', JSON.stringify(res.body));
    assert.equal(res.body.data.bookingId, f.id);
    assert.equal(res.body.data.eventId, f.eventId);
    assert.equal(res.body.data.eventType, type);
    assert.equal(res.body.data.delegateBadgePreviewV1, true);
    assert.equal(res.body.data.image.mimeType, 'image/png');
    assert.ok(res.body.data.image.base64.length > 0);
    assert.ok(f.calls.filter(c => c.table === 'session').length >= 3, 'Authentication is repeated before image disclosure');
    assert.ok(f.calls.some(c => c.table === 'member_login_session_revocation'));
    assert.deepEqual(f.sessionCleanup, []);
  }
});

test('HTTP duplicates, missing/malformed scope, unknown actions and extra assertions stay invalid', async () => {
  const f = fixture();
  const valid = `action=badge-preview&eventType=complex&bookingId=${f.id}`;
  for (const query of [
    'action=badge-preview', `action=badge-preview&bookingId=${f.id}`,
    'action=badge-preview&eventType=complex', valid.replace(f.id, ''),
    valid.replace('eventType=complex', 'eventType='),
    valid.replace(f.id, 'not-a-uuid'), valid.replace('eventType=complex', 'eventType=other'),
    `${valid}&bookingId=${f.id}`, `${valid}&eventType=complex`, `${valid}&action=badge-preview`,
    `${valid}&eventId=${f.eventId}`, `${valid}&email=forged%40example.invalid`,
    `${valid}&stationId=x`, `${valid}&tenantId=x`, `${valid}&qr=x`,
    valid.replace('action=badge-preview', 'action=unknown'),
    valid.replace('eventType=complex', 'eventType%5B%5D=complex'),
  ]) {
    const res = await request(f, query);
    assert.equal(res.status, 400, query);
    assert.equal(res.body.code, 'CONFERENCE_INVALID_REQUEST');
    assert.equal(res.body.data, undefined);
  }
});

test('agenda still requires eventId, not bookingId, through the same HTTP boundary', async () => {
  const f = fixture('simple');
  for (const suffix of ['', `&bookingId=${f.id}`, '&eventId=bad', `&eventId=${f.eventId}&eventId=${f.eventId}`]) {
    const res = await request(f, `action=agenda&eventType=simple${suffix}`);
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'CONFERENCE_INVALID_REQUEST');
  }
  assert.equal((await request(f, `action=agenda&eventType=simple&eventId=${f.eventId}`)).status, 200);
});

test('prepared, missing configuration and renderer-unavailable HTTP outcomes are not invalid requests', async () => {
  for (const type of ['complex', 'simple']) for (const [change, status, state, code] of [
    [f => { f.tables.booking[0].check_in_token = null; f.tables.complex_event_booking_checkin = []; },
      200, 'preparation_required', 'BADGE_PREPARATION_REQUIRED'],
    [f => { f.tables.event_badge_print_settings = []; }, 200, 'not_configured', 'BADGE_NOT_CONFIGURED'],
    [f => { f.deps.renderDelegateBadge = async () => { throw new Error('Synthetic unavailable'); }; },
      503, 'unavailable', 'BADGE_RENDERER_UNAVAILABLE'],
  ]) {
    const f = fixture(type); change(f);
    const res = await request(f);
    assert.equal(res.status, status); assert.equal(res.body.data.status, state);
    assert.equal(res.body.data.code, code); assert.equal(res.body.data.image, undefined);
  }
});

test('real bearer session eligibility rejects absent, missing, expired, revoked and cookie-only sessions', async () => {
  for (const [change, header] of [
    [() => {}, null], [() => {}, 'Bearer '], [() => {}, 'Basic synthetic'],
    [() => {}, 'Bearer unknown-synthetic-session'],
    [f => { f.tables.session = []; }, `Bearer ${token}`],
    [f => { f.tables.session[0].expire = '2000-01-01T00:00:00Z'; }, `Bearer ${token}`],
    [f => { f.tables.member_login_session_revocation = [{ member_id: f.member.id, generation: 1 }]; }, `Bearer ${token}`],
    [f => { f.tables.session[0].sess.authMethod = 'cookie'; }, `Bearer ${token}`],
  ]) {
    const f = fixture(); change(f);
    const res = await request(f, undefined, header);
    assert.equal(res.status, 401); assert.equal(res.body.code, 'AUTHENTICATION_REQUIRED');
    assert.equal(res.body.data, undefined);
  }
});

test('real authenticated ownership/access denies foreign, purchaser-only, cancelled, transferred and ineligible badges', async () => {
  for (const type of ['complex', 'simple']) for (const [change, status] of [
    [f => { f.tables.session[0].sess.tenantId = 'foreign'; }, 403],
    [(_f, b) => { b.tenant_id = 'foreign'; }, 404],
    [(f, b) => { b.member_id = f.member.id; b.attendee_email = 'other@example.invalid'; }, 404],
    [(_f, b) => { b.status = 'cancelled'; }, 404],
    [(_f, b) => { b.status = 'transferred'; }, 404],
    [f => { f.tables.role[0].excluded_features.push('events.my-tickets'); }, 403],
    [f => { f.tables[type === 'complex' ? 'complex_event' : 'event'][0].is_online = true; }, 409],
  ]) {
    const f = fixture(type); change(f, f.tables[type === 'complex' ? 'complex_event_booking' : 'booking'][0]);
    f.deps.renderDelegateBadge = () => assert.fail('Denied request must not render');
    assert.equal((await request(f)).status, status);
  }
});

test('post-render real session revocation and expiry discard image bytes', async () => {
  for (const type of ['complex', 'simple']) for (const revoke of [
    f => { f.tables.session = []; },
    f => { f.tables.session[0].expire = '2000-01-01T00:00:00Z'; },
    f => { f.tables.member_login_session_revocation = [{ member_id: f.member.id, generation: 1 }]; },
  ]) {
    const f = fixture(type);
    const render = f.deps.renderDelegateBadge;
    f.deps.renderDelegateBadge = async payload => {
      const bytes = await render(payload);
      revoke(f);
      return bytes;
    };
    // The change below is a simulated concurrent auth event, not a GET write.
    // Snapshot assertions allow only these auth tables to change.
    const res = await request(f);
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'AUTHENTICATION_REQUIRED');
    assert.equal(res.body.data, undefined);
  }
});
