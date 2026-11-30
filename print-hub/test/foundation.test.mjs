import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { ConfigError, loadConfig } from '../src/config.js';
import { CredentialStore } from '../src/credentialStore.js';
import { HUB_ID_PATTERN, IdentityError, loadOrCreateIdentity } from '../src/identity.js';
import { createLogger, redact } from '../src/logger.js';
import { checkVendoredRenderer } from '../scripts/renderer-vendoring.mjs';
import { updateReadiness } from '../src/updates/readiness.js';
import { removeDir, tempDir } from './support/harness.mjs';

const dir = tempDir();
after(() => removeDir(dir));

describe('configuration', () => {
  it('requires https except for loopback development', () => {
    assert.throws(() => loadConfig({ env: {}, configPath: null, overrides: { serverUrl: 'http://iconn.app' } }), ConfigError);
    assert.throws(() => loadConfig({ env: {}, configPath: null, overrides: { serverUrl: 'http://10.0.0.5', allowInsecureHttp: true } }), ConfigError);
    const dev = loadConfig({ env: {}, configPath: null, overrides: { serverUrl: 'http://localhost:5000', allowInsecureHttp: true } });
    assert.equal(dev.serverUrl, 'http://localhost:5000');
  });

  it('layers file, then environment, and resolves relative paths against the file', () => {
    const file = path.join(dir, 'config.json');
    writeFileSync(file, JSON.stringify({ serverUrl: 'https://example.org', dataDir: 'state', diagnostics: { port: 9000 } }));
    const config = loadConfig({ env: { ICPH_CONFIG: file, ICPH_DIAGNOSTICS_BIND: 'lan' } });
    assert.equal(config.serverUrl, 'https://example.org');
    assert.equal(config.dataDir, path.join(dir, 'state'));
    assert.equal(config.diagnostics.port, 9000);
    assert.equal(config.diagnostics.bind, 'lan');
    assert.equal(config.updates.automatic, false, 'managed updates are reserved, not enabled');
    assert.equal(config.network.setupHotspot.enabled, false);
  });

  it('rejects an invalid diagnostics bind', () => {
    assert.throws(() => loadConfig({ env: { ICPH_DIAGNOSTICS_BIND: '0.0.0.0' }, configPath: null }), /diagnostics.bind/);
  });
});

describe('device identity', () => {
  const file = path.join(dir, 'secure', 'identity.json');

  it('creates a permanent ICPH identity with private permissions and reuses it', () => {
    const first = loadOrCreateIdentity(file);
    assert.match(first.hubId, HUB_ID_PATTERN);
    assert.match(first.hubId, /^ICPH-[0-9A-F]{8}$/);
    assert.equal(first.created, true);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(path.dirname(file)).mode & 0o777, 0o700);
    const second = loadOrCreateIdentity(file);
    assert.equal(second.hubId, first.hubId);
    assert.equal(second.created, false);
  });

  it('never silently replaces an unreadable identity', () => {
    writeFileSync(file, '{not json');
    assert.throws(() => loadOrCreateIdentity(file), IdentityError);
    assert.equal(readFileSync(file, 'utf8'), '{not json');
  });
});

describe('credential storage', () => {
  it('stores the machine credential 0600 and exposes only its id', () => {
    const file = path.join(dir, 'secure', 'credential.json');
    const store = new CredentialStore(file);
    assert.equal(store.credential, null);
    const credential = `icph_123e4567-e89b-42d3-a456-426614174000_${'a'.repeat(43)}`;
    store.save({ credential, hubName: 'Desk hub' });
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const reloaded = new CredentialStore(file);
    assert.equal(reloaded.credential, credential);
    assert.equal(reloaded.credentialId, '123e4567-e89b-42d3-a456-426614174000');
    assert.throws(() => store.save({ credential: 'nope' }), /malformed/);
    reloaded.clear();
    assert.equal(existsSync(file), false);
  });
});

describe('structured logging', () => {
  it('redacts secrets by key and by value', () => {
    const credential = `icph_123e4567-e89b-42d3-a456-426614174000_${'b'.repeat(43)}`;
    const out = redact({ credential, pollSecret: 'x', accessToken: 'y', credentialId: 'keep', message: `bad ${credential}`,
      nested: { authorization: 'z' }, jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop' });
    assert.equal(out.credential, '[REDACTED]');
    assert.equal(out.pollSecret, '[REDACTED]');
    assert.equal(out.accessToken, '[REDACTED]');
    assert.equal(out.credentialId, 'keep');
    assert.equal(out.message, 'bad icph_[REDACTED]');
    assert.equal(out.nested.authorization, '[REDACTED]');
    assert.equal(out.jwt, '[REDACTED_JWT]');
  });

  it('writes JSON lines and rotates by size', () => {
    const file = path.join(dir, 'logs', 'hub.log');
    const log = createLogger({ file, stdout: false, maxBytes: 400, maxFiles: 2 });
    for (let i = 0; i < 30; i += 1) log.info('test.event', { i, padding: 'x'.repeat(40) });
    log.close();
    assert.ok(existsSync(`${file}.1`));
    assert.ok(existsSync(`${file}.2`));
    assert.equal(existsSync(`${file}.3`), false, 'old files beyond maxFiles are deleted');
    const lines = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.equal(lines.at(-1).event, 'test.event');
    assert.equal(lines.at(-1).i, 29);
    assert.ok(lines.at(-1).ts);
  });
});

describe('vendored renderer', () => {
  it('matches the shared renderer source', () => {
    const result = checkVendoredRenderer();
    assert.deepEqual(result.problems, []);
  });
});

describe('update readiness (reserved for managed updates)', () => {
  it('is never safe while jobs are queued or soon after printing', () => {
    assert.equal(updateReadiness({ queueDepth: 2, lastActivityAt: null }).safe, false);
    assert.equal(updateReadiness({ queueDepth: 0, lastActivityAt: new Date().toISOString() }).safe, false);
    assert.equal(updateReadiness({ queueDepth: 0, lastActivityAt: new Date(Date.now() - 3600000).toISOString() }).safe, true);
  });
});
