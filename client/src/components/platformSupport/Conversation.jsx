import { useState } from "react";
import { format } from "date-fns";
import { FileText, Loader2, MessageSquare, Send, StickyNote } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { LIMITS } from "@shared/platformSupport.js";
import AttachmentPicker from "./AttachmentPicker";

/**
 * A support request and its replies, for both sides. `staff` shows internal
 * notes and offers to write one.
 */
export default function Conversation({ ticket, replies, staff = false, attachmentUrl, upload, onSend }) {
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState([]);
  const [note, setNote] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const { toast } = useToast();
  const reopens = !staff && (ticket.status === "resolved" || ticket.status === "closed");

  const messages = [
    {
      id: "opening", author_type: "tenant", author_name: ticket.requester_name,
      message: ticket.description, created_at: ticket.created_at, attachments: ticket.attachments,
    },
    ...replies,
  ];

  const send = async (event) => {
    event.preventDefault();
    if (!message.trim() || sending) return;
    setSending(true);
    try {
      await onSend({ message: message.trim(), attachments: files, internal: note });
      setMessage("");
      setFiles([]);
      setNote(false);
    } catch (error) {
      toast({ title: "Could not send", description: error.message, variant: "destructive" });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="support-conversation">
      {messages.map((entry) => {
        const mine = (entry.author_type === "team") === staff;
        return (
          <div key={entry.id} className={`flex ${mine ? "justify-end" : "justify-start"}`} data-testid={`message-${entry.id}`}>
            <div className="max-w-[85%]">
              <div className="mb-1 flex flex-wrap items-center gap-2 px-1">
                <span className="text-xs font-semibold">{entry.author_name}</span>
                {entry.is_internal && <Badge variant="warning">Internal note</Badge>}
                <span className="text-xs text-muted-foreground">{format(new Date(entry.created_at), "d MMM yyyy, HH:mm")}</span>
              </div>
              <div className={`whitespace-pre-wrap break-words rounded-lg border px-3 py-2 text-sm ${
                entry.is_internal ? "border-warning/40 bg-warning/10" : mine ? "bg-primary/10" : "bg-card"}`}>
                {entry.message}
                {entry.attachments?.length > 0 && (
                  <div className="mt-2 flex flex-col gap-1">
                    {entry.attachments.map((file, index) => (
                      <a key={file.path} href={attachmentUrl(entry.id === "opening" ? null : entry.id, index)}
                        target="_blank" rel="noopener noreferrer"
                        className="flex items-center gap-1.5 text-primary hover:underline">
                        <FileText className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{file.name}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}

      <form onSubmit={send} className="space-y-3 border-t pt-4">
        {staff && (
          <div className="flex gap-1">
            <Button type="button" size="sm" variant={note ? "ghost" : "secondary"} onClick={() => setNote(false)}
              data-testid="button-mode-reply">
              <MessageSquare className="h-4 w-4" /> Reply
            </Button>
            <Button type="button" size="sm" variant={note ? "secondary" : "ghost"} onClick={() => setNote(true)}
              data-testid="button-mode-internal-note">
              <StickyNote className="h-4 w-4" /> Internal note
            </Button>
          </div>
        )}
        {note && <p className="text-sm text-warning">Only the isaasi team can see an internal note.</p>}
        {reopens && (
          <p className="text-sm text-muted-foreground" data-testid="text-reopen-notice">
            This request is {ticket.status}. Sending a reply will reopen it.
          </p>
        )}
        <Textarea rows={4} value={message} maxLength={LIMITS.text} onChange={(e) => setMessage(e.target.value)}
          placeholder={note ? "Write an internal note" : "Write your reply"} aria-label="Message"
          data-testid="input-support-reply" />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <AttachmentPicker files={files} onChange={setFiles} upload={upload} onBusy={setUploading} />
          <Button type="submit" disabled={!message.trim() || sending || uploading} data-testid="button-send-reply">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {note ? "Add note" : "Send"}
          </Button>
        </div>
      </form>
    </div>
  );
}
