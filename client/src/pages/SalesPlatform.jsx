import { useEffect } from "react";
import PlatformOverview from "@/components/landing/PlatformOverview";
import SiteHeader from "@/components/landing/SiteHeader";
import SalesFooter from "@/components/landing/SalesFooter";
import TrialBanner from "@/components/landing/TrialBanner";
import { usePlans } from "@/components/landing/usePlans";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { PLATFORM_INTRO, PLATFORM_TITLE } from "@shared/salesSite.js";

export default function SalesPlatform() {
  const { billing, partnership } = usePlans();

  useEffect(() => {
    document.title = PLATFORM_TITLE;
    document.querySelector('meta[name="description"]')?.setAttribute("content", PLATFORM_INTRO);
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader />
      <main className="flex-1">
        <PlatformOverview asPage />
        <TrialBanner billing={billing} placement="platform" />
      </main>
      <SalesFooter partnership={partnership} />
    </div>
  );
}
