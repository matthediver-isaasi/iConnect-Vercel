import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { IntervalToggle } from "@/components/packages/LevelCards";
import PlanCards from "@/components/admin/PlanCards";

const date = (value) => new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

function status(billing, planName, levelName) {
  const sub = billing.subscription;
  if (billing.state === "paused") return "Your subscription is not active, so your workspace is paused. Your information is kept. Choose a level to carry on.";
  if (billing.state === "grace") return "A payment did not go through. Update your card soon to avoid your workspace being paused.";
  if (billing.state === "trial") return `Your ${planName} trial has ${billing.daysLeft} day${billing.daysLeft === 1 ? "" : "s"} left. It ends on ${date(billing.trialEndsAt)}.`;
  if (!sub) return null;
  if (sub.status === "trialing") {
    return `You are subscribed to ${levelName}. Your first payment is taken on ${date(sub.currentPeriodEnd)}, and you keep ${planName} until then.`;
  }
  const how = sub.interval === "year" ? "annually" : "monthly";
  return sub.cancelAtPeriodEnd
    ? `Cancelled. You keep ${levelName} until ${date(sub.currentPeriodEnd)}, then your workspace is paused.`
    : `${levelName}, paid ${how}. Renews on ${date(sub.currentPeriodEnd)}.`;
}

/** Subscribing, changing and cancelling, once billing is on. */
export default function BillingSection({ billing, levels, planName, onChanged, offers }) {
  const sub = billing.subscription;
  const [interval, setInterval] = useState(sub?.interval || "month");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const levelName = levels.find((level) => level.code === sub?.planCode)?.name;
  const text = status(billing, planName, levelName);

  async function send(path, body, key) {
    setError("");
    setNotice("");
    setBusy(key);
    try {
      const resp = await fetch(`/api/admin/${path}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await resp.json();
      if (!resp.ok) { setError(json.error || "Something went wrong."); return; }
      if (json.url) { window.location.href = json.url; return; }
      if (json.changed === "at_period_end") setNotice("Done. The change starts when the period you have paid for ends.");
      setConfirmingCancel(false);
      await onChanged();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy("");
    }
  }
  const manage = (action) => send("billing-manage", { action }, action);

  return (
    <section className={`space-y-3 ${offers?.bespoke ? "!max-w-7xl" : ""}`} id="upgrade">
      <h2 className="text-lg font-semibold">Subscription</h2>
      {text && (
        <Alert variant={["paused", "grace"].includes(billing.state) ? "destructive" : "default"} data-testid="alert-billing-status">
          <AlertDescription>{text}</AlertDescription>
        </Alert>
      )}
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

      <div className="flex flex-wrap gap-2">
        {billing.hasCustomer && (
          <Button variant="outline" disabled={!!busy} onClick={() => manage("portal")} data-testid="button-billing-portal">
            Card and invoices
          </Button>
        )}
        {sub?.pendingChange && !sub.cancelAtPeriodEnd && (
          <Button variant="outline" disabled={!!busy} onClick={() => manage("keep")} data-testid="button-keep-level">
            Cancel the scheduled change
          </Button>
        )}
        {sub?.cancelAtPeriodEnd && (
          <Button disabled={!!busy} onClick={() => manage("resume")} data-testid="button-resume">Keep my subscription</Button>
        )}
        {sub && !sub.cancelAtPeriodEnd && !confirmingCancel && (
          <Button variant="ghost" disabled={!!busy} onClick={() => setConfirmingCancel(true)} data-testid="button-cancel">
            Cancel subscription
          </Button>
        )}
        {confirmingCancel && (
          <>
            <Button variant="destructive" disabled={!!busy} onClick={() => manage("cancel")} data-testid="button-confirm-cancel">
              Yes, cancel at the end of the period
            </Button>
            <Button variant="outline" onClick={() => setConfirmingCancel(false)}>No, keep it</Button>
          </>
        )}
      </div>

      <IntervalToggle interval={interval} onChange={setInterval} discount={billing.annualDiscount} />
      <PlanCards
        levels={levels}
        billing={billing}
        interval={interval}
        onIntervalChange={setInterval}
        offers={offers}
        renderAction={(level) => {
          const current = sub?.planCode === level.code && sub.interval === interval;
          return (
            <Button className="w-full" variant={current ? "outline" : "default"} disabled={current || !!busy}
              onClick={() => send("plan-checkout", { plan_code: level.code, interval }, level.code)}
              data-testid={`button-subscribe-${level.code}`}>
              {busy === level.code && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {current ? "Your subscription" : sub ? `Switch to ${level.name}` : `Subscribe to ${level.name}`}
            </Button>
          );
        }}
      />
      <p className="text-xs text-muted-foreground">
        Upgrades start now and you pay the difference. Lower levels and cancellations take effect when the period you have paid for ends.
      </p>
    </section>
  );
}
