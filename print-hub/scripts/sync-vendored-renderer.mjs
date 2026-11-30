#!/usr/bin/env node
// Copies the shared badge renderer into vendor/badgeRenderer unchanged and
// records file hashes in VENDORED.json.
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { MANIFEST_PATH, SOURCE_RELATIVE, VENDOR_DIR, rendererFiles, sha256File, sourceDir } from './renderer-vendoring.mjs';

const source = sourceDir();
const files = rendererFiles(source);
if (!files.includes('index.js')) {
  console.error(`No renderer found at ${source}`);
  process.exit(1);
}
rmSync(VENDOR_DIR, { recursive: true, force: true });
mkdirSync(VENDOR_DIR, { recursive: true });
const hashes = {};
for (const name of files) {
  copyFileSync(path.join(source, name), path.join(VENDOR_DIR, name));
  hashes[name] = sha256File(path.join(VENDOR_DIR, name));
}
writeFileSync(MANIFEST_PATH, `${JSON.stringify({
  source: SOURCE_RELATIVE,
  note: 'Unchanged copy of the iConnect shared badge renderer. Do not edit; run npm run sync:renderer.',
  files: hashes,
}, null, 2)}\n`);
console.log(`Vendored ${files.length} files from ${source}.`);
