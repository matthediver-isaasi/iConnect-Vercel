import test from 'node:test';
import assert from 'node:assert/strict';
import { finderGroups, isNavV2, navModeForPath, subheadingFor } from './portalNav.js';

const member = [{ title: 'Home', url: '/Dashboard' }, { title: 'Events', subItems: [{ title: 'Browse events', url: '/Events' }] }];
const admin = [{ title: 'People', subItems: [{ title: 'Members', url: '/members' }] }];
const at = (pathname) => ({ pathname });

test('only menus carrying the new groups get the new sidebar', () => {
  assert.ok(isNavV2([{ feature_id: 'nav.v2.events', parent_id: null }]));
  assert.ok(!isNavV2([{ feature_id: 'page_user_Events', parent_id: null }]));
  assert.ok(!isNavV2([]));
});

test('a direct link opens its side; shared and unknown pages leave it alone', () => {
  assert.equal(navModeForPath(member, admin, at('/members')), 'admin');
  assert.equal(navModeForPath(member, admin, at('/Events')), 'member');
  assert.equal(navModeForPath(member, admin, at('/Dashboard')), null);
  assert.equal(navModeForPath(member, admin, at('/elsewhere')), null);
  assert.equal(navModeForPath(admin, admin, at('/members')), null);
});

test('subheadings and the finder', () => {
  assert.equal(subheadingFor('nav.v2.account', '/Balances'), 'Finance');
  assert.equal(subheadingFor('nav.v2.account', 'History'), 'Finance');
  assert.equal(subheadingFor('page_user_Finance', 'Balances'), null);
  assert.deepEqual(finderGroups(member, []).map((group) => [group.heading, group.pages.map((page) => page.title)]),
    [['Member', ['Home', 'Browse events']]]);
});
