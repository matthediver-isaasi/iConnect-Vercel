import test from 'node:test';
import assert from 'node:assert/strict';
import { listCheckinEvents } from './checkinEventList.js';

function fixture(tables, failure) {
  const calls = [];
  return {
    calls,
    from(table) {
      const call = { table, filters: [], orders: [] };
      calls.push(call);
      const query = {
        select(fields) { call.fields = fields; return query; },
        eq(...args) { call.filters.push(args); return query; },
        or(value) { call.qrFilter = value; return query; },
        order(...args) { call.orders.push(args); return query; },
        async range(start, end) {
          call.range = [start, end];
          return failure?.(table, start) || { data: tables[table].slice(start, end + 1) };
        },
      };
      return query;
    },
  };
}

test('complete simple/complex picker includes locations and sorts by start date, not title', async () => {
  const simple = Array.from({ length: 501 }, (_, i) => ({
    id: `simple-${String(i).padStart(4, '0')}`, title: `Event ${i}`,
    start_date: '2026-12-05', end_date: '2026-12-06', location: 'Town Hall',
  }));
  const db = fixture({
    event: [...simple, { id: 'shadow', is_complex: true }],
    complex_event: [{ id: 'complex', title: 'Z first', start_date: '2026-12-01', location: 'Conference Centre' }],
  });
  const events = await listCheckinEvents(db, 'tenant-test');
  assert.equal(events.length, 502);
  assert.equal(events[0].id, 'complex');
  assert.equal(events[0].type, 'complex');
  assert.equal(events[0].location, 'Conference Centre');
  assert.equal(events.find(e => e.id === 'simple-0500').location, 'Town Hall');
  assert.ok(!events.some(e => e.id === 'shadow'));
  for (const call of db.calls) {
    assert.deepEqual(call.filters, [['tenant_id', 'tenant-test'], ['is_online', false]]);
    assert.equal(call.qrFilter, 'qr_on_confirmation.is.null,qr_on_confirmation.eq.true');
    assert.deepEqual(call.orders, [['start_date', { ascending: true, nullsFirst: false }], ['id', { ascending: true }]]);
    assert.match(call.fields, /location/);
  }
  assert.deepEqual(db.calls.filter(c => c.table === 'event').map(c => c.range), [[0, 499], [500, 999]]);
});

test('unavailable pages fail explicitly instead of presenting a partial or empty list', async () => {
  const db = fixture({ event: [], complex_event: [] }, table =>
    table === 'complex_event' ? { error: new Error('Provider unavailable') } : undefined);
  await assert.rejects(listCheckinEvents(db, 'tenant-test'), /Provider unavailable/);
  const incomplete = fixture({ event: [], complex_event: [] }, () => ({ data: null }));
  await assert.rejects(listCheckinEvents(incomplete, 'tenant-test'), /Event list unavailable/);
});
