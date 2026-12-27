import { useState } from "react";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Briefcase, CalendarDays, CheckCircle2, ChevronDown, GraduationCap, LayoutTemplate, MessageCircle, Plus, Target, Users, X,
} from "lucide-react";
import { MAX_PRIORITIES, ONBOARDING_PRIORITIES, isOffered, offeredPriorities } from "@shared/onboardingOptions.js";
import { featureName } from "@shared/packageAccess.js";
import StepLayout, { PanelNote } from "./StepLayout";

// Card order and wording for each group in shared/onboardingOptions.js.
const GROUPS = {
  Membership: { icon: Users, text: "Grow and manage your membership" },
  "Events and conferences": { icon: CalendarDays, text: "Bring your members together" },
  Community: { icon: MessageCircle, text: "Build an engaged community" },
  "Website and content": { icon: LayoutTemplate, text: "Create your online presence" },
  "Learning and recognition": { icon: GraduationCap, text: "Support professional development" },
  Operations: { icon: Briefcase, text: "Simplify the way you work" },
};

/** Setup step 2: choose up to three things to do first. */
export default function PriorityStep({ access, value, onChange }) {
  const [showMore, setShowMore] = useState(false);
  const offered = ONBOARDING_PRIORITIES.filter((p) => isOffered(access, p.feature));
  const selected = offeredPriorities(value, access);
  const codes = selected.map((p) => p.code);
  const left = MAX_PRIORITIES - selected.length;
  const groups = Object.keys(GROUPS).filter((group) => offered.some((p) => p.group === group));
  const alsoIncluded = (access?.features || [])
    .filter((key) => key !== "foundation" && !offered.some((p) => p.feature === key))
    .map(featureName);
  const level = access?.planName ? `${access.planName} ${access.trialEndsAt ? "trial" : "level"}` : "plan";

  const toggle = (code) => {
    if (codes.includes(code)) onChange(codes.filter((c) => c !== code));
    else if (left > 0) onChange([...codes, code]);
  };

  const summary = (
    <>
            <div className="mb-2 flex justify-between text-sm font-semibold">
              <span>Selected priorities</span>
              <span className="text-primary" data-testid="text-priority-count">{selected.length} / {MAX_PRIORITIES}</span>
            </div>
            <ul className="space-y-2">
              {selected.map((p) => {
                const Icon = GROUPS[p.group].icon;
                return (
                  <li key={p.code} className="flex items-center gap-3 rounded-lg border p-2">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10">
                      <Icon className="h-4 w-4 text-primary" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold leading-snug">{p.label}</p>
                      <p className="text-xs text-muted-foreground">{p.group}</p>
                    </div>
                    <button
                      type="button"
                      className="rounded-md p-2 text-muted-foreground hover-elevate"
                      onClick={() => toggle(p.code)}
                      aria-label={`Remove ${p.label}`}
                      data-testid={`button-remove-priority-${p.code}`}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
            {left > 0 && (
              <p className="mt-2 flex items-center gap-2 rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                <Plus className="h-4 w-4 shrink-0" />
                {selected.length === 0 ? "Choose up to three (optional)" : left === 1 ? "Choose one more (optional)" : "Choose two more (optional)"}
              </p>
            )}
      <PanelNote icon={CheckCircle2}>
        Everything in your {level} stays available. You&rsquo;re simply choosing where to begin.
      </PanelNote>
    </>
  );

  return (
    <StepLayout
      title="What would you like to achieve first?"
      intro={`Let\u2019s make iConnect work for you. Choose up to ${MAX_PRIORITIES} things you\u2019d like to get started with, and we\u2019ll tailor your Getting started checklist around your priorities.`}
      aside={{ icon: Target, title: "Your starting plan", text: "We\u2019ll put these priorities at the top of your personalised checklist.", body: summary }}
    >
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {groups.map((group) => {
              const { icon: Icon, text } = GROUPS[group];
              return (
                <section key={group} className="rounded-xl border bg-card p-4" aria-label={group}>
                  <div className="flex items-center gap-3 mb-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <Icon className="h-5 w-5 text-muted-foreground" />
                    </div>
                    <div>
                      <h2 className="font-semibold leading-tight">{group}</h2>
                      <p className="text-xs text-muted-foreground">{text}</p>
                    </div>
                  </div>
                  <div className="space-y-1">
                    {offered.filter((p) => p.group === group).map((p) => {
                      const checked = codes.includes(p.code);
                      const full = !checked && left === 0;
                      return (
                        <Label
                          key={p.code}
                          htmlFor={`priority-${p.code}`}
                          className={`flex min-h-10 w-full items-center gap-3 rounded-lg border px-3 py-2 text-sm leading-snug ${
                            checked ? "border-primary/40 bg-primary/10 font-semibold text-primary"
                              : full ? "border-transparent font-normal opacity-50"
                                : "border-transparent font-normal cursor-pointer hover-elevate"
                          }`}
                        >
                          <Checkbox
                            id={`priority-${p.code}`}
                            checked={checked}
                            disabled={full}
                            onCheckedChange={() => toggle(p.code)}
                            data-testid={`checkbox-priority-${p.code}`}
                          />
                          <span>{p.label}</span>
                        </Label>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>

          {(alsoIncluded.length > 0 || access?.nextLevel) && (
            <div className="mt-4">
              <button
                type="button"
                className="inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4"
                aria-expanded={showMore}
                onClick={() => setShowMore((open) => !open)}
                data-testid="button-explore-included"
              >
                Explore everything else included in your {level}
                <ChevronDown className={`h-4 w-4 ${showMore ? "rotate-180" : ""}`} />
              </button>
              {showMore && (
                <div className="mt-3 space-y-2 text-sm text-muted-foreground">
                  {alsoIncluded.length > 0 && (
                    <p data-testid="text-also-included">Also included: {alsoIncluded.join(", ")}.</p>
                  )}
                  {access?.nextLevel && (
                    <p data-testid="text-next-level">
                      {access.nextLevel.name} adds {access.nextLevel.adds.join(", ")}. See Plan &amp; usage.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
    </StepLayout>
  );
}
