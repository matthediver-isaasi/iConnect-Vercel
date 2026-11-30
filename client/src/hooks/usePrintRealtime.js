import { useEffect, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { checkinPrintApi, printStationsAdminApi } from "@/lib/printStations";

const SIGNAL_DEBOUNCE_MS = 200;
const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000, 60000];

/**
 * Live badge-print updates for one event. The API issues a short-lived token
 * (after its own tenant + capability check) whose database role can only see
 * ids-only print_staff_signal rows for this tenant and event. Each signal just
 * tells the screen to reload through the normal APIs, so callers keep a slow
 * polling fallback for when `live` is false or a message is missed.
 *
 * `source`: "checkin" (events.event-checkin) or "admin" (events.print-stations).
 * `onSignal(signals)` receives a debounced batch of { kind, print_station_id,
 * print_job_id } rows; a `{ kind: "resync" }` entry is sent whenever the
 * channel (re)connects, because changes may have been missed while offline.
 */
export function usePrintRealtime({ source = "checkin", eventType, eventId, enabled = true, onSignal }) {
  const [live, setLive] = useState(false);
  const onSignalRef = useRef(onSignal);
  onSignalRef.current = onSignal;

  useEffect(() => {
    setLive(false);
    if (!enabled || !eventId || !eventType) return undefined;
    const fetchSession = source === "admin" ? printStationsAdminApi.realtimeToken : checkinPrintApi.realtimeToken;

    let stopped = false;
    let client = null;
    let channel = null;
    let token = null;
    let attempt = 0;
    let generation = 0;
    let retryTimer = null;
    let refreshTimer = null;
    let flushTimer = null;
    let pending = [];

    const flush = () => {
      flushTimer = null;
      const batch = pending;
      pending = [];
      if (stopped || !batch.length) return;
      try { onSignalRef.current?.(batch); } catch (err) { console.warn("[usePrintRealtime] onSignal threw:", err); }
    };
    const queue = (signal) => {
      pending.push(signal);
      if (!flushTimer) flushTimer = setTimeout(flush, SIGNAL_DEBOUNCE_MS);
    };

    const dropChannel = () => {
      if (channel && client) client.removeChannel(channel).catch(() => {});
      channel = null;
    };

    const scheduleRetry = () => {
      if (stopped || retryTimer) return;
      const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
      attempt += 1;
      retryTimer = setTimeout(() => { retryTimer = null; connect(); }, delay);
    };

    const scheduleRefresh = (seconds) => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(async () => {
        if (stopped) return;
        try {
          const next = await fetchSession(eventType, eventId);
          if (stopped) return;
          token = next.accessToken;
          await client?.realtime.setAuth();
          scheduleRefresh(next.refreshAfterSeconds);
        } catch {
          // Token expiry closes the channel, which reconnects with a fresh token.
          if (!stopped) scheduleRefresh(30);
        }
      }, Math.max(15, Number(seconds) || 60) * 1000);
    };

    async function connect() {
      if (stopped) return;
      const myGeneration = ++generation;
      dropChannel();
      let session;
      try {
        session = await fetchSession(eventType, eventId);
      } catch (err) {
        if (stopped) return;
        // Not configured / not permitted / unknown event: polling only.
        if (err?.code === "REALTIME_UNAVAILABLE" || [400, 401, 403, 404].includes(err?.status)) return;
        scheduleRetry();
        return;
      }
      if (stopped || myGeneration !== generation) return;
      token = session.accessToken;
      if (!client) {
        client = createClient(session.supabaseUrl, session.apiKey, {
          accessToken: async () => token,
          realtime: { params: { eventsPerSecond: 10 } },
        });
      } else {
        await client.realtime.setAuth().catch(() => {});
      }
      const { schema, table, event, filter } = session.subscription;
      channel = client
        .channel(`print-staff:${eventType}:${eventId}:${myGeneration}`)
        .on("postgres_changes", { schema, table, event, filter }, (payload) => {
          const row = payload?.new || {};
          queue({ kind: row.kind, print_station_id: row.print_station_id || null, print_job_id: row.print_job_id || null });
        })
        .subscribe((status) => {
          if (stopped || myGeneration !== generation) return;
          if (status === "SUBSCRIBED") {
            attempt = 0;
            setLive(true);
            queue({ kind: "resync" });
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            setLive(false);
            scheduleRetry();
          }
        });
      scheduleRefresh(session.refreshAfterSeconds);
    }

    connect();

    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearTimeout(refreshTimer);
      clearTimeout(flushTimer);
      if (client) {
        client.removeAllChannels().catch(() => {});
        client.realtime.disconnect();
      }
    };
  }, [source, eventType, eventId, enabled]);

  return { live };
}

export default usePrintRealtime;
