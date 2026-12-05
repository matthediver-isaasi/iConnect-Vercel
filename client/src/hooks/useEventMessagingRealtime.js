import { useEffect, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { eventMessagingApi } from "@/lib/eventMessaging";

const RETRY_MS = [2000, 5000, 15000, 30000, 60000];

function statusOf(error) {
  return Number(error?.status || error?.statusCode || error?.response?.status || 0);
}

export default function useEventMessagingRealtime({ eventType, eventId, enabled = true, onSignal }) {
  const [state, setState] = useState("idle");
  const signalRef = useRef(onSignal);
  signalRef.current = onSignal;

  useEffect(() => {
    if (!enabled || !eventId || !eventType) {
      setState("idle");
      return undefined;
    }
    let stopped = false;
    let denied = false;
    let client;
    let channel;
    let retryTimer;
    let refreshTimer;
    let pollTimer;
    let signalTimer;
    let attempt = 0;
    let generation = 0;
    let token = "";
    let live = false;

    const foreground = () => document.visibilityState === "visible";
    const reconcile = () => {
      if (!stopped && foreground()) signalRef.current?.("reconcile");
    };
    const queueSignal = () => {
      clearTimeout(signalTimer);
      signalTimer = setTimeout(() => {
        signalTimer = null;
        if (!stopped && foreground()) signalRef.current?.("signal");
      }, 200);
    };
    const dropChannel = () => {
      if (channel && client) client.removeChannel(channel).catch(() => {});
      channel = null;
    };
    const schedulePoll = () => {
      clearTimeout(pollTimer);
      if (stopped || denied || !foreground()) return;
      pollTimer = setTimeout(() => {
        reconcile();
        schedulePoll();
      }, live ? 30000 : 5000);
    };
    const stopForAccess = () => {
      denied = true;
      live = false;
      setState("stopped");
      signalRef.current?.("access-denied");
      clearTimeout(retryTimer);
      clearTimeout(refreshTimer);
      clearTimeout(signalTimer);
      dropChannel();
      if (client) {
        client.realtime.disconnect();
        client.removeAllChannels().catch(() => {});
        client = null;
      }
      clearTimeout(pollTimer);
    };
    const scheduleRetry = () => {
      if (stopped || denied || retryTimer || !foreground()) return;
      setState("reconnecting");
      live = false;
      schedulePoll();
      const delay = RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)];
      retryTimer = setTimeout(() => {
        retryTimer = null;
        connect();
      }, delay);
    };
    const scheduleRefresh = (seconds) => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(async () => {
        if (stopped || denied || !foreground()) return;
        const refreshGeneration = generation;
        try {
          const fresh = await eventMessagingApi.realtimeToken({ eventType, eventId });
          if (stopped || denied || !foreground() || refreshGeneration !== generation) return;
          token = fresh.accessToken;
          await client?.realtime.setAuth(token);
          scheduleRefresh(fresh.refreshAfterSeconds);
        } catch (error) {
          if (stopped || !foreground() || refreshGeneration !== generation) return;
          if ([401, 403].includes(statusOf(error))) stopForAccess();
          else scheduleRetry();
        }
      }, Math.max(15, Number(seconds) || 60) * 1000);
    };
    async function connect() {
      if (stopped || denied || !foreground()) {
        if (!denied) setState("reconnecting");
        return;
      }
      const myGeneration = ++generation;
      dropChannel();
      setState("reconnecting");
      try {
        const session = await eventMessagingApi.realtimeToken({ eventType, eventId });
        if (stopped || denied || myGeneration !== generation) return;
        token = session.accessToken;
        if (!client) {
          client = createClient(session.supabaseUrl, session.apiKey, {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
            realtime: { params: { eventsPerSecond: 10 } },
          });
        }
        await client.realtime.setAuth(token);
        const { schema, table, event, filter } = session.subscription;
        channel = client.channel(`event-messaging-staff:${eventType}:${eventId}:${myGeneration}`)
          .on("postgres_changes", { schema, table, event, filter }, queueSignal)
          .subscribe((status) => {
            if (stopped || denied || myGeneration !== generation) return;
            if (status === "SUBSCRIBED") {
              clearTimeout(retryTimer);
              retryTimer = null;
              attempt = 0;
              live = true;
              setState("live");
              reconcile();
              schedulePoll();
            } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
              live = false;
              setState("reconnecting");
              schedulePoll();
              scheduleRetry();
            }
          });
        scheduleRefresh(session.refreshAfterSeconds);
      } catch (error) {
        if (stopped || myGeneration !== generation) return;
        if ([401, 403].includes(statusOf(error))) stopForAccess();
        else {
          setState("reconnecting");
          scheduleRetry();
        }
      }
    }
    const onVisibility = () => {
      if (!foreground()) {
        generation += 1;
        live = false;
        clearTimeout(pollTimer);
        clearTimeout(retryTimer);
        retryTimer = null;
        clearTimeout(refreshTimer);
        clearTimeout(signalTimer);
        dropChannel();
        client?.realtime.disconnect();
        setState("paused");
        return;
      }
      reconcile();
      schedulePoll();
      if (!channel && !retryTimer && !denied) connect();
    };
    document.addEventListener("visibilitychange", onVisibility);
    setState("reconnecting");
    connect();
    schedulePoll();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(retryTimer);
      clearTimeout(refreshTimer);
      clearTimeout(pollTimer);
      clearTimeout(signalTimer);
      dropChannel();
      if (client) {
        client.removeAllChannels().catch(() => {});
        client.realtime.disconnect();
      }
    };
  }, [eventType, eventId, enabled]);

  return { connectionState: state };
}
