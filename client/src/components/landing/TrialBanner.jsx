import { TrialCta } from "@/components/landing/shared";

/** The closing call to start a trial. `billing` is from platform admin, or null when not known. */
export default function TrialBanner({ billing, placement }) {
  return (
    <section className="px-4 py-12" aria-labelledby="final-title">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-6 rounded-2xl bg-primary p-8 text-white md:p-10">
        <div>
          <h2 id="final-title" className="text-3xl font-bold tracking-tight md:text-4xl">Give your members more.</h2>
          <p className="mt-2">Bring your organisation together with iConnect.</p>
        </div>
        <div className="text-center">
          <TrialCta placement={placement} variant="secondary" className="bg-white text-primary" />
          {billing && <p className="mt-2 text-xs">{billing.trialDays} days of {billing.trialPlanName} · No card needed</p>}
        </div>
      </div>
    </section>
  );
}
