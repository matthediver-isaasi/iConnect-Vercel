import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Award, Briefcase, Check, CheckCircle2, FlaskConical, GraduationCap, Heart, Landmark, MessageCircle, MoreHorizontal, Sparkles, Users,
} from "lucide-react";
import { ONBOARDING_PERSONAS, normalizePersona } from "@shared/onboardingOptions.js";
import StepLayout, { ChoiceCard, PanelNote } from "./StepLayout";

const ICONS = {
  professional_body: Landmark, trade_association: Briefcase, learned_society: FlaskConical, charity: Heart,
  education: GraduationCap, accreditation_body: Award, alumni: Users, club_community: MessageCircle, other: MoreHorizontal,
};

/** Setup step 1: what kind of organisation this is. Only chooses the sample content. */
export default function OrganisationStep({ value, onChange }) {
  const code = normalizePersona(value);
  const chosen = ONBOARDING_PERSONAS.find((p) => p.code === code);
  const Chosen = chosen && ICONS[chosen.code];
  const summary = (
    <>
      <p className="mb-2 text-sm font-semibold">Your organisation type</p>
      {chosen ? (
        <div className="flex items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3" data-testid="text-chosen-persona">
          <Chosen className="h-5 w-5 shrink-0 text-primary" />
          <span className="flex-1 text-sm font-semibold text-primary">{chosen.label}</span>
          <Check className="h-4 w-4 text-primary" />
        </div>
      ) : (
        <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">Nothing chosen yet</p>
      )}
      <p className="mt-3 text-sm text-muted-foreground">
        Next, choose what you&rsquo;d like to achieve first and we&rsquo;ll personalise your Getting started checklist.
      </p>
      <PanelNote icon={CheckCircle2}>This won&rsquo;t limit the features available in your plan.</PanelNote>
    </>
  );

  return (
    <StepLayout
      title="Welcome to iConnect."
      intro={"Let\u2019s build a workspace that feels like yours. Tell us a little about your organisation to get started."}
      aside={{ icon: Sparkles, title: "Your workspace, your way.", text: "Get a head start with sample content suited to your organisation.", body: summary }}
    >
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-bold" id="persona-question">Which best describes your organisation?</h2>
        <span className="shrink-0 text-sm text-muted-foreground">Choose one</span>
      </div>
      <RadioGroup value={code} onValueChange={onChange} aria-labelledby="persona-question" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {ONBOARDING_PERSONAS.map((p) => (
          <ChoiceCard
            key={p.code}
            id={`persona-${p.code}`}
            checked={code === p.code}
            icon={ICONS[p.code]}
            label={p.label}
            text={p.text}
            radio={<RadioGroupItem id={`persona-${p.code}`} value={p.code} data-testid={`radio-persona-${p.code}`} />}
          />
        ))}
      </RadioGroup>
      <p className="mt-3 text-sm text-muted-foreground">Not sure? Just choose the closest match.</p>
    </StepLayout>
  );
}
