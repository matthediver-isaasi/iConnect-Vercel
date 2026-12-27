import { SampleMark } from "@/components/common/useSampleRecords";
import { useEffect, useState, useCallback, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/components/ui/use-toast";
import MultiSelectFilter from "@/components/MultiSelectFilter";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { useRealtimeSubscription } from "@/hooks/useRealtimeSubscription";
import { apiRequest } from "@/lib/queryClient";
import { getFlagColorClasses } from "@/lib/flagColors";
import { createPageUrl } from "@/utils";
import { usePrintStationSelection } from "@/hooks/usePrintStationSelection";
import { checkinPrintApi, isJobPending, normalizePrintJob } from "@/lib/printStations";
import { JobStatusBadge } from "@/components/print-stations/JobStatusBadge";
import ReprintDialog from "@/components/print-stations/ReprintDialog";
import AttendeeCheckInQrDialog from "@/components/events/AttendeeCheckInQrDialog";
import { AttendeeBadgeEditor, BadgeCapabilityNotice, ManualBadgeManager } from "@/components/events/AttendeeBadgeTools";
import EventCheckInEventPicker from "@/components/events/EventCheckInEventPicker";
import { Link } from "react-router-dom";
import { CheckCircle2, UserMinus, Search, Loader2, Users, ChevronLeft, ChevronRight, Circle, Mic, Star, Flag, UserPlus, Tag, Printer, RotateCcw, QrCode, Pencil } from "lucide-react";

const BADGE_REFRESH_MS = 4000;
const BADGE_REFRESH_LIVE_MS = 30000;

const PAGE_SIZE = 25;
const NO_TICKET_TYPE = "__none__";

function formatDate(value) {
  if (!value) return "";
  try {
    return new Date(value).toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return value;
  }
}

function getInitials(first, last, email) {
  const a = (first || "").trim();
  const b = (last || "").trim();
  if (a || b) return `${a.charAt(0)}${b.charAt(0)}`.toUpperCase() || "?";
  return (email || "?").charAt(0).toUpperCase();
}

export default function EventCheckInDashboard() {
  const { toast } = useToast();
  const { isFeatureExcluded, isAccessReady, memberInfo } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  const tenantId = memberInfo?.tenant_id;

  const [events, setEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState("");
  const [selectedEventType, setSelectedEventType] = useState("simple");
  const [scanOptions, setScanOptions] = useState(null);
  const [scanOptionsStatus, setScanOptionsStatus] = useState("idle");
  const [scanOptionsAttempt, setScanOptionsAttempt] = useState(0);
  const [scanMode, setScanMode] = useState("arrival");
  const [scanSessionId, setScanSessionId] = useState("");
  const scanOptionsSeq = useRef(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all"); // "all" | "checked-in" | "not-checked-in"
  const [page, setPage] = useState(1);
  const [trackFilter, setTrackFilter] = useState("all");
  const [sessionFilter, setSessionFilter] = useState("all");
  const [ticketTypeFilter, setTicketTypeFilter] = useState([]);
  const [buddyFilter, setBuddyFilter] = useState("all");
  const [badgeFilter, setBadgeFilter] = useState("all");
  const [speakerFilter, setSpeakerFilter] = useState("all");
  const [busyToken, setBusyToken] = useState(null);
  const [deregisterTarget, setDeregisterTarget] = useState(null);
  const [deregisterReason, setDeregisterReason] = useState("");
  const [reprintTarget, setReprintTarget] = useState(null);
  const [printBusyToken, setPrintBusyToken] = useState(null);
  const [qrTarget, setQrTarget] = useState(null);
  const [badgeCapability, setBadgeCapability] = useState("loading");
  const [badgeCapabilityAttempt, setBadgeCapabilityAttempt] = useState(0);
  const [badgeEditTarget, setBadgeEditTarget] = useState(null);
  const capabilitySeq = useRef(0);
  const dashboardRequestSeq = useRef(0);
  const dashboardScope = `${tenantId || ""}:${selectedEventType}:${selectedEventId}:${scanMode}:${scanSessionId}:${trackFilter}:${sessionFilter}`;
  const dashboardScopeRef = useRef(dashboardScope);
  dashboardScopeRef.current = dashboardScope;
  useEffect(() => () => { dashboardRequestSeq.current += 1; }, []);

  useEffect(() => {
    setBadgeEditTarget(null);
    if (!selectedEventId) {
      setBadgeCapability("loading");
      return;
    }
    const seq = ++capabilitySeq.current;
    setBadgeCapability("loading");
    const params = new URLSearchParams({ action: "badge-capabilities", eventId: selectedEventId, eventType: selectedEventType });
    apiRequest("GET", `/api/admin/event-checkin?${params.toString()}`).then((response) => {
      if (seq === capabilitySeq.current) {
        const ready = response.data?.attendeeBadgesV1 === true && response.data?.canManage === true;
        setBadgeCapability(ready ? "ready" : "unavailable");
      }
    }).catch(() => {
      if (seq === capabilitySeq.current) setBadgeCapability({ error: true });
    });
    return () => { capabilitySeq.current += 1; };
  }, [selectedEventId, selectedEventType, badgeCapabilityAttempt]);

  useEffect(() => {
    const seq = ++scanOptionsSeq.current;
    setScanOptions(null);
    setScanMode("arrival");
    setScanSessionId("");
    if (!selectedEventId) {
      setScanOptionsStatus("idle");
      return () => { scanOptionsSeq.current += 1; };
    }
    setScanOptionsStatus("loading");
    setData(null);
    const params = new URLSearchParams({
      action: "scan-options",
      eventId: selectedEventId,
      eventType: selectedEventType,
    });
    apiRequest("GET", `/api/admin/event-checkin?${params.toString()}`).then((response) => {
      if (seq === scanOptionsSeq.current
        && response.data?.bookingQrV1 === true
        && response.data?.event?.id === selectedEventId
        && response.data?.event?.type === selectedEventType) {
        setScanOptions({ ...response.data, _tenantId: tenantId || null });
        setScanOptionsStatus("ready");
      } else if (seq === scanOptionsSeq.current && response.data?.bookingQrV1 === false) {
        setScanOptions(null);
        setScanOptionsStatus("legacy");
      } else if (seq === scanOptionsSeq.current) {
        setScanOptionsStatus("error");
      }
    }).catch(() => {
      // Older servers intentionally keep the established check-in flow.
      if (seq === scanOptionsSeq.current) {
        setScanOptions(null);
        setScanOptionsStatus("error");
      }
    });
    return () => { scanOptionsSeq.current += 1; };
  }, [selectedEventId, selectedEventType, tenantId, scanOptionsAttempt]);

  useEffect(() => {
    setQrTarget(null);
  }, [selectedEventId, selectedEventType, trackFilter, sessionFilter]);

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded("page_EventCheckInDashboard")) {
        window.location.href = createPageUrl("Dashboard");
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  const loadEvents = useCallback(async () => {
    try {
      const res = await apiRequest("GET", "/api/admin/event-checkin?action=events");
      setEvents(res.data || []);
    } catch (err) {
      toast({ title: "Failed to load events", description: err.message, variant: "destructive" });
    }
  }, [toast]);

  useEffect(() => {
    if (accessChecked) loadEvents();
  }, [accessChecked, loadEvents]);

  const loadDashboard = useCallback(async ({ background = true, quiet = false } = {}) => {
    if (!selectedEventId || !["ready", "legacy"].includes(scanOptionsStatus)) return;
    const seq = ++dashboardRequestSeq.current;
    const scope = dashboardScope;
    if (!background) setLoading(true);
    try {
      const params = new URLSearchParams({
        eventId: selectedEventId,
        eventType: selectedEventType,
      });
      if (scanOptionsStatus === "ready") {
        params.set("scanMode", scanMode);
        if (scanMode === "session" && scanSessionId) params.set("sessionId", scanSessionId);
      }
      if (trackFilter !== "all") params.set("trackId", trackFilter);
      if (scanOptionsStatus !== "ready" && sessionFilter !== "all") params.set("sessionId", sessionFilter);
      const res = await apiRequest("GET", `/api/admin/event-checkin?${params.toString()}`);
      if (seq === dashboardRequestSeq.current && scope === dashboardScopeRef.current) setData(res.data);
    } catch (err) {
      if (!quiet && seq === dashboardRequestSeq.current && scope === dashboardScopeRef.current) {
        toast({ title: "Failed to load attendees", description: err.message, variant: "destructive" });
      }
    } finally {
      if (seq === dashboardRequestSeq.current && scope === dashboardScopeRef.current) setLoading(false);
    }
  }, [selectedEventId, selectedEventType, trackFilter, sessionFilter, scanOptionsStatus, scanMode, scanSessionId, dashboardScope, toast]);

  useEffect(() => {
    if (selectedEventId && ["ready", "legacy"].includes(scanOptionsStatus)
      && (scanOptionsStatus !== "ready" || scanMode !== "session" || scanSessionId)) {
      loadDashboard({ background: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEventId, selectedEventType, trackFilter, sessionFilter, scanOptionsStatus, scanMode, scanSessionId, tenantId]);

  useEffect(() => {
    if (!selectedEventId || scanOptionsStatus !== "ready" || scanMode !== "arrival") return undefined;
    const poll = () => {
      if (document.visibilityState === "visible") loadDashboard({ quiet: true });
    };
    const timer = setInterval(poll, 5000);
    return () => clearInterval(timer);
  }, [selectedEventId, scanOptionsStatus, scanMode, loadDashboard]);

  // Reset to the first page whenever the view or search changes.
  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, trackFilter, sessionFilter, scanMode, scanSessionId, ticketTypeFilter, buddyFilter, badgeFilter, speakerFilter, selectedEventId]);

  // Keep the page in range if the list shrinks (e.g. after a deregister or a
  // realtime update reduces how many rows match the current filters).
  const matchingCount = (data?.attendees || []).filter((a) => {
    if (statusFilter === "checked-in" && !a.checked_in_at) return false;
    if (statusFilter === "not-checked-in" && !!a.checked_in_at) return false;
    if (ticketTypeFilter.length > 0 && !ticketTypeFilter.includes(a.ticket_class_name || NO_TICKET_TYPE)) return false;
    if (buddyFilter !== "all" && !!a.buddy !== (buddyFilter === "yes")) return false;
    if (badgeFilter !== "all" && (a.badge !== false) !== (badgeFilter === "yes")) return false;
    if (speakerFilter !== "all" && !!a.isSpeaker !== (speakerFilter === "yes")) return false;
    if (!search.trim()) return true;
    const t = search.trim().toLowerCase();
    return [a.first_name, a.last_name, a.email, a.booking_reference, a.session_title]
      .filter(Boolean)
      .some((v) => v.toLowerCase().includes(t));
  }).length;
  useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(matchingCount / PAGE_SIZE));
    setPage((p) => Math.min(p, maxPage));
  }, [matchingCount]);

  // Live updates: refresh the attendee list/counts as scans (and un-scans)
  // happen anywhere, scoped to this tenant and the selected event. The hook
  // tears down + re-subscribes automatically when the selected event changes.
  useRealtimeSubscription("booking", [], {
    enabled: !!tenantId && !!selectedEventId && selectedEventType === "simple",
    tenantId,
    predicate: (payload) => {
      const row = payload?.new || payload?.old || {};
      return row.event_id === selectedEventId;
    },
    onEvent: () => loadDashboard(),
  });

  useRealtimeSubscription("complex_event_session_checkin", [], {
    enabled: !!tenantId && !!selectedEventId && selectedEventType === "complex",
    tenantId,
    predicate: (payload) => {
      const row = payload?.new || payload?.old || {};
      return row.complex_event_id === selectedEventId;
    },
    onEvent: () => loadDashboard(),
  });

  // Badge printing for the selected event (stations + this device's station).
  // Print-job changes for this event arrive over live print updates.
  const refreshBadgesRef = useRef(null);
  const printing = usePrintStationSelection({
    tenantId,
    eventType: selectedEventId ? selectedEventType : null,
    eventId: selectedEventId || null,
    onJobSignal: () => refreshBadgesRef.current?.(),
  });
  const printEnabled = !!printing.config?.settings.enabled;
  const printStations = printing.config?.stations || [];

  // Quietly reload the list (badge status) without the loading state. Live
  // print updates trigger this on every job change; while any badge is still
  // waiting or printing, polling remains as the fallback (slowly while live).
  const refreshBadges = useCallback(async () => {
    await loadDashboard({ quiet: true });
  }, [loadDashboard]);
  refreshBadgesRef.current = refreshBadges;

  const hasPendingBadge = (data?.attendees || []).some((a) => isJobPending(normalizePrintJob(a.badgeJob)));
  useEffect(() => {
    if (!hasPendingBadge || !selectedEventId) return undefined;
    const timer = setInterval(refreshBadges, printing.live ? BADGE_REFRESH_LIVE_MS : BADGE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [hasPendingBadge, selectedEventId, refreshBadges, printing.live]);

  const handlePrintBadge = async (attendee) => {
    const stationId = printing.station?.id || printStations[0]?.id;
    if (!stationId) {
      toast({ title: "No Print Station", description: "Add a Print Station for this event first.", variant: "destructive" });
      return;
    }
    setPrintBusyToken(attendee.token);
    try {
      await checkinPrintApi.printBadge(attendee.token, stationId);
      toast({ title: "Badge sent to the printer" });
      await loadDashboard();
    } catch (err) {
      toast({ title: "Badge not sent", description: err.message, variant: "destructive" });
    } finally {
      setPrintBusyToken(null);
    }
  };

  const handleReprint = async (input) => {
    if (!reprintTarget?.badgeJob) return;
    setPrintBusyToken(reprintTarget.token);
    try {
      await checkinPrintApi.reprint(reprintTarget.badgeJob.id, input);
      toast({ title: "Reprint sent to the printer" });
      setReprintTarget(null);
      await loadDashboard();
    } catch (err) {
      toast({ title: "Reprint failed", description: err.message, variant: "destructive" });
    } finally {
      setPrintBusyToken(null);
    }
  };

  const handleSelectEvent = (value) => {
    const ev = events.find((e) => e.id === value);
    setSelectedEventId(value);
    setSelectedEventType(ev?.type || "simple");
    setDeregisterTarget(null);
    setReprintTarget(null);
    setScanOptions(null);
    setScanOptionsStatus("loading");
    setScanMode("arrival");
    setScanSessionId("");
    setTrackFilter("all");
    setSessionFilter("all");
    setTicketTypeFilter([]);
    setBuddyFilter("all");
    setBadgeFilter("all");
    setSpeakerFilter("all");
    setSearch("");
    setStatusFilter("all");
    setPage(1);
    setData(null);
  };

  const handleMark = async (token) => {
    if (!["ready", "legacy"].includes(scanOptionsStatus)) return;
    if (scanOptionsStatus === "ready" && scanMode === "session" && !scanSessionId) return;
    const actionScope = dashboardScope;
    setBusyToken(token);
    try {
      const body = { action: "mark", token };
      if (scanOptionsStatus === "ready") {
        body.eventId = selectedEventId;
        body.eventType = selectedEventType;
        body.scanMode = scanMode;
        if (scanMode === "session") body.sessionId = scanSessionId;
      }
      await apiRequest("POST", "/api/admin/event-checkin", body);
      if (actionScope === dashboardScopeRef.current) await loadDashboard();
    } catch (err) {
      toast({ title: "Check-in failed", description: err.message, variant: "destructive" });
    } finally {
      setBusyToken(null);
    }
  };

  const openDeregister = (attendee) => {
    setDeregisterTarget(attendee);
    setDeregisterReason("");
  };

  const closeDeregister = () => {
    setDeregisterTarget(null);
    setDeregisterReason("");
  };

  const handleDeregister = async () => {
    if (!deregisterTarget) return;
    const token = deregisterTarget.token;
    const reason = deregisterReason.trim();
    if (!reason) {
      toast({ title: "A reason is required", description: "Please enter why you are deregistering this attendee.", variant: "destructive" });
      return;
    }
    if (!["ready", "legacy"].includes(scanOptionsStatus)) return;
    const actionScope = dashboardScope;
    setBusyToken(token);
    try {
      const body = { action: "undo", token, reason };
      if (scanOptionsStatus === "ready") {
        body.eventId = selectedEventId;
        body.eventType = selectedEventType;
        body.scanMode = scanMode;
        if (scanMode === "session") body.sessionId = scanSessionId;
      }
      await apiRequest("POST", "/api/admin/event-checkin", body);
      toast({ title: "Attendee deregistered", description: "Their check-in has been undone." });
      closeDeregister();
      if (actionScope === dashboardScopeRef.current) await loadDashboard();
    } catch (err) {
      toast({ title: "Deregister failed", description: err.message, variant: "destructive" });
    } finally {
      setBusyToken(null);
    }
  };

  const deregisterName = deregisterTarget
    ? [deregisterTarget.first_name, deregisterTarget.last_name].filter(Boolean).join(" ") || deregisterTarget.email
    : "";

  if (!accessChecked) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  const allAttendees = data?.attendees || [];

  // Distinct ticket types present in the loaded attendee set, for the filter
  // options. Attendees without a ticket type are surfaced under a clear label.
  const ticketTypeOptions = (() => {
    const seen = new Set();
    const opts = [];
    for (const a of allAttendees) {
      const name = a.ticket_class_name || "";
      const value = name || NO_TICKET_TYPE;
      if (seen.has(value)) continue;
      seen.add(value);
      opts.push({ value, label: name || "No ticket type" });
    }
    return opts.sort((x, y) => x.label.localeCompare(y.label));
  })();

  const term = search.trim().toLowerCase();
  const filteredAttendees = allAttendees.filter((a) => {
    if (statusFilter === "checked-in" && !a.checked_in_at) return false;
    if (statusFilter === "not-checked-in" && !!a.checked_in_at) return false;
    if (ticketTypeFilter.length > 0 && !ticketTypeFilter.includes(a.ticket_class_name || NO_TICKET_TYPE)) return false;
    if (buddyFilter !== "all" && !!a.buddy !== (buddyFilter === "yes")) return false;
    if (badgeFilter !== "all" && (a.badge !== false) !== (badgeFilter === "yes")) return false;
    if (speakerFilter !== "all" && !!a.isSpeaker !== (speakerFilter === "yes")) return false;
    if (!term) return true;
    return [a.first_name, a.last_name, a.email, a.booking_reference, a.session_title]
      .filter(Boolean)
      .some((v) => v.toLowerCase().includes(term));
  });

  // Stats track the active filters, so they describe what is currently shown.
  const filteredAttendedCount = filteredAttendees.filter((a) => !!a.checked_in_at).length;
  const filteredTotalCount = filteredAttendees.length;
  const filteredRemaining = Math.max(0, filteredTotalCount - filteredAttendedCount);
  const filteredPct = filteredTotalCount
    ? (filteredAttendedCount / filteredTotalCount) * 100
    : 0;

  const totalFiltered = filteredAttendees.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const attendees = filteredAttendees.slice(pageStart, pageStart + PAGE_SIZE);
  const rangeStart = totalFiltered === 0 ? 0 : pageStart + 1;
  const rangeEnd = Math.min(pageStart + PAGE_SIZE, totalFiltered);

  return (
    <div className="max-w-5xl mx-auto p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold" data-testid="text-page-title">Event Check-In</h1>
          <p className="text-sm text-muted-foreground">Track attendance for in-person events at the door.</p>
        </div>
        {!isFeatureExcluded("events.print-stations") && (
          <Button asChild variant="outline" size="sm" data-testid="link-print-stations">
            <Link to={`${createPageUrl("PrintStations")}${selectedEventId ? `?eventType=${selectedEventType}&eventId=${selectedEventId}` : ""}`}>
              <Printer className="h-4 w-4" /> Print Stations
            </Link>
          </Button>
        )}
      </div>

      {/* Retain picker filters when returning without showing it above check-in. */}
      <div hidden={!!selectedEventId}>
        <EventCheckInEventPicker
          events={events}
          selectedEventId={selectedEventId}
          onSelect={handleSelectEvent}
        />
      </div>
      {selectedEventId && (
        <div className="space-y-2">
          <Button
            variant="link"
            className="h-auto px-0"
            onClick={() => {
              dashboardRequestSeq.current += 1;
              setSelectedEventId("");
              setScanOptionsStatus("idle");
              setData(null);
              setDeregisterTarget(null);
              setReprintTarget(null);
            }}
            data-testid="link-back-event-list"
          >
            <ChevronLeft className="h-4 w-4" /> Back to Event List
          </Button>
          <h2 className="text-xl font-semibold" data-testid="text-selected-event">
            {events.find((event) => event.id === selectedEventId && event.type === selectedEventType)?.title || "Event check-in"}<SampleMark id={selectedEventId} />
          </h2>
        </div>
      )}
      {selectedEventId && scanOptionsStatus === "loading" && (
        <div className="rounded-md border px-4 py-3 text-sm text-muted-foreground" role="status">
          Checking attendance options for this event…
        </div>
      )}
      {selectedEventId && scanOptionsStatus === "error" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100" role="alert" data-testid="scan-options-error">
          <span>Attendance context could not be verified. Check-in and attendance changes are disabled until retry succeeds.</span>
          <Button size="sm" variant="outline" onClick={() => setScanOptionsAttempt((attempt) => attempt + 1)} data-testid="button-retry-scan-options">
            Retry
          </Button>
        </div>
      )}
      {selectedEventId && scanOptions?.bookingQrV1 === true && (
        <Card data-testid="card-scan-context">
          <CardContent className="flex flex-wrap items-end gap-3 pt-5">
            <div className="min-w-[210px] space-y-1">
              <Label htmlFor="scan-mode">Attendance context</Label>
              <Select value={scanMode} onValueChange={(value) => {
                setScanMode(value);
                setDeregisterTarget(null);
                setData(null);
                setScanSessionId("");
              }}>
                <SelectTrigger id="scan-mode" data-testid="select-scan-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="arrival">General arrival</SelectItem>
                  {scanOptions.modes?.includes("session") && <SelectItem value="session">Session check-in</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            {scanMode === "session" && (
              <div className="min-w-[240px] space-y-1">
                <Label htmlFor="scan-session">Session</Label>
                <Select value={scanSessionId} onValueChange={(value) => {
                  setScanSessionId(value);
                  setDeregisterTarget(null);
                  setData(null);
                }}>
                  <SelectTrigger id="scan-session" data-testid="select-scan-session">
                    <SelectValue placeholder="Choose a session" />
                  </SelectTrigger>
                  <SelectContent>
                    {(scanOptions.sessions || []).map((session) => (
                      <SelectItem key={session.id} value={session.id}>{session.title}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <p className="pb-2 text-sm text-muted-foreground" role="status">
              {scanMode === "session"
                ? (scanOptions.sessions || []).find((session) => session.id === scanSessionId)?.title
                  ? `Attendance and counts for ${(scanOptions.sessions || []).find((session) => session.id === scanSessionId).title}`
                  : "Choose a session before checking anyone in."
                : "Attendance and counts reflect general event arrival."}
            </p>
          </CardContent>
        </Card>
      )}
      {data && <Card>
        <CardContent className="space-y-4 pt-6">
          {data && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-md border bg-green-50 px-3 py-2 dark:bg-green-950/30 dark:border-green-900" data-testid="stat-attended">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-green-700 dark:text-green-300">
                    <CheckCircle2 className="h-3.5 w-3.5" /> {scanMode === "session" ? "Checked into session" : "Checked in"}
                  </div>
                  <div className="mt-0.5 text-2xl font-semibold tabular-nums text-green-700 dark:text-green-200">
                    {filteredAttendedCount}
                  </div>
                </div>
                <div className="rounded-md border px-3 py-2" data-testid="stat-registered">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Users className="h-3.5 w-3.5" /> Registered
                  </div>
                  <div className="mt-0.5 text-2xl font-semibold tabular-nums">
                    {filteredTotalCount}
                  </div>
                </div>
                <div className="col-span-2 rounded-md border px-3 py-2 sm:col-span-1" data-testid="stat-remaining">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Circle className="h-3.5 w-3.5" /> {scanMode === "session" ? "Remaining in session" : "Yet to arrive"}
                  </div>
                  <div className="mt-0.5 text-2xl font-semibold tabular-nums">
                    {filteredRemaining}
                  </div>
                </div>
              </div>
              <div className="space-y-1">
                <Progress
                  value={filteredPct}
                  className="h-2"
                  data-testid="progress-attendance"
                />
                <p className="text-xs text-muted-foreground">
                  {filteredTotalCount
                    ? `${Math.round(filteredPct)}% of registrants ${scanMode === "session" ? "checked into this session" : "checked in"}`
                    : "No registrants yet"}
                </p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>}

      {selectedEventId && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Attendees</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-8"
                  placeholder="Search name, email or reference"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  data-testid="input-search"
                />
              </div>

              <div className="flex items-center gap-1 rounded-md border p-1" role="group" aria-label="Filter attendees">
                <Button
                  size="sm"
                  variant={statusFilter === "all" ? "secondary" : "ghost"}
                  onClick={() => setStatusFilter("all")}
                  data-testid="button-filter-all"
                >
                  All registrants
                </Button>
                <Button
                  size="sm"
                  variant={statusFilter === "checked-in" ? "secondary" : "ghost"}
                  onClick={() => setStatusFilter("checked-in")}
                  data-testid="button-filter-checked-in"
                >
                  Checked in
                </Button>
                <Button
                  size="sm"
                  variant={statusFilter === "not-checked-in" ? "secondary" : "ghost"}
                  onClick={() => setStatusFilter("not-checked-in")}
                  data-testid="button-filter-not-checked-in"
                >
                  Not checked in
                </Button>
              </div>

              {selectedEventType === "complex" && data?.tracks?.length > 0 && (
                <Select value={trackFilter} onValueChange={setTrackFilter}>
                  <SelectTrigger className="w-[180px]" data-testid="select-track">
                    <SelectValue placeholder="All tracks" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All tracks</SelectItem>
                    {data.tracks.map((t) => (
                      <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              {scanOptionsStatus !== "ready" && selectedEventType === "complex" && data?.sessions?.length > 0 && (
                <Select value={sessionFilter} onValueChange={setSessionFilter}>
                  <SelectTrigger className="w-[200px]" data-testid="select-session">
                    <SelectValue placeholder="All sessions" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All sessions</SelectItem>
                    {data.sessions.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.title}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              <Select value={buddyFilter} onValueChange={setBuddyFilter}>
                <SelectTrigger className="w-[160px]" data-testid="select-buddy">
                  <SelectValue placeholder="Buddy" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All buddies</SelectItem>
                  <SelectItem value="yes">Has buddy</SelectItem>
                  <SelectItem value="no">No buddy</SelectItem>
                </SelectContent>
              </Select>

              <Select value={badgeFilter} onValueChange={setBadgeFilter}>
                <SelectTrigger className="w-[160px]" data-testid="select-badge">
                  <SelectValue placeholder="Badge" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All badges</SelectItem>
                  <SelectItem value="yes">Badge required</SelectItem>
                  <SelectItem value="no">No badge</SelectItem>
                </SelectContent>
              </Select>

              <Select value={speakerFilter} onValueChange={setSpeakerFilter}>
                <SelectTrigger className="w-[160px]" data-testid="select-speaker">
                  <SelectValue placeholder="Speaker" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All speakers</SelectItem>
                  <SelectItem value="yes">Speaker</SelectItem>
                  <SelectItem value="no">Not speaker</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {ticketTypeOptions.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <MultiSelectFilter
                  options={ticketTypeOptions}
                  selected={ticketTypeFilter}
                  onChange={setTicketTypeFilter}
                  placeholder="All ticket types"
                  className="w-full"
                  data-testid="select-ticket-type"
                />
              </div>
            )}

            {loading ? (
              <div className="flex items-center justify-center py-10 text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : attendees.length === 0 ? (
              <div className="text-center text-sm text-muted-foreground py-10" data-testid="text-empty">
                No attendees found.
              </div>
            ) : (
              <div className="space-y-2">
                {attendees.map((a) => (
                  <div
                    key={a.token || `${a.bookingId}-${a.sessionId || ""}`}
                    className={`grid min-w-0 grid-cols-1 items-center gap-3 rounded-md border p-3 transition-colors lg:grid-cols-[minmax(0,1fr)_auto] ${
                      a.checked_in_at
                        ? "border-green-200 bg-green-50 dark:border-green-900 dark:bg-green-950/30"
                        : "bg-card"
                    }`}
                    data-testid={`row-attendee-${a.token}`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar className="h-9 w-9 shrink-0">
                        {a.profile_photo_url && (
                          <AvatarImage
                            src={a.profile_photo_url}
                            alt={[a.first_name, a.last_name].filter(Boolean).join(" ") || a.email}
                            data-testid={`img-attendee-${a.token}`}
                          />
                        )}
                        <AvatarFallback
                          className={
                            a.checked_in_at
                              ? "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-100"
                              : "bg-muted text-muted-foreground"
                          }
                        >
                          {getInitials(a.first_name, a.last_name, a.email)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate" title={[a.first_name, a.last_name].filter(Boolean).join(" ") || a.email}>
                          {[a.first_name, a.last_name].filter(Boolean).join(" ") || a.email}<SampleMark id={a.member_id} />
                        </div>
                        <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {a.email}
                          {a.booking_reference ? ` · ${a.booking_reference}` : ""}
                        </div>
                        {a.ticket_class_name && (
                          <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid={`text-ticket-${a.token}`}>
                            Ticket: {a.ticket_class_name}
                          </div>
                        )}
                        {(a.isSpeaker || a.designation || a.buddy || a.badge) && (
                          <div className="mt-1 flex flex-wrap items-center gap-1" data-testid={`indicators-${a.token}`}>
                            {a.badge && (
                              <Badge
                                variant="outline"
                                className="gap-1"
                                data-testid={`badge-badge-${a.token}`}
                              >
                                <Tag className="h-3 w-3" />
                                Badge
                              </Badge>
                            )}
                            {a.buddy && (
                              <Badge
                                className="gap-1 bg-secondary text-secondary-foreground"
                                data-testid={`badge-buddy-${a.token}`}
                              >
                                <UserPlus className="h-3 w-3" />
                                Buddy
                              </Badge>
                            )}
                            {a.isSpeaker && (
                              <Badge
                                className="gap-1 bg-primary text-primary-foreground"
                                data-testid={`badge-speaker-${a.token}`}
                              >
                                <Mic className="h-3 w-3" />
                                Speaker{a.speakerName ? ` · ${a.speakerName}` : ""}
                              </Badge>
                            )}
                            {a.designation && (
                              <Badge
                                className="gap-1 bg-accent text-accent-foreground"
                                data-testid={`badge-designation-${a.token}`}
                              >
                                <Star className="h-3 w-3" />
                                {a.designation}
                              </Badge>
                            )}
                          </div>
                        )}
                        {Array.isArray(a.flags) && a.flags.length > 0 && (
                          <div className="mt-1 flex flex-wrap items-center gap-1" data-testid={`flags-${a.token}`}>
                            {a.flags.map((flag) => (
                              <a
                                key={flag.field_id}
                                href={`/FormSubmission/${flag.form_submission_id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-testid={`badge-flag-${a.token}-${flag.field_id}`}
                              >
                                <Badge className={`gap-1 ${getFlagColorClasses(flag.color).surface}`}>
                                  <Flag className="h-3 w-3" />
                                  {flag.label}
                                </Badge>
                              </a>
                            ))}
                          </div>
                        )}
                        {selectedEventType === "complex" && (
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <span className="text-xs text-muted-foreground">{a.session_title}</span>
                            {a.track_name && <Badge variant="secondary">{a.track_name}</Badge>}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 lg:max-w-xl" data-testid={`actions-attendee-${a.token}`}>
                      {printEnabled && a.badge !== false && (a.badgeJob || a.checked_in_at) && (
                        <div className="flex items-center gap-1" data-testid={`badge-print-${a.token}`}>
                          {a.badgeJob ? (
                            <JobStatusBadge status={a.badgeJob.status} prefix="Badge: " testId={`status-badge-print-${a.token}`} />
                          ) : (
                            <Badge variant="outline" className="text-muted-foreground" data-testid={`status-badge-print-${a.token}`}>Badge: not printed</Badge>
                          )}
                          {a.badgeJob && printing.config?.settings.allowReprints && !isJobPending(normalizePrintJob(a.badgeJob)) ? (
                            <Button size="sm" variant="outline" onClick={() => setReprintTarget(a)} disabled={printBusyToken === a.token}
                              data-testid={`button-reprint-badge-${a.token}`}>
                              {printBusyToken === a.token ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                              Reprint Badge
                            </Button>
                          ) : !a.badgeJob && a.checked_in_at ? (
                            <Button size="sm" variant="outline" onClick={() => handlePrintBadge(a)} disabled={printBusyToken === a.token || !printStations.length}
                              data-testid={`button-print-badge-${a.token}`}>
                              {printBusyToken === a.token ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
                              Print Badge
                            </Button>
                          ) : null}
                        </div>
                      )}
                      {badgeCapability === "ready" && a.bookingId && (
                        <Button size="sm" variant="outline" onClick={() => setBadgeEditTarget(a)}
                          data-testid={`button-edit-attendee-badge-${a.bookingId}`}>
                          <Pencil className="h-4 w-4" />Edit attendee details
                        </Button>
                      )}
                      {a.checked_in_at ? (
                        <>
                          <Badge className="gap-1 border-green-200 bg-green-100 text-green-800 dark:border-green-800 dark:bg-green-900 dark:text-green-100">
                            <CheckCircle2 className="h-3 w-3" /> {formatDate(a.checked_in_at)}
                          </Badge>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openDeregister(a)}
                            disabled={busyToken === a.token}
                            data-testid={`button-deregister-${a.token}`}
                          >
                            {busyToken === a.token ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserMinus className="h-4 w-4" />}
                            Deregister
                          </Button>
                        </>
                      ) : (
                        <>
                          <Badge variant="outline" className="gap-1 text-muted-foreground">
                            <Circle className="h-3 w-3" /> Not checked in
                          </Badge>
                          <Button
                            size="sm"
                            onClick={() => handleMark(a.token)}
                            disabled={(!!busyToken && busyToken === a.token) || !a.token || !["ready", "legacy"].includes(scanOptionsStatus)}
                            data-testid={`button-checkin-${a.token}`}
                          >
                            {!!busyToken && busyToken === a.token ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                            Check in
                          </Button>
                        </>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setQrTarget(a)}
                        disabled={!a.token}
                        aria-label={`Show check-in QR code for ${[a.first_name, a.last_name].filter(Boolean).join(" ") || a.email || "attendee"}${a.session_title ? ` — ${a.session_title}` : ""}`}
                        title="Show check-in QR code"
                        data-testid={`button-checkin-qr-${a.token}`}
                      >
                        <QrCode className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!loading && totalFiltered > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <span className="text-sm text-muted-foreground" data-testid="text-pagination-range">
                  Showing {rangeStart}–{rangeEnd} of {totalFiltered}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage <= 1}
                    data-testid="button-prev-page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </Button>
                  <span className="text-sm text-muted-foreground" data-testid="text-page-indicator">
                    Page {currentPage} of {totalPages}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={currentPage >= totalPages}
                    data-testid="button-next-page"
                  >
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {qrTarget && (
        <AttendeeCheckInQrDialog
          key={qrTarget.token}
          attendee={qrTarget}
          onClose={() => setQrTarget(null)}
        />
      )}

      {selectedEventId && badgeCapability === "ready" && (
        <ManualBadgeManager
          key={`manual-badges:${tenantId || "tenant"}:${selectedEventType}:${selectedEventId}`}
          tenantId={tenantId}
          eventId={selectedEventId}
          eventType={selectedEventType}
          stations={printStations}
          defaultStationId={printing.station?.id}
        />
      )}
      {selectedEventId && badgeCapability === "loading" && (
        <BadgeCapabilityNotice status={badgeCapability} />
      )}
      {selectedEventId && badgeCapability?.error && <BadgeCapabilityNotice status={badgeCapability} onRetry={() => setBadgeCapabilityAttempt((attempt) => attempt + 1)} />}
      <AttendeeBadgeEditor
        key={`attendee-editor:${tenantId || "tenant"}:${selectedEventType}:${selectedEventId}`}
        open={!!badgeEditTarget}
        onOpenChange={(open) => { if (!open) setBadgeEditTarget(null); }}
        eventId={selectedEventId}
        eventType={selectedEventType}
        attendee={badgeEditTarget}
        stationId={printing.station?.id || printStations[0]?.id}
        stations={printStations}
        tenantId={tenantId}
        onSaved={() => loadDashboard()}
      />

      <Dialog open={!!deregisterTarget} onOpenChange={(open) => { if (!open) closeDeregister(); }}>
        <DialogContent data-testid="dialog-deregister">
          <DialogHeader>
            <DialogTitle>Deregister attendee</DialogTitle>
            <DialogDescription>
              This undoes the check-in for{deregisterName ? ` ${deregisterName}` : " this attendee"} and returns them to
              "not checked in". It does not cancel their booking or trigger any refunds or emails.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="deregister-reason">Reason</Label>
            <Textarea
              id="deregister-reason"
              placeholder="e.g. Scanned in error / wrong ticket"
              value={deregisterReason}
              onChange={(e) => setDeregisterReason(e.target.value)}
              data-testid="input-deregister-reason"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeDeregister} data-testid="button-deregister-cancel">
              Cancel
            </Button>
            <Button
              onClick={handleDeregister}
              disabled={!deregisterReason.trim() || busyToken === deregisterTarget?.token || !["ready", "legacy"].includes(scanOptionsStatus)}
              data-testid="button-deregister-confirm"
            >
              {busyToken === deregisterTarget?.token ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <UserMinus className="h-4 w-4" />
              )}
              Deregister
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ReprintDialog
        open={!!reprintTarget}
        onOpenChange={(o) => !o && setReprintTarget(null)}
        attendeeName={reprintTarget ? [reprintTarget.first_name, reprintTarget.last_name].filter(Boolean).join(" ") || reprintTarget.email : ""}
        stations={printStations}
        defaultStationId={printing.station?.id || reprintTarget?.badgeJob?.stationId}
        onSubmit={handleReprint}
        busy={!!reprintTarget && printBusyToken === reprintTarget.token}
      />
    </div>
  );
}
