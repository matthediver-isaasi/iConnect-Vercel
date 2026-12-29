import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { brandGradient, brandHeaderStops, buttonAccent } from './brandAccent.js';

// Graduate Futures' colours must never be what another workspace gets by default.
const SCREENS = [
  '../components/layouts', '../components/navigation', '../components/ui', '../components/branding', '../components/microsites',
  '../pages/admin/AdminBranding.jsx', '../pages/ButtonElements.jsx',
  '../components/iedit/elements/IEditCtaButtonElement.jsx', '../components/iedit/elements/IEditHeroElement.jsx',
];

const sources = (path) => {
  const full = fileURLToPath(new URL(path, import.meta.url));
  if (!statSync(full).isDirectory()) return [full];
  return readdirSync(full, { recursive: true }).filter((name) => /\.jsx?$/.test(name) && !/\.(test|spec)\./.test(name)).map((name) => join(full, name));
};

test('shared screens have no other organisation\'s colours built in', () => {
  const files = SCREENS.flatMap(sources);
  assert.ok(files.length > 20);
  for (const file of files) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /#(5C0085|BA0087|EE00C3|FF4229|FFB000)\b/i, file);
  }
});

test('unset colours follow the workspace; saved colours are kept', () => {
  assert.deepEqual(brandHeaderStops('#123456').map((s) => s.color), ['#FFFFFF', '#FFFFFF', '#123456', '#123456']);
  assert.equal(buttonAccent({ primaryColor: '#123456' }, 'to right'), 'linear-gradient(to right, #123456, #123456)');
  assert.equal(buttonAccent({ primaryColor: '#123456', footerConfig: { gradientColors: ['#111111', '#222222'] } }, 'to right'), 'linear-gradient(to right, #111111, #222222)');
  assert.equal(brandGradient('to right'), 'linear-gradient(to right, #64748B, #64748B)');
});
