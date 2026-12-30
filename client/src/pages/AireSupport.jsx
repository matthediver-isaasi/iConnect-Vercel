import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import SiteHeader from "@/components/landing/SiteHeader";
import SalesFooter from "@/components/landing/SalesFooter";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import aireLogo from "@/assets/aire-logo.webp";
import {
  AIRE_FAQS, AIRE_MEMBERSHIP_HELP, AIRE_SUPPORT_DESCRIPTION, AIRE_SUPPORT_INTRO, AIRE_SUPPORT_TITLE, AIRE_TECHNICAL_HELP,
  DEVICE_TYPES, ISAASI_ADDRESS, ISAASI_PHONE, readSupportRequest, SCREENSHOT_BYTES, SCREENSHOT_TYPES,
} from "@shared/aireSupport.js";
import { AIRE_PRIVACY_PATH, AIRE_TERMS_PATH } from "@shared/aireLegal.js";
import { ENQUIRY_EMAIL } from "@shared/salesSite.js";

const EMPTY = { fullName: "", email: "", organisation: "", deviceType: "", appVersion: "", description: "", company_url: "" };
const link = "font-semibold text-primary underline";

const asBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1]);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});

function SupportForm() {
  const [form, setForm] = useState(EMPTY);
  const [file, setFile] = useState(null);
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState("");
  const [sending, setSending] = useState(false);
  const [reference, setReference] = useState("");

  useEffect(() => { document.getElementById("fullName")?.focus(); }, []);

  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setFailure("");
    const found = { ...readSupportRequest(form).errors };
    if (file && file.size > SCREENSHOT_BYTES) found.screenshot = "Choose a screenshot of 3 MB or less.";
    setErrors(found);
    if (Object.keys(found).length) { document.getElementById(Object.keys(found)[0])?.focus(); return; }
    setSending(true);
    try {
      const response = await fetch("/api/public/aire-support", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, screenshot: file ? await asBase64(file) : undefined }),
      });
      const json = await response.json();
      if (response.ok) setReference(json.reference);
      else { setErrors(json.errors || {}); setFailure(json.error || "Your request could not be sent."); }
    } catch {
      setFailure(`Your request could not be sent. Check your connection and try again, or email ${ENQUIRY_EMAIL}.`);
    } finally {
      setSending(false);
    }
  }

  if (reference) {
    return (
      <div className="rounded-xl border bg-white p-6" role="status" data-testid="panel-support-sent">
        <h2 className="text-2xl font-bold">Thank you. Your request has been sent.</h2>
        <p className="mt-2 text-slate-600">Our team will reply by email. Your reference is {reference}.</p>
      </div>
    );
  }

  const field = (key, label, control, optional) => (
    <div className="space-y-1">
      <Label htmlFor={key}>{label}{optional ? " (optional)" : " *"}</Label>
      {control({ id: key, "data-testid": `input-${key}`, "aria-invalid": Boolean(errors[key]), "aria-describedby": errors[key] ? `${key}-error` : undefined, "aria-required": !optional })}
      {errors[key] && <p id={`${key}-error`} className="text-sm text-red-700">{errors[key]}</p>}
    </div>
  );
  const text = (key, label, props = {}, optional) => field(key, label, (a) => <Input {...a} {...props} value={form[key]} onChange={set(key)} />, optional);

  return (
    <form onSubmit={submit} noValidate aria-labelledby="form-title" className="space-y-4 rounded-xl border bg-white p-5 sm:p-8">
      <h2 id="form-title" className="text-2xl font-bold">Contact technical support</h2>
      <p className="text-sm text-slate-600">We will never ask for your password or a sign-in code. Please don’t include them here or in a screenshot.</p>
      {text("fullName", "Full name", { autoComplete: "name", maxLength: 120 })}
      {text("email", "Email address", { type: "email", autoComplete: "email", maxLength: 200 })}
      {text("organisation", "Membership organisation", { autoComplete: "organization", maxLength: 200 })}
      {field("deviceType", "Device type", (a) => (
        <select {...a} className="h-9 w-full rounded-md border border-input bg-white px-2 text-base md:text-sm" value={form.deviceType} onChange={set("deviceType")}>
          <option value="">Select your device</option>
          {DEVICE_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
        </select>
      ))}
      {text("appVersion", "App version", { maxLength: 50 }, true)}
      {field("description", "Description of the issue", (a) => <Textarea {...a} rows={6} maxLength={3000} value={form.description} onChange={set("description")} />)}
      {field("screenshot", "Screenshot, up to 3 MB", (a) => <Input {...a} type="file" accept={SCREENSHOT_TYPES.join(",")} onChange={(e) => setFile(e.target.files?.[0] || null)} />, true)}
      <input type="text" name="company_url" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px]" value={form.company_url} onChange={set("company_url")} />
      {failure && <p className="text-sm text-red-700" role="alert">{failure}</p>}
      <Button type="submit" size="lg" disabled={sending} data-testid="button-send-support">
        {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send request
      </Button>
      <p className="text-xs text-slate-500">We’ll use these details to investigate and reply. See our <a className="underline" href={AIRE_PRIVACY_PATH}>privacy policy</a>.</p>
    </form>
  );
}

/** Public support page for the iConnect Aire app. It reads nothing about any workspace. */
export default function AireSupport() {
  const [open, setOpen] = useState(false);
  const formRef = useRef(null);

  useEffect(() => {
    document.title = AIRE_SUPPORT_TITLE;
    let meta = document.querySelector('meta[name="description"]');
    if (!meta) {
      meta = document.head.appendChild(document.createElement("meta"));
      meta.name = "description";
    }
    meta.content = AIRE_SUPPORT_DESCRIPTION;
    window.scrollTo(0, 0);
  }, []);

  const contact = () => {
    setOpen(true);
    formRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 space-y-12 px-4 py-10" data-testid="page-aire-support">
        <div className="text-center">
          <img src={aireLogo} alt="" width="80" height="80" className="mx-auto h-20 w-20" />
          <h1 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">iConnect Aire Support</h1>
          <p className="mt-2 text-lg font-semibold text-primary">Your membership, connected.</p>
          <p className="mx-auto mt-3 max-w-xl text-slate-600">{AIRE_SUPPORT_INTRO}</p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <section className="rounded-xl border p-6" aria-labelledby="membership-title">
            <h2 id="membership-title" className="text-xl font-bold">Membership and account support</h2>
            {AIRE_MEMBERSHIP_HELP.map((line) => <p key={line} className="mt-3 text-sm leading-6 text-slate-600">{line}</p>)}
          </section>
          <section className="flex flex-col items-start rounded-xl border p-6" aria-labelledby="technical-title">
            <h2 id="technical-title" className="text-xl font-bold">Technical support</h2>
            <p className="mb-5 mt-3 text-sm leading-6 text-slate-600">{AIRE_TECHNICAL_HELP}</p>
            <Button type="button" className="mt-auto" aria-expanded={open} aria-controls="support-form" onClick={contact} data-testid="button-contact-support">
              Contact technical support
            </Button>
          </section>
        </div>

        <div id="support-form" ref={formRef} className="scroll-mt-20 empty:hidden">{open && <SupportForm />}</div>

        <section aria-labelledby="faqs-title">
          <h2 id="faqs-title" className="text-2xl font-bold">Frequently asked questions</h2>
          <Accordion type="single" collapsible className="mt-4 space-y-2">
            {AIRE_FAQS.map((item, index) => (
              <AccordionItem key={item.q} value={String(index)} className="rounded-xl border bg-white px-4">
                <AccordionTrigger className="text-left font-semibold" data-testid={`button-faq-${index}`}>{item.q}</AccordionTrigger>
                <AccordionContent className="text-slate-600">{item.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>

        <section className="rounded-xl bg-slate-50 p-6 text-sm" aria-labelledby="legal-title">
          <h2 id="legal-title" className="text-xl font-bold">Privacy and contact</h2>
          <p className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
            <a className={link} href={AIRE_PRIVACY_PATH} data-testid="link-aire-privacy">iConnect Aire Privacy Policy</a>
            <a className={link} href={AIRE_TERMS_PATH} data-testid="link-aire-terms">Terms and Conditions</a>
          </p>
          <address className="mt-4 space-y-1 not-italic text-slate-600">
            <p>{ISAASI_ADDRESS}</p>
            <p>Email: <a className={link} href={`mailto:${ENQUIRY_EMAIL}`}>{ENQUIRY_EMAIL}</a></p>
            <p>Telephone: <a className={link} href={`tel:${ISAASI_PHONE.replace(/\(0\)|\s/g, "")}`}>{ISAASI_PHONE}</a></p>
          </address>
        </section>
      </main>
      <SalesFooter />
    </div>
  );
}
