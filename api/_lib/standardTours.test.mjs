import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createToursHandler } from './standardTours.js';
import { STANDARD_TOURS, toursFor, hasSeen, tourForPath } from '../../shared/standardTours.js';
import { placeCard } from '../../client/src/lib/tourPlacement.js';

const guided = { onboarding_data: { getting_started: { enabled_at: '2027-01-01' } } };
function fakeDb({ tenant = guided, progressError = null } = {}) {
  const rows = [];
  return {
    rows,
    from(table) {
      if (table === 'tenant') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: tenant, error: null }) }) }) };
      return {
        upsert: async (values) => { if (!progressError) rows.push(...values); return { error: progressError }; },
        select: () => ({ eq: (_c, tenantId) => ({ in: async (_k, people) => (progressError
          ? { data: null, error: progressError }
          : { data: rows.filter((r) => r.tenant_id === tenantId && people.includes(r.person_key)), error: null }) }) }),
      };
    },
  };
}
async function call(db, req, { ctx = { isAuthenticated: true, tenantId: 't1', memberId: 'm1' }, admin = true, session = {} } = {}) {
  const res = { statusCode: 0, setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await createToursHandler({
    db, getContext: async () => ctx, isAdmin: async () => admin,
    getSession: async () => ({ data: session }), getAccess: async () => null,
  })({ query: {}, ...req }, res);
  return res;
}

test('a closed tour is remembered for that person only', async () => {
  const db = fakeDb();
  assert.equal((await call(db, { method: 'POST', body: { tour: 'portal-welcome', status: 'dismissed' } })).body.saved, true);
  assert.deepEqual((await call(db, { method: 'GET' })).body.seen, { 'portal-welcome': 1 });
  const other = await call(db, { method: 'GET' }, { ctx: { isAuthenticated: true, tenantId: 't1', memberId: 'm2' } });
  assert.deepEqual(other.body.seen, {});
  assert.equal((await call(db, { method: 'POST', body: { tour: 'nope', status: 'dismissed' } })).statusCode, 400);
});

test('only self-serve workspaces, signed-in people and administrators get tours', async () => {
  assert.equal((await call(fakeDb(), { method: 'GET' }, { ctx: { isAuthenticated: false } })).statusCode, 401);
  assert.deepEqual((await call(fakeDb({ tenant: { onboarding_data: {} } }), { method: 'GET' })).body.tours, []);
  assert.deepEqual((await call(fakeDb(), { method: 'GET', query: { area: 'admin' } }, { admin: false })).body.tours, []);
  const preview = (await call(fakeDb(), { method: 'GET' }, { session: { isMasquerading: true } })).body;
  assert.deepEqual([preview.tours, preview.guided], [[], true]);
  assert.equal((await call(fakeDb({ tenant: { onboarding_data: {} } }), { method: 'GET' })).body.guided, false);
});

test('page tours are for administrators and belong to one page', async () => {
  const member = (await call(fakeDb(), { method: 'GET' }, { admin: false })).body.tours;
  assert.ok(member.every((tour) => !tour.admin));
  assert.ok(member.some((tour) => tour.key === 'my-tickets'));
  const admin = (await call(fakeDb(), { method: 'GET' })).body.tours;
  assert.ok(admin.some((tour) => tour.key === 'members'));
  assert.equal(tourForPath('/CreateEvent?x=1').key, 'create-event');
  assert.equal(tourForPath('/admin/branding'), null);
});

test('tours still work before the progress table is installed', async () => {
  const db = fakeDb({ progressError: { code: 'PGRST205', message: 'missing' } });
  assert.equal((await call(db, { method: 'GET' })).body.tours[0].key, 'portal-welcome');
  assert.equal((await call(db, { method: 'POST', body: { tour: 'portal-welcome', status: 'completed' } })).body.saved, false);
  assert.equal((await call(fakeDb({ progressError: { code: 'XX', message: 'down' } }), { method: 'GET' })).statusCode, 503);
});

test('the plan limits tours and steps', () => {
  const tours = [
    { key: 'a', area: 'portal', feature: 'x', steps: [{}] },
    { key: 'b', area: 'portal', steps: [{}, { feature: 'x' }] },
  ];
  const result = toursFor('portal', { features: ['foundation'] }, tours);
  assert.deepEqual(result.map((t) => [t.key, t.steps.length]), [['b', 1]]);
  assert.equal(hasSeen({ key: 'a', version: 2 }, { a: 1 }), false);
});

test('every tour target is still marked in the app', () => {
  const root = new URL('../../client/src/', import.meta.url);
  const source = readdirSync(root, { recursive: true })
    .filter((name) => name.endsWith('.jsx'))
    .map((name) => readFileSync(new URL(name, root), 'utf8')).join('\n');
  for (const tour of STANDARD_TOURS) {
    for (const name of [...tour.steps.flatMap((step) => step.targets || []), ...(tour.waitFor ? [tour.waitFor] : [])]) {
      assert.ok(new RegExp(`data-tour=(\\{[^}]*)?"${name}"`).test(source), `${tour.key}: nothing is marked data-tour="${name}"`);
    }
  }
});

test('the card stays on screen', () => {
  const card = { width: 360, height: 220 };
  for (const view of [{ width: 1280, height: 800 }, { width: 375, height: 667 }]) {
    for (const rect of [null, { top: 0, left: 0, width: 240, height: view.height }, { top: view.height - 40, left: view.width - 40, width: 40, height: 40 }]) {
      const spot = placeCard(rect, card, view);
      assert.ok(spot.left >= 0 && spot.left + spot.width <= view.width && spot.top >= 0 && spot.top + card.height <= view.height);
    }
  }
});
