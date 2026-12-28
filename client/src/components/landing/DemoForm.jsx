import { useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trackSalesEvent } from "@/lib/salesEvents";
import { ENQUIRY_EMAIL } from "@shared/salesSite.js";
import { readDemoRequest } from "@shared/ymMigration.js";

/** A demo request. `source` records which page it came from. */
const EMPTY = { fullName: "", email: "", organisationName: "", telephone: "", renewalDate: "", message: "", company_url: "" };
const FIELDS = [
  ["fullName", "Full name", true, "text", "name"], ["email", "Work email", true, "email", "email"],
  ["organisationName", "Organisation name", true, "text", "organization"], ["telephone", "Telephone (optional)", false, "tel", "tel"],
];
export default function DemoForm({ source }) {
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
        body: JSON.stringify({ ...form, source, submissionKey: submissionKey.current }),
      });
      const json = await response.json();
      if (response.ok) { setReference(json.reference); trackSalesEvent("demo_request_sent", { source }); }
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
