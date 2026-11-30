import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Loader2 } from "lucide-react";
import { printStationsAdminApi, relativeTime } from "@/lib/printStations";
import { JobStatusBadge } from "./JobStatusBadge";

const FILTERS = [
  { value: "CREATED,QUEUED,DISPATCHED,RECEIVED_BY_HUB,PRINTING,RETRY_WAITING", label: "Waiting" },
  { value: "FAILED", label: "Failed" },
  { value: "PRINTED", label: "Printed" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "", label: "All" },
];
const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm";

/** Live print queue for an event, filterable by status and station. `live`: realtime updates are connected (polling slows to a fallback). */
export default function PrintQueue({ eventType, eventId, stations, stationId, onStationChange, onOpenJob, live = false }) {
  const [status, setStatus] = useState(FILTERS[0].value);
  const [before, setBefore] = useState(null);
  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ["print-stations", "queue", eventType, eventId, status, stationId, before],
    queryFn: () => printStationsAdminApi.queue(eventType, eventId, { status, stationId, before, limit: 50 }),
    refetchInterval: before ? false : live ? 60000 : 5000,
  });
  const jobs = data?.jobs || [];

  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1" role="tablist">
            {FILTERS.map((f) => (
              <Button key={f.label} size="sm" variant={status === f.value ? "default" : "outline"}
                onClick={() => { setStatus(f.value); setBefore(null); }} data-testid={`button-queue-filter-${f.label.toLowerCase()}`}>
                {f.label}
              </Button>
            ))}
          </div>
          <select className={selectClass} value={stationId || ""} onChange={(e) => { onStationChange(e.target.value || null); setBefore(null); }} data-testid="select-queue-station">
            <option value="">All stations</option>
            {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        </div>
        {isLoading && <div className="py-6 text-center text-muted-foreground">Loading queue…</div>}
        {error && <p className="text-sm text-destructive">{error.message}</p>}
        {!isLoading && !jobs.length && <div className="py-6 text-center text-sm text-muted-foreground" data-testid="text-queue-empty">No print jobs match.</div>}
        {jobs.length > 0 && (
          <div className="divide-y rounded-md border" data-testid="list-print-queue">
            {jobs.map((job) => (
              <button key={job.id} type="button" onClick={() => onOpenJob(job.id)}
                className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-sm hover-elevate" data-testid={`row-job-${job.id}`}>
                <div className="min-w-0">
                  <div className="font-medium truncate">
                    #{job.jobNumber} · {job.jobType === "test_badge" ? "Test print" : job.displayName || "Attendee"}
                    {job.isReprint && <span className="ml-1 text-xs text-muted-foreground">(reprint)</span>}
                  </div>
                  <div className="text-xs text-muted-foreground truncate">
                    {job.stationName || "No station"} · {relativeTime(job.updatedAt || job.createdAt)}
                    {job.status === "FAILED" && job.lastErrorMessage ? ` · ${job.lastErrorMessage}` : ""}
                  </div>
                </div>
                <JobStatusBadge status={job.status} />
              </button>
            ))}
          </div>
        )}
        <div className="flex justify-between">
          <Button size="sm" variant="outline" disabled={!before} onClick={() => setBefore(null)}>Newest</Button>
          <Button size="sm" variant="outline" disabled={!data?.nextBefore} onClick={() => setBefore(data.nextBefore)} data-testid="button-queue-older">Older</Button>
        </div>
      </CardContent>
    </Card>
  );
}
