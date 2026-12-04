import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { canonical, main } from './configure-gfi-conference-print-station.mjs';

test('publication fingerprint sorts keys recursively without reordering elements', () => {
  assert.equal(canonical({ b: [{ z: 1, a: null }, 2], a: true }),
    '{"a":true,"b":[{"a":null,"z":1},2]}');
});

test('invalid modes and unpinned application fail before database access', async () => {
  await assert.rejects(main(['--print']), /Unknown mode/);
  await assert.rejects(main(['--apply']), /SHA-256 required/);
  await assert.rejects(main(['--apply', '--definition-sha256=invalid']), /SHA-256 required/);
  await assert.rejects(main(['--verify', '--apply']), /Unexpected arguments/);
});

test('operational runner only invokes the four approved configuration RPCs', async () => {
  const source = await readFile(new URL('./configure-gfi-conference-print-station.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...source.matchAll(/await rpc\('([^']+)'/g)].map(match => match[1]), [
    'publish_badge_template', 'print_station_save', 'print_station_assign_hub', 'print_event_settings_save',
  ]);
  // Hash.update is not a database write.
  const withoutHashUpdate = source.replace("createHash('sha256').update(canonical(definition))", 'definitionHash');
  assert.doesNotMatch(withoutHashUpdate, /\.(insert|update|upsert|delete)\(/);
  assert.doesNotMatch(source, /process\.env\.(SUPABASE_URL|SUPABASE_SERVICE_KEY|SOURCE_DATABASE_URL|SOURCE_SUPABASE_KEY)\b/);
  assert(source.indexOf("await rpc('print_event_settings_save'") > source.indexOf("await rpc('print_station_assign_hub'"));
});
