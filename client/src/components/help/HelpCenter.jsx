import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen, Calendar, ClipboardList, Compass, Gift, Globe, GraduationCap, Handshake, LifeBuoy, Mail, PlayCircle,
  Search, Shield, User, Users, Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { getActiveTenantId } from "@/api/base44Client";
import AskPanel from "./AskPanel";
import HelpCard, { Poster, audienceNames, formatName } from "./HelpCard";
import { helpFetch } from "./helpApi";

export const TOPIC_ICONS = {
  compass: Compass, users: Users, calendar: Calendar, graduation: GraduationCap, handshake: Handshake, book: BookOpen,
  globe: Globe, mail: Mail, clipboard: ClipboardList, wallet: Wallet, gift: Gift, user: User, shield: Shield,
};
const FILTERS = ["q", "audience", "format", "topic"];

/**
 * Help Centre library, shared by the portal (/Help) and /admin/help. The server
 * decides what the reader may see.
 */
export default function HelpCenter({ basePath, surface, supportPath, ready = true }) {
  const [params, setParams] = useSearchParams();
  const value = (key) => params.get(key) || "";
  const page = Number(params.get("page")) || 1;
  const [term, setTerm] = useState(value("q"));

  const update = (changes, { replace = false } = {}) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (!("page" in changes)) next.delete("page");
      for (const [key, v] of Object.entries(changes)) (v ? next.set(key, v) : next.delete(key));
      return next;
    }, { replace });
  };

  // Keep the box and the address in step, including browser back.
  const q = value("q");
  useEffect(() => { setTerm(q); }, [q]);
  useEffect(() => {
    if (term.trim() === q) return undefined;
    const timer = setTimeout(() => update({ q: term.trim() }, { replace: true }), 300);
    return () => clearTimeout(timer);
  }, [term]);

  const query = new URLSearchParams({
    q, audience: value("audience"), format: value("format"), category: value("topic"), page: String(page),
    ...(surface ? { surface } : {}),
  }).toString();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["/api/help/library", getActiveTenantId(), query],
    queryFn: () => helpFetch(`/api/help/library?${query}`),
    enabled: ready,
    placeholderData: (previous) => previous,
    staleTime: 0,
  });

  const filtering = FILTERS.some((key) => value(key)) || page > 1;
  const clear = () => { setTerm(""); update(Object.fromEntries(FILTERS.map((k) => [k, ""]))); };
  const topicName = data?.topics.find((t) => t.slug === value("topic"))?.name;
  const selected = "h-11 rounded-md border bg-background px-3 text-sm";

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-8 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight" data-testid="text-help-title">Help Centre</h1>
          <p className="mt-1 text-muted-foreground">Learn how to get the most out of iConnect, one step at a time.</p>
        </div>
        {supportPath && (
          <Button asChild variant="outline" className="min-h-11">
            <Link to={supportPath}><LifeBuoy className="h-4 w-4" /> Need support?</Link>
          </Button>
        )}
      </header>

      <AskPanel basePath={basePath} surface={surface} suggestions={data?.suggestions} remember />

      <div className="flex flex-col gap-2 md:flex-row" role="search">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search videos and written guides…" aria-label="Search videos and written guides" className="h-11 pl-9" data-testid="input-help-search" />
        </div>
        <select aria-label="Audience" className={selected} value={value("audience")} onChange={(e) => update({ audience: e.target.value })} data-testid="select-help-audience">
          <option value="">All audiences</option>
          {data?.audiences.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
        </select>
        <select aria-label="Format" className={selected} value={value("format")} onChange={(e) => update({ format: e.target.value })} data-testid="select-help-format">
          <option value="">All formats</option>
          <option value="video">Videos (with written guide)</option>
          <option value="written">Written guides only</option>
        </select>
        {filtering && <Button variant="ghost" className="min-h-11" onClick={clear} data-testid="button-help-clear">Clear filters</Button>}
      </div>

      {(!ready || isLoading) && (
        <div className="space-y-3" data-testid="help-loading">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full" />)}
        </div>
      )}
      {isError && (
        <div className="rounded-md border p-8 text-center" data-testid="help-error">
          <p className="mb-3 text-muted-foreground">We couldn't load the Help Centre just now.</p>
          <Button variant="outline" onClick={() => refetch()}>Try again</Button>
        </div>
      )}

      {data && !isError && (
        <>
          {!filtering && (data.featured.length > 0 || data.recommended.length > 0) && (
            <div className={data.featured.length ? "grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : ""}>
              {data.featured.length > 0 && (
                <section>
                  <h2 className="mb-3 text-lg font-semibold">Featured walkthrough{data.featured.length > 1 ? "s" : ""}</h2>
                  <div className={data.featured.length > 1 ? "grid gap-4 sm:grid-cols-2" : ""}>
                    {data.featured.map((guide) => (
                      <div key={guide.id} className="rounded-md border bg-card p-4">
                        <Link to={`${basePath}/${encodeURIComponent(guide.slug)}`} aria-hidden="true" tabIndex={-1}><Poster guide={guide} /></Link>
                        <h3 className="mt-3 text-xl font-semibold">{guide.title}</h3>
                        <p className="mt-1 text-sm text-muted-foreground">{guide.summary}</p>
                        <p className="mt-2 text-xs text-muted-foreground">{[formatName(guide.format), audienceNames(guide.audiences)].filter(Boolean).join(" · ")}</p>
                        <Button asChild className="mt-3 min-h-11">
                          <Link to={`${basePath}/${encodeURIComponent(guide.slug)}`}><PlayCircle className="h-4 w-4" /> Watch walkthrough</Link>
                        </Button>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              {data.recommended.length > 0 && (
                <section>
                  <h2 className="mb-3 text-lg font-semibold">{data.recommendedLabel}</h2>
                  <ul className={data.featured.length ? "divide-y rounded-md border bg-card" : "grid gap-2 sm:grid-cols-2 lg:grid-cols-3"}>
                    {data.recommended.map((guide) => (
                      <li key={guide.id} className={data.featured.length ? "" : "rounded-md border bg-card"}>
                        <Link to={`${basePath}/${encodeURIComponent(guide.slug)}`} className="hover-elevate block h-full rounded-md p-3">
                          <span className="font-medium">{guide.title}</span>
                          <span className="mt-1 block text-xs text-muted-foreground">{formatName(guide.format)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}

          {!filtering && data.topics.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-semibold">Browse by topic</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {data.topics.map((topic) => {
                  const Icon = TOPIC_ICONS[topic.icon_key] || BookOpen;
                  return (
                    <button key={topic.slug} type="button" onClick={() => update({ topic: topic.slug })} className="hover-elevate flex items-start gap-3 rounded-md border bg-card p-4 text-left" data-testid={`button-help-topic-${topic.slug}`}>
                      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                      <span>
                        <span className="block font-semibold">{topic.name}</span>
                        {topic.description && <span className="block text-sm text-muted-foreground">{topic.description}</span>}
                        <span className="mt-1 block text-xs text-muted-foreground">{topic.count} guide{topic.count === 1 ? "" : "s"}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section>
            <h2 className="mb-1 text-lg font-semibold">{filtering ? topicName || "Results" : "All guides"}</h2>
            <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">{data.total} guide{data.total === 1 ? "" : "s"}</p>
            {data.total === 0 ? (
              <div className="rounded-md border p-8 text-center" data-testid="help-empty">
                <p className="text-muted-foreground">{filtering ? "No guides match your search and filters." : "No help guides are available yet."}</p>
                {filtering && <Button variant="outline" className="mt-3" onClick={clear}>Clear filters</Button>}
              </div>
            ) : (
              <div className="space-y-3">
                {data.guides.map((guide) => <HelpCard key={guide.id} guide={guide} basePath={basePath} />)}
              </div>
            )}
            {data.pages > 1 && (
              <div className="mt-4 flex items-center justify-center gap-3 text-sm">
                <Button variant="outline" disabled={data.page <= 1} onClick={() => update({ page: String(data.page - 1) })}>Previous</Button>
                <span>Page {data.page} of {data.pages}</span>
                <Button variant="outline" disabled={data.page >= data.pages} onClick={() => update({ page: String(data.page + 1) })}>Next</Button>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
