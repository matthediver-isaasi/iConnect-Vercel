// Persistent local spool (SQLite via node:sqlite).
//
// - accepted_job: permanent ledger of every job id / idempotency key this hub
//   has ever accepted. Never pruned: a re-delivered job is recognised even
//   months later and is never printed twice.
// - job: the local queue. Payloads (attendee data) are cleared from finished
//   jobs after a retention period; the row and ledger entry remain.
// - outbox: status reports for iConnect, written in the same transaction as
//   the local state change and sent in order when the network allows. A
//   report is never lost because iConnect was unreachable.
//
// WAL + synchronous=FULL: a committed state change survives power loss.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export const LOCAL_STATUSES = ['QUEUED', 'PRINTING', 'RETRY_WAITING', 'PRINTED', 'FAILED', 'CANCELLED'];
export const PENDING_STATUSES = ['QUEUED', 'PRINTING', 'RETRY_WAITING'];
const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS accepted_job (
  job_id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  job_number INTEGER,
  credential_id TEXT,
  accepted_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS job (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL UNIQUE REFERENCES accepted_job(job_id),
  job_number INTEGER,
  job_type TEXT,
  copies INTEGER NOT NULL DEFAULT 1,
  is_reprint INTEGER NOT NULL DEFAULT 0,
  display_name TEXT,
  template_label TEXT,
  render_payload TEXT,
  status TEXT NOT NULL CHECK (status IN ('QUEUED','PRINTING','RETRY_WAITING','PRINTED','FAILED','CANCELLED')),
  attempt INTEGER NOT NULL DEFAULT 0,
  local_attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  last_error_code TEXT,
  last_error_message TEXT,
  credential_id TEXT,
  outputs TEXT,
  received_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS job_pending_idx ON job (status, job_number, seq);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  status TEXT NOT NULL,
  attempt INTEGER,
  error_code TEXT,
  error_message TEXT,
  credential_id TEXT,
  created_at TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS outbox_job_idx ON outbox (job_id);
`;

const iso = ms => new Date(ms).toISOString();

export class QueueStore {
  /** @param {string} file database path (':memory:' for tests) */
  constructor(file, { now = () => Date.now() } = {}) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.file = file;
    this.now = now;
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.db.exec(SCHEMA);
    const version = this.getMeta('schema_version');
    if (version == null) this.setMeta('schema_version', String(SCHEMA_VERSION));
    else if (Number(version) > SCHEMA_VERSION) {
      throw new Error(`Queue database schema ${version} is newer than this software supports (${SCHEMA_VERSION}); do not downgrade a hub with live data`);
    }
  }

  close() {
    try { this.db.close(); } catch { /* already closed */ }
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw error;
    }
  }

  getMeta(key) {
    return this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
  }

  setMeta(key, value) {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
  }

  getMetaJson(key) {
    const value = this.getMeta(key);
    try { return value == null ? null : JSON.parse(value); } catch { return null; }
  }

  setMetaJson(key, value) { this.setMeta(key, JSON.stringify(value)); }

  // ---------------------------------------------------------------------------
  // Ledger / duplicate detection
  // ---------------------------------------------------------------------------

  findAccepted({ jobId, idempotencyKey }) {
    return this.db.prepare('SELECT * FROM accepted_job WHERE job_id = ? OR idempotency_key = ? LIMIT 1').get(jobId ?? '', idempotencyKey ?? '') || null;
  }

  hasAccepted(jobId) {
    return !!this.db.prepare('SELECT 1 AS found FROM accepted_job WHERE job_id = ?').get(jobId);
  }

  /**
   * Accept a delivered job exactly once. The ledger row, the queue row and the
   * RECEIVED_BY_HUB report are committed together.
   * @returns {{ outcome: 'accepted' | 'duplicate_job' | 'duplicate_key', existing?: object, job?: object }}
   */
  acceptJob({ jobId, idempotencyKey, jobNumber = null, jobType = null, copies = 1, isReprint = false, displayName = null,
    templateLabel = null, renderPayload = null, serverAttempt = 0, credentialId = null, invalid = null }) {
    const key = idempotencyKey || `job:${jobId}`;
    return this.transaction(() => {
      const existing = this.findAccepted({ jobId, idempotencyKey: key });
      if (existing) return { outcome: existing.job_id === jobId ? 'duplicate_job' : 'duplicate_key', existing };
      const now = this.now();
      this.db.prepare('INSERT INTO accepted_job (job_id, idempotency_key, job_number, credential_id, accepted_at) VALUES (?, ?, ?, ?, ?)')
        .run(jobId, key, jobNumber, credentialId, iso(now));
      const status = invalid ? 'FAILED' : 'QUEUED';
      this.db.prepare(`INSERT INTO job (job_id, job_number, job_type, copies, is_reprint, display_name, template_label, render_payload,
          status, attempt, last_error_code, last_error_message, credential_id, received_at, finished_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(jobId, jobNumber, jobType, Math.max(1, Number(copies) || 1), isReprint ? 1 : 0, displayName, templateLabel,
          renderPayload == null ? null : JSON.stringify(renderPayload), status, Math.max(0, Number(serverAttempt) || 0),
          invalid?.code || null, invalid?.message || null, credentialId, iso(now), invalid ? iso(now) : null, iso(now));
      this.enqueueReport({ jobId, status: 'RECEIVED_BY_HUB', credentialId });
      if (invalid) this.enqueueReport({ jobId, status: 'FAILED', attempt: Math.max(0, Number(serverAttempt) || 0), errorCode: invalid.code, errorMessage: invalid.message, credentialId });
      return { outcome: 'accepted', job: this.getJob(jobId) };
    });
  }

  // ---------------------------------------------------------------------------
  // Queue
  // ---------------------------------------------------------------------------

  getJob(jobId) {
    return this.db.prepare('SELECT * FROM job WHERE job_id = ?').get(jobId) || null;
  }

  /** The head of the queue. Strict order: job number (iConnect order), then arrival. */
  headJob() {
    return this.db.prepare(`SELECT * FROM job WHERE status IN ('QUEUED', 'RETRY_WAITING')
      ORDER BY job_number IS NULL, job_number, seq LIMIT 1`).get() || null;
  }

  jobsWithStatus(status) {
    return this.db.prepare('SELECT * FROM job WHERE status = ? ORDER BY job_number IS NULL, job_number, seq').all(status);
  }

  queueDepth() {
    return this.db.prepare(`SELECT count(*) AS n FROM job WHERE status IN ('QUEUED', 'PRINTING', 'RETRY_WAITING')`).get().n;
  }

  countsByStatus() {
    const counts = Object.fromEntries(LOCAL_STATUSES.map(status => [status, 0]));
    for (const row of this.db.prepare('SELECT status, count(*) AS n FROM job GROUP BY status').all()) counts[row.status] = row.n;
    return counts;
  }

  recentJobs(limit = 50) {
    return this.db.prepare(`SELECT job_id, job_number, job_type, copies, is_reprint, display_name, template_label, status, attempt,
        local_attempts, next_attempt_at, last_error_code, last_error_message, outputs, received_at, started_at, finished_at, updated_at
      FROM job ORDER BY seq DESC LIMIT ?`).all(limit);
  }

  update(jobId, fields) {
    const entries = Object.entries({ ...fields, updated_at: iso(this.now()) });
    this.db.prepare(`UPDATE job SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE job_id = ?`).run(...entries.map(([, v]) => v), jobId);
  }

  markPrinting(jobId, attempt) {
    return this.transaction(() => {
      const job = this.getJob(jobId);
      this.update(jobId, { status: 'PRINTING', attempt, local_attempts: (job?.local_attempts || 0) + 1, started_at: iso(this.now()), next_attempt_at: null });
      this.enqueueReport({ jobId, status: 'PRINTING', attempt, credentialId: job?.credential_id });
    });
  }

  markPrinted(jobId, attempt, outputs) {
    return this.transaction(() => {
      const job = this.getJob(jobId);
      this.update(jobId, { status: 'PRINTED', attempt, outputs: outputs ? JSON.stringify(outputs) : null, finished_at: iso(this.now()),
        last_error_code: null, last_error_message: null });
      this.enqueueReport({ jobId, status: 'PRINTED', attempt, credentialId: job?.credential_id });
    });
  }

  markRetry(jobId, attempt, nextAttemptAt, errorCode, errorMessage) {
    return this.transaction(() => {
      const job = this.getJob(jobId);
      this.update(jobId, { status: 'RETRY_WAITING', attempt, next_attempt_at: nextAttemptAt, last_error_code: errorCode, last_error_message: errorMessage });
      this.enqueueReport({ jobId, status: 'RETRY_WAITING', attempt, errorCode, errorMessage, credentialId: job?.credential_id });
    });
  }

  markFailed(jobId, attempt, errorCode, errorMessage) {
    return this.transaction(() => {
      const job = this.getJob(jobId);
      this.update(jobId, { status: 'FAILED', attempt, finished_at: iso(this.now()), next_attempt_at: null,
        last_error_code: errorCode, last_error_message: errorMessage });
      this.enqueueReport({ jobId, status: 'FAILED', attempt, errorCode, errorMessage, credentialId: job?.credential_id });
    });
  }

  /** Local-only cancellation (iConnect already knows). Only jobs not yet printing. */
  cancelPending(jobId, reason) {
    return this.transaction(() => {
      const job = this.getJob(jobId);
      if (!job || !['QUEUED', 'RETRY_WAITING'].includes(job.status)) return false;
      this.update(jobId, { status: 'CANCELLED', finished_at: iso(this.now()), next_attempt_at: null, last_error_code: reason, last_error_message: null });
      this.db.prepare('DELETE FROM outbox WHERE job_id = ?').run(jobId);
      return true;
    });
  }

  /** After credential revocation: pending jobs from the old pairing must never print or report. */
  abandonCredential(credentialId, reason = 'CREDENTIAL_REVOKED') {
    return this.transaction(() => {
      const rows = this.db.prepare(`SELECT job_id FROM job WHERE credential_id IS ? AND status IN ('QUEUED', 'RETRY_WAITING', 'PRINTING')`).all(credentialId);
      for (const row of rows) {
        this.update(row.job_id, { status: 'CANCELLED', finished_at: iso(this.now()), next_attempt_at: null, last_error_code: reason });
      }
      const outbox = this.db.prepare('DELETE FROM outbox WHERE credential_id IS ?').run(credentialId).changes;
      return { jobs: rows.length, reports: Number(outbox) };
    });
  }

  /** Remove attendee data from finished jobs older than the retention period. */
  purgeFinishedPayloads(retentionDays) {
    const cutoff = iso(this.now() - retentionDays * 86400000);
    return Number(this.db.prepare(`UPDATE job SET render_payload = NULL, display_name = NULL
      WHERE status IN ('PRINTED', 'FAILED', 'CANCELLED') AND finished_at < ? AND (render_payload IS NOT NULL OR display_name IS NOT NULL)`).run(cutoff).changes);
  }

  // ---------------------------------------------------------------------------
  // Outbox (status reports to iConnect)
  // ---------------------------------------------------------------------------

  enqueueReport({ jobId, status, attempt = null, errorCode = null, errorMessage = null, credentialId = null }) {
    this.db.prepare(`INSERT INTO outbox (job_id, status, attempt, error_code, error_message, credential_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(jobId, status, attempt, errorCode, errorMessage, credentialId, iso(this.now()));
  }

  pendingReports(limit = 50) {
    return this.db.prepare('SELECT * FROM outbox ORDER BY id LIMIT ?').all(limit);
  }

  hasPendingReports(jobId) {
    return !!this.db.prepare('SELECT 1 AS found FROM outbox WHERE job_id = ? LIMIT 1').get(jobId);
  }

  reportDelivered(id) {
    this.db.prepare('DELETE FROM outbox WHERE id = ?').run(id);
  }

  reportFailed(id, message) {
    this.db.prepare('UPDATE outbox SET tries = tries + 1, last_error = ? WHERE id = ?').run(String(message).slice(0, 300), id);
  }

  outboxDepth() {
    return this.db.prepare('SELECT count(*) AS n FROM outbox').get().n;
  }
}
