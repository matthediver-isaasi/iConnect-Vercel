// Unit tests for badge-printing logic. Node 24 strips TypeScript types, so the
// dependency-free module is imported directly: `node --test tests/`.
// Kept outside src/ so the release-source allowlist is unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyScan,
  describeBadge,
  isJobPending,
  isJobTerminal,
  normalizeCheckinPrint,
  normalizePrintJob,
  normalizeStationConfig,
  normalizeStationQr,
  printerStatusLabel,
  stationTone,
} from '../src/lib/printStation.ts';

// ---- QR classification ----

test('attendee QR URLs and bare tokens classify as attendee', () => {
  assert.deepEqual(classifyScan('https://iconn.app/EventCheckIn?token=abc123'), { kind: 'attendee', token: 'abc123' });
  assert.deepEqual(classifyScan('  https://x.iconn.app/EventCheckIn?foo=1&token=a%2Bb  '), { kind: 'attendee', token: 'a+b' });
  assert.deepEqual(classifyScan('rawToken_42'), { kind: 'attendee', token: 'rawToken_42' });
});

test('desk station QR codes classify as station, never attendee', () => {
  assert.deepEqual(classifyScan('https://iconn.app/EventCheckIn?station=DESK-A1'), { kind: 'station', code: 'DESK-A1' });
  assert.deepEqual(classifyScan('iconn-station:desk_b_0002'), { kind: 'station', code: 'desk_b_0002' });
  assert.deepEqual(classifyScan('ICONN-STATION:DESKC123'), { kind: 'station', code: 'DESKC123' });
  // A station code is never returned as an attendee token.
  for (const raw of ['iconn-station:DESK-A1', 'https://iconn.app/x?station=DESK-A1']) {
    assert.notEqual(classifyScan(raw).kind, 'attendee', raw);
  }
});

test('ambiguous, malformed or foreign codes are invalid', () => {
  for (const raw of [
    '',
    '   ',
    'https://iconn.app/EventCheckIn?token=abc&station=DESK-A1',
    'https://example.com/page',
    'https://iconn.app/EventCheckIn?other=1',
    'iconn-station:',
    'iconn-station:ab', // too short
    'iconn-station:has space',
    'https://iconn.app/x?station=bad%20code',
    'hello world',
    'EventCheckIn?foo=bar',
  ]) {
    assert.deepEqual(classifyScan(raw), { kind: 'invalid' }, raw);
  }
});

// ---- Normalisation ----

test('station config: older server dashboard payloads mean printing unavailable', () => {
  assert.equal(normalizeStationConfig({ event: {}, counts: { total: 1, attended: 0 } }), null);
  assert.equal(normalizeStationConfig(null), null);
  assert.equal(normalizeStationConfig([]), null);
});

test('station config normalises settings and drops disabled/invalid stations', () => {
  const config = normalizeStationConfig({
    badgePrinting: { enabled: true, trigger: 'manual', requireStation: true, allowReprints: true, defaultCopies: 0 },
    stations: [
      { id: 's1', name: 'Desk A', hubStatus: 'ONLINE', printerStatus: 'ready', queueCount: 0 },
      { id: 's2', name: 'Desk B', enabled: false, hubStatus: 'online' },
      { name: 'no id' },
      { id: 's3', hubStatus: 'weird' },
    ],
  });
  assert.equal(config.settings.trigger, 'manual');
  assert.equal(config.settings.requireStation, true);
  assert.equal(config.settings.defaultCopies, 1);
  assert.deepEqual(config.stations.map((s) => s.id), ['s1', 's3']);
  assert.equal(config.stations[0].hubStatus, 'online');
  assert.equal(config.stations[1].hubStatus, 'unknown');
  assert.equal(config.stations[1].name, 'Print Station');
});

test('defaults are conservative when fields are missing', () => {
  const config = normalizeStationConfig({ badgePrinting: {} });
  assert.deepEqual(config.settings, {
    enabled: false, trigger: 'automatic', requireStation: false, allowReprints: false, defaultCopies: 1,
  });
  assert.deepEqual(config.stations, []);
});

test('print job and check-in print result normalisation', () => {
  assert.equal(normalizePrintJob({ id: 'j1' }), null);
  assert.equal(normalizePrintJob({ id: 'j1', status: 'queued' }).status, 'QUEUED');
  assert.equal(normalizeCheckinPrint(undefined), null);
  assert.equal(normalizeCheckinPrint({}), null);
  assert.equal(normalizeCheckinPrint({ job: { id: 'j1', status: 'QUEUED' } }).outcome, 'job_created');
  assert.equal(normalizeCheckinPrint({ outcome: 'no_station' }).job, null);
  assert.equal(normalizeCheckinPrint({ outcome: 'bogus' }), null);
});

test('station QR resolution requires a station and event', () => {
  assert.equal(normalizeStationQr({ station: { id: 's1' } }), null);
  const r = normalizeStationQr({ station: { id: 's1', name: 'Desk A' }, eventId: 'e1', eventType: 'complex' });
  assert.equal(r.station.id, 's1');
  assert.equal(r.eventType, 'complex');
});

// ---- Status mapping ----

const settings = { enabled: true, trigger: 'automatic', requireStation: false, allowReprints: true, defaultCopies: 1 };
const deskA = { id: 's1', name: 'Registration Desk A', enabled: true, hubStatus: 'online', printerStatus: 'ready', queueCount: 0 };
const job = (status, extra = {}) => ({ id: 'j1', status, stationId: 's1', stationName: 'Registration Desk A', ...extra });
const view = (over) => describeBadge({ settings, print: null, job: null, station: deskA, checkedIn: true, ...over });

test('pending and terminal statuses', () => {
  for (const s of ['CREATED', 'QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING']) {
    assert.equal(isJobPending(job(s)), true, s);
    assert.equal(isJobTerminal(job(s)), false, s);
  }
  for (const s of ['PRINTED', 'FAILED', 'CANCELLED']) {
    assert.equal(isJobPending(job(s)), false, s);
    assert.equal(isJobTerminal(job(s)), true, s);
  }
  // Unknown statuses do not poll forever.
  assert.equal(isJobPending(job('SOMETHING_NEW')), false);
  assert.equal(isJobPending(null), false);
});

test('brief wording: printed, printing, queued/busy, queued/offline, needs attention', () => {
  assert.equal(view({ job: job('PRINTED') }).title, 'Badge printed — Registration Desk A');
  assert.equal(view({ job: job('PRINTING') }).title, 'Badge printing — Registration Desk A');
  assert.equal(view({ job: job('QUEUED') }).title, 'Badge queued — Registration Desk A');
  assert.equal(
    view({ job: job('QUEUED'), station: { ...deskA, queueCount: 3 } }).title,
    'Badge queued — printer currently busy'
  );
  assert.equal(
    view({ job: job('DISPATCHED'), station: { ...deskA, hubStatus: 'offline' } }).title,
    'Badge queued — printer temporarily unavailable'
  );
  const failed = view({ job: job('FAILED', { lastErrorMessage: 'Paper out' }) });
  assert.equal(failed.title, 'Badge needs attention');
  assert.match(failed.detail, /successfully checked in/);
  assert.match(failed.detail, /Paper out/);
  assert.equal(failed.tone, 'danger');
  assert.equal(failed.canRetry, true);
  assert.equal(failed.canChooseStation, true);
});

test('reprint offered only when the event allows it', () => {
  assert.equal(view({ job: job('PRINTED') }).canReprint, true);
  assert.equal(view({ job: job('PRINTED'), settings: { ...settings, allowReprints: false } }).canReprint, false);
  assert.equal(view({ job: job('QUEUED') }).canReprint, false);
});

test('no badge panel when printing is unavailable or disabled', () => {
  assert.equal(view({ settings: null }), null);
  assert.equal(view({ settings: { ...settings, enabled: false } }), null);
  assert.equal(view({ print: { outcome: 'disabled', job: null } }), null);
  assert.equal(view({ checkedIn: false }), null);
});

test('manual trigger offers Print badge only once checked in with a station', () => {
  const manual = { ...settings, trigger: 'manual' };
  const v = view({ settings: manual, print: { outcome: 'manual', job: null } });
  assert.equal(v.canPrintNow, true);
  assert.equal(v.pending, false);
  assert.equal(view({ settings: manual, print: { outcome: 'manual', job: null }, station: null }).canPrintNow, false);
  assert.equal(view({ settings: manual, checkedIn: false }), null);
});

test('print errors never claim the check-in failed', () => {
  const v = view({ print: { outcome: 'error', job: null, message: 'Hub offline' } });
  assert.equal(v.title, 'Badge needs attention');
  assert.match(v.detail, /successfully checked in/);
  assert.doesNotMatch(`${v.title} ${v.detail}`, /check-in failed|not checked in/i);
  const none = view({ print: { outcome: 'no_station', job: null }, station: null });
  assert.equal(none.canChooseStation, true);
  assert.equal(none.canPrintNow, false);
});

test('printer status labels and station tone', () => {
  assert.equal(printerStatusLabel({ printerStatus: 'paper_out' }), 'Paper out');
  assert.equal(printerStatusLabel({ printerStatus: 'x', printerStatusLabel: 'Ready to print' }), 'Ready to print');
  assert.equal(printerStatusLabel({}), 'Unknown');
  assert.equal(stationTone(deskA), 'ok');
  assert.equal(stationTone({ ...deskA, hubStatus: 'offline' }), 'danger');
  assert.equal(stationTone({ ...deskA, printerStatus: 'paper_out' }), 'warning');
  assert.equal(stationTone({ ...deskA, hubStatus: 'degraded' }), 'warning');
});

// ---- Check-in gating ----

import { checkinGate, createScanGeneration } from '../src/lib/printStation.ts';

const cfg = (over = {}) => ({ settings: { ...settings, ...over }, stations: [deskA] });

test('settings that failed to load are unknown, never "no printing"', () => {
  assert.equal(checkinGate({ state: 'error', config: null, station: null }), 'settings_unknown');
  assert.equal(checkinGate({ state: 'loading', config: null, station: null }), 'loading');
  // Confirmed unavailable/disabled printing (older server) does not block.
  assert.equal(checkinGate({ state: 'ready', config: null, station: null }), 'ok');
});

test('required station must be chosen and still enabled at mark time', () => {
  assert.equal(checkinGate({ state: 'ready', config: cfg({ requireStation: true }), station: null }), 'station_required');
  assert.equal(checkinGate({ state: 'ready', config: cfg({ requireStation: true }), station: deskA }), 'ok');
  // Station removed by a later poll after the attendee was resolved.
  const removed = { settings: { ...settings, requireStation: true }, stations: [] };
  assert.equal(checkinGate({ state: 'ready', config: removed, station: deskA }), 'station_required');
  assert.equal(checkinGate({ state: 'ready', config: cfg(), station: null }), 'ok');
});

// ---- Scan scoping with delayed responses ----

const delay = (ms, value) => new Promise((r) => setTimeout(() => r(value), ms));

// Mirrors ScannerScreen.runBadgeAction: apply only if still on the same scan.
async function runScoped(gen, action, state) {
  const started = gen.current();
  const apply = await action();
  if (gen.isCurrent(started)) apply(state);
}

test('a late badge response for attendee A is not shown on attendee B', async () => {
  const gen = createScanGeneration();
  const state = { attendee: null, job: null };
  gen.next();
  state.attendee = 'A';
  const pending = runScoped(gen, async () => {
    const job = await delay(30, { id: 'job-A' });
    return (s) => { s.job = job; };
  }, state);
  // Operator taps "Scan next" and resolves B before A's print returns.
  gen.next();
  state.attendee = 'B';
  state.job = null;
  await pending;
  assert.equal(state.attendee, 'B');
  assert.equal(state.job, null, "A's job must not appear on B's result");
});

test('a response on the same scan is applied', async () => {
  const gen = createScanGeneration();
  const state = { job: null };
  gen.next();
  await runScoped(gen, async () => {
    const job = await delay(5, { id: 'job-A' });
    return (s) => { s.job = job; };
  }, state);
  assert.deepEqual(state.job, { id: 'job-A' });
});
