import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ADMIN_MENU_PERMISSIONS, DEFAULT_PORTAL_MENU, NAV_SUBHEADINGS, NAV_V2, buildDefaultPortalMenu } from '../../shared/defaultPortalMenu.js';
import { isRetiredDestination } from '../../shared/portalMenuLinks.js';
import { isResourceExcluded } from '../../client/src/lib/roleVisibility.ts';

const links = (section) => DEFAULT_PORTAL_MENU.find((part) => part.section === section)
  .entries.flatMap((entry) => (entry.links || [entry]).map((item) => ({ ...item, parent: entry })));

// The default role template on the platform, reduced to the module-wide blocks.
const memberExcluded = ['admin', 'system', 'crm', 'communication', 'sales', 'forms', 'membership.member-groups',
  ...ADMIN_MENU_PERMISSIONS];

test('rows carry the workspace, their section and their place', () => {
  const rows = buildDefaultPortalMenu('workspace-1');
  assert.ok(rows.flatMap((row) => [row, ...row.children]).every((row) => row.tenant_id === 'workspace-1'));
  // Columns the database will not leave empty: one gap refuses a whole group of links.
  for (const row of rows.flatMap((entry) => [entry, ...entry.children])) {
    for (const column of ['title', 'icon', 'feature_id', 'section']) assert.ok(row[column], `${row.title}: ${column}`);
  }
  const learning = rows.find((row) => row.section === 'admin' && row.title === 'Learning & CPD');
  assert.deepEqual(learning.children.map((row) => row.url),
    ['learning/overview', 'learning/courses', 'learning/learners', 'CPDCertificateTemplates', 'learning/settings']);
});

test('every feature with sample content has a menu link', () => {
  const urls = [...links('user'), ...links('admin')].map((item) => item.url);
  for (const url of ['courses', 'my-learning', 'cpdpoints', 'MemberGroups', 'VolunteerBoard', 'Events', 'News', 'Resources',
    'JobBoard', 'learning/courses', 'ProjectBoards', 'sales/pipeline', 'FundraisingManagement', 'DueDiligenceDashboard',
    'EventRegistrationReport', 'EventCheckInDashboard', 'EventAnnouncements', 'EventsMessaging',
    'MembershipTierManagement', 'FormManagement', 'EmailTemplateManagement', 'WorkflowManagement', 'AwardManagement']) {
    assert.ok(urls.includes(url), url);
  }
  assert.ok(urls.every((url) => !isRetiredDestination(url)));
});

test('members see the member links and none of the administrator links', () => {
  for (const item of links('admin')) assert.ok(isResourceExcluded(memberExcluded, item.featureId), item.title);
  for (const item of links('user').filter((entry) => ['learning.catalogue', 'learning.my-learning', 'cpd.member_cpd',
    'membership.member-group-access', 'jobs.volunteer-board'].includes(entry.featureId))) {
    assert.ok(!isResourceExcluded(memberExcluded, item.featureId), item.title);
    assert.ok(!isResourceExcluded(memberExcluded, item.parent.featureId), item.parent.title);
  }
  const provisioning = readFileSync('api/_lib/provisionTenantService.js', 'utf8');
  assert.match(provisioning, /\.\.\.ADMIN_MENU_PERMISSIONS/);
  // The database denies this on every new role, so the administrator's is given back.
  assert.match(provisioning, /filter\(key => key !== 'events\.announcements'\)/);
});

test('the menu holds every link once, in the proposed groups, with subheadings', () => {
  const pages = (section) => links(section).map((item) => item.url);
  assert.equal(pages('user').length, 23); // Home plus 22; waiting lists are added by the app.
  assert.equal(pages('admin').length, 81);
  const all = [...pages('user'), ...pages('admin')];
  assert.equal(new Set([...pages('user')]).size, 23);
  assert.equal(new Set(pages('admin')).size, 81);
  assert.ok(ADMIN_MENU_PERMISSIONS.includes('page_admin_TourManagement'));
  assert.ok(all.every(Boolean));
  const groups = buildDefaultPortalMenu('w').filter((row) => row.children.length);
  assert.ok(groups.every((row) => row.feature_id.startsWith(NAV_V2)));
  assert.equal(new Set(groups.map((row) => row.feature_id)).size, groups.length);
  assert.equal(NAV_SUBHEADINGS['nav.v2.admin-events'].eventannouncements, 'Delivery');
});
