import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { engagementFixture, engagementContext as context, eid } from '../../tests/fixtures/organisationEngagementDb.mjs';
import { __setRoleAccessOverlayForTests } from '../_lib/roleVisibility.js';
import { createOrganisationEngagementHandler } from './organisation-engagement.js';
import {
  loadEngagementEvents, loadEngagementContributions, loadEngagementGroups, loadEngagementSpeaking,
  loadEngagementRecognition, loadEngagementLogins, engagementEligible, engagementAttendee,
} from '../_lib/organisationEngagement.js';
import {
  engagementRows, organisationEngagementPeriod, validateDashboardSettings, inEngagementPeriod,
  loadOrganisationEngagementSettings, saveOrganisationEngagementSettings, ORGANISATION_ENGAGEMENT_KEY,
} from '../_lib/organisationEngagementSettings.js';
__setRoleAccessOverlayForTests([]);
const tenant = eid(1), org = eid(10), all = { start: null, end: null };
const settings = { academicStart: null, copClassificationIds: [], revision: null };
async function request(db, query = {}, options = {}) {
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
    status(n) { this.statusCode = n; return this; }, json(data) { this.body = data; return this; } };
  await createOrganisationEngagementHandler({ db, getTenantContext: async () => options.context || context,
    hasAdminAccess: async () => options.admin !== false, now: () => new Date('2026-12-07T12:00:00Z') })({
    method: options.method || 'GET', query: { organizationId: org, ...query }, body: options.body,
    headers: options.headers || {},
  }, res);
  return res;
}
const members = db => db.tables.member.filter(m => m.tenant_id === tenant && m.organization_id === org && engagementEligible(m));
test('all dated cards, member focus and resource detail pages respect academic-year UTC boundaries', async () => {
  const db = engagementFixture();
  db.tables.system_settings.push({ id: eid(900), tenant_id: tenant, setting_key: ORGANISATION_ENGAGEMENT_KEY,
    setting_value: JSON.stringify({ version: 1, revision: 'academic-fixture', academicStart: '09-01', copClassificationIds: [] }) });
  db.tables.speaker.push({ id: eid(901), tenant_id: tenant, member_id: eid(20) });
  db.tables.resource.push({ id: eid(902), tenant_id: tenant, title: 'Year-specific resource' });
  // Previous start, previous end, current start, current end, next start.
  const dates = ['2025-09-01T00:00:00Z', '2026-08-31T23:59:59.999Z', '2026-09-01T00:00:00Z',
    '2027-08-31T23:59:59.999Z', '2027-09-01T00:00:00Z'];
  dates.forEach((date, i) => {
    db.tables.event.push({ id: eid(1000 + i), tenant_id: tenant, title: `Simple ${i}`, start_date: date,
      status: 'published', speaker_ids: [eid(901)] });
    db.tables.booking.push({ id: eid(1100 + i), tenant_id: tenant, event_id: eid(1000 + i),
      attendee_email: 'member20@example.test', status: 'confirmed', created_at: '2020-01-01' });
    db.tables.complex_event.push({ id: eid(1200 + i), tenant_id: tenant, title: `Complex ${i}`, start_date: date, status: 'published' });
    db.tables.complex_event_booking.push({ id: eid(1300 + i), tenant_id: tenant, event_id: eid(1200 + i),
      attendee_email: 'member20@example.test', status: 'confirmed', created_at: '2020-01-01' });
    db.tables.complex_event_session.push({ id: eid(1400 + i), tenant_id: tenant, complex_event_id: eid(1200 + i), speaker_ids: [eid(901)] });
    db.tables.blog_post.push({ id: eid(1500 + i), tenant_id: tenant, title: `Article ${i}`, author_id: eid(20),
      status: 'published', published_date: date });
    db.tables.speaker_award_history.push({ id: eid(1600 + i), tenant_id: tenant, member_id: eid(20),
      event_id: eid(1000 + i), event_type: 'event', status: 'awarded', awarded_at: date });
    for (const [kind, index] of [['offline', 0], ['engagement', 1], ['organisation', 2]]) {
      db.tables[`${kind}_award`].push({ id: eid(4000 + index * 10 + i), tenant_id: tenant, name: `${kind} ${i}` });
      db.tables[`${kind}_award_assignment`].push({ id: eid(5000 + index * 10 + i), tenant_id: tenant,
        [`${kind}_award_id`]: eid(4000 + index * 10 + i), assigned_date: date,
        ...(kind === 'organisation' ? { organization_id: org } : { member_id: eid(20) }) });
    }
    // More than a page per period: page 2 must not fall back to all-time rows.
    for (let j = 0; j < 55; j++) db.tables.resource_view.push({ id: eid(2000 + i * 100 + j), tenant_id: tenant,
      resource_id: eid(902), user_identifier: 'member20@example.test', is_member: true, viewed_at: date });
  });
  const snapshot = JSON.stringify(db.tables);
  for (const [period, start, end, datesInRange] of [
    ['current', '2026-09-01', '2027-08-31', dates.slice(2, 4)],
    ['previous', '2025-09-01', '2026-08-31', dates.slice(0, 2)],
  ]) {
    for (const memberId of [undefined, eid(20)]) {
      const res = await request(db, { period, ...(memberId ? { memberId } : {}), category: 'resources', detailPage: '2' });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.period.start, start);
      assert.equal(res.body.period.end, end);
      for (const [key, total] of [['events', 4], ['speaking', 4], ['contributions', 2], ['recognition', memberId ? 6 : 8], ['resources', 110]]) {
        const category = res.body.categories[key];
        assert.equal(category.total, total, `${period}/${memberId}/${key}`);
        assert.ok(category.rows.every(row => datesInRange.includes(row.date)), `${key} includes only dates in year`);
        if (!memberId && key === 'resources') assert.deepEqual(category.metrics.map(metric => metric.value), [110, 1, 1]);
      }
      assert.equal(res.body.categories.resources.rows.length, 50);
      assert.equal(res.body.members.rows[0].registrations, 4);
    }
  }
  assert.ok(db.calls.some(call => call.table === 'resource_view' && call.filters.some(f => f[0] === 'gte' && f[2] === '2026-09-01T00:00:00Z')));
  assert.ok(db.calls.some(call => call.table === 'resource_view' && call.filters.some(f => f[0] === 'lt' && f[2] === '2027-09-01T00:00:00.000Z')));
  assert.equal(JSON.stringify(db.tables), snapshot, 'report reads never modify evidence');
});

test('no-registration count and member filter use the complete selected cohort and selected event period', async () => {
  const db = engagementFixture();
  db.tables.member.push(db.member(25));
  db.tables.booking.push(
    { id: eid(801), tenant_id: tenant, event_id: eid(50), attendee_email: 'member20@example.test', status: 'confirmed' },
    { id: eid(802), tenant_id: tenant, event_id: eid(50), attendee_email: 'member25@example.test', status: 'cancelled' },
    { id: eid(803), tenant_id: tenant, event_id: eid(50), attendee_email: 'external@example.test', member_id: eid(25), status: 'confirmed' },
  );
  const summary = (await request(db)).body;
  assert.equal(summary.categories.events.metrics.at(-1).value, 1);
  const filtered = await request(db, { eventRegistration: 'none' });
  assert.deepEqual(filtered.body.members.rows.map(m => m.id), [eid(25)]);
  assert.equal(filtered.body.categories.events.total, 1, 'member-list filter preserves organisation category totals');
  assert.deepEqual(filtered.body.categories.events.rows[0].memberNames, ['Member 20 Fixture']);
  assert.equal((await request(db, { eventRegistration: 'none', includeDisabled: 'true' })).body.members.total, 2);
  const outside = await request(db, { eventRegistration: 'none', period: 'custom', startDate: '2027-01-01', endDate: '2027-12-31' });
  assert.equal(outside.body.members.total, 2);
  assert.equal(outside.body.categories.events.metrics.at(-1).value, 2);
  assert.equal((await request(db, { eventRegistration: 'none', memberId: eid(20) })).statusCode, 404);
  assert.equal((await request(db, { eventRegistration: 'bad' })).statusCode, 400);
  db.fail.booking = 'XX000';
  assert.equal((await request(db, { eventRegistration: 'none' })).statusCode, 503);
  assert.equal((await request(db)).body.categories.events.metrics.length, 0, 'unknown source never becomes a zero-registration count');
});

test('no-registration filtering occurs before sorting and pagination and groups remain current snapshots', async () => {
  const db = engagementFixture();
  db.tables.member.push(...Array.from({ length: 61 }, (_, i) => db.member(3000 + i)));
  const result = await request(db, { eventRegistration: 'none', page: '2', sortBy: 'name', sortDirection: 'desc' });
  assert.equal(result.body.members.total, 62);
  assert.equal(result.body.members.rows.length, 12);
  assert.equal(result.body.categories.events.metrics.at(-1).value, 62);
  const restricted = engagementFixture();
  restricted.tables.role[0].excluded_features = ['events.event-report'];
  assert.equal((await request(restricted, { eventRegistration: 'none' })).statusCode, 503);
  db.tables.member_group.push({ id: eid(410), tenant_id: tenant, classification_id: eid(40), name: 'Snapshot CoP' });
  db.tables.member_group_assignment.push({ id: eid(411), tenant_id: tenant, member_id: eid(20), group_id: eid(410) });
  db.tables.system_settings.push({ id: eid(900), tenant_id: tenant, setting_key: ORGANISATION_ENGAGEMENT_KEY,
    setting_value: JSON.stringify({ version: 1, revision: 'snapshot', academicStart: '09-01', copClassificationIds: [eid(40)] }) });
  const current = await request(db, { period: 'current' });
  assert.equal(current.body.categories.groups.total, 1);
  assert.match(current.body.categories.groups.message, /Current snapshot/);
});
function populateEvents(db) {
  db.tables.booking.push(
    { id: eid(100), tenant_id: tenant, event_id: eid(50), attendee_email: 'MEMBER20@example.test', member_id: eid(21), status: 'confirmed', checked_in_at: '2026-05-10T12:00:00Z' },
    { id: eid(101), tenant_id: tenant, event_id: eid(50), attendee_email: 'member21@example.test', member_id: eid(20), status: 'confirmed' },
    { id: eid(102), tenant_id: tenant, event_id: eid(50), attendee_email: 'external@example.test', member_id: eid(20), status: 'confirmed' },
    { id: eid(103), tenant_id: tenant, event_id: eid(50), attendee_email: 'member20@example.test', status: 'cancelled' },
  );
  db.tables.complex_event_booking.push({ id: eid(104), tenant_id: tenant, event_id: eid(51), attendee_email: 'member20@example.test', status: 'confirmed' });
  db.tables.attendance_target.push({ id: eid(110), tenant_id: tenant, event_id: eid(51), tracking_enabled: true });
  db.tables.attendance_current_outcome.push(
    { provider: 'zoom', attendance_target_id: eid(110), tenant_id: tenant, booking_type: 'complex_event_booking', booking_id: eid(104), status: 'attended' },
    { provider: 'teams', attendance_target_id: eid(110), tenant_id: tenant, booking_type: 'complex_event_booking', booking_id: eid(104), status: 'pending' },
  );
}

test('authentication, tenant mismatch and administrative authority fail before any source reads', async () => {
  for (const [ctx, admin, status] of [[{}, true, 401], [{ ...context, tenantMismatch: true }, true, 409], [context, false, 403]]) {
    const db = engagementFixture(), res = await request(db, {}, { context: ctx, admin });
    assert.equal(res.statusCode, status); assert.equal(db.calls.length, 0);
  }
});
test('CRM, parent, legacy, member-specific and overlay restrictions are enforced independently of report permission', async () => {
  for (const key of ['crm', 'crm.organisations', 'crm.members', 'admin', 'admin.role-management', 'page_CRMOrganisations']) {
    const db = engagementFixture(); db.tables.role[0].excluded_features = [key];
    assert.equal((await request(db)).statusCode, 403, key);
    assert.equal(db.calls.some(c => c.table === 'organization'), false);
  }
  const db = engagementFixture();
  assert.equal((await request(db, {}, { context: { ...context, memberExcludedFeatures: ['crm.organisations'] } })).statusCode, 403);
  db.tables.role_access_item.push({ id: 'overlay', item_key: 'crm.organisations', item_type: 'page', parent_id: 'parent', is_active: true },
    { id: 'parent', item_key: 'tenant_custom_parent', item_type: 'module', is_active: true });
  db.tables.role[0].excluded_features = ['tenant_custom_parent'];
  assert.equal((await request(db)).statusCode, 403);
});
test('an explicitly selected CRM organisation does not inherit standalone report permission or cohort settings', async () => {
  const db = engagementFixture(); db.tables.role[0].excluded_features = ['reports.org-engagement'];
  db.tables.system_settings.push({ id: eid(998), tenant_id: tenant, setting_key: 'org_engagement_report_types', setting_value: 'malformed unrelated cohort' });
  const res = await request(db);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.members.total, 1);
  assert.equal(db.calls.some(c => c.table === 'preference_field'), false);
});
test('organisation/member identity and disabled eligibility are validated server-side', async () => {
  const db = engagementFixture();
  assert.equal((await request(db, { organizationId: eid(11) })).statusCode, 404);
  assert.equal((await request(db, { memberId: eid(23) })).statusCode, 404);
  assert.equal((await request(db, { memberId: eid(21) })).statusCode, 404);
  assert.equal((await request(db, { memberId: eid(22), includeDisabled: 'true' })).statusCode, 404);
  assert.equal((await request(db, { memberId: eid(21), includeDisabled: 'true' })).statusCode, 200);
  assert.equal((await request(db, { organizationId: ['bad'] })).statusCode, 400);
});
test('deleted members are excluded before counting/paging and ordered reads cross 1,000 rows', async () => {
  const db = engagementFixture();
  db.tables.member = Array.from({ length: 1205 }, (_, i) => db.member(1000 + i, i < 2 ? { email: `deleted_${i}@deleted.local` } : {}));
  const res = await request(db, { page: '25' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.membership.registered, 1203);
  assert.equal(res.body.members.rows.length, 3);
  assert.equal(res.body.members.total, 1203);
  assert.ok(db.calls.filter(c => c.table === 'member').some(c => c.range?.[0] === 1000));
});
test('every organisation and member-derived source is tenant-scoped and returned data is private/minimal', async () => {
  const db = engagementFixture(); populateEvents(db);
  const res = await request(db, { includeDisabled: 'true' });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['Cache-Control'], /private, no-store/);
  for (const call of db.calls.filter(c => !['role_access_item'].includes(c.table))) {
    assert.ok(call.filters.some(f => f[0] === 'eq' && f[1] === 'tenant_id' && f[2] === tenant), call.table);
  }
  assert.equal(JSON.stringify(res.body).includes('@example.test'), false);
  assert.equal(JSON.stringify(res.body).includes('Foreign organisation'), false);
  assert.equal(res.body.categories.logins, undefined);
});
test('confirmed registrations and attendance distinguish booker, attendee, pending and cancellation across event types', async () => {
  const db = engagementFixture(); populateEvents(db);
  const category = await loadEngagementEvents(db, tenant, members(db), all);
  assert.equal(category.rows.length, 3);
  assert.equal(category.rows.filter(r => r.attendance === 'attended').length, 2);
  assert.equal(category.rows.filter(r => r.attendance === 'unconfirmed').length, 1);
  assert.deepEqual(category.rows.find(r => r.id.endsWith(eid(100))).memberIds, [eid(20)]);
  assert.equal(category.metrics.find(m => m.label === 'Distinct registering members').value, 2);
  assert.equal(category.rows.find(r => r.id.startsWith('complex_event_booking')).href, `/ComplexEventDetail?id=${eid(51)}`);
});
test('attendance reversals, foreign targets and unmatched identities never establish attendance', async () => {
  const db = engagementFixture(); populateEvents(db);
  db.tables.booking[0].check_in_reversed_at = '2026-05-10T13:00:00Z';
  db.tables.attendance_target[0].event_id = eid(999);
  const category = await loadEngagementEvents(db, tenant, members(db), all);
  assert.equal(category.rows.filter(r => r.attendance === 'attended').length, 0);
  const identities = new Map([['a@example.test', ['a', 'b']]]);
  assert.equal(engagementAttendee({ attendee_email: 'a@example.test', member_id: 'a' }, identities, new Set(['a'])), null);
});
test('complex session check-in must belong to the booked event', async () => {
  const db = engagementFixture(); populateEvents(db); db.tables.attendance_current_outcome = [];
  db.tables.complex_event_session.push({ id: eid(130), tenant_id: tenant, complex_event_id: eid(51) });
  db.tables.complex_event_session_checkin.push({ id: eid(131), tenant_id: tenant, booking_id: eid(104),
    complex_event_id: eid(51), session_id: eid(130), checked_in_at: '2026-05-11T10:00:00Z' });
  assert.equal((await loadEngagementEvents(db, tenant, members(db), all)).rows.filter(r => r.attendance === 'attended').length, 2);
  db.tables.complex_event_session[0].complex_event_id = eid(999);
  assert.equal((await loadEngagementEvents(db, tenant, members(db), all)).rows.filter(r => r.attendance === 'attended').length, 1);
});
test('disabled filter applies to all member-derived numerators, denominators, details and timestamps without modifying evidence', async () => {
  const db = engagementFixture(); populateEvents(db);
  const before = JSON.stringify(db.tables);
  const enabled = (await request(db)).body, included = (await request(db, { includeDisabled: 'true' })).body;
  assert.deepEqual(enabled.membership, { registered: 1, enabled: 1, disabled: 0, selected: 1 });
  assert.deepEqual(included.membership, { registered: 2, enabled: 1, disabled: 1, selected: 2 });
  assert.equal(enabled.categories.events.total, 2); assert.equal(included.categories.events.total, 3);
  assert.equal(included.members.rows.find(m => m.id === eid(21)).attendances, 0);
  assert.equal(JSON.stringify(db.tables), before);
});
test('unavailable login evidence is not never-logged-in and latest activity is never treated as authentication', async () => {
  const db = engagementFixture(); db.fail.member_lifecycle_login_evidence = 'PGRST205';
  const res = await request(db);
  assert.equal(res.body.categories.logins, undefined);
  assert.equal(res.body.members.rows[0].lastLogin, undefined);
  assert.equal(res.body.members.rows[0].lastActivity, '2026-05-01T12:00:00Z');
  assert.equal(db.calls.some(call => call.table === 'member_lifecycle_login_evidence'), false);
  const stamps = (await request(db, { view: 'timestamps', includeDisabled: 'true' })).body;
  assert.equal(stamps.label, 'Last platform activity');
  assert.equal(stamps.rows[0].timestamp, '2026-05-01T12:00:00Z');
  assert.equal(db.calls.some(c => ['identity', 'member_credentials', 'tenant_identity', 'session'].includes(c.table)), false);
});
test('genuine tenant login evidence has accurate selected-member denominators and unknown historical absence', async () => {
  const db = engagementFixture();
  db.tables.member_lifecycle_login_evidence.push({ id: eid(200), tenant_id: tenant, member_id: eid(20), source: 'password', occurred_at: '2026-05-02T10:00:00Z' });
  const result = await loadEngagementLogins(db, tenant, members(db), all);
  const metrics = result.metrics;
  assert.equal(metrics.find(m => m.label.startsWith('Members with recorded')).value, 1);
  assert.equal(metrics.find(m => m.label.startsWith('Recorded-login percentage')).value, 50);
  assert.equal(metrics.find(m => m.label.startsWith('Never logged')).value, null);
  const stamps = (await request(db, { view: 'timestamps', includeDisabled: 'true' })).body;
  assert.equal(stamps.label, 'Last login');
  assert.equal(stamps.rows.find(m => m.id === eid(21)).timestamp, null);
  const period = await loadEngagementLogins(db, tenant, members(db), { start: '2026-06-01', end: '2026-06-30' });
  assert.equal(period.rows.length, 0);
  assert.equal(period.latestByMember[eid(20)], '2026-05-02T10:00:00Z');
});
test('source restrictions and category failures are not successful zeros and have no affected detail reads', async () => {
  const db = engagementFixture(); db.tables.role[0].excluded_features = ['events.event-report'];
  let res = await request(db);
  assert.equal(res.body.categories.events.state, 'restricted');
  assert.equal(res.body.members.rows[0].registrations, null);
  assert.equal(db.calls.some(c => c.table === 'booking'), false);
  db.tables.role[0].excluded_features = []; db.fail.booking = 'XX000';
  res = await request(db);
  assert.equal(res.statusCode, 200); assert.equal(res.body.categories.events.state, 'error');
  assert.equal(res.body.categories.events.metrics.length, 0);
  assert.equal(res.body.members.rows[0].registrations, null);
  db.fail.member = 'XX000';
  assert.equal((await request(db)).statusCode, 503);
});
test('author lists deduplicate coauthors and use legacy fallback only without explicit links', async () => {
  const db = engagementFixture();
  db.tables.blog_post = [1, 2, 3, 4].map(n => ({ id: eid(300 + n), tenant_id: tenant, author_id: eid(20), title: `Article ${n}`, slug: `article-${n}`, status: n === 4 ? 'draft' : 'published', published_date: '2026-05-01' }));
  db.tables.blog_post_author = [
    { id: eid(310), tenant_id: tenant, blog_post_id: eid(301), author_id: eid(20) },
    { id: eid(311), tenant_id: tenant, blog_post_id: eid(301), author_id: eid(20) },
    { id: eid(312), tenant_id: tenant, blog_post_id: eid(301), author_id: eid(21) },
    { id: eid(313), tenant_id: tenant, blog_post_id: eid(303), author_id: null },
  ];
  const result = await loadEngagementContributions(db, tenant, members(db), all);
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows.find(r => r.id === eid(301)).memberIds, [eid(20), eid(21)]);
  assert.deepEqual(result.rows.find(r => r.id === eid(302)).memberIds, [eid(20)]);
  assert.equal(result.rows.find(r => r.id === eid(302)).href, '/ArticleView?slug=article-2');
});
test('CoPs require explicit mappings and configured leadership; duplicate roles and expired assignments do not inflate totals', async () => {
  const db = engagementFixture();
  assert.equal((await loadEngagementGroups(db, tenant, members(db), settings)).state, 'not_configured');
  db.tables.member_group = [
    { id: eid(400), tenant_id: tenant, classification_id: eid(40), name: 'Not named CoP', leadership_roles: ['Chair'] },
    { id: eid(401), tenant_id: tenant, classification_id: eid(41), name: 'CoP guessed name', leadership_roles: [] },
  ];
  db.tables.member_group_assignment = [
    { id: eid(410), tenant_id: tenant, member_id: eid(20), group_id: eid(400), group_role: 'Member' },
    { id: eid(411), tenant_id: tenant, member_id: eid(20), group_id: eid(400), group_role: 'Chair' },
    { id: eid(412), tenant_id: tenant, member_id: eid(21), group_id: eid(400), group_role: 'Chair', expires_at: '2000-01-01T00:00:00Z' },
    { id: eid(413), tenant_id: tenant, member_id: eid(20), group_id: eid(401), group_role: 'Chair' },
  ];
  const result = await loadEngagementGroups(db, tenant, members(db), { ...settings, copClassificationIds: [eid(40)] });
  assert.equal(result.rows.length, 1); assert.equal(result.rows[0].leadership, true);
  assert.equal(result.metrics.find(m => m.label === 'Members in leadership').value, 1);
});
test('speaking uses explicit links and deduplicated member/assignment grain, not name/email guesses', async () => {
  const db = engagementFixture();
  db.tables.speaker = [{ id: eid(450), tenant_id: tenant, member_id: eid(20) }, { id: eid(451), tenant_id: tenant, member_id: eid(20) },
    { id: eid(452), tenant_id: tenant, member_id: null, email: 'member21@example.test' }];
  db.tables.event[0].speaker_ids = [eid(450), eid(451), eid(452)];
  db.tables.event_agenda_item = [{ id: eid(460), tenant_id: tenant, event_id: eid(50), speaker_ids: [eid(450), eid(451), eid(452)] }];
  const result = await loadEngagementSpeaking(db, tenant, members(db), all);
  assert.equal(result.rows.length, 1); assert.deepEqual(result.rows[0].memberIds, [eid(20)]);
});
test('schema-faithful speaking reads combine simple assignments with complex sessions without selecting parent speakers', async () => {
  const db = engagementFixture();
  const invalid = await db.from('complex_event').select('id,speaker_ids').eq('tenant_id', tenant);
  assert.equal(invalid.error.code, '42703', 'fixture must reject a fabricated complex-event parent column');
  assert.deepEqual(await db.from('complex_event').select('id').eq('tenant_id', tenant).then(r => r.data),
    [{ id: eid(51) }], 'fixture projects only selected columns');
  db.tables.speaker = [
    { id: eid(450), tenant_id: tenant, member_id: eid(20) },
    { id: eid(451), tenant_id: tenant, member_id: eid(21) },
  ];
  db.tables.event[0].speaker_ids = [eid(450)];
  db.tables.complex_event_session = [
    { id: eid(460), tenant_id: tenant, complex_event_id: eid(51), speaker_ids: [eid(451), eid(451)] },
    { id: eid(461), tenant_id: tenant, complex_event_id: eid(51), speaker_ids: [eid(450)] },
  ];
  db.calls.length = 0;
  const result = await loadEngagementSpeaking(db, tenant, members(db), all);
  assert.equal(result.state, 'available');
  assert.equal(result.rows.length, 3);
  assert.equal(result.metrics.find(m => m.label === 'Distinct linked speakers').value, 2);
  assert.equal(result.metrics.find(m => m.label === 'Speaking engagements').value, 3);
  assert.equal(result.rows.filter(r => r.href === `/ComplexEventDetail?id=${eid(51)}`).length, 2);
  assert.ok(db.calls.filter(c => c.table === 'complex_event').every(c => !c.columns.includes('speaker_ids')));
  const response = await request(db, { includeDisabled: 'true' });
  assert.equal(response.body.categories.speaking.state, 'available');
  assert.equal(response.body.categories.speaking.total, 3, 'both event kinds survive the category API');
});
test('recognition retains legacy organisation/member awards and never reads confidential competition data', async () => {
  const db = engagementFixture();
  db.tables.organisation_award = [{ id: eid(470), tenant_id: tenant, name: 'Legacy organisation recognition' }];
  db.tables.organisation_award_assignment = [{ id: eid(471), tenant_id: tenant, organization_id: org, organisation_award_id: eid(470), assigned_date: '2026-05-01' }];
  db.tables.speaker_award_history = [{ id: eid(472), tenant_id: tenant, member_id: eid(20), event_id: eid(50),
    event_type: 'event', awarded_at: '2026-05-10', status: 'revoked', badge_name: 'Revoked' }];
  const result = await loadEngagementRecognition(db, tenant, members(db), all, org);
  assert.equal(result.rows.length, 1); assert.deepEqual(result.rows[0].memberIds, []);
  assert.match(result.message, /not verified typed recipient/);
  assert.equal(db.calls.some(c => c.table.startsWith('awards_') || c.table.startsWith('assessment_')), false);
});
test('resources clearly state downloads are not recorded, never views-as-downloads', async () => {
  const result = (await request(engagementFixture())).body.categories.resources;
  assert.equal(result.state, 'empty'); assert.equal(result.metrics[0].value, 0);
  assert.match(result.message, /not downloads/);
});
test('member detail category totals paginate and cannot return other members or organisation-only recognition', async () => {
  const db = engagementFixture(); populateEvents(db);
  const res = await request(db, { includeDisabled: 'true', memberId: eid(20) });
  assert.equal(res.body.categories.events.total, 2);
  assert.ok(res.body.categories.events.rows.every(r => r.memberIds.includes(eid(20))));
  assert.equal(res.body.selectedMember.id, eid(20));
});
test('period configuration has no default; contiguous annual boundaries and UTC custom dates validate strictly', () => {
  assert.equal(organisationEngagementPeriod({}, settings).label, 'All time');
  assert.throws(() => organisationEngagementPeriod({ period: 'current' }, settings), { status: 409 });
  const configured = { academicStart: '04-01' };
  assert.deepEqual(organisationEngagementPeriod({ period: 'current' }, configured, new Date('2026-03-31T23:59:59Z')),
    { start: '2025-04-01', end: '2026-03-31', label: '2025-04-01 – 2026-03-31', timezone: 'UTC' });
  assert.equal(organisationEngagementPeriod({ period: 'previous' }, configured, new Date('2026-04-01T00:00:00Z')).end, '2026-03-31');
  for (const query of [{ period: 'custom', startDate: '2026-02-30', endDate: '2026-03-01' },
    { period: 'custom', startDate: '2026-05-02', endDate: '2026-05-01' }, { period: 'custom' }, { period: 'invalid' }]) {
    assert.throws(() => organisationEngagementPeriod(query, settings), { status: 400 });
  }
  const range = organisationEngagementPeriod({ period: 'custom', startDate: '2024-02-29', endDate: '2024-02-29' }, settings);
  assert.equal(inEngagementPeriod('2024-02-29T23:59:59.999Z', range), true);
  assert.equal(inEngagementPeriod('2024-03-01T00:00:00Z', range), false);
  assert.throws(() => validateDashboardSettings({ academicStart: '02-29', copClassificationIds: [] }), { status: 400 });
});
test('tenant-wide settings persist independently, validate classifications and detect stale/concurrent saves', async () => {
  const db = engagementFixture(), input = { academicStart: '04-01', copClassificationIds: [eid(40)], revision: null };
  const attempts = await Promise.allSettled([saveOrganisationEngagementSettings(db, tenant, input), saveOrganisationEngagementSettings(db, tenant, input)]);
  assert.equal(attempts.filter(a => a.status === 'fulfilled').length, 1);
  const saved = await loadOrganisationEngagementSettings(db, tenant);
  assert.equal(saved.academicStart, '04-01'); assert.equal(db.tables.system_settings.length, 1);
  assert.equal((await loadOrganisationEngagementSettings(db, eid(99))).academicStart, null);
  await assert.rejects(saveOrganisationEngagementSettings(db, tenant, input), { status: 409 });
  await assert.rejects(saveOrganisationEngagementSettings(db, tenant, { ...input, copClassificationIds: [eid(999)] }), { status: 400 });
});
test('settings API requires CRM admin, same-origin JSON intent and valid settings', async () => {
  const db = engagementFixture(), query = { settings: 'true' }, body = { academicStart: '04-01', copClassificationIds: [] };
  assert.equal((await request(db, query, { method: 'PUT', body })).statusCode, 403);
  const headers = { 'x-organisation-engagement': '1', 'content-type': 'application/json' };
  assert.equal((await request(db, query, { method: 'PUT', body, headers, admin: false })).statusCode, 403);
  assert.equal((await request(db, query, { method: 'PUT', body, headers: { ...headers, 'sec-fetch-site': 'cross-site' } })).statusCode, 403);
  assert.equal((await request(db, query, { method: 'PUT', body, headers })).statusCode, 200);
});
test('pagination input is strict, category errors remain recoverable and generic CRUD cannot write protected settings', async () => {
  const db = engagementFixture();
  for (const query of [{ page: '0' }, { page: '1.5' }, { detailPage: '-1' }, { category: 'confidential' }, { includeDisabled: 'yes' }]) {
    assert.equal((await request(db, query)).statusCode, 400);
  }
  for (const path of ['api/entities/[entity]/index.js', 'api/entities/[entity]/[id].js']) assert.ok(readFileSync(path, 'utf8').includes(`'${ORGANISATION_ENGAGEMENT_KEY}'`));
});
test('ordered source reader goes beyond 1,000 records and rejects duplicate or excessive reads rather than partial totals', async () => {
  const db = engagementFixture();
  db.tables.blog_post = Array.from({ length: 1201 }, (_, i) => ({ id: eid(5000 + i), tenant_id: tenant }));
  const build = () => db.from('blog_post').select('id').eq('tenant_id', tenant);
  assert.equal((await engagementRows(build)).length, 1201);
  await assert.rejects(engagementRows(build, ['id'], 1000), /safe dashboard read limit/);
  db.tables.blog_post.push({ ...db.tables.blog_post[0] });
  await assert.rejects(engagementRows(build), /changed while loading/);
});

test('meetings count distinct CRM meetings, list sorted participants and dates, respect period/disabled/focus, and never expose notes', async () => {
  const db = engagementFixture();
  db.tables.member.push(db.member(25, { first_name: 'Alice', last_name: 'Able' }));
  db.tables.crm_member_meeting.push(
    { id: eid(6001), tenant_id: tenant, occurred_at: '2026-05-15T10:30:00Z', format: 'in_person', location: 'London HQ', notes: 'Private CRM note 1', created_by_name: 'Staff One' },
    { id: eid(6002), tenant_id: tenant, occurred_at: '2026-06-20T14:00:00Z', format: 'online', location: 'Zoom', notes: 'Private CRM note 2', created_by_name: 'Staff Two' },
    { id: eid(6003), tenant_id: tenant, occurred_at: '2026-05-10T09:00:00Z', format: 'online', location: null, notes: 'Disabled-only meeting', created_by_name: 'Staff One' },
    { id: eid(6004), tenant_id: eid(99), occurred_at: '2026-05-16T09:00:00Z', format: 'online', location: 'Foreign', notes: 'Foreign note', created_by_name: 'Foreign Staff' },
  );
  db.tables.crm_member_meeting_attendee.push(
    // Two enabled org members + one disabled org member + one other-org member in the same meeting
    { tenant_id: tenant, meeting_id: eid(6001), member_id: eid(20), name: 'Member 20 Fixture' },
    { tenant_id: tenant, meeting_id: eid(6001), member_id: eid(25), name: 'Alice Able' },
    { tenant_id: tenant, meeting_id: eid(6001), member_id: eid(21), name: 'Member 21 Fixture' },
    { tenant_id: tenant, meeting_id: eid(6001), member_id: eid(23), name: 'Member 23 Fixture' },
    // Second meeting in June with one enabled member
    { tenant_id: tenant, meeting_id: eid(6002), member_id: eid(20), name: 'Member 20 Fixture' },
    // Third meeting only with disabled org member
    { tenant_id: tenant, meeting_id: eid(6003), member_id: eid(21), name: 'Member 21 Fixture' },
    // Foreign tenant meeting
    { tenant_id: eid(99), meeting_id: eid(6004), member_id: eid(24), name: 'Member 24 Fixture' },
  );

  // All time, enabled only: 2 meetings (6002 newest, then 6001), 2 distinct participants
  const allRes = await request(db);
  assert.equal(allRes.statusCode, 200);
  const meetings = allRes.body.categories.meetings;
  assert.equal(meetings.state, 'available');
  assert.equal(meetings.total, 2);
  assert.deepEqual(meetings.metrics, [
    { label: 'Recorded meetings', value: 2 },
    { label: 'Distinct participants', value: 2 },
  ]);
  assert.deepEqual(meetings.rows.map(r => r.id), [eid(6002), eid(6001)]);
  assert.equal(meetings.rows[0].title, 'Online meeting');
  assert.equal(meetings.rows[0].date, '2026-06-20T14:00:00Z');
  assert.deepEqual(meetings.rows[0].memberNames, ['Member 20 Fixture']);
  assert.equal(meetings.rows[1].title, 'In-person meeting');
  assert.deepEqual(meetings.rows[1].memberNames, ['Alice Able', 'Member 20 Fixture']);
  assert.match(meetings.rows[1].detail, /London HQ/);
  assert.match(meetings.rows[1].detail, /Recorded by Staff One/);
  assert.equal(JSON.stringify(allRes.body).includes('Private CRM note'), false);
  assert.equal(JSON.stringify(allRes.body).includes('Foreign Staff'), false);
  assert.equal(JSON.stringify(allRes.body).includes('Member 23 Fixture'), false);

  // Include disabled adds meeting 6003 and adds Member 21 to meeting 6001
  const withDisabled = (await request(db, { includeDisabled: 'true' })).body.categories.meetings;
  assert.equal(withDisabled.total, 3);
  assert.deepEqual(withDisabled.metrics, [
    { label: 'Recorded meetings', value: 3 },
    { label: 'Distinct participants', value: 3 },
  ]);
  assert.deepEqual(withDisabled.rows.find(r => r.id === eid(6001)).memberNames, ['Alice Able', 'Member 20 Fixture', 'Member 21 Fixture']);

  // Custom date range filters by occurred_at UTC
  const mayOnly = (await request(db, { period: 'custom', startDate: '2026-05-01', endDate: '2026-05-31' })).body.categories.meetings;
  assert.equal(mayOnly.total, 1);
  assert.equal(mayOnly.rows[0].id, eid(6001));

  // Member focus filters meetings and deep-links to focused member
  const focused = (await request(db, { memberId: eid(25) })).body.categories.meetings;
  assert.equal(focused.total, 1);
  assert.equal(focused.rows[0].id, eid(6001));
  assert.equal(focused.rows[0].href, `/members/${eid(25)}?tab=communications&meeting=${eid(6001)}`);

  // Missing table returns not_recorded; query error returns error without zeroing
  const missingDb = engagementFixture();
  missingDb.fail.crm_member_meeting_attendee = '42P01';
  assert.equal((await request(missingDb)).body.categories.meetings.state, 'not_recorded');
  const errDb = engagementFixture();
  errDb.fail.crm_member_meeting_attendee = 'XX000';
  const errCat = (await request(errDb)).body.categories.meetings;
  assert.equal(errCat.state, 'error');
  assert.equal(errCat.metrics.length, 0);
});

test('cross-org meetings attribute to every non-primary organisation and exclude the primary organisation', async () => {
  const db = engagementFixture();
  const primaryOrg = eid(9), secondOrg = eid(12);
  db.tables.organization.push({ id: secondOrg, tenant_id: tenant, name: 'Second Fixture Org', is_primary: false, created_at: '2020-01-03T00:00:00Z' });
  db.tables.member.push(
    db.member(30, { organization_id: primaryOrg, first_name: 'Primary', last_name: 'Staff' }),
    db.member(31, { organization_id: secondOrg, first_name: 'Second', last_name: 'Participant' }),
  );
  db.tables.crm_member_meeting.push({
    id: eid(7001), tenant_id: tenant, occurred_at: '2026-06-10T11:00:00Z',
    format: 'online', location: 'Teams', notes: 'Cross-org note', created_by_name: 'Staff Recorder',
  });
  db.tables.crm_member_meeting_attendee.push(
    { tenant_id: tenant, meeting_id: eid(7001), member_id: eid(20), name: 'Member 20 Fixture' },
    { tenant_id: tenant, meeting_id: eid(7001), member_id: eid(31), name: 'Second Participant' },
    { tenant_id: tenant, meeting_id: eid(7001), member_id: eid(30), name: 'Primary Staff' },
  );

  // Originating non-primary org counts the meeting and deep-links to its participant
  const orgOne = (await request(db, { organizationId: org })).body.categories.meetings;
  assert.equal(orgOne.state, 'available');
  assert.deepEqual(orgOne.metrics, [
    { label: 'Recorded meetings', value: 1 },
    { label: 'Distinct participants', value: 1 },
  ]);
  assert.equal(orgOne.rows[0].href, `/members/${eid(20)}?tab=communications&meeting=${eid(7001)}`);

  // Second non-primary org also counts the meeting and deep-links to its own participating member
  const orgTwo = (await request(db, { organizationId: secondOrg })).body.categories.meetings;
  assert.equal(orgTwo.state, 'available');
  assert.deepEqual(orgTwo.metrics, [
    { label: 'Recorded meetings', value: 1 },
    { label: 'Distinct participants', value: 1 },
  ]);
  assert.deepEqual(orgTwo.rows[0].memberNames, ['Second Participant']);
  assert.equal(orgTwo.rows[0].href, `/members/${eid(31)}?tab=communications&meeting=${eid(7001)}`);

  // Primary tenant organisation excludes manual CRM meetings (both summary and member focus)
  const primaryRes = (await request(db, { organizationId: primaryOrg })).body.categories.meetings;
  assert.equal(primaryRes.state, 'empty');
  assert.equal(primaryRes.total, 0);
  assert.deepEqual(primaryRes.metrics, [
    { label: 'Recorded meetings', value: 0 },
    { label: 'Distinct participants', value: 0 },
  ]);
  assert.equal(primaryRes.rows.length, 0);
  const primaryFocus = (await request(db, { organizationId: primaryOrg, memberId: eid(30) })).body.categories.meetings;
  assert.equal(primaryFocus.state, 'empty');
  assert.equal(primaryFocus.total, 0);

  // Fallback when is_primary is unset uses earliest-created organisation as primary
  for (const row of db.tables.organization) delete row.is_primary;
  const fallbackPrimary = (await request(db, { organizationId: primaryOrg })).body.categories.meetings;
  assert.equal(fallbackPrimary.state, 'empty');
  assert.equal(fallbackPrimary.total, 0);
  const fallbackNonPrimary = (await request(db, { organizationId: secondOrg })).body.categories.meetings;
  assert.equal(fallbackNonPrimary.state, 'available');
  assert.equal(fallbackNonPrimary.total, 1);
});
