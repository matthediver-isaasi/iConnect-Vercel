// Print Hub service composition: identity, queue, printer adapter, processor,
// connection layer, status file and the optional local diagnostics page.
// Nothing here depends on the diagnostics page being open.
import { mkdirSync, statfsSync } from 'node:fs';
import { hubPaths } from './config.js';
import { CredentialStore } from './credentialStore.js';
import { loadOrCreateIdentity } from './identity.js';
import { createLogger } from './logger.js';
import { canPrintIn } from './printers/PrinterAdapter.js';
import { createPrinterAdapter } from './printers/registry.js';
import { ConnectionManager } from './protocol/connection.js';
import { HubApiClient } from './protocol/hubApi.js';
import { RealtimeTransport } from './protocol/realtimeTransport.js';
import { PrintProcessor } from './queue/processor.js';
import { QueueStore } from './queue/store.js';
import { localTestPayload, renderForPrinter, valuesDigest } from './render.js';
import { writeSecureJson } from './secureFile.js';
import { updateReadiness } from './updates/readiness.js';
import { PROTOCOL_VERSION, SOFTWARE_VERSION } from './version.js';
import { DiagnosticsServer } from './diagnostics/server.js';

export function storageFreeBytes(dir) {
  try {
    const stats = statfsSync(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

/** Create the state directories, identity and database (installer `init`). */
export function initialiseState(config, { log } = {}) {
  const paths = hubPaths(config);
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  mkdirSync(paths.virtualPrintsDir, { recursive: true, mode: 0o750 });
  const identity = loadOrCreateIdentity(paths.identityFile, { log });
  const store = new QueueStore(paths.database);
  const depth = store.queueDepth();
  store.close();
  return { identity, paths, queueDepth: depth };
}

export class PrintHub {
  /**
   * @param {object} config loaded config
   * @param {{ log?: object, fetchImpl?: typeof fetch, WebSocketImpl?: any, now?: () => number }} [deps]
   */
  constructor(config, deps = {}) {
    this.config = config;
    this.paths = hubPaths(config);
    this.startedAt = Date.now();
    this.log = deps.log || createLogger({ file: this.paths.logFile, ...config.log });
    this.deps = deps;
    this.printer = { state: 'UNKNOWN', message: null, since: null };
  }

  async start() {
    const { config, paths, log } = this;
    log.info('hub.starting', { version: SOFTWARE_VERSION, protocol: PROTOCOL_VERSION, node: process.version, serverUrl: config.serverUrl,
      adapter: config.printer.adapter, profile: config.appliance.profile });
    if (config.network?.setupHotspot?.enabled) log.warn('network.hotspot_not_implemented', { message: 'Wi-Fi setup hotspot is reserved for a later phase and is ignored' });
    if (config.updates?.automatic) log.warn('updates.automatic_not_implemented', { message: 'Managed updates are not implemented in Phase 1' });

    mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
    this.identity = loadOrCreateIdentity(paths.identityFile, { log });
    this.log = log.child({ hubId: this.identity.hubId });
    this.store = new QueueStore(paths.database);
    this.credentials = new CredentialStore(paths.credentialFile);

    this.adapter = createPrinterAdapter(config.printer.adapter, {
      log: this.log, options: config.printer.options || {}, stateDir: paths.adapterStateDir, outputDir: paths.virtualPrintsDir,
    });
    await this.adapter.initialise();
    await this.pollPrinter();

    this.processor = new PrintProcessor({
      store: this.store, adapter: this.adapter, log: this.log, options: config.queue,
      onChange: () => this.writeStatusFile(),
    });
    await this.processor.recoverInterrupted();

    this.api = new HubApiClient({
      serverUrl: config.serverUrl, timeoutMs: config.connection.requestTimeoutMs, fetchImpl: this.deps.fetchImpl,
      getCredential: () => this.credentials.credential, userAgent: `iconnect-print-hub/${SOFTWARE_VERSION}`,
    });
    this.connection = new ConnectionManager({
      api: this.api, credentials: this.credentials, identity: this.identity, store: this.store, processor: this.processor,
      log: this.log, options: config.connection, softwareVersion: SOFTWARE_VERSION,
      createTransport: () => new RealtimeTransport({ WebSocketImpl: this.deps.WebSocketImpl }),
      getHeartbeatDetails: () => this.heartbeatDetails(),
    });
    // The processor reports through the connection's outbox as soon as state changes.
    this.processor.onChange = () => { this.writeStatusFile(); this.connection.flushOutbox(); };

    this.processor.start();
    this.connection.start();
    this.timers = [
      setInterval(() => this.pollPrinter(), config.queue.printerPollMs),
      setInterval(() => this.writeStatusFile(), 5000),
      setInterval(() => this.purge(), 6 * 60 * 60 * 1000),
    ];
    for (const timer of this.timers) timer.unref?.();
    // The one referenced handle: the service must stay alive until stop(), even
    // with diagnostics disabled and no network (every other timer is unref'd so
    // tests and shutdown never hang on them).
    this.keepAlive = setInterval(() => {}, 60 * 60 * 1000);
    this.purge();

    if (config.diagnostics.enabled) {
      this.diagnostics = new DiagnosticsServer({ hub: this, config: config.diagnostics, log: this.log });
      try {
        await this.diagnostics.listen();
      } catch (error) {
        // The service never depends on the page.
        this.log.warn('diagnostics.unavailable', { message: error.message });
        this.diagnostics = null;
      }
    }
    this.writeStatusFile();
    log.info('hub.started', { hubId: this.identity.hubId, paired: !!this.credentials.credential, queueDepth: this.store.queueDepth() });
    return this;
  }

  async stop(reason = 'shutdown') {
    if (this.stopping) return this.stopping;
    this.stopping = (async () => {
      this.log.info('hub.stopping', { reason });
      for (const timer of this.timers || []) clearInterval(timer);
      clearInterval(this.keepAlive);
      await this.diagnostics?.close();
      await this.processor?.stop();
      await this.connection?.stop();
      await this.adapter?.shutdown();
      this.writeStatusFile({ running: false });
      this.store?.close();
      this.log.info('hub.stopped', { reason });
      this.log.close?.();
    })();
    return this.stopping;
  }

  async pollPrinter() {
    let status;
    try { status = await this.adapter.getStatus(); } catch (error) { status = { state: 'ERROR', message: error.message }; }
    if (status.state !== this.printer.state) {
      const previous = this.printer.state;
      this.printer = { state: status.state, message: status.message || null, since: new Date().toISOString() };
      this.log.info('printer.status_changed', { from: previous, to: status.state, message: status.message || null });
      if (canPrintIn(status.state)) this.processor?.wake();
    } else {
      this.printer.message = status.message || null;
    }
    return this.printer;
  }

  async heartbeatDetails() {
    const lastFailure = this.store.getMetaJson('last_failure');
    return {
      printerName: this.adapter.displayName,
      printerType: this.adapter.type,
      printerStatus: /^[A-Z_]{1,32}$/.test(this.printer.state) ? this.printer.state : 'ERROR',
      printer_adapter: this.adapter.type,
      uptime_seconds: Math.round((Date.now() - this.startedAt) / 1000),
      local_queue_depth: this.store.queueDepth(),
      last_received_job_id: this.store.getMeta('last_received_job_id'),
      last_successful_job_id: this.store.getMeta('last_successful_job_id'),
      last_failure: lastFailure ? { job_id: lastFailure.jobId, code: lastFailure.code, at: lastFailure.at } : null,
      storage_free_bytes: storageFreeBytes(this.config.dataDir),
    };
  }

  /** Local fictional test badge through the configured adapter (not reported to iConnect). */
  async localTestPrint() {
    const payload = localTestPayload();
    const capabilities = await this.adapter.getCapabilities();
    const renders = await renderForPrinter(payload, capabilities);
    const result = await this.adapter.testPrint({
      jobId: `local-test-${Date.now()}`, jobNumber: null, jobType: 'local_test', copies: 1, attempt: 1, renders,
      source: { templateId: null, templateVersion: null, templateName: payload.template.name, valuesSha256: valuesDigest(payload) },
    });
    this.log.info('print.local_test', { ok: result.ok, code: result.code || null, outputs: result.outputs?.files || null });
    return result;
  }

  /** Re-fetch a job from iConnect to prove duplicate delivery is ignored (dev/acceptance only). */
  async redeliver(jobId) {
    return this.connection.receiveJob(jobId, 'redeliver');
  }

  status() {
    const last = this.store.recentJobs(1)[0] || null;
    const connection = this.connection?.snapshot() || {};
    const queueDepth = this.store.queueDepth();
    return {
      hubId: this.identity.hubId,
      version: SOFTWARE_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      running: true,
      startedAt: new Date(this.startedAt).toISOString(),
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      serverUrl: this.config.serverUrl,
      profile: this.config.appliance.profile,
      paired: connection.paired,
      hubName: connection.hubName || null,
      pairing: connection.pairing || null,
      connection: { state: connection.connection, realtime: connection.realtime, lastContactAt: connection.lastContactAt, lastError: connection.lastError },
      station: connection.station || null,
      printer: { name: this.adapter.displayName, type: this.adapter.type, ...this.printer },
      queue: { depth: queueDepth, counts: this.store.countsByStatus(), outbox: this.store.outboxDepth(), waitingFor: this.processor?.waitingFor || null,
        printing: this.processor?.current?.jobId || null },
      lastJob: last ? { jobId: last.job_id, jobNumber: last.job_number, name: last.display_name, status: last.status, at: last.updated_at,
        errorCode: last.last_error_code } : null,
      storageFreeBytes: storageFreeBytes(this.config.dataDir),
      updateReadiness: updateReadiness({ queueDepth, lastActivityAt: last?.updated_at, config: this.config.updates }),
    };
  }

  writeStatusFile(extra = {}) {
    try {
      if (!this.store || !this.identity) return;
      writeSecureJson(this.paths.statusFile, { ...this.status(), ...extra, writtenAt: new Date().toISOString() });
    } catch (error) {
      this.log.debug('status.write_failed', { message: error.message });
    }
  }

  purge() {
    try {
      const cleared = this.store.purgeFinishedPayloads(this.config.queue.payloadRetentionDays);
      if (cleared) this.log.info('queue.payloads_purged', { jobs: cleared, retentionDays: this.config.queue.payloadRetentionDays });
    } catch (error) {
      this.log.warn('queue.purge_failed', { message: error.message });
    }
  }
}
