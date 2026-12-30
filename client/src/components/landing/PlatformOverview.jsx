import FunctionGraphic from "@/components/landing/FunctionGraphic";
import YmBanner from "@/components/landing/YmBanner";
import { FUNCTIONS, PLATFORM_HEADING, PLATFORM_INTRO } from "@shared/salesSite.js";

/**
 * The platform overview, shared by the sales pages. `asPage` raises the headings a level.
 * `fillLastRow` is for a list one over a multiple of three: on wide screens the last
 * four cards share a row, so none is left on its own.
 */
export default function PlatformOverview({ asPage = false, cards = FUNCTIONS, intro = PLATFORM_INTRO, graphics, ymBanner = true, fillLastRow = false }) {
  const Heading = asPage ? "h1" : "h2";
  const CardHeading = asPage ? "h2" : "h3";
  return (
    <section id="platform" tabIndex={-1} className="scroll-mt-16 bg-slate-50 py-16 outline-none" aria-labelledby="platform-title">
      <div className="mx-auto max-w-6xl px-4">
        <Heading id="platform-title" className="text-3xl font-bold tracking-tight md:text-4xl">{PLATFORM_HEADING}</Heading>
        <p className="mt-2 text-slate-600">
          {intro}{" "}
          What’s included depends on your plan. <a href="/iconnect/pricing#compare" className="font-semibold text-primary underline" data-testid="link-compare-plans">Compare plans</a>
        </p>
        <ul className={`mt-8 grid gap-4 md:grid-cols-2 ${fillLastRow ? "lg:grid-cols-12" : "lg:grid-cols-3"}`}>
          {cards.map((item, index) => (
            <li key={item.key} className={`flex flex-col rounded-xl border bg-white p-5 shadow-sm${fillLastRow ? (index < cards.length - 4 ? " min-w-0 lg:col-span-4" : " min-w-0 lg:col-span-3") : ""}`} data-testid={`card-function-${item.key}`}>
              <FunctionGraphic name={item.key} graphics={graphics} />
              <CardHeading className="mt-4 text-lg font-bold">{item.title}</CardHeading>
              <p className="mt-1 text-sm text-slate-600">{item.text}</p>
            </li>
          ))}
        </ul>
        {ymBanner && (
          <div className="mt-8" data-testid="banner-platform-ym">
            <YmBanner headingId="platform-ym-title" testId="link-platform-ym" />
          </div>
        )}
      </div>
    </section>
  );
}
