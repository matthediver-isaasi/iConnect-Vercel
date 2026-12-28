import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trackSalesEvent } from "@/lib/salesEvents";
import { SCOPE_NOTE } from "@shared/bespoke.js";

/** The enquiry-only offering beside the plans. The billing toggle never changes it. */
export default function BespokeCard({ offering }) {
  return (
    <article className="flex flex-col rounded-xl bg-[#2b1a33] p-5 text-white shadow-sm" data-testid="card-bespoke">
      <h3 className="text-xl font-bold">{offering.name}</h3>
      <p className="text-sm text-white/80">{offering.subtitle}</p>
      <p className="mt-3 text-4xl font-bold">{offering.priceHeading}</p>
      <p className="text-xs font-semibold text-pink-300">{offering.priceDescription}</p>
      <p className="mt-3 border-t border-white/15 pt-3 text-sm">{offering.description}</p>
      <ul className="mt-4 flex-1 space-y-2 text-sm">
        {offering.benefits.map((benefit) => (
          <li key={benefit} className="flex items-start gap-2"><Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-pink-300" />{benefit}</li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-white/60">{SCOPE_NOTE}</p>
      <Button asChild className="mt-3 w-full">
        <a href={offering.ctaUrl} data-testid="link-bespoke-enquiry" onClick={() => trackSalesEvent("bespoke_enquiry_click")}>{offering.ctaText}</a>
      </Button>
    </article>
  );
}
