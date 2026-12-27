import { useRef, useState } from "react";
import { adminFetch } from "@/lib/adminFetch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CheckCircle2, Loader2, Palette, Upload } from "lucide-react";
import StepLayout, { PanelNote } from "./StepLayout";

const LOGO_TYPES = ["image/png", "image/jpeg", "image/svg+xml", "image/webp"];
const LOGO_MAX_MB = 2;

/** Upload a logo, or paste the address of one already online. */
function LogoField({ value, onChange }) {
  const input = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const upload = async (file) => {
    setError("");
    if (!LOGO_TYPES.includes(file.type)) { setError("Choose a PNG, SVG, JPG or WebP image."); return; }
    if (file.size > LOGO_MAX_MB * 1024 * 1024) { setError(`Choose an image of ${LOGO_MAX_MB} MB or less.`); return; }
    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await adminFetch("/api/integrations/upload-file", { method: "POST", credentials: "include", body });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.file_url) { setError(json.error || "The logo could not be uploaded. Try again."); return; }
      onChange(json.file_url);
    } catch {
      setError("The logo could not be uploaded. Try again.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-2">
      <Label htmlFor="logo-url">Logo (optional)</Label>
      <p className="text-xs text-muted-foreground" id="logo-guidance">
        A wide logo on a transparent background works best, about 600 &times; 200 pixels. PNG, SVG, JPG or WebP, up to {LOGO_MAX_MB} MB.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input ref={input} type="file" accept={LOGO_TYPES.join(",")} className="hidden" data-testid="input-branding-logo-file"
          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) upload(file); }} />
        <Button type="button" variant="outline" disabled={uploading} onClick={() => input.current.click()}
          aria-describedby="logo-guidance" data-testid="button-upload-logo">
          {uploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
          {uploading ? "Uploading\u2026" : value ? "Replace logo" : "Upload logo"}
        </Button>
        {value && (
          <Button type="button" variant="ghost" onClick={() => onChange("")} data-testid="button-remove-logo">Remove</Button>
        )}
      </div>
      {error && <p className="text-xs text-destructive" role="alert" data-testid="text-logo-error">{error}</p>}
      <Input
        id="logo-url"
        placeholder="Or paste a web address: https://…/logo.png"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        data-testid="input-branding-logo-url"
      />
    </div>
  );
}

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
        <LogoField value={branding.logo_url} onChange={(logo_url) => onChange({ logo_url })} />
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
