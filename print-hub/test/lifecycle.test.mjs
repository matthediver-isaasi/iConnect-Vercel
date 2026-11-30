// The real service process must stay up on its own (no diagnostics page, no
// network, no realtime) until it is told to stop, then exit cleanly.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';
import { FakeIconnect } from './support/fakeIconnect.mjs';
import { removeDir, tempDir, waitFor } from './support/harness.mjs';

const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'iconnect-print-hub.mjs');
let cleanups = [];
afterEach(async () => { for (const fn of cleanups.reverse()) await fn(); cleanups = []; });

async function closedPort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

function startService(serverUrl) {
  const dir = tempDir();
  const configFile = path.join(dir, 'config.json');
  writeFileSync(configFile, JSON.stringify({
    serverUrl, allowInsecureHttp: true, dataDir: path.join(dir, 'state'), logDir: path.join(dir, 'logs'),
    log: { level: 'debug', stdout: true }, diagnostics: { enabled: false },
    connection: { backoffBaseMs: 200, backoffMaxMs: 1000, realtimeRetryMs: 1000 },
  }));
  const child = spawn(process.execPath, [BIN, 'start'], { env: { ...process.env, ICPH_CONFIG: configFile }, stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = [];
  child.stdout.on('data', chunk => lines.push(...chunk.toString().split('\n').filter(Boolean)));
  child.stderr.on('data', chunk => lines.push(...chunk.toString().split('\n').filter(Boolean)));
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  cleanups.push(async () => { if (child.exitCode == null) { child.kill('SIGKILL'); await exited; } removeDir(dir); });
  return { child, lines, exited, has: event => lines.some(line => line.includes(`"${event}"`)) };
}

async function assertStaysUpThenStops(service, ms = 3000) {
  await new Promise(resolve => setTimeout(resolve, ms));
  assert.equal(service.child.exitCode, null, `service exited on its own:\n${service.lines.slice(-10).join('\n')}`);
  service.child.kill('SIGTERM');
  const result = await service.exited;
  assert.equal(result.code, 0);
  assert.ok(service.has('hub.stopped'), 'graceful shutdown logged');
}

describe('service process lifecycle', () => {
  it('keeps running while iConnect is unreachable and unpaired', async () => {
    const service = startService(`http://127.0.0.1:${await closedPort()}`);
    await waitFor(() => service.has('pairing.request_failed'), { timeout: 10000, message: 'pairing retries' });
    await assertStaysUpThenStops(service);
  });

  it('keeps running when paired in polling-only mode', async () => {
    const fake = await new FakeIconnect({ realtime: false }).start();
    cleanups.push(() => fake.stop());
    const service = startService(fake.url);
    const code = await waitFor(() => fake.pendingPairingCode(), { timeout: 10000, message: 'pairing code' });
    fake.approvePairing(code);
    await waitFor(() => service.has('connection.realtime_unavailable'), { timeout: 10000, message: 'polling mode' });
    await assertStaysUpThenStops(service);
  });
});
