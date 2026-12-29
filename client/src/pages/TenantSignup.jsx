import { platformDomain } from "@shared/platformHost.js";
import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Loader2, CheckCircle2, AlertCircle, ArrowRight, Eye, EyeOff, Mail } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import SiteHeader from "@/components/landing/SiteHeader";
import SalesFooter from "@/components/landing/SalesFooter";
import TrialPanel from "@/components/signup/TrialPanel";
import PlanComparison from "@/components/signup/PlanComparison";

// Self-serve signup is now a two-step email-verification flow:
//   1. This page collects the org/admin details and POSTs to /api/public/signup-start
//   2. The user clicks the link in their email, lands on /signup-verify, which
//      calls /api/public/signup-verify to provision the tenant in 'pending'
//      onboarding state and redirect into the wizard.
//
// Captcha (hCaptcha / Turnstile / reCAPTCHA) is enabled when
// VITE_CAPTCHA_PROVIDER + VITE_CAPTCHA_SITE_KEY are set; otherwise the page
// works without it (and the server bypasses captcha in non-production too).

const CAPTCHA_PROVIDER = import.meta.env.VITE_CAPTCHA_PROVIDER || null;
const CAPTCHA_SITE_KEY = import.meta.env.VITE_CAPTCHA_SITE_KEY || null;

// Suggested from the organisation name; accents are dropped rather than the whole letter.
const toSlug = (name) =>
  name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "").trim().replace(/[\s-]+/g, "-").substring(0, 50).replace(/-+$/, "");

const FIELD_ERRORS = {
  tenantName: (v) => (v.trim() ? "" : "Enter your organisation name."),
  slug: (v) => (v.length >= 3 ? "" : "Use at least 3 letters, numbers or hyphens."),
  adminFirstName: (v) => (v.trim() ? "" : "Enter your first name."),
  adminLastName: (v) => (v.trim() ? "" : "Enter your last name."),
  adminEmail: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? "" : "Enter a valid email address."),
  password: (v) => (v.length >= 8 ? "" : "Use at least 8 characters."),
};

const scrollTo = (element) => {
  if (!element) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
  element.focus({ preventScroll: true });
};

function Field({ id, label, error, hint, children }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error
        ? <p id={`${id}-note`} className="text-xs text-destructive" data-testid={`error-${id}`}>{error}</p>
        : hint && <div id={`${id}-note`} className="text-xs text-muted-foreground" aria-live="polite">{hint}</div>}
    </div>
  );
}

export default function TenantSignup() {
  const [searchParams] = useSearchParams();
  const [formData, setFormData] = useState({
    tenantName: "",
    slug: "",
    adminEmail: "",
    adminFirstName: "",
    adminLastName: "",
    password: "",
  });
  const [captchaToken, setCaptchaToken] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({});
  const [showPassword, setShowPassword] = useState(false);
  const [slugEdited, setSlugEdited] = useState(false);
  // The last answer, kept with the address it was about so a stale one is never shown.
  const [slugCheck, setSlugCheck] = useState({ slug: "", available: null });
  const [plans, setPlans] = useState({ loaded: false, levels: [], billing: null });
  const [interval, setInterval] = useState("month");
  const [comparing, setComparing] = useState(false);
  const formHeading = useRef(null);
  const comparisonHeading = useRef(null);
  // Carried over from a "choose this level" link; never asked for here.
  const level = searchParams.get("level") || "";

  // Signup still works if the plans cannot be loaded.
  useEffect(() => {
    fetch("/api/public/package-levels")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((json) => setPlans({ loaded: true, levels: json?.levels || [], billing: json?.billing || null, partnership: json?.launchPartnership || null, bespoke: json?.bespoke || null }));
  }, []);

  useEffect(() => {
    const oauthError = searchParams.get("error");
    if (oauthError) setError("Sign-up failed. Please try again.");
  }, [searchParams]);

  useEffect(() => {
    const slug = formData.slug;
    if (slug.length < 3) return undefined;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/functions/check-tenant-slug?slug=${encodeURIComponent(slug)}`);
        const json = r.ok ? await r.json() : null;
        if (current) setSlugCheck({ slug, available: json ? json.available : null, failed: !json });
      } catch {
        if (current) setSlugCheck({ slug, available: null, failed: true });
      }
    }, 400);
    return () => { current = false; clearTimeout(timer); };
  }, [formData.slug]);

  // Trial buttons link here from far down a page, and the confirmation is short.
  useEffect(() => { window.scrollTo(0, 0); }, [submitted]);

  // Scroll once the comparison is on the page.
  useEffect(() => {
    if (comparing) scrollTo(comparisonHeading.current);
  }, [comparing]);

  const hideComparison = () => {
    setComparing(false);
    scrollTo(formHeading.current);
  };

  // The header's trial button. Waits for the form and the closed menu to be drawn.
  const goToForm = () => {
    setSubmitted(false);
    setTimeout(() => scrollTo(formHeading.current), 0);
  };

  const checked = slugCheck.slug === formData.slug ? slugCheck : null;
  const taken = checked?.available === false;
  const errorFor = (name) => (touched[name] ? FIELD_ERRORS[name](formData[name]) : "");

  const set = (name, value) => setFormData((prev) => ({
    ...prev,
    [name]: value,
    ...(name === "tenantName" && !slugEdited ? { slug: toSlug(value) } : {}),
  }));

  const inputProps = (name, id) => ({
    id,
    value: formData[name],
    onChange: (e) => set(name, e.target.value),
    onBlur: () => { if (formData[name]) setTouched((prev) => ({ ...prev, [name]: true })); },
    "aria-invalid": Boolean(errorFor(name)),
    "aria-describedby": `${id}-note`,
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    const invalid = Object.keys(FIELD_ERRORS).filter((name) => FIELD_ERRORS[name](formData[name]));
    if (invalid.length || taken) {
      setTouched(Object.fromEntries(Object.keys(FIELD_ERRORS).map((name) => [name, true])));
      const first = invalid[0] || "slug";
      document.querySelector(`[data-field="${first}"]`)?.focus();
      return;
    }
    if (CAPTCHA_PROVIDER && CAPTCHA_SITE_KEY && !captchaToken) {
      setError("Please complete the captcha."); return;
    }

    setLoading(true);
    try {
      const resp = await fetch("/api/public/signup-start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantName: formData.tenantName.trim(),
          slug: formData.slug,
          adminEmail: formData.adminEmail.toLowerCase().trim(),
          adminFirstName: formData.adminFirstName.trim(),
          adminLastName: formData.adminLastName.trim(),
          password: formData.password,
          captchaToken: captchaToken || undefined,
          level: level || undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) { setError(data.error || "Could not start signup."); return; }
      setSubmitted(true);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const { loaded, levels, billing } = plans;
  // A trial is assumed while the plans load, so the wording does not flip.
  const trial = !loaded || Boolean(billing);
  const slugHint = formData.slug.length >= 3 && !checked ? "Checking\u2026"
    : checked?.available ? <span className="flex items-center gap-1 text-green-700"><CheckCircle2 className="h-3 w-3" /> Available</span>
      : checked?.failed ? "We couldn\u2019t check this address. We\u2019ll check it when you submit."
        : "Suggested automatically from your organisation name. You can edit it.";

  const chrome = (content) => (
    <div className="flex min-h-screen flex-col bg-muted/40 text-foreground" style={ICONNECT_BRAND}>
      <SiteHeader action={<Button type="button" size="lg" className="w-full" onClick={goToForm} data-testid="button-trial-header">
        Start your free trial <ArrowRight className="ml-2 h-4 w-4" />
      </Button>} />
      {content}
      <SalesFooter partnership={plans.partnership} />
    </div>
  );

  if (submitted) {
    return chrome(
      <main className="flex flex-1 items-center justify-center px-4 py-16">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center">
              <Mail className="w-6 h-6 text-primary" />
            </div>
            <CardTitle className="mt-4">Check your email</CardTitle>
            <CardDescription>
              We've sent a verification link to <strong>{formData.adminEmail}</strong>. Click it to finish creating your workspace.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground text-center">
              The link expires in 1 hour. Didn't get it? Check your spam folder.
            </p>
          </CardContent>
        </Card>
      </main>
    );
  }

  return chrome(
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-12">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
              {billing ? `Start your ${billing.trialDays}-day free trial.` : trial ? "Start your free trial." : "Get started with iConnect."}
            </h1>
            <p className="mt-2 text-muted-foreground">Discover how iConnect can bring your organisation and its members together.</p>
          </div>
          {trial && (
            <p className="flex items-center gap-2 text-sm font-semibold text-primary">
              <CheckCircle2 className="h-4 w-4" /> No payment details required
            </p>
          )}
        </div>

        <div className="mt-6 grid gap-4 lg:grid-cols-2 lg:items-start">
          <form onSubmit={handleSubmit} noValidate className="space-y-4 rounded-xl border bg-card p-5 sm:p-6 [&_input]:scroll-mt-24">
            <h2 ref={formHeading} tabIndex={-1} className="scroll-mt-24 text-xl font-bold outline-none">Create your workspace</h2>
            {error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription data-testid="text-signup-error">{error}</AlertDescription>
              </Alert>
            )}

            <Field id="tenantName" label="Organisation name" error={errorFor("tenantName")}>
              <Input {...inputProps("tenantName", "tenantName")} data-field="tenantName" autoComplete="organization"
                placeholder="e.g. Oakfield Professional Association" required data-testid="input-tenant-name" />
            </Field>

            <Field id="slug" label="Workspace address"
              error={taken ? "That address is already taken or reserved. Try another." : errorFor("slug")} hint={slugHint}>
              <div className="flex">
                <Input {...inputProps("slug", "slug")} data-field="slug" className="min-w-0 flex-1 rounded-r-none"
                  onChange={(e) => {
                    const slug = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "").substring(0, 50);
                    // Clearing the box goes back to suggesting from the name.
                    setSlugEdited(Boolean(slug));
                    set("slug", slug);
                  }}
                  aria-invalid={taken || Boolean(errorFor("slug"))}
                  autoCapitalize="none" spellCheck={false} placeholder="your-organisation" required data-testid="input-slug" />
                <span className="flex items-center rounded-r-md border border-l-0 bg-muted px-3 text-sm text-muted-foreground">.{platformDomain(window.location.hostname)}</span>
              </div>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="adminFirstName" label="First name" error={errorFor("adminFirstName")}>
                <Input {...inputProps("adminFirstName", "adminFirstName")} data-field="adminFirstName" autoComplete="given-name"
                  placeholder="Enter your first name" required data-testid="input-first-name" />
              </Field>
              <Field id="adminLastName" label="Last name" error={errorFor("adminLastName")}>
                <Input {...inputProps("adminLastName", "adminLastName")} data-field="adminLastName" autoComplete="family-name"
                  placeholder="Enter your last name" required data-testid="input-last-name" />
              </Field>
            </div>

            <Field id="adminEmail" label="Email address" error={errorFor("adminEmail")}>
              <Input {...inputProps("adminEmail", "adminEmail")} data-field="adminEmail" type="email" autoComplete="email"
                placeholder="you@yourorganisation.org" required data-testid="input-email" />
            </Field>

            <Field id="password" label="Password" error={errorFor("password")} hint="Use at least 8 characters.">
              <div className="relative">
                <Input {...inputProps("password", "password")} data-field="password" type={showPassword ? "text" : "password"}
                  autoComplete="new-password" className="pr-11" placeholder="Create a password" required data-testid="input-password" />
                <span className="absolute inset-y-0 right-0">
                  <button type="button" onClick={() => setShowPassword((v) => !v)}
                  className="flex h-full w-10 items-center justify-center rounded-md text-muted-foreground hover-elevate"
                  aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} data-testid="button-toggle-password">
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
                </span>
              </div>
            </Field>

            {CAPTCHA_PROVIDER && CAPTCHA_SITE_KEY && (
              <div className="space-y-2">
                <Label>Verify you're human</Label>
                <Input
                  placeholder="Paste captcha token"
                  value={captchaToken}
                  onChange={(e) => setCaptchaToken(e.target.value)}
                  data-testid="input-captcha-token"
                />
                <p className="text-xs text-muted-foreground">Captcha widget integration ({CAPTCHA_PROVIDER}) — configure in your provider's docs.</p>
              </div>
            )}

            <Button type="submit" size="lg" className="w-full" disabled={loading} data-testid="button-create-workspace">
              {loading
                ? (<><Loader2 className="mr-2 h-4 w-4 animate-spin" />Sending verification email…</>)
                : (<>{trial ? "Start my free trial" : "Create workspace"}<ArrowRight className="ml-2 h-4 w-4" /></>)}
            </Button>
            <p className="text-center text-xs text-muted-foreground">Next, we’ll help personalise your workspace.</p>
          </form>

          <TrialPanel partnership={plans.partnership} bespoke={plans.bespoke} loading={!loaded} levels={levels} billing={billing} interval={interval} open={comparing}
            onToggle={() => setComparing((open) => !open)} />
        </div>

        {comparing && (
          <PlanComparison ref={comparisonHeading} partnership={plans.partnership} bespoke={plans.bespoke} levels={levels} billing={billing} interval={interval}
            onIntervalChange={setInterval} onHide={hideComparison} onContinue={() => scrollTo(formHeading.current)} />
        )}
      </main>
  );
}
