import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/components/ui/use-toast";
import { printStationsAdminApi } from "@/lib/printStations";
import { Ban, Loader2, Pencil, ShieldOff, Unlink } from "lucide-react";
import { HubStatusBadge } from "@/components/print-stations/StationStatus";

const hubLabel = (hub) => hub?.name || hub?.hubCode || "Print Hub";

/** Paired Print Hubs with rename, unpair and revoke-access controls. */
export default function HubsPanel({ hubs, isLoading, error, onChanged }) {
  const { toast } = useToast();
  const [renaming, setRenaming] = useState(null);
  const [confirming, setConfirming] = useState(null); // { hub, kind: 'unpair' | 'revoke' }
  const [busy, setBusy] = useState(false);

  const confirmAction = async (e) => {
    e.preventDefault();
    if (!confirming) return;
    const { hub, kind } = confirming;
    setBusy(true);
    try {
      await printStationsAdminApi.post(kind === "unpair" ? "hub-unpair" : "hub-revoke", { hubId: hub.id });
      toast({
        title: kind === "unpair" ? `${hubLabel(hub)} unpaired` : `Access revoked for ${hubLabel(hub)}`,
        description: kind === "unpair"
          ? "The hub has been removed from this site."
          : "The hub can no longer print. Pair it again with a new code to use it.",
      });
      setConfirming(null);
      onChanged?.();
    } catch (err) {
      toast({ title: kind === "unpair" ? "Could not unpair the hub" : "Could not revoke access", description: err.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const list = hubs || [];
  return (
    <Card><CardContent className="space-y-2 pt-4">
      {isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
      {error && error.code !== "NOT_INSTALLED" && <p className="text-sm text-destructive">{error.message}</p>}
      {!isLoading && !error && !list.length && <p className="text-sm text-muted-foreground">No Print Hubs paired yet.</p>}
      <div className="divide-y rounded-md border empty:hidden" data-testid="list-hubs">
        {list.map((hub) => {
          const revoked = !hub.credentialActive;
          return (
            <div key={hub.id} className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm ${revoked ? "bg-muted/50" : ""}`} data-testid={`row-hub-${hub.id}`}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  <span className={revoked ? "text-muted-foreground" : ""}>{hubLabel(hub)}</span>
                  <span className="font-mono text-xs text-muted-foreground">{hub.hubCode}</span>
                  {revoked && (
                    <Badge variant="outline" className="gap-1 border-red-300 bg-red-100 text-red-800 dark:border-red-800 dark:bg-red-900 dark:text-red-100" data-testid={`badge-hub-revoked-${hub.id}`}>
                      <Ban className="h-3 w-3" /> Access revoked
                    </Badge>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  {hub.station ? `Station: ${hub.station.name}` : "Not assigned to a station"}
                  {hub.printerName ? ` · ${hub.printerName}` : ""}{hub.softwareVersion ? ` · v${hub.softwareVersion}` : ""}
                </div>
                {revoked && (
                  <div className="text-xs text-red-700 dark:text-red-300">
                    Can't print or be assigned to a station. Unpair it, then pair again with a new code to reuse it.
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!revoked && <HubStatusBadge status={hub.status} lastSeenAt={hub.lastHeartbeatAt} />}
                <Button size="sm" variant="ghost" onClick={() => setRenaming(hub)} data-testid={`button-hub-rename-${hub.id}`}>
                  <Pencil className="h-3.5 w-3.5" /> Rename
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirming({ hub, kind: "unpair" })} data-testid={`button-hub-unpair-${hub.id}`}>
                  <Unlink className="h-3.5 w-3.5" /> Unpair
                </Button>
                {!revoked && (
                  <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setConfirming({ hub, kind: "revoke" })} data-testid={`button-hub-revoke-${hub.id}`}>
                    <ShieldOff className="h-3.5 w-3.5" /> Revoke access
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <RenameHubDialog hub={renaming} onOpenChange={(o) => !o && setRenaming(null)}
        onRenamed={(name) => { toast({ title: `Print Hub renamed to ${name}` }); setRenaming(null); onChanged?.(); }} />

      <AlertDialog open={!!confirming} onOpenChange={(o) => { if (!o && !busy) setConfirming(null); }}>
        <AlertDialogContent data-testid="dialog-hub-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming?.kind === "unpair" ? `Unpair ${hubLabel(confirming?.hub)}?` : `Revoke access for ${hubLabel(confirming?.hub)}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming?.kind === "unpair"
                ? `The hub will be removed from this site and stop printing immediately.${confirming?.hub?.station ? ` ${confirming.hub.station.name} will be left without a Print Hub and its waiting jobs will hold until another hub is assigned.` : ""} To use it again, pair it with a new code.`
                : `Use this if the laptop is lost, stolen or replaced. It will stop printing immediately and cannot be assigned to a station.${confirming?.hub?.station ? ` ${confirming.hub.station.name} keeps this hub until you assign a different one.` : ""} To use it again, unpair it and pair it with a new code.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy} data-testid="button-hub-confirm-cancel">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmAction} disabled={busy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90" data-testid="button-hub-confirm">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {confirming?.kind === "unpair" ? "Unpair hub" : "Revoke access"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </CardContent></Card>
  );
}

function RenameHubDialog({ hub, onOpenChange, onRenamed }) {
  const [name, setName] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (hub) { setName(hub.name || ""); setError(null); }
  }, [hub]);

  const trimmed = name.trim();
  const submit = async (e) => {
    e.preventDefault();
    if (!trimmed || trimmed.length > 120) { setError("Enter a hub name of up to 120 characters"); return; }
    setBusy(true);
    setError(null);
    try {
      await printStationsAdminApi.post("hub-rename", { hubId: hub.id, name: trimmed });
      onRenamed?.(trimmed);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!hub} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-rename-hub">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Rename Print Hub</DialogTitle>
            <DialogDescription>Hub {hub?.hubCode}. Choose a name your desk staff will recognise.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="hub-name">Name</Label>
            <Input id="hub-name" value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} data-testid="input-hub-name" />
            {error && <p className="text-sm text-destructive" data-testid="text-rename-error">{error}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || !trimmed || trimmed === (hub?.name || "")} data-testid="button-hub-rename-save">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
