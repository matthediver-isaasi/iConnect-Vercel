import { useEffect, useRef, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import SiteHeader from "@/components/landing/SiteHeader";
import SalesFooter from "@/components/landing/SalesFooter";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { readEnquiry, SCOPE_NOTE } from "@shared/bespoke.js";
import { MEMBER_COUNTS } from "@shared/launchWorkshop.js";
import matPhoto from "@/assets/mat-henderson.webp";

const WAY = [
  ["Consultancy before configuration", "We start by understanding your organisation, your challenges and your goals."],
  ["Technology that connects", "iConnect brings everything together in one secure platform built for membership."],
  ["Focused on outcomes", "We design solutions that improve performance, experiences and long-term sustainability."],
  ["Support that lasts", "We’re with you for the journey, providing guidance, training and ongoing support."],
];

const Dot = () => <span className="text-primary">.</span>;
const Eyebrow = ({ children }) => <p className="text-xs font-bold uppercase tracking-wide text-primary">{children}</p>;

const EMPTY = { fullName: "", jobTitle: "", email: "", organisationName: "", telephone: "", website: "", memberCount: "", currentSystem: "", message: "", company_url: "" };
const FIELDS = [
  ["fullName", "Full name", true], ["jobTitle", "Your role"], ["email", "Work email", true, "email"], ["telephone", "Telephone"],
  ["organisationName", "Organisation name", true], ["website", "Organisation website"], ["currentSystem", "Current system"],
];

/** The Signature project enquiry: no subscription, trial or workshop needed. */
export default function BespokeEnquiry() {
  const [offering, setOffering] = useState(undefined);
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState("");
  const [sending, setSending] = useState(false);
  const [reference, setReference] = useState("");
  const submissionKey = useRef(crypto.randomUUID());

  useEffect(() => {
    fetch("/api/public/bespoke-enquiry")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((json) => setOffering(json?.offering ?? null));
  }, []);

  // Links from other pages go straight to the form, which appears once the offering loads.
  useEffect(() => {
    if (offering && window.location.hash === "#enquiry") document.getElementById("enquiry")?.scrollIntoView();
  }, [offering]);

  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setFailure("");
    const found = readEnquiry(form).errors || {};
    setErrors(found);
    if (Object.keys(found).length) { document.getElementById(Object.keys(found)[0])?.focus(); return; }
    setSending(true);
    try {
      const response = await fetch("/api/public/bespoke-enquiry", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, submissionKey: submissionKey.current }),
      });
      const json = await response.json();
      if (response.ok) setReference(json.reference);
      else { setErrors(json.errors || {}); setFailure(json.error || "Your enquiry could not be sent."); }
    } catch {
      setFailure("Your enquiry could not be sent. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  const problem = (key) => errors[key] && <p className="text-sm text-red-700">{errors[key]}</p>;

  const toForm = () => document.getElementById("enquiry")?.scrollIntoView({ behavior: "smooth" });

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader />

      <div className="flex-1">
      {offering === undefined && <Loader2 aria-label="Loading" className="mx-auto my-24 h-8 w-8 animate-spin text-primary" />}
      {offering === null && <p className="mx-auto my-16 max-w-3xl rounded-xl border p-6">Enquiries are not open at the moment.</p>}
      {offering && (
        <main>
          <section className="overflow-hidden" aria-labelledby="signature-title">
            <div className="mx-auto grid max-w-6xl px-4 md:grid-cols-2">
              <div className="py-8 md:pb-12">
                <nav aria-label="Breadcrumb" className="text-xs text-slate-500">
                  <a href="/iconnect" className="hover:underline">Home</a> / <span className="font-semibold text-primary">{offering.name}</span>
                </nav>
                <h1 id="signature-title" className="mt-8 text-4xl font-bold leading-tight tracking-tight lg:text-5xl">
                  Built by people who understand membership<Dot />
                </h1>
                <p className="mt-5 max-w-md text-slate-600">
                  isaasi combines specialist consultancy with powerful technology to help membership organisations simplify
                  operations, engage members and achieve lasting impact.
                </p>
                <p className="mt-6 text-sm font-bold text-primary">Mat Henderson</p>
                <p className="text-xs text-slate-500">Founder &amp; Managing Director</p>
                <Button type="button" onClick={toForm} className="mt-6" data-testid="button-begin">
                  Begin the conversation <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
                <p className="mt-3 text-sm text-slate-500">and ask about the bananas</p>
              </div>
              <img src={matPhoto} alt="Mat Henderson holding two bananas on his head" width="864" height="937" className="w-full max-w-md self-end justify-self-end pt-6" />
            </div>
          </section>

          <section className="bg-slate-50 py-14">
            <div className="mx-auto grid max-w-6xl gap-10 px-4 md:grid-cols-2">
              <div>
                <Eyebrow>Mat’s story</Eyebrow>
                <h2 className="mt-3 text-3xl font-bold tracking-tight">Solving real problems.<br />Creating real change<Dot /></h2>
                <div className="mt-5 space-y-4 text-sm leading-7 text-slate-600">
                  <p>For more than 20 years, Mat has worked alongside professional bodies, associations and charities, helping them navigate change, improve performance and deliver better outcomes for their members.</p>
                  <p>Time and again, he saw the same challenges: disconnected systems, duplicate data, manual processes and technology that had become a barrier rather than an enabler.</p>
                  <p>That’s why he founded isaasi, to help membership organisations transform the way they work.</p>
                </div>
              </div>
              <figure className="md:border-l md:border-primary/40 md:pl-12">
                <span aria-hidden="true" className="block h-10 text-7xl font-bold leading-none text-primary">“</span>
                <blockquote className="mt-2 text-2xl font-bold leading-snug">
                  We built iConnect because membership organisations deserved technology that works the way they do.
                </blockquote>
                <figcaption className="mt-6 space-y-2 text-sm text-slate-600">
                  <p>Not more complexity.</p>
                  <p>Not more workarounds.</p>
                  <p>A connected platform that frees teams to focus on what matters most: their members.</p>
                </figcaption>
              </figure>
            </div>
          </section>

          <section className="py-14">
            <div className="mx-auto max-w-6xl px-4">
              <Eyebrow>The isaasi way</Eyebrow>
              <h2 className="mt-3 text-3xl font-bold tracking-tight">Partnership. Expertise. Impact<Dot /></h2>
              <ul className="mt-8 grid gap-8 sm:grid-cols-2 lg:grid-cols-4 lg:gap-0 lg:divide-x">
                {WAY.map(([title, text]) => (
                  <li key={title} className="lg:px-6 lg:first:pl-0 lg:last:pr-0">
                    <h3 className="text-sm font-bold">{title}</h3>
                    <p className="mt-3 text-sm leading-6 text-slate-600">{text}</p>
                    <span aria-hidden="true" className="mt-4 block h-0.5 w-5 bg-primary" />
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section id="enquiry" className="scroll-mt-16 bg-[#0d0b10] py-14 text-white" aria-labelledby="enquiry-title">
            <div className="mx-auto grid max-w-6xl items-start gap-10 px-4 lg:grid-cols-[2fr_3fr]">
              <div className="lg:sticky lg:top-24">
                <h2 id="enquiry-title" className="text-3xl font-bold leading-snug tracking-tight">
                  Every organisation is different. Let’s begin the conversation<Dot />
                </h2>
                <p className="mt-4 text-white/70">Whether you’re exploring ideas or ready to get started, we’d love to hear from you.</p>
              </div>
              {reference ? (
                <div className="rounded-xl bg-white p-8 text-slate-900" role="status" data-testid="panel-enquiry-sent">
                  <h3 className="text-2xl font-bold">Thank you. We’ve received your enquiry.</h3>
                  <p className="mt-2 text-slate-600">Our team will be in touch to discuss your requirements. Your reference is {reference}.</p>
                </div>
              ) : (
            <form onSubmit={submit} noValidate className="grid gap-4 rounded-xl bg-white p-6 text-slate-900 sm:grid-cols-2 sm:p-8">
              {FIELDS.map(([key, label, required, type]) => (
                <div key={key} className="space-y-1">
                  <Label htmlFor={key}>{label}{required ? " *" : " (optional)"}</Label>
                  <Input id={key} data-testid={`input-${key}`} type={type || "text"} aria-invalid={Boolean(errors[key])} value={form[key]} onChange={set(key)} />
                  {problem(key)}
                </div>
              ))}
              <div className="space-y-1">
                <Label htmlFor="memberCount">Approximate member count (optional)</Label>
                <select id="memberCount" className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm" value={form.memberCount} onChange={set("memberCount")}>
                  <option value="">Select a range</option>
                  {MEMBER_COUNTS.map((count) => <option key={count} value={count}>{count}</option>)}
                </select>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="message">Tell us about your project *</Label>
                <Textarea id="message" data-testid="input-message" rows={6} maxLength={3000} aria-invalid={Boolean(errors.message)} value={form.message} onChange={set("message")} />
                {problem("message")}
              </div>
              <input type="text" name="company_url" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px]" value={form.company_url} onChange={set("company_url")} />
              <div className="sm:col-span-2">
                {failure && <p className="mb-3 text-sm text-red-700" role="alert">{failure}</p>}
                <Button type="submit" size="lg" disabled={sending} data-testid="button-send-enquiry">
                  {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send enquiry
                </Button>
                <p className="mt-3 text-xs text-slate-500">We’ll use these details to reply to your enquiry. {SCOPE_NOTE}</p>
              </div>
            </form>
              )}
            </div>
          </section>
        </main>
      )}
      </div>
      <SalesFooter />
    </div>
  );
}
