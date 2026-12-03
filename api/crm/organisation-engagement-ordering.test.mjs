import test from 'node:test';
import assert from 'node:assert/strict';
import { engagementFixture, engagementContext, eid } from '../../tests/fixtures/organisationEngagementDb.mjs';
import { createOrganisationEngagementHandler } from './organisation-engagement.js';
import { __setRoleAccessOverlayForTests } from '../_lib/roleVisibility.js';
import { sortEngagementMembers } from '../_lib/organisationEngagementOrdering.js';
import { ORGANISATION_ENGAGEMENT_KEY } from '../_lib/organisationEngagementSettings.js';

__setRoleAccessOverlayForTests([]);
const tenant = eid(1);
async function request(db, query = {}) {
  const res = { code: 200, setHeader() {}, status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; } };
  await createOrganisationEngagementHandler({ db, getTenantContext: async () => engagementContext,
    hasAdminAccess: async () => true })({
    method: 'GET', query: { organizationId: eid(10), ...query },
  }, res);
  return res;
}
function resource(db, extra = {}) {
  db.tables.resource.push({ id: eid(500), tenant_id: tenant, title: 'Resource example', ...extra });
}
function view(db, n, extra = {}) {
  db.tables.resource_view.push({ id: eid(1000 + n), tenant_id: tenant, resource_id: eid(500),
    user_identifier: 'member20@example.test', is_member: true, viewed_at: '2026-05-03T12:00:00Z', ...extra });
}

test('resources use verified member emails or IDs, selected dates and tenant-owned definitions', async () => {
  const db = engagementFixture();
  resource(db);
  resource(db, { id: eid(501), tenant_id: eid(99), title: 'Foreign resource' });
  view(db, 1, { user_identifier: 'MEMBER20@EXAMPLE.TEST' });
  view(db, 2, { user_identifier: eid(20), viewed_at: '2026-05-04T12:00:00Z' });
  view(db, 3, { user_identifier: 'member21@example.test' }); // disabled
  view(db, 4, { user_identifier: 'member23@example.test' }); // another organisation
  view(db, 5, { tenant_id: eid(99) });
  view(db, 6, { resource_id: eid(501) });
  view(db, 7, { user_identifier: 'deleted_fixture@deleted.local' });
  view(db, 8, { is_member: false });
  view(db, 9, { viewed_at: '2026-04-01' });
  view(db, 10, { resource_id: eid(502) }); // missing definition
  const query = { period: 'custom', startDate: '2026-05-01', endDate: '2026-05-31' };
  const res = await request(db, query);
  assert.equal(res.code, 200);
  const result = res.body.categories.resources;
  assert.equal(result.state, 'available');
  assert.deepEqual(result.rows.map(row => row.id), [eid(1002), eid(1001)]);
  assert.deepEqual(result.rows[0].memberNames, ['Member 20 Fixture']);
  assert.equal(result.rows[0].href, `/Resources?resourceId=${eid(500)}`);
  assert.deepEqual(result.metrics.map(metric => metric.value), [2, 1, 1]);
  assert.match(result.message, /not downloads/);
  assert.match(result.message, /not every repeat visit/);
  assert.equal((await request(db, { ...query, includeDisabled: 'true' })).body.categories.resources.total, 3);
  assert.equal((await request(db, { ...query, includeDisabled: 'true', memberId: eid(21) })).body.categories.resources.total, 1);
  assert.equal(JSON.stringify(res.body).includes('MEMBER20@'), false);
});

test('ambiguous resource-view identity is not guessed', async () => {
  const db = engagementFixture();
  resource(db); view(db, 1);
  db.tables.member.push(db.member(25, { email: 'MEMBER20@example.test', organization_id: eid(12) }));
  const result = (await request(db)).body.categories.resources;
  assert.equal(result.total, 0);
  assert.equal(result.state, 'empty');
});

test('resource restrictions prevent source reads and source errors do not turn into zeros', async () => {
  const db = engagementFixture();
  db.tables.role[0].excluded_features = ['content.resources'];
  assert.equal((await request(db)).body.categories.resources.state, 'restricted');
  assert.equal(db.calls.some(call => call.table === 'resource_view'), false);
  db.tables.role[0].excluded_features = [];
  db.fail.resource_view = 'XX000';
  const failed = (await request(db)).body.categories.resources;
  assert.equal(failed.state, 'error');
  assert.equal(failed.metrics.length, 0);
});

test('resource views cross the provider row cap and paginate without exposing identifiers', async () => {
  const db = engagementFixture(); resource(db);
  for (let i = 0; i < 1201; i++) view(db, i);
  const result = (await request(db, { category: 'resources', detailPage: '25' })).body.categories.resources;
  assert.equal(result.total, 1201);
  assert.equal(result.rows.length, 1);
  assert.equal(JSON.stringify(result).includes('user_identifier'), false);
});

test('every applicable Members field supports both directions and keeps unknown values last', () => {
  const rows = [
    { id: 'c', name: 'Zoe', enabled: true, lastActivity: null, registrations: null, attendances: null },
    { id: 'b', name: 'bob', enabled: false, lastActivity: '2026-01-02', registrations: 10, attendances: 2 },
    { id: 'a', name: 'Amy', enabled: true, lastActivity: '2026-01-01', registrations: 2, attendances: 1 },
  ];
  for (const [key, asc, desc] of [
    ['name', ['a', 'b', 'c'], ['c', 'b', 'a']],
    ['enabled', ['b', 'a', 'c'], ['a', 'c', 'b']],
    ['lastActivity', ['a', 'b', 'c'], ['b', 'a', 'c']],
    ['registrations', ['a', 'b', 'c'], ['b', 'a', 'c']],
    ['attendances', ['a', 'b', 'c'], ['b', 'a', 'c']],
  ]) {
    assert.deepEqual(sortEngagementMembers(rows, key, 'asc').map(row => row.id), asc);
    assert.deepEqual(sortEngagementMembers(rows, key, 'desc').map(row => row.id), desc);
  }
  assert.deepEqual(rows.map(row => row.id), ['c', 'b', 'a']);
});

test('member sorting is global before pagination, validated and deterministic', async () => {
  const db = engagementFixture();
  db.tables.member = Array.from({ length: 65 }, (_, i) => db.member(2000 + i, { first_name: `Person ${65 - i}` }));
  const first = await request(db, { sortBy: 'name', sortDirection: 'asc' });
  const next = await request(db, { sortBy: 'name', sortDirection: 'asc', page: '2' });
  const reversed = await request(db, { sortBy: 'name', sortDirection: 'desc' });
  assert.equal(first.body.members.rows[0].name, 'Person 1 Fixture');
  assert.equal(next.body.members.rows[0].name, 'Person 51 Fixture');
  assert.equal(reversed.body.members.rows[0].name, 'Person 65 Fixture');
  for (const query of [{ sortBy: 'lastLogin' }, { sortBy: ['name'] }, { sortDirection: 'sideways' }, { sortBy: 'tenant_id' }]) {
    assert.equal((await request(db, query)).code, 400);
  }
});

test('simple and complex event dates are sorted descending before paging', async () => {
  const db = engagementFixture();
  for (let i = 0; i < 60; i++) {
    const complex = i % 2 === 1;
    db.tables[complex ? 'complex_event' : 'event'].push({
      id: eid(3000 + i), tenant_id: tenant, title: `Event ${i}`,
      start_date: new Date(Date.UTC(2026, 0, i + 1)).toISOString(), status: 'published',
    });
    db.tables[complex ? 'complex_event_booking' : 'booking'].push({
      id: eid(4000 + i), tenant_id: tenant, event_id: eid(3000 + i),
      attendee_email: 'member20@example.test', status: 'confirmed',
    });
  }
  const first = (await request(db)).body.categories.events;
  const next = (await request(db, { category: 'events', detailPage: '2' })).body.categories.events;
  assert.equal(first.rows[0].title, 'Event 59');
  assert.equal(first.rows.at(-1).title, 'Event 10');
  assert.equal(next.rows[0].title, 'Event 9');
  assert.equal(next.rows.at(-1).title, 'Event 0');
});

test('groups are alphabetical complete sections with alphabetical members, including across pages and focus', async () => {
  const db = engagementFixture();
  db.tables.member = [db.member(20, { first_name: 'Zoe' }), db.member(21, { first_name: 'Amy' })];
  db.tables.system_settings.push({ id: eid(600), tenant_id: tenant, setting_key: ORGANISATION_ENGAGEMENT_KEY,
    setting_value: JSON.stringify({ version: 1, revision: 'fixture', academicStart: null, copClassificationIds: [eid(40)] }) });
  for (let i = 51; i >= 1; i--) {
    db.tables.member_group.push({ id: eid(6000 + i), tenant_id: tenant, classification_id: eid(40), name: `Group ${i}`, is_active: true });
    for (const member of db.tables.member) db.tables.member_group_assignment.push({
      id: eid(7000 + i * 2 + (member.id === eid(20) ? 0 : 1)), tenant_id: tenant,
      group_id: eid(6000 + i), member_id: member.id, group_role: 'Member',
    });
  }
  const first = (await request(db)).body.categories.groups;
  const next = (await request(db, { category: 'groups', detailPage: '2' })).body.categories.groups;
  assert.equal(first.total, 51);
  assert.equal(first.rows.length, 50);
  assert.equal(first.rows[0].title, 'Group 1');
  assert.equal(first.rows.at(-1).title, 'Group 50');
  assert.deepEqual(first.rows[0].members.map(member => member.name), ['Amy Fixture', 'Zoe Fixture']);
  assert.equal(next.rows[0].title, 'Group 51');
  assert.equal(next.rows[0].members.length, 2);
  const focused = (await request(db, { memberId: eid(20) })).body.categories.groups;
  assert.deepEqual(focused.rows[0].members.map(member => member.id), [eid(20)]);
});
