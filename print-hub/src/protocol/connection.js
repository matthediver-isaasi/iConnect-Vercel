// Connection layer: pairing, heartbeat, realtime wake-ups, reconciliation and
// status reporting. Outbound connections only (HTTPS + websocket); the hub
// never needs inbound internet access.
//
// Delivery model (iConnect PROTOCOL.md v1): realtime is only a wake-up
// signal. On every signal, every (re)connect, network recovery and every
// reconcileIntervalSeconds, the hub asks iConnect for its outstanding jobs and
// claims any it has not accepted before. A missed realtime message therefore
// never loses a job, and a re-delivered job is recognised from the local
// ledger and never printed twice.
import { Backoff, sleep } from './backoff.js';
import { HubApiError } from './hubApi.js';
import { validateRenderPayload } from '../render.js';

const SERVER_RANK = { CREATED: 0, QUEUED: 1, DISPATCHED: 2, RECEIVED_BY_HUB: 3, PRINTING: 4, RETRY_WAITING: 4, PRINTED: 9, FAILED: 9, CANCELLED: 9 };
const LOCAL_RANK = { QUEUED: 3, PRINTING: 4, RETRY_WAITING: 4, PRINTED: 9, FAILED: 9 };

export class ConnectionManager {
  /**
   * @param {{ api: import('./hubApi.js').HubApiClient, credentials: import('../credentialStore.js').CredentialStore,
   *   identity: { hubId: string }, store: import('../queue/store.js').QueueStore, processor: import('../queue/processor.js').PrintProcessor,
   *   log: object, options: object, softwareVersion: string, createTransport: () => object,
   *   getHeartbeatDetails: () => Promise<object>, random?: () => number }} deps
   */
  constructor(deps) {
    Object.assign(this, deps);
    this.options = { requestTimeoutMs: 15000, backoffBaseMs: 1000, backoffMaxMs: 60000, realtimeRetryMs: 300000, ...deps.options };
    this.state = 'starting';
    this.realtime = 'disconnected';
    this.httpOnline = null;
    this.lastContactAt = null;
    this.lastError = null;
    this.pairing = null;
    this.station = null;
    this.hubName = deps.credentials.load()?.hubName || null;
    this.settings = { heartbeatIntervalSeconds: 15, reconcileIntervalSeconds: 60 };
    this.running = false;
    this.session = null;
    this.reconcileRun = null;
    this.reconcileAgain = false;
    this.flushRun = null;
    this.lastReconcileAt = 0;
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  start() {
    this.running = true;
    this.stopController = new AbortController();
    this.loop = this.run().catch(error => this.log.error('connection.fatal', { message: error?.message || String(error) }));
  }

  async stop() {
    this.running = false;
    this.stopController?.abort();
    this.endSession('shutdown');
    await this.loop;
    // Best effort: push any final status reports before exit.
    if (this.credentials.credential) await Promise.race([this.flushOutbox(), sleep(3000)]).catch(() => {});
  }

  async run() {
    while (this.running) {
      if (!this.credentials.credential) await this.pairingFlow();
      else await this.connectedSession();
    }
  }

  markContact(ok, error) {
    const wasOffline = this.httpOnline === false;
    this.httpOnline = ok;
    if (ok) {
      this.lastContactAt = new Date().toISOString();
      this.lastError = null;
      if (wasOffline && this.session?.active) {
        this.log.info('connection.restored', {});
        this.reconcile('network_restored');
      }
    } else if (error) {
      this.lastError = error.message;
      if (!wasOffline) this.log.warn('connection.lost', { message: error.message, status: error.status || null });
    }
  }

  /** Connection state reported in heartbeats and shown on the diagnostics page. */
  get connectionState() {
    if (!this.credentials.credential) return this.pairing ? 'pairing' : 'unpaired';
    if (this.httpOnline === false) return 'offline';
    if (this.realtime === 'connected') return 'realtime';
    return this.httpOnline ? 'polling' : 'connecting';
  }

  // ---------------------------------------------------------------------------
  // Pairing
  // ---------------------------------------------------------------------------

  async pairingFlow() {
    this.state = 'pairing';
    const backoff = new Backoff({ baseMs: this.options.backoffBaseMs, maxMs: this.options.backoffMaxMs, random: this.random });
    while (this.running && !this.credentials.credential) {
      let request;
      try {
        request = await this.api.requestPairing({ hubId: this.identity.hubId, softwareVersion: this.softwareVersion });
        this.markContact(true);
        backoff.reset();
      } catch (error) {
        this.markContact(false, error);
        this.log.warn('pairing.request_failed', { message: error.message, status: error.status || null });
        await sleep(backoff.next(), this.stopController.signal);
        continue;
      }
      this.pairing = { code: request.pairingCode, expiresAt: request.expiresAt };
      // The pairing code is short-lived and meant to be shown; the poll secret is never logged.
      this.log.info('pairing.code_issued', { hubId: this.identity.hubId, pairingCode: request.pairingCode, expiresAt: request.expiresAt });
      const pollMs = Math.max(1, Number(request.pollIntervalSeconds) || 5) * 1000;
      const expires = Date.parse(request.expiresAt) || Date.now() + 600000;
      while (this.running && Date.now() < expires) {
        await sleep(pollMs, this.stopController.signal);
        if (!this.running) break;
        let poll;
        try {
          poll = await this.api.pollPairing({ pairingId: request.pairingId, pollSecret: request.pollSecret });
          this.markContact(true);
        } catch (error) {
          this.markContact(false, error);
          if (error.status === 404) break;
          continue;
        }
        if (poll.status === 'paired') {
          const saved = this.credentials.save({ credential: poll.credential, hubName: poll.hub?.name || null });
          this.hubName = saved.hubName;
          this.applySettings(poll);
          this.pairing = null;
          this.log.info('pairing.completed', { hubId: this.identity.hubId, hubName: saved.hubName, credentialId: saved.credentialId });
          return;
        }
        if (poll.status === 'expired' || poll.status === 'cancelled') {
          this.log.info('pairing.code_ended', { status: poll.status });
          break;
        }
      }
      if (this.running && !this.credentials.credential) this.log.info('pairing.code_expired', {});
      this.pairing = null;
    }
  }

  applySettings(data) {
    if (Number(data?.heartbeatIntervalSeconds) >= 1) this.settings.heartbeatIntervalSeconds = Number(data.heartbeatIntervalSeconds);
    if (Number(data?.reconcileIntervalSeconds) >= 1) this.settings.reconcileIntervalSeconds = Number(data.reconcileIntervalSeconds);
  }

  // ---------------------------------------------------------------------------
  // Paired session
  // ---------------------------------------------------------------------------

  async connectedSession() {
    this.state = 'connecting';
    const session = { active: true, timers: new Set(), credentialId: this.credentials.credentialId };
    session.done = new Promise(resolve => { session.finish = resolve; });
    this.session = session;
    this.log.info('connection.starting', { hubId: this.identity.hubId, credentialId: session.credentialId });

    const every = (fn, secondsFn) => {
      const schedule = () => {
        if (!session.active) return;
        const handle = setTimeout(async () => { session.timers.delete(handle); await fn(); schedule(); }, secondsFn() * 1000);
        handle.unref?.();
        session.timers.add(handle);
      };
      schedule();
    };
    every(() => this.heartbeat(), () => this.settings.heartbeatIntervalSeconds);
    every(() => this.reconcile('periodic'), () => this.settings.reconcileIntervalSeconds);
    every(() => this.flushOutbox(), () => 5);

    this.state = 'connected';
    await this.heartbeat();
    this.startRealtime(session);
    await this.reconcile('startup');
    await session.done;
    for (const handle of session.timers) clearTimeout(handle);
    session.timers.clear();
    this.transport?.close('session ended');
    this.transport = null;
    this.realtime = 'disconnected';
  }

  endSession(reason) {
    const session = this.session;
    if (!session?.active) return;
    session.active = false;
    session.finish(reason);
  }

  later(session, fn, ms) {
    if (!session.active) return;
    const handle = setTimeout(() => { session.timers.delete(handle); if (session.active) fn(); }, ms);
    handle.unref?.();
    session.timers.add(handle);
  }

  handleError(error, where) {
    if (error instanceof HubApiError && error.unauthorized) {
      this.handleRevoked(error);
      return true;
    }
    if (error instanceof HubApiError && error.transient) this.markContact(false, error);
    else this.log.error(`${where}.failed`, { message: error?.message || String(error), status: error?.status || null, code: error?.code || null });
    return false;
  }

  handleRevoked(error) {
    const credentialId = this.credentials.credentialId;
    if (!credentialId) return;
    this.log.warn('auth.credential_rejected', { credentialId, message: error.message });
    // Jobs delivered under the revoked pairing must never print or report.
    const abandoned = this.store.abandonCredential(credentialId);
    if (abandoned.jobs) this.log.warn('queue.jobs_abandoned', { credentialId, jobs: abandoned.jobs });
    this.credentials.clear();
    this.hubName = null;
    this.station = null;
    this.endSession('revoked');
  }

  // ---------------------------------------------------------------------------
  // Heartbeat
  // ---------------------------------------------------------------------------

  async heartbeat() {
    const session = this.session;
    if (!session?.active) return;
    try {
      const details = await this.getHeartbeatDetails();
      const data = await this.api.heartbeat({ ...details, softwareVersion: this.softwareVersion, connection_state: this.connectionState });
      if (!session.active) return;
      this.markContact(true);
      this.applySettings(data);
      this.station = data?.station ? { id: data.station.id, name: data.station.name, enabled: data.station.enabled !== false } : null;
      if (data?.hub?.name) this.hubName = data.hub.name;
      this.log.debug('heartbeat.sent', { outstanding: data?.outstanding ?? null, station: this.station?.name || null });
      if (Number(data?.outstanding) > 0 && Date.now() - this.lastReconcileAt > 5000) this.reconcile('heartbeat');
    } catch (error) {
      this.handleError(error, 'heartbeat');
    }
  }

  // ---------------------------------------------------------------------------
  // Realtime (wake-up only)
  // ---------------------------------------------------------------------------

  async startRealtime(session) {
    if (!session.active) return;
    session.realtimeBackoff ||= new Backoff({ baseMs: this.options.backoffBaseMs, maxMs: this.options.backoffMaxMs, random: this.random });
    this.realtime = 'connecting';
    let token;
    try {
      token = await this.api.realtimeToken();
      this.markContact(true);
    } catch (error) {
      if (!session.active) return;
      if (error.status === 503 || error.code === 'REALTIME_UNAVAILABLE') {
        this.realtime = 'unavailable';
        this.log.info('connection.realtime_unavailable', { retryInMs: this.options.realtimeRetryMs });
        this.later(session, () => this.startRealtime(session), this.options.realtimeRetryMs);
      } else if (!this.handleError(error, 'realtime_token')) {
        this.realtime = 'disconnected';
        this.later(session, () => this.startRealtime(session), session.realtimeBackoff.next());
      }
      return;
    }
    if (!session.active) return;
    this.log.info('auth.realtime_token_issued', { expiresAt: token.expiresAt });
    const transport = this.createTransport();
    this.transport?.close('replaced');
    this.transport = transport;
    transport.on('ready', () => {
      if (!session.active || this.transport !== transport) return;
      this.realtime = 'connected';
      session.realtimeBackoff.reset();
      this.log.info('connection.realtime_connected', {});
      this.reconcile('realtime_connected');
    });
    transport.on('signal', signal => {
      if (!session.active || this.transport !== transport) return;
      this.log.debug('job.signal', { jobId: signal.jobId, jobNumber: signal.jobNumber, kind: signal.kind });
      this.reconcile(`signal:${signal.kind}`);
    });
    transport.on('closed', ({ reason, intentional }) => {
      if (this.transport !== transport) return;
      this.realtime = 'disconnected';
      if (intentional || !session.active) return;
      const delay = session.realtimeBackoff.next();
      this.log.warn('connection.realtime_disconnected', { reason, reconnectInMs: delay });
      this.later(session, () => this.startRealtime(session), delay);
    });
    const refreshMs = Math.max(1, Number(token.refreshAfterSeconds) || 420) * 1000;
    const refresh = async () => {
      if (!session.active || this.transport !== transport || this.realtime !== 'connected' && this.realtime !== 'connecting') return;
      try {
        const next = await this.api.realtimeToken();
        transport.updateToken(next.accessToken);
        this.log.info('auth.realtime_token_refreshed', { expiresAt: next.expiresAt });
        this.later(session, refresh, Math.max(1, Number(next.refreshAfterSeconds) || 420) * 1000);
      } catch (error) {
        if (!this.handleError(error, 'realtime_token')) this.later(session, refresh, 30000);
      }
    };
    this.later(session, refresh, refreshMs);
    try {
      transport.connect(token);
    } catch (error) {
      this.realtime = 'unavailable';
      this.log.warn('connection.realtime_unavailable', { message: error.message });
    }
  }

  // ---------------------------------------------------------------------------
  // Reconciliation and job intake
  // ---------------------------------------------------------------------------

  reconcile(reason) {
    if (!this.session?.active) return Promise.resolve();
    if (this.reconcileRun) {
      this.reconcileAgain = true;
      return this.reconcileRun;
    }
    this.reconcileRun = (async () => {
      do {
        this.reconcileAgain = false;
        await this.reconcileOnce(reason);
      } while (this.reconcileAgain && this.session?.active);
    })().finally(() => { this.reconcileRun = null; });
    return this.reconcileRun;
  }

  async reconcileOnce(reason) {
    const session = this.session;
    if (!session?.active) return;
    let data;
    try {
      data = await this.api.outstanding(200);
      this.markContact(true);
    } catch (error) {
      this.handleError(error, 'reconcile');
      return;
    }
    this.lastReconcileAt = Date.now();
    this.log.debug('reconcile.completed', { reason, outstanding: data?.jobs?.length || 0, cancelled: data?.cancelled?.length || 0 });
    for (const cancelled of data?.cancelled || []) {
      if (await this.processor.cancel(cancelled.id)) this.log.info('job.cancelled', { jobId: cancelled.id, jobNumber: cancelled.jobNumber });
    }
    for (const summary of data?.jobs || []) {
      if (!session.active) return;
      if (this.store.hasAccepted(summary.id)) {
        this.resync(summary);
        continue;
      }
      await this.receiveJob(summary.id, reason);
    }
    await this.flushOutbox();
  }

  /** iConnect still shows a job we already have: re-send our latest state if it is behind. */
  resync(summary) {
    if (this.store.hasPendingReports(summary.id)) return;
    const local = this.store.getJob(summary.id);
    if (!local || !(local.status in LOCAL_RANK)) return;
    const serverRank = SERVER_RANK[summary.status] ?? 0;
    if (LOCAL_RANK[local.status] <= serverRank && LOCAL_RANK[local.status] !== 9) return;
    const reportStatus = local.status === 'QUEUED' ? 'RECEIVED_BY_HUB' : local.status;
    this.store.enqueueReport({
      jobId: local.job_id, status: reportStatus, attempt: reportStatus === 'RECEIVED_BY_HUB' ? null : local.attempt,
      errorCode: ['FAILED', 'RETRY_WAITING'].includes(local.status) ? local.last_error_code : null,
      errorMessage: ['FAILED', 'RETRY_WAITING'].includes(local.status) ? local.last_error_message : null,
      credentialId: local.credential_id,
    });
    this.log.info('job.resync', { jobId: local.job_id, jobNumber: local.job_number, local: local.status, server: summary.status });
  }

  /** Claim one job from iConnect and accept it exactly once. `via` is logged. */
  async receiveJob(jobId, via) {
    let job;
    try {
      job = await this.api.claim(jobId);
      this.markContact(true);
    } catch (error) {
      this.handleError(error, 'claim');
      return { outcome: 'error' };
    }
    this.store.setMeta('last_received_job_id', job.id);
    this.log.info('job.received', { jobId: job.id, jobNumber: job.jobNumber, jobType: job.jobType, via, isReprint: !!job.isReprint });
    const idempotencyKey = job.idempotencyKey || `job:${job.id}`;
    const known = this.store.findAccepted({ jobId: job.id, idempotencyKey });
    if (known) return this.handleDuplicate(job, known, via);

    let payload = null;
    let invalid = null;
    try {
      payload = validateRenderPayload(job.renderPayload);
    } catch (error) {
      invalid = { code: 'INVALID_RENDER_PAYLOAD', message: String(error.message).slice(0, 300) };
      this.log.error('job.payload_invalid', { jobId: job.id, jobNumber: job.jobNumber, message: invalid.message });
    }
    const result = this.store.acceptJob({
      jobId: job.id, idempotencyKey, jobNumber: job.jobNumber ?? null, jobType: job.jobType, copies: job.copies,
      isReprint: !!job.isReprint, displayName: payload?.values?.full_name || (job.jobType === 'test_badge' ? 'Test print' : null),
      templateLabel: payload?.template?.name ? `${payload.template.name}${payload.template.version ? ` v${payload.template.version}` : ''}` : null,
      renderPayload: job.renderPayload, serverAttempt: job.attemptCount || 0, credentialId: this.credentials.credentialId, invalid,
    });
    if (result.outcome !== 'accepted') return this.handleDuplicate(job, result.existing, via);
    this.log.info('job.accepted', { jobId: job.id, jobNumber: job.jobNumber, queueDepth: this.store.queueDepth() });
    if (invalid) this.log.error('print.failed', { jobId: job.id, jobNumber: job.jobNumber, code: invalid.code, message: invalid.message });
    this.processor.wake();
    this.flushOutbox();
    return { outcome: 'accepted' };
  }

  handleDuplicate(job, known, via) {
    if (known.job_id === job.id) {
      this.log.info('job.duplicate', { jobId: job.id, jobNumber: job.jobNumber, via });
      this.resync({ id: job.id, status: job.status });
      this.flushOutbox();
      return { outcome: 'duplicate' };
    }
    // Same idempotency key under a different job id: acknowledge but never print it.
    this.log.warn('job.duplicate', { jobId: job.id, jobNumber: job.jobNumber, via, duplicateOf: known.job_id });
    this.store.enqueueReport({ jobId: job.id, status: 'RECEIVED_BY_HUB', credentialId: this.credentials.credentialId });
    this.store.enqueueReport({ jobId: job.id, status: 'FAILED', attempt: job.attemptCount || 0, errorCode: 'DUPLICATE_IDEMPOTENCY_KEY',
      errorMessage: 'This badge was already received by the Print Hub under another job', credentialId: this.credentials.credentialId });
    this.flushOutbox();
    return { outcome: 'duplicate' };
  }

  // ---------------------------------------------------------------------------
  // Outbox (status reports)
  // ---------------------------------------------------------------------------

  flushOutbox() {
    if (this.flushRun) {
      this.flushAgain = true;
      return this.flushRun;
    }
    this.flushRun = (async () => {
      do {
        this.flushAgain = false;
        await this.flushOnce();
      } while (this.flushAgain);
    })().finally(() => { this.flushRun = null; });
    return this.flushRun;
  }

  async flushOnce() {
    for (;;) {
      if (!this.credentials.credential) return;
      const reports = this.store.pendingReports(50);
      if (!reports.length) return;
      for (const report of reports) {
        if (report.credential_id && report.credential_id !== this.credentials.credentialId) {
          this.store.reportDelivered(report.id); // from an earlier pairing: never send
          continue;
        }
        try {
          const result = report.status === 'RECEIVED_BY_HUB'
            ? await this.api.ack(report.job_id)
            : await this.api.reportStatus({ jobId: report.job_id, status: report.status, attempt: report.attempt,
              errorCode: report.error_code, errorMessage: report.error_message });
          this.markContact(true);
          this.store.reportDelivered(report.id);
          const level = result?.outcome === 'stale' ? 'warn' : 'info';
          this.log[level]('job.status_reported', { jobId: report.job_id, status: report.status, attempt: report.attempt, outcome: result?.outcome || null });
        } catch (error) {
          if (error instanceof HubApiError && error.unauthorized) { this.handleRevoked(error); return; }
          if (!(error instanceof HubApiError) || error.transient) {
            this.store.reportFailed(report.id, error.message);
            this.markContact(false, error);
            return; // keep order; retry on the next flush
          }
          // Rejected by iConnect (e.g. job removed): log and move on so the outbox never blocks.
          this.store.reportDelivered(report.id);
          this.log.error('job.status_rejected', { jobId: report.job_id, status: report.status, httpStatus: error.status, message: error.message });
        }
      }
    }
  }

  snapshot() {
    return {
      state: this.state, connection: this.connectionState, realtime: this.realtime, online: this.httpOnline,
      lastContactAt: this.lastContactAt, lastError: this.lastError, paired: !!this.credentials.credential,
      hubName: this.hubName, station: this.station, pairing: this.pairing, settings: this.settings,
    };
  }
}
