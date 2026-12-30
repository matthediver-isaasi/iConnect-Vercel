import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Mobile login returns the tenant-user id for a team login, and the app discards any
// response whose scope names someone else. The session lookup answers with the
// sign-in identity instead, so the login's own id must win.
for (const name of ['Blogs', 'Directories', 'Events', 'JobBoard', 'Learning', 'News', 'Notifications', 'Resources']) {
  test(`${name}: a team login is scoped by the id it signed in with`, () => {
    const source = readFileSync(new URL(`./mobile${name}Access.js`, import.meta.url), 'utf8');
    assert.match(source, /String\(session\.data\.tenantUserId \|\| user\.id \|\| ''\)/);
    assert.doesNotMatch(source, /String\(user\.id \|\| session\.data\.tenantUserId/);
  });
}

test('Learning: a team login scope does not name a member the app never signed in as', async () => {
  const { getMobileLearningCapabilities } = await import('./mobileLearningService.js');
  const scopeFor = async (viewer) => (await getMobileLearningCapabilities(
    null, {}, { tenantId: 't', userId: 'u', memberId: 'm', ...viewer }, { getStripeCredentials: async () => null },
  )).scope;
  assert.deepEqual(await scopeFor({ isTenantUser: true }), { tenantId: 't', userId: 'u' });
  assert.deepEqual(await scopeFor({ isTenantUser: false, userId: 'm' }), { tenantId: 't', userId: 'm', memberId: 'm' });
});
