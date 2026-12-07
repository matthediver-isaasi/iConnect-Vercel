import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ChevronLeft, ChevronRight, Mail, RefreshCw } from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function formatDate(value) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function formatNumber(value) {
  return value == null ? "Not recorded" : new Intl.NumberFormat().format(value);
}

function formatRate(value) {
  return value == null ? "Not recorded" : `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)}%`;
}

function formatChange(value) {
  if (value == null) return "Not recorded";
  const amount = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format(value);
  return `${amount} vs previous`;
}

function statusTitle(state) {
  return ({
    restricted: "Access restricted",
    not_recorded: "Not recorded",
    error: "Source unavailable",
    empty: "No recorded sends",
  })[state] || "Communications unavailable";
}

async function getCommunications(url, tenantId, signal) {
  const response = await adminFetch(url, { signal }, tenantId);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      message = body.error || body.message || message;
    } catch (_) {}
    throw new Error(message);
  }
  const body = await response.json();
  return body.communications;
}

function Summary({ summary }) {
  const items = [
    ["Accepted sends", summary?.sent, "Accepted by the source; delivery is not confirmed."],
    ["Unique opened emails", summary?.opened, "Signals, not proof that a person read a message."],
    ["Recorded opt-outs", summary?.optOuts, "Campaign-linked unsubscribes recorded to date."],
    ["Open rate", summary?.openRate == null ? null : formatRate(summary.openRate), "Reported rate for the selected send-date cohort."],
  ];
  return <dl className="grid grid-cols-2 gap-px border-b border-slate-200 bg-slate-200 lg:grid-cols-4">
    {items.map(([label, value, note]) => <div key={label} className="min-w-0 bg-white px-4 py-4 sm:px-5">
      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
      <dd>
        <span className="mt-1 block font-mono text-xl font-semibold text-slate-900">{typeof value === "string" ? value : formatNumber(value)}</span>
        <span className="mt-1 block text-xs leading-5 text-slate-500">{note}</span>
      </dd>
    </div>)}
  </dl>;
}

function Trends({ comparison }) {
  if (!comparison) return null;
  const current = comparison.current || {};
  const previous = comparison.previous || {};
  const metrics = comparison.metrics || {};
  const periodText = (period) => `${formatDate(period?.start)}–${formatDate(period?.end)}`;
  const rows = [
    ["Accepted sends", metrics.sent],
    ["Unique opened emails", metrics.opened],
    ["Recorded opt-outs", metrics.optOuts],
  ];
  return <section aria-label="Communications comparison" className="border-b border-slate-200 bg-[#f8faf9] px-4 py-4 sm:px-5">
    <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
      <h4 className="text-sm font-semibold text-slate-900">{comparison.label || "Period comparison"}</h4>
      <p className="text-xs text-slate-600">Current {periodText(current)} UTC · Previous {periodText(previous)} UTC</p>
    </div>
    {comparison.noPreviousSends && <p className="mt-3 text-sm font-medium text-slate-700">No previous sends</p>}
      <ul className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        {rows.map(([label, metric]) => <li key={label} className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-slate-600">{label}</span>
          <span className="font-mono font-medium text-slate-900">
            {formatNumber(metric?.current)} vs {formatNumber(metric?.previous)} · {formatChange(metric?.change)}
            {metric?.previous !== 0 && metric?.previous != null && metric?.percentChange != null
              ? ` · ${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, signDisplay: "always" }).format(metric.percentChange)}%`
              : ""}
          </span>
        </li>)}
      </ul>
  </section>;
}

function Pagination({ page, pageSize, total, onChange }) {
  const pages = Math.max(1, Math.ceil((total || 0) / (pageSize || 50)));
  const start = total ? (page - 1) * pageSize + 1 : 0;
  const end = Math.min(page * pageSize, total || 0);
  return <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
    <span>{total ? `${start}–${end} of ${total} communications` : "No recorded rows"}</span>
    <div className="flex items-center gap-2">
      <Button variant="outline" size="sm" onClick={() => onChange(Math.max(1, page - 1))} disabled={page <= 1} aria-label="Previous communications page">
        <ChevronLeft className="mr-1 h-4 w-4" /> Previous
      </Button>
      <span aria-live="polite">Page {page} of {pages}</span>
      <Button variant="outline" size="sm" onClick={() => onChange(Math.min(pages, page + 1))} disabled={page >= pages} aria-label="Next communications page">
        Next <ChevronRight className="ml-1 h-4 w-4" />
      </Button>
    </div>
  </div>;
}

export default function OrganisationCommunicationsSection({
  organizationId, tenantId, viewerId, includeDisabled, period, startDate, endDate, memberId,
}) {
  const [page, setPage] = useState(1);
  const queryKey = ["organisation-engagement-communications", tenantId, viewerId, organizationId, includeDisabled, period, period === "custom" ? startDate : "", period === "custom" ? endDate : "", memberId || "", page];
  const query = useQuery({
    queryKey,
    enabled: !!organizationId && (period !== "custom" || (!!startDate && !!endDate && startDate <= endDate)),
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        view: "communications",
        organizationId: String(organizationId),
        includeDisabled: String(includeDisabled),
        period,
        communicationsPage: String(page),
      });
      if (period === "custom") {
        if (startDate) params.set("startDate", startDate);
        if (endDate) params.set("endDate", endDate);
      }
      if (memberId) params.set("memberId", String(memberId));
      return getCommunications(`/api/crm/organisation-engagement?${params}`, tenantId, signal);
    },
  });
  const payload = query.data;
  const state = payload?.state;
  const available = state === "available" || state === "empty";

  return <Card className="overflow-hidden border-slate-200/80 shadow-sm" aria-label="Organisation communications">
    <CardHeader className="flex flex-col gap-2 bg-[#f5f7f6] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <CardTitle role="heading" aria-level={3} className="flex items-center gap-2 text-base text-slate-900">
          <Mail className="h-4 w-4 text-teal-800" /> Communications
        </CardTitle>
        <p className="mt-1 text-sm text-slate-600">Campaign engagement evidence for accepted sends.</p>
        {payload?.message && <p className="mt-1 max-w-3xl text-sm leading-5 text-slate-600">{payload.message}</p>}
      </div>
      {state && <Badge variant="outline" className={`shrink-0 capitalize ${available ? "border-teal-300 bg-teal-50 text-teal-800" : "border-slate-300 bg-white text-slate-600"}`}>{state.replaceAll("_", " ")}</Badge>}
    </CardHeader>
    {query.isFetching && !payload ? <div className="space-y-3 p-5" aria-label="Loading communications" aria-busy="true">
      <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
      <div className="h-20 animate-pulse rounded-lg bg-slate-100" />
      <div className="h-20 animate-pulse rounded-lg bg-slate-100" />
    </div> : query.isError ? <div className="p-4">
      <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900 sm:flex-row sm:items-center sm:justify-between">
        <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0" />{query.error?.message || "Communications could not be loaded."}</span>
        <Button variant="outline" size="sm" onClick={() => query.refetch()}><RefreshCw className="mr-2 h-4 w-4" />Retry</Button>
      </div>
    </div> : !payload ? <div className="p-5 text-sm text-slate-600">Communications evidence is not available for this view.
      <Button variant="outline" size="sm" className="ml-3" onClick={() => query.refetch()}>Retry source</Button>
    </div> :
      !available ? <div className="m-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-5 py-6">
        <p className="font-medium text-slate-800">{statusTitle(state)}</p>
        <p className="mt-1 text-sm leading-6 text-slate-600">{payload.message || "Missing or unavailable evidence is not counted as zero."}</p>
        {state === "error" || state === "not_recorded" ? <Button variant="outline" size="sm" className="mt-4" onClick={() => query.refetch()}><RefreshCw className="mr-2 h-4 w-4" />Retry source</Button> : null}
      </div> : <>
        <CardContent className="p-0">
          <Summary summary={payload.summary} />
          <Trends comparison={payload.comparison} />
          {payload.undatedSent > 0 && <p className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-5 text-amber-950 sm:px-5">
            <strong>Undated coverage:</strong> {formatNumber(payload.undatedSent)} accepted {payload.undatedSent === 1 ? "send has" : "sends have"} no reliable send date. Included in all-time history only; excluded from dated totals and trends. No campaign creation date is substituted.
          </p>}
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Communications records">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>
                <th scope="col" className="px-4 py-3 font-semibold sm:px-5">Campaign</th>
                <th scope="col" className="px-4 py-3 font-semibold sm:px-5">Send date (UTC)</th>
                <th scope="col" className="px-4 py-3 font-semibold sm:px-5">Accepted sends</th>
                <th scope="col" className="px-4 py-3 font-semibold sm:px-5">Unique opened</th>
                <th scope="col" className="px-4 py-3 font-semibold sm:px-5">Open rate</th>
                <th scope="col" className="px-4 py-3 font-semibold sm:px-5">Opt-outs</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {(payload.rows || []).map((row) => <tr key={row.id} className="align-top hover:bg-[#f8faf9]">
                  <td className="px-4 py-3 sm:px-5"><p className="font-medium text-slate-900">{row.title || "Untitled campaign"}</p>{row.subject && <p className="mt-1 max-w-sm break-words text-xs text-slate-500">{row.subject}</p>}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600 sm:px-5">{formatDate(row.date)}</td>
                  <td className="px-4 py-3 font-mono text-slate-700 sm:px-5">{formatNumber(row.sent)}</td>
                  <td className="px-4 py-3 font-mono text-slate-700 sm:px-5">{formatNumber(row.opened)}</td>
                  <td className="px-4 py-3 font-mono text-slate-700 sm:px-5">{formatRate(row.openRate)}</td>
                  <td className="px-4 py-3 font-mono text-slate-700 sm:px-5">{formatNumber(row.optOuts)}</td>
                </tr>)}
                {!payload.rows?.length && <tr><td colSpan="6" className="px-5 py-6 text-center text-slate-600">No recorded communications in this view.</td></tr>}
              </tbody>
            </table>
          </div>
          <Pagination page={payload.page || page} pageSize={payload.pageSize || 50} total={payload.total ?? 0} onChange={setPage} />
          <div className="space-y-2 border-t border-slate-100 px-4 py-4 text-xs leading-5 text-slate-600 sm:px-5">
            <p>Metrics use send-date cohorts: opens and opt-outs are counted to date, so older cohorts have had longer to accumulate engagement. Accepted sends do not confirm delivery. Opens are signals, not proof of human reading.</p>
            <p>Opt-outs are deduplicated, campaign-linked recorded unsubscribes—not a complete consent history. Complaints, bounces, preferences and pre-send exclusions are not included.</p>
          </div>
        </CardContent>
      </>}
  </Card>;
}
