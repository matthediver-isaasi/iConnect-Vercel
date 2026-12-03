import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The component imports aliased UI modules; test the pure validation by
// extracting it from source rather than mounting the page.
const source = readFileSync(new URL('./GoCardlessAccountingBankSettings.jsx', import.meta.url), 'utf8');

test('bank setting keys match the keys the accounting queue captures', () => {
  assert.match(source, /key: 'xero_gocardless_bank_account_code'/);
  assert.match(source, /key: 'quickbooks_gocardless_bank_account_id'/);
  const queue = readFileSync(new URL('../../../../api/_lib/accountingQueueGoCardless.js', import.meta.url), 'utf8');
  assert.match(queue, /'xero_gocardless_bank_account_code' : 'quickbooks_gocardless_bank_account_id'/);
});

test('codes, exact account names and blank values are accepted; quotes are rejected', async () => {
  const body = source.slice(source.indexOf('export const GOCARDLESS_BANK_FIELDS'), source.indexOf('export default'));
  const mod = await import(`data:text/javascript,${encodeURIComponent(body)}`);
  assert.deepEqual(mod.normalizeGoCardlessBankValues({ xero_gocardless_bank_account_code: ' 605 ' }),
    { xero_gocardless_bank_account_code: '605', quickbooks_gocardless_bank_account_id: '' });
  assert.equal(mod.normalizeGoCardlessBankValues({ xero_gocardless_bank_account_code: ' GoCardless-GBP ' })
    .xero_gocardless_bank_account_code, 'GoCardless-GBP');
  assert.throws(() => mod.normalizeGoCardlessBankValues({ xero_gocardless_bank_account_code: 'Bad"Name' }), /code or its exact name/);
  assert.throws(() => mod.normalizeGoCardlessBankValues({ quickbooks_gocardless_bank_account_id: 'abc' }), /numeric/);
});
