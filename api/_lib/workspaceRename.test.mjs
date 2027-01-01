import test from 'node:test';
import assert from 'node:assert/strict';
import { renameOwnOrganisation } from './workspaceRename.js';

const run = async (previous, name) => {
  const calls = [];
  const query = {
    update: (values) => { calls.push(values); return query; },
    eq: (key, value) => { calls.push([key, value]); return query; },
    then: (resolve) => resolve({ error: null }),
  };
  await renameOwnOrganisation({ from: () => query }, 'w', previous, name);
  return calls;
};
const guided = { name: 'Old', onboarding_data: { getting_started: { enabled_at: '2027-01-01' } } };

test('only the organisation still carrying the old workspace name is renamed', async () => {
  assert.deepEqual(await run(guided, 'New'), [{ name: 'New' }, ['tenant_id', 'w'], ['is_primary', true], ['name', 'Old']]);
});

test('established workspaces and unchanged names are left alone', async () => {
  assert.deepEqual(await run({ name: 'Old', onboarding_data: {} }, 'New'), []);
  assert.deepEqual(await run(guided, 'Old'), []);
});
