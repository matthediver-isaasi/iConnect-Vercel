import test from 'node:test';
import assert from 'node:assert/strict';
import { UUID_RE, isValidUuid, isUuid } from './uuid.js';

test('isValidUuid accepts standard 8-4-4-4-12 hexadecimal UUIDs', () => {
  const valid = [
    '11111111-1111-4111-8111-111111111111',
    '00000000-0000-0000-0000-000000000000',
    'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    'A1B2C3D4-E5F6-7890-ABCD-EF1234567890',
  ];
  for (const id of valid) {
    assert.equal(isValidUuid(id), true, `expected valid: ${id}`);
    assert.equal(isUuid(id), true, `expected valid alias: ${id}`);
    assert.equal(UUID_RE.test(id), true);
  }
});

test('isValidUuid rejects non-UUID path segments and invalid types', () => {
  const invalid = [
    'default.asp',
    '1838704',
    'Page-1',
    '',
    '   ',
    null,
    undefined,
    12345,
    {},
    ['11111111-1111-4111-8111-111111111111'],
    ' 11111111-1111-4111-8111-111111111111 ',
    '11111111-1111-4111-8111-111111111111/extra',
    '11111111-1111-4111-8111-11111111111g',
    '11111111-1111-4111-8111-11111111111',
  ];
  for (const value of invalid) {
    assert.equal(isValidUuid(value), false, `expected invalid: ${String(value)}`);
    assert.equal(isUuid(value), false);
  }
});
