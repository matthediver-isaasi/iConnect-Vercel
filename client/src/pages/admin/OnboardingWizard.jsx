import { useEffect, useState } from "react";
import { openWorkspace } from "@/lib/openWorkspace";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ICONNECT_BRAND, ICONNECT_LOGO } from "@/lib/iconnectBrand";
import OrganisationStep from "@/components/onboarding/OrganisationStep";
import PriorityStep from "@/components/onboarding/PriorityStep";
import ConnectionsStep from "@/components/onboarding/ConnectionsStep";
import BrandingStep from "@/components/onboarding/BrandingStep";
import DomainStep from "@/components/onboarding/DomainStep";
import SampleContentProgress from "@/components/onboarding/SampleContentProgress";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Loader2, CheckCircle2, ArrowLeft, ArrowRight } from "lucide-react";
import { ONBOARDING_INTEGRATIONS, filterOnboarding, isOffered, offeredPriorities } from "@shared/onboardingOptions.js";

const ALL_STEPS = ["Persona", "Priorities", "Integrations", "Branding", "Custom domain"];
const STEP_NAMES = ["Your organisation", "Your priorities", "Connections", "Branding", "Custom domain"];

export default function OnboardingWizard() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [tenant, setTenant] = useState(null);
  const [step, setStep] = useState(0);
  const [access, setAccess] = useState(null);
  const [industries, setIndustries] = useState(undefined);
  const [error, setError] = useState("");
  // "opening" moves the finished admin into the application; "failed" offers ways in.
  const [handoff, setHandoff] = useState(null);
  const [handoffError, setHandoffError] = useState("");
  // Sample content still being created after setup was saved.
  const [sample, setSample] = useState(null);
  const enterWorkspace = async () => {
    setHandoff("opening");
    try {
      await openWorkspace();
    } catch (err) {
      console.error("Could not open the workspace:", err);
      setHandoffError(err.message);
      setHandoff("failed");
    }
  };
  const leaveSetup = async (guided) => {
    if (guided) await enterWorkspace();
    else navigate("/admin/dashboard");
  };
  const [data, setData] = useState({
    persona: "",
    sample_content: true,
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
        setIndustries(json?.industries);
        if (json?.tenant) {
          setTenant(json.tenant);
          if (json.tenant.onboarding_status === "complete") {
            const guided = Boolean(json.tenant.onboarding_data?.getting_started);
            if (json.sample_job && !["complete", "cancelled"].includes(json.sample_job.status)) {
              setSample({ job: json.sample_job, guided });
            } else await leaveSetup(guided);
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
    if (step === 0 && !data.persona) { setError("Please choose the option that best describes your organisation."); return; }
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
      const job = json.seed?.sample_content?.job;
      if (job && job.status !== "complete") setSample({ job, guided: json.guided });
      else await leaveSetup(json.guided);
    } catch (err) {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (sample && !handoff) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/40 p-4 text-foreground" style={ICONNECT_BRAND}>
        <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-6 text-center">
          <img src={ICONNECT_LOGO} alt="iConnect" className="mx-auto h-12 w-12" />
          <SampleContentProgress initialJob={sample.job} onContinue={() => leaveSetup(sample.guided)} />
        </div>
      </div>
    );
  }

  if (handoff) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/40 p-4 text-foreground" style={ICONNECT_BRAND}>
        <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-6 text-center">
          <img src={ICONNECT_LOGO} alt="iConnect" className="mx-auto h-12 w-12" />
          {handoff === "opening" ? (
            <div role="status" className="space-y-3">
              <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />
              <p className="font-semibold">Opening your workspace…</p>
            </div>
          ) : (
            <>
              <h1 className="text-lg font-semibold">Your workspace is ready</h1>
              <p className="text-sm text-muted-foreground">
                We couldn't open it automatically. Your setup has been saved.
              </p>
              {handoffError && <p className="text-sm text-muted-foreground" data-testid="text-workspace-error">{handoffError}</p>}
              <div className="flex flex-col gap-2">
                <Button onClick={enterWorkspace} data-testid="button-open-workspace">Try again</Button>
                <Button asChild variant="outline">
                  <a href="/login?returnTo=%2FDashboard" data-testid="link-workspace-sign-in">Sign in to your workspace</a>
                </Button>
                <Button variant="ghost" onClick={() => navigate("/admin/dashboard")}>Go to Admin Dashboard</Button>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  const setIntents = (integration_intent) => setData(d => ({ ...d, integration_intent }));

  const trialEnds = access?.trialEndsAt
    ? new Date(access.trialEndsAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : null;
  const chosenCount = offeredPriorities(data.priorities, access).length;
  const errorAlert = error && (
    <Alert variant="destructive">
      <AlertDescription data-testid="text-wizard-error">{error}</AlertDescription>
    </Alert>
  );
  // Steps by position; the domain step is last and may be left out.
  const stepBody = [
    <OrganisationStep industries={industries} value={data.persona} onChange={(persona) => { setError(""); setData(d => ({ ...d, persona })); }}
      sampleContent={data.sample_content !== false} onSampleContentChange={(sample_content) => setData(d => ({ ...d, sample_content }))} />,
    <PriorityStep access={access} value={data.priorities} onChange={(priorities) => setData(d => ({ ...d, priorities }))} />,
    <ConnectionsStep integrations={integrations} intent={data.integration_intent} onChange={setIntents} />,
    <BrandingStep branding={data.branding} name={tenant?.name} onChange={(patch) => setData(d => ({ ...d, branding: { ...d.branding, ...patch } }))} />,
    <DomainStep value={data.custom_domain} slug={tenant?.slug} onChange={(patch) => setData(d => ({ ...d, custom_domain: { ...d.custom_domain, ...patch } }))} />,
  ][step];

  return (
    <div className="flex min-h-screen flex-col bg-muted/40 text-foreground" style={ICONNECT_BRAND}>
      <header className="border-b bg-background">
        <div className="mx-auto grid w-full max-w-7xl grid-cols-2 items-center gap-3 px-4 py-3 md:grid-cols-3">
          <div className="flex items-center gap-2">
            <img src={ICONNECT_LOGO} alt="" className="h-8 w-8" />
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
        {stepBody}
      </main>

      {/* Above the empty toast area (z-100), which otherwise swallows clicks on Continue. */}
      <footer className="sticky bottom-0 z-[101] border-t bg-background">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 py-3">
          {step === 0 ? <span /> : (
            <Button variant="outline" size="lg" onClick={handleBack} disabled={submitting} data-testid="button-wizard-back">
              <ArrowLeft className="w-4 h-4 mr-1" /> Back
            </Button>
          )}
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
