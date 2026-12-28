import { useEffect, useRef, useState } from "react";
import { BarChart3, Check, Loader2, Search, Smartphone, User, Wallet } from "lucide-react";
import MuxPlayer from "@mux/mux-player-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import PlatformFooterDetails from "@/components/landing/PlatformFooterDetails";
import SiteHeader from "@/components/landing/SiteHeader";
import { scrollToSection, SectionLink } from "@/components/landing/shared";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { trackSalesEvent } from "@/lib/salesEvents";
import { ENQUIRY_EMAIL } from "@shared/salesSite.js";
import {
  readDemoRequest, YM_AVAILABILITY, YM_CAPABILITIES, YM_CONNECTED, YM_DESCRIPTION, YM_ENGAGEMENT, YM_EXPERIENCE, YM_HEADING,
  YM_INDEPENDENCE, YM_INTRO, YM_STEPS, YM_TITLE, YM_VIDEO_PLAYBACK_ID,
} from "@shared/ymMigration.js";

const EMPTY = { fullName: "", email: "", organisationName: "", telephone: "", renewalDate: "", message: "", company_url: "" };
const FIELDS = [
  ["fullName", "Full name", true, "text", "name"], ["email", "Work email", true, "email", "email"],
  ["organisationName", "Organisation name", true, "text", "organization"], ["telephone", "Telephone (optional)", false, "tel", "tel"],
];
const CONNECTED_ICONS = [Wallet, BarChart3, User];

const DemoCta = ({ placement, children, variant, className = "" }) => (
  <Button asChild size="lg" variant={variant} className={className}>
    <SectionLink to="demo" testId={`link-demo-${placement}`} onNavigate={() => trackSalesEvent("demo_cta_click", { placement })}>{children}</SectionLink>
  </Button>
);

function MemberRecord() {
  return (
    <figure className="rounded-2xl border border-white/10 bg-white/5 p-4" aria-label="Illustration of an iConnect member record showing a payment, an event and learning">
      <div aria-hidden="true" className="overflow-hidden rounded-xl bg-white text-slate-900">
        <p className="flex justify-between border-b bg-slate-50 px-4 py-3 font-bold">iConnect <span className="text-xs font-normal text-slate-500">Member record</span></p>
        <div className="p-4">
          <div className="flex items-center gap-3 rounded-lg border p-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">AM</span>
            <span className="flex-1"><span className="block font-bold">Alex Morgan</span><span className="text-xs text-slate-500">Professional member</span></span>
            <span className="rounded-full bg-green-100 px-3 py-0.5 text-xs font-bold text-green-800">Active</span>
          </div>
          <p className="mt-4 font-bold">Connected activity</p>
          {[["Membership renewal", "Direct Debit · GoCardless", "Payment"], ["Annual conference", "Event registration", "Event"], ["Professional learning", "CPD activity", "Learning"]].map(([title, text, tag]) => (
            <div key={title} className="mt-2 flex items-center gap-3 rounded-lg bg-slate-50 p-2">
              <span className="h-7 w-1.5 rounded-full bg-primary" />
              <span className="flex-1"><span className="block text-sm font-semibold">{title}</span><span className="text-xs text-slate-500">{text}</span></span>
              <span className="text-xs font-semibold text-slate-500">{tag}</span>
            </div>
          ))}
          <p className="mt-3 text-[11px] text-slate-500">Illustrative member view</p>
        </div>
      </div>
    </figure>
  );
}

const ENGAGEMENT_VISUALS = {
  app: <p className="flex items-center gap-3"><Smartphone className="h-6 w-6 text-primary" /><span><span className="block font-bold">Your membership</span>Membership · Events · Resources</span></p>,
  conference: <p><span className="block font-bold">My agenda</span>09:30 · Welcome and opening session</p>,
  search: <p className="flex items-center gap-2 rounded border px-2 py-2"><Search className="h-4 w-4 text-primary" />Find resources for my CPD</p>,
};

function DemoForm() {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState("");
  const [sending, setSending] = useState(false);
  const [reference, setReference] = useState("");
  const submissionKey = useRef(crypto.randomUUID());
  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }));
  const problem = (key) => errors[key] && <p className="text-sm text-red-700">{errors[key]}</p>;

  async function submit(event) {
    event.preventDefault();
    setFailure("");
    const found = readDemoRequest(form).errors || {};
    setErrors(found);
    if (Object.keys(found).length) { document.getElementById(Object.keys(found)[0])?.focus(); return; }
    setSending(true);
    try {
      const response = await fetch("/api/public/bespoke-enquiry", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, source: "yourmembership", submissionKey: submissionKey.current }),
      });
      const json = await response.json();
      if (response.ok) { setReference(json.reference); trackSalesEvent("demo_request_sent", { source: "yourmembership_migration" }); }
      else { setErrors(json.errors || {}); setFailure(json.error || "Your request could not be sent."); }
    } catch {
      setFailure("Your request could not be sent. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  if (reference) {
    return (
      <div className="rounded-xl bg-white p-8 text-slate-900" role="status" data-testid="panel-demo-sent">
        <h3 className="text-2xl font-bold">Thank you. We’ve received your request.</h3>
        <p className="mt-2 text-slate-600">Our team will be in touch to arrange a suitable time. Your reference is {reference}.</p>
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="grid gap-4 rounded-xl bg-white p-6 text-slate-900 sm:grid-cols-2 sm:p-8">
      <div className="sm:col-span-2">
        <h3 className="text-xl font-bold">Let’s start a conversation.</h3>
        <p className="text-sm text-slate-600">Tell us a little about your organisation.</p>
      </div>
      {FIELDS.map(([key, label, required, type, autoComplete]) => (
        <div key={key} className="space-y-1">
          <Label htmlFor={key}>{label}{required ? " *" : ""}</Label>
          <Input id={key} data-testid={`input-${key}`} type={type} autoComplete={autoComplete} aria-invalid={Boolean(errors[key])} value={form[key]} onChange={set(key)} />
          {problem(key)}
        </div>
      ))}
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="renewalDate">Current software renewal date (optional)</Label>
        <Input id="renewalDate" data-testid="input-renewalDate" placeholder="Month and year" maxLength={40} value={form.renewalDate} onChange={set("renewalDate")} />
      </div>
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="message">Biggest frustrations or project objectives (optional)</Label>
        <Textarea id="message" data-testid="input-message" rows={4} maxLength={3000} value={form.message} onChange={set("message")} />
        {problem("message")}
      </div>
      <input type="text" name="company_url" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px]" value={form.company_url} onChange={set("company_url")} />
      <div className="sm:col-span-2">
        {failure && <p className="mb-3 text-sm text-red-700" role="alert">{failure}</p>}
        <Button type="submit" size="lg" className="w-full" disabled={sending} data-testid="button-request-demo">
          {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Request my iConnect demo
        </Button>
        <p className="mt-3 text-xs text-slate-600">Our team will be in touch to arrange a suitable time.</p>
        <details className="mt-2 text-xs text-slate-500">
          <summary className="cursor-pointer font-semibold text-primary">Privacy notice</summary>
          <p className="mt-2">
            isaasi, which provides iConnect, uses the details you enter here to respond to your request and arrange a demonstration.
            They are stored in iConnect and sent to our team by email. To see, correct or delete them, email{" "}
            <a className="underline" href={`mailto:${ENQUIRY_EMAIL}`}>{ENQUIRY_EMAIL}</a>.
          </p>
        </details>
      </div>
    </form>
  );
}

export default function YourMembershipAlternative() {
  const [partnership, setPartnership] = useState(false);

  useEffect(() => {
    document.title = YM_TITLE;
    document.querySelector('meta[name="description"]')?.setAttribute("content", YM_DESCRIPTION);
    if (window.location.hash) scrollToSection(window.location.hash.slice(1));
    fetch("/api/public/package-levels")
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => setPartnership(Boolean(json?.launchPartnership)))
      .catch(() => {});
  }, []);

  const section = "scroll-mt-16 py-14 outline-none";
  const h2 = "text-3xl font-bold tracking-tight md:text-4xl";

  return (
    <div className="min-h-screen bg-white text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader action={<DemoCta placement="header" className="w-full">Book your demo</DemoCta>} />
      <main>
        <section className="bg-[#25182e] py-14 text-white" aria-labelledby="ym-title">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 lg:grid-cols-2">
            <div>
              <p className="text-sm font-bold text-pink-300">A fresh start for your organisation</p>
              <h1 id="ym-title" className="mt-3 text-4xl font-bold leading-tight tracking-tight [overflow-wrap:anywhere] sm:text-5xl">{YM_HEADING}</h1>
              <p className="mt-3 text-lg font-bold text-pink-300">Starting to feel like YesterdaysMembership?</p>
              <p className="mt-3 text-xl font-semibold">Connected payments. Complete engagement. More time for your members.</p>
              <p className="mt-4 text-white/75">{YM_INTRO}</p>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <DemoCta placement="hero">Book your iConnect demo</DemoCta>
                <Button asChild size="lg" variant="outline" className="border-white/40 bg-transparent text-white">
                  <SectionLink to="migration" testId="link-migration">Explore your migration</SectionLink>
                </Button>
              </div>
            </div>
            <MemberRecord />
          </div>
        </section>

        {YM_VIDEO_PLAYBACK_ID && (
          <section className="pt-14" aria-labelledby="video-title">
            <div className="mx-auto max-w-4xl px-4">
              <h2 id="video-title" className={`${h2} text-center`}>See the move in a minute.</h2>
              <MuxPlayer playbackId={YM_VIDEO_PLAYBACK_ID} streamType="on-demand" title="Move from YourMembership to iConnect"
                metadata={{ video_title: "Move from YourMembership to iConnect" }} accentColor="#d10075" disableCookies
                className="mt-8 aspect-video w-full overflow-hidden rounded-xl shadow-lg" data-testid="video-migration" />
            </div>
          </section>
        )}

        <section className={section} aria-labelledby="connected-title">
          <div className="mx-auto max-w-6xl px-4">
            <h2 id="connected-title" className={h2}>More connected. Less complicated.</h2>
            <p className="mt-2 text-slate-600">Still rekeying finance data, managing payments separately or piecing together member activity? Bring the work together.</p>
            <ul className="mt-8 grid gap-4 md:grid-cols-3">
              {YM_CONNECTED.map((card, index) => {
                const Icon = CONNECTED_ICONS[index];
                return (
                  <li key={card.title} className="flex flex-col rounded-xl border p-6 shadow-sm">
                    <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10"><Icon aria-hidden="true" className="h-5 w-5 text-primary" /></span>
                    <h3 className="mt-3 text-lg font-bold">{card.title}</h3>
                    <p className="mt-2 flex-1 text-sm text-slate-600">{card.text}</p>
                    <p className="mt-4 border-t pt-3 text-xs font-bold text-primary">{card.tags.join(" · ")}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <section className={`${section} bg-pink-50`} aria-labelledby="engagement-title">
          <div className="mx-auto max-w-6xl px-4">
            <h2 id="engagement-title" className={h2}>Less YawnMembership.<span className="block text-primary">More member engagement.</span></h2>
            <p className="mt-3 text-slate-600">Your members deserve more than a place to renew their membership. Give them more reasons to return.</p>
            <ul className="mt-8 grid gap-4 md:grid-cols-3">
              {YM_ENGAGEMENT.map((card) => (
                <li key={card.key} className="rounded-xl border bg-white p-6 shadow-sm">
                  <div aria-hidden="true" className="flex h-20 items-center rounded-lg bg-slate-50 px-3 text-xs text-slate-600">{ENGAGEMENT_VISUALS[card.key]}</div>
                  <h3 className="mt-4 text-lg font-bold">{card.title}</h3>
                  <p className="text-xs font-bold text-primary">{card.note}</p>
                  <p className="mt-2 text-sm text-slate-600">{card.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className={section} aria-labelledby="together-title">
          <div className="mx-auto max-w-6xl px-4">
            <h2 id="together-title" className={h2}>Bring your whole organisation together.</h2>
            <p className="mt-2 text-slate-600">One connected platform. More of your work in one place.</p>
            <div className="mt-8 grid gap-8 md:grid-cols-3">
              {YM_CAPABILITIES.map(([title, items]) => (
                <div key={title}>
                  <h3 className="font-bold">{title}</h3>
                  <ul className="mt-3 space-y-2 text-sm">
                    {items.map((item) => <li key={item} className="flex items-center gap-2"><Check aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />{item}</li>)}
                  </ul>
                </div>
              ))}
            </div>
            <p className="mt-6 text-xs text-slate-500">{YM_AVAILABILITY}</p>
          </div>
        </section>

        <section id="migration" tabIndex={-1} className={`${section} bg-slate-50`} aria-labelledby="migration-title">
          <div className="mx-auto max-w-6xl px-4">
            <div className="grid items-center gap-8 md:grid-cols-[2fr_1fr]">
              <div>
                <h2 id="migration-title" className={h2}>We know YM. We’ll help you move.</h2>
                <p className="mt-3 text-slate-600">Moving platforms is a big decision. You need a partner who understands where you’re coming from, as well as where you want to go.</p>
                <p className="mt-3 text-slate-600">{YM_EXPERIENCE}</p>
              </div>
              <p className="rounded-xl bg-[#25182e] p-6 text-white"><span className="block text-4xl font-bold">18+ years</span>Supporting organisations using YourMembership</p>
            </div>
            <ol className="mt-10 grid gap-6 border-t pt-8 sm:grid-cols-2 lg:grid-cols-4">
              {YM_STEPS.map(([title, text], index) => (
                <li key={title}>
                  <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">{index + 1}</span>
                  <h3 className="mt-3 text-lg font-bold">{title}</h3>
                  <p className="mt-1 text-sm text-slate-600">{text}</p>
                </li>
              ))}
            </ol>
            <p className="mt-8 text-sm text-slate-600">
              For managed implementation, see our{" "}
              {partnership
                ? <a className="font-semibold text-primary underline" href="/iconnect#launch-partnership">Launch Partnership</a>
                : <span className="font-semibold">Launch Partnership</span>}
              . For more complex requirements, see{" "}
              <a className="font-semibold text-primary underline" href="/iconnect/signature">iConnect Signature</a>.
            </p>
          </div>
        </section>

        <section id="demo" tabIndex={-1} className={`${section} bg-[#25182e] text-white`} aria-labelledby="demo-title">
          <div className="mx-auto grid max-w-6xl items-start gap-10 px-4 lg:grid-cols-2">
            <div>
              <h2 id="demo-title" className={h2}>Book your iConnect demo.<span className="block text-pink-300">Plan your move.</span></h2>
              <p className="mt-4 text-white/75">Bring your renewal date and biggest frustrations. We’ll show you iConnect, discuss your requirements and help you map out your next steps.</p>
              <ul className="mt-6 space-y-3 text-sm">
                {["See how iConnect could work for your organisation", "Discuss data migration and implementation options", "Explore the best route for your team"].map((item) => (
                  <li key={item} className="flex items-center gap-2"><Check aria-hidden="true" className="h-4 w-4 shrink-0 text-pink-300" />{item}</li>
                ))}
              </ul>
              <p className="mt-6 text-sm font-bold">No trial or paid subscription required.</p>
            </div>
            <DemoForm />
          </div>
        </section>
      </main>
      <footer className="mx-auto max-w-6xl px-4 py-6">
        <p className="text-sm text-slate-500">{YM_INDEPENDENCE}</p>
        <PlatformFooterDetails className="mt-4 border-t pt-4" />
      </footer>
    </div>
  );
}
