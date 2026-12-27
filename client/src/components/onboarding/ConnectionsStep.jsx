import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Calculator, Check, CheckCircle2, CreditCard, Landmark, Plug, Video } from "lucide-react";
import StepLayout, { PanelNote } from "./StepLayout";

const ICONS = { gocardless: Landmark, stripe: CreditCard, accounting: Calculator, zoom: Video };
const TEXT = {
  gocardless: "Collect membership fees automatically from your members\u2019 bank accounts.",
  stripe: "Take card payments online.",
  accounting: "Choose one. Only one accounting package can be connected at a time.",
  zoom: "Run your online events.",
};
// Only one of these can be live for an organisation, so they share a card.
const ACCOUNTING = [["xero", "Xero"], ["quickbooks", "QuickBooks"]];
const OPTIONS = [
  { value: "connect_now", label: "Set up soon" },
  { value: "maybe_later", label: "Maybe later" },
  { value: "not_needed", label: "Not needed" },
];

/** The accounting package they picked, if any. */
function chosenPackage(intent) {
  const named = ACCOUNTING.map(([code]) => code).filter((code) => intent[code]);
  return named.length === 1 ? named[0] : named.find((code) => intent[code] === "connect_now") || "";
}

const choiceClass = (checked) => `flex min-h-10 cursor-pointer items-center gap-3 rounded-lg border px-3 text-sm ${
  checked ? "border-primary/40 bg-primary/10 font-semibold text-primary" : "border-transparent hover-elevate"
}`;

function ConnectionCard({ code, title, value, onChange, needsPackage, children }) {
  const Icon = ICONS[code] || Plug;
  return (
    <section className="rounded-xl border bg-card p-4" aria-label={title}>
      <div className="mb-3 flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Icon className="h-5 w-5" />
        </span>
        <div>
          <h2 className="font-semibold leading-snug">{title}</h2>
          <p className="text-xs text-muted-foreground">{TEXT[code]}</p>
        </div>
      </div>
      {children}
      <RadioGroup value={value} onValueChange={onChange} className="gap-1" aria-label={`${title}: when`}>
        {OPTIONS.map((option) => {
          const blocked = needsPackage && option.value === "connect_now";
          return (
            <label key={option.value} htmlFor={`intent-${code}-${option.value}`}
              className={`${choiceClass(value === option.value)} ${blocked ? "cursor-default opacity-50" : ""}`}>
              <RadioGroupItem id={`intent-${code}-${option.value}`} value={option.value} disabled={blocked}
                data-testid={`radio-intent-${code}-${option.value}`} />
              {option.label}
            </label>
          );
        })}
      </RadioGroup>
    </section>
  );
}

/** Setup step 3: which tools they expect to connect. Nothing is connected here. */
export default function ConnectionsStep({ integrations, intent, onChange }) {
  const offersAccounting = integrations.some((item) => ACCOUNTING.some(([code]) => code === item.code));
  const accounting = chosenPackage(intent);
  const accountingIntent = accounting ? intent[accounting] || "maybe_later" : intent.xero || "maybe_later";

  // Without a package the answer applies to both; with one, the other is dropped.
  const setAccounting = (code, value) => {
    const next = { ...intent };
    ACCOUNTING.forEach(([key]) => { if (!code || key === code) next[key] = value; else delete next[key]; });
    onChange(next);
  };

  const cards = integrations.filter((item) => !ACCOUNTING.some(([code]) => code === item.code));
  // Accounting sits before online events.
  const beforeZoom = cards.findIndex((item) => item.code === "zoom");
  if (offersAccounting) cards.splice(beforeZoom < 0 ? cards.length : beforeZoom, 0, { code: "accounting" });
  const planned = integrations.filter((item) => intent[item.code] === "connect_now");

  const summary = (
    <>
      <p className="mb-2 text-sm font-semibold">To set up soon</p>
      {planned.length ? (
        <ul className="space-y-2">
          {planned.map((item) => (
            <li key={item.code} className="flex items-center gap-2 rounded-lg border p-2 text-sm font-semibold">
              <Check className="h-4 w-4 shrink-0 text-primary" />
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
        {cards.map((item) => (item.code === "accounting" ? (
          <ConnectionCard key="accounting" code="accounting" title="Accounting" value={accountingIntent}
            needsPackage={!accounting} onChange={(value) => setAccounting(accounting, value)}>
            <RadioGroup value={accounting} aria-label="Accounting package" className="mb-3 grid grid-cols-2 gap-2"
              onValueChange={(code) => setAccounting(code, accountingIntent === "not_needed" ? "maybe_later" : accountingIntent)}>
              {ACCOUNTING.map(([code, name]) => (
                <label key={code} htmlFor={`package-${code}`}
                  className={`${choiceClass(accounting === code)} ${accounting === code ? "" : "!border-border"}`}>
                  <RadioGroupItem id={`package-${code}`} value={code} data-testid={`radio-package-${code}`} />
                  {name}
                </label>
              ))}
            </RadioGroup>
          </ConnectionCard>
        ) : (
          <ConnectionCard key={item.code} code={item.code} title={item.label} value={intent[item.code] || "maybe_later"}
            onChange={(value) => onChange({ ...intent, [item.code]: value })} />
        )))}
      </div>
    </StepLayout>
  );
}
