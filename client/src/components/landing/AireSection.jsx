import { AIRE } from "@shared/salesSite.js";
import aireScreen from "@/assets/aire-app.webp";
import aireLogo from "@/assets/aire-logo.webp";

/** The member app, shared by the sales pages. `aire` is the wording. */
export default function AireSection({ aire = AIRE }) {
  return (
    <section id="aire" tabIndex={-1} className="scroll-mt-16 py-16 outline-none" aria-labelledby="aire-title">
      <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 lg:grid-cols-[3fr_2fr]">
        <div>
          <img src={aireLogo} alt="" width="72" height="72" loading="lazy" className="mb-4 h-[72px] w-[72px]" />
          <p className="text-sm font-bold text-primary">{aire.name}</p>
          <h2 id="aire-title" className="mt-2 text-3xl font-bold tracking-tight md:text-4xl">{aire.heading}</h2>
          <p className="mt-3 text-slate-600">{aire.text}</p>
          <ul className="mt-6 grid gap-5 sm:grid-cols-2">
            {aire.features.map(([title, text]) => (
              <li key={title} className="border-l-2 border-primary/40 pl-3">
                <h3 className="font-bold">{title}</h3>
                <p className="mt-1 text-sm text-slate-600">{text}</p>
              </li>
            ))}
          </ul>
          <ul className="mt-6 flex gap-2 text-sm font-semibold" aria-label="Available for">
            <li className="rounded-full border px-4 py-1.5">iPhone (iOS)</li>
            <li className="rounded-full border px-4 py-1.5">Android</li>
          </ul>
          <p className="mt-4 text-xs text-slate-500">{aire.note}</p>
        </div>
        <figure className="mx-auto w-full max-w-[300px]">
          <img src={aireScreen} alt="The iConnect Aire menu on a phone, for a made-up organisation called Quillfern Society" width="586" height="1213" loading="lazy" className="h-auto w-full" />
          <figcaption className="mt-3 text-center text-xs text-slate-500">Shown with an example organisation</figcaption>
        </figure>
      </div>
    </section>
  );
}
