import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fromZonedTime } from 'date-fns-tz';

const source = readFileSync(new URL('../../_routes/zoom/meetings/[id]/index.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '')
  .replace('export default async function handler', 'async function handler');

async function update(body, options = {}) {
  const calls = [];
  const writes = [];
  const filters = [];
  const context = vm.createContext({
    console: { log() {}, error() {} }, Date, fromZonedTime,
    getTenantIdFromSession: async () => options.unauthenticated ? null : 'tenant-one',
    getTenantContext: async () => ({ tenantId: options.contextTenant || 'tenant-one' }),
    hasAdminAccess: async () => options.admin !== false,
    getZoomAccessToken: async () => 'fixture-token',
    fetch: async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body) });
      return { ok: !options.zoomFailure, status: options.zoomFailure ? 400 : 204, text: async () => 'Zoom rejected the change' };
    },
    supabase: {
      from(table) {
        assert.equal(table, 'zoom_meeting');
        let writing = false;
        const query = {
          select() { return query; },
          eq(key, value) { filters.push([key, value]); return query; },
          update(value) { writing = true; writes.push(value); return query; },
          async single() {
            return writing
              ? { data: options.dbFailure ? null : { id: 'local-meeting', ...writes.at(-1) },
                  error: options.dbFailure ? { message: 'Storage unavailable' } : null }
              : { data: options.notFound ? null : { zoom_meeting_id: options.missingZoom ? null : '123456789', timezone: 'Europe/London' },
                  error: options.notFound ? { code: 'PGRST116' } : null };
          },
        };
        return query;
      },
    },
  });
  vm.runInContext(`${source}\nthis.handler = handler;`, context);
  const result = { status: 200 };
  const res = {
    setHeader() {}, status(code) { result.status = code; return res; },
    json(value) { result.body = JSON.parse(JSON.stringify(value)); return res; },
  };
  await context.handler({ method: 'PATCH', query: { id: 'local-meeting' }, body }, res);
  return { ...result, calls, writes, filters };
}

test('registration-only enable updates Zoom before persisting the tenant setting', async () => {
  const result = await update({ registration_required: true });
  assert.equal(result.status, 200);
  assert.deepEqual(result.calls, [{
    url: 'https://api.zoom.us/v2/meetings/123456789', method: 'PATCH',
    body: { settings: { approval_type: 0, registration_type: 1 } },
  }]);
  assert.equal(result.writes[0].registration_required, true);
  assert.equal(result.body.registration_required, true);
  assert.deepEqual(result.filters, [
    ['id', 'local-meeting'], ['tenant_id', 'tenant-one'],
    ['id', 'local-meeting'], ['tenant_id', 'tenant-one'],
  ]);
});

test('explicit false disables registration in Zoom and locally', async () => {
  const result = await update({ registration_required: false });
  assert.equal(result.status, 200);
  assert.deepEqual(result.calls[0].body, { settings: { approval_type: 2 } });
  assert.equal(result.writes[0].registration_required, false);
});

test('omitting registration preserves existing Zoom settings and blocks identity overwrites', async () => {
  const result = await update({ topic: 'Updated topic', tenant_id: 'other', zoom_meeting_id: 'other', id: 'other' });
  assert.equal(result.status, 200);
  assert.deepEqual(result.calls[0].body, { topic: 'Updated topic' });
  assert.deepEqual(Object.keys(result.writes[0]).sort(), ['topic', 'updated_at']);
});

test('combined meeting edits retain timezone conversion and registration', async () => {
  const result = await update({
    topic: 'Updated', agenda: 'Details', start_time: '2030-07-02T12:00:00',
    timezone: 'Europe/London', duration_minutes: 90, registration_required: true,
  });
  assert.equal(result.status, 200);
  assert.equal(result.calls[0].body.duration, 90);
  assert.equal(result.calls[0].body.settings.approval_type, 0);
  assert.equal(result.writes[0].start_time, '2030-07-02T11:00:00.000Z');
});

test('invalid registration values and invalid bodies cause no provider calls or writes', async () => {
  for (const body of [null, [], { registration_required: 'false' }, { registration_required: null }, { registration_required: 1 }]) {
    const result = await update(body);
    assert.equal(result.status, 400);
    assert.equal(result.calls.length, 0);
    assert.equal(result.writes.length, 0);
  }
});

test('unauthenticated, non-admin and cross-tenant requests cannot update a meeting', async () => {
  for (const [options, status] of [[{ unauthenticated: true }, 401], [{ admin: false }, 403], [{ contextTenant: 'other' }, 403]]) {
    const result = await update({ registration_required: true }, options);
    assert.equal(result.status, status);
    assert.equal(result.calls.length, 0);
    assert.equal(result.writes.length, 0);
  }
});

test('unknown meetings and missing Zoom targets cannot be marked registration-on locally', async () => {
  for (const [options, status] of [[{ notFound: true }, 404], [{ missingZoom: true }, 409]]) {
    const result = await update({ registration_required: true }, options);
    assert.equal(result.status, status);
    assert.equal(result.calls.length, 0);
    assert.equal(result.writes.length, 0);
  }
});

test('provider rejection does not persist a misleading local registration setting', async () => {
  const result = await update({ registration_required: true }, { zoomFailure: true });
  assert.equal(result.status, 400);
  assert.equal(result.writes.length, 0);
});

test('a storage failure is reported rather than claiming both systems were updated', async () => {
  const result = await update({ registration_required: true }, { dbFailure: true });
  assert.equal(result.status, 500);
  assert.equal(result.calls.length, 1);
  assert.match(result.body.error, /Zoom was updated.*local meeting setting could not be saved.*Retry saving/);
});
