import { CalendarDays, CheckCircle2, ChevronDown, LayoutTemplate, MessageCircle, Sparkles, Users } from "lucide-react";
import { WORKSHOP_PATH } from "@shared/launchWorkshop.js";
import { money } from "@/components/packages/LevelCards";
import { NEW_TAB, WORKSHOP_LABEL } from "@/components/landing/Partnership";
import { trackSalesEvent } from "@/lib/salesEvents";

// Each phrase is shown only if the trial plan, as set in platform admin, includes its feature.
const BENEFITS = [
  { icon: Users, title: "Manage your membership", parts: [["membership", "joining, renewals and Direct Debit"]] },
  { icon: LayoutTemplate, title: "Build your online presence", parts: [["website-builder", "websites"], ["news-resources-blogs", "news"], ["news-resources-blogs", "resources"]] },
  { icon: CalendarDays, title: "Deliver great events", parts: [["enhanced-events", "conferences"], ["standard-events", "tickets"], ["check-in-badge-printing", "check-in"]] },
  { icon: MessageCircle, title: "Engage and develop members", parts: [["member-groups", "community"], ["learning-cpd", "learning"], ["learning-cpd", "CPD"]] },
];

const Placeholder = ({ className }) => <span aria-hidden="true" className={`block animate-pulse rounded bg-muted-foreground/15 motion-reduce:animate-none ${className}`} />;

function benefitsFor(levels, billing) {
  const plan = levels.find((level) => level.name === billing?.trialPlanName) || levels[levels.length - 1];
  const has = new Set(plan?.features.map((feature) => feature.key));
  return BENEFITS.flatMap(({ icon, title, parts }) => {
    const words = parts.filter(([key]) => has.has(key)).map(([, text]) => text);
    if (!words.length) return [];
    const list = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0];
    return [{ icon, title, text: list.charAt(0).toUpperCase() + list.slice(1) }];
  });
}

/** What "during the trial" limits, in words; empty when nothing is capped. */
export function trialLimitText(billing) {
  const parts = [];
  if (billing?.trialEmailLimit != null) parts.push(`${billing.trialEmailLimit.toLocaleString("en-GB")} email recipients`);
  if (billing?.trialStorageMb != null) parts.push(`${billing.trialStorageMb.toLocaleString("en-GB")} MB of storage`);
  return parts.length ? `The free trial is limited to ${parts.join(" and ")}.` : "";
}

/** Beside the signup form: what the trial offers and a short view of the plans. */
export default function TrialPanel({ loading, levels, billing, interval, open, onToggle, partnership, bespoke }) {
  const limits = trialLimitText(billing);
  // An email link leaves the page in place, and a new tab for it would stay blank.
  const beside = bespoke && !/^mailto:/i.test(bespoke.ctaUrl);
  // Four cards wrap to two by two on a phone.
  const columns = bespoke ? { 2: "grid-cols-2", 4: "grid-cols-2 sm:grid-cols-4" }[levels.length + 1] ?? "grid-cols-3" : "grid-cols-3";
  return (
    <div className="overflow-hidden rounded-xl border bg-card" data-testid="panel-trial">
      {partnership && (
        <p className="border-b px-5 py-3 text-sm sm:px-6">
          Want our team to help you launch?{" "}
          <a href={WORKSHOP_PATH} {...NEW_TAB} className="font-semibold text-primary underline" data-testid="link-workshop-signup">
            {WORKSHOP_LABEL}<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      )}
      <div className="bg-primary/5 p-5 sm:p-6">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border bg-card">
            <Sparkles className="h-5 w-5 text-primary" />
          </span>
          <div>
            <h2 className="text-xl font-bold">Explore iConnect{billing?.trialPlanName ? ` ${billing.trialPlanName}` : ""}</h2>
            {loading && <Placeholder className="mt-1 h-4 w-48" />}
            {billing && (
              <p className="text-sm text-muted-foreground">
                All {billing.trialPlanName} features for {billing.trialDays} days.
              </p>
            )}
          </div>
        </div>
        <ul className="mt-5 grid gap-4 sm:grid-cols-2">
          {(loading ? BENEFITS : benefitsFor(levels, billing)).map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                <Icon className="h-4 w-4 text-primary" />
              </span>
              <span>
                <span className="block text-sm font-semibold leading-snug">{title}</span>
                {loading
                  ? <Placeholder className="mt-1 h-3 w-32" />
                  : <span className="block text-xs text-muted-foreground">{text}</span>}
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

      {/* Holds the plans' place so the card does not jump when they arrive. */}
      {loading && (
        <div className="border-t p-5 sm:p-6" role="status">
          <span className="sr-only">Loading plans</span>
          <Placeholder className="h-6 w-44" />
          <Placeholder className="mt-2 h-4 w-64 max-w-full" />
          <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
            {[0, 1, 2].map((key) => <Placeholder key={key} className="h-28" />)}
          </div>
          <Placeholder className="mt-4 h-9 w-full" />
        </div>
      )}

      {levels.length > 0 && (
        <div className="border-t p-5 sm:p-6">
          <h2 className="text-lg font-bold">{billing ? "Plans after your trial" : "Plans"}</h2>
          {billing && <p className="text-sm text-muted-foreground">Choose a subscription any time before your trial ends.</p>}
          <ul className={`mt-4 grid gap-2 sm:gap-3 ${columns}`}>
            {levels.map((level) => (
              <li key={level.code} className="rounded-lg border p-3" data-testid={`summary-plan-${level.code}`}>
                <p className="text-sm font-semibold">{level.name}</p>
                {billing && level.prices?.[interval] && (
                  <>
                    <p className="mt-1 text-lg font-bold sm:text-2xl">{money(level.prices[interval], billing.currency)}</p>
                    <p className="text-xs text-muted-foreground">per {interval} + VAT</p>
                  </>
                )}
                <p className="mt-2 border-t pt-2 text-xs text-muted-foreground" data-testid={`summary-users-${level.code}`}>
                  Users <span className="block font-semibold text-foreground">Unlimited</span>
                </p>
              </li>
            ))}
            {bespoke && (
              <li className="flex min-w-0 flex-col break-words rounded-lg bg-[#2b1a33] p-3 text-white" data-testid="summary-bespoke">
                <p className="text-sm font-semibold">{bespoke.name}</p>
                <p className="mt-1 text-lg font-bold leading-tight">{bespoke.priceHeading}</p>
                <a href={bespoke.ctaUrl} {...(beside && NEW_TAB)} className="mt-auto pt-2 text-xs font-semibold text-pink-300 underline"
                  onClick={() => trackSalesEvent("bespoke_enquiry_click")} data-testid="link-bespoke-summary">
                  {bespoke.ctaText}
                  {beside && <span className="sr-only"> (opens in a new tab)</span>}
                </a>
              </li>
            )}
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
