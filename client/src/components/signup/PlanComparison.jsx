import { forwardRef, useEffect, useState } from "react";
import { ArrowUp, Check, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { money } from "@/components/packages/LevelCards";
import BespokeCard from "@/components/landing/BespokeCard";
import { CardPackage, MonthlyPartnershipNote, offeredPackages, PackageDetails, PackageNotes, WorkshopCta } from "@/components/landing/Partnership";
import { scrollToSection } from "@/components/landing/shared";

const limitName = ({ key, label }) => (key === "storage_mb" ? "Storage" : label);
const limitValue = ({ key, value }) =>
  value === null ? "Unlimited" : `${value.toLocaleString("en-GB")}${key === "storage_mb" ? " MB" : ""}`;

/** The full comparison under the signup form. Informational: nothing is chosen here. */
const PlanComparison = forwardRef(function PlanComparison(
  { levels, billing, partnership, bespoke, interval, onIntervalChange, onHide, onContinue }, headingRef,
) {
  const [details, setDetails] = useState("");
  const offered = offeredPackages(partnership, billing, interval);
  const shown = offered.find((p) => p.planCode === details);
  const cards = levels.length + (bespoke ? 1 : 0);
  const columns = cards === 4 ? "md:grid-cols-2 xl:grid-cols-4" : cards === 2 ? "md:grid-cols-2" : "md:grid-cols-3";

  useEffect(() => {
    if (shown) scrollToSection("package-details-title");
  }, [shown?.planCode]);

  return (
    <section id="plan-comparison" className="mt-8 border-t pt-8" aria-labelledby="plan-comparison-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="plan-comparison-title" ref={headingRef} tabIndex={-1} className="scroll-mt-20 text-2xl font-bold outline-none sm:text-3xl">
            Compare plans
          </h2>
          {billing && (
            <p className="mt-1 text-sm text-muted-foreground">
              Your free trial includes {billing.trialPlanName}. Choose a paid plan any time before your trial ends.
            </p>
          )}
        </div>
        {billing && (
          <div className="flex gap-1 rounded-lg border bg-card p-1" role="group" aria-label="How often to pay">
            {[["month", "Monthly"], ["year", billing.annualDiscount ? `Annual \u00b7 Save ${billing.annualDiscount}%` : "Annual"]].map(([value, label]) => (
              <Button key={value} type="button" size="sm" variant={interval === value ? "default" : "ghost"}
                aria-pressed={interval === value} onClick={() => onIntervalChange(value)} data-testid={`button-interval-${value}`}>
                {label}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className={`mt-5 grid gap-4 ${columns}`}>
        {levels.map((level, index) => {
          const previous = levels[index - 1];
          const has = new Set(previous?.features.map((f) => f.key));
          const price = billing && level.prices?.[interval];
          const pkg = offered.find((p) => p.planCode === level.code);
          return (
            <article key={level.code} className="flex flex-col rounded-xl border bg-card p-5" data-testid={`card-level-${level.code}`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xl font-bold">{level.name}</h3>
                {billing?.trialPlanName === level.name && (
                  <span className="rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
                    Your free trial
                  </span>
                )}
              </div>
              {price && (
                <div className="mt-2">
                  <p data-testid={`text-price-${level.code}`}>
                    <span className="text-3xl font-bold">{money(price, billing.currency)}</span>
                    <span className="text-sm text-muted-foreground"> per {interval} + VAT</span>
                  </p>
                  {/* Holds its line in both views so the cards do not jump. */}
                  <p className="min-h-5 text-xs text-muted-foreground">
                    {interval === "year" ? "Billed as one payment each year." : ""}
                  </p>
                </div>
              )}
              <dl className="mt-3 space-y-1 border-y py-3 text-sm">
                {/* Every level: staff are members with extra permissions, so there is no user limit to set. */}
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Users</dt>
                  <dd className="font-semibold">Unlimited</dd>
                </div>
                {/* Set per plan in platform admin. */}
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Custom domain</dt>
                  <dd className="font-semibold">{level.customDomain ? "Included" : "Not included"}</dd>
                </div>
                {level.limits.map((limit) => (
                  <div key={limit.key} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{limitName(limit)}</dt>
                    <dd className="font-semibold">{limitValue(limit)}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-sm font-semibold">
                {previous ? `Everything in ${previous.name}, plus:` : `Included in ${level.name}`}
              </p>
              <ul className="mt-2 flex-1 space-y-1.5 text-sm">
                {level.features.filter((f) => !has.has(f.key)).map((feature) => (
                  <li key={feature.key} className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span>{feature.name}</span>
                  </li>
                ))}
              </ul>
              {pkg && <CardPackage pkg={pkg} newTab open={details === level.code} onToggle={() => setDetails(details === level.code ? "" : level.code)} />}
            </article>
          );
        })}
        {bespoke && <BespokeCard offering={bespoke} newTab />}
      </div>

      <div id="package-details">
        {shown && (
          <PackageDetails pkg={shown} action={<WorkshopCta placement="details" planCode={shown.planCode} className="mt-4" newTab />}
            onClose={() => { setDetails(""); scrollToSection("plan-comparison-title"); }} />
        )}
      </div>
      <MonthlyPartnershipNote partnership={partnership} billing={billing} interval={interval} onShowAnnual={() => onIntervalChange("year")} />
      <PackageNotes partnership={partnership} offered={offered} />

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onHide} data-testid="button-hide-comparison"
          className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-sm font-semibold text-primary hover-elevate">
          Hide comparison <ChevronUp className="h-4 w-4" />
        </button>
        <Button type="button" size="lg" onClick={onContinue} data-testid="button-continue-trial">
          {billing ? "Continue with my free trial" : "Continue signing up"} <ArrowUp className="ml-2 h-4 w-4" />
        </Button>
      </div>
    </section>
  );
});

export default PlanComparison;
