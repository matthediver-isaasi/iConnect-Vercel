import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import AdminPageShell from "@/components/admin/AdminPageShell";
import Conversation from "@/components/platformSupport/Conversation";
import { PriorityBadge, StatusBadge } from "@/components/platformSupport/badges";
import { uploadAttachment, workspaceCall } from "@/components/platformSupport/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/components/ui/use-toast";
import { useAdminSignIn } from "@/hooks/useAdminSignIn";
import { TICKET_TYPES, labelOf, ticketReference } from "@shared/platformSupport.js";

export default function AdminSupportTicket() {
  const { ticketId } = useParams();
  const [params] = useSearchParams();
  const session = useAdminSignIn();
  const { toast } = useToast();
  const tenantId = session?.tenant?.id;
  const base = `/api/admin/platform-support/${ticketId}`;
  // An emailed link names its organisation; the reader may be signed in to another.
  const linkedOrg = params.get("org");
  const otherOrg = Boolean(tenantId && linkedOrg && linkedOrg !== tenantId);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["platform-support", tenantId, "ticket", ticketId],
    queryFn: () => workspaceCall(base),
    enabled: Boolean(tenantId) && !otherOrg,
    refetchOnMount: "always",
    refetchInterval: 30000,
  });
  const ticket = data?.ticket;

  const switchOrganisation = async () => {
    try {
      await workspaceCall("/api/auth/tenant-switch", "POST", { tenantId: linkedOrg });
      window.location.reload();
    } catch (switchError) {
      toast({ title: "Could not switch organisation", description: switchError.message, variant: "destructive" });
    }
  };

  return (
    <AdminPageShell title={ticket?.subject || "Support request"} loading={!session || isLoading}>
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link to="/admin/support" data-testid="link-support-back"><ArrowLeft className="h-4 w-4" /> Back to Support</Link>
      </Button>
      {otherOrg && (
        <Card>
          <CardContent className="space-y-3 py-6 text-center">
            <p>This request belongs to another organisation you manage.</p>
            <Button onClick={switchOrganisation} data-testid="button-switch-organisation">Switch organisation</Button>
          </CardContent>
        </Card>
      )}
      {error && !ticket && <p className="text-sm text-destructive" role="alert">{error.message}</p>}
      {ticket && !otherOrg && (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span>{ticketReference(ticket)} · {labelOf(TICKET_TYPES, ticket.type)}</span>
              <PriorityBadge priority={ticket.priority} />
              <StatusBadge status={ticket.status} />
            </div>
            <Conversation key={ticket.id} ticket={ticket} replies={data.replies}
              attachmentUrl={(replyId, index) => `/api/admin/platform-support/attachment?ticketId=${ticket.id}&index=${index}${replyId ? `&replyId=${replyId}` : ""}`}
              upload={(file) => uploadAttachment(workspaceCall, "/api/admin/platform-support/upload", file)}
              onSend={async ({ message, attachments }) => {
                await workspaceCall(base, "POST", { message, attachments });
                await refetch();
              }} />
          </CardContent>
        </Card>
      )}
    </AdminPageShell>
  );
}
