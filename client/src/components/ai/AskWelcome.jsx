import React, { useState } from "react";
import {
  ArrowUpRight, Bell, BookOpen, Briefcase, CalendarDays, FolderOpen, GraduationCap,
  Lightbulb, Lock, Newspaper, RefreshCw, Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";

const PAGE_SIZE = 6;
const SOURCES = {
  news: { label: "News", short: "News", icon: Newspaper },
  articles: { label: "Articles & blogs", short: "Articles", icon: BookOpen },
  resources: { label: "Resources", short: "Resources", icon: FolderOpen },
  events: { label: "Events", short: "Events", icon: CalendarDays },
};
const TOPIC_ICONS = {
  insights: Newspaper, development: GraduationCap, practice: Lightbulb, learning: CalendarDays,
  career: Briefcase, updates: Bell, resources: FolderOpen,
};

export function AskWelcome({ aiName, types, cards, disabled, onAsk }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(cards.length / PAGE_SIZE));
  const start = (page % pages) * PAGE_SIZE;
  const shown = cards.slice(start, start + PAGE_SIZE);
  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center gap-5 py-2" data-testid="member-ai-welcome">
      <div className="flex flex-col items-center gap-2 text-center">
        <div className="rounded-full bg-muted p-3 text-foreground">
          <Sparkles className="h-6 w-6" />
        </div>
        <h2 className="text-xl font-bold text-foreground sm:text-2xl">Your membership. A world of knowledge.</h2>
        <p className="max-w-xl text-sm text-muted-foreground">
          Discover insights, explore industry developments, find useful resources and uncover
          opportunities to learn. Ask {aiName} to bring together knowledge from across your membership.
        </p>
        <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {types.filter((type) => SOURCES[type]).map((type) => {
            const Icon = SOURCES[type].icon;
            return (
              <li key={type} className="flex items-center gap-1.5">
                <Icon className="h-3.5 w-3.5" />{SOURCES[type].label}
              </li>
            );
          })}
        </ul>
      </div>

      {shown.length > 0 && (
        <section aria-labelledby="member-ai-try">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 id="member-ai-try" className="text-sm font-semibold text-foreground">Try asking {aiName}</h3>
            {pages > 1 && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setPage((value) => value + 1)} data-testid="button-member-ai-more">
                <RefreshCw className="h-3.5 w-3.5" />More suggestions
              </Button>
            )}
          </div>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((card) => {
              const Icon = TOPIC_ICONS[card.icon] || Sparkles;
              return (
                <li key={card.id} className="flex">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onAsk(card.question)}
                    className="flex w-full flex-col gap-2 rounded-md border bg-card p-3 text-left text-card-foreground hover-elevate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                    data-testid={`button-member-ai-suggestion-${card.id}`}
                  >
                    {card.topic && (
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Icon className="h-3.5 w-3.5 shrink-0" />{card.topic}
                      </span>
                    )}
                    <span className="break-words text-sm font-semibold">{card.question}</span>
                    <span className="mt-auto flex items-end justify-between gap-2 text-xs text-muted-foreground">
                      <span>{card.sources.map((type) => SOURCES[type]?.short).filter(Boolean).join(" · ")}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
        <Lock className="h-3.5 w-3.5 shrink-0" />
        {aiName} uses content available to you through your membership.
      </p>
    </div>
  );
}

export function AskScope({ aiName, types, pages }) {
  const names = types.map((type) => SOURCES[type]?.label.toLowerCase().replace("&", "and")).filter(Boolean);
  if (pages) names.push("portal pages");
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return (
    <div className="space-y-3 text-sm text-muted-foreground">
      <p>
        {aiName} helps you make the most of your membership by bringing together information from across
        the content available to you. Ask about developments in your industry, practical guidance,
        professional learning or events, or explore a topic across multiple sources.
      </p>
      <p>
        {list ? `${aiName} can help you discover and summarise available ${list}, and direct you to the original content. ` : ""}
        {aiName} only uses information you are permitted to access. If there is not enough relevant
        information, {aiName} will tell you.
      </p>
    </div>
  );
}
