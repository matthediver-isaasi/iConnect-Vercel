import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOrganisationDetailsHandler } from '../_routes/admin/organisation-details.js';
import { detailLines, hasDetails } from '../../shared/organisationDetails.js';

function run({ admin = true, method = 'PUT', body = {} } = {}) {
  const writes = [];
  const db = { from: () => ({
    select: () => ({ eq: () => ({ single: async () => ({ data: { name: 'Org', settings: { other: 1 } }, error: null }) }) }),
    update: (patch) => ({ eq: async (column, id) => { writes.push({ patch, column, id }); return { error: null }; } }),
  }) };
  const handler = createOrganisationDetailsHandler({
    db, getContext: async () => ({ tenantId: 't1', isAuthenticated: true }), isAdmin: async () => admin,
  });
  const res = { status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
  return handler({ method, body }, res).then(() => ({ res, writes }));
}

test('saving keeps other settings and only the caller\'s organisation is written', async () => {
  const { res, writes } = await run({ body: { registeredName: ' Org Ltd ', country: 'GB', tenantId: 'other', junk: 'x' } });
  assert.equal(res.code, 200);
  assert.deepEqual(writes, [{ column: 'id', id: 't1', patch: { settings: { other: 1, business_details: { registeredName: 'Org Ltd', country: 'GB' } } } }]);
});

test('a non-admin or an unknown country saves nothing', async () => {
  for (const options of [{ admin: false }, { body: { country: 'Narnia' } }]) {
    const { res, writes } = await run(options);
    assert.ok(res.code >= 400);
    assert.equal(writes.length, 0);
  }
});

test('documents label the numbers and completeness needs a name and address', () => {
  const details = { registeredName: 'Org Ltd', addressLine1: '1 High St', country: 'GB', vatNumber: 'GB123' };
  assert.deepEqual(detailLines(details), ['Org Ltd, 1 High St, United Kingdom', 'VAT/tax number: GB123']);
  assert.equal(hasDetails(details), true);
  assert.equal(hasDetails({ registeredName: 'Org Ltd' }), false);
});

test('address search is for administrators, UK postcodes only, limited and never leaks failures', async () => {
  const calls = [];
  const make = (overrides = {}) => createOrganisationDetailsHandler({
    db: { from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { name: 'Org' }, error: null }) }) }) }) },
    getContext: async () => ({ tenantId: 't1', isAuthenticated: true }), isAdmin: async () => true,
    apiKey: () => 'secret-key', lookup: async (postcode) => { calls.push(postcode); return [{ line_1: '1 High St' }]; },
    ...overrides,
  });
  const post = async (handler, postcode = 'sw1a1aa') => {
    const res = { status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
    await handler({ method: 'POST', body: { postcode } }, res);
    return res;
  };

  const handler = make();
  assert.deepEqual((await post(handler)).body, { addresses: [{ line_1: '1 High St' }] });
  assert.deepEqual(calls, ['SW1A 1AA']);
  assert.equal((await post(handler, 'not a postcode')).code, 400);
  assert.equal((await post(make({ isAdmin: async () => false }))).code, 403);
  assert.equal((await post(make({ apiKey: () => '' }))).code, 503);
  for (let i = 0; i < 9; i += 1) await post(handler);
  assert.equal((await post(handler)).code, 429);
  assert.equal(calls.length, 10);

  const failed = await post(make({ lookup: async () => { throw new Error('secret-key refused'); } }));
  assert.equal(failed.code, 502);
  assert.doesNotMatch(failed.body.error, /secret-key/);
});
