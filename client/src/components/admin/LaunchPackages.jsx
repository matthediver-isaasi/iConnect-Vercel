import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CardPackage, PackageDetails, WORKSHOP_LABEL } from "@/components/landing/Partnership";
import { useWorkspaceWorkshop } from "@/components/admin/WorkshopCard";
import { annualOnly, durationText } from "@shared/salesSite.js";

/** What the public pricing page publishes beside the levels: Launch Partnership and Signature. */
export function usePublicOffers(enabled) {
  return useQuery({
    queryKey: ["public-package-offers"],
    enabled,
    queryFn: async () => {
      const response = await fetch("/api/public/package-levels");
      if (!response.ok) throw new Error("Launch packages could not be loaded");
      const { launchPartnership, bespoke } = await response.json();
      return { partnership: launchPartnership || null, bespoke: bespoke || null };
    },
  });
}

export function BookWorkshopButton({ planCode, className = "mt-4", children = "Book your free workshop" }) {
  return <Button asChild variant="outline" className={className}><Link to={`/admin/launch-workshop?plan=${planCode}`}>{children}</Link></Button>;
}

/** The plan card's button for a signed-in workspace that books inside /admin. */
export function CardBookButton({ planCode }) {
  return <BookWorkshopButton planCode={planCode} className="mt-3 h-auto w-full whitespace-normal py-2 text-center text-primary">{WORKSHOP_LABEL}</BookWorkshopButton>;
}

/** The published Launch Partnership offer, as on /iconnect, for self-serve workspaces. */
export default function LaunchPackages() {
  const { data: workshop } = useWorkspaceWorkshop();
  const offered = Boolean(workshop?.eligible || workshop?.booking);
  const partnership = usePublicOffers(offered).data?.partnership;
  const [explore, setExplore] = useState(false);
  const [open, setOpen] = useState("");
  if (!offered || !partnership?.packages?.length) return null;
  const selected = partnership.packages.find((pkg) => pkg.planCode === open);

  return (
    <section aria-label={partnership.name} className="space-y-4">
      <article className="rounded-xl bg-[#2b1a33] p-6 text-white" data-testid="card-partnership">
        <p className="text-sm font-bold text-pink-300">{partnership.name}</p>
        <h2 className="mt-1 text-2xl font-bold">Your project. Our team.</h2>
        <p className="mt-3 text-white/80">{partnership.shortDescription}</p>
        <ul className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          {[...partnership.includedServices, durationText(partnership.packages)].map((item) => (
            <li key={item} className="flex items-start gap-2"><Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-pink-300" />{item}</li>
          ))}
        </ul>
        <Button type="button" className="mt-6" aria-expanded={explore} data-testid="button-explore-packages"
          onClick={() => { setExplore(!explore); setOpen(""); }}>
          {explore ? "Hide Launch packages" : "Explore Launch packages"} <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
        {annualOnly(partnership) && <p className="mt-2 text-xs text-white/70">Available with annual subscriptions</p>}
      </article>
      {explore && (
        <div className="grid gap-4 md:grid-cols-3">
          {partnership.packages.map((pkg) => (
            <div key={pkg.planCode} className="rounded-xl border bg-card p-5">
              <h3 className="text-lg font-bold">{pkg.planName}</h3>
              <CardPackage pkg={pkg} open={open === pkg.planCode} cta={workshop.booking ? null : <CardBookButton planCode={pkg.planCode} />} onToggle={() => setOpen(open === pkg.planCode ? "" : pkg.planCode)} />
            </div>
          ))}
        </div>
      )}
      {selected && (
        <div id="package-details" className="rounded-xl bg-card">
          <PackageDetails pkg={selected} onClose={() => setOpen("")}
            action={workshop.booking ? null : <BookWorkshopButton planCode={selected.planCode} />} />
        </div>
      )}
    </section>
  );
}
