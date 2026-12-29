import { Fragment, useEffect } from "react";
import { ArrowRight, Check, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import SiteHeader from "@/components/landing/SiteHeader";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { YM_PATH } from "@shared/ymMigration.js";

// The Signature enquiry form is where every conversation starts.
const ENQUIRY = "/iconnect/signature#enquiry";

const CHALLENGES = [
  ["I want members to register for events online", ["Online booking and ticketing", "Member pricing and discounts", "Guest registrations", "Secure online payments", "Instant confirmations", "Calendar invites", "QR check-in", "Attendance recorded", "Zoom attendance synced", "CPD and engagement updated"]],
  ["I want renewals to happen automatically", ["Renewal reminders", "Online payments", "Direct Debit", "Invoices raised", "Purchase order chasing", "Finance system integration", "Membership records updated", "Members and staff notified"]],
  ["I want members to manage everything themselves", ["Update personal details", "Renew membership", "Book events", "Download invoices", "Access resources", "Join communities", "Track CPD and learning", "View bookings and history"]],
  ["I want better reporting and insights", ["Membership trends", "Renewals and retention", "Event attendance", "Member engagement", "Financial performance", "Custom dashboards", "Real-time insights", "Export and share reports"]],
  ["I want to reduce administration", ["Workflow automation", "Automatic emails and reminders", "Approval workflows", "Finance synchronisation", "CRM updates", "Certificates and documents", "Tasks and notifications", "Less manual data entry"]],
  ["I want to engage every member", ["Targeted communications", "Segmentation and interests", "Personalised content", "Community engagement", "Behaviour tracking", "Event follow-ups", "Surveys and feedback", "Stronger relationships"]],
  ["I want everything connected", ["Membership", "Events", "Communications", "Communities", "Website", "Finance and payments", "CPD and learning", "CRM", "Reporting", "Integrations"]],
  ["I want to automate key processes", ["Application approvals", "Payment reminders", "Purchase order chasing", "Certificates issued", "CPD recording", "Zoom attendance sync", "Data synchronisation", "Engagement tracking"]],
];

const NO_ZAPS = ["No extra connector subscription", "No connections between tools to build or maintain", "One set of records, not copies in several tools"];

// Deliberately a plain bolt: never show another company's logo here (owner decision).
const ZapOff = () => (
  <div role="img" aria-label="A lightning bolt under a no-entry sign" className="relative mx-auto flex h-56 w-56 items-center justify-center sm:h-64 sm:w-64">
    <Zap aria-hidden="true" className="h-28 w-28 fill-amber-400 text-amber-500 sm:h-32 sm:w-32" />
    <svg aria-hidden="true" viewBox="0 0 100 100" className="absolute inset-0 h-full w-full text-red-600" fill="none" stroke="currentColor" strokeWidth="7">
      <circle cx="50" cy="50" r="46" />
      <path d="M17.5 17.5 L82.5 82.5" />
    </svg>
  </div>
);

const STAGES = ["Understand", "Challenge", "Design", "Deliver", "Support", "Grow"];

const Dot = () => <span className="text-primary">.</span>;
const Eyebrow = ({ children }) => <p className="text-xs font-bold uppercase tracking-wide text-primary">{children}</p>;

const Begin = ({ testId }) => (
  <Button asChild size="lg">
    <a href={ENQUIRY} data-testid={testId}>Begin the conversation <ArrowRight className="ml-2 h-4 w-4" /></a>
  </Button>
);

export default function Solutions() {
  useEffect(() => { document.title = "Solutions | iConnect"; }, []);

  return (
    <div className="min-h-screen bg-white text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader />
      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-10 md:grid-cols-2 lg:py-16" aria-labelledby="solutions-title">
          <div>
            <h1 id="solutions-title" className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl sm:leading-[1.1]">
              Solutions built around the way you work<Dot />
            </h1>
            <p className="mt-5 font-bold text-primary">We solve problems for membership organisations.</p>
            <p className="mt-3 max-w-md text-slate-600">
              Every membership organisation faces unique challenges. That’s why we take the time to understand your organisation,
              your members and your goals, and then help you achieve more with iConnect.
            </p>
          </div>
          <div className="md:border-l md:border-primary/40 md:pl-12">
            <p className="mb-6 text-lg text-slate-600">
              isaasi and iConnect combine deep membership expertise with powerful technology to help you work smarter, engage your
              members and grow your impact.
            </p>
            <Begin testId="link-begin-hero" />
          </div>
        </section>

        <section className="bg-slate-50 py-14" aria-labelledby="achieve-title">
          <div className="mx-auto max-w-6xl px-4">
            <h2 id="achieve-title" className="text-center text-3xl font-bold tracking-tight md:text-4xl">What would you like to achieve?</h2>
            <p className="mt-2 text-center text-slate-600">Here are some of the most common challenges we help membership organisations solve.</p>
            <ol className="mt-8 grid gap-4 md:grid-cols-2">
              {CHALLENGES.map(([title, items], index) => (
                <li key={title} className="rounded-xl border bg-white p-6 shadow-sm">
                  <span aria-hidden="true" className="text-sm font-bold text-primary">{String(index + 1).padStart(2, "0")}</span>
                  <h3 className="mt-1 text-xl font-bold">{title}</h3>
                  <ul className="mt-4 grid grid-flow-row gap-x-6 gap-y-2 text-sm text-slate-600 sm:block sm:columns-2">
                    {items.map((item) => (
                      <li key={item} className="flex break-inside-avoid items-start gap-2 sm:mb-2">
                        <span aria-hidden="true" className="mt-2.5 h-0.5 w-3 shrink-0 bg-primary/50" />{item}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="px-4 pt-10" aria-labelledby="ym-leader-title">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 rounded-xl bg-[#25182e] p-6 text-white">
            <div>
              <h2 id="ym-leader-title" className="text-xl font-bold">Thinking of moving from YourMembership?</h2>
              <p className="mt-1 text-sm text-white/75">See what a fresh start looks like, and how we’ll help you move.</p>
            </div>
            <Button asChild>
              <a href={YM_PATH} data-testid="link-ym-leader">Move beyond YourMembership <ArrowRight className="ml-2 h-4 w-4" /></a>
            </Button>
          </div>
        </section>

        <section className="py-14" aria-labelledby="zapoff-title">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 md:grid-cols-[3fr_2fr]">
            <div>
              <Eyebrow>All in one</Eyebrow>
              <h2 id="zapoff-title" className="mt-3 text-4xl font-bold tracking-tight md:text-5xl">ZapOff<Dot /></h2>
              <p className="mt-4 text-xl font-bold">Nothing to stitch together.</p>
              <p className="mt-3 max-w-xl text-slate-600">
                Membership, events, payments, communications, learning and your website already work together in iConnect,
                and it connects directly to your accounts in Xero or QuickBooks, so you don’t need tools like Zapier to pass
                information between them.
              </p>
              <ul className="mt-5 space-y-2 text-sm font-semibold">
                {NO_ZAPS.map((item) => (
                  <li key={item} className="flex items-center gap-2"><Check aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />{item}</li>
                ))}
              </ul>
              <p className="mt-5 text-xs text-slate-500">What’s included depends on your plan. Zapier is a trademark of Zapier, Inc., which is not affiliated with iConnect.</p>
            </div>
            <ZapOff />
          </div>
        </section>

        <section className="border-t py-14">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 md:grid-cols-2">
            <div>
              <Eyebrow>Our approach</Eyebrow>
              <h2 className="mt-3 text-3xl font-bold tracking-tight">Partnership at every step<Dot /></h2>
              <ol className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-2 text-sm font-bold">
                {STAGES.map((stage, index) => (
                  <Fragment key={stage}>
                    {index > 0 && <li aria-hidden="true"><ArrowRight className="h-4 w-4 text-primary" /></li>}
                    <li>{stage}</li>
                  </Fragment>
                ))}
              </ol>
              <p className="mt-6 text-slate-600">We listen, challenge, design and deliver the right solution for you.</p>
              <p className="mt-1 text-slate-600">And we stay with you long after go-live to help you keep moving forward.</p>
            </div>
            <div className="md:border-l md:border-primary/40 md:pl-12">
              <Eyebrow>Consultancy before configuration</Eyebrow>
              <h2 className="mt-3 text-3xl font-bold tracking-tight">We start with understanding, not technology<Dot /></h2>
              <p className="mt-5 text-slate-600">Every successful transformation starts by understanding your organisation, your people and your ambitions.</p>
              <p className="mt-3 text-slate-600">That philosophy is at the heart of iConnect — a platform designed to adapt to the way you work, rather than dictate it.</p>
              <p className="mt-3 text-slate-600">We combine consultancy, expertise and connected technology to deliver solutions that meet your needs today and evolve with you tomorrow.</p>
              <p className="mt-3 font-bold">That’s how we create lasting business change.</p>
            </div>
          </div>
        </section>

        <section className="bg-[#0d0b10] py-12 text-white" aria-labelledby="ready-title">
          <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 md:grid-cols-[1fr_1fr_auto]">
            <h2 id="ready-title" className="text-3xl font-bold tracking-tight">Ready to solve your challenges<span className="text-primary">?</span></h2>
            <p className="text-white/70">Every membership organisation is different. Let’s talk about how we can help you achieve your goals.</p>
            <Begin testId="link-begin-final" />
          </div>
        </section>
      </main>
    </div>
  );
}
