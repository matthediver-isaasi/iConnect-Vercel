import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, Eye, ListOrdered, Loader2, Pencil, Power, QrCode, TestTube2 } from "lucide-react";
import { HubStatusBadge, PrinterStatusBadge } from "./StationStatus";
import { relativeTime, stationTone } from "@/lib/printStations";

/** The assigned hub's access was revoked, so jobs queue to a hub that can no longer print. */
export function hubRevoked(station) {
  return !!station.printHubId && station.credentialActive === false;
}

/** Problems that stop badges printing at an enabled station. */
export function stationBlocked(station) {
  if (station.isDemo) return false;
  return !!station.enabled && (!station.printHubId || hubRevoked(station) || station.hubStatus === "offline" || station.failedCount > 0);
}

function problemFor(station) {
  if (station.isDemo) return null;
  if (!station.enabled) return null;
  if (!station.printHubId) return "No Print Hub assigned — badges cannot print.";
  if (hubRevoked(station)) return "Hub access revoked — badges cannot print. Edit the station to assign a different Print Hub.";
  if (station.hubStatus === "offline") return `Hub offline${station.hubLastSeenAt ? ` since ${relativeTime(station.hubLastSeenAt)}` : ""}. Badges will wait in the queue.`;
  if (station.failedCount > 0) return `${station.failedCount} badge${station.failedCount === 1 ? "" : "s"} failed and need${station.failedCount === 1 ? "s" : ""} attention.`;
  if (stationTone(station) === "danger") return `Printer problem: ${station.printerStatusLabel || station.printerStatus}.`;
  if (station.hubStatus === "degraded") return "Hub connection is unstable.";
  return null;
}

/** Admin station card: health first, counts, then actions. */
export default function StationCard({ station, busy, onEdit, onToggle, onTestPrint, onPreviewBadge, onQueue, onQr }) {
  if (station.isDemo) {
    return (
      <Card className="border-amber-300 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-950/15" data-testid={`card-station-${station.id}`} data-tone="demo">
        <CardContent className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <div className="truncate font-semibold" data-testid={`text-station-name-${station.id}`}>{station.name}</div>
                <Badge variant="outline" className="border-amber-500 text-amber-800 dark:text-amber-200">Demo</Badge>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">Preview only · no printer or Print Hub attached</div>
            </div>
            {!station.enabled && <Badge variant="outline">Disabled</Badge>}
          </div>
          {station.description && <p className="text-sm text-muted-foreground">{station.description}</p>}
          <div className="rounded-md border border-amber-200 bg-background/70 px-3 py-2 text-sm text-amber-950 dark:border-amber-900 dark:text-amber-100">
            Preview badges with fictional attendee details. Nothing will print.
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={onPreviewBadge} disabled={!!busy || !station.enabled} data-testid={`button-preview-badge-${station.id}`}>
              {busy === "preview" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />} Preview badge
            </Button>
            <Button size="sm" variant="outline" onClick={onEdit} data-testid={`button-edit-station-${station.id}`}><Pencil className="h-4 w-4" /> Edit</Button>
            <Button size="sm" variant="outline" onClick={onQr} data-testid={`button-desk-qr-${station.id}`}><QrCode className="h-4 w-4" /> Desk QR</Button>
            <Button size="sm" variant="outline" onClick={onToggle} disabled={!!busy} data-testid={`button-toggle-station-${station.id}`}>
              {busy === "toggle" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Power className="h-4 w-4" />} {station.enabled ? "Disable" : "Enable"}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const problem = problemFor(station);
  const tone = !station.enabled ? "off" : problem ? (stationBlocked(station) ? "danger" : "warning") : "ok";
  const border = tone === "danger" ? "border-2 border-red-500 dark:border-red-700" : tone === "warning" ? "border-2 border-amber-400 dark:border-amber-700" : "";

  return (
    <Card className={`${border} ${station.enabled ? "" : "opacity-70"}`} data-testid={`card-station-${station.id}`} data-tone={tone}>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold truncate" data-testid={`text-station-name-${station.id}`}>{station.name}</div>
            <div className="text-xs text-muted-foreground truncate">
              {station.hub ? `${station.hub.name || station.hub.hubCode}${hubRevoked(station) ? " (access revoked)" : ""}` : "No hub"} · Template: {station.templateName || "Event default"}
            </div>
          </div>
          {!station.enabled && <Badge variant="outline">Disabled</Badge>}
        </div>
        {problem && (
          <div className={`flex items-start gap-2 rounded-md px-3 py-2 text-sm font-medium ${tone === "danger"
            ? "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200" : "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100"}`}
            data-testid={`text-station-problem-${station.id}`}>
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /> {problem}
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          <HubStatusBadge status={station.printHubId ? station.hubStatus : "unknown"} lastSeenAt={station.hubLastSeenAt} testId={`status-hub-${station.id}`} />
          <PrinterStatusBadge station={station} testId={`status-printer-${station.id}`} />
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-md bg-muted/60 py-2">
            <div className="text-xl font-semibold" data-testid={`stat-waiting-${station.id}`}>{station.queueCount}</div>
            <div className="text-xs text-muted-foreground">Waiting</div>
          </div>
          <div className="rounded-md bg-muted/60 py-2">
            <div className="text-xl font-semibold" data-testid={`stat-printed-${station.id}`}>{station.printedCount}</div>
            <div className="text-xs text-muted-foreground">Printed</div>
          </div>
          <div className={`rounded-md py-2 ${station.failedCount ? "bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-100" : "bg-muted/60"}`}>
            <div className="text-xl font-semibold" data-testid={`stat-failed-${station.id}`}>{station.failedCount}</div>
            <div className="text-xs opacity-80">Failed</div>
          </div>
        </div>
        <div className="text-xs text-muted-foreground">Last printed: {station.lastPrintedAt ? relativeTime(station.lastPrintedAt) : "never"}</div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onEdit} data-testid={`button-edit-station-${station.id}`}><Pencil className="h-4 w-4" /> Edit</Button>
          <Button size="sm" variant="outline" onClick={onTestPrint} disabled={!!busy || !station.enabled || !station.printHubId || hubRevoked(station)} data-testid={`button-test-print-${station.id}`}>
            {busy === "test" ? <Loader2 className="h-4 w-4 animate-spin" /> : <TestTube2 className="h-4 w-4" />} Test Print
          </Button>
          <Button size="sm" variant="outline" onClick={onQueue} data-testid={`button-queue-${station.id}`}><ListOrdered className="h-4 w-4" /> Queue</Button>
          <Button size="sm" variant="outline" onClick={onQr} data-testid={`button-desk-qr-${station.id}`}><QrCode className="h-4 w-4" /> Desk QR</Button>
          <Button size="sm" variant="outline" onClick={onToggle} disabled={!!busy} data-testid={`button-toggle-station-${station.id}`}>
            {busy === "toggle" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Power className="h-4 w-4" />} {station.enabled ? "Disable" : "Enable"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
