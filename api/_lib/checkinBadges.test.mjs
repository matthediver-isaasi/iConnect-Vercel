import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { defaultBadgeDefinition, BADGE_RENDER_VERSION, renderBadge } from '../../shared/badgeRenderer/index.js';
process.env.ROLE_ACCESS_OVERLAY_SKIP_PRIME = '1';
const { __setRoleAccessOverlayForTests } = await import('./roleVisibility.js');
__setRoleAccessOverlayForTests([]);
const { createCheckinBadges, validateBadgeFields } = await import('./checkinBadges.js');
const { resolveBadgeFieldsForAttendee } = await import('./badgeFieldResolver.js');
const { resolveManualBadgeFields } = await import('./manualBadgeResolver.js');
const { buildAttendeePayload } = await import('./printStations.js');

const T = '10000000-0000-4000-8000-000000000001', T2 = '10000000-0000-4000-8000-000000000002';
const E = '20000000-0000-4000-8000-000000000001', B = '30000000-0000-4000-8000-000000000001';
const S = '40000000-0000-4000-8000-000000000001', TP = '50000000-0000-4000-8000-000000000001';
const M = '60000000-0000-4000-8000-000000000001';
const clone = v => structuredClone(v);

function fixture({ realCrm = false } = {}) {
  const state = { crm: true, manage: true, feature: true, ready: true, calls: [], queued: [], rendered: [],
    raw: { kind: 'booking', id: B, eventId: E, eventType: 'simple', fields: { first_name: 'Ada', last_name: 'Lovelace', job_title: '', organisation: '' },
      version: 'v1', crm: { state: 'linked', memberId: M }, label: 'Registered attendee' } };
  const tables = {
    print_station: [{ id: S, tenant_id: T, name: 'Desk' }],
    event_badge_print_settings: [{ tenant_id: T, event_type: 'simple', event_id: E, enabled: true, allow_reprints: true,
      default_template_id: TP, default_copies: 1 }],
    badge_template: [{ id: TP, tenant_id: T, name: 'Conference badge', current_version: 1 }],
    badge_template_version: [{ tenant_id: T, template_id: TP, version: 1, definition: defaultBadgeDefinition() }],
    booking: [{ id: B, tenant_id: T, event_id: E, attendee_first_name: 'Ada', attendee_last_name: 'Lovelace',
      attendee_email: 'ada@test.invalid', attendee_job_title: 'Current title', organization_id: null, status: 'confirmed', check_in_token: 'existing-token' }],
    event: [{ id: E, tenant_id: T, title: 'Conference', start_date: '2027-04-01', speaker_ids: [] }],
    event_badge_record: [], event_badge_request: [], print_job: [], print_audit_log: [], member: [],
    role: [{ id: 'staff', tenant_id: T, excluded_features: [] }],
  };
  const station = { id: S, tenant_id: T, name: 'Desk', enabled: true, event_type: 'simple', event_id: E,
    print_hub_id: null, printer_config: {}, badge_template_id: TP };
  const db = {
    from(table) {
      let filters = [], limit = 1000, orders = [];
      const value = (r, key) => key.includes('->>') ? r[key.split('->>')[0]]?.[key.split('->>')[1]] : r[key];
      const q = {
        select() { return q; }, eq(k, v) { filters.push(r => value(r, k) === v); return q; },
        ilike(k, v) { filters.push(r => String(r[k]).toLowerCase() === v.toLowerCase()); return q; },
        lt(k, v) { filters.push(r => value(r, k) < v); return q; },
        order(k, opts) { orders.push([k, opts?.ascending]); return q; }, limit(n) { limit = n; return q; },
        maybeSingle() { return run(true); }, then(resolve, reject) { return run(false).then(resolve, reject); },
      };
      async function run(single) {
        const error = state.queryError?.[table];
        if (error) return { data: null, error };
        let rows = (tables[table] || []).filter(r => filters.every(f => f(r)));
        for (const [key, asc] of orders) rows = [...rows].sort((a, b) => (a[key] > b[key] ? 1 : -1) * (asc ? 1 : -1));
        rows = rows.slice(0, limit);
        return { data: clone(single ? rows[0] || null : rows), error: null };
      }
      return q;
    },
    async rpc(name, args) {
      state.calls.push([name, clone(args)]);
      if (name === 'event_badge_ready') return state.ready ? { data: true } : { error: { code: '42883' } };
      if (name === 'event_badge_snapshot') return { data: clone(state.raw) };
      if (name === 'print_station_overview') return { data: [clone(station)] };
      if (name === 'event_badge_save') {
        if (state.saveError) return { error: state.saveError };
        const result = { badge: { ...clone(state.raw), fields: { ...state.raw.fields, ...args.p_fields }, version: 'v2' }, requestId: args.p_request };
        state.raw = clone(result.badge);
        return { data: result };
      }
      if (name === 'event_badge_enqueue') {
        state.queued.push(args);
        const job = { id: randomUUID(), tenant_id: T, event_type: 'simple', event_id: E, attendee_kind: args.p_kind,
          attendee_id: args.p_id, print_station_id: S, status: 'QUEUED', job_type: 'badge', job_number: 1,
          render_payload: args.p_payload, badge_template_id: TP, badge_template_version: 1 };
        tables.print_job.push(job);
        const result = { job, created: true };
        tables.event_badge_request.push({ tenant_id: T, request_id: args.p_request, fingerprint: args.p_fingerprint, result });
        return { data: result };
      }
      throw new Error(`Unexpected RPC ${name}`);
    },
  };
  const handler = createCheckinBadges({ db, env: { SESSION_SECRET: 'isolated-preview-secret' },
    authorizeEvent: async () => ({ ok: state.manage, status: 403, error: 'Event management access required' }),
    hasFeatureAccess: async () => state.feature, ...(!realCrm ? { crmWriteAllowed: async () => state.crm } : {}),
    render: async payload => { state.rendered.push(clone(payload)); return { body: Buffer.from('isolated PNG bytes'), width_mm: 90, height_mm: 60 }; },
  });
  const run = async (action, body = {}, context = {}) => {
    const query = { action, eventType: 'simple', eventId: E, kind: 'booking', id: B, ...body };
    const isRead = ['badge-capabilities', 'badge-form', 'badge-details', 'badge-history', 'badge-manual-list'].includes(action);
    const res = { code: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; },
      status(code) { this.code = code; return this; }, json(v) { this.body = v; return this; } };
    await handler(action, { method: isRead ? 'GET' : 'POST', query, body: query, headers: { host: 'isolated.test.invalid' } }, res,
      { tenantId: T, roleId: 'staff', isAuthenticated: true, memberId: M, ...context });
    return res;
  };
  return { state, tables, db, station, run };
}

test('capability is explicit and missing migration preserves old scanner availability', async () => {
  const { run, state } = fixture();
  state.ready = false;
  assert.equal((await run('badge-capabilities')).body.data.attendeeBadgesV1, false);
  const unavailable = await run('badge-details');
  assert.equal(unavailable.code, 503); assert.equal(unavailable.body.code, 'BADGES_NOT_INSTALLED');
  state.ready = true; state.manage = false;
  assert.equal((await run('badge-capabilities')).body.data.canManage, false);
  assert.equal((await run('badge-details')).code, 403);
  state.manage = true; state.feature = false;
  assert.equal((await run('badge-details')).code, 403);
});
test('details disclose field permissions but not CRM member IDs; ambiguous is never guest', async () => {
  const { run, state } = fixture();
  state.crm = false;
  let detail = (await run('badge-details')).body.data;
  assert.equal(detail.editable.first_name, false); assert.equal(detail.editable.organisation, true);
  assert.equal(detail.crm.syncAllowed, false); assert.equal(detail.crm.memberId, undefined);
  state.raw.crm.state = 'guest';
  detail = (await run('badge-details')).body.data; assert.equal(detail.editable.first_name, true);
  state.raw.crm.state = 'ambiguous'; state.crm = true;
  assert.equal((await run('badge-details')).body.data.editable.job_title, false);
});
test('real CRM permission calculation fails closed for exclusions, absent roles and another tenant role', async () => {
  const { run, tables } = fixture({ realCrm: true });
  assert.equal((await run('badge-details')).body.data.crm.syncAllowed, true);
  for (const key of ['crm', 'crm.members', 'admin.member-role-assignment', 'admin.member-role-assignment.edit-members']) {
    tables.role[0].excluded_features = [key];
    assert.equal((await run('badge-details')).body.data.editable.first_name, false, key);
  }
  tables.role[0].excluded_features = [];
  assert.equal((await run('badge-details', {}, { memberExcludedFeatures: ['crm.members'] })).body.data.editable.job_title, false);
  tables.role[0].tenant_id = T2;
  assert.equal((await run('badge-details')).body.data.editable.first_name, false);
  tables.role.length = 0;
  assert.equal((await run('badge-details')).body.data.editable.first_name, false);
});
test('save scopes all server authority, preserves omitted vs blank fields and separates print errors from saved changes', async () => {
  const { run, state } = fixture();
  state.crm = false;
  const result = await run('badge-save', { fields: { organisation: '' }, version: 'v1', requestId: randomUUID(),
    p_can_crm: true, printAfterSave: true, printStationId: 'invalid' });
  assert.equal(result.code, 200);
  assert.equal(result.body.data.badge.fields.organisation, '');
  assert.equal(result.body.data.print.outcome, 'error');
  const args = state.calls.find(c => c[0] === 'event_badge_save')[1];
  assert.equal(args.p_can_crm, false);
  assert.equal(args.p_tenant, T); assert.deepEqual(args.p_fields, { organisation: '' });
  assert.match(args.p_actor, /member:/);
  assert.equal((await run('badge-save', { fields: { email: 'forbidden' }, version: 'v1', requestId: randomUUID() })).code, 400);
  state.saveError = { code: '42501', message: 'CRM member edit permission required' };
  assert.equal((await run('badge-save', { fields: { first_name: 'A' }, version: 'v1', requestId: randomUUID() })).code, 403);
  state.saveError = { code: 'PT409', message: 'BADGE_VERSION_CONFLICT' };
  const stale = await run('badge-save', { fields: {}, version: 'v1', requestId: randomUUID() });
  assert.equal(stale.body.code, 'BADGE_VERSION_CONFLICT');
});
test('subject/event mismatch denies reads before returning details; unknown fields cannot create admissions', async () => {
  const { run } = fixture();
  assert.equal((await run('badge-details', { eventId: randomUUID() })).code, 404);
  assert.equal((await run('badge-details', { eventType: 'complex' })).code, 400);
  assert.throws(() => validateBadgeFields({ check_in_token: 'invented' }, true), /Unsupported/);
  assert.throws(() => validateBadgeFields({ membership_type: 'Member' }, true), /Unsupported/);
  assert.throws(() => validateBadgeFields({ first_name: null }), /text/);
  assert.deepEqual(validateBadgeFields({ organisation: ' \n ' }), { organisation: '' });
});
test('preview is read-only, receipt binds current data/config, approved print queues exact payload, uncertain repeat recovers job', async () => {
  const { run, state, tables, station } = fixture();
  const preview = await run('badge-preview', { printStationId: S });
  assert.equal(preview.code, 200);
  assert.equal(state.queued.length, 0);
  const key = preview.body.data.previewKey;
  const requestId = randomUUID();
  state.raw.version = 'changed';
  let result = await run('badge-print', { printStationId: S, previewKey: key, requestId });
  assert.equal(result.code, 409); assert.equal(result.body.code, 'BADGE_PREVIEW_STALE');
  assert.equal(state.queued.length, 0);
  state.raw.version = 'v1';
  station.hub_last_heartbeat_at = new Date().toISOString();
  station.queue_count = 7; // advisory changes must not expire the operator's preview
  result = await run('badge-print', { printStationId: S, previewKey: key, requestId });
  assert.equal(result.code, 200);
  assert.equal(state.queued.length, 1);
  assert.equal(state.queued[0].p_payload.render_version, BADGE_RENDER_VERSION);
  assert.equal(state.queued[0].p_payload.values.full_name, 'Ada Lovelace');
  assert.equal(state.queued[0].p_payload.values.job_title, 'Current title');
  state.raw.version = 'changed-again';
  const recovered = await run('badge-print', { printStationId: S, previewKey: key, requestId });
  assert.equal(recovered.code, 200); assert.equal(recovered.body.data.job.id, result.body.data.job.id);
  assert.equal(state.queued.length, 1);
  const conflict = await run('badge-print', { printStationId: S, previewKey: `${key}tampered`, requestId });
  assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT');
  // Reprinting current source must not mutate the first retained payload.
  assert.equal(tables.print_job[0].render_payload.values.full_name, 'Ada Lovelace');
});
test('source changes and station settings invalidate preview without queuing', async () => {
  const { run, state, tables } = fixture();
  const key = (await run('badge-preview', { printStationId: S })).body.data.previewKey;
  tables.booking[0].attendee_first_name = 'Changed';
  assert.equal((await run('badge-print', { printStationId: S, previewKey: key, requestId: randomUUID() })).body.code, 'BADGE_PREVIEW_STALE');
  tables.booking[0].attendee_first_name = 'Ada';
  tables.event_badge_print_settings[0].default_copies = 2;
  assert.equal((await run('badge-print', { printStationId: S, previewKey: key, requestId: randomUUID() })).body.code, 'BADGE_PREVIEW_STALE');
  assert.equal(state.queued.length, 0);
});
test('retained corrections, including blank organisation/title, override CRM fallbacks in registered badge rendering', async () => {
  const { db, tables } = fixture();
  tables.event_badge_record.push({ tenant_id: T, kind: 'booking', subject_id: B, fields: { organisation: '', job_title: '' } });
  tables.member.push({ id: M, tenant_id: T, email: 'ada@test.invalid', job_title: 'Should not reappear' });
  const result = await resolveBadgeFieldsForAttendee({ db, tenantId: T, kind: 'simple', bookingId: B, fields: ['organisation', 'job_title'] });
  assert.deepEqual(result.values, { organisation: '', job_title: '' });
});
test('manual rendering never invents an admission code or derives member/ticket entitlements', async () => {
  const { db, tables } = fixture();
  const id = randomUUID();
  tables.event_badge_record.push({ id, subject_id: id, tenant_id: T, event_type: 'simple', event_id: E, kind: 'manual_badge',
    fields: { first_name: 'Visitor', organisation: 'Outside', job_title: 'Contractor' } });
  const result = await resolveManualBadgeFields({ db, tenantId: T, bookingId: id,
    fields: ['full_name', 'organisation', 'qr_code', 'membership_type', 'registration_type', 'speaker'] });
  assert.deepEqual(result.values, { full_name: 'Visitor', organisation: 'Outside', qr_code: '', membership_type: '', registration_type: '', speaker: '' });
  const built = await buildAttendeePayload({ db, tenantId: T, templateId: TP, kind: 'manual_badge', bookingId: id });
  const image = await renderBadge(built.payload, { format: 'png', target: 'preview', dpi: 150 });
  assert.ok(image.body.length > 100, 'real renderer handles the non-admitting manual payload');
  assert.equal(built.payload.values.qr_code || '', '');
  await assert.rejects(resolveManualBadgeFields({ db, tenantId: T2, bookingId: id, fields: [] }), /not found/);
});
test('original reprint preview retains issued data while current reprint resolves corrected details', async () => {
  const { run, state, tables } = fixture();
  const previewKey = (await run('badge-preview', { printStationId: S })).body.data.previewKey;
  const printed = await run('badge-print', { printStationId: S, previewKey, requestId: randomUUID() });
  assert.equal(printed.code, 200);
  const issued = clone(tables.print_job[0].render_payload);
  tables.print_job[0].status = 'PRINTED';
  tables.booking[0].attendee_first_name = 'Corrected';
  state.raw.version = 'v2';
  assert.equal((await run('badge-preview', { printStationId: S, mode: 'original', jobId: tables.print_job[0].id })).code, 200);
  assert.deepEqual(state.rendered.at(-1), issued);
  assert.equal((await run('badge-preview', { printStationId: S, mode: 'current' })).code, 200);
  assert.equal(state.rendered.at(-1).values.full_name, 'Corrected Lovelace');
  assert.deepEqual(tables.print_job[0].render_payload, issued);
});
