import { Badge } from "@/components/ui/badge";
import { Circle, Printer, ShieldOff, Wifi, WifiOff } from "lucide-react";
import { hubStatusLabel, printerLabel, relativeTime, stationHubRevoked, stationTone } from "@/lib/printStations";

const HUB_CLASSES = {
  online: "border-green-300 bg-green-100 text-green-800 dark:border-green-800 dark:bg-green-900 dark:text-green-100",
  degraded: "border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-800 dark:bg-amber-900 dark:text-amber-100",
  offline: "border-red-300 bg-red-100 text-red-800 dark:border-red-800 dark:bg-red-900 dark:text-red-100",
  unknown: "border-border bg-muted text-muted-foreground",
};

export function HubStatusBadge({ status, lastSeenAt, showSeen = true, testId }) {
  const Icon = status === "offline" ? WifiOff : Wifi;
  return (
    <Badge variant="outline" className={`gap-1 ${HUB_CLASSES[status] || HUB_CLASSES.unknown}`} data-testid={testId}>
      <Icon className="h-3 w-3" />
      Hub {hubStatusLabel(status)}
      {showSeen && <span className="font-normal opacity-80">· {lastSeenAt ? `seen ${relativeTime(lastSeenAt)}` : "never seen"}</span>}
    </Badge>
  );
}

const TONE_DOT = { ok: "text-green-600", warning: "text-amber-500", danger: "text-red-600" };

export function PrinterStatusBadge({ station, testId }) {
  const printerTone = (() => {
    const p = (station?.printerStatus || "").toLowerCase();
    if (!p || p === "unknown") return "warning";
    if (["ready", "idle", "printing", "busy"].includes(p)) return "ok";
    return ["offline", "error", "out_of_media", "not_connected"].includes(p) ? "danger" : "warning";
  })();
  return (
    <Badge variant="outline" className="gap-1" data-testid={testId}>
      <Printer className="h-3 w-3" />
      Printer: {printerLabel(station)}
      <Circle className={`h-2 w-2 fill-current ${TONE_DOT[printerTone]}`} />
    </Badge>
  );
}

/** Compact one-line station status for the check-in screen. */
export function StationStatusLine({ station, testIdPrefix = "station" }) {
  if (station?.isDemo) return <Badge variant="outline" data-testid={`${testIdPrefix}-demo`}>Demo — nothing will print</Badge>;
  const tone = stationTone(station);
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid={`${testIdPrefix}-status`} data-tone={tone}>
      {stationHubRevoked(station) ? (
        <Badge variant="outline" className={`gap-1 ${HUB_CLASSES.offline}`} data-testid={`${testIdPrefix}-hub-revoked`}>
          <ShieldOff className="h-3 w-3" />
          Hub access revoked
        </Badge>
      ) : (
        <HubStatusBadge status={station.hubStatus} lastSeenAt={station.hubLastSeenAt} testId={`${testIdPrefix}-hub-status`} />
      )}
      <PrinterStatusBadge station={station} testId={`${testIdPrefix}-printer-status`} />
      {station.queueCount != null && (
        <Badge variant="outline" data-testid={`${testIdPrefix}-queue`}>Waiting: {station.queueCount}</Badge>
      )}
    </div>
  );
}
