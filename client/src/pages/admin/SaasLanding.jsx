import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
  Briefcase, CheckCircle2, GraduationCap, Heart, Landmark,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { AUDIENCES, faqs, HERO_TEXT, PARTNERSHIP_PATH, PLATFORM_PATH, SALES_DESCRIPTION, SALES_TITLE } from "@shared/salesSite.js";
import { trialLimitText } from "@/components/signup/TrialPanel";
import MuxPlayer from "@mux/mux-player-react";
import PlatformOverview from "@/components/landing/PlatformOverview";
import TrialBanner from "@/components/landing/TrialBanner";
import { usePlans } from "@/components/landing/usePlans";
import { scrollToSection, TrialCta } from "@/components/landing/shared";
import SiteHeader from "@/components/landing/SiteHeader";
import SalesFooter from "@/components/landing/SalesFooter";
import GetStarted from "@/components/landing/Partnership";
import AireSection from "@/components/landing/AireSection";
import StepsSection from "@/components/landing/StepsSection";
import FaqSection from "@/components/landing/FaqSection";

const AUDIENCE_ICONS = [Landmark, Briefcase, GraduationCap, Heart];

export default function SaasLanding() {
  const plans = usePlans();
  const navigate = useNavigate();
  const { billing, partnership, bespoke, loaded } = plans;

  useEffect(() => {
    document.title = SALES_TITLE;
    document.querySelector('meta[name="description"]')?.setAttribute("content", SALES_DESCRIPTION);
  }, []);

  // Pricing, Platform and Launch Partnership have their own pages; keep links to the old sections working.
  useEffect(() => {
    const moved = { "#pricing": "/iconnect/pricing", "#platform": PLATFORM_PATH, "#launch-partnership": PARTNERSHIP_PATH }[window.location.hash];
    if (moved) navigate(moved, { replace: true });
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
                  ? <a href={PARTNERSHIP_PATH} data-testid="link-launch-team">Launch with our team</a>
                  : <a href={PLATFORM_PATH} data-testid="link-explore">Explore the platform</a>}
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

        <PlatformOverview />

        <AireSection />

        {partnership ? (
          <GetStarted partnership={partnership} bespoke={bespoke} trial={trial}
            onExplore={() => navigate("/iconnect/pricing?billing=year")} />
        ) : (
          <StepsSection />
        )}

        <FaqSection items={faqs(trial, partnership)} intro="A few things to know before you start your iConnect trial." />

        <TrialBanner billing={billing} placement="final" />
      </main>

      <SalesFooter onSalesPage partnership={partnership} />
    </div>
  );
}
