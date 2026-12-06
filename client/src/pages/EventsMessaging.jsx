import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, BookOpenText, Check, CircleHelp, Inbox, MessageCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import EventCheckInEventPicker from "@/components/events/EventCheckInEventPicker";
import { eventMessagingApi } from "@/lib/eventMessaging";
import useEventMessagingRealtime from "@/hooks/useEventMessagingRealtime";
import ThreadList from "@/components/event-messaging/ThreadList";
import ConversationPane from "@/components/event-messaging/ConversationPane";
import SavedAnswersPanel from "@/components/event-messaging/SavedAnswersPanel";

function apiStatus(error) {
  return Number(error?.status || error?.statusCode || error?.response?.status || 0);
}
function eventKey(event) {
  return `${event.type || event.eventType || "simple"}:${event.id}`;
}
function mergeMessages(current, incoming) {
  const byId = new Map(current.map(message => [message.id, message]));
  incoming.forEach(message => byId.set(message.id, message));
  return [...byId.values()].sort((a, b) => Number(a.sequence) - Number(b.sequence));
}
function Callout({ title, detail, action, onAction, tone = "error" }) {
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between ${
      tone === "error" ? "border-destructive/30 bg-destructive/[0.045]" : "border-border bg-muted/40"
    }`}>
      <div className="flex items-start gap-3">
        <AlertCircle className={`mt-0.5 h-4 w-4 shrink-0 ${tone === "error" ? "text-destructive" : "text-muted-foreground"}`} />
        <div><p className="text-sm font-semibold">{title}</p><p className="mt-1 text-sm text-muted-foreground">{detail}</p></div>
      </div>
      {action && <Button type="button" variant="outline" size="sm" onClick={onAction}><RefreshCw className="mr-2 h-3.5 w-3.5" />{action}</Button>}
    </div>
  );
}

export default function EventsMessaging() {
  const [capability, setCapability] = useState("loading");
  const [endChatV1, setEndChatV1] = useState(false);
  const [capabilityError, setCapabilityError] = useState("");
  const [events, setEvents] = useState([]);
  const [eventsState, setEventsState] = useState("idle");
  const [eventsError, setEventsError] = useState("");
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [summary, setSummary] = useState(null);
  const [summaryError, setSummaryError] = useState("");
  const [threads, setThreads] = useState([]);
  const [threadCursor, setThreadCursor] = useState(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState("");
  const [search, setSearch] = useState("");
  const [activeThread, setActiveThread] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messageCursor, setMessageCursor] = useState(null);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [messageError, setMessageError] = useState("");
  const [draft, setDraft] = useState("");
  const [drafts, setDrafts] = useState({});
  const [sendIntents, setSendIntents] = useState({});
  const [sendBusy, setSendBusy] = useState(false);
  const [endChatBusy, setEndChatBusy] = useState(false);
  const [endChatError, setEndChatError] = useState("");
  const [readThroughByThread, setReadThroughByThread] = useState({});
  const [sendScrollKey, setSendScrollKey] = useState(0);
  const [mobileConversation, setMobileConversation] = useState(false);
  const [savedAnswersOpen, setSavedAnswersOpen] = useState(false);
  const [readerAtBottom, setReaderAtBottom] = useState(true);
  const [foregroundRevision, setForegroundRevision] = useState(0);
  const threadSeq = useRef(0);
  const messageSeq = useRef(0);
  const scopeKey = selectedEvent ? eventKey(selectedEvent) : "";
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const activeThreadRef = useRef(activeThread);
  activeThreadRef.current = activeThread;
  const refreshRef = useRef(null);
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const reconcileBusy = useRef(false);
  const reconcileQueued = useRef(false);
  const sendIntent = activeThread ? sendIntents[activeThread.id] || null : null;
  const setSendIntent = (value, threadId = activeThread?.id) => {
    if (!threadId) return;
    setSendIntents(current => {
      const next = typeof value === "function" ? value(current[threadId] || null) : value;
      const copy = { ...current };
      if (next) copy[threadId] = next;
      else delete copy[threadId];
      return copy;
    });
  };

  const loadCapability = useCallback(async () => {
    setCapability("loading");
    setCapabilityError("");
    try {
      const result = await eventMessagingApi.capabilities();
      setEndChatV1(result?.endChatV1 === true);
      if (result?.eventMessagingV1 !== true) {
        setCapability("unavailable");
      } else if (result?.canStaff !== true) {
        setCapability("denied");
      } else {
        setCapability("ready");
      }
    } catch (error) {
      setCapability("error");
      setCapabilityError(error?.message || "The service could not be reached.");
    }
  }, []);
  useEffect(() => { loadCapability(); }, [loadCapability]);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible") setForegroundRevision(value => value + 1);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const loadEvents = useCallback(async () => {
    setEventsState("loading");
    setEventsError("");
    try {
      const result = await eventMessagingApi.events();
      if (!Array.isArray(result)) throw new Error("The event list response was incomplete.");
      setEvents(result);
      setEventsState("ready");
    } catch (error) {
      setEventsState("error");
      setEventsError(error?.message || "Events could not be loaded.");
      if ([401, 403].includes(apiStatus(error))) setCapability("denied");
    }
  }, []);
  useEffect(() => { if (capability === "ready") loadEvents(); }, [capability, loadEvents]);

  const loadSummary = useCallback(async (event = selectedEvent) => {
    if (!event) return;
    const key = eventKey(event);
    try {
      const next = await eventMessagingApi.summary({ eventId: event.id, eventType: event.type || event.eventType || "simple" });
      if (scopeRef.current !== key) return;
      setSummary(next);
      setSummaryError("");
    } catch (error) {
      if (scopeRef.current !== key) return;
      setSummaryError(error?.message || "Counts could not be refreshed.");
      if ([401, 403].includes(apiStatus(error))) setCapability("denied");
    }
  }, [selectedEvent]);

  const loadThreadPage = useCallback(async ({ cursor = null, replace = false, preserveDepth = false, searchTerm = search } = {}) => {
    if (!selectedEvent) return;
    const key = eventKey(selectedEvent);
    const seq = ++threadSeq.current;
    setThreadLoading(true);
    setThreadError("");
    try {
      const pages = preserveDepth ? Math.max(1, Math.ceil(threadsRef.current.length / 50)) : 1;
      let result, next = [], pageCursor = cursor;
      for (let page = 0; page < pages; page++) {
        result = await eventMessagingApi.threads({
          eventId: selectedEvent.id,
          eventType: selectedEvent.type || selectedEvent.eventType || "simple",
          ...(pageCursor ? { cursor: pageCursor } : {}),
          ...(searchTerm.trim() ? { search: searchTerm.trim() } : {}),
        });
        if (seq !== threadSeq.current || scopeRef.current !== key) return;
        if (!Array.isArray(result?.threads)) throw new Error("The conversation list response was incomplete.");
        next = [...next, ...result.threads.filter(item => !next.some(old => old.id === item.id))];
        if (!result.nextCursor) break;
        if (result.nextCursor === pageCursor) throw new Error("The conversation page did not advance.");
        pageCursor = result.nextCursor;
      }
      setThreads(current => replace ? next : [...current, ...next.filter(item => !current.some(old => old.id === item.id))]);
      setThreadCursor(result?.nextCursor || null);
      if (result?.summary) setSummary(result.summary);
      setSummaryError("");
    } catch (error) {
      if (seq !== threadSeq.current || scopeRef.current !== key) return;
      setThreadError(error?.message || "Conversations could not be loaded.");
      if ([401, 403].includes(apiStatus(error))) setCapability("denied");
    } finally {
      if (seq === threadSeq.current && scopeRef.current === key) setThreadLoading(false);
    }
  }, [selectedEvent, search]);

  const loadMessages = useCallback(async (thread, { cursor = null, history = false } = {}) => {
    if (!thread || activeThreadRef.current?.id !== thread.id) return;
    const seq = ++messageSeq.current;
    if (history) setHistoryLoading(true);
    else setMessagesLoading(true);
    setMessageError("");
    try {
      const result = await eventMessagingApi.messages({
        threadId: thread.id,
        eventId: thread.eventId || selectedEvent?.id,
        eventType: thread.eventType || selectedEvent?.type || selectedEvent?.eventType || "simple",
        ...(cursor ? { cursor } : {}),
      });
      if (seq !== messageSeq.current || activeThreadRef.current?.id !== thread.id) return;
      const page = Array.isArray(result?.messages) ? result.messages : [];
      setMessages(current => mergeMessages(current, page));
      setMessageCursor(result?.nextCursor || null);
      if (result?.thread) {
        setActiveThread(current => current?.id === thread.id ? { ...current, ...result.thread } : current);
      }
    } catch (error) {
      if (seq !== messageSeq.current) return;
      setMessageError(error?.message || "Message history could not be loaded.");
      if ([401, 403].includes(apiStatus(error))) setCapability("denied");
    } finally {
      if (seq === messageSeq.current) {
        setMessagesLoading(false);
        setHistoryLoading(false);
      }
    }
  }, [selectedEvent]);

  const catchUpMessages = useCallback(async thread => {
    if (!thread || activeThreadRef.current?.id !== thread.id) return;
    let afterSequence = Math.max(0, ...messagesRef.current.filter(message => message.threadId === thread.id).map(message => Number(message.sequence) || 0));
    let guard = 0;
    try {
      while (guard++ < 20 && activeThreadRef.current?.id === thread.id) {
        const result = await eventMessagingApi.messages({
          threadId: thread.id,
          eventId: thread.eventId || selectedEvent?.id,
          eventType: thread.eventType || selectedEvent?.type || selectedEvent?.eventType || "simple",
          afterSequence,
        });
        if (activeThreadRef.current?.id !== thread.id) return;
        const page = Array.isArray(result?.messages) ? result.messages : [];
        if (page.length) {
          setMessages(current => mergeMessages(current, page));
          afterSequence = Math.max(afterSequence, ...page.map(message => Number(message.sequence) || 0));
        }
        if (result?.thread) setActiveThread(current => current?.id === thread.id ? { ...current, ...result.thread } : current);
        if (result?.nextAfterSequence == null || result?.nextAfterSequence === "") break;
        afterSequence = Number(result.nextAfterSequence) || afterSequence;
      }
    } catch (error) {
      if (activeThreadRef.current?.id !== thread.id) return;
      setMessageError(error?.message || "New messages could not be synchronized.");
      if ([401, 403].includes(apiStatus(error))) setCapability("denied");
    }
  }, [selectedEvent]);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const reconcile = useCallback(async () => {
    if (capability !== "ready" || !selectedEvent || document.visibilityState !== "visible") return;
    if (reconcileBusy.current) {
      reconcileQueued.current = true;
      return;
    }
    reconcileBusy.current = true;
    try {
      await Promise.all([
        loadSummary(selectedEvent),
        loadThreadPage({ replace: true, preserveDepth: true, cursor: null, searchTerm: search }),
        activeThreadRef.current ? catchUpMessages(activeThreadRef.current) : Promise.resolve(),
      ]);
    } finally {
      reconcileBusy.current = false;
      if (reconcileQueued.current) {
        reconcileQueued.current = false;
        refreshRef.current?.();
      }
    }
  }, [capability, selectedEvent, loadSummary, loadThreadPage, search, catchUpMessages]);
  refreshRef.current = reconcile;
  const { connectionState } = useEventMessagingRealtime({
    eventType: selectedEvent?.type || selectedEvent?.eventType,
    eventId: selectedEvent?.id,
    enabled: capability === "ready" && !!selectedEvent,
    onSignal: reason => {
      if (reason === "access-denied") setCapability("denied");
      else refreshRef.current?.();
    },
  });

  useEffect(() => {
    threadSeq.current += 1;
    messageSeq.current += 1;
    if (!selectedEvent) return;
    setSummary(null);
    setSummaryError("");
    setThreads([]);
    setThreadCursor(null);
    setActiveThread(null);
    setMessages([]);
    setDraft("");
    setMobileConversation(false);
    setSavedAnswersOpen(false);
    loadSummary(selectedEvent);
    loadThreadPage({ replace: true, searchTerm: "" });
  // Event selection intentionally resets the inbox and then performs initial loads.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);
  useEffect(() => {
    if (!selectedEvent || capability !== "ready") return;
    const timer = window.setTimeout(() => loadThreadPage({ replace: true, searchTerm: search }), 250);
    return () => window.clearTimeout(timer);
  }, [search, selectedEvent, capability, loadThreadPage]);
  useEffect(() => {
    if (!activeThread) return;
    setMessages([]);
    setMessageCursor(null);
    setMessageError("");
    setDraft(drafts[activeThread.id] || "");
    loadMessages(activeThread);
  // Do not make a live thread-list refresh reset messages or draft.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeThread?.id]);

  const highestLoaded = useMemo(() => Math.max(0, ...messages.map(item => Number(item.sequence) || 0)), [messages]);
  useEffect(() => {
    const conversationVisible = mobileConversation || window.matchMedia("(min-width: 768px)").matches;
    if (capability !== "ready" || !activeThread || !highestLoaded || !readerAtBottom || document.visibilityState !== "visible" || !conversationVisible) return undefined;
    const thread = activeThread;
    const timer = window.setTimeout(async () => {
      const visibleNow = mobileConversation || window.matchMedia("(min-width: 768px)").matches;
      if (document.visibilityState !== "visible" || !visibleNow || activeThreadRef.current?.id !== thread.id) return;
      try {
        const result = await eventMessagingApi.read({
          threadId: thread.id, eventId: thread.eventId || selectedEvent.id,
          eventType: thread.eventType || selectedEvent.type || selectedEvent.eventType || "simple",
          throughSequence: highestLoaded,
        });
        if (activeThreadRef.current?.id !== thread.id) return;
        setThreads(current => current.map(item => item.id === thread.id
          ? { ...item, unread: Number(item.lastSequence) > result.readThrough } : item));
        setActiveThread(current => current?.id === thread.id
          ? { ...current, unread: Number(current.lastSequence) > result.readThrough } : current);
        setReadThroughByThread(current => ({ ...current, [thread.id]: Math.max(Number(current[thread.id]) || 0, Number(result.readThrough) || 0) }));
        loadSummary(selectedEvent);
      } catch (error) {
        if (activeThreadRef.current?.id !== thread.id) return;
        setMessageError(error?.message || "Read status could not be updated.");
        if ([401, 403].includes(apiStatus(error))) setCapability("denied");
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [capability, activeThread?.id, highestLoaded, selectedEvent, loadSummary, mobileConversation, foregroundRevision, readerAtBottom]);

  const selectEvent = (id, type) => {
    const event = events.find(row => String(row.id) === String(id) && (!type || (row.type || row.eventType || "simple") === type))
      || events.find(row => String(row.id) === String(id));
    if (event) setSelectedEvent(event);
  };
  const changeDraft = text => {
    setDraft(text);
    if (activeThread) setDrafts(current => ({ ...current, [activeThread.id]: text }));
  };
  const sendMessage = async () => {
    if (!activeThread || sendBusy || endChatBusy) return;
    let intent = sendIntent;
    if (!intent) {
      const text = draft.trim();
      if (!text || text.length > 4000) return;
      intent = { text, clientMessageId: crypto.randomUUID(), threadId: activeThread.id, error: "" };
      setSendIntent(intent);
    }
    if (intent.threadId !== activeThread.id) return;
    setSendBusy(true);
    setMessageError("");
    try {
      const result = await eventMessagingApi.send({
        eventId: selectedEvent.id,
        eventType: selectedEvent.type || selectedEvent.eventType || "simple",
        threadId: activeThread.id,
        text: intent.text,
        clientMessageId: intent.clientMessageId,
      });
      if (activeThreadRef.current?.id !== activeThread.id) {
        setSendIntent(current => current?.clientMessageId === intent.clientMessageId ? null : current);
        setDrafts(current => ({ ...current, [activeThread.id]: current[activeThread.id]?.trim() === intent.text ? "" : current[activeThread.id] }));
        await Promise.all([loadSummary(selectedEvent), loadThreadPage({ replace: true })]);
        return;
      }
      if (result?.message) setMessages(current => mergeMessages(current, [result.message]));
      setSendScrollKey(value => value + 1);
      setSendIntent(null);
      setDraft(current => current.trim() === intent.text ? "" : current);
      setDrafts(current => ({ ...current, [activeThread.id]: current[activeThread.id]?.trim() === intent.text ? "" : current[activeThread.id] }));
      await Promise.all([loadSummary(selectedEvent), loadThreadPage({ replace: true })]);
    } catch (error) {
      setSendIntent({ ...intent, error: error?.message || "Message could not be sent." });
      if (activeThreadRef.current?.id === activeThread.id) setMessageError(error?.message || "Message could not be sent.");
      if ([401, 403].includes(apiStatus(error))) setCapability("denied");
    } finally {
      setSendBusy(false);
    }
  };
  const retrySend = () => {
    if (!sendIntent || sendBusy || endChatBusy) return;
    setSendIntent({ ...sendIntent, error: "" });
    sendMessage();
  };
  const chooseThread = thread => {
    setMobileConversation(true);
    if (activeThread?.id !== thread.id) {
      setEndChatError("");
      messageSeq.current += 1;
      setMessages([]);
      setMessageCursor(null);
      setDraft(drafts[thread.id] || "");
      setActiveThread(thread);
    }
  };
  const endChat = async () => {
    const thread = activeThread;
    const event = selectedEvent;
    if (!thread || !event || endChatBusy || sendBusy || sendIntent || !endChatV1) return;
    const latestConfirmed = [...messages].reverse().find(message => !message.pending && !message.failed);
    const throughSequence = Number(latestConfirmed?.sequence);
    if (!throughSequence || throughSequence !== Number(thread.lastSequence)
      || latestConfirmed?.sender?.role !== "delegate"
      || Number(readThroughByThread[thread.id] || 0) < throughSequence
      || messagesLoading || historyLoading) return;
    const scope = eventKey(event);
    setEndChatBusy(true);
    setEndChatError("");
    try {
      const result = await eventMessagingApi.endChat({
        eventId: event.id,
        eventType: event.type || event.eventType || "simple",
        threadId: thread.id,
        throughSequence,
      });
      if (scopeRef.current !== scope || activeThreadRef.current?.id !== thread.id) return;
      if (result?.ended !== true || !result.thread?.resolution || result.thread.needsReply !== false) {
        throw new Error("The chat could not be confirmed as ended. Review the latest conversation and try again.");
      }
      setActiveThread(current => current?.id === thread.id ? { ...current, ...result.thread } : current);
      setThreads(current => current.map(item => item.id === thread.id ? { ...item, ...result.thread } : item));
      await refreshRef.current?.();
    } catch (error) {
      if (scopeRef.current !== scope || activeThreadRef.current?.id !== thread.id) return;
      const code = error?.code || error?.data?.code || error?.response?.data?.code || error?.body?.code || error?.body?.error?.code;
      if (code === "EVENT_MESSAGING_CHAT_CHANGED") {
        setEndChatError("A new message arrived before this chat could be ended. The latest conversation is being refreshed—review it before trying again.");
        await refreshRef.current?.();
      } else {
        setEndChatError(`${error?.message || "Chat could not be ended."} Your draft is preserved; review the conversation and try again.`);
      }
      if ([401, 403].includes(apiStatus(error))) setCapability("denied");
    } finally {
      setEndChatBusy(false);
    }
  };
  const visibleMessages = useMemo(() => {
    if (!sendIntent || !activeThread || sendIntent.threadId !== activeThread.id) return messages;
    const exists = messages.some(message => message.clientMessageId === sendIntent.clientMessageId);
    if (exists) return messages;
    const maxSequence = Math.max(0, ...messages.map(message => Number(message.sequence) || 0));
    return [...messages, {
      id: `pending-${sendIntent.clientMessageId}`,
      clientMessageId: sendIntent.clientMessageId,
      sequence: maxSequence + 0.5,
      text: sendIntent.text,
      sender: { role: "staff", name: "You" },
      createdAt: new Date().toISOString(),
      pending: !sendIntent.error,
      failed: !!sendIntent.error,
    }];
  }, [messages, sendIntent, activeThread]);

  if (capability === "loading") return <main className="mx-auto w-full max-w-6xl px-4 py-8 md:px-8"><div className="space-y-4"><div className="h-9 w-64 animate-pulse rounded bg-muted" /><div className="h-52 animate-pulse rounded-xl bg-muted" /></div></main>;
  if (capability !== "ready") {
    const unavailable = capability === "unavailable";
    const denied = capability === "denied";
    return (
      <main className="mx-auto w-full max-w-4xl px-4 py-10 md:px-8">
        <div className="mb-7 flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><MessageCircle className="h-5 w-5" /></span><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Event operations</p><h1 className="text-2xl font-semibold tracking-tight">Events Messaging</h1></div></div>
        <Callout title={unavailable ? "Messaging is not available yet" : denied ? "Staff access required" : "Could not check messaging access"}
          detail={unavailable ? "This service is not enabled for this application yet. Existing event check-in tools are unaffected." : denied ? "Your account is not authorised to view staff conversations. If you believe this is a mistake, contact an administrator." : capabilityError || "Check your connection, then try again."}
          action={unavailable ? "Check again" : denied ? "Check access again" : "Retry"} onAction={loadCapability} />
      </main>
    );
  }
  if (selectedEvent) {
    const liveThreads = threads;
    const totalUnanswered = summary?.unansweredCount;
    return (
      <main className="mx-auto flex h-[calc(100dvh-5rem)] min-h-[32rem] w-full max-w-[1500px] flex-col px-3 py-4 sm:px-5 md:px-8 md:py-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button type="button" variant="ghost" size="sm" onClick={() => { setSelectedEvent(null); setActiveThread(null); setMessages([]); setDraft(""); setSavedAnswersOpen(false); }}><ArrowLeft className="mr-2 h-4 w-4" />Back to Event List</Button>
            <span className="hidden h-6 w-px bg-border sm:block" />
            <div className="hidden sm:block"><h1 className="text-lg font-semibold">{selectedEvent.title || selectedEvent.name || "Event conversations"}</h1><p className="text-xs text-muted-foreground">Delegate support inbox</p></div>
          </div>
          <div className="flex items-center gap-2">
            <span className={`hidden items-center gap-1.5 text-xs md:flex ${connectionState === "live" ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${connectionState === "live" ? "bg-emerald-600" : "bg-amber-500"}`} />
              {connectionState === "live" ? "Live updates" : connectionState === "stopped" ? "Access ended" : "Reconnecting"}
            </span>
            <Button type="button" variant="outline" size="sm" className="xl:hidden" aria-expanded={savedAnswersOpen}
              aria-haspopup="dialog" onClick={() => setSavedAnswersOpen(value => !value)}>
              <BookOpenText className="mr-2 h-3.5 w-3.5" />Answers
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={reconcile} disabled={threadLoading}><RefreshCw className={`mr-2 h-3.5 w-3.5 ${threadLoading ? "animate-spin" : ""}`} />Refresh</Button>
          </div>
        </div>
        <div className="mb-3 grid grid-cols-2 gap-2 sm:max-w-[28rem]">
          <Card className="border-border/80"><CardContent className="flex items-center gap-3 px-4 py-3"><span className="grid h-9 w-9 place-items-center rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300"><Inbox className="h-4 w-4" /></span><span><span className="block text-xl font-semibold tabular-nums">{summary ? totalUnanswered ?? 0 : "—"}</span><span className="text-[11px] text-muted-foreground">Needs reply</span></span></CardContent></Card>
          <Card className="border-border/80"><CardContent className="flex items-center gap-3 px-4 py-3"><span className="grid h-9 w-9 place-items-center rounded-lg bg-primary/10 text-primary"><CircleHelp className="h-4 w-4" /></span><span><span className="block text-xl font-semibold tabular-nums">{summary ? summary.unreadCount ?? 0 : "—"}</span><span className="text-[11px] text-muted-foreground">Unread for you</span></span></CardContent></Card>
        </div>
        {summaryError && <div className="mb-3"><Callout title="Counts are temporarily unavailable" detail={summaryError} action="Retry" onAction={() => loadSummary(selectedEvent)} /></div>}
        {threadError && <div className="mb-3"><Callout title="Inbox could not be refreshed" detail={threadError} action="Retry" onAction={() => loadThreadPage({ replace: true })} /></div>}
        {messageError && !sendIntent && <div className="mb-3"><Callout title="Conversation could not be synchronized" detail={messageError} action="Retry" onAction={() => activeThread ? loadMessages(activeThread) : reconcile()} /></div>}
        <section className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className={`flex min-h-0 min-w-0 w-full flex-col md:w-auto md:shrink-0 ${mobileConversation ? "hidden md:flex" : "flex"}`}>
            <ThreadList threads={liveThreads} activeId={activeThread?.id} onSelect={chooseThread} search={search}
              onSearch={setSearch} loading={threadLoading} hasMore={!!threadCursor} locked={false}
              onLoadMore={() => loadThreadPage({ cursor: threadCursor, replace: false })} />
          </div>
          <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${mobileConversation ? "flex" : "hidden md:flex"}`}>
        <ConversationPane thread={activeThread} messages={visibleMessages} loading={messagesLoading} historyBusy={historyLoading}
            hasHistory={!!messageCursor} onLoadHistory={() => {
              if (!messageCursor || !activeThread) return;
              const before = document.querySelector("[data-event-message-scroll]");
              const oldHeight = before?.scrollHeight || 0;
              loadMessages(activeThread, { cursor: messageCursor, history: true }).then(() => requestAnimationFrame(() => {
                const node = document.querySelector("[data-event-message-scroll]");
                if (node && before) node.scrollTop += node.scrollHeight - oldHeight;
              }));
            }}
            draft={draft} onDraft={changeDraft} onSend={sendMessage} sendBusy={sendBusy}
            pending={sendIntent} sendError={sendIntent?.error || ""}
            onRetry={retrySend} onBack={() => setMobileConversation(false)} narrow={mobileConversation}
             onAtBottom={setReaderAtBottom}
             canEndChat={endChatV1} endChatBusy={endChatBusy} endChatError={endChatError}
             onEndChat={endChat} readThroughSequence={readThroughByThread[activeThread?.id] || 0}
            connectionState={connectionState} sendScrollKey={sendScrollKey} />
          </div>
          <SavedAnswersPanel key={`${selectedEvent.type || selectedEvent.eventType || "simple"}:${selectedEvent.id}`} scope={{ eventId: selectedEvent.id, eventType: selectedEvent.type || selectedEvent.eventType || "simple" }}
            activeThread={activeThread} draft={draft} onDraft={changeDraft} canInsert={!!activeThread && !sendBusy && !sendIntent}
            open={savedAnswersOpen} onOpenChange={setSavedAnswersOpen} />
        </section>
      </main>
    );
  }
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-7 md:px-8">
      <header className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div><p className="text-xs font-semibold uppercase tracking-[0.17em] text-primary">Event operations</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Events Messaging</h1><p className="mt-2 max-w-xl text-sm text-muted-foreground">A direct line to registered delegates. Choose an event to open its support inbox.</p></div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground"><span className="h-2 w-2 rounded-full bg-emerald-600" />Private staff inbox</div>
      </header>
      {eventsState === "error" ? <Callout title="Events could not be loaded" detail={eventsError} action="Try again" onAction={loadEvents} />
        : eventsState === "loading" ? <Card><CardContent className="space-y-3 p-6"><div className="h-5 w-48 animate-pulse rounded bg-muted" /><div className="grid gap-3 sm:grid-cols-2"><div className="h-32 animate-pulse rounded-lg bg-muted" /><div className="h-32 animate-pulse rounded-lg bg-muted" /></div></CardContent></Card>
          : <EventCheckInEventPicker events={events} selectedEventId={selectedEvent?.id} selectedEventType={selectedEvent?.type || selectedEvent?.eventType} onSelect={selectEvent} />}
      {eventsState === "ready" && events.length === 0 && <p className="mt-4 text-xs text-muted-foreground">No events were returned for this organisation.</p>}
    </main>
  );
}
