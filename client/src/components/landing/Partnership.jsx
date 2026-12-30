import { ArrowRight, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { money } from "@/components/packages/LevelCards";
import { trackSalesEvent } from "@/lib/salesEvents";
import { annualOnly, deliveryText, durationText, SELF_SERVICE, workshopLength } from "@shared/salesSite.js";
import { WORKSHOP_PATH } from "@shared/launchWorkshop.js";
import BespokeCard from "./BespokeCard";
import { TrialCta } from "./shared";

const Tick = ({ children, className = "text-primary" }) => (
  <li className="flex items-start gap-2"><Check aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${className}`} />{children}</li>
);

/** Opens a link beside the current page, so a part-filled form is not lost. */
export const NEW_TAB = { target: "_blank", rel: "noopener" };

export const WORKSHOP_LABEL = "Request a Free Discovery Workshop";
const CARD_CTA = "mt-3 h-auto min-h-10 w-full whitespace-normal py-2 text-center";

export function WorkshopCta({ placement, planCode, className = "", newTab = false }) {
  return (
    <Button asChild size="lg" variant="outline" className={`bg-white text-primary ${className}`}>
      <a href={planCode ? `${WORKSHOP_PATH}?plan=${planCode}` : WORKSHOP_PATH} {...(newTab && NEW_TAB)} data-testid={`link-workshop-${placement}`} onClick={() => trackSalesEvent("workshop_enquiry_click", { placement })}>
        {WORKSHOP_LABEL}
        {newTab && <span className="sr-only"> (opens in a new tab)</span>}
      </a>
    </Button>
  );
}

/** "Get started your way": on your own, or with our team. */
export default function GetStarted({ partnership, trial, onExplore, bespoke = null, asPage = false, wording = {} }) {
  const Heading = asPage ? "h1" : "h2";
  return (
    <section id="launch-partnership" tabIndex={-1} className="scroll-mt-16 py-16 outline-none" aria-labelledby="start-title">
      <div className="mx-auto max-w-6xl px-4">
        <Heading id="start-title" className="text-3xl font-bold tracking-tight md:text-4xl">Get started your way.</Heading>
        <p className="mt-2 text-slate-600">{wording.intro ?? "A workspace built around your organisation. Set it up independently, or bring our experienced team into your project."}</p>
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          <article className="flex flex-col rounded-xl border p-6">
            <p className="text-sm font-bold text-primary">Self-service</p>
            <h3 className="mt-1 text-2xl font-bold">Launch independently.</h3>
            <p className="mt-3 text-slate-600">{wording.selfService ?? "Explore iConnect with a personalised trial and build your workspace at your own pace."}</p>
            <ul className="mt-4 flex-1 space-y-2 text-sm">{SELF_SERVICE.map((item) => <Tick key={item}>{item}</Tick>)}</ul>
            <div className="mt-6">
              <TrialCta placement="self-service" variant="outline" />
              {trial && <p className="mt-2 text-xs text-slate-500">{trial.days} days of {trial.plan} · No payment details required</p>}
            </div>
          </article>
          {/* Signature, when published, is the same card as beside the plans. */}
          {bespoke ? <BespokeCard offering={bespoke} /> : <article className="flex flex-col rounded-xl bg-[#2b1a33] p-6 text-white" data-testid="card-partnership">
            <p className="text-sm font-bold text-pink-300">{partnership.name}</p>
            <h3 className="mt-1 text-2xl font-bold">Your project. Our team.</h3>
            <p className="mt-3 text-white/80">{partnership.shortDescription}</p>
            <ul className="mt-4 flex-1 space-y-2 text-sm">
              {[...partnership.includedServices, durationText(partnership.packages)].map((item) => <Tick key={item} className="text-pink-300">{item}</Tick>)}
            </ul>
            <div className="mt-6">
              <Button type="button" size="lg" onClick={onExplore} data-testid="button-explore-packages">
                Explore Launch packages <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
              {annualOnly(partnership) && <p className="mt-2 text-xs text-white/70">Available with annual subscriptions</p>}
            </div>
          </article>}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-primary/20 bg-primary/5 p-6">
          <div className="max-w-2xl">
            <p className="text-sm font-bold text-primary">Complimentary, with no trial or subscription needed</p>
            <h3 className="mt-1 text-xl font-bold">Let’s plan your launch together.</h3>
            <p className="mt-2 text-sm text-slate-600">
              Request a {partnership.workshop.name.toLowerCase()} to explore {wording.workshopTopics ?? "your requirements, migration and project plan"}, {deliveryText(partnership)}.
              An enquiry is not a booking and commits you to nothing.
            </p>
          </div>
          <div className="flex flex-col items-start gap-2">
            <WorkshopCta placement="section" />
            {bespoke && (
              <button type="button" className="min-h-9 text-sm font-semibold text-primary underline" onClick={onExplore} data-testid="button-explore-packages">
                Explore Launch packages
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

const fee = (pkg) => `${pkg.pricePresentation === "from" ? "From " : ""}${money(pkg.feeMinor, pkg.currency)}`;

/** Annual-only packages wait for the annual view; without a billing switch there is nothing to select. */
export const offeredPackages = (partnership, billing, interval) =>
  (partnership?.packages || []).filter((p) => !billing || interval === "year" || !p.annualBillingEligible);

/** Why the monthly view lacks packages, with the way to see them. */
export function MonthlyPartnershipNote({ partnership, billing, interval, onShowAnnual }) {
  if (!partnership || !billing || interval !== "month" || !partnership.packages.some((p) => p.annualBillingEligible)) return null;
  return (
    <p className="mt-4 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm" data-testid="text-partnership-monthly">
      Want our team to run your implementation? The {partnership.name} is available
      {annualOnly(partnership) ? " exclusively" : ""} with annual billing.{" "}
      <button type="button" className="font-semibold text-primary underline" onClick={onShowAnnual} data-testid="button-show-annual">See annual pricing</button>
    </p>
  );
}

/** The small print under plan cards that show packages. */
export function PackageNotes({ partnership, offered }) {
  if (!offered.length) return null;
  return (
    <p className="mt-4 text-xs text-slate-500">
      {annualOnly(partnership) && "Launch Partnership is available with annual billing only. "}
      {offered.some((p) => p.pricePresentation === "from") && "Launch fees are indicative. "}
      Project scope, timescales and payment terms are agreed before work begins.
    </p>
  );
}

/** The managed implementation shown at the foot of a plan card. */
export function CardPackage({ pkg, open, onToggle, panelId = "package-details", newTab = false,
  cta = <WorkshopCta placement="card" planCode={pkg.planCode} className={CARD_CTA} newTab={newTab} /> }) {
  return (
    <div className="-mx-5 -mb-5 mt-4 rounded-b-xl border-t border-primary/20 bg-primary/5 p-5" data-testid={`card-package-${pkg.planCode}`}>
      <p className="text-xs font-semibold text-slate-500">Optional managed implementation</p>
      <p className="font-bold text-primary">{pkg.name} · {pkg.durationDays} {pkg.durationType === "working" ? "working " : ""}days</p>
      <p className="mt-1">
        {pkg.pricePresentation === "from" && <span className="mr-2 text-sm text-slate-500">From</span>}
        <span className="text-2xl font-bold">{money(pkg.feeMinor, pkg.currency)}</span>
        <span className="text-sm text-slate-500"> + VAT</span>
      </p>
      <p className="mt-1 text-xs text-slate-500">One-off project fee. Complimentary {workshopLength(pkg.workshop.durationDays)} workshop and staged payments.</p>
      {cta}
      <button type="button" className="mt-2 min-h-9 text-left text-sm font-semibold text-primary underline-offset-2 hover:underline"
        aria-expanded={open} aria-controls={panelId} onClick={onToggle} data-testid={`button-package-details-${pkg.planCode}`}>
        {open ? "Hide" : "View"} Launch Partnership details
      </button>
    </div>
  );
}

export function PackageDetails({ pkg, onClose, titleId = "package-details-title", action = <WorkshopCta placement="details" planCode={pkg.planCode} className="mt-4" /> }) {
  return (
    <div className="mt-4 rounded-xl border border-primary/30 p-5 md:p-6" data-testid="panel-package-details">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-primary">{pkg.offeringName}</p>
          <h3 id={titleId} tabIndex={-1} className="scroll-mt-20 text-2xl font-bold outline-none">{pkg.name}</h3>
          <p className="text-sm text-slate-600">
            {fee(pkg)} + VAT, one-off · {pkg.durationDays} {pkg.durationType} days target implementation
            {pkg.annualBillingEligible ? " · with an annual subscription" : ""}
          </p>
        </div>
        <Button type="button" variant="outline" size="icon" aria-label="Close details" onClick={onClose}><X className="h-4 w-4" /></Button>
      </div>
      <p className="mt-3 font-semibold">{pkg.shortDescription}</p>
      <p className="mt-2 whitespace-pre-line text-sm text-slate-600">{pkg.fullDescription}</p>
      <div className="mt-5 grid gap-6 md:grid-cols-2">
        <div>
          <h4 className="font-bold">Included services</h4>
          <ul className="mt-2 space-y-2 text-sm">{pkg.includedServices.map((item) => <Tick key={item}>{item}</Tick>)}</ul>
          <h4 className="mt-5 font-bold">Complimentary {workshopLength(pkg.workshop.durationDays)} {pkg.workshop.name.toLowerCase()}</h4>
          <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{pkg.workshop.description}</p>
          <p className="mt-1 text-sm text-slate-600">Held {deliveryText(pkg)}.</p>
        </div>
        <div>
          <h4 className="font-bold">Staged payments</h4>
          <ol className="mt-2 divide-y border-y text-sm">
            {pkg.paymentStages.map((stage, index) => (
              <li key={index} className="flex justify-between gap-4 py-2">
                <span><span className="block font-semibold">{stage.name}</span><span className="text-slate-500">{stage.milestone}</span></span>
                <span className="whitespace-nowrap text-right"><span className="block font-semibold">{money(stage.amountMinor, pkg.currency)}</span><span className="text-slate-500">{stage.percentage}%</span></span>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-xs text-slate-500">Amounts exclude VAT. Project scope, timescales and payment terms are agreed before work begins.</p>
          {action}
        </div>
      </div>
    </div>
  );
}
