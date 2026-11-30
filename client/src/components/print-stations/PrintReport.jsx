import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2 } from "lucide-react";
import { printStationsAdminApi, relativeTime } from "@/lib/printStations";
import { JobStatusBadge } from "./JobStatusBadge";

const TILES = [
  ["total", "Total jobs"], ["printed", "Printed"], ["failed", "Failed"], ["pending", "Pending"],
  ["cancelled", "Cancelled"], ["reprints", "Reprints"], ["test_prints", "Test prints"],
];
const n = (v) => Number(v) || 0;

/** Event print reporting: totals, per-station and per-hour, plus failed jobs. */
export default function PrintReport({ eventType, eventId, onOpenJob, live = false }) {
  const refetchInterval = live ? 60000 : 15000;
  const report = useQuery({
    queryKey: ["print-stations", "report", eventType, eventId],
    queryFn: () => printStationsAdminApi.report(eventType, eventId),
    refetchInterval,
  });
  const failed = useQuery({
    queryKey: ["print-stations", "failed", eventType, eventId],
    queryFn: () => printStationsAdminApi.queue(eventType, eventId, { status: "FAILED", limit: 50 }),
    refetchInterval,
  });

  if (report.isLoading) return <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  if (report.error) return <p className="text-sm text-destructive">{report.error.message}</p>;
  const r = report.data || {};
  const byHour = Array.isArray(r.by_hour) ? r.by_hour : [];
  const maxHour = Math.max(1, ...byHour.map((h) => n(h.total)));

  return (
    <div className="space-y-4" data-testid="section-print-report">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {TILES.map(([key, label]) => (
          <Card key={key} className={key === "failed" && n(r.failed_unresolved) > 0 ? "border-2 border-red-400" : ""}>
            <CardContent className="p-3">
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="text-2xl font-semibold" data-testid={`stat-report-${key}`}>{n(r[key])}</div>
              {key === "failed" && n(r.failed_unresolved) > 0 && (
                <div className="text-xs text-red-700 dark:text-red-300">{n(r.failed_unresolved)} unresolved</div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">By station</CardTitle></CardHeader>
          <CardContent>
            {!r.by_station?.length ? <p className="text-sm text-muted-foreground">No stations yet.</p> : (
              <table className="w-full text-sm" data-testid="table-report-stations">
                <thead><tr className="text-left text-xs text-muted-foreground">
                  <th className="py-1">Station</th><th>Total</th><th>Printed</th><th>Failed</th><th>Pending</th><th>Reprints</th>
                </tr></thead>
                <tbody>
                  {r.by_station.map((s) => (
                    <tr key={s.station_id} className="border-t">
                      <td className="py-1.5 font-medium">{s.name}</td><td>{n(s.total)}</td><td>{n(s.printed)}</td>
                      <td className={n(s.failed) ? "font-semibold text-red-700 dark:text-red-300" : ""}>{n(s.failed)}</td>
                      <td>{n(s.pending)}</td><td>{n(s.reprints)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Badges by hour</CardTitle></CardHeader>
          <CardContent>
            {!byHour.length ? <p className="text-sm text-muted-foreground">No badges printed yet.</p> : (
              <ul className="space-y-1.5 text-sm" data-testid="list-report-hours">
                {byHour.map((h) => (
                  <li key={h.hour} className="grid grid-cols-[7rem_1fr_4rem] items-center gap-2">
                    <span className="text-muted-foreground">
                      {new Date(h.hour).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                    </span>
                    <div className="h-3 rounded bg-muted">
                      <div className="h-3 rounded bg-primary" style={{ width: `${(n(h.total) / maxHour) * 100}%` }} />
                    </div>
                    <span className="text-right">{n(h.printed)}/{n(h.total)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Failed jobs</CardTitle></CardHeader>
        <CardContent>
          {failed.isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : !(failed.data?.jobs || []).length ? (
            <p className="text-sm text-muted-foreground">No failed jobs.</p>
          ) : (
            <div className="divide-y rounded-md border" data-testid="list-report-failed">
              {failed.data.jobs.map((job) => (
                <button key={job.id} type="button" onClick={() => onOpenJob(job.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-sm hover-elevate" data-testid={`row-failed-${job.id}`}>
                  <div className="min-w-0">
                    <div className="font-medium truncate">#{job.jobNumber} · {job.displayName || "Attendee"}</div>
                    <div className="text-xs text-red-700 dark:text-red-300 truncate">{job.lastErrorMessage || job.lastErrorCode || "Failed"}</div>
                    <div className="text-xs text-muted-foreground">{job.stationName || "No station"} · {relativeTime(job.failedAt || job.updatedAt)}{job.supersededByJobId ? " · resolved by a later job" : ""}</div>
                  </div>
                  <JobStatusBadge status={job.status} />
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
