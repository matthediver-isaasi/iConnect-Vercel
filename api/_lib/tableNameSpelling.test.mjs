import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The table is `organization`. British spelling belongs in wording people read,
// never in a query: the database rejects it and the whole request fails.
const QUERY = /\borganisations?\b\s*(![a-z_]+\s*)?\(\s*(id\b|name\b|\*)|\.from\(\s*['"`]organisations?['"`]|:organisation(_id)?\s*(![a-z_]+)?\(/;

test('no query names the organisation table with British spelling', () => {
  for (const root of ['..', '../../client/src', '../../shared']) {
    const folder = fileURLToPath(new URL(root, import.meta.url));
    for (const name of readdirSync(folder, { recursive: true })) {
      if (!/\.(m?js|jsx|ts)$/.test(name) || /\.(test|spec)\./.test(name)) continue;
      assert.ok(!QUERY.test(readFileSync(join(folder, name), 'utf8')), `${name} queries "organisation"`);
    }
  }
});
