// In-process fake of the iConnect Print Hub machine API (protocol v1) and of
// Supabase Realtime (Phoenix websocket), used by the integration tests and the
// simulated acceptance target. It mirrors the server's job state rules:
// forward-only statuses, attempt fencing for PRINTING/RETRY_WAITING, claim
// moves QUEUED -> DISPATCHED, cancelled jobs report `stale`.
//
// Test controls: approvePairing, createJob, reprint, cancelJob, revoke,
// setOffline (drops every HTTP/websocket connection), signal (re-send a
// realtime wake-up, e.g. a duplicate delivery), dropRealtime.
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { badgeSampleValues, buildRenderPayload, defaultBadgeDefinition } from '../../vendor/badgeRenderer/index.js';

const RANK = { CREATED: 0, QUEUED: 1, DISPATCHED: 2, RECEIVED_BY_HUB: 3, PRINTING: 4, RETRY_WAITING: 4, PRINTED: 5, FAILED: 5, CANCELLED: 6 };
const OUTSTANDING = ['QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING'];
const TERMINAL = ['PRINTED', 'FAILED', 'CANCELLED'];

export function sampleRenderPayload(values = {}) {
  return buildRenderPayload({
    template: { id: '00000000-0000-4000-8000-000000000001', version: 3, name: 'Acceptance Conference' },
    definition: defaultBadgeDefinition(),
    values: badgeSampleValues(values),
  });
}

export class FakeIconnect {
  constructor({ realtime = true, heartbeatIntervalSeconds = 1, reconcileIntervalSeconds = 2, tokenRefreshAfterSeconds = 60 } = {}) {
    this.realtimeEnabled = realtime;
    this.settings = { protocolVersion: 1, heartbeatIntervalSeconds, reconcileIntervalSeconds };
    this.tokenRefreshAfterSeconds = tokenRefreshAfterSeconds;
    this.pairings = new Map();
    this.credentials = new Map();
    this.hub = null; // { hubCode, name, credentialId }
    this.station = { id: randomUUID(), name: 'Registration Desk 1', enabled: true };
    this.jobs = new Map();
    this.jobNumber = 0;
    this.heartbeats = [];
    this.reports = [];
    this.claims = [];
    this.tokensIssued = 0;
    this.offline = false;
    this.sockets = new Set();
    this.clients = new Set();
    this.server = http.createServer((req, res) => this.handle(req, res));
    this.server.on('connection', socket => {
      if (this.offline) { socket.destroy(); return; }
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    this.wss = new WebSocketServer({ noServer: true });
    this.server.on('upgrade', (req, socket, head) => {
      if (this.offline || !this.realtimeEnabled || !req.url.startsWith('/realtime/v1/websocket')) { socket.destroy(); return; }
      this.wss.handleUpgrade(req, socket, head, ws => this.onSocket(ws));
    });
  }

  async start(port = 0) {
    await new Promise(resolve => this.server.listen(port, '127.0.0.1', resolve));
    this.port = this.server.address().port;
    this.url = `http://127.0.0.1:${this.port}`;
    return this;
  }

  async stop() {
    for (const ws of this.clients) ws.terminate();
    for (const socket of this.sockets) socket.destroy();
    this.wss.close();
    await new Promise(resolve => this.server.close(resolve));
  }

  // ---------------------------------------------------------------------------
  // Test controls
  // ---------------------------------------------------------------------------

  pendingPairingCode() {
    const pending = [...this.pairings.values()].filter(p => p.status === 'pending').at(-1);
    return pending?.code || null;
  }

  approvePairing(code = this.pendingPairingCode(), name = 'Acceptance Hub') {
    const pairing = [...this.pairings.values()].find(p => p.code === code && p.status === 'pending');
    if (!pairing) throw new Error(`No pending pairing with code ${code}`);
    if (this.hub?.credentialId) this.credentials.get(this.hub.credentialId).revoked = true;
    pairing.status = 'approved';
    pairing.name = name;
    this.hub = { hubCode: pairing.hubCode, name, credentialId: null };
    return pairing;
  }

  revoke() {
    if (this.hub?.credentialId) this.credentials.get(this.hub.credentialId).revoked = true;
    this.hub = null;
    for (const ws of this.clients) ws.close();
  }

  setOffline(offline) {
    this.offline = offline;
    if (offline) {
      for (const ws of this.clients) ws.terminate();
      for (const socket of this.sockets) socket.destroy();
    }
  }

  dropRealtime() {
    for (const ws of this.clients) ws.terminate();
  }

  createJob({ values = {}, copies = 1, jobType = 'badge', isReprint = false, reprintOf = null, signal = true } = {}) {
    this.jobNumber += 1;
    const job = {
      id: randomUUID(), job_number: this.jobNumber, status: 'QUEUED', job_type: jobType, copies, attempt_count: 0,
      is_reprint: isReprint, reprint_of: reprintOf, render_payload: sampleRenderPayload(values), history: ['QUEUED'],
      created_at: new Date().toISOString(), cancelled_at: null, error: null,
    };
    this.jobs.set(job.id, job);
    if (signal) this.signal(job.id);
    return job;
  }

  /** Reprints are always new jobs (same payload). */
  reprint(jobId) {
    const original = this.jobs.get(jobId);
    this.jobNumber += 1;
    const job = { ...structuredClone(original), id: randomUUID(), job_number: this.jobNumber, status: 'QUEUED', attempt_count: 0,
      is_reprint: true, reprint_of: jobId, history: ['QUEUED'], created_at: new Date().toISOString(), error: null };
    this.jobs.set(job.id, job);
    this.signal(job.id);
    return job;
  }

  cancelJob(jobId) {
    const job = this.jobs.get(jobId);
    if (!job || TERMINAL.includes(job.status) || job.status === 'PRINTING') return false;
    job.status = 'CANCELLED';
    job.cancelled_at = new Date().toISOString();
    job.history.push('CANCELLED');
    this.signal(job.id, 'cancel');
    return true;
  }

  job(jobId) { return this.jobs.get(jobId); }
  allJobs() { return [...this.jobs.values()].sort((a, b) => a.job_number - b.job_number); }

  signal(jobId, kind = 'job') {
    const job = this.jobs.get(jobId);
    for (const ws of this.clients) {
      if (!ws.joined) continue;
      ws.send(JSON.stringify({ topic: ws.topic, event: 'postgres_changes', ref: null, payload: {
        data: { type: 'INSERT', table: 'print_hub_job_signal', record: { print_job_id: jobId, job_number: job?.job_number, signal: kind } },
      } }));
    }
  }

  get realtimeClients() { return [...this.clients].filter(ws => ws.joined).length; }

  // ---------------------------------------------------------------------------
  // HTTP API
  // ---------------------------------------------------------------------------

  async handle(req, res) {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (this.offline) { req.socket.destroy(); return; }
    const url = new URL(req.url, this.url);
    if (url.pathname !== '/api/print-hub') return send(404, { error: 'Not found' });
    const action = url.searchParams.get('action');
    let body = {};
    if (req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { return send(400, { error: 'Invalid JSON' }); }
    }
    if (action === 'protocol') return send(200, { data: this.settings });
    if (action === 'pairing-request') {
      if (!/^ICPH-[A-Z0-9][A-Z0-9-]{2,31}$/.test(body.hubId || '')) return send(400, { error: 'bad hubId' });
      const pairing = { id: randomUUID(), code: `${randomBytes(2).toString('hex')}-${randomBytes(2).toString('hex')}`.toUpperCase(),
        pollSecret: randomBytes(16).toString('hex'), hubCode: body.hubId, status: 'pending', expiresAt: new Date(Date.now() + 600000).toISOString() };
      this.pairings.set(pairing.id, pairing);
      return send(201, { data: { hubId: body.hubId, pairingId: pairing.id, pairingCode: pairing.code, pollSecret: pairing.pollSecret,
        expiresAt: pairing.expiresAt, pollIntervalSeconds: 1 } });
    }
    if (action === 'pairing-poll') {
      const pairing = this.pairings.get(body.pairingId);
      if (!pairing || pairing.pollSecret !== body.pollSecret) return send(404, { error: 'Pairing request not found' });
      if (pairing.status !== 'approved') return send(200, { data: { status: pairing.status } });
      pairing.status = 'collected';
      const credentialId = randomUUID();
      const secret = randomBytes(32).toString('base64url');
      this.credentials.set(credentialId, { secret, revoked: false });
      this.hub.credentialId = credentialId;
      return send(200, { data: { status: 'paired', credential: `icph_${credentialId}_${secret}`, hub: { id: pairing.hubCode, name: pairing.name }, ...this.settings } });
    }

    const match = /^icph_([0-9a-f-]{36})_(.+)$/.exec(req.headers['x-print-hub-credential'] || '');
    const credential = match && this.credentials.get(match[1]);
    if (!credential || credential.revoked || credential.secret !== match[2] || this.hub?.credentialId !== match[1]) {
      return send(401, { error: 'This Print Hub credential is not valid. Pair the hub again.' });
    }

    if (action === 'heartbeat') {
      this.heartbeats.push({ at: Date.now(), ...body });
      const outstanding = this.allJobs().filter(j => OUTSTANDING.includes(j.status)).length;
      return send(200, { data: { hub: { id: this.hub.hubCode, name: this.hub.name }, station: this.station, outstanding,
        server_time: new Date().toISOString(), ...this.settings } });
    }
    if (action === 'realtime-token') {
      if (!this.realtimeEnabled) return send(503, { error: 'Realtime delivery is not configured.', code: 'REALTIME_UNAVAILABLE', data: this.settings });
      this.tokensIssued += 1;
      return send(200, { data: {
        transport: 'supabase-postgres-changes', url: `ws://127.0.0.1:${this.port}/realtime/v1/websocket`, apiKey: 'anon-test-key',
        accessToken: `token-${this.tokensIssued}`, expiresAt: new Date(Date.now() + 600000).toISOString(), refreshAfterSeconds: this.tokenRefreshAfterSeconds,
        subscription: { schema: 'public', table: 'print_hub_job_signal', event: 'INSERT', filter: `print_hub_id=eq.${this.hub.hubCode}` }, ...this.settings,
      } });
    }
    if (action === 'outstanding') {
      const limit = Math.min(500, Number(url.searchParams.get('limit')) || 100);
      const jobs = this.allJobs().filter(j => OUTSTANDING.includes(j.status)).slice(0, limit).map(j => ({
        id: j.id, jobNumber: j.job_number, status: j.status, jobType: j.job_type, copies: j.copies, attemptCount: j.attempt_count,
        isReprint: j.is_reprint, renderVersion: 1, createdAt: j.created_at }));
      const cancelled = this.allJobs().filter(j => j.status === 'CANCELLED').map(j => ({ id: j.id, jobNumber: j.job_number, cancelledAt: j.cancelled_at }));
      return send(200, { data: { jobs, cancelled, serverTime: new Date().toISOString() } });
    }
    if (action === 'claim' || action === 'job') {
      const job = this.jobs.get(body.jobId || url.searchParams.get('jobId'));
      if (!job) return send(404, { error: 'Print job not found' });
      this.claims.push(job.id);
      if (job.status === 'QUEUED') { job.status = 'DISPATCHED'; job.history.push('DISPATCHED'); }
      return send(200, { data: { id: job.id, jobNumber: job.job_number, status: job.status, jobType: job.job_type, copies: job.copies,
        attemptCount: job.attempt_count, renderVersion: 1, renderPayload: job.render_payload, isReprint: job.is_reprint } });
    }
    if (action === 'ack' || action === 'status') {
      const job = this.jobs.get(body.jobId);
      if (!job) return send(404, { error: 'Print job not found' });
      const status = action === 'ack' ? 'RECEIVED_BY_HUB' : String(body.status || '');
      if (!['RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING', 'PRINTED', 'FAILED'].includes(status)) return send(400, { error: 'bad status' });
      const attempt = body.attempt == null ? null : Number(body.attempt);
      const outcome = this.applyStatus(job, status, attempt, body.errorCode, body.errorMessage);
      this.reports.push({ jobId: job.id, status, attempt, outcome, errorCode: body.errorCode || null });
      return send(200, { data: { outcome, job: { id: job.id, status: job.status, attemptCount: job.attempt_count } } });
    }
    return send(404, { error: 'Unknown Print Hub action' });
  }

  applyStatus(job, status, attempt, errorCode, errorMessage) {
    if (job.status === 'CANCELLED') return 'stale';
    if (status === 'PRINTING' && ['PRINTING', 'RETRY_WAITING'].includes(job.status) && attempt != null && attempt <= job.attempt_count) {
      return job.status === 'PRINTING' && attempt === job.attempt_count ? 'duplicate' : 'stale';
    }
    if (['RETRY_WAITING', 'FAILED', 'PRINTED'].includes(status) && attempt != null && attempt < job.attempt_count) return 'stale';
    if (status === job.status) return 'duplicate';
    const sideways = (status === 'PRINTING' && job.status === 'RETRY_WAITING') || (status === 'RETRY_WAITING' && job.status === 'PRINTING');
    if (TERMINAL.includes(job.status) || (!sideways && RANK[status] <= RANK[job.status])) return 'stale';
    if (status === 'PRINTING') job.attempt_count = Math.max(job.attempt_count + 1, attempt || 0);
    else job.attempt_count = Math.max(job.attempt_count, attempt || 0);
    job.status = status;
    job.history.push(status);
    if (['FAILED', 'RETRY_WAITING'].includes(status)) job.error = { code: errorCode || null, message: errorMessage || null };
    return 'applied';
  }

  // ---------------------------------------------------------------------------
  // Realtime (Phoenix) fake
  // ---------------------------------------------------------------------------

  onSocket(ws) {
    this.clients.add(ws);
    ws.on('close', () => this.clients.delete(ws));
    ws.on('message', raw => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.topic === 'phoenix' && msg.event === 'heartbeat') {
        ws.send(JSON.stringify({ topic: 'phoenix', event: 'phx_reply', ref: msg.ref, payload: { status: 'ok', response: {} } }));
        return;
      }
      if (msg.event === 'phx_join') {
        ws.topic = msg.topic;
        ws.joined = true;
        ws.accessToken = msg.payload?.access_token;
        ws.send(JSON.stringify({ topic: msg.topic, event: 'phx_reply', ref: msg.ref, payload: { status: 'ok', response: { postgres_changes: [{ id: 1 }] } } }));
        return;
      }
      if (msg.event === 'access_token') ws.accessToken = msg.payload?.access_token;
    });
  }
}
