import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, Printer } from "lucide-react";
import { stationQrUrl } from "@/lib/printStations";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Desk sign: staff scan it to select this station for their device. */
export default function DeskQrDialog({ station, open, onOpenChange }) {
  const [dataUrl, setDataUrl] = useState(null);
  const url = station?.qrCode ? stationQrUrl(station.qrCode) : null;

  useEffect(() => {
    if (!open || !url) return undefined;
    let cancelled = false;
    setDataUrl(null);
    QRCode.toDataURL(url, { width: 640, margin: 1, errorCorrectionLevel: "M" })
      .then((d) => { if (!cancelled) setDataUrl(d); })
      .catch(() => { if (!cancelled) setDataUrl(null); });
    return () => { cancelled = true; };
  }, [open, url]);

  const print = () => {
    const win = window.open("", "_blank", "width=720,height=900");
    if (!win) return;
    win.document.write(`<!doctype html><html><head><title>${escapeHtml(station.name)} — Print Station</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;margin:40px;color:#0f172a}
h1{font-size:40px;margin:0 0 8px}p{font-size:22px;margin:0 0 24px}img{width:420px;height:420px}
small{display:block;margin-top:16px;color:#64748b;font-size:12px;word-break:break-all}</style></head>
<body><h1>${escapeHtml(station.name)}</h1><p>Scan to use this badge printer</p><img src="${dataUrl}" alt="Print Station QR code"/>
<small>Staff only — sign in with check-in access</small>
<script>window.onload=function(){window.print();}</script></body></html>`);
    win.document.close();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-desk-qr">
        <DialogHeader>
          <DialogTitle>Desk QR code</DialogTitle>
          <DialogDescription>Place this at the desk. Staff scan it to send badges to this printer.</DialogDescription>
        </DialogHeader>
        <div className="rounded-md border bg-white p-4 text-center text-slate-900">
          <div className="text-lg font-semibold" data-testid="text-desk-qr-title">
            {station?.name} — Scan to use this badge printer
          </div>
          <div className="mx-auto mt-3 flex h-64 w-64 items-center justify-center">
            {dataUrl ? <img src={dataUrl} alt="Print Station QR code" className="h-64 w-64" data-testid="img-desk-qr" /> : <Loader2 className="h-6 w-6 animate-spin" />}
          </div>
          {url && <div className="mt-2 break-all text-[11px] text-slate-500" data-testid="text-desk-qr-url">{url}</div>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={print} disabled={!dataUrl} data-testid="button-print-desk-qr"><Printer className="h-4 w-4" /> Print</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
