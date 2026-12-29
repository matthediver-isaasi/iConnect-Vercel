import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  getRetiredMenuLinkError,
  isRetiredDestination,
  RETIRED_DESTINATION_ERROR,
  validatePortalMenuRecord,
  withoutRetiredDestinations,
} from '../../shared/portalMenuLinks.js';
import { validatePortalMenuDestination } from '../../client/src/lib/portalMenuLinks.js';
import { getNavigationDestinationError } from '../../client/src/lib/navigationItemDestination.js';
import { isReservedPageSlug } from '../../shared/memberAliases.js';

const RETIRED = ['AdminSetup', '/AdminSetup', 'adminsetup', ' /ADMINSETUP/ ', 'AdminSetup?tab=logo', '/adminSetup#top'];
const ALLOWED = ['', 'Events', 'AdminSetupGuide', 'guides/AdminSetup', '/admin/settings', 'https://example.com/AdminSetup', undefined, null];

test('every spelling of the retired page is recognised, and nothing else', () => {
  for (const url of RETIRED) assert.equal(isRetiredDestination(url), true, url);
  for (const url of ALLOWED) assert.equal(isRetiredDestination(url), false, String(url));
});

test('menu and navigation writes are refused, including lists', () => {
  for (const entity of ['portalmenu', 'portalnavigationitem', 'navigationitem']) {
    for (const url of RETIRED) {
      assert.equal(getRetiredMenuLinkError(entity, { url }), RETIRED_DESTINATION_ERROR);
      assert.equal(getRetiredMenuLinkError(entity, [{ url: 'Events' }, { url }]), RETIRED_DESTINATION_ERROR);
    }
    assert.equal(getRetiredMenuLinkError(entity, { title: 'No link change' }), '');
  }
  assert.equal(getRetiredMenuLinkError('systemsettings', { url: 'AdminSetup' }), '');
  for (const link_type of ['internal', 'external']) {
    for (const check of [validatePortalMenuRecord, validatePortalMenuDestination]) {
      const result = check({ link_type, url: '/AdminSetup' });
      assert.equal(result.isValid, false);
      assert.equal(result.error, RETIRED_DESTINATION_ERROR);
    }
    assert.equal(getNavigationDestinationError({ link_type, url: 'adminsetup?x=1' }), RETIRED_DESTINATION_ERROR);
  }
});

test('template capture and provisioning drop retired entries only', () => {
  assert.deepEqual(withoutRetiredDestinations([{ url: 'AdminSetup' }, { url: 'Events' }, { url: '' }]),
    [{ url: 'Events' }, { url: '' }]);
  assert.deepEqual(withoutRetiredDestinations(undefined), []);
  for (const file of [
    'api/_routes/platform/seed-navigation-templates.js',
    'scripts/seed-navigation-templates.js',
    'api/_lib/provisionTenantService.js',
  ]) assert.match(readFileSync(file, 'utf8'), /withoutRetiredDestinations\(/, file);
  for (const file of ['api/entities/[entity]/index.js', 'api/entities/[entity]/[id].js']) {
    assert.match(readFileSync(file, 'utf8'), /getRetiredMenuLinkError\(entityNorm/, file);
  }
});

test('the old address stays reserved so no page can claim it', () => {
  assert.equal(isReservedPageSlug('AdminSetup'), true);
});
