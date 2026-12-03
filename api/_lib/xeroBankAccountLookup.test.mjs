import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidXeroBankAccountSetting, selectXeroBankAccount, xeroBankAccountLookupPath } from './xeroBankAccountLookup.js';

test('codes and names query Code OR Name; account IDs query by Guid', () => {
  assert.equal(decodeURIComponent(xeroBankAccountLookupPath(' 600 ')), '/Accounts?where=Code=="600" OR Name=="600"');
  assert.equal(decodeURIComponent(xeroBankAccountLookupPath('GoCardless-GBP')),
    '/Accounts?where=Code=="GoCardless-GBP" OR Name=="GoCardless-GBP"');
  const id = 'd115eacc-1fa7-476d-844e-d3d7f07f5db5';
  assert.equal(decodeURIComponent(xeroBankAccountLookupPath(id)), `/Accounts?where=AccountID==Guid("${id}")`);
  assert.doesNotMatch(xeroBankAccountLookupPath('A & B'), /&B|& /);
});

test('quotes, backslashes and blanks are refused before any request', () => {
  for (const v of ['', '  ', 'a"b', 'a\\b', 'x'.repeat(151)]) {
    assert.equal(isValidXeroBankAccountSetting(v), false);
    assert.throws(() => xeroBankAccountLookupPath(v));
  }
});

test('exactly one matching account is selected; ambiguity resolves to none', () => {
  const gc = { AccountID: 'id-1', Name: 'GoCardless-GBP', Type: 'BANK' };
  const main = { AccountID: 'id-2', Code: '600', Name: 'Main', Type: 'BANK' };
  assert.equal(selectXeroBankAccount([gc], 'GoCardless-GBP'), gc);
  assert.equal(selectXeroBankAccount([main], '600'), main);
  assert.equal(selectXeroBankAccount([gc], 'ID-1'), gc);
  assert.equal(selectXeroBankAccount([gc, { ...main, Code: 'GoCardless-GBP' }], 'GoCardless-GBP'), null);
  assert.equal(selectXeroBankAccount([main], 'Other'), null);
  assert.equal(selectXeroBankAccount(undefined, '600'), null);
});
