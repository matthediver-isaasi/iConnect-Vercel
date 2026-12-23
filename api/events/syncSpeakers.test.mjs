import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSpeakerSyncReport } from '../_lib/zoomSpeakerSync.js';

const source = readFileSync(new URL('../_routes/events/[id]/sync-speakers.js', import.meta.url), 'utf8')
  .replace(/import[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
  .replace('export default async function handler', 'return async function handler');

async function request({
  admin = true,
  authenticated = true,
  mismatch = false,
  found = true,
  method = 'POST',
  query = {},
  eventRow = { zoom_webinar_id: 'webinar', speaker_ids: [] },
  agendaItems = [],
  agendaItemRow = null,
  sessionRow = null,
  zoomWebinarRow = { id: 'webinar-uuid' },
  syncJobRow = { status: 'completed', summary: {}, managed: {} },
  speakerRows = [],
  panelistRows = [],
} = {}) {
  const filters = [];
  const actions = [];
  const db = {
    from(table) {
      const state = { table, eqs: {}, isNulls: {}, ins: {} };
      const q = {
        select() { return q; },
        eq(k, v) { filters.push([table, k, v]); state.eqs[k] = v; return q; },
        is(k, v) { filters.push([table, k, v]); state.isNulls[k] = v; return q; },
        in(k, v) { filters.push([table, k, v]); state.ins[k] = v; return q; },
        maybeSingle: async () => {
          if (table === 'event') return { data: found ? eventRow : null, error: null };
          if (table === 'event_agenda_item') return { data: found ? agendaItemRow : null, error: null };
          if (table === 'complex_event_session') return { data: found ? sessionRow : null, error: null };
          if (table === 'zoom_webinar') return { data: zoomWebinarRow, error: null };
          if (table === 'zoom_speaker_sync') return { data: syncJobRow, error: null };
          return { data: null, error: null };
        },
        then(resolve, reject) {
          let data = [];
          if (table === 'event_agenda_item') data = agendaItems;
          else if (table === 'speaker') {
            const ids = new Set(state.ins.id || []);
            data = speakerRows.filter((s) => ids.has(s.id));
          } else if (table === 'zoom_webinar_panelist') data = panelistRows;
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return q;
    },
    rpc: async (name, args) => { actions.push({ name, args }); return { error: null }; },
  };
  const handler = new Function(
    'supabase',
    'getTenantContext',
    'hasAdminAccess',
    'buildSpeakerSyncReport',
    'runZoomSpeakerSync',
    source
  )(
    db,
    async () => ({ tenantId: 'tenant', isAuthenticated: authenticated, tenantMismatch: mismatch }),
    async () => admin,
    buildSpeakerSyncReport,
    async (args) => actions.push(args)
  );
  const res = {
    statusCode: 200,
    setHeader() {},
    status(n) { this.statusCode = n; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ method, query: { id: 'event', ...query } }, res);
  return { res, filters, actions };
}

test('only authenticated tenant admins can reconcile panelists', async () => {
  for (const args of [{ admin: false }, { authenticated: false }, { mismatch: true }]) {
    const f = await request(args);
    assert.ok([401, 403].includes(f.res.statusCode));
    assert.equal(f.actions.length, 0);
    assert.equal(f.filters.length, 0);
  }
});

test('foreign or absent event never queues work', async () => {
  const f = await request({ found: false });
  assert.equal(f.res.statusCode, 404);
  assert.equal(f.actions.length, 0);
  assert.ok(f.filters.some((x) => x[1] === 'tenant_id' && x[2] === 'tenant'));
});

test('status reads have no effects; reconciliation queues and processes exact tenant/webinar', async () => {
  const read = await request({ method: 'GET' });
  assert.equal(read.actions.length, 0);
  const write = await request();
  assert.equal(write.res.statusCode, 200);
  assert.deepEqual(write.actions[0], { name: 'queue_zoom_speakers', args: { p_tenant: 'tenant', p_webinar: 'webinar' } });
  assert.deepEqual(write.actions[1], { tenantId: 'tenant', webinarId: 'webinar' });
});

test('returns structured speaker sync summary, per-speaker statuses, and strips internal managed map', async () => {
  const f = await request({
    method: 'GET',
    eventRow: { zoom_webinar_id: 'webinar', speaker_ids: ['sp-1', 'sp-2', 'sp-missing'] },
    agendaItems: [{ speaker_ids: ['sp-3'] }],
    syncJobRow: {
      status: 'attention',
      last_error: 'Some selected speakers are missing a name or valid email, or no longer exist.',
      managed: { 'alice@example.test': { id: 'p1', name: 'Alice', owned: true } },
      summary: {
        speakers: [
          { id: 'sp-1', name: 'Alice', email: 'alice@example.test', status: 'added', registered: true },
        ],
      },
    },
    speakerRows: [
      { id: 'sp-1', full_name: 'Alice', email: 'alice@example.test' },
      { id: 'sp-2', full_name: 'Bob', email: '' },
      { id: 'sp-3', full_name: 'Carol', email: 'carol@example.test' },
    ],
  });
  assert.equal(f.res.statusCode, 200);
  assert.equal('managed' in f.res.body.job, false);
  assert.deepEqual(f.res.body.summary, {
    total: 4,
    registered: 1,
    notRegistered: 1,
    missingEmail: 1,
    missingName: 0,
    missingSpeaker: 1,
    uncertain: 0,
  });
  assert.equal(f.res.body.speakersById['sp-1'].status, 'registered');
  assert.equal(f.res.body.speakersById['sp-2'].status, 'missing_email');
  assert.equal(f.res.body.speakersById['sp-3'].status, 'not_registered');
  assert.equal(f.res.body.speakersById['sp-missing'].status, 'missing_speaker');
  assert.deepEqual(f.res.body.attentionSpeakers.map((s) => s.id), ['sp-2', 'sp-missing']);
});

test('supports training agenda item webinar context and tenant scoping', async () => {
  const f = await request({
    method: 'POST',
    query: { agendaItemId: 'agenda-1' },
    agendaItemRow: { zoom_webinar_id: 'agenda-webinar', speaker_ids: ['sp-a'] },
    speakerRows: [{ id: 'sp-a', full_name: 'Agenda Speaker', email: 'agenda@example.test' }],
    syncJobRow: {
      status: 'completed',
      managed: {},
      summary: { speakers: [{ id: 'sp-a', name: 'Agenda Speaker', email: 'agenda@example.test', status: 'matched', registered: true }] },
    },
  });
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.actions[0], { name: 'queue_zoom_speakers', args: { p_tenant: 'tenant', p_webinar: 'agenda-webinar' } });
  assert.equal(f.res.body.summary.registered, 1);
  assert.equal(f.res.body.speakersById['sp-a'].status, 'registered');

  const missing = await request({ method: 'GET', query: { agendaItemId: 'agenda-404' }, found: false });
  assert.equal(missing.res.statusCode, 404);
});

test('supports complex-event session provider webinar IDs and resolves to local webinar UUID', async () => {
  const f = await request({
    method: 'POST',
    query: { sessionId: 'sess-1' },
    sessionRow: { zoom_webinar_id: '98765432101', speaker_ids: ['sp-s1', 'sp-s2'] },
    zoomWebinarRow: { id: 'local-webinar-uuid' },
    speakerRows: [
      { id: 'sp-s1', full_name: 'Session Speaker', email: 'session@example.test' },
      { id: 'sp-s2', full_name: 'Invalid Email Speaker', email: 'bad-email' },
    ],
    syncJobRow: {
      status: 'attention',
      managed: { 'session@example.test': { id: 'p-s1', name: 'Session Speaker', owned: true } },
      summary: {},
    },
  });
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.actions[0], { name: 'queue_zoom_speakers', args: { p_tenant: 'tenant', p_webinar: 'local-webinar-uuid' } });
  assert.equal(f.res.body.summary.total, 2);
  assert.equal(f.res.body.summary.registered, 1);
  assert.equal(f.res.body.summary.missingEmail, 1);
  assert.equal(f.res.body.speakersById['sp-s1'].status, 'registered');
  assert.equal(f.res.body.speakersById['sp-s2'].status, 'invalid_email');
});
