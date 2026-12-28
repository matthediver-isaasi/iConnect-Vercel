import { Fragment, useEffect, useState } from "react";
import { Check, ChevronDown, ChevronUp, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { money } from "@/components/packages/LevelCards";
import { trackSalesEvent } from "@/lib/salesEvents";
import { annualOnly, EVERY_PLAN } from "@shared/salesSite.js";
import BespokeCard from "./BespokeCard";
import { CardPackage, PackageDetails } from "./Partnership";
import { scrollToSection, TrialCta } from "./shared";

const TAGLINES = { starter: "Membership essentials", growth: "Deepen member engagement", enterprise: "Your complete platform" };

// Short lines for the cards; each shows only if the level adds one of its features.
const HIGHLIGHTS = [
  ["membership", "Membership and renewals"],
  ["website-builder", "Website builder and content"],
  ["standard-events", "Standard events and forms"],
  ["integrations", "Accounting and Zoom integrations"],
  ["email-campaigns", "Email campaigns and workflows"],
  ["member-groups", "Groups, forums and fundraising"],
  ["job-boards", "Jobs, volunteering and meetings"],
  ["enhanced-events", "Enhanced events and check-in"],
  ["learning-cpd", "Learning, CPD and awards"],
  ["advanced-crm", "Advanced CRM, sales and AI search"],
];

const featureName = (feature) => (feature.key === "ai-tools" ? `${feature.name} (usage limits apply)` : feature.name);
const limitName = ({ key, label }) => (key === "storage_mb" ? "Storage" : label);
const limitValue = ({ key, value }) =>
  value === null ? "Unlimited" : `${value.toLocaleString("en-GB")}${key === "storage_mb" ? " MB" : ""}`;

const Included = ({ yes, plan }) => (
  <>
    {yes ? <Check aria-hidden="true" className="mx-auto h-4 w-4 text-primary" /> : <Minus aria-hidden="true" className="mx-auto h-4 w-4 text-slate-300" />}
    <span className="sr-only">{yes ? `Included in ${plan}` : `Not included in ${plan}`}</span>
  </>
);

function Comparison({ levels }) {
  // Each level's section lists what it adds to the one below.
  const sections = levels.map((level, index) => {
    const before = new Set(levels[index - 1]?.features.map((f) => f.key));
    return {
      title: index ? `Added in ${level.name}` : `${level.name} essentials`,
      rows: level.features.filter((f) => !before.has(f.key)).map((f) => ({
        name: featureName(f), has: (l) => l.features.some((other) => other.key === f.key),
      })),
    };
  });
  sections.unshift({
    title: "Included in every plan",
    rows: [
      ...["Unlimited users", ...EVERY_PLAN].map((name) => ({ name, has: () => true })),
      { name: "Custom domain", has: (level) => level.customDomain },
    ],
  });
  return (
    <table className="w-full table-fixed border bg-white text-sm" data-testid="table-features">
      <caption className="sr-only">Features included in each plan</caption>
      <thead className="sticky top-16 z-10 bg-slate-100">
        <tr>
          <th scope="col" className="w-[46%] p-2 text-left sm:w-[55%] sm:p-3">Feature</th>
          {levels.map((level) => <th key={level.code} scope="col" className="p-2 sm:p-3">{level.name}</th>)}
        </tr>
      </thead>
      <tbody>
        {sections.map((section) => (
          <Fragment key={section.title}>
            <tr className="bg-primary/10">
              <th scope="colgroup" colSpan={levels.length + 1} className="p-2 text-left text-primary sm:px-3">{section.title}</th>
            </tr>
            {section.rows.map((row) => (
              <tr key={row.name} className="border-t even:bg-slate-50">
                <th scope="row" className="break-words p-2 text-left font-normal sm:px-3">{row.name}</th>
                {levels.map((level) => <td key={level.code} className="p-2 text-center"><Included yes={row.has(level)} plan={level.name} /></td>)}
              </tr>
            ))}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

/** Plans, prices and the full comparison. `open` and `interval` are held by the page so links can set them. */
export default function Pricing({ plans, open, onOpenChange, interval, onIntervalChange, onExplorePartnership }) {
  const { loaded, levels, billing, partnership } = plans;
  const bespoke = levels.length ? plans.bespoke : null;
  const [details, setDetails] = useState("");
  // Without a billing switch there is nothing to select, so packages always show.
  const offered = (partnership?.packages || []).filter((p) => !billing || interval === "year" || !p.annualBillingEligible);
  const shown = offered.find((p) => p.planCode === details);
  const count = levels.length ? levels[levels.length - 1].features.length : 0;

  useEffect(() => {
    if (open && levels.length) scrollToSection("feature-comparison-title");
  }, [open, levels.length]);

  useEffect(() => {
    if (shown) scrollToSection("package-details-title");
  }, [shown?.planCode]);

  return (
    <section id="pricing" tabIndex={-1} className="scroll-mt-16 bg-white py-16 outline-none" aria-labelledby="pricing-title">
      <div className={`mx-auto px-4 ${bespoke ? "max-w-7xl" : "max-w-6xl"}`}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="pricing-title" className="text-3xl font-bold tracking-tight md:text-4xl">Simple plans. Room to grow.</h2>
            <p className="mt-2 text-slate-600">
              {bespoke
                ? "Choose a ready-to-use plan or commission a solution built around your organisation."
                : billing
                ? `Explore ${billing.trialPlanName} free for ${billing.trialDays} days, then choose the level that works for you.`
                : "Choose the level that works for you."}
            </p>
          </div>
          {billing && (
            <div className="flex gap-1 rounded-lg border p-1" role="group" aria-label="How often to pay">
              {[["month", "Monthly"], ["year", billing.annualDiscount ? `Annual · Save ${billing.annualDiscount}%` : "Annual"]].map(([value, label]) => (
                <Button key={value} type="button" size="sm" variant={interval === value ? "default" : "ghost"} aria-pressed={interval === value}
                  data-testid={`button-interval-${value}`}
                  onClick={() => { onIntervalChange(value); trackSalesEvent("pricing_billing_toggle", { interval: value }); }}>
                  {label}
                </Button>
              ))}
            </div>
          )}
        </div>

        {loaded && !levels.length && (
          <p className="mt-6 rounded-xl border p-5 text-slate-600" role="status">We couldn’t load the plans just now. Please refresh the page to see them.</p>
        )}
        <div className={`mt-6 grid gap-4 ${bespoke ? "md:grid-cols-2 xl:grid-cols-4" : "md:grid-cols-3"}`}>
          {!loaded && [0, 1, 2].map((key) => <div key={key} aria-hidden="true" className="h-96 animate-pulse rounded-xl bg-slate-100 motion-reduce:animate-none" />)}
          {levels.map((level, index) => {
            const before = new Set(levels[index - 1]?.features.map((f) => f.key));
            const added = new Set(level.features.filter((f) => !before.has(f.key)).map((f) => f.key));
            const price = billing && level.prices?.[interval];
            const pkg = offered.find((p) => p.planCode === level.code);
            return (
              <article key={level.code} className={`flex flex-col rounded-xl border p-5 shadow-sm ${billing?.trialPlanName === level.name ? "border-primary/50" : ""}`} data-testid={`card-plan-${level.code}`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xl font-bold">{level.name}</h3>
                  {billing?.trialPlanName === level.name && (
                    <span className="rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">Your free trial</span>
                  )}
                </div>
                <p className="text-sm text-slate-500">{TAGLINES[level.code]}</p>
                {price && (
                  <div className="mt-3" data-testid={`text-price-${level.code}`}>
                    <p>
                      <span className="text-4xl font-bold">{money(price, billing.currency)}</span>
                      <span className="text-sm text-slate-500"> / {interval} + VAT</span>
                    </p>
                    <p className="min-h-5 text-xs text-slate-500">
                      {interval === "year" ? `Equivalent to ${money(Math.round(price / 12), billing.currency)} per month` : ""}
                    </p>
                  </div>
                )}
                <dl className="mt-3 space-y-1 border-y py-3 text-sm">
                  {[
                    { name: "Users", value: "Unlimited" },
                    { name: "Custom domain", value: level.customDomain ? "Included" : "Not included" },
                    ...level.limits.map((limit) => ({ name: limitName(limit), value: limitValue(limit) })),
                  ].map((row) => (
                    <div key={row.name} className="flex justify-between gap-3">
                      <dt className="text-slate-500">{row.name}</dt>
                      <dd className="font-semibold">{row.value}</dd>
                    </div>
                  ))}
                </dl>
                <ul className="mt-3 flex-1 space-y-2 text-sm">
                  {[
                    ...(index ? [`Everything in ${levels[index - 1].name}`] : []),
                    ...HIGHLIGHTS.filter(([key]) => added.has(key)).map(([, text]) => text),
                  ].map((text) => (
                    <li key={text} className="flex items-start gap-2"><Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{text}</li>
                  ))}
                </ul>
                {pkg && <CardPackage pkg={pkg} open={details === level.code} onToggle={() => setDetails(details === level.code ? "" : level.code)} />}
              </article>
            );
          })}
          {bespoke && <BespokeCard offering={bespoke} />}
        </div>

        {bespoke && partnership && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border p-5" data-testid="panel-standard-help">
            <div className="max-w-xl">
              <p className="font-bold">Need help implementing a standard plan?</p>
              <p className="text-sm text-slate-600">
                Our {partnership.name} offers a managed implementation of Core, Growth or Pro{annualOnly(partnership) ? " with annual billing" : ""}.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button type="button" variant="outline" size="lg" className="text-primary" data-testid="button-pricing-explore-partnership"
                onClick={onExplorePartnership}>Explore Launch Partnership</Button>
              <TrialCta placement="pricing-help" />
            </div>
          </div>
        )}

        <div id="package-details">
          {shown && <PackageDetails partnership={partnership} pkg={shown} onClose={() => { setDetails(""); scrollToSection("pricing"); }} />}
        </div>
        {!bespoke && partnership && billing && interval === "month" && partnership.packages.some((p) => p.annualBillingEligible) && (
          <p className="mt-4 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm" data-testid="text-partnership-monthly">
            Want our team to run your implementation? The {partnership.name} is available
            {annualOnly(partnership) ? " exclusively" : ""} with annual billing.{" "}
            <button type="button" className="font-semibold text-primary underline" onClick={() => onIntervalChange("year")} data-testid="button-show-annual">See annual pricing</button>
          </p>
        )}
        {offered.length > 0 && (
          <p className="mt-4 text-xs text-slate-500">
            {annualOnly(partnership) && "Launch Partnership is available with annual billing only. "}
            {offered.some((p) => p.pricePresentation === "from") && "Launch fees are indicative. "}
            Project scope, timescales and payment terms are agreed before work begins.
          </p>
        )}
        <p className="mt-4 text-xs text-slate-500">Included in every plan: {EVERY_PLAN.join(", ").toLowerCase()}.</p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          {levels.length > 0 ? (
            <Button type="button" variant="outline" size="lg" aria-expanded={open} aria-controls="feature-comparison" data-testid="button-compare-features"
              onClick={() => { if (!open) trackSalesEvent("pricing_comparison_open"); onOpenChange(!open); }}>
              {open ? "Hide comparison" : `Compare all ${count} features`}
              <ChevronDown aria-hidden="true" className={`ml-2 h-4 w-4 ${open ? "rotate-180" : ""}`} />
            </Button>
          ) : <span />}
          {!(bespoke && partnership) && <TrialCta placement="pricing" />}
        </div>

        <div id="feature-comparison">
          {open && levels.length > 0 && (
            <div className="mt-10 border-t pt-8">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 id="feature-comparison-title" tabIndex={-1} className="scroll-mt-20 text-2xl font-bold outline-none">Compare every feature</h3>
                  <p className="text-sm text-slate-600">See what’s included in each plan.</p>
                </div>
                <Button type="button" variant="outline" onClick={() => { onOpenChange(false); scrollToSection("pricing"); }} data-testid="button-hide-features">
                  Hide comparison <ChevronUp aria-hidden="true" className="ml-2 h-4 w-4" />
                </Button>
              </div>
              <Comparison levels={levels} />
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  Member, storage and email allowances are shown in the pricing cards above.
                  {bespoke && ` ${bespoke.name}: features and limits are individually agreed.`}
                </p>
                <TrialCta placement="comparison" />
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
