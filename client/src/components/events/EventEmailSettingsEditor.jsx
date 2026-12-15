import { useState, useRef, useEffect } from "react";
import { normalizeEventEmailAudience, eventEmailAudienceError, emailAudienceTicketId } from "../../../../shared/eventEmailAudience.js";
import EmailPreviewAttendees from "./EmailPreviewAttendees";
import EventEmailTemplatePicker from "./EventEmailTemplatePicker";
import { useEventEmailDeliveryStats, EventEmailDeliveryStatsRow, EventEmailQueueStatusBadge, EventEmailRecipientsDialog } from "./EventEmailDeliveryStats";
import { readEventEmailSaveResponse } from "./eventEmailSaveResponse.js";
import { base44 } from "@/api/base44Client";
import { findFormLinksMissingBookingId } from "../../lib/eventEmailFormLinkWarnings.js";
import CampaignEventSurveySettings from '@/components/CampaignEventSurveySettings';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Check, Bell, Clock, Download, Trash2, Loader2, Mail, Code, FileText, AlertCircle, Eye } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { TimezoneAwareDateTimeInput } from "@/components/events/TimezoneAwareDateTimeInput";
import ReactQuill from "react-quill";
import "react-quill/dist/quill.snow.css";

// Shared confirmation/reminder/follow-up email settings editor for events.
// Extracted from EditEvent.jsx / CreateComplexEvent.jsx (Task #3263) so the
// same UI can run against pure local state during event creation (no event ID
// required) as well as in edit mode.
//
// `mode` controls timing wording: 'event' (single events) or 'session'
// (complex events, where reminders are relative to each session start).

export const getTimingOptions = (mode = "event") => {
  const suffix = mode === "session" ? "session" : "";
  const lbl = (s) => (suffix ? `${s} ${suffix}` : s);
  return [
    { value: "7_days_before", label: lbl("7 days before") },
    { value: "3_days_before", label: lbl("3 days before") },
    { value: "1_day_before", label: lbl("1 day before") },
    { value: "12_hours_before", label: lbl("12 hours before") },
    { value: "6_hours_before", label: lbl("6 hours before") },
    { value: "1_hour_before", label: lbl("1 hour before") },
    { value: "30_minutes_before", label: lbl("30 minutes before") },
    { value: "custom", label: "Custom timing" },
  ];
};

// `mode`: 'event' (simple events) or 'session' (complex events). Complex-event
// confirmations default to the {{session_schedule}} placeholder, which renders
// the attendee's accessible sessions grouped by day (with times, locations,
// tracks and per-session join links) instead of a single flat date/location.
export const createEmptyEmail = (emailType = "reminder", mode = "event") => ({
  id: `email-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
  email_type: emailType,
  ticket_audience: { mode: "all", ticket_ids: [] },
  timing_type: emailType === "reminder" ? "1_day_before" : null,
  ...(emailType === "follow_up" ? {
    follow_up_scope: "event",
    follow_up_delay: 0,
    follow_up_unit: "hours",
    follow_up_attendees_only: false,
  } : {}),
  custom_hours_before: null,
  custom_unit: "hours",
  custom_send_at: null,
  subject: emailType === "booking_confirmation"
    ? "Your booking confirmation for {{event_name}}"
    : emailType === "follow_up" ? "Thank you for attending {{event_name}}" : "Reminder: {{event_name}} is coming up!",
  body: emailType === "booking_confirmation"
    ? (mode === "session"
        ? "Dear {{attendee_first_name}},\n\nThank you for booking {{event_name}}.\n\nHere is your personal schedule:\n\n{{session_schedule}}\n\nA calendar file with all your sessions is attached so you can add the full programme to your calendar.\n\nWe look forward to seeing you!"
        : "Dear {{attendee_first_name}},\n\nThank you for booking {{event_name}}.\n\nEvent Date: {{event_date}}\nLocation: {{event_location}}\n{{#zoom_link}}Join Link: {{zoom_link}}{{/zoom_link}}\n\nWe look forward to seeing you!")
    : emailType === "follow_up"
      ? "Dear {{attendee_first_name}},\n\nThank you for joining us for {{follow_up_target}}.\n\nWe hope to see you again soon."
      : "Dear {{attendee_first_name}},\n\nThis is a reminder that {{event_name}} is coming up soon.\n\nEvent Date: {{event_date}}\nLocation: {{event_location}}\n{{#zoom_link}}Join Link: {{zoom_link}}{{/zoom_link}}\n\nSee you there!",
  cc: "",
  is_enabled: true,
  isNew: true,
});

// Build a human-friendly label for an email row, used in error messaging.
export const getEmailRowLabel = (email, mode = "event") => {
  const before = mode === "session" ? "before session" : "before event";
  if (email.email_type === "booking_confirmation") return "Booking confirmation email";
  if (email.email_type === "follow_up") return `Follow-up — ${email.follow_up_delay ?? 0} ${email.follow_up_unit || "hours"} after ${email.follow_up_scope || "event"}`;
  if (email.email_type === "reminder") {
    if (email.timing_type === "custom") {
      const unit = email.custom_unit || "hours";
      if (unit === "specific_datetime") return "Reminder — Absolute date/time";
      const n = email.custom_hours_before;
      return `Reminder — Custom (${n ? `${n} ${unit}` : unit} ${before})`;
    }
    const opt = getTimingOptions(mode).find((o) => o.value === email.timing_type);
    return `Reminder — ${opt ? opt.label : (email.timing_type || "unscheduled")}`;
  }
  return email.email_type || "Email";
};

// Validate the comma-separated CC fields; returns a list of invalid addresses.
export const findInvalidCcAddresses = (emails) => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const invalid = [];
  for (const e of emails) {
    if (!e.cc) continue;
    const parts = String(e.cc).split(",").map((s) => s.trim()).filter(Boolean);
    invalid.push(...parts.filter((p) => !emailRegex.test(p)));
  }
  return invalid;
};

export const formatSchedulingFailures = (scheduling) => {
  const parts = [];
  const failures = scheduling.schedulingFailures || [];
  if (failures.length > 0) {
    const totalBookings = failures.reduce((s, f) => s + (f.failed_booking_count || 0), 0);
    const reasons = Array.from(new Set(failures.map((f) => f.reason).filter(Boolean))).slice(0, 2).join("; ");
    parts.push(`${failures.length} reminder/follow-up configuration(s) could not be queued for ${totalBookings} booking(s)${reasons ? ` — ${reasons}` : ""}`);
  }
  if (scheduling.error) parts.push(`scheduler error: ${scheduling.error}`);
  return parts.join(" · ") || "reminders and follow-ups could not be queued";
};

export const formatSkippedSummary = (skipped) => {
  const counts = {};
  for (const s of skipped) {
    counts[s.reason] = (counts[s.reason] || 0) + 1;
  }
  return Object.entries(counts).map(([r, n]) => `${n} skipped: ${r}`).join(", ");
};

// PUT the email configuration for an event. Returns { response, result }.
// Throws on network/unreadable responses; callers inspect response.ok for API errors.
export const putEventEmails = async (eventId, emails, isComplexEvent = false) => {
  const normalizedEmails = emails.map(email => {
    const audience = normalizeEventEmailAudience(email.ticket_audience);
    if (audience.mode === "invalid" || (audience.mode === "selected" && !audience.ticket_ids.length)) {
      throw new Error(`${getEmailRowLabel(email)}: select at least one valid ticket`);
    }
    if (email.email_type !== "follow_up") return email;
    const delay = Number(email.follow_up_delay ?? 0);
    if (!Number.isFinite(delay) || delay < 0) throw new Error(`${getEmailRowLabel(email)}: delay must be a nonnegative number`);
    const scope = email.follow_up_scope || "event";
    const unit = email.follow_up_unit || "hours";
    if (!["event", "day", "session"].includes(scope) || !["minutes", "hours", "days"].includes(unit)) {
      throw new Error(`${getEmailRowLabel(email)}: invalid follow-up scope or unit`);
    }
    return {
      ...email,
      follow_up_scope: scope,
      follow_up_delay: delay,
      follow_up_unit: unit,
      follow_up_attendees_only: Boolean(email.follow_up_attendees_only),
    };
  });
  const response = await fetch(`/api/event-emails/${eventId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(
      isComplexEvent ? { emails: normalizedEmails, is_complex_event: true } : { emails: normalizedEmails }
    ),
  });
  const result = await readEventEmailSaveResponse(response);
  if (response.ok && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("event-emails-updated", { detail: { eventId } }));
  }
  return { response, result };
};

// Map a failed-save response's `details` array back to email rows.
// Returns { errMap (email.id -> message), failedIndexes (Set of request idx) }.
export const mapEmailSaveFailureDetails = (details, requestEmails) => {
  const errMap = {};
  const failedIndexes = new Set();
  const unindexedDetails = [];
  for (const detail of details) {
    if (typeof detail.request_index === "number" && requestEmails[detail.request_index]) {
      failedIndexes.add(detail.request_index);
      errMap[requestEmails[detail.request_index].id] = detail.error || "Unknown error";
    } else {
      unindexedDetails.push(detail);
    }
  }
  // Fallback for older API responses without request_index — match by
  // email_type in request order.
  if (unindexedDetails.length > 0) {
    const typeErrCursor = {};
    for (const detail of unindexedDetails) {
      const seen = typeErrCursor[detail.email_type] || 0;
      let count = 0;
      let foundIdx = -1;
      for (let i = 0; i < requestEmails.length; i++) {
        if (failedIndexes.has(i)) continue;
        if (requestEmails[i].email_type === detail.email_type) {
          if (count === seen) { foundIdx = i; break; }
          count++;
        }
      }
      typeErrCursor[detail.email_type] = seen + 1;
      if (foundIdx >= 0) {
        failedIndexes.add(foundIdx);
        errMap[requestEmails[foundIdx].id] = detail.error || "Unknown error";
      }
    }
  }
  return { errMap, failedIndexes };
};

const EMAIL_QUILL_MODULES = {
  toolbar: [
    [{ header: [1, 2, 3, false] }],
    ["bold", "italic", "underline", "strike"],
    [{ color: [] }, { background: [] }],
    [{ list: "ordered" }, { list: "bullet" }],
    [{ align: [] }],
    ["link"],
    ["clean"],
  ],
};

export default function EventEmailSettingsEditor({
  emails,
  setEmails,
  emailTemplates = [],
  saveErrors = {},
  onRowEdited,
  eventTimezone = "Europe/London",
  isTimezoneLoading = false,
  loading = false,
  mode = "event",
  hasProgramme = mode === "session",
  eventId = null,
  tickets = [],
  ticketsLoading = false,
  statsRefreshKey = 0,
}) {
  const [codeViewMode, setCodeViewMode] = useState({});
  // Preview modal state: null | { emailId, loading, error, subject, html }
  const [preview, setPreview] = useState(null);
  const previewRequest = useRef(0);
  const deliveryStats = useEventEmailDeliveryStats(eventId, statsRefreshKey);
  const [recipientsEmail, setRecipientsEmail] = useState(null);
  const [recipientsFilter, setRecipientsFilter] = useState("all");
  const currentEventId = useRef(eventId);
  currentEventId.current = eventId;

  useEffect(() => {
    previewRequest.current++;
    setPreview(null);
    setRecipientsEmail(null);
    return () => { previewRequest.current++; };
  }, [eventId]);

  // Booking-prefill forms linked to this event, for the missing booking ID
  // warning. A failed lookup only hides the (non-blocking) warning.
  const [bookingForms, setBookingForms] = useState([]);
  useEffect(() => {
    let cancelled = false;
    setBookingForms([]);
    if (!eventId) return undefined;
    base44.entities.Form.filter({ related_event_id: eventId, prefill_source: "booking", is_event_related: true, is_active: true })
      .then((forms) => { if (!cancelled) setBookingForms(Array.isArray(forms) ? forms : []); })
      .catch((err) => { console.warn("[EventEmailSettingsEditor] Booking form lookup failed:", err?.message || err); });
    return () => { cancelled = true; };
  }, [eventId]);

  const openPreview = async (email, sessionId = null, ticketClassId = null, selectedAttendee = null) => {
    const requestId = ++previewRequest.current;
    const bookingId = email.email_type === "follow_up" ? null : selectedAttendee?.id ?? null;
    const draft = { eventId, emailId: email.id, email, sessionId, ticketClassId, bookingId, selectedAttendee };
    setPreview({ ...draft, loading: true, error: null, subject: "", html: "" });
    try {
      const response = await fetch(`/api/event-emails/${eventId}/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ subject: email.subject || "", body: email.body || "", event_survey_assignment_id: email.event_survey_assignment_id || null, reminder: email, sessionId, ticketClassId, ...(bookingId != null ? { bookingId } : {}) }),
      });
      const result = await response.json().catch(() => ({}));
      if (requestId !== previewRequest.current || eventId !== currentEventId.current) return;
      if (!response.ok) {
        setPreview({ ...draft, loading: false, error: result.error || `Preview failed (${response.status})`, subject: "", html: "" });
        return;
      }
      setPreview({ ...draft, attendee: result.attendee, previewNotice: result.previewNotice, ticketClassId: result.reminderContext?.ticketClassId ?? result.reminderContext?.selectedTicketClassId ?? result.ticketClassId ?? ticketClassId, ticketClasses: result.ticketClasses ?? result.reminderContext?.ticketClasses ?? [], reminderContext: result.reminderContext, loading: false, error: null, subject: result.subject || "", html: result.html || "" });
    } catch (err) {
      if (requestId !== previewRequest.current || eventId !== currentEventId.current) return;
      setPreview({ ...draft, loading: false, error: err.message || "Network error", subject: "", html: "" });
    }
  };
  const timingOptions = getTimingOptions(mode);
  const unitSuffix = mode === "session" ? "session" : "event";

  const updateEmail = (emailId, field, value) => {
    setEmails((prev) => prev.map((e) => (e.id === emailId ? { ...e, [field]: value } : e)));
    onRowEdited?.(emailId);
  };

  const removeEmail = (emailId) => {
    setEmails((prev) => prev.filter((e) => e.id !== emailId));
  };

  const loadTemplateIntoEmail = (emailId, templateId) => {
    const template = emailTemplates.find((t) => t.id === templateId);
    if (!template) return;
    setEmails((prev) => prev.map((e) =>
      e.id === emailId
        ? {
            ...e,
            subject: template.subject || e.subject,
            body: template.body || e.body,
            loaded_template_id: templateId,
            loaded_template_name: template.name,
          }
        : e
    ));
    onRowEdited?.(emailId);
    toast.success(`Loaded template: ${template.name}`);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
        <span className="ml-2 text-slate-500">Loading email configurations...</span>
      </div>
    );
  }

  if (emails.length === 0) {
    return (
      <div className="text-center py-8 text-slate-500">
        <Mail className="h-12 w-12 mx-auto mb-3 text-slate-300" />
        <p>No email configurations yet</p>
        <p className="text-sm mt-1">Add a confirmation, reminder or follow-up email to get started</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {emails.map((email) => (
        <div
          key={email.id}
          className={`p-4 border rounded-lg ${email.email_type === "booking_confirmation" ? "border-green-200 bg-green-50" : email.email_type === "follow_up" ? "border-amber-200 bg-amber-50" : "border-blue-200 bg-blue-50"}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              {email.email_type === "booking_confirmation" ? (
                <Badge variant="outline" className="bg-green-100 text-green-700 border-green-300">
                  <Check className="h-3 w-3 mr-1" />
                  Confirmation
                </Badge>
              ) : email.email_type === "follow_up" ? (
                <Badge variant="outline" className="bg-amber-100 text-amber-800 border-amber-300">
                  <Mail className="h-3 w-3 mr-1" />
                  Follow-up
                </Badge>
              ) : (
                <Badge variant="outline" className="bg-blue-100 text-blue-700 border-blue-300">
                  <Bell className="h-3 w-3 mr-1" />
                  Reminder
                </Badge>
              )}
              <div className="flex items-center gap-2">
                <Switch
                  checked={email.is_enabled}
                  onCheckedChange={(checked) => updateEmail(email.id, "is_enabled", checked)}
                  data-testid={`switch-email-enabled-${email.id}`}
                />
                <span className="text-sm text-slate-600">
                  {email.is_enabled ? "Enabled" : "Disabled"}
                </span>
              </div>
              <EventEmailQueueStatusBadge email={email} eventId={eventId} statsState={deliveryStats} />
            </div>
            <div className="flex items-center gap-1">
              {eventId && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => openPreview(email)}
                  className="h-8 bg-white"
                  data-testid={`button-preview-email-${email.id}`}
                >
                  <Eye className="h-4 w-4 mr-1" />
                  Preview
                </Button>
              )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => removeEmail(email.id)}
              className="text-slate-400 hover:text-red-500"
              data-testid={`button-remove-email-${email.id}`}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
            </div>
          </div>

          <EventEmailDeliveryStatsRow
            email={email}
            eventId={eventId}
            statsState={deliveryStats}
            onShowRecipients={(targetEmail, initialFilter = "all") => {
              setRecipientsFilter(initialFilter);
              setRecipientsEmail(targetEmail);
            }}
          />
          <fieldset className="my-3 p-3 border rounded-md bg-white space-y-2">
            <legend className="text-sm font-medium px-1">Ticket audience</legend>
            {["all", "selected"].map(mode => (
              <label key={mode} className="flex items-center gap-2 text-sm">
                <input type="radio" name={`ticket-audience-${email.id}`} value={mode}
                  checked={normalizeEventEmailAudience(email.ticket_audience).mode === mode}
                  onChange={() => updateEmail(email.id, "ticket_audience", {
                    mode, ticket_ids: normalizeEventEmailAudience(email.ticket_audience).ticket_ids,
                  })} />
                {mode === "all" ? "Send to all tickets" : "Send to selected tickets"}
              </label>
            ))}
            <p className="text-xs text-slate-600">
              {normalizeEventEmailAudience(email.ticket_audience).mode === "all"
                ? "Includes tickets added later."
                : `${normalizeEventEmailAudience(email.ticket_audience).ticket_ids.length} ticket(s) selected. Only matching bookings receive this email.`}
            </p>
            {normalizeEventEmailAudience(email.ticket_audience).mode !== "all" && (
              <div className="space-y-2">
                {ticketsLoading ? <p role="status">Loading tickets…</p> : tickets.map(ticket => {
                  const id = emailAudienceTicketId(ticket);
                  const audience = normalizeEventEmailAudience(email.ticket_audience);
                  return <label key={id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={audience.ticket_ids.includes(id)}
                      onChange={e => updateEmail(email.id, "ticket_audience", { mode: "selected",
                        ticket_ids: e.target.checked ? [...audience.ticket_ids, id] : audience.ticket_ids.filter(v => v !== id) })} />
                    {ticket.name || "Unnamed ticket"}
                  </label>;
                })}
                {!ticketsLoading && eventEmailAudienceError(email.ticket_audience, tickets) &&
                  <p role="alert" className="text-sm text-red-700">{eventEmailAudienceError(email.ticket_audience, tickets)} Nothing will be sent to unmatched bookings.</p>}
                {!ticketsLoading && normalizeEventEmailAudience(email.ticket_audience).ticket_ids
                  .filter(id => !tickets.some(t => emailAudienceTicketId(t) === id)).map(id =>
                    <label key={id} className="flex gap-2 text-sm text-red-700">
                      <input type="checkbox" checked onChange={() => updateEmail(email.id, "ticket_audience", {
                        mode: "selected", ticket_ids: normalizeEventEmailAudience(email.ticket_audience).ticket_ids.filter(v => v !== id),
                      })} /> Missing ticket ({id}) — uncheck to remove
                    </label>)}
              </div>
            )}
          </fieldset>

          {saveErrors[email.id] && (
            <div
              className="mb-3 flex items-start gap-2 p-3 rounded-md border border-red-200 bg-red-50 text-red-800 text-sm"
              data-testid={`email-save-error-${email.id}`}
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-medium">
                  Failed to save: {getEmailRowLabel(email, mode)}
                </div>
                <div className="text-xs mt-0.5 break-words">
                  {saveErrors[email.id]}
                </div>
              </div>
            </div>
          )}

          {email.email_type === "follow_up" && (
            <div className="mb-4 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-[2fr_1fr_1fr] gap-3">
                <div>
                  <Label htmlFor={`follow-up-scope-${email.id}`}>Send after</Label>
                  <Select value={email.follow_up_scope || "event"} onValueChange={value => updateEmail(email.id, "follow_up_scope", value)}>
                    <SelectTrigger id={`follow-up-scope-${email.id}`} className="bg-white mt-1" data-testid={`select-follow-up-scope-${email.id}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="event">After event</SelectItem>
                      {hasProgramme && <SelectItem value="day">After each programme day</SelectItem>}
                      {hasProgramme && <SelectItem value="session">After each session</SelectItem>}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor={`follow-up-delay-${email.id}`}>Delay</Label>
                  <Input id={`follow-up-delay-${email.id}`} type="number" min="0" step="any"
                    value={email.follow_up_delay ?? 0}
                    onChange={e => updateEmail(email.id, "follow_up_delay", e.target.value === "" ? "" : Number(e.target.value))}
                    className="bg-white mt-1" data-testid={`input-follow-up-delay-${email.id}`} />
                </div>
                <div>
                  <Label htmlFor={`follow-up-unit-${email.id}`}>Unit</Label>
                  <Select value={email.follow_up_unit || "hours"} onValueChange={value => updateEmail(email.id, "follow_up_unit", value)}>
                    <SelectTrigger id={`follow-up-unit-${email.id}`} className="bg-white mt-1" data-testid={`select-follow-up-unit-${email.id}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="minutes">Minutes</SelectItem>
                      <SelectItem value="hours">Hours</SelectItem>
                      <SelectItem value="days">Days</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {Number(email.follow_up_delay) < 0 && <p role="alert" className="text-sm text-red-700">Delay must be a nonnegative number.</p>}
              <div className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-white/80 p-3">
                <Switch
                  id={`follow-up-attendees-only-${email.id}`}
                  checked={Boolean(email.follow_up_attendees_only)}
                  onCheckedChange={checked => updateEmail(email.id, "follow_up_attendees_only", Boolean(checked))}
                  data-testid={`switch-follow-up-attendees-only-${email.id}`}
                />
                <div className="space-y-0.5">
                  <Label htmlFor={`follow-up-attendees-only-${email.id}`} className="text-sm font-medium text-slate-900 cursor-pointer">
                    Only send to known attendees
                  </Label>
                  <p className="text-xs text-slate-600">
                    Checked at send time using QR check-ins and finalised online attendance (e.g. Zoom). For Zoom webinars, allow enough delay after the event ends for attendance to sync.
                  </p>
                </div>
              </div>
              <div className="text-xs text-amber-900 space-y-1">
                <p>Send {email.follow_up_delay || 0} {email.follow_up_unit || "hours"} after the {email.follow_up_scope === "day" ? "programme day" : email.follow_up_scope === "session" ? "session" : "event"} ends. Each follow-up has its own template, timing and enable switch.</p>
                {hasProgramme && <>
                  <p>After-day timing is anchored to the end of the final programme session for that start day, regardless of the attendee's ticket entitlement. Overnight sessions belong to their start day in the event timezone, even if they end the next day.</p>
                  <p>A continuous date range is not split into daily targets. For after-day emails, add separately timed daily programme entries.</p>
                </>}
                <p>Saving automatically queues future targets for existing confirmed bookings without resetting already-sent emails. Use Re-queue reminders and follow-ups if event dates change or bookings are imported later.</p>
              </div>
            </div>
          )}

          {/* Timing Selection for Reminders */}
          {email.email_type === "reminder" && (
            <div className="mb-3">
              <Label className="text-sm font-medium flex items-center gap-1 mb-2">
                <Clock className="h-4 w-4" />
                Send Timing
              </Label>
              <Select
                value={email.timing_type || "1_day_before"}
                onValueChange={(value) => updateEmail(email.id, "timing_type", value)}
              >
                <SelectTrigger className="w-full bg-white" data-testid={`select-timing-${email.id}`}>
                  <SelectValue placeholder="Select when to send" />
                </SelectTrigger>
                <SelectContent>
                  {timingOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {email.timing_type === "custom" && (
                <div className="mt-2 space-y-2">
                  <Select
                    value={email.custom_unit || "hours"}
                    onValueChange={(value) => updateEmail(email.id, "custom_unit", value)}
                  >
                    <SelectTrigger className="w-full bg-white" data-testid={`select-custom-unit-${email.id}`}>
                      <SelectValue placeholder="Select unit" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="days">Days before {unitSuffix}</SelectItem>
                      <SelectItem value="hours">Hours before {unitSuffix}</SelectItem>
                      <SelectItem value="minutes">Minutes before {unitSuffix}</SelectItem>
                      <SelectItem value="specific_datetime">Specific date & time</SelectItem>
                    </SelectContent>
                  </Select>

                  {(email.custom_unit || "hours") !== "specific_datetime" ? (
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        min="1"
                        value={email.custom_hours_before || ""}
                        onChange={(e) => updateEmail(email.id, "custom_hours_before", parseInt(e.target.value) || null)}
                        placeholder={
                          (email.custom_unit || "hours") === "days" ? "Days" :
                          (email.custom_unit || "hours") === "minutes" ? "Minutes" : "Hours"
                        }
                        className="w-24 bg-white"
                        data-testid={`input-custom-value-${email.id}`}
                      />
                      <span className="text-sm text-slate-600">
                        {(email.custom_unit || "hours") === "days" ? `days before ${unitSuffix}` :
                         (email.custom_unit || "hours") === "minutes" ? `minutes before ${unitSuffix}` : `hours before ${unitSuffix}`}
                      </span>
                    </div>
                  ) : (
                    <div>
                      <TimezoneAwareDateTimeInput
                        tz={eventTimezone}
                        isReady={!isTimezoneLoading}
                        value={email.custom_send_at}
                        onChange={(iso) => updateEmail(email.id, "custom_send_at", iso || null)}
                        className="w-full bg-white"
                        data-testid={`input-custom-datetime-${email.id}`}
                      />
                      <p className="text-xs text-slate-500 mt-1">
                        Choose the exact date and time to send this reminder
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Load from Template */}
          {emailTemplates.length > 0 && (
            <div className="mb-3">
              <Label className="text-sm font-medium mb-2 block flex items-center gap-2">
                <Download className="h-4 w-4" />
                Load from Template
              </Label>
              <div className="flex gap-2">
                <EventEmailTemplatePicker
                  emailId={email.id}
                  templates={emailTemplates}
                  value={email.loaded_template_id}
                  onSelect={(templateId) => loadTemplateIntoEmail(email.id, templateId)}
                />
              </div>
              {email.loaded_template_name && (
                <p className="text-xs text-slate-500 mt-1">
                  Based on: {email.loaded_template_name} (edits won't affect the original template)
                </p>
              )}
            </div>
          )}

          {/* Subject Line */}
          {eventId && <CampaignEventSurveySettings
            fixedEvent
            value={{
              event_type: mode === 'session' ? 'complex_event' : 'event',
              event_id: eventId,
              assignment_id: email.event_survey_assignment_id || '',
            }}
            onChange={value => updateEmail(email.id, 'event_survey_assignment_id', value.assignment_id || null)}
          />}
          <div className="mb-3">
            <Label className="text-sm font-medium mb-2 block">Subject</Label>
            <Input
              value={email.subject}
              onChange={(e) => updateEmail(email.id, "subject", e.target.value)}
              placeholder="Email subject line"
              className="bg-white"
              data-testid={`input-email-subject-${email.id}`}
            />
          </div>

          {/* CC */}
          <div className="mb-3">
            <Label className="text-sm font-medium mb-2 block">CC (optional)</Label>
            <Input
              value={email.cc || ""}
              onChange={(e) => updateEmail(email.id, "cc", e.target.value)}
              placeholder="team@example.com, manager@example.com"
              className="bg-white"
              data-testid={`input-email-cc-${email.id}`}
            />
            <p className="text-xs text-slate-500 mt-1">
              Comma-separate multiple addresses to CC on every send.
            </p>
          </div>

          {/* Email Body with Plain Text / Rich Text Toggle */}
          <div className="mb-3">
            <div className="flex items-center justify-between mb-2">
              <Label className="text-sm font-medium">Body</Label>
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant={codeViewMode[email.id] === "richtext" ? "ghost" : "secondary"}
                  size="sm"
                  onClick={() => setCodeViewMode((prev) => ({ ...prev, [email.id]: undefined }))}
                  className="h-7 px-2"
                  data-testid={`button-plain-text-${email.id}`}
                >
                  <Code className="h-3 w-3 mr-1" />
                  Plain Text
                </Button>
                <Button
                  type="button"
                  variant={codeViewMode[email.id] === "richtext" ? "secondary" : "ghost"}
                  size="sm"
                  onClick={() => setCodeViewMode((prev) => ({ ...prev, [email.id]: "richtext" }))}
                  className="h-7 px-2"
                  data-testid={`button-rich-text-${email.id}`}
                >
                  <FileText className="h-3 w-3 mr-1" />
                  Rich Text
                </Button>
              </div>
            </div>

            {codeViewMode[email.id] === "richtext" ? (
              <div className="bg-white border rounded-md overflow-hidden">
                <ReactQuill
                  theme="snow"
                  value={email.body || ""}
                  onChange={(value) => updateEmail(email.id, "body", value)}
                  modules={EMAIL_QUILL_MODULES}
                  placeholder="Email body content"
                  className="[&_.ql-editor]:min-h-[150px]"
                  data-testid={`quill-email-body-${email.id}`}
                />
              </div>
            ) : (
              <Textarea
                value={email.body}
                onChange={(e) => updateEmail(email.id, "body", e.target.value)}
                placeholder="Email body content"
                className="bg-white min-h-[200px]"
                data-testid={`textarea-email-body-${email.id}`}
              />
            )}
            <p className="text-xs text-slate-500 mt-1">
              Available placeholders: {'{{event_name}}'}, {'{{event_date}}'}, {'{{event_location}}'}, {'{{attendee_first_name}}'}, {'{{zoom_link}}'}, {'{{event_sponsors}}'} (or [[event.sponsors]], standalone body paragraph only){mode === "session" ? <>, {'{{session_schedule}}'}</> : <>, {'{{agenda_schedule}}'}</>}, {'{{booking_id}}'} — the attendee's booking ID, e.g. in a form link: …?slug=your-form&amp;booking_id={'{{booking_id}}'}
            </p>
            {findFormLinksMissingBookingId(email.body, bookingForms).map((form) => (
              <p key={form.slug} className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-2 flex items-start gap-1" data-testid={`warning-form-link-booking-${email.id}-${form.slug}`}>
                <AlertCircle className="h-3 w-3 mt-0.5 shrink-0" />
                <span>
                  The link to “{form.title}” has no booking ID. It is added automatically for links on your own site, but adding booking_id={'{{booking_id}}'} to the link makes sure the form opens with the attendee's booking.
                </span>
              </p>
            ))}
            {email.email_type === "follow_up" && <p className="text-xs text-amber-900 mt-2">
              Follow-up placeholders: {'{{follow_up_target}}'} — target name; {'{{follow_up_end}}'} — target end in the event timezone; {'{{follow_up_scope}}'} — event, day or session. Preview a target to see sample values.
            </p>}
          </div>
        </div>
      ))}

      <EventEmailRecipientsDialog
        eventId={eventId}
        email={recipientsEmail}
        initialStatusFilter={recipientsFilter}
        onClose={() => setRecipientsEmail(null)}
        onResent={deliveryStats.reload}
      />
      <Dialog open={!!preview && preview.eventId === eventId} onOpenChange={(open) => { if (!open) { previewRequest.current++; setPreview(null); } }}>
        <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Email preview</DialogTitle>
            <DialogDescription>
              Unsaved draft with sample or selected attendee details. Preview never sends or queues an email.
            </DialogDescription>
          </DialogHeader>
          {preview && preview.email.email_type !== "follow_up" && (
            <EmailPreviewAttendees key={`${eventId}:${preview.emailId}`} eventId={eventId}
              selected={preview.selectedAttendee}
              onSelect={attendee => openPreview(preview.email, preview.sessionId, preview.ticketClassId, attendee)} />
          )}
          {preview && preview.email.email_type !== "follow_up" && !preview.bookingId && (
            <p className="text-sm rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900" role="status">
              Sample preview: live Zoom join links are omitted. Select a confirmed attendee to preview their available personal links.
            </p>
          )}
          {preview?.previewNotice && <p role="status" className="text-sm text-slate-600" data-testid="email-preview-notice">{preview.previewNotice}</p>}
          {preview?.attendee && <p className="text-sm break-words" data-testid="email-preview-attendee">Rendered for: {preview.attendee.name} — {preview.attendee.email}</p>}
          {preview?.loading ? (
            <div className="flex items-center justify-center py-12" data-testid="email-preview-loading">
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
              <span className="ml-2 text-slate-500">Rendering preview...</span>
            </div>
          ) : preview?.error ? (
            <div
              className="flex items-start gap-2 p-3 rounded-md border border-red-200 bg-red-50 text-red-800 text-sm"
              data-testid="email-preview-error"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div><p className="break-words">{preview.error}</p>
                <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => openPreview(preview.email, preview.sessionId, preview.ticketClassId, preview.selectedAttendee)}>Retry preview</Button>
              </div>
            </div>
          ) : preview ? (
            <div className="flex flex-col min-h-0 flex-1 space-y-3">
              {!preview.bookingId && preview.ticketClasses?.length > 0 && (
                <div className="text-sm space-y-1">
                  <Label htmlFor="email-preview-ticket">Sample ticket entitlement</Label>
                  <select id="email-preview-ticket" className="block w-full border rounded p-2"
                    value={preview.ticketClassId || ""}
                    onChange={e => openPreview(preview.email, null, e.target.value || null)}>
                    <option value="">Server-selected sample ticket</option>
                    {preview.ticketClasses.map(ticket => <option key={ticket.id} value={ticket.id}>{ticket.name}</option>)}
                  </select>
                  <p className="text-xs text-slate-500">Eligible sample ticket choices supplied by the server. No booking data is used.</p>
                </div>
              )}
              {preview.reminderContext && (
                <div className="rounded border p-3 text-sm space-y-2" data-testid="training-reminder-context">
                  {preview.reminderContext.isFollowUp && <p className="font-medium">Follow-up preview — after {preview.reminderContext.scope}</p>}
                  <p>Timezone: {preview.reminderContext.timezone}</p>
                  {preview.reminderContext.emptyReason ? <p role="status">{preview.reminderContext.emptyReason}</p> : <>
                    <label htmlFor="training-reminder-session">{preview.reminderContext.isFollowUp ? "Follow-up target" : mode === "session" ? "Session" : "Training agenda entry"}</label>
                    <select id="training-reminder-session" className="block w-full border rounded p-2"
                      value={preview.reminderContext.selectedId || ""}
                      onChange={e => openPreview(preview.email, e.target.value, preview.ticketClassId, preview.selectedAttendee)}>
                      {(preview.reminderContext.entries || []).map(entry => (
                        <option key={entry.sessionId ?? entry.id ?? "absolute"} value={entry.sessionId ?? entry.id ?? ""}>
                          {entry.sessionDate ? new Date(entry.sessionDate).toLocaleString("en-GB", { timeZone: preview.reminderContext.timezone }) : "Once per booking"} — {entry.description}{entry.legacyTime ? " (legacy date-only time)" : ""}
                        </option>
                      ))}
                    </select>
                    <p>Intended send time: {preview.reminderContext.sendAt ? new Date(preview.reminderContext.sendAt).toLocaleString("en-GB", { timeZone: preview.reminderContext.timezone }) : "Not scheduled for this target"}</p>
                  </>}
                  {!preview.reminderContext.isFollowUp && <>
                    <p>Each relative reminder applies once per dated agenda entry, including separate entries on the same day. A date range uses its start only. Day offsets are 24-hour periods. Elapsed send times are not caught up.</p>
                    <p>Legacy date-only entries use the event's start clock time on that entry's own date (09:00 if absent). The full agenda token always shows the full schedule.</p>
                  </>}
                  {preview.reminderContext.warnings?.map((w, index) => <p key={`${w.session_id || index}-${index}`} role="alert">{typeof w === "string" ? w : w.reason}</p>)}
                </div>
              )}
              <div>
                <Label className="text-xs uppercase tracking-wide text-slate-500">Subject</Label>
                <div className="mt-1 p-2 border rounded-md bg-slate-50 text-sm font-medium break-words" data-testid="email-preview-subject">
                  {preview.subject || <span className="text-slate-400">(empty subject)</span>}
                </div>
              </div>
              <div className="flex flex-col min-h-0 flex-1">
                <Label className="text-xs uppercase tracking-wide text-slate-500 mb-1">Body</Label>
                <iframe
                  title="Email preview"
                  sandbox=""
                  srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:16px;background:#ffffff;">${preview.html || ""}</body></html>`}
                  className="w-full flex-1 min-h-[400px] border rounded-md bg-white"
                  data-testid="email-preview-frame"
                />
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
