import { useEffect, useState, useCallback, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useToast } from "@/components/ui/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { getFlagColorClasses } from "@/lib/flagColors";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { usePrintStationSelection } from "@/hooks/usePrintStationSelection";
import {
  STATION_CODE_RE, checkinGate, checkinPrintApi, describeBadge, isJobPending, normalizeCheckinPrint, normalizePrintJob,
  readLastCheckinEvent, rememberLastCheckinEvent,
} from "@/lib/printStations";
import StationPanel from "@/components/print-stations/StationPanel";
import BadgeStatusPanel from "@/components/print-stations/BadgeStatusPanel";
import ReprintDialog from "@/components/print-stations/ReprintDialog";
import { CheckCircle2, XCircle, LogIn, Loader2, CalendarClock, MapPin, Ticket, Mic, Star, Utensils, AlertTriangle, Accessibility, Flag, FileText, UserPlus, Tag, Printer, QrCode } from "lucide-react";

// Badge status arrives over live print updates; polling is only the fallback.
const JOB_POLL_MS = 2000;
const JOB_POLL_LIVE_MS = 15000;

/** Keep the newer of two snapshots of the same job (responses can arrive out of order). */
function newerJob(current, next) {
  if (!next || !current || current.id !== next.id) return current;
  if (current.updatedAt && next.updatedAt && Date.parse(next.updatedAt) < Date.parse(current.updatedAt)) return current;
  return next;
}

function getInitials(first, last, email) {
  const a = (first || "").trim();
  const b = (last || "").trim();
  if (a || b) return `${a.charAt(0)}${b.charAt(0)}`.toUpperCase() || "?";
  return (email || "?").charAt(0).toUpperCase();
}

function formatDate(value) {
  if (!value) return "";
  try {
    return new Date(value).toLocaleString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return value;
  }
}

export default function EventCheckIn() {
  const { toast } = useToast();
  const { memberInfo } = useMemberAccess();
  const tenantId = memberInfo?.tenant_id || null;
  const [token, setToken] = useState(null);
  const [stationCode, setStationCode] = useState(null);
  const [state, setState] = useState("loading"); // loading | ok | idle | unauthenticated | denied | notfound | error
  const [resolved, setResolved] = useState(null);
  const [marking, setMarking] = useState(false);
  const [scanOptions, setScanOptions] = useState(null);
  const [scanOptionsStatus, setScanOptionsStatus] = useState("loading");
  const [scanOptionsAttempt, setScanOptionsAttempt] = useState(0);
  const [scanMode, setScanMode] = useState(null);
  const [scanSessionId, setScanSessionId] = useState("");

  // Event whose Print Stations this device uses: from the attendee code, a
  // scanned desk QR, or the last event this device checked people in for.
  const [eventCtx, setEventCtx] = useState(null);
  const [stationNotice, setStationNotice] = useState(null);
  const [justMarked, setJustMarked] = useState(false);
  const [printResult, setPrintResult] = useState(null);
  const [job, setJob] = useState(null);
  const [busyAction, setBusyAction] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reprintOpen, setReprintOpen] = useState(false);
  const pendingStationCode = useRef(null);
  const resolveSeq = useRef(0);
  const scanOptionsSeq = useRef(0);
  const initializedScanContext = useRef(null);
  const eventCtxRef = useRef(eventCtx);
  eventCtxRef.current = eventCtx;

  const jobRef = useRef(null);
  jobRef.current = job;
  const refreshJobFromSignal = useCallback(async (signals) => {
    const current = jobRef.current;
    if (!current || !signals.some((s) => s.kind === "resync" || s.print_job_id === current.id)) return;
    try {
      const next = await checkinPrintApi.job(current.id);
      if (next) setJob((j) => newerJob(j, next));
    } catch { /* the polling fallback will try again */ }
  }, []);
  const printing = usePrintStationSelection({
    tenantId, eventType: eventCtx?.eventType, eventId: eventCtx?.eventId, onJobSignal: refreshJobFromSignal,
  });
  const { config, station, selectStation } = printing;
  const scanContextAvailable = scanOptionsStatus === "ready"
    && scanOptions?.bookingQrV1 === true
    && scanOptions._tenantId === (tenantId || null)
    && scanOptions.event?.id === eventCtx?.eventId
    && scanOptions.event?.type === eventCtx?.eventType;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tok = (params.get("token") || "").trim();
    const code = (params.get("station") || "").trim();
    setToken(tok);
    setStationCode(code);
    if (!tok && !code) setState("idle");
  }, []);

  const loadToken = useCallback(async (tok, context = null) => {
    const seq = ++resolveSeq.current;
    setState("loading");
    try {
      const params = new URLSearchParams({ token: tok });
      if (context) {
        params.set("eventId", context.eventId);
        params.set("eventType", context.eventType);
        params.set("scanMode", context.scanMode);
        if (context.scanMode === "session") params.set("sessionId", context.sessionId);
      }
      const res = await apiRequest("GET", `/api/admin/event-checkin?${params.toString()}`);
      if (seq !== resolveSeq.current) return;
      setResolved(res.data);
      setJob(normalizePrintJob(res.data?.print?.latestJob));
      if (res.data?.event?.id && !eventCtxRef.current) {
        setEventCtx({ eventId: res.data.event.id, eventType: res.data.type === "complex" ? "complex" : "simple", title: res.data.event.title });
      }
      if (context) {
        setScanMode(context.scanMode);
        setScanSessionId(context.sessionId || "");
      }
      setState("ok");
    } catch (err) {
      if (seq !== resolveSeq.current) return;
      if (err.status === 401) setState("unauthenticated");
      else if (err.status === 403) setState("denied");
      else if (err.status === 404) setState("notfound");
      else setState("error");
    }
  }, []);

  useEffect(() => {
    setScanOptions(null);
    setScanOptionsStatus("loading");
    setScanMode(null);
    setScanSessionId("");
  }, [tenantId]);

  useEffect(() => {
    const seq = ++scanOptionsSeq.current;
    if (!token || !resolved) {
      setScanOptionsStatus("idle");
      return () => { scanOptionsSeq.current += 1; };
    }
    if (!eventCtx) {
      setScanOptionsStatus("error");
      return () => { scanOptionsSeq.current += 1; };
    }
    setScanOptionsStatus("loading");
    const params = new URLSearchParams({
      action: "scan-options",
      eventType: eventCtx.eventType,
      eventId: eventCtx.eventId,
    });
    apiRequest("GET", `/api/admin/event-checkin?${params.toString()}`).then((response) => {
      if (seq === scanOptionsSeq.current
        && response.data?.bookingQrV1 === true
        && response.data?.event?.id === eventCtx.eventId
        && response.data?.event?.type === eventCtx.eventType) {
        setScanOptions({ ...response.data, _tenantId: tenantId || null });
        setScanOptionsStatus("ready");
        const contextKey = `${tenantId || "tenant"}:${eventCtx.eventType}:${eventCtx.eventId}:${token}`;
        if (initializedScanContext.current !== contextKey) {
          initializedScanContext.current = contextKey;
          if (resolved.session?.id) {
            setScanMode("session");
            setScanSessionId(resolved.session.id);
            try {
              sessionStorage.setItem(`event-scan-context:${tenantId || "tenant"}:${eventCtx.eventType}:${eventCtx.eventId}`, JSON.stringify({ mode: "session", sessionId: resolved.session.id }));
            } catch { /* Session context remains in memory if browser storage is unavailable. */ }
          } else {
            let saved = null;
            try {
              saved = JSON.parse(sessionStorage.getItem(`event-scan-context:${tenantId || "tenant"}:${eventCtx.eventType}:${eventCtx.eventId}`) || "null");
            } catch { /* Keep the safe arrival default when storage is unavailable. */ }
            if (saved?.mode === "session") {
              setScanMode("session");
              setScanSessionId(saved.sessionId || "");
              if (saved.sessionId && response.data.sessions?.some((session) => session.id === saved.sessionId)) {
                loadToken(token, { ...eventCtx, scanMode: "session", sessionId: saved.sessionId });
              }
            } else {
              setScanMode("arrival");
              setScanSessionId("");
              if (resolved.scanContext?.mode !== "arrival") {
                loadToken(token, { ...eventCtx, scanMode: "arrival" });
              }
            }
          }
        }
      } else if (seq === scanOptionsSeq.current && response.data?.bookingQrV1 === false) {
        setScanOptions(null);
        setScanOptionsStatus("legacy");
      } else if (seq === scanOptionsSeq.current) {
        setScanOptions(null);
        setScanOptionsStatus("error");
      }
    }).catch(() => {
      if (seq === scanOptionsSeq.current) {
        setScanOptions(null);
        setScanOptionsStatus("error");
      }
    });
    return () => { scanOptionsSeq.current += 1; };
  }, [token, resolved, eventCtx, tenantId, loadToken, scanOptionsAttempt]);

  // Desk QR (?station=<code>): selects that station for this device. The
  // lookup runs with the staff session, so signed-out or unauthorised users
  // get the normal sign-in / permission response.
  const loadStationCode = useCallback(async (code) => {
    if (!STATION_CODE_RE.test(code)) {
      setStationNotice({ tone: "error", text: "This is not a valid Print Station code." });
      if (!token) setState("idle");
      return;
    }
    if (!token) setState("loading");
    try {
      const found = await checkinPrintApi.resolveStationQr(code);
      if (!found) throw Object.assign(new Error("Print Station not found"), { status: 404 });
      pendingStationCode.current = found.station;
      setEventCtx((prev) => prev && prev.eventId !== found.eventId && token ? prev : {
        eventId: found.eventId, eventType: found.eventType || "simple", title: found.eventTitle,
      });
      setStationNotice({ tone: "success", text: `${found.station.name} selected for this device.` });
      // Drop the station code from the address so a refresh doesn't re-select it.
      const params = new URLSearchParams(window.location.search);
      params.delete("station");
      const qs = params.toString();
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
      if (!token) setState("idle");
    } catch (err) {
      if (err.status === 401) setState("unauthenticated");
      else if (err.status === 403) setState("denied");
      else {
        setStationNotice({ tone: "error", text: err.status === 404 ? "This Print Station QR code was not recognised." : "Could not select the Print Station. Try scanning again." });
        if (!token) setState("idle");
      }
    }
  }, [token]);

  useEffect(() => {
    if (token === null) return;
    if (token) loadToken(token);
  }, [token, loadToken]);

  useEffect(() => {
    if (stationCode && token !== null) loadStationCode(stationCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stationCode, token]);

  // Without an attendee or desk code, reuse the event this device last used.
  useEffect(() => {
    if (state === "idle" && !eventCtx && tenantId) {
      const last = readLastCheckinEvent(tenantId);
      if (last) setEventCtx({ eventId: last.eventId, eventType: last.eventType, title: last.title });
    }
  }, [state, eventCtx, tenantId]);

  useEffect(() => {
    if (eventCtx && tenantId) rememberLastCheckinEvent(tenantId, eventCtx.eventType, eventCtx.eventId, eventCtx.title);
  }, [eventCtx, tenantId]);

  // Apply a scanned desk station once the event's station list is loaded.
  useEffect(() => {
    const scanned = pendingStationCode.current;
    if (!scanned || printing.state !== "ready") return;
    pendingStationCode.current = null;
    const match = config?.stations.find((s) => s.id === scanned.id);
    if (match) selectStation(match);
    else setStationNotice({ tone: "error", text: `${scanned.name} is not available for this event. Choose another station.` });
  }, [printing.state, config, selectStation]);

  // Fallback: poll the job until it reaches a final state (slowly while live).
  useEffect(() => {
    if (!isJobPending(job)) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const next = await checkinPrintApi.job(job.id);
        // Always a new object so the next tick is scheduled while still pending.
        if (!cancelled && next) setJob((j) => { const kept = newerJob(j, next); return kept ? { ...kept } : kept; });
      } catch {
        if (!cancelled) setJob((j) => (j ? { ...j } : j)); // try again on the next tick
      }
    }, printing.live ? JOB_POLL_LIVE_MS : JOB_POLL_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [job, printing.live]);

  const gate = scanContextAvailable && scanMode === "session" && scanSessionId
    ? "ok"
    : checkinGate({ state: printing.state === "idle" ? "ready" : printing.state, config, station });

  const handleMark = async () => {
    if (gate !== "ok") return;
    if (!["ready", "legacy"].includes(scanOptionsStatus)) return;
    if (scanOptionsStatus === "ready" && !scanContextAvailable) return;
    if (scanContextAvailable && scanMode === "session" && !scanSessionId) return;
    if (state !== "ok") return;
    const requestResolveSeq = resolveSeq.current;
    setMarking(true);
    try {
      const body = { action: "mark", token };
      if (scanOptionsStatus === "ready") {
        body.eventId = eventCtx.eventId;
        body.eventType = eventCtx.eventType;
        body.scanMode = scanMode || "arrival";
        if (body.scanMode === "session") body.sessionId = scanSessionId;
      }
      if (config?.settings.enabled && station) body.printStationId = station.id;
      const res = await apiRequest("POST", "/api/admin/event-checkin", body);
      if (requestResolveSeq !== resolveSeq.current) return;
      setResolved(res.data);
      setJustMarked(!res.alreadyCheckedIn);
      const print = normalizeCheckinPrint(res.print);
      setPrintResult(print);
      if (print?.job) setJob(print.job);
      if (res.alreadyCheckedIn) {
        toast({ title: "Already checked in", description: "This attendee was already marked as attended." });
      }
    } catch (err) {
      toast({ title: "Check-in failed", description: err.message, variant: "destructive" });
    } finally {
      setMarking(false);
    }
  };

  const runPrintAction = async (name, action) => {
    setBusyAction(name);
    try {
      const next = await action();
      if (next) {
        setJob(next);
        setPrintResult(null);
      }
      return true;
    } catch (err) {
      toast({ title: "Badge not sent", description: `${err.message} The attendee's check-in is unaffected.`, variant: "destructive" });
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetry = () => runPrintAction("retry", () => checkinPrintApi.retry(job.id, station?.id));
  const handlePrintNow = () => runPrintAction("print", () => checkinPrintApi.printBadge(token, station.id));
  const handleReprint = async (input) => {
    const ok = await runPrintAction("reprint", () => checkinPrintApi.reprint(job.id, input));
    if (ok) setReprintOpen(false);
  };

  const attendeeName = resolved
    ? [resolved.attendee?.first_name, resolved.attendee?.last_name].filter(Boolean).join(" ") || "Attendee"
    : "";
  const badgeView = state === "ok" && resolved
    ? describeBadge({ settings: config?.settings || null, print: printResult, job, station, checkedIn: !!resolved.alreadyCheckedIn || justMarked })
    : null;
  const stationPanel = eventCtx ? (
    <StationPanel
      eventTitle={eventCtx.title}
      printing={printing}
      pickerOpen={pickerOpen}
      onPickerOpenChange={setPickerOpen}
      notice={stationNotice}
      onDismissNotice={() => setStationNotice(null)}
    />
  ) : null;

  const loginUrl = `/Login?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`;

  return (
    <div className="min-h-[70vh] flex items-start justify-center p-4">
      <div className="w-full max-w-md mt-8 space-y-4">
        <div className="text-center space-y-1">
          <h1 className="text-xl font-semibold" data-testid="text-checkin-title">Event Check-In</h1>
          <p className="text-sm text-muted-foreground">Scan to mark attendance at the door.</p>
        </div>

        {state !== "unauthenticated" && state !== "denied" && stationPanel}

        {token && resolved && scanOptionsStatus === "loading" && (
          <div className="rounded-md border px-4 py-3 text-sm text-muted-foreground" role="status" data-testid="scan-options-loading">
            Verifying attendance context…
          </div>
        )}
        {token && resolved && scanOptionsStatus === "error" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100" role="alert" data-testid="scan-options-error">
            <span>Attendance context could not be verified. Marking attendance is disabled until retry succeeds.</span>
            <Button size="sm" variant="outline" onClick={() => setScanOptionsAttempt((attempt) => attempt + 1)} data-testid="button-retry-scan-options">
              Retry
            </Button>
          </div>
        )}

        {state === "idle" && (
          <Card data-testid="card-idle">
            <CardContent className="py-8 text-center space-y-2">
              <QrCode className="h-8 w-8 mx-auto text-muted-foreground" />
              <p className="text-sm text-muted-foreground" data-testid="text-idle">
                {eventCtx
                  ? "Scan an attendee's check-in QR code with this device's camera to check them in."
                  : "Scan a Print Station desk QR code or an attendee's check-in QR code to get started."}
              </p>
              {!eventCtx && stationNotice?.tone === "error" && (
                <p className="text-sm text-destructive" data-testid="text-station-error">{stationNotice.text}</p>
              )}
            </CardContent>
          </Card>
        )}

        {state === "loading" && (
          <Card>
            <CardContent className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" /> Loading…
            </CardContent>
          </Card>
        )}

        {state === "unauthenticated" && (
          <Card>
            <CardContent className="py-8 text-center space-y-4">
              <LogIn className="h-8 w-8 mx-auto text-muted-foreground" />
              <p className="text-sm text-muted-foreground">You need to sign in as staff to check attendees in.</p>
              <Button asChild data-testid="button-login">
                <a href={loginUrl}>Sign in to continue</a>
              </Button>
            </CardContent>
          </Card>
        )}

        {state === "denied" && (
          <Card>
            <CardContent className="py-8 text-center space-y-2">
              <XCircle className="h-8 w-8 mx-auto text-destructive" />
              <p className="text-sm text-muted-foreground" data-testid="text-denied">
                Your account does not have permission to check attendees in.
              </p>
            </CardContent>
          </Card>
        )}

        {state === "notfound" && (
          <Card>
            <CardContent className="py-8 text-center space-y-2">
              <XCircle className="h-8 w-8 mx-auto text-destructive" />
              <p className="text-sm text-muted-foreground" data-testid="text-invalid">
                This check-in code is invalid or has expired.
              </p>
            </CardContent>
          </Card>
        )}

        {state === "error" && (
          <Card>
            <CardContent className="py-8 text-center space-y-3">
              <XCircle className="h-8 w-8 mx-auto text-destructive" />
              <p className="text-sm text-muted-foreground">Something went wrong loading this code.</p>
              <Button
                variant="outline"
                onClick={() => token && loadToken(token, scanContextAvailable ? {
                  ...eventCtx,
                  scanMode: scanMode || "arrival",
                  sessionId: scanMode === "session" ? scanSessionId : undefined,
                } : null)}
                disabled={scanContextAvailable && scanMode === "session" && !scanSessionId}
                data-testid="button-retry"
              >
                Retry
              </Button>
            </CardContent>
          </Card>
        )}

        {state === "ok" && resolved && (
          <Card data-testid="card-attendee">
            <CardHeader className="space-y-3">
              {Array.isArray(resolved.flags) && resolved.flags.length > 0 && (
                <div className="space-y-2" data-testid="container-attendee-flags">
                  {resolved.flags.map((flag) => {
                    const flagColors = getFlagColorClasses(flag.color);
                    return (
                    <div
                      key={flag.field_id}
                      className={`flex items-center justify-between gap-2 rounded-md px-3 py-2 ${flagColors.surface}`}
                      data-testid={`banner-flag-${flag.field_id}`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Flag className="h-5 w-5 shrink-0" />
                        <span className="font-semibold truncate" data-testid={`text-flag-${flag.field_id}`}>{flag.label}</span>
                      </div>
                      {flag.form_submission_id && (
                        <Button
                          asChild
                          size="icon"
                          variant="outline"
                          className={`shrink-0 bg-background/20 ${flagColors.border}`}
                          data-testid={`button-view-flag-${flag.field_id}`}
                        >
                          <a
                            href={`/FormSubmission/${flag.form_submission_id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="View form submission"
                          >
                            <FileText className="h-4 w-4" />
                          </a>
                        </Button>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
              {(resolved.attendee?.isSpeaker || resolved.attendee?.designation || resolved.attendee?.buddy || resolved.attendee?.badge) && (
                <div className="space-y-2" data-testid="container-attendee-indicators">
                  {resolved.attendee?.badge && (
                    <div
                      className="flex items-center gap-2 rounded-md bg-secondary px-3 py-2 text-secondary-foreground"
                      data-testid="banner-badge"
                    >
                      <Tag className="h-5 w-5 shrink-0" />
                      <span className="font-semibold">Badge</span>
                    </div>
                  )}
                  {resolved.attendee?.buddy && (
                    <div
                      className="flex items-center gap-2 rounded-md bg-secondary px-3 py-2 text-secondary-foreground"
                      data-testid="banner-buddy"
                    >
                      <UserPlus className="h-5 w-5 shrink-0" />
                      <span className="font-semibold">Buddy</span>
                    </div>
                  )}
                  {resolved.attendee?.isSpeaker && (
                    <div
                      className="flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-primary-foreground"
                      data-testid="banner-speaker"
                    >
                      <Mic className="h-5 w-5 shrink-0" />
                      <span className="font-semibold">
                        Speaker{resolved.attendee?.speakerName ? ` · ${resolved.attendee.speakerName}` : ""}
                      </span>
                    </div>
                  )}
                  {resolved.attendee?.designation && (
                    <div
                      className="flex items-center gap-2 rounded-md bg-accent px-3 py-2 text-accent-foreground"
                      data-testid="banner-designation"
                    >
                      <Star className="h-5 w-5 shrink-0" />
                      <span className="font-semibold" data-testid="text-attendee-designation">{resolved.attendee.designation}</span>
                    </div>
                  )}
                </div>
              )}
              {(() => {
                const dietary = Array.isArray(resolved.attendee?.dietary_selections) ? resolved.attendee.dietary_selections.filter(Boolean) : [];
                const allergies = Array.isArray(resolved.attendee?.allergy_selections) ? resolved.attendee.allergy_selections.filter((a) => a && a.name) : [];
                const accessibility = Array.isArray(resolved.attendee?.accessibility_selections) ? resolved.attendee.accessibility_selections.filter(Boolean) : [];
                if (dietary.length === 0 && allergies.length === 0 && accessibility.length === 0) return null;
                return (
                  <div className="space-y-2" data-testid="container-attendee-options">
                    {dietary.length > 0 && (
                      <div className="flex items-start gap-2 rounded-md bg-warning px-3 py-2 text-warning-foreground" data-testid="banner-dietary">
                        <Utensils className="h-5 w-5 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold uppercase tracking-wide opacity-80">Dietary</div>
                          <div className="font-medium" data-testid="text-attendee-dietary">{dietary.join(", ")}</div>
                        </div>
                      </div>
                    )}
                    {allergies.length > 0 && (
                      <div className="flex items-start gap-2 rounded-md bg-destructive px-3 py-2 text-destructive-foreground" data-testid="banner-allergies">
                        <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold uppercase tracking-wide opacity-80">Allergies</div>
                          <div className="font-medium" data-testid="text-attendee-allergies">
                            {allergies.map((a) => a.severity ? `${a.name} (${a.severity})` : a.name).join(", ")}
                          </div>
                        </div>
                      </div>
                    )}
                    {accessibility.length > 0 && (
                      <div className="flex items-start gap-2 rounded-md bg-accent px-3 py-2 text-accent-foreground" data-testid="banner-accessibility">
                        <Accessibility className="h-5 w-5 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold uppercase tracking-wide opacity-80">Accessibility</div>
                          <div className="font-medium" data-testid="text-attendee-accessibility">{accessibility.join(", ")}</div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
              <CardTitle className="flex items-center gap-2">
                <Avatar className="h-9 w-9 shrink-0">
                  {resolved.attendee?.profile_photo_url && (
                    <AvatarImage
                      src={resolved.attendee.profile_photo_url}
                      alt=""
                      data-testid="img-attendee-avatar"
                    />
                  )}
                  <AvatarFallback className="bg-muted text-muted-foreground">
                    {getInitials(
                      resolved.attendee?.first_name,
                      resolved.attendee?.last_name,
                      resolved.attendee?.email
                    )}
                  </AvatarFallback>
                </Avatar>
                <span data-testid="text-attendee-name">
                  {[resolved.attendee?.first_name, resolved.attendee?.last_name].filter(Boolean).join(" ") || "Attendee"}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {scanContextAvailable && (
                <div className="rounded-md border bg-muted/30 p-3 space-y-3" data-testid="card-scan-context">
                  <div>
                    <div className="text-sm font-medium">Attendance context</div>
                    <p className="text-xs text-muted-foreground">
                      Choose exactly what this scan records. This selection stays active for the desk.
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Select
                      value={scanMode || "arrival"}
                      onValueChange={(value) => {
                        const key = `event-scan-context:${tenantId || "tenant"}:${eventCtx.eventType}:${eventCtx.eventId}`;
                        if (value === "arrival") {
                          setScanMode("arrival");
                          setScanSessionId("");
                          try { sessionStorage.setItem(key, JSON.stringify({ mode: "arrival", sessionId: null })); } catch { /* Optional persistence. */ }
                          loadToken(token, { ...eventCtx, scanMode: "arrival" });
                        } else {
                          resolveSeq.current += 1;
                          setScanMode("session");
                          setScanSessionId("");
                          try { sessionStorage.setItem(key, JSON.stringify({ mode: "session", sessionId: null })); } catch { /* Optional persistence. */ }
                        }
                      }}
                    >
                      <SelectTrigger aria-label="Attendance context" data-testid="select-scan-mode">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="arrival">General arrival</SelectItem>
                        {scanOptions.modes?.includes("session") && <SelectItem value="session">Session check-in</SelectItem>}
                      </SelectContent>
                    </Select>
                    {scanMode === "session" && (
                      <Select
                        value={scanSessionId}
                        onValueChange={(sessionId) => {
                          setScanSessionId(sessionId);
                          try {
                            sessionStorage.setItem(`event-scan-context:${tenantId || "tenant"}:${eventCtx.eventType}:${eventCtx.eventId}`, JSON.stringify({ mode: "session", sessionId }));
                          } catch { /* Optional persistence. */ }
                          loadToken(token, { ...eventCtx, scanMode: "session", sessionId });
                        }}
                      >
                        <SelectTrigger aria-label="Session" data-testid="select-scan-session">
                          <SelectValue placeholder="Choose a session" />
                        </SelectTrigger>
                        <SelectContent>
                          {resolved.session?.id && !scanOptions.sessions?.some((session) => session.id === resolved.session.id) && (
                            <SelectItem value={resolved.session.id}>{resolved.session.title} (original ticket context)</SelectItem>
                          )}
                          {(scanOptions.sessions || []).map((session) => (
                            <SelectItem key={session.id} value={session.id}>{session.title}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  {scanMode === "session" && !scanSessionId && (
                    <p className="text-sm text-muted-foreground" role="status">Choose a session before marking attendance.</p>
                  )}
                </div>
              )}
              <div className="space-y-2 text-sm">
                {resolved.attendee?.email && (
                  <div className="text-muted-foreground" data-testid="text-attendee-email">{resolved.attendee.email}</div>
                )}
                <div className="flex items-start gap-2">
                  <CalendarClock className="h-4 w-4 mt-0.5 text-muted-foreground" />
                  <div>
                    <div className="font-medium" data-testid="text-event-title">{resolved.event?.title}</div>
                    {resolved.event?.start_date && (
                      <div className="text-muted-foreground">{formatDate(resolved.event.start_date)}</div>
                    )}
                  </div>
                </div>
                {resolved.session && (
                  <div className="flex items-start gap-2">
                    <Ticket className="h-4 w-4 mt-0.5 text-muted-foreground" />
                    <div>
                      <div className="font-medium" data-testid="text-session-title">{resolved.session.title}</div>
                      {resolved.session.track_name && (
                        <Badge variant="secondary" className="mt-1">{resolved.session.track_name}</Badge>
                      )}
                    </div>
                  </div>
                )}
                {(resolved.session?.location || resolved.event?.location) && (
                  <div className="flex items-start gap-2">
                    <MapPin className="h-4 w-4 mt-0.5 text-muted-foreground" />
                    <div className="text-muted-foreground">{resolved.session?.location || resolved.event?.location}</div>
                  </div>
                )}
                {resolved.ticketClassName && (
                  <div className="text-muted-foreground">Ticket: {resolved.ticketClassName}</div>
                )}
              </div>

              {justMarked ? (
                <div className="rounded-md border-2 border-green-300 bg-green-50 p-4 text-center space-y-1 dark:border-green-800 dark:bg-green-950/30" role="status" data-testid="status-checked-in">
                  <CheckCircle2 className="h-7 w-7 mx-auto text-green-700 dark:text-green-400" />
                  <div className="text-xs font-semibold uppercase tracking-wide text-green-800/80 dark:text-green-100/80">Check-in</div>
                  <div className="font-semibold text-green-800 dark:text-green-100" data-testid="text-checkin-result">{attendeeName} checked in.</div>
                </div>
              ) : resolved.alreadyCheckedIn ? (
                <div className="rounded-md border border-green-200 bg-green-50 p-4 text-center space-y-1 dark:border-green-900 dark:bg-green-950/30" data-testid="status-already">
                  <CheckCircle2 className="h-6 w-6 mx-auto text-green-700 dark:text-green-400" />
                  <div className="font-medium text-green-800 dark:text-green-100">Already checked in</div>
                  {resolved.checkedInAt && (
                    <div className="text-xs text-muted-foreground">{formatDate(resolved.checkedInAt)}</div>
                  )}
                </div>
              ) : resolved.sessionEntitled === false ? (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-center space-y-1 dark:border-amber-900 dark:bg-amber-950/30" data-testid="status-not-entitled">
                  <div className="font-medium text-amber-800 dark:text-amber-100">Not valid for this session</div>
                  <div className="text-xs text-muted-foreground">This attendee's ticket does not cover this session's track or day.</div>
                </div>
              ) : (
                <div className="space-y-2">
                  {gate === "station_required" && (
                    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" data-testid="text-station-required">
                      Choose a Print Station before checking attendees in for this event.
                    </div>
                  )}
                  {gate === "settings_unknown" && (
                    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100 space-y-2" data-testid="text-print-settings-error">
                      <div>Badge printing settings could not be loaded.</div>
                      <Button size="sm" variant="outline" className="bg-background" onClick={() => printing.reload()} data-testid="button-reload-print-settings">Try again</Button>
                    </div>
                  )}
                  <Button
                    className="w-full"
                    size="lg"
                    onClick={handleMark}
                    disabled={marking || state !== "ok" || gate !== "ok" || !["ready", "legacy"].includes(scanOptionsStatus)
                      || (scanOptionsStatus === "ready" && !scanContextAvailable)
                      || (scanContextAvailable && scanMode === "session" && !scanSessionId)}
                    data-testid="button-mark-attended"
                  >
                    {marking || gate === "loading" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    Mark attended
                  </Button>
                  {config?.settings.enabled && station && config.settings.trigger === "automatic" && (!scanContextAvailable || scanMode !== "session") && (
                    <p className="text-center text-xs text-muted-foreground" data-testid="text-auto-print-hint">
                      <Printer className="inline h-3 w-3 mr-1" />Badge prints automatically at {station.name}.
                    </p>
                  )}
                </div>
              )}

              <BadgeStatusPanel
                view={badgeView}
                busyAction={busyAction}
                onRetry={job ? handleRetry : null}
                onReprint={job ? () => setReprintOpen(true) : null}
                onPrintNow={station ? handlePrintNow : null}
                onChooseStation={() => setPickerOpen(true)}
              />
            </CardContent>
          </Card>
        )}
      </div>
      <ReprintDialog
        open={reprintOpen}
        onOpenChange={setReprintOpen}
        attendeeName={attendeeName}
        stations={config?.stations || []}
        defaultStationId={station?.id || job?.stationId}
        onSubmit={handleReprint}
        busy={busyAction === "reprint"}
      />
    </div>
  );
}
