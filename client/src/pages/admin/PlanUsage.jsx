import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Loader2, Check, Lock } from "lucide-react";
import PlanCards from "@/components/admin/PlanCards";
import BillingSection from "./BillingSection";
import WorkshopCard from "@/components/admin/WorkshopCard";
import LaunchPackages, { usePublicOffers } from "@/components/admin/LaunchPackages";
import { ENQUIRY_EMAIL } from "@shared/salesSite.js";

function fmt(n) {
  if (n === null || n === undefined) return "—";
  return Number(n).toLocaleString();
}

function Row({ label, used, limit }) {
  const pct = limit && Number.isFinite(used) ? Math.min(100, Math.round((used / limit) * 100)) : null;
  const allowance = limit !== null && limit !== undefined ? `of ${fmt(limit)}` : "(unlimited)";
  return (
    <div className="space-y-1" data-testid={`row-usage-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">
          {used === null || used === undefined
            ? (limit === null || limit === undefined ? "Unlimited" : `Limit ${fmt(limit)}`)
            : `${fmt(used)} ${allowance}`}
        </span>
      </div>
      {pct !== null && <Progress value={pct} />}
    </div>
  );
}

export default function PlanUsage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState(null);
  const [sending, setSending] = useState("");
  const [requestError, setRequestError] = useState("");
  // Full-access workspaces have nothing to be offered.
  const showOffers = Boolean(data && !data.fullAccess);
  const publicOffers = usePublicOffers(showOffers).data;

  async function loadData() {
    try {
      const resp = await fetch("/api/admin/plan-usage", { credentials: "include" });
      if (resp.status === 401 || resp.status === 403) { navigate("/admin/login"); return; }
      const json = await resp.json();
      if (!resp.ok) setError(json.error || "Failed to load usage.");
      else setData(json);
    } catch {
      setError("Network error loading usage.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate]);

  async function requestLevel(planCode) {
    setRequestError("");
    setSending(planCode);
    try {
      const resp = await fetch("/api/admin/package-request", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planCode }),
      });
      const json = await resp.json();
      if (!resp.ok) setRequestError(json.error || "Could not send your request.");
      else setData((current) => ({ ...current, request: json.request }));
    } catch {
      setRequestError("Network error sending your request.");
    } finally {
      setSending("");
    }
  }

  if (loading) {
    return (
      <div className="min-h-full flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  const quotas = data?.plan?.quotas || {};
  const usage = data?.usage || {};
  const upgrades = data?.upgrades || [];
  const request = data?.request;
  const requestedName = upgrades.find((level) => level.code === request?.planCode)?.name;
  const included = data?.features?.included || [];
  const notIncluded = data?.features?.notIncluded || [];
  const offers = showOffers ? publicOffers : undefined;

  return (
    <div className="min-h-full bg-background py-8 px-4">
      {/* Each block keeps the usual width; the plan cards widen to fit Signature beside them. */}
      <div className="space-y-6 [&>*]:mx-auto [&>*]:max-w-4xl">
        <div>
          <h1 className="text-2xl font-semibold">Plan & usage</h1>
          <p className="text-sm text-muted-foreground">Your level, its limits and features, and how to get more.</p>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {data && (
          <>
            {!data.billing && request?.status === "pending" && requestedName && (
              <Alert data-testid="alert-request-pending">
                <AlertDescription>
                  You asked for {requestedName}. It is waiting for approval, and you stay on {data.plan.name} until then.
                </AlertDescription>
              </Alert>
            )}
            {!data.billing && request?.status === "declined" && (
              <Alert data-testid="alert-request-declined">
                <AlertDescription>
                  Your level request was not approved. <a href={`mailto:${ENQUIRY_EMAIL}`} className="underline">Get in touch</a> to talk it through.
                </AlertDescription>
              </Alert>
            )}

            {data.trial && (
              <Card data-testid="card-trial-allowance">
                <CardHeader>
                  <CardTitle>Free trial allowance</CardTitle>
                  <CardDescription>These limits lift once your first payment is taken.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <Row label="Trial emails used" used={data.trial.emailsUsed} limit={data.trial.emailLimit} />
                  <Row label="Storage (MB)" used={usage.storage_mb} limit={data.trial.storageLimitMb} />
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
                <CardTitle data-testid="text-plan-name">{data.plan.name} level</CardTitle>
                <Badge variant="secondary">Current</Badge>
              </CardHeader>
              <CardContent className="space-y-5">
                <Row label="Members" used={usage.members} limit={quotas.members} />
                {!data.trial && <Row label="Storage (MB)" used={usage.storage_mb} limit={quotas.storage_mb} />}
                <Row label="Emails this month" used={usage.emails_per_month} limit={quotas.emails_per_month} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Features</CardTitle>
                <CardDescription>
                  {data.fullAccess ? "You have every feature." : "Besides what every level includes."}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-2 text-sm">
                <ul className="space-y-1" data-testid="list-features-included">
                  {included.map((feature) => (
                    <li key={feature.key} className="flex items-start gap-2">
                      <Check className="w-4 h-4 mt-0.5 shrink-0 text-primary" />{feature.name}
                    </li>
                  ))}
                </ul>
                {notIncluded.length > 0 && (
                  <ul className="space-y-1 text-muted-foreground" data-testid="list-features-locked">
                    {notIncluded.map((feature) => (
                      <li key={feature.key} className="flex items-start gap-2">
                        <Lock className="w-4 h-4 mt-0.5 shrink-0" />
                        <span>{feature.name}{feature.level ? ` (in ${feature.level})` : ""}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <LaunchPackages />

            <WorkshopCard />

            {data.billing && (
              <BillingSection billing={data.billing} levels={data.levels} planName={data.plan.name} onChanged={loadData} offers={offers} />
            )}

            {!data.billing && (upgrades.length > 0 || offers?.bespoke) && (
              <section className={`space-y-3 ${offers?.bespoke ? "!max-w-7xl" : ""}`} id="upgrade">
                {upgrades.length > 0 && (
                  <div>
                    <h2 className="text-lg font-semibold">Upgrade</h2>
                    <p className="text-sm text-muted-foreground">
                      Ask for a level and we will review it. Asking does not charge you anything.
                    </p>
                  </div>
                )}
                {requestError && (
                  <Alert variant="destructive">
                    <AlertDescription>{requestError}</AlertDescription>
                  </Alert>
                )}
                <PlanCards
                  levels={upgrades}
                  allLevels={data.levels}
                  offers={offers}
                  renderAction={(level) => {
                    const asked = request?.status === "pending" && request.planCode === level.code;
                    return (
                      <Button
                        className="w-full"
                        variant={asked ? "outline" : "default"}
                        disabled={asked || !!sending}
                        onClick={() => requestLevel(level.code)}
                        data-testid={`button-request-${level.code}`}
                      >
                        {sending === level.code && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                        {asked ? "Requested" : `Request ${level.name}`}
                      </Button>
                    );
                  }}
                />
              </section>
            )}

            <p className="text-xs text-muted-foreground text-center">
              Need something else? <a href={`mailto:${ENQUIRY_EMAIL}`} className="text-primary hover:underline">Get in touch</a>.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
