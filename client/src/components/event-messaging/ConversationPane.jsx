import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowDown, Send, MessageSquareText, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import MessageBubble from "./MessageBubble";
import SenderAvatar from "./SenderAvatar";

export default function ConversationPane({
  thread, messages, loading, historyBusy, hasHistory, onLoadHistory, draft, onDraft,
  onSend, sendBusy, pending, sendError, onRetry, onBack, narrow, connectionState, sendScrollKey, onAtBottom,
  canEndChat, endChatBusy, endChatError, onEndChat, readThroughSequence = 0,
}) {
  const scrollRef = useRef(null);
  const bottomRef = useRef(null);
  const nearBottomRef = useRef(true);
  const previousLastId = useRef(null);
  const textRef = useRef(null);
  const [atBottom, setAtBottom] = useState(true);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const update = () => {
      const next = node.scrollHeight - node.scrollTop - node.clientHeight < 24;
      nearBottomRef.current = next;
      setAtBottom(next);
      onAtBottom?.(next);
    };
    update();
    node.addEventListener("scroll", update, { passive: true });
    return () => node.removeEventListener("scroll", update);
  }, [thread?.id, onAtBottom]);
  useEffect(() => {
    const last = messages[messages.length - 1]?.id;
    if (last && last !== previousLastId.current && nearBottomRef.current) bottomRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
    previousLastId.current = last || null;
  }, [messages]);
  useEffect(() => {
    if (sendScrollKey) bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [sendScrollKey]);
  useEffect(() => {
    if (thread?.id) {
      previousLastId.current = messages[messages.length - 1]?.id || null;
      nearBottomRef.current = true;
      bottomRef.current?.scrollIntoView({ block: "end" });
    }
  // Intentionally only on thread identity change; live updates must not reset scroll.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread?.id]);
  const submit = event => {
    event.preventDefault();
    if (pending) return onRetry();
    onSend();
  };
  const latestConfirmed = [...messages].reverse().find(message => !message.pending && !message.failed);
  const isLatestDelegate = !!latestConfirmed
    && Number(latestConfirmed.sequence) > 0
    && Number(latestConfirmed.sequence) === Number(thread?.lastSequence)
    && latestConfirmed.sender?.role === "delegate";
  const ended = !!thread?.resolution
    && Number(thread.resolution.throughSequence) === Number(thread.lastSequence);
  const closureReady = canEndChat && isLatestDelegate
    && Number(readThroughSequence) >= Number(thread?.lastSequence)
    && !loading && !historyBusy && !pending && !sendBusy;
  const composerBusy = sendBusy || endChatBusy;
  if (!thread) return (
    <section className="hidden min-h-[16rem] flex-1 flex-col items-center justify-center bg-background px-6 text-center md:flex">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary"><MessageSquareText className="h-6 w-6" /></span>
      <h2 className="mt-4 text-base font-semibold">Choose a conversation</h2>
      <p className="mt-1 max-w-xs text-sm text-muted-foreground">Select a registered delegate to view their message history and reply.</p>
    </section>
  );
  return (
    <section className={`relative flex min-h-0 min-w-0 flex-1 flex-col bg-background ${narrow ? "" : "hidden md:flex"}`}>
      <header className="flex items-center gap-3 border-b border-border px-4 py-3 md:px-6">
        {narrow && <Button type="button" size="icon" variant="ghost" className="md:hidden" onClick={onBack} aria-label="Back to conversations"><ArrowLeft className="h-4 w-4" /></Button>}
        <SenderAvatar name={thread.member?.name || "Delegate"} avatarUrl={thread.member?.avatarUrl}
          className="h-10 w-10 bg-primary/10 text-primary" fallbackClassName="bg-primary/10 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{thread.member?.name || "Delegate"}</span>
          <span className="block truncate text-xs text-muted-foreground">{thread.member?.email || "Registered attendee"}</span>
        </span>
        <span className={`hidden items-center gap-1.5 text-xs sm:flex ${connectionState === "live" ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${connectionState === "live" ? "bg-emerald-600" : "bg-amber-500"}`} />
          {connectionState === "live" ? "Live" : connectionState === "stopped" ? "Access ended" : "Reconnecting"}
        </span>
      </header>
      <div ref={scrollRef} data-event-message-scroll role="log" aria-label="Conversation messages" aria-relevant="additions text"
        className="min-h-0 flex-1 overflow-y-auto scroll-auto px-4 py-5 md:px-7">
        {hasHistory && <div className="mb-5 text-center"><Button variant="ghost" size="sm" disabled={historyBusy} onClick={onLoadHistory}>{historyBusy ? "Loading earlier messages…" : "Load earlier messages"}</Button></div>}
        {loading && !messages.length ? <div className="space-y-4 py-6">{[0,1,2].map(i => <div key={i} className={`h-16 w-2/3 animate-pulse rounded-xl bg-muted ${i % 2 ? "ml-auto" : ""}`} />)}</div>
          : messages.length ? <div className="min-w-0 space-y-4">{messages.map(message => <MessageBubble key={message.id} message={message} pending={message.pending} failed={message.failed} onRetry={onRetry} />)}</div>
            : <div className="grid h-full place-items-center text-center"><div><MessageSquareText className="mx-auto h-8 w-8 text-muted-foreground/50" /><p className="mt-3 text-sm font-medium">No messages in this conversation</p></div></div>}
        <div ref={bottomRef} />
      </div>
      {!atBottom && <Button type="button" variant="outline" size="sm" className="absolute bottom-32 left-1/2 z-10 -translate-x-1/2 bg-card shadow-sm"
        onClick={() => bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })}>
        <ArrowDown className="mr-2 h-3.5 w-3.5" />Latest messages
      </Button>}
      {sendError && <div role="alert" className="mx-4 mb-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive md:mx-6">{sendError}. Your message is preserved; retry the same message below.</div>}
      {endChatError && <div role="alert" className="mx-4 mb-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive md:mx-6">{endChatError}</div>}
      <form onSubmit={submit} className="border-t border-border bg-card/70 px-4 py-3 md:px-6">
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-background p-2 focus-within:ring-2 focus-within:ring-primary/30 sm:flex-row sm:items-end">
          <Textarea ref={textRef} value={draft} onChange={e => onDraft(e.target.value)} maxLength={4000} rows={1}
            onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
            placeholder="Write a reply…" aria-label="Reply to delegate" className="max-h-36 min-h-[42px] min-w-0 flex-1 resize-y border-0 px-2 py-2 shadow-none focus-visible:ring-0" disabled={!!pending || composerBusy} />
          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <span className="hidden text-[10px] tabular-nums text-muted-foreground sm:inline">{draft.length}/4000</span>
            <div className="flex items-center gap-2">
              {canEndChat && <Button type="button" variant={ended ? "secondary" : "outline"} size="sm"
                className="h-9 shrink-0 rounded-lg px-3" disabled={ended || !closureReady || composerBusy}
                onClick={onEndChat} title="Ends Needs reply without sending your draft">
                {endChatBusy ? <span className="mr-2 h-3.5 w-3.5 animate-pulse rounded-full border-2 border-current border-t-transparent" />
                  : ended ? <CheckCircle2 className="mr-2 h-3.5 w-3.5" /> : null}
                {endChatBusy ? "Ending…" : ended ? "Ended" : "End chat"}
              </Button>}
              <Button type="submit" size="icon" className="h-9 w-9 shrink-0 rounded-lg"
                disabled={composerBusy || (!pending && !draft.trim())} aria-label={pending ? "Retry sending message" : "Send reply"}>
                {sendBusy ? <span className="h-4 w-4 animate-pulse rounded-full border-2 border-current border-t-transparent" /> : pending ? <ArrowDown className="h-4 w-4" /> : <Send className="h-4 w-4" />}
              </Button>
            </div>
          </div>
        </div>
        <p className="mt-1.5 pl-2 text-[10px] text-muted-foreground">
          {ended ? <><span>{thread.resolution?.endedBy?.name ? `Chat ended by ${thread.resolution.endedBy.name}` : "Chat ended"}</span> · A new delegate message reopens Needs reply</>
            : <>Enter to send · Shift + Enter for a new line{canEndChat ? " · End chat closes Needs reply without sending your draft" : ""}</>}
        </p>
      </form>
    </section>
  );
}
