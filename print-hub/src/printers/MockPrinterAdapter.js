// Phase 1 virtual printer. Behaves like a real printer from the core's point
// of view (status, failures, slow prints, disconnects) and writes each
// successful print as JOB-<number>.png / .pdf (plus a .json description)
// rendered by the shared badge renderer.
//
// Its state survives restarts (stateDir/mock-printer.json) so a developer can
// leave it OFFLINE, restart the hub and watch jobs stay queued.
//
// prints.log (JSON lines) is the mock's "printer confirmation" record: a job
// counts as physically printed only once its line is written. It lets the
// core recover safely after a crash mid-print and lets tests prove that no
// job was printed twice.
import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PRINTER_STATES, PrinterAdapter, canPrintIn, permanentFailure, printed, temporaryFailure } from './PrinterAdapter.js';

export const MOCK_SIMULATION_MODES = Object.freeze(['normal', 'slow', 'temporary_failure', 'permanent_failure']);
const OUTPUT_NAME = /^(JOB|TEST)-[A-Za-z0-9-]+\.(png|pdf|json)$/;

const DEFAULT_STATE = Object.freeze({
  state: 'READY',
  simulation: { mode: 'normal', slowMs: 5000, temporaryFailures: 1, randomFailurePercent: 0 },
});

function atomicWrite(file, data) {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, data);
  const fd = openSync(tmp, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason || new Error('aborted'));
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    function onAbort() { clearTimeout(timer); reject(signal.reason || new Error('aborted')); }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const stamp = date => date.toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');

export class MockPrinterAdapter extends PrinterAdapter {
  constructor(deps = {}) {
    super(deps);
    this.random = deps.random || Math.random;
    this.now = deps.now || (() => new Date());
    this.stateFile = path.join(this.stateDir, 'mock-printer.json');
    this.outputDir = deps.outputDir;
    this.printLogFile = path.join(this.outputDir, 'prints.log');
    this.control = structuredClone(DEFAULT_STATE);
    this.reconnectTimer = null;
    this.stateBeforeDisconnect = null;
    this.inFlight = null; // { jobId, controller }
    this.printedJobs = new Set();
  }

  get type() { return 'mock'; }
  get displayName() { return 'Mock Printer'; }

  async initialise() {
    mkdirSync(this.stateDir, { recursive: true, mode: 0o700 });
    mkdirSync(this.outputDir, { recursive: true, mode: 0o750 });
    if (existsSync(this.stateFile)) {
      try {
        const saved = JSON.parse(readFileSync(this.stateFile, 'utf8'));
        this.control = {
          state: PRINTER_STATES.includes(saved.state) ? saved.state : 'READY',
          simulation: { ...DEFAULT_STATE.simulation, ...(saved.simulation || {}) },
        };
        // A disconnect in progress at shutdown has ended by the next start.
        if (saved.disconnected && saved.stateBeforeDisconnect) this.control.state = saved.stateBeforeDisconnect;
      } catch (error) {
        this.log?.warn('printer.mock_state_unreadable', { message: error.message });
      }
    }
    if (existsSync(this.printLogFile)) {
      for (const line of readFileSync(this.printLogFile, 'utf8').split('\n')) {
        try { const entry = JSON.parse(line); if (entry.jobId) this.printedJobs.add(entry.jobId); } catch { /* partial line */ }
      }
    }
    this.persist();
    this.log?.info('printer.initialised', { adapter: this.type, state: this.control.state, simulation: this.control.simulation });
  }

  persist() {
    atomicWrite(this.stateFile, JSON.stringify({ ...this.control, disconnected: !!this.reconnectTimer, stateBeforeDisconnect: this.stateBeforeDisconnect }, null, 2));
  }

  async discover() {
    return [{ id: 'mock-0', name: this.displayName, connection: 'virtual' }];
  }

  async getStatus() {
    if (this.inFlight && this.control.state === 'READY') return { state: 'BUSY', message: 'Printing' };
    return { state: this.control.state, message: this.reconnectTimer ? 'Simulated disconnect' : null };
  }

  async getCapabilities() {
    return {
      renderFormats: ['png', 'pdf'], renderTarget: 'print', dpi: Number(this.options.dpi) || null,
      outputModes: ['full_badge', 'variable_only'], maxCopies: 10, supportsCancel: true, confirmsPrint: true,
    };
  }

  // ---------------------------------------------------------------------------
  // Development controls (diagnostics page, tests, acceptance harness)
  // ---------------------------------------------------------------------------

  getControlState() {
    return { ...structuredClone(this.control), disconnected: !!this.reconnectTimer, printing: this.inFlight?.jobId || null, modes: MOCK_SIMULATION_MODES, states: PRINTER_STATES };
  }

  setState(state) {
    const next = String(state || '').toUpperCase();
    if (!PRINTER_STATES.includes(next)) throw new RangeError(`state must be one of ${PRINTER_STATES.join(', ')}`);
    this.clearReconnect();
    this.control.state = next;
    if (!canPrintIn(next)) this.inFlight?.controller.abort(new Error(`PRINTER_${next}`));
    this.persist();
    return this.getControlState();
  }

  setSimulation(input = {}) {
    const next = { ...this.control.simulation };
    if (input.mode != null) {
      if (!MOCK_SIMULATION_MODES.includes(input.mode)) throw new RangeError(`mode must be one of ${MOCK_SIMULATION_MODES.join(', ')}`);
      next.mode = input.mode;
    }
    if (input.slowMs != null) {
      const value = Number(input.slowMs);
      if (!Number.isFinite(value) || value < 0 || value > 600000) throw new RangeError('slowMs must be between 0 and 600000');
      next.slowMs = value;
    }
    if (input.temporaryFailures != null) {
      const value = Number(input.temporaryFailures);
      if (!Number.isInteger(value) || value < 1 || value > 1000) throw new RangeError('temporaryFailures must be 1-1000');
      next.temporaryFailures = value;
    }
    if (input.randomFailurePercent != null) {
      const value = Number(input.randomFailurePercent);
      if (!Number.isFinite(value) || value < 0 || value > 100) throw new RangeError('randomFailurePercent must be 0-100');
      next.randomFailurePercent = value;
    }
    this.control.simulation = next;
    this.persist();
    return this.getControlState();
  }

  /** Simulate the printer cable being pulled; reconnects automatically after durationMs (0 = until reconnect()). */
  disconnect(durationMs = 0) {
    if (!this.reconnectTimer) this.stateBeforeDisconnect = this.control.state === 'OFFLINE' ? 'READY' : this.control.state;
    this.clearReconnect();
    this.control.state = 'OFFLINE';
    this.inFlight?.controller.abort(new Error('PRINTER_DISCONNECTED'));
    const ms = Number(durationMs) || 0;
    this.reconnectTimer = setTimeout(() => this.reconnect(), ms > 0 ? ms : 2 ** 31 - 1);
    this.reconnectTimer.unref?.();
    this.persist();
    return this.getControlState();
  }

  reconnect() {
    const restore = this.stateBeforeDisconnect || 'READY';
    this.clearReconnect();
    this.control.state = restore;
    this.stateBeforeDisconnect = null;
    this.persist();
    return this.getControlState();
  }

  clearReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  // ---------------------------------------------------------------------------
  // Printing
  // ---------------------------------------------------------------------------

  async printBadge(request) {
    const { state } = this.control;
    if (!canPrintIn(state)) return temporaryFailure(`PRINTER_${state}`, `Printer is ${state.toLowerCase().replace(/_/g, ' ')}`);
    if (this.inFlight) return temporaryFailure('PRINTER_BUSY', 'Printer is busy');
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort(request.signal.reason);
    request.signal?.addEventListener('abort', onOuterAbort, { once: true });
    this.inFlight = { jobId: request.jobId, controller };
    try {
      const sim = this.control.simulation;
      if (sim.mode === 'slow' && sim.slowMs > 0) await sleep(sim.slowMs, controller.signal);
      if (sim.mode === 'permanent_failure') return permanentFailure('MOCK_PERMANENT_FAILURE', 'Simulated permanent printer failure');
      if (sim.mode === 'temporary_failure') {
        const remaining = Math.max(0, (sim.temporaryFailures || 1) - 1);
        this.control.simulation = remaining > 0 ? { ...sim, temporaryFailures: remaining } : { ...sim, mode: 'normal', temporaryFailures: 1 };
        this.persist();
        return temporaryFailure('MOCK_TEMPORARY_FAILURE', 'Simulated temporary printer failure');
      }
      if (sim.randomFailurePercent > 0 && this.random() * 100 < sim.randomFailurePercent) {
        return temporaryFailure('MOCK_RANDOM_FAILURE', `Simulated random failure (${sim.randomFailurePercent}%)`);
      }
      if (!canPrintIn(this.control.state)) return temporaryFailure(`PRINTER_${this.control.state}`, 'Printer became unavailable');
      const outputs = this.writeOutputs(request);
      return printed(outputs, { copies: request.copies });
    } catch (error) {
      const reason = String(error?.message || error);
      if (reason === 'CANCELLED') return permanentFailure('CANCELLED', 'Print cancelled');
      if (reason.startsWith('PRINTER_')) return temporaryFailure(reason, 'Printer disconnected during printing');
      if (reason === 'HUB_SHUTDOWN' || request.signal?.aborted) return temporaryFailure('HUB_SHUTDOWN', 'Print interrupted by shutdown');
      return temporaryFailure('MOCK_WRITE_FAILED', reason.slice(0, 300));
    } finally {
      request.signal?.removeEventListener('abort', onOuterAbort);
      this.inFlight = null;
    }
  }

  async testPrint(request) {
    return this.printBadge({ ...request, jobType: 'local_test' });
  }

  async cancelJob(jobId) {
    if (this.inFlight?.jobId !== jobId) return { cancelled: false };
    this.inFlight.controller.abort(new Error('CANCELLED'));
    return { cancelled: true };
  }

  async getJobOutcome(jobId) {
    if (this.inFlight?.jobId === jobId) return 'unknown'; // still at the printer
    return this.printedJobs.has(jobId) ? 'printed' : 'not_printed';
  }

  baseName(request) {
    if (request.jobType === 'local_test') return `TEST-${stamp(this.now())}`;
    const id = request.jobNumber != null ? String(request.jobNumber).padStart(6, '0') : String(request.jobId);
    return `JOB-${id.replace(/[^A-Za-z0-9-]/g, '')}`;
  }

  writeOutputs(request) {
    let base = this.baseName(request);
    const existing = path.join(this.outputDir, `${base}.json`);
    if (existsSync(existing)) {
      let owner = null;
      try { owner = JSON.parse(readFileSync(existing, 'utf8')).jobId; } catch { /* unreadable */ }
      // Never overwrite another job's (or a confirmed) print: make any second print visible.
      if (owner !== request.jobId || this.printedJobs.has(request.jobId)) {
        let n = 2;
        while (existsSync(path.join(this.outputDir, `${base}-${n}.json`))) n += 1;
        base = `${base}-${n}`;
      }
    }
    const files = {};
    for (const [format, render] of Object.entries(request.renders || {})) {
      if (!['png', 'pdf'].includes(format)) continue;
      const name = `${base}.${format}`;
      atomicWrite(path.join(this.outputDir, name), Buffer.isBuffer(render.body) ? render.body : Buffer.from(render.body));
      files[format] = name;
    }
    const meta = {
      jobId: request.jobId, jobNumber: request.jobNumber ?? null, jobType: request.jobType, copies: request.copies,
      attempt: request.attempt, printedAt: this.now().toISOString(), printer: this.displayName,
      template: request.source || null,
      png: request.renders?.png ? { dpi: request.renders.png.dpi, width: request.renders.png.pixel_width, height: request.renders.png.pixel_height } : null,
      sizeMm: request.renders?.png ? [request.renders.png.width_mm, request.renders.png.height_mm] : null,
      files,
    };
    files.json = `${base}.json`;
    atomicWrite(path.join(this.outputDir, files.json), `${JSON.stringify(meta, null, 2)}\n`);
    // Printer confirmation record (fsynced) – only now is the job "printed".
    const fd = openSync(this.printLogFile, 'a', 0o640);
    try {
      appendFileSync(fd, `${JSON.stringify({ jobId: request.jobId, jobNumber: request.jobNumber ?? null, files, at: meta.printedAt })}\n`);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    this.printedJobs.add(request.jobId);
    return { directory: this.outputDir, files };
  }

  /** Virtual prints for the diagnostics page, newest first. */
  listOutputs(limit = 200) {
    if (!existsSync(this.outputDir)) return [];
    return readdirSync(this.outputDir)
      .filter(name => OUTPUT_NAME.test(name))
      .map(name => ({ name, size: statSync(path.join(this.outputDir, name)).size, modified: statSync(path.join(this.outputDir, name)).mtimeMs }))
      .sort((a, b) => b.modified - a.modified || b.name.localeCompare(a.name))
      .slice(0, limit);
  }

  resolveOutput(name) {
    return OUTPUT_NAME.test(String(name || '')) ? path.join(this.outputDir, name) : null;
  }

  async shutdown() {
    this.clearReconnect();
    this.inFlight?.controller.abort(new Error('HUB_SHUTDOWN'));
  }
}
