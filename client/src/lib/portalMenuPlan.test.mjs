import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { featureForScreen } from '../../../shared/packageScreens.js';
import { groupPortalPages, isOutsidePlan } from './portalMenuPlan.js';

const without = (...features) => (path) => (features.includes(featureForScreen(path)) ? featureForScreen(path) : null);
const page = (value, extra) => ({ value, label: value, ...extra });

test('pages outside the plan are not offered; your own website pages always are', () => {
  const own = page('forum');
  const pages = [page('Forum'), page('Preferences'), page('Events'), page('directory/x'), own,
    page('/sales/dashboard', { route: '/sales/dashboard' }), page('https://a.test/internal-reports/o/r')];
  const groups = groupPortalPages(pages, without('member-groups', 'sales', 'advanced-crm'), [own]);
  assert.deepEqual(groups.flatMap((g) => g.pages.map((p) => p.value)).sort(), ['Events', 'Preferences', 'directory/x', 'forum']);
  assert.equal(groups[0].label, 'General');
  assert.equal(groups.at(-1).label, 'Your website pages');
});

test('nothing is hidden for an unrestricted organisation', () => {
  const pages = [page('Forum'), page('Events')];
  assert.equal(groupPortalPages(pages, () => null).flatMap((g) => g.pages).length, 2);
  assert.equal(isOutsidePlan('', () => 'x'), false);
});

test('pages that only work for one chosen record are not offered', () => {
  const source = readFileSync(new URL('../pages/PortalMenuManagement.jsx', import.meta.url), 'utf8');
  for (const name of ['ArticleView', 'DynamicPage', 'EventDetails', 'FormView', 'JobDetails', 'JobPostSuccess', 'NewsView',
    'ProjectBoard', 'ViewPage', 'ReviewSubmission', 'EmailCampaignEdit', 'IEditPageEditor', 'UnpackedInternationalEmployability']) {
    assert.ok(!source.includes(`{ value: "${name}",`), name);
  }
});
