import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ICONNECT_BRAND, ICONNECT_LOGO } from "@/lib/iconnectBrand";
import { readEnquiry, SCOPE_NOTE } from "@shared/bespoke.js";
import { MEMBER_COUNTS } from "@shared/launchWorkshop.js";

const EMPTY = { fullName: "", jobTitle: "", email: "", organisationName: "", telephone: "", website: "", memberCount: "", currentSystem: "", message: "", company_url: "" };
const FIELDS = [
  ["fullName", "Full name", true], ["jobTitle", "Your role"], ["email", "Work email", true, "email"], ["telephone", "Telephone"],
  ["organisationName", "Organisation name", true], ["website", "Organisation website"], ["currentSystem", "Current system"],
];

/** The Bespoke project enquiry: no subscription, trial or workshop needed. */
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

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900" style={ICONNECT_BRAND}>
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <a href="/saas" className="flex items-center gap-2">
            <img src={ICONNECT_LOGO} alt="" width="32" height="32" className="h-8 w-8" />
            <span className="text-xl font-bold">iConnect</span>
          </a>
          <a href="/saas" className="text-sm font-semibold text-primary">Back to iConnect</a>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-10">
        {offering === undefined && <Loader2 aria-label="Loading" className="mx-auto h-8 w-8 animate-spin text-primary" />}
        {offering === null && <p className="rounded-xl border bg-white p-6">Enquiries are not open at the moment.</p>}
        {offering && reference && (
          <div className="rounded-xl border bg-white p-6" role="status" data-testid="panel-enquiry-sent">
            <h1 className="text-2xl font-bold">Thank you. We’ve received your enquiry.</h1>
            <p className="mt-2 text-slate-600">Our team will be in touch to discuss your requirements. Your reference is {reference}.</p>
          </div>
        )}
        {offering && !reference && (
          <>
            <p className="text-sm font-bold text-primary">iConnect {offering.name}</p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight">Discuss your project.</h1>
            <p className="mt-2 text-slate-600">{offering.description}</p>
            <form onSubmit={submit} noValidate className="mt-6 grid gap-4 rounded-xl border bg-white p-6 sm:grid-cols-2">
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
          </>
        )}
      </main>
    </div>
  );
}
