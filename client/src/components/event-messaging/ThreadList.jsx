import { useMemo } from "react";
import { Search, MessageCircle, ArrowUpRight, Circle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import SenderAvatar from "./SenderAvatar";

function relativeTime(value) {
  if (!value) return "No messages yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const elapsed = Math.max(0, Date.now() - date.getTime());
  if (elapsed < 60000) return "Just now";
  if (elapsed < 3600000) return `${Math.floor(elapsed / 60000)}m ago`;
  if (elapsed < 86400000) return `${Math.floor(elapsed / 3600000)}h ago`;
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(date);
}

export default function ThreadList({ threads, activeId, onSelect, search, onSearch, loading, onLoadMore, hasMore, locked }) {
  const filtered = useMemo(() => threads, [threads]);
  return (
    <aside className="flex min-h-0 flex-col border-r border-border bg-card/70 md:w-[22rem] md:shrink-0">
      <div className="border-b border-border p-4">
        <label className="sr-only" htmlFor="event-message-search">Search members</label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input id="event-message-search" className="pl-9" placeholder="Find a delegate" value={search} onChange={e => onSearch(e.target.value)} />
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{filtered.length} conversation{filtered.length === 1 ? "" : "s"}</p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && !filtered.length ? (
          <div className="space-y-2 p-3" aria-label="Loading conversations">
            {[0, 1, 2, 3].map(item => <div key={item} className="h-[76px] animate-pulse rounded-lg bg-muted/70" />)}
          </div>
        ) : filtered.length ? filtered.map(thread => {
          const message = thread.lastMessage;
          return (
            <button key={thread.id} type="button" onClick={() => onSelect(thread)}
              disabled={locked && activeId !== thread.id}
              className={`w-full border-b border-border/70 px-4 py-4 text-left transition-colors hover:bg-muted/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
                activeId === thread.id ? "bg-muted/80" : ""
              } ${thread.unread ? "border-l-[3px] border-l-primary bg-primary/[0.045]" : "border-l-[3px] border-l-transparent"}`}
              aria-current={activeId === thread.id ? "true" : undefined}>
              <div className="flex items-start gap-3">
                <SenderAvatar name={thread.member?.name || "Delegate"} avatarUrl={thread.member?.avatarUrl}
                  className={`h-10 w-10 text-sm ${thread.unread ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`}
                  fallbackClassName={thread.unread ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className={`truncate text-sm ${thread.unread ? "font-bold" : "font-semibold"}`}>{thread.member?.name || "Delegate"}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{relativeTime(thread.lastMessageAt)}</span>
                  </span>
                  <span className="mt-1 block truncate text-xs text-muted-foreground">{message?.text || "Conversation started"}</span>
                  <span className="mt-2 flex min-h-4 items-center gap-2">
                    {thread.unread && <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-primary"><Circle className="h-2 w-2 fill-current" />Unread</span>}
                    {thread.needsReply && <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300"><MessageCircle className="h-3 w-3" />Needs reply</span>}
                    {message?.sender?.role === "staff" && <span className="ml-auto truncate text-[10px] text-muted-foreground">Replied by {message.sender.name || "staff"}</span>}
                  </span>
                </span>
                <ArrowUpRight className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
              </div>
            </button>
          );
        }) : (
          <div className="px-6 py-12 text-center">
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-muted text-muted-foreground"><MessageCircle className="h-5 w-5" /></span>
            <p className="mt-3 text-sm font-semibold">{search ? "No delegates found" : "No conversations yet"}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{search ? "Try another name or clear your search." : "Messages from registered delegates will appear here."}</p>
          </div>
        )}
        {hasMore && <div className="p-3"><Button variant="ghost" className="w-full" disabled={loading} onClick={onLoadMore}>{loading ? "Loading…" : "Load more conversations"}</Button></div>}
      </div>
    </aside>
  );
}
