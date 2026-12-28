import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/components/ui/use-toast";
import { ArrowRight, CheckCircle2, Circle, Loader2, MinusCircle } from "lucide-react";
import RemoveSampleContent from "@/components/getting-started/RemoveSampleContent";
import { openWorkspace } from "@/lib/openWorkspace";

export default function OnboardingChecklist() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [opening, setOpening] = useState(null);
  const [saving, setSaving] = useState(null);
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["onboarding-checklist"],
    queryFn: async () => {
      const resp = await fetch("/api/admin/onboarding-checklist", { credentials: "include" });
      return resp.ok ? resp.json() : null;
    },
    staleTime: 0,
    refetchOnMount: "always",
  });

  // Admin screens open here; everything else lives in the member portal.
  const open = async (item) => {
    if (item.link.startsWith("/admin/")) return navigate(item.link);
    setOpening(item.key);
    try {
      await openWorkspace({ landing: item.link.slice(1), navigate: (url) => window.location.assign(url) });
    } catch (err) {
      setOpening(null);
      toast({ title: "Could not open the portal", description: err.message, variant: "destructive" });
    }
  };

  const setNotNeeded = async (item, value) => {
    setSaving(item.key);
    try {
      const resp = await fetch("/api/admin/onboarding-checklist", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "not_needed", key: item.key, value }),
      });
      if (!resp.ok) throw new Error();
      await queryClient.invalidateQueries({ queryKey: ["onboarding-checklist"] });
      queryClient.invalidateQueries({ queryKey: ["setup-progress"] });
    } catch {
      toast({ title: "Could not save that", description: "Please try again.", variant: "destructive" });
    } finally {
      setSaving(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex justify-center rounded-xl border bg-card py-8">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Guided workspaces have their checklist in the portal, not here.
  if (!data?.checklist) return null;
  const { progress, checklist, sample_content_present } = data;
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  // Finished and unwanted steps move to the end so the next job is always first.
  const settled = (item) => Number(item.done || Boolean(item.notNeeded));
  const items = [...checklist].sort((a, b) => settled(a) - settled(b));

  return (
    <section className="rounded-xl border bg-card" data-testid="card-onboarding-checklist">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b bg-primary/5 px-4 py-3">
        <h2 className="text-xl font-bold">Getting started</h2>
        <div className="flex min-w-48 flex-1 items-center gap-3">
          <Progress value={pct} className="h-2 max-w-xs" />
          <span className="whitespace-nowrap text-sm text-muted-foreground">{progress.done} of {progress.total} done</span>
        </div>
        <RemoveSampleContent present={sample_content_present} />
      </div>
      <ul className="grid gap-2 p-3 sm:grid-cols-2 xl:grid-cols-4">
        {items.map((item) => {
          const StatusIcon = opening === item.key ? Loader2
            : item.done ? CheckCircle2
              : item.notNeeded ? MinusCircle : item.tracked === false ? ArrowRight : Circle;
          const clickable = !item.done && !item.notNeeded && item.link;
          const Tile = clickable ? "button" : "div";
          return (
            <li
              key={item.key}
              className={`flex flex-col rounded-lg border ${
                item.priority && !item.done ? "border-primary/40 bg-primary/5" : ""
              } ${item.done || item.notNeeded ? "bg-muted/40" : ""}`}
              data-testid={`checklist-item-${item.key}`}
            >
              <Tile
                {...(clickable ? { type: "button", onClick: () => open(item), disabled: Boolean(opening), "data-testid": `button-checklist-${item.key}` } : {})}
                className={`flex w-full flex-1 items-start gap-2 rounded-lg p-3 text-left ${clickable ? "hover-elevate" : ""}`}
              >
                <StatusIcon className={`mt-0.5 h-4 w-4 shrink-0 ${
                  item.done ? "text-green-600" : item.priority ? "text-primary" : "text-muted-foreground"
                } ${opening === item.key ? "animate-spin" : ""}`} />
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm font-medium leading-snug ${item.done ? "text-muted-foreground line-through" : item.notNeeded ? "text-muted-foreground" : ""}`}>
                    {item.label}
                  </span>
                  {item.priority && !item.done && <Badge className="mt-1.5">Your priority</Badge>}
                  {item.notNeeded && <span className="mt-1 block text-xs text-muted-foreground">Not needed</span>}
                </span>
              </Tile>
              {item.optional && !item.done && (
                <button
                  type="button"
                  className="self-end rounded px-3 pb-2 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  disabled={Boolean(saving)}
                  onClick={() => setNotNeeded(item, !item.notNeeded)}
                  data-testid={`button-not-needed-${item.key}`}
                >
                  {saving === item.key ? "Saving…" : item.notNeeded ? "I do need this" : "Not needed"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
