// Helpers for running a real PrintHub in-process against FakeIconnect.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../../src/config.js';
import { PrintHub } from '../../src/hub.js';
import { createMemoryLogger } from '../../src/logger.js';

export function tempDir(prefix = 'icph-test-') {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

export function hubConfig(dir, serverUrl, overrides = {}) {
  return loadConfig({
    env: {}, configPath: null,
    overrides: {
      serverUrl, allowInsecureHttp: true, dataDir: path.join(dir, 'state'), logDir: path.join(dir, 'logs'),
      log: { level: 'debug', stdout: false },
      queue: { maxAttempts: 4, retryBaseMs: 50, retryMaxMs: 200, printTimeoutMs: 5000, idlePollMs: 25, printerPollMs: 50, payloadRetentionDays: 7 },
      connection: { requestTimeoutMs: 2000, backoffBaseMs: 50, backoffMaxMs: 300, realtimeRetryMs: 500 },
      diagnostics: { enabled: false, bind: 'localhost', port: 8787 },
      ...overrides,
    },
  });
}

export async function startHub(config, extra = {}) {
  const log = createMemoryLogger();
  const hub = new PrintHub(config, { log, ...extra });
  await hub.start();
  return { hub, log };
}

export async function waitFor(predicate, { timeout = 10000, interval = 20, message = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - started > timeout) throw new Error(`Timed out waiting for ${message}`);
    await new Promise(resolve => setTimeout(resolve, interval));
  }
}

/** Start a hub and complete pairing with the fake server. */
export async function startPairedHub(fake, config, extra) {
  const started = await startHub(config, extra);
  const code = await waitFor(() => fake.pendingPairingCode(), { message: 'pairing code' });
  fake.approvePairing(code);
  await waitFor(() => started.hub.connection.snapshot().paired && fake.heartbeats.length > 0, { message: 'paired + heartbeat' });
  return started;
}
