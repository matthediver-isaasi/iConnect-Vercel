import { SampleMark } from "@/components/common/useSampleRecords";
import { useEffect, useId, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gift, RefreshCw, Search, Ban } from "lucide-react";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { adminFetch } from "@/lib/adminFetch";
import { createPageUrl } from "@/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { daysUntil, filterComplimentaryMemberships, STATE_LABELS } from "@/lib/complimentaryMembershipReport.mjs";

const ENDPOINT = "/api/reports/complimentary-memberships";
const QUERY_KEY = "complimentary-membership-report";

const formatDate = value => value ? new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
const formatDateTime = value => value ? new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const STATE_STYLES = {
  available: "bg-emerald-100 text-emerald-800 border-emerald-200",
  reserved: "bg-amber-100 text-amber-800 border-amber-200",
  redeemed: "bg-sky-100 text-sky-800 border-sky-200",
  withdrawn: "bg-slate-100 text-slate-700 border-slate-200",
  revoked: "bg-red-100 text-red-800 border-red-200",
};
const MODE_LABELS = { purchaser: "Offered to the booker", attendees: "Offered to each attendee" };

function EventSearch({ events, selected, onSelect }) {
  const [search, setSearch] = useState(selected?.title || "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const term = search.trim().toLowerCase();
  // Typed text matches from the start of the title first, then anywhere.
  const choices = term && term !== (selected?.title || "").toLowerCase()
    ? [...events.filter(e => e.title.toLowerCase().startsWith(term)), ...events.filter(e => !e.title.toLowerCase().startsWith(term) && e.title.toLowerCase().includes(term))]
    : events;
  const choose = event => { onSelect(event); setSearch(event?.title || ""); setOpen(false); setActive(0); };
  return <div className="space-y-1.5">
    <label htmlFor={`${listId}-input`} className="text-sm font-medium">Event</label>
    <div className="relative" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); setSearch(selected?.title || ""); } }}>
      <Search aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
      <Input id={`${listId}-input`} data-testid="complimentary-event-search" className="pl-9" role="combobox" autoComplete="off"
        aria-autocomplete="list" aria-expanded={open} aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        placeholder="Start typing an event name…" value={search}
        onFocus={() => { setOpen(true); setActive(0); }}
        onChange={event => { setSearch(event.target.value); setOpen(true); setActive(0); }}
        onKeyDown={event => {
          if (event.key === "Escape") { setOpen(false); setSearch(selected?.title || ""); }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault(); setOpen(true);
            setActive(value => Math.max(0, Math.min(choices.length, value + (event.key === "ArrowDown" ? 1 : -1))));
          }
          if (event.key === "Enter" && open) { event.preventDefault(); choose(active === 0 ? null : choices[active - 1]); }
        }} />
      {open && <div id={listId} role="listbox" aria-label="Events" data-testid="complimentary-event-options"
        className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-md border bg-popover p-1 shadow-md">
        <button type="button" id={`${listId}-0`} role="option" aria-selected={active === 0}
          className="w-full rounded px-3 py-2 text-left text-sm hover:bg-accent aria-selected:bg-accent"
          onMouseDown={event => event.preventDefault()} onClick={() => choose(null)}>All events</button>
        {choices.map((event, index) => <button type="button" role="option" id={`${listId}-${index + 1}`} key={event.id}
          aria-selected={active === index + 1} className="w-full rounded px-3 py-2 text-left text-sm hover:bg-accent aria-selected:bg-accent"
          onMouseDown={e => e.preventDefault()} onClick={() => choose(event)}>
          <span className="block font-medium">{event.title}<SampleMark id={event.id} /></span>
          {event.startDate && <span className="text-xs text-muted-foreground">{formatDate(event.startDate)}</span>}
        </button>)}
        {choices.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">No events match.</p>}
      </div>}
    </div>
  </div>;
}

function RedeemableUntil({ item }) {
  if (!["available", "reserved"].includes(item.state)) return <span className="text-muted-foreground">—</span>;
  if (!item.tier.isActive) return <span className="text-red-700">Tier switched off</span>;
  if (!item.redeemableUntil) return <span>No end date</span>;
  const days = daysUntil(item.redeemableUntil);
  return <span>
    <span className="block">{formatDate(item.redeemableUntil)}</span>
    <span className={`text-xs ${days < 0 ? "text-red-700" : days <= 30 ? "text-amber-700" : "text-muted-foreground"}`}>
      {days < 0 ? "Tier has ended" : days === 0 ? "Last day" : `${days} day${days === 1 ? "" : "s"} left`}
    </span>
  </span>;
}

function RevokeDialog({ item, onClose, onRevoked }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const recipient = item.recipient.name || item.recipient.email || "this recipient";
  const submit = async () => {
    if (!reason.trim()) { setError("Enter a reason for revoking."); return; }
    setSaving(true); setError("");
    try {
      const response = await adminFetch(ENDPOINT, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entitlementId: item.id, reason: reason.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setError(data.error || "Unable to revoke right now. Nothing was changed."); return; }
      await onRevoked();
    } catch {
      setError("Unable to revoke right now. Nothing was changed.");
    } finally { setSaving(false); }
  };
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent className="max-w-md" data-testid="complimentary-revoke-dialog">
      <DialogHeader>
        <DialogTitle>Revoke complimentary membership?</DialogTitle>
        <DialogDescription>
          {recipient} will no longer receive a free {item.tier.name} period. Their event booking is not changed. This cannot be undone.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-1.5">
        <label htmlFor="revoke-reason" className="text-sm font-medium">Reason</label>
        <textarea id="revoke-reason" data-testid="complimentary-revoke-reason" maxLength={500} rows={3}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          value={reason} onChange={event => setReason(event.target.value)} placeholder="For example: awarded in error" />
        <p className="text-xs text-muted-foreground">Recorded with your name and the date.</p>
      </div>
      {error && <p role="alert" className="text-sm font-medium text-red-700" data-testid="complimentary-revoke-error">{error}</p>}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Keep it</Button>
        <Button type="button" variant="destructive" onClick={submit} disabled={saving} data-testid="complimentary-revoke-confirm">
          {saving ? "Revoking…" : "Revoke"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export default function ComplimentaryMembershipReport() {
  const { isAccessReady, isFeatureExcluded, memberInfo } = useMemberAccess();
  const client = useQueryClient();
  const excluded = isAccessReady && (isFeatureExcluded("page_ComplimentaryMembershipReport") || isFeatureExcluded("events.event-report"));
  useEffect(() => { if (excluded) window.location.href = createPageUrl("Events"); }, [excluded]);
  const identity = `${memberInfo?.tenant_id || ""}:${memberInfo?.id || ""}`;
  const query = useQuery({
    queryKey: [QUERY_KEY, identity],
    enabled: isAccessReady && !excluded,
    queryFn: async ({ signal }) => {
      const response = await adminFetch(ENDPOINT, { credentials: "include", signal });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Complimentary memberships could not be loaded. Please try again.");
      return data;
    },
    retry: false,
    staleTime: 0,
  });
  const [email, setEmail] = useState("");
  const [event, setEvent] = useState(null);
  const [state, setState] = useState("all");
  const [revoking, setRevoking] = useState(null);
  const items = useMemo(() => query.data?.items || [], [query.data]);
  const shown = useMemo(() => filterComplimentaryMemberships(items, { email, eventId: event?.id, state }), [items, email, event, state]);
  const counts = useMemo(() => items.reduce((all, item) => ({ ...all, [item.state]: (all[item.state] || 0) + 1 }), {}), [items]);

  if (!isAccessReady || excluded) return <div role="status" className="p-8 text-sm text-muted-foreground">Loading…</div>;
  return <main className="max-w-7xl mx-auto p-4 md:p-8 space-y-6">
    <header className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight flex items-center gap-2"><Gift aria-hidden="true" className="h-7 w-7" />Complimentary Membership</h1>
        <p className="mt-2 text-sm text-muted-foreground">Free membership periods awarded with event bookings: who received them, how, and whether they have been used.</p>
      </div>
      <Button variant="outline" disabled={query.isFetching} onClick={() => query.refetch()}>
        <RefreshCw aria-hidden="true" className={`mr-2 h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />Refresh</Button>
    </header>

    <Card><CardContent className="pt-6 grid gap-4 md:grid-cols-3">
      <div className="space-y-1.5">
        <label htmlFor="complimentary-email" className="text-sm font-medium">Email</label>
        <div className="relative">
          <Search aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input id="complimentary-email" data-testid="complimentary-email-search" className="pl-9" type="search"
            placeholder="Recipient or booker email" value={email} onChange={e => setEmail(e.target.value)} />
        </div>
      </div>
      <EventSearch key={identity} events={query.data?.events || []} selected={event} onSelect={setEvent} />
      <div className="space-y-1.5">
        <label htmlFor="complimentary-state" className="text-sm font-medium">Status</label>
        <select id="complimentary-state" data-testid="complimentary-state-filter" value={state} onChange={e => setState(e.target.value)}
          className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
          <option value="all">All statuses ({items.length})</option>
          {Object.entries(STATE_LABELS).map(([value, label]) => <option key={value} value={value}>{label} ({counts[value] || 0})</option>)}
        </select>
      </div>
    </CardContent></Card>

    {query.data?.installed === false && <p className="text-sm rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900" data-testid="complimentary-revoke-unavailable">
      Event details, booker details and revoking need a database update that has not been installed yet. Every complimentary membership is still listed below.</p>}
    {query.data?.truncated && <p className="text-sm text-amber-800">Showing the 10,000 most recent awards.</p>}

    {query.isLoading ? <div role="status" className="space-y-3">{[1, 2, 3].map(i => <div key={i} className="h-16 rounded-lg bg-muted animate-pulse" />)}</div>
      : query.isError ? <Card><CardContent className="py-8 space-y-3">
        <p role="alert" className="text-sm text-destructive">{query.error.message}</p>
        <Button variant="outline" onClick={() => query.refetch()}>Retry</Button>
      </CardContent></Card>
      : <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm" data-testid="complimentary-table">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr><th className="px-4 py-3">Recipient</th><th className="px-4 py-3">Membership</th><th className="px-4 py-3">Awarded</th>
              <th className="px-4 py-3">Status</th><th className="px-4 py-3">Redeemed</th><th className="px-4 py-3">Redeemable until</th><th className="px-4 py-3"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
              {items.length ? "No complimentary memberships match these filters." : "No complimentary memberships have been awarded yet."}</td></tr>}
            {shown.map(item => <tr key={item.id} className="border-t align-top" data-testid="complimentary-row" data-state={item.state}>
              <td className="px-4 py-3">
                <span className="block font-medium">{item.recipient.name || item.recipient.email || "—"}<SampleMark id={item.recipient.id} /></span>
                {item.recipient.name && item.recipient.email && <span className="block text-xs text-muted-foreground">{item.recipient.email}</span>}
                {item.recipient.kind === "email" && <span className="block text-xs text-muted-foreground">No member record yet</span>}
                {item.recipient.kind === "organization" && <span className="block text-xs text-muted-foreground">Organisation</span>}
              </td>
              <td className="px-4 py-3">{item.tier.name}
                {item.tier.currentName && item.tier.currentName !== item.tier.name && <span className="block text-xs text-muted-foreground">Now: {item.tier.currentName}</span>}</td>
              <td className="px-4 py-3">
                <span className="block">{formatDateTime(item.awardedAt)}</span>
                <span className="block text-xs text-muted-foreground">{MODE_LABELS[item.award.recipientMode] || "Event booking offer"}{item.award.funnelName ? ` · ${item.award.funnelName}` : ""}</span>
                {item.award.events.map(e => <span key={e.id} className="block text-xs">{e.title}<SampleMark id={e.id} /></span>)}
                {item.award.purchaserEmail && item.award.purchaserEmail !== item.recipient.email && <span className="block text-xs text-muted-foreground">Booked by {item.award.purchaserEmail}</span>}
              </td>
              <td className="px-4 py-3">
                <Badge variant="outline" className={STATE_STYLES[item.state]}>{STATE_LABELS[item.state]}</Badge>
                {item.state === "revoked" && item.revocation && <span className="block mt-1 text-xs text-muted-foreground">
                  {formatDate(item.revocation.revokedAt)}{item.revocation.revokedBy ? ` by ${item.revocation.revokedBy}` : ""}: {item.revocation.reason}</span>}
                {item.state === "withdrawn" && <span className="block mt-1 text-xs text-muted-foreground">Booking cancelled {formatDate(item.withdrawnAt)}</span>}
                {item.state === "reserved" && <span className="block mt-1 text-xs text-muted-foreground">Membership payment in progress</span>}
              </td>
              <td className="px-4 py-3">{item.redemption ? <>
                <span className="block">{formatDate(item.redemption.redeemedAt)}</span>
                <span className="block text-xs text-muted-foreground">Membership year {item.redemption.membershipYear}</span>
              </> : <span className="text-muted-foreground">Not yet</span>}</td>
              <td className="px-4 py-3"><RedeemableUntil item={item} /></td>
              <td className="px-4 py-3 text-right">
                {item.state === "available" && <Button size="sm" variant="outline" className="text-red-700 hover:text-red-800"
                  disabled={query.data?.revokeAvailable === false} onClick={() => setRevoking(item)} data-testid="complimentary-revoke">
                  <Ban aria-hidden="true" className="mr-1.5 h-3.5 w-3.5" />Revoke</Button>}
              </td>
            </tr>)}
          </tbody>
        </table>
      </CardContent></Card>}
    {revoking && <RevokeDialog key={revoking.id} item={revoking} onClose={() => setRevoking(null)}
      onRevoked={async () => { setRevoking(null); await client.invalidateQueries({ queryKey: [QUERY_KEY] }); }} />}
  </main>;
}
