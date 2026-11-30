// Runs the real Print Hub as a child process (exactly as systemd would) and
// talks to it through its local diagnostics API.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HUB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

export async function waitFor(predicate, { timeout = 30000, interval = 100, message = 'condition' } = {}) {
  const started = Date.now();
  let lastError;
  for (;;) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (error) { lastError = error; }
    if (Date.now() - started > timeout) throw new Error(`Timed out after ${timeout} ms waiting for ${message}${lastError ? ` (${lastError.message})` : ''}`);
    await new Promise(resolve => setTimeout(resolve, interval));
  }
}

export class HubProcess {
  constructor({ dir, serverUrl, fastTimings = true }) {
    this.dir = dir;
    this.serverUrl = serverUrl;
    this.fastTimings = fastTimings;
    this.configFile = path.join(dir, 'config.json');
    this.child = null;
    this.output = [];
  }

  async prepare() {
    mkdirSync(this.dir, { recursive: true });
    this.port = await freePort();
    const config = {
      serverUrl: this.serverUrl, allowInsecureHttp: true,
      dataDir: path.join(this.dir, 'state'), logDir: path.join(this.dir, 'logs'),
      log: { level: 'debug', stdout: true },
      diagnostics: { enabled: true, bind: 'localhost', port: this.port, allowMockControls: true, allowDevActions: true },
      ...(this.fastTimings ? {
        queue: { retryBaseMs: 200, retryMaxMs: 2000, idlePollMs: 100, printerPollMs: 250 },
        connection: { backoffBaseMs: 200, backoffMaxMs: 2000, realtimeRetryMs: 5000 },
      } : {}),
    };
    writeFileSync(this.configFile, `${JSON.stringify(config, null, 2)}\n`);
    this.paths = {
      database: path.join(config.dataDir, 'queue.sqlite'),
      prints: path.join(config.dataDir, 'virtual-prints'),
      printLog: path.join(config.dataDir, 'virtual-prints', 'prints.log'),
      log: path.join(config.logDir, 'print-hub.log'),
    };
    return this;
  }

  get base() { return `http://127.0.0.1:${this.port}`; }

  async start() {
    this.child = spawn(process.execPath, [path.join(HUB_ROOT, 'bin', 'iconnect-print-hub.mjs'), 'start'], {
      cwd: HUB_ROOT, env: { ...process.env, ICPH_CONFIG: this.configFile }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const collect = chunk => {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        try { this.output.push(JSON.parse(line)); } catch { this.output.push({ raw: line }); }
      }
    };
    this.child.stdout.on('data', collect);
    this.child.stderr.on('data', collect);
    this.exited = new Promise(resolve => this.child.once('exit', (code, signal) => resolve({ code, signal })));
    await waitFor(() => this.status(), { timeout: 20000, message: 'hub diagnostics to come up' });
    return this;
  }

  /** Graceful stop (systemd stop/reboot) or crash (SIGKILL, power loss of the process). */
  async stop({ crash = false } = {}) {
    if (!this.child || this.child.exitCode != null) return null;
    this.child.kill(crash ? 'SIGKILL' : 'SIGTERM');
    const result = await this.exited;
    this.child = null;
    return result;
  }

  async restart(options) {
    await this.stop(options);
    return this.start();
  }

  async get(pathname) {
    const response = await fetch(`${this.base}${pathname}`, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error(`${pathname}: HTTP ${response.status}`);
    return response.json();
  }

  async post(pathname, body = {}) {
    const response = await fetch(`${this.base}${pathname}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-icph-diagnostics': '1' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${pathname}: HTTP ${response.status} ${json.error || ''}`);
    return json;
  }

  status() { return this.get('/api/status'); }
  setPrinter(state) { return this.post('/api/mock/state', { state }); }
  redeliver(jobId) { return this.post('/api/dev/redeliver', { jobId }); }

  events(name) { return this.output.filter(entry => entry.event === name); }

  /** Confirmed prints (mock printer confirmation record). */
  prints() {
    if (!existsSync(this.paths.printLog)) return [];
    return readFileSync(this.paths.printLog, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  }

  /** Read-only view of the hub's local queue (opened briefly; WAL allows concurrent readers). */
  localJob(jobId) {
    if (!existsSync(this.paths.database)) return null;
    const db = new DatabaseSync(this.paths.database, { readOnly: true });
    try { return db.prepare('SELECT * FROM job WHERE job_id = ?').get(jobId) || null; } finally { db.close(); }
  }
}
