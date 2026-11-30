import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { ApiError, getPrintJob } from '@/lib/api';
import { isJobPending } from '@/lib/printStation';
import type { PrintJob } from '@/types';

/** How often an unfinished badge job is re-checked. */
export const PRINT_JOB_POLL_INTERVAL_MS = 2_000;
/** Stop automatic polling after this long; staff can still refresh manually. */
export const PRINT_JOB_POLL_LIMIT_MS = 3 * 60_000;

/**
 * Tracks one badge job and polls its lightweight status endpoint while the
 * job is unfinished. Polling failures only set `pollError`; they never touch
 * the check-in result held by the caller.
 */
export function useBadgeJob() {
  const { token, handleUnauthorized } = useAuth();
  const [job, setJobState] = useState<PrintJob | null>(null);
  const [pollError, setPollError] = useState(false);
  const [stale, setStale] = useState(false);
  // Bumped by refresh() to restart automatic polling after it timed out.
  const [pollEpoch, setPollEpoch] = useState(0);
  const jobRef = useRef<PrintJob | null>(null);

  const setJob = useCallback((next: PrintJob | null) => {
    jobRef.current = next;
    setJobState(next);
    setPollError(false);
    setStale(false);
  }, []);

  const fetchOnce = useCallback(
    async (signal?: AbortSignal) => {
      const current = jobRef.current;
      if (!current || !token) return;
      try {
        const next = await getPrintJob(token, current.id, signal);
        // Ignore late answers for a job that has since been replaced.
        if (jobRef.current?.id !== current.id) return;
        jobRef.current = next;
        setJobState(next);
        setPollError(false);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof ApiError && err.status === 401) handleUnauthorized();
        setPollError(true);
      }
    },
    [token, handleUnauthorized]
  );

  const pending = isJobPending(job);
  const jobId = job?.id;

  useEffect(() => {
    if (!jobId || !pending) return undefined;
    const controller = new AbortController();
    const startedAt = Date.now();
    let inFlight = false;
    const timer = setInterval(() => {
      if (Date.now() - startedAt > PRINT_JOB_POLL_LIMIT_MS) {
        clearInterval(timer);
        setStale(true);
        return;
      }
      if (inFlight) return;
      inFlight = true;
      void fetchOnce(controller.signal).finally(() => {
        inFlight = false;
      });
    }, PRINT_JOB_POLL_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [jobId, pending, fetchOnce, pollEpoch]);

  const refresh = useCallback(async () => {
    setStale(false);
    setPollEpoch((n) => n + 1);
    await fetchOnce();
  }, [fetchOnce]);

  return { job, setJob, pollError, stale, refresh };
}
