import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Briefcase, CheckCircle2, GraduationCap, Heart, Landmark,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { AIRE, AUDIENCES, faqs, FUNCTIONS, HERO_TEXT, SALES_DESCRIPTION, SALES_TITLE, STEPS } from "@shared/salesSite.js";
import { trialLimitText } from "@/components/signup/TrialPanel";
import MuxPlayer from "@mux/mux-player-react";
import FunctionGraphic from "@/components/landing/FunctionGraphic";
import { usePlans } from "@/components/landing/usePlans";
import { scrollToSection, SectionLink, TrialCta } from "@/components/landing/shared";
import SiteHeader, { Brand, NavItem, navFor } from "@/components/landing/SiteHeader";
import GetStarted from "@/components/landing/Partnership";
import aireScreen from "@/assets/aire-app.webp";
import aireLogo from "@/assets/aire-logo.webp";
import PlatformFooterDetails from "@/components/landing/PlatformFooterDetails";

const AUDIENCE_ICONS = [Landmark, Briefcase, GraduationCap, Heart];

export default function SaasLanding() {
  const plans = usePlans();
  const navigate = useNavigate();
  const [question, setQuestion] = useState("0");
  const { billing, partnership, loaded } = plans;

  useEffect(() => {
    document.title = SALES_TITLE;
    document.querySelector('meta[name="description"]')?.setAttribute("content", SALES_DESCRIPTION);
  }, []);

  // Pricing moved to its own page; keep links to the old section working.
  useEffect(() => {
    if (window.location.hash === "#pricing") navigate("/iconnect/pricing", { replace: true });
  }, [navigate]);

  // Arriving from another page's menu: the sections settle once prices have loaded.
  useEffect(() => {
    if (loaded && window.location.hash) scrollToSection(window.location.hash.slice(1));
  }, [loaded]);

  const trial = billing && { days: billing.trialDays, plan: billing.trialPlanName, limits: trialLimitText(billing) };
  const reassurance = trial ? [`${trial.days} days of ${trial.plan}`, "No payment details required"] : ["Free trial"];

  return (
    <div className="min-h-screen bg-white text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader onSalesPage partnership={partnership} />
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
          <MuxPlayer playbackId="IfTKZc12OXco4x5pdIuGliPQUyIL2OyksJucCgiUPho" streamType="on-demand" title="iConnect overview"
            metadata={{ video_title: "iConnect overview" }} accentColor="#d10075" disableCookies
            className="aspect-video w-full min-w-0 overflow-hidden rounded-xl shadow-lg" data-testid="video-hero" />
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
            <p className="mt-2 max-w-3xl text-slate-600">
              Everything shares the same member records, so you can start with what you need and add more as you grow.
              What’s included depends on your plan. <a href="/iconnect/pricing#compare" className="font-semibold text-primary underline" data-testid="link-compare-plans">Compare plans</a>
            </p>
            <ul className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {FUNCTIONS.map((item) => (
                <li key={item.key} className="flex flex-col rounded-xl border bg-white p-5 shadow-sm" data-testid={`card-function-${item.key}`}>
                  <FunctionGraphic name={item.key} />
                  <h3 className="mt-4 text-lg font-bold">{item.title}</h3>
                  <p className="mt-1 text-sm text-slate-600">{item.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="aire" tabIndex={-1} className="scroll-mt-16 py-16 outline-none" aria-labelledby="aire-title">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 lg:grid-cols-[3fr_2fr]">
            <div>
              <img src={aireLogo} alt="" width="72" height="72" loading="lazy" className="mb-4 h-[72px] w-[72px]" />
              <p className="text-sm font-bold text-primary">{AIRE.name}</p>
              <h2 id="aire-title" className="mt-2 text-3xl font-bold tracking-tight md:text-4xl">{AIRE.heading}</h2>
              <p className="mt-3 text-slate-600">{AIRE.text}</p>
              <ul className="mt-6 grid gap-5 sm:grid-cols-2">
                {AIRE.features.map(([title, text]) => (
                  <li key={title} className="border-l-2 border-primary/40 pl-3">
                    <h3 className="font-bold">{title}</h3>
                    <p className="mt-1 text-sm text-slate-600">{text}</p>
                  </li>
                ))}
              </ul>
              <ul className="mt-6 flex gap-2 text-sm font-semibold" aria-label="Available for">
                <li className="rounded-full border px-4 py-1.5">iPhone (iOS)</li>
                <li className="rounded-full border px-4 py-1.5">Android</li>
              </ul>
              <p className="mt-4 text-xs text-slate-500">{AIRE.note}</p>
            </div>
            <figure className="mx-auto w-full max-w-[300px]">
              <img src={aireScreen} alt="The iConnect Aire menu on a phone, for a made-up organisation called Quillfern Society" width="586" height="1213" loading="lazy" className="h-auto w-full" />
              <figcaption className="mt-3 text-center text-xs text-slate-500">Shown with an example organisation</figcaption>
            </figure>
          </div>
        </section>

        {partnership ? (
          <GetStarted partnership={partnership} trial={trial}
            onExplore={() => navigate("/iconnect/pricing?billing=year")} />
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
                      <a href="/iconnect/pricing#compare" data-testid="link-faq-compare" className="mt-2 block font-semibold text-primary underline">
                        Compare all features
                      </a>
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
            {navFor(partnership).map(([id, label]) => <NavItem key={id} id={id} label={label} onSalesPage className="hover:text-primary" />)}
          </nav>
        </div>
        <PlatformFooterDetails className="mx-auto max-w-6xl border-t px-4 py-6" />
      </footer>
    </div>
  );
}
