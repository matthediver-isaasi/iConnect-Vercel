import { Button } from "@/components/ui/button";
import { CheckCircle2, Printer } from "lucide-react";
import { StationStatusLine } from "./StationStatus";
import { stationHubRevoked, stationTone } from "@/lib/printStations";

const TONE_BORDER = {
  ok: "border-border",
  warning: "border-amber-400 dark:border-amber-700",
  danger: "border-red-500 dark:border-red-700",
};

/** List of the event's stations with live hub/printer status. */
export default function StationPicker({ stations, selectedId, onSelect, onCancel }) {
  if (!stations.length) {
    return (
      <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground" data-testid="text-no-stations">
        No Print Stations are set up for this event yet. Ask an administrator to add one.
      </div>
    );
  }
  return (
    <div className="space-y-2" data-testid="list-station-picker">
      {stations.map((station) => {
        const selected = station.id === selectedId;
        const tone = stationTone(station);
        return (
          <button
            key={station.id}
            type="button"
            onClick={() => onSelect(station)}
            className={`w-full rounded-md border-2 p-3 text-left transition hover-elevate ${selected ? "border-primary" : TONE_BORDER[tone]}`}
            data-testid={`button-select-station-${station.id}`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 font-medium">
                <Printer className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{station.name}</span>
              </div>
              {selected && <CheckCircle2 className="h-5 w-5 shrink-0 text-primary" />}
            </div>
            {station.description && <div className="mt-0.5 text-xs text-muted-foreground">{station.description}</div>}
            <div className="mt-2"><StationStatusLine station={station} testIdPrefix={`picker-${station.id}`} /></div>
            {tone === "danger" && (
              <div className="mt-2 text-xs font-medium text-red-700 dark:text-red-300" data-testid={`text-picker-problem-${station.id}`}>
                {stationHubRevoked(station)
                  ? "Hub access revoked — badges sent here cannot print. Ask an administrator to assign a different Print Hub."
                  : "This printer is offline. Badges sent here will wait until it reconnects."}
              </div>
            )}
          </button>
        );
      })}
      {onCancel && (
        <Button variant="ghost" className="w-full" onClick={onCancel} data-testid="button-station-picker-cancel">Keep current station</Button>
      )}
    </div>
  );
}
