import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/use-toast";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { badgeTemplatesApi } from "@/lib/badgeTemplatesApi";
import { printStationsAdminApi, relativeTime } from "@/lib/printStations";
import { createPageUrl } from "@/utils";
import { ArrowLeft, Link2, Loader2, Plus, Printer } from "lucide-react";
import StationCard from "@/components/print-stations/StationCard";
import StationEditorDialog from "@/components/print-stations/StationEditorDialog";
import PairHubDialog from "@/components/print-stations/PairHubDialog";
import DeskQrDialog from "@/components/print-stations/DeskQrDialog";
import PrintQueue from "@/components/print-stations/PrintQueue";
import PrintReport from "@/components/print-stations/PrintReport";
import JobDetailDialog from "@/components/print-stations/JobDetailDialog";
import { HubStatusBadge } from "@/components/print-stations/StationStatus";

const CAPABILITY = "events.print-stations";
const STATION_REFRESH_MS = 10000;

export default function PrintStations() {
  const { authResolved, isRoleLoading, isFeatureExcluded, memberInfo, memberRole } = useMemberAccess();
  if (!authResolved || isRoleLoading) return <div className="p-12 text-center text-muted-foreground">Checking access…</div>;
  if (!memberInfo?.role_id || !memberRole || isFeatureExcluded(CAPABILITY)) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <Card><CardContent className="p-10 text-center">
          <h1 className="text-xl font-semibold">Access denied</h1>
          <p className="mt-2 text-muted-foreground">Your role does not include Print Station management.</p>
        </CardContent></Card>
      </div>
    );
  }
  return <PrintStationsAdmin />;
}

function PrintStationsAdmin() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const eventId = searchParams.get("eventId") || "";
  const eventType = searchParams.get("eventType") === "complex" ? "complex" : "simple";
  const tab = searchParams.get("tab") || "stations";

  const [editor, setEditor] = useState(null); // { station } | null
  const [pairOpen, setPairOpen] = useState(false);
  const [qrStation, setQrStation] = useState(null);
  const [openJobId, setOpenJobId] = useState(null);
  const [queueStationId, setQueueStationId] = useState(null);
  const [busy, setBusy] = useState({});

  const events = useQuery({
    queryKey: ["print-stations", "events"],
    queryFn: printStationsAdminApi.events,
  });
  const stations = useQuery({
    queryKey: ["print-stations", "stations", eventType, eventId],
    queryFn: () => printStationsAdminApi.stations(eventType, eventId),
    enabled: !!eventId,
    refetchInterval: STATION_REFRESH_MS,
  });
  const hubs = useQuery({ queryKey: ["print-stations", "hubs"], queryFn: printStationsAdminApi.hubs, refetchInterval: STATION_REFRESH_MS * 3 });
  const templates = useQuery({
    queryKey: ["print-stations", "templates"],
    queryFn: async () => ((await badgeTemplatesApi.list()).templates || []).filter((t) => t.current_version),
    retry: false,
  });

  const setParam = (updates) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(updates)) (v ? next.set(k, v) : next.delete(k));
    setSearchParams(next, { replace: true });
  };

  const eventOptions = useMemo(() => [...(events.data || [])].sort((a, b) => String(b.start_date || "").localeCompare(String(a.start_date || ""))), [events.data]);
  const currentEvent = eventOptions.find((e) => e.id === eventId);

  // Default to the next or most recent event so the page is useful on arrival.
  useEffect(() => {
    if (eventId || !eventOptions.length) return;
    const now = Date.now();
    const upcoming = [...eventOptions].reverse().find((e) => new Date(e.end_date || e.start_date).getTime() >= now);
    const pick = upcoming || eventOptions[0];
    setParam({ eventId: pick.id, eventType: pick.type });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, eventOptions]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["print-stations"] });
  const withBusy = async (id, name, fn) => {
    setBusy((b) => ({ ...b, [id]: name }));
    try { await fn(); } finally { setBusy((b) => ({ ...b, [id]: null })); }
  };

  const toggle = (station) => withBusy(station.id, "toggle", async () => {
    try {
      await printStationsAdminApi.post("station-save", { id: station.id, enabled: !station.enabled });
      toast({ title: station.enabled ? `${station.name} disabled` : `${station.name} enabled` });
      refresh();
    } catch (err) {
      toast({ title: "Could not update the station", description: err.message, variant: "destructive" });
    }
  });

  const testPrint = (station) => withBusy(station.id, "test", async () => {
    try {
      const requestId = globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
      const { job } = await printStationsAdminApi.post("test-print", { stationId: station.id, requestId });
      toast({ title: "Test print sent", description: `Job #${job.jobNumber} queued at ${station.name}.` });
      refresh();
    } catch (err) {
      toast({ title: "Test print failed", description: err.message, variant: "destructive" });
    }
  });

  const notInstalled = [events.error, stations.error, hubs.error].some((e) => e?.code === "NOT_INSTALLED");
  const stationList = stations.data || [];
  const problems = stationList.filter((s) => s.enabled && (!s.printHubId || s.hubStatus === "offline" || s.failedCount > 0)).length;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to={createPageUrl("EventCheckInDashboard")} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
            <ArrowLeft className="h-3 w-3" /> Event Check-In
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-semibold" data-testid="text-page-title"><Printer className="h-6 w-6" /> Print Stations</h1>
          <p className="text-sm text-muted-foreground">Badge printers for each event's registration desks.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setPairOpen(true)} data-testid="button-pair-hub"><Link2 className="h-4 w-4" /> Add Print Hub</Button>
          <Button onClick={() => setEditor({ station: null })} disabled={!eventId} data-testid="button-add-station"><Plus className="h-4 w-4" /> Add station</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="print-event" className="text-sm font-medium">Event</label>
        <select
          id="print-event"
          className="h-10 min-w-[16rem] max-w-full rounded-md border border-input bg-background px-3 text-sm"
          value={eventId}
          onChange={(e) => {
            const ev = eventOptions.find((x) => x.id === e.target.value);
            setParam({ eventId: e.target.value, eventType: ev?.type || "simple" });
            setQueueStationId(null);
          }}
          data-testid="select-print-event"
        >
          {!eventId && <option value="">Choose an event…</option>}
          {eventId && !currentEvent && <option value={eventId}>Selected event</option>}
          {eventOptions.map((e) => (
            <option key={`${e.type}-${e.id}`} value={e.id}>
              {e.title}{e.start_date ? ` · ${new Date(e.start_date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}{e.type === "complex" ? " (multi-session)" : ""}
            </option>
          ))}
        </select>
        {events.isLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </div>
      {events.error && events.error.code !== "NOT_INSTALLED" && (
        <p className="text-sm text-destructive" data-testid="text-events-error">Could not load events: {events.error.message}</p>
      )}
      {!events.isLoading && !events.error && !eventOptions.length && (
        <p className="text-sm text-muted-foreground" data-testid="text-no-events">No in-person events yet. Create an event to add Print Stations.</p>
      )}

      {notInstalled && (
        <Card><CardContent className="p-6 text-sm text-muted-foreground" data-testid="text-not-installed">
          Badge printing has not been switched on for this site yet. Ask the platform owner to enable it.
        </CardContent></Card>
      )}

      {!notInstalled && eventId && (
        <Tabs value={tab} onValueChange={(v) => setParam({ tab: v === "stations" ? null : v })}>
          <TabsList>
            <TabsTrigger value="stations" data-testid="tab-stations">Stations{problems ? ` (${problems} need attention)` : ""}</TabsTrigger>
            <TabsTrigger value="queue" data-testid="tab-queue">Queue</TabsTrigger>
            <TabsTrigger value="report" data-testid="tab-report">Report</TabsTrigger>
            <TabsTrigger value="hubs" data-testid="tab-hubs">Hubs</TabsTrigger>
          </TabsList>

          <TabsContent value="stations" className="space-y-3">
            {stations.isLoading && <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin" /></div>}
            {stations.error && !notInstalled && <p className="text-sm text-destructive">{stations.error.message}</p>}
            {!stations.isLoading && !stations.error && !stationList.length && (
              <Card><CardContent className="space-y-3 p-8 text-center" data-testid="text-no-stations">
                <p className="text-muted-foreground">No Print Stations for this event yet.</p>
                <Button onClick={() => setEditor({ station: null })}><Plus className="h-4 w-4" /> Add the first station</Button>
              </CardContent></Card>
            )}
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="grid-stations">
              {[...stationList].sort((a, b) => Number(b.enabled) - Number(a.enabled)).map((station) => (
                <StationCard
                  key={station.id}
                  station={station}
                  busy={busy[station.id]}
                  onEdit={() => setEditor({ station })}
                  onToggle={() => toggle(station)}
                  onTestPrint={() => testPrint(station)}
                  onQueue={() => { setQueueStationId(station.id); setParam({ tab: "queue" }); }}
                  onQr={() => setQrStation(station)}
                />
              ))}
            </div>
            {stations.dataUpdatedAt > 0 && (
              <p className="text-xs text-muted-foreground">Updates automatically · last checked {relativeTime(stations.dataUpdatedAt)}</p>
            )}
          </TabsContent>

          <TabsContent value="queue">
            <PrintQueue eventType={eventType} eventId={eventId} stations={stationList} stationId={queueStationId}
              onStationChange={setQueueStationId} onOpenJob={setOpenJobId} />
          </TabsContent>

          <TabsContent value="report">
            <PrintReport eventType={eventType} eventId={eventId} onOpenJob={setOpenJobId} />
          </TabsContent>

          <TabsContent value="hubs">
            <Card><CardContent className="space-y-2 pt-4">
              {hubs.isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              {!hubs.isLoading && !(hubs.data || []).length && <p className="text-sm text-muted-foreground">No Print Hubs paired yet.</p>}
              <div className="divide-y rounded-md border empty:hidden" data-testid="list-hubs">
                {(hubs.data || []).map((hub) => (
                  <div key={hub.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm" data-testid={`row-hub-${hub.id}`}>
                    <div className="min-w-0">
                      <div className="font-medium">{hub.name || hub.hubCode} <span className="font-mono text-xs text-muted-foreground">{hub.hubCode}</span></div>
                      <div className="text-xs text-muted-foreground">
                        {hub.station ? `Station: ${hub.station.name}` : "Not assigned to a station"}
                        {hub.printerName ? ` · ${hub.printerName}` : ""}{hub.softwareVersion ? ` · v${hub.softwareVersion}` : ""}
                        {hub.credentialActive ? "" : " · access revoked"}
                      </div>
                    </div>
                    <HubStatusBadge status={hub.status} lastSeenAt={hub.lastHeartbeatAt} />
                  </div>
                ))}
              </div>
            </CardContent></Card>
          </TabsContent>
        </Tabs>
      )}

      <StationEditorDialog
        open={!!editor}
        onOpenChange={(o) => !o && setEditor(null)}
        station={editor?.station || null}
        eventType={eventType}
        eventId={eventId}
        hubs={hubs.data || []}
        templates={templates.data}
        onSaved={(s) => { toast({ title: `${s.name} saved` }); refresh(); }}
        onDeleted={(s) => { toast({ title: `${s.name} deleted` }); refresh(); }}
      />
      <PairHubDialog open={pairOpen} onOpenChange={setPairOpen}
        onPaired={(hub) => { toast({ title: "Print Hub paired", description: `${hub.name || hub.hubCode} can now be assigned to a station.` }); refresh(); }} />
      <DeskQrDialog station={qrStation} open={!!qrStation} onOpenChange={(o) => !o && setQrStation(null)} />
      <JobDetailDialog jobId={openJobId} onOpenChange={() => setOpenJobId(null)} stations={stationList} />
    </div>
  );
}
