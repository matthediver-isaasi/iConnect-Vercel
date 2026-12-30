import { STEPS } from "@shared/salesSite.js";
import { TrialCta } from "./shared";

/** Shown in place of "Get started your way" until a Launch Partnership is published. */
export default function StepsSection() {
  return (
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
  );
}
