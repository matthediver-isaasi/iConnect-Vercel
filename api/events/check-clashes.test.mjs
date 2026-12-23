import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromZonedTime } from 'date-fns-tz';
import { parseISO } from 'date-fns';

const source = readFileSync(new URL('../_routes/events/check-clashes.js', import.meta.url), 'utf8')
  .replace(/import[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
  .replace('export default async function handler', 'return async function handler');

async function run({ admin = true, authenticated = true, group = true, sessionError = false } = {}) {
  const queries = [];
  const rows = {
    event: [],
    complex_event: [{ id: 'other-event', title: 'Other event', timezone: 'Europe/London' }],
    complex_event_session: [{ id: 'session', title: 'Morning session', complex_event_id: 'other-event', start_time: '2099-06-01T10:00:00', end_time: '2099-06-01T11:00:00' }],
  };
  const db = { from(table) {
    const query = { table, filters: [] };
    queries.push(query);
    const q = {
      select(fields) {
        query.fields = fields.split(',').map(s => s.trim());
        return q;
      },
      then(resolve, reject) {
        // Match the real schema: selecting a nonexistent session timezone fails.
        const missing = table === 'complex_event_session' && query.fields.includes('timezone');
        return Promise.resolve({
          data: rows[table] || [],
          error: missing || (table === 'complex_event_session' && sessionError) ? { message: 'session query failed' } : null,
        }).then(resolve, reject);
      },
    };
    for (const op of ['eq', 'neq', 'not', 'in']) q[op] = (...args) => { query.filters.push([op, ...args]); return q; };
    return q;
  } };
  const handler = new Function('supabase', 'getTenantContext', 'hasAdminAccess', 'getCallerGroupEventsAccess', 'loadAgendaItemTypes', 'clashIncludedTypeNames', 'fromZonedTime', 'parseISO', source)(
    db, async () => ({ isAuthenticated: authenticated, tenantId: 'tenant' }), async () => admin,
    async () => ({ groups: group ? [{ id: 'group' }] : [] }), async () => [], () => new Set(), fromZonedTime, parseISO,
  );
  const res = { code: 200, status(n) { this.code = n; return this; }, json(body) { this.body = body; return this; } };
  await handler({ method: 'POST', body: {
    windows: [{ start: '2099-06-01T09:30:00Z', end: '2099-06-01T10:30:00Z' }],
    excludeComplexEventId: 'editing',
  } }, res);
  return { res, queries };
}

test('session clashes use the event timezone without requiring a session timezone column', async () => {
  const { res, queries } = await run();
  assert.equal(res.code, 200);
  assert.equal(res.body.hasClashes, true);
  assert.equal(res.body.clashes[0].start, '2099-06-01T09:00:00.000Z');
  assert.equal(res.body.clashes[0].timezone, 'Europe/London');
  const sessions = queries.find(q => q.table === 'complex_event_session');
  assert.equal(sessions.fields.includes('timezone'), false);
  assert.ok(sessions.filters.some(f => f[0] === 'eq' && f[1] === 'tenant_id' && f[2] === 'tenant'));
  assert.ok(queries.find(q => q.table === 'complex_event').filters.some(f => f[0] === 'neq' && f[1] === 'id' && f[2] === 'editing'));
});

test('group admins receive a redacted count, not other event details', async () => {
  const { res } = await run({ admin: false });
  assert.deepEqual(res.body, { hasClashes: true, redacted: true, clashCount: 1, clashes: [] });
});

test('unauthenticated and non-admin callers cannot query other events', async () => {
  for (const options of [{ authenticated: false }, { admin: false, group: false }]) {
    const { res, queries } = await run(options);
    assert.equal(res.code, options.authenticated === false ? 401 : 403);
    assert.equal(queries.length, 0);
  }
});

test('other session-query failures remain explicit, not false successful empty results', async t => {
  t.mock.method(console, 'error', () => {});
  const { res } = await run({ sessionError: true });
  assert.equal(res.code, 500);
  assert.deepEqual(res.body, { error: 'Failed to check clashes' });
});
