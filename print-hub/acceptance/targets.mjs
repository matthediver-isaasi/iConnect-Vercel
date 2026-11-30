// Acceptance targets: the iConnect side of each test.
//
// - simulated: in-process fake iConnect + fake realtime (no credentials needed; CI/laptop).
// - dev:       a real iConnect development environment through its admin API
//              (/api/print-stations). Network loss is simulated with a local
//              HTTP relay between the hub and iConnect that can be cut.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { FakeIconnect } from '../test/support/fakeIconnect.mjs';
import { waitFor } from './hubProcess.mjs';

export class SimulatedTarget {
  name = 'simulated';

  async start() {
    this.fake = await new FakeIconnect({ heartbeatIntervalSeconds: 2, reconcileIntervalSeconds: 5 }).start();
    return this.fake.url;
  }

  async stop() { await this.fake?.stop(); }

  async pair(hub) {
    const status = await waitFor(async () => { const s = await hub.status(); return s.pairing?.code ? s : null; }, { message: 'pairing code' });
    this.fake.approvePairing(status.pairing.code, 'Acceptance Hub');
    await waitFor(async () => (await hub.status()).paired, { message: 'pairing to complete' });
  }

  async createJob({ values = {}, device = 'device-1' } = {}) {
    const job = this.fake.createJob({ values: { full_name: values.full_name || `Guest ${this.fake.jobNumber + 1}`, organisation: device, ...values } });
    return { id: job.id, jobNumber: job.job_number };
  }

  async jobStatus(id) { return this.fake.job(id).status; }

  async reprint(id) {
    const job = this.fake.reprint(id);
    return { id: job.id, jobNumber: job.job_number, originalJobId: this.fake.job(job.id).reprint_of };
  }

  async setNetwork(online) { this.fake.setOffline(!online); }

  async duplicateDelivery(job, hub) {
    this.fake.signal(job.id);
    this.fake.signal(job.id);
    await hub.redeliver(job.id);
    await hub.redeliver(job.id);
  }

  async hubView(hubId, { since = 0 } = {}) {
    const beat = this.fake.heartbeats.at(-1);
    if (!beat || beat.at < since || Date.now() - beat.at > 45000 || this.fake.hub?.hubCode !== hubId) return { online: false };
    return { online: true, printerStatus: beat.printerStatus };
  }

  get supportsReprint() { return true; }
}

export class DevTarget {
  name = 'dev';

  constructor(env = process.env) {
    this.url = String(env.ICPH_DEV_URL || '').replace(/\/$/, '');
    this.auth = env.ICPH_DEV_AUTH || null; // admin bearer session token
    this.cookie = env.ICPH_DEV_COOKIE || null; // or an admin session cookie
    this.stationId = env.ICPH_DEV_STATION_ID || null;
    this.reprintSourceJobId = env.ICPH_DEV_REPRINT_JOB_ID || null;
    const missing = [['ICPH_DEV_URL', this.url], ['ICPH_DEV_AUTH or ICPH_DEV_COOKIE', this.auth || this.cookie], ['ICPH_DEV_STATION_ID', this.stationId]]
      .filter(([, value]) => !value).map(([name]) => name);
    if (missing.length) throw new Error(`The dev target needs ${missing.join(', ')} (see acceptance/RUNBOOK.md)`);
    if (!/^https:\/\//.test(this.url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(this.url)) throw new Error('ICPH_DEV_URL must be https (or local http)');
    this.online = true;
    this.sockets = new Set();
  }

  /** Local relay: hub -> 127.0.0.1:<port> -> iConnect. Cutting it simulates network loss. */
  async start() {
    this.relay = http.createServer(async (req, res) => {
      if (!this.online) { req.socket.destroy(); return; }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const headers = { ...req.headers };
      delete headers.host; delete headers.connection; delete headers['content-length'];
      try {
        const upstream = await fetch(`${this.url}${req.url}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined, redirect: 'manual' });
        if (!this.online) { req.socket.destroy(); return; }
        res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') || 'application/json' });
        res.end(Buffer.from(await upstream.arrayBuffer()));
      } catch {
        req.socket.destroy();
      }
    });
    this.relay.on('connection', socket => { this.sockets.add(socket); socket.on('close', () => this.sockets.delete(socket)); });
    await new Promise(resolve => this.relay.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${this.relay.address().port}`;
  }

  async stop() {
    for (const socket of this.sockets) socket.destroy();
    await new Promise(resolve => this.relay?.close(resolve) || resolve());
  }

  async admin(method, action, body, query = {}) {
    const url = new URL(`${this.url}/api/print-stations`);
    url.searchParams.set('action', action);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const headers = { 'content-type': 'application/json' };
    if (this.auth) headers.authorization = `Bearer ${this.auth}`;
    if (this.cookie) headers.cookie = this.cookie;
    const response = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`iConnect ${action}: HTTP ${response.status} ${json.error || ''}`);
    return json.data;
  }

  async pair(hub) {
    const status = await waitFor(async () => { const s = await hub.status(); return s.pairing?.code ? s : null; }, { message: 'pairing code' });
    const paired = await this.admin('POST', 'pair', { code: status.pairing.code, name: `Acceptance ${status.hubId}` });
    await this.admin('POST', 'station-assign-hub', { stationId: this.stationId, hubId: paired.hub.id });
    this.hubRowId = paired.hub.id;
    await waitFor(async () => (await hub.status()).paired, { timeout: 30000, message: 'pairing to complete' });
  }

  /** Jobs are created as station test prints (fictional sample data, same job pipeline as check-in). */
  async createJob() {
    const data = await this.admin('POST', 'test-print', { stationId: this.stationId, requestId: `acceptance-${randomUUID()}` });
    return { id: data.job.id, jobNumber: data.job.jobNumber };
  }

  async jobStatus(id) { return (await this.admin('GET', 'job', null, { id })).job.status; }

  async reprint(id) {
    const data = await this.admin('POST', 'reprint', { jobId: id, mode: 'original', reason: 'Print Hub acceptance test 7' });
    return { id: data.job.id, jobNumber: data.job.jobNumber, originalJobId: data.job.originalJobId };
  }

  async setNetwork(online) {
    this.online = online;
    if (!online) for (const socket of this.sockets) socket.destroy();
  }

  async duplicateDelivery(job, hub) {
    await hub.redeliver(job.id);
    await hub.redeliver(job.id);
  }

  async hubView(hubId, { since = 0 } = {}) {
    const { hubs } = await this.admin('GET', 'hubs');
    const hub = hubs.find(h => h.hubCode === hubId);
    const fresh = !since || (hub?.lastHeartbeatAt && Date.parse(hub.lastHeartbeatAt) >= since);
    return { online: hub?.status === 'online' && !!fresh, printerStatus: hub?.printerStatus || null };
  }

  get supportsReprint() { return !!this.reprintSourceJobId; }
}
