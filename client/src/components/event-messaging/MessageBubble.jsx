import { Check, Clock3 } from "lucide-react";
import SenderAvatar from "./SenderAvatar";

function timeLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

export default function MessageBubble({ message, pending = false, failed = false, onRetry }) {
  const staff = message.sender?.role === "staff";
  return (
    <div className={`flex min-w-0 items-end gap-2 ${staff ? "justify-end" : "justify-start"}`} data-message-side={staff ? "staff" : "attendee"}>
      {!staff && <SenderAvatar name={message.sender?.name || "Delegate"} avatarUrl={message.sender?.avatarUrl} className="bg-muted" fallbackClassName="bg-muted text-muted-foreground" />}
      <article data-testid="event-message-bubble" className={`min-w-0 max-w-[min(88%,42rem)] rounded-2xl px-4 py-3 shadow-sm ${
        staff ? "rounded-br-md bg-slate-800 text-slate-50 dark:bg-slate-200 dark:text-slate-900" : "rounded-bl-md border border-border bg-card"
      }`}>
        <p className={`mb-1 text-[11px] font-semibold tracking-wide ${staff ? "text-slate-300 dark:text-slate-600" : "text-muted-foreground"}`}>
          {staff ? (message.sender?.name || "Event staff") : (message.sender?.name || "Delegate")}
        </p>
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{message.text}</p>
        <div className={`mt-2 flex items-center justify-end gap-1.5 text-[10px] ${staff ? "text-slate-300 dark:text-slate-600" : "text-muted-foreground"}`}>
          <span>{timeLabel(message.createdAt)}</span>
          {pending && <><Clock3 className="h-3 w-3" /><span>Sending</span></>}
          {failed && <button className="underline underline-offset-2" type="button" onClick={onRetry}>Not confirmed · retry</button>}
          {!pending && !failed && staff && <Check className="h-3 w-3" aria-label="Sent" />}
        </div>
      </article>
      {staff && <SenderAvatar name={message.sender?.name || "Event staff"} avatarUrl={message.sender?.avatarUrl} className="bg-slate-200 dark:bg-slate-700" fallbackClassName="bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-100" />}
    </div>
  );
}
