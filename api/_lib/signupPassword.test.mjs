import test from 'node:test';
import assert from 'node:assert/strict';
import { saveSignupPassword } from './signupPassword.js';

function fakeDb(error = null) {
  const writes = [];
  const write = (table) => async (row) => { writes.push([table, row]); return { error }; };
  return { writes, from: (table) => ({ upsert: write(table), insert: write(table) }) };
}

test('the signup password is written using only columns the table has', async () => {
  const db = fakeDb();
  await saveSignupPassword(db, { identityId: 'i', tenantId: 't', email: 'A@example.invalid', passwordHash: 'h' });
  assert.deepEqual(db.writes, [['tenant_membership_credentials', { identity_id: 'i', tenant_id: 't', password_hash: 'h' }]]);
});

test('a password that cannot be saved is reported', async () => {
  await assert.rejects(saveSignupPassword(fakeDb({ message: 'no such column' }),
    { identityId: 'i', tenantId: 't', passwordHash: 'h' }), /no such column/);
  await assert.rejects(saveSignupPassword(fakeDb(), { tenantId: 't', passwordHash: 'h' }), /No account/);
});
