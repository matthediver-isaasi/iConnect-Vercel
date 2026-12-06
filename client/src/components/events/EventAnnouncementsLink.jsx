import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "@/lib/queryClient";

export default function EventAnnouncementsLink({ eventType, eventId }) {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let current = true;
    setAllowed(false);
    apiRequest("GET", "/api/event-announcements?action=capabilities")
      .then(result => {
        if (current) setAllowed(result?.data?.eventAnnouncementsV1 === true && result.data.canSend === true);
      }).catch(() => { if (current) setAllowed(false); });
    return () => { current = false; };
  }, [eventType, eventId]);
  if (!eventId || !allowed) return null;
  return (
    <Link
      to={`/EventAnnouncements?eventType=${encodeURIComponent(eventType)}&eventId=${encodeURIComponent(eventId)}`}
      className="inline-flex h-10 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
      data-testid="link-event-announcements"
    >
      Announcements
    </Link>
  );
}
