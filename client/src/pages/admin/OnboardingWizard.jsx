import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import PriorityStep from "@/components/onboarding/PriorityStep";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Loader2, CheckCircle2, ArrowLeft, ArrowRight } from "lucide-react";
import { ONBOARDING_INTEGRATIONS, filterOnboarding, isOffered, offeredPriorities } from "@shared/onboardingOptions.js";

const PERSONAS = [
  { code: "gym", label: "Gym / fitness club" },
  { code: "professional_body", label: "Professional body / institute" },
  { code: "charity", label: "Charity / nonprofit" },
  { code: "trade_association", label: "Trade association" },
  { code: "club_society", label: "Club or society" },
  { code: "faith_community", label: "Faith community" },
  { code: "education", label: "Education / alumni" },
  { code: "other", label: "Something else" },
];

const INTENT_OPTIONS = [
  { value: "connect_now", label: "I want to connect this now" },
  { value: "maybe_later", label: "Maybe later" },
  { value: "not_needed", label: "Not needed" },
];

const ALL_STEPS = ["Persona", "Priorities", "Integrations", "Branding", "Custom domain"];
const STEP_NAMES = ["Your organisation", "Your priorities", "Connections", "Branding", "Custom domain"];

// iConnect colours for this screen only, not the new organisation's. The logo
// pink is #EA008B; this is a shade deeper so white text stays readable.
const BRAND = { "--primary": "324 100% 41%", "--primary-foreground": "0 0% 100%", "--ring": "324 100% 41%" };

export default function OnboardingWizard() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [tenant, setTenant] = useState(null);
  const [step, setStep] = useState(0);
  const [access, setAccess] = useState(null);
  const [error, setError] = useState("");
  const [data, setData] = useState({
    persona: "",
    priorities: [],
    integration_intent: {},
    branding: { primary_color: "#2563eb", tagline: "", logo_url: "" },
    custom_domain: { intent: "maybe_later", domain: "" },
  });

  useEffect(() => {
    (async () => {
      try {
        const resp = await fetch("/api/admin/onboarding", { credentials: "include" });
        if (resp.status === 401 || resp.status === 403) {
          navigate("/admin/login");
          return;
        }
        const json = await resp.json();
        setAccess(json?.access || null);
        if (json?.tenant) {
          setTenant(json.tenant);
          if (json.tenant.onboarding_status === "complete") {
            navigate("/admin/dashboard");
            return;
          }
          if (json.tenant.onboarding_data && Object.keys(json.tenant.onboarding_data).length) {
            setData(prev => ({ ...prev, ...json.tenant.onboarding_data }));
          }
        }
      } catch (err) {
        setError("Could not load onboarding state.");
      } finally {
        setLoading(false);
      }
    })();
  }, [navigate]);

  const persistPartial = async (patch) => {
    setSaving(true);
    try {
      await fetch("/api/admin/onboarding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(patch),
      });
    } finally {
      setSaving(false);
    }
  };

  const integrations = ONBOARDING_INTEGRATIONS.filter(i => isOffered(access, i.feature));
  // The domain step is last, so leaving it out keeps the other step numbers.
  const steps = access && !access.customDomain ? ALL_STEPS.slice(0, -1) : ALL_STEPS;

  const handleNext = async () => {
    setError("");
    if (step === 0 && !data.persona) { setError("Please pick the option that best fits your group."); return; }
    await persistPartial(filterOnboarding(data, access));
    setStep(s => Math.min(steps.length - 1, s + 1));
  };

  const handleBack = () => setStep(s => Math.max(0, s - 1));

  const handleFinish = async () => {
    setError("");
    setSubmitting(true);
    try {
      const resp = await fetch("/api/admin/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(filterOnboarding(data, access)),
      });
      const json = await resp.json();
      if (!resp.ok) {
        setError(json.error || "Failed to finish setup.");
        return;
      }
      navigate("/admin/dashboard");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  const setIntent = (type, intent) => setData(d => ({
    ...d,
    integration_intent: { ...d.integration_intent, [type]: intent },
  }));

  const trialEnds = access?.trialEndsAt
    ? new Date(access.trialEndsAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : null;
  const chosenCount = offeredPriorities(data.priorities, access).length;
  const errorAlert = error && (
    <Alert variant="destructive">
      <AlertDescription data-testid="text-wizard-error">{error}</AlertDescription>
    </Alert>
  );
  const stepBody = (
      <div className="mx-auto w-full max-w-2xl">
        <h1 className="mb-4 text-2xl font-bold">Welcome{tenant?.name ? `, ${tenant.name}` : ""}</h1>
        <Card>
          <CardHeader>
            <CardTitle data-testid="text-step-title">{STEP_NAMES[step]}</CardTitle>
            <CardDescription>
              {step === 0 && "Which best describes your organisation? This shapes the sample content we'll set up for you."}
              {step === 2 && "Tell us which third-party tools you plan to connect. We'll guide you through them after."}
              {step === 3 && "Add your colour and (optionally) a logo and tagline. You can refine these any time."}
              {step === 4 && "Will you want a custom domain (like members.your-domain.com) for your portal?"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {step === 0 && (
              <RadioGroup value={data.persona} onValueChange={v => setData(d => ({ ...d, persona: v }))}>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PERSONAS.map(p => (
                    <Label
                      key={p.code}
                      htmlFor={`persona-${p.code}`}
                      className="flex items-center gap-2 rounded-md border p-3 hover-elevate cursor-pointer"
                    >
                      <RadioGroupItem id={`persona-${p.code}`} value={p.code} data-testid={`radio-persona-${p.code}`} />
                      <span>{p.label}</span>
                    </Label>
                  ))}
                </div>
              </RadioGroup>
            )}

            {step === 2 && (
              <div className="space-y-4">
                {integrations.map(intg => (
                  <div key={intg.code} className="space-y-2">
                    <div className="text-sm font-medium">{intg.label}</div>
                    <RadioGroup
                      value={data.integration_intent[intg.code] || "maybe_later"}
                      onValueChange={v => setIntent(intg.code, v)}
                      className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                    >
                      {INTENT_OPTIONS.map(opt => (
                        <Label
                          key={opt.value}
                          htmlFor={`intent-${intg.code}-${opt.value}`}
                          className="flex items-center gap-2 rounded-md border p-2 hover-elevate cursor-pointer text-sm"
                        >
                          <RadioGroupItem
                            id={`intent-${intg.code}-${opt.value}`}
                            value={opt.value}
                            data-testid={`radio-intent-${intg.code}-${opt.value}`}
                          />
                          {opt.label}
                        </Label>
                      ))}
                    </RadioGroup>
                  </div>
                ))}
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="primary-color">Primary colour</Label>
                  <Input
                    id="primary-color"
                    type="color"
                    value={data.branding.primary_color}
                    onChange={e => setData(d => ({ ...d, branding: { ...d.branding, primary_color: e.target.value } }))}
                    className="h-10 w-24"
                    data-testid="input-branding-primary-color"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="logo-url">Logo URL (optional)</Label>
                  <Input
                    id="logo-url"
                    placeholder="https://…/logo.png"
                    value={data.branding.logo_url}
                    onChange={e => setData(d => ({ ...d, branding: { ...d.branding, logo_url: e.target.value } }))}
                    data-testid="input-branding-logo-url"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="tagline">Tagline (optional)</Label>
                  <Textarea
                    id="tagline"
                    placeholder="One short sentence about your group"
                    value={data.branding.tagline}
                    onChange={e => setData(d => ({ ...d, branding: { ...d.branding, tagline: e.target.value } }))}
                    rows={2}
                    data-testid="input-branding-tagline"
                  />
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-4">
                <RadioGroup
                  value={data.custom_domain.intent}
                  onValueChange={v => setData(d => ({ ...d, custom_domain: { ...d.custom_domain, intent: v } }))}
                >
                  {[
                    { value: "will_use", label: "Yes, I'll set up a custom domain" },
                    { value: "maybe_later", label: "Maybe later" },
                    { value: "not_needed", label: "No, the default subdomain is fine" },
                  ].map(opt => (
                    <Label
                      key={opt.value}
                      htmlFor={`domain-${opt.value}`}
                      className="flex items-center gap-2 rounded-md border p-3 hover-elevate cursor-pointer"
                    >
                      <RadioGroupItem id={`domain-${opt.value}`} value={opt.value} data-testid={`radio-domain-${opt.value}`} />
                      <span>{opt.label}</span>
                    </Label>
                  ))}
                </RadioGroup>
                {data.custom_domain.intent === "will_use" && (
                  <div className="space-y-2">
                    <Label htmlFor="domain-name">Domain you plan to use</Label>
                    <Input
                      id="domain-name"
                      placeholder="members.example.com"
                      value={data.custom_domain.domain}
                      onChange={e => setData(d => ({ ...d, custom_domain: { ...d.custom_domain, domain: e.target.value } }))}
                      data-testid="input-custom-domain"
                    />
                    <p className="text-xs text-muted-foreground">
                      We'll show you the DNS records to set up after you finish the wizard.
                    </p>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-muted/40 text-foreground" style={BRAND}>
      <header className="border-b bg-background">
        <div className="mx-auto grid w-full max-w-7xl grid-cols-2 items-center gap-3 px-4 py-3 md:grid-cols-3">
          <div className="flex items-center gap-2">
            <img src="/iconnect-logo.png" alt="" className="h-8 w-8" />
            <span className="text-xl font-bold">iConnect</span>
          </div>
          <div className="order-last col-span-2 md:order-none md:col-span-1 md:text-center">
            <p className="text-xs font-semibold" data-testid="text-wizard-progress">
              Step {step + 1} of {steps.length} &middot; {STEP_NAMES[step]}
            </p>
            <div className="mt-2 flex justify-center gap-1" aria-hidden="true">
              {steps.map((name, index) => (
                <span key={name} className={`h-1 flex-1 rounded-full md:w-6 md:flex-none ${index <= step ? "bg-primary" : "bg-border"}`} />
              ))}
            </div>
          </div>
          <div className="text-right text-xs">
            {trialEnds && (
              <p data-testid="text-trial-ends">
                <span className="font-semibold">{access.planName} trial</span>
                <span className="block text-muted-foreground sm:inline sm:border-l sm:ml-2 sm:pl-2">Ends {trialEnds}</span>
              </p>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-4 px-4 py-6">
        {errorAlert}
        {step === 1
          ? <PriorityStep access={access} value={data.priorities} onChange={(priorities) => setData(d => ({ ...d, priorities }))} />
          : stepBody}
      </main>

      {/* Above the empty toast area (z-100), which otherwise swallows clicks on Continue. */}
      <footer className="sticky bottom-0 z-[101] border-t bg-background">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <Button
            variant="outline"
            size="lg"
            onClick={handleBack}
            disabled={step === 0 || submitting}
            data-testid="button-wizard-back"
          >
            <ArrowLeft className="w-4 h-4 mr-1" /> Back
          </Button>
          <div className="flex items-center gap-4">
            {step === 1 && (
              <>
                <span className="text-xs font-semibold lg:hidden">{chosenCount} of 3 chosen</span>
                <span className="hidden text-sm text-muted-foreground lg:inline">You can explore everything else later.</span>
              </>
            )}
            {step < steps.length - 1 ? (
              <Button size="lg" onClick={handleNext} disabled={saving || submitting} data-testid="button-wizard-next">
                Continue <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
            ) : (
              <Button size="lg" onClick={handleFinish} disabled={submitting} data-testid="button-wizard-finish">
                {submitting ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Finishing…</>) : (<><CheckCircle2 className="w-4 h-4 mr-2" />Finish setup</>)}
              </Button>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
