import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import MuxPlayer from "@mux/mux-player-react";
import { Briefcase, Check, CheckCircle2, Cog, PawPrint, Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { COMMERCIAL, commercialFaqs, PARTNERSHIP_PATH, PLATFORM_PATH } from "@shared/salesSite.js";
import { trialLimitText } from "@/components/signup/TrialPanel";
import AireSection from "@/components/landing/AireSection";
import FaqSection from "@/components/landing/FaqSection";
import { COMMERCIAL_GRAPHICS } from "@/components/landing/FunctionGraphic";
import GetStarted from "@/components/landing/Partnership";
import PlatformOverview from "@/components/landing/PlatformOverview";
import SalesFooter from "@/components/landing/SalesFooter";
import SiteHeader from "@/components/landing/SiteHeader";
import StepsSection from "@/components/landing/StepsSection";
import TrialBanner from "@/components/landing/TrialBanner";
import { scrollToSection, TrialCta } from "@/components/landing/shared";
import { usePlans } from "@/components/landing/usePlans";
import { trackSalesEvent } from "@/lib/salesEvents";
import { WORKSHOP_PATH } from "@shared/launchWorkshop.js";
import communityPhoto from "@/assets/commercial-community.webp";

const AUDIENCE_ICONS = [Stethoscope, PawPrint, Cog, Briefcase];

/** Sets the page's title, description and no-index instruction, and undoes them on leaving. */
function usePageHead() {
  useEffect(() => {
    const title = document.title;
    document.title = COMMERCIAL.title;
    const description = document.querySelector('meta[name="description"]');
    const previous = description?.getAttribute("content");
    description?.setAttribute("content", COMMERCIAL.description);
    // Not to be indexed until the owner launches the page.
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex, nofollow";
    document.head.appendChild(robots);
    return () => {
      document.title = title;
      if (description && previous != null) description.setAttribute("content", previous);
      robots.remove();
    };
  }, []);
}

export default function SalesCommercial() {
  const { billing, partnership, bespoke, loaded } = usePlans();
  const navigate = useNavigate();
  const { hero, proposition, final } = COMMERCIAL;
  usePageHead();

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
            <p className="mb-3 text-sm font-bold text-primary">{hero.eyebrow}</p>
            <h1 className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl sm:leading-[1.1]" data-testid="text-commercial-title">
              <span className="block">{hero.heading[0]}</span> <span className="block text-primary">{hero.heading[1]}</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg text-slate-600">{hero.text}</p>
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
          <MuxPlayer playbackId="5omQr02kvoK00nnOf8es3ZORs5XDTV8Zww8WZClZSXTfY" streamType="on-demand" title="iConnect introduction for commercial organisations"
            metadata={{ video_title: "iConnect introduction for commercial organisations" }} accentColor="#d10075" disableCookies
            className="aspect-video w-full min-w-0 overflow-hidden rounded-xl shadow-lg" data-testid="video-hero" />
        </section>

        <section aria-labelledby="audience-title">
          <div className="mx-auto max-w-6xl px-4 pb-10">
            <div className="flex flex-col gap-4 border-y py-5 lg:flex-row lg:items-center lg:justify-between lg:gap-8">
              <h2 id="audience-title" className="text-sm font-bold lg:max-w-[16rem]">{COMMERCIAL.audienceHeading}</h2>
              <ul className="grid grid-cols-2 gap-3 text-sm font-medium text-slate-600 lg:flex lg:gap-8">
                {COMMERCIAL.audiences.map((name, index) => {
                  const Icon = AUDIENCE_ICONS[index];
                  return <li key={name} className="flex items-center gap-2"><Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />{name}</li>;
                })}
              </ul>
            </div>
          </div>
        </section>

        <section className="pb-16 pt-6" aria-labelledby="proposition-title">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 lg:grid-cols-[9fr_11fr]">
            <div className="lg:order-2">
              <h2 id="proposition-title" className="text-3xl font-bold tracking-tight md:text-4xl">{proposition.heading}</h2>
              <p className="mt-3 text-slate-600">{proposition.text}</p>
              <ul className="mt-6 grid gap-5 sm:grid-cols-2">
                {proposition.points.map(([title, text]) => (
                  <li key={title} className="flex gap-2">
                    <Check aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-primary" />
                    <div>
                      <h3 className="font-bold">{title}</h3>
                      <p className="mt-1 text-sm text-slate-600">{text}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
            <img src={communityPhoto} width="1120" height="840" loading="lazy"
              alt="Five professionals in conversation at a business networking event, one holding a tablet"
              className="h-auto w-full rounded-xl" />
          </div>
        </section>

        <PlatformOverview cards={COMMERCIAL.functions} intro={COMMERCIAL.platformIntro} graphics={COMMERCIAL_GRAPHICS} ymBanner={false} fillLastRow />

        <AireSection aire={COMMERCIAL.aire} />

        {partnership ? (
          <GetStarted partnership={partnership} bespoke={bespoke && { ...bespoke, ...COMMERCIAL.signature }} trial={trial}
            wording={COMMERCIAL.getStarted} onExplore={() => navigate("/iconnect/pricing?billing=year")} />
        ) : (
          <StepsSection />
        )}

        <FaqSection items={commercialFaqs(trial, partnership, partnership && bespoke)} />

        <TrialBanner billing={billing} placement="final" title={final.heading} text={final.text} note="No payment details required"
          secondary={partnership && (
            <Button asChild size="lg" variant="outline" className="border-white bg-transparent text-white">
              <a href={WORKSHOP_PATH} data-testid="link-talk-to-team" onClick={() => trackSalesEvent("workshop_enquiry_click", { placement: "final" })}>Talk to our team</a>
            </Button>
          )} />
      </main>

      <SalesFooter onSalesPage partnership={partnership} />
    </div>
  );
}
