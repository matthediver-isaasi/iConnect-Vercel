import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { checkinPrintApi, isJobPending, normalizePrintJob } from "@/lib/printStations";
import { AlertCircle, Clock3, FilePlus2, Loader2, Pencil, Printer, RotateCcw, Save, ShieldCheck, Eye } from "lucide-react";

const ENDPOINT = "/api/admin/event-checkin";
const pendingOperations = new Map();
const CORE_FIELDS = ["first_name", "last_name", "job_title", "organisation"];
const FIELD_LABELS = { first_name: "First name", last_name: "Last name", job_title: "Job title", organisation: "Organisation", "registration.designation": "Designation" };
const uuid = () => crypto.randomUUID();
const query = values => new URLSearchParams(Object.entries(values).filter(([, value]) => value != null && value !== "")).toString();
const scopeArgs = ({ eventId, eventType }) => ({ eventId, eventType });
const fieldTitle = key => FIELD_LABELS[key] || key.replaceAll("_", " ");
const isDefinitive4xx = error => Number(error?.status) >= 400 && Number(error?.status) < 500;
const sameContext = (a, b) => a && b && a.tenantId === b.tenantId && a.eventId === b.eventId
  && a.eventType === b.eventType && a.targetId === b.targetId && a.targetKind === b.targetKind
  && a.stationId === b.stationId && a.open === b.open;
const sameEventStationContext = (a, b) => a && b && a.tenantId === b.tenantId
  && a.eventId === b.eventId && a.eventType === b.eventType && a.stationId === b.stationId && a.open === b.open;
const attendeePendingKey = context => JSON.stringify(["attendee", context.tenantId, context.eventType, context.eventId, context.targetKind, context.targetId]);
const manualPendingKey = context => JSON.stringify(["manual", context.tenantId, context.eventType, context.eventId]);
const mergeById = (current = [], incoming = []) => [...new Map([...current, ...incoming].map(row => [row.id, row])).values()];

function auditChanges(details = {}) {
  let candidate = details.changes || details.changedFields || details.fields;
  if (!candidate && details.before && details.after && typeof details.before === "object" && typeof details.after === "object") {
    candidate = Object.fromEntries(Object.keys({ ...details.before, ...details.after })
      .filter(key => details.before[key] !== details.after[key])
      .map(key => [key, { before: details.before[key], after: details.after[key] }]));
  }
  if (Array.isArray(candidate)) return candidate.map(change => ({
    key: change.field || change.key || "Badge field",
    before: change.before ?? change.old ?? change.from,
    after: change.after ?? change.new ?? change.to,
  }));
  if (!candidate || typeof candidate !== "object") return [];
  return Object.entries(candidate).map(([key, value]) => {
    const pair = value && typeof value === "object" && !Array.isArray(value)
      ? { before: value.before ?? value.old ?? value.from, after: value.after ?? value.new ?? value.to }
      : { before: undefined, after: value };
    return { key, ...pair };
  });
}

function errorText(error) {
  if (error.code === "BADGE_VERSION_CONFLICT") return "These details changed elsewhere. Reload the latest version, review it, then make your changes again.";
  if (error.code === "BADGE_PREVIEW_STALE") return "This preview expired. Refresh the preview before printing.";
  if (error.status === 401) return "Your session has expired. Sign in again to manage badges.";
  if (error.status === 403) return "You do not have permission to manage badges for this event.";
  if (error.status === 404) return "This badge is no longer available.";
  if (error.status === 503 || error.code === "BADGES_NOT_INSTALLED") return "Badge management is not available yet.";
  return error.message || "The request could not be completed.";
}

function BadgeFields({ fields, editable, values, onChange, prefix = "badge-field" }) {
  return <div className="grid gap-4 sm:grid-cols-2">
    {fields.map(field => {
      const key = typeof field === "string" ? field : field.key;
      const allowed = editable?.[key] === true && (typeof field === "string" || field.editable !== false);
      return <div className="space-y-1.5" key={key}>
        <Label htmlFor={`${prefix}-${key}`}>{typeof field === "string" ? fieldTitle(key) : field.label || fieldTitle(key)}</Label>
        <Input id={`${prefix}-${key}`} value={values[key] ?? ""} maxLength={200} readOnly={!allowed}
          aria-readonly={!allowed} onChange={event => allowed && onChange(key, event.target.value)}
          className={!allowed ? "bg-muted/50 text-muted-foreground" : ""} data-testid={`${prefix}-${key}`} />
        {!allowed && <p className="text-xs text-muted-foreground">Template-derived or permission-restricted field.</p>}
      </div>;
    })}
  </div>;
}

function useBadgeDetails(scope, target, enabled, tenantId, stationId) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  const contextRef = useRef(null);
  contextRef.current = { tenantId, eventId: scope.eventId, eventType: scope.eventType, targetId: target?.id, targetKind: target?.kind, stationId, open: enabled };
  const reload = useCallback(async () => {
    if (!target || !enabled) return null;
    const current = ++sequence.current;
    const requestContext = { tenantId, eventId: scope.eventId, eventType: scope.eventType, targetId: target.id, targetKind: target.kind, stationId, open: enabled };
    setLoading(true); setError("");
    try {
      const params = query({ action: "badge-details", ...scopeArgs(scope), ...target });
      const response = await apiRequest("GET", `${ENDPOINT}?${params}`);
      if (current === sequence.current && sameContext(requestContext, contextRef.current)) setDetail(response.data);
      return response.data;
    } catch (cause) {
      if (current === sequence.current && sameContext(requestContext, contextRef.current)) setError(errorText(cause));
      throw cause;
    } finally {
      if (current === sequence.current && sameContext(requestContext, contextRef.current)) setLoading(false);
    }
  }, [scope.eventId, scope.eventType, target?.kind, target?.id, enabled, tenantId, stationId]);
  useEffect(() => {
    setDetail(null); setError("");
    if (target && enabled) reload().catch(() => {});
    return () => { sequence.current += 1; };
  }, [reload]);
  return { detail, error, loading, reload };
}

export function AttendeeBadgeEditor({ open, onOpenChange, eventId, eventType, attendee, stationId, stations = [], tenantId, onSaved }) {
  const scope = useMemo(() => ({ eventId, eventType }), [eventId, eventType]);
  const target = useMemo(() => attendee ? { kind: eventType === "complex" ? "complex_event_booking" : "booking", id: attendee.bookingId } : null, [attendee, eventType]);
  const { detail, error, loading, reload } = useBadgeDetails(scope, target, open, tenantId, stationId);
  const [values, setValues] = useState({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(null);
  const [versionConflict, setVersionConflict] = useState(false);
  const initialized = useRef("");
  const submitting = useRef(false);
  const operationSeq = useRef(0);
  const operationContext = { tenantId, eventId, eventType, targetId: target?.id, targetKind: target?.kind, stationId, open };
  const operationContextRef = useRef(operationContext);
  operationContextRef.current = operationContext;
  const contextKey = JSON.stringify(operationContext);
  const contextKeyRef = useRef(contextKey);
  contextKeyRef.current = contextKey;
  const pendingKey = attendeePendingKey(operationContext);
  useEffect(() => { setPending(pendingOperations.get(pendingKey) || null); }, [pendingKey]);
  useEffect(() => {
    operationSeq.current += 1;
    submitting.current = false;
    setBusy(false);
    setVersionConflict(false);
    setNotice("");
    return () => { operationSeq.current += 1; };
  }, [contextKey]);
  useEffect(() => {
    if (!detail || initialized.current === detail.id + detail.version) return;
    initialized.current = detail.id + detail.version;
    setValues({ ...detail.fields });
  }, [detail]);
  useEffect(() => { if (!open) { initialized.current = ""; setNotice(""); } }, [open]);

  const submit = async (printAfterSave, retry = false) => {
    if ((!detail && !retry) || busy || submitting.current) return;
    if (pending && !retry) { setNotice("Recover or explicitly abandon the pending request before starting another save."); return; }
    if (!retry && !String(values.first_name || "").trim() && !String(values.last_name || "").trim()) {
      setNotice("Enter at least a first name or last name before saving."); return;
    }
    const changed = Object.fromEntries(CORE_FIELDS.filter(key => detail?.editable?.[key] && values[key] !== (detail.fields[key] ?? "")).map(key => [key, values[key] ?? ""]));
    if (!Object.keys(changed).length && !retry) { setNotice("No changes to save."); return; }
    if (printAfterSave && !stationId) { setNotice("Choose a print station before saving and reprinting."); return; }
    const operation = retry ? pending : {
      body: {
      action: "badge-save", ...scopeArgs(scope), ...target, version: detail.version,
      requestId: uuid(), fields: changed, ...(printAfterSave ? { printAfterSave: true, printStationId: stationId } : {}),
      },
      context: operationContext,
      cacheKey: pendingKey,
    };
    if (!operation) return;
    const body = operation.body;
    const requestContext = operation.context;
    const requestSeq = ++operationSeq.current;
    if (!retry) { pendingOperations.set(operation.cacheKey, operation); setPending(operation); }
    submitting.current = true; setBusy(true); setNotice("");
    try {
      const response = await apiRequest("POST", ENDPOINT, body);
      if (requestSeq !== operationSeq.current || !sameContext(requestContext, operationContextRef.current)) {
        if (retry) {
          pendingOperations.delete(operation.cacheKey); setPending(null);
          if (requestSeq === operationSeq.current) { submitting.current = false; setBusy(false); }
        }
        return;
      }
      pendingOperations.delete(operation.cacheKey);
      setPending(null); setValues({ ...response.data.badge.fields });
      setNotice(response.data.print?.outcome === "error"
        ? `Changes saved. Badge was not queued: ${response.data.print.message || "printing failed"}.`
        : response.data.print?.outcome === "queued" ? "Changes saved and badge queued." : "Changes saved.");
      await reload();
      if (requestSeq !== operationSeq.current || !sameContext(requestContext, operationContextRef.current)) return;
      onSaved?.(response.data);
    } catch (cause) {
      if (isDefinitive4xx(cause)) { pendingOperations.delete(operation.cacheKey); setPending(null); }
      if (requestSeq !== operationSeq.current || !sameContext(requestContext, operationContextRef.current)) {
        if (requestSeq === operationSeq.current) { submitting.current = false; setBusy(false); }
        return;
      }
      setNotice(cause.status === 409 && cause.code === "BADGE_VERSION_CONFLICT" ? errorText(cause) : `${errorText(cause)}${!isDefinitive4xx(cause) ? " This outcome is uncertain; retry the exact request or explicitly abandon it." : ""}`);
      if (cause.status === 409 && cause.code === "BADGE_VERSION_CONFLICT") setVersionConflict(true);
    } finally {
      if (requestSeq === operationSeq.current && sameContext(requestContext, operationContextRef.current)) {
        submitting.current = false; setBusy(false);
      }
    }
  };

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-xl" data-testid="dialog-attendee-badge-edit">
      <DialogHeader><DialogTitle>Edit attendee details</DialogTitle><DialogDescription>Correct the attendee’s badge text. Registration, admission and check-in records stay unchanged.</DialogDescription></DialogHeader>
      {loading && !detail ? <div className="space-y-3 py-4" aria-label="Loading attendee badge details">{[1, 2, 3, 4].map(x => <div key={x} className="h-10 rounded-md bg-muted animate-pulse" />)}</div> : null}
      {error && <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}<Button size="sm" variant="outline" onClick={() => reload().catch(() => {})}>Retry</Button></div>}
      {detail && <>
        {detail.crm?.state === "ambiguous" && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">This attendee could not be matched to one CRM member. Name and job title changes are unavailable.</p>}
        <BadgeFields fields={CORE_FIELDS} editable={detail.editable} values={values} onChange={(key, value) => setValues(prev => ({ ...prev, [key]: value }))} />
        <p className="text-xs text-muted-foreground">Organisation changes update badge text only. They do not rename an organisation or change CRM affiliation.</p>
        {notice && <div role="status" className={`rounded-md p-3 text-sm ${notice.startsWith("Changes saved. Badge was not") ? "bg-amber-50 text-amber-900" : "bg-muted"}`}>{notice}</div>}
        {versionConflict && <Button variant="outline" size="sm" disabled={loading} onClick={() => {
          const requestContextKey = contextKey;
          reload().then(() => {
            if (contextKeyRef.current === requestContextKey) { setVersionConflict(false); setNotice(""); }
          }).catch(() => {});
        }} data-testid="button-reload-latest-attendee">Reload latest</Button>}
      </>}
      {pending && <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <span className="flex-1">A request outcome is uncertain. Retry the exact request before starting another save.</span>
        <Button variant="outline" size="sm" disabled={busy || !open} onClick={() => submit(false, true)} data-testid="button-retry-attendee-save">Retry exact request</Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => { pendingOperations.delete(pending.cacheKey); setPending(null); setNotice("Pending request explicitly abandoned. Confirm the record before making another change."); }} data-testid="button-abandon-attendee-request">Abandon pending</Button>
      </div>}
      <DialogFooter className="gap-2 sm:justify-between">
        <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={!detail || busy || !stations.length} onClick={() => submit(true)} data-testid="button-save-reprint-attendee"><Printer className="h-4 w-4" />Save and Reprint</Button>
          <Button disabled={!detail || busy} onClick={() => submit(false)} data-testid="button-save-attendee">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save Changes</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function ManualBadgeManager({ eventId, eventType, stations = [], defaultStationId, tenantId }) {
  const manualOperationKey = JSON.stringify(["manual", tenantId, eventType, eventId]);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState("list");
  const [badges, setBadges] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [stationId, setStationId] = useState(defaultStationId || stations[0]?.id || "");
  const [catalogue, setCatalogue] = useState(null);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyBefore, setHistoryBefore] = useState(null);
  const [jobBefore, setJobBefore] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [values, setValues] = useState({});
  const [preview, setPreview] = useState(null);
  const [previewStationId, setPreviewStationId] = useState("");
  const [printMode, setPrintMode] = useState("current");
  const [jobId, setJobId] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(() => pendingOperations.get(manualOperationKey) || null);
  const sequence = useRef(0);
  const historySequence = useRef(0);
  const operationSeq = useRef(0);
  const submitting = useRef(false);
  const stationAtRender = useRef(stationId);
  const scope = useMemo(() => ({ eventId, eventType }), [eventId, eventType]);
  const contextRef = useRef(null);
  contextRef.current = { tenantId, eventId, eventType, stationId, targetId: selected?.id, targetKind: selected?.kind, open };
  useEffect(() => { setPending(pendingOperations.get(manualOperationKey) || null); }, [manualOperationKey]);
  useEffect(() => {
    sequence.current += 1;
    historySequence.current += 1;
    operationSeq.current += 1;
    submitting.current = false;
    setBusy(false);
    setHistoryLoading(false);
    return () => {
      sequence.current += 1;
      historySequence.current += 1;
      operationSeq.current += 1;
    };
  }, [tenantId, eventId, eventType, stationId, open]);
  useEffect(() => { setStationId(defaultStationId || stations[0]?.id || ""); }, [eventId, eventType]);
  useEffect(() => {
    if (stations.length && (!stationId || !stations.some(station => station.id === stationId))) {
      setStationId(defaultStationId || stations[0]?.id || "");
    }
  }, [stations, stationId, defaultStationId]);
  useEffect(() => {
    if (stationAtRender.current !== stationId && !selected && view === "form") {
      setCatalogue(null);
      setValues({});
      setView("list");
    }
    stationAtRender.current = stationId;
  }, [stationId, selected, view]);

  const loadList = useCallback(async (before = null, replace = true) => {
    if (!eventId) return;
    const requestContext = { tenantId, eventId, eventType, stationId, open };
    const requestSeq = ++sequence.current; setLoading(true); setError("");
    try {
      const params = query({ action: "badge-manual-list", ...scopeArgs(scope), before, limit: 25 });
      const response = await apiRequest("GET", `${ENDPOINT}?${params}`);
      if (requestSeq === sequence.current && sameEventStationContext(requestContext, contextRef.current)) {
        setBadges(current => replace ? response.data.badges : [...current, ...response.data.badges]);
        setCursor(response.data.nextBefore); setHasMore(!!response.data.nextBefore);
      }
    } catch (cause) { if (requestSeq === sequence.current && sameEventStationContext(requestContext, contextRef.current)) setError(errorText(cause)); }
    finally { if (requestSeq === sequence.current && sameEventStationContext(requestContext, contextRef.current)) setLoading(false); }
  }, [eventId, eventType, tenantId, stationId, open]);
  const loadHistory = useCallback(async (target, { before = null, jobBefore: printCursor = null, appendEntries = false, appendJobs = false } = {}) => {
    const requestSeq = ++historySequence.current;
    const requestContext = { tenantId, eventId, eventType, stationId, open, targetId: target.id, targetKind: target.kind };
    setHistoryLoading(true);
    try {
      const response = await apiRequest("GET", `${ENDPOINT}?${query({
        action: "badge-history", ...scopeArgs(scope), ...target, before, jobBefore: printCursor,
      })}`);
      if (requestSeq !== historySequence.current || !sameContext(requestContext, contextRef.current)) return;
      const next = response.data;
      setHistory(current => ({
        entries: appendEntries ? mergeById(current?.entries, next.entries) : appendJobs ? (current?.entries || []) : (next.entries || []),
        jobs: appendJobs ? mergeById(current?.jobs, next.jobs) : appendEntries ? (current?.jobs || []) : (next.jobs || []),
      }));
      if (!appendJobs) setHistoryBefore(next.nextBefore ?? null);
      if (!appendEntries) setJobBefore(next.nextJobBefore ?? null);
    } catch (cause) {
      if (requestSeq === historySequence.current && sameContext(requestContext, contextRef.current)) setError(errorText(cause));
    } finally {
      if (requestSeq === historySequence.current && sameContext(requestContext, contextRef.current)) setHistoryLoading(false);
    }
  }, [tenantId, eventId, eventType, stationId, open]);
  useEffect(() => {
    sequence.current += 1;
    if (open) { setView("list"); setSelected(null); setDetail(null); setHistory(null); setHistoryBefore(null); setJobBefore(null); setPreview(null); loadList(); }
  }, [open, eventId, eventType, tenantId, loadList]);
  // Private manual records use foreground reconciliation, never public row
  // subscriptions. Do not replace edited forms or reset later list pages.
  useEffect(() => {
    if (!open || view !== "list" || busy || pending || loading || badges.length > 25) return undefined;
    const refresh = () => { if (document.visibilityState !== "hidden") loadList(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = setInterval(refresh, 30000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [open, view, busy, pending, loading, badges.length, loadList]);
  const pendingJobIds = (history?.jobs || []).filter(job => isJobPending(normalizePrintJob(job))).map(job => job.id);
  useEffect(() => {
    if (!open || !pendingJobIds.length) return undefined;
    let active = true;
    const pollContext = contextRef.current;
    const refresh = async () => {
      const updates = await Promise.all(pendingJobIds.map(async id => {
        try { return await checkinPrintApi.job(id); } catch { return null; }
      }));
      if (!active || !sameContext(pollContext, contextRef.current)) return;
      setHistory(current => current ? { ...current, jobs: current.jobs.map(job => {
        const update = updates.find(item => item?.id === job.id);
        return update ? { ...job, ...update } : job;
      }) } : current);
    };
    const timer = setInterval(refresh, 4000);
    return () => { active = false; clearInterval(timer); };
  }, [open, tenantId, eventId, eventType, stationId, selected?.id, pendingJobIds.join(",")]);

  const openCreate = async () => {
    const context = contextRef.current;
    const requestSeq = ++sequence.current;
    setLoading(false); setError(""); setNotice("");
    try {
      const response = await apiRequest("GET", `${ENDPOINT}?${query({ action: "badge-form", ...scopeArgs(scope), printStationId: stationId })}`);
      if (requestSeq !== sequence.current || !sameEventStationContext(context, contextRef.current)) return;
      setCatalogue(response.data); setValues({}); setSelected(null); setDetail(null); setView("form");
    } catch (cause) { if (requestSeq === sequence.current && sameEventStationContext(context, contextRef.current)) setError(errorText(cause)); }
  };
  const openBadge = async badge => {
    const requestSeq = ++sequence.current;
    const target = { kind: "manual_badge", id: badge.id };
    const context = { ...contextRef.current, targetId: badge.id, targetKind: "manual_badge" };
    contextRef.current = context;
    setCatalogue(null);
    historySequence.current += 1;
    setError(""); setNotice(""); setLoading(true); setHistoryLoading(false); setDetail(null); setHistory(null); setHistoryBefore(null); setJobBefore(null); setPreview(null); setSelected(target); setView("detail");
    try {
      const details = await apiRequest("GET", `${ENDPOINT}?${query({ action: "badge-details", ...scopeArgs(scope), ...target })}`);
      if (requestSeq !== sequence.current || !sameContext(context, contextRef.current)) return;
      setDetail(details.data); setValues({ ...details.data.fields });
      loadHistory(target).catch(() => {});
    } catch (cause) { if (requestSeq === sequence.current && sameContext(context, contextRef.current)) setError(errorText(cause)); }
    finally { if (requestSeq === sequence.current) setLoading(false); }
  };

  const editManual = async () => {
    const context = contextRef.current;
    const requestSeq = ++sequence.current;
    setError("");
    try {
      const response = await apiRequest("GET", `${ENDPOINT}?${query({ action: "badge-form", ...scopeArgs(scope), printStationId: stationId })}`);
      if (requestSeq !== sequence.current || !sameContext(context, contextRef.current)) return;
      setCatalogue(response.data);
      setView("form");
    } catch (cause) {
      if (requestSeq === sequence.current && sameContext(context, contextRef.current)) setError(errorText(cause));
    }
  };

  const save = async (create, retry = false) => {
    if (busy || submitting.current || (!stationId && !retry)) { if (!stationId && !retry) setError("Choose a print station first."); return; }
    if (pending && !retry) { setError("Recover or explicitly abandon the pending request before another badge change."); return; }
    if (!retry && !String(values.first_name || "").trim() && !String(values.last_name || "").trim()) {
      setError("Enter at least a first name or last name before saving."); return;
    }
    const operation = retry ? pending : {
      body: create
        ? { action: "badge-manual-create", ...scopeArgs(scope), requestId: uuid(), printStationId: stationId, fields: Object.fromEntries((catalogue?.fields || []).filter(f => f.editable && values[f.key] !== undefined).map(f => [f.key, values[f.key]])) }
        : { action: "badge-save", ...scopeArgs(scope), ...selected, version: detail.version, requestId: uuid(),
          fields: Object.fromEntries((catalogue?.fields || []).filter(f => f.editable && values[f.key] !== (detail.fields[f.key] ?? "")).map(f => [f.key, values[f.key] ?? ""])) },
      context: contextRef.current,
      cacheKey: manualOperationKey,
    };
    if (!operation) return;
    const body = operation.body;
    const context = operation.context;
    const requestSeq = ++operationSeq.current;
    if (!retry) { pendingOperations.set(operation.cacheKey, operation); setPending(operation); }
    submitting.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const response = await apiRequest("POST", ENDPOINT, body);
      if (requestSeq !== operationSeq.current || !sameContext(context, contextRef.current)) {
        if (retry) {
          pendingOperations.delete(operation.cacheKey); setPending(null);
          if (requestSeq === operationSeq.current) { submitting.current = false; setBusy(false); }
        }
        return;
      }
      pendingOperations.delete(operation.cacheKey);
      setPending(null);
      setNotice("Manual badge saved. It was not printed.");
      submitting.current = false;
      setBusy(false);
      const savedTarget = { kind: "manual_badge", id: response.data.badge.id };
      contextRef.current = { ...contextRef.current, targetId: savedTarget.id, targetKind: savedTarget.kind };
      setSelected(savedTarget);
      setDetail(response.data.badge); setValues({ ...response.data.badge.fields }); setView("detail");
      await loadList();
      const savedContext = { ...context, targetId: savedTarget.id, targetKind: savedTarget.kind };
      if (requestSeq === operationSeq.current && sameContext(savedContext, contextRef.current)) loadHistory(savedTarget).catch(() => {});
    } catch (cause) {
      if (isDefinitive4xx(cause)) { pendingOperations.delete(operation.cacheKey); setPending(null); }
      if (requestSeq !== operationSeq.current || !sameContext(context, contextRef.current)) {
        if (requestSeq === operationSeq.current) { submitting.current = false; setBusy(false); }
        return;
      }
      setError(`${errorText(cause)}${!isDefinitive4xx(cause) ? " Outcome is uncertain. Retry the exact request or explicitly abandon it before another change." : ""}`);
    } finally {
      if (requestSeq === operationSeq.current && sameContext(context, contextRef.current)) {
        submitting.current = false; setBusy(false);
      }
    }
  };
  const requestPreview = async (mode = "current", originalJobId) => {
    if (!selected || !stationId) { setError("Choose a print station first."); return; }
    const context = contextRef.current;
    const requestSeq = ++operationSeq.current;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await apiRequest("POST", ENDPOINT, { action: "badge-preview", ...scopeArgs(scope), ...selected, printStationId: stationId, mode, ...(originalJobId ? { jobId: originalJobId } : {}) });
      if (requestSeq !== operationSeq.current || !sameContext(context, contextRef.current)) return;
      setPreview(response.data); setPreviewStationId(stationId); setPrintMode(mode); setJobId(originalJobId || ""); setView("preview");
    } catch (cause) { if (requestSeq === operationSeq.current && sameContext(context, contextRef.current)) setError(errorText(cause)); }
    finally { if (requestSeq === operationSeq.current && sameContext(context, contextRef.current)) setBusy(false); }
  };
  const print = async (retry = false) => {
    if ((!preview && !retry) || busy || submitting.current) return;
    if (pending && !retry) { setError("Recover or explicitly abandon the pending request before another print."); return; }
    const operation = retry ? pending : {
      body: { action: "badge-print", ...scopeArgs(scope), ...selected,
        printStationId: previewStationId, mode: printMode, ...(jobId ? { jobId } : {}),
        requestId: uuid(), previewKey: preview.previewKey },
      context: contextRef.current,
      cacheKey: manualOperationKey,
    };
    if (!operation) return;
    const body = operation.body;
    const context = operation.context;
    const requestSeq = ++operationSeq.current;
    if (!retry) { pendingOperations.set(operation.cacheKey, operation); setPending(operation); }
    submitting.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const response = await apiRequest("POST", ENDPOINT, body);
      if (requestSeq !== operationSeq.current || !sameContext(context, contextRef.current)) {
        if (retry) {
          pendingOperations.delete(operation.cacheKey); setPending(null);
          if (requestSeq === operationSeq.current) { submitting.current = false; setBusy(false); }
        }
        return;
      }
      pendingOperations.delete(operation.cacheKey);
      setPending(null); setNotice(response.data.created === false ? "This approved print was already queued." : "Badge sent to the print queue.");
      setView("detail"); await loadList();
      if (requestSeq === operationSeq.current && sameContext(context, contextRef.current) && selected) await openBadge({ id: selected.id });
    } catch (cause) {
      if (isDefinitive4xx(cause)) { pendingOperations.delete(operation.cacheKey); setPending(null); }
      if (requestSeq !== operationSeq.current || !sameContext(context, contextRef.current)) {
        if (requestSeq === operationSeq.current) { submitting.current = false; setBusy(false); }
        return;
      }
      setError(`${errorText(cause)}${!isDefinitive4xx(cause) ? " Outcome is uncertain. Retry the exact print request or explicitly abandon it." : ""}`);
    } finally {
      if (requestSeq === operationSeq.current && sameContext(context, contextRef.current)) {
        submitting.current = false; setBusy(false);
      }
    }
  };

  const back = () => {
    if (view === "preview") setView(selected ? "detail" : "list");
    else if (view === "form") setView(selected ? "detail" : "list");
    else { setView("list"); setSelected(null); setDetail(null); setHistory(null); setHistoryBefore(null); setJobBefore(null); setPreview(null); }
    setError(""); setNotice("");
  };
  const displayedFields = catalogue?.fields || (detail ? Object.keys(detail.fields).map(key => ({ key, label: fieldTitle(key), editable: detail.editable?.[key] })) : []);
  const badgeName = detail ? [detail.fields.first_name, detail.fields.last_name].filter(Boolean).join(" ") : "";

  return <>
    <Card className="border-dashed" data-testid="manual-badges-panel">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div><CardTitle className="text-base">Manual badges</CardTitle><p className="mt-1 text-sm text-muted-foreground">Create retained badge records separately from event registrations.</p></div>
        <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="button-manual-badges">Manage badges</Button>
      </CardHeader>
    </Card>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" data-testid="dialog-manual-badges">
        <DialogHeader>
          <DialogTitle>{view === "list" ? "Manual badges" : view === "form" ? (selected ? "Edit manual badge" : "Create manual badge") : view === "preview" ? "Badge preview" : "Manual badge details"}</DialogTitle>
          <DialogDescription><span className="font-semibold">Manual badge — not an event registration.</span> This record does not admit an attendee, change attendance, or create a CRM member.</DialogDescription>
        </DialogHeader>
        {stations.length > 0 && <div className="flex flex-wrap items-end gap-3 rounded-md bg-muted/40 p-3">
          <div className="min-w-[220px] flex-1 space-y-1.5"><Label htmlFor="manual-station">Print station</Label><select id="manual-station" disabled={view === "preview" || busy} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={stationId} onChange={e => setStationId(e.target.value)} data-testid="select-manual-station">
            {stations.map(station => <option key={station.id} value={station.id}>{station.name}</option>)}</select></div>
        </div>}
        {!stations.length && <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">No enabled print station is available for this event. Select a station in Print Stations before creating or printing badges.</p>}
        {error && <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}<Button size="sm" variant="outline" onClick={() => pending?.body?.action === "badge-print" ? print(true) : view === "preview" ? requestPreview(printMode, jobId) : view === "list" ? loadList() : selected ? openBadge({ id: selected.id }) : openCreate()}>Retry</Button></div>}
        {notice && <div role="status" className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</div>}
        {view === "list" && <section className="space-y-3">
          <div className="flex justify-end gap-2"><Button variant="outline" disabled={loading} onClick={() => loadList()} data-testid="button-refresh-manual-badges">Refresh list</Button><Button onClick={openCreate} disabled={!stationId} data-testid="button-create-manual-badge"><FilePlus2 className="h-4 w-4" />Create manual badge</Button></div>
          {loading && badges.length === 0 ? <div className="space-y-2" aria-label="Loading manual badges">{[1, 2, 3].map(i => <div key={i} className="h-16 rounded-md bg-muted animate-pulse" />)}</div> : badges.length === 0 && !error ? <div className="rounded-lg border border-dashed p-8 text-center"><FilePlus2 className="mx-auto h-6 w-6 text-muted-foreground" /><p className="mt-2 font-medium">No manual badges yet</p><p className="text-sm text-muted-foreground">Create a retained badge record without creating a registration.</p></div> : <div className="divide-y rounded-md border">
            {badges.map(badge => <div key={badge.id} className="flex items-center justify-between gap-3 p-3"><div className="min-w-0"><Badge variant="secondary">Manual badge</Badge><p className="mt-1 truncate font-medium">{[badge.fields.first_name, badge.fields.last_name].filter(Boolean).join(" ") || "Unnamed badge"}</p><p className="truncate text-xs text-muted-foreground">{badge.fields.organisation || "No organisation text"}</p></div><Button size="sm" variant="outline" data-testid={`button-open-manual-${badge.id}`} onClick={() => openBadge(badge)}><Pencil className="h-4 w-4" />Open</Button></div>)}
          </div>}
          {hasMore && <Button variant="outline" onClick={() => loadList(cursor, false)} disabled={loading}>{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Load more</Button>}
        </section>}
        {(view === "form" || view === "detail") && <>
          {view === "detail" && loading && !detail && <div className="space-y-3" aria-label="Loading manual badge details">{[1, 2, 3].map(i => <div key={i} className="h-10 animate-pulse rounded-md bg-muted" />)}</div>}
          {view === "detail" && detail && <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" data-testid="button-edit-manual-badge" disabled={!stationId} onClick={editManual}><Pencil className="h-4 w-4" />Edit details</Button>
            <Button size="sm" variant="outline" data-testid="button-preview-manual-current" disabled={!stationId} onClick={() => requestPreview("current")}><Eye className="h-4 w-4" />Preview current</Button>
            {history?.jobs?.map(job => <ReactJobAction key={job.id} job={job} onPreview={() => requestPreview("original", job.id)} />)}
          </div>}
          {view === "form" && catalogue?.notes?.map(note => <p key={note} className="text-sm text-muted-foreground">{note}</p>)}
          {view === "form" && catalogue?.template && <p className="text-xs text-muted-foreground">Template: {catalogue.template.name} · version {catalogue.template.version}</p>}
          {(view === "form" && catalogue || view === "detail" && detail) && <BadgeFields fields={displayedFields} editable={detail?.editable || Object.fromEntries(displayedFields.map(field => [field.key, field.editable]))}
            values={values} onChange={(key, value) => setValues(previous => ({ ...previous, [key]: value }))} prefix="manual-field" />}
          {detail && <div className="space-y-3 rounded-md border p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold"><Clock3 className="h-4 w-4" />Badge history</h3>
              <span className="text-xs text-muted-foreground">Created by {detail.createdBy || "Staff"}{detail.createdAt ? ` · ${new Date(detail.createdAt).toLocaleString()}` : ""}</span>
            </div>
            {history?.entries?.length ? history.entries.map(entry => <div key={entry.id} className="rounded-md bg-muted/40 p-2 text-sm">
              <div><span className="font-medium">{entry.action}</span><span className="text-muted-foreground"> · {entry.actor || "Staff"} · {entry.created_at ? new Date(entry.created_at).toLocaleString() : ""}</span></div>
              {auditChanges(entry.details).map(change => <div key={change.key} className="mt-1 text-xs">
                <span className="font-medium">{fieldTitle(change.key)}:</span>{" "}
                {change.before !== undefined ? <><span className="text-muted-foreground">{String(change.before || "—")}</span><span className="mx-1">→</span></> : null}
                <span>{String(change.after ?? "—")}</span>
              </div>)}
            </div>) : <p className="text-sm text-muted-foreground">{historyLoading ? "Loading history…" : "No history entries available."}</p>}
            {historyBefore && <Button size="sm" variant="outline" data-testid="button-load-more-history" disabled={historyLoading} onClick={() => loadHistory(selected, { before: historyBefore, appendEntries: true })}>Load more history</Button>}
            {history?.jobs?.map(job => <div key={`job-${job.id}`} className="flex justify-between gap-2 text-sm"><span>{job.status || "Print job"}{job.createdAt ? ` · ${new Date(job.createdAt).toLocaleString()}` : ""}</span><Badge variant="outline">{job.status}</Badge></div>)}
            {jobBefore && <Button size="sm" variant="outline" data-testid="button-load-more-print-jobs" disabled={historyLoading} onClick={() => loadHistory(selected, { jobBefore, appendJobs: true })}>Load more print jobs</Button>}
          </div>}
          {view === "form" && <DialogFooter><Button variant="outline" onClick={back}>Cancel</Button><Button data-testid="button-save-manual-badge" disabled={busy || !stationId} onClick={() => save(!selected)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{selected ? "Save changes" : "Save manual badge"}</Button></DialogFooter>}
        </>}
        {view === "preview" && preview && <div className="space-y-3">
          <div className="flex flex-wrap gap-2"><Badge variant="outline">{printMode === "original" ? "Original snapshot" : "Current details"}</Badge><span className="text-sm text-muted-foreground">Preview only — nothing has been queued.</span></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-md border bg-muted/30 p-3"><p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Complete badge</p><img src={preview.badge.imageDataUrl} alt={`Complete badge preview for ${badgeName}`} className="mx-auto max-h-80 max-w-full object-contain" /></div>
            {preview.badge.printerOutputImageDataUrl && <div className="rounded-md border bg-muted/30 p-3"><p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Printer output</p><img src={preview.badge.printerOutputImageDataUrl} alt={`Printer output preview for ${badgeName}`} className="mx-auto max-h-80 max-w-full object-contain" /></div>}
          </div>
          <p className="text-xs text-muted-foreground">{preview.badge.widthMm} × {preview.badge.heightMm} mm · Expires {new Date(preview.expiresAt).toLocaleTimeString()}</p>
          <DialogFooter><Button variant="outline" onClick={back}>Back</Button><Button data-testid="button-confirm-manual-print" disabled={busy} onClick={() => print()}><Printer className="h-4 w-4" />Confirm and print</Button></DialogFooter>
        </div>}
        {pending && <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <span className="flex-1">A previous request may have completed. Recover it before starting another badge change or print.</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => pending.body.action === "badge-print" ? print(true) : save(pending.body.action === "badge-manual-create", true)} data-testid="button-retry-manual-request">Retry exact request</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { pendingOperations.delete(pending.cacheKey); setPending(null); setError("Pending request explicitly abandoned. Check the record and print queue before creating another operation."); }} data-testid="button-abandon-manual-request">Abandon pending</Button>
        </div>}
        {view === "list" || view === "detail" || view === "form" ? <DialogFooter><Button variant="outline" data-testid="button-manual-back" onClick={() => view === "list" ? setOpen(false) : back()}>{view === "list" ? "Close" : view === "detail" ? "Back to manual list" : "Back"}</Button></DialogFooter> : null}
      </DialogContent>
    </Dialog>
  </>;
}

function ReactJobAction({ job, onPreview }) {
  return <Button size="sm" variant="outline" onClick={onPreview} title={`Preview original print job ${job.id}`}>
    <RotateCcw className="h-4 w-4" />Original reprint · {job.status}
  </Button>;
}

export function BadgeCapabilityNotice({ status, onRetry }) {
  if (status === "loading") return <div className="h-12 animate-pulse rounded-md bg-muted" aria-label="Checking badge management access" />;
  if (status?.error) return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><ShieldCheck className="h-4 w-4 shrink-0" />Badge management is temporarily unavailable. Check-in and printing controls remain available.{onRetry && <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>}</p>;
  return null;
}
