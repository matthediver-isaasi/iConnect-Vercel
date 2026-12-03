import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Link2, Undo2, TriangleAlert, RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

const ENDPOINT = "/api/zoom/attendance-links";

export function formatMinutes(seconds) {
  const minutes = Math.round((Number(seconds) || 0) / 60);
  return `${minutes} min`;
}

function formatTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString(undefined, {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

const STATUS_LABELS = {
  attended: "attended",
  below_threshold: "below threshold",
  absent: "absent",
  unmatched: "ambiguous",
};

async function readJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.warning || "Request failed");
  return data;
}

function UnmatchedRow({ group, bookings, busy, onLink }) {
  const [bookingId, setBookingId] = useState(group.suggestedBookingId || "");
  const suggested = group.suggestedBookingId && bookingId === group.suggestedBookingId;
  return (
    <tr className="border-t align-top" data-testid="zoom-unmatched-row">
      <td className="py-2 pr-3">
        <div className="font-medium">{group.name || "No display name"}</div>
        <div className="text-xs text-muted-foreground">{group.joinCount} join{group.joinCount === 1 ? "" : "s"}</div>
      </td>
      <td className="py-2 pr-3 whitespace-nowrap">{formatMinutes(group.totalSeconds)}</td>
      <td className="py-2 pr-3 whitespace-nowrap text-xs">{formatTime(group.firstJoinedAt)} – {formatTime(group.lastLeftAt)}</td>
      <td className="py-2 pr-3 min-w-[220px]">
        <select
          className="block h-9 w-full rounded-md border bg-background px-2 text-sm"
          value={bookingId}
          aria-label={`Booking for ${group.name || "participant"}`}
          data-testid="zoom-link-booking"
          onChange={event => setBookingId(event.target.value)}
        >
          <option value="">Choose a booking…</option>
          {bookings.map(booking => (
            <option key={booking.id} value={booking.id}>
              {booking.name}{booking.email ? ` (${booking.email})` : ""}{booking.status ? ` · ${STATUS_LABELS[booking.status] || booking.status}` : ""}
            </option>
          ))}
        </select>
        {suggested && <p className="mt-1 text-xs text-muted-foreground">Suggested: exact name match. Check before linking.</p>}
      </td>
      <td className="py-2 text-right">
        <Button
          size="sm"
          variant="outline"
          className="gap-1"
          disabled={!bookingId || busy || !group.participantRefs.length}
          data-testid="zoom-link-button"
          onClick={() => onLink({ participantRefs: group.participantRefs, bookingId, name: group.name })}
        >
          <Link2 className="h-3.5 w-3.5" /> Link
        </Button>
      </td>
    </tr>
  );
}

function TargetSection({ target, busy, onLink, onUnlink, onRecompute }) {
  return (
    <div className="space-y-3" data-testid="zoom-link-target">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">{target.title}</h3>
          <p className="text-xs text-muted-foreground">
            Zoom {target.zoomType === "webinar" ? "webinar" : "meeting"} {target.zoomId} · attendance threshold {target.thresholdMinutes} min
          </p>
        </div>
        <div className="flex items-center gap-2">
          {target.unmatchedParticipantCount > 0
            ? <Badge variant="outline" className="gap-1 border-amber-500 text-amber-700" data-testid="zoom-unmatched-count">
                <TriangleAlert className="h-3.5 w-3.5" />
                {target.unmatchedParticipantCount} Zoom participant{target.unmatchedParticipantCount === 1 ? "" : "s"} could not be matched
              </Badge>
            : <Badge variant="outline">All Zoom participants matched</Badge>}
          <Button size="sm" variant="ghost" className="gap-1" disabled={busy} onClick={() => onRecompute(target)} title="Recalculate attendance from the stored Zoom report">
            <RefreshCw className="h-3.5 w-3.5" /> Recalculate
          </Button>
        </div>
      </div>

      {target.unmatched.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-1 pr-3 font-medium">Zoom name</th>
                <th className="py-1 pr-3 font-medium">Total time</th>
                <th className="py-1 pr-3 font-medium">Joined – left</th>
                <th className="py-1 pr-3 font-medium">Booking</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody>
              {target.unmatched.map(group => (
                <UnmatchedRow
                  key={group.nameKey}
                  group={group}
                  bookings={target.bookings}
                  busy={busy}
                  onLink={payload => onLink(target, payload)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {target.linked.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-sm font-medium">Linked by an administrator</h4>
          <ul className="divide-y rounded-md border text-sm">
            {target.linked.map(link => (
              <li key={link.linkIds.join(",")} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-testid="zoom-linked-row">
                <span>
                  <span className="font-medium">{link.name || "No display name"}</span>
                  {" → "}
                  {link.bookingName || "Booking no longer confirmed"}
                  <span className="text-muted-foreground"> · {formatMinutes(link.totalSeconds)} · {link.joinCount} join{link.joinCount === 1 ? "" : "s"} · linked {formatTime(link.linkedAt)}</span>
                </span>
                <Button size="sm" variant="ghost" className="gap-1" disabled={busy} data-testid="zoom-unlink-button" onClick={() => onUnlink(target, link)}>
                  <Undo2 className="h-3.5 w-3.5" /> Undo
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function ZoomUnmatchedParticipantsPanel({ eventId, onChanged }) {
  const queryClient = useQueryClient();
  const queryKey = ["zoom-attendance-links", eventId];
  const { data, isLoading, error } = useQuery({
    queryKey,
    enabled: !!eventId,
    queryFn: async () => readJson(await fetch(`${ENDPOINT}?eventId=${encodeURIComponent(eventId)}`, { credentials: "include" })),
  });

  const mutation = useMutation({
    mutationFn: async body => readJson(await fetch(ENDPOINT, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })),
    onSuccess: result => {
      if (result.warning) toast.warning(result.warning);
      else toast.success("Attendance updated");
    },
    onError: err => toast.error(err.message),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey });
      onChanged?.();
    },
  });

  if (!eventId) return null;
  if (isLoading) return null;
  if (error) {
    return <p role="alert" className="text-sm text-destructive">Unmatched Zoom participants could not be loaded: {error.message}</p>;
  }
  const targets = (data?.targets || []).filter(t => t.unmatched.length > 0 || t.linked.length > 0);
  if (!targets.length) return null;

  const busy = mutation.isPending;
  const handleLink = (target, { participantRefs, bookingId, name }) => {
    const booking = target.bookings.find(b => b.id === bookingId);
    if (!window.confirm(`Link Zoom participant "${name || "No display name"}" to ${booking?.name || "this booking"}? Their Zoom time will count towards this booking's attendance, CPD and certificates.`)) return;
    mutation.mutate({ action: "link", attendanceTargetId: target.attendanceTargetId, participantRefs, bookingId });
  };
  const handleUnlink = (target, link) => {
    if (!window.confirm(`Undo the link between "${link.name || "No display name"}" and ${link.bookingName || "this booking"}?`)) return;
    mutation.mutate({ action: "unlink", attendanceTargetId: target.attendanceTargetId, linkIds: link.linkIds });
  };
  const handleRecompute = target => mutation.mutate({ action: "recompute", attendanceTargetId: target.attendanceTargetId });

  return (
    <Card data-testid="zoom-unmatched-panel">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Unmatched Zoom participants
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Zoom only gives attendee emails when the meeting requires registration. Link each Zoom name to the right booking
          so their time counts. Name suggestions are only exact, unique full-name matches; confirm each one.
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        {targets.map(target => (
          <TargetSection
            key={target.attendanceTargetId}
            target={target}
            busy={busy}
            onLink={handleLink}
            onUnlink={handleUnlink}
            onRecompute={handleRecompute}
          />
        ))}
      </CardContent>
    </Card>
  );
}
