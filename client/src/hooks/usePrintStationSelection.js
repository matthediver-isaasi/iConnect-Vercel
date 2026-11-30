import { useCallback, useEffect, useRef, useState } from "react";
import { checkinPrintApi, readRememberedStation, rememberStation } from "@/lib/printStations";
import { usePrintRealtime } from "@/hooks/usePrintRealtime";

// Polling is the fallback: fast while live updates are unavailable, slow
// (to catch heartbeat-age changes such as a hub going offline) while live.
const STATION_REFRESH_MS = 10000;
const STATION_REFRESH_LIVE_MS = 60000;

/**
 * Badge-printing settings + stations for one event, with the station this
 * device/session chose. Station/settings changes arrive over live print
 * updates; `onJobSignal(signals)` receives print-job changes for the event so
 * the screen can refresh its badge status. `state`: idle | loading | ready | error.
 */
export function usePrintStationSelection({ tenantId, eventType, eventId, onJobSignal }) {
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

  const onJobSignalRef = useRef(onJobSignal);
  onJobSignalRef.current = onJobSignal;
  const { live } = usePrintRealtime({
    source: "checkin",
    eventType,
    eventId,
    enabled: !!eventId && !!eventType,
    onSignal: (signals) => {
      const resync = signals.some((s) => s.kind === "resync");
      if (resync || signals.some((s) => s.kind === "station" || s.kind === "settings")) load({ quiet: true });
      const jobs = signals.filter((s) => s.kind === "job" || s.kind === "resync");
      if (jobs.length) onJobSignalRef.current?.(jobs);
    },
  });

  useEffect(() => {
    if (!eventId || !eventType) return undefined;
    load();
  }, [eventId, eventType, load]);

  useEffect(() => {
    if (!eventId || !eventType) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load({ quiet: true });
    }, live ? STATION_REFRESH_LIVE_MS : STATION_REFRESH_MS);
    return () => clearInterval(timer);
  }, [eventId, eventType, load, live]);

  const station = config?.stations.find((s) => s.id === selectedId) || null;

  const selectStation = useCallback((next) => {
    setSelectedId(next?.id || null);
    rememberStation(tenantId, eventType, eventId, next);
  }, [tenantId, eventType, eventId]);

  return { state, config, station, selectedId, selectStation, reload: load, live };
}
