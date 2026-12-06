import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { printStationsAdminApi } from "@/lib/printStations";

export default function DemoBadgePreviewDialog({ station, open, onOpenChange }) {
  const preview = useQuery({
    queryKey: ["print-stations", "demo-preview", station?.id],
    queryFn: () => printStationsAdminApi.post("demo-preview", { stationId: station.id }),
    enabled: open && !!station?.id && station?.isDemo === true,
    retry: false,
  });

  const data = preview.data;
  const badge = data?.badge;
  const imageIsValid = typeof badge?.imageDataUrl === "string" && badge.imageDataUrl.startsWith("data:image/");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-xl" data-testid="dialog-demo-badge-preview">
        <DialogHeader>
          <DialogTitle>Badge preview{station?.name ? ` · ${station.name}` : ""}</DialogTitle>
          <DialogDescription>Demo only — nothing will print. The preview uses fictional attendee details.</DialogDescription>
        </DialogHeader>
        {preview.isFetching && (
          <div className="space-y-4" aria-live="polite" aria-label="Loading badge preview">
            <div className="mx-auto h-64 w-full max-w-sm animate-pulse rounded-md bg-muted" />
            <div className="mx-auto h-4 w-40 animate-pulse rounded bg-muted" />
          </div>
        )}
        {preview.isError && !preview.isFetching && (
          <div className="space-y-3 rounded-md border border-destructive/40 bg-destructive/5 p-4" role="alert">
            <p className="flex items-center gap-2 text-sm font-medium text-destructive">
              <AlertTriangle className="h-4 w-4 shrink-0" /> Could not load the badge preview.
            </p>
            <p className="text-sm text-muted-foreground">{preview.error?.message || "Please try again."}</p>
            <Button variant="outline" size="sm" onClick={() => preview.refetch()} disabled={preview.isFetching}>
              <RotateCw className="h-4 w-4" /> Try again
            </Button>
          </div>
        )}
        {!preview.isFetching && !preview.isError && data && (
          <>
            {imageIsValid ? (
              <div className="flex max-h-[55dvh] min-h-48 justify-center overflow-auto rounded-md border bg-muted/30 p-4">
                <img
                  src={badge.imageDataUrl}
                  alt={`Badge layout preview for ${data.station?.name || station?.name || "demo station"}; fictional attendee`}
                  className="h-auto max-h-full max-w-full object-contain shadow-sm"
                  style={{ aspectRatio: badge.widthMm && badge.heightMm ? `${badge.widthMm} / ${badge.heightMm}` : undefined }}
                  data-testid="image-demo-badge-preview"
                />
              </div>
            ) : (
              <div className="rounded-md border border-destructive/40 p-4 text-sm text-destructive" role="alert">
                The preview response did not include a usable badge image.
              </div>
            )}
            {badge?.widthMm && badge?.heightMm && (
              <p className="text-center text-xs text-muted-foreground">
                Layout size: {badge.widthMm} × {badge.heightMm} mm
              </p>
            )}
            <p className="rounded-md bg-amber-50 px-3 py-2 text-center text-sm font-medium text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
              {data.message || "Demo only — nothing will print."}
            </p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
