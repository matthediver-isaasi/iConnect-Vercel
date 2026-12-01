import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Mail, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "sonner";

const endpoint = "/api/reports/registrant-survey-email";
async function read(response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Survey invitation unavailable.");
  return body;
}
export default function RegistrantSurveyEmailAction({ identity, attendee }) {
  const [open, setOpen] = useState(false);
  const [assignment, setAssignment] = useState("");
  const [preview, setPreview] = useState(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [resendConfirmed, setResendConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [requestId, setRequestId] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [reconcileNote, setReconcileNote] = useState(null);
  const [confirmFail, setConfirmFail] = useState(false);
  const choices = useQuery({
    queryKey: ["registrant-survey-choices", identity.booking_source, identity.event_id],
    queryFn: () => fetch(`${endpoint}?${new URLSearchParams({ booking_source: identity.booking_source, event_id: identity.event_id })}`, { credentials: "include" }).then(read),
    enabled: !!identity.event_id,
    staleTime: 30000,
  });
  const attended = !!attendee.checked_in_at || attendee.attendance_status === "attended"
    || attendee.attendance_details?.some(row => row.status === "attended")
    || attendee.attendance_by_session?.some(row => row.attended);
  // Hide rather than invite an override when tracking requires verified attendance.
  if (attendee.status !== "confirmed" || (choices.data?.tracking && !attended)) return null;
  const enabled = !!choices.data?.surveys?.length;
  const reason = choices.isError ? "Survey availability could not be checked" : enabled ? "Send survey invitation" : "No survey currently open for responses";
  const post = body => fetch(endpoint, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...identity, assignment_id: assignment, ...body }),
  }).then(read);
  const loadPreview = async () => {
    setPreview(null); setAcknowledged(false); setResendConfirmed(false);
    try { setPreview(await post({ action: "preview" })); }
    catch (e) { setError(e.message); }
  };
  const getPreview = async () => {
    setBusy(true); setError(""); setReconcileNote(null); setConfirmFail(false);
    try { await loadPreview(); } finally { setBusy(false); }
  };
  // "check" accepts only positive provider evidence; "mark_failed" is an
  // explicit administrator decision that withdraws the earlier link.
  const reconcile = async decision => {
    setBusy(true); setError(""); setConfirmFail(false);
    try {
      const data = await post({ action: "reconcile", decision, delivery_id: previous.id, confirmed: decision === "mark_failed" });
      setReconcileNote({ message: data.message, canMarkFailed: data.resolved === false });
      if (data.resolved) setRequestId(crypto.randomUUID());
    } catch (e) { setReconcileNote({ message: e.message, error: true }); }
    await loadPreview();
    setBusy(false);
  };
  const previous = preview?.previous_delivery;
  const isResend = previous?.status === "accepted";
  const unresolved = previous && ["pending", "unknown"].includes(previous.status);
  const send = async () => {
    setBusy(true); setError(""); setAttempted(true);
    try {
      const data = await post({ action: "send", request_id: requestId, expected_fingerprint: preview.fingerprint,
        confirmed: true, acknowledge_unverified: acknowledged, resend: isResend });
      toast.success(data.already_responded ? "Email sent: their response was already received" : isResend ? "Survey invitation resent" : "Survey invitation sent");
      setOpen(false);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  return <>
    <Tooltip><TooltipTrigger asChild><span>
      <Button type="button" size="icon" variant="ghost" className="h-7 w-7" disabled={!enabled}
        aria-label={reason} onClick={event => {
          event.stopPropagation(); setOpen(true); setPreview(null); setError(""); setAcknowledged(false); setReconcileNote(null); setConfirmFail(false);
          setAttempted(false); setRequestId(crypto.randomUUID());
          setAssignment(choices.data.surveys.length === 1 ? choices.data.surveys[0].id : "");
        }}>
        <Mail className="h-3.5 w-3.5" />
      </Button>
    </span></TooltipTrigger><TooltipContent>{reason}</TooltipContent></Tooltip>
    <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto" onClick={event => event.stopPropagation()}>
        <DialogHeader><DialogTitle>Send survey invitation</DialogTitle>
          <DialogDescription>Review the email before sending it to this registrant. Survey access rules still apply.</DialogDescription></DialogHeader>
        <label className="text-sm font-medium">Survey
          <select className="mt-2 w-full border rounded-md p-2 bg-background" value={assignment} disabled={busy || attempted}
            onChange={event => { setAssignment(event.target.value); setPreview(null); setAcknowledged(false); setReconcileNote(null); setConfirmFail(false); }}>
            <option value="">Choose an open survey</option>
            {choices.data?.surveys.map(survey => <option key={survey.id} value={survey.id}>{survey.name}</option>)}
          </select>
        </label>
        {choices.data?.tracking === false && <p className="rounded-md bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
          No attendance verification is in place for this event. Attendance cannot be confirmed before sending.
        </p>}
        <Button type="button" variant="outline" onClick={getPreview} disabled={!assignment || busy || attempted}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Preview email
        </Button>
        {preview && <div className="space-y-3">
          <p className="text-sm"><strong>To:</strong> {preview.recipient}</p>
          <p className="text-sm"><strong>Subject:</strong> {preview.subject}</p>
          <iframe title="Survey invitation email preview" sandbox="" srcDoc={preview.html} className="w-full h-64 border rounded-md bg-white" />
          <p className="text-sm text-muted-foreground">The registrant gets their own survey link, created only when the email is sent, so they can respond without signing in.</p>
          {preview.already_responded && <p className="text-sm">This registrant has already responded. The email tells them their response was received and does not include a new link.</p>}
          {unresolved && <div className="space-y-2 rounded-md border border-destructive/40 p-3 text-sm">
            <p role="alert" className="text-destructive">An earlier send of this survey{previous.sent_at ? ` (started ${new Date(previous.sent_at).toLocaleString()})` : ""} is still unconfirmed. Check it with the email provider before sending again.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" disabled={busy || attempted} data-testid="button-survey-check-provider"
                onClick={() => reconcile("check")}>Check with email provider</Button>
              {reconcileNote?.canMarkFailed && !confirmFail && <Button type="button" size="sm" variant="outline" disabled={busy || attempted}
                data-testid="button-survey-mark-failed" onClick={() => setConfirmFail(true)}>Record as not sent</Button>}
            </div>
            {reconcileNote?.canMarkFailed && confirmFail && <div className="space-y-2">
              <p>Recording it as not sent withdraws the survey link from that email, even if it did arrive. You can then send a new invitation.</p>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="destructive" disabled={busy || attempted} data-testid="button-survey-confirm-failed"
                  onClick={() => reconcile("mark_failed")}>Confirm: record as not sent</Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmFail(false)}>Keep it</Button>
              </div>
            </div>}
          </div>}
          {reconcileNote && <p role={reconcileNote.error ? "alert" : undefined} className={`text-sm ${reconcileNote.error ? "text-destructive" : ""}`}>{reconcileNote.message}</p>}
          {isResend && <label className="flex items-start gap-2 text-sm rounded-md border p-3">
            <input type="checkbox" className="mt-1" checked={resendConfirmed} disabled={busy || attempted} onChange={event => setResendConfirmed(event.target.checked)} />
            This registrant was already sent this survey{previous.sent_at ? ` on ${new Date(previous.sent_at).toLocaleDateString()}` : ""}. Resend it with a new personal link.
          </label>}
          {preview.attendance_warning && <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={acknowledged} disabled={busy || attempted} onChange={event => setAcknowledged(event.target.checked)} />
            I understand attendance is unverified and confirm sending this survey invitation.
          </label>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="button" onClick={send} disabled={busy || attempted || unresolved || (isResend && !resendConfirmed) || (preview.attendance_warning && !acknowledged)}>{isResend ? "Confirm and resend" : "Confirm and send"}</Button>
          </div>
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogContent>
    </Dialog>
  </>;
}
