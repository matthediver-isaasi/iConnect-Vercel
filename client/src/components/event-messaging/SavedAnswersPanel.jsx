import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BookOpenText, Check, Plus, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { eventMessagingApi } from "@/lib/eventMessaging";

const MAX_LENGTH = 4000;
const MAX_ANSWERS = 200;
export default function SavedAnswersPanel({
  scope, activeThread, draft, onDraft, canInsert, open, onOpenChange,
}) {
  const eventId = scope?.eventId;
  const eventType = scope?.eventType || "simple";
  const key = `${eventType}:${eventId || ""}`;
  const baseId = useId();
  const [answers, setAnswers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const listSeq = useRef(0);
  const activeRequest = useRef(null);
  const currentScope = useRef(key);
  const saveIds = useRef(new Map());
  currentScope.current = key;

  const load = useCallback(async (quiet = false) => {
    const requestKey = key;
    if (activeRequest.current?.key === requestKey) return;
    const seq = ++listSeq.current;
    const request = { key: requestKey, seq };
    activeRequest.current = request;
    if (!quiet) setLoading(true);
    try {
      const result = await eventMessagingApi.savedAnswers({ eventId, eventType });
      if (currentScope.current !== requestKey || seq !== listSeq.current) return;
      if (!Array.isArray(result?.answers)) throw new Error("The saved answers response was incomplete.");
      setAnswers(result.answers);
      if (!quiet) setLoadError("");
    } catch (error) {
      if (currentScope.current !== requestKey || seq !== listSeq.current) return;
      const status = Number(error?.status || error?.statusCode || error?.response?.status || 0);
      if ([401, 403].includes(status)) setAnswers([]);
      if (!quiet || [401, 403].includes(status)) setLoadError(`${status === 503 ? "Saved answers are not enabled yet (service unavailable). " : ""}${error?.message || "Saved answers could not be loaded."}`);
    } finally {
      if (activeRequest.current === request) activeRequest.current = null;
      if (currentScope.current === requestKey && seq === listSeq.current) setLoading(false);
    }
  }, [key, eventId, eventType]);

  useEffect(() => () => {
    currentScope.current = null;
    listSeq.current++;
    activeRequest.current = null;
  }, []);

  useEffect(() => {
    listSeq.current++;
    activeRequest.current = null;
    currentScope.current = key;
    setAnswers([]);
    setLoadError("");
    setLoading(true);
    setSelectedId(null);
    setText("");
    setSaveError("");
    setSaving(false);
    saveIds.current.clear();
    load();
    return () => { listSeq.current++; };
  }, [key, load]);

  useEffect(() => {
    if (!eventId) return undefined;
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") load(true);
    };
    const timer = window.setInterval(refreshIfVisible, 30000);
    document.addEventListener("visibilitychange", refreshIfVisible);
    window.addEventListener("focus", refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
      window.removeEventListener("focus", refreshIfVisible);
    };
  }, [eventId, key, load]);

  const save = async () => {
    const answerText = text.trim();
    if (!answerText || answerText.length > MAX_LENGTH || saving || answers.length >= MAX_ANSWERS) return;
    const requestKey = key;
    const cacheKey = `${requestKey}\u0000${answerText}`;
    let clientAnswerId = saveIds.current.get(cacheKey);
    if (!clientAnswerId) {
      clientAnswerId = crypto.randomUUID();
      saveIds.current.set(cacheKey, clientAnswerId);
    }
    setSaving(true);
    setSaveError("");
    try {
      const result = await eventMessagingApi.saveAnswer({ eventId, eventType, text: answerText, clientAnswerId });
      if (currentScope.current !== requestKey) return;
      if (!result?.answer?.id) throw new Error("The saved answer response was incomplete.");
      setAnswers(current => current.some(item => item.id === result.answer.id) ? current : [result.answer, ...current].slice(0, MAX_ANSWERS));
      setText(current => current.trim() === answerText ? "" : current);
      saveIds.current.delete(cacheKey);
    } catch (error) {
      if (currentScope.current === requestKey) {
        const status = Number(error?.status || error?.statusCode || error?.response?.status || 0);
        if ([401, 403].includes(status)) {
          setAnswers([]);
          setLoadError(error?.message || "Staff access to saved answers is no longer available.");
        }
        setSaveError(`Answer could not be saved. Your text is preserved; retry to continue. ${error?.message || ""}`.trim());
      }
    } finally {
      if (currentScope.current === requestKey) setSaving(false);
    }
  };

  const selectAnswer = answer => {
    setSelectedId(answer.id);
    if (!canInsert || !activeThread) return;
    const next = draft ? `${draft}${draft.endsWith("\n") ? "" : "\n"}${answer.text}` : answer.text;
    if (next.length > MAX_LENGTH) {
      setSaveError("This answer will not fit in the remaining reply space. Shorten your draft first.");
      return;
    }
    onDraft(next);
    setSaveError("");
    onOpenChange?.(false);
  };

  const panel = instance => (
    <aside aria-label="Saved answers" className="flex min-h-0 min-w-0 flex-col border-l border-border bg-card/80 xl:w-[19rem] xl:shrink-0">
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <BookOpenText className="h-4 w-4 shrink-0 text-primary" />
          <div className="min-w-0"><h2 className="truncate text-sm font-semibold">Saved answers</h2><p className="text-[11px] text-muted-foreground">Shared for this event</p></div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Refresh saved answers" onClick={() => load()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8 xl:hidden" aria-label="Close saved answers" onClick={() => onOpenChange?.(false)}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {loadError ? <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/[0.045] p-3">
          <p className="text-sm font-medium">Saved answers unavailable</p>
          <p className="mt-1 break-words text-xs text-muted-foreground">{loadError}{loadError.includes("not enabled yet") ? " The feature may need to be enabled for this workspace." : ""}</p>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => load()} disabled={loading}>Retry</Button>
        </div> : loading && !answers.length ? <div className="space-y-2" aria-label="Loading saved answers">{[0, 1, 2].map(i => <div key={i} className="h-24 animate-pulse rounded-lg bg-muted/70" />)}</div>
          : answers.length ? <div className="space-y-2">{answers.map(answer => (
            <article key={answer.id} className={`min-w-0 rounded-lg border p-3 transition-colors ${selectedId === answer.id ? "border-primary/40 bg-primary/[0.035]" : "border-border bg-background"}`}>
              <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">{answer.text}</p>
              <div className="mt-3 flex min-w-0 items-center justify-between gap-2 border-t border-border/70 pt-2">
                <p className="min-w-0 truncate text-[10px] text-muted-foreground" title={answer.createdBy?.name || "Staff"}>Added by <span className="font-medium text-foreground/80">{answer.createdBy?.name || "Staff"}</span></p>
                <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 px-2 text-[11px]" disabled={!canInsert || !activeThread}
                  title={!activeThread ? "Choose a conversation first" : "Insert into reply"} onClick={() => selectAnswer(answer)}>
                  {selectedId === answer.id ? <Check className="mr-1 h-3 w-3" /> : null}Insert
                </Button>
              </div>
            </article>
          ))}</div> : <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center">
            <BookOpenText className="mx-auto h-5 w-5 text-muted-foreground/60" />
            <p className="mt-2 text-xs font-medium">No saved answers yet</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Add a useful response for the whole staff team.</p>
          </div>}
      </div>
      <form className="border-t border-border bg-background/70 p-3" onSubmit={event => { event.preventDefault(); save(); }}>
        <label htmlFor={`${baseId}-${instance}-answer`} className="mb-2 block text-xs font-semibold">Add an answer</label>
        <Textarea id={`${baseId}-${instance}-answer`} value={text} onChange={event => { setText(event.target.value); setSaveError(""); }}
          maxLength={MAX_LENGTH} rows={3} placeholder="Write a reusable response…" className="max-h-32 min-h-20 resize-y text-xs" disabled={saving || answers.length >= MAX_ANSWERS} />
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[10px] tabular-nums text-muted-foreground">{text.length}/4000</span>
          <Button type="submit" size="sm" className="h-8" disabled={saving || !text.trim() || text.trim().length > MAX_LENGTH || answers.length >= MAX_ANSWERS}>
            {saving ? <span className="mr-1.5 h-3 w-3 animate-pulse rounded-full border-2 border-current border-t-transparent" /> : <Plus className="mr-1.5 h-3.5 w-3.5" />}
            {answers.length >= MAX_ANSWERS ? "Answer limit reached" : saving ? "Saving…" : "Save answer"}
          </Button>
        </div>
        {saveError && <p role="alert" className="mt-2 break-words text-[11px] text-destructive">{saveError}</p>}
      </form>
    </aside>
  );

  return (
    <>
      <Dialog open={!!open} onOpenChange={onOpenChange}>
        <DialogContent aria-label="Saved answers" hideCloseButton className="fixed inset-y-0 right-0 left-auto top-0 h-[100dvh] w-[min(22rem,92vw)] max-w-none translate-x-0 translate-y-0 rounded-none border-l border-border p-0 xl:hidden">
          {panel("mobile")}
        </DialogContent>
      </Dialog>
      <div className="hidden min-h-0 xl:flex">{panel("desktop")}</div>
    </>
  );
}
