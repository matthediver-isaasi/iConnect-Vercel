import SampleBadge from "@/components/common/SampleBadge";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { CalendarClock, CalendarDays, MapPin, Search } from "lucide-react";

function parseEventDate(value) {
  if (!value) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  const date = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatEventDate(value) {
  const date = parseEventDate(value);
  return date
    ? new Intl.DateTimeFormat("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(date)
    : "Date to be confirmed";
}

function startTime(event) {
  return parseEventDate(event.start_date)?.getTime() ?? Number.POSITIVE_INFINITY;
}

function runsToday(event, today) {
  const start = parseEventDate(event.start_date);
  if (!start) return false;
  const end = parseEventDate(event.end_date) || start;
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
  const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();
  return startDay <= todayStart && todayStart <= endDay;
}

function isPastEvent(event, today) {
  const end = parseEventDate(event.end_date) || parseEventDate(event.start_date);
  if (!end) return false;
  return new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime()
    < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
}

function EventCard({ event, selected, onSelect }) {
  const start = formatEventDate(event.start_date);
  const end = event.end_date ? formatEventDate(event.end_date) : start;
  const dateLabel = start === end ? start : `${start} – ${end}`;

  return (
    <button
      type="button"
      className={`group w-full rounded-lg border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
        selected
          ? "border-primary bg-primary/5 ring-1 ring-primary/20"
          : "bg-card hover:border-primary/40 hover:bg-muted/30"
      }`}
      onClick={() => onSelect(event.id, event.type || event.eventType || "simple")}
      aria-pressed={selected}
      aria-label={`${event.title || "Untitled event"}, ${dateLabel}, ${event.location || "Location to be confirmed"}${selected ? ", selected" : ""}`}
      data-testid={`button-today-event-${event.id}`}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 font-medium leading-snug">{event.title || "Untitled event"}<SampleBadge record={event} /></span>
        {event.type === "complex" && (
          <Badge variant="secondary" className="shrink-0">Multi-session</Badge>
        )}
      </div>
      <div className="mt-3 space-y-1.5 text-sm text-muted-foreground">
        <p className="flex items-start gap-2">
          <CalendarDays className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{dateLabel}</span>
        </p>
        <p className="flex items-start gap-2">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{event.location || "Location to be confirmed"}</span>
        </p>
      </div>
    </button>
  );
}

export default function EventCheckInEventPicker({ events = [], selectedEventId, selectedEventType, onSelect }) {
  const [showAll, setShowAll] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const [query, setQuery] = useState("");
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const refreshDay = () => setToday(current => {
      const now = new Date();
      return now.toDateString() === current.toDateString() ? current : now;
    });
    const timer = window.setInterval(refreshDay, 60000);
    window.addEventListener("focus", refreshDay);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshDay);
    };
  }, []);
  const orderedEvents = useMemo(
    () => [...events].sort((a, b) => startTime(a) - startTime(b) || (a.title || "").localeCompare(b.title || "")),
    [events],
  );
  const todayEvents = useMemo(() => {
    return orderedEvents.filter((event) => runsToday(event, today));
  }, [orderedEvents, today]);
  const matchingEvents = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    const candidates = term || showAll ? orderedEvents : todayEvents;
    return candidates.filter(event =>
      (showPast || !isPastEvent(event, today)) &&
      (!term || (event.title || "").toLocaleLowerCase().includes(term)));
  }, [orderedEvents, query, showAll, showPast, todayEvents, today]);
  const searching = !!query.trim();
  const heading = searching ? "Search results" : showAll ? "All Events" : "Today’s Events";

  return (
    <Card data-testid="event-picker">
      <CardHeader className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            {!searching && !showAll && <CalendarClock className="h-4 w-4 text-muted-foreground" />}
            {heading}
          </h2>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (showAll) setShowPast(false);
              setShowAll(current => !current);
            }}
            aria-pressed={showAll}
            data-testid="button-toggle-all-events"
          >
            {showAll ? "Today’s Events" : "Show All Events"}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant={showPast ? "secondary" : "outline"}
            size="sm"
            aria-pressed={showPast}
            onClick={() => {
              if (!showPast) setShowAll(true);
              setShowPast(current => !current);
            }}
            data-testid="button-toggle-past-events"
          >
            {showPast ? "Hide Past Events" : "Show Past Events"}
          </Button>
          <p className="text-xs text-muted-foreground">
            {showPast ? "Past events included" : "Past events hidden"}
          </p>
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            className="pl-9"
            type="search"
            placeholder="Search events by name"
            aria-label="Search events by name"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            data-testid="input-search-events"
          />
        </div>
      </CardHeader>
      <CardContent>
        {matchingEvents.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {matchingEvents.map((event) => (
              <EventCard
                key={`${event.type || event.eventType || "simple"}:${event.id}`}
                event={event}
                selected={String(event.id) === String(selectedEventId) && (!selectedEventType || (event.type || event.eventType || "simple") === selectedEventType)}
                onSelect={onSelect}
              />
            ))}
          </div>
        ) : searching ? (
          <div className="rounded-md border border-dashed px-4 py-8 text-center" data-testid="text-empty-event-search">
            <p className="font-medium">No events match “{query.trim()}”</p>
            <p className="mt-1 text-sm text-muted-foreground">Try another event name{showPast ? "." : " or show past events."}</p>
          </div>
        ) : showAll ? (
          <div className="rounded-md border border-dashed px-4 py-8 text-center" data-testid="text-empty-events">
            <p className="font-medium">No events available</p>
            <p className="mt-1 text-sm text-muted-foreground">Events will appear here when they’re ready for check-in.</p>
          </div>
        ) : (
          <div className="rounded-md border border-dashed px-4 py-8 text-center" data-testid="text-empty-today-events">
            <p className="font-medium">No events running today</p>
            <p className="mt-1 text-sm text-muted-foreground">Show all events or search to find a different date.</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
