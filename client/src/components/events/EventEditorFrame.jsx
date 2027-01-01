// The page frame shared by the simple Create Event and Edit Event editors:
// width, header, tab list, tab visibility rules and action bar. Change them
// here so the two pages cannot drift apart.
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Lock, Save, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

// `needsSavedEvent` tabs work against a stored event, so Create shows them with
// an "available after saving" note instead of their content.
export const EVENT_EDITOR_TABS = [
  { id: "details", label: "Details" },
  { id: "cpd", label: "CPD" },
  { id: "tickets", label: "Tickets" },
  { id: "donations", label: "Donations" },
  { id: "location", label: "Location & Media" },
  { id: "emails", label: "Emails" },
  { id: "surveys", label: "Surveys", needsSavedEvent: true },
  { id: "awards", label: "Awards", needsSavedEvent: true },
  { id: "budget", label: "Budget", needsSavedEvent: true },
  { id: "funnel", label: "Funnel", needsSavedEvent: true },
  { id: "sharing", label: "Sharing", needsSavedEvent: true },
];

export function visibleEventEditorTabs({
  isOneOffEvent,
  donationsEnabled,
  isGroupLimited,
  hasFunnels,
  hasTenantSlug,
}) {
  const hidden = {
    tickets: !isOneOffEvent,
    donations: !donationsEnabled,
    budget: isGroupLimited,
    funnel: isGroupLimited || !hasFunnels,
    sharing: !hasTenantSlug,
  };
  return EVENT_EDITOR_TABS.filter((tab) => !hidden[tab.id]);
}

// Falls back to Details when the selected tab is hidden (or not loaded yet).
export const resolveEventEditorTab = (tabs, activeTab) =>
  tabs.some((tab) => tab.id === activeTab) ? activeTab : "details";

// Tab panels are always mounted; inactive ones are hidden via CSS so that
// in-progress state (uploads, drafts, measurements) survives tab switches.
export const TAB_PANEL_CLASS = "mt-0 data-[state=inactive]:hidden";

export function useEventEditorTenant() {
  return useQuery({
    queryKey: ["current-tenant"],
    queryFn: async () => {
      const response = await fetch("/api/functions/get-current-tenant");
      const data = await response.json();
      return data.tenant;
    },
    staleTime: 60000,
  });
}

export function EventEditorFrame({ children }) {
  return <div className="max-w-6xl mx-auto">{children}</div>;
}

export function EventEditorHeader({ eyebrow, title, isOnline, onBack, children }) {
  return (
    <div className="flex flex-wrap sm:flex-nowrap items-start gap-4 mb-6">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="shrink-0"
        aria-label="Back to events"
        onClick={onBack}
        data-testid="button-back"
      >
        <ArrowLeft className="h-5 w-5" />
      </Button>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-slate-600 mb-1">{eyebrow}</p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 text-2xl font-bold text-slate-900 [overflow-wrap:anywhere]" data-testid="event-editor-title">
            {title?.trim() || "Untitled event"}
          </h1>
          {isOnline && (
            <Badge variant="secondary" className="bg-green-100 text-green-700 border-green-200">
              <Video className="w-3 h-3 mr-1" />
              Online Event
            </Badge>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

export function EventEditorTabList({ tabs, isSaved }) {
  return (
    <TabsList className="mb-6 h-auto flex-wrap justify-start">
      {tabs.map(({ id, label, needsSavedEvent }) => {
        const locked = needsSavedEvent && !isSaved;
        return (
          <TabsTrigger
            key={id}
            value={id}
            data-testid={`button-tab-${id}`}
            data-tour={id === "tickets" ? "event-tickets-tab" : id === "details" ? "event-details-tab" : undefined}
            title={locked ? "Available after saving" : undefined}
          >
            {label}
            {locked && (
              <>
                <Lock aria-hidden="true" className="ml-1.5 h-3 w-3 opacity-60" />
                <span className="sr-only"> (available after saving)</span>
              </>
            )}
          </TabsTrigger>
        );
      })}
    </TabsList>
  );
}

/** Short note shown where a control needs a saved event. */
export function AvailableAfterSaving({ children, testId }) {
  return (
    <div className="mb-6 flex items-start gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-600" data-testid={testId}>
      <Lock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
      <p>{children}</p>
    </div>
  );
}

/** Whole-tab placeholder for `needsSavedEvent` tabs on Create. */
export function SavedEventTabPlaceholder({ tab }) {
  return (
    <TabsContent value={tab.id} forceMount className={TAB_PANEL_CLASS}>
      <Card className="border-slate-200 shadow-sm mb-6">
        <CardContent className="flex flex-col items-center gap-2 p-10 text-center" data-testid={`after-saving-${tab.id}`}>
          <Lock aria-hidden="true" className="h-6 w-6 text-slate-400" />
          <h2 className="text-lg font-semibold text-slate-900">{tab.label}: available after saving</h2>
          <p className="text-sm text-slate-600">Save the event, then set this up here.</p>
        </CardContent>
      </Card>
    </TabsContent>
  );
}

export function EventEditorActionBar({ onCancel, isSaving, disabled, savingLabel, saveTestId, tourSave }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-4">
      <Button type="button" variant="outline" onClick={onCancel} disabled={isSaving} data-testid="button-cancel">
        Cancel
      </Button>
      {/* The first submit button is Save, so implicit Enter submission stays open. */}
      <Button
        type="submit"
        value="save"
        disabled={disabled}
        className="bg-blue-600 hover:bg-blue-700"
        data-testid={saveTestId}
        data-tour={tourSave ? "event-save" : undefined}
      >
        {isSaving ? (
          <>
            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            {savingLabel}
          </>
        ) : (
          <>
            <Save className="h-4 w-4 mr-2" />
            Save
          </>
        )}
      </Button>
      <Button type="submit" value="close" variant="outline" disabled={disabled} data-testid="button-save-close">Save &amp; Close</Button>
    </div>
  );
}
