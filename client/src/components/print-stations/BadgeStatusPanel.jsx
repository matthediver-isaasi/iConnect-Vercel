import { Button } from "@/components/ui/button";
import { AlertTriangle, CheckCircle2, Loader2, Printer, RefreshCw, RotateCcw, Tag } from "lucide-react";
import { BADGE_TONE_CLASSES } from "@/lib/printStations";

const TONE_ICON = {
  success: CheckCircle2,
  info: Printer,
  warning: AlertTriangle,
  danger: AlertTriangle,
  muted: Tag,
};

/**
 * Badge result for the current attendee. Always rendered separately from the
 * check-in result: a print problem never reads as a failed check-in.
 */
export default function BadgeStatusPanel({ view, busyAction, onRetry, onReprint, onPrintNow, onChooseStation }) {
  if (!view) return null;
  const Icon = view.pending ? Loader2 : TONE_ICON[view.tone] || Tag;
  return (
    <div
      className={`rounded-md border-2 p-4 space-y-3 ${BADGE_TONE_CLASSES[view.tone] || BADGE_TONE_CLASSES.muted}`}
      role="status"
      aria-live="polite"
      data-testid="panel-badge-status"
      data-tone={view.tone}
    >
      <div className="flex items-start gap-2">
        <Icon className={`h-5 w-5 shrink-0 mt-0.5 ${view.pending ? "animate-spin" : ""}`} />
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-wide opacity-80">Badge</div>
          <div className="font-semibold" data-testid="text-badge-status">{view.title}</div>
          {view.detail && <div className="mt-1 text-sm" data-testid="text-badge-detail">{view.detail}</div>}
        </div>
      </div>
      {(view.canRetry || view.canReprint || view.canPrintNow || view.canChooseStation) && (
        <div className="flex flex-wrap gap-2">
          {view.canPrintNow && onPrintNow && (
            <Button size="sm" onClick={onPrintNow} disabled={!!busyAction} data-testid="button-print-badge">
              {busyAction === "print" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
              Print Badge
            </Button>
          )}
          {view.canRetry && onRetry && (
            <Button size="sm" onClick={onRetry} disabled={!!busyAction} data-testid="button-print-retry">
              {busyAction === "retry" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Retry
            </Button>
          )}
          {view.canReprint && onReprint && (
            <Button size="sm" variant="outline" className="bg-background" onClick={onReprint} disabled={!!busyAction} data-testid="button-print-reprint">
              <RotateCcw className="h-4 w-4" />
              Reprint
            </Button>
          )}
          {view.canChooseStation && onChooseStation && (
            <Button size="sm" variant="outline" className="bg-background" onClick={onChooseStation} disabled={!!busyAction} data-testid="button-choose-station">
              <Printer className="h-4 w-4" />
              Choose Another Station
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
