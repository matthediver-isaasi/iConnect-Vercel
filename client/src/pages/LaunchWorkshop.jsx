import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Link } from "react-router-dom";
import { adminFetch } from "@/lib/adminFetch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import WorkshopCalendar, { joined, thisMonth } from "@/components/landing/WorkshopCalendar";
import SiteHeader from "@/components/landing/SiteHeader";
import SalesFooter from "@/components/landing/SalesFooter";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { trackSalesEvent } from "@/lib/salesEvents";
import {
  cancellationNotice, dateRange, daysBetween, LOCATIONS, MEMBER_COUNTS, readRequest, termsBlocks, venueNotice,
} from "@shared/launchWorkshop.js";
import { ENQUIRY_EMAIL, workshopLength } from "@shared/salesSite.js";

const EMPTY = {
  fullName: "", jobTitle: "", email: "", telephone: "", organisationName: "", website: "", currentSystem: "",
  memberCount: "", location: "premises", town: "", objectives: "", acceptTerms: false, company_url: "",
};
const card = "rounded-xl border bg-white p-5 sm:p-6";
// The chosen plan, or the one set in platform admin for visitors who have not chosen.
const planFor = (data, code) => data?.plans?.find((p) => p.code === code) || data?.plans?.find((p) => p.code === data.defaultPlan);
const monthOf = (view) => view?.slots[0]?.start.slice(0, 7) || thisMonth();

function Field({ name, label, optional, errors, children }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={name}>{label} {optional ? <span className="font-normal text-slate-500">(optional)</span> : <span aria-hidden="true">*</span>}</Label>
      {children}
      {errors[name] && <p id={`${name}-error`} className="text-sm text-red-700">{errors[name]}</p>}
    </div>
  );
}

function Success({ reference, trial, embedded }) {
  const heading = useRef(null);
  useEffect(() => { window.scrollTo(0, 0); heading.current?.focus(); }, []);
  return (
    <section className={`mx-auto max-w-2xl text-center ${card}`} data-testid="panel-workshop-success">
      <CheckCircle2 aria-hidden="true" className="mx-auto h-12 w-12 text-primary" />
      <h1 ref={heading} tabIndex={-1} className="mt-4 text-3xl font-bold tracking-tight outline-none">Thank you. Let’s get the conversation started.</h1>
      <div className="mt-4 space-y-3 text-slate-600">
        <p>We’ve received your Launch Discovery Workshop request and look forward to learning more about your organisation.</p>
        <p>A member of our team will be in touch to discuss your requirements and confirm the arrangements.</p>
        <p className="font-semibold text-slate-900">Your preferred date is currently provisional and your workshop is not yet confirmed.</p>
        {!embedded && <p>In the meantime, you are welcome to explore everything iConnect has to offer with a complimentary {trial?.days || 30}-day {trial?.plan || "Pro"} trial.</p>}
      </div>
      <p className="mt-4 text-sm text-slate-500">Your reference: <span className="font-semibold" data-testid="text-workshop-reference">{reference}</span></p>
      <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
        {embedded ? <Button asChild size="lg"><Link to="/admin/plan-usage" data-testid="link-back-plan">Back to Plan &amp; billing</Link></Button> : <>
        <Button asChild size="lg"><a href="/signup" data-testid="link-explore-iconnect">Explore iConnect</a></Button>
        <Button asChild size="lg" variant="outline"><a href="/iconnect" data-testid="link-return-website">Return to our website</a></Button>
        </>}
      </div>
    </section>
  );
}

/** With `account`, the same form inside /admin: the email address is the signed-in one. */
export default function LaunchWorkshop({ account }) {
  const embedded = Boolean(account);
  const [data, setData] = useState(null);
  const [problem, setProblem] = useState(null);
  const [form, setForm] = useState(() => ({
    ...EMPTY, ...(account && { email: account.email, fullName: account.fullName, organisationName: account.organisationName }),
  }));
  const [day, setDay] = useState("");
  const [month, setMonth] = useState(thisMonth);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [reference, setReference] = useState("");
  const [showTerms, setShowTerms] = useState(false);
  // A plan's "Request a discovery workshop" button names it in the link.
  const [planCode, setPlanCode] = useState(() => new URLSearchParams(window.location.search).get("plan") || "");
  const [trial, setTrial] = useState(null);
  // The same key on a retry, so one request cannot be recorded twice.
  const submissionKey = useRef(crypto.randomUUID());
  const sendingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/public/launch-workshop");
      const body = await response.json();
      if (!response.ok) throw new Error(body.code || "failed");
      setData(body);
      return body;
    } catch (error) {
      setProblem(error.message);
      return null;
    }
  }, []);

  useEffect(() => {
    if (!embedded) document.title = "Launch Discovery Workshop | iConnect";
    const named = new URLSearchParams(window.location.search).get("plan");
    load().then((body) => { if (body) setMonth(monthOf(planFor(body, named) || body)); });
    fetch("/api/public/package-levels")
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => { if (json?.billing) setTrial({ days: json.billing.trialDays, plan: json.billing.trialPlanName }); })
      .catch(() => {});
  }, [load, embedded]);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const input = (name, props = {}) => (
    <Input id={name} data-testid={`input-${name}`} value={form[name]} aria-invalid={Boolean(errors[name])}
      aria-describedby={errors[name] ? `${name}-error` : undefined} onChange={(e) => set(name, e.target.value)} {...props} />
  );

  const submit = async (event) => {
    event.preventDefault();
    if (sendingRef.current) return;
    setMessage("");
    const body = { ...form, preferredDate: day, planCode: plan?.code || "" };
    const read = readRequest(body);
    const found = { ...read.errors };
    if (slots.length && !day) found.preferredDate = "Choose a preferred date from the calendar";
    setErrors(found);
    if (Object.keys(found).length) {
      setMessage("Please complete the highlighted details.");
      const first = Object.keys(found)[0];
      document.getElementById(first === "location" ? "location-premises" : first)?.focus();
      return;
    }
    sendingRef.current = true;
    setSending(true);
    try {
      const send = embedded ? adminFetch : fetch;
      const response = await send(embedded ? "/api/admin/launch-workshop" : "/api/public/launch-workshop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, submissionKey: submissionKey.current, termsVersion: view.termsVersion }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (result.code === "TERMS_CHANGED") { set("acceptTerms", false); await load(); }
        if (result.code === "DATE_UNAVAILABLE") { setDay(""); await load(); }
        setErrors(result.errors || {});
        setMessage(result.error || "Your request could not be sent. Please try again.");
        return;
      }
      trackSalesEvent("workshop_request_sent", {});
      setReference(result.reference);
    } catch {
      setMessage("Your request could not be sent. Check your connection and try again.");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const plan = planFor(data, planCode);
  const view = plan || data;
  const slots = view?.slots || [];
  // Plans have their own dates and may have their own terms.
  const choosePlan = (code) => {
    const next = planFor(data, code);
    setPlanCode(code);
    setDay("");
    setMonth(monthOf(next));
    if (next.termsVersion !== view.termsVersion) set("acceptTerms", false);
  };
  // Each day of an event leads to it; `day` holds the event's start date.
  const open = new Map(slots.flatMap((slot) => daysBetween(slot.start, slot.end).map((d) => [d, slot])));
  const chosen = day ? open.get(day) : null;
  const hasDates = open.size > 0;

  return (
    <div className={embedded ? "text-slate-900" : "flex min-h-screen flex-col bg-slate-50 text-slate-900"} style={ICONNECT_BRAND}>
      {!embedded && <SiteHeader />}

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        {reference ? <Success reference={reference} trial={trial} embedded={embedded} /> : problem ? (
          <div className={`mx-auto max-w-xl text-center ${card}`} role="alert">
            <h1 className="text-2xl font-bold">Let’s plan your launch together.</h1>
            <p className="mt-3 text-slate-600">
              Online requests aren’t available just now. Please email{" "}
              <a className="font-semibold text-primary underline" href={`mailto:${ENQUIRY_EMAIL}?subject=Discovery%20workshop%20enquiry`}>{ENQUIRY_EMAIL}</a> and our team will arrange your workshop.
            </p>
          </div>
        ) : !data ? (
          <div className="flex justify-center py-24"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
        ) : (
          <>
            <p className="text-sm font-bold text-primary">iConnect Launch Partnership</p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl" data-testid="text-workshop-title">{data.title}</h1>
            <p className="mt-3 text-slate-600">{data.description}</p>
            <p className="mt-2 text-sm font-semibold text-slate-600">No software subscription or trial is required to request a workshop.</p>

            <div className="mt-6 grid items-start gap-4 lg:grid-cols-[5fr_8fr]">
              <div className="space-y-4">
                <section className={card} aria-labelledby="date-title">
                  {plan && (
                    <div className="mb-4 space-y-1.5 border-b pb-4">
                      <Label htmlFor="planCode">Which plan are you interested in?</Label>
                      <select id="planCode" data-testid="select-planCode" value={plan.code} onChange={(e) => choosePlan(e.target.value)}
                        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                        {data.plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
                      </select>
                    </div>
                  )}
                  {hasDates ? (
                    <>
                      <h2 id="date-title" className="text-lg font-bold">Choose your preferred dates</h2>
                      <p className="mt-1 text-sm text-slate-600">Select an available workshop. Joined dates are one event. Our team will confirm the arrangements.</p>
                      <div className="mt-4 border-t pt-4" id="preferredDate" tabIndex={-1}>
                        <WorkshopCalendar month={month} onMonth={setMonth} min={thisMonth()}
                          max={slots.at(-1).end.slice(0, 7)}
                          dayProps={(d) => {
                            const slot = open.get(d);
                            const selected = slot && slot.start === day;
                            return {
                              disabled: !slot,
                              "aria-pressed": Boolean(selected),
                              ...(slot && slot.end !== slot.start && { "aria-label": `Workshop ${dateRange(slot.start, slot.end)}` }),
                              onClick: () => { setDay(slot.start); setErrors(({ preferredDate, ...rest }) => rest); },
                              className: slot ? `${selected ? "bg-primary font-bold text-primary-foreground" : "border-primary/20 bg-primary/10 font-bold text-primary hover-elevate"} ${joined(d, slot.start, slot.end)}` : "text-slate-400",
                            };
                          }} />
                      </div>
                      <div className="mt-3 flex gap-6 text-xs text-slate-500">
                        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm border border-primary/20 bg-primary/10" />Available to request</span>
                        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-primary" />Selected</span>
                      </div>
                      {errors.preferredDate && <p className="mt-2 text-sm text-red-700">{errors.preferredDate}</p>}
                      <div className="mt-4 rounded-lg bg-primary/5 p-4" aria-live="polite" data-testid="panel-selected-date">
                        <p className="text-xs font-semibold text-primary">{chosen && chosen.end !== chosen.start ? "Preferred dates" : "Preferred date"}</p>
                        <p className="mt-1 font-bold">{day ? dateRange(day, chosen?.end) : "No date selected yet"}</p>
                        <p className="mt-1 text-sm text-slate-600">{plan?.workshopDays ? `A ${workshopLength(plan.workshopDays)} workshop. Time to be agreed.` : "Time and duration to be agreed."} Your date is provisional until confirmed by our team.</p>
                      </div>
                    </>
                  ) : (
                    <div data-testid="panel-no-dates">
                      <h2 id="date-title" className="text-lg font-bold">Send us a general enquiry</h2>
                      <p className="mt-1 text-sm text-slate-600">No dates are published at the moment. Tell us about your organisation and we’ll be in touch to arrange one.</p>
                    </div>
                  )}
                </section>
                <section className={card} aria-labelledby="before-title">
                  <h2 id="before-title" className="text-lg font-bold">Before you request</h2>
                  <h3 className="mt-3 text-sm font-bold text-primary">Complimentary workshop</h3>
                  <p className="mt-1 text-sm text-slate-600">On your premises or online at no workshop fee. For an agreed external venue, you pay {data.venueShare}% of the meeting space cost.</p>
                  <h3 className="mt-4 border-t pt-4 text-sm font-bold text-primary">Cancellation</h3>
                  <p className="mt-1 text-sm text-slate-600">{cancellationNotice(data.noticeDays, data.feeMinor)}</p>
                </section>
              </div>

              <form className={card} onSubmit={submit} noValidate aria-labelledby="details-title">
                <h2 id="details-title" className="text-xl font-bold">Tell us about your organisation</h2>
                <p className="mt-1 text-sm text-slate-600">We’ll use these details to contact you and discuss your requirements.</p>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <Field name="fullName" label="Full name" errors={errors}>{input("fullName", { placeholder: "e.g. Alex Taylor", autoComplete: "name", maxLength: 120 })}</Field>
                  <Field name="jobTitle" label="Your role" errors={errors}>{input("jobTitle", { placeholder: "e.g. Chief Executive", autoComplete: "organization-title", maxLength: 120 })}</Field>
                  <Field name="email" label="Work email" errors={errors}>{input("email", { type: "email", placeholder: "alex@yourorganisation.org", autoComplete: "email", maxLength: 200, readOnly: embedded })}</Field>
                  <Field name="telephone" label="Telephone" optional errors={errors}>{input("telephone", { type: "tel", placeholder: "+44", autoComplete: "tel", maxLength: 40 })}</Field>
                  <Field name="organisationName" label="Organisation name" errors={errors}>{input("organisationName", { placeholder: "e.g. The Professional Association", autoComplete: "organization", maxLength: 200 })}</Field>
                  <Field name="website" label="Organisation website" optional errors={errors}>{input("website", { placeholder: "www.yourorganisation.org", maxLength: 200 })}</Field>
                  <Field name="currentSystem" label="Current system" optional errors={errors}>{input("currentSystem", { placeholder: "e.g. existing CRM or membership system", maxLength: 200 })}</Field>
                  <Field name="memberCount" label="Approximate member count" optional errors={errors}>
                    <select id="memberCount" data-testid="select-memberCount" value={form.memberCount} onChange={(e) => set("memberCount", e.target.value)}
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                      <option value="">Select a range</option>
                      {MEMBER_COUNTS.map((range) => <option key={range} value={range}>{range}</option>)}
                    </select>
                  </Field>
                </div>

                <fieldset className="mt-5 space-y-2">
                  <legend className="mb-2 text-sm font-medium">Where would you prefer to meet? <span aria-hidden="true">*</span></legend>
                  {LOCATIONS.map((option) => (
                    <label key={option.key} className="flex flex-wrap items-center gap-2 text-sm">
                      <input type="radio" id={`location-${option.key}`} name="location" value={option.key} checked={form.location === option.key}
                        onChange={() => set("location", option.key)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                      {option.label}
                      {option.key === "venue" && <span className="text-xs text-slate-500">{data.venueShare}% of agreed venue hire</span>}
                    </label>
                  ))}
                  {form.location === "venue" && (
                    <p className="rounded-lg bg-primary/5 p-3 text-sm" role="status" data-testid="text-venue-notice">{venueNotice(data.venueShare)}</p>
                  )}
                </fieldset>

                <div className="mt-5 space-y-4">
                  <Field name="town" label="Town or postcode" optional errors={errors}>{input("town", { placeholder: "Where would the workshop take place?", maxLength: 120 })}</Field>
                  <Field name="objectives" label="What would you like to achieve?" optional errors={errors}>
                    <Textarea id="objectives" data-testid="input-objectives" rows={3} maxLength={3000} value={form.objectives}
                      placeholder="Tell us about your goals, current challenges or planned migration." onChange={(e) => set("objectives", e.target.value)} />
                  </Field>
                </div>

                {/* Only automated form fillers see this. */}
                <input type="text" name="company_url" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[10000px] h-px w-px"
                  value={form.company_url} onChange={(e) => set("company_url", e.target.value)} />

                <div className="mt-5 border-t pt-4">
                  <div className="flex items-start gap-2">
                    <Checkbox id="acceptTerms" data-testid="checkbox-acceptTerms" className="mt-0.5" checked={form.acceptTerms}
                      onCheckedChange={(value) => set("acceptTerms", value === true)} />
                    <div>
                      <Label htmlFor="acceptTerms">I have read and agree to the workshop terms and conditions.</Label>
                      <button type="button" className="block min-h-9 text-sm font-semibold text-primary hover:underline" onClick={() => setShowTerms(true)} data-testid="button-view-terms">
                        View terms and conditions
                      </button>
                      {errors.acceptTerms && <p className="text-sm text-red-700">{errors.acceptTerms}</p>}
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    We will use your details to respond to your request.
                    {data.privacyUrl && <> <a href={data.privacyUrl} target="_blank" rel="noopener noreferrer" className="underline">Privacy notice</a>.</>}
                  </p>
                </div>

                {message && <p role="alert" className="mt-3 text-sm font-semibold text-red-700" data-testid="text-form-message">{message}</p>}
                <Button type="submit" size="lg" className="mt-4 w-full" disabled={sending} data-testid="button-request-workshop">
                  {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Request my workshop
                </Button>
                <p className="mt-2 text-xs text-slate-500">No payment is taken. Your preferred date is subject to confirmation by our team.</p>
              </form>
            </div>

            <Dialog open={showTerms} onOpenChange={setShowTerms}>
              <DialogContent className="flex max-h-[90vh] max-w-lg flex-col" style={ICONNECT_BRAND}>
                <DialogHeader>
                  <DialogTitle>Workshop terms and conditions</DialogTitle>
                  <DialogDescription>iConnect Launch Discovery Workshop{plan && ` · ${plan.name}`}</DialogDescription>
                </DialogHeader>
                <div className="space-y-2 overflow-y-auto border-y py-3 text-sm" tabIndex={0} data-testid="text-terms">
                  {termsBlocks(view.terms).map((block, index) => (block.heading
                    ? <h3 key={index} className="pt-2 font-bold">{block.heading}</h3>
                    : <p key={index} className="text-muted-foreground">{block.text}</p>))}
                </div>
                <DialogFooter className="items-center gap-3 sm:justify-between">
                  <p className="text-xs text-muted-foreground">Review these terms before submitting your request.</p>
                  <Button type="button" onClick={() => setShowTerms(false)} data-testid="button-close-terms">Return to request</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </>
        )}
      </main>
      {!embedded && <SalesFooter />}
    </div>
  );
}
