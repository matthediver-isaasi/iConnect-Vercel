import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Pricing from "@/components/landing/Pricing";
import SiteHeader from "@/components/landing/SiteHeader";
import SalesFooter from "@/components/landing/SalesFooter";
import { usePlans } from "@/components/landing/usePlans";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { PARTNERSHIP_PATH } from "@shared/salesSite.js";

export default function SalesPricing() {
  const plans = usePlans();
  const navigate = useNavigate();
  const [interval, setInterval] = useState(() => (new URLSearchParams(window.location.search).get("billing") === "month" ? "month" : "year"));
  const [comparing, setComparing] = useState(() => window.location.hash === "#compare");

  useEffect(() => { document.title = "Pricing | iConnect"; }, []);

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader />
      <main className="flex-1">
        <Pricing plans={plans} open={comparing} onOpenChange={setComparing} interval={interval} onIntervalChange={setInterval}
          onExplorePartnership={() => navigate(PARTNERSHIP_PATH)} />
      </main>
      <SalesFooter partnership={plans.partnership} />
    </div>
  );
}
