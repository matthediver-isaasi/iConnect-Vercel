import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/components/ui/use-toast";
import { ArrowRight, CheckCircle2, Circle, Loader2 } from "lucide-react";
import RemoveSampleContent from "@/components/getting-started/RemoveSampleContent";
import { openWorkspace } from "@/lib/openWorkspace";

export default function OnboardingChecklist() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [opening, setOpening] = useState(null);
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
  // Finished steps move to the end so the next job is always first.
  const items = [...checklist].sort((a, b) => Number(a.done) - Number(b.done));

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
      <ul className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((item) => {
          const StatusIcon = opening === item.key ? Loader2
            : item.done ? CheckCircle2
              : item.tracked === false ? ArrowRight : Circle;
          const clickable = !item.done && item.link;
          const Tile = clickable ? "button" : "div";
          return (
            <li key={item.key} data-testid={`checklist-item-${item.key}`}>
              <Tile
                {...(clickable ? { type: "button", onClick: () => open(item), disabled: Boolean(opening), "data-testid": `button-checklist-${item.key}` } : {})}
                className={`flex h-full w-full items-start gap-2 rounded-lg border p-3 text-left ${
                  item.priority && !item.done ? "border-primary/40 bg-primary/5" : ""
                } ${clickable ? "hover-elevate" : "bg-muted/40"}`}
              >
                <StatusIcon className={`mt-0.5 h-4 w-4 shrink-0 ${
                  item.done ? "text-green-600" : item.priority ? "text-primary" : "text-muted-foreground"
                } ${opening === item.key ? "animate-spin" : ""}`} />
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm font-medium leading-snug ${item.done ? "text-muted-foreground line-through" : ""}`}>
                    {item.label}
                  </span>
                  {item.priority && !item.done && <Badge className="mt-1.5">Your priority</Badge>}
                  {item.intent === "not_needed" && !item.done && (
                    <Badge variant="outline" className="mt-1.5">Skipped</Badge>
                  )}
                </span>
              </Tile>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
