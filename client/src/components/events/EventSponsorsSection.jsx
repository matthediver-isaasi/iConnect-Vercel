// The collapsible event sponsors block shared by Create Event and Edit Event.
// Sponsor categories belong to a saved event; the selector says so itself when
// there is no eventId yet.
import { useState } from "react";
import { ChevronDown, ChevronUp, Handshake } from "lucide-react";
import EventPeopleDisplayModeField from "@/components/events/EventPeopleDisplayModeField";
import EventSponsorSelector from "@/components/events/EventSponsorSelector";

export default function EventSponsorsSection({
  eventId, displayMode, onDisplayModeChange,
  selectedSponsorIds, onSelectedSponsorIdsChange,
  sponsorDetails, onSponsorDetailsChange,
  sponsorCategories, onSponsorCategoryChange,
  assignmentsLoading = false, assignmentsError = false,
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="border border-slate-200 rounded-lg overflow-hidden">
      <button
        type="button"
        className="w-full flex items-center justify-between p-3 bg-slate-50 hover:bg-slate-100 transition-colors"
        onClick={() => setExpanded(prev => !prev)}
        data-testid="button-toggle-sponsors-section"
      >
        <span className="flex items-center gap-2 font-medium text-slate-700">
          <Handshake className="h-4 w-4 text-blue-600" />
          Sponsors
          {selectedSponsorIds.length > 0 && (
            <span className="text-xs text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full">{selectedSponsorIds.length}</span>
          )}
        </span>
        {expanded ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
      </button>
      <div className="p-4 border-t border-slate-200">
        <EventPeopleDisplayModeField
          field="sponsor"
          label="Sponsors"
          value={displayMode}
          onChange={(value) => onDisplayModeChange(value)}
        />
      </div>
      {expanded && (
        <div className="p-4 border-t border-slate-200">
          <EventSponsorSelector
            eventId={eventId}
            eventType="simple"
            selectedSponsorIds={selectedSponsorIds}
            onSelectedSponsorIdsChange={onSelectedSponsorIdsChange}
            sponsorDetails={sponsorDetails}
            sponsorCategories={sponsorCategories}
            onSponsorCategoryChange={onSponsorCategoryChange}
            assignmentsLoading={assignmentsLoading}
            assignmentsError={assignmentsError}
            onSponsorDetailsChange={onSponsorDetailsChange}
          />
        </div>
      )}
    </div>
  );
}
