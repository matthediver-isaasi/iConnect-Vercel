/**
 * Local, allowlisted source inventory/export. NO build, signing, network or upload.
 * Expo Launch ignores .easignore/.replitignore; never use this to attest to a
 * whole-project Launch archive. See release/OWNER-CHECKLIST.md.
 */
import { copyFile, lstat, mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

export const mobileRoot = fileURLToPath(new URL('../', import.meta.url));
const rootFiles = [
  'App.tsx', 'index.js', 'app.json', 'babel.config.js', 'package.json',
  'pnpm-lock.yaml', 'tsconfig.json',
];
const assetFiles = [
  'assets/icon.png', 'assets/splash.png',
  'assets/adaptive-icon.png', 'assets/favicon.png',
];
const sensitiveName = /(?:^|[._-])(secrets?|credentials?|passwords?|tokens?|private|exports?)(?:[._-]|$)/i;

export function isSourceFile(relative) {
  if (relative.includes('\\') || relative.split('/').some(p => p === '..' || p.startsWith('.'))) return false;
  if (rootFiles.includes(relative) || assetFiles.includes(relative)) return true;
  return /^src\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:ts|tsx)$/.test(relative)
    && !/\.(?:test|spec)\./.test(relative)
    && !relative.split('/').some(p => sensitiveName.test(p));
}

export async function sourceManifest(root = mobileRoot) {
  for (const directory of [root, path.join(root, 'assets')]) {
    if (!(await lstat(directory)).isDirectory()) throw new Error('Release directories must not be symlinks');
  }
  const selected = [...rootFiles, ...assetFiles];
  async function walk(relative) {
    const absolute = path.join(root, relative);
    if (!(await lstat(absolute)).isDirectory()) throw new Error('Source directory must not be a symlink');
    for (const name of (await readdir(absolute)).sort()) {
      const child = `${relative}/${name}`;
      const stat = await lstat(path.join(root, child));
      if (stat.isSymbolicLink()) throw new Error('Symlinks are not allowed in mobile release source');
      if (stat.isDirectory()) await walk(child);
      else if (isSourceFile(child)) selected.push(child);
      else throw new Error('Unexpected file in mobile src; review the release allowlist');
    }
  }
  await walk('src');
  const result = [];
  for (const relative of selected.sort()) {
    if (!isSourceFile(relative)) throw new Error('File is outside the mobile release allowlist');
    const absolute = path.join(root, relative);
    const stat = await lstat(absolute);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Only regular source files may be exported');
    if (stat.size > 8 * 1024 * 1024) throw new Error('Oversized release file needs separate review');
    const bytes = await readFile(absolute);
    // Not a full secret scanner. Explicit private-key signatures are always blocked.
    if (/-----BEGIN (?:[A-Z ]*PRIVATE KEY|CERTIFICATE)-----/.test(bytes.toString('utf8'))) {
      throw new Error('Signing material must not enter mobile release source');
    }
    result.push({ path: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--write')) throw new Error('Usage: node mobile/scripts/release-source.mjs [--write]');
  const manifest = await sourceManifest();
  if (args.includes('--write')) {
    // mkdir without recursive refuses an existing destination: never merge stale files.
    const parent = path.resolve(mobileRoot, '../generated-artifacts');
    await mkdir(parent, { recursive: true });
    if (!(await lstat(parent)).isDirectory()) throw new Error('Output parent must be a real directory');
    const out = path.join(parent, 'ios-release-source');
    await mkdir(out);
    for (const entry of manifest) {
      const dest = path.join(out, entry.path);
      await mkdir(path.dirname(dest), { recursive: true });
      await copyFile(path.join(mobileRoot, entry.path), dest);
      const copied = await readFile(dest);
      if (createHash('sha256').update(copied).digest('hex') !== entry.sha256) throw new Error('Export changed during copy');
    }
    console.log('Created generated-artifacts/ios-release-source; local source only, NOT an upload or approved release.');
  }
  console.log(JSON.stringify({ scope: 'mobile-only source candidate; not the Launch archive', files: manifest }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
