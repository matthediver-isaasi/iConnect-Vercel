import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import sharp from 'sharp';
import jsQR from 'jsqr';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { simpleId, complexId, bookingId, complexBookingId, otherBookingId } from '../../tests/fixtures/conference.mjs';
import { renderBadge } from '../../shared/badgeRenderer/index.js';
import { delegateBadgeFixture as fixture, templateId } from '../../tests/fixtures/delegateBadge.mjs';
import { ensureComplexSessionTokens as realEnsureComplexSessionTokens } from './checkinService.js';

const directory = await mkdtemp(new URL('../../tests/.delegate-badge-', import.meta.url));
after(() => rm(directory, { recursive: true, force: true }));
const output = await build({
  stdin: { contents: `export {default} from './api/mobile/conference/index.js';
    export {badgeReadOnlyDatabase} from './api/_lib/delegateBadgePreview.js';`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm', packages: 'external',
  plugins: [{ name: 'no-operational-services', setup(p) {
    p.onResolve({ filter: /\/(database|session|checkinService)\.js$/ },
      a => ({ path: a.path.match(/([^/]+)\.js$/)[1], namespace: 'isolated' }));
    p.onResolve({ filter: /\/delegateBadgeRender\.js$/ },
      () => ({ path: new URL('./delegateBadgeRender.js', import.meta.url).href, external: true }));
    p.onResolve({ filter: /\/cmsPopupAudience\.js$/ },
      () => ({ path: new URL('./cmsPopupAudience.js', import.meta.url).href, external: true }));
    p.onLoad({ filter: /.*/, namespace: 'isolated' }, a => ({ loader: 'js', contents: {
      database: 'export const supabase=null;',
      session: 'export const getSession=async()=>null,getSessionMember=async()=>null,getSessionTenantUser=async()=>null;',
      checkinService: `const forbidden=()=>{throw new Error('Operational call forbidden');};
        export const ensureBookingToken=forbidden,ensureComplexSessionTokens=forbidden,
        buildCheckinUrl=forbidden;`,
    }[a.path] }));
  } }],
});
const bundle = `${directory}/bundle.mjs`;
await writeFile(bundle, output.outputFiles[0].text);
const { default: handler, badgeReadOnlyDatabase } = await import(bundle);
async function request(f, extra = {}, method = 'GET') {
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  await handler({ method, headers: {}, query: { action: 'badge-preview', eventType: f.type, bookingId: f.id, ...extra } }, res, f.deps);
  assert.match(res.headers['Cache-Control'], /private.*no-store/);
  return res;
}
async function decode(base64) {
  const { data, info } = await sharp(Buffer.from(base64, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data;
}
test('simple and complex complete PNGs scan to the exact Conference booking identity without operational effects', async () => {
  for (const type of ['simple', 'complex']) {
    const f = fixture(type);
    const before = structuredClone(f.tables);
    const res = await request(f);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.status, 'ready', JSON.stringify(res.body));
    const d = res.body.data;
    assert.equal(d.eventId, f.eventId); assert.equal(d.bookingId, f.id);
    assert.equal(d.image.widthMm, 86); assert.equal(d.image.heightMm, 120);
    assert.equal(await decode(d.image.base64), type === 'simple' ? 'simple-existing-token' : 'synthetic-complex-booking-qr-v1');
    assert.equal(Date.parse(d.expiresAt) - Date.parse(d.generatedAt), 60000);
    const pixel = await sharp(Buffer.from(d.image.base64, 'base64')).extract({ left: 2, top: 2, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
    assert.deepEqual([...pixel], [34, 68, 204], 'preprinted branding included');
    assert.deepEqual(f.tables, before); assert.deepEqual(f.prepared, []);
    assert.ok(f.rpcCalls.every(name => name === 'complex_booking_qr_ready'));
    assert.equal(f.calls.some(c => /print_job|print_station|attendance|payment|email/.test(c.table)), false);
    assert.doesNotMatch(JSON.stringify(d), /attendee_email|printer|previewKey|render_payload|provider_secret|displayName|must-never-leak/);
  }
});
test('the same authoritative payload differs from variable-only physical output', async () => {
  const f = fixture(); let payload;
  f.deps.renderDelegateBadge = async p => { payload = p; return (await renderBadge(p, { format: 'png', target: 'preview', dpi: 150 })).body; };
  const res = await request(f);
  const print = await renderBadge(payload, { format: 'png', target: 'print', dpi: 150 });
  assert.notDeepEqual(Buffer.from(res.body.data.image.base64, 'base64'), print.body);
  assert.equal(payload.values.qr_code, 'simple-existing-token');
  assert.equal(payload.values.full_name, 'Ada Delegate');
  assert.equal(payload.values.job_title, 'Clinical Scientist');
  assert.equal(payload.values.organisation, 'Synthetic Research Institute');
});
test('old readiness never reads legacy complex session identities, and missing tokens never use placeholders or prepare', async () => {
  for (const type of ['simple', 'complex']) {
    for (const ready of [true, false]) {
      const f = fixture(type); f.ready = ready;
      f.tables.booking[0].check_in_token = null;
      f.tables.complex_event_booking_checkin = [];
      const res = await request(f);
      assert.equal(res.body.data.status, ready ? 'preparation_required' : 'unsupported');
      assert.deepEqual(f.prepared, []);
      assert.equal(f.calls.some(c => c.table === 'complex_event_session_checkin'), false);
    }
  }
});
test('missing, deleted, unpublished, disabled and ambiguous layouts have explicit statuses', async () => {
  for (const [change, expected] of [
    [f => { f.tables.event_badge_print_settings[0].default_template_id = null; }, 'not_configured'],
    [f => { f.tables.badge_template = []; }, 'not_configured'],
    [f => { f.tables.badge_template[0].current_version = null; }, 'not_configured'],
    [f => { f.tables.badge_template[0].archived_at = '2026-05-12T08:00:00Z'; }, 'not_configured'],
    [f => { f.tables.event_badge_print_settings[0].enabled = false; }, 'disabled'],
    [f => { f.tables.booking[0].badge = false; }, 'disabled'],
    [f => { f.tables.badge_template_version[0].definition.elements = []; }, 'ambiguous'],
    [f => { const e = f.tables.badge_template_version[0].definition.elements; e.push({ ...e.find(e => e.type === 'qr'), id: 'second-qr' }); }, 'ambiguous'],
  ]) {
    const f = fixture(); change(f);
    const res = await request(f);
    assert.equal(res.statusCode, 200); assert.equal(res.body.data.status, expected);
    assert.equal(res.body.data.image, undefined);
  }
});
test('published conditions select the QR server-side; conflicting applicable variants are rejected', async () => {
  const f = fixture();
  const elements = f.tables.badge_template_version[0].definition.elements;
  const qr = elements.find(e => e.type === 'qr');
  qr.condition = { match: 'all', rules: [{ field: 'registration_type', operator: 'equals', value: 'Delegate' }] };
  elements.push({ ...qr, id: 'speaker-qr', condition: { match: 'all', rules: [{ field: 'registration_type', operator: 'equals', value: 'Speaker' }] } });
  assert.equal((await request(f)).body.data.status, 'ready');
  elements.at(-1).condition = qr.condition;
  assert.equal((await request(f)).body.data.status, 'ambiguous');
});
test('required private template assets use integrity-checked bytes, not remote URLs', async () => {
  const f = fixture();
  const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#ff9900' } }).png().toBuffer();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const id = '40000000-0000-4000-8000-000000000001';
  f.tables.badge_template_version[0].definition.background = { asset_id: id, asset_sha256: sha256 };
  f.tables.badge_template_asset = [{ id, tenant_id: f.member.tenant_id, sha256, mime_type: 'image/png', content_base64: bytes.toString('base64'),
    width: 10, height: 10, byte_size: bytes.length }];
  assert.equal((await request(f)).body.data.status, 'ready');
  f.tables.badge_template_asset[0].content_base64 = 'aW52YWxpZA==';
  const failure = await request(f);
  assert.equal(failure.statusCode, 503);
  assert.equal(failure.body.data.code, 'BADGE_TEMPLATE_INVALID');
});
test('foreign, purchaser-only, cancelled, revoked and wrong-tenant/event registrations cannot render', async () => {
  for (const type of ['simple', 'complex']) for (const [change, code] of [
    [f => { f.session = null; }, 401],
    [f => { f.tables.role[0].excluded_features.push('events.my-tickets'); }, 403],
    [f => { f.tables[type === 'simple' ? 'booking' : 'complex_event_booking'][0].attendee_email = 'another@example.invalid'; }, 404],
    [f => { f.tables[type === 'simple' ? 'booking' : 'complex_event_booking'][0].status = 'cancelled'; }, 404],
    [f => { f.tables[type === 'simple' ? 'event' : 'complex_event'][0].tenant_id = 'foreign'; }, 404],
  ]) {
    const f = fixture(type); change(f);
    f.deps.renderDelegateBadge = () => assert.fail('Must not render denied badge');
    assert.equal((await request(f)).statusCode, code);
  }
});
test('unknown assertions/repeated query parameters and invalid IDs are rejected', async () => {
  for (const extra of [{ email: 'forged@example.invalid' }, { eventId: simpleId }, { stationId: templateId },
    { bookingId: [bookingId, otherBookingId] }, { bookingId: 'bad' }, { eventType: 'other' }]) {
    assert.equal((await request(fixture(), extra)).statusCode, 400);
  }
});
test('multiple owned bookings bind to the requested attendee only', async () => {
  const f = fixture();
  f.tables.booking.push({ ...f.tables.booking[0], id: otherBookingId, check_in_token: 'second-owned-identity' });
  const res = await request(f, { bookingId: otherBookingId });
  assert.equal(res.body.data.bookingId, otherBookingId);
  assert.equal(await decode(res.body.data.image.base64), 'second-owned-identity');
});
test('cancellation, transfer, role/session revocation, template and allocation races discard all rendered bytes', async () => {
  for (const mutate of [
    f => { f.tables.booking[0].status = 'cancelled'; },
    f => { f.tables.booking[0].attendee_email = 'new-owner@example.invalid'; },
    f => { f.tables.booking[0].check_in_token = 'replacement'; },
    f => { f.tables.booking[0].attendee_job_title = 'Changed details'; },
    f => { f.tables.role[0].excluded_features.push('events.my-tickets'); },
    f => { f.session = null; },
    f => { f.tables.badge_template[0].current_version = 2; },
    f => { f.tables.badge_template_version[0].definition.background = { color: '#112233' }; },
    f => { f.tables.event_badge_print_settings[0].enabled = false; },
  ]) {
    const f = fixture();
    const render = f.deps.renderDelegateBadge;
    f.deps.renderDelegateBadge = async payload => { const bytes = await render(payload); mutate(f); return bytes; };
    const res = await request(f);
    assert.ok([401, 403, 404, 409].includes(res.statusCode), JSON.stringify(res.body));
    assert.equal(res.body.data, undefined);
  }
  const f = fixture('complex');
  const render = f.deps.renderDelegateBadge;
  f.deps.renderDelegateBadge = async payload => {
    const bytes = await render(payload);
    f.tables.complex_event_ticket_class.find(t => t.id === 'a-tue').valid_days = ['2026-05-11'];
    return bytes;
  };
  assert.equal((await request(f)).statusCode, 409);
});
test('renderer failure, invalid images, output oversize and deadline have stable private unavailable outcomes', async () => {
  for (const [render, code] of [
    [async () => { throw new Error('SECRET PROVIDER DUMP'); }, 'BADGE_RENDERER_UNAVAILABLE'],
    [async () => Buffer.from('invalid'), 'BADGE_RENDERER_UNAVAILABLE'],
    [async () => Buffer.alloc(2097153), 'BADGE_LIMIT_EXCEEDED'],
    [async () => { throw Object.assign(new Error('timeout'), { badgeCode: 'BADGE_RENDER_TIMEOUT' }); }, 'BADGE_RENDER_TIMEOUT'],
  ]) {
    const f = fixture(); f.deps.renderDelegateBadge = render;
    const res = await request(f);
    assert.equal(res.statusCode, 503); assert.equal(res.body.data.code, code);
    assert.doesNotMatch(JSON.stringify(res.body), /SECRET|PROVIDER|DUMP/);
  }
});
test('badge request deadline returns no image and fences late rendering', async () => {
  const f = fixture(); f.deps.badgeDeadlineMs = 15;
  f.deps.renderDelegateBadge = () => new Promise(resolve => setTimeout(() => resolve(Buffer.from('late')), 40));
  const res = await request(f);
  assert.equal(res.statusCode, 503); assert.equal(res.body.code, 'CONFERENCE_UNAVAILABLE');
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(res.body.data, undefined);
});
test('unready complex servers do not depend on the booking identity table', async () => {
  const f = fixture('complex'); f.ready = false; f.fail = 'complex_event_booking_checkin';
  const res = await request(f);
  assert.equal(res.body.data.status, 'unsupported');
  assert.equal(f.calls.some(c => c.table === 'complex_event_booking_checkin'), false);
});
test('online and QR-disabled registrations never render while station-only defaults are not chosen', async () => {
  for (const change of [
    f => { f.tables.event[0].is_online = true; },
    f => { f.tables.event[0].qr_on_confirmation = false; },
  ]) {
    const f = fixture(); change(f);
    assert.equal((await request(f)).body.code, 'CONFERENCE_TICKET_INELIGIBLE');
  }
  const f = fixture(); f.tables.event_badge_print_settings = [];
  f.tables.print_station = [{ badge_template_id: templateId, enabled: true }];
  assert.equal((await request(f)).body.data.status, 'not_configured');
  assert.equal(f.calls.some(c => c.table === 'print_station'), false);
});
test('source image pixel bombs are rejected before rendering', async () => {
  const f = fixture();
  const bytes = await sharp({ create: { width: 3000, height: 3000, channels: 3, background: '#ff9900' } }).png().toBuffer();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const id = '40000000-0000-4000-8000-000000000002';
  f.tables.badge_template_version[0].definition.background = { asset_id: id, asset_sha256: sha256 };
  f.tables.badge_template_asset = [{ id, tenant_id: f.member.tenant_id, sha256, mime_type: 'image/png', content_base64: bytes.toString('base64'),
    width: 3000, height: 3000, byte_size: bytes.length }];
  f.deps.renderDelegateBadge = () => assert.fail('Pixel bomb must not render');
  const res = await request(f);
  assert.equal(res.statusCode, 503);
  assert.ok(['BADGE_LIMIT_EXCEEDED', 'BADGE_RENDERER_UNAVAILABLE'].includes(res.body.data.code));
});
test('source has no staff endpoint dispatch and the render adapter rejects all writes', async () => {
  const source = await readFile(new URL('./delegateBadgePreview.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /ensureBookingToken|ensureComplexBookingToken|enqueueFirst|previewBadgeForResolved|print_job_create|markCheckin/);
  const db = badgeReadOnlyDatabase({ from() { return { select() { return this; }, insert() { assert.fail('Write reached database'); } }; },
    rpc() { assert.fail('Write RPC reached database'); } });
  for (const operation of ['insert', 'update', 'upsert', 'delete']) assert.throws(() => db.from('booking').select('*')[operation]({}), /forbidden/);
  for (const rpc of ['complex_booking_qr_prepare', 'print_job_create', 'checkin_mark', 'send_email', 'booking_create', 'payment_create']) {
    assert.throws(() => db.rpc(rpc, {}), /forbidden/);
  }
  for (const table of ['print_job', 'print_station', 'payment', 'email', 'complex_event_session_checkin']) {
    assert.throws(() => db.from(table), /forbidden/);
  }
});
test('read-only adapter supports actual Supabase builder and applies abort only after select', async () => {
  const controller = new AbortController(); let reads = 0;
  const client = createClient('https://synthetic.example.invalid', 'synthetic-public-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (_url, options) => {
      reads++; assert.equal(options.method, 'GET'); assert.equal(options.signal, controller.signal);
      return new Response('[]', { headers: { 'Content-Type': 'application/json' } });
    } },
  });
  const db = badgeReadOnlyDatabase(client, controller.signal);
  const result = await db.from('booking').select('id').eq('tenant_id', 'synthetic-tenant');
  assert.equal(result.error, null); assert.deepEqual(result.data, []); assert.equal(reads, 1);
  assert.throws(() => db.from('booking').insert({}), /forbidden/);
});
test('mobile handoff fixtures are complete synthetic PNGs with exact bindings and scannable identities', async () => {
  const root = new URL('../../mobile/contracts/delegate-badge-preview-v1/', import.meta.url);
  for (const type of ['simple', 'complex']) {
    if (process.env.UPDATE_DELEGATE_BADGE_FIXTURES === '1') {
      const actual = (await request(fixture(type))).body;
      assert.equal(actual.data.status, 'ready');
      actual.data.generatedAt = '2026-05-12T09:30:00.000Z';
      actual.data.expiresAt = '2026-05-12T09:31:00.000Z';
      actual.data.freshnessId = `synthetic-${type}-fixture`;
      await writeFile(new URL(`${type}-ready.json`, root), JSON.stringify(actual, null, 2) + '\n');
      await writeFile(new URL(`${type}.png`, root), Buffer.from(actual.data.image.base64, 'base64'));
    }
    const { data } = JSON.parse(await readFile(new URL(`${type}-ready.json`, root), 'utf8'));
    assert.equal(data.status, 'ready'); assert.equal(data.eventType, type);
    assert.equal(data.bookingId, type === 'simple' ? bookingId : complexBookingId);
    assert.equal(await decode(data.image.base64), type === 'simple' ? 'simple-existing-token' : 'synthetic-complex-booking-qr-v1');
    assert.deepEqual(await readFile(new URL(`${type}.png`, root)), Buffer.from(data.image.base64, 'base64'));
  }
  const errors = JSON.parse(await readFile(new URL('outcomes.json', root), 'utf8'));
  assert.equal(errors.length, 16);
  assert.ok(errors.every(e => !e.body.data?.image));
});
test('ticketless complex booking returns preparation_required before prepare-ticket and renders ready badge afterwards', async () => {
  const f = fixture('complex');
  const preparedBookingToken = 'b'.repeat(48);
  f.tables.complex_event_booking[0].ticket_class_id = null;
  f.tables.complex_event_booking_checkin = [];
  f.tables.complex_event_session_checkin = [];
  f.deps.ensureComplex = realEnsureComplexSessionTokens;
  f.db.rpc = async (name, args) => {
    f.rpcCalls.push(name);
    if (name === 'complex_booking_qr_ready') return { data: true, error: null };
    if (name === 'complex_booking_qr_prepare') {
      assert.deepEqual(args, { p_tenant: f.member.tenant_id, p_booking: complexBookingId });
      if (!f.tables.complex_event_booking_checkin.length) {
        f.tables.complex_event_booking_checkin.push({
          id: 'arrival-ticketless', tenant_id: f.member.tenant_id,
          complex_event_id: complexId, booking_id: complexBookingId, token: preparedBookingToken,
        });
      }
      return { data: preparedBookingToken, error: null };
    }
    throw new Error(`Unexpected RPC: ${name}`);
  };

  const before = await request(f);
  assert.equal(before.statusCode, 200);
  assert.equal(before.body.data.status, 'preparation_required');
  assert.equal(f.tables.complex_event_booking_checkin.length, 0);
  assert.equal(f.tables.complex_event_session_checkin.length, 0);

  const prepareRes = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  await handler(
    { method: 'POST', headers: {}, query: {}, body: { action: 'prepare-ticket', eventType: 'complex', bookingId: complexBookingId } },
    prepareRes,
    f.deps,
  );
  assert.equal(prepareRes.statusCode, 200, JSON.stringify(prepareRes.body));
  assert.equal(prepareRes.body.data.bookingTickets[0].qr.status, 'ready');
  assert.equal(prepareRes.body.data.bookingTickets[0].qr.payload, preparedBookingToken);
  assert.ok(prepareRes.body.data.tickets.length > 0);
  assert.ok(prepareRes.body.data.tickets.every(t => t.qr.status === 'ready'));

  const after = await request(f);
  assert.equal(after.statusCode, 200, JSON.stringify(after.body));
  assert.equal(after.body.data.status, 'ready');
  assert.equal(await decode(after.body.data.image.base64), preparedBookingToken);
});
