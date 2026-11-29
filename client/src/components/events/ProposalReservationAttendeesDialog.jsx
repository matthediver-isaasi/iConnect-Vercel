import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ClipboardPaste, Loader2, Plus, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  attendeeDuplicateFindings, attendeeFieldErrors, isBlankAttendee,
} from "../../../../shared/proposalReservationAttendees.mjs";

const ENDPOINT = "/api/reports/proposal-reservation-attendees";

async function request(url, options = {}) {
  const response = await fetch(url, {
    credentials: "include", ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || `Request failed (${response.status})`);
  return payload;
}

const newRow = organization => ({
  key: crypto.randomUUID(), commandId: crypto.randomUUID(),
  first_name: "", last_name: "", email: "", job_title: "", organization: organization || "", allowNameMatch: false,
});

/** "First, Last, Email[, Job title]" per line; tabs (spreadsheet paste) or commas. */
export function parsePastedAttendees(text, organization) {
  return String(text || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const cells = (line.includes("\t") ? line.split("\t") : line.split(",")).map(cell => cell.trim());
    const emailIndex = cells.findIndex(cell => /@/.test(cell));
    let first = cells[0] || "", last = cells[1] || "", email = cells[2] || "", job = cells[3] || "";
    if (emailIndex === 1 && cells.length >= 2) {
      // "Full Name, email" — split the name on its last space.
      const parts = (cells[0] || "").split(/\s+/);
      last = parts.length > 1 ? parts.pop() : "";
      first = parts.join(" ");
      email = cells[1];
      job = cells[2] || "";
    }
    return { ...newRow(organization), first_name: first, last_name: last, email, job_title: job };
  });
}

function Stat({ label, value, tone }) {
  return <div className={`rounded-lg border px-3 py-2 ${tone === "open" ? "border-blue-200 bg-blue-50" : "bg-white"}`}>
    <p className="text-xs font-medium text-muted-foreground">{label}</p>
    <p className={`text-xl font-semibold tabular-nums ${tone === "open" ? "text-blue-700" : ""}`}>{value}</p>
  </div>;
}

export default function ProposalReservationAttendeesDialog({ allocationId, open, onOpenChange }) {
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ["proposal-reservation-attendees", allocationId],
    queryFn: () => request(`${ENDPOINT}?allocationId=${encodeURIComponent(allocationId)}`),
    enabled: open && Boolean(allocationId), retry: false, staleTime: 0, refetchOnWindowFocus: false,
  });
  const data = detail.data;
  const [rows, setRows] = useState([]);
  const [paste, setPaste] = useState(null);
  const [outcomes, setOutcomes] = useState({});

  useEffect(() => { if (!open) { setRows([]); setPaste(null); setOutcomes({}); } }, [open, allocationId]);
  useEffect(() => {
    if (data && rows.length === 0 && data.places.open > 0) setRows([newRow(data.organizationName)]);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const filled = rows.filter(row => !isBlankAttendee({ ...row, organization: row.organization === data?.organizationName ? "" : row.organization }));
  const findings = useMemo(() => attendeeDuplicateFindings(rows, data?.existing), [rows, data]);
  const fieldErrors = rows.map(row => attendeeFieldErrors(row, { requireJobTitle: data?.requireJobTitle }));
  const isFilled = row => filled.includes(row);
  const problems = rows.map((row, index) => {
    if (!isFilled(row)) return null;
    if (fieldErrors[index].length) return "fields";
    if (findings[index].blocking.length) return "duplicate";
    if (findings[index].warnings.some(w => w.confirm) && !row.allowNameMatch) return "confirm";
    return null;
  });
  const openPlaces = data?.places.open ?? 0;
  const tooMany = filled.length > openPlaces;
  const blocked = !data || data.closed || data.requiresSelfRegistration;
  const canSave = !blocked && filled.length > 0 && !tooMany && problems.every(problem => !problem);

  const save = useMutation({
    mutationFn: () => request(ENDPOINT, { method: "POST", body: JSON.stringify({
      allocationId,
      attendees: filled.map(({ key, ...row }) => row),
    }) }),
    onSuccess: result => {
      queryClient.setQueryData(["proposal-reservation-attendees", allocationId], result.reservation);
      queryClient.invalidateQueries({ queryKey: ["event-registration-report"] });
      const byCommand = Object.fromEntries(result.results.map(item => [item.commandId, item]));
      const added = result.results.filter(item => item.status === "added").length;
      setOutcomes(Object.fromEntries(result.results.filter(item => item.status !== "added").map(item => [item.commandId, item])));
      setRows(previous => {
        const remaining = previous.filter(row => byCommand[row.commandId]?.status !== "added");
        return remaining.length || result.reservation.places.open === 0 ? remaining : [newRow(result.reservation.organizationName)];
      });
      if (added) toast.success(`${added} attendee${added === 1 ? "" : "s"} added`);
      if (added < result.results.length) toast.warning("Some attendees were not added. Check the highlighted rows.");
    },
    onError: error => toast.error(error.message || "Attendees could not be added"),
  });

  const update = (key, field, value) => setRows(previous => previous.map(row => row.key === key
    ? { ...row, [field]: value, ...(field === "allowNameMatch" ? {} : field === "first_name" || field === "last_name" || field === "email" ? { allowNameMatch: false } : {}) }
    : row));

  return <Dialog open={open} onOpenChange={value => { if (!save.isPending) onOpenChange(value); }}>
    <DialogContent className="max-h-[92dvh] w-[calc(100vw-1.5rem)] max-w-5xl overflow-y-auto" data-testid="proposal-reservation-dialog">
      <DialogHeader>
        <DialogTitle>{data ? `${data.eventName} — ${data.ticketName}` : "Reserved places"}</DialogTitle>
        <DialogDescription>
          {data ? `${data.proposalNumber}${data.organizationName ? ` · ${data.organizationName}` : ""}` : "Loading reservation…"}
        </DialogDescription>
      </DialogHeader>

      {detail.isLoading && <div className="grid h-40 place-items-center"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" /></div>}
      {detail.isError && <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        {detail.error.message}
        <Button type="button" variant="outline" size="sm" className="ml-3" onClick={() => detail.refetch()}>Try again</Button>
      </div>}

      {data && <div className="space-y-6">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Purchased" value={data.places.purchased} />
          <Stat label="Named" value={data.places.named} />
          <Stat label="Invited, not yet registered" value={data.places.invited} />
          <Stat label="Left to name" value={data.places.open} tone="open" />
        </div>

        {data.requiresSelfRegistration && <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          This is a group event: attendees must register themselves. Send them an invitation from the proposal instead.</p>}
        {!data.requiresSelfRegistration && data.closed && <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {data.closedReason || "Registration is closed for this ticket."} Reopen the ticket's registration to add attendees.</p>}

        <section>
          <h3 className="mb-2 text-sm font-semibold">Named attendees</h3>
          {data.attendees.length === 0
            ? <p className="text-sm text-muted-foreground">No attendees have been named for these places yet.</p>
            : <ul className="divide-y rounded-md border text-sm" data-testid="proposal-reservation-attendees">
              {data.attendees.map(attendee => <li key={attendee.bookingId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span><span className="font-medium">{attendee.name || "—"}</span>
                  <span className="ml-2 text-muted-foreground">{attendee.email}</span>
                  {attendee.jobTitle && <span className="ml-2 text-muted-foreground">· {attendee.jobTitle}</span>}</span>
                {attendee.status !== "confirmed" && <Badge variant="secondary">{attendee.status}</Badge>}
              </li>)}
            </ul>}
          {data.pendingInvitations.length > 0 && <div className="mt-3">
            <p className="mb-1 text-xs font-medium text-muted-foreground">Invited, waiting for them to register</p>
            <ul className="space-y-1 text-sm">
              {data.pendingInvitations.map(invite => <li key={invite.email}>{invite.name || invite.email} <span className="text-muted-foreground">{invite.name ? invite.email : ""}</span></li>)}
            </ul>
          </div>}
        </section>

        {!blocked && data.places.open > 0 && <section className="space-y-3" data-testid="proposal-reservation-add">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Add attendees</h3>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setPaste(paste === null ? "" : null)}>
                <ClipboardPaste className="mr-1.5 h-4 w-4" />Paste a list</Button>
              <Button type="button" variant="outline" size="sm" disabled={rows.length >= data.places.open}
                onClick={() => setRows(previous => [...previous, newRow(data.organizationName)])}>
                <Plus className="mr-1.5 h-4 w-4" />Add row</Button>
            </div>
          </div>
          {paste !== null && <div className="space-y-2 rounded-md border bg-slate-50 p-3">
            <p className="text-xs text-muted-foreground">One person per line: first name, last name, email, job title (optional). You can paste straight from a spreadsheet.</p>
            <Textarea rows={4} value={paste} onChange={event => setPaste(event.target.value)} aria-label="Attendee list" />
            <Button type="button" size="sm" disabled={!paste.trim()} onClick={() => {
              const parsed = parsePastedAttendees(paste, data.organizationName);
              setRows(previous => [...previous.filter(row => !isBlankAttendee({ ...row, organization: "" })), ...parsed]);
              setPaste(null);
            }}>Add to list</Button>
          </div>}

          <div className="space-y-2">
            {rows.map((row, index) => {
              const finding = findings[index];
              const outcome = outcomes[row.commandId];
              const showErrors = isFilled(row);
              const problemTone = showErrors && (fieldErrors[index].length || finding.blocking.length) ? "border-red-300 bg-red-50/40"
                : showErrors && finding.warnings.length ? "border-amber-300 bg-amber-50/40" : "border-slate-200";
              return <div key={row.key} className={`rounded-md border p-3 ${problemTone}`} data-testid={`proposal-attendee-row-${index}`}>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.4fr_1fr_1fr_auto]">
                  <Input aria-label="First name" placeholder="First name" value={row.first_name} onChange={e => update(row.key, "first_name", e.target.value)} />
                  <Input aria-label="Last name" placeholder="Last name" value={row.last_name} onChange={e => update(row.key, "last_name", e.target.value)} />
                  <Input aria-label="Email" type="email" placeholder="Email" value={row.email} onChange={e => update(row.key, "email", e.target.value)} />
                  <Input aria-label="Job title" placeholder={data.requireJobTitle ? "Job title" : "Job title (optional)"} value={row.job_title} onChange={e => update(row.key, "job_title", e.target.value)} />
                  <Input aria-label="Organisation" placeholder="Organisation" value={row.organization} onChange={e => update(row.key, "organization", e.target.value)} />
                  <Button type="button" variant="ghost" size="icon" aria-label="Remove row"
                    onClick={() => setRows(previous => previous.filter(item => item.key !== row.key))}><Trash2 className="h-4 w-4" /></Button>
                </div>
                {showErrors && <div className="mt-2 space-y-1 text-sm">
                  {fieldErrors[index].length > 0 && <p className="text-red-700">{fieldErrors[index].join(" · ")}</p>}
                  {finding.blocking.map(item => <p key={item.code} className="flex items-center gap-1.5 text-red-700" data-testid="proposal-attendee-duplicate">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />{item.message}</p>)}
                  {finding.warnings.map(item => <div key={item.code} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-amber-800">
                    <span className="flex items-center gap-1.5"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />{item.message}</span>
                    {item.confirm && <label className="flex items-center gap-1.5 text-slate-800">
                      <Checkbox checked={row.allowNameMatch} onCheckedChange={value => update(row.key, "allowNameMatch", value === true)} />
                      This is a different person</label>}
                  </div>)}
                  {outcome && <p className="text-red-700">Not added: {outcome.message || "please check and try again"}</p>}
                </div>}
              </div>;
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <p className={`text-sm ${tooMany ? "text-red-700" : "text-muted-foreground"}`}>
              {tooMany ? `Only ${openPlaces} place${openPlaces === 1 ? " is" : "s are"} left to name. Remove ${filled.length - openPlaces} row${filled.length - openPlaces === 1 ? "" : "s"}.`
                : "Attendees are registered on this ticket at no charge; the proposal covers payment. No email is sent."}
            </p>
            <Button type="button" disabled={!canSave || save.isPending} onClick={() => save.mutate()} data-testid="proposal-attendees-save">
              {save.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <UserPlus className="mr-1.5 h-4 w-4" />}
              Add {filled.length || ""} attendee{filled.length === 1 ? "" : "s"}
            </Button>
          </div>
        </section>}

        {!blocked && data.places.open === 0 && <p className="flex items-center gap-2 text-sm text-green-700">
          <CheckCircle2 className="h-4 w-4" />Every reserved place has an attendee or an invitation.</p>}
      </div>}
    </DialogContent>
  </Dialog>;
}
