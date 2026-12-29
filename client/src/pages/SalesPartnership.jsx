import { useEffect } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import GetStarted from "@/components/landing/Partnership";
import SiteHeader from "@/components/landing/SiteHeader";
import SalesFooter from "@/components/landing/SalesFooter";
import { usePlans } from "@/components/landing/usePlans";
import { trialLimitText } from "@/components/signup/TrialPanel";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { PARTNERSHIP_TITLE } from "@shared/salesSite.js";

export default function SalesPartnership() {
  const { billing, partnership, bespoke, loaded } = usePlans();
  const navigate = useNavigate();
  const trial = billing && { days: billing.trialDays, plan: billing.trialPlanName, limits: trialLimitText(billing) };

  useEffect(() => { document.title = PARTNERSHIP_TITLE; }, []);

  // There is nothing to show until a package is published in platform admin.
  if (loaded && !partnership) return <Navigate to="/iconnect" replace />;

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader />
      <main className="flex-1">
        {partnership && (
          <GetStarted asPage partnership={partnership} bespoke={bespoke} trial={trial}
            onExplore={() => navigate("/iconnect/pricing?billing=year")} />
        )}
      </main>
      <SalesFooter partnership={partnership} />
    </div>
  );
}
