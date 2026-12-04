import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

// Reuse the same hosted QR used on attendee tickets. This GET only displays
// the existing token; it neither issues a new token nor records attendance.
export default function AttendeeCheckInQrDialog({ attendee, onClose }) {
  const [status, setStatus] = useState("loading");
  const [attempt, setAttempt] = useState(0);
  const name = [attendee.first_name, attendee.last_name].filter(Boolean).join(" ") || attendee.email || "Attendee";

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-sm" data-testid="dialog-attendee-checkin-qr">
        <DialogHeader>
          <DialogTitle>Attendee check-in QR code</DialogTitle>
          <DialogDescription>
            Scan this code in the check-in app. Displaying it does not check the attendee in.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1 text-center">
          <p className="font-medium break-words">{name}</p>
          {attendee.session_title && <p className="text-sm text-muted-foreground">{attendee.session_title}</p>}
          {attendee.booking_reference && <p className="text-sm text-muted-foreground">Booking: {attendee.booking_reference}</p>}
        </div>
        <div className="flex min-h-64 flex-col items-center justify-center gap-3">
          {status === "loading" && <Loader2 className="h-6 w-6 animate-spin" aria-label="Loading QR code" />}
          {status === "error" ? (
            <>
              <p role="alert" className="text-sm text-destructive">Unable to load this check-in QR code.</p>
              <Button variant="outline" onClick={() => { setStatus("loading"); setAttempt((n) => n + 1); }}>Try again</Button>
            </>
          ) : (
            <img
              key={attempt}
              src={`/api/public/checkin-qr?token=${encodeURIComponent(attendee.token)}`}
              alt={`Check-in QR code for ${name}${attendee.session_title ? ` — ${attendee.session_title}` : ""}`}
              width={288}
              height={288}
              className={status === "loading" ? "hidden" : "h-auto w-full max-w-72 rounded bg-white"}
              onLoad={() => setStatus("ready")}
              onError={() => setStatus("error")}
            />
          )}
        </div>
        <Button variant="outline" onClick={onClose}>Close</Button>
      </DialogContent>
    </Dialog>
  );
}
