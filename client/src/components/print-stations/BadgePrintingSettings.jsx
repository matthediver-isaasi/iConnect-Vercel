import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/use-toast";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { badgeTemplatesApi } from "@/lib/badgeTemplatesApi";
import { printStationsAdminApi } from "@/lib/printStations";
import { createPageUrl } from "@/utils";
import { Loader2, Printer, Save } from "lucide-react";

const CAPABILITY = "events.print-stations";

/**
 * Badge Printing section of an event's check-in settings. Saved on its own
 * (the event must already exist) because it lives in print_event_settings.
 */
export default function BadgePrintingSettings({ eventType, eventId }) {
  const { toast } = useToast();
  const { isFeatureExcluded, isAccessReady } = useMemberAccess();
  const allowed = isAccessReady && !isFeatureExcluded(CAPABILITY);
  const [status, setStatus] = useState("loading"); // loading | ready | unavailable | denied | error
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState(null);
  const [templates, setTemplates] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!eventId || !allowed) return undefined;
    let cancelled = false;
    setStatus("loading");
    printStationsAdminApi.settings(eventType, eventId)
      .then((settings) => {
        if (cancelled) return;
        setSaved(settings);
        setForm(settings);
        setStatus("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus(err.code === "NOT_INSTALLED" ? "unavailable" : err.status === 403 ? "denied" : "error");
      });
    badgeTemplatesApi.list()
      .then((res) => { if (!cancelled) setTemplates((res.templates || []).filter((t) => t.current_version)); })
      .catch(() => { if (!cancelled) setTemplates([]); });
    return () => { cancelled = true; };
  }, [eventType, eventId, allowed]);

  if (!allowed || status === "denied") return null;

  const header = (
    <div className="flex items-center gap-2">
      <Printer className="h-4 w-4 text-slate-500" />
      <div>
        <div className="text-sm font-medium">Badge printing</div>
        <p className="text-xs text-slate-500">Print name badges at Print Stations when attendees check in</p>
      </div>
    </div>
  );

  if (!eventId) {
    return (
      <div className="space-y-2 pt-2 border-t" data-testid="section-badge-printing">
        {header}
        <p className="text-xs text-slate-500">Save the event first, then set up badge printing here.</p>
      </div>
    );
  }
  if (status === "loading") {
    return (
      <div className="space-y-2 pt-2 border-t" data-testid="section-badge-printing">
        {header}
        <div className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3 w-3 animate-spin" /> Loading…</div>
      </div>
    );
  }
  if (status !== "ready") {
    return (
      <div className="space-y-2 pt-2 border-t" data-testid="section-badge-printing">
        {header}
        <p className="text-xs text-slate-500" data-testid="text-badge-printing-unavailable">
          {status === "unavailable" ? "Badge printing has not been switched on for this site yet." : "Badge printing settings could not be loaded."}
        </p>
      </div>
    );
  }

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const copiesValid = Number.isInteger(Number(form.defaultCopies)) && Number(form.defaultCopies) >= 1 && Number(form.defaultCopies) <= 10;
  const selectedTemplateMissing = form.defaultTemplateId && templates && !templates.some((t) => t.id === form.defaultTemplateId);

  const save = async () => {
    setSaving(true);
    try {
      const { settings } = await printStationsAdminApi.post("settings-save", {
        eventType, eventId, enabled: form.enabled, trigger: form.trigger, defaultTemplateId: form.defaultTemplateId || null,
        requireStation: form.requireStation, allowReprints: form.allowReprints, defaultCopies: Number(form.defaultCopies),
      });
      setSaved(settings);
      setForm(settings);
      toast({ title: "Badge printing settings saved" });
    } catch (err) {
      toast({ title: "Could not save badge printing settings", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const row = (id, label, help, control) => (
    <div className="flex items-center justify-between gap-3">
      <div>
        <Label htmlFor={id} className="text-sm">{label}</Label>
        {help && <p className="text-xs text-slate-500">{help}</p>}
      </div>
      {control}
    </div>
  );

  return (
    <div className="space-y-3 pt-2 border-t" data-testid="section-badge-printing">
      <div className="flex items-center justify-between gap-2">
        {header}
        <Switch id="badge-printing-enabled" checked={form.enabled} onCheckedChange={(v) => set("enabled", v)} data-testid="switch-badge-printing-enabled" />
      </div>
      {form.enabled && (
        <div className="space-y-3 rounded-md border p-3">
          {row("badge-print-trigger", "Print trigger", "Automatic prints on check-in; Manual shows a Print Badge button",
            <select
              id="badge-print-trigger"
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              value={form.trigger}
              onChange={(e) => set("trigger", e.target.value)}
              data-testid="select-badge-print-trigger"
            >
              <option value="automatic">Automatic</option>
              <option value="manual">Manual</option>
            </select>)}
          {row("badge-default-template", "Default badge template", "Used by stations without their own template",
            <select
              id="badge-default-template"
              className="h-9 max-w-[14rem] rounded-md border border-input bg-background px-2 text-sm"
              value={form.defaultTemplateId || ""}
              onChange={(e) => set("defaultTemplateId", e.target.value || null)}
              data-testid="select-badge-default-template"
            >
              <option value="">None</option>
              {selectedTemplateMissing && <option value={form.defaultTemplateId}>Current template</option>}
              {(templates || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>)}
          {row("badge-require-station", "Require a Print Station", "Staff must choose a station before checking anyone in",
            <Switch id="badge-require-station" checked={form.requireStation} onCheckedChange={(v) => set("requireStation", v)} data-testid="switch-badge-require-station" />)}
          {row("badge-allow-reprints", "Allow reprints", "Door staff can reprint a badge",
            <Switch id="badge-allow-reprints" checked={form.allowReprints} onCheckedChange={(v) => set("allowReprints", v)} data-testid="switch-badge-allow-reprints" />)}
          {row("badge-default-copies", "Copies per badge", null,
            <Input
              id="badge-default-copies"
              type="number"
              min={1}
              max={10}
              className="h-9 w-20"
              value={form.defaultCopies}
              onChange={(e) => set("defaultCopies", e.target.value)}
              data-testid="input-badge-default-copies"
            />)}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to={`${createPageUrl("PrintStations")}?eventType=${eventType}&eventId=${eventId}`}
          className="text-xs text-primary underline-offset-2 hover:underline"
          data-testid="link-manage-print-stations"
        >
          Manage Print Stations
        </Link>
        {dirty && (
          <Button type="button" size="sm" onClick={save} disabled={saving || !copiesValid} data-testid="button-save-badge-printing">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save badge printing
          </Button>
        )}
      </div>
      {dirty && <p className="text-xs text-amber-700" data-testid="text-badge-printing-unsaved">Badge printing changes are saved separately from the event.</p>}
    </div>
  );
}
