import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { conferenceFixture, simpleId, complexId, bookingId, complexBookingId, otherBookingId, now } from '../../tests/fixtures/conference.mjs';
import { conferenceTiming, conferenceInstant, conferenceIsToday, conferenceNext, conferenceUpNext } from './conferenceTiming.js';
import { createClient } from '@supabase/supabase-js';
import {
  conferenceDatabase, conferenceRequest, conferenceStage, logConferenceFailure,
} from './conferenceDiagnostics.js';
import { ensureComplexSessionTokens as realEnsureComplexSessionTokens } from './checkinService.js';

const out = await build({
  entryPoints: [new URL('../mobile/conference/index.js', import.meta.url).pathname], bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: 'delegate-isolation', setup(p) {
     // Home/agenda must not load the optional badge graph. The actual badge
     // action and renderer are exercised in delegateBadgePreview.test.mjs.
     p.onResolve({ filter: /\/delegateBadgePreview\.js$/ },
       () => ({ path: new URL('./delegateBadgePreview.js', import.meta.url).href, external: true }));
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

const speakerId = n => `30000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
function speakerFixture() {
  const f = conferenceFixture();
  f.tables.speaker = [1, 2, 3, 4, 5].map(n => ({
    id: speakerId(n), tenant_id: f.member.tenant_id, is_active: true,
    full_name: `Speaker ${n}`, email: `speaker${n}@example.invalid`,
    job_title: 'Clinical lead', organization: 'Example institute',
    profile_photo_url: '/avatars/speaker.png',
    biography: '<p>Research &amp; teaching.</p><p>Second paragraph.</p>',
    private_notes: 'NEVER-RETURN-INTERNAL-NOTES', member_id: 'NEVER-RETURN-LINKED-MEMBER',
  }));
  return f;
}
const speakerAgenda = (f, type = 'simple', extra = {}) => request(f, {
  action: 'agenda', eventType: type, eventId: type === 'simple' ? simpleId : complexId, ...extra,
});

test('the public speaker catalogue projection remains email-free', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../_routes/public/speakers.js', import.meta.url), 'utf8');
  const projection = source.match(/\.select\(`([\s\S]*?)`\)/)?.[1];
  assert.ok(projection, 'Review the public projection if the query format changes');
  assert.doesNotMatch(projection, /\bemail\b/i);
});

test('speaker profiles follow explicit simple-event and agenda assignments in authored order', async () => {
  const f = speakerFixture();
  f.tables.event[0].speaker_ids = [speakerId(2), speakerId(1), speakerId(2)];
  f.tables.event_agenda_item[0].speaker_ids = [speakerId(3), speakerId(1), 'not-a-uuid'];
  const res = await speakerAgenda(f);
  assert.equal(res.statusCode, 200);
  const data = res.body.data;
  assert.equal(data.speakerProfilesV1, true);
  assert.deepEqual(data.event.speakerIds, [speakerId(2), speakerId(1), speakerId(3)]);
  assert.deepEqual(data.entries[0].speakerIds, [speakerId(3), speakerId(1)]);
  assert.deepEqual(data.speakers.map(s => s.id), data.event.speakerIds);
  assert.deepEqual(data.speakers[0], {
    id: speakerId(2), fullName: 'Speaker 2', email: 'speaker2@example.invalid',
    jobTitle: 'Clinical lead', organisation: 'Example institute', avatarUrl: '/avatars/speaker.png',
    biography: 'Research & teaching.\nSecond paragraph.',
  });
  assert.doesNotMatch(JSON.stringify(data), /NEVER-RETURN|private_notes|member_id/);
  assert.match(res.headers['Cache-Control'], /private.*no-store/);
  assert.deepEqual(f.prepared, []);
});

test('complex speaker aggregates exclude other days, unpurchased tracks and hidden sessions', async () => {
  const f = speakerFixture();
  for (const s of f.tables.complex_event_session) {
    s.speaker_ids = [speakerId(['hidden', 'a-mon', 'b-tue', 'duplicate'].includes(s.id) ? 5 : 1)];
  }
  f.tables.complex_event_session.find(s => s.id === 'a-tue').speaker_ids = [speakerId(2), speakerId(1)];
  const res = await speakerAgenda(f, 'complex', { speakerIds: speakerId(5), sessionId: 'hidden' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.speakerProfilesV1, true);
  assert.deepEqual(new Set(res.body.data.event.speakerIds), new Set([speakerId(1), speakerId(2)]));
  assert.deepEqual(res.body.data.entries.find(e => e.id === 'a-tue').speakerIds, [speakerId(2), speakerId(1)]);
  assert.doesNotMatch(JSON.stringify(res.body), /Speaker 5|speaker5@example|30000000-0000-4000-8000-000000000005/);
  assert.ok(f.calls.filter(c => c.table === 'complex_event').every(c => !c.columns.includes('speaker_ids')));
});

test('inactive, deleted and foreign speakers never resolve through a valid event assignment', async () => {
  const f = speakerFixture();
  f.tables.event[0].speaker_ids = [1, 2, 3, 6].map(speakerId);
  f.tables.speaker[1].is_active = false;
  f.tables.speaker[2].tenant_id = 'foreign-tenant';
  const data = (await speakerAgenda(f)).body.data;
  assert.equal(data.speakerProfilesV1, true);
  assert.deepEqual(data.event.speakerIds, [speakerId(1)]);
  assert.deepEqual(data.speakers.map(s => s.id), [speakerId(1)]);
  assert.doesNotMatch(JSON.stringify(data), /speaker2@example|speaker3@example/);
});

test('training assignments use agenda ownership, not stale parent speaker arrays', async () => {
  const f = speakerFixture();
  f.tables.event[0].is_training = true;
  f.tables.event[0].speaker_ids = [speakerId(5)];
  f.tables.event_agenda_item[0].speaker_ids = [speakerId(2)];
  const data = (await speakerAgenda(f)).body.data;
  assert.deepEqual(data.event.speakerIds, [speakerId(2)]);
  assert.deepEqual(data.entries[0].speakerIds, [speakerId(2)]);
});

test('an event without agenda rows uses its explicit speakers on the synthetic event card', async () => {
  const f = speakerFixture();
  f.tables.event[0].speaker_ids = [speakerId(2)];
  f.tables.event_agenda_item = [];
  const data = (await speakerAgenda(f)).body.data;
  assert.equal(data.entries[0].id, `event:${simpleId}`);
  assert.deepEqual(data.entries[0].speakerIds, [speakerId(2)]);
});

test('hidden speaker display suppresses every profile without loading the catalogue', async () => {
  for (const type of ['simple', 'complex']) {
    const f = speakerFixture();
    f.tables[type === 'simple' ? 'event' : 'complex_event'][0].speaker_display_mode = 'hidden';
    f.tables.event[0].speaker_ids = [speakerId(1)];
    f.tables.complex_event_session.forEach(s => { s.speaker_ids = [speakerId(1)]; });
    const data = (await speakerAgenda(f, type)).body.data;
    assert.equal(data.speakerProfilesV1, true);
    assert.deepEqual(data.speakers, []);
    assert.deepEqual(data.event.speakerIds, []);
    assert.ok(data.entries.every(e => e.speakerIds.length === 0));
    assert.equal(f.calls.some(c => c.table === 'speaker'), false);
  }
});

test('empty assignments do not fetch the speaker directory and home never includes speaker email', async () => {
  const f = speakerFixture();
  assert.deepEqual((await speakerAgenda(f)).body.data.speakers, []);
  assert.equal(f.calls.some(c => c.table === 'speaker'), false);
  f.tables.event[0].speaker_ids = [speakerId(1)];
  const home = await request(f);
  assert.equal(home.body.data.speakers, undefined);
  assert.equal(home.body.data.speakerProfilesV1, undefined);
  assert.doesNotMatch(JSON.stringify(home.body), /speaker1@example/);
});

test('speaker failures and missing schema preserve tickets and withdraw the capability without partial profiles', async () => {
  for (const missingColumn of [false, true]) {
    const f = speakerFixture();
    f.tables.event[0].speaker_ids = [speakerId(1)];
    if (missingColumn) f.missingColumns = { speaker: ['email'] };
    else { f.fail = 'speaker'; f.providerError = { code: 'PGRST204', message: 'PRIVATE-PROVIDER-ERROR speaker1@example.invalid' }; }
    const res = await speakerAgenda(f);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.speakerProfilesV1, false);
    assert.deepEqual(res.body.data.speakers, []);
    assert.deepEqual(res.body.data.event.speakerIds, []);
    assert.ok(res.body.data.entries.every(e => e.speakerIds.length === 0));
    assert.equal(res.body.data.tickets[0].bookingId, bookingId);
    assert.equal(f.diagnostics[0][1].stage, 'agenda-speakers');
    assert.doesNotMatch(JSON.stringify([res.body, f.diagnostics]), /PRIVATE-PROVIDER|speaker1@example/);
    f.fail = null; f.missingColumns = {};
    assert.equal((await speakerAgenda(f)).body.data.speakerProfilesV1, true);
  }
});

test('incomplete assignment discovery does not publish a partially verified speaker collection', async () => {
  const f = speakerFixture();
  f.tables.event[0].speaker_ids = [speakerId(1)];
  f.missingColumns = { event_agenda_item: ['speaker_ids'] };
  const res = await speakerAgenda(f);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.speakerProfilesV1, false);
  assert.deepEqual(res.body.data.speakers, []);
  assert.equal(res.body.data.entries.length, 1);
});

test('nullable profiles and unsafe avatar schemes produce a safe native projection', async () => {
  const f = speakerFixture();
  f.tables.event[0].speaker_ids = [speakerId(1)];
  Object.assign(f.tables.speaker[0], {
    full_name: '', job_title: null, organization: null, email: 'bad@example.invalid\r\nBcc: private@example.invalid',
    profile_photo_url: 'javascript:alert(1)',
    biography: '<script>PRIVATE-SCRIPT</script><style>PRIVATE-STYLE</style><p>A &#38; B &#x1F600;</p>',
  });
  const speaker = (await speakerAgenda(f)).body.data.speakers[0];
  assert.deepEqual(speaker, {
    id: speakerId(1), fullName: 'Speaker', jobTitle: null, organisation: null,
    email: null, avatarUrl: null, biography: 'A & B 😀',
  });
});

test('speaker discovery is batched and never silently truncates a large assignment list', async () => {
  const f = speakerFixture();
  const base = f.tables.speaker[0];
  f.tables.speaker = Array.from({ length: 205 }, (_, n) => ({ ...base, id: speakerId(n + 1) }));
  f.tables.event[0].speaker_ids = f.tables.speaker.map(s => s.id).reverse();
  const data = (await speakerAgenda(f)).body.data;
  assert.equal(data.speakerProfilesV1, true);
  assert.deepEqual(data.speakers.map(s => s.id), f.tables.event[0].speaker_ids);
  assert.equal(f.calls.filter(c => c.table === 'speaker').length, 3);
});

test('failure in a later speaker batch discards profiles already read from earlier batches', async () => {
  const f = speakerFixture();
  const base = f.tables.speaker[0];
  f.tables.speaker = Array.from({ length: 105 }, (_, n) => ({ ...base, id: speakerId(n + 1) }));
  f.tables.event[0].speaker_ids = f.tables.speaker.map(s => s.id);
  const from = f.db.from.bind(f.db);
  let speakerReads = 0;
  f.db.from = table => {
    const q = from(table);
    if (table === 'speaker' && ++speakerReads === 2) {
      q.then = (resolve, reject) => Promise.resolve({ data: null, error: { code: 'PGRST204' } }).then(resolve, reject);
    }
    return q;
  };
  const data = (await speakerAgenda(f)).body.data;
  assert.equal(speakerReads, 2);
  assert.equal(data.speakerProfilesV1, false);
  assert.deepEqual(data.speakers, []);
  assert.deepEqual(data.event.speakerIds, []);
  assert.equal(data.tickets[0].bookingId, bookingId);
});

test('revoked, purchaser-only and foreign-event access is denied before reading speaker profiles', async () => {
  for (const change of [
    f => { f.session = null; },
    f => { f.tables.role[0].excluded_features = ['events.my-tickets']; },
    f => { f.tables.booking[0].attendee_email = 'another-attendee@example.invalid'; },
    f => { f.tables.event[0].tenant_id = 'foreign-tenant'; },
    f => { f.tables.booking[0].status = 'cancelled'; },
  ]) {
    const f = speakerFixture(); change(f);
    assert.ok([401, 403, 404].includes((await speakerAgenda(f)).statusCode));
    assert.equal(f.calls.some(c => c.table === 'speaker'), false);
  }
});

test('a stalled speaker provider cannot indefinitely block an otherwise usable agenda', { timeout: 10000 }, async () => {
  const f = speakerFixture();
  f.tables.event[0].speaker_ids = [speakerId(1)];
  const from = f.db.from.bind(f.db);
  f.db.from = table => {
    const q = from(table);
    if (table === 'speaker') q.then = () => new Promise(() => {});
    return q;
  };
  const res = await speakerAgenda(f);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.speakerProfilesV1, false);
  assert.equal(res.body.data.tickets[0].bookingId, bookingId);
});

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
  const notAttending = (await request(f)).body.data;
  assert.deepEqual(notAttending.registrations.upcoming, []);
  assert.deepEqual(notAttending.upNext.items, []);
  assert.equal(notAttending.upNext.initialItemId, null);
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

function linkSessionToEveryTrack(f, sessionId = 'shared') {
  f.tables.complex_event_session_track = f.tables.complex_event_session_track
    .filter(row => row.complex_event_session_id !== sessionId);
  for (const track of f.tables.complex_event_track.filter(t => t.complex_event_id === complexId)) {
    f.tables.complex_event_session_track.push({
      tenant_id: f.member.tenant_id, complex_event_session_id: sessionId, complex_event_track_id: track.id,
    });
  }
}

test('agenda All tracks is authoritative across the full event, not the delegate-visible track list', async () => {
  const f = conferenceFixture();
  const baseline = await speakerAgenda(f, 'complex');
  assert.equal(baseline.statusCode, 200);
  assert.deepEqual(baseline.body.data.tracks.map(t => t.id), ['a']);
  const entry = id => baseline.body.data.entries.find(e => e.id === id);
  assert.equal(entry('a-tue').isAllTracks, false, 'one purchased/visible track is not all event tracks');
  assert.equal(entry('shared').isAllTracks, false, 'some, but not every event track');
  assert.equal(entry('general').isAllTracks, true, 'trackless common sessions already apply across all tracks');
  assert.ok(baseline.body.data.entries.every(e => typeof e.isAllTracks === 'boolean'));
  linkSessionToEveryTrack(f);
  const full = await speakerAgenda(f, 'complex');
  assert.equal(full.statusCode, 200);
  assert.equal(full.body.data.entries.find(e => e.id === 'shared').isAllTracks, true);
  assert.deepEqual(full.body.data.entries.find(e => e.id === 'shared').trackIds, ['a']);
  assert.deepEqual(full.body.data.tracks, baseline.body.data.tracks);
  assert.deepEqual(full.body.data.entries.map(e => e.id), baseline.body.data.entries.map(e => e.id));
  assert.deepEqual(full.body.data.tickets, baseline.body.data.tickets, 'QR and booking/session associations are unchanged');
  assert.doesNotMatch(JSON.stringify(full.body), /Unpurchased track|Unpurchased session|Other Research ticket/);
  const projections = f.calls.filter(c => c.table === 'complex_event_track' && c.columns === 'id,tenant_id,complex_event_id');
  assert.ok(projections.length > 0, 'full event metadata is read without track names');
});

test('an all-tracks ticket does not make a partial session All tracks', async () => {
  const f = conferenceFixture();
  f.tables.complex_event_booking[0].ticket_class_id = 'all-tue';
  const before = await speakerAgenda(f, 'complex');
  assert.equal(before.statusCode, 200);
  assert.equal(before.body.data.tracks.length, 4);
  assert.equal(before.body.data.entries.find(e => e.id === 'shared').isAllTracks, false);
  linkSessionToEveryTrack(f);
  const after = await speakerAgenda(f, 'complex');
  const shared = after.body.data.entries.find(e => e.id === 'shared');
  assert.equal(shared.isAllTracks, true);
  assert.equal(new Set(shared.trackIds).size, 4);
});

test('unused authored tracks count, but foreign tenant/event tracks do not', async () => {
  const f = conferenceFixture();
  linkSessionToEveryTrack(f);
  f.tables.complex_event_track.push(
    { id: 'foreign-tenant', tenant_id: 'other-tenant', complex_event_id: complexId, name: 'NEVER-DISCLOSE-FOREIGN' },
    { id: 'foreign-event', tenant_id: f.member.tenant_id, complex_event_id: 'other-event', name: 'NEVER-DISCLOSE-OTHER-EVENT' },
  );
  const scoped = await speakerAgenda(f, 'complex');
  assert.equal(scoped.statusCode, 200);
  assert.equal(scoped.body.data.entries.find(e => e.id === 'shared').isAllTracks, true);
  f.tables.complex_event_track.push({
    id: 'unused', tenant_id: f.member.tenant_id, complex_event_id: complexId, name: 'NEVER-DISCLOSE-UNUSED',
  });
  const unused = await speakerAgenda(f, 'complex');
  assert.equal(unused.body.data.entries.find(e => e.id === 'shared').isAllTracks, false);
  assert.equal(unused.body.data.entries.find(e => e.id === 'general').isAllTracks, true);
  assert.doesNotMatch(JSON.stringify(unused.body), /NEVER-DISCLOSE/);
});

test('shared All tracks sessions remain deduplicated across day-restricted bookings', async () => {
  const f = conferenceFixture();
  linkSessionToEveryTrack(f);
  f.tables.complex_event_ticket_class.find(t => t.id === 'b').all_days = false;
  f.tables.complex_event_ticket_class.find(t => t.id === 'b').valid_days = ['2026-05-11'];
  f.tables.complex_event_booking.push({ ...f.tables.complex_event_booking[0], id: otherBookingId, ticket_class_id: 'b' });
  const res = await speakerAgenda(f, 'complex');
  assert.equal(res.statusCode, 200);
  const sessions = res.body.data.entries.filter(e => e.id === 'shared');
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].isAllTracks, true);
  assert.deepEqual(sessions[0].trackIds, ['a'], 'label must not widen day/track eligibility');
});

test('simple, zero-track and single-track events always return isAllTracks false', async () => {
  const simple = conferenceFixture();
  for (const fallback of [false, true]) {
    if (fallback) simple.tables.event_agenda_item = [];
    const res = await speakerAgenda(simple);
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.data.entries.length > 0);
    assert.ok(res.body.data.entries.every(e => e.isAllTracks === false));
  }
  for (const count of [0, 1]) {
    const f = conferenceFixture();
    f.tables.complex_event_session = f.tables.complex_event_session.filter(s => s.id === 'general');
    f.tables.complex_event_session_track = [];
    f.tables.complex_event_track = f.tables.complex_event_track.slice(0, count);
    const res = await speakerAgenda(f, 'complex');
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.data.entries.length > 0);
    assert.ok(res.body.data.entries.every(e => e.isAllTracks === false));
  }
});

test('All tracks metadata uses complete pages, including unused tracks after the first page', async () => {
  const f = conferenceFixture();
  linkSessionToEveryTrack(f);
  // The session covers exactly the first 500 tracks. Only the second page
  // reveals the missing assignment, so truncation would incorrectly say true.
  for (let i = 0; i < 497; i++) {
    const id = `unused-${i.toString().padStart(3, '0')}`;
    f.tables.complex_event_track.push({
      id, tenant_id: f.member.tenant_id, complex_event_id: complexId, name: 'PRIVATE-UNUSED-TRACK',
    });
    if (i < 496) f.tables.complex_event_session_track.push({
      tenant_id: f.member.tenant_id, complex_event_session_id: 'shared', complex_event_track_id: id,
    });
  }
  const res = await speakerAgenda(f, 'complex');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.entries.find(e => e.id === 'shared').isAllTracks, false);
  const calls = f.calls.filter(c => c.table === 'complex_event_track' && c.columns === 'id,tenant_id,complex_event_id');
  assert.deepEqual(calls.map(c => c.page), [[0, 499], [500, 999]]);
  assert.doesNotMatch(JSON.stringify(res.body), /PRIVATE-UNUSED-TRACK/);
});

test('failed full-track lookup does not invent an All tracks classification', async () => {
  const f = conferenceFixture();
  // A trackless programme skips the resolver's referenced-track query. This
  // fails specifically the new full-universe lookup, not a previous query.
  f.tables.complex_event_session = f.tables.complex_event_session.filter(s => s.id === 'general');
  f.tables.complex_event_session_track = [];
  f.fail = 'complex_event_track';
  const res = await speakerAgenda(f, 'complex');
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.data, undefined);
  assert.deepEqual(f.prepared, [], 'read failure must not prepare QR tokens or write bookings');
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

function bookingQrFixture() {
  const f = conferenceFixture();
  const token = 'a'.repeat(48);
  f.tables.complex_event_booking_checkin = [];
  f.db.rpc = async (name, args) => {
    if (name === 'complex_booking_qr_ready') return { data: true, error: null };
    assert.equal(name, 'complex_booking_qr_prepare');
    assert.deepEqual(args, { p_tenant: 'programme-tenant', p_booking: complexBookingId });
    if (!f.tables.complex_event_booking_checkin.length) f.tables.complex_event_booking_checkin.push({
      id: 'arrival-row', booking_id: complexBookingId, complex_event_id: complexId, tenant_id: 'programme-tenant', token,
    });
    return { data: token, error: null };
  };
  return { f, token };
}

test('single-ticket capability adds one booking QR without confusing legacy session codes', async () => {
  const { f, token } = bookingQrFixture();
  const query = { action: 'agenda', eventType: 'complex', eventId: complexId };
  const before = (await request(f, query)).body.data;
  assert.equal(before.bookingQrV1, true);
  assert.equal(before.bookingTickets.length, 1);
  assert.equal(before.bookingTickets[0].sessionId, null);
  assert.deepEqual(before.bookingTickets[0].qr, { status: 'not_prepared', payload: null });
  assert.ok(before.tickets.every(t => t.sessionId !== null));
  assert.equal(f.tables.complex_event_booking_checkin.length, 0, 'GET must not issue a token');
  const prepared = await request(f, {}, { action: 'prepare-ticket', eventType: 'complex', bookingId: complexBookingId });
  assert.equal(prepared.statusCode, 200);
  assert.deepEqual(prepared.body.data.bookingTickets[0].qr, { status: 'ready', payload: token });
  assert.equal(prepared.body.data.bookingTickets[0].sessionId, null);
  assert.deepEqual((await request(f, query)).body.data.bookingTickets, prepared.body.data.bookingTickets);
  const home = (await request(f)).body.data;
  const own = home.todayTickets.filter(t => t.bookingId === complexBookingId);
  assert.equal(own.length, 1);
  assert.equal(own[0].sessionId, null);
  assert.equal(own[0].qr.payload, token);
  const simple = (await request(f, { action: 'agenda', eventType: 'simple', eventId: simpleId })).body.data;
  assert.deepEqual(simple.bookingTickets, simple.tickets);
  f.tables.complex_event[0].qr_on_confirmation = false;
  const hidden = (await request(f, query)).body.data;
  assert.equal(hidden.bookingTickets[0].qr.status, 'not_available');
  assert.equal(hidden.bookingTickets[0].qr.payload, null);
});

test('prepare-ticket succeeds for a confirmed ticketless complex booking and prepares both booking and in-person session QR tokens', async () => {
  const { f, token } = bookingQrFixture();
  f.tables.complex_event_booking[0].ticket_class_id = null;
  f.tables.complex_event_session_checkin = [];
  f.tables.complex_event_session.find(s => s.id === 'hidden').is_online = true;
  f.deps.ensureComplex = realEnsureComplexSessionTokens;

  const expectedInPersonIds = f.tables.complex_event_session.filter(s => !s.is_online).map(s => s.id).sort();
  const res = await request(f, {}, { action: 'prepare-ticket', eventType: 'complex', bookingId: complexBookingId });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.bookingQrV1, true);
  assert.equal(res.body.data.bookingTickets.length, 1);
  assert.equal(res.body.data.bookingTickets[0].sessionId, null);
  assert.deepEqual(res.body.data.bookingTickets[0].qr, { status: 'ready', payload: token });
  assert.deepEqual(res.body.data.tickets.map(t => t.sessionId).sort(), expectedInPersonIds);
  assert.ok(res.body.data.tickets.every(t => t.qr.status === 'ready' && /^[0-9a-f]{48}$/.test(t.qr.payload)));
  assert.equal(f.tables.complex_event_session_checkin.length, expectedInPersonIds.length);
  assert.equal(f.tables.complex_event_booking_checkin.length, 1);

  const retry = await request(f, {}, { action: 'prepare-ticket', eventType: 'complex', bookingId: complexBookingId });
  assert.equal(retry.statusCode, 200);
  assert.deepEqual(retry.body.data.tickets, res.body.data.tickets);
  assert.deepEqual(retry.body.data.bookingTickets, res.body.data.bookingTickets);
  assert.equal(f.tables.complex_event_session_checkin.length, expectedInPersonIds.length);
});

test('booking QR capability fails closed on outage and withdraws cleanly before migration installation', async () => {
  const { f } = bookingQrFixture();
  f.db.rpc = async () => ({ data: null, error: { code: 'PGRST202' } });
  const old = await request(f, { action: 'agenda', eventType: 'complex', eventId: complexId });
  assert.equal(old.statusCode, 200);
  assert.equal(old.body.data.bookingQrV1, false);
  assert.deepEqual(old.body.data.bookingTickets, []);
  f.db.rpc = async () => ({ data: null, error: { code: '57014' } });
  assert.equal((await request(f)).statusCode, 503);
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

test('home exposes a complete authoritative browsing feed while preserving the exact legacy next item', async () => {
  const f = conferenceFixture();
  const res = await request(f, { action: 'home' });
  assert.equal(res.statusCode, 200);
  const { next, upNextV1, upNext } = res.body.data;
  assert.equal(upNextV1, true);
  assert.equal(upNext.version, 1);
  assert.equal(upNext.complete, true);
  assert.equal(upNext.nextCursor, null);
  assert.deepEqual(next, {
    eventId: complexId, eventType: 'complex', sessionId: 'a-tue', title: 'Tuesday Research',
    location: 'Forum hall', timing: conferenceTiming('2026-05-12T09:00:00Z', '2026-05-12T10:00:00Z',
      'Europe/London', new Date(now), { session: true }), basis: 'ticket_entitlement', alternativeCount: 0,
  });
  assert.equal(upNext.initialItemId, `session:complex:${complexId}:a-tue`);
  const selected = upNext.items.find(i => i.id === upNext.initialItemId);
  const { alternativeCount, ...legacyItem } = next;
  const { id, ...browsingItem } = selected;
  assert.deepEqual(browsingItem, legacyItem);
  assert.notEqual(upNext.items[0].id, upNext.initialItemId, 'mobile must follow the explicit selection, not assume index zero');
  assert.equal(upNext.items.length, 7);
  assert.deepEqual(upNext.items.map(i => i.id), [
    `event:complex:${complexId}`, `event:simple:${simpleId}`,
    `session:complex:${complexId}:a-tue`, `session:simple:${simpleId}:simple-line`,
    `session:complex:${complexId}:shared`, `session:complex:${complexId}:junction`,
    `session:complex:${complexId}:general`,
  ]);
  assert.ok(upNext.items.every(i => ['live', 'upcoming'].includes(i.timing.state)));
  assert.deepEqual(Object.keys(selected).sort(),
    ['id', 'eventId', 'eventType', 'sessionId', 'title', 'location', 'timing', 'basis'].sort());
  assert.ok(upNext.items.filter(i => i.sessionId === null).every(i => i.basis === 'event_registration'));
  assert.equal(upNext.items.find(i => i.sessionId === 'simple-line').basis, 'event_registration');
  assert.doesNotMatch(JSON.stringify(upNext), /token|bookingReference|attendee|Unpurchased|Other Research|Monday Research|Unscheduled/);
  assert.deepEqual(f.prepared, []);
  assert.match(res.headers['Cache-Control'], /private.*no-store/);
});

test('browsing eligibility ignores purchaser/tenant assertions, cancelled allocations and unpurchased tracks', async () => {
  const f = conferenceFixture();
  const own = f.tables.complex_event_booking[0];
  f.tables.complex_event_booking.push(
    { ...own, id: 'purchaser-only', ticket_class_id: 'all', member_id: f.member.id, attendee_email: 'other@example.invalid' },
    { ...own, id: 'foreign', ticket_class_id: 'all', tenant_id: 'other-tenant' },
    { ...own, id: 'cancelled', ticket_class_id: 'all', status: 'cancelled' });
  let res = await request(f, { action: 'home', email: 'other@example.invalid', memberId: 'someone-else', trackId: 'hidden' });
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.data.upNext.items.some(i => i.sessionId === 'a-tue'));
  assert.ok(!res.body.data.upNext.items.some(i => ['hidden', 'b-tue', 'a-mon', 'duplicate'].includes(i.sessionId)));
  f.tables.booking[0].status = 'cancelled';
  own.status = 'cancelled';
  res = await request(f);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.upNext, { version: 1, complete: true, nextCursor: null, initialItemId: null, items: [] });
  assert.equal(res.body.data.next, null);
  f.tables.role[0].excluded_features = ['events.my-tickets'];
  assert.equal((await request(f)).statusCode, 403);
  f.tables.role[0].excluded_features = [];
  f.session = null;
  assert.equal((await request(f)).statusCode, 401);
});

test('multiple eligible tickets produce one stable shared session and one parent event', async () => {
  const f = conferenceFixture();
  f.tables.complex_event_booking.push({ ...f.tables.complex_event_booking[0], id: otherBookingId, ticket_class_id: 'b' });
  const first = (await request(f)).body.data.upNext;
  assert.equal(first.items.filter(i => i.sessionId === 'shared').length, 1);
  assert.equal(first.items.filter(i => i.eventId === complexId && i.sessionId === null).length, 1);
  assert.ok(first.items.some(i => i.sessionId === 'b-tue'));
  const shared = first.items.find(i => i.sessionId === 'shared');
  f.tables.complex_event_booking.shift();
  const second = (await request(f)).body.data.upNext;
  assert.deepEqual(second.items.find(i => i.sessionId === 'shared'), shared);
  assert.equal(new Set(first.items.map(i => i.id)).size, first.items.length);
});

test('browsing does not require QR preparation and includes online/QR-disabled eligible programme items', async () => {
  const f = conferenceFixture();
  const baseline = (await request(f)).body.data.upNext;
  f.tables.booking[0].check_in_token = null;
  f.tables.complex_event_session_checkin = [];
  for (const event of [...f.tables.event, ...f.tables.complex_event]) {
    event.is_online = true; event.qr_on_confirmation = false;
  }
  const data = (await request(f)).body.data;
  assert.deepEqual(data.upNext, baseline);
  assert.deepEqual(data.todayTickets, []);
  assert.deepEqual(f.prepared, []);
});

test('parent events remain browsable after the final session and date-only events have an explicit fallback selection', async () => {
  const f = conferenceFixture();
  f.tables.complex_event_booking = [];
  f.deps.now = () => '2026-05-12T10:00:00Z';
  let data = (await request(f)).body.data;
  assert.equal(data.next, null, 'the legacy contract does not gain a parent event candidate');
  assert.deepEqual(data.upNext.items.map(i => i.sessionId), [null]);
  assert.equal(data.upNext.initialItemId, `event:simple:${simpleId}`);
  f.tables.event[0].start_date = '2026-05-12';
  f.tables.event[0].end_date = '2026-05-13';
  f.tables.event_agenda_item = [];
  data = (await request(f)).body.data;
  assert.equal(data.next, null, 'date-only timing never gains an invented clock');
  assert.equal(data.upNext.items.length, 1, 'synthetic fallback and parent event are the same item');
  assert.equal(data.upNext.items[0].timing.startsAt, null);
  assert.equal(data.upNext.items[0].timing.state, 'live');
  f.deps.now = () => '2026-05-14T10:00:00Z';
  data = (await request(f)).body.data;
  assert.deepEqual(data.upNext.items, []);
  assert.equal(data.upNext.initialItemId, null);
});

test('the browsing feed includes later internal pages without truncation and fails closed if a later page fails', async () => {
  const f = conferenceFixture();
  f.tables.complex_event_booking = [];
  const row = f.tables.event_agenda_item[0];
  f.tables.event_agenda_item = Array.from({ length: 505 }, (_, n) => ({
    ...row, id: `line-${String(n).padStart(4, '0')}`, start_time: '12:00:00', end_time: '12:30:00',
  }));
  let res = await request(f);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.upNext.items.length, 506);
  assert.equal(res.body.data.upNext.complete, true);
  assert.ok(res.body.data.upNext.items.some(i => i.sessionId === 'line-0504'));
  assert.ok(f.calls.some(c => c.table === 'event_agenda_item' && c.page?.[0] === 500));
  const from = f.db.from.bind(f.db);
  f.db.from = table => {
    const q = from(table), range = q.range;
    q.range = (start, end) => {
      if (table === 'event_agenda_item' && start === 500) f.fail = table;
      return range(start, end);
    };
    return q;
  };
  res = await request(f);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'CONFERENCE_UNAVAILABLE');
  assert.equal(res.body.data, undefined, 'do not advertise a partial/empty authoritative feed');
});

test('browsing has deterministic state/time/id ordering without inventing date-only instants', () => {
  const n = new Date(now);
  const event = { eventId: simpleId, eventType: 'simple', sessionId: null, title: 'Event',
    location: null, basis: 'event_registration', timing: conferenceTiming('2026-05-12', '2026-05-13', 'Europe/London', n) };
  const future = { ...event, sessionId: 'future', basis: 'event_registration',
    timing: conferenceTiming('2026-05-14', null, 'Europe/London', n, { session: true }) };
  const sameTime = ['z', 'a'].map(sessionId => ({ ...event, sessionId,
    timing: conferenceTiming('2026-05-12T10:00:00Z', '2026-05-12T11:00:00Z', 'Europe/London', n, { session: true }) }));
  const candidates = [future, ...sameTime, event, event,
    { ...event, sessionId: 'past', timing: { ...event.timing, state: 'past' } },
    { ...event, sessionId: 'unknown', timing: conferenceTiming(null, null, 'Europe/London', n) }];
  const feed = conferenceUpNext(candidates, null);
  assert.deepEqual(feed, conferenceUpNext([...candidates].reverse(), null));
  assert.deepEqual(feed.items.map(i => i.sessionId), [null, 'a', 'z', 'future']);
  assert.equal(feed.initialItemId, `event:simple:${simpleId}`);
  assert.equal(feed.items.at(-1).timing.startsAt, null);
  assert.equal(feed.items.at(-1).timing.startsOn, '2026-05-14');
  assert.throws(() => conferenceUpNext([], event), /missing from browsing feed/);
});
