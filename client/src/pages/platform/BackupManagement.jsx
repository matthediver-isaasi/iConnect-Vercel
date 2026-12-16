import { useState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useToast } from '@/components/ui/use-toast';
import { Loader2, Database, HardDrive, Play, CheckCircle2, AlertTriangle, Info } from 'lucide-react';
import { format } from 'date-fns';

const MAX_CHUNKS = 500; // safety cap on resume iterations per manual run

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

const STALLED_AFTER_MS = 3 * 60 * 60 * 1000; // no cursor progress for 3h => stalled

function cursorSummary(cursor) {
  if (!cursor) return { label: 'Never run', tone: 'idle' };
  if (cursor.completed) {
    const when = cursor.clearedAt ? format(new Date(cursor.clearedAt), 'MMM d, yyyy HH:mm') : 'unknown';
    return { label: `Last completed ${when}`, tone: 'done' };
  }
  if (cursor.lastError && !cursor.nextTable) {
    const tables = Array.isArray(cursor.lastError.tables) ? cursor.lastError.tables : [];
    const names = tables.map((t) => t.table || t).filter(Boolean);
    const schemaError = cursor.lastError.schema || null;
    const when = cursor.lastError.at ? format(new Date(cursor.lastError.at), 'MMM d, yyyy HH:mm') : 'unknown time';
    const parts = [];
    if (schemaError) parts.push(`schema snapshot failed (${schemaError})`);
    if (names.length > 0) parts.push(`${names.length} table(s) could not be dumped: ${names.join(', ')}`);
    const detail = parts.length > 0 ? parts.join('; ') : 'unknown error';
    return {
      label: `Last run failed ${when} — ${detail}`,
      tone: 'error',
      failedTables: tables,
      schemaError,
    };
  }
  const lastActivity = cursor.updatedAt ? new Date(cursor.updatedAt) : null;
  if (lastActivity && !Number.isNaN(lastActivity.getTime())) {
    if (Date.now() - lastActivity.getTime() > STALLED_AFTER_MS) {
      return {
        label: `Paused mid-run since ${format(lastActivity, 'MMM d, yyyy HH:mm')} — not progressing, check the scheduled job`,
        tone: 'stalled',
      };
    }
    return {
      label: `In progress — resuming automatically (last activity ${format(lastActivity, 'HH:mm')})`,
      tone: 'paused',
    };
  }
  return { label: 'Paused mid-run — will resume automatically on the next scheduled run', tone: 'paused' };
}

export default function BackupManagement() {
  const { toast } = useToast();
  const [status, setStatus] = useState(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [running, setRunning] = useState(null); // 'storage' | 'database' | null
  const [storageProgress, setStorageProgress] = useState(null);
  const [databaseProgress, setDatabaseProgress] = useState(null);
  const cancelRef = useRef(false);

  useEffect(() => {
    fetchStatus();
    return () => { cancelRef.current = true; };
  }, []);

  const fetchStatus = async () => {
    try {
      const res = await fetch('/api/platform/backups/status', { credentials: 'include' });
      const data = await res.json();
      if (res.ok) setStatus(data);
    } catch {
      // non-fatal; status is informational
    } finally {
      setStatusLoading(false);
    }
  };

  const runChunk = async (type) => {
    const res = await fetch('/api/platform/backups/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ type }),
    });
    const data = await res.json();
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Backup ${type} failed`);
    }
    return data;
  };

  const runStorage = async () => {
    setRunning('storage');
    cancelRef.current = false;
    let totals = { copied: 0, skipped: 0, errored: 0, bytes: 0, chunks: 0 };
    setStorageProgress({ ...totals, state: 'running' });
    try {
      for (let i = 0; i < MAX_CHUNKS; i++) {
        if (cancelRef.current) break;
        const chunk = await runChunk('storage');
        totals = {
          copied: totals.copied + (chunk.copied || 0),
          skipped: totals.skipped + (chunk.skipped || 0),
          errored: totals.errored + (chunk.errored || 0),
          bytes: totals.bytes + (chunk.bytes || 0),
          chunks: totals.chunks + 1,
        };
        const chunkProcessed = (chunk.copied || 0) + (chunk.skipped || 0) + (chunk.errored || 0);
        const done = !chunk.deferred;
        if (done) {
          setStorageProgress({ ...totals, state: 'done' });
          toast({ title: 'Storage backup complete', description: `${totals.copied} copied, ${totals.skipped} unchanged, ${totals.errored} errored` });
          break;
        }
        if (chunkProcessed === 0) {
          const msg = 'Storage backup stalled: chunk deferred with zero objects processed';
          setStorageProgress({ ...totals, state: 'error', error: msg });
          toast({ title: 'Storage backup stalled', description: msg, variant: 'destructive' });
          break;
        }
        setStorageProgress({ ...totals, state: 'running' });
      }
    } catch (err) {
      setStorageProgress((p) => ({ ...(p || totals), state: 'error', error: err.message }));
      toast({ title: 'Storage backup failed', description: err.message, variant: 'destructive' });
    } finally {
      setRunning(null);
      fetchStatus();
    }
  };

  const runDatabase = async () => {
    setRunning('database');
    cancelRef.current = false;
    let dumped = 0;
    let totalTables = 0;
    let bytes = 0;
    let erroredTotal = 0;
    let schemaState = 'pending'; // 'pending' | 'ok' | 'error'
    let schemaError = null;
    setDatabaseProgress({ dumped: 0, totalTables: 0, bytes: 0, errored: 0, schemaState, state: 'running' });
    try {
      for (let i = 0; i < MAX_CHUNKS; i++) {
        if (cancelRef.current) break;
        const chunk = await runChunk('database');
        totalTables = chunk.totalTables || totalTables;
        dumped += (chunk.dumped?.length || 0);
        bytes += (chunk.totalCompressedBytes || 0);
        erroredTotal += (chunk.errored?.length || 0);
        if (chunk.schemaError || chunk.schemaSnapshot?.ok === false) {
          schemaState = 'error';
          schemaError = chunk.schemaError || chunk.schemaSnapshot?.error || 'Schema snapshot failed';
        } else if (chunk.schemaSnapshot?.ok) {
          schemaState = 'ok';
        }
        setDatabaseProgress({
          dumped,
          totalTables,
          bytes,
          errored: erroredTotal,
          schemaState,
          state: chunk.complete ? 'done' : 'running',
        });
        if (chunk.complete) {
          toast({
            title: 'Database backup complete',
            description: `Schema snapshot and ${dumped} of ${totalTables} tables backed up (${formatBytes(bytes)})`,
          });
          break;
        }
        if (!chunk.skipped?.length) {
          // No remaining tables, yet not complete (schema snapshot and/or table failures)
          const parts = [];
          if (schemaError) parts.push(`Schema snapshot failed: ${schemaError}`);
          if (erroredTotal > 0) parts.push(`${erroredTotal} table(s) failed`);
          const errorMsg = parts.join('; ') || 'Database backup incomplete';
          setDatabaseProgress({
            dumped,
            totalTables,
            bytes,
            errored: erroredTotal,
            schemaState,
            state: 'error',
            error: errorMsg,
          });
          toast({ title: 'Database backup incomplete', description: errorMsg, variant: 'destructive' });
          break;
        }
      }
    } catch (err) {
      setDatabaseProgress((p) => ({ ...(p || { dumped, totalTables, bytes, errored: erroredTotal, schemaState }), state: 'error', error: err.message }));
      toast({ title: 'Database backup failed', description: err.message, variant: 'destructive' });
    } finally {
      setRunning(null);
      fetchStatus();
    }
  };

  const storageStatus = cursorSummary(status?.storage);
  const databaseStatus = cursorSummary(status?.database);
  const notConfigured = status && status.configured === false;

  return (
    <div className="space-y-6">
      {notConfigured && (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Backup storage not configured</AlertTitle>
          <AlertDescription>
            Cloudflare R2 credentials (R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_ACCOUNT_ID or
            R2_ENDPOINT) are not set. Manual backups will fail until these are configured.
          </AlertDescription>
        </Alert>
      )}

      <Alert>
        <Info className="h-4 w-4" />
        <AlertTitle>How manual backups work</AlertTitle>
        <AlertDescription>
          Backups run automatically every day and finish on their own — the scheduled job keeps resuming until each
          backup completes. Triggering one here runs the same job immediately and streams it to
          Cloudflare R2 in resumable chunks — keep this tab open until it reports complete. Storage backups are
          incremental (only new or changed files are copied); database backups write a fresh timestamped schema snapshot and table dump.
        </AlertDescription>
      </Alert>

      {/* Storage backup */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HardDrive className="w-5 h-5" />
            Storage Backup
          </CardTitle>
          <CardDescription>
            Incrementally copies every Supabase Storage file to Cloudflare R2, preserving bucket and path structure.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-muted-foreground">
              {statusLoading ? 'Loading status…' : storageStatus.label}
            </div>
            <Button
              onClick={runStorage}
              disabled={running !== null}
              data-testid="button-run-storage-backup"
            >
              {running === 'storage' ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Backing up…
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 mr-2" />
                  Run Storage Backup
                </>
              )}
            </Button>
          </div>

          {storageProgress && (
            <div className="rounded-md border p-4 space-y-3" data-testid="progress-storage">
              <div className="flex items-center gap-2">
                {storageProgress.state === 'running' && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
                {storageProgress.state === 'done' && <CheckCircle2 className="w-4 h-4 text-green-600 dark:text-green-500" />}
                {storageProgress.state === 'error' && <AlertTriangle className="w-4 h-4 text-destructive" />}
                <span className="text-sm font-medium">
                  {storageProgress.state === 'running' && 'Backing up storage…'}
                  {storageProgress.state === 'done' && 'Storage backup complete'}
                  {storageProgress.state === 'error' && 'Storage backup failed'}
                </span>
              </div>
              {storageProgress.state === 'running' && <Progress value={null} className="h-2" />}
              <div className="flex flex-wrap gap-2">
                <Badge variant="secondary" data-testid="badge-storage-copied">{storageProgress.copied} copied</Badge>
                <Badge variant="secondary">{storageProgress.skipped} unchanged</Badge>
                <Badge variant="secondary">{formatBytes(storageProgress.bytes)}</Badge>
                {storageProgress.errored > 0 && (
                  <Badge variant="warning">{storageProgress.errored} errored</Badge>
                )}
              </div>
              {storageProgress.error && (
                <p className="text-sm text-destructive">{storageProgress.error}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Database backup */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database className="w-5 h-5" />
            Database Backup
          </CardTitle>
          <CardDescription>
            Writes a fresh, timestamped backup containing the database schema snapshot (tables, constraints, indexes,
            functions, triggers, and RLS policies) and compressed data dumps of every table to Cloudflare R2.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className={`text-sm ${databaseStatus.tone === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}
              data-testid="text-database-status"
            >
              {statusLoading ? 'Loading status…' : databaseStatus.label}
            </div>
            <Button
              onClick={runDatabase}
              disabled={running !== null}
              data-testid="button-run-database-backup"
            >
              {running === 'database' ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Backing up…
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 mr-2" />
                  Run Database Backup
                </>
              )}
            </Button>
          </div>

          {!statusLoading && databaseStatus.tone === 'error' && (databaseStatus.schemaError || databaseStatus.failedTables?.length > 0) && (
            <div className="rounded-md border border-destructive/50 p-4 space-y-3" data-testid="panel-database-backup-errors">
              {databaseStatus.schemaError && (
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-destructive" />
                    <span className="text-sm font-medium">Schema snapshot failed</span>
                  </div>
                  <p className="text-sm text-muted-foreground" data-testid="text-schema-error">
                    {databaseStatus.schemaError}
                  </p>
                </div>
              )}
              {databaseStatus.failedTables?.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-destructive" />
                    <span className="text-sm font-medium">Tables failing to back up</span>
                  </div>
                  <ul className="space-y-1">
                    {databaseStatus.failedTables.map((t, i) => (
                      <li key={t.table || i} className="text-sm" data-testid={`text-failed-table-${i}`}>
                        <span className="font-mono">{t.table || String(t)}</span>
                        {t.error && <span className="text-muted-foreground"> — {t.error}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-sm text-muted-foreground">
                This will be retried on the next run, but the same failure is likely until the underlying issue (permissions, corrupt data, or connectivity) is fixed.
              </p>
            </div>
          )}

          {databaseProgress && (
            <div className="rounded-md border p-4 space-y-3" data-testid="progress-database">
              <div className="flex items-center gap-2">
                {databaseProgress.state === 'running' && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
                {databaseProgress.state === 'done' && <CheckCircle2 className="w-4 h-4 text-green-600 dark:text-green-500" />}
                {databaseProgress.state === 'error' && <AlertTriangle className="w-4 h-4 text-destructive" />}
                <span className="text-sm font-medium">
                  {databaseProgress.state === 'running' && 'Backing up schema and tables…'}
                  {databaseProgress.state === 'done' && 'Database backup complete'}
                  {databaseProgress.state === 'error' && 'Database backup failed'}
                </span>
              </div>
              <Progress
                value={databaseProgress.totalTables > 0 ? Math.round((databaseProgress.dumped / databaseProgress.totalTables) * 100) : null}
                className="h-2"
              />
              <div className="flex flex-wrap gap-2">
                {databaseProgress.schemaState === 'ok' && (
                  <Badge variant="secondary" data-testid="badge-database-schema">Schema captured</Badge>
                )}
                {databaseProgress.schemaState === 'error' && (
                  <Badge variant="warning" data-testid="badge-database-schema">Schema failed</Badge>
                )}
                <Badge variant="secondary" data-testid="badge-database-tables">
                  {databaseProgress.dumped}{databaseProgress.totalTables > 0 ? ` / ${databaseProgress.totalTables}` : ''} tables
                </Badge>
                <Badge variant="secondary">{formatBytes(databaseProgress.bytes)}</Badge>
                {databaseProgress.errored > 0 && (
                  <Badge variant="warning">{databaseProgress.errored} errored</Badge>
                )}
              </div>
              {databaseProgress.error && (
                <p className="text-sm text-destructive">{databaseProgress.error}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
