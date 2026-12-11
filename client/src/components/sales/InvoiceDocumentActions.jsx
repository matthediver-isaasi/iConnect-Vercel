import { useEffect, useRef, useState } from "react";
import { Download, Eye, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import PdfPreviewModal from "@/components/events/PdfPreviewModal";
import { normalizeInvoice } from "@/lib/invoiceStatus";
import { getActiveTenantId } from "@/api/base44Client";
import { getViewerProtectedWorkGeneration, isViewerProtectedWorkPaused } from "@/lib/viewerProtectedWorkGate";
import { useSalesSettingsScope } from "./useSalesSettings";

export default function InvoiceDocumentActions({ saleId, invoice, canView, size, compact = false }) {
  const scope = useSalesSettingsScope();
  const linked = normalizeInvoice(invoice);
  // `id` is the persisted Sales link; invoiceId is the provider document id.
  if (!canView || !scope.ready || !saleId || !invoice?.id || !invoice?.invoiceId
    || !linked || linked.pending || linked.failed) return null;
  return <ScopedDocumentActions key={`${scope.scopeKey}-${saleId}-${invoice.id}-${invoice.invoiceId}`}
    saleId={saleId} invoice={invoice} scope={scope} size={size} compact={compact} />;
}

function ScopedDocumentActions({ saleId, invoice, scope, size, compact }) {
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const resources = useRef({ controller: null, urls: new Set(), timers: new Set(), disposed: false });
  const current = () => !resources.current.disposed && getActiveTenantId() === scope.tenant
    && getViewerProtectedWorkGeneration() === scope.generation && !isViewerProtectedWorkPaused();
  useEffect(() => {
    const owned = resources.current;
    owned.disposed = false;
    return () => {
      owned.disposed = true;
      owned.controller?.abort();
      owned.timers.forEach(clearTimeout);
      owned.urls.forEach(url => URL.revokeObjectURL(url));
      owned.urls.clear();
    };
  }, []);
  const revoke = url => {
    URL.revokeObjectURL(url);
    resources.current.urls.delete(url);
  };
  const run = async action => {
    if (!current() || resources.current.controller) return;
    const controller = new AbortController();
    resources.current.controller = controller;
    setPending(action);
    setError("");
    try {
      const params = new URLSearchParams({ action: "pdf", invoiceLinkId: invoice.id, inline: String(action === "preview") });
      const response = await fetch(`/api/sales/accounting/${encodeURIComponent(saleId)}?${params}`, {
        credentials: "include", signal: controller.signal, cache: "no-store",
        headers: scope.tenant ? { "X-Tenant-Id": scope.tenant } : {},
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.error || "Unable to retrieve the invoice PDF. Please try again later.");
      }
      const blob = await response.blob();
      if ((await blob.slice(0, 5).text()) !== "%PDF-") {
        throw new Error("The invoice document is unavailable. Please try again later or contact an administrator.");
      }
      if (!current()) return;
      const filename = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1]
        ?.replace(/[^a-zA-Z0-9_.-]/g, "-") || "invoice.pdf";
      const url = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
      resources.current.urls.add(url);
      if (action === "preview") setPreview({ url, filename });
      else {
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        const timer = setTimeout(() => {
          revoke(url);
          resources.current.timers.delete(timer);
        }, 60_000);
        resources.current.timers.add(timer);
      }
    } catch (failure) {
      if (current() && failure.name !== "AbortError") setError(failure.message || "Unable to retrieve the invoice PDF. Please try again later.");
    } finally {
      resources.current.controller = null;
      if (current()) setPending("");
    }
  };
  const invoiceLabel = invoice.invoiceNumber || invoice.invoiceId;
  if (compact) {
    return <div className="inline-flex flex-col items-start" onClick={event => event.stopPropagation()}>
      <div className="inline-flex items-center gap-0.5">
        <Button size="icon" variant="ghost" className="h-7 w-7 text-slate-600 hover:text-slate-900"
          disabled={Boolean(pending)} title="View invoice" aria-label={`View invoice ${invoiceLabel}`}
          onClick={() => run("preview")}>
          {pending === "preview" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
        </Button>
        <Button size="icon" variant="ghost" className="h-7 w-7 text-slate-600 hover:text-slate-900"
          disabled={Boolean(pending)} title="Download invoice" aria-label={`Download invoice ${invoiceLabel}`}
          onClick={() => run("download")}>
          {pending === "download" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
        </Button>
      </div>
      {pending && <span role="status" className="sr-only">Loading invoice PDF</span>}
      {error && <p role="alert" className="mt-1 text-xs text-rose-800 whitespace-normal">{error}</p>}
      <PdfPreviewModal open={Boolean(preview)} url={preview?.url} fileName={preview?.filename}
        label={`Invoice ${invoiceLabel}`}
        onOpenChange={open => { if (!open && preview) { revoke(preview.url); setPreview(null); } }} />
    </div>;
  }
  return <div className="flex flex-wrap items-center gap-2">
    <Button size={size} variant="outline" disabled={Boolean(pending)} onClick={() => run("preview")}>
      {pending === "preview" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Eye className="mr-2 h-4 w-4" />}
      {pending === "preview" ? "Loading preview…" : "Preview invoice"}
    </Button>
    <Button size={size} variant="outline" disabled={Boolean(pending)} onClick={() => run("download")}>
      {pending === "download" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
      {pending === "download" ? "Downloading…" : "Download PDF"}
    </Button>
    {pending && <span role="status" className="sr-only">Loading invoice PDF</span>}
    {error && <p role="alert" className="w-full text-sm text-rose-800">{error}</p>}
    <PdfPreviewModal open={Boolean(preview)} url={preview?.url} fileName={preview?.filename}
      label={`Invoice ${invoiceLabel}`}
      onOpenChange={open => { if (!open && preview) { revoke(preview.url); setPreview(null); } }} />
  </div>;
}
