/**
 * Shared backup runner logic for Supabase Storage + Postgres → Cloudflare R2.
 *
 * Used by BOTH:
 *   - the daily cron endpoints (api/cron/backup-*-to-r2.js), and
 *   - the platform manual-trigger endpoints (api/platform/backups/*.js).
 *
 * Each runner processes one bounded chunk of work (governed by timeBudgetMs)
 * and persists a resume cursor in R2 so a chunk that runs out of time is
 * continued by the next invocation. This lets a manual run drive a backup to
 * completion by re-invoking until the returned summary reports it is done.
 *
 * The cron endpoints use the *ToCompletion loop helpers below, which repeat
 * chunks inside a single invocation until the backup finishes or the
 * invocation nears its maxDuration cap, plus a per-UTC-day early-exit
 * (getCompletedTodayCursor) so a frequent cron schedule is a cheap no-op once
 * the day's backup is done.
 *
 * Required env vars:
 *   DEST_SUPABASE_URL or SUPABASE_URL        (storage backup; DEST_SUPABASE_URL
 *   DEST_SUPABASE_KEY or SUPABASE_SERVICE_KEY preferred, falls back to the
 *                                             SUPABASE_* names — Vercel only
 *                                             has the latter)
 *   DEST_DATABASE_URL or DATABASE_URL        (database backup; DEST_DATABASE_URL
 *                                             preferred, falls back to DATABASE_URL —
 *                                             Vercel only has the latter)
 *   R2_ACCOUNT_ID (or R2_ENDPOINT), R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
 * Optional:
 *   DB_BACKUP_SCHEMAS  (comma-separated, default "public")
 */

import { createClient } from '@supabase/supabase-js';
import { Upload } from '@aws-sdk/lib-storage';
import pg from 'pg';
import { pipeline } from 'stream/promises';
import { createGzip, gzip } from 'zlib';
import { promisify } from 'util';
import { PassThrough } from 'stream';
import copyStreams from 'pg-copy-streams';
import { randomUUID } from 'crypto';
import { createR2Client, getR2Bucket, headR2Object, putR2Object, getR2ObjectText } from './r2Client.js';
import { captureSchemaSnapshot } from './schemaSnapshot.js';

const gzipAsync = promisify(gzip);

const { Pool } = pg;
const { to: copyTo } = copyStreams;

export const STORAGE_CURSOR_KEY = '_backup-state/storage-cursor.json';
export const DB_CURSOR_KEY = '_backup-state/database-cursor.json';
export const STORAGE_LOCK_KEY = '_backup-state/storage-lock.json';
export const DB_LOCK_KEY = '_backup-state/database-lock.json';
export const SCHEMA_SNAPSHOT_FILENAME = '_schema.sql.gz';

const STORAGE_R2_PREFIX = 'supabase-storage';
const DUMP_PREFIX = 'database-dumps';
const PAGE_SIZE = 1000;

export const DEFAULT_STORAGE_TIME_BUDGET_MS = 50_000;
export const DEFAULT_DB_TIME_BUDGET_MS = 250_000;

// ── shared helpers ──────────────────────────────────────────────────────────

function makeSupabase() {
  const url = process.env.DEST_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.DEST_SUPABASE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

function r2Context() {
  const r2 = createR2Client();
  const bucket = getR2Bucket();
  if (!r2 || !bucket) return null;
  return { r2, bucket };
}

async function loadCursor(r2, bucket, key) {
  try {
    const text = await getR2ObjectText(r2, bucket, key);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

async function saveCursor(r2, bucket, key, cursor) {
  await putR2Object(r2, bucket, key, JSON.stringify(cursor), { contentType: 'application/json' });
}

async function clearCursor(r2, bucket, key) {
  await putR2Object(
    r2,
    bucket,
    key,
    JSON.stringify({ completed: true, clearedAt: new Date().toISOString() }),
    { contentType: 'application/json' }
  ).catch(() => {}); // best-effort
}

// ── backup run lease lock ───────────────────────────────────────────────────
//
// Best-effort short-TTL lease stored in R2 so a cron chunk loop and a manual
// run never process the same backup kind concurrently (racing on the shared
// resume cursor). NOT a strict mutex — R2 has no compare-and-swap here — but
// the write-then-verify pattern closes the common races, and the TTL means a
// crashed holder can never wedge backups permanently. On R2 errors the lock
// fails OPEN (backups keep running) since the lock is protection, not a gate.

export const DEFAULT_LOCK_TTL_MS = 6 * 60_000; // > 300s maxDuration of any holder

function lockKeyFor(kind) {
  return kind === 'storage' ? STORAGE_LOCK_KEY : DB_LOCK_KEY;
}

/**
 * Try to acquire the lease for a backup kind ('storage' | 'database').
 * Returns { acquired: true, token } on success, or
 * { acquired: false, holder, expiresAt } when another live run holds it.
 * `deps` allows injecting load/save for tests.
 */
export async function acquireBackupLock(kind, {
  holder = 'unknown',
  ttlMs = DEFAULT_LOCK_TTL_MS,
  now = Date.now(),
  deps = null,
} = {}) {
  let load, save;
  if (deps) {
    ({ load, save } = deps);
  } else {
    const ctx = r2Context();
    if (!ctx) return { acquired: true, token: null }; // no R2 => runners will report config error themselves
    load = (key) => loadCursor(ctx.r2, ctx.bucket, key);
    save = (key, value) => saveCursor(ctx.r2, ctx.bucket, key, value);
  }
  const key = lockKeyFor(kind);
  const token = randomUUID();
  try {
    const existing = await load(key);
    if (
      existing &&
      !existing.released &&
      existing.token &&
      existing.expiresAt &&
      new Date(existing.expiresAt).getTime() > now
    ) {
      return { acquired: false, holder: existing.holder || 'unknown', expiresAt: existing.expiresAt };
    }

    await save(key, {
      token,
      holder,
      acquiredAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
    });

    // Verify we won any near-simultaneous write race.
    const check = await load(key);
    if (check?.token !== token) {
      return { acquired: false, holder: check?.holder || 'unknown', expiresAt: check?.expiresAt };
    }
    return { acquired: true, token };
  } catch (err) {
    console.warn(`[backup-lock] acquire ${kind} failed (${err.message}); proceeding without lock`);
    return { acquired: true, token: null, degraded: true };
  }
}

/**
 * Release the lease if we still own it (token match). Best-effort; a missed
 * release just means waiting out the TTL.
 */
export async function releaseBackupLock(kind, token, { deps = null } = {}) {
  if (!token) return;
  let load, save;
  if (deps) {
    ({ load, save } = deps);
  } else {
    const ctx = r2Context();
    if (!ctx) return;
    load = (key) => loadCursor(ctx.r2, ctx.bucket, key);
    save = (key, value) => saveCursor(ctx.r2, ctx.bucket, key, value);
  }
  const key = lockKeyFor(kind);
  try {
    const existing = await load(key);
    if (existing?.token !== token) return; // someone else took over after TTL expiry
    await save(key, { released: true, releasedAt: new Date().toISOString() });
  } catch (err) {
    console.warn(`[backup-lock] release ${kind} failed (${err.message}); lease will expire via TTL`);
  }
}

// ── storage backup ──────────────────────────────────────────────────────────

/**
 * Async generator: yields { path, size, updatedAt } for every real object
 * (not folder) under a prefix in a Supabase Storage bucket. Objects are
 * emitted in Supabase's listing order (alphabetical by name at each level),
 * which is deterministic and consistent across runs — enabling cursor-based
 * resumability without pre-sorting a full in-memory list.
 *
 * When `resumeSegments` is provided, any folder or file strictly before the
 * target segment at the current directory level is skipped in memory without
 * making recursive listing requests. When `deadlineMs` is reached, listing
 * stops before issuing further storage requests and sets `state.timedOut`.
 */
export async function* streamObjects(
  supabase,
  bucketName,
  prefix = '',
  { resumeSegments = null, deadlineMs = Infinity, now = Date.now, state = null } = {}
) {
  const targetSegment = resumeSegments && resumeSegments.length > 0 ? resumeSegments[0] : null;
  let offset = 0;
  while (true) {
    if (now() >= deadlineMs) {
      if (state) state.timedOut = true;
      return;
    }
    const { data, error } = await supabase.storage
      .from(bucketName)
      .list(prefix, { limit: PAGE_SIZE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) {
      console.warn(`[backup-storage] list ${bucketName}/${prefix} error: ${error.message}`);
      return;
    }
    if (!data || data.length === 0) return;
    for (const entry of data) {
      if (targetSegment !== null && entry.name < targetSegment) {
        continue;
      }
      if (entry.id === null) {
        const childPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        const childResumeSegments =
          targetSegment !== null && entry.name === targetSegment && resumeSegments.length > 1
            ? resumeSegments.slice(1)
            : null;
        yield* streamObjects(supabase, bucketName, childPrefix, {
          resumeSegments: childResumeSegments,
          deadlineMs,
          now,
          state,
        });
        if (state?.timedOut) return;
      } else {
        // If resumePath targets a nested path under a segment with the same name as a file,
        // the file precedes that nested path in segment order.
        if (targetSegment !== null && entry.name === targetSegment && resumeSegments.length > 1) {
          continue;
        }
        yield {
          path: prefix ? `${prefix}/${entry.name}` : entry.name,
          size: Number(entry?.metadata?.size || 0),
          updatedAt: entry.updated_at || entry.created_at || '',
        };
      }
    }
    if (data.length < PAGE_SIZE) return;
    offset += PAGE_SIZE;
  }
}

/**
 * Return true if the R2 object already reflects this Supabase object version.
 * Both size AND supabase-updated-at metadata must match; if either is absent
 * (e.g. object predates this backup) we re-upload to populate the metadata.
 */
function isUnchanged(r2Head, obj) {
  if (!r2Head) return false;
  const r2Size = r2Head.metadata['supabase-size'];
  const r2Updated = r2Head.metadata['supabase-updated-at'];
  if (!r2Size || !r2Updated) return false;
  return r2Size === String(obj.size) && r2Updated === String(obj.updatedAt);
}

/**
 * Run one chunk of the incremental storage backup.
 * Returns { ok, error?, copied, skipped, errored, bytes, deferred, durationMs }.
 * `deps` allows injecting storage/cursor/clock stubs for tests.
 */
export async function runStorageBackup({ timeBudgetMs = DEFAULT_STORAGE_TIME_BUDGET_MS, deps = null } = {}) {
  const now = deps?.now || Date.now;
  const startTime = now();
  const deadlineMs = startTime + timeBudgetMs;
  const summary = { copied: 0, skipped: 0, errored: 0, bytes: 0, durationMs: 0, deferred: false };

  let supabase, r2, r2Bucket;
  let _loadCursor, _saveCursor, _clearCursor, _headR2Object, _uploadObject;

  if (deps) {
    supabase = deps.supabase;
    _loadCursor = deps.loadCursor;
    _saveCursor = deps.saveCursor;
    _clearCursor = deps.clearCursor;
    _headR2Object = deps.headR2Object;
    _uploadObject = deps.uploadObject;
  } else {
    supabase = makeSupabase();
    if (!supabase) {
      return { ok: false, error: 'Supabase credentials not configured (set DEST_SUPABASE_URL/DEST_SUPABASE_KEY or SUPABASE_URL/SUPABASE_SERVICE_KEY)', ...summary };
    }
    const ctx = r2Context();
    if (!ctx) {
      return { ok: false, error: 'R2 credentials not configured (R2_ACCOUNT_ID/R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET)', ...summary };
    }
    ({ r2, bucket: r2Bucket } = ctx);
    _loadCursor = (key) => loadCursor(r2, r2Bucket, key);
    _saveCursor = (key, cursor) => saveCursor(r2, r2Bucket, key, cursor);
    _clearCursor = (key) => clearCursor(r2, r2Bucket, key);
    _headR2Object = (key) => headR2Object(r2, r2Bucket, key);
  }

  try {
    const cursor = await _loadCursor(STORAGE_CURSOR_KEY);
    const resumeBucket = cursor && !cursor.completed ? cursor.lastBucket || null : null;
    const resumePath = cursor && !cursor.completed ? cursor.lastPath || null : null;
    const sweepStarted = (cursor && !cursor.completed && cursor.sweepStarted) || new Date(now()).toISOString();

    const { data: buckets, error: bucketsErr } = await supabase.storage.listBuckets();
    if (bucketsErr) {
      return { ok: false, error: bucketsErr.message, ...summary };
    }

    const allBuckets = (buckets || []).map((b) => b.name).sort();
    let timedOut = false;

    outerLoop:
    for (const bucketName of allBuckets) {
      if (resumeBucket && bucketName < resumeBucket) continue;

      if (now() >= deadlineMs) {
        timedOut = true;
        summary.deferred = true;
        if (!resumeBucket || bucketName > resumeBucket) {
          await _saveCursor(STORAGE_CURSOR_KEY, {
            lastBucket: bucketName,
            lastPath: null,
            sweepStarted,
            updatedAt: new Date(now()).toISOString(),
          });
        }
        break;
      }

      console.log(`[backup-storage] processing bucket: ${bucketName}`);

      const isResumingBucket = Boolean(resumeBucket && bucketName === resumeBucket && resumePath);
      const resumeSegments = isResumingBucket ? resumePath.split('/').filter(Boolean) : null;
      const streamState = { timedOut: false };
      let lastProcessedPath = null;

      try {
        for await (const obj of streamObjects(supabase, bucketName, '', {
          resumeSegments,
          deadlineMs,
          now,
          state: streamState,
        })) {
          if (now() >= deadlineMs) {
            timedOut = true;
            summary.deferred = true;
            await _saveCursor(STORAGE_CURSOR_KEY, {
              lastBucket: bucketName,
              lastPath: obj.path,
              sweepStarted,
              updatedAt: new Date(now()).toISOString(),
            });
            break outerLoop;
          }

          const r2Key = `${STORAGE_R2_PREFIX}/${bucketName}/${obj.path}`;

          try {
            const r2Head = await _headR2Object(r2Key);
            if (isUnchanged(r2Head, obj)) {
              summary.skipped++;
              lastProcessedPath = obj.path;
              continue;
            }

            if (_uploadObject) {
              await _uploadObject({ bucketName, obj, r2Key });
            } else {
              const { data: signedData, error: signErr } = await supabase.storage
                .from(bucketName)
                .createSignedUrl(obj.path, 300);
              if (signErr || !signedData?.signedUrl) {
                console.warn(`[backup-storage] signed URL failed for ${bucketName}/${obj.path}: ${signErr?.message}`);
                summary.errored++;
                lastProcessedPath = obj.path;
                continue;
              }

              const fetchResp = await fetch(signedData.signedUrl);
              if (!fetchResp.ok) {
                console.warn(`[backup-storage] fetch failed ${bucketName}/${obj.path}: HTTP ${fetchResp.status}`);
                summary.errored++;
                lastProcessedPath = obj.path;
                continue;
              }

              const upload = new Upload({
                client: r2,
                params: {
                  Bucket: r2Bucket,
                  Key: r2Key,
                  Body: fetchResp.body,
                  Metadata: {
                    'supabase-size': String(obj.size),
                    'supabase-updated-at': String(obj.updatedAt),
                  },
                  ...(obj.size > 0 ? { ContentLength: obj.size } : {}),
                },
                queueSize: 1,
                partSize: 10 * 1024 * 1024,
              });
              await upload.done();
            }

            summary.copied++;
            summary.bytes += obj.size;
            lastProcessedPath = obj.path;
          } catch (err) {
            console.error(`[backup-storage] error processing ${bucketName}/${obj.path}:`, err.message);
            summary.errored++;
            lastProcessedPath = obj.path;
          }
        }

        if (streamState.timedOut) {
          timedOut = true;
          summary.deferred = true;
          if (lastProcessedPath !== null) {
            await _saveCursor(STORAGE_CURSOR_KEY, {
              lastBucket: bucketName,
              lastPath: lastProcessedPath,
              sweepStarted,
              updatedAt: new Date(now()).toISOString(),
            });
          } else if (!resumeBucket || bucketName > resumeBucket) {
            await _saveCursor(STORAGE_CURSOR_KEY, {
              lastBucket: bucketName,
              lastPath: null,
              sweepStarted,
              updatedAt: new Date(now()).toISOString(),
            });
          }
          break outerLoop;
        }
      } catch (err) {
        console.error(`[backup-storage] error iterating bucket ${bucketName}:`, err.message);
        summary.errored++;
      }
    }

    if (!timedOut) {
      await _clearCursor(STORAGE_CURSOR_KEY);
      console.log('[backup-storage] full sweep completed, cursor cleared');
    }

    summary.durationMs = now() - startTime;
    console.log('[backup-storage] done', JSON.stringify(summary));
    return { ok: true, ...summary };
  } catch (err) {
    console.error('[backup-storage] fatal:', err.message);
    summary.durationMs = now() - startTime;
    return { ok: false, error: err.message, ...summary };
  }
}

// ── database backup ─────────────────────────────────────────────────────────

function runStamp(now = Date.now) {
  const iso = new Date(now()).toISOString();
  return iso.slice(0, 19).replace(/:/g, '-') + 'Z';
}

function datePart(stamp) {
  return stamp.slice(0, 10);
}

function getSchemas() {
  const raw = process.env.DB_BACKUP_SCHEMAS || 'public';
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

async function getSchemaTables(pool, schemas) {
  const { rows } = await pool.query(
    `SELECT schemaname, tablename
     FROM pg_catalog.pg_tables
     WHERE schemaname = ANY($1)
     ORDER BY schemaname, tablename`,
    [schemas]
  );
  return rows.map((r) => ({ schema: r.schemaname, table: r.tablename, key: `${r.schemaname}.${r.tablename}` }));
}

async function dumpTableToR2(pool, r2, r2Bucket, schema, tableName, r2Key) {
  const client = await pool.connect();
  try {
    let compressedBytes = 0;

    const gzip = createGzip({ level: 6 });
    const passthrough = new PassThrough();
    passthrough.on('data', (chunk) => { compressedBytes += chunk.length; });

    const upload = new Upload({
      client: r2,
      params: {
        Bucket: r2Bucket,
        Key: r2Key,
        Body: passthrough,
        ContentType: 'application/gzip',
      },
      queueSize: 1,
      partSize: 10 * 1024 * 1024,
    });

    const uploadPromise = upload.done();

    const copyStream = client.query(
      copyTo(`COPY (SELECT * FROM "${schema}"."${tableName}") TO STDOUT (FORMAT CSV, HEADER)`)
    );

    await pipeline(copyStream, gzip, passthrough);
    await uploadPromise;

    return compressedBytes;
  } finally {
    client.release();
  }
}

/**
 * Run one chunk of the resumable database dump.
 * Returns { ok, error?, runStamp, schemas, totalTables, dumped[], skipped[],
 *           errored[], schemaSnapshot, schemaError?, totalCompressedBytes,
 *           complete, resumed, durationMs }.
 */
export async function runDatabaseBackup({ timeBudgetMs = DEFAULT_DB_TIME_BUDGET_MS, deps = {} } = {}) {
  const now = deps.now || Date.now;
  const databaseUrl = process.env.DEST_DATABASE_URL || process.env.DATABASE_URL;
  if (!deps.pool && !databaseUrl) {
    return { ok: false, error: 'Database connection string not configured (set DEST_DATABASE_URL or DATABASE_URL)' };
  }

  let r2 = deps.r2 || null;
  let r2Bucket = deps.r2Bucket || null;
  const hasInjectedR2 = Boolean(deps.loadCursor && deps.saveCursor && deps.clearCursor && deps.putR2Object);
  if (!hasInjectedR2 && (!r2 || !r2Bucket)) {
    const ctx = r2Context();
    if (!ctx) {
      return { ok: false, error: 'R2 credentials not configured (R2_ACCOUNT_ID/R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET)' };
    }
    r2 = ctx.r2;
    r2Bucket = ctx.bucket;
  }

  const _loadCursor = deps.loadCursor || ((key) => loadCursor(r2, r2Bucket, key));
  const _saveCursor = deps.saveCursor || ((key, cursor) => saveCursor(r2, r2Bucket, key, cursor));
  const _clearCursor = deps.clearCursor || ((key) => clearCursor(r2, r2Bucket, key));
  const _putR2Object = deps.putR2Object || ((key, body, opts) => putR2Object(r2, r2Bucket, key, body, opts));
  const _getSchemaTables = deps.getSchemaTables || getSchemaTables;
  const _dumpTableToR2 = deps.dumpTableToR2 || ((poolArg, schema, table, r2Key) => dumpTableToR2(poolArg, r2, r2Bucket, schema, table, r2Key));
  const _captureSchemaSnapshot = deps.captureSchemaSnapshot || captureSchemaSnapshot;

  const startTime = now();

  let stamp, folderPrefix, startFromTableKey;
  let priorErrored = [];
  let priorSchemaSnapshot = null;
  let priorSchemaError = null;
  const dbCursor = await _loadCursor(DB_CURSOR_KEY);
  if (dbCursor?.stamp && dbCursor?.nextTable && !dbCursor?.completed) {
    stamp = dbCursor.stamp;
    folderPrefix = dbCursor.folderPrefix;
    startFromTableKey = dbCursor.nextTable;
    priorErrored = Array.isArray(dbCursor.erroredSoFar) ? dbCursor.erroredSoFar : [];
    priorSchemaSnapshot = dbCursor.schemaSnapshot || null;
    priorSchemaError = dbCursor.schemaError || (priorSchemaSnapshot?.ok === false ? priorSchemaSnapshot.error : null);
    console.log(`[backup-database] resuming run ${stamp} from table ${startFromTableKey}`);
  } else {
    stamp = runStamp(now);
    folderPrefix = `${DUMP_PREFIX}/${datePart(stamp)}/${stamp}`;
    startFromTableKey = null;
    console.log(`[backup-database] starting new run ${stamp}`);
  }

  const schemas = deps.schemas || getSchemas();
  const summary = {
    ok: true,
    runStamp: stamp,
    schemas,
    totalTables: 0,
    dumped: [],
    skipped: [],
    errored: [],
    schemaSnapshot: priorSchemaSnapshot,
    ...(priorSchemaError ? { schemaError: priorSchemaError } : {}),
    totalCompressedBytes: 0,
    durationMs: 0,
    complete: false,
    resumed: !!startFromTableKey,
  };

  const ownsPool = !deps.pool;
  const pool = deps.pool || new Pool({
    connectionString: databaseUrl,
    max: 3,
    ssl: { rejectUnauthorized: false },
  });

  try {
    // Capture the schema snapshot once per backup run before table dumping begins.
    if (!priorSchemaSnapshot && !priorSchemaError) {
      const schemaR2Key = `${folderPrefix}/${SCHEMA_SNAPSHOT_FILENAME}`;
      try {
        console.log(`[backup-database] capturing schema snapshot for schemas: ${schemas.join(', ')}`);
        const snapshot = await _captureSchemaSnapshot(pool, schemas, { now });
        const gzBuffer = await gzipAsync(Buffer.from(snapshot.sql, 'utf8'), { level: 6 });
        await _putR2Object(schemaR2Key, gzBuffer, {
          contentType: 'application/gzip',
          contentLength: gzBuffer.length,
        });
        summary.schemaSnapshot = {
          ok: true,
          r2Key: schemaR2Key,
          compressedBytes: gzBuffer.length,
          counts: snapshot.counts,
        };
        summary.totalCompressedBytes += gzBuffer.length;
        console.log(`[backup-database] schema snapshot uploaded (${gzBuffer.length} bytes compressed)`);
      } catch (err) {
        const message = err?.message || String(err);
        console.error('[backup-database] schema snapshot failed:', message);
        summary.schemaSnapshot = {
          ok: false,
          r2Key: schemaR2Key,
          error: message,
        };
        summary.schemaError = message;
      }
    }

    const allTables = await _getSchemaTables(pool, schemas);
    summary.totalTables = allTables.length;
    console.log(`[backup-database] ${allTables.length} table(s) across schemas: ${schemas.join(', ')}`);

    const tables = startFromTableKey
      ? allTables.filter((t) => t.key >= startFromTableKey)
      : allTables;

    for (let i = 0; i < tables.length; i++) {
      const { schema, table, key } = tables[i];

      if (now() - startTime > timeBudgetMs) {
        const remaining = tables.slice(i);
        const erroredSoFar = [...priorErrored, ...summary.errored];
        await _saveCursor(DB_CURSOR_KEY, {
          stamp,
          folderPrefix,
          nextTable: key,
          updatedAt: new Date(now()).toISOString(),
          ...(summary.schemaSnapshot ? { schemaSnapshot: summary.schemaSnapshot } : {}),
          ...(summary.schemaError ? { schemaError: summary.schemaError } : {}),
          ...(erroredSoFar.length ? { erroredSoFar } : {}),
        });
        summary.skipped.push(...remaining.map((t) => t.key));
        console.warn(`[backup-database] time budget exceeded, saved cursor at ${key}; ${remaining.length} deferred`);
        break;
      }

      const r2Key = `${folderPrefix}/${key}.csv.gz`;
      console.log(`[backup-database] dumping ${key}`);

      try {
        const compressedBytes = await _dumpTableToR2(pool, schema, table, r2Key);
        summary.dumped.push({ table: key, r2Key, compressedBytes });
        summary.totalCompressedBytes += compressedBytes;
      } catch (err) {
        console.error(`[backup-database] error dumping ${key}:`, err.message);
        summary.errored.push({ table: key, error: err.message });
      }
    }

    const allErrored = [...priorErrored, ...summary.errored];
    const schemaError = summary.schemaError || null;
    summary.complete = summary.skipped.length === 0 && allErrored.length === 0 && !schemaError;
    summary.durationMs = now() - startTime;

    if (summary.complete) {
      await _clearCursor(DB_CURSOR_KEY);
    } else if (summary.skipped.length === 0 && (allErrored.length > 0 || schemaError)) {
      // Run ended: nothing left to resume but schema snapshot and/or some tables
      // failed. Persist an error marker on the cursor (no nextTable, so the next
      // scheduled run starts fresh) so the Backups UI can surface the failure.
      summary.lastError = {
        ...(allErrored.length ? { tables: allErrored } : {}),
        ...(schemaError ? { schema: schemaError } : {}),
        at: new Date(now()).toISOString(),
        runStamp: stamp,
      };
      await _saveCursor(DB_CURSOR_KEY, {
        stamp,
        folderPrefix,
        updatedAt: new Date(now()).toISOString(),
        lastError: summary.lastError,
      }).catch((err) => console.warn('[backup-database] error-marker write failed:', err.message));
    }

    const manifestKey = `${folderPrefix}/_manifest.json`;
    await _putR2Object(manifestKey, JSON.stringify(summary, null, 2), {
      contentType: 'application/json',
    }).catch((err) => console.warn('[backup-database] manifest write failed:', err.message));

    console.log('[backup-database] done', JSON.stringify({
      runStamp: summary.runStamp,
      dumped: summary.dumped.length,
      skipped: summary.skipped.length,
      errored: summary.errored.length,
      schemaOk: summary.schemaSnapshot?.ok !== false,
      complete: summary.complete,
    }));

    return summary;
  } catch (err) {
    console.error('[backup-database] fatal:', err.message);
    summary.durationMs = now() - startTime;
    return { ...summary, ok: false, error: err.message };
  } finally {
    if (ownsPool) {
      await pool.end().catch(() => {});
    }
  }
}

// ── status ──────────────────────────────────────────────────────────────────

/**
 * Read the persisted storage + database cursors from R2 so the UI can show
 * whether a backup is idle (last sweep complete), paused mid-run, or never
 * run. Returns { ok, configured, storage, database }.
 */
export async function getBackupStatus() {
  const ctx = r2Context();
  if (!ctx) {
    return { ok: true, configured: false, storage: null, database: null };
  }
  const { r2, bucket: r2Bucket } = ctx;
  const [storage, database] = await Promise.all([
    loadCursor(r2, r2Bucket, STORAGE_CURSOR_KEY),
    loadCursor(r2, r2Bucket, DB_CURSOR_KEY),
  ]);
  return { ok: true, configured: true, storage, database };
}

// ── cron loop helpers ───────────────────────────────────────────────────────

/** True when the two ISO timestamps fall on the same UTC calendar day. */
export function isSameUtcDay(aIso, bIso) {
  if (!aIso || !bIso) return false;
  const a = new Date(aIso);
  const b = new Date(bIso);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return false;
  return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
}

/**
 * If the backup of the given kind ('storage' | 'database') already completed
 * today (UTC), return its completed cursor so a scheduled invocation can
 * no-op cheaply. Returns null when the backup should run (never run,
 * completed on a previous day, or paused mid-run).
 */
export async function getCompletedTodayCursor(kind, { now = new Date().toISOString() } = {}) {
  const ctx = r2Context();
  if (!ctx) return null;
  const key = kind === 'storage' ? STORAGE_CURSOR_KEY : DB_CURSOR_KEY;
  const cursor = await loadCursor(ctx.r2, ctx.bucket, key);
  if (cursor?.completed && cursor.clearedAt && isSameUtcDay(cursor.clearedAt, now)) {
    return cursor;
  }
  return null;
}

const MIN_CHUNK_MS = 15_000;

/**
 * Repeat storage-backup chunks until the sweep completes or `deadline`
 * (epoch ms) is near. Each chunk persists its own resume cursor, so stopping
 * at the deadline just defers the remainder to the next scheduled invocation.
 */
export async function runStorageBackupToCompletion({
  deadline,
  chunkBudgetMs = DEFAULT_STORAGE_TIME_BUDGET_MS,
  runChunk = runStorageBackup,
} = {}) {
  const start = Date.now();
  const totals = { ok: true, copied: 0, skipped: 0, errored: 0, bytes: 0, chunks: 0, deferred: false, durationMs: 0 };

  while (true) {
    const remaining = deadline - Date.now();
    if (remaining < MIN_CHUNK_MS) {
      totals.deferred = true;
      break;
    }
    const chunk = await runChunk({ timeBudgetMs: Math.min(chunkBudgetMs, remaining) });
    totals.chunks++;
    totals.copied += chunk.copied || 0;
    totals.skipped += chunk.skipped || 0;
    totals.errored += chunk.errored || 0;
    totals.bytes += chunk.bytes || 0;
    if (!chunk.ok) {
      totals.ok = false;
      totals.error = chunk.error;
      totals.deferred = !!chunk.deferred;
      break;
    }
    if (!chunk.deferred) {
      totals.deferred = false;
      break;
    }
    const chunkProcessed = (chunk.copied || 0) + (chunk.skipped || 0) + (chunk.errored || 0);
    if (chunkProcessed === 0) {
      totals.deferred = true;
      const totalProcessed = totals.copied + totals.skipped + totals.errored;
      if (totalProcessed === 0) {
        totals.ok = false;
        totals.error = 'Storage backup stalled: chunk deferred with zero objects processed';
      }
      break;
    }
  }

  totals.durationMs = Date.now() - start;
  return totals;
}

/**
 * Repeat database-dump chunks until the run completes or `deadline` (epoch ms)
 * is near. Stops early (without retrying) when a chunk reports errored tables
 * with nothing left to resume — retrying the same failing tables in a loop
 * would spin until the deadline without progress.
 */
export async function runDatabaseBackupToCompletion({
  deadline,
  chunkBudgetMs = DEFAULT_DB_TIME_BUDGET_MS,
  runChunk = runDatabaseBackup,
} = {}) {
  const start = Date.now();
  const totals = {
    ok: true,
    runStamp: null,
    totalTables: 0,
    dumped: 0,
    erroredTables: [],
    schemaSnapshot: null,
    schemaError: null,
    totalCompressedBytes: 0,
    chunks: 0,
    complete: false,
    durationMs: 0,
  };

  while (true) {
    const remaining = deadline - Date.now();
    if (remaining < MIN_CHUNK_MS) break;

    const chunk = await runChunk({ timeBudgetMs: Math.min(chunkBudgetMs, remaining) });
    totals.chunks++;
    totals.runStamp = chunk.runStamp || totals.runStamp;
    totals.totalTables = chunk.totalTables || totals.totalTables;
    totals.dumped += chunk.dumped?.length || 0;
    totals.totalCompressedBytes += chunk.totalCompressedBytes || 0;
    if (chunk.schemaSnapshot) totals.schemaSnapshot = chunk.schemaSnapshot;
    if (chunk.schemaError) totals.schemaError = chunk.schemaError;
    if (Array.isArray(chunk.errored) && chunk.errored.length) {
      totals.erroredTables.push(...chunk.errored);
    }

    if (!chunk.ok) {
      totals.ok = false;
      totals.error = chunk.error;
      break;
    }
    if (chunk.complete) {
      totals.complete = true;
      break;
    }
    if (!chunk.skipped?.length) {
      // Nothing deferred but not complete => schema snapshot and/or tables
      // errored; do not retry-loop.
      const failedCount = chunk.lastError?.tables?.length || chunk.errored?.length || 0;
      const schemaErr = chunk.lastError?.schema || chunk.schemaError || totals.schemaError || null;
      totals.ok = false;
      if (schemaErr && failedCount > 0) {
        totals.error = `Schema snapshot failed (${schemaErr}) and ${failedCount} table(s) failed to dump`;
      } else if (schemaErr) {
        totals.error = `Schema snapshot failed: ${schemaErr}`;
      } else {
        totals.error = `${failedCount} table(s) failed to dump`;
      }
      if (schemaErr) totals.schemaError = schemaErr;
      if (chunk.lastError?.tables?.length && !totals.erroredTables.length) {
        totals.erroredTables.push(...chunk.lastError.tables);
      }
      break;
    }
  }

  totals.durationMs = Date.now() - start;
  return totals;
}
