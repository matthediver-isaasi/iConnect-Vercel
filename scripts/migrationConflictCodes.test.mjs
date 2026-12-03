import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

// PostgREST retries SQLSTATE 40001 (serialization_failure) indefinitely, so a
// business conflict raised with it loops forever instead of reaching the caller.
// Conflicts must raise PT409 (HTTP 409). See 202712160001_postgrest_business_conflicts.sql.
const dir = new URL('../supabase/migrations/', import.meta.url);
const { files: allowlist } = JSON.parse(readFileSync(new URL('./migration-retryable-conflict-allowlist.json', import.meta.url), 'utf8'));
const RETRYABLE = /ERRCODE\s*=\s*'(40001|serialization_failure)'|RAISE\s+(?:EXCEPTION\s+)?(SQLSTATE\s+'40001'|serialization_failure)/i;

export function raisesRetryableConflict(sql) {
  return RETRYABLE.test(sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, ''));
}

test('detects every spelling of a 40001 raise and ignores comments', () => {
  assert.equal(raisesRetryableConflict("RAISE EXCEPTION 'changed' USING ERRCODE='40001';"), true);
  assert.equal(raisesRetryableConflict("RAISE EXCEPTION 'changed' USING ERRCODE = 'serialization_failure';"), true);
  assert.equal(raisesRetryableConflict("RAISE SQLSTATE '40001';"), true);
  assert.equal(raisesRetryableConflict('RAISE serialization_failure;'), true);
  assert.equal(raisesRetryableConflict("RAISE EXCEPTION 'changed' USING ERRCODE='PT409';"), false);
  assert.equal(raisesRetryableConflict("-- formerly ERRCODE='40001'\nSELECT 1;"), false);
});

test('new migrations never raise business conflicts as retryable 40001', () => {
  const offenders = readdirSync(dir)
    .filter((name) => name.endsWith('.sql') && !allowlist.includes(name))
    .filter((name) => raisesRetryableConflict(readFileSync(new URL(name, dir), 'utf8')));
  assert.deepEqual(offenders, [], `Raise conflicts with ERRCODE='PT409', not 40001 (PostgREST retries 40001 forever): ${offenders.join(', ')}`);
});

test('allowlist only names existing historical files', () => {
  const present = new Set(readdirSync(dir));
  assert.deepEqual(allowlist.filter((name) => !present.has(name)), []);
});
