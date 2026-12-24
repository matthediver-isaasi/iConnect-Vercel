// The public sessions API must expose the union of direct and junction track
// IDs so the public page applies the shared ticket rule by ID, like the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSessionTrackLinks, sessionsCoveredByAnyTicket } from '../../shared/complexTicketSessionScope.js';

const source = readFileSync(new URL('./public.js', import.meta.url), 'utf8')
  .replace(/import[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
  .replace('export default async function handler', 'return async function handler').replace(/^export default packageGated\((\w+)\);$/m, 'return $1;');

const MR1 = 'mr1', MR2 = 'mr2', DUP = 'mr1-annex';
const tables = {
  complex_event: { id: 'event', tenant_id: 'tenant', status: 'published' },
  complex_event_track: [
    { id: MR1, name: 'Meeting Room 1' }, { id: MR2, name: 'Meeting Room 2' },
    { id: DUP, name: 'Meeting Room 1' }, // duplicate name, different track
  ],
  complex_event_session: [
    { id: 'tue-mr1-direct', start_time: '2099-05-12T09:00:00Z', complex_event_track_id: MR1 },
    { id: 'tue-mr2-direct', start_time: '2099-05-12T10:00:00Z', complex_event_track_id: MR2 },
    { id: 'tue-dup-direct', start_time: '2099-05-12T11:00:00Z', complex_event_track_id: DUP },
    { id: 'tue-mr1-junction', start_time: '2099-05-12T13:00:00Z', complex_event_track_id: null },
    { id: 'tue-plenary', start_time: '2099-05-12T14:00:00Z', complex_event_track_id: null },
    { id: 'mon-mr1-direct', start_time: '2099-05-11T09:00:00Z', complex_event_track_id: MR1 },
  ],
  complex_event_session_track: [{ complex_event_session_id: 'tue-mr1-junction', complex_event_track_id: MR1 }],
};
const db = {
  from(table) {
    const q = { then(ok, ko) { return Promise.resolve({ data: tables[table], error: null }).then(ok, ko); } };
    for (const op of ['select', 'eq', 'in', 'order']) q[op] = () => q;
    q.single = () => Promise.resolve({ data: tables[table], error: null });
    return q;
  },
};
const PUBLIC_SESSION_FIELDS = ['id', 'start_time', 'complex_event_id'];
const projectPublicSession = s => Object.fromEntries(PUBLIC_SESSION_FIELDS.filter(k => k in s).map(k => [k, s[k]]));
const handler = new Function('supabase', 'resolveTenantFromRequest', 'resolveSessionCategories', 'PUBLIC_SESSION_FIELDS', 'projectPublicSession', 'buildSessionTrackLinks', source)(
  db, async () => ({ id: 'tenant' }), async (_db, _t, sessions) => sessions, PUBLIC_SESSION_FIELDS, projectPublicSession, buildSessionTrackLinks);

async function fetchSessions() {
  const res = { setHeader() {}, status(n) { this.code = n; return this; }, json(d) { this.body = d; return this; } };
  await handler({ method: 'GET', query: { event_id: 'event' } }, res);
  return res.body;
}

test('public sessions expose direct and junction track IDs without leaking the raw column', async () => {
  const sessions = await fetchSessions();
  const byId = Object.fromEntries(sessions.map(s => [s.id, s]));
  assert.deepEqual(byId['tue-mr2-direct'].track_ids, [MR2]);
  assert.deepEqual(byId['tue-mr1-junction'].track_ids, [MR1]);
  assert.deepEqual(byId['tue-plenary'].track_ids, []);
  assert.equal('complex_event_track_id' in byId['tue-mr1-direct'], false);
});

test('Tuesday Meeting Room 1 ticket: public schedule matches server coverage, by ID not name', async () => {
  const sessions = await fetchSessions();
  const ticket = { id: 't', all_tracks: false, linked_track_ids: [MR1], all_days: false, valid_days: ['2099-05-12'] };
  const shown = sessionsCoveredByAnyTicket([ticket], sessions, 'Europe/London').map(s => s.id);
  assert.deepEqual(shown, ['tue-mr1-direct', 'tue-mr1-junction', 'tue-plenary']);
});

test('a track-restricted ticket with no tracks covers nothing on the public page', async () => {
  const sessions = await fetchSessions();
  assert.deepEqual(sessionsCoveredByAnyTicket([{ all_tracks: false, linked_track_ids: [] }], sessions, 'Europe/London'), []);
});
