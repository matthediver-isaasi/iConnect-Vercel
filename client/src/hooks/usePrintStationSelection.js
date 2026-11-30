import { useCallback, useEffect, useRef, useState } from "react";
import { checkinPrintApi, readRememberedStation, rememberStation } from "@/lib/printStations";

const STATION_REFRESH_MS = 10000;

/**
 * Badge-printing settings + stations for one event, with the station this
 * device/session chose. Station status refreshes on a timer (print data is
 * not available over realtime). `state`: idle | loading | ready | error.
 */
export function usePrintStationSelection({ tenantId, eventType, eventId }) {
  const [state, setState] = useState("idle");
  const [config, setConfig] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const loadedOnce = useRef(false);

  useEffect(() => {
    loadedOnce.current = false;
    setConfig(null);
    if (!eventId || !eventType) {
      setState("idle");
      setSelectedId(null);
      return;
    }
    setState("loading");
    setSelectedId(readRememberedStation(tenantId, eventType, eventId)?.id || null);
  }, [tenantId, eventType, eventId]);

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!eventId || !eventType) return;
    if (!quiet) setState("loading");
    try {
      const next = await checkinPrintApi.config(eventId, eventType);
      setConfig(next);
      loadedOnce.current = true;
      setState("ready");
    } catch {
      // A failed background refresh keeps the last good data.
      if (!loadedOnce.current) setState("error");
    }
  }, [eventId, eventType]);

  useEffect(() => {
    if (!eventId || !eventType) return undefined;
    load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load({ quiet: true });
    }, STATION_REFRESH_MS);
    return () => clearInterval(timer);
  }, [eventId, eventType, load]);

  const station = config?.stations.find((s) => s.id === selectedId) || null;

  const selectStation = useCallback((next) => {
    setSelectedId(next?.id || null);
    rememberStation(tenantId, eventType, eventId, next);
  }, [tenantId, eventType, eventId]);

  return { state, config, station, selectedId, selectStation, reload: load };
}
