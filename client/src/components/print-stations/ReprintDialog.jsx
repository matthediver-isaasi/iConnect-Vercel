import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Loader2, Printer } from "lucide-react";
import { hubStatusLabel } from "@/lib/printStations";

/**
 * Reprint (Original or Current Details) with an optional reason and target
 * station. `stations` are the event's enabled stations; `defaultStationId`
 * is the station currently selected on this device.
 */
export default function ReprintDialog({ open, onOpenChange, attendeeName, stations = [], defaultStationId, onSubmit, busy }) {
  const [mode, setMode] = useState("original");
  const [reason, setReason] = useState("");
  const [stationId, setStationId] = useState(defaultStationId || "");

  // Reset only when the dialog opens. Station lists refresh every few
  // seconds; those refreshes must never overwrite the operator's choices.
  const firstStationId = stations[0]?.id || "";
  useEffect(() => {
    if (open) {
      setMode("original");
      setReason("");
      setStationId(defaultStationId || firstStationId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // If the chosen station disappears (disabled/deleted) while open, fall back.
  useEffect(() => {
    if (open && stationId && stations.length && !stations.some((s) => s.id === stationId)) setStationId(defaultStationId || firstStationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, stations]);

  const submit = () => onSubmit({ mode, reason: reason.trim(), printStationId: stationId || null });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-reprint">
        <DialogHeader>
          <DialogTitle>Reprint badge</DialogTitle>
          <DialogDescription>{attendeeName ? `Print another badge for ${attendeeName}.` : "Print another badge."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <RadioGroup value={mode} onValueChange={setMode} className="space-y-2">
            <label className="flex items-start gap-3 rounded-md border p-3 cursor-pointer" htmlFor="reprint-original">
              <RadioGroupItem value="original" id="reprint-original" data-testid="radio-reprint-original" className="mt-0.5" />
              <div>
                <div className="font-medium text-sm">Reprint Original</div>
                <div className="text-xs text-muted-foreground">Exactly the same badge as the first print.</div>
              </div>
            </label>
            <label className="flex items-start gap-3 rounded-md border p-3 cursor-pointer" htmlFor="reprint-current">
              <RadioGroupItem value="current" id="reprint-current" data-testid="radio-reprint-current" className="mt-0.5" />
              <div>
                <div className="font-medium text-sm">Reprint with Current Details</div>
                <div className="text-xs text-muted-foreground">Uses the attendee's latest name, organisation and template.</div>
              </div>
            </label>
          </RadioGroup>
          {stations.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="reprint-station">Print Station</Label>
              <select
                id="reprint-station"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={stationId}
                onChange={(e) => setStationId(e.target.value)}
                data-testid="select-reprint-station"
              >
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>{s.name} · Hub {hubStatusLabel(s.hubStatus)}</option>
                ))}
              </select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="reprint-reason">Reason (optional)</Label>
            <Textarea
              id="reprint-reason"
              rows={2}
              maxLength={500}
              placeholder="e.g. Name misspelt, badge damaged"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              data-testid="input-reprint-reason"
            />
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="button-reprint-cancel">Cancel</Button>
          <Button onClick={submit} disabled={busy || (stations.length > 0 && !stationId)} data-testid="button-reprint-confirm">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
            Reprint
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
