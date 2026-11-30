import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { CheckCircle2, Loader2, Printer, X, XCircle } from "lucide-react";
import StationPicker from "./StationPicker";
import { StationStatusLine } from "./StationStatus";
import { stationHubRevoked, stationTone } from "@/lib/printStations";

/**
 * Print Station chooser on the web check-in screen. Hidden entirely when the
 * event does not use badge printing, so check-in looks exactly as before.
 */
export default function StationPanel({ eventTitle, printing, pickerOpen, onPickerOpenChange, notice, onDismissNotice }) {
  const { state, config, station, selectStation, reload } = printing;

  const noticeEl = notice ? (
    <div
      className={`flex items-start justify-between gap-2 rounded-md px-3 py-2 text-sm ${notice.tone === "error"
        ? "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200"
        : "bg-green-50 text-green-800 dark:bg-green-950/40 dark:text-green-100"}`}
      data-testid="text-station-notice"
    >
      <span className="flex items-start gap-2">
        {notice.tone === "error" ? <XCircle className="h-4 w-4 mt-0.5 shrink-0" /> : <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />}
        {notice.text}
      </span>
      <button type="button" onClick={onDismissNotice} aria-label="Dismiss" className="shrink-0 opacity-70 hover:opacity-100">
        <X className="h-4 w-4" />
      </button>
    </div>
  ) : null;

  if (state === "loading" && !config) {
    return (
      <Card data-testid="card-print-station">
        <CardContent className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading Print Stations…
        </CardContent>
      </Card>
    );
  }
  if (state === "error" && !config) {
    return (
      <Card data-testid="card-print-station">
        <CardContent className="flex items-center justify-between gap-2 py-4 text-sm">
          <span className="text-muted-foreground">Print Stations could not be loaded.</span>
          <Button size="sm" variant="outline" onClick={() => reload()} data-testid="button-reload-stations">Try again</Button>
        </CardContent>
      </Card>
    );
  }
  if (!config || !config.settings.enabled) return noticeEl;

  const showPicker = pickerOpen || !station;
  const tone = station ? stationTone(station) : null;

  return (
    <Card
      className={tone === "danger" ? "border-2 border-red-500 dark:border-red-700" : tone === "warning" ? "border-2 border-amber-400 dark:border-amber-700" : ""}
      data-testid="card-print-station"
    >
      <CardContent className="space-y-3 py-4">
        {noticeEl}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Print Station</div>
            <div className="flex items-center gap-2 font-semibold" data-testid="text-selected-station">
              <Printer className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{station ? station.name : "None selected"}</span>
            </div>
            {eventTitle && <div className="text-xs text-muted-foreground truncate">{eventTitle}</div>}
          </div>
          {station && !pickerOpen && (
            <Button size="sm" variant="outline" onClick={() => onPickerOpenChange(true)} data-testid="button-change-station">
              Change
            </Button>
          )}
        </div>
        {station && !showPicker && (
          <>
            <StationStatusLine station={station} testIdPrefix="selected-station" />
            {tone === "danger" && (
              <div className="rounded-md bg-red-50 px-3 py-2 text-sm font-medium text-red-800 dark:bg-red-950/40 dark:text-red-200" data-testid="text-station-offline">
                {stationHubRevoked(station)
                  ? "Hub access revoked — badges sent to this station cannot print. You can still check people in; choose another Print Station or ask an administrator to assign a different Print Hub."
                  : "Printer offline. You can still check people in; badges will wait in the queue until it reconnects."}
              </div>
            )}
          </>
        )}
        {showPicker && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              {station ? "Choose another Print Station for this device." : "Choose the Print Station at this desk. This device will remember it."}
            </p>
            <StationPicker
              stations={config.stations}
              selectedId={station?.id}
              onSelect={(next) => { selectStation(next); onPickerOpenChange(false); }}
              onCancel={station ? () => onPickerOpenChange(false) : null}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
