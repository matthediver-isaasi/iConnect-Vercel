import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, Trash2 } from "lucide-react";
import { hubStatusLabel, printStationsAdminApi } from "@/lib/printStations";

const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

/** Create or edit a station, including its hub and badge template. */
export default function StationEditorDialog({ open, onOpenChange, station, initialIsDemo = false, eventType, eventId, hubs = [], templates, onSaved, onDeleted }) {
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm({
      name: station?.name || "",
      description: station?.description || "",
      enabled: station ? station.enabled : true,
      hubId: station?.printHubId || "",
      templateId: station?.badgeTemplateId || "",
      isDemo: station ? station.isDemo === true : initialIsDemo,
    });
  }, [open, station, initialIsDemo]);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  // A hub serves one station at a time; choosing a hub in use moves it here.
  const isDemo = station ? station.isDemo === true : form.isDemo === true;
  const hubOptions = hubs.filter((h) => h.credentialActive !== false || h.id === station?.printHubId);

  const save = async () => {
    setBusy("save");
    setError(null);
    try {
      const { station: saved } = await printStationsAdminApi.post("station-save", {
        id: station?.id, eventType, eventId, name: form.name.trim(), description: form.description.trim() || null,
        enabled: form.enabled, badgeTemplateId: form.templateId || null,
        ...(!station ? { isDemo } : {}),
      });
      let result = saved;
      if (!isDemo && (form.hubId || null) !== (station?.printHubId || null)) {
        result = (await printStationsAdminApi.post("station-assign-hub", { stationId: saved.id, hubId: form.hubId || null })).station;
      }
      onSaved?.(result);
      onOpenChange(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!station || !window.confirm(`Delete ${station.name}? Its print history is kept.`)) return;
    setBusy("delete");
    setError(null);
    try {
      await printStationsAdminApi.post("station-delete", { stationId: station.id });
      onDeleted?.(station);
      onOpenChange(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const templateMissing = form.templateId && templates && !templates.some((t) => t.id === form.templateId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="dialog-station-editor">
        <DialogHeader>
          <DialogTitle>{station ? `Edit ${station.name}` : isDemo ? "Add demo station" : "Add Print Station"}</DialogTitle>
          <DialogDescription>{isDemo ? "Preview a badge layout with fictional attendee details. Demo stations never send anything to a printer." : "A station is a desk or zone with one badge printer."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {!station && (
            <div className="flex items-start gap-3 rounded-md border p-3">
              <input
                id="station-is-demo"
                type="checkbox"
                className="mt-1 h-4 w-4 accent-primary"
                checked={!!form.isDemo}
                onChange={(e) => {
                  set("isDemo", e.target.checked);
                  if (e.target.checked) set("hubId", "");
                }}
                data-testid="checkbox-station-demo"
              />
              <div>
                <Label htmlFor="station-is-demo">Demo station — preview only</Label>
                <p className="text-xs text-muted-foreground">No hardware, queue, or printing. This station mode cannot be changed after creation.</p>
              </div>
            </div>
          )}
          {station?.isDemo && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
              Demo station · preview only. Station mode is fixed; nothing is sent to a printer.
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="station-name">Name</Label>
            <Input id="station-name" value={form.name || ""} maxLength={120} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Registration Desk A" data-testid="input-station-name" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="station-description">Description (optional)</Label>
            <Textarea id="station-description" rows={2} maxLength={1000} value={form.description || ""} onChange={(e) => set("description", e.target.value)} data-testid="input-station-description" />
          </div>
          {!isDemo && <div className="space-y-1.5">
            <Label htmlFor="station-hub">Print Hub</Label>
            <select id="station-hub" className={selectClass} value={form.hubId || ""} onChange={(e) => set("hubId", e.target.value)} data-testid="select-station-hub">
              <option value="">No hub assigned</option>
              {hubOptions.map((h) => (
                <option key={h.id} value={h.id}>{h.name || h.hubCode} · {h.credentialActive === false ? "access revoked" : hubStatusLabel(h.status)}{h.station && h.station.id !== station?.id ? ` · moves from ${h.station.name}` : ""}</option>
              ))}
            </select>
            {hubs.length === 0 && <p className="text-xs text-muted-foreground">Pair a Print Hub first, then assign it here.</p>}
          </div>}
          <div className="space-y-1.5">
            <Label htmlFor="station-template">Badge template</Label>
            <select id="station-template" className={selectClass} value={form.templateId || ""} onChange={(e) => set("templateId", e.target.value)} data-testid="select-station-template">
              <option value="">Event default</option>
              {templateMissing && <option value={form.templateId}>{station?.templateName || "Current template"}</option>}
              {(templates || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="station-enabled">Enabled</Label>
            <Switch id="station-enabled" checked={!!form.enabled} onCheckedChange={(v) => set("enabled", v)} data-testid="switch-station-enabled" />
          </div>
          {error && <p className="text-sm text-destructive" data-testid="text-station-error">{error}</p>}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          {station ? (
            <Button variant="outline" className="text-destructive" onClick={remove} disabled={!!busy} data-testid="button-delete-station">
              {busy === "delete" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete
            </Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={save} disabled={!!busy || !(form.name || "").trim()} data-testid="button-save-station">
              {busy === "save" && <Loader2 className="h-4 w-4 animate-spin" />} Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
