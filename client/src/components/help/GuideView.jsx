import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import MuxPlayer from "@mux/mux-player-react";
import { Check, ChevronRight, Copy, MessageCircle, ThumbsDown, ThumbsUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import HelpArticleContent from "./HelpArticleContent";
import HelpCard, { audienceNames, formatName } from "./HelpCard";
import AskPanel from "./AskPanel";
import { helpFetch } from "./helpApi";
import { bodyHeadings, formatDuration } from "../../../../shared/helpContent.js";

const clock = (seconds) => formatDuration(seconds) || "0:00";

function scrollToAnchor(anchor) {
  const target = document.getElementById(anchor);
  if (!target) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  target.focus({ preventScroll: true });
}

function CopyButton({ text, label }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch { /* clipboard unavailable */ }
      }}
    >
      {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      {copied ? "Copied" : label}
    </Button>
  );
}

function Transcript({ cues, onSeek }) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  if (!cues.length) return null;
  const found = cues.filter((c) => c.text.toLowerCase().includes(term.trim().toLowerCase()));
  return (
    <section className="rounded-md border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="button-help-transcript">
          <ChevronRight className={`h-4 w-4 ${open ? "rotate-90" : ""}`} /> Transcript
        </Button>
        {open && <CopyButton label="Copy transcript" text={cues.map((c) => c.text).join("\n")} />}
      </div>
      {open && (
        <>
          <Input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search the transcript" aria-label="Search the transcript" className="mt-3" />
          <ul className="mt-3 max-h-96 space-y-2 overflow-y-auto text-sm">
            {found.map((cue, i) => (
              <li key={i} className="flex gap-3">
                {Number.isFinite(cue.start) && (
                  <button type="button" className="shrink-0 font-medium tabular-nums text-primary" onClick={() => onSeek(cue.start)}>{clock(cue.start)}</button>
                )}
                <span>{cue.text}</span>
              </li>
            ))}
            {!found.length && <li className="text-muted-foreground">No matching lines.</li>}
          </ul>
        </>
      )}
    </section>
  );
}

function Feedback({ articleId, surface }) {
  const [helpful, setHelpful] = useState(null);
  const [comment, setComment] = useState("");
  const [state, setState] = useState("idle");
  const send = async () => {
    setState("sending");
    try {
      await helpFetch("/api/help/feedback", { body: { articleId, helpful, comment, surface } });
      setState("sent");
    } catch {
      setState("error");
    }
  };
  if (state === "sent") return <p className="text-sm text-muted-foreground" role="status">Thank you for your feedback.</p>;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Was this guide helpful?</span>
        <Button variant={helpful === true ? "default" : "outline"} className="min-h-11" aria-pressed={helpful === true} onClick={() => setHelpful(true)}><ThumbsUp className="h-4 w-4" /> Yes</Button>
        <Button variant={helpful === false ? "default" : "outline"} className="min-h-11" aria-pressed={helpful === false} onClick={() => setHelpful(false)}><ThumbsDown className="h-4 w-4" /> No</Button>
      </div>
      {helpful !== null && (
        <div className="mt-3 space-y-2">
          <Textarea value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} placeholder="Anything to add? (optional, please leave out personal details)" aria-label="Feedback comment" />
          <Button size="sm" disabled={state === "sending"} onClick={send}>Send feedback</Button>
          {state === "error" && <p className="text-sm text-destructive">That didn't send. Please try again.</p>}
        </div>
      )}
    </div>
  );
}

/** One guide. Used by the reader page and the platform editor's preview. */
export default function GuideView({ guide, basePath, indexPath, surface, startAt, preview = false }) {
  const player = useRef(null);
  const ask = useRef(null);
  const [time, setTime] = useState(startAt || 0);
  const [failed, setFailed] = useState(false);
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const change = () => setWide(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);

  const isVideo = guide.format === "video";
  const playable = Boolean(guide.video?.playbackId) && !failed;
  const headings = bodyHeadings(guide.body);
  const chapters = isVideo && guide.chapters.length ? guide.chapters : [];
  const items = chapters.length ? chapters : headings;
  const active = chapters.reduce((found, c, i) => (Number.isFinite(c.start_seconds) && time >= c.start_seconds ? i : found), -1);
  const duration = formatDuration(guide.video?.duration_seconds);
  const reviewed = guide.last_reviewed_at
    ? new Date(`${guide.last_reviewed_at}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : null;

  const seek = (seconds) => {
    const el = player.current;
    if (!el) return;
    el.currentTime = seconds;
    setTime(seconds);
    el.scrollIntoView({ block: "nearest" });
    el.play?.()?.catch?.(() => {});
  };
  const choose = (item) => {
    if (chapters.length > 0 && playable && Number.isFinite(item.start_seconds)) seek(item.start_seconds);
    else if (item.anchor) scrollToAnchor(item.anchor);
  };

  const rail = items.length > 0 && (
    <details open={wide || undefined} className="rounded-md border bg-card p-3 lg:sticky lg:top-4 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto">
      <summary className="cursor-pointer font-semibold">{chapters.length ? "In this walkthrough" : "On this page"}</summary>
      <ol className="mt-2 space-y-1">
        {items.map((item, i) => {
          const timed = chapters.length > 0 && playable && Number.isFinite(item.start_seconds);
          const usable = timed || item.anchor;
          return (
            <li key={`${item.title}-${i}`}>
              <button
                type="button"
                disabled={!usable}
                onClick={() => choose(item)}
                aria-current={i === active ? "true" : undefined}
                className={`flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm ${usable ? "hover-elevate" : ""} ${i === active ? "bg-primary/10 font-medium" : ""}`}
              >
                {timed && <span className="shrink-0 tabular-nums text-primary">{clock(item.start_seconds)}</span>}
                <span>{item.title}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </details>
  );

  return (
    <article className="mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6" data-testid="help-article">
      <nav aria-label="Breadcrumb" className="mb-4 flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        <Link to={indexPath} className="hover:underline" data-testid="link-help-back">Help Centre</Link>
        {guide.category && (
          <>
            <ChevronRight className="h-3 w-3" />
            <Link to={`${indexPath}?topic=${guide.category.slug}`} className="hover:underline">{guide.category.name}</Link>
          </>
        )}
        <ChevronRight className="h-3 w-3" />
        <span aria-current="page">{guide.title}</span>
      </nav>

      <header className="mb-6">
        <h1 className="text-3xl font-semibold tracking-tight" data-testid="text-help-article-title">{guide.title}</h1>
        {guide.summary && <p className="mt-2 max-w-3xl text-lg text-muted-foreground">{guide.summary}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <span>{formatName(guide.format)}</span>
          {guide.audiences.length > 0 && <span>For {audienceNames(guide.audiences)}</span>}
          {duration && <span>{duration}</span>}
          {reviewed && <span>Last reviewed {reviewed}</span>}
          {!preview && <CopyButton label="Copy link" text={`${window.location.origin}${basePath}/${guide.slug}`} />}
        </div>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
        {isVideo && (
          <div className="min-w-0 lg:col-start-1 lg:row-start-1">
            {playable ? (
              <MuxPlayer
                ref={player}
                className="aspect-video w-full overflow-hidden rounded-md"
                playbackId={guide.video.playbackId}
                tokens={guide.video.tokens}
                title={guide.title}
                startTime={startAt || undefined}
                streamType="on-demand"
                playbackRates={[0.75, 1, 1.25, 1.5, 2]}
                onTimeUpdate={(e) => setTime(Math.floor(e.target.currentTime))}
                onError={() => setFailed(true)}
              />
            ) : (
              <div className="rounded-md border bg-muted/40 p-6 text-center text-sm" role="status">
                The video can't be played just now. The written steps below cover the same ground.
                {failed && <Button variant="outline" size="sm" className="ml-3" onClick={() => setFailed(false)}>Try again</Button>}
              </div>
            )}
          </div>
        )}
        <div className="min-w-0 lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:self-stretch">{rail}</div>
        <div className={`min-w-0 space-y-6 lg:col-start-1 ${isVideo ? "lg:row-start-2" : "lg:row-start-1"}`}>
          {isVideo && <Transcript cues={guide.transcript} onSeek={seek} />}
          <div className="max-w-3xl">
            <HelpArticleContent body={guide.body} basePath={basePath} />
          </div>
        </div>
      </div>

      {!preview && (
        <div className="mt-10 space-y-8 border-t pt-6">
          {guide.related.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-semibold">Related guides</h2>
              <div className="grid gap-3 lg:grid-cols-2">
                {guide.related.map((item) => <HelpCard key={item.id} guide={item} basePath={basePath} />)}
              </div>
            </section>
          )}
          <Feedback key={guide.id} articleId={guide.id} surface={surface} />
          <section className="space-y-3">
            <Button variant="outline" className="min-h-11" onClick={() => ask.current?.focus()}>
              <MessageCircle className="h-4 w-4" /> Still need help?
            </Button>
            <AskPanel ref={ask} basePath={basePath} surface={surface} context={guide.slug} />
          </section>
        </div>
      )}
    </article>
  );
}
