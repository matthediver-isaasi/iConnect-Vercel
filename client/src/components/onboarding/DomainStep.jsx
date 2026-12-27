import { platformDomain } from "@shared/platformHost.js";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { CheckCircle2, Clock, Globe, Link2 } from "lucide-react";
import StepLayout, { ChoiceCard, PanelNote } from "./StepLayout";

const OPTIONS = [
  { value: "will_use", icon: Globe, label: "Use our own domain", text: "An address such as members.your-organisation.org" },
  { value: "maybe_later", icon: Clock, label: "Maybe later", text: "Start now and decide when you\u2019re ready" },
  { value: "not_needed", icon: Link2, label: "Keep the iConnect address", text: "Nothing extra to set up" },
];

/** Setup step 5: the web address. The domain itself is connected later. */
export default function DomainStep({ value, slug, onChange }) {
  const summary = (
    <>
      <p className="mb-1 text-sm font-semibold">Your address today</p>
      <p className="break-all rounded-lg border p-3 text-sm font-semibold" data-testid="text-current-address">{slug}.{platformDomain(window.location.hostname)}</p>
      {value.intent === "will_use" && value.domain && (
        <>
          <p className="mb-1 mt-3 text-sm font-semibold">Planned domain</p>
          <p className="break-all rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm font-semibold text-primary">{value.domain}</p>
        </>
      )}
      <PanelNote icon={CheckCircle2}>You can add or change your own domain later.</PanelNote>
    </>
  );

  return (
    <StepLayout
      title="Choose your web address."
      intro={"One last choice. Would you like your members to visit your own domain?"}
      aside={{ icon: Globe, title: "Where members find you", text: "Your workspace already has a working address.", body: summary }}
    >
      <RadioGroup value={value.intent} onValueChange={(intent) => onChange({ intent })} className="grid gap-3 md:grid-cols-3">
        {OPTIONS.map((option) => (
          <ChoiceCard
            key={option.value}
            id={`domain-${option.value}`}
            checked={value.intent === option.value}
            icon={option.icon}
            label={option.label}
            text={option.text}
            radio={<RadioGroupItem id={`domain-${option.value}`} value={option.value} data-testid={`radio-domain-${option.value}`} />}
          />
        ))}
      </RadioGroup>
      {value.intent === "will_use" && (
        <div className="mt-4 space-y-2 rounded-xl border bg-card p-5">
          <Label htmlFor="domain-name">Domain you plan to use</Label>
          <Input
            id="domain-name"
            placeholder="members.example.com"
            value={value.domain}
            onChange={(e) => onChange({ domain: e.target.value })}
            data-testid="input-custom-domain"
          />
          <p className="text-xs text-muted-foreground">We&rsquo;ll show you the DNS records to set up after you finish.</p>
        </div>
      )}
    </StepLayout>
  );
}
