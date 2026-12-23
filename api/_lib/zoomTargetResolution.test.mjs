import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveZoomApiId } from './zoomTargetResolution.js';

function fakeDb(rows, { error = null } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      const filters = {};
      const builder = {
        select(column) { filters.column = column; return builder; },
        eq(key, value) { filters[key] = value; return builder; },
        async maybeSingle() {
          calls.push({ table, ...filters });
          if (error) return { data: null, error };
          const row = (rows[table] || []).find((r) => r.id === filters.id && r.tenant_id === filters.tenant_id);
          return { data: row ? { [filters.column]: row[filters.column] } : null, error: null };
        },
      };
      return builder;
    },
  };
}

const LOCAL = '2d96af3e-ab7f-4932-a1df-f427ef688f82';

test('complex-event session external Zoom IDs are used directly without a local lookup', async () => {
  const db = fakeDb({});
  assert.equal(await resolveZoomApiId(db, 'tenant', '89030119202', 'meeting'), '89030119202');
  assert.equal(await resolveZoomApiId(db, 'tenant', 89429853883, 'webinar'), '89429853883');
  assert.equal(db.calls.length, 0);
});

test('legacy local PKs resolve through the tenant-scoped zoom table', async () => {
  const db = fakeDb({
    zoom_meeting: [{ id: LOCAL, tenant_id: 'tenant', zoom_meeting_id: '89870721356' }],
    zoom_webinar: [{ id: LOCAL, tenant_id: 'tenant', zoom_webinar_id: '81111111111' }],
  });
  assert.equal(await resolveZoomApiId(db, 'tenant', LOCAL, 'meeting'), '89870721356');
  assert.equal(await resolveZoomApiId(db, 'tenant', LOCAL, 'webinar'), '81111111111');
  await assert.rejects(resolveZoomApiId(db, 'other-tenant', LOCAL, 'meeting'), /Zoom record not found/);
});

test('missing API IDs, unknown formats and lookup failures are explicit', async () => {
  const db = fakeDb({ zoom_meeting: [{ id: LOCAL, tenant_id: 't', zoom_meeting_id: null }] });
  await assert.rejects(resolveZoomApiId(db, 't', LOCAL, 'meeting'), /no Zoom API ID/);
  await assert.rejects(resolveZoomApiId(db, 't', 'abc', 'meeting'), /Unrecognised Zoom meeting identifier/);
  await assert.rejects(resolveZoomApiId(db, 't', '', 'meeting'), /No Zoom meeting is linked/);
  await assert.rejects(resolveZoomApiId(fakeDb({}, { error: { message: 'boom' } }), 't', LOCAL, 'meeting'), /Failed to resolve Zoom meeting: boom/);
});

test('cron worker and manual sync paths use the dual-convention resolver for sessions', () => {
  for (const file of ['../zoom/attendance-auto-sync.js', '../_routes/zoom/sync-attendance.js', './zoomAttendanceService.js']) {
    const source = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(source, /import \{ resolveZoomApiId \} from '[^']*zoomTargetResolution\.js'/, file);
    assert.doesNotMatch(source, /\.from\(tableName\)/, `${file} must not hand-roll the local-PK lookup`);
    assert.doesNotMatch(source, /async function resolveZoomApiId/, `${file} must not redefine the resolver`);
  }
});
