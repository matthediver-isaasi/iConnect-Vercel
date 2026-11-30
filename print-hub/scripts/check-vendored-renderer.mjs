#!/usr/bin/env node
// Fails when vendor/badgeRenderer drifts from shared/badgeRenderer (or from
// its own VENDORED.json when the source checkout is not available).
// --require-source: also fail when the source directory cannot be found.
import { checkVendoredRenderer, sourceDir } from './renderer-vendoring.mjs';

const { problems, sourceChecked } = checkVendoredRenderer({ requireSource: process.argv.includes('--require-source') });
if (problems.length) {
  console.error('Vendored badge renderer is out of sync:');
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('Run `npm run sync:renderer` in print-hub/ (never edit vendor/badgeRenderer by hand).');
  process.exit(1);
}
console.log(sourceChecked
  ? `Vendored badge renderer matches ${sourceDir()}.`
  : 'Vendored badge renderer matches VENDORED.json (source checkout not present; set ICPH_RENDERER_SOURCE to compare).');
