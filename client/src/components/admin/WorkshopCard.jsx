import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { adminFetch } from "@/lib/adminFetch";
import { dateRange, longDateTime, STATUSES } from "@shared/launchWorkshop.js";
import { ENQUIRY_EMAIL } from "@shared/salesSite.js";

export function useWorkspaceWorkshop() {
  return useQuery({
    queryKey: ["admin-launch-workshop"],
    // Not refreshed in the background, so sending a request keeps its success screen.
    refetchOnWindowFocus: false,
    refetchOnMount: "always",
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const response = await adminFetch("/api/admin/launch-workshop", { credentials: "include" });
      if (!response.ok) throw new Error("Workshop could not be loaded");
      return response.json();
    },
  });
}

/** The workspace's free workshop: its booking, or the way to make one. */
export default function WorkshopCard() {
  const { data, isError } = useWorkspaceWorkshop();
  if (isError) return <p role="alert" className="text-sm text-destructive">Your workshop booking could not be loaded. Reload to try again.</p>;
  if (!data || (!data.booking && !data.eligible)) return null;
  const { booking } = data;
  return (
    <Card data-testid="card-workshop">
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Launch Discovery Workshop</CardTitle>
          <CardDescription>
            {booking ? `Your reference is ${booking.reference}.` : "A complimentary session with our team to plan your launch."}
          </CardDescription>
        </div>
        {booking && <Badge variant="secondary">{STATUSES[booking.status]}</Badge>}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {booking ? (
          <>
            <p data-testid="text-workshop-date">
              {booking.startsAt ? `Booked for ${longDateTime(booking.startsAt)} (UK time).`
                : booking.preferredDate ? `Preferred: ${dateRange(booking.preferredDate, booking.preferredEndDate)}. It is provisional until our team confirms it.`
                  : "No date yet. Our team will be in touch to arrange one."}
            </p>
            <p className="text-muted-foreground">To change or cancel, email <a className="underline" href={`mailto:${ENQUIRY_EMAIL}`}>{ENQUIRY_EMAIL}</a>.</p>
          </>
        ) : (
          <>
            <Button asChild><Link to="/admin/launch-workshop" data-testid="link-book-workshop">Book your free workshop</Link></Button>
            <p className="text-muted-foreground">
              Already asked for one with a different email address? Email <a className="underline" href={`mailto:${ENQUIRY_EMAIL}`}>{ENQUIRY_EMAIL}</a> and we’ll check.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
