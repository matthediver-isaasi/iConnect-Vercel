import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isSourceFile, sourceManifest, mobileRoot } from './release-source.mjs';
import { readFile } from 'node:fs/promises';

test('allowlist excludes tenant exports, credentials, recovery and generated outputs', () => {
  for (const file of [
    '../api/auth/mobile-login.js', '../private/attendees.csv', '../attached_assets/list.xlsx',
    '.env', '.env.production', 'credentials.json', 'auth.p8', 'release-evidence/device.png',
    'node_modules/expo/index.js', '.local/recovery/package.json', 'dist/bundle.js',
    'src/credentials.ts', 'src/private/record.ts', 'src/exports.ts',
    'src/../secrets.ts', 'src\\lib\\api.ts', 'src/lib/api.test.ts',
  ]) assert.equal(isSourceFile(file), false, file);
  for (const file of ['App.tsx', 'app.json', 'pnpm-lock.yaml', 'src/lib/api.ts', 'assets/icon.png']) {
    assert.equal(isSourceFile(file), true, file);
  }
});

test('inventory rejects source symlinks, not just files with private names', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'checkin-source-'));
  try {
    await mkdir(path.join(root, 'src'));
    await mkdir(path.join(root, 'assets'));
    await symlink(path.join(root, 'outside.ts'), path.join(root, 'src/link.ts'));
    await writeFile(path.join(root, 'outside.ts'), 'not approved');
    await assert.rejects(sourceManifest(root), /Symlinks/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('inventory rejects an asset directory symlink', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'checkin-assets-'));
  try {
    await mkdir(path.join(root, 'outside'));
    await symlink(path.join(root, 'outside'), path.join(root, 'assets'));
    await assert.rejects(sourceManifest(root), /must not be symlinks/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('source and static configuration preserve the release identity and camera-only purpose', async () => {
  const read = relative => readFile(path.join(mobileRoot, relative), 'utf8');
  const { expo } = JSON.parse(await read('app.json'));
  assert.equal(expo.name, 'iConnect Check-In');
  assert.equal(expo.ios.bundleIdentifier, 'app.iconn.checkin');
  assert.equal(expo.ios.supportsTablet, true);
  assert.equal(expo.ios.buildNumber, '1');
  assert.equal(expo.ios.infoPlist.NSAppTransportSecurity.NSAllowsArbitraryLoads, false);
  assert.equal(expo.extra?.eas?.projectId, undefined, 'Never fabricate project linkage');
  const camera = expo.plugins.find(p => Array.isArray(p) && p[0] === 'expo-camera')[1];
  assert.equal(camera.microphonePermission, false);
  assert.equal(camera.recordAudioAndroid, false);
  assert.match(expo.ios.infoPlist.NSCameraUsageDescription, /scan attendee check-in QR/);
  const pkg = JSON.parse(await read('package.json'));
  assert.equal(pkg.main, 'index.js');
  assert.equal(pkg.packageManager, 'pnpm@10.26.1');
  assert.match(pkg.dependencies.expo, /54\./);
  assert.doesNotMatch(JSON.stringify(pkg.scripts), /\beas\b/);
  assert.match(await read('src/config.ts'), /\|\| 'https:\/\/iconn\.app'/);
  assert.doesNotMatch(await read('pnpm-lock.yaml'), /replit\.internal|(?:tarball:|resolution:).*file:/);
  const manifest = await sourceManifest();
  assert(manifest.some(f => f.path === 'src/context/AuthContext.tsx'));
  assert(manifest.every(f => f.sha256.length === 64 && f.bytes > 0));
});
