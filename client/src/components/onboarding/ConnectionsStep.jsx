import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Calculator, Check, CheckCircle2, CreditCard, Plug, Video } from "lucide-react";
import StepLayout, { PanelNote } from "./StepLayout";

const ICONS = { stripe: CreditCard, xero: Calculator, quickbooks: Calculator, zoom: Video };
const OPTIONS = [
  { value: "connect_now", label: "Set up soon" },
  { value: "maybe_later", label: "Maybe later" },
  { value: "not_needed", label: "Not needed" },
];

/** Setup step 3: which tools they expect to connect. Nothing is connected here. */
export default function ConnectionsStep({ integrations, intent, onChange }) {
  const planned = integrations.filter((item) => intent[item.code] === "connect_now");
  const summary = (
    <>
      <p className="mb-2 text-sm font-semibold">To set up soon</p>
      {planned.length ? (
        <ul className="space-y-2">
          {planned.map((item) => (
            <li key={item.code} className="flex items-center gap-2 rounded-lg border p-2 text-sm font-semibold">
              <Check className="h-4 w-4 text-primary" />
              {item.label}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">Nothing chosen (optional)</p>
      )}
      <PanelNote icon={CheckCircle2}>Nothing is connected yet. You can connect or change these at any time.</PanelNote>
    </>
  );

  return (
    <StepLayout
      title="Connect the tools you already use."
      intro={"Tell us which services you expect to use with iConnect. We\u2019ll keep them in your Getting started checklist."}
      aside={{ icon: Plug, title: "Your connections", text: "Payments, accounting and online events, when you\u2019re ready.", body: summary }}
    >
      <div className="grid gap-3 md:grid-cols-2">
        {integrations.map((item) => {
          const Icon = ICONS[item.code] || Plug;
          const current = intent[item.code] || "maybe_later";
          return (
            <section key={item.code} className="rounded-xl border bg-card p-4" aria-label={item.label}>
              <div className="mb-3 flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <Icon className="h-5 w-5" />
                </span>
                <h2 className="font-semibold leading-snug">{item.label}</h2>
              </div>
              <RadioGroup value={current} onValueChange={(value) => onChange(item.code, value)} className="gap-1">
                {OPTIONS.map((option) => (
                  <label
                    key={option.value}
                    htmlFor={`intent-${item.code}-${option.value}`}
                    className={`flex min-h-10 cursor-pointer items-center gap-3 rounded-lg border px-3 text-sm ${
                      current === option.value ? "border-primary/40 bg-primary/10 font-semibold text-primary" : "border-transparent hover-elevate"
                    }`}
                  >
                    <RadioGroupItem
                      id={`intent-${item.code}-${option.value}`}
                      value={option.value}
                      data-testid={`radio-intent-${item.code}-${option.value}`}
                    />
                    {option.label}
                  </label>
                ))}
              </RadioGroup>
            </section>
          );
        })}
      </div>
    </StepLayout>
  );
}
