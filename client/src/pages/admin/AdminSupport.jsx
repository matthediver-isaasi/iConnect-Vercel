import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { LifeBuoy, Plus } from "lucide-react";
import AdminPageShell from "@/components/admin/AdminPageShell";
import NewTicketDialog from "@/components/platformSupport/NewTicketDialog";
import { PriorityBadge, StatusBadge } from "@/components/platformSupport/badges";
import { workspaceCall } from "@/components/platformSupport/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAdminSignIn } from "@/hooks/useAdminSignIn";
import { PAGE_SIZE, TICKET_TYPES, labelOf, ticketReference } from "@shared/platformSupport.js";

export default function AdminSupport() {
  const session = useAdminSignIn();
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const tenantId = session?.tenant?.id;

  const { data, isLoading, error } = useQuery({
    queryKey: ["platform-support", tenantId, page],
    queryFn: () => workspaceCall(`/api/admin/platform-support?page=${page}`),
    enabled: Boolean(tenantId),
    refetchOnMount: "always",
  });
  const tickets = data?.tickets || [];
  const pages = Math.max(1, Math.ceil((data?.total || 0) / PAGE_SIZE));

  return (
    <AdminPageShell title="Support" intro="Ask the isaasi team for help. All your organisation’s administrators can see these requests."
      loading={!session || isLoading}>
      <div className="flex justify-end">
        <Button onClick={() => setCreating(true)} data-testid="button-new-support">
          <Plus className="h-4 w-4" /> New request
        </Button>
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error.message}</p>}
      {data && tickets.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center text-muted-foreground" data-testid="support-empty">
            <LifeBuoy className="h-8 w-8" />
            <p>No support requests yet.</p>
          </CardContent>
        </Card>
      )}
      <div className="space-y-3">
        {tickets.map((ticket) => (
          <Link key={ticket.id} to={`/admin/support/${ticket.id}`} className="block" data-testid={`link-support-${ticket.id}`}>
            <Card className="hover-elevate">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
                <div className="min-w-0">
                  <p className="truncate font-medium">{ticket.subject}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {ticketReference(ticket)} · {labelOf(TICKET_TYPES, ticket.type)} · {ticket.requester_name} · updated {format(new Date(ticket.updated_at), "d MMM yyyy")}
                  </p>
                </div>
                <div className="flex gap-2">
                  <PriorityBadge priority={ticket.priority} />
                  <StatusBadge status={ticket.status} />
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
      <NewTicketDialog open={creating} onOpenChange={setCreating} onCreated={(ticket) => {
        setCreating(false);
        queryClient.invalidateQueries({ queryKey: ["platform-support"] });
        navigate(`/admin/support/${ticket.id}`);
      }} />
    </AdminPageShell>
  );
}
