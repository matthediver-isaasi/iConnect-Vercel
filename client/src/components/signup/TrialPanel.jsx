import { CalendarDays, CheckCircle2, ChevronDown, LayoutTemplate, MessageCircle, Sparkles, Users } from "lucide-react";
import { money } from "@/components/packages/LevelCards";

const BENEFITS = [
  { icon: Users, title: "Manage your membership", text: "Joining, renewals and payments" },
  { icon: LayoutTemplate, title: "Build your online presence", text: "Websites, news and resources" },
  { icon: CalendarDays, title: "Deliver great events", text: "Conferences, tickets and check-in" },
  { icon: MessageCircle, title: "Engage and develop members", text: "Community, learning and CPD" },
];

/** What "during the trial" limits, in words; empty when nothing is capped. */
function trialLimitText(billing) {
  const parts = [];
  if (billing?.trialEmailLimit != null) parts.push(`${billing.trialEmailLimit.toLocaleString("en-GB")} email recipients`);
  if (billing?.trialStorageMb != null) parts.push(`${billing.trialStorageMb.toLocaleString("en-GB")} MB of storage`);
  return parts.length ? `The free trial is limited to ${parts.join(" and ")}.` : "";
}

/** Beside the signup form: what the trial offers and a short view of the plans. */
export default function TrialPanel({ levels, billing, interval, open, onToggle }) {
  const limits = trialLimitText(billing);
  return (
    <div className="overflow-hidden rounded-xl border bg-card" data-testid="panel-trial">
      <div className="bg-primary/5 p-5 sm:p-6">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border bg-card">
            <Sparkles className="h-5 w-5 text-primary" />
          </span>
          <div>
            <h2 className="text-xl font-bold">Explore iConnect{billing?.trialPlanName ? ` ${billing.trialPlanName}` : ""}</h2>
            {billing && (
              <p className="text-sm text-muted-foreground">
                All {billing.trialPlanName} features for {billing.trialDays} days.
              </p>
            )}
          </div>
        </div>
        <ul className="mt-5 grid gap-4 sm:grid-cols-2">
          {BENEFITS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                <Icon className="h-4 w-4 text-primary" />
              </span>
              <span>
                <span className="block text-sm font-semibold leading-snug">{title}</span>
                <span className="block text-xs text-muted-foreground">{text}</span>
              </span>
            </li>
          ))}
        </ul>
        {billing && (
          <div className="mt-5 border-t pt-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-primary">
              <CheckCircle2 className="h-4 w-4 shrink-0" /> No need to choose or pay for a plan today.
            </p>
            {limits && <p className="mt-1 pl-6 text-xs text-muted-foreground" data-testid="text-trial-limits">{limits}</p>}
          </div>
        )}
      </div>

      {levels.length > 0 && (
        <div className="border-t p-5 sm:p-6">
          <h2 className="text-lg font-bold">{billing ? "Plans after your trial" : "Plans"}</h2>
          {billing && <p className="text-sm text-muted-foreground">Choose a subscription any time before your trial ends.</p>}
          <ul className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
            {levels.map((level) => (
              <li key={level.code} className="rounded-lg border p-3" data-testid={`summary-plan-${level.code}`}>
                <p className="text-sm font-semibold">{level.name}</p>
                {billing && level.prices?.[interval] && (
                  <>
                    <p className="mt-1 text-lg font-bold sm:text-2xl">{money(level.prices[interval], billing.currency)}</p>
                    <p className="text-xs text-muted-foreground">per {interval} + tax</p>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {billing?.annualDiscount ? `Save ${billing.annualDiscount}% with annual billing.` : ""}
            </p>
            <button
              type="button"
              className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-sm font-semibold text-primary hover-elevate"
              aria-expanded={open}
              aria-controls="plan-comparison"
              onClick={onToggle}
              data-testid="button-compare-plans"
            >
              {open ? "Hide comparison" : "Compare plans"}
              <ChevronDown className={`h-4 w-4 ${open ? "rotate-180" : ""}`} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
