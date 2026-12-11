import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { CertificatePdfCanvasPreview } from "./AttendeeCpdCertificateDialog";

const ENDPOINT = "/api/reports/speaker-certificate";

function describeReason(reason) {
  const messages = {
    no_template: "No speaker certificate template is configured for this event or speaker.",
    certificate_pending: "This speaker certificate is pending generation. Click Reprocess speaker awards first.",
    certificate_error: "Generating this speaker certificate failed. Reprocess speaker awards to retry.",
    certificate_unavailable: "This speaker certificate has not been issued yet.",
    recognition_revoked: "This speaker recognition record has been revoked.",
    missing_recipient: "This speaker has no valid email address. Certificate PDF preview remains available.",
  };
  if (!reason || typeof reason !== "string") return "Speaker certificate unavailable.";
  return messages[reason] || reason.replaceAll("_", " ");
}

async function readError(response) {
  const body = await response.json().catch(() => ({}));
  return body.error || body.message || `Request failed (${response.status})`;
}

function wasAccepted(delivery) {
  return ["accepted", "sent", "delivered"].includes(delivery?.status);
}

function createRequestId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, ch => {
    const r = Math.floor(Math.random() * 16);
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export default function SpeakerCertificateDialog({ speakerRow, onClose, onUpdated, pdfEngine }) {
  const recognitionId = speakerRow?.recognition?.id;
  const [metadata, setMetadata] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [pdfBytes, setPdfBytes] = useState(null);
  const [emailPreview, setEmailPreview] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [sentMessage, setSentMessage] = useState("");
  const [testRecipient, setTestRecipient] = useState("");
  const [testMessage, setTestMessage] = useState("");

  useEffect(() => {
    if (!recognitionId) {
      setLoading(false);
      setMetadata(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    setPdfBytes(null);
    setEmailPreview(null);
    setConfirmed(false);
    setSentMessage("");
    setTestMessage("");
    fetch(`${ENDPOINT}?recognition_id=${encodeURIComponent(recognitionId)}`, { credentials: "include" })
      .then(async response => {
        if (!response.ok) throw new Error(await readError(response));
        return response.json();
      })
      .then(data => { if (!cancelled) setMetadata(data); })
      .catch(err => { if (!cancelled) setError(err.message || "Could not load speaker certificate details."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [recognitionId]);

  const speakerName = metadata?.speaker_name || speakerRow?.speaker_name || "Speaker";
  const priorAccepted = wasAccepted(metadata?.latest_delivery);

  const runAction = async (kind) => {
    if (!recognitionId || !metadata?.fingerprint) return;
    setBusy(kind);
    setError("");
    if (kind === "test-send") setTestMessage("");
    if (kind === "send") setSentMessage("");
    try {
      const payload = {
        recognition_id: recognitionId,
        action: kind,
        expected_fingerprint: metadata.fingerprint,
      };
      if (kind === "send") {
        payload.confirmed = true;
        payload.request_id = createRequestId();
        payload.deliberate_resend = priorAccepted;
      }
      if (kind === "test-send") {
        payload.confirmed = true;
        payload.request_id = createRequestId();
        payload.test_recipient = testRecipient.trim();
      }
      const response = await fetch(ENDPOINT, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (kind === "preview") {
        if (!response.ok) throw new Error(await readError(response));
        const buffer = await response.arrayBuffer();
        setPdfBytes(new Uint8Array(buffer));
        return;
      }
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (body.fingerprint) setMetadata(prev => ({ ...prev, ...body }));
        throw new Error(body.error || body.message || `Request failed (${response.status})`);
      }
      if (kind === "email-preview") {
        setEmailPreview(body);
        return;
      }
      if (kind === "test-send") {
        setTestMessage(body.message || `Test email accepted for ${body.test_recipient || testRecipient}.`);
        return;
      }
      if (kind === "send") {
        setMetadata(prev => prev ? { ...prev, latest_delivery: body.latest_delivery || prev.latest_delivery } : prev);
        setConfirmed(false);
        setSentMessage(body.message || "Accepted by the email provider; inbox delivery is not confirmed.");
        onUpdated?.();
      }
    } catch (err) {
      setError(err.message || "Request failed.");
    } finally {
      setBusy("");
    }
  };

  const downloadPdf = () => {
    if (!pdfBytes) return;
    const blob = new Blob([pdfBytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "speaker-certificate.pdf";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Dialog open={Boolean(speakerRow)} onOpenChange={open => { if (!open) onClose?.(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="speaker-certificate-dialog">
        <DialogHeader>
          <DialogTitle>Speaker certificate — {speakerName}</DialogTitle>
          <DialogDescription>
            Preview, download, test-send, or email this speaker&apos;s certificate PDF.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading speaker certificate details…
          </div>
        )}

        {!loading && error && (
          <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </p>
        )}

        {!loading && !recognitionId && (
          <p className="text-sm text-muted-foreground">
            No speaker certificate record exists yet for this speaker on this event. Use Reprocess speaker awards to generate awards and certificates first.
          </p>
        )}

        {!loading && metadata && (
          <div className="space-y-4">
            <div className="rounded border bg-muted/30 p-3 text-sm space-y-1">
              <p><span className="font-medium">Event:</span> {metadata.event_name}{metadata.agenda_description ? ` — ${metadata.agenda_description}` : ""}</p>
              <p><span className="font-medium">Recipient:</span> {metadata.recipient || "No email address on record"}</p>
              {metadata.template_name && <p><span className="font-medium">Template:</span> {metadata.template_name}</p>}
              {metadata.latest_delivery && (
                <p data-testid="speaker-latest-delivery">
                  <span className="font-medium">Last email delivery:</span>{" "}
                  <span className="capitalize">{metadata.latest_delivery.status}</span>
                  {" "}to {metadata.latest_delivery.recipient}
                  {metadata.latest_delivery.created_at ? ` (${new Date(metadata.latest_delivery.created_at).toLocaleString()})` : ""}
                  {metadata.latest_delivery.error ? ` — ${metadata.latest_delivery.error}` : ""}
                </p>
              )}
            </div>

            {!metadata.available && (
              <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                {describeReason(metadata.reason)}
              </p>
            )}

            {metadata.available && (
              <>
                <section className="space-y-2 rounded border p-3" aria-label="Speaker certificate PDF preview" data-testid="speaker-certificate-pdf-section">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={Boolean(busy)}
                      onClick={() => runAction("preview")}
                      data-testid="button-preview-speaker-certificate"
                    >
                      {busy === "preview" ? "Loading preview…" : "Preview certificate PDF"}
                    </Button>
                    {pdfBytes && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={Boolean(busy)}
                        onClick={downloadPdf}
                        data-testid="button-download-speaker-certificate"
                      >
                        Download speaker certificate
                      </Button>
                    )}
                  </div>
                  {pdfBytes && <CertificatePdfCanvasPreview bytes={pdfBytes} pdfEngine={pdfEngine} />}
                </section>

                <section className="space-y-3 rounded border p-3" aria-label="Email speaker certificate" data-testid="speaker-certificate-email-section">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-medium">Email speaker certificate</h4>
                    {metadata.can_preview_email && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={Boolean(busy)}
                        onClick={() => runAction("email-preview")}
                        data-testid="button-preview-speaker-email"
                      >
                        {busy === "email-preview" ? "Loading email preview…" : "Preview email"}
                      </Button>
                    )}
                  </div>

                  {!metadata.can_send && metadata.send_reason && (
                    <p className="text-sm text-muted-foreground">{describeReason(metadata.send_reason)}</p>
                  )}

                  {emailPreview && (
                    <div className="rounded border bg-white p-3 text-sm space-y-2" data-testid="speaker-email-preview">
                      <p><span className="font-medium">To:</span> {emailPreview.recipient}</p>
                      <p><span className="font-medium">Subject:</span> {emailPreview.subject}</p>
                      {emailPreview.attachment && (
                        <p className="text-xs text-muted-foreground">
                          Attachment: {emailPreview.attachment.filename} ({Math.max(1, Math.round(emailPreview.attachment.bytes / 1024))} KB)
                        </p>
                      )}
                      <div
                        className="rounded border bg-slate-50 p-2 text-sm prose prose-sm max-w-none"
                        dangerouslySetInnerHTML={{ __html: emailPreview.html }}
                      />
                    </div>
                  )}

                  {metadata.delivery_audit_available && (
                    <div className="space-y-2 border-t pt-3">
                      <label className="text-xs font-medium text-muted-foreground block" htmlFor="speaker-cert-test-email">
                        Send a test email (does not change speaker delivery history)
                      </label>
                      <div className="flex gap-2">
                        <Input
                          id="speaker-cert-test-email"
                          type="email"
                          placeholder="admin@example.org"
                          value={testRecipient}
                          onChange={e => setTestRecipient(e.target.value)}
                          data-testid="input-speaker-test-email"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          disabled={Boolean(busy) || !testRecipient.trim()}
                          onClick={() => runAction("test-send")}
                          data-testid="button-test-send-speaker-certificate"
                        >
                          {busy === "test-send" ? "Sending test…" : "Send test"}
                        </Button>
                      </div>
                      {testMessage && <p role="status" className="text-xs text-emerald-700">{testMessage}</p>}
                    </div>
                  )}

                  {metadata.can_send && (
                    <div className="space-y-3 border-t pt-3">
                      <label className="flex items-start gap-2 text-sm cursor-pointer">
                        <Checkbox
                          checked={confirmed}
                          onCheckedChange={checked => setConfirmed(checked === true)}
                          data-testid="checkbox-confirm-speaker-send"
                        />
                        <span>
                          {priorAccepted
                            ? `Confirm deliberate resend of this speaker certificate to ${metadata.recipient}`
                            : `Confirm emailing this speaker certificate to ${metadata.recipient}`}
                        </span>
                      </label>
                      <Button
                        type="button"
                        disabled={!confirmed || Boolean(busy)}
                        onClick={() => runAction("send")}
                        data-testid="button-email-speaker-certificate"
                      >
                        {busy === "send"
                          ? "Sending…"
                          : priorAccepted
                            ? "Resend speaker certificate"
                            : "Email speaker certificate"}
                      </Button>
                      {sentMessage && <p role="status" className="text-sm text-emerald-700">{sentMessage}</p>}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onClose?.()}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
