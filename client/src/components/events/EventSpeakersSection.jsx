import { SampleMark } from "@/components/common/useSampleRecords";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, FileBadge, Mail, Award } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import SpeakerCertificateDialog from "./SpeakerCertificateDialog";

function buildQuery(filters) {
  const params = new URLSearchParams();
  if (filters?.eventId) params.set("eventId", filters.eventId);
  if (filters?.eventName) params.set("eventName", filters.eventName);
  if (filters?.eventDateFrom) params.set("eventDateFrom", filters.eventDateFrom);
  if (filters?.eventDateTo) params.set("eventDateTo", filters.eventDateTo);
  if (filters?.name) params.set("name", filters.name);
  if (filters?.email) params.set("email", filters.email);
  return params.toString();
}

function certificateStatusBadge(rec) {
  if (!rec) return <Badge variant="outline">Not generated</Badge>;
  if (rec.status === "revoked") return <Badge variant="secondary">Revoked</Badge>;
  switch (rec.certificate_status) {
    case "issued":
      return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Issued</Badge>;
    case "pending":
      return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Pending</Badge>;
    case "error":
      return <Badge variant="destructive">Error</Badge>;
    default:
      return <Badge variant="outline">Not configured</Badge>;
  }
}

function deliveryBadge(delivery) {
  if (!delivery) return null;
  if (delivery.status === "accepted") {
    return <span className="text-xs text-emerald-700 block">Emailed {new Date(delivery.created_at).toLocaleDateString()}</span>;
  }
  if (delivery.status === "failed") {
    return <span className="text-xs text-destructive block">Last email failed</span>;
  }
  return <span className="text-xs text-amber-700 block">Email {delivery.status}</span>;
}

function awardsSummary(row) {
  const g = row.grant;
  if (!g) {
    return row.has_award_config
      ? <span className="text-xs text-muted-foreground">Pending processing</span>
      : <span className="text-xs text-muted-foreground">None configured</span>;
  }
  const parts = [];
  if (g.badge_name) {
    parts.push(`Badge: ${g.badge_name}${g.badge_state ? ` (${g.badge_state.replaceAll("_", " ")})` : ""}`);
  }
  if (g.voucher_value != null && Number(g.voucher_value) > 0) {
    parts.push(`Voucher: £${Number(g.voucher_value).toFixed(2)}${g.voucher_state ? ` (${g.voucher_state.replaceAll("_", " ")})` : ""}`);
  }
  if (!parts.length) {
    return <span className="text-xs text-muted-foreground capitalize">{(g.status || "pending").replaceAll("_", " ")}</span>;
  }
  return (
    <div className="text-xs space-y-0.5">
      {parts.map((line, i) => <div key={i}>{line}</div>)}
      {g.notified_at && <div className="text-emerald-700">Award email sent</div>}
    </div>
  );
}

export default function EventSpeakersSection({ appliedFilters, generated }) {
  const queryClient = useQueryClient();
  const [certificateTarget, setCertificateTarget] = useState(null);
  const [resendAwardTarget, setResendAwardTarget] = useState(null);
  const [reprocessingKey, setReprocessingKey] = useState("");
  const [resendingAward, setResendingAward] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const queryKey = ["event-registration-report-speakers", appliedFilters];
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey,
    enabled: Boolean(generated && appliedFilters),
    queryFn: async () => {
      const qs = buildQuery(appliedFilters);
      const response = await fetch(`/api/reports/event-speakers${qs ? `?${qs}` : ""}`, { credentials: "include" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Could not load event speakers");
      return body;
    },
  });

  const speakers = data?.speakers || [];

  const handleReprocess = async (row) => {
    setReprocessingKey(row.key);
    setFeedback(null);
    try {
      const response = await fetch("/api/reports/speaker-awards-reprocess", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reprocess",
          event_type: row.event_type,
          event_id: row.event_id,
          speaker_id: row.speaker_id,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Failed to reprocess speaker awards");
      setFeedback({ type: "success", text: `${row.speaker_name}: ${body.message || "Speaker awards reprocessed."}` });
      await queryClient.invalidateQueries({ queryKey });
    } catch (err) {
      setFeedback({ type: "error", text: `${row.speaker_name}: ${err.message || "Reprocess failed."}` });
    } finally {
      setReprocessingKey("");
    }
  };

  const handleResendAwardEmail = async () => {
    if (!resendAwardTarget?.grant?.id) return;
    setResendingAward(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/reports/speaker-awards-reprocess", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "resend-award-email",
          grant_id: resendAwardTarget.grant.id,
          confirmed: true,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Failed to resend speaker award email");
      setFeedback({
        type: "success",
        text: `Speaker award email resent for ${resendAwardTarget.speaker_name} to ${(body.sent_to || []).join(", ")}.`,
      });
      setResendAwardTarget(null);
    } catch (err) {
      setFeedback({ type: "error", text: err.message || "Failed to resend speaker award email." });
    } finally {
      setResendingAward(false);
    }
  };

  return (
    <Card className="mt-6 border-slate-200" data-testid="section-event-speakers">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Award className="h-4 w-4 text-muted-foreground" />
          Speakers — Awards &amp; Certificates
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Reprocess speaker awards, preview or email speaker certificates (members and external speakers), and resend speaker award notifications.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {feedback && (
          <p
            role={feedback.type === "error" ? "alert" : "status"}
            className={`rounded border p-2.5 text-sm ${
              feedback.type === "error"
                ? "border-destructive/40 bg-destructive/10 text-destructive"
                : "border-emerald-300 bg-emerald-50 text-emerald-900"
            }`}
          >
            {feedback.text}
          </p>
        )}

        {!generated ? (
          <p className="text-sm text-muted-foreground">Generate the report to view speakers for the selected events.</p>
        ) : isLoading || isFetching ? (
          <div className="h-24 bg-slate-100 animate-pulse rounded" aria-label="Loading event speakers" />
        ) : error ? (
          <div role="alert" className="space-y-2">
            <p className="text-sm text-destructive">{error.message}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => refetch()}>Retry speakers</Button>
          </div>
        ) : !speakers.length ? (
          <p className="text-sm text-muted-foreground">No speakers match the current report filters.</p>
        ) : (
          <TooltipProvider>
            <div className="overflow-x-auto">
              <p className="text-sm text-muted-foreground mb-3">
                {speakers.length} speaker {speakers.length === 1 ? "assignment" : "assignments"}
              </p>
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="border-b">
                    <th className="py-2.5 pr-4">Event</th>
                    <th className="py-2.5 pr-4">Speaker</th>
                    <th className="py-2.5 pr-4">Email</th>
                    <th className="py-2.5 pr-4">Awards</th>
                    <th className="py-2.5 pr-4">Certificate</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {speakers.map(row => (
                    <tr key={row.key} className="border-b last:border-b-0" data-testid={`speaker-row-${row.speaker_id}`}>
                      <td className="py-2.5 pr-4 align-top">
                        <div className="font-medium">{row.event_title}<SampleMark id={row.event_id} /></div>
                        {row.agenda_description && (
                          <div className="text-xs text-muted-foreground">{row.agenda_description}</div>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 align-top">
                        <div className="font-medium">{row.speaker_name}</div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          {row.organization && <span className="text-xs text-muted-foreground">{row.organization}</span>}
                          <Badge variant="outline" className="text-[10px] py-0">
                            {row.member_id ? "Member" : "External"}
                          </Badge>
                        </div>
                      </td>
                      <td className="py-2.5 pr-4 align-top text-xs">
                        {row.recipient_email || <span className="text-muted-foreground">No email</span>}
                      </td>
                      <td className="py-2.5 pr-4 align-top">{awardsSummary(row)}</td>
                      <td className="py-2.5 pr-4 align-top space-y-1">
                        {certificateStatusBadge(row.recognition)}
                        {deliveryBadge(row.latest_certificate_delivery)}
                      </td>
                      <td className="py-2.5 align-top text-right">
                        <div className="inline-flex items-center gap-1">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7"
                                disabled={reprocessingKey === row.key}
                                onClick={() => handleReprocess(row)}
                                aria-label={`Reprocess speaker awards for ${row.speaker_name}`}
                                data-testid={`button-reprocess-speaker-${row.speaker_id}`}
                              >
                                <RefreshCw className={`h-3.5 w-3.5 ${reprocessingKey === row.key ? "animate-spin" : ""}`} />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Reprocess speaker awards &amp; certificate</TooltipContent>
                          </Tooltip>

                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7"
                                onClick={() => setCertificateTarget(row)}
                                aria-label={`Preview or email speaker certificate for ${row.speaker_name}`}
                                data-testid={`button-speaker-certificate-${row.speaker_id}`}
                              >
                                <FileBadge className="h-3.5 w-3.5 text-muted-foreground" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Preview or email speaker certificate</TooltipContent>
                          </Tooltip>

                          {row.can_resend_award_email && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7"
                                  onClick={() => setResendAwardTarget(row)}
                                  aria-label={`Resend speaker award email for ${row.speaker_name}`}
                                  data-testid={`button-resend-speaker-award-${row.speaker_id}`}
                                >
                                  <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Resend speaker award email</TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TooltipProvider>
        )}
      </CardContent>

      {certificateTarget && (
        <SpeakerCertificateDialog
          speakerRow={certificateTarget}
          onClose={() => setCertificateTarget(null)}
          onUpdated={() => queryClient.invalidateQueries({ queryKey })}
        />
      )}

      <Dialog open={Boolean(resendAwardTarget)} onOpenChange={open => { if (!open) setResendAwardTarget(null); }}>
        <DialogContent className="max-w-md" data-testid="resend-speaker-award-dialog">
          <DialogHeader>
            <DialogTitle>Resend speaker award email</DialogTitle>
            <DialogDescription>
              Resend the badge/voucher award notification email for {resendAwardTarget?.speaker_name} ({resendAwardTarget?.event_title})?
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This will email {resendAwardTarget?.member_email} (and the organisation billing contact if a voucher was awarded).
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={resendingAward} onClick={() => setResendAwardTarget(null)}>
              Cancel
            </Button>
            <Button type="button" disabled={resendingAward} onClick={handleResendAwardEmail} data-testid="button-confirm-resend-speaker-award">
              {resendingAward ? "Sending…" : "Resend award email"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
