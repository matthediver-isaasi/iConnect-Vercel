import SampleBadge from "@/components/common/SampleBadge";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Calendar, ExternalLink, Lock } from "lucide-react";
import {
  DEFAULT_TIMEZONE,
  ScrollableSchedule,
  buildTrackColorMap,
} from "@/components/events/ComplexEventSchedule";
import TrainingAgendaSchedule from "@/components/events/TrainingAgendaSchedule";

function SingleEventAgenda({ agenda }) {
  const speakerMap = useMemo(() => {
    const map = {};
    for (const s of agenda.speakers || []) {
      map[s.id] = s;
    }
    return map;
  }, [agenda.speakers]);

  const eventUrl = agenda.eventType === "complex"
    ? `/ComplexEventDetail?id=${agenda.eventId}`
    : `/EventDetails?id=${agenda.eventId}`;

  const eventMeta = agenda.event || {};
  const tz = eventMeta.timezone || DEFAULT_TIMEZONE;
  const isComplex = agenda.eventType === "complex";
  const sessions = isComplex ? (agenda.sessions || []) : [];
  const eventTracks = isComplex ? (agenda.tracks || []) : [];
  const trackColorMap = useMemo(
    () => (isComplex ? buildTrackColorMap(sessions, eventTracks) : {}),
    [isComplex, sessions, eventTracks],
  );

  if (isComplex) {
    const trackNames = Object.keys(trackColorMap);

    return (
      <div className="space-y-4" data-testid={`linked-agenda-complex-${agenda.eventId}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900">{eventMeta.title}<SampleBadge record={eventMeta} /></h3>
            {eventMeta.location && (
              <p className="text-xs text-slate-500">{eventMeta.location}</p>
            )}
          </div>
          <Link
            to={eventUrl}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 hover:underline"
          >
            View event details
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        </div>

        {trackNames.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {trackNames.map((track) => {
              const colors = trackColorMap[track];
              return (
                <Badge
                  key={track}
                  variant="outline"
                  className="text-xs border-0"
                  style={{ ...(colors.bgStyle || {}), ...(colors.textStyle || {}) }}
                >
                  {track}
                </Badge>
              );
            })}
          </div>
        )}

        {sessions.length === 0 ? (
          <div className="text-center py-6 text-sm text-slate-500">
            No sessions have been published for this event yet.
          </div>
        ) : (
          <ScrollableSchedule
            event={{
              id: eventMeta.id,
              title: eventMeta.title,
              timezone: tz,
              image_url: eventMeta.imageUrl,
              image_focal_point: eventMeta.imageFocalPoint,
            }}
            sessions={sessions}
            timezone={tz}
            trackColorMap={trackColorMap}
            eventTracks={eventTracks}
            speakerMap={speakerMap}
            eventImageUrl={eventMeta.imageUrl}
            eventImageFocalPoint={eventMeta.imageFocalPoint}
            isAdmin={false}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid={`linked-agenda-standard-${agenda.eventId}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900">{eventMeta.title}<SampleBadge record={eventMeta} /></h3>
          {eventMeta.location && (
            <p className="text-xs text-slate-500">{eventMeta.location}</p>
          )}
        </div>
        <Link
          to={eventUrl}
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 hover:underline"
        >
          View event details
          <ExternalLink className="w-3.5 h-3.5" />
        </Link>
      </div>
      <TrainingAgendaSchedule
        agendaLines={agenda.agendaLines || []}
        eventSpeakers={agenda.speakers || []}
      />
    </div>
  );
}

export default function MemberGroupLinkedAgendasCard({
  agendas = [],
  locked = false,
  className = "",
}) {
  const [activeKey, setActiveKey] = useState(null);

  if (locked) {
    return (
      <Card className={`border-slate-200 ${className}`.trim()} data-testid="card-member-group-linked-agendas-locked">
        <CardContent className="p-6">
          <div className="flex items-center gap-2 mb-3">
            <Calendar className="w-5 h-5 text-blue-600" aria-hidden="true" />
            <h2 className="text-lg font-semibold text-slate-900">Event Agenda</h2>
          </div>
          <div className="flex items-center gap-2 text-sm text-slate-500 py-4">
            <Lock className="w-4 h-4 text-slate-400" aria-hidden="true" />
            Join this group to view the linked event agenda.
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!Array.isArray(agendas) || agendas.length === 0) return null;

  const firstKey = `${agendas[0].eventType}:${agendas[0].eventId}`;
  const selectedKey = activeKey && agendas.some((a) => `${a.eventType}:${a.eventId}` === activeKey)
    ? activeKey
    : firstKey;

  return (
    <Card className={`border-slate-200 ${className}`.trim()} data-testid="card-member-group-linked-agendas">
      <CardContent className="p-6">
        <div className="flex items-center gap-2 mb-4">
          <Calendar className="w-5 h-5 text-blue-600" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-slate-900" data-testid="text-group-agenda-heading">
            Event Agenda
          </h2>
        </div>

        {agendas.length === 1 ? (
          <SingleEventAgenda agenda={agendas[0]} />
        ) : (
          <Tabs value={selectedKey} onValueChange={setActiveKey}>
            <TabsList className="mb-4 flex-wrap h-auto">
              {agendas.map((agenda) => {
                const key = `${agenda.eventType}:${agenda.eventId}`;
                return (
                  <TabsTrigger key={key} value={key} data-testid={`tab-linked-agenda-${agenda.eventId}`}>
                    {agenda.event?.title || "Event"}<SampleBadge record={agenda.event} />
                  </TabsTrigger>
                );
              })}
            </TabsList>
            {agendas.map((agenda) => {
              const key = `${agenda.eventType}:${agenda.eventId}`;
              return (
                <TabsContent key={key} value={key}>
                  <SingleEventAgenda agenda={agenda} />
                </TabsContent>
              );
            })}
          </Tabs>
        )}
      </CardContent>
    </Card>
  );
}
