import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, Search } from "lucide-react";
import { printStationsAdminApi } from "@/lib/printStations";

/** Approve a Print Hub using the 8-character code shown on its screen. */
export default function PairHubDialog({ open, onOpenChange, onPaired }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [found, setFound] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) { setCode(""); setName(""); setFound(null); setError(null); }
  }, [open]);

  const lookup = async (e) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setFound(await printStationsAdminApi.pairingLookup(code.trim()));
    } catch (err) {
      setFound(null);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const pair = async () => {
    setBusy(true);
    setError(null);
    try {
      const { hub } = await printStationsAdminApi.post("pair", { code: code.trim(), name: name.trim() || null });
      onPaired?.(hub);
      onOpenChange(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-pair-hub">
        <DialogHeader>
          <DialogTitle>Add a Print Hub</DialogTitle>
          <DialogDescription>Enter the pairing code shown on the Print Hub's screen.</DialogDescription>
        </DialogHeader>
        <form onSubmit={lookup} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="pair-code">Pairing code</Label>
            <div className="flex gap-2">
              <Input
                id="pair-code"
                value={code}
                onChange={(e) => { setCode(e.target.value.toUpperCase()); setFound(null); }}
                placeholder="e.g. H7K4-P92M"
                autoComplete="off"
                className="font-mono tracking-widest"
                data-testid="input-pair-code"
              />
              <Button type="submit" variant="outline" disabled={busy || code.trim().length < 8} data-testid="button-pair-lookup">
                {busy && !found ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                Find
              </Button>
            </div>
          </div>
        </form>
        {found && (
          <div className="space-y-3 rounded-md border p-3 text-sm" data-testid="panel-pair-found">
            <div>
              <div className="font-medium">Hub {found.hubCode}</div>
              <div className="text-xs text-muted-foreground">
                Software {found.softwareVersion || "unknown"}{found.expiresAt ? ` · code expires ${new Date(found.expiresAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pair-name">Hub name</Label>
              <Input id="pair-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="e.g. Registration Desk A laptop" data-testid="input-pair-name" />
            </div>
          </div>
        )}
        {error && <p className="text-sm text-destructive" data-testid="text-pair-error">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={pair} disabled={!found || busy} data-testid="button-pair-confirm">
            {busy && found ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Pair hub
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
