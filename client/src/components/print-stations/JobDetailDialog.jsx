import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/use-toast";
import { Ban, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import { isJobPending, jobStatusLabel, printStationsAdminApi } from "@/lib/printStations";
import ReprintDialog from "./ReprintDialog";
import { JobStatusBadge } from "./JobStatusBadge";

const fmt = (v) => (v ? new Date(v).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—");

/** Error, status history and audit trail for one print job, with actions. */
export default function JobDetailDialog({ jobId, onOpenChange, stations = [], live = false }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(null);
  const [reprintOpen, setReprintOpen] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["print-job", jobId],
    queryFn: () => printStationsAdminApi.job(jobId),
    enabled: !!jobId,
    refetchInterval: (query) => (query.state.data && isJobPending({ status: query.state.data.job.status }) ? (live ? 30000 : 3000) : false),
  });
  const job = data?.job;

  const act = async (name, body) => {
    setBusy(name);
    try {
      await printStationsAdminApi.post(name, body);
      toast({ title: name === "cancel" ? "Print job cancelled" : "Badge sent to the printer" });
      queryClient.invalidateQueries({ queryKey: ["print-stations"] });
      await refetch();
      return true;
    } catch (err) {
      toast({ title: "Action failed", description: err.message, variant: "destructive" });
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={!!jobId} onOpenChange={(o) => !o && onOpenChange(false)}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="dialog-job-detail">
        <DialogHeader>
          <DialogTitle>Print job {job?.jobNumber ? `#${job.jobNumber}` : ""}</DialogTitle>
          <DialogDescription>{job ? `${job.displayName || "Attendee"} · ${job.stationName || "No station"}` : "Loading…"}</DialogDescription>
        </DialogHeader>
        {isLoading && <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin" /></div>}
        {error && <p className="text-sm text-destructive">{error.message}</p>}
        {job && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <JobStatusBadge status={job.status} testId="text-job-status" />
              <Badge variant="outline">{job.jobType === "test_badge" ? "Test print" : "Badge"}</Badge>
              {job.isReprint && <Badge variant="outline">Reprint{job.reprintMode ? ` · ${job.reprintMode === "current" ? "current details" : "original"}` : ""}</Badge>}
              {job.retryOfJobId && <Badge variant="outline">Retry</Badge>}
              <span className="text-muted-foreground">Attempts: {job.attemptCount}</span>
            </div>
            {(job.lastErrorMessage || job.lastErrorCode) && (
              <div className="rounded-md border-2 border-red-300 bg-red-50 p-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100" data-testid="text-job-error">
                <div className="font-semibold">{job.lastErrorCode || "Error"}</div>
                <div>{job.lastErrorMessage}</div>
              </div>
            )}
            {job.reprintReason && <div><span className="text-muted-foreground">Reprint reason:</span> {job.reprintReason}</div>}
            {job.cancelReason && <div><span className="text-muted-foreground">Cancel reason:</span> {job.cancelReason}</div>}
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
              <div><span className="text-muted-foreground">Created</span><br />{fmt(job.createdAt)}</div>
              <div><span className="text-muted-foreground">Printed</span><br />{fmt(job.printedAt)}</div>
              <div><span className="text-muted-foreground">Failed</span><br />{fmt(job.failedAt)}</div>
              <div><span className="text-muted-foreground">Template version</span><br />{job.badgeTemplateVersion ?? "—"}</div>
              <div><span className="text-muted-foreground">Copies</span><br />{job.copies}</div>
              <div><span className="text-muted-foreground">Superseded</span><br />{job.supersededByJobId ? "Yes" : "No"}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              {job.status === "FAILED" && job.jobType !== "test_badge" && (
                <Button size="sm" onClick={() => act("retry", { jobId: job.id })} disabled={!!busy} data-testid="button-job-retry">
                  {busy === "retry" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Retry
                </Button>
              )}
              {job.jobType !== "test_badge" && ["PRINTED", "FAILED", "CANCELLED"].includes(job.status) && (
                <Button size="sm" variant="outline" onClick={() => setReprintOpen(true)} disabled={!!busy} data-testid="button-job-reprint">
                  <RotateCcw className="h-4 w-4" /> Reprint
                </Button>
              )}
              {isJobPending(job) && (
                <Button size="sm" variant="outline" onClick={() => act("cancel", { jobId: job.id })} disabled={!!busy} data-testid="button-job-cancel">
                  {busy === "cancel" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />} Cancel
                </Button>
              )}
            </div>
            <div>
              <div className="mb-1 font-semibold">Status history</div>
              <ol className="space-y-1 border-l pl-3" data-testid="list-job-history">
                {(data.history || []).map((h, i) => (
                  <li key={i}>
                    <span className="text-muted-foreground">{fmt(h.created_at)}</span>{" "}
                    {h.from_status ? `${jobStatusLabel(h.from_status)} → ` : ""}<strong>{jobStatusLabel(h.to_status)}</strong>
                    {h.attempt ? ` · attempt ${h.attempt}` : ""}{h.actor ? ` · ${h.actor}` : ""}
                    {h.error_message && <div className="text-red-700 dark:text-red-300">{h.error_code ? `${h.error_code}: ` : ""}{h.error_message}</div>}
                  </li>
                ))}
                {!data.history?.length && <li className="text-muted-foreground">No status changes recorded.</li>}
              </ol>
            </div>
            {data.audit?.length > 0 && (
              <div>
                <div className="mb-1 font-semibold">Audit trail</div>
                <ul className="space-y-1" data-testid="list-job-audit">
                  {data.audit.map((a, i) => (
                    <li key={i}><span className="text-muted-foreground">{fmt(a.created_at)}</span> {a.action}{a.actor ? ` · ${a.actor}` : ""}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        <ReprintDialog
          open={reprintOpen}
          onOpenChange={setReprintOpen}
          attendeeName={job?.displayName}
          stations={stations.filter((s) => s.enabled)}
          defaultStationId={job?.stationId}
          busy={busy === "reprint"}
          onSubmit={async (input) => { if (await act("reprint", { jobId: job.id, ...input })) setReprintOpen(false); }}
        />
      </DialogContent>
    </Dialog>
  );
}
