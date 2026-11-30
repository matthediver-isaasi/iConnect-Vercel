import { useCallback, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/context/AuthContext';
import { ApiError, getPrintStations } from '@/lib/api';
import {
  loadStationSelection,
  saveStationSelection,
  type StoredStationSelection,
} from '@/lib/storage';
import type { PrintConfigState } from '@/lib/printStation';
import type { EventType, PrintStation } from '@/types';

/** Station status refresh while a picker or the scanner is visible. */
export const STATION_POLL_INTERVAL_MS = 10_000;

export function printStationsQueryKey(tenantId: string | undefined, eventType: EventType, eventId: string) {
  return ['print-stations', tenantId ?? 'none', eventType, eventId] as const;
}

/**
 * Badge-printing configuration for one event plus this device's remembered
 * station. `config === null` (after loading) means printing is unavailable or
 * disabled for the event and every print UI should stay hidden.
 */
export function usePrintStations(eventId: string, eventType: EventType, options: { poll?: boolean } = {}) {
  const { token, tenant, handleUnauthorized } = useAuth();
  const queryClient = useQueryClient();
  const tenantId = tenant?.id ?? '';
  const queryKey = printStationsQueryKey(tenant?.id, eventType, eventId);

  const query = useQuery({
    queryKey,
    queryFn: async () => {
      try {
        return await getPrintStations(token!, { eventId, eventType });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) handleUnauthorized();
        throw err;
      }
    },
    enabled: !!token,
    // Poll while printing is configured, and keep retrying after a failed
    // first load so a paused scanner recovers by itself.
    refetchInterval: (q) =>
      options.poll && (q.state.data || q.state.status === 'error') ? STATION_POLL_INTERVAL_MS : false,
  });

  const [selection, setSelection] = useState<StoredStationSelection | null>(null);
  const [selectionLoaded, setSelectionLoaded] = useState(false);

  // Re-read on focus so a change made on the picker is visible on return.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      if (!tenantId) {
        setSelectionLoaded(true);
        return undefined;
      }
      void loadStationSelection(tenantId, eventType, eventId).then((stored) => {
        if (cancelled) return;
        setSelection(stored);
        setSelectionLoaded(true);
      });
      return () => {
        cancelled = true;
      };
    }, [tenantId, eventType, eventId])
  );

  const select = useCallback(
    async (st: PrintStation | null) => {
      const next = st ? { stationId: st.id, stationName: st.name } : null;
      setSelection(next);
      if (tenantId) await saveStationSelection(tenantId, eventType, eventId, next);
    },
    [tenantId, eventType, eventId]
  );

  const config = query.data ?? null;
  const station: PrintStation | null =
    (selection && config?.stations.find((s) => s.id === selection.stationId)) || null;
  /** A remembered station that is no longer enabled for this event. */
  const selectionUnavailable = !!selection && !!config && !station;

  // Cached data survives a failed refetch, so only a never-loaded query is
  // "error" (unknown settings), distinct from a confirmed null config.
  const state: PrintConfigState =
    query.data !== undefined ? (selectionLoaded ? 'ready' : 'loading') : query.isError ? 'error' : 'loading';

  return {
    config,
    state,
    isLoading: query.isLoading || !selectionLoaded,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
    invalidate: () => queryClient.invalidateQueries({ queryKey }),
    selection,
    station,
    selectionUnavailable,
    select,
  };
}
