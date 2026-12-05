import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { loadSessionsForEvents, resolveBookingSessions } from './complexTicketScope.js';

const tenant = '11111111-1111-4111-8111-111111111111';
const event = '22222222-2222-4222-8222-222222222222';
const session = {
  id: '33333333-3333-4333-8333-333333333333',
  complex_event_id: event, complex_event_track_id: null,
  title: 'Conference session', start_time: '2026-12-05T15:00:00Z',
  end_time: '2026-12-05T16:00:00Z', location: 'Hall', is_online: false,
};
const columns = new Set(Object.keys(session));
const reply = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json' },
});

function fixture({ alternate = false, failure = null, missing = null, count = 1 } = {}) {
  const calls = [];
  const db = createClient('https://conference.example.invalid', 'fixture-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => {
      const parsed = new URL(url);
      const table = parsed.pathname.split('/').at(-1);
      const params = parsed.searchParams;
      calls.push({ table, params });
      assert.equal(init.method, 'GET');
      assert.equal(params.get('tenant_id'), `eq.${tenant}`);
      if (table === 'complex_event') {
        return reply([{ id: event, timezone: 'Europe/London' }]);
      }
      if (table === 'complex_event_session_track') return reply([]);
      assert.equal(table, 'complex_event_session');
      if (failure) return reply(failure, 503);
      const supported = new Set(columns);
      if (alternate) {
        supported.delete('complex_event_id');
        supported.delete('is_online');
        for (const name of ['event_id', 'track_name', 'delivery_mode']) supported.add(name);
      }
      if (missing) supported.delete(missing);
      const requested = params.get('select').split(',').map(x => x.trim());
      const absent = requested.find(name => !supported.has(name));
      if (absent) {
        return reply({ code: '42703', message: `column complex_event_session.${absent} does not exist` }, 400);
      }
      assert.equal(params.get(alternate ? 'event_id' : 'complex_event_id'), `in.(${event})`);
      const offset = Number(params.get('offset') || 0);
      const limit = Number(params.get('limit') || count);
      return reply(Array.from({ length: Math.max(0, Math.min(limit, count - offset)) }, (_, i) => {
        const row = { ...session, id: count === 1 ? session.id : `session-${offset + i}` };
        if (alternate) {
          row.event_id = event;
          row.track_name = null;
          row.delivery_mode = 'in_person';
          delete row.complex_event_id;
          delete row.is_online;
        }
        return Object.fromEntries(requested.map(name => [name, row[name]]));
      }));
    } },
  });
  return { db, calls };
}

test('strict programme reads use the live session schema without inventing duration_minutes', async () => {
  const f = fixture();
  const result = await loadSessionsForEvents(f.db, [event], tenant, { strict: true });
  assert.equal(result.get(event).length, 1);
  assert.equal(result.get(event)[0].end_time, session.end_time);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].params.get('order'), 'id.asc');
  assert.ok(!f.calls[0].params.get('select').includes('duration_minutes'));
  assert.ok(!f.calls[0].params.has('event_id'));
});

test('an owned programme with session rows succeeds while a filtered-empty programme makes no reads', async () => {
  const f = fixture();
  const populated = await resolveBookingSessions(f.db, tenant,
    [{ id: 'owned-booking', event_id: event, ticket_class_id: null }], { programme: true });
  assert.equal(populated.programmes['owned-booking'].status, 'ready');
  assert.deepEqual(populated.sessions['owned-booking'].map(s => s.id), [session.id]);
  const before = f.calls.length;
  assert.deepEqual(await resolveBookingSessions(f.db, tenant, [], { programme: true }),
    { sessions: {}, programmes: {} });
  assert.equal(f.calls.length, before);
});

test('strict reads still paginate the complete session set and keep tenant/event filters', async () => {
  const f = fixture({ count: 501 });
  const result = await loadSessionsForEvents(f.db, [event], tenant, { strict: true });
  assert.equal(result.get(event).length, 501);
  assert.deepEqual(f.calls.map(c => c.params.get('offset')), ['0', '500']);
  assert.ok(f.calls.every(c => c.params.get('complex_event_id') === `in.(${event})`));
});

test('the alternative event_id schema remains supported without an invented duration column', async () => {
  const f = fixture({ alternate: true });
  const result = await loadSessionsForEvents(f.db, [event], tenant, { strict: true });
  assert.equal(result.get(event)[0].complex_event_id, event);
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(c => !c.params.get('select').includes('duration_minutes')));
});

test('missing required columns and provider failures still fail closed instead of returning empty data', async () => {
  const required = fixture({ missing: 'start_time' });
  await assert.rejects(loadSessionsForEvents(required.db, [event], tenant, { strict: true }),
    error => error.code === '42703');
  const unavailable = fixture({ failure: { code: '42501', message: 'Read denied' } });
  await assert.rejects(loadSessionsForEvents(unavailable.db, [event], tenant, { strict: true }),
    error => error.code === '42501');
  assert.equal(unavailable.calls.length, 1);
});
