import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CheckCircle2, Palette } from "lucide-react";
import StepLayout, { PanelNote } from "./StepLayout";

/** Setup step 4: the organisation's own colour, logo and tagline. */
export default function BrandingStep({ branding, name, onChange }) {
  const preview = (
    <>
      <p className="mb-2 text-sm font-semibold">Preview</p>
      <div className="overflow-hidden rounded-lg border" data-testid="preview-branding">
        <div className="h-3" style={{ backgroundColor: branding.primary_color }} />
        <div className="space-y-2 p-3">
          {branding.logo_url && <img src={branding.logo_url} alt="" className="max-h-10 max-w-full object-contain" />}
          <p className="font-bold">{name || "Your organisation"}</p>
          <p className="text-xs text-muted-foreground">{branding.tagline || "Your tagline appears here"}</p>
          <span className="inline-block rounded-md px-3 py-1 text-xs font-semibold text-white" style={{ backgroundColor: branding.primary_color }}>
            Join us
          </span>
        </div>
      </div>
      <PanelNote icon={CheckCircle2}>You can refine your branding at any time.</PanelNote>
    </>
  );

  return (
    <StepLayout
      title="Make it look like yours."
      intro={"Add your colour and, if you have them, a logo and tagline. These are what your members will see."}
      aside={{ icon: Palette, title: "Your brand", text: "A first look at your colour, logo and tagline together.", body: preview }}
    >
      <div className="space-y-5 rounded-xl border bg-card p-5">
        <div className="space-y-2">
          <Label htmlFor="primary-color">Primary colour</Label>
          <Input
            id="primary-color"
            type="color"
            value={branding.primary_color}
            onChange={(e) => onChange({ primary_color: e.target.value })}
            className="h-10 w-24"
            data-testid="input-branding-primary-color"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="logo-url">Logo web address (optional)</Label>
          <Input
            id="logo-url"
            placeholder="https://…/logo.png"
            value={branding.logo_url}
            onChange={(e) => onChange({ logo_url: e.target.value })}
            data-testid="input-branding-logo-url"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="tagline">Tagline (optional)</Label>
          <Textarea
            id="tagline"
            placeholder="One short sentence about your group"
            value={branding.tagline}
            onChange={(e) => onChange({ tagline: e.target.value })}
            rows={2}
            data-testid="input-branding-tagline"
          />
        </div>
      </div>
    </StepLayout>
  );
}
