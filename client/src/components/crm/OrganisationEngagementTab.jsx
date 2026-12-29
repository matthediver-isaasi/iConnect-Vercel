import { SampleMark } from "@/components/common/useSampleRecords";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, AlertCircle, CalendarDays, ChevronLeft, ChevronRight, CircleHelp, Download, RefreshCw, Settings2, Users } from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EngagementMemberHeading, EngagementGroupSections } from "./OrganisationEngagementTables";
import OrganisationCommunicationsSection from "./OrganisationCommunicationsSection";

const CATEGORY_META = [
  ["events", "Events"], ["groups", "Groups"], ["contributions", "Contributions"],
  ["speaking", "Speaking"], ["recognition", "Recognition"], ["resources", "Resources"],
  ["learning", "Learning"], ["meetings", "Meetings"],
];
const PERIODS = [
  ["all", "All time"], ["current", "Current academic year"], ["previous", "Previous academic year"], ["custom", "Custom dates"],
];

function buildParams(filters, extra = {}) {
  const params = new URLSearchParams({
    organizationId: String(filters.organizationId),
    includeDisabled: String(filters.includeDisabled),
    period: filters.period,
    page: String(filters.page),
    sortBy: filters.memberSort.by,
    sortDirection: filters.memberSort.direction,
    eventRegistration: filters.eventRegistration || "all",
    ...extra,
  });
  if (filters.period === "custom") {
    if (filters.startDate) params.set("startDate", filters.startDate);
    if (filters.endDate) params.set("endDate", filters.endDate);
  }
  if (filters.memberId) params.set("memberId", String(filters.memberId));
  return params;
}

async function getJson(url, tenantId) {
  const response = await adminFetch(url, {}, tenantId);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try { const body = await response.json(); message = body.error || body.message || message; } catch (_) {}
    throw new Error(message);
  }
  return response.json();
}

function formatDate(value) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function Pagination({ page, pageSize, total, onChange, label }) {
  const pages = Math.max(1, Math.ceil((total || 0) / (pageSize || 50)));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 px-4 py-3 text-sm text-slate-600">
      <span>{total ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}` : "No recorded rows"}{label ? ` ${label}` : ""}</span>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => onChange(Math.max(1, page - 1))} disabled={page <= 1} aria-label="Previous page">
          <ChevronLeft className="mr-1 h-4 w-4" /> Previous
        </Button>
        <span aria-live="polite">Page {page} of {pages}</span>
        <Button variant="outline" size="sm" onClick={() => onChange(Math.min(pages, page + 1))} disabled={page >= pages} aria-label="Next page">
          Next <ChevronRight className="ml-1 h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function LoadingPanel() {
  return <div className="space-y-3 p-5" aria-label="Loading engagement data" aria-busy="true">
    <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
    <div className="h-16 animate-pulse rounded-lg bg-slate-100" />
    <div className="h-16 animate-pulse rounded-lg bg-slate-100" />
  </div>;
}

function QueryError({ error, retry }) {
  return <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900 sm:flex-row sm:items-center sm:justify-between">
    <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0" /> {error?.message || "Engagement records could not be loaded."}</span>
    <Button variant="outline" size="sm" onClick={retry}><RefreshCw className="mr-2 h-4 w-4" />Retry</Button>
  </div>;
}

function EmptyState({ title, message }) {
  return <div className="mx-4 my-5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-5 py-8 text-center">
    <CircleHelp className="mx-auto mb-3 h-5 w-5 text-slate-500" />
    <p className="font-medium text-slate-800">{title}</p>
    <p className="mx-auto mt-1 max-w-2xl text-sm leading-6 text-slate-600">{message}</p>
  </div>;
}

function MetricCards({ membership, period }) {
  const metrics = [
    { label: "Registered accounts", value: membership?.registered, note: "Currently linked members" },
    { label: "Enabled accounts", value: membership?.enabled, note: "Account status, not paid membership" },
    { label: "Disabled accounts", value: membership?.disabled, note: "Current account snapshot" },
    { label: "Selected members", value: membership?.selected, note: period?.label || "Within this view" },
  ];
  return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
    {metrics.map((item) => <Card key={item.label} className="border-slate-200/80 bg-white/80 shadow-sm">
      <CardContent className="p-4">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">{item.label}</p>
        <p className="mt-2 font-mono text-3xl font-semibold tracking-tight text-slate-900">{item.value == null ? "—" : item.value}</p>
        <p className="mt-1 text-xs text-slate-500">{item.note}</p>
      </CardContent>
    </Card>)}
  </div>;
}

function CategorySection({ category, title, payload, loading, error, retry, page, onPage, selectedMember, period, eventRegistration, onRegistrationFilter }) {
  const state = payload?.state;
  const rows = payload?.rows || [];
  const isMeetings = category === "meetings";
  return <Card className={`overflow-hidden border-slate-200/80 shadow-sm${isMeetings ? " xl:col-span-2" : ""}`}>
    <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0 bg-[#f5f7f6] px-5 py-4">
      <div>
        <CardTitle role="heading" aria-level={3} className="text-base font-semibold text-slate-900">{title}</CardTitle>
        {category !== "groups" && period?.start && <p className="mt-1 text-xs font-semibold text-teal-800">Selected period: {period.label} (UTC)</p>}
        {payload?.message && <p className="mt-1 max-w-3xl text-sm leading-5 text-slate-600">{payload.message}</p>}
      </div>
      {state && <Badge variant="outline" className={`shrink-0 capitalize ${state === "available" ? "border-teal-300 bg-teal-50 text-teal-800" : "border-slate-300 bg-white text-slate-600"}`}>{state.replaceAll("_", " ")}</Badge>}
    </CardHeader>
    {loading ? <LoadingPanel /> : error ? <div className="p-4"><QueryError error={error} retry={retry} /></div> : !payload ? <EmptyState title="No evidence returned" message="This category did not return an evidence state. Retry to check the source." /> :
      (!["available", "empty"].includes(state) || (!rows.length && !(payload.metrics || []).length)) ?
        <div>
          <EmptyState title={state === "empty" ? "No recorded activity in this period" : state === "available" ? "No matching records" : state === "not_configured" ? "Not configured" : state === "not_recorded" ? "Historical records not recorded" : state === "restricted" ? "Access restricted" : state === "error" ? "Source unavailable" : "No records"} message={payload.message || (state === "empty" ? "The source is available, but it contains no records for this period. This is not evidence of no engagement outside the selected dates." : "Missing or unavailable historical data is not counted as zero engagement.")} />
          {state === "error" && <div className="px-4 pb-4 text-center"><Button variant="outline" size="sm" onClick={retry}><RefreshCw className="mr-2 h-4 w-4" />Retry source</Button></div>}
        </div> :
        <CardContent className="p-0">
          {!!payload.metrics?.length && <dl className="grid gap-px border-b border-slate-200 bg-slate-200 sm:grid-cols-2 lg:grid-cols-3">
            {payload.metrics.map((metric, index) => metric.memberFilter === "none" && onRegistrationFilter ?
              <div key={`${metric.label}-${index}`} className="bg-white">
                <dt className="sr-only">{metric.label}</dt>
                <dd><button type="button" aria-pressed={eventRegistration === "none"} onClick={onRegistrationFilter}
                  className={`h-full w-full px-5 py-4 text-left hover:bg-teal-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-800 ${eventRegistration === "none" ? "bg-teal-50 ring-2 ring-inset ring-teal-700" : ""}`}>
                  <span className="block text-xs font-medium uppercase tracking-wide text-teal-800">{metric.label}</span>
                  <span className="mt-1 block font-mono text-xl font-semibold text-slate-900">{metric.value}</span>
                  <span className="mt-1 block text-xs text-teal-800">Filter Members list</span>
                </button></dd>
              </div> : <div key={`${metric.label}-${index}`} className="bg-white px-5 py-4">
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{metric.label}</dt>
                <dd className="mt-1 font-mono text-xl font-semibold text-slate-900">{metric.value == null ? "Not recorded" : metric.value}</dd>
              </div>)}
          </dl>}
          {category === "groups" ? <EngagementGroupSections groups={rows} /> : <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={`${title} records`}>
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>
                <th className="px-5 py-3 font-semibold">{isMeetings ? "Meeting" : "Record"}</th>
                <th className="px-5 py-3 font-semibold">{isMeetings ? "Meeting date" : "Date"}</th>
                <th className="px-5 py-3 font-semibold">{isMeetings ? "Participants" : "Members"}</th>
                <th className="px-5 py-3 font-semibold">Details</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => <tr key={row.id} className="align-top hover:bg-[#f8faf9]">
                  <td className="px-5 py-3 font-medium text-slate-900">{row.href ? <a href={row.href} target="_blank" rel="noreferrer" className="text-teal-800 underline decoration-teal-300 underline-offset-2 hover:text-teal-950">{row.title || "Untitled record"}<span className="sr-only"> (opens in a new tab)</span></a> : row.title || "Untitled record"}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-slate-600">{category === "groups" && !row.date ? "Current snapshot" : formatDate(row.date)}</td>
                  <td className="px-5 py-3 text-slate-600">{row.memberNames?.length ? row.memberNames.join(", ") : row.memberIds?.length ? "Linked member" : "Organisation"}</td>
                  <td className="px-5 py-3 text-slate-600">{row.detail || "Not recorded"}</td>
                </tr>)}
                {!rows.length && <tr><td colSpan="4" className="px-5 py-5 text-slate-600">No recorded rows in this view.</td></tr>}
              </tbody>
            </table>
          </div>}
          {(payload.total != null || rows.length >= 50) && <Pagination page={payload.page || page} pageSize={payload.pageSize || 50} total={payload.total ?? rows.length} onChange={onPage} label={category === "groups" ? "groups" : ""} />}
          {selectedMember && <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Showing records linked to this member in the current organisation.</p>}
        </CardContent>}
  </Card>;
}

function AcademicSettings({ organizationId, tenantId, viewerId, onSaved }) {
  const client = useQueryClient();
  const settingsKey = ["organisation-engagement-settings", tenantId, viewerId, organizationId];
  const settingsQuery = useQuery({
    queryKey: settingsKey,
    queryFn: () => getJson(`/api/crm/organisation-engagement?settings=true&organizationId=${encodeURIComponent(organizationId)}`, tenantId),
  });
  const initial = settingsQuery.data?.settings;
  const [academicStart, setAcademicStart] = useState(undefined);
  const [classificationIds, setClassificationIds] = useState(undefined);
  const [savedNotice, setSavedNotice] = useState("");
  const startValue = academicStart === undefined ? (initial?.academicStart || "") : academicStart;
  const selected = classificationIds === undefined ? (initial?.copClassificationIds || []) : classificationIds;
  const saveMutation = useMutation({
    mutationFn: async () => {
      const response = await adminFetch(`/api/crm/organisation-engagement?settings=true&organizationId=${encodeURIComponent(organizationId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-Organisation-Engagement": "1" },
        body: JSON.stringify({ academicStart: startValue || null, copClassificationIds: selected, revision: initial?.revision }),
      }, tenantId);
      if (!response.ok) {
        let message = `Could not save settings (${response.status})`;
        try { const body = await response.json(); message = body.error || body.message || message; } catch (_) {}
        throw new Error(message);
      }
      return response.json();
    },
    onSuccess: (data) => {
      client.setQueryData(settingsKey, data);
      setAcademicStart(undefined);
      setClassificationIds(undefined);
      setSavedNotice("Organisation engagement settings saved.");
      client.invalidateQueries({ queryKey: ["organisation-engagement"] });
      client.invalidateQueries({ queryKey: ["organisation-engagement-category"] });
      onSaved();
    },
  });
  const classifications = settingsQuery.data?.classifications || [];
  const manageable = !!settingsQuery.data?.canManage;
  const nextStartLabel = startValue ? (() => {
    const [month, day] = startValue.split("-").map(Number);
    const year = 2025;
    const next = new Date(Date.UTC(year, month - 1, day));
    next.setUTCDate(next.getUTCDate() - 1);
    return Number.isFinite(+next) ? new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric", timeZone: "UTC" }).format(next) : null;
  })() : null;
  const invalidStart = startValue && (() => {
    if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(startValue) || startValue === "02-29") return true;
    const [month, day] = startValue.split("-").map(Number);
    return new Date(Date.UTC(2025, month - 1, day)).getUTCMonth() !== month - 1;
  })();
  return <Card className="border-slate-200/80 shadow-sm">
    <CardHeader className="bg-[#f5f7f6]"><CardTitle role="heading" aria-level={3} className="text-base">Academic year &amp; classifications</CardTitle></CardHeader>
    <CardContent className="space-y-5 p-5">
      {settingsQuery.isFetching ? <LoadingPanel /> : settingsQuery.isError ? <QueryError error={settingsQuery.error} retry={() => settingsQuery.refetch()} /> : <>
        <p className="text-sm leading-6 text-slate-600">These settings are workspace-wide for the CRM Engagement tab only. The standalone Organisation Engagement Report is unchanged. The derived end is the day before the next annual start. Academic-year presets require configuration.</p>
        {!manageable && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Only workspace administrators can change these settings.</p>}
        <div className="grid gap-5 md:grid-cols-2">
          <div className="space-y-2">
            <label htmlFor="academic-start" className="text-sm font-medium text-slate-800">Academic year starts (MM-DD)</label>
            <input id="academic-start" type="text" inputMode="numeric" maxLength={5} placeholder="e.g. 09-01" value={startValue} disabled={!manageable || saveMutation.isPending} onChange={(event) => { setAcademicStart(event.target.value); setSavedNotice(""); }} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 font-mono text-sm outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 disabled:bg-slate-100" aria-describedby="academic-help" />
            <p id="academic-help" className="text-xs leading-5 text-slate-500">Use month-day. February 29 is not supported. {nextStartLabel && !invalidStart ? `For example, the derived end date is ${nextStartLabel}.` : ""}</p>
          </div>
          <fieldset disabled={!manageable || saveMutation.isPending} className="space-y-2">
            <legend className="text-sm font-medium text-slate-800">COP classifications</legend>
            <div className="max-h-48 space-y-2 overflow-y-auto rounded-lg border border-slate-200 p-3" tabIndex={0} role="region" aria-label="Available group classifications">
              {settingsQuery.data?.classificationsState === "error" ? <p role="alert">Classifications failed to load. Reload before changing the mapping.</p> : settingsQuery.data?.classificationsState === "restricted" ? <p>Group classification access is restricted.</p> : classifications.length ? classifications.map((item) => <label key={item.id} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={selected.map(String).includes(String(item.id))} onChange={(event) => { setClassificationIds(event.target.checked ? [...selected, item.id] : selected.filter((id) => String(id) !== String(item.id))); setSavedNotice(""); }} className="h-4 w-4 accent-teal-800" />
                {item.name}
              </label>) : <p className="text-sm text-slate-500">No classifications are available.</p>}
            </div>
          </fieldset>
        </div>
        {saveMutation.isError && <p role="alert" className="text-sm text-rose-800">{saveMutation.error.message}</p>}
        {savedNotice && <p role="status" className="text-sm text-teal-800">{savedNotice}</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={!manageable || saveMutation.isPending || !!invalidStart || ["error", "restricted"].includes(settingsQuery.data?.classificationsState)} onClick={() => saveMutation.mutate()}>{saveMutation.isPending ? "Saving…" : "Save settings"}</Button>
          <Button variant="outline" disabled={saveMutation.isPending} onClick={() => { setAcademicStart(undefined); setClassificationIds(undefined); setSavedNotice(""); settingsQuery.refetch(); }}>Reload settings</Button>
        </div>
      </>}
    </CardContent>
  </Card>;
}

export function OrganisationEngagementPanel({ organizationId, tenantId, viewerId, onOpenMember }) {
  const [period, setPeriod] = useState("all");
  const [customDates, setCustomDates] = useState({ startDate: "", endDate: "" });
  const [includeDisabled, setIncludeDisabled] = useState(false);
  const [page, setPage] = useState(1);
  const [memberId, setMemberId] = useState("");
  const [eventRegistration, setEventRegistration] = useState("all");
  const membersPanel = useRef(null);
  const [showSettings, setShowSettings] = useState(false);
  const [categoryPages, setCategoryPages] = useState({});
  const [memberSort, setMemberSort] = useState({ by: "name", direction: "asc" });
  const sortMembers = (by) => {
    setPage(1);
    setCategoryPages({});
    setMemberSort(old => ({ by, direction: old.by === by && old.direction === "asc" ? "desc" : "asc" }));
  };
  const filters = useMemo(() => ({ organizationId, tenantId, viewerId, includeDisabled, period, ...customDates, page, memberId, memberSort, eventRegistration }), [organizationId, tenantId, viewerId, includeDisabled, period, customDates, page, memberId, memberSort, eventRegistration]);
  const customInvalid = period === "custom" && (!customDates.startDate || !customDates.endDate || customDates.startDate > customDates.endDate);
  const queryKey = ["organisation-engagement", tenantId, viewerId, organizationId, includeDisabled, period, customDates.startDate, customDates.endDate, page, memberId, memberSort.by, memberSort.direction, eventRegistration];
  const query = useQuery({
    queryKey,
    enabled: !!organizationId && !customInvalid,
    queryFn: () => getJson(`/api/crm/organisation-engagement?${buildParams(filters)}`, tenantId),
  });
  const resetFilters = (patch) => {
    setPage(1);
    setMemberId("");
    setEventRegistration("all");
    setCategoryPages({});
    patch();
  };
  const data = query.data;
  const memberRows = data?.members?.rows || [];
  const selectedMember = data?.selectedMember || memberRows.find((member) => String(member.id) === String(memberId));
  const categories = data?.categories || {};
  const toggleRegistrationFilter = () => {
    setPage(1);
    setMemberId("");
    setCategoryPages({});
    setEventRegistration(old => old === "none" ? "all" : "none");
    membersPanel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return <section className="space-y-6" aria-label="Organisation engagement">
    <div className="relative overflow-hidden rounded-2xl border border-[#c8d7d1] bg-[linear-gradient(115deg,#e9f2ee_0%,#f8f5eb_58%,#f7f6f1_100%)] px-5 py-6 sm:px-7">
      <div className="absolute -right-12 -top-16 h-56 w-56 rounded-full border border-teal-900/10" aria-hidden="true" />
      <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
        <div className="max-w-2xl">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-teal-900"><Activity className="h-4 w-4" /> Evidence first</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Organisation engagement</h2>
          <p className="mt-2 max-w-xl text-sm leading-6 text-slate-700">A view of recorded participation—not an assumption that missing records mean no activity.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="border-teal-900/20 bg-white/70 text-slate-800 hover:bg-white" onClick={() => setShowSettings((value) => !value)} aria-expanded={showSettings}>
            <Settings2 className="mr-2 h-4 w-4" />{showSettings ? "Hide settings" : "Settings"}
          </Button>
          <Button variant="outline" className="border-teal-900/20 bg-white/70 text-slate-800 hover:bg-white" disabled title="Downloads are not recorded by this view">
            <Download className="mr-2 h-4 w-4" />Downloads not recorded
          </Button>
        </div>
      </div>
    </div>
    {showSettings && <AcademicSettings organizationId={organizationId} tenantId={tenantId} viewerId={viewerId} onSaved={() => resetFilters(() => setPeriod("all"))} />}
    <Card className="border-slate-200/80 shadow-sm">
      <CardContent className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3 xl:items-end">
        <div className="space-y-1.5">
          <label htmlFor="engagement-period" className="text-xs font-semibold uppercase tracking-wide text-slate-600">Date range</label>
          <select id="engagement-period" value={period} onChange={(event) => resetFilters(() => setPeriod(event.target.value))} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-800 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/15">
            {PERIODS.map(([value, label]) => <option key={value} value={value} disabled={["current", "previous"].includes(value) && !data?.settings?.academicStart}>{label}</option>)}
          </select>
          {!data?.settings?.academicStart && <p className="text-xs text-slate-600">Academic years are unavailable until an administrator configures the workspace annual boundary.</p>}
        </div>
        {period === "custom" ? <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1.5"><label htmlFor="engagement-start" className="text-xs font-semibold uppercase tracking-wide text-slate-600">Start (UTC)</label><input id="engagement-start" type="date" value={customDates.startDate} onChange={(event) => resetFilters(() => setCustomDates((old) => ({ ...old, startDate: event.target.value })))} className="h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm" /></div>
          <div className="space-y-1.5"><label htmlFor="engagement-end" className="text-xs font-semibold uppercase tracking-wide text-slate-600">End (UTC)</label><input id="engagement-end" type="date" value={customDates.endDate} onChange={(event) => resetFilters(() => setCustomDates((old) => ({ ...old, endDate: event.target.value })))} className="h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm" /></div>
        </div> : <div className="flex min-h-10 items-center gap-2 rounded-md bg-slate-50 px-3 text-sm text-slate-600"><CalendarDays className="h-4 w-4 text-teal-800" />{data?.period?.label || "All available history"}</div>}
        <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={includeDisabled} onChange={(event) => resetFilters(() => setIncludeDisabled(event.target.checked))} className="h-4 w-4 accent-teal-800" /> Include disabled accounts
        </label>
        <p className="text-xs leading-5 text-slate-500 sm:col-span-2 xl:col-span-3">Date filters use UTC boundaries for all dated activity. Membership and group totals, and last platform activity, remain current snapshots independent of this date range.</p>
      </CardContent>
    </Card>
    {customInvalid && <p role="alert" className="text-sm text-rose-800">Choose a start and end date, with the start on or before the end.</p>}
    {customInvalid ? <EmptyState title="Choose a valid date range" message="Enter both UTC dates and make sure the start is on or before the end." /> : query.isFetching ? <LoadingPanel /> : query.isError ? <QueryError error={query.error} retry={() => query.refetch()} /> : !data ? <EmptyState title="Engagement is not available" message="No organisation data was returned." /> : <>
      <div className="space-y-2">
        <MetricCards membership={data.membership} period={data.period} />
        <p className="px-1 text-xs leading-5 text-slate-500">Currently linked members only; former affiliations are unavailable. Enabled account status is not a paid membership indicator. Missing historical records are shown as unavailable or not recorded, never as zero.</p>
      </div>
      {selectedMember && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3">
        <p className="text-sm text-teal-950">Member activity focus: <strong>{selectedMember.name}<SampleMark id={selectedMember.id} /></strong></p>
        <Button variant="outline" size="sm" onClick={() => resetFilters(() => setMemberId(""))}>Clear member focus</Button>
      </div>}
      <Card ref={membersPanel} className="scroll-mt-4 overflow-hidden border-slate-200/80 shadow-sm">
        <CardHeader className="flex flex-col gap-3 bg-[#f5f7f6] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div><CardTitle role="heading" aria-level={3} className="flex items-center gap-2 text-base"><Users className="h-4 w-4 text-teal-800" />Members</CardTitle><p className="mt-1 text-sm text-slate-600">Server-paginated list of members currently linked to this organisation.</p></div>
          <span className="text-sm font-medium text-slate-600">{data.members?.total ?? "—"} currently linked</span>
        </CardHeader>
        <CardContent className="p-0">
          {eventRegistration === "none" && <div role="status" className="flex flex-wrap items-center justify-between gap-3 border-b border-teal-200 bg-teal-50 px-5 py-3 text-sm text-teal-950">
            <span>Members with no confirmed event registrations · {data.period?.label}. Participation cards retain organisation totals.</span>
            <Button variant="outline" size="sm" onClick={toggleRegistrationFilter}>Clear registration filter</Button>
          </div>}
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Engagement members"><table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>
              {[["name", "Member"], ["enabled", "Account"], ["lastActivity", "Last platform activity"], ["registrations", "Registrations"], ["attendances", "Attendances"]].map(([field, label]) =>
                <EngagementMemberHeading key={field} field={field} label={label} sort={memberSort} onSort={sortMembers} />)}
              <th className="px-5 py-3 font-semibold">Activity</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">{memberRows.map((member) => <tr key={member.id} className="hover:bg-[#f8faf9]">
              <td className="px-5 py-3">
                <button type="button" onClick={() => onOpenMember?.(member.id)} className="font-medium text-teal-900 underline decoration-teal-300 underline-offset-2 hover:text-teal-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800">{member.name || `Member ${member.id}`}<SampleMark id={member.id} /></button>
              </td>
              <td className="px-5 py-3"><Badge variant="outline" className={member.enabled ? "border-teal-300 bg-teal-50 text-teal-800" : "border-slate-300 bg-slate-100 text-slate-600"}>{member.enabled ? "Enabled" : "Disabled"}</Badge></td>
              <td className="px-5 py-3 text-slate-600">{formatDate(member.lastActivity)}</td>
              <td className="px-5 py-3 font-mono text-slate-700">{member.registrations ?? "Not recorded"}</td><td className="px-5 py-3 font-mono text-slate-700">{member.attendances ?? "Not recorded"}</td>
              <td className="px-5 py-3"><Button variant={String(memberId) === String(member.id) ? "default" : "outline"} size="sm" onClick={() => { setCategoryPages({}); setMemberId(String(member.id) === String(memberId) ? "" : String(member.id)); setPage(1); }}>{String(memberId) === String(member.id) ? "Focused" : "View activity"}</Button></td>
            </tr>)}
            {!memberRows.length && <tr><td colSpan="6" className="px-5 py-8 text-center text-slate-600">No currently linked members match these filters.</td></tr>}
            </tbody>
          </table></div>
          <Pagination page={data.members?.page || page} pageSize={data.members?.pageSize || 50} total={data.members?.total || 0} onChange={(next) => setPage(next)} />
        </CardContent>
      </Card>
      {selectedMember && <MemberDetailCategories filters={filters} categories={categories} period={data.period} tenantId={tenantId} categoryPages={categoryPages} setCategoryPages={setCategoryPages} selectedMember={selectedMember} retry={() => query.refetch()} />}
      {!selectedMember && <div className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div><h3 className="text-lg font-semibold tracking-tight text-slate-900">Recorded participation</h3><p className="text-sm text-slate-600">Each source reports its own coverage and record state.</p></div>
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          {CATEGORY_META.map(([key, title]) => <CategoryDetail key={key} category={key} title={title} initialPayload={categories[key]} filters={filters} period={data.period} eventRegistration={eventRegistration} onRegistrationFilter={toggleRegistrationFilter} tenantId={tenantId} page={categoryPages[key] || 1} retry={() => query.refetch()} onPage={(next) => setCategoryPages((old) => ({ ...old, [key]: next }))} />)}
        </div>
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950"><strong>Contribution coverage:</strong> contributions based on job profiles are not supported by this view and are not included in totals. Downloads are not recorded here.</p>
      </div>}
    </>}
    {!customInvalid && <OrganisationCommunicationsSection
      key={JSON.stringify([tenantId, viewerId, organizationId, includeDisabled, period, period === "custom" ? customDates.startDate : "", period === "custom" ? customDates.endDate : "", memberId])}
      organizationId={organizationId}
      tenantId={tenantId}
      viewerId={viewerId}
      includeDisabled={includeDisabled}
      period={period}
      startDate={customDates.startDate}
      endDate={customDates.endDate}
      memberId={memberId}
    />}
  </section>;
}

function CategoryDetail({ category, title, initialPayload, filters, tenantId, page, onPage, retry, period, eventRegistration, onRegistrationFilter }) {
  const shouldFetch = page > 1;
  const params = buildParams(filters, { category, detailPage: String(page) });
  const query = useQuery({
    queryKey: ["organisation-engagement-category", tenantId, filters.viewerId, filters.organizationId, filters.includeDisabled, filters.period, filters.startDate, filters.endDate, filters.memberId, filters.memberSort.by, filters.memberSort.direction, filters.eventRegistration, category, page],
    enabled: shouldFetch,
    queryFn: () => getJson(`/api/crm/organisation-engagement?${params}`, tenantId),
  });
  const fetched = query.data?.categories?.[category] || query.data?.[category] || (query.data?.state ? query.data : null);
  return <CategorySection category={category} title={title} payload={shouldFetch ? fetched : initialPayload} loading={shouldFetch && query.isFetching} error={shouldFetch ? query.error : null} retry={shouldFetch ? () => query.refetch() : retry} page={page} onPage={onPage} selectedMember={filters.memberId} period={period} eventRegistration={eventRegistration} onRegistrationFilter={onRegistrationFilter} />;
}

function MemberDetailCategories({ filters, categories, period, tenantId, categoryPages, setCategoryPages, selectedMember, retry }) {
  return <div className="space-y-4">
    <div><h3 className="text-lg font-semibold tracking-tight text-slate-900">Member activity detail</h3><p className="text-sm text-slate-600">Evidence linked to {selectedMember.name} within this organisation. Clear the focus to return to the organisation-wide view.</p></div>
    <div className="grid gap-4 xl:grid-cols-2">
      {CATEGORY_META.map(([key, title]) => <CategoryDetail key={key} category={key} title={title} initialPayload={categories[key]} filters={filters} period={period} tenantId={tenantId} page={categoryPages[key] || 1} retry={retry} onPage={(next) => setCategoryPages((old) => ({ ...old, [key]: next }))} />)}
    </div>
    <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950"><strong>Coverage note:</strong> Job-profile contributions and downloads are not recorded in this view.</p>
  </div>;
}

export default function OrganisationEngagementTab(props) {
  return <OrganisationEngagementPanel key={`${props.tenantId}:${props.viewerId}:${props.organizationId}`} {...props} />;
}
