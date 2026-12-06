import test from 'node:test';
import assert from 'node:assert/strict';
import { parseScanContext, bookingQrReady, mutateComplexScan, resolveScanContext, complexBookingResolution } from './bookingQr.js';
import { createTicketScanning, scanOptions } from './checkinScan.js';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const tenant = id(1), eventId = id(2), bookingId = id(3), sessionId = id(4);
const arrival = { eventType: 'complex', eventId, mode: 'arrival', sessionId: null };
const selection = { eventType: 'complex', eventId, scanMode: 'arrival' };

function fixture() {
  const rows = {
    complex_event: [{ id: eventId, tenant_id: tenant, title: 'Conference', is_online: false }],
    complex_event_booking: [{ id: bookingId, tenant_id: tenant, event_id: eventId, status: 'confirmed' }],
    complex_event_booking_checkin: [{ id: id(20), booking_id: bookingId, complex_event_id: eventId, tenant_id: tenant, token: 'a'.repeat(48) }],
    complex_event_session: [{ id: sessionId, tenant_id: tenant, complex_event_id: eventId, is_online: false, title: 'Session' }],
  };
  const f = { rows, writes: [], fail: null, resolved: {
    type: 'complex', qrIdentity: 'booking', tenantId: tenant, token: 'a'.repeat(48),
    booking: rows.complex_event_booking[0], event: rows.complex_event[0], session: null, attendee: {},
  } };
  f.db = {
    rpc: async (name, args) => {
      if (name === 'complex_booking_qr_ready') return { data: true, error: null };
      f.writes.push({ name, args });
      return { data: { bookingId, alreadyCheckedIn: false }, error: null };
    },
    from(table) {
      let single = false, page, columns = '*';
      const filters = [];
      const q = {
        select(v) { columns = v; return q; }, eq(k, v) { filters.push(r => r[k] === v); return q; },
        in(k, vs) { filters.push(r => vs.includes(r[k])); return q; }, order() { return q; },
        limit() { return q; }, maybeSingle() { single = true; return q; },
        range(a, b) { page = [a, b]; return q; },
        then(resolve, reject) {
          if (f.fail === table) return Promise.resolve({ error: { code: '57014' } }).then(resolve, reject);
          let data = (rows[table] || []).filter(r => filters.every(fn => fn(r)));
          if (page) data = data.slice(page[0], page[1] + 1);
          if (columns.includes('id:booking_id')) data = data.map(r => ({ ...r, id: r.booking_id }));
          return Promise.resolve({ data: single ? data[0] || null : data, error: null }).then(resolve, reject);
        },
      }; return q;
    },
  };
  f.print = { afterMark: async args => { f.writes.push({ print: args }); return { status: 'skipped' }; },
    latestJobFor: async () => null };
  f.dispatch = createTicketScanning({
    db: f.db, resolveToken: async () => f.resolved, present: r => r, actor: () => `tenant_user:${id(9)}`,
    print: f.print, flags: async () => new Map(), photos: async () => new Map(), jobs: async () => new Map(),
  });
  f.request = async (input, method = 'POST') => {
    const res = { status(n) { this.statusCode = n; return this; }, json(body) { this.body = body; return this; } };
    const handled = await f.dispatch({ method, query: method === 'GET' ? input : {}, body: method === 'POST' ? input : {} }, res, { tenantId: tenant });
    return { handled, ...res };
  };
  return f;
}

test('scan context is explicit, scalar, event-bound and requires a session only in session mode', () => {
  assert.equal(parseScanContext({}), null);
  assert.equal(parseScanContext({ sessionId }), null, 'retain the legacy session filter contract');
  assert.deepEqual(parseScanContext(selection), arrival);
  for (const input of [
    { ...selection, eventId: 'reference' }, { ...selection, eventType: 'other' },
    { ...selection, scanMode: 'session' }, { ...selection, sessionId },
    { ...selection, scanMode: ['arrival'] }, { ...selection, scanMode: 'session', sessionId, eventType: 'simple' },
  ]) assert.throws(() => parseScanContext(input), { status: 400 });
});
test('capabilities report installation absence, but never disguise an outage as an older backend', async () => {
  assert.equal(await bookingQrReady({ rpc: async () => ({ error: { code: 'PGRST202' } }) }), false);
  await assert.rejects(bookingQrReady({ rpc: async () => ({ error: { code: '57014' } }) }), { status: 503 });
});
test('scoped resolve is read-only; general arrival mark and undo send exact atomic RPC context', async () => {
  const f = fixture();
  const result = await f.request({ ...selection, token: f.resolved.token }, 'GET');
  assert.equal(result.handled, true);
  assert.deepEqual(result.body.data.scanContext, arrival);
  assert.deepEqual(f.writes, []);
  await f.request({ ...selection, action: 'mark', token: f.resolved.token, printStationId: id(8) });
  assert.equal(f.writes[0].name, 'complex_booking_qr_attendance');
  assert.deepEqual(f.writes[0].args, {
    p_tenant: tenant, p_event: eventId, p_token: f.resolved.token, p_mode: 'arrival', p_session: null,
    p_actor: `tenant_user:${id(9)}`, p_operation: 'mark', p_reason: null,
  });
  assert.ok(f.writes[1].print);
  await f.request({ ...selection, action: 'undo', token: f.resolved.token, reason: 'Correction' });
  assert.equal(f.writes[2].args.p_operation, 'undo');
  assert.equal(f.writes[2].args.p_reason, 'Correction');
});
test('new booking token never mutates without explicit context; foreign event, tenant and legacy-session mismatch are rejected', async () => {
  const f = fixture();
  await assert.rejects(f.request({ action: 'mark', token: f.resolved.token }), { status: 400 });
  await assert.rejects(f.request({ ...selection, eventId: id(99), token: f.resolved.token }), { status: 404 });
  f.resolved = { ...f.resolved, tenantId: id(99) };
  await assert.rejects(f.request({ ...selection, token: f.resolved.token }), { status: 404 });
  f.resolved = { ...f.resolved, tenantId: tenant, qrIdentity: 'legacy_session', session: { id: id(88) } };
  await assert.rejects(f.request({ ...selection, scanMode: 'session', sessionId, token: f.resolved.token }), { status: 409 });
  assert.equal(f.writes.length, 0);
});
test('session marks and legacy clients target only the chosen session and never auto-print', async () => {
  const f = fixture();
  const before = await complexBookingResolution(f.db, f.rows.complex_event_booking_checkin[0]);
  assert.equal(before.session, null);
  const result = await f.request({ ...selection, scanMode: 'session', sessionId, token: f.resolved.token, printStationId: id(8) });
  assert.equal(result.statusCode, 200);
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].args.p_session, sessionId);
  assert.equal(f.writes[0].args.p_mode, 'session');
  f.resolved = { ...f.resolved, qrIdentity: 'legacy_session', session: { id: sessionId } };
  await f.request({ token: 'legacy', action: 'mark' });
  assert.equal(f.writes[1].args.p_session, sessionId);
  assert.equal(f.writes[1].args.p_mode, 'session');
});
test('scan options and arrival dashboard are tenant-scoped, unique per booking and reject incomplete reads', async () => {
  const f = fixture();
  const options = await scanOptions(f.db, tenant, 'complex', eventId);
  assert.equal(options.bookingQrV1, true);
  assert.deepEqual(options.modes, ['arrival', 'session']);
  assert.equal(options.sessions[0].id, sessionId);
  const result = await f.request(selection, 'GET');
  assert.equal(result.body.data.attendees.length, 1);
  assert.deepEqual(result.body.data.counts, { total: 1, attended: 0 });
  assert.equal(result.body.data.attendees[0].token, f.resolved.token);
  f.fail = 'complex_event_booking';
  await assert.rejects(f.request(selection, 'GET'), { status: 503 });
});
test('database conflicts and unknown RPC outcomes never become a successful attendance mark', async () => {
  const f = fixture();
  f.db.rpc = async () => ({ error: { code: 'PT409' } });
  await assert.rejects(mutateComplexScan(f.db, f.resolved, arrival, 'staff'), { status: 409 });
  f.db.rpc = async () => ({ data: null, error: null });
  await assert.rejects(mutateComplexScan(f.db, f.resolved, arrival, 'staff'), { status: 503 });
  f.resolved.booking.status = 'cancelled';
  await assert.rejects(resolveScanContext(f.db, f.resolved, arrival), { status: 409 });
});
