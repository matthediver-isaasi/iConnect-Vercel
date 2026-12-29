import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import { ArrowLeft, Loader2 } from "lucide-react";
import Conversation from "@/components/platformSupport/Conversation";
import { PriorityBadge, StatusBadge } from "@/components/platformSupport/badges";
import { platformCall, uploadAttachment } from "@/components/platformSupport/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";
import { PAGE_SIZE, STATUSES, TICKET_TYPES, labelOf, ticketReference } from "@shared/platformSupport.js";

function TicketView({ ticketId, onBack }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const base = `/api/platform/support/${ticketId}`;
  const queryKey = ["platform-support-queue", "ticket", ticketId];
  const { data, error } = useQuery({
    queryKey, queryFn: () => platformCall(base), refetchOnMount: "always", refetchInterval: 30000,
  });
  const ticket = data?.ticket;

  const saved = (next) => {
    queryClient.setQueryData(queryKey, next);
    queryClient.invalidateQueries({ queryKey: ["platform-support-queue"] });
  };
  const changeStatus = async (status) => {
    try {
      saved(await platformCall(base, "PATCH", { status }));
    } catch (statusError) {
      toast({ title: "Could not change the status", description: statusError.message, variant: "destructive" });
    }
  };

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack} data-testid="button-support-queue">
        <ArrowLeft className="h-4 w-4" /> All requests
      </Button>
      {error && !ticket && <p className="text-sm text-destructive" role="alert">{error.message}</p>}
      {!ticket && !error && <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>}
      {ticket && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 space-y-0">
            <div className="space-y-1">
              <CardTitle>{ticket.subject}</CardTitle>
              <CardDescription data-testid="text-support-from">
                {ticketReference(ticket)} · {labelOf(TICKET_TYPES, ticket.type)} · {ticket.tenant_name} · {ticket.requester_name} ({ticket.requester_email})
              </CardDescription>
              <PriorityBadge priority={ticket.priority} />
            </div>
            <Select value={ticket.status} onValueChange={changeStatus}>
              <SelectTrigger className="w-44" aria-label="Status" data-testid="select-ticket-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </CardHeader>
          <CardContent>
            <Conversation key={ticket.id} staff ticket={ticket} replies={data.replies}
              attachmentUrl={(replyId, index) => `/api/platform/support/attachment?ticketId=${ticket.id}&index=${index}${replyId ? `&replyId=${replyId}` : ""}`}
              upload={(file) => uploadAttachment(platformCall, "/api/platform/support/upload", file, { ticketId: ticket.id })}
              onSend={async (reply) => saved(await platformCall(base, "POST", reply))} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Filter({ label, value, onChange, options, all, testId }) {
  return (
    <Select value={value || "all"} onValueChange={(v) => onChange(v === "all" ? "" : v)}>
      <SelectTrigger className="w-56" aria-label={label} data-testid={testId}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{all}</SelectItem>
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export default function SupportPanel() {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState("");
  const [tenantId, setTenantId] = useState("");
  const [page, setPage] = useState(1);
  const ticketId = params.get("ticket");

  const open = (id) => {
    const next = new URLSearchParams(params);
    if (id) next.set("ticket", id);
    else next.delete("ticket");
    setParams(next);
  };

  const { data, error, isLoading } = useQuery({
    queryKey: ["platform-support-queue", "list", status, tenantId, page],
    queryFn: () => platformCall(`/api/platform/support?${new URLSearchParams({ status, tenantId, page })}`),
    enabled: !ticketId,
    refetchOnMount: "always",
    refetchInterval: 60000,
  });

  if (ticketId) return <TicketView ticketId={ticketId} onBack={() => open(null)} />;

  const pages = Math.max(1, Math.ceil((data?.total || 0) / PAGE_SIZE));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Support requests</CardTitle>
        <CardDescription>Requests raised by tenant administrators.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-3">
          <Filter label="Status" value={status} all="All statuses" options={STATUSES} testId="filter-support-status"
            onChange={(v) => { setStatus(v); setPage(1); }} />
          <Filter label="Tenant" value={tenantId} all="All tenants" testId="filter-support-tenant"
            options={(data?.tenants || []).map((t) => ({ value: t.id, label: t.name }))}
            onChange={(v) => { setTenantId(v); setPage(1); }} />
        </div>
        {error && <p className="text-sm text-destructive" role="alert">{error.message}</p>}
        {isLoading && <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>}
        {data && data.tickets.length === 0 && <p className="py-8 text-center text-muted-foreground">No requests found.</p>}
        <div className="divide-y">
          {(data?.tickets || []).map((ticket) => (
            <button key={ticket.id} type="button" onClick={() => open(ticket.id)} data-testid={`row-support-${ticket.id}`}
              className="flex w-full flex-wrap items-center justify-between gap-3 px-2 py-3 text-left hover-elevate">
              <span className="min-w-0">
                <span className="block truncate font-medium">{ticket.subject}</span>
                <span className="block text-sm text-muted-foreground">
                  {ticketReference(ticket)} · {ticket.tenant_name} · {ticket.requester_name} ({ticket.requester_email}) · updated {format(new Date(ticket.updated_at), "d MMM yyyy, HH:mm")}
                </span>
              </span>
              <span className="flex gap-2">
                {ticket.awaiting_team && (ticket.status === "open" || ticket.status === "in_progress") && <Badge variant="warning">Awaiting reply</Badge>}
                <PriorityBadge priority={ticket.priority} />
                <StatusBadge status={ticket.status} />
              </span>
            </button>
          ))}
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-center gap-3">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
            <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
            <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
