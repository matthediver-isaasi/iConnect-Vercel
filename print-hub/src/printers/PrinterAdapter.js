// Formal printer adapter contract. The Print Hub core (queue, processor,
// connection) talks to printers ONLY through this interface, so adding the
// Phase 2 Epson CW-C4000e (or Zebra, Citizen, Brother …) means adding an
// adapter, not changing the core.
//
// Brief method names → JS methods:
//   initialise()        → initialise()
//   discover()          → discover()
//   get_status()        → getStatus()
//   print_badge()       → printBadge(request)
//   test_print()        → testPrint(request)
//   cancel_job()        → cancelJob(jobId)
//   get_capabilities()  → getCapabilities()
// plus getJobOutcome(jobId) (crash recovery) and shutdown().

export const PRINTER_STATES = Object.freeze(['READY', 'OFFLINE', 'BUSY', 'OUT_OF_MEDIA', 'LOW_INK', 'ERROR']);
/** States in which a print may be attempted. LOW_INK is a warning, not a stop. */
export const PRINTABLE_STATES = Object.freeze(['READY', 'LOW_INK']);

export const REQUIRED_METHODS = Object.freeze([
  'initialise', 'discover', 'getStatus', 'printBadge', 'testPrint', 'cancelJob', 'getCapabilities', 'getJobOutcome', 'shutdown',
]);

/**
 * Result of printBadge/testPrint. A job is reported PRINTED only for
 * { ok: true }, which an adapter may return only once the printer has
 * confirmed the print (never merely because data was sent).
 * @typedef {{ ok: true, outputs?: object, details?: object }
 *         | { ok: false, retryable: boolean, code: string, message: string }} PrintResult
 */
export const printed = (outputs = null, details = null) => ({ ok: true, outputs, details });
export const temporaryFailure = (code, message) => ({ ok: false, retryable: true, code, message });
export const permanentFailure = (code, message) => ({ ok: false, retryable: false, code, message });

/**
 * @typedef {object} PrintRequest
 * @property {string} jobId
 * @property {number|null} jobNumber
 * @property {string} jobType          'badge' | 'test_badge' | 'local_test'
 * @property {number} copies
 * @property {number} attempt
 * @property {Record<string, {format: string, mime_type: string, body: Buffer|string, dpi?: number,
 *            pixel_width?: number, pixel_height?: number, width_mm: number, height_mm: number}>} renders
 *           One rendering per format requested in getCapabilities().renderFormats, produced by
 *           the shared badge renderer with target getCapabilities().renderTarget.
 * @property {{ templateId: string|null, templateVersion: number|null, templateName: string|null,
 *              valuesSha256: string }} source
 * @property {AbortSignal} signal       aborted on shutdown or cancellation
 */

export class PrinterAdapter {
  /** @param {{ log: object, options?: object, stateDir: string, outputDir?: string }} deps */
  constructor({ log, options = {}, stateDir, outputDir } = {}) {
    this.log = log;
    this.options = options;
    this.stateDir = stateDir;
    this.outputDir = outputDir;
  }

  /** Stable adapter type id, e.g. 'mock' or 'epson-c4000'. */
  get type() { throw new Error('adapter must define type'); }
  /** Human-readable printer name for heartbeat/diagnostics. */
  get displayName() { return this.type; }

  async initialise() {}
  /** @returns {Promise<Array<{ id: string, name: string, connection: string }>>} */
  async discover() { return []; }
  /** @returns {Promise<{ state: string, message?: string|null }>} */
  async getStatus() { return { state: 'OFFLINE', message: 'not implemented' }; }
  /** @param {PrintRequest} request @returns {Promise<PrintResult>} */
  async printBadge(request) { void request; return permanentFailure('NOT_IMPLEMENTED', 'printBadge is not implemented'); }
  /** Print a local fictional test badge (never attendee data). */
  async testPrint(request) { return this.printBadge(request); }
  /** @returns {Promise<{ cancelled: boolean }>} */
  async cancelJob(jobId) { void jobId; return { cancelled: false }; }
  /**
   * @returns {Promise<{ renderFormats: string[], renderTarget: 'print'|'preview', dpi: number|null,
   *   outputModes: string[], maxCopies: number, supportsCancel: boolean, confirmsPrint: boolean }>}
   */
  async getCapabilities() {
    return { renderFormats: ['png'], renderTarget: 'print', dpi: null, outputModes: ['full_badge', 'variable_only'], maxCopies: 1, supportsCancel: false, confirmsPrint: true };
  }
  /**
   * After an unexpected restart during a print: did that job physically print?
   * 'printed' | 'not_printed' | 'unknown'. 'unknown' makes the core report
   * FAILED (PRINT_INTERRUPTED) rather than risk a duplicate badge.
   */
  async getJobOutcome(jobId) { void jobId; return 'unknown'; }
  async shutdown() {}
}

export function canPrintIn(state) {
  return PRINTABLE_STATES.includes(state);
}

export function assertPrinterAdapter(adapter) {
  const missing = REQUIRED_METHODS.filter(name => typeof adapter?.[name] !== 'function');
  if (missing.length) throw new TypeError(`Printer adapter is missing: ${missing.join(', ')}`);
  if (typeof adapter.type !== 'string' || !adapter.type) throw new TypeError('Printer adapter must have a type');
  return adapter;
}
