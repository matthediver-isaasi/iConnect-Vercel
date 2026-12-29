import { useEffect, useState } from "react";
import LevelCards from "@/components/packages/LevelCards";
import BespokeCard from "@/components/landing/BespokeCard";
import { CardPackage, MonthlyPartnershipNote, offeredPackages, PackageDetails, PackageNotes, WorkshopCta } from "@/components/landing/Partnership";
import { scrollToSection } from "@/components/landing/shared";
import { BookWorkshopButton, CardBookButton } from "@/components/admin/LaunchPackages";
import { useWorkspaceWorkshop } from "@/components/admin/WorkshopCard";

// The Launch Partnership block higher up the page has its own panel, so these ids differ from its.
const PANEL_ID = "plan-package-details";
const TITLE_ID = "plan-package-details-title";

/**
 * The level cards with the published offers, as on the public pricing page.
 * `billing` is null while billing is off: no prices and no interval to choose.
 */
export default function PlanCards({ levels, allLevels, renderAction, billing = null, interval, onIntervalChange, offers }) {
  const { data: workshop } = useWorkspaceWorkshop();
  const [details, setDetails] = useState("");
  const { partnership, bespoke } = offers || {};
  const offered = offeredPackages(partnership, billing, interval).filter((p) => levels.some((level) => level.code === p.planCode));
  const shown = offered.find((p) => p.planCode === details);

  useEffect(() => {
    if (shown) scrollToSection(TITLE_ID);
  }, [shown?.planCode]);

  // Unknown until the workshop loads; someone already booked is offered nothing.
  let action = null;
  if (shown && workshop && !workshop.booking) {
    action = workshop.eligible ? <BookWorkshopButton planCode={shown.planCode} />
      : <WorkshopCta placement="details" planCode={shown.planCode} className="mt-4" newTab />;
  }

  return (
    <>
      <LevelCards
        levels={levels}
        allLevels={allLevels}
        renderAction={renderAction}
        currency={billing?.currency}
        interval={interval}
        renderFoot={(level) => {
          const pkg = offered.find((p) => p.planCode === level.code);
          // As below: nothing until the workshop loads, or once booked.
          const cta = !workshop || workshop.booking ? { cta: null }
            : workshop.eligible ? { cta: <CardBookButton planCode={level.code} /> } : { newTab: true };
          return pkg && (
            <CardPackage pkg={pkg} panelId={PANEL_ID} {...cta} open={details === level.code}
              onToggle={() => setDetails(details === level.code ? "" : level.code)} />
          );
        }}
        extra={bespoke && <BespokeCard offering={bespoke} newTab />}
      />
      <div id={PANEL_ID}>
        {shown && (
          <PackageDetails pkg={shown} titleId={TITLE_ID} action={action}
            onClose={() => { setDetails(""); scrollToSection("upgrade"); }} />
        )}
      </div>
      {levels.length > 0 && (
        <MonthlyPartnershipNote partnership={partnership} billing={billing} interval={interval} onShowAnnual={() => onIntervalChange("year")} />
      )}
      <PackageNotes partnership={partnership} offered={offered} />
    </>
  );
}
