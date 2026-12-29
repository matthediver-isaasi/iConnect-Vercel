import FunctionGraphic from "@/components/landing/FunctionGraphic";
import YmBanner from "@/components/landing/YmBanner";
import { FUNCTIONS, PLATFORM_HEADING, PLATFORM_INTRO } from "@shared/salesSite.js";

/** The platform overview, shared by the front page and the Platform page. `asPage` raises the headings a level. */
export default function PlatformOverview({ asPage = false }) {
  const Heading = asPage ? "h1" : "h2";
  const CardHeading = asPage ? "h2" : "h3";
  return (
    <section id="platform" tabIndex={-1} className="scroll-mt-16 bg-slate-50 py-16 outline-none" aria-labelledby="platform-title">
      <div className="mx-auto max-w-6xl px-4">
        <Heading id="platform-title" className="text-3xl font-bold tracking-tight md:text-4xl">{PLATFORM_HEADING}</Heading>
        <p className="mt-2 text-slate-600">
          {PLATFORM_INTRO}{" "}
          What’s included depends on your plan. <a href="/iconnect/pricing#compare" className="font-semibold text-primary underline" data-testid="link-compare-plans">Compare plans</a>
        </p>
        <ul className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {FUNCTIONS.map((item) => (
            <li key={item.key} className="flex flex-col rounded-xl border bg-white p-5 shadow-sm" data-testid={`card-function-${item.key}`}>
              <FunctionGraphic name={item.key} />
              <CardHeading className="mt-4 text-lg font-bold">{item.title}</CardHeading>
              <p className="mt-1 text-sm text-slate-600">{item.text}</p>
            </li>
          ))}
        </ul>
        <div className="mt-8" data-testid="banner-platform-ym">
          <YmBanner headingId="platform-ym-title" testId="link-platform-ym" />
        </div>
      </div>
    </section>
  );
}
