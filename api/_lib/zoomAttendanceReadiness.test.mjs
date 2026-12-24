import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { evaluateAttendance, normalizeParticipantKey, buildAttendanceSnapshotIdempotencyKey } from './attendanceEngine.js';
import { eventAttendancePolicy } from './attendancePolicy.js';
import { createZoomAttendanceMatcher } from './zoomAttendanceIdentity.js';
import { zoomAttendanceIntervalIdentities } from './zoomAttendanceIntervalIdentity.js';
import {
  applyManualAttendanceLinks, countUnmatchedParticipants, manualLinkIdempotencySuffix,
  recomputeAttendanceTargetFromStoredFacts,
} from './attendanceManualLinks.js';

const source = fs.readFileSync(new URL('./zoomAttendanceService.js', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\n/gm, '')
  .replace(/export /g, '');

async function run(durations, { nextPage = false, enabled = true, registrants = [],
  fixtureBookings = [{ id: 'booking', attendee_email: 'fixture@example.test' }],
  participantIdentity = {}, registrationError = null } = {}) {
  const snapshots = [], ledger = [];
  let requests = 0;
  const context = vm.createContext({
    console: { log() {}, error() {} }, URL, Date,
    normalizeParticipantKey, buildAttendanceSnapshotIdempotencyKey, eventAttendancePolicy,
    createZoomAttendanceMatcher, zoomAttendanceIntervalIdentities,
    applyManualAttendanceLinks, countUnmatchedParticipants, manualLinkIdempotencySuffix,
    recomputeAttendanceTargetFromStoredFacts,
    findAttendanceTargetId: async () => null,
    loadActiveManualLinks: async () => [],
    fetchZoomAttendanceRegistrants: async () => {
      if (registrationError) throw new Error(registrationError);
      return registrants;
    },
    legacyBookingMatch: candidates => candidates?.length === 1 ? candidates[0] : null,
    getZoomAccessTokenForTenant: async () => 'fixture',
    persistAttendanceSyncState: async () => {},
    persistAttendanceReport: async (_, snapshot) => { snapshots.push(snapshot); return {}; },
    supabase: { from(table) {
      const result = { data: table === 'event'
        ? { attendance_tracking_enabled: enabled, attendance_provider: 'zoom', attendance_threshold_minutes: 20 }
        : table === 'booking' ? fixtureBookings : [], error: null };
      const builder = {
        select() { return this; }, eq() { return this; }, delete() { return this; },
        single: async () => result,
        insert(rows) { ledger.push(...rows); return this; },
        then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
      };
      return builder;
    } },
    fetch: async (url) => {
      assert.equal(new URL(url).searchParams.get('include_fields'), 'registrant_id');
      requests++;
      return { ok: true, json: async () => ({
        participants: durations.map((duration, i) => ({
          user_email: 'fixture@example.test', duration,
          join_time: `2026-01-01T12:${String(i).padStart(2, '0')}:00Z`,
          ...(Array.isArray(participantIdentity) ? participantIdentity[i] : participantIdentity),
        })),
        next_page_token: nextPage ? 'more' : '',
      }) };
    },
  });
  vm.runInContext(source, context);
  const result = await context.syncAttendanceForMeeting({
    tenantId: 'tenant', eventId: 'event', zoomMeetingId: '123', zoomType: 'meeting', isComplexEvent: false,
  });
  return { result, snapshots, ledger, requests };
}

test('anonymous simultaneous joins retain every person and replay stable identities', async () => {
  const options = { participantIdentity: { user_email: '', join_time: '2026-01-01T12:00:00Z' } };
  const first = await run([60, 60, 120], options);
  const replay = await run([120, 60, 60], options);
  assert.equal(first.snapshots[0].intervals.length, 3);
  assert.equal(new Set(first.snapshots[0].intervals.map(i => i.participantKey)).size, 3);
  assert.equal(first.snapshots[0].idempotencyKey, replay.snapshots[0].idempotencyKey);
  assert.ok(first.ledger.every(row => !('_intervalIdentity' in row)));
});

test('provider identities preserve simultaneous people but deduplicate report repeats', async () => {
  const first = await run([60, 60, 60], { participantIdentity: [
    { id: 'one', user_email: '', join_time: '2026-01-01T12:00:00Z' },
    { id: 'two', user_email: '', join_time: '2026-01-01T12:00:00Z' },
    { id: 'one', user_email: '', join_time: '2026-01-01T12:00:00Z' },
  ] });
  assert.equal(first.snapshots[0].intervals.length, 2);
  assert.equal(new Set(first.snapshots[0].intervals.map(i => i.participantKey)).size, 2);
});
test('actual adapter joins repeat sessions by explicit registrant ID without leaking internal identity fields', async () => {
  const result = await run([600,600], {
    fixtureBookings:[{id:'booking',attendee_email:'old@example.test',zoom_registrant_id:'r'}],
    registrants:[{id:'r',email:'registered@example.test'}],
    participantIdentity:{registrant_id:'r',user_email:'personal@example.test'},
  });
  const snapshot=result.snapshots[0];
  assert.equal(snapshot.matches[0].bookingId,'booking');
  assert.equal(snapshot.matches[0].matchedBy,'registrant_id');
  assert.equal(evaluateAttendance({...snapshot,thresholdMinutes:snapshot.target.thresholdMinutes,syncStatus:'succeeded'})[0].status,'attended');
  assert.ok(result.ledger.every(row=>!('_identity' in row)));
  assert.ok(snapshot.intervals.every(row=>!('_identity' in row)));
});

test('registration-email reconciliation supports changed booking email in the actual adapter',async()=>{
  const result=await run([1200],{
    fixtureBookings:[{id:'booking',attendee_email:'old@example.test',zoom_registrant_id:'r'}],
    registrants:[{id:'r',email:'fixture@example.test'}],
  });
  assert.equal(result.snapshots[0].matches[0].matchedBy,'registration_email');
  assert.equal(result.snapshots[0].matches[0].bookingId,'booking');
});

test('waiting-room time cannot satisfy the attendance threshold',async()=>{
  const result=await run([1199,600],{participantIdentity:[{status:'in_meeting'},{status:'in_waiting_room'}]});
  const snapshot=result.snapshots[0];
  assert.equal(snapshot.intervals.length,1);
  assert.equal(snapshot.intervals[0].durationSeconds,1199);
  assert.equal(evaluateAttendance({...snapshot,thresholdMinutes:20,syncStatus:'succeeded'})[0].status,'below_threshold');
  assert.equal(result.ledger.length,1);
});

test('waiting-room-only report remains a complete report but provides no attendance',async()=>{
  const result=await run([3600],{participantIdentity:{status:'in_waiting_room'}});
  const snapshot=result.snapshots[0];
  assert.equal(snapshot.intervals.length,0);
  assert.equal(evaluateAttendance({...snapshot,thresholdMinutes:20,syncStatus:'succeeded'})[0].status,'absent');
});

test('unrecognised participant status fails closed without publishing outcomes',async()=>{
  const result=await run([3600],{participantIdentity:{status:'unexpected'}});
  assert.equal(result.result.success,false);
  assert.equal(result.snapshots.length,0);
});

test('mixed registrant-ID and email-only rejoins aggregate for the same resolved booking',async()=>{
  const result=await run([600,600],{
    fixtureBookings:[{id:'booking',attendee_email:'old@example.test',zoom_registrant_id:'r'}],
    registrants:[{id:'r',email:'registered@example.test'}],
    participantIdentity:[
      {registrant_id:'r',user_email:'personal@example.test'},
      {user_email:'old@example.test'},
    ],
  });
  const snapshot=result.snapshots[0];
  assert.equal(new Set(snapshot.intervals.map(i=>i.participantKey)).size,1);
  assert.equal(snapshot.matches.length,1);
  assert.equal(evaluateAttendance({...snapshot,thresholdMinutes:20,syncStatus:'succeeded'})[0].status,'attended');
});

test('registration evidence failure does not publish a partial attendance snapshot or legacy ledger',async()=>{
  const result=await run([1200],{registrationError:'registration evidence unavailable'});
  assert.equal(result.snapshots.length,0);assert.equal(result.ledger.length,0);
  assert.equal(result.result.success,false);
});

for (const [durations, expected, seconds] of [
  [[20], 'below_threshold', 20],
  [[1199], 'below_threshold', 1199],
  [[1200], 'attended', 1200],
  [[599, 600], 'below_threshold', 1199],
  [[600, 600], 'attended', 1200],
]) {
  test(`Zoom report ${durations.join('+')} seconds: ${expected}`, async () => {
    const { snapshots, ledger } = await run(durations);
    const report = snapshots[0];
    const [outcome] = evaluateAttendance({ ...report, thresholdMinutes: 20, syncStatus: 'succeeded' });
    assert.equal(outcome.status, expected);
    assert.equal(outcome.durationSeconds, seconds);
    assert.equal(ledger[0].duration_minutes, Math.round(durations[0] / 60));
    assert.equal('duration_seconds' in ledger[0], false);
  });
}
test('partial paginated reports never replace attendance', async () => {
  const { result, snapshots, ledger, requests } = await run([1200], { nextPage: true });
  assert.equal(result.success, false);
  assert.equal(requests, 20);
  assert.equal(snapshots.length, 0);
  assert.equal(ledger.length, 0);
});
test('disabled attendance makes no provider requests or writes', async () => {
  const result = await run([1200], { enabled: false });
  assert.equal(result.requests, 0);
  assert.equal(result.snapshots.length, 0);
});

const scheduler = fs.readFileSync(new URL('../zoom/attendance-auto-sync.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '').replace('export default ', '').replace(/^packageGated\(\w+\);$/m, '');
for (const [method, bearer, env, status] of [
  ['GET', 'cron', { CRON_SECRET: 'cron', ZOOM_AUTO_SYNC_SECRET: 'legacy' }, 200],
  ['POST', 'legacy', { CRON_SECRET: 'cron', ZOOM_AUTO_SYNC_SECRET: 'legacy' }, 200],
  ['GET', 'legacy', { CRON_SECRET: 'cron', ZOOM_AUTO_SYNC_SECRET: 'legacy' }, 401],
  ['GET', null, {}, 403],
  ['DELETE', 'cron', { CRON_SECRET: 'cron' }, 405],
]) {
  test(`scheduler ${method} ${bearer}: ${status}`, async () => {
    let queries = 0;
    const context = vm.createContext({
      process: { env }, console: { log() {}, error() {} },
      supabase: { from() {
        queries++;
        const q = { then(resolve) { return Promise.resolve({ data: [] }).then(resolve); } };
        for (const name of ['select', 'not', 'lt', 'lte', 'gt', 'eq', 'or']) q[name] = () => q;
        return q;
      } },
    });
    vm.runInContext(scheduler, context);
    const res = { code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await context.handler({ method, headers: { authorization: bearer && `Bearer ${bearer}` } }, res);
    assert.equal(res.code, status);
    assert.equal(queries > 0, status === 200);
  });
}
test('deployment schedules authenticated Zoom processing every ten minutes', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url)));
  assert.deepEqual(config.crons.filter(c => c.path === '/api/zoom/attendance-auto-sync'), [
    { path: '/api/zoom/attendance-auto-sync', schedule: '*/10 * * * *' },
  ]);
});
