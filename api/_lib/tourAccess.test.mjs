import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkTourWriteAccess } from './tourAccess.js';

const allow = { hasFeatureAccess: async () => true };
const deny = { hasFeatureAccess: async () => false };

test('only the team and tour managers may change tours', async () => {
  assert.equal((await checkTourWriteAccess({ isAuthenticated: false }, allow)).status, 401);
  assert.equal((await checkTourWriteAccess({ isAuthenticated: true, roleId: 'r' }, deny)).status, 403);
  assert.equal((await checkTourWriteAccess({ isAuthenticated: true, roleId: 'r' }, allow)).ok, true);
  assert.equal((await checkTourWriteAccess({ isAuthenticated: true, tenantUserId: 'u' }, deny)).ok, true);
});

test('both generic entity handlers apply the rule to writes', () => {
  for (const file of ['index.js', '[id].js']) {
    const source = readFileSync(new URL(`../entities/[entity]/${file}`, import.meta.url), 'utf8');
    assert.match(source, /TOUR_ENTITIES\.includes\(entityNorm\) && req\.method !== 'GET'/);
    assert.match(source, /checkTourWriteAccess\(tenantCtx\)/);
  }
});
