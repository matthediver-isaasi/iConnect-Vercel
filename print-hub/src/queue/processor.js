// Sequential print processor.
//
// One job at a time, in queue order (iConnect job number, then arrival).
// The head job blocks later jobs, so badges come out in the order attendees
// were checked in. A job is marked PRINTED only after the adapter confirms
// success. Printer-unavailable states do not consume attempts: the job simply
// waits until the printer is printable again. Adapter-reported temporary
// failures retry with exponential backoff up to queue.maxAttempts; permanent
// failures (and exhausted retries) are reported FAILED with code + message.
import { canPrintIn } from '../printers/PrinterAdapter.js';
import { classifyRenderError, renderForPrinter, valuesDigest } from '../render.js';

export function retryDelayMs(localAttempt, { retryBaseMs, retryMaxMs }) {
  return Math.min(retryMaxMs, retryBaseMs * 2 ** Math.max(0, localAttempt - 1));
}

const TIMED_OUT = Symbol('timed out');

function settleWithin(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise(resolve => { timer = setTimeout(() => resolve(TIMED_OUT), ms); }),
  ]).finally(() => clearTimeout(timer));
}

export class PrintProcessor {
  /**
   * @param {{ store: import('./store.js').QueueStore, adapter: object, log: object,
   *           options: { maxAttempts: number, retryBaseMs: number, retryMaxMs: number, printTimeoutMs: number, idlePollMs: number },
   *           onChange?: (event: object) => void, now?: () => number }} deps
   */
  constructor({ store, adapter, log, options, onChange = () => {}, now = () => Date.now() }) {
    this.store = store;
    this.adapter = adapter;
    this.log = log;
    this.options = options;
    this.onChange = onChange;
    this.now = now;
    this.running = false;
    this.wakeResolver = null;
    this.current = null;
    this.loop = null;
    this.waitingFor = null;
  }

  wake() {
    const resolve = this.wakeResolver;
    this.wakeResolver = null;
    resolve?.();
  }

  sleep(ms) {
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.wakeResolver = null; resolve(); }, Math.max(10, ms));
      timer.unref?.();
      this.wakeResolver = () => { clearTimeout(timer); resolve(); };
    });
  }

  /** Resolve jobs left PRINTING by an unexpected stop, before printing anything new. */
  async recoverInterrupted() {
    for (const job of this.store.jobsWithStatus('PRINTING')) {
      let outcome = 'unknown';
      try { outcome = await this.adapter.getJobOutcome(job.job_id); } catch { /* treat as unknown */ }
      if (outcome === 'printed') {
        this.store.markPrinted(job.job_id, job.attempt, job.outputs ? JSON.parse(job.outputs) : null);
        this.log.info('print.recovered_completed', { jobId: job.job_id, jobNumber: job.job_number });
      } else if (outcome === 'not_printed') {
        this.store.markRetry(job.job_id, job.attempt, this.now(), 'PRINT_INTERRUPTED', 'Hub restarted before the print completed; printing again');
        this.log.warn('print.recovered_requeued', { jobId: job.job_id, jobNumber: job.job_number });
      } else {
        // The badge may or may not exist: never risk a duplicate automatically.
        this.store.markFailed(job.job_id, job.attempt, 'PRINT_INTERRUPTED',
          'The hub restarted during printing and the printer cannot confirm the badge. Check the printer, then retry or reprint from iConnect.');
        this.log.error('print.failed', { jobId: job.job_id, jobNumber: job.job_number, code: 'PRINT_INTERRUPTED' });
      }
      this.onChange({ type: 'recovered', jobId: job.job_id });
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.shutdownController = new AbortController();
    this.loop = (async () => {
      while (this.running) {
        let delay = this.options.idlePollMs;
        try {
          delay = await this.tick();
        } catch (error) {
          this.log.error('processor.error', { message: error?.message || String(error) });
          delay = this.options.idlePollMs;
        }
        if (this.running && delay > 0) await this.sleep(delay);
      }
    })();
  }

  async stop() {
    this.running = false;
    this.shutdownController?.abort(new Error('HUB_SHUTDOWN'));
    this.wake();
    await this.loop;
  }

  /** Processes at most one job. Returns how long to wait before the next tick (0 = immediately). */
  async tick() {
    const head = this.store.headJob();
    if (!head) { this.waitingFor = null; return this.options.idlePollMs; }
    if (head.next_attempt_at && head.next_attempt_at > this.now()) {
      this.waitingFor = { reason: 'retry_backoff', jobId: head.job_id, until: head.next_attempt_at };
      return Math.min(head.next_attempt_at - this.now(), this.options.idlePollMs * 5);
    }
    let status;
    try { status = await this.adapter.getStatus(); } catch (error) { status = { state: 'ERROR', message: error?.message }; }
    if (!canPrintIn(status.state)) {
      this.waitingFor = { reason: 'printer', state: status.state, jobId: head.job_id };
      return this.options.idlePollMs;
    }
    this.waitingFor = null;
    await this.printJob(head);
    return 0;
  }

  async printJob(job) {
    const attempt = (job.attempt || 0) + 1;
    const localAttempt = (job.local_attempts || 0) + 1;
    const context = { jobId: job.job_id, jobNumber: job.job_number, attempt };
    this.store.markPrinting(job.job_id, attempt);
    this.current = { jobId: job.job_id, startedAt: this.now() };
    this.onChange({ type: 'printing', jobId: job.job_id });
    this.log.info('print.started', { ...context, jobType: job.job_type, copies: job.copies });

    let result;
    try {
      const payload = JSON.parse(job.render_payload || 'null');
      if (!payload) throw Object.assign(new Error('The job payload is no longer stored on this hub'), { code: 'PAYLOAD_MISSING' });
      const capabilities = await this.adapter.getCapabilities();
      this.log.info('render.started', { ...context, formats: capabilities.renderFormats, target: capabilities.renderTarget });
      let renders;
      try {
        renders = await renderForPrinter(payload, capabilities);
      } catch (error) {
        const classified = classifyRenderError(error);
        this.log.error('render.failed', { ...context, code: classified.code, message: classified.message });
        result = { ok: false, retryable: classified.retryable, code: classified.code, message: classified.message };
      }
      if (renders) {
        this.log.info('render.completed', { ...context, formats: Object.keys(renders) });
        const signal = this.shutdownController?.signal;
        const printing = Promise.resolve(this.adapter.printBadge({
          jobId: job.job_id, jobNumber: job.job_number, jobType: job.job_type || 'badge', copies: job.copies, attempt, renders, signal,
          source: { templateId: payload.template?.id ?? null, templateVersion: payload.template?.version ?? null,
            templateName: payload.template?.name ?? null, valuesSha256: valuesDigest(payload) },
        })).catch(error => ({ ok: false, retryable: true, code: 'ADAPTER_ERROR', message: String(error?.message || error).slice(0, 300) }));
        result = await settleWithin(printing, this.options.printTimeoutMs);
        if (result === TIMED_OUT) result = await this.resolveTimedOut(job, printing, context);
      }
    } catch (error) {
      result = error?.code === 'PAYLOAD_MISSING'
        ? { ok: false, retryable: false, code: 'PAYLOAD_MISSING', message: error.message }
        : { ok: false, retryable: true, code: 'ADAPTER_ERROR', message: String(error?.message || error).slice(0, 300) };
    } finally {
      this.current = null;
    }

    if (result?.ok) {
      this.store.markPrinted(job.job_id, attempt, result.outputs || null);
      this.store.setMeta('last_successful_job_id', job.job_id);
      this.log.info('print.completed', { ...context, outputs: result.outputs?.files || null });
    } else if (this.store.getJob(job.job_id)?.status === 'CANCELLED') {
      this.log.info('print.cancelled', context);
    } else if (result.retryable && localAttempt < this.options.maxAttempts) {
      const delay = retryDelayMs(localAttempt, this.options);
      this.store.markRetry(job.job_id, attempt, this.now() + delay, result.code, result.message);
      this.log.warn('print.retry', { ...context, code: result.code, message: result.message, retryInMs: delay, localAttempt });
    } else {
      const message = result.retryable ? `${result.message} (gave up after ${localAttempt} attempts)` : result.message;
      this.store.markFailed(job.job_id, attempt, result.code, message);
      this.store.setMetaJson('last_failure', { jobId: job.job_id, code: result.code, message, at: new Date(this.now()).toISOString() });
      this.log.error('print.failed', { ...context, code: result.code, message });
    }
    this.onChange({ type: 'finished', jobId: job.job_id });
  }

  /**
   * The printer did not confirm in time. The badge may still come out, so a
   * timeout is never retried blindly: cancel if possible, wait a grace period
   * for the original call, then ask the adapter what actually happened. Only a
   * confirmed "not printed" is retried; an unconfirmed outcome is FAILED so an
   * admin decides whether to reprint (never a silent duplicate).
   */
  async resolveTimedOut(job, printing, context) {
    const graceMs = Math.max(1000, Math.min(30000, this.options.printTimeoutMs));
    this.log.warn('print.timeout', { ...context, timeoutMs: this.options.printTimeoutMs });
    let cancelled = false;
    try { cancelled = !!(await this.adapter.cancelJob(job.job_id))?.cancelled; } catch { /* treat as not cancelled */ }
    const settled = await settleWithin(printing, graceMs);
    if (settled !== TIMED_OUT && settled?.ok) {
      this.log.info('print.timeout_resolved', { ...context, outcome: 'printed' });
      return settled;
    }
    let outcome = 'unknown';
    try { outcome = await this.adapter.getJobOutcome(job.job_id); } catch { /* unknown */ }
    this.log.warn('print.timeout_resolved', { ...context, cancelled, settled: settled !== TIMED_OUT, outcome });
    if (outcome === 'printed') {
      const stored = this.store.getJob(job.job_id)?.outputs;
      return { ok: true, outputs: stored ? JSON.parse(stored) : null };
    }
    if (outcome === 'not_printed' && settled !== TIMED_OUT) {
      return { ok: false, retryable: true, code: 'PRINT_TIMEOUT', message: 'The printer did not confirm the print in time; it was cancelled and will be retried' };
    }
    return { ok: false, retryable: false, code: 'PRINT_UNCONFIRMED',
      message: 'The printer did not confirm the print and its outcome is unknown. Check the printer, then retry or reprint from iConnect.' };
  }

  /** Cancel a job iConnect cancelled. Returns true if it will not print. */
  async cancel(jobId) {
    if (this.store.cancelPending(jobId, 'CANCELLED_IN_ICONNECT')) return true;
    if (this.current?.jobId === jobId) {
      try { return (await this.adapter.cancelJob(jobId)).cancelled; } catch { return false; }
    }
    return false;
  }
}
