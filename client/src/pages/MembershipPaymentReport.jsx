import { SampleMark } from "@/components/common/useSampleRecords";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, CreditCard, Download, Loader2, Search, X } from "lucide-react";
import { Link } from "react-router-dom";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { createPageUrl } from "@/utils";
import "./MembershipPaymentReport.css";

const FEATURE_ID = "commerce.membership-payment-report";
const MEMBERS_PERMISSION = "crm.members";
const PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_MAX_LENGTH = 200;

const FALLBACK_METHODS = [
  { value: "all", label: "All payment methods" },
  { value: "card", label: "Card" },
  { value: "monthly_card", label: "Monthly card" },
  { value: "direct_debit", label: "Direct Debit" },
  { value: "monthly_direct_debit", label: "Monthly Direct Debit" },
  { value: "upfront", label: "Upfront" },
  { value: "invoice", label: "Invoice" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "other", label: "Other" },
];

function humanise(value) {
  if (!value) return "Unknown";
  return String(value).replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatDate(value) {
  if (!value) return "Unknown";
  const parsed = new Date(String(value).includes("T") ? value : `${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return "Unknown";
  return parsed.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function exportFilename(response, method) {
  const disposition = response.headers.get("content-disposition") || "";
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const quoted = disposition.match(/filename="([^"]+)"/i)?.[1];
  const plain = disposition.match(/filename=([^;]+)/i)?.[1]?.trim();
  let supplied = encoded ? decodeURIComponent(encoded) : quoted || plain;
  supplied = supplied?.split(/[\\/]/).pop().replace(/[\r\n"]/g, "");
  return supplied || `individual-membership-payment-report-${method}.csv`;
}

function normaliseSearch(value) {
  return String(value || "").trim().slice(0, SEARCH_MAX_LENGTH);
}

export default function MembershipPaymentReport() {
  const { isFeatureExcluded, isAccessReady, sessionValidated } = useMemberAccess();
  const [page, setPage] = useState(1);
  const [paymentMethod, setPaymentMethod] = useState("all");
  const [expiry, setExpiry] = useState("all");
  const [sort, setSort] = useState(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportInFlight = useRef(false);
  const exportController = useRef(null);
  const exportRequestId = useRef(0);
  const hasReportAccess = isAccessReady && sessionValidated && !isFeatureExcluded(FEATURE_ID);
  const clientCanViewMembers = isAccessReady && !isFeatureExcluded(MEMBERS_PERMISSION);

  useEffect(() => {
    if (isAccessReady && !hasReportAccess) {
      window.location.href = createPageUrl("Events");
    }
  }, [hasReportAccess, isAccessReady]);

  useEffect(() => {
    const value = normaliseSearch(search);
    const timer = window.setTimeout(() => setDebouncedSearch(value), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => () => exportController.current?.abort(), []);

  const query = useQuery({
    queryKey: ["membership-payment-report", page, paymentMethod, expiry, debouncedSearch, sort],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        method: paymentMethod,
        expiry,
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (sort) {
        params.set("sortBy", sort.field);
        params.set("sortDirection", sort.direction);
      }
      const response = await fetch(`/api/admin/membership-payment-report?${params}`, {
        credentials: "include",
        signal,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Failed to load membership payments");
      return body;
    },
    enabled: hasReportAccess,
    staleTime: 30_000,
  });

  const methods = useMemo(() => {
    const returned = Array.isArray(query.data?.methods) ? query.data.methods : [];
    const byValue = new Map(FALLBACK_METHODS.map((item) => [item.value, item]));
    for (const item of returned) {
      if (item?.value && item?.label) byValue.set(item.value, item);
    }
    return [...byValue.values()];
  }, [query.data?.methods]);
  const methodLabels = useMemo(
    () => new Map(methods.map((method) => [method.value, method.label])),
    [methods],
  );

  const rows = Array.isArray(query.data?.rows) ? query.data.rows : [];
  const total = Number(query.data?.total) || 0;
  const responsePageSize = Number(query.data?.pageSize) || PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(total / responsePageSize));
  const canViewMembers = clientCanViewMembers && query.data?.canViewMembers === true;
  const isDebouncing = normaliseSearch(search) !== debouncedSearch;
  const isLoadingResults = isDebouncing || query.isLoading || query.isFetching;
  const upfrontView = paymentMethod === "upfront";
  const directDebitView = ["direct_debit", "monthly_direct_debit"].includes(paymentMethod);
  const showCollectionAmount = directDebitView || paymentMethod === "all";
  // Keep each report variant readable; overflow stays inside the results region.
  const columnWidths = [
    200, 260, ...(!upfrontView ? [190] : []), 120, 160, 150, 190,
    ...(!upfrontView ? [150, 260] : []),
    ...(!directDebitView ? [250] : []),
    270,
    ...(showCollectionAmount ? [210] : []),
    ...(upfrontView ? [230] : []),
  ];
  const minimumTableWidth = columnWidths.reduce((width, column) => width + column, 0);

  const cancelExport = () => {
    exportRequestId.current += 1;
    exportController.current?.abort();
    exportController.current = null;
    exportInFlight.current = false;
    setIsExporting(false);
    setExportError("");
  };

  const changeMethod = (value) => {
    cancelExport();
    setPaymentMethod(value);
    setSort(null);
    setPage(1);
  };

  const changeSort = (field) => {
    cancelExport();
    setSort((current) => ({
      field,
      direction: current?.field === field && current.direction === "asc" ? "desc" : "asc",
    }));
    setPage(1);
  };

  const changeSearch = (event) => {
    cancelExport();
    setSearch(event.target.value);
    setPage(1);
  };

  const clearSearch = () => {
    cancelExport();
    setSearch("");
    setDebouncedSearch("");
    setPage(1);
  };

  const downloadCsv = async () => {
    if (exportInFlight.current || isDebouncing) return;
    exportInFlight.current = true;
    setIsExporting(true);
    setExportError("");
    const requestId = ++exportRequestId.current;
    const controller = new AbortController();
    exportController.current = controller;
    try {
      const params = new URLSearchParams({ format: "csv", method: paymentMethod, expiry });
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (sort) {
        params.set("sortBy", sort.field);
        params.set("sortDirection", sort.direction);
      }
      const response = await fetch(`/api/admin/membership-payment-report?${params}`, {
        credentials: "include",
        signal: controller.signal,
      });
      if (requestId !== exportRequestId.current) return;
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "Failed to export membership payments");
      }
      const blob = await response.blob();
      if (requestId !== exportRequestId.current) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = exportFilename(response, paymentMethod);
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) {
      if (requestId === exportRequestId.current && error?.name !== "AbortError") {
        setExportError(error?.message || "Failed to export membership payments");
      }
    } finally {
      if (requestId === exportRequestId.current) {
        exportController.current = null;
        exportInFlight.current = false;
        setIsExporting(false);
      }
    }
  };

  if (!hasReportAccess) {
    return (
      <div className="membership-payment-report p-4 sm:p-6 lg:p-8 space-y-4" data-testid="membership-payment-report">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  return (
    <div className="membership-payment-report p-4 sm:p-6 lg:p-8 space-y-6" data-testid="membership-payment-report">
      <div>
        <div className="flex items-center gap-2">
          <CreditCard className="h-6 w-6 shrink-0 text-slate-600" />
          <h1 className="text-2xl font-bold text-slate-900" data-testid="text-page-title">
            Individual Membership Payment Report
          </h1>
        </div>
        <p className="mt-1 text-slate-600">
          {upfrontView
            ? "Upfront memberships and their renewal dates, including overdue renewals."
            : "Current individual membership payment methods and the next evidenced collection date."}
        </p>
      </div>

      <Card className="min-w-0 max-w-full">
        <CardHeader className="p-4 sm:p-6 pb-3 sm:pb-3">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex w-full min-w-0 flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-end">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="membership-payment-search">Find member</Label>
                <div className="relative w-full sm:w-72 max-w-full">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <Input
                    id="membership-payment-search"
                    type="search"
                    value={search}
                    onChange={changeSearch}
                    maxLength={SEARCH_MAX_LENGTH}
                    placeholder="Search name or email"
                    className="pl-9 pr-9"
                    data-testid="input-payment-member-search"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={clearSearch}
                      aria-label="Clear member search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      data-testid="button-clear-payment-search"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="membership-payment-method">Payment method</Label>
                <Select value={paymentMethod} onValueChange={changeMethod}>
                  <SelectTrigger id="membership-payment-method" className="w-full sm:w-64" data-testid="select-payment-method">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {methods.map((method) => (
                      <SelectItem key={method.value} value={method.value}>{method.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="membership-expiry-filter">Membership expiry</Label>
                <Select value={expiry} onValueChange={(value) => {
                  cancelExport();
                  setExpiry(value);
                  setPage(1);
                }}>
                  <SelectTrigger id="membership-expiry-filter" className="w-full sm:w-64" data-testid="select-membership-expiry">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All expiry dates</SelectItem>
                    <SelectItem value="not_expired">Not expired</SelectItem>
                    <SelectItem value="expired_within_90">Expired within 90 days</SelectItem>
                    <SelectItem value="expired_over_90">Expired over 90 days ago</SelectItem>
                    <SelectItem value="unknown">Expiry unknown</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-3 sm:w-auto sm:justify-end">
              {!isLoadingResults && !query.error && (
                <p className="text-sm text-slate-500" data-testid="text-result-count">
                  {total} member{total === 1 ? "" : "s"}
                </p>
              )}
              <Button
                variant="outline"
                onClick={downloadCsv}
                disabled={isExporting || isDebouncing}
                data-testid="button-download-payment-report"
              >
                {isExporting ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                {isExporting ? "Downloading…" : "Download CSV"}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="min-w-0 p-4 pt-0 sm:p-6 sm:pt-0">
          {expiry !== "all" && (
            <p className="mb-4 text-sm text-muted-foreground">
              Based on the membership term’s saved expiry date, not payment due dates or grace entitlement.
              NMC journal eligibility uses additional rules, so totals may differ.
            </p>
          )}
          {exportError && (
            <Alert variant="destructive" className="mb-4">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription data-testid="text-export-error">{exportError}</AlertDescription>
            </Alert>
          )}
          {isLoadingResults ? (
            <div className="space-y-2" role="status" aria-label="Loading membership payments" data-testid="membership-payment-loading">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : query.error ? (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription data-testid="text-report-error">{query.error.message}</AlertDescription>
            </Alert>
          ) : rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500" data-testid="text-no-payment-rows">
              {debouncedSearch
                ? `No individual memberships match “${debouncedSearch}”.`
                : "No individual memberships match these filters."}
            </p>
          ) : (
            <>
              <div className="max-w-full overflow-x-auto rounded-md border" role="region" aria-label="Membership payment results" tabIndex={0}>
                <table className="payment-results-table w-full text-sm" style={{ minWidth: minimumTableWidth }}>
                  <colgroup>
                    {columnWidths.map((width, index) => <col key={index} style={{ width }} />)}
                  </colgroup>
                  <thead>
                    <tr className="border-b bg-slate-50 text-left text-slate-600">
                      <th className="px-3 py-2 font-medium">Member</th>
                      <th className="px-3 py-2 font-medium">Email</th>
                      {!upfrontView && <th className="px-3 py-2 font-medium">Tier</th>}
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Payment method</th>
                      <th className="px-3 py-2 font-medium">Membership expiry</th>
                      <th className="px-3 py-2 font-medium">Expiry / grace countdown</th>
                      {!upfrontView && (
                        <>
                          <th className="px-3 py-2 font-medium whitespace-nowrap"
                            aria-sort={directDebitView ? (sort?.field === "nextPaymentDate" ? (sort.direction === "asc" ? "ascending" : "descending") : "none") : undefined}>
                            {directDebitView ? <button type="button" onClick={() => changeSort("nextPaymentDate")}
                              className="rounded text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              aria-label={`Sort by next payment date ${sort?.field === "nextPaymentDate" && sort.direction === "asc" ? "descending" : "ascending"}`}>
                              Next payment <span aria-hidden="true">{sort?.field === "nextPaymentDate" ? sort.direction === "asc" ? "↑" : "↓" : "↕"}</span>
                            </button> : "Next payment"}
                          </th>
                          <th className="px-3 py-2 font-medium">Schedule</th>
                        </>
                      )}
                       {!directDebitView && <th className="px-3 py-2 font-medium"
                         aria-sort={upfrontView ? (sort?.field === "renewalDate" ? (sort.direction === "asc" ? "ascending" : "descending") : "none") : undefined}>
                         {upfrontView ? <button type="button" onClick={() => changeSort("renewalDate")}
                           className="rounded text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                           aria-label={`Sort by membership renewal date ${sort?.field === "renewalDate" && sort.direction === "asc" ? "descending" : "ascending"}`}>
                           Membership renewal <span aria-hidden="true">{sort?.field === "renewalDate" ? sort.direction === "asc" ? "↑" : "↓" : "↕"}</span>
                         </button> : "Membership renewal"}
                       </th>}
                      <th className="px-3 py-2 font-medium">{directDebitView ? "Collection structure" : "Next structure"}</th>
                      {showCollectionAmount && <th className="px-3 py-2 font-medium">Next payment amount</th>}
                      {upfrontView && <th className="px-3 py-2 font-medium" title="Projected renewal amount including applicable VAT; not a commitment or scheduled payment">Next renewal amount (projected)</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.memberId} className={`border-b last:border-0 ${row.expiryTone === "grace" ? "bg-orange-50" : row.expiryTone === "expired" ? "bg-red-50" : ""}`} data-testid={`row-payment-${row.memberId}`}>
                        <td className="px-3 py-2 font-medium">
                          {canViewMembers ? (
                            <Link className="text-primary hover:underline" to={`/members/${encodeURIComponent(row.memberId)}`}>
                              {row.name || "Unknown"}
                            </Link>
                          ) : row.name || "Unknown"}
                          <SampleMark id={row.memberId} />
                        </td>
                        <td className="px-3 py-2">{row.email || "Unknown"}</td>
                        {!upfrontView && <td className="px-3 py-2">{row.tier || "Unknown"}</td>}
                        <td className="px-3 py-2"><Badge variant="outline">{row.statusLabel || humanise(row.status)}</Badge></td>
                        <td className="px-3 py-2">
                          {methodLabels.get(row.paymentMethod) || humanise(row.paymentMethod)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{formatDate(row.currentExpiryDate)}</td>
                        <td className="px-3 py-2">
                          {row.expiryTiming || "Expiry unknown"}
                        </td>
                        {!upfrontView && (
                          <>
                            <td className="px-3 py-2 whitespace-nowrap">{formatDate(row.nextPaymentDate)}</td>
                            <td className="px-3 py-2">{row.paymentArrangement || humanise(row.scheduleState)}</td>
                          </>
                        )}
                        {!directDebitView && <td className="px-3 py-2">
                          {row.renewalDate && <div className="whitespace-nowrap">{formatDate(row.renewalDate)}</div>}
                          {row.paymentMethod === "upfront"
                            ? !row.renewalDate && (row.renewalLabel || "Renewal date missing")
                            : <>
                                <div className="text-xs text-muted-foreground">{row.renewalLabel || "—"}</div>
                                {row.renewalLabel && <div className="text-xs text-muted-foreground">Reporting only; subject to membership status. No renewal or payment is booked.</div>}
                              </>}
                        </td>}
                        <td className="px-3 py-2">
                          {row.nextStructureName && <div>{row.nextStructureName}</div>}
                          {row.paymentMethod === "upfront"
                            ? row.nextStructureState?.startsWith("Review required") && <div>{row.nextStructureState}</div>
                            : <div className="text-xs text-muted-foreground">{row.nextStructureState || "—"}</div>}
                        </td>
                        {showCollectionAmount && <td className="px-3 py-2">
                          {Number.isFinite(row.nextPaymentAmount) && row.nextPaymentCurrency
                            ? <span className="whitespace-nowrap">{new Intl.NumberFormat("en-GB", { style: "currency", currency: row.nextPaymentCurrency }).format(row.nextPaymentAmount)}</span>
                            : ["direct_debit", "monthly_direct_debit"].includes(row.paymentMethod) ? row.nextPaymentAmountState || "Unavailable" : "—"}
                          {Number.isFinite(row.nextPaymentAmount) && <div className="text-xs text-muted-foreground">{row.nextPaymentAmountState}</div>}
                        </td>}
                        {upfrontView && <td className="px-3 py-2" title={row.nextRenewalAmountState}>
                          {Number.isFinite(row.nextRenewalAmount) && row.nextRenewalCurrency
                            ? <span className="whitespace-nowrap">{new Intl.NumberFormat("en-GB", { style: "currency", currency: row.nextRenewalCurrency }).format(row.nextRenewalAmount)}</span>
                            : row.nextRenewalAmountState || "Review required"}
                        </td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {totalPages > 1 && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
                  <Button variant="outline" size="sm" onClick={() => setPage((value) => Math.max(1, value - 1))}
                    disabled={page <= 1 || query.isFetching}>Previous</Button>
                  <span className="text-sm text-slate-600 whitespace-nowrap">Page {page} of {totalPages}</span>
                  <Button variant="outline" size="sm" onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
                    disabled={page >= totalPages || query.isFetching}>Next</Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}