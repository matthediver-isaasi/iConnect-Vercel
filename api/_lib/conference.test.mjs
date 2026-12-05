import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { conferenceFixture, simpleId, complexId, bookingId, complexBookingId, otherBookingId, now } from '../../tests/fixtures/conference.mjs';
import { conferenceTiming, conferenceInstant, conferenceIsToday, conferenceNext } from './conferenceTiming.js';
import { createClient } from '@supabase/supabase-js';
import {
  conferenceDatabase, conferenceRequest, conferenceStage, logConferenceFailure,
} from './conferenceDiagnostics.js';

const out = await build({
  entryPoints: [new URL('../mobile/conference/index.js', import.meta.url).pathname], bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: 'delegate-isolation', setup(p) {
    p.onResolve({ filter: /\/(database|session|checkinService)\.js$/ },
      a => ({ path: a.path.match(/([^/]+)\.js$/)[1], namespace: 'isolated' }));
    p.onLoad({ filter: /.*/, namespace: 'isolated' }, a => ({ loader: 'js', contents: {
      database: 'export const supabase=null;',
      session: 'export const getSession=async()=>null,getSessionMember=async()=>null,getSessionTenantUser=async()=>null;',
      checkinService: `const forbidden=()=>{throw new Error('Unexpected token preparation');};
        export const ensureBookingToken=forbidden,ensureComplexSessionTokens=forbidden;`,
    }[a.path] }));
  } }],
});
const { default: handler } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
async function request(f, query = {}, body) {
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  await handler({ method: body ? 'POST' : 'GET', headers: {}, query, body }, res, f.deps);
  return res;
}

test('delegate home uses attendee ownership, not purchaser identity, and returns only safe projections', async () => {
  const f = conferenceFixture();
  f.tables.booking.push(
    { ...f.tables.booking[0], id: otherBookingId, member_id: f.member.id, attendee_email: 'someone-else@example.invalid', booking_reference: 'PURCHASER-ONLY-SECRET' },
    { ...f.tables.booking[0], id: 'foreign', tenant_id: 'other-tenant', booking_reference: 'FOREIGN-SECRET' });
  f.tables.complex_event_booking.push(
    { ...f.tables.complex_event_booking[0], id: otherBookingId, member_id: f.member.id,
      attendee_email: 'someone-else@example.invalid', booking_reference: 'PURCHASER-ONLY-COMPLEX-SECRET' },
    { ...f.tables.complex_event_booking[0], id: 'foreign', tenant_id: 'other-tenant', booking_reference: 'FOREIGN-SECRET' });
  const res = await request(f, { memberId: 'another-member', email: 'someone-else@example.invalid', tenantId: 'other-tenant' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.conferenceV1, true);
  assert.deepEqual(res.body.data.viewer, { firstName: 'Ada', lastName: 'Delegate' });
  assert.equal(res.body.data.registrations.upcoming.length, 2);
  assert.equal(res.body.data.registrations.upcoming.flatMap(c => c.tickets).length, 2);
  const json = JSON.stringify(res.body);
  assert.doesNotMatch(json, /must-never-leak|PURCHASER-ONLY|FOREIGN-SECRET|total_paid|member_id|attendee_email|provider_secret/);
  assert.ok(res.body.data.todayTickets.some(t => t.qr.payload === 'simple-existing-token'));
  assert.ok(res.body.data.todayTickets.some(t => t.qr.payload === 'complex-existing-token'));
  assert.ok(res.body.data.todayTickets.every(t => t.eventTitle));
  assert.deepEqual(f.prepared, []);
  assert.match(res.headers['Cache-Control'], /private.*no-store/);
});

test('a delegate denied desk access can use Conference, but My Tickets exclusion and revocation apply immediately', async () => {
  const f = conferenceFixture();
  assert.equal((await request(f)).statusCode, 200);
  for (const excluded of [['events.my-tickets'], ['events'], ['page_MyTickets']]) {
    f.tables.role[0].excluded_features = excluded;
    assert.equal((await request(f)).statusCode, 403);
  }
  f.tables.role[0].excluded_features = [];
  f.member.member_excluded_features = ['events.my-tickets'];
  assert.equal((await request(f)).statusCode, 403);
  f.member.member_excluded_features = [];
  assert.equal((await request(f)).statusCode, 200);
  f.session = null;
  assert.equal((await request(f)).statusCode, 401);
});

test('missing and foreign roles/session tenancy deny; validated tenant users still see only their own attendee tickets', async () => {
  for (const change of [
    f => { f.tables.role = []; }, f => { f.tables.role[0].tenant_id = 'foreign'; },
    f => { f.session.data.tenantId = 'foreign'; },
  ]) {
    const f = conferenceFixture(); change(f);
    assert.equal((await request(f)).statusCode, 403);
  }
  const f = conferenceFixture();
  f.user = { ...f.member, _sessionTenantId: f.member.tenant_id }; f.member = null; f.tables.role = [];
  assert.equal((await request(f)).statusCode, 200);
  f.user.email = 'admin-not-attending@example.invalid';
  assert.deepEqual((await request(f)).body.data.registrations.upcoming, []);
});

test('literal wildcard and punctuation addresses never match another attendee', async () => {
  for (const email of ['jo_n@example.invalid', 'jo%n@example.invalid', 'jo*n@example.invalid', 'a(b)@example.invalid']) {
    const f = conferenceFixture(); f.member.email = email;
    f.tables.booking[0].attendee_email = email;
    f.tables.booking.push({ ...f.tables.booking[0], id: otherBookingId, attendee_email: 'john@example.invalid', booking_reference: 'OTHER-ATTENDEE' });
    f.tables.complex_event_booking = [];
    const res = await request(f);
    assert.equal(res.statusCode, 200, email);
    assert.equal(res.body.data.registrations.upcoming[0].tickets.length, 1, email);
    assert.doesNotMatch(JSON.stringify(res.body), /OTHER-ATTENDEE/);
  }
  const f = conferenceFixture(); f.tables.booking[0].attendee_email = f.member.email.toUpperCase();
  assert.equal((await request(f)).body.data.registrations.upcoming.find(c => c.event.type === 'simple').tickets.length, 1);
});

test('complex agenda reuses tracks AND local days, excludes hidden names and preserves separate booking/session QR identities', async () => {
  const f = conferenceFixture();
  f.tables.complex_event_booking.push({ ...f.tables.complex_event_booking[0], id: otherBookingId, ticket_class_id: 'a' });
  const res = await request(f, { action: 'agenda', eventType: 'complex', eventId: complexId });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.tracks.map(t => t.id), ['a']);
  assert.equal(res.body.data.entries.filter(e => e.id === 'shared').length, 1);
  assert.deepEqual(res.body.data.entries.find(e => e.id === 'shared').trackIds, ['a']);
  assert.equal(res.body.data.tickets.filter(t => t.sessionId === 'shared').length, 2);
  assert.equal(new Set(res.body.data.tickets.map(t => t.key)).size, res.body.data.tickets.length);
  assert.doesNotMatch(JSON.stringify(res.body), /Unpurchased|Other Research ticket|must-never-leak/);
});

test('shared-session tracks are projected per ticket before day-limited programmes merge', async () => {
  const f = conferenceFixture();
  f.tables.complex_event_ticket_class.find(t => t.id === 'b').all_days = false;
  f.tables.complex_event_ticket_class.find(t => t.id === 'b').valid_days = ['2026-05-11'];
  f.tables.complex_event_booking.push({ ...f.tables.complex_event_booking[0], id: otherBookingId, ticket_class_id: 'b' });
  const res = await request(f, { action: 'agenda', eventType: 'complex', eventId: complexId });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.entries.find(e => e.id === 'shared').trackIds, ['a']);
  assert.ok(!res.body.data.tracks.some(t => t.id === 'b'));
});

test('pending, cancelled and online registrations never disclose QR tokens or gain an agenda', async () => {
  for (const status of ['pending', 'cancelled']) {
    const f = conferenceFixture(); f.tables.booking[0].status = status;
    f.tables.complex_event_booking[0].status = status;
    const res = await request(f);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.data.todayTickets, []);
    assert.equal(res.body.data.next, null);
    assert.equal(res.body.data.registrations.upcoming[0].canOpenAgenda, false);
    assert.equal((await request(f, { action: 'agenda', eventType: 'simple', eventId: simpleId })).statusCode, 404);
    assert.equal((await request(f, {}, { action: 'prepare-ticket', eventType: 'simple', bookingId })).statusCode, 409);
  }
  const f = conferenceFixture(); f.tables.event[0].is_online = true; f.tables.complex_event[0].is_online = true;
  assert.deepEqual((await request(f)).body.data.todayTickets, []);
  assert.equal((await request(f, {}, { action: 'prepare-ticket', eventType: 'complex', bookingId: complexBookingId })).statusCode, 409);
  assert.deepEqual(f.prepared, []);
});

test('QR-disabled events hide identities without removing registrations', async () => {
  const f = conferenceFixture();
  f.tables.event[0].qr_on_confirmation = false; f.tables.complex_event[0].qr_on_confirmation = false;
  const res = await request(f);
  assert.equal(res.body.data.registrations.upcoming.length, 2);
  assert.deepEqual(res.body.data.todayTickets, []);
  const agenda = await request(f, { action: 'agenda', eventType: 'complex', eventId: complexId });
  assert.ok(agenda.body.data.tickets.every(t => t.qr.payload === null));
  assert.equal((await request(f, {}, { action: 'prepare-ticket', eventType: 'simple', bookingId })).statusCode, 409);
});

test('complete bounded reads include more than one page and preserve deleted event history', async () => {
  const f = conferenceFixture(); f.tables.complex_event_booking = [];
  f.tables.booking = Array.from({ length: 505 }, (_, i) => ({ ...f.tables.booking[0], id: `booking-${String(i).padStart(4, '0')}` }));
  f.tables.booking.push({ ...f.tables.booking[0], id: 'detached', status: 'cancelled', event_id: null, event_name: 'Historical deleted meeting' });
  const res = await request(f);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.registrations.upcoming[0].tickets.length, 505);
  assert.equal(res.body.data.registrations.unavailable[0].event.title, 'Historical deleted meeting');
  assert.equal(res.body.data.registrations.unavailable[0].canOpenAgenda, false);
  assert.ok(f.calls.some(c => c.table === 'booking' && c.page?.[0] === 500));
  f.missingSnapshot = true;
  assert.equal((await request(f)).statusCode, 200);
});

test('read/scope errors never become empty or broadened programmes', async () => {
  for (const table of ['role', 'booking', 'complex_event_booking', 'event', 'complex_event',
    'complex_event_session', 'complex_event_session_track', 'complex_event_ticket_class', 'complex_event_track',
    'complex_event_session_checkin', 'event_agenda_item']) {
    const f = conferenceFixture(); f.fail = table;
    const res = await request(f);
    assert.equal(res.statusCode, 503, table); assert.equal(res.body.code, 'CONFERENCE_UNAVAILABLE');
    assert.match(res.headers['Cache-Control'], /private.*no-store/);
    assert.equal(res.headers.Vary, 'Cookie, Authorization, Host');
    assert.equal(f.diagnostics.length, 1, table);
    assert.equal(f.diagnostics[0][1].requestId, res.headers['X-Conference-Request-Id']);
    assert.deepEqual(f.prepared, []);
  }
});

test('post-authentication projection failures retain the stage and safe SQL code without disclosing provider messages', async () => {
  const f = conferenceFixture();
  f.user = { ...f.member, _sessionTenantId: f.member.tenant_id };
  f.member = null;
  f.missingColumns = { complex_event_session: ['start_time', 'event_id'] };
  const res = await request(f);
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, {
    error: 'Conference information could not be verified. Please retry.', code: 'CONFERENCE_UNAVAILABLE',
  });
  const detail = f.diagnostics[0][1];
  assert.equal(detail.stage, 'complex-programme');
  // The canonical reader tries both supported schemas. Neither may convert a
  // missing required projection into an empty successful programme.
  assert.equal(f.calls.filter(c => c.table === 'complex_event_session').length, 2);
  assert.deepEqual(detail.reads, [{
    stage: 'complex-programme', table: 'complex_event_session', code: '42703', missingColumn: 'event_id',
    priorFailures: [{ code: '42703', missingColumn: 'start_time' }],
  }]);
  assert.equal(detail.errors[0].reason, 'programme-failed');
  assert.doesNotMatch(JSON.stringify(res.body), /start_time|42703|complex-programme/);
  assert.deepEqual(f.prepared, []);

  const sensitive = conferenceFixture();
  sensitive.fail = 'booking';
  sensitive.providerError = {
    code: '42501',
    message: 'provider-secret delegate@example.invalid Bearer must-never-leak',
    details: 'attendee_email=delegate@example.invalid token=simple-existing-token',
    hint: 'https://private-provider.invalid/secret',
  };
  assert.equal((await request(sensitive)).statusCode, 503);
  const log = JSON.stringify(sensitive.diagnostics);
  assert.doesNotMatch(log, /provider-secret|@|Bearer|must-never-leak|attendee_email|existing-token|https:/);
  assert.ok(log.includes('42501'));
  assert.equal(sensitive.diagnostics[0][1].stage, 'simple-bookings');
});

test('successful compatibility retries are not logged as unresolved failures and requests do not share diagnostic state', async () => {
  const legacy = conferenceFixture();
  legacy.missingSnapshot = true;
  legacy.fail = 'event_agenda_item';
  const ordinary = conferenceFixture();
  const [failed, success] = await Promise.all([request(legacy), request(ordinary)]);
  assert.equal(failed.statusCode, 503);
  assert.equal(success.statusCode, 200);
  assert.notEqual(failed.headers['X-Conference-Request-Id'], success.headers['X-Conference-Request-Id']);
  assert.equal(ordinary.diagnostics.length, 0);
  assert.equal(legacy.diagnostics.length, 1);
  assert.equal(legacy.diagnostics[0][1].stage, 'simple-agenda');
  assert.deepEqual(legacy.diagnostics[0][1].reads.map(r => r.table), ['event_agenda_item']);
  assert.equal(legacy.diagnostics[0][1].requestId, failed.headers['X-Conference-Request-Id']);
});

test('diagnostics preserve unexpected session failures, denial behavior and private response headers', async () => {
  const f = conferenceFixture();
  f.deps.readSession = async () => {
    throw Object.assign(new Error('sensitive session details'), {
      code: 'SESSION_UNAVAILABLE', cause: {
        code: '42501', message: 'provider-private-secret', cause: { code: 'ENOTFOUND', message: 'private-hostname' },
      },
    });
  };
  const res = await request(f);
  assert.equal(res.statusCode, 503);
  assert.equal(f.diagnostics[0][1].stage, 'session');
  assert.equal(f.diagnostics[0][1].errors[1].code, '42501');
  assert.equal(f.diagnostics[0][1].errors[2].code, 'ENOTFOUND');
  assert.doesNotMatch(JSON.stringify(f.diagnostics), /sensitive session details|provider-private-secret|private-hostname/);
  const denied = conferenceFixture();
  denied.session = null;
  assert.equal((await request(denied)).statusCode, 401);
  denied.session = { data: { tenantId: 'programme-tenant' } };
  denied.tables.role[0].excluded_features = ['events.my-tickets'];
  const forbidden = await request(denied);
  assert.equal(forbidden.statusCode, 403);
  assert.match(forbidden.headers['Cache-Control'], /private.*no-store/);
  assert.equal(forbidden.headers.Vary, 'Cookie, Authorization, Host');
  assert.equal(denied.diagnostics.length, 0);
  const unloggable = conferenceFixture();
  unloggable.fail = 'booking';
  unloggable.deps.logConferenceFailure = () => { throw new Error('logger unavailable'); };
  assert.equal((await request(unloggable)).statusCode, 503);
});

test('diagnostics observe real Supabase query builders without changing transport, filters or schema errors', async () => {
  const calls = [], logs = [];
  const db = conferenceDatabase(createClient('https://conference.example.invalid', 'fixture-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => {
      const query = new URL(url);
      calls.push({ path: query.pathname, params: query.searchParams });
      assert.equal(init.method, 'GET');
      return new Response(JSON.stringify({
        code: '42703', message: 'column complex_event_session.duration_minutes does not exist',
        details: 'private-provider-message', hint: 'Bearer secret@example.invalid',
      }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; } };
  await conferenceRequest(res, async () => {
    try {
      await conferenceStage('complex-programme', async () => {
        const result = await db.from('complex_event_session').select('id,duration_minutes')
          .eq('tenant_id', 'fixture-tenant').in('complex_event_id', ['fixture-event'])
          .order('id').range(0, 499).abortSignal(new AbortController().signal);
        assert.equal(result.error.code, '42703');
        assert.equal(result.error.details, 'private-provider-message');
        throw new Error('An outer helper discarded the provider error');
      });
    } catch (error) {
      logConferenceFailure(error, (...args) => logs.push(args));
    }
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/rest/v1/complex_event_session');
  assert.equal(calls[0].params.get('tenant_id'), 'eq.fixture-tenant');
  assert.equal(calls[0].params.get('complex_event_id'), 'in.(fixture-event)');
  assert.deepEqual(logs[0][1].reads, [{
    stage: 'complex-programme', table: 'complex_event_session', code: '42703', missingColumn: 'duration_minutes',
  }]);
  assert.equal(logs[0][1].requestId, res.headers['X-Conference-Request-Id']);
  assert.doesNotMatch(JSON.stringify(logs), /private-provider-message|secret@|fixture-tenant|fixture-event/);
});

test('agenda is chronological and contextual next-item changes as sessions progress', async () => {
  const f = conferenceFixture(); f.tables.complex_event_booking = [];
  let res = await request(f);
  assert.equal(res.body.data.next.title, 'Clinical workshop');
  assert.equal(res.body.data.next.timing.state, 'live');
  f.deps.now = () => '2026-05-12T10:00:00Z';
  res = await request(f);
  assert.equal(res.body.data.next, null);
  const agenda = await request(f, { action: 'agenda', eventType: 'simple', eventId: simpleId });
  assert.equal(agenda.body.data.entries[0].timing.state, 'past');
  assert.equal(agenda.body.data.entries[0].description, 'Clinical workshop');
  assert.equal(agenda.body.data.event.location, 'Workshop room');
});

test('QR preparation is attendee-owned, idempotent and never invoked by GET', async () => {
  const f = conferenceFixture(); f.tables.booking[0].check_in_token = null;
  assert.equal((await request(f)).body.data.todayTickets.find(t => t.bookingId === bookingId).qr.status, 'not_prepared');
  assert.deepEqual(f.prepared, []);
  const body = { action: 'prepare-ticket', eventType: 'simple', bookingId };
  const first = await request(f, {}, body), second = await request(f, {}, body);
  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.body.data.tickets, second.body.data.tickets);
  assert.equal(first.body.data.tickets[0].qr.payload, 'prepared-simple');
  assert.ok(f.prepared.every(p => p.strict && p.tenant === 'programme-tenant'));
  f.tables.booking[0].attendee_email = 'new-owner@example.invalid';
  assert.equal((await request(f, {}, body)).statusCode, 404);
  assert.equal(f.prepared.length, 2);
  assert.equal(f.tables.booking[0].status, 'confirmed');
});

test('complex QR preparation uses existing identities and rejects missing/changed ownership before disclosure', async () => {
  const f = conferenceFixture();
  const body = { action: 'prepare-ticket', eventType: 'complex', bookingId: complexBookingId };
  const res = await request(f, {}, body);
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.data.tickets.every(t => t.qr.status === 'ready' && !['hidden', 'duplicate', 'b-tue', 'a-mon'].includes(t.sessionId)));
  f.deps.ensureComplex = async () => [];
  assert.equal((await request(f, {}, body)).statusCode, 503);
  f.deps.ensureComplex = async () => {
    f.tables.complex_event_booking[0].attendee_email = 'new-owner@example.invalid'; return [];
  };
  assert.equal((await request(f, {}, body)).statusCode, 404);
  const simple = conferenceFixture();
  simple.deps.ensureSimple = async () => {
    simple.tables.booking[0].attendee_email = 'new-owner@example.invalid'; return 'must-not-be-disclosed';
  };
  const transferred = await request(simple, {}, { action: 'prepare-ticket', eventType: 'simple', bookingId });
  assert.equal(transferred.statusCode, 404);
  assert.doesNotMatch(JSON.stringify(transferred.body), /must-not-be-disclosed/);
});

test('preparation rechecks changed QR settings and current track/day coverage before returning tokens', async () => {
  const f = conferenceFixture();
  const original = f.deps.ensureComplex;
  f.deps.ensureComplex = async (...args) => {
    const result = await original(...args);
    f.tables.complex_event_ticket_class.find(t => t.id === 'a-tue').valid_days = [];
    return result;
  };
  const narrowed = await request(f, {}, { action: 'prepare-ticket', eventType: 'complex', bookingId: complexBookingId });
  assert.equal(narrowed.statusCode, 200);
  assert.deepEqual(narrowed.body.data.tickets, []);
  const simple = conferenceFixture();
  simple.deps.ensureSimple = async () => {
    simple.tables.event[0].qr_on_confirmation = false; return 'must-not-be-disclosed';
  };
  const disabled = await request(simple, {}, { action: 'prepare-ticket', eventType: 'simple', bookingId });
  assert.equal(disabled.statusCode, 409);
  assert.doesNotMatch(JSON.stringify(disabled.body), /must-not-be-disclosed/);
});

test('invalid/direct navigation, unknown mutations and unsupported methods cannot access another attendee', async () => {
  const f = conferenceFixture();
  assert.equal((await request(f, { action: 'agenda', eventType: 'simple', eventId: 'invalid' })).statusCode, 400);
  assert.equal((await request(f, { action: 'agenda', eventType: 'simple', eventId: otherBookingId })).statusCode, 404);
  assert.equal((await request(f, {}, { action: 'mark', eventType: 'simple', bookingId })).statusCode, 400);
  assert.deepEqual(f.prepared, []);
  const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
  await handler({ method: 'DELETE' }, res, { readSession() { throw new Error('must not authenticate'); } });
  assert.equal(res.statusCode, 405);
});

test('event-local today, explicit offsets and DST gaps/repeated minutes never use the server/phone zone', () => {
  const n = new Date('2026-05-12T00:30:00Z');
  const london = conferenceTiming('2026-05-12', '2026-05-12', 'Europe/London', n);
  const newYork = conferenceTiming('2026-05-12', '2026-05-12', 'America/New_York', n);
  assert.equal(conferenceIsToday(london, n), true);
  assert.equal(conferenceIsToday(newYork, n), false);
  assert.equal(london.startsAt, null);
  assert.equal(conferenceInstant('2026-05-12T10:00:00', 'Europe/London'), '2026-05-12T09:00:00.000Z');
  assert.equal(conferenceInstant('2027-03-28T01:30:00', 'Europe/London'), null);
  assert.equal(conferenceInstant('2027-10-31T01:30:00', 'Europe/London'), null);
  assert.equal(conferenceInstant('2027-10-31T01:30:00+01:00', 'Europe/London'), '2027-10-31T00:30:00.000Z');
  assert.equal(conferenceInstant('2026-02-31T10:00:00Z', 'Europe/London'), null);
  const spanning = conferenceTiming('2026-05-11T23:00:00Z', '2026-05-12T02:00:00Z', 'UTC', n, { session: true });
  assert.equal(spanning.state, 'live'); assert.equal(conferenceIsToday(spanning, n), true);
  const midnightEnd = conferenceTiming('2026-05-11T23:00:00Z', '2026-05-12T00:00:00Z', 'UTC', n, { session: true });
  assert.equal(conferenceIsToday(midnightEnd, n), false);
  assert.throws(() => conferenceTiming(now, null, 'Invalid/Timezone', n));
});

test('next item is deterministic, counts simultaneous entitled alternatives, hides after end and never invents date-only clocks', () => {
  const n = new Date(now), eventId = complexId;
  const candidates = ['a', 'b'].map(sessionId => ({ key: sessionId, eventId, eventType: 'complex',
    sessionId, title: sessionId, location: 'Room', basis: 'ticket_entitlement',
    timing: conferenceTiming('2026-05-12T09:00:00Z', '2026-05-12T10:00:00Z', 'UTC', n, { session: true }) }));
  assert.equal(conferenceNext(candidates).alternativeCount, 1);
  assert.equal(conferenceNext(candidates).sessionId, 'a');
  assert.equal(conferenceNext(candidates.map(c => ({ ...c, timing: { ...c.timing, state: 'past' } }))), null);
  assert.equal(conferenceNext([{ ...candidates[0], timing: conferenceTiming('2026-05-12', null, 'UTC', n) }]), null);
});
