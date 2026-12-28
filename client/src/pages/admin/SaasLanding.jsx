import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Briefcase, Building2, CalendarDays, CheckCircle2, GraduationCap, Heart, Landmark, LayoutTemplate, Menu, MessageCircle, Users, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { ICONNECT_BRAND, ICONNECT_LOGO } from "@/lib/iconnectBrand";
import { AUDIENCES, faqs, HERO_TEXT, OUTCOMES, SALES_DESCRIPTION, SALES_TITLE, STEPS } from "@shared/salesSite.js";
import { trialLimitText } from "@/components/signup/TrialPanel";
import { HeroVisual, OUTCOME_VISUALS } from "@/components/landing/ProductVisuals";
import Pricing from "@/components/landing/Pricing";
import { scrollToSection, SectionLink, TrialCta } from "@/components/landing/shared";
import GetStarted from "@/components/landing/Partnership";
import PlatformFooterDetails from "@/components/landing/PlatformFooterDetails";

const NAV = [["platform", "Platform"], ["who-its-for", "Who it’s for"], ["launch-partnership", "Launch Partnership"], ["pricing", "Pricing"], ["faqs", "FAQs"]];
// The partnership link only exists once something is published in platform admin.
const navFor = (partnership) => NAV.filter(([id]) => partnership || id !== "launch-partnership");
const AUDIENCE_ICONS = [Landmark, Briefcase, GraduationCap, Heart];
const OUTCOME_ICONS = { membership: Users, website: LayoutTemplate, events: CalendarDays, community: MessageCircle, learning: GraduationCap, operations: Building2 };

const Brand = () => (
  <span className="flex items-center gap-2">
    <img src={ICONNECT_LOGO} alt="" width="32" height="32" className="h-8 w-8" />
    <span className="text-xl font-bold">iConnect</span>
  </span>
);

function Header({ partnership }) {
  const [open, setOpen] = useState(false);
  const links = (className) => navFor(partnership).map(([id, label]) => (
    <SectionLink key={id} to={id} className={className} testId={`link-nav-${id}`} onNavigate={() => setOpen(false)}>{label}</SectionLink>
  ));
  return (
    <header className="sticky top-0 z-40 border-b bg-white" onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
        <Brand />
        <nav aria-label="Main" className="hidden gap-6 lg:flex">{links("text-sm font-medium text-slate-600 hover:text-primary")}</nav>
        <div className="flex items-center gap-3">
          <Link to="/admin/login" className="text-sm font-semibold hover:text-primary" data-testid="link-login">Log in</Link>
          <TrialCta placement="header" className="hidden sm:inline-flex" />
          <Button type="button" variant="outline" size="icon" className="lg:hidden" aria-expanded={open} aria-controls="mobile-menu"
            aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)} data-testid="button-menu">
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </Button>
        </div>
      </div>
      {open && (
        <nav id="mobile-menu" aria-label="Main" className="border-t px-4 py-2 lg:hidden">
          {links("block py-3 font-medium")}
          <TrialCta placement="menu" className="my-2 w-full" />
        </nav>
      )}
    </header>
  );
}

export default function SaasLanding() {
  const navigate = useNavigate();
  const [plans, setPlans] = useState({ loaded: false, levels: [], billing: null, partnership: null });
  const [interval, setInterval] = useState("month");
  const [comparing, setComparing] = useState(false);
  const [question, setQuestion] = useState("0");
  const { billing, partnership, loaded } = plans;

  useEffect(() => {
    fetch("/api/public/package-levels")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((json) => setPlans({ loaded: true, levels: json?.levels || [], billing: json?.billing || null, partnership: json?.launchPartnership || null }));
  }, []);

  useEffect(() => {
    document.title = SALES_TITLE;
    document.querySelector('meta[name="description"]')?.setAttribute("content", SALES_DESCRIPTION);
  }, []);

  useEffect(() => {
    fetch("/api/auth/tenant-user-me", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (data?.authenticated && data.tenantUser) navigate("/admin/dashboard"); })
      .catch(() => {});
  }, [navigate]);

  const trial = billing && { days: billing.trialDays, plan: billing.trialPlanName, limits: trialLimitText(billing) };
  const reassurance = trial ? [`${trial.days} days of ${trial.plan}`, "No payment details required"] : ["Free trial"];

  return (
    <div className="min-h-screen bg-white text-slate-900" style={ICONNECT_BRAND}>
      <Header partnership={partnership} />
      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-10 lg:grid-cols-2 lg:py-16">
          <div>
            <h1 className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl sm:leading-[1.1]" data-testid="text-landing-title">
              <span className="block">One platform.</span> <span className="block">A stronger member</span> <span className="block text-primary">community.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg text-slate-600">{HERO_TEXT}</p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <TrialCta placement="hero" />
              {/* Holds its place until we know which of the two it is. */}
              <Button asChild size="lg" variant="outline" className={loaded ? "" : "invisible"}>
                {partnership
                  ? <SectionLink to="launch-partnership" testId="link-launch-team">Launch with our team</SectionLink>
                  : <SectionLink to="platform" testId="link-explore">Explore the platform</SectionLink>}
              </Button>
            </div>
            <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm font-semibold" data-testid="list-reassurance">
              {reassurance.map((item) => (
                <li key={item} className="flex items-center gap-2"><CheckCircle2 aria-hidden="true" className="h-4 w-4 text-primary" />{item}</li>
              ))}
            </ul>
          </div>
          <HeroVisual />
        </section>

        <section id="who-its-for" tabIndex={-1} className="scroll-mt-16 outline-none" aria-labelledby="audience-title">
          <div className="mx-auto max-w-6xl px-4 pb-10">
            <div className="flex flex-col gap-4 border-y py-5 lg:flex-row lg:items-center lg:justify-between">
              <h2 id="audience-title" className="text-sm font-bold">Built for member-led organisations</h2>
              <ul className="grid grid-cols-2 gap-3 text-sm font-medium text-slate-600 lg:flex lg:gap-10">
                {AUDIENCES.map((name, index) => {
                  const Icon = AUDIENCE_ICONS[index];
                  return <li key={name} className="flex items-center gap-2"><Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />{name}</li>;
                })}
              </ul>
            </div>
          </div>
        </section>

        <section id="platform" tabIndex={-1} className="scroll-mt-16 bg-slate-50 py-16 outline-none" aria-labelledby="platform-title">
          <div className="mx-auto max-w-6xl px-4">
            <h2 id="platform-title" className="text-3xl font-bold tracking-tight md:text-4xl">Everything you do. Better connected.</h2>
            <p className="mt-2 text-slate-600">Six ways iConnect helps your organisation deliver more value with less complexity. What’s included depends on your plan.</p>
            <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {OUTCOMES.map((outcome) => {
                const Icon = OUTCOME_ICONS[outcome.key];
                return (
                  <article key={outcome.key} className="flex flex-col rounded-xl border bg-white p-5 shadow-sm">
                    <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10"><Icon aria-hidden="true" className="h-5 w-5 text-primary" /></span>
                    <h3 className="mt-3 text-lg font-bold">{outcome.title}</h3>
                    <p className="mt-1 flex-1 text-sm text-slate-600">{outcome.text}</p>
                    {OUTCOME_VISUALS[outcome.key]}
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {partnership ? (
          <GetStarted partnership={partnership} trial={trial}
            onExplore={() => { setInterval("year"); scrollToSection("pricing"); }} />
        ) : (
          <section className="px-4 py-12" aria-labelledby="steps-title">
            <div className="mx-auto max-w-6xl rounded-2xl bg-[#2b1a33] p-6 text-white md:p-8">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 id="steps-title" className="text-3xl font-bold tracking-tight">Get started in three simple steps.</h2>
                  <p className="mt-1 text-white/75">A trial workspace shaped around the way your organisation works.</p>
                </div>
                <TrialCta placement="steps" />
              </div>
              <ol className="mt-6 grid gap-4 md:grid-cols-3">
                {STEPS.map((step, index) => (
                  <li key={step.title} className="rounded-xl border border-white/15 bg-white/5 p-5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-sm font-bold text-primary">{index + 1}</span>
                    <h3 className="mt-3 text-lg font-bold">{step.title}</h3>
                    <p className="mt-1 text-sm text-white/75">{step.text}</p>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        )}

        <Pricing plans={plans} open={comparing} onOpenChange={setComparing} interval={interval} onIntervalChange={setInterval} />

        <section id="faqs" tabIndex={-1} className="scroll-mt-16 bg-slate-50 py-16 outline-none" aria-labelledby="faqs-title">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 lg:grid-cols-[1fr_2fr]">
            <div>
              <h2 id="faqs-title" className="text-3xl font-bold tracking-tight md:text-4xl">Frequently asked questions.</h2>
              <p className="mt-2 text-slate-600">A few things to know before you start your iConnect trial.</p>
            </div>
            <Accordion type="single" collapsible value={question} onValueChange={setQuestion} className="space-y-2">
              {faqs(trial, partnership).map((item, index) => (
                <AccordionItem key={index} value={String(index)} className="rounded-xl border bg-white px-4">
                  <AccordionTrigger className="text-left font-semibold" data-testid={`button-faq-${index}`}>{item.q}</AccordionTrigger>
                  <AccordionContent className="text-slate-600">
                    {item.a}
                    {item.compare && (
                      <SectionLink to="pricing" testId="link-faq-compare" className="mt-2 block font-semibold text-primary underline"
                        onNavigate={() => setComparing(true)}>
                        Compare all features
                      </SectionLink>
                    )}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </section>

        <section className="px-4 py-12" aria-labelledby="final-title">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-6 rounded-2xl bg-primary p-8 text-white md:p-10">
            <div>
              <h2 id="final-title" className="text-3xl font-bold tracking-tight md:text-4xl">Give your members more.</h2>
              <p className="mt-2">Bring your organisation together with iConnect.</p>
            </div>
            <div className="text-center">
              <TrialCta placement="final" variant="secondary" className="bg-white text-primary" />
              {trial && <p className="mt-2 text-xs">{trial.days} days of {trial.plan} · No card needed</p>}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6">
          <Brand />
          <nav aria-label="Footer" className="flex gap-6 text-sm text-slate-600">
            {navFor(partnership).filter(([id]) => id !== "who-its-for").map(([id, label]) => <SectionLink key={id} to={id} className="hover:text-primary">{label}</SectionLink>)}
          </nav>
        </div>
        <PlatformFooterDetails className="mx-auto max-w-6xl border-t px-4 py-6" />
      </footer>
    </div>
  );
}
