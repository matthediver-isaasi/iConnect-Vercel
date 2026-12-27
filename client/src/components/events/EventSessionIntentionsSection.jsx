import { SampleMark } from "@/components/common/useSampleRecords";
import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CalendarCheck, ChevronDown, ChevronRight, Layers, Users, AlertCircle, RefreshCw } from "lucide-react";

function formatSessionWindow(startTime, endTime, timezone) {
  if (!startTime) return "Unscheduled";
  const start = new Date(startTime);
  if (Number.isNaN(start.getTime())) return "Unscheduled";
  const tz = timezone || "Europe/London";
  try {
    const day = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(start);
    const startClock = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(start);
    if (!endTime) return `${day} · ${startClock}`;
    const end = new Date(endTime);
    if (Number.isNaN(end.getTime())) return `${day} · ${startClock}`;
    const endClock = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(end);
    return `${day} · ${startClock}–${endClock}`;
  } catch {
    return start.toISOString().slice(0, 16).replace("T", " ");
  }
}

export default function EventSessionIntentionsSection({ appliedFilters, generated }) {
  const [expandedEvents, setExpandedEvents] = useState({});

  const queryParams = useMemo(() => {
    if (!appliedFilters) return "";
    const params = new URLSearchParams();
    if (appliedFilters.eventId) params.set("eventId", appliedFilters.eventId);
    if (appliedFilters.eventName) params.set("eventName", appliedFilters.eventName);
    if (appliedFilters.eventDateFrom) params.set("eventDateFrom", appliedFilters.eventDateFrom);
    if (appliedFilters.eventDateTo) params.set("eventDateTo", appliedFilters.eventDateTo);
    return params.toString();
  }, [appliedFilters]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["event-session-intentions-report", queryParams],
    enabled: Boolean(generated && appliedFilters),
    staleTime: 30_000,
    queryFn: async () => {
      const url = `/api/reports/session-intentions${queryParams ? `?${queryParams}` : ""}`;
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to load planned session attendance");
      }
      return res.json();
    },
  });

  if (!generated) return null;

  const events = (data?.events || []).filter((e) => e.sessions && e.sessions.length > 0);
  if (!isLoading && !error && (!data?.available || events.length === 0)) {
    return null;
  }

  const toggleEvent = (eventId) => {
    setExpandedEvents((prev) => ({ ...prev, [eventId]: !(prev[eventId] ?? events.length === 1) }));
  };

  return (
    <Card data-testid="card-session-intentions">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <CalendarCheck className="w-5 h-5 text-primary" />
            <div>
              <CardTitle className="text-base">Planned Session Attendance</CardTitle>
              <CardDescription>
                Counts of confirmed delegates who added each session to their personal agenda.
              </CardDescription>
            </div>
          </div>
          {error && (
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              Retry
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {isLoading && (
          <p className="text-sm text-muted-foreground">Loading planned session attendance…</p>
        )}
        {error && !isLoading && (
          <div className="flex items-center gap-2 text-sm text-destructive">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error.message || "Could not load planned session attendance."}</span>
          </div>
        )}
        {!isLoading && !error && events.length > 0 && (
          <div className="space-y-4">
            {events.map((event) => {
              const isOpen = expandedEvents[event.eventId] ?? events.length === 1;
              return (
                <div
                  key={event.eventId}
                  className="border rounded-lg overflow-hidden"
                  data-testid={`session-intentions-event-${event.eventId}`}
                >
                  <button
                    type="button"
                    onClick={() => toggleEvent(event.eventId)}
                    className="w-full flex items-center justify-between gap-3 px-4 py-3 bg-muted/40 hover:bg-muted/60 transition-colors text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                      )}
                      <Layers className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                      <span className="font-medium truncate">{event.eventTitle}<SampleMark id={event.eventId} /></span>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <Badge variant="secondary" className="text-xs font-normal gap-1">
                        <Users className="w-3 h-3" />
                        {event.uniqueDelegates} delegate{event.uniqueDelegates === 1 ? "" : "s"} planning
                      </Badge>
                      <Badge variant="outline" className="text-xs font-normal">
                        {event.totalIntentions} selection{event.totalIntentions === 1 ? "" : "s"}
                      </Badge>
                    </div>
                  </button>
                  {isOpen && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b bg-muted/20 text-left text-xs text-muted-foreground">
                            <th className="py-2 px-4 font-medium">Session</th>
                            <th className="py-2 px-3 font-medium whitespace-nowrap">Time</th>
                            <th className="py-2 px-3 font-medium">Track</th>
                            <th className="py-2 px-3 font-medium">Location</th>
                            <th className="py-2 px-4 font-medium text-right whitespace-nowrap">Planned</th>
                          </tr>
                        </thead>
                        <tbody>
                          {event.sessions.map((session) => (
                            <tr
                              key={session.sessionId}
                              className="border-b last:border-b-0 hover:bg-muted/20"
                              data-testid={`session-intention-row-${session.sessionId}`}
                            >
                              <td className="py-2.5 px-4 font-medium">{session.title}</td>
                              <td className="py-2.5 px-3 text-muted-foreground whitespace-nowrap">
                                {formatSessionWindow(session.startTime, session.endTime, event.timezone)}
                              </td>
                              <td className="py-2.5 px-3">
                                {session.isAllTracks ? (
                                  <Badge variant="secondary" className="text-xs font-normal">
                                    All tracks
                                  </Badge>
                                ) : session.trackNames.length > 0 ? (
                                  <div className="flex flex-wrap gap-1">
                                    {session.trackNames.map((name) => (
                                      <Badge key={name} variant="outline" className="text-xs font-normal">
                                        {name}
                                      </Badge>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-muted-foreground">
                                {session.location || (session.isOnline ? "Online" : "—")}
                              </td>
                              <td className="py-2.5 px-4 text-right font-semibold tabular-nums" data-testid={`session-intention-count-${session.sessionId}`}>
                                {session.plannedCount}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
