// Shared helpers for the vendored badge renderer (see vendor/badgeRenderer).
//
// The renderer's source of truth is the iConnect web repository's
// shared/badgeRenderer directory. The Print Hub keeps an unchanged copy so it
// can move to its own repository; VENDORED.json records the SHA-256 of every
// vendored file so drift is detectable with or without the source checkout.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HUB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VENDOR_DIR = path.join(HUB_ROOT, 'vendor', 'badgeRenderer');
export const MANIFEST_PATH = path.join(VENDOR_DIR, 'VENDORED.json');
export const SOURCE_RELATIVE = 'shared/badgeRenderer';

/** Source checkout location: ICPH_RENDERER_SOURCE, else the monorepo sibling. */
export function sourceDir(env = process.env) {
  return env.ICPH_RENDERER_SOURCE ? path.resolve(env.ICPH_RENDERER_SOURCE) : path.resolve(HUB_ROOT, '..', SOURCE_RELATIVE);
}

/** Runtime files only: tests stay in the source repository. */
export function rendererFiles(dir) {
  return readdirSync(dir)
    .filter(name => /\.(js|md)$/.test(name) && !/\.test\.m?js$/.test(name))
    .sort();
}

export const sha256File = file => createHash('sha256').update(readFileSync(file)).digest('hex');

export function readManifest() {
  return existsSync(MANIFEST_PATH) ? JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) : null;
}

/** Returns a list of human-readable problems (empty when in sync). */
export function checkVendoredRenderer({ env = process.env, requireSource = false } = {}) {
  const problems = [];
  const manifest = readManifest();
  if (!manifest) return { problems: ['vendor/badgeRenderer/VENDORED.json is missing; run npm run sync:renderer'], sourceChecked: false };
  const vendored = rendererFiles(VENDOR_DIR);
  const listed = Object.keys(manifest.files || {}).sort();
  for (const name of listed) {
    if (!vendored.includes(name)) problems.push(`vendored file ${name} is missing`);
    else if (sha256File(path.join(VENDOR_DIR, name)) !== manifest.files[name]) problems.push(`vendored file ${name} was edited (hash differs from VENDORED.json)`);
  }
  for (const name of vendored) if (!listed.includes(name)) problems.push(`unexpected vendored file ${name} (not in VENDORED.json)`);

  const source = sourceDir(env);
  const sourceChecked = existsSync(path.join(source, 'index.js'));
  if (!sourceChecked) {
    if (requireSource) problems.push(`renderer source not found at ${source}`);
    return { problems, sourceChecked };
  }
  const sourceFiles = rendererFiles(source);
  for (const name of sourceFiles) {
    if (!listed.includes(name)) problems.push(`source file ${SOURCE_RELATIVE}/${name} is not vendored`);
    else if (sha256File(path.join(source, name)) !== manifest.files[name]) problems.push(`${SOURCE_RELATIVE}/${name} changed since it was vendored`);
  }
  for (const name of listed) if (!sourceFiles.includes(name)) problems.push(`vendored file ${name} no longer exists in ${SOURCE_RELATIVE}`);
  return { problems, sourceChecked };
}
