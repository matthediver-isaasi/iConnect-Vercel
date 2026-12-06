import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { defaultBadgeDefinition, BADGE_RENDER_VERSION } from '../../shared/badgeRenderer/index.js';

// The role-visibility module primes a DB overlay at import; tests use the
// hardcoded hierarchy only and must not reach the network.
process.env.ROLE_ACCESS_OVERLAY_SKIP_PRIME = '1';
const { __setRoleAccessOverlayForTests } = await import('./roleVisibility.js');
const { createBadgeTemplatesHandler, definitionSha256 } = await import('./badgeTemplatesApi.js');
const { resolveBadgeFieldsForAttendee, formatBadgeEventDate, PREVIEW_PLACEHOLDER_TOKEN } = await import('./badgeFieldResolver.js');

__setRoleAccessOverlayForTests([]);

const TENANT_A = '00000000-0000-4000-8000-00000000000a';
const TENANT_B = '00000000-0000-4000-8000-00000000000b';
const ROLE_A = '00000000-0000-4000-8000-0000000000a1';
const ROLE_B = '00000000-0000-4000-8000-0000000000b1';
const ROLE_LIMITED = '00000000-0000-4000-8000-0000000000a2';

// Minimal in-memory PostgREST-like client. Records every write so tests can
// prove the API never updates or deletes published versions.
function fakeDb(seed = {}) {
  const tables = Object.fromEntries(Object.entries(seed).map(([name, rows]) => [name, rows.map(row => ({ ...row }))]));
  const writes = [];
  const rows = name => (tables[name] ||= []);
  function builder(name) {
    const filters = [];
    let mode = 'select', payload = null, orders = [], limit = null;
    const api = {
      select() { return api; },
      eq(col, value) { filters.push(row => String(row[col]) === String(value)); return api; },
      neq(col, value) { filters.push(row => String(row[col]) !== String(value)); return api; },
      in(col, values) { filters.push(row => values.map(String).includes(String(row[col]))); return api; },
      is(col, value) { filters.push(row => (row[col] ?? null) === value); return api; },
      not(col, op, value) { filters.push(row => (row[col] ?? null) !== value); return api; },
      ilike(col, value) { const v = String(value).toLowerCase().replace(/%/g, ''); filters.push(row => String(row[col] || '').toLowerCase().includes(v)); return api; },
      or() { return api; },
      order(col, { ascending = true } = {}) { orders.push([col, ascending]); return api; },
      limit(n) { limit = n; return api; },
      insert(value) { mode = 'insert'; payload = value; return api; },
      update(value) { mode = 'update'; payload = value; return api; },
      delete() { mode = 'delete'; return api; },
      maybeSingle() { return run('maybe'); },
      single() { return run('single'); },
      then(resolve, reject) { return run('many').then(resolve, reject); },
    };
    async function run(shape) {
      if (mode !== 'select') writes.push({ table: name, mode, payload });
      if (mode === 'insert') {
        const row = { id: randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          draft_revision: 1, current_version: null, archived_at: null, ...payload };
        if (name === 'badge_template_asset' && rows(name).some(r => r.tenant_id === row.tenant_id && r.sha256 === row.sha256)) {
          return { data: null, error: { code: '23505', message: 'duplicate' } };
        }
        rows(name).push(row);
        return { data: { ...row }, error: null };
      }
      let matched = rows(name).filter(row => filters.every(f => f(row)));
      if (mode === 'update') {
        matched.forEach(row => Object.assign(row, payload));
      } else if (mode === 'delete') {
        tables[name] = rows(name).filter(row => !matched.includes(row));
      }
      for (const [col, asc] of [...orders].reverse()) {
        matched = [...matched].sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (asc ? 1 : -1));
      }
      if (limit != null) matched = matched.slice(0, limit);
      const copy = matched.map(row => ({ ...row }));
      if (shape === 'many') return { data: copy, error: null };
      if (shape === 'single' && copy.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'not single' } };
      return { data: copy[0] || null, error: null };
    }
    return api;
  }
  const db = {
    tables, writes,
    from: builder,
    async rpc(fn, args) {
      writes.push({ table: `rpc:${fn}`, mode: 'rpc', payload: args });
      const template = rows('badge_template').find(row => row.id === args.p_template && row.tenant_id === args.p_tenant);
      if (!template) return { data: null, error: { code: 'P0002', message: 'not found' } };
      if (template.draft_revision !== args.p_expected_revision) return { data: null, error: { code: 'PT409', message: 'Changed elsewhere' } };
      if (fn === 'save_badge_template_draft') {
        Object.assign(template, { name: args.p_name, description: args.p_description, draft_definition: args.p_definition,
          draft_revision: template.draft_revision + 1, updated_by: args.p_actor });
        return { data: [{ ...template }], error: null };
      }
      if (fn === 'publish_badge_template') {
        const version = (template.current_version || 0) + 1;
        const row = { id: randomUUID(), tenant_id: args.p_tenant, template_id: template.id, version, name: template.name,
          definition: structuredClone(args.p_definition), definition_sha256: args.p_definition_sha256,
          render_version: args.p_render_version, published_by: args.p_actor, published_at: new Date(Date.now() + version).toISOString() };
        rows('badge_template_version').push(row);
        template.current_version = version;
        return { data: [{ ...row }], error: null };
      }
      return { data: null, error: { message: `unknown rpc ${fn}` } };
    },
  };
  return db;
}

function response() {
  return { headers: {}, code: null, body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(v) { this.code = v; return this; },
    json(v) { this.body = v; return this; },
    send(v) { this.body = v; return this; } };
}

const contexts = {
  a: { isAuthenticated: true, tenantId: TENANT_A, memberId: 'm-a', roleId: ROLE_A, memberExcludedFeatures: [] },
  b: { isAuthenticated: true, tenantId: TENANT_B, memberId: 'm-b', roleId: ROLE_B, memberExcludedFeatures: [] },
  limited: { isAuthenticated: true, tenantId: TENANT_A, memberId: 'm-l', roleId: ROLE_LIMITED, memberExcludedFeatures: [] },
  memberExcluded: { isAuthenticated: true, tenantId: TENANT_A, memberId: 'm-x', roleId: ROLE_A, memberExcludedFeatures: ['events.badge-templates'] },
  tenantUserOnly: { isAuthenticated: true, tenantId: TENANT_A, tenantUserId: 'tu-1', roleId: null },
  crossRole: { isAuthenticated: true, tenantId: TENANT_A, memberId: 'm-c', roleId: ROLE_B, memberExcludedFeatures: [] },
};

function setup(extra = {}) {
  const db = fakeDb({
    role: [
      { id: ROLE_A, tenant_id: TENANT_A, excluded_features: [] },
      { id: ROLE_B, tenant_id: TENANT_B, excluded_features: [] },
      { id: ROLE_LIMITED, tenant_id: TENANT_A, excluded_features: ['events.badge-templates'] },
    ],
    ...extra,
  });
  const resolved = [];
  const resolveAttendee = async input => { resolved.push(input); return { values: { full_name: 'Real Person', qr_code: 'https://x/EventCheckIn?token=t' }, notes: [], attendee: {} }; };
  async function call(who, scope, { method = 'GET', query = {}, body } = {}) {
    const handler = createBadgeTemplatesHandler(scope, { db, getContext: async () => contexts[who], resolveAttendee });
    const res = response();
    await handler({ method, query, body, headers: { 'content-type': 'application/json' } }, res);
    return res;
  }
  return { db, call, resolved };
}

async function createTemplate(call, who = 'a', name = 'Delegate badge') {
  const res = await call(who, 'collection', { method: 'POST', body: { name } });
  assert.equal(res.code, 201, JSON.stringify(res.body));
  return res.body.template;
}

test('capability gate: role exclusions, member exclusions, tenant-user-only and cross-tenant roles are denied', async () => {
  const { call } = setup();
  for (const who of ['limited', 'memberExcluded', 'tenantUserOnly', 'crossRole']) {
    const res = await call(who, 'collection');
    assert.equal(res.code, 403, who);
  }
  const anon = createBadgeTemplatesHandler('collection', { db: fakeDb(), getContext: async () => ({ isAuthenticated: false }) });
  const res = response();
  await anon({ method: 'GET', query: {}, headers: {} }, res);
  assert.equal(res.code, 401);
  assert.equal((await call('a', 'collection')).code, 200);
});

test('tenant isolation: templates, versions, previews and archive are invisible across tenants', async () => {
  const { call } = setup();
  const template = await createTemplate(call, 'a');
  await call('a', 'item', { method: 'POST', query: { id: template.id, action: 'publish' }, body: { expected_revision: 1 } });
  assert.deepEqual((await call('b', 'collection')).body.templates, []);
  assert.equal((await call('a', 'collection')).body.templates.length, 1);
  const attempts = [
    { method: 'GET', query: { id: template.id } },
    { method: 'GET', query: { id: template.id, action: 'version', version: '1' } },
    { method: 'PATCH', query: { id: template.id }, body: { expected_revision: 1, name: 'stolen' } },
    { method: 'POST', query: { id: template.id, action: 'publish' }, body: { expected_revision: 1 } },
    { method: 'POST', query: { id: template.id, action: 'archive' }, body: {} },
    { method: 'POST', query: { id: template.id, action: 'preview' }, body: { format: 'svg' } },
    { method: 'POST', query: { id: template.id, action: 'payload' }, body: { version: 1 } },
  ];
  for (const attempt of attempts) {
    const res = await call('b', 'item', attempt);
    assert.equal(res.code, 404, `${attempt.method} ${attempt.query.action || ''}`);
  }
  const mine = await call('a', 'item', { query: { id: template.id } });
  assert.equal(mine.body.template.name, 'Delegate badge');
  assert.equal(mine.body.template.archived_at, null);
});

test('tenant isolation: images uploaded by another tenant cannot be referenced or downloaded', async () => {
  const { call } = setup();
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#123456' } }).png().toBuffer();
  const upload = await call('b', 'collection', { method: 'POST', query: { action: 'asset' }, body: { filename: 'logo.png', data_base64: png.toString('base64') } });
  assert.equal(upload.code, 201);
  const asset = upload.body.asset;
  assert.equal(asset.sha256, createHash('sha256').update(png).digest('hex'));
  assert.equal((await call('a', 'collection', { query: { action: 'asset', id: asset.id } })).code, 404);
  assert.equal((await call('b', 'collection', { query: { action: 'asset', id: asset.id } })).code, 200);
  const template = await createTemplate(call, 'a');
  const definition = { ...defaultBadgeDefinition(), elements: [{ id: 'logo', type: 'image', x_mm: 5, y_mm: 5, width_mm: 20, height_mm: 10, asset_id: asset.id, asset_sha256: asset.sha256 }] };
  const save = await call('a', 'item', { method: 'PATCH', query: { id: template.id }, body: { expected_revision: 1, definition } });
  assert.equal(save.code, 422);
  const preview = await call('a', 'item', { method: 'POST', query: { id: template.id, action: 'preview' }, body: { definition, format: 'svg' } });
  assert.equal(preview.code, 422);
});

test('rejects non-image uploads', async () => {
  const { call } = setup();
  const res = await call('a', 'collection', { method: 'POST', query: { action: 'asset' }, body: { data_base64: Buffer.from('<svg/>').toString('base64') } });
  assert.equal(res.code, 400);
});

test('publishing creates immutable numbered versions; earlier versions stay retrievable unchanged', async () => {
  const { call, db } = setup();
  const template = await createTemplate(call, 'a');
  const v1 = await call('a', 'item', { method: 'POST', query: { id: template.id, action: 'publish' }, body: { expected_revision: 1 } });
  assert.equal(v1.code, 201, JSON.stringify(v1.body));
  assert.equal(v1.body.version.version, 1);
  assert.equal(v1.body.template.current_version, 1);
  const v1Definition = (await call('a', 'item', { query: { id: template.id, action: 'version', version: '1' } })).body.version.definition;
  assert.equal(definitionSha256(v1Definition), db.tables.badge_template_version[0].definition_sha256);

  const edited = structuredClone(v1Definition);
  edited.elements[0].text = 'CHANGED {{event_name}}';
  const save = await call('a', 'item', { method: 'PATCH', query: { id: template.id }, body: { expected_revision: 1, definition: edited } });
  assert.equal(save.code, 200, JSON.stringify(save.body));
  assert.equal(save.body.template.draft_revision, 2);
  // Draft edits never touch the published version.
  const stillV1 = (await call('a', 'item', { query: { id: template.id, action: 'version', version: '1' } })).body.version;
  assert.deepEqual(stillV1.definition, v1Definition);

  const stale = await call('a', 'item', { method: 'POST', query: { id: template.id, action: 'publish' }, body: { expected_revision: 1 } });
  assert.equal(stale.code, 409);
  const v2 = await call('a', 'item', { method: 'POST', query: { id: template.id, action: 'publish' }, body: { expected_revision: 2 } });
  assert.equal(v2.body.version.version, 2);
  const detail = await call('a', 'item', { query: { id: template.id } });
  assert.deepEqual(detail.body.template.versions.map(v => v.version), [2, 1]);
  assert.equal(detail.body.template.current_version, 2);
  assert.equal((await call('a', 'item', { query: { id: template.id, action: 'version', version: '1' } })).body.version.definition.elements[0].text, v1Definition.elements[0].text);
  assert.equal((await call('a', 'item', { query: { id: template.id, action: 'version', version: '2' } })).body.version.definition.elements[0].text, 'CHANGED {{event_name}}');
  assert.equal((await call('a', 'item', { query: { id: template.id, action: 'version', version: '3' } })).code, 404);

  // No API path ever updates or deletes published versions.
  assert.ok(!db.writes.some(write => write.table === 'badge_template_version'), JSON.stringify(db.writes.map(w => w.table)));
});

test('stale draft saves conflict instead of overwriting', async () => {
  const { call } = setup();
  const template = await createTemplate(call, 'a');
  assert.equal((await call('a', 'item', { method: 'PATCH', query: { id: template.id }, body: { expected_revision: 1, name: 'One' } })).code, 200);
  const stale = await call('a', 'item', { method: 'PATCH', query: { id: template.id }, body: { expected_revision: 1, name: 'Two' } });
  assert.equal(stale.code, 409);
});

test('invalid definitions are rejected with a readable message', async () => {
  const { call } = setup();
  const template = await createTemplate(call, 'a');
  const bad = { ...defaultBadgeDefinition(), elements: [{ id: 'x', type: 'text', text: '{{email}}', x_mm: 1, y_mm: 1, width_mm: 10, height_mm: 5 }] };
  const res = await call('a', 'item', { method: 'PATCH', query: { id: template.id }, body: { expected_revision: 1, definition: bad } });
  assert.equal(res.code, 400);
  assert.match(res.body.error, /unknown field/);
});

test('preview renders PNG/PDF from test data and from an attendee resolved in the caller tenant', async () => {
  const { call, resolved } = setup();
  const template = await createTemplate(call, 'a');
  const png = await call('a', 'item', { method: 'POST', query: { id: template.id, action: 'preview' }, body: { format: 'png', dpi: 150, source: { type: 'test', values: { full_name: 'Test Name' } } } });
  assert.equal(png.code, 200);
  assert.equal(png.headers['content-type'], 'image/png');
  const meta = await sharp(png.body).metadata();
  assert.deepEqual([meta.width, meta.height], [Math.round(86 / 25.4 * 150), Math.round(120 / 25.4 * 150)]);
  const report = JSON.parse(Buffer.from(png.headers['x-badge-report'], 'base64').toString());
  assert.equal(report.dpi, 150);

  const pdf = await call('a', 'item', { method: 'POST', query: { id: template.id, action: 'preview' }, body: { format: 'pdf',
    source: { type: 'attendee', kind: 'simple', booking_id: '00000000-0000-4000-8000-000000000123' } } });
  assert.equal(pdf.code, 200);
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].tenantId, TENANT_A);
  // Only the fields the template uses are requested.
  assert.deepEqual(resolved[0].fields, ['event_name', 'full_name', 'job_title', 'organisation', 'qr_code', 'registration_type', 'speaker']);
});

test('print payloads come only from published versions', async () => {
  const { call } = setup();
  const template = await createTemplate(call, 'a');
  assert.equal((await call('a', 'item', { method: 'POST', query: { id: template.id, action: 'payload' }, body: {} })).code, 400);
  await call('a', 'item', { method: 'POST', query: { id: template.id, action: 'publish' }, body: { expected_revision: 1 } });
  const res = await call('a', 'item', { method: 'POST', query: { id: template.id, action: 'payload' }, body: { version: 1, source: { type: 'test' } } });
  assert.equal(res.code, 200);
  assert.equal(res.body.payload.render_version, BADGE_RENDER_VERSION);
  assert.equal(res.body.payload.template.version, 1);
  assert.ok(!('email' in res.body.payload.values));
});

// ---- field resolver ----

test('resolver reads only tenant-scoped rows and only needed fields', async () => {
  const bookingId = '00000000-0000-4000-8000-000000000201';
  const eventId = '00000000-0000-4000-8000-000000000301';
  const db = fakeDb({
    booking: [{ id: bookingId, tenant_id: TENANT_A, event_id: eventId, attendee_first_name: 'Ada', attendee_last_name: 'Lovelace',
      attendee_email: 'ada@example.org', attendee_job_title: '', guest_organisation_name: '', organization_id: 'org-1',
      ticket_class_name: 'Speaker', booking_reference: 'BK-1', check_in_token: null, member_id: null, status: 'confirmed' }],
    event: [{ id: eventId, tenant_id: TENANT_A, title: 'Conf', start_date: '2027-03-12', end_date: '2027-03-13', speaker_ids: [] }],
    member: [{ id: 'mem-1', tenant_id: TENANT_A, email: 'ada@example.org', job_title: 'Analyst', organization_id: 'org-1' },
      { id: 'mem-2', tenant_id: TENANT_B, email: 'ada@example.org', job_title: 'Other tenant title', organization_id: 'org-2' }],
    organization: [{ id: 'org-1', tenant_id: TENANT_A, name: 'Engines Ltd' }],
  });
  const req = { headers: { host: 'portal.example.org', 'x-forwarded-proto': 'https' } };
  const result = await resolveBadgeFieldsForAttendee({ db, tenantId: TENANT_A, kind: 'simple', bookingId, req,
    fields: ['full_name', 'job_title', 'organisation', 'registration_type', 'event_date', 'qr_code', 'attendee_number'] });
  assert.equal(result.values.full_name, 'Ada Lovelace');
  assert.equal(result.values.job_title, 'Analyst');
  assert.equal(result.values.organisation, 'Engines Ltd');
  assert.equal(result.values.registration_type, 'Speaker');
  assert.equal(result.values.attendee_number, 'BK-1');
  assert.equal(result.values.event_date, '12–13 March 2027');
  assert.ok(result.values.qr_code.includes(PREVIEW_PLACEHOLDER_TOKEN));
  assert.equal(result.notes.length, 1);
  assert.deepEqual(Object.keys(result.values).sort(), ['attendee_number', 'event_date', 'full_name', 'job_title', 'organisation', 'qr_code', 'registration_type']);
  await assert.rejects(resolveBadgeFieldsForAttendee({ db, tenantId: TENANT_B, kind: 'simple', bookingId, fields: ['full_name'] }), /Attendee not found/);
  // Preview never creates a token.
  assert.ok(!db.writes.length);
});

test('event date formatting', () => {
  assert.equal(formatBadgeEventDate('2027-03-12', null), '12 March 2027');
  assert.equal(formatBadgeEventDate('2027-03-30', '2027-04-02'), '30 March – 2 April 2027');
  assert.equal(formatBadgeEventDate('2027-12-31', '2028-01-01'), '31 December 2027 – 1 January 2028');
  assert.equal(formatBadgeEventDate('2027-06-30T23:30:00Z', null, 'Europe/London'), '1 July 2027');
});

test('a complex badge uses its one booking QR, never an arbitrary session QR', async () => {
  const token = 'a'.repeat(48);
  const booking = '00000000-0000-4000-8000-000000000401';
  const event = '00000000-0000-4000-8000-000000000402';
  const db = fakeDb({
    complex_event_booking: [{ id: booking, tenant_id: TENANT_A, event_id: event, status: 'confirmed' }],
    complex_event: [{ id: event, tenant_id: TENANT_A, title: 'Conference' }],
    complex_event_booking_checkin: [{ id: 'arrival', tenant_id: TENANT_A, booking_id: booking, token }],
    complex_event_session_checkin: [{ id: 'session', tenant_id: TENANT_A, booking_id: booking, token: 'legacy-session-token' }],
  });
  db.rpc = async () => ({ data: true, error: null });
  const resolved = await resolveBadgeFieldsForAttendee({ db, tenantId: TENANT_A, kind: 'complex',
    bookingId: booking, fields: ['qr_code'], req: { headers: { host: 'tenant.example.invalid' } } });
  assert.ok(resolved.values.qr_code.endsWith(`token=${token}`));
  assert.doesNotMatch(resolved.values.qr_code, /legacy-session-token/);
  assert.deepEqual(db.writes, []);
});
