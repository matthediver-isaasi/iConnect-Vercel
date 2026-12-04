import React from "react";
import { ScheduleGrid, ExpandedSessionModal, buildTrackColorMap } from "@/components/events/ComplexEventSchedule";
import SchedulePdfDownloadButton from "@/components/events/SchedulePdfDownloadButton";
import { Button } from "@/components/ui/button";
import { buildBookingProgramme } from "./bookingProgramme.mjs";

export default function BookingProgramme({ bookings, event, loading = false, failed = false, onRetry }) {
  const [expanded, setExpanded] = React.useState(null);
  const model = React.useMemo(() => buildBookingProgramme(bookings), [bookings]);
  const { sessions, eventTracks, timezone, combined, incomplete, activeCount } = model;
  const colors = React.useMemo(() => buildTrackColorMap(sessions, eventTracks), [sessions, eventTracks]);
  const timed = sessions.filter(s => Number.isFinite(Date.parse(s.start_time)));
  const untimed = sessions.filter(s => !Number.isFinite(Date.parse(s.start_time)));
  const hasError = failed || incomplete || !event;
  return (
    <section className="pt-4 border-t border-slate-200 min-w-0" aria-label="Ticket programme">
      <h3 className="font-semibold text-slate-900">{combined ? "Combined ticket programme" : "Ticket programme"}</h3>
      {combined && <p className="text-sm text-slate-600 mt-1">Includes the non-cancelled tickets shown in this booking. Each attendee can access only the sessions covered by their own ticket.</p>}
      {loading ? <p role="status" className="text-sm text-slate-600 mt-2">Loading ticket programme…</p> : hasError ? (
        <div role="alert" className="mt-2 text-sm text-red-700">
          <p>The ticket programme could not be loaded completely. Please retry.</p>
          {onRetry && <Button type="button" variant="outline" size="sm" onClick={onRetry} className="mt-2">Retry programme</Button>}
        </div>
      ) : !sessions.length ? (
        <p role="status" className="text-sm text-slate-600 mt-2">{activeCount ? "No sessions are currently available for these tickets." : "No programme is available for cancelled tickets."}</p>
      ) : (
        <div className="mt-3 min-w-0">
          <p className="text-xs text-slate-500 mb-2">Times shown in {timezone}.</p>
          <SchedulePdfDownloadButton event={combined ? { ...event, title: `${event.title} — Combined ticket programme` } : event} sessions={sessions} eventTracks={eventTracks} trackColorMap={colors} timezone={timezone} />
          <ScheduleGrid sessions={timed} eventTracks={eventTracks} trackColorMap={colors} timezone={timezone} onSessionClick={setExpanded} />
          <ExpandedSessionModal session={expanded} open={!!expanded} onOpenChange={open => { if (!open) setExpanded(null); }} timezone={timezone} speakerMap={{}} isAdmin={false} />
          {untimed.length > 0 && <div className="mt-4 space-y-2">
            <h4 className="text-sm font-semibold text-slate-800">Time to be confirmed</h4>
            {untimed.map(session => <div key={session.id} className="rounded-md border border-slate-200 p-3">
              <p className="font-medium text-sm text-slate-900">{session.title}</p>
              {session.track_keys.length > 0 && <p className="text-xs text-slate-600 mt-1">{session.track_keys.map(id => eventTracks.find(t => t.id === id)?.name).join(" / ")}</p>}
              {session.location && <p className="text-xs text-slate-600 mt-1">{session.location}</p>}
            </div>)}
          </div>}
        </div>
      )}
    </section>
  );
}
