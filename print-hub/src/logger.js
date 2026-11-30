// Structured JSON-lines logger with size-based rotation.
//
// Every line is one JSON object: { ts, level, event, ...fields }. Events use
// dotted names (hub.started, job.received, print.failed …) so logs can be
// filtered by tooling. Secrets never reach the log: fields whose name looks
// like a credential/secret/token are replaced, and machine-credential strings
// are masked anywhere they appear.
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs';
import path from 'node:path';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const SECRET_KEY = /(credential|secret|token|password|apikey|api_key|authorization|cookie)/i;
const SECRET_VALUE = /icph_[0-9a-fA-F-]{36}_[A-Za-z0-9_-]{20,}/g;
const JWT_VALUE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;

export function redact(value, depth = 0) {
  if (value == null) return value;
  if (typeof value === 'string') return value.replace(SECRET_VALUE, 'icph_[REDACTED]').replace(JWT_VALUE, '[REDACTED_JWT]');
  if (value instanceof Error) return { name: value.name, message: redact(value.message), code: value.code };
  if (typeof value !== 'object' || depth > 6) return value;
  if (Array.isArray(value)) return value.map(item => redact(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    // Ids of credentials are not secret; everything else matching is.
    out[key] = SECRET_KEY.test(key) && !/(_id|Id)$/.test(key) ? '[REDACTED]' : redact(item, depth + 1);
  }
  return out;
}

class RotatingFile {
  constructor(file, { maxBytes, maxFiles }) {
    this.file = file;
    this.maxBytes = maxBytes;
    this.maxFiles = Math.max(1, maxFiles);
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o750 });
    this.open();
  }

  open() {
    this.fd = openSync(this.file, 'a', 0o640);
    this.size = fstatSync(this.fd).size;
  }

  rotate() {
    closeSync(this.fd);
    const oldest = `${this.file}.${this.maxFiles}`;
    if (existsSync(oldest)) rmSync(oldest, { force: true });
    for (let i = this.maxFiles - 1; i >= 1; i -= 1) {
      if (existsSync(`${this.file}.${i}`)) renameSync(`${this.file}.${i}`, `${this.file}.${i + 1}`);
    }
    renameSync(this.file, `${this.file}.1`);
    this.open();
  }

  write(line) {
    if (this.size + Buffer.byteLength(line) > this.maxBytes && this.size > 0) this.rotate();
    this.size += writeSync(this.fd, line);
  }

  close() {
    try { closeSync(this.fd); } catch { /* already closed */ }
  }
}

/**
 * @param {{ file?: string|null, level?: string, maxBytes?: number, maxFiles?: number,
 *           stdout?: boolean, sink?: (entry: object) => void, base?: object }} options
 */
export function createLogger({ file = null, level = 'info', maxBytes = 5 * 1024 * 1024, maxFiles = 5, stdout = true, sink, base = {} } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  let rotating = null;
  if (file) {
    try {
      rotating = new RotatingFile(file, { maxBytes, maxFiles });
    } catch (error) {
      process.stderr.write(`${JSON.stringify({ ts: new Date().toISOString(), level: 'warn', event: 'log.file_unavailable', file, message: error.message })}\n`);
    }
  }

  function emit(levelName, event, fields, context) {
    if (LEVELS[levelName] < threshold) return;
    const entry = redact({ ts: new Date().toISOString(), level: levelName, event, ...context, ...(fields || {}) });
    const line = `${JSON.stringify(entry)}\n`;
    if (stdout) process.stdout.write(line);
    if (rotating) {
      try { rotating.write(line); } catch { /* logging must never crash the hub */ }
    }
    if (sink) sink(entry);
  }

  function make(context) {
    return {
      debug: (event, fields) => emit('debug', event, fields, context),
      info: (event, fields) => emit('info', event, fields, context),
      warn: (event, fields) => emit('warn', event, fields, context),
      error: (event, fields) => emit('error', event, fields, context),
      child: extra => make({ ...context, ...extra }),
      close: () => rotating?.close(),
    };
  }
  return make(base);
}

/** A logger that records entries in memory (tests). */
export function createMemoryLogger() {
  const entries = [];
  const logger = createLogger({ stdout: false, level: 'debug', sink: entry => entries.push(entry) });
  return Object.assign(logger, { entries });
}
