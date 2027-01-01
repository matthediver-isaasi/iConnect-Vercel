import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, Loader2, X } from "lucide-react";
import dougalAvatar from "/dougal-avatar.webp";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { helpFetch } from "./helpApi";
import { formatName } from "./HelpCard";
import { formatDuration } from "../../../../shared/helpContent.js";

const STORE = "help-ask";
const readStored = () => {
  try { return JSON.parse(sessionStorage.getItem(STORE) || "null"); } catch { return null; }
};

/**
 * Help Centre search by question. `context` is the guide the reader is on.
 * Nothing is sent until the reader submits.
 */
const AskPanel = forwardRef(function AskPanel({ basePath, surface, context, suggestions = [], remember = false }, ref) {
  const stored = useRef(remember ? readStored() : null).current;
  const [question, setQuestion] = useState(stored?.question || "");
  const [answer, setAnswer] = useState(stored?.answer || null);
  const input = useRef(null);
  useImperativeHandle(ref, () => ({
    focus() {
      input.current?.scrollIntoView({ block: "center" });
      input.current?.focus();
    },
  }));

  const { data: persona } = useQuery({
    queryKey: ["/ai-help-persona"],
    queryFn: () => helpFetch("/api/public/ai-help-persona"),
    staleTime: 5 * 60 * 1000,
  });
  const name = (persona?.name || "Dougal").trim() || "Dougal";

  const ask = useMutation({
    mutationFn: (q) => helpFetch("/api/help/ask", { body: { question: q, surface, context } }),
    onSuccess: (data, q) => {
      setAnswer(data);
      if (remember) sessionStorage.setItem(STORE, JSON.stringify({ question: q, answer: data }));
    },
    onError: () => setAnswer(null),
  });

  useEffect(() => { if (context) { setAnswer(null); setQuestion(""); } }, [context]);

  const submit = (event) => {
    event?.preventDefault();
    const q = question.trim();
    if (q.length >= 3 && !ask.isPending) ask.mutate(q);
  };
  const clear = () => {
    setQuestion("");
    setAnswer(null);
    ask.reset();
    if (remember) sessionStorage.removeItem(STORE);
    input.current?.focus();
  };

  return (
    <section className="rounded-md border bg-card p-4" aria-label={`Ask ${name}`}>
      <div className="mb-3 flex items-center gap-3">
        <Avatar className="h-12 w-12">
          <AvatarImage src={persona?.avatarUrl || dougalAvatar} alt="" />
          <AvatarFallback>{name.charAt(0)}</AvatarFallback>
        </Avatar>
        <div>
          <h2 className="font-semibold" data-testid="text-ask-dougal-heading">Ask {name}</h2>
          <p className="text-sm text-muted-foreground">
            {context ? "Ask a question about this guide." : "Find a relevant walkthrough or answer from the iConnect Help Centre."}
          </p>
        </div>
      </div>
      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <Input
          ref={input}
          value={question}
          maxLength={1000}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="How do I save a filtered organisation view?"
          aria-label={`Question for ${name}`}
          className="h-11 min-w-0 flex-1"
          data-testid="input-help-ask"
        />
        <Button type="submit" className="min-h-11" disabled={question.trim().length < 3 || ask.isPending} data-testid="button-help-ask">
          {ask.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
          Ask {name}
        </Button>
        {(question || answer) && (
          <Button type="button" variant="ghost" className="min-h-11" onClick={clear}>
            <X className="h-4 w-4" /> Clear
          </Button>
        )}
      </form>

      {!answer && !ask.isPending && suggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <Button key={s} type="button" size="sm" variant="outline" onClick={() => { setQuestion(s); input.current?.focus(); }}>
              {s}
            </Button>
          ))}
        </div>
      )}

      <div aria-live="polite">
        {ask.isPending && (
          <div className="mt-4 space-y-2" data-testid="help-ask-loading">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        )}
        {ask.isError && !ask.isPending && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm" data-testid="help-ask-error">
            <span>{ask.error.message} You can still search and browse the guides.</span>
            <Button size="sm" variant="outline" onClick={() => submit()}>Try again</Button>
          </div>
        )}
        {answer && !ask.isPending && (
          <div className="mt-4" data-testid="help-ask-answer">
            <p className="whitespace-pre-wrap leading-relaxed">{answer.answer}</p>
            {answer.sources?.length > 0 && (
              <ul className="mt-3 space-y-2">
                {answer.sources.map((source) => {
                  const path = `${basePath}/${encodeURIComponent(source.slug)}`;
                  const timed = Number.isFinite(source.start_seconds);
                  const duration = formatDuration(source.duration_seconds);
                  return (
                    <li key={source.slug} className="rounded-md border p-3">
                      <Link to={source.anchor ? `${path}#${source.anchor}` : path} className="font-medium text-primary hover:underline" data-testid={`link-help-source-${source.slug}`}>
                        {source.title}
                      </Link>
                      {source.snippet && <p className="mt-1 text-sm text-muted-foreground">{source.snippet}</p>}
                      <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                        {source.topic && <span>{source.topic}</span>}
                        <span>{formatName(source.format)}</span>
                        {duration && <span>{duration}</span>}
                        {timed && (
                          <Link to={`${path}?t=${source.start_seconds}`} className="font-medium text-primary hover:underline">
                            Watch from {formatDuration(source.start_seconds) || "0:00"}
                          </Link>
                        )}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
});

export default AskPanel;
