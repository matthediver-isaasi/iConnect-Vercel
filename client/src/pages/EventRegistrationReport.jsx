import { useSampleRecords, SampleMark } from "@/components/common/useSampleRecords";
import AdminEventWaitingList from "@/components/events/AdminEventWaitingList";
import ZoomUnmatchedParticipantsPanel from "@/components/events/ZoomUnmatchedParticipantsPanel";
import "./EventRegistrationReport.css";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { Link } from "react-router-dom";
import GuestRegistrationMemberDialog from "@/components/events/GuestRegistrationMemberDialog";
import RegistrantSurveyEmailAction from "@/components/events/RegistrantSurveyEmailAction";
import RegistrationBulkActionDialog from "@/components/events/RegistrationBulkActionDialog";
import { useMemberTerminology } from "@/contexts/MemberTerminologyContext";
import { ContactRound, UserCheck, TriangleAlert } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { resolveEventPaymentPolicy } from "../../../shared/eventPaymentPolicy.js";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Form, FormSubmission } from "@/api/entities";
import { Search, Download, Calendar, Building2, CreditCard, Receipt, Ticket, Users, Banknote, ChevronLeft, ChevronRight, XCircle, ArrowLeftRight, Loader2, Filter, Hash, Layers, RefreshCw, Check, X, Clock, Star, Pencil, Flag, UserPlus, Tag, FileBadge } from "lucide-react";
import { format, parseISO } from "date-fns";
import { attendanceSyncMessage, responseErrors, responseHasPendingSync } from "@/lib/attendanceSyncSummary";
import { filterRegistrationAttendance } from "@/lib/eventRegistrationAttendance.mjs";
import { registrationOrganisationName, registrationOrganisationLabel } from "@/lib/eventRegistrationOrganisation.mjs";
import { registrationMemberHighlight } from "@/lib/eventRegistrationMemberHighlight.mjs";
import { createPageUrl } from "@/utils";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import TransferTicketDialog from "@/components/TransferTicketDialog";
import { getFlagColorClasses } from "@/lib/flagColors";
import {
  collectRelationshipRecordIdsFromSubmissions,
  formatRelationshipAnswerDisplayValue,
  getSubmissionFieldValue,
  isRelationshipDropdownField,
} from "@/lib/relationshipDisplayLabels";
import { toast } from "sonner";
import PublicInvoicePoRegistrations from "@/components/events/PublicInvoicePoRegistrations";
import ProposalReservationAttendeesDialog from "@/components/events/ProposalReservationAttendeesDialog";
import { PUBLIC_INVOICE_PO_BILLING_KEY } from "@/hooks/usePublicInvoicePoBilling";
import PublicInvoicePoFormAnswers from "@/components/events/PublicInvoicePoFormAnswers";
import EventInvoiceStatus from "@/components/booking/EventInvoiceStatus";
import ActivityInvoiceActions from "@/components/ActivityInvoiceActions";
import { eventInvoiceAwaited, eventInvoiceId, eventInvoiceNeedsAttention, eventInvoiceNumber, eventInvoiceRefetchInterval, eventInvoiceRetryAt } from "../../../shared/eventInvoiceRecoveryPresentation.mjs";
import AttendeeCpdCertificateDialog from "@/components/events/AttendeeCpdCertificateDialog";
import EventSessionIntentionsSection from "@/components/events/EventSessionIntentionsSection";
import EventSpeakersSection from "@/components/events/EventSpeakersSection";
import CpdPointsReplayDialog from "@/components/events/CpdPointsReplayDialog";
import { CPD_REPLAY_ENDPOINT, cpdEventChoices, cpdRegistrationIdentity, cpdRegistrationKey, readCpdReplayResponse } from "@/lib/cpdPointsReplay";
import { formatRegistrationPricePaid } from "@/lib/eventRegistrationPricePaid";
import { buildFinancialTotalsRow, financialAmount, financialCurrency, financialExport, paymentMethodLabel } from "@/lib/eventRegistrationFinancial";
import {
  isGrossSnapshotUnavailable, registrationTicketPricePresentation, registrationDiscountPresentation,
  registrationTicketPriceExport, registrationDiscountExport, registrationPricePaidPresentation,
  RECORDED_TICKET_EXPLANATION, RECORDED_DISCOUNT_EXPLANATION, PARTIAL_DISCOUNTS_EXPLANATION, UNPAID_EXPLANATION,
} from "@/lib/eventRegistrationRecordedFinancial";
import { summarizeRegistrationRevenue, registrationRevenueExclusionText } from "../../../shared/eventRegistrationRevenue.mjs";
import { registrationGroupMatches } from "../../../shared/eventRegistrationSearch.mjs";
import EventFunnelCancellationRecovery from "@/components/booking/EventFunnelCancellationRecovery";
import EventFunnelJourneyCheckouts from "@/components/booking/EventFunnelJourneyCheckouts";
import EventInvoiceRecoveryDialog from "@/components/events/EventInvoiceRecoveryDialog";
import EventFunnelInvoiceIssues from "@/components/events/EventFunnelInvoiceIssues";
import { funnelCheckoutPositionLabel } from "@/lib/eventFunnelJourneyCheckouts";
import {
  formatRegistrationCreditBreakdown,
  formatRegistrationCreditExplanation,
  formatRegistrationCredits,
  formatRegistrationCreditsExport,
  formatRegistrationCreditSummary,
  summarizeRegistrationCredits,
} from "@/lib/eventRegistrationCredits";

function formatDietarySelections(value) {
  if (!Array.isArray(value)) return '';
  return value.filter(Boolean).join(', ');
}

function ReportInvoice({ payment, groupRef, testId, onInspectInvoice }) {
  const shared=payment.sharedCheckout;
  return <div className="inline-flex flex-col gap-1">
    <ReportInvoiceContent payment={payment} groupRef={groupRef} testId={testId} onInspectInvoice={onInspectInvoice} />
    {shared && <span className="text-xs text-muted-foreground" title={`Checkout ${shared.orderId}`}>
      Shared checkout {shared.orderId} · {shared.invoiceMode === 'consolidated' ? 'Combined invoice' : 'Invoice per event'}
    </span>}
    {shared?.orderId && <EventFunnelJourneyCheckouts summary={shared} compact testId={`${testId || 'report'}-funnel-checkouts`} />}
    {shared?.orderId && <EventFunnelCancellationRecovery orderId={shared.orderId} />}
  </div>;
}

function ReportInvoiceContent({ payment, groupRef, testId, onInspectInvoice }) {
  const hasInvoice = Boolean(eventInvoiceId(payment) || eventInvoiceNumber(payment));
  const canInspect = Boolean(
    onInspectInvoice
    && !hasInvoice
    && (eventInvoiceNeedsAttention(payment) || payment.xeroInvoiceError || eventInvoiceAwaited(payment)),
  );
  if (hasInvoice || eventInvoiceAwaited(payment) || eventInvoiceNeedsAttention(payment)) {
    return <span className="inline-flex items-center gap-1 flex-wrap">
      <EventInvoiceStatus record={payment} admin showInvoice testId={testId} />
      {canInspect && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto p-0 text-xs underline"
          onClick={onInspectInvoice}
          data-testid={`button-investigate-invoice-${groupRef || testId}`}
        >
          {eventInvoiceNeedsAttention(payment) ? 'Investigate & fix' : 'Check status'}
        </Button>
      )}
      {payment.invoiceCustomer?.name && <span className="text-xs text-muted-foreground">Billed to {payment.invoiceCustomer.name}</span>}
      <ActivityInvoiceActions compact booking={{ ...payment, booking_group_reference: groupRef }} />
    </span>;
  }
  return payment.xeroInvoiceError
    ? <span className="inline-flex items-center gap-1.5">
        <span className="text-xs italic text-warning" title="Invoice creation needs an administrator's attention." data-testid={testId}>Needs attention</span>
        {canInspect && (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs underline"
            onClick={onInspectInvoice}
            data-testid={`button-investigate-invoice-${groupRef || testId}`}
          >
            Investigate &amp; fix
          </Button>
        )}
      </span>
    : '-';
}

function reportInvoiceExport(payment) {
  const invoice=reportInvoiceExportText(payment),shared=payment.sharedCheckout;
  if (!shared) return invoice;
  const position = funnelCheckoutPositionLabel(shared);
  return `${invoice ? `${invoice}; ` : ''}Checkout ${shared.orderId}; ${position ? `${position}; ` : ''}${shared.invoiceMode === 'consolidated' ? 'Combined invoice' : 'Invoice per event'}`;
}

function reportInvoiceExportText(payment) {
  const number = eventInvoiceNumber(payment);
  if (number || eventInvoiceId(payment)) {
    const label = number || 'Invoice available';
    if (eventInvoiceNeedsAttention(payment)) return `${label}; Needs attention`;
    const next = eventInvoiceRetryAt(payment);
    return next ? `${label}; next retry ${next.toISOString()}` : label;
  }
  if (eventInvoiceNeedsAttention(payment) || payment.xeroInvoiceError) return 'Needs attention';
  if (!eventInvoiceAwaited(payment)) return '';
  const next = eventInvoiceRetryAt(payment);
  return next ? `Invoice awaited; next retry ${next.toISOString()}` : 'Invoice awaited';
}

function formatAllergySelections(value) {
  if (!Array.isArray(value)) return '';
  return value
    .filter((a) => a && a.name)
    .map((a) => (a.severity ? `${a.name} (${a.severity})` : a.name))
    .join(', ');
}

function formatAccessibilitySelections(value) {
  if (!Array.isArray(value)) return '';
  return value.filter(Boolean).join(', ');
}

const ATTENDANCE_STATUS_LABELS = {
  pending: 'Pending',
  sync_failed: 'Sync failed',
  unmatched: 'Unmatched',
  below_threshold: 'Below threshold',
  absent: 'Absent',
  attended: 'Attended',
  mixed: 'Mixed',
};

function attendanceStatusLabel(status) {
  return ATTENDANCE_STATUS_LABELS[status] || '';
}

function formatAttendanceMinutes(value) {
  if (value == null || Number.isNaN(Number(value))) return '';
  const minutes = Number(value);
  return `${Number.isInteger(minutes) ? minutes : minutes.toFixed(2)} min`;
}

function formatCheckInTimestamp(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function formatAttendanceDetail(detail) {
  const target = detail.target_title || (
    detail.target_type === 'complex_event_session'
      ? 'Session'
      : detail.target_type === 'agenda_item' ? 'Agenda item' : 'Event'
  );
  if (detail.provider === 'in_person') {
    const parts = [`${target}: ${attendanceStatusLabel(detail.status) || detail.status || 'Unknown'}`];
    const checkedInAt = formatCheckInTimestamp(detail.checked_in_at || detail.joined_at);
    if (checkedInAt) parts.push(`Checked in ${checkedInAt}`);
    parts.push('In-person check-in');
    return parts.join(' | ');
  }
  const parts = [
    `${target}: ${attendanceStatusLabel(detail.status) || detail.status || 'Unknown'}`,
    `${formatAttendanceMinutes(detail.duration_minutes || 0)} / ${formatAttendanceMinutes(detail.threshold_minutes || 0)} threshold`,
  ];
  if (detail.provider) parts.push(detail.provider);
  if (detail.sync_error_message) parts.push(detail.sync_error_message);
  return parts.join(' | ');
}

const normEmail = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

function isEmailValue(v) {
  return typeof v === 'string' && /\S+@\S+\.\S+/.test(v.trim());
}

// Mirrors the email soft-join used by the Form Submissions page: prefer the
// authenticated submitter email, then any email-looking field, then any
// email-looking value anywhere in the submission data.
function extractSubmissionEmail(submission, fields) {
  if (isEmailValue(submission?.submitted_by_email)) {
    return submission.submitted_by_email.trim();
  }
  const data = submission?.submission_data || {};
  for (const field of (fields || [])) {
    if (!field || !field.id) continue;
    const idLower = (field.id || '').toLowerCase();
    const labelLower = (field.label || '').toLowerCase();
    const looksLikeEmail =
      field.type === 'email' ||
      idLower.includes('email') || idLower.includes('e-mail') ||
      labelLower.includes('email') || labelLower.includes('e-mail');
    if (!looksLikeEmail) continue;
    const val = getSubmissionFieldValue(data, field);
    if (isEmailValue(val)) return val.trim();
  }
  for (const value of Object.values(data)) {
    if (isEmailValue(value)) return value.trim();
  }
  return null;
}

// Format a linked-form answer for CSV output, mirroring how the Form
// Submissions UI renders values (arrays joined with ', ', booleans as Yes/No).
function formatLinkedAnswer(val) {
  if (val == null) return '';
  if (Array.isArray(val)) {
    return val
      .map((v) => {
        if (v == null) return '';
        if (typeof v === 'object') {
          if (v.name) return v.severity ? `${v.name} (${v.severity})` : v.name;
          if (v.label) return v.label;
          if (v.file_url) return String(v.file_url);
          return JSON.stringify(v);
        }
        return String(v);
      })
      .filter(Boolean)
      .join(', ');
  }
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'object') {
    if (val.file_url) return String(val.file_url);
    return JSON.stringify(val);
  }
  return String(val);
}

function TypeAheadInput({ value, onChange, onSelect, suggestions, placeholder, renderItem, "data-testid": testId, icon: Icon }) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const wrapperRef = useRef(null);
  const listRef = useRef(null);

  const filtered = useMemo(() => {
    if (!value || value.length < 1) return [];
    const q = value.toLowerCase();
    return suggestions.filter(s =>
      s.searchText.toLowerCase().includes(q)
    ).slice(0, 12);
  }, [value, suggestions]);

  useEffect(() => {
    setHighlightIdx(-1);
  }, [filtered.length, value]);

  useEffect(() => {
    function handleClickOutside(e) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleKeyDown = useCallback((e) => {
    if (!open || filtered.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx(prev => Math.min(prev + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx(prev => Math.max(prev - 1, 0));
    } else if (e.key === "Enter" && highlightIdx >= 0) {
      e.preventDefault();
      const item = filtered[highlightIdx];
      if (onSelect) onSelect(item);
      else onChange(item.value);
      setOpen(false);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }, [open, filtered, highlightIdx, onChange, onSelect]);

  useEffect(() => {
    if (highlightIdx >= 0 && listRef.current) {
      const item = listRef.current.children[highlightIdx];
      if (item) item.scrollIntoView({ block: "nearest" });
    }
  }, [highlightIdx]);

  return (
    <div ref={wrapperRef} className="relative">
      {Icon && <Icon className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />}
      <Input
        placeholder={placeholder}
        className={Icon ? "pl-8" : ""}
        value={value}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => { if (value) setOpen(true); }}
        onKeyDown={handleKeyDown}
        data-testid={testId}
      />
      {open && filtered.length > 0 && (
        <div
          ref={listRef}
          className="absolute z-50 top-full left-0 right-0 mt-1 max-h-52 overflow-y-auto rounded-md border bg-popover shadow-md"
        >
          {filtered.map((item, idx) => (
            <button
              key={item.key}
              type="button"
              className={`w-full text-left px-3 py-2 text-sm cursor-pointer ${
                idx === highlightIdx ? "bg-accent text-accent-foreground" : "hover-elevate"
              }`}
              onMouseDown={(e) => { e.preventDefault(); if (onSelect) onSelect(item); else onChange(item.value); setOpen(false); }}
              onMouseEnter={() => setHighlightIdx(idx)}
              data-testid={`${testId}-option-${idx}`}
            >
              {renderItem ? renderItem(item) : item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const ITEMS_PER_PAGE = 25;

function formatCurrency(amount) {
  return financialCurrency(amount);
}

function FinancialExplanation({ children, explanation }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="cursor-help rounded-sm border-b border-dotted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{children}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{explanation}</TooltipContent>
    </Tooltip>
  );
}

function RegistrationTicketPrice({ attendee }) {
  if (attendee?.price_paid_status === 'proposal_pending') return <span className="text-muted-foreground">Pending allocation</span>;
  const { amount, recorded } = registrationTicketPricePresentation(attendee);
  return recorded
    ? <FinancialExplanation explanation={RECORDED_TICKET_EXPLANATION}>{formatCurrency(amount)}</FinancialExplanation>
    : formatCurrency(amount);
}

function RegistrationDiscount({ payment }) {
  const { amount, recorded } = registrationDiscountPresentation(payment);
  if (amount === null) return <span className="text-muted-foreground">Unavailable</span>;
  const label = amount === 0 ? formatCurrency(0) : `-${formatCurrency(Math.abs(amount))}`;
  return recorded
    ? <FinancialExplanation explanation={RECORDED_DISCOUNT_EXPLANATION}><span className={amount === 0 ? undefined : "text-green-600"}>{label}</span></FinancialExplanation>
    : amount === 0 ? '-' : <span className="text-green-600">{label}</span>;
}

function RegistrationPricePaid({ attendee }) {
  const { label, pending } = registrationPricePaidPresentation(attendee);
  return (
    <span className="inline-flex items-center gap-1.5">
      {label}
      {pending && <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" aria-label={UNPAID_EXPLANATION} className="inline-flex cursor-help rounded-sm text-warning focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
            <TriangleAlert className="h-4 w-4" aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{UNPAID_EXPLANATION}</TooltipContent>
      </Tooltip>}
    </span>
  );
}

function ReservedPlaces({ reservations, onSelect }) {
  if (!Array.isArray(reservations) || reservations.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Reserved places</CardTitle>
        <p className="text-sm text-muted-foreground">
          These are purchased unnamed places, not attendees. They are not included in attendee or payment totals.
          {onSelect && ' Select a reservation to add its attendees.'}
        </p>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Reserved places purchased by booking organisations</caption>
            <thead>
              <tr className="border-b text-left">
                {['Event', 'Ticket', 'Proposal number', 'Booking organisation', 'Places'].map(label => (
                  <th key={label} scope="col" className={`pb-3 pr-4 font-medium text-muted-foreground whitespace-nowrap${label === 'Places' ? ' text-right' : ''}`}>{label}</th>
                ))}
                {onSelect && <th scope="col" className="pb-3"><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {reservations.map(reservation => (
                <tr key={reservation.allocationId} className={`border-b last:border-0${onSelect ? ' cursor-pointer hover:bg-muted/50' : ''}`}
                  onClick={onSelect ? () => onSelect(reservation.allocationId) : undefined}
                  data-testid={`reserved-places-row-${reservation.allocationId}`}>
                  <td className="py-3 pr-4">{reservation.eventName || '—'}<SampleMark id={reservation.eventId} /></td>
                  <td className="py-3 pr-4">{reservation.ticketName || '—'}</td>
                  <td className="py-3 pr-4">{reservation.proposalNumber || '—'}</td>
                  <td className="py-3 pr-4">{reservation.organizationName || '—'}<SampleMark id={reservation.organizationId} /></td>
                  <td className="py-3 pr-4 text-right tabular-nums">{reservation.places ?? '—'}</td>
                  {onSelect && <td className="py-2 text-right">
                    <Button type="button" variant="outline" size="sm" className="whitespace-nowrap"
                      onClick={event => { event.stopPropagation(); onSelect(reservation.allocationId); }}>
                      <UserPlus className="mr-1.5 h-4 w-4" />Add attendees
                    </Button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function PaymentMethodBadge({ method }) {
  const label = paymentMethodLabel(method);
  if (method === 'public_invoice_po') return <Badge variant="outline">{label}</Badge>;
  if (method === 'card') {
    return (
      <Badge variant="outline" className="gap-1">
        <CreditCard className="w-3 h-3" />
        {label}
      </Badge>
    );
  }
  if (method === 'account') {
    return (
      <Badge variant="secondary" className="gap-1">
        <Building2 className="w-3 h-3" />
        {label}
      </Badge>
    );
  }
  if (['free', 'voucher', 'training_fund'].includes(method)) {
    return <Badge variant="secondary">{label}</Badge>;
  }
  return <span className="text-muted-foreground" title={method || undefined}>{label}</span>;
}

export default function EventRegistrationReport() {
  const { sampleLabel } = useSampleRecords();
  const { isFeatureExcluded, isAccessReady, memberInfo, isAdmin } = useMemberAccess();
  const { getMemberDetailUrl } = useMemberTerminology();
  const canCreateGuestMember = isAccessReady && isAdmin && !isFeatureExcluded("admin.role-management");
  const [guestMemberTarget, setGuestMemberTarget] = useState(null);
  const queryClient = useQueryClient();
  const [reservationAllocationId, setReservationAllocationId] = useState(null);
  const [accessChecked, setAccessChecked] = useState(false);
  const paymentSettingsQuery = useQuery({
    // Prefix matches Event Settings save invalidation; identity prevents reuse
    // of another tenant/viewer's settings.
    queryKey: ['system-settings', 'event-report-payment-policy', memberInfo?.tenant_id, memberInfo?.id],
    queryFn: async ({ signal }) => {
      const rows = await base44.entities.SystemSettings.list({ signal });
      if (!Array.isArray(rows)) throw new Error('Unable to load event payment settings');
      return rows;
    },
    enabled: isAccessReady && !!memberInfo?.tenant_id,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
  });
  // Missing keys default on only after a successful load, never while loading,
  // revalidating saved settings, or after a failed request (including refetch).
  const paymentPolicy = paymentSettingsQuery.isSuccess && !paymentSettingsQuery.isFetching
    && isAccessReady && !!memberInfo?.tenant_id
    ? resolveEventPaymentPolicy(paymentSettingsQuery.data)
    : null;

  const [filterEventName, setFilterEventName] = useState("");
  const [filterName, setFilterName] = useState("");
  const [filterEmail, setFilterEmail] = useState("");
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [filterInternalRef, setFilterInternalRef] = useState("");
  const [filterDateFrom, setFilterDateFrom] = useState("");
  const [filterDateTo, setFilterDateTo] = useState("");
  const [filterEventDateFrom, setFilterEventDateFrom] = useState("");
  const [filterEventDateTo, setFilterEventDateTo] = useState("");

  const { data: eventsForTypeAhead = [] } = useQuery({
    queryKey: ['event-registration-report-events'],
    queryFn: async () => {
      const response = await fetch('/api/reports/event-registration-report', { credentials: 'include' });
      if (!response.ok) return [];
      const data = await response.json();
      return data.events || [];
    },
    staleTime: 5 * 60 * 1000,
  });

  const eventNameSuggestions = useMemo(() => {
    const seen = new Set();
    return eventsForTypeAhead
      .filter(e => {
        const title = (e.title || '').trim();
        if (!title || seen.has(title.toLowerCase())) return false;
        seen.add(title.toLowerCase());
        return true;
      })
      .map(e => ({
        key: e.id,
        value: e.title,
        label: sampleLabel(e.title, e.id),
        searchText: e.title,
        startDate: e.start_date,
        internalRef: e.internal_reference,
        isComplex: e.is_complex,
      }));
  }, [eventsForTypeAhead, sampleLabel]);

  const internalRefSuggestions = useMemo(() => {
    const seen = new Set();
    return eventsForTypeAhead
      .filter(e => {
        const ref = (e.internal_reference || '').trim();
        if (!ref || seen.has(ref.toLowerCase())) return false;
        seen.add(ref.toLowerCase());
        return true;
      })
      .map(e => ({
        key: e.id,
        value: e.internal_reference,
        label: e.internal_reference,
        searchText: `${e.internal_reference} ${e.title}`,
        title: e.title,
      }));
  }, [eventsForTypeAhead]);

  const [appliedFilters, setAppliedFilters] = useState(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [sortBy, setSortBy] = useState("date_desc");
  const [cancelTarget, setCancelTarget] = useState(null);
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [submittingCancel, setSubmittingCancel] = useState(false);
  const [transferTarget, setTransferTarget] = useState(null);
  const [showTransferDialog, setShowTransferDialog] = useState(false);
  const [transferIsPublic, setTransferIsPublic] = useState(false);
  const [certificateTarget, setCertificateTarget] = useState(null);
  const [cpdSelection, setCpdSelection] = useState({});
  const [bulkAction, setBulkAction] = useState(null);
  const [cpdEventChoice, setCpdEventChoice] = useState("");
  const [cpdEventSearch, setCpdEventSearch] = useState("");
  const cpdEventSuggestions = useMemo(() => cpdEventChoices(eventsForTypeAhead)
    .map(item => ({ ...item, label: sampleLabel(item.label, item.eventId) })), [eventsForTypeAhead, sampleLabel]);
  const [cpdReplayChoice, setCpdReplayChoice] = useState("");
  const [cpdDialog, setCpdDialog] = useState(null);
  const [statusFilter, setStatusFilter] = useState("active");
  const [consentFilter, setConsentFilter] = useState("all");
  const [attendanceFilter, setAttendanceFilter] = useState("all");
  const [showColumnChooser, setShowColumnChooser] = useState(false);
  const [selectedColumnKeys, setSelectedColumnKeys] = useState(() => new Set());
  const knownColumnKeysRef = useRef(new Set());

  useEffect(() => {
    setGuestMemberTarget(null);
    setCpdSelection({});
    setBulkAction(null);
    setCpdEventChoice("");
    setCpdEventSearch("");
    setCpdReplayChoice("");
    setCpdDialog(null);
  }, [memberInfo?.tenant_id, memberInfo?.id]);

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('page_EventRegistrationReport')) {
        window.location.href = createPageUrl('Events');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  // Successful authorization on this protected endpoint is the server's admin
  // AND report-feature decision (also supports tenant-user admin sessions).
  // Never infer administrative authority from localStorage or page visibility.
  const { data: cpdReplayHistory, error: cpdReplayAccessError } = useQuery({
    queryKey: ["cpd-points-replays", memberInfo?.tenant_id, memberInfo?.id],
    queryFn: async () => readCpdReplayResponse(await fetch(CPD_REPLAY_ENDPOINT, { credentials: "include" })),
    enabled: accessChecked,
    retry: false,
    staleTime: 0,
  });
  const canReprocessCpd = accessChecked && !cpdReplayAccessError && Array.isArray(cpdReplayHistory?.replays)
    && !isFeatureExcluded("events.event-report");
  const selectedCpdRegistrations = Object.values(cpdSelection);
  const openSelectedCpd = (registrations) => setCpdDialog({
    scope: { mode: "selected", registrations: registrations.map(({ booking_id, booking_source, event_id }) => ({ booking_id, booking_source, event_id })) },
    scopeLabel: `${registrations.length} explicitly selected registration${registrations.length === 1 ? "" : "s"}`,
  });
  const toggleCpdRegistration = (identity, checked) => setCpdSelection(previous => {
    const next = { ...previous };
    const key = cpdRegistrationKey(identity);
    if (checked) next[key] = identity;
    else delete next[key];
    return next;
  });

  const buildQueryUrl = () => {
    if (!appliedFilters) return null;
    const params = new URLSearchParams();
    params.set('generate', 'true');
    if (appliedFilters.name) params.set('name', appliedFilters.name);
    if (appliedFilters.email) params.set('email', appliedFilters.email);
    if (appliedFilters.eventId) {
      params.set('eventId', appliedFilters.eventId);
    } else if (appliedFilters.eventName) {
      params.set('eventName', appliedFilters.eventName);
    }
    if (!appliedFilters.eventId && appliedFilters.internalReference) params.set('internalReference', appliedFilters.internalReference);
    if (appliedFilters.dateFrom) params.set('dateFrom', appliedFilters.dateFrom);
    if (appliedFilters.dateTo) params.set('dateTo', appliedFilters.dateTo);
    if (appliedFilters.eventDateFrom) params.set('eventDateFrom', appliedFilters.eventDateFrom);
    if (appliedFilters.eventDateTo) params.set('eventDateTo', appliedFilters.eventDateTo);
    return `/api/reports/event-registration-report?${params.toString()}`;
  };

  const queryUrl = buildQueryUrl();

  const { data: reportData, isLoading, isFetching, error: reportError, refetch: refetchReport } = useQuery({
    queryKey: ['event-registration-report', appliedFilters],
    queryFn: async () => {
      const url = queryUrl;
      const response = await fetch(url, { credentials: 'include' });
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to fetch report data');
      }
      return response.json();
    },
    enabled: !!appliedFilters,
    staleTime: 0,
    refetchOnMount: true,
    refetchInterval: query => eventInvoiceRefetchInterval(query, (query.state.data?.bookingGroups || []).map(group => group.groupPayment)),
  });

  const bookingGroups = !reportError && !isFetching ? reportData?.bookingGroups || [] : [];
  const organizations = reportData?.organizations || {};

  const handleGuestMemberSuccess = async (data) => {
    const target = guestMemberTarget;
    if (!target || !data.member?.id) return;
    // Stop older report requests before patching only the new member link.
    await queryClient.cancelQueries({ queryKey: ["event-registration-report"] });
    if (target.identity !== "purchaser") queryClient.setQueriesData({ queryKey: ["event-registration-report"] }, old => {
      if (!old?.bookingGroups) return old;
      return {
        ...old,
        bookingGroups: old.bookingGroups.map(group => ({
          ...group,
          attendees: group.attendees.map(attendee =>
            attendee.id === target.bookingId
              && (group.bookingSource === "complex_event_booking") === target.isComplex
              ? { ...attendee, member_id: data.member.id } : attendee),
        })),
      };
    });
    setGuestMemberTarget(null);
    toast.success(data.alreadyLinked ? "Member account already linked" : target.identity === "purchaser" ? "Booker account created" : "Member created and linked to registration");
    queryClient.invalidateQueries({ queryKey: PUBLIC_INVOICE_PO_BILLING_KEY });
    queryClient.invalidateQueries({ queryKey: ["public-invoice-po-report"] });
    queryClient.invalidateQueries({ queryKey: ["event-registration-report"] });
    queryClient.invalidateQueries({ queryKey: ["event-registration-report-events"] });
  };

  const [editingDesignationId, setEditingDesignationId] = useState(null);
  const [designationDraft, setDesignationDraft] = useState("");

  const updateDesignationMutation = useMutation({
    mutationFn: async ({ eventId, bookingId, designation }) => {
      const response = await fetch(`/api/admin/events/${eventId}/attendees/designation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ bookingId, designation }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to update designation');
      return data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['event-registration-report', appliedFilters], (old) => {
        if (!old?.bookingGroups) return old;
        return {
          ...old,
          bookingGroups: old.bookingGroups.map(group => ({
            ...group,
            attendees: group.attendees.map(a =>
              a.id === data.bookingId ? { ...a, designation: data.designation } : a
            ),
          })),
        };
      });
      setEditingDesignationId(null);
      setDesignationDraft("");
      toast.success(data.designation ? 'Designation updated' : 'Designation cleared');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update designation');
    },
  });

  const updateBuddyMutation = useMutation({
    mutationFn: async ({ eventId, bookingId, buddy }) => {
      const response = await fetch(`/api/admin/events/${eventId}/attendees/buddy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ bookingId, buddy }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to update buddy');
      return data;
    },
    onMutate: async ({ bookingId, buddy }) => {
      const key = ['event-registration-report', appliedFilters];
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old) => {
        if (!old?.bookingGroups) return old;
        return {
          ...old,
          bookingGroups: old.bookingGroups.map(group => ({
            ...group,
            attendees: group.attendees.map(a =>
              a.id === bookingId ? { ...a, buddy } : a
            ),
          })),
        };
      });
      return { previous, key };
    },
    onError: (error, _vars, ctx) => {
      if (ctx?.previous && ctx?.key) {
        queryClient.setQueryData(ctx.key, ctx.previous);
      }
      toast.error(error.message || 'Failed to update buddy');
    },
    onSuccess: (data, _vars, ctx) => {
      queryClient.setQueryData(ctx?.key || ['event-registration-report', appliedFilters], (old) => {
        if (!old?.bookingGroups) return old;
        return {
          ...old,
          bookingGroups: old.bookingGroups.map(group => ({
            ...group,
            attendees: group.attendees.map(a =>
              a.id === data.bookingId ? { ...a, buddy: !!data.buddy } : a
            ),
          })),
        };
      });
    },
  });

  const renderBuddyCell = (attendee, eventId) => {
    const pending =
      updateBuddyMutation.isPending &&
      updateBuddyMutation.variables?.bookingId === attendee.id;
    return (
      <div className="flex items-center gap-1.5">
        <Switch
          checked={!!attendee.buddy}
          onCheckedChange={(checked) => {
            if (!attendee.id || !eventId) return;
            updateBuddyMutation.mutate({ eventId, bookingId: attendee.id, buddy: checked });
          }}
          disabled={!attendee.id || !eventId || pending}
          aria-label={attendee.buddy ? 'Unmark as buddy' : 'Mark as buddy'}
          data-testid={`switch-buddy-${attendee.id}`}
        />
        {attendee.buddy && (
          <Badge variant="secondary" className="gap-1" data-testid={`badge-buddy-${attendee.id}`}>
            <UserPlus className="w-3 h-3" />
            Buddy
          </Badge>
        )}
      </div>
    );
  };

  const updateBadgeMutation = useMutation({
    mutationFn: async ({ eventId, bookingId, badge }) => {
      const response = await fetch(`/api/admin/events/${eventId}/attendees/badge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ bookingId, badge }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to update badge');
      return data;
    },
    onMutate: async ({ bookingId, badge }) => {
      const key = ['event-registration-report', appliedFilters];
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old) => {
        if (!old?.bookingGroups) return old;
        return {
          ...old,
          bookingGroups: old.bookingGroups.map(group => ({
            ...group,
            attendees: group.attendees.map(a =>
              a.id === bookingId ? { ...a, badge } : a
            ),
          })),
        };
      });
      return { previous, key };
    },
    onError: (error, _vars, ctx) => {
      if (ctx?.previous && ctx?.key) {
        queryClient.setQueryData(ctx.key, ctx.previous);
      }
      toast.error(error.message || 'Failed to update badge');
    },
    onSuccess: (data, _vars, ctx) => {
      queryClient.setQueryData(ctx?.key || ['event-registration-report', appliedFilters], (old) => {
        if (!old?.bookingGroups) return old;
        return {
          ...old,
          bookingGroups: old.bookingGroups.map(group => ({
            ...group,
            attendees: group.attendees.map(a =>
              a.id === data.bookingId ? { ...a, badge: data.badge !== false } : a
            ),
          })),
        };
      });
    },
  });

  const renderBadgeCell = (attendee, eventId) => {
    const badgeOn = attendee.badge !== false;
    const pending =
      updateBadgeMutation.isPending &&
      updateBadgeMutation.variables?.bookingId === attendee.id;
    return (
      <div className="flex items-center gap-1.5">
        <Switch
          checked={badgeOn}
          onCheckedChange={(checked) => {
            if (!attendee.id || !eventId) return;
            updateBadgeMutation.mutate({ eventId, bookingId: attendee.id, badge: checked });
          }}
          disabled={!attendee.id || !eventId || pending}
          aria-label={badgeOn ? 'Mark as not requiring a badge' : 'Mark as requiring a badge'}
          data-testid={`switch-badge-${attendee.id}`}
        />
        {badgeOn && (
          <Badge variant="outline" className="gap-1" data-testid={`badge-badge-${attendee.id}`}>
            <Tag className="w-3 h-3" />
            Badge
          </Badge>
        )}
      </div>
    );
  };

  const startEditingDesignation = (attendee) => {
    setEditingDesignationId(attendee.id);
    setDesignationDraft(attendee.designation || "");
  };

  const cancelEditingDesignation = () => {
    setEditingDesignationId(null);
    setDesignationDraft("");
  };

  const saveDesignation = (attendee, eventId) => {
    const next = (designationDraft || "").trim();
    if (next === (attendee.designation || "").trim()) {
      cancelEditingDesignation();
      return;
    }
    updateDesignationMutation.mutate({ eventId, bookingId: attendee.id, designation: next });
  };

  const renderDesignationCell = (attendee, eventId) => {
    if (editingDesignationId === attendee.id) {
      return (
        <div className="flex items-center gap-1.5">
          <Input
            autoFocus
            value={designationDraft}
            onChange={(e) => setDesignationDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); saveDesignation(attendee, eventId); }
              else if (e.key === 'Escape') { e.preventDefault(); cancelEditingDesignation(); }
            }}
            placeholder="e.g. VIP Guest"
            maxLength={120}
            className="h-9 w-36"
            disabled={updateDesignationMutation.isPending}
            data-testid={`input-designation-${attendee.id}`}
          />
          <Button
            size="icon"
            variant="ghost"
            onClick={() => saveDesignation(attendee, eventId)}
            disabled={updateDesignationMutation.isPending}
            aria-label="Save designation"
            data-testid={`button-save-designation-${attendee.id}`}
          >
            {updateDesignationMutation.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            onClick={cancelEditingDesignation}
            disabled={updateDesignationMutation.isPending}
            aria-label="Cancel editing designation"
            data-testid={`button-cancel-designation-${attendee.id}`}
          >
            <X className="w-4 h-4" />
          </Button>
        </div>
      );
    }
    return (
      <div className="flex items-center gap-1.5">
        {attendee.designation ? (
          <Badge variant="secondary" className="gap-1" data-testid={`badge-designation-${attendee.id}`}>
            <Star className="w-3 h-3" />
            {attendee.designation}
          </Badge>
        ) : (
          <span className="text-muted-foreground text-sm">-</span>
        )}
        <Button
          size="icon"
          variant="ghost"
          onClick={() => attendee.id && eventId && startEditingDesignation(attendee)}
          disabled={!attendee.id || !eventId}
          aria-label={attendee.designation ? 'Edit designation' : 'Add designation'}
          data-testid={`button-edit-designation-${attendee.id}`}
        >
          <Pencil className="w-4 h-4" />
        </Button>
      </div>
    );
  };

  const renderOptionsCell = (attendee) => {
    const dietary = formatDietarySelections(attendee.dietary_selections);
    const allergies = formatAllergySelections(attendee.allergy_selections);
    const accessibility = formatAccessibilitySelections(attendee.accessibility_selections);
    if (!dietary && !allergies && !accessibility) {
      return <span className="text-muted-foreground text-sm">-</span>;
    }
    return (
      <div className="space-y-0.5 text-xs" data-testid={`text-options-${attendee.id}`}>
        {dietary && <div><span className="text-muted-foreground">Dietary:</span> {dietary}</div>}
        {allergies && <div><span className="text-muted-foreground">Allergies:</span> {allergies}</div>}
        {accessibility && <div><span className="text-muted-foreground">Access:</span> {accessibility}</div>}
      </div>
    );
  };

  const renderFlagBadges = (attendee) => {
    const flags = Array.isArray(attendee.flags) ? attendee.flags : [];
    if (flags.length === 0) return null;
    return (
      <div className="mt-1 flex flex-wrap items-center gap-1" data-testid={`flags-${attendee.id}`}>
        {flags.map((flag) => (
          <a
            key={flag.field_id}
            href={`/FormSubmission/${flag.form_submission_id}`}
            target="_blank"
            rel="noopener noreferrer"
            data-testid={`badge-flag-${attendee.id}-${flag.field_id}`}
          >
            <Badge className={`gap-1 ${getFlagColorClasses(flag.color).surface}`}>
              <Flag className="h-3 w-3" />
              {flag.label}
            </Badge>
          </a>
        ))}
      </div>
    );
  };

  const handleEventNameChange = (val) => {
    setFilterEventName(val);
    // Manual typing breaks the exact-event link; fall back to name search.
    if (selectedEvent && val !== selectedEvent.title) {
      setSelectedEvent(null);
    }
  };

  const handleEventNameSelect = (item) => {
    setFilterEventName(item.value);
    setSelectedEvent({ id: item.key, title: item.value, isComplex: !!item.isComplex });
  };

  // A deliberate generation starts a new report, unlike pagination, table
  // filtering or background query refreshes, which retain cross-page selection.
  const resetReportResults = () => {
    setCpdSelection({});
    setBulkAction(null);
    setCpdDialog(null);
    setCertificateTarget(null);
    setGuestMemberTarget(null);
    setCancelTarget(null);
    setShowCancelDialog(false);
    setCancelReason("");
    setTransferTarget(null);
    setShowTransferDialog(false);
    setTransferIsPublic(false);
    setStatusFilter("all");
    setConsentFilter("all");
    setAttendanceFilter("all");
    setCurrentPage(1);
    setSearchQuery("");
  };

  const handleGenerateReport = () => {
    resetReportResults();
    const exactEvent = selectedEvent && selectedEvent.title === filterEventName.trim() ? selectedEvent : null;
    const nextFilters = {
      eventId: exactEvent ? exactEvent.id : null,
      eventKind: exactEvent?.isComplex ? 'complex' : 'simple',
      eventName: filterEventName.trim(),
      internalReference: filterInternalRef.trim(),
      dateFrom: filterDateFrom,
      dateTo: filterDateTo,
      eventDateFrom: filterEventDateFrom,
      eventDateTo: filterEventDateTo,
      name: filterName.trim(),
      email: filterEmail.trim(),
    };
    // React Query hashes filters by value, not object identity. Re-generating
    // the same report must explicitly fetch newly created registrations.
    if (JSON.stringify(nextFilters) === JSON.stringify(appliedFilters)) {
      refetchReport();
    } else {
      setAppliedFilters(nextFilters);
    }
  };

  const handleClearFilters = () => {
    resetReportResults();
    setFilterName("");
    setFilterEmail("");
    setFilterEventName("");
    setSelectedEvent(null);
    setFilterInternalRef("");
    setFilterDateFrom("");
    setFilterDateTo("");
    setFilterEventDateFrom("");
    setFilterEventDateTo("");
    setAppliedFilters(null);
  };

  const hasActiveFilters = filterName || filterEmail || filterEventName || filterInternalRef || filterDateFrom || filterDateTo || filterEventDateFrom || filterEventDateTo;
  const reportGenerated = !!appliedFilters;

  const filteredGroups = useMemo(() => {
    let result = filterRegistrationAttendance(bookingGroups, attendanceFilter);

    if (statusFilter !== "all") {
      result = result.map(group => {
        const filtered = group.attendees.filter(a =>
          statusFilter === "active" ? a.status !== 'cancelled' : a.status === statusFilter
        );
        if (filtered.length === 0) return null;
        return { ...group, attendees: filtered };
      }).filter(Boolean);
    }

    if (consentFilter !== "all") {
      result = result.map(group => {
        const filtered = group.attendees.filter(a =>
          consentFilter === "consented" ? a.third_party_consent === true : a.third_party_consent !== true
        );
        if (filtered.length === 0) return null;
        return { ...group, attendees: filtered };
      }).filter(Boolean);
    }

    if (searchQuery) {
      const q = searchQuery.trim().toLowerCase();
      result = result.filter(group =>
        registrationGroupMatches(group, q) || registrationGroupMatches(group, '', q) ||
        group.attendees.some(a =>
          (a.attendee_first_name || '').toLowerCase().includes(q) ||
          (a.attendee_last_name || '').toLowerCase().includes(q) ||
          (a.attendee_email || '').toLowerCase().includes(q) ||
          registrationOrganisationLabel(a, organizations).toLowerCase().includes(q) ||
          (a.ticket_class_name || '').toLowerCase().includes(q) ||
          (a.track_access || '').toLowerCase().includes(q) ||
          (a.day_access || '').toLowerCase().includes(q)
        ) ||
        (group.groupPayment.purchaseOrderNumber || '').toLowerCase().includes(q) ||
        (group.groupPayment.bookingReference || '').toLowerCase().includes(q) ||
        (eventInvoiceNumber(group.groupPayment) || '').toLowerCase().includes(q) ||
        (group.eventTitle || '').toLowerCase().includes(q) ||
        (group.internalReference || '').toLowerCase().includes(q)
      );
    }

    result = [...result].sort((a, b) => {
      const aFirst = a.attendees[0];
      const bFirst = b.attendees[0];
      switch (sortBy) {
        case 'name_asc':
          return (`${aFirst?.attendee_last_name} ${aFirst?.attendee_first_name}`).localeCompare(`${bFirst?.attendee_last_name} ${bFirst?.attendee_first_name}`);
        case 'name_desc':
          return (`${bFirst?.attendee_last_name} ${bFirst?.attendee_first_name}`).localeCompare(`${aFirst?.attendee_last_name} ${aFirst?.attendee_first_name}`);
        case 'org_asc':
          return registrationOrganisationLabel(aFirst, organizations).localeCompare(registrationOrganisationLabel(bFirst, organizations));
        case 'total_desc':
          return (b.groupPayment.totalCost || 0) - (a.groupPayment.totalCost || 0);
        case 'total_asc':
          return (a.groupPayment.totalCost || 0) - (b.groupPayment.totalCost || 0);
        case 'date_desc':
          return new Date(bFirst?.created_at || 0) - new Date(aFirst?.created_at || 0);
        case 'date_asc':
          return new Date(aFirst?.created_at || 0) - new Date(bFirst?.created_at || 0);
        default:
          return 0;
      }
    });

    return result;
  }, [bookingGroups, searchQuery, sortBy, organizations, statusFilter, consentFilter, attendanceFilter]);

  const totalAttendees = useMemo(() => {
    return filteredGroups.reduce((sum, g) => sum + g.attendees.length, 0);
  }, [filteredGroups]);

  const distinctEvents = useMemo(() => {
    const seen = new Map();
    for (const group of bookingGroups) {
      if (!group.eventId || seen.has(group.eventId)) continue;
      seen.set(group.eventId, {
        eventId: group.eventId,
        title: group.eventTitle || '',
        isComplex: !!group.isComplexEvent,
        startDate: group.eventStartDate || null,
        endDate: group.eventEndDate || null,
      });
    }
    return Array.from(seen.values());
  }, [bookingGroups]);

  const formatEventDateRange = (event) => {
    if (!event?.startDate) return '';
    let start;
    try {
      start = format(parseISO(event.startDate), 'dd MMM yyyy');
    } catch {
      return '';
    }
    if (event.isComplex && event.endDate) {
      try {
        const end = format(parseISO(event.endDate), 'dd MMM yyyy');
        if (end !== start) return `${start} \u2013 ${end}`;
      } catch {
        return start;
      }
    }
    return start;
  };

  // --- Column chooser: standard columns + linked-form field columns ---

  const scopeEventIds = useMemo(() => {
    const s = new Set();
    for (const g of filteredGroups) if (g.eventId) s.add(String(g.eventId));
    return s;
  }, [filteredGroups]);

  const { data: allForms = [], isLoading: loadingReportForms, error: reportFormsError } = useQuery({
    queryKey: ['event-report-forms'],
    queryFn: () => Form.list(),
    enabled: reportGenerated,
    staleTime: 5 * 60 * 1000,
  });

  const linkedForms = useMemo(() => {
    return (allForms || []).filter(
      (f) => f && f.is_event_related && f.related_event_id && scopeEventIds.has(String(f.related_event_id))
    );
  }, [allForms, scopeEventIds]);

  const linkedFormIds = useMemo(() => linkedForms.map((f) => f.id).sort(), [linkedForms]);
  const linkedFormsById = useMemo(() => {
    const map = {};
    for (const form of linkedForms) map[form.id] = form;
    return map;
  }, [linkedForms]);

  const { data: linkedSubmissions = [], isLoading: loadingLinkedSubmissions, error: linkedSubmissionsError } = useQuery({
    queryKey: ['event-report-linked-submissions', linkedFormIds],
    queryFn: async () => {
      if (linkedFormIds.length === 0) return [];
      const batches = await Promise.all(
        linkedFormIds.map((id) => FormSubmission.listAll({ filter: { form_id: id } }))
      );
      return batches.flat();
    },
    enabled: reportGenerated && linkedFormIds.length > 0,
    staleTime: 60 * 1000,
  });

  const relationshipSubmissionIds = useMemo(
    () => linkedSubmissions.filter((submission) => submission?.id).map((submission) => submission.id),
    [linkedSubmissions],
  );
  const relationshipRecordIds = useMemo(
    () => collectRelationshipRecordIdsFromSubmissions(linkedFormsById, linkedSubmissions),
    [linkedFormsById, linkedSubmissions],
  );
  const {
    data: relationshipLabelsByRecordId = {},
    isFetching: relationshipLabelsLoading,
  } = useQuery({
    queryKey: [
      'event-report-relationship-labels',
      relationshipSubmissionIds,
      relationshipRecordIds,
    ],
    enabled: relationshipSubmissionIds.length > 0 && relationshipRecordIds.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const labels = {};
      // The authorized endpoint caps both arrays at 2,000. Keep every request
      // submission-scoped by collecting IDs from the same submission batch.
      for (let submissionOffset = 0; submissionOffset < linkedSubmissions.length; submissionOffset += 2000) {
        const submissionBatch = linkedSubmissions
          .slice(submissionOffset, submissionOffset + 2000)
          .filter((submission) => submission?.id);
        if (submissionBatch.length === 0) continue;
        const recordIds = collectRelationshipRecordIdsFromSubmissions(linkedFormsById, submissionBatch);
        for (let recordOffset = 0; recordOffset < recordIds.length; recordOffset += 2000) {
          const response = await fetch('/api/admin/relationship-display-labels', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              recordIds: recordIds.slice(recordOffset, recordOffset + 2000),
              submissionIds: submissionBatch.map((submission) => submission.id),
              context: 'form-submissions',
            }),
          });
          if (!response.ok) throw new Error('Failed to resolve relationship labels');
          Object.assign(labels, (await response.json()).labels || {});
        }
      }
      return labels;
    },
  });

  // email -> { [formId]: { [fieldId]: formattedAnswer } }; newest submission wins per form.
  const linkedAnswerLookup = useMemo(() => {
    const sorted = [...linkedSubmissions].sort(
      (a, b) => new Date(b.created_date || 0) - new Date(a.created_date || 0)
    );
    const map = new Map();
    for (const sub of sorted) {
      const form = linkedFormsById[sub.form_id];
      if (!form) continue;
      const email = normEmail(extractSubmissionEmail(sub, form.fields));
      if (!email) continue;
      if (!map.has(email)) map.set(email, {});
      const byForm = map.get(email);
      if (byForm[sub.form_id]) continue; // keep newest
      const data = sub.submission_data || {};
      const answers = {};
      for (const field of (form.fields || [])) {
        if (!field || !field.id) continue;
        const value = getSubmissionFieldValue(data, field);
        answers[field.id] = isRelationshipDropdownField(field)
          ? formatRelationshipAnswerDisplayValue(field, value, relationshipLabelsByRecordId, data)
          : formatLinkedAnswer(value);
      }
      byForm[sub.form_id] = answers;
    }
    return map;
  }, [linkedFormsById, linkedSubmissions, relationshipLabelsByRecordId]);

  const renderPublicInvoiceFormAnswers = (group, email) => {
    if (loadingReportForms || loadingLinkedSubmissions) return <p className="text-sm">Loading form answers…</p>;
    if (reportFormsError || linkedSubmissionsError) return <p role="alert" className="text-sm text-destructive">Unable to load submitted form answers. Please refresh and try again.</p>;
    return <PublicInvoicePoFormAnswers group={group} email={email} submissions={linkedSubmissions}
      formsById={linkedFormsById} labels={relationshipLabelsByRecordId} />;
  };

  const standardColumns = useMemo(() => ([
    { key: 'std:event', label: 'Event', get: ({ group }) => sampleLabel(group.eventTitle || '', group.eventId) },
    { key: 'std:complex', label: 'Complex Event', get: ({ group }) => (group.isComplexEvent ? 'Yes' : 'No') },
    { key: 'std:eventDate', label: 'Event Date', get: ({ group }) => formatEventDateRange({ startDate: group.eventStartDate, endDate: group.eventEndDate, isComplex: group.isComplexEvent }) },
    { key: 'std:internalRef', label: 'Internal Reference', get: ({ group }) => group.internalReference || '' },
    { key: 'std:bookingGroup', label: 'Booking Group', get: ({ group }) => (group.isGroup ? (group.groupRef || 'Group') : '') },
    { key: 'std:name', label: 'Name', get: ({ a }) => sampleLabel(`${a.attendee_first_name || ''} ${a.attendee_last_name || ''}`.trim(), a.member_id) },
    { key: 'std:email', label: 'Email', get: ({ a }) => a.attendee_email || '' },
    { key: 'std:jobTitle', label: 'Job Title', get: ({ a }) => a.attendee_job_title || '' },
    { key: 'std:designation', label: 'Designation', get: ({ a }) => a.designation || '' },
    { key: 'std:buddy', label: 'Buddy', get: ({ a }) => (a.buddy ? 'Yes' : 'No') },
    { key: 'std:badge', label: 'Badge', get: ({ a }) => (a.badge !== false ? 'Yes' : 'No') },
    { key: 'std:dietary', label: 'Dietary Requirements', get: ({ a }) => formatDietarySelections(a.dietary_selections) },
    { key: 'std:allergies', label: 'Allergies', get: ({ a }) => formatAllergySelections(a.allergy_selections) },
    { key: 'std:accessibility', label: 'Accessibility Needs', get: ({ a }) => formatAccessibilitySelections(a.accessibility_selections) },
    { key: 'std:org', label: 'Organisation', get: ({ a }) => sampleLabel(registrationOrganisationLabel(a, organizations), a.organization_id) },
    { key: 'std:ticketType', label: 'Ticket Type', get: ({ a }) => a.ticket_class_name || '' },
    { key: 'std:trackAccess', label: 'Track Access', get: ({ a }) => a.track_access || '' },
    { key: 'std:dayAccess', label: 'Valid Days', get: ({ a }) => a.day_access || '' },
    { key: 'std:ticketPrice', label: 'Ticket Price', get: ({ a }) => registrationTicketPriceExport(a), summable: true },
    { key: 'std:groupDiscount', label: 'Discount', get: ({ gp, isFirstInGroup }) => {
      if (!isFirstInGroup) return '';
      return registrationDiscountExport(gp);
    }, summable: true },
    { key: 'std:groupTotal', label: 'Total after Discount', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? financialExport(gp.totalAfterDiscount) : ''), summable: true },
    { key: 'std:voucher', label: 'Voucher Amount', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? financialExport(gp.voucherAmount) : ''), summable: true },
    { key: 'std:trainingFund', label: 'Training Fund', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? financialExport(gp.trainingFundAmount) : ''), summable: true },
    { key: 'std:pricePaid', label: 'Price Paid', get: ({ a }) => formatRegistrationPricePaid(a), summable: true },
    { key: 'std:credits', label: 'Credits', get: ({ group, isFirstInGroup }) => (isFirstInGroup ? formatRegistrationCreditsExport(group.credits) : ''), summable: true },
    { key: 'std:discountCode', label: 'Discount Code', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? (gp.discountCode || '') : '') },
    { key: 'std:accountAmount', label: 'Account Amount', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? financialExport(gp.accountAmount) : ''), summable: true },
    { key: 'std:paymentMethod', label: 'Payment Method', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? paymentMethodLabel(gp.paymentMethod) : '') },
    { key: 'std:poNumber', label: 'PO Number', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? (gp.purchaseOrderNumber || '') : '') },
    { key: 'std:poToFollow', label: 'PO To Follow', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? (gp.poToFollow ? 'Yes' : 'No') : '') },
    { key: 'std:stripe', label: 'Stripe Payment', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? (gp.stripePaymentIntentId ? 'Yes' : 'No') : '') },
    { key: 'std:xero', label: 'Invoice', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? reportInvoiceExport(gp) : '') },
    { key: 'std:bookingRef', label: 'Booking Reference', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? (gp.bookingReference || '') : '') },
    { key: 'std:status', label: 'Status', get: ({ a }) => a.status || '' },
    { key: 'std:date', label: 'Date', get: ({ a }) => (a.created_at ? format(parseISO(a.created_at), 'yyyy-MM-dd HH:mm') : '') },
    { key: 'std:guest', label: 'Guest Booking', get: ({ a }) => (a.is_guest_booking ? 'Yes' : 'No') },
    { key: 'std:consent', label: 'Third-party Consent', get: ({ a }) => (a.third_party_consent === true ? 'Yes' : a.third_party_consent === false ? 'No' : '') },
    { key: 'std:attendanceStatus', label: 'Attendance Status', get: ({ a }) => attendanceStatusLabel(a.attendance_status) },
    { key: 'std:attendanceDuration', label: 'Attendance Duration (mins)', get: ({ a }) => (a.attendance_duration_minutes != null ? a.attendance_duration_minutes : '') },
    { key: 'std:attendanceThreshold', label: 'Attendance Threshold (mins)', get: ({ a }) => (a.attendance_threshold_minutes != null ? a.attendance_threshold_minutes : '') },
    { key: 'std:attendanceTargets', label: 'Attendance Target Detail', get: ({ a }) => (a.attendance_details || []).map(formatAttendanceDetail).join('; ') },
    { key: 'std:attendanceSessions', label: 'Session Attendance Detail', get: ({ a }) => (a.attendance_details || []).filter((d) => d.target_type === 'complex_event_session').map(formatAttendanceDetail).join('; ') },
    { key: 'std:attendanceAgenda', label: 'Agenda Attendance Detail', get: ({ a }) => (a.attendance_details || []).filter((d) => d.target_type === 'agenda_item').map(formatAttendanceDetail).join('; ') },
    { key: 'std:attendanceProviders', label: 'Attendance Provider(s)', get: ({ a }) => [...new Set((a.attendance_details || []).map((d) => d.provider).filter(Boolean))].join(', ') },
    { key: 'std:attended', label: 'Attended (legacy)', get: ({ a }) => (a.attended === true ? 'Yes' : a.attended === false ? 'No' : '') },
    { key: 'std:zoomJoin', label: 'Zoom Join Time', get: ({ a }) => (a.zoom_join_time ? format(parseISO(a.zoom_join_time), 'yyyy-MM-dd HH:mm:ss') : '') },
    { key: 'std:zoomLeave', label: 'Zoom Leave Time', get: ({ a }) => (a.zoom_leave_time ? format(parseISO(a.zoom_leave_time), 'yyyy-MM-dd HH:mm:ss') : '') },
    { key: 'std:zoomDuration', label: 'Zoom Duration (mins)', get: ({ a }) => (a.zoom_duration_minutes != null ? a.zoom_duration_minutes : '') },
    { key: 'std:sessions', label: 'Sessions Attended', get: ({ a }) => (a.attendance_by_session ? a.attendance_by_session.filter((s) => s.attended).length + '/' + a.attendance_by_session.length : '') },
  ]), [organizations, sampleLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  const linkedColumnsByForm = useMemo(() => {
    return linkedForms.map((form) => {
      const fields = (Array.isArray(form.fields) ? form.fields : []).filter((f) => f && f.id);
      return {
        formId: form.id,
        formName: form.name || 'Form',
        columns: fields.map((field) => ({
          key: `form:${form.id}:${field.id}`,
          label: field.label || field.id,
          get: ({ a }) => {
            const email = normEmail(a.attendee_email);
            if (!email) return '';
            const byForm = linkedAnswerLookup.get(email);
            const answers = byForm && byForm[form.id];
            return (answers && answers[field.id]) || '';
          },
        })),
      };
    });
  }, [linkedForms, linkedAnswerLookup]);

  const allColumnKeys = useMemo(() => {
    const keys = standardColumns.map((c) => c.key);
    for (const grp of linkedColumnsByForm) for (const c of grp.columns) keys.push(c.key);
    return keys;
  }, [standardColumns, linkedColumnsByForm]);

  // Default new columns to selected (preserving any user deselections) and drop
  // columns that no longer exist after the report scope changes.
  useEffect(() => {
    const current = new Set(allColumnKeys);
    // Capture before scheduling the state update: React may defer functional
    // updaters until after the ref below has advanced to the current keys.
    const previouslyKnown = knownColumnKeysRef.current;
    setSelectedColumnKeys((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const k of current) {
        if (!previouslyKnown.has(k)) { next.add(k); changed = true; }
      }
      for (const k of Array.from(next)) {
        if (!current.has(k)) { next.delete(k); changed = true; }
      }
      return changed ? next : prev;
    });
    knownColumnKeysRef.current = current;
  }, [allColumnKeys]);

  const toggleColumn = (key) => {
    setSelectedColumnKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const filteredSummary = useMemo(() => {
    let totalVoucher = 0;
    let totalTrainingFund = 0;
    let totalDiscount = 0;
    let hasRecordedDiscount = false;
    let totalTicketPrice = 0;
    let totalFooterDiscount = 0;
    let totalAfterDiscount = 0;
    let totalPricePaid = 0;
    const hasPendingAllocation = filteredGroups.some(group => group.attendees.some(a => a.price_paid_status === 'proposal_pending'));
    const creditsSummary = summarizeRegistrationCredits(filteredGroups);
    let hasUnavailableTicketTotal = false;
    let hasUnavailableDiscount = false;
    let hasUnavailableVoucher = false;
    let hasUnavailableFund = false;
    let hasUnavailableAfterDiscount = false;
    let hasUnavailablePricePaid = false;
    let hasUnavailableStripe = false;
    let hasUnavailableDiscountTotal = false;
    let totalStripePayments = 0;
    const countByMethod = {};
    for (const group of filteredGroups) {
      const gp = group.groupPayment;
      const cost = financialAmount(gp.totalCost);
      const codeDiscount = financialAmount(gp.codeDiscount);
      const voucher = financialAmount(gp.voucherAmount);
      const fund = financialAmount(gp.trainingFundAmount);
      const discountPresentation = registrationDiscountPresentation(gp);
      if (voucher === null) hasUnavailableVoucher = true;
      else totalVoucher += voucher;
      if (fund === null) hasUnavailableFund = true;
      else totalTrainingFund += fund;
      if (discountPresentation.partial) hasUnavailableDiscountTotal = true;
      if (discountPresentation.amount !== null) {
        totalDiscount += discountPresentation.amount;
        hasRecordedDiscount = true;
      }
      if (discountPresentation.amount === null) {
        hasUnavailableDiscount = true;
      } else {
        totalFooterDiscount += Math.round(Math.abs(discountPresentation.amount) * 100) / 100;
      }
      const afterDiscount = financialAmount(gp.totalAfterDiscount);
      if (afterDiscount === null) hasUnavailableAfterDiscount = true;
      else totalAfterDiscount += afterDiscount;
      for (const attendee of group.attendees) {
        const ticketAmount = registrationTicketPricePresentation(attendee).amount;
        if (ticketAmount === null) hasUnavailableTicketTotal = true;
        else totalTicketPrice += Math.round(ticketAmount * 100) / 100;
        if (['net', 'proposal_attributed'].includes(attendee.price_paid_status) && attendee.price_paid != null && Number.isFinite(Number(attendee.price_paid))) {
          totalPricePaid += Number(attendee.price_paid);
        } else if (attendee.price_paid == null) {
          hasUnavailablePricePaid = true;
        }
      }
      if (gp.paymentMethod === 'card' || gp.stripePaymentIntentId) {
        if (cost === null || codeDiscount === null) hasUnavailableStripe = true;
        else totalStripePayments += cost - codeDiscount;
      }
      const method = gp.paymentMethod || 'unknown';
      countByMethod[method] = (countByMethod[method] || 0) + 1;
    }
    return {
      totalBookings: totalAttendees,
      totalGroups: filteredGroups.length,
      ...summarizeRegistrationRevenue(filteredGroups),
      totalVoucher,
      totalTrainingFund,
      totalDiscount,
      hasRecordedDiscount,
      totalTicketPrice,
      totalFooterDiscount,
      totalAfterDiscount,
      totalPricePaid,
      hasPendingAllocation,
      creditsSummary,
      hasUnavailableTicketTotal,
      hasUnavailableDiscount,
      hasUnavailableVoucher,
      hasUnavailableFund,
      hasUnavailableAfterDiscount,
      hasUnavailablePricePaid,
      hasUnavailableStripe,
      hasUnavailableDiscountTotal,
      totalStripePayments,
      countByMethod,
    };
  }, [filteredGroups, totalAttendees]);

  const totalPages = Math.ceil(filteredGroups.length / ITEMS_PER_PAGE);
  const paginatedGroups = filteredGroups.slice(
    (currentPage - 1) * ITEMS_PER_PAGE,
    currentPage * ITEMS_PER_PAGE
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, consentFilter, attendanceFilter]);

  const handleExportCSV = () => {
    if (filteredGroups.length === 0) return;
    setShowColumnChooser(true);
  };

  const runExport = () => {
    if (filteredGroups.length === 0) return;

    const orderedColumns = [];
    for (const c of standardColumns) {
      if (selectedColumnKeys.has(c.key)) orderedColumns.push(c);
    }
    for (const grp of linkedColumnsByForm) {
      for (const c of grp.columns) {
        if (selectedColumnKeys.has(c.key)) orderedColumns.push(c);
      }
    }
    if (orderedColumns.length === 0) return;

    const headers = orderedColumns.map(c => c.label);

    const rows = [];
    for (const group of filteredGroups) {
      const gp = group.groupPayment || {};
      group.attendees.forEach((a, idx) => {
        const ctx = { group, a, gp, isFirstInGroup: idx === 0 };
        rows.push(orderedColumns.map(c => {
          const v = c.get(ctx);
          return v == null ? '' : v;
        }));
      });
    }

    const totalsRow = buildFinancialTotalsRow(orderedColumns, rows);
    const csvRows = totalsRow ? [headers, ...rows, totalsRow] : [headers, ...rows];
    const csvContent = csvRows
      .map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const datePart = format(new Date(), 'yyyy-MM-dd');
    link.download = `registration_report_${datePart}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    setShowColumnChooser(false);
  };

  const handleCancelClick = (attendee) => {
    setCancelTarget(attendee);
    setCancelReason("");
    setShowCancelDialog(true);
  };

  const handleCancelSubmit = async () => {
    if (!cancelTarget?.id) return;
    setSubmittingCancel(true);
    try {
      const response = await fetch('/api/booking-cancellation-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          booking_ids: [cancelTarget.id],
          request_type: 'individual',
          reason: cancelReason.trim() || null,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to submit cancellation request');
      }
      toast.success('Cancellation request submitted');
      setShowCancelDialog(false);
      setCancelTarget(null);
      queryClient.invalidateQueries({ queryKey: ['event-registration-report', appliedFilters] });
    } catch (error) {
      toast.error(error.message || 'Failed to submit cancellation request');
    } finally {
      setSubmittingCancel(false);
    }
  };

  const handleTransferClick = (attendee) => {
    const isGuest = attendee.is_guest_booking || (!attendee.organization_id && !attendee.member_id);
    setTransferTarget(attendee);
    setTransferIsPublic(isGuest);
    setShowTransferDialog(true);
  };

  const handleTransferSuccess = () => {
    queryClient.invalidateQueries({ queryKey: ['event-registration-report', appliedFilters] });
  };

  const [syncingAttendance, setSyncingAttendance] = useState(false);
  const [invoiceRecoveryTarget, setInvoiceRecoveryTarget] = useState(null);

  const hasZoomForSelectedEvents = reportData?.hasZoomForSelectedEvents || false;
  const anyGroupHasZoom = bookingGroups.some(g => g.hasZoom);
  // Backwards-compatible flags: the API now reports Teams bindings even
  // before an attendance_target exists, so first manual sync is available.
  const hasTeamsForSelectedEvents = Boolean(
    reportData?.hasTeamsForSelectedEvents
    || reportData?.has_teams_for_selected_events
    || (reportData?.events || []).some((event) => event.has_teams || event.hasTeams || event.has_teams_binding)
  );
  const anyGroupHasTeams = bookingGroups.some(g => g.hasTeams || g.has_teams || g.hasTeamsBinding);
  const hasAttendanceForSelectedEvents = reportData?.hasAttendanceForSelectedEvents || false;
  const anyGroupHasAttendance = bookingGroups.some(g => g.hasAttendance);
  const showAttendanceColumn = hasAttendanceForSelectedEvents || anyGroupHasAttendance;

  const handleSyncAttendance = async () => {
    if (!appliedFilters) return;
    setSyncingAttendance(true);
    try {
      const providerByEventId = new Map();
      const addProvider = (eventId, provider) => {
        if (!eventId) return;
        if (!providerByEventId.has(eventId)) providerByEventId.set(eventId, new Set());
        providerByEventId.get(eventId).add(provider);
      };
      for (const group of bookingGroups) {
        if (group.hasZoom) addProvider(group.eventId, 'zoom');
        if (group.hasTeams) addProvider(group.eventId, 'teams');
      }
      for (const event of reportData?.events || []) {
        if (event.has_zoom) addProvider(event.id, 'zoom');
        if (event.has_teams || event.hasTeams || event.has_teams_binding) addProvider(event.id, 'teams');
      }
      for (const eventId of reportData?.teamsEventIds || reportData?.teams_event_ids || []) {
        addProvider(eventId, 'teams');
      }
      if (providerByEventId.size === 0) {
        toast.error('No Zoom or Teams attendance targets found in current selection');
        return;
      }

      let totalParticipants = 0;
      let totalMatched = 0;
      let totalUnmatched = 0;
      let errors = [];
      let pending = 0;
      for (const [eventId, providers] of providerByEventId) {
        const event = (reportData?.events || []).find((item) => item.id === eventId) || { id: eventId, title: 'Event' };
        for (const provider of providers) {
        try {
          const response = await fetch(provider === 'teams' ? '/api/teams/sync-attendance' : '/api/zoom/sync-attendance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ eventId: event.id }),
          });
          const data = await response.json();
          const responsePending = responseHasPendingSync(data, response.status);
          if (responsePending) {
            pending += Number(data.pendingCount) || Number(data.targetCount) || 1;
            // A single-target adapter uses `error` to explain report delay;
            // that is pending work, not a manual-sync failure.
            errors.push(...responseErrors({ ...data, error: null }));
          } else if (response.ok && data.success) {
            totalParticipants += data.participantCount || 0;
            totalMatched += data.matchedCount || 0;
            totalUnmatched += data.unmatchedParticipantCount || 0;
            const aggregateErrors = responseErrors(data);
            if (aggregateErrors.length > 0) errors.push(...aggregateErrors);
            else if (Number(data.failedCount) > 0) {
              errors.push(`${event.title} (${provider === 'teams' ? 'Teams' : 'Zoom'}): ${data.failedCount} target${data.failedCount === 1 ? '' : 's'} failed`);
            }
          } else {
            const details = responseErrors(data, 'Unknown error');
            errors.push(...details.map((detail) => `${event.title} (${provider === 'teams' ? 'Teams' : 'Zoom'}): ${detail}`));
          }
        } catch (err) {
          errors.push(`${event.title} (${provider === 'teams' ? 'Teams' : 'Zoom'}): ${err.message}`);
        }
        }
      }

      const summary = attendanceSyncMessage({
        participants: totalParticipants,
        matched: totalMatched,
        pending,
        errors,
        unmatched: totalUnmatched,
      });
      toast[summary.level](summary.message);

      queryClient.invalidateQueries({ queryKey: ['event-registration-report', appliedFilters] });
      queryClient.invalidateQueries({ queryKey: ['zoom-attendance-links'] });
    } catch (error) {
      toast.error(error.message || 'Failed to sync attendance');
    } finally {
      setSyncingAttendance(false);
    }
  };

  const renderAttendanceCell = (attendee) => {
    const status = attendee.attendance_status;
    const details = Array.isArray(attendee.attendance_details) ? attendee.attendance_details : [];
    const duration = formatAttendanceMinutes(attendee.attendance_duration_minutes);
    const statusStyle = {
      attended: { icon: Check, className: 'text-green-600' },
      below_threshold: { icon: Clock, className: 'text-warning' },
      pending: { icon: Clock, className: 'text-muted-foreground' },
      sync_failed: { icon: XCircle, className: 'text-destructive' },
      unmatched: { icon: Users, className: 'text-warning' },
      absent: { icon: X, className: 'text-muted-foreground' },
      mixed: { icon: Layers, className: 'text-warning' },
    }[status];

    if (statusStyle) {
      const StatusIcon = statusStyle.icon;
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <div className={`flex items-center gap-1 ${statusStyle.className}`}>
              <StatusIcon className="w-4 h-4" />
              <span className="text-xs">
                {attendanceStatusLabel(status)}
                {duration && status !== 'pending' && status !== 'sync_failed' ? ` (${duration})` : ''}
              </span>
            </div>
          </TooltipTrigger>
          <TooltipContent className="max-w-sm">
            <div className="text-xs space-y-1">
              {details.length ? details.map((detail) => (
                <div key={detail.attendance_target_id}>
                  <div className="font-medium">
                    {detail.target_title || (detail.target_type === 'agenda_item' ? 'Agenda item' : detail.target_type === 'complex_event_session' ? 'Session' : 'Event')}
                  </div>
                  <div>
                    {detail.provider === 'in_person' ? (
                      <>
                        {attendanceStatusLabel(detail.status)}
                        {(detail.checked_in_at || detail.joined_at)
                          ? ` · Checked in ${formatCheckInTimestamp(detail.checked_in_at || detail.joined_at)}`
                          : ' · Not checked in'}
                        {' · In-person check-in'}
                      </>
                    ) : (
                      <>
                        {attendanceStatusLabel(detail.status)}
                        {' · '}{formatAttendanceMinutes(detail.duration_minutes || 0)}
                        {' / '}{formatAttendanceMinutes(detail.threshold_minutes || 0)} threshold
                        {detail.provider ? ` · ${detail.provider}` : ''}
                      </>
                    )}
                  </div>
                  {detail.sync_error_message && <div className="text-destructive">{detail.sync_error_message}</div>}
                </div>
              )) : <div>Attendance outcome has not been created yet.</div>}
            </div>
          </TooltipContent>
        </Tooltip>
      );
    }
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <div className="flex items-center gap-1">
            <X className="w-4 h-4 text-muted-foreground" />
            <span className="text-xs text-muted-foreground">Not tracked</span>
          </div>
        </TooltipTrigger>
        <TooltipContent>
          <div className="text-xs">No provider-neutral attendance target applies to this booking.</div>
        </TooltipContent>
      </Tooltip>
    );
  };

  const renderActionIcons = (attendee, group) => {
    const isCancelled = attendee.status === 'cancelled';
    const cpdIdentity = cpdRegistrationIdentity(attendee, group);
    return (
      <div className="flex items-center gap-0.5 mr-1">
        {(attendee.member_id || attendee.linked_member_id) ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Link to={getMemberDetailUrl(attendee.member_id || attendee.linked_member_id)} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`View linked member profile for ${attendee.attendee_first_name || "attendee"}`}
                onClick={event => event.stopPropagation()} data-testid={`linked-member-${attendee.id}`}>
                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </TooltipTrigger>
            <TooltipContent>Linked member · View profile</TooltipContent>
          </Tooltip>
        ) : canCreateGuestMember && (attendee.is_guest_booking || !attendee.organization_id) && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button type="button" size="icon" variant="ghost" className="h-7 w-7"
                aria-label={`Create member from guest registration for ${attendee.attendee_first_name || "attendee"}`}
                data-testid={`create-member-${attendee.id}`}
                onClick={event => {
                  event.stopPropagation();
                  if (!guestMemberTarget) setGuestMemberTarget({
                    bookingId: attendee.id,
                    isComplex: group.bookingSource === "complex_event_booking",
                  });
                }}>
                <ContactRound className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Review guest and create member</TooltipContent>
          </Tooltip>
        )}
        <div className="flex items-center gap-0.5" style={{ visibility: isCancelled ? 'hidden' : 'visible' }}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                aria-label="Request cancellation"
                onClick={(e) => { e.stopPropagation(); handleCancelClick(attendee); }}
                data-testid={`button-cancel-${attendee.id}`}
              >
                <XCircle className="w-3.5 h-3.5 text-destructive" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Request cancellation</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={(e) => { e.stopPropagation(); handleTransferClick(attendee); }}
                data-testid={`button-transfer-${attendee.id}`}
                aria-label="Request transfer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-muted-foreground" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Request transfer</TooltipContent>
          </Tooltip>
        </div>
        {canReprocessCpd && <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" size="icon" variant="ghost" className="h-7 w-7"
              onClick={event => { event.stopPropagation(); openSelectedCpd([cpdIdentity]); }}
              aria-label="Reprocess CPD points…" data-testid={`reprocess-cpd-${cpdIdentity.booking_source}-${attendee.id}`}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger><TooltipContent>Reprocess CPD points…</TooltipContent>
        </Tooltip>}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              onClick={(e) => {
                e.stopPropagation();
                setCertificateTarget({
                  attendee,
                  bookingSource: group.bookingSource === 'complex_event_booking' ? 'complex' : 'standard',
                });
              }}
              data-testid={`button-cpd-certificate-${attendee.id}`}
              aria-label={`CPD certificate for ${`${attendee.attendee_first_name || ''} ${attendee.attendee_last_name || ''}`.trim() || 'attendee'}`}
            >
              <FileBadge className="w-3.5 h-3.5 text-muted-foreground" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Preview or email CPD certificate</TooltipContent>
        </Tooltip>
        <RegistrantSurveyEmailAction identity={cpdIdentity} attendee={attendee} />
      </div>
    );
  };

  const selectionRegistration = (attendee, group) => ({
        ...cpdRegistrationIdentity(attendee, group), attendee_name: `${attendee.attendee_first_name || ""} ${attendee.attendee_last_name || ""}`.trim(),
        attendee_email: attendee.attendee_email, event_title: group.eventTitle || attendee.event_title || "Event",
        status: attendee.status,
  });
  const selectionAvailable = canReprocessCpd && !!appliedFilters && !!reportData
    && !isLoading && !isFetching && !reportError;
  // Use the complete filtered groups, never the paginated slice or event list.
  const matchingRegistrations = new Map();
  if (selectionAvailable) {
    for (const group of filteredGroups) {
      for (const attendee of group.attendees) {
        const registration = selectionRegistration(attendee, group);
        matchingRegistrations.set(cpdRegistrationKey(registration), registration);
      }
    }
  }
  const matchingSelectedCount = [...matchingRegistrations.keys()].filter(key => !!cpdSelection[key]).length;
  const hiddenSelectedCount = selectedCpdRegistrations.length - matchingSelectedCount;
  const selectFilteredRegistrations = (checked) => {
    if (!selectionAvailable) return;
    setCpdSelection(previous => {
      const next = { ...previous };
      for (const [key, registration] of matchingRegistrations) {
        if (checked) next[key] = registration;
        else delete next[key];
      }
      return next;
    });
  };

  const renderSelection = (attendee, group) => {
    const identity = selectionRegistration(attendee, group);
    return <Checkbox checked={!!cpdSelection[cpdRegistrationKey(identity)]}
      disabled={!selectionAvailable}
      onCheckedChange={checked => { if (selectionAvailable) toggleCpdRegistration(identity, checked === true); }}
      onClick={event => event.stopPropagation()}
      aria-label={`Select ${attendee.attendee_first_name || "attendee"} for bulk actions`}
      data-testid={`select-cpd-${identity.booking_source}-${attendee.id}`} />;
  };

  const bulkToolbar = canReprocessCpd && <div className="mb-3 rounded-md border bg-background p-3 space-y-2" aria-label="Bulk registration actions">
    <p className="text-sm font-medium">{selectedCpdRegistrations.length} selected registrations in total{hiddenSelectedCount > 0 && ` (${hiddenSelectedCount} outside current filters)`}</p>
    <p className="text-sm">{matchingRegistrations.size} matching registrations · {matchingSelectedCount} selected in filtered results</p>
    <p className="text-xs text-muted-foreground">Select all and Clear all apply to all filtered results across pages. Selections outside the current filters are unchanged.</p>
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={!selectionAvailable || matchingRegistrations.size === matchingSelectedCount} onClick={() => selectFilteredRegistrations(true)}>Select all</Button>
      <Button variant="outline" disabled={!selectionAvailable || !matchingSelectedCount} onClick={() => selectFilteredRegistrations(false)}>Clear all</Button>
    </div>
    <p className="text-xs text-muted-foreground">Selection includes other pages and rows hidden by filters. Actions apply only to your selected registrations.</p>
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={!selectedCpdRegistrations.length} onClick={() => openSelectedCpd(selectedCpdRegistrations)} data-testid="reprocess-cpd-selected">Reprocess CPD points</Button>
      <Button variant="outline" disabled={!selectedCpdRegistrations.length} onClick={() => setBulkAction({ action: "cancel", registrations: selectedCpdRegistrations })}>Request cancellation</Button>
      <Button variant="outline" disabled={!selectedCpdRegistrations.length} onClick={() => setBulkAction({ action: "certificate", registrations: selectedCpdRegistrations })}>Preview or email CPD certificate</Button>
      <Button variant="outline" disabled={!selectedCpdRegistrations.length} onClick={() => setBulkAction({ action: "survey", registrations: selectedCpdRegistrations })}>Send survey invitation</Button>
    </div>
  </div>;

  if (!accessChecked) {
    return (
      <div className="flex items-center justify-center h-64" data-testid="loading-access">
        <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-full">
      {accessChecked && isAdmin && <EventFunnelInvoiceIssues scope={memberInfo?.tenant_id} />}
      {canReprocessCpd && <Card data-testid="cpd-replay-toolbar">
        <CardHeader className="pb-3"><CardTitle className="text-base">Reprocess CPD points</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">Recover missing awards for a whole event below, or use the bulk actions above the registrations table for selected attendees.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 space-y-1 text-sm">
              <span>All registrations for one explicit event</span>
              <TypeAheadInput
                value={cpdEventSearch}
                onChange={value => { setCpdEventSearch(value); setCpdEventChoice(""); }}
                onSelect={item => { setCpdEventSearch(item.label); setCpdEventChoice(item.value); }}
                suggestions={cpdEventSuggestions}
                placeholder="Type an event name or date…"
                data-testid="cpd-all-event-choice"
                renderItem={item => <span>{item.label}</span>}
              />
              <span className="block text-xs text-muted-foreground">Select a search result. This choice is independent of report filters.</span>
            </label>
            <Button type="button" variant="outline" disabled={!cpdEventChoice} data-testid="reprocess-cpd-all-event" onClick={() => {
              const [event_type, event_id] = cpdEventChoice.split(":");
              const event = eventsForTypeAhead.find(item => item.id === event_id && (item.source === "complex_event" ? "complex" : "simple") === event_type);
              if (!event) return;
              setCpdDialog({ scope: { mode: "all_event", event_id, event_type }, scopeLabel: `All registrations · ${cpdEventSuggestions.find(item => item.value === cpdEventChoice)?.label || event.title}` });
            }}>Preview all event registrations</Button>
          </div>
          <p className="text-xs text-muted-foreground">All-event preview includes all server-side registrations, including those hidden by filters or pagination. It does not use the selected rows.</p>
          {cpdReplayHistory.replays.length > 0 && <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 space-y-1 text-sm">
              <span>Reopen recent processing results</span>
              <select className="block h-10 w-full rounded-md border bg-background px-3 text-sm" value={cpdReplayChoice} data-testid="cpd-reopen-results" onChange={event => setCpdReplayChoice(event.target.value)}>
                <option value="">Choose a previous reprocessing request</option>
                {cpdReplayHistory.replays.map(replay => <option key={replay.replay_id} value={replay.replay_id}>{new Date(replay.created_at).toLocaleString()} · {replay.reason} · {replay.replay_id}</option>)}
              </select>
            </label>
            <Button type="button" variant="outline" disabled={!cpdReplayChoice} onClick={() => setCpdDialog({ replayId: cpdReplayChoice })}>Open results</Button>
          </div>}
        </CardContent>
      </Card>}
      {cpdReplayAccessError && ![401, 403].includes(cpdReplayAccessError.status) && <p role="alert" className="text-sm text-destructive">CPD reprocessing controls are unavailable: {cpdReplayAccessError.message}</p>}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Event Registration Report</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Set filters below and generate a report to view registration details and payment breakdowns
          </p>
        </div>
        {reportGenerated && (
          <div className="flex items-center gap-2 flex-wrap">
            {(hasZoomForSelectedEvents || anyGroupHasZoom || hasTeamsForSelectedEvents || anyGroupHasTeams) && (
              <Button
                variant="outline"
                className="gap-2"
                onClick={handleSyncAttendance}
                disabled={syncingAttendance}
                data-testid="button-sync-attendance"
              >
                {syncingAttendance ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                Sync Attendance
              </Button>
            )}
            {filteredGroups.length > 0 && (
              <Button
                variant="outline"
                className="gap-2"
                onClick={handleExportCSV}
                disabled={relationshipLabelsLoading}
                data-testid="button-export-csv"
              >
                {relationshipLabelsLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                Export CSV
              </Button>
            )}
          </div>
        )}
      </div>

      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="text-base flex items-center gap-2">
            <Filter className="w-4 h-4" />
            Report Filters
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Leave event filters blank to search all events, including past events unless date filters narrow the scope.
            Name and Email are optional and search attendees, bookers and recorded purchasers. When both are entered, both must match the same person.
            Matching bookings retain their group. Results default to active registrations; choose All statuses to include cancelled registrations.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="registration-name" className="text-sm font-medium mb-1.5 block">Name</label>
              <Input id="registration-name" data-testid="input-filter-name" value={filterName} onChange={e => setFilterName(e.target.value)} placeholder="Full or partial name" />
            </div>
            <div>
              <label htmlFor="registration-email" className="text-sm font-medium mb-1.5 block">Email</label>
              <Input id="registration-email" data-testid="input-filter-email" value={filterEmail} onChange={e => setFilterEmail(e.target.value)} placeholder="Full or partial email" />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="text-sm font-medium mb-1.5 block">Event Name</label>
              <TypeAheadInput
                placeholder="Search by event name..."
                value={filterEventName}
                onChange={handleEventNameChange}
                onSelect={handleEventNameSelect}
                suggestions={eventNameSuggestions}
                data-testid="input-filter-event-name"
                renderItem={(item) => (
                  <div>
                    <div className="font-medium truncate flex items-center gap-1">
                      {item.isComplex && <Layers className="w-3 h-3 text-muted-foreground flex-shrink-0" />}
                      {item.label}
                    </div>
                    {item.startDate && (
                      <div className="text-xs text-muted-foreground">
                        {format(parseISO(item.startDate), 'dd MMM yyyy')}
                        {item.internalRef ? ` \u00B7 ${item.internalRef}` : ''}
                        {item.isComplex ? ' \u00B7 Complex' : ''}
                      </div>
                    )}
                  </div>
                )}
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Internal Reference</label>
              <TypeAheadInput
                placeholder="Search by reference..."
                value={filterInternalRef}
                onChange={setFilterInternalRef}
                suggestions={internalRefSuggestions}
                icon={Hash}
                data-testid="input-filter-internal-ref"
                renderItem={(item) => (
                  <div>
                    <div className="font-medium truncate">{item.label}</div>
                    <div className="text-xs text-muted-foreground truncate">{item.title}</div>
                  </div>
                )}
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Booking Date From</label>
              <Input
                type="date"
                value={filterDateFrom}
                onChange={(e) => setFilterDateFrom(e.target.value)}
                data-testid="input-filter-date-from"
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Booking Date To</label>
              <Input
                type="date"
                value={filterDateTo}
                onChange={(e) => setFilterDateTo(e.target.value)}
                data-testid="input-filter-date-to"
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Event Date From</label>
              <Input
                type="date"
                value={filterEventDateFrom}
                onChange={(e) => setFilterEventDateFrom(e.target.value)}
                data-testid="input-filter-event-date-from"
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Event Date To</label>
              <Input
                type="date"
                value={filterEventDateTo}
                onChange={(e) => setFilterEventDateTo(e.target.value)}
                data-testid="input-filter-event-date-to"
              />
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              onClick={handleGenerateReport}
              className="gap-2"
              data-testid="button-generate-report"
            >
              {isFetching && <Loader2 className="w-4 h-4 animate-spin" />}
              Generate Report
            </Button>
            {(hasActiveFilters || reportGenerated) && (
              <Button
                variant="outline"
                onClick={handleClearFilters}
                data-testid="button-clear-filters"
              >
                Clear Filters
              </Button>
            )}
            {!hasActiveFilters && !reportGenerated && (
              <span className="text-sm text-muted-foreground">
                Leave all filters empty and click Generate Report to show all bookings
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {isLoading && (
        <div className="flex items-center justify-center h-32" data-testid="loading-data">
          <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {reportGenerated && !isFetching && !reportError && distinctEvents.length > 0 && (
        <Card data-testid="card-event-details">
          <CardContent className="pt-4 pb-4">
            {distinctEvents.length === 1 ? (
              <div>
                <div className="flex items-center gap-2">
                  {distinctEvents[0].isComplex && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Layers className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                      </TooltipTrigger>
                      <TooltipContent>Complex event</TooltipContent>
                    </Tooltip>
                  )}
                  <h2 className="text-lg font-semibold" data-testid={`text-event-title-${distinctEvents[0].eventId}`}>
                    {distinctEvents[0].title || 'Untitled event'}<SampleMark id={distinctEvents[0].eventId} />
                  </h2>
                </div>
                {formatEventDateRange(distinctEvents[0]) && (
                  <p className="text-sm text-muted-foreground mt-1 flex items-center gap-1.5" data-testid={`text-event-date-${distinctEvents[0].eventId}`}>
                    <Calendar className="w-3.5 h-3.5" />
                    {formatEventDateRange(distinctEvents[0])}
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  {distinctEvents.length} events
                </div>
                <div className="space-y-1.5">
                  {distinctEvents.map((event) => (
                    <div
                      key={event.eventId}
                      className="flex items-center justify-between gap-3 flex-wrap"
                      data-testid={`row-event-${event.eventId}`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {event.isComplex && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Layers className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                            </TooltipTrigger>
                            <TooltipContent>Complex event</TooltipContent>
                          </Tooltip>
                        )}
                        <span className="font-medium truncate" data-testid={`text-event-title-${event.eventId}`}>
                          {event.title || 'Untitled event'}<SampleMark id={event.eventId} />
                        </span>
                      </div>
                      {formatEventDateRange(event) && (
                        <span className="text-sm text-muted-foreground flex items-center gap-1.5 flex-shrink-0" data-testid={`text-event-date-${event.eventId}`}>
                          <Calendar className="w-3.5 h-3.5" />
                          {formatEventDateRange(event)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {reportGenerated && !isFetching && !reportError && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
            <Card>
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center gap-2 mb-1">
                  <Users className="w-4 h-4 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">Attendees</span>
                </div>
                <p className="text-xl font-bold" data-testid="text-total-registrations">{filteredSummary.totalBookings || 0}</p>
                {filteredSummary.totalGroups > 0 && filteredSummary.totalGroups !== filteredSummary.totalBookings && (
                  <p className="text-xs text-muted-foreground mt-0.5">{filteredSummary.totalGroups} booking{filteredSummary.totalGroups !== 1 ? 's' : ''}</p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center gap-2 mb-1">
                  <Banknote className="w-4 h-4 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">Total Revenue</span>
                  {filteredSummary.isPartialRevenue && (
                    <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-semibold uppercase tracking-wide border-amber-300 bg-amber-50 text-amber-800" data-testid="badge-revenue-partial">Partial</Badge>
                  )}
                </div>
                <p className={`text-xl font-bold${filteredSummary.isPartialRevenue ? ' text-amber-700' : ''}`} data-testid="text-total-revenue">{filteredSummary.hasUnavailableRevenue ? 'Unavailable' : formatCurrency(filteredSummary.totalRevenue)}</p>
                {filteredSummary.isPartialRevenue && (
                  <p className="text-xs font-medium text-amber-800 mt-1" data-testid="text-revenue-partial">
                    Partial — {registrationRevenueExclusionText(filteredSummary)}.
                  </p>
                )}
                <p className="text-xs text-muted-foreground mt-1">Booking value less confirmed post-booking Credits, not cash received.</p>
                {filteredSummary.hasUnavailableRevenue && (
                  <p className="text-xs text-muted-foreground mt-1" data-testid="text-revenue-incomplete">
                    {filteredSummary.revenueUnavailableReason === 'amount_range'
                      ? 'The total exceeds the supported range.'
                      : `No booking can be counted — ${registrationRevenueExclusionText(filteredSummary)}.`}
                  </p>
                )}
              </CardContent>
            </Card>
            {paymentPolicy?.allowVoucherPayment && <Card>
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center gap-2 mb-1">
                  <Ticket className="w-4 h-4 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">Vouchers Used</span>
                </div>
                <p className="text-xl font-bold" data-testid="text-total-vouchers">{filteredSummary.hasUnavailableVoucher ? 'Unavailable' : formatCurrency(filteredSummary.totalVoucher)}</p>
              </CardContent>
            </Card>}
            {paymentPolicy?.allowTrainingFundPayment && <Card>
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center gap-2 mb-1">
                  <Building2 className="w-4 h-4 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">Training Fund</span>
                </div>
                <p className="text-xl font-bold" data-testid="text-total-fund">{filteredSummary.hasUnavailableFund ? 'Unavailable' : formatCurrency(filteredSummary.totalTrainingFund)}</p>
              </CardContent>
            </Card>}
            <Card>
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center gap-2 mb-1">
                  <Receipt className="w-4 h-4 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">Discounts</span>
                </div>
                <p className="text-xl font-bold" data-testid="text-total-discounts">
                  {!filteredSummary.hasRecordedDiscount && filteredSummary.hasUnavailableDiscountTotal
                    ? 'Unavailable' : formatCurrency(filteredSummary.totalDiscount)}
                  {filteredSummary.hasUnavailableDiscountTotal && <span className="ml-2 text-xs font-normal text-muted-foreground"><FinancialExplanation explanation={PARTIAL_DISCOUNTS_EXPLANATION}>Recorded / partial</FinancialExplanation></span>}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center gap-2 mb-1">
                  <CreditCard className="w-4 h-4 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">Stripe Payments</span>
                </div>
                <p className="text-xl font-bold" data-testid="text-total-stripe">{filteredSummary.hasUnavailableStripe ? 'Unavailable' : formatCurrency(filteredSummary.totalStripePayments)}</p>
              </CardContent>
            </Card>
          </div>

          <ReservedPlaces reservations={reportData?.commercialReservations} onSelect={setReservationAllocationId} />
          <ProposalReservationAttendeesDialog allocationId={reservationAllocationId} open={Boolean(reservationAllocationId)}
            onOpenChange={value => { if (!value) setReservationAllocationId(null); }} />

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0 pb-4">
              <CardTitle className="text-base">
                Registrations
                <span className="block text-xs font-normal text-muted-foreground mt-1">
                  Pale amber rows have no linked member record.
                </span>
                {totalAttendees > 0 && (
                  <span className="text-muted-foreground font-normal text-sm ml-2">
                    ({totalAttendees} attendee{totalAttendees !== 1 ? 's' : ''} in {filteredGroups.length} booking{filteredGroups.length !== 1 ? 's' : ''})
                  </span>
                )}
              </CardTitle>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    placeholder="Search registrations..."
                    className="pl-8 w-[200px]"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    data-testid="input-search"
                  />
                </div>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-[140px]" data-testid="select-status-filter">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active Only</SelectItem>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="cancelled">Cancelled Only</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={consentFilter} onValueChange={setConsentFilter}>
                  <SelectTrigger className="w-[180px]" data-testid="select-consent-filter">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Consent</SelectItem>
                    <SelectItem value="consented">Consented Only</SelectItem>
                    <SelectItem value="not_consented">Not Consented</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={attendanceFilter} onValueChange={setAttendanceFilter}>
                  <SelectTrigger className="w-[220px]" aria-label="Filter by attendance" data-testid="select-attendance-filter">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Attendance</SelectItem>
                    <SelectItem value="attended">Attended Only</SelectItem>
                    <SelectItem value="not_attended">Absent / Below Threshold</SelectItem>
                    <SelectItem value="unconfirmed">Attendance Unconfirmed</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={sortBy} onValueChange={setSortBy}>
                  <SelectTrigger className="w-[160px]" data-testid="select-sort">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="name_asc">Name A-Z</SelectItem>
                    <SelectItem value="name_desc">Name Z-A</SelectItem>
                    <SelectItem value="org_asc">Organisation A-Z</SelectItem>
                    <SelectItem value="total_desc">Total (High-Low)</SelectItem>
                    <SelectItem value="total_asc">Total (Low-High)</SelectItem>
                    <SelectItem value="date_desc">Newest First</SelectItem>
                    <SelectItem value="date_asc">Oldest First</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {bulkToolbar}
              {filteredGroups.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground" data-testid="text-no-registrations">
                  {searchQuery ? 'No bookings match your search' : 'No bookings found for the selected filters'}
                </div>
              ) : (
                <>
                  <div className="registration-report-scroll" role="region" aria-label="Registrations table" tabIndex={0}>
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-left">
                          <th scope="col" data-pinned="selection" className="text-center"><span className="sr-only">Select registrations</span></th>
                          <th scope="col" data-pinned="actions" className="pb-3 pr-1 font-medium text-muted-foreground whitespace-nowrap">Actions</th>
                          <th scope="col" data-pinned="name" className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Name</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Event</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Int. Ref</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Organisation</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap" style={{ maxWidth: '120px' }}>Ticket</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap" style={{ maxWidth: '100px' }}>Tracks</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap text-right">Ticket Price</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap text-right">Discount</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap text-right">
                            <Tooltip>
                              <TooltipTrigger asChild><span className="cursor-help border-b border-dotted">Total after Discount</span></TooltipTrigger>
                              <TooltipContent>Ticket total after discounts, before voucher and training fund credits.</TooltipContent>
                            </Tooltip>
                          </th>
                          {paymentPolicy?.allowVoucherPayment && <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap text-right">
                            <Tooltip>
                              <TooltipTrigger asChild><span className="cursor-help border-b border-dotted">Voucher</span></TooltipTrigger>
                              <TooltipContent>Voucher credit applied after discounts.</TooltipContent>
                            </Tooltip>
                          </th>}
                          {paymentPolicy?.allowTrainingFundPayment && <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap text-right">
                            <Tooltip>
                              <TooltipTrigger asChild><span className="cursor-help border-b border-dotted">Fund</span></TooltipTrigger>
                              <TooltipContent>Training fund credit applied after discounts.</TooltipContent>
                            </Tooltip>
                          </th>}
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap text-right">Price Paid</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap text-right">
                            <Tooltip>
                              <TooltipTrigger asChild><span className="cursor-help border-b border-dotted">Credits</span></TooltipTrigger>
                              <TooltipContent>Post-booking refunds or credit notes. Checkout vouchers, funds and account allocations are excluded.</TooltipContent>
                            </Tooltip>
                          </th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Method</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">PO Number</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Invoice</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Status</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">3rd Party Consent</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Designation</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Buddy</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Badge</th>
                          <th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Dietary &amp; Access</th>
                          {showAttendanceColumn && (
                            <th className="pb-3 font-medium text-muted-foreground whitespace-nowrap">Attendance</th>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedGroups.map((group) => {
                          const gp = group.groupPayment;

                          if (!group.isGroup) {
                            const attendee = group.attendees[0];
                            const orgName = registrationOrganisationName(attendee, organizations);

                            return (
                              <tr key={attendee.id} className={`border-b last:border-0 ${registrationMemberHighlight(attendee)}`} data-testid={`row-booking-${attendee.id}`}>
                                <td data-pinned="selection" className="text-center">{canReprocessCpd && renderSelection(attendee, group)}</td>
                                <td data-pinned="actions" className="py-3 pr-1">
                                  {renderActionIcons(attendee, group)}
                                </td>
                                <td data-pinned="name" className="py-3 pr-3">
                                  <div className="font-medium whitespace-nowrap">
                                    {`${attendee.attendee_first_name || ''} ${attendee.attendee_last_name || ''}`.trim() || 'Unknown'}<SampleMark id={attendee.member_id} />
                                  </div>
                                  <div className="text-xs text-muted-foreground">{attendee.attendee_email}</div>
                                  {renderFlagBadges(attendee)}
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap truncate" style={{ maxWidth: '160px' }} title={group.eventTitle || ''}>
                                  <div className="flex items-center gap-1">
                                    {group.isComplexEvent && (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Layers className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                                        </TooltipTrigger>
                                        <TooltipContent>Complex event</TooltipContent>
                                      </Tooltip>
                                    )}
                                    <span className="truncate">{group.eventTitle || '-'}</span>
                                    <SampleMark id={group.eventId} />
                                  </div>
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap" data-testid={`text-internal-ref-${attendee.id}`}>
                                  {group.internalReference ? (
                                    <span className="text-xs font-mono">{group.internalReference}</span>
                                  ) : '-'}
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap">
                                  {orgName || <span className="italic text-muted-foreground">Not provided</span>}<SampleMark id={attendee.organization_id} />
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap truncate" style={{ maxWidth: '120px' }} title={attendee.ticket_class_name || ''}>{attendee.ticket_class_name || '-'}</td>
                                <td className="py-3 pr-3 whitespace-nowrap truncate" style={{ maxWidth: '140px' }} title={[attendee.track_access, attendee.day_access].filter(Boolean).join(' · ')} data-testid={`text-track-access-${attendee.id}`}>
                                  {attendee.track_access ? (
                                    <span className="text-xs">{attendee.track_access}</span>
                                  ) : '-'}
                                  {attendee.day_access && attendee.day_access !== 'All days' && (
                                    <div className="text-xs text-muted-foreground truncate" data-testid={`text-day-access-${attendee.id}`}>{attendee.day_access}</div>
                                  )}
                                </td>
                                <td className="py-3 pr-3 text-right whitespace-nowrap"><RegistrationTicketPrice attendee={attendee} /></td>
                                <td className="py-3 pr-3 text-right whitespace-nowrap">
                                  <RegistrationDiscount payment={gp} />
                                  {gp.discountCode && <div className="text-xs text-muted-foreground" data-testid={`text-discount-code-${attendee.id}`}>{gp.discountCode}</div>}
                                </td>
                                <td className="py-3 pr-3 text-right whitespace-nowrap font-medium">{formatCurrency(gp.totalAfterDiscount)}</td>
                                {paymentPolicy?.allowVoucherPayment && <td className="py-3 pr-3 text-right whitespace-nowrap">
                                  {gp.voucherAmount == null ? 'Unavailable' : gp.voucherAmount > 0 ? formatCurrency(gp.voucherAmount) : '-'}
                                </td>}
                                {paymentPolicy?.allowTrainingFundPayment && <td className="py-3 pr-3 text-right whitespace-nowrap">
                                  {gp.trainingFundAmount == null ? 'Unavailable' : gp.trainingFundAmount > 0 ? formatCurrency(gp.trainingFundAmount) : '-'}
                                </td>}
                                <td className="py-3 pr-3 text-right whitespace-nowrap" data-testid={`text-price-paid-${attendee.id}`}>
                                  <RegistrationPricePaid attendee={attendee} />
                                </td>
                                <td className="py-3 pr-3 text-right whitespace-nowrap" data-testid={`text-credits-${attendee.id}`}>
                                  <Tooltip>
                                    <TooltipTrigger asChild><span className="cursor-help">{formatRegistrationCredits(group.credits)}</span></TooltipTrigger>
                                    <TooltipContent>
                                      {[formatRegistrationCreditBreakdown(group.credits), formatRegistrationCreditExplanation(group.credits)].filter(Boolean).join(' — ')}
                                    </TooltipContent>
                                  </Tooltip>
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap">
                                  <PaymentMethodBadge method={gp.paymentMethod} />
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap">
                                  {gp.purchaseOrderNumber ? (
                                    <span className="text-xs">{gp.purchaseOrderNumber}</span>
                                  ) : gp.poToFollow ? (
                                    <span className="text-xs italic text-warning">To follow</span>
                                  ) : '-'}
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap">
                                  <ReportInvoice
                                    payment={gp}
                                    groupRef={group.groupRef}
                                    testId={`text-invoice-status-${attendee.id}`}
                                    onInspectInvoice={() => setInvoiceRecoveryTarget({
                                      source: group.bookingSource || (group.isComplexEvent ? 'complex_event_booking' : 'booking'),
                                      reference: group.groupRef || gp.bookingReference || attendee.id,
                                      eventTitle: group.eventTitle,
                                      payment: gp,
                                    })}
                                  />
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap">
                                  <Badge variant={attendee.status === 'confirmed' ? 'default' : attendee.status === 'cancelled' ? 'destructive' : 'secondary'}>
                                    {attendee.status || 'unknown'}
                                  </Badge>
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap" data-testid={`text-consent-${attendee.id}`}>
                                  {attendee.third_party_consent === true ? (
                                    <Badge variant="secondary">Yes</Badge>
                                  ) : attendee.third_party_consent === false ? (
                                    <span className="text-xs text-muted-foreground">No</span>
                                  ) : (
                                    <span className="text-muted-foreground">-</span>
                                  )}
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap">
                                  {renderDesignationCell(attendee, group.eventId)}
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap" data-testid={`cell-buddy-${attendee.id}`}>
                                  {renderBuddyCell(attendee, group.eventId)}
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap" data-testid={`cell-badge-${attendee.id}`}>
                                  {renderBadgeCell(attendee, group.eventId)}
                                </td>
                                <td className="py-3 pr-3 align-top">
                                  {renderOptionsCell(attendee)}
                                </td>
                                {showAttendanceColumn && (
                                  <td className="py-3 whitespace-nowrap" data-testid={`text-attended-${attendee.id}`}>
                                    {group.hasAttendance ? renderAttendanceCell(attendee) : <span className="text-muted-foreground">-</span>}
                                  </td>
                                )}
                              </tr>
                            );
                          }

                          const visibleAttendeeCount = group.attendees.length;
                          const bookerInVisible = !!group.booker && group.attendees.some(a => a.is_booker);
                          const showBookerHeader = !!group.booker && !bookerInVisible;
                          const groupRowCount = visibleAttendeeCount + (showBookerHeader ? 1 : 0);

                          const rows = [];

                          const renderEventCells = (keyAttendeeId) => (
                            <>
                              <td className="py-2 pr-3 whitespace-nowrap truncate" style={{ maxWidth: '160px' }} title={group.eventTitle || ''} rowSpan={groupRowCount}>
                                <div className="flex items-center gap-1">
                                  {group.isComplexEvent && (
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Layers className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                                      </TooltipTrigger>
                                      <TooltipContent>Complex event</TooltipContent>
                                    </Tooltip>
                                  )}
                                  <span className="truncate">{group.eventTitle || '-'}</span>
                                    <SampleMark id={group.eventId} />
                                </div>
                              </td>
                              <td className="py-2 pr-3 whitespace-nowrap" rowSpan={groupRowCount} data-testid={`text-internal-ref-${keyAttendeeId}`}>
                                {group.internalReference ? (
                                  <span className="text-xs font-mono">{group.internalReference}</span>
                                ) : '-'}
                              </td>
                            </>
                          );

                          const renderGroupFinancialCells = (keyAttendeeId) => (
                            <>
                              <td className="py-2 pr-3 text-right whitespace-nowrap" rowSpan={groupRowCount}>
                                <RegistrationDiscount payment={gp} />
                                {gp.discountCode && <div className="text-xs text-muted-foreground" data-testid={`text-discount-code-${keyAttendeeId}`}>{gp.discountCode}</div>}
                              </td>
                              <td className="py-2 pr-3 text-right whitespace-nowrap font-medium" rowSpan={groupRowCount}>
                                {formatCurrency(gp.totalAfterDiscount)}
                              </td>
                              {paymentPolicy?.allowVoucherPayment && <td className="py-2 pr-3 text-right whitespace-nowrap" rowSpan={groupRowCount}>
                                {gp.voucherAmount == null ? 'Unavailable' : gp.voucherAmount > 0 ? formatCurrency(gp.voucherAmount) : '-'}
                              </td>}
                              {paymentPolicy?.allowTrainingFundPayment && <td className="py-2 pr-3 text-right whitespace-nowrap" rowSpan={groupRowCount}>
                                {gp.trainingFundAmount == null ? 'Unavailable' : gp.trainingFundAmount > 0 ? formatCurrency(gp.trainingFundAmount) : '-'}
                              </td>}
                            </>
                          );

                          const renderPaymentDetailCells = (keyAttendeeId) => (
                            <>
                              <td className="py-2 pr-3 whitespace-nowrap" rowSpan={groupRowCount}>
                                <PaymentMethodBadge method={gp.paymentMethod} />
                              </td>
                              <td className="py-2 pr-3 whitespace-nowrap" rowSpan={groupRowCount}>
                                {gp.purchaseOrderNumber ? (
                                  <span className="text-xs">{gp.purchaseOrderNumber}</span>
                                ) : gp.poToFollow ? (
                                  <span className="text-xs italic text-warning">To follow</span>
                                ) : '-'}
                              </td>
                              <td className="py-2 pr-3 whitespace-nowrap" rowSpan={groupRowCount}>
                                <ReportInvoice
                                  payment={gp}
                                  groupRef={group.groupRef}
                                  testId={`text-invoice-status-group-${group.groupRef || keyAttendeeId}`}
                                  onInspectInvoice={() => setInvoiceRecoveryTarget({
                                    source: group.bookingSource || (group.isComplexEvent ? 'complex_event_booking' : 'booking'),
                                    reference: group.groupRef || gp.bookingReference || keyAttendeeId,
                                    eventTitle: group.eventTitle,
                                    payment: gp,
                                  })}
                                />
                              </td>
                            </>
                          );

                          const renderGroupCreditsCell = (keyAttendeeId) => (
                            <td className="py-2 pr-3 text-right whitespace-nowrap" rowSpan={groupRowCount} data-testid={`text-credits-${keyAttendeeId}`}>
                              <Tooltip>
                                <TooltipTrigger asChild><span className="cursor-help">{formatRegistrationCredits(group.credits)}</span></TooltipTrigger>
                                <TooltipContent>
                                  {[formatRegistrationCreditBreakdown(group.credits), formatRegistrationCreditExplanation(group.credits)].filter(Boolean).join(' — ')}
                                </TooltipContent>
                              </Tooltip>
                            </td>
                          );

                          if (showBookerHeader) {
                            const bookerName = `${group.booker.first_name || ''} ${group.booker.last_name || ''}`.trim();
                            const headerKey = group.groupRef || group.attendees[0].id;
                            rows.push(
                              <tr
                                key={`${headerKey}-booker-header`}
                                className="border-t bg-muted/30"
                                style={{ borderTopWidth: '2px' }}
                                data-testid={`row-booker-header-${headerKey}`}
                              >
                                <td data-pinned="selection"></td>
                                <td data-pinned="actions" className="py-2 pr-1"></td>
                                <td data-pinned="name" className="py-2 pr-3">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                                      {group.attendeeCount}
                                    </Badge>
                                    <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                      Booker
                                    </Badge>
                                    <span className="text-xs text-muted-foreground">
                                      Booked by{' '}
                                      <span className="font-medium text-foreground">
                                        {bookerName || 'Unknown'}
                                      </span>
                                      {group.booker.email ? (
                                        <span className="ml-1">({group.booker.email})</span>
                                      ) : null}
                                    </span>
                                  </div>
                                </td>
                                {renderEventCells(headerKey)}
                                <td className="py-2 pr-3"></td>
                                <td className="py-2 pr-3"></td>
                                <td className="py-2 pr-3"></td>
                                <td className="py-2 pr-3 text-right whitespace-nowrap"></td>
                                {renderGroupFinancialCells(headerKey)}
                                <td className="py-2 pr-3 text-right whitespace-nowrap"></td>
                                {renderGroupCreditsCell(headerKey)}
                                {renderPaymentDetailCells(headerKey)}
                                <td className="py-2 pr-3"></td>
                                <td className="py-2 pr-3"></td>
                                <td className="py-2 pr-3"></td>
                                <td className="py-2 pr-3"></td>
                                <td className="py-2 pr-3"></td>
                                <td className="py-2 pr-3"></td>
                                {showAttendanceColumn && <td className="py-2"></td>}
                              </tr>
                            );
                          }

                          group.attendees.forEach((attendee, idx) => {
                            const isFirst = idx === 0;
                            const isLast = idx === group.attendees.length - 1;
                            const isFirstRowInGroup = isFirst && !showBookerHeader;
                            const renderGroupSpannedCells = isFirst && !showBookerHeader;
                            const orgName = registrationOrganisationName(attendee, organizations);

                            rows.push(
                              <tr
                                key={attendee.id}
                                className={`${isLast ? 'border-b' : ''} ${isFirstRowInGroup ? 'border-t' : ''} ${registrationMemberHighlight(attendee)}`}
                                style={isFirstRowInGroup ? { borderTopWidth: '2px' } : undefined}
                                data-testid={`row-booking-${attendee.id}`}
                              >
                                <td data-pinned="selection" className="text-center">{canReprocessCpd && renderSelection(attendee, group)}</td>
                                <td data-pinned="actions" className="py-2 pr-1">
                                  {renderActionIcons(attendee, group)}
                                </td>
                                <td data-pinned="name" className="py-2 pr-3">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    {isFirst && !showBookerHeader && (
                                      <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                                        {group.attendeeCount}
                                      </Badge>
                                    )}
                                    {attendee.is_booker && group.isGroup && (
                                      <Badge variant="outline" className="text-[10px] px-1.5 py-0" data-testid={`badge-booker-${attendee.id}`}>
                                        Booker
                                      </Badge>
                                    )}
                                    <div>
                                      <div className="font-medium whitespace-nowrap">
                                        {`${attendee.attendee_first_name || ''} ${attendee.attendee_last_name || ''}`.trim() || 'Unknown'}<SampleMark id={attendee.member_id} />
                                      </div>
                                      <div className="text-xs text-muted-foreground">{attendee.attendee_email}</div>
                                      {renderFlagBadges(attendee)}
                                    </div>
                                  </div>
                                </td>
                                {renderGroupSpannedCells ? renderEventCells(attendee.id) : null}
                                <td className="py-2 pr-3 whitespace-nowrap">
                                  {orgName || <span className="italic text-muted-foreground">Not provided</span>}<SampleMark id={attendee.organization_id} />
                                </td>
                                <td className="py-2 pr-3 whitespace-nowrap truncate" style={{ maxWidth: '120px' }} title={attendee.ticket_class_name || ''}>{attendee.ticket_class_name || '-'}</td>
                                <td className="py-2 pr-3 whitespace-nowrap truncate" style={{ maxWidth: '140px' }} title={[attendee.track_access, attendee.day_access].filter(Boolean).join(' · ')} data-testid={`text-track-access-${attendee.id}`}>
                                  {attendee.track_access ? (
                                    <span className="text-xs">{attendee.track_access}</span>
                                  ) : '-'}
                                  {attendee.day_access && attendee.day_access !== 'All days' && (
                                    <div className="text-xs text-muted-foreground truncate" data-testid={`text-day-access-${attendee.id}`}>{attendee.day_access}</div>
                                  )}
                                </td>
                                <td className="py-2 pr-3 text-right whitespace-nowrap"><RegistrationTicketPrice attendee={attendee} /></td>
                                {renderGroupSpannedCells ? renderGroupFinancialCells(attendee.id) : null}
                                <td className="py-2 pr-3 text-right whitespace-nowrap" data-testid={`text-price-paid-${attendee.id}`}>
                                  <RegistrationPricePaid attendee={attendee} />
                                </td>
                                {renderGroupSpannedCells ? renderGroupCreditsCell(attendee.id) : null}
                                {renderGroupSpannedCells ? renderPaymentDetailCells(attendee.id) : null}
                                <td className="py-2 pr-3 whitespace-nowrap">
                                  <Badge variant={attendee.status === 'confirmed' ? 'default' : attendee.status === 'cancelled' ? 'destructive' : 'secondary'}>
                                    {attendee.status || 'unknown'}
                                  </Badge>
                                </td>
                                <td className="py-2 pr-3 whitespace-nowrap" data-testid={`text-consent-${attendee.id}`}>
                                  {attendee.third_party_consent === true ? (
                                    <Badge variant="secondary">Yes</Badge>
                                  ) : attendee.third_party_consent === false ? (
                                    <span className="text-xs text-muted-foreground">No</span>
                                  ) : (
                                    <span className="text-muted-foreground">-</span>
                                  )}
                                </td>
                                <td className="py-2 pr-3 whitespace-nowrap">
                                  {renderDesignationCell(attendee, group.eventId)}
                                </td>
                                <td className="py-2 pr-3 whitespace-nowrap" data-testid={`cell-buddy-${attendee.id}`}>
                                  {renderBuddyCell(attendee, group.eventId)}
                                </td>
                                <td className="py-2 pr-3 whitespace-nowrap" data-testid={`cell-badge-${attendee.id}`}>
                                  {renderBadgeCell(attendee, group.eventId)}
                                </td>
                                <td className="py-2 pr-3 align-top">
                                  {renderOptionsCell(attendee)}
                                </td>
                                {showAttendanceColumn && (
                                  <td className="py-2 whitespace-nowrap" data-testid={`text-attended-${attendee.id}`}>
                                    {group.hasAttendance ? renderAttendanceCell(attendee) : <span className="text-muted-foreground">-</span>}
                                  </td>
                                )}
                              </tr>
                            );
                          });

                          return rows;
                        })}
                      </tbody>
                      {filteredGroups.length > 0 && (
                        <tfoot>
                          <tr className="border-t-2 font-medium">
                            <td className="pt-3 pr-3" colSpan={8}>
                              Totals ({totalAttendees} attendees, {filteredGroups.length} bookings)
                            </td>
                            <td className="pt-3 pr-3 text-right whitespace-nowrap">
                              {filteredSummary.hasPendingAllocation ? 'Pending allocation' : formatCurrency(filteredSummary.totalTicketPrice)}
                            </td>
                            <td className="pt-3 pr-3 text-right whitespace-nowrap text-green-600">
                              {filteredSummary.totalFooterDiscount > 0 ? '-' : ''}{formatCurrency(filteredSummary.totalFooterDiscount)}
                            </td>
                            <td className="pt-3 pr-3 text-right whitespace-nowrap">
                              {filteredSummary.hasPendingAllocation ? 'Pending allocation' : filteredSummary.hasUnavailableAfterDiscount ? 'Unavailable' : formatCurrency(filteredSummary.totalAfterDiscount)}
                            </td>
                            {paymentPolicy?.allowVoucherPayment && <td className="pt-3 pr-3 text-right whitespace-nowrap">
                              {filteredSummary.hasUnavailableVoucher ? 'Unavailable' : formatCurrency(filteredSummary.totalVoucher)}
                            </td>}
                            {paymentPolicy?.allowTrainingFundPayment && <td className="pt-3 pr-3 text-right whitespace-nowrap">
                              {filteredSummary.hasUnavailableFund ? 'Unavailable' : formatCurrency(filteredSummary.totalTrainingFund)}
                            </td>}
                            <td className="pt-3 pr-3 text-right whitespace-nowrap">
                              {filteredSummary.hasPendingAllocation ? 'Pending allocation' : filteredSummary.hasUnavailablePricePaid ? 'Unavailable' : formatCurrency(filteredSummary.totalPricePaid)}
                            </td>
                            <td className="pt-3 pr-3 text-right whitespace-nowrap" data-testid="text-total-credits">
                              {formatRegistrationCreditSummary(filteredSummary.creditsSummary)}
                            </td>
                            <td className="pt-3 pr-3" colSpan={showAttendanceColumn ? 10 : 9}>
                              <div className="flex gap-3 text-xs text-muted-foreground">
                                <span>Account: {filteredSummary.countByMethod?.account || 0}</span>
                                <span>Card: {filteredSummary.countByMethod?.card || 0}</span>
                              </div>
                            </td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>

                  {totalPages > 1 && (
                    <div className="flex items-center justify-between mt-4 pt-4 border-t">
                      <span className="text-sm text-muted-foreground">
                        Page {currentPage} of {totalPages}
                      </span>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={currentPage <= 1}
                          onClick={() => setCurrentPage(p => p - 1)}
                          data-testid="button-prev-page"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={currentPage >= totalPages}
                          onClick={() => setCurrentPage(p => p + 1)}
                          data-testid="button-next-page"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {reportError && (
        <Card><CardContent className="py-6 text-destructive" role="alert">
          {reportError.message || 'Unable to load registration report. Please try again.'}
        </CardContent></Card>
      )}

      {reportGenerated && reportData && !reportError && appliedFilters?.eventId && (
        <ZoomUnmatchedParticipantsPanel
          eventId={appliedFilters.eventId}
          onChanged={() => queryClient.invalidateQueries({ queryKey: ['event-registration-report', appliedFilters] })}
        />
      )}
      {reportGenerated && reportData && !isFetching && !reportError && (
        <PublicInvoicePoRegistrations groups={filteredGroups} allGroups={bookingGroups} organizations={organizations} renderFormAnswers={renderPublicInvoiceFormAnswers}
          tenantId={memberInfo?.tenant_id} viewerId={memberInfo?.id} canCreateGuestMember={canCreateGuestMember}
          onCreateMember={target => { if (canCreateGuestMember && !guestMemberTarget) setGuestMemberTarget(target); }} />
      )}
      {accessChecked && <AdminEventWaitingList
        entries={!reportError && !isFetching ? reportData?.waitingEntries || [] : []}
        generated={!!appliedFilters} isLoading={isFetching} error={reportError}
        onRetry={refetchReport}
      />}
      {accessChecked && <EventSessionIntentionsSection
        appliedFilters={appliedFilters}
        generated={!!appliedFilters}
      />}
      {accessChecked && <EventSpeakersSection
        appliedFilters={appliedFilters}
        generated={!!appliedFilters}
      />}

      {!reportGenerated && !isLoading && (
        <Card>
          <CardContent className="py-16 text-center">
            <Calendar className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-2" data-testid="text-select-prompt">Set filters and generate a report</h3>
            <p className="text-sm text-muted-foreground">
              Use the filters above to narrow down results, or click Generate Report with no filters to view all bookings across all events
            </p>
          </CardContent>
        </Card>
      )}

      <Dialog open={showColumnChooser} onOpenChange={setShowColumnChooser}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Choose Export Columns</DialogTitle>
            <DialogDescription>
              Select the columns to include in the CSV export. All columns are selected by default.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSelectedColumnKeys(new Set(allColumnKeys))}
              data-testid="button-select-all-columns"
            >
              Select all
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSelectedColumnKeys(new Set())}
              data-testid="button-clear-all-columns"
            >
              Clear all
            </Button>
          </div>
          <ScrollArea className="max-h-[55vh] pr-4">
            <div className="space-y-4">
              <div>
                <h4 className="text-sm font-medium mb-2">Standard Columns</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                  {standardColumns.map(col => (
                    <label
                      key={col.key}
                      className="flex items-center gap-2 rounded-md p-2 hover-elevate cursor-pointer"
                      data-testid={`label-column-${col.key}`}
                    >
                      <Checkbox
                        checked={selectedColumnKeys.has(col.key)}
                        onCheckedChange={() => toggleColumn(col.key)}
                        data-testid={`checkbox-column-${col.key}`}
                      />
                      <span className="text-sm">{col.label}</span>
                    </label>
                  ))}
                </div>
              </div>
              {linkedColumnsByForm.filter(grp => grp.columns.length > 0).map(grp => (
                <div key={grp.formId}>
                  <h4 className="text-sm font-medium mb-2">
                    {grp.formName} <span className="text-muted-foreground font-normal">(linked form)</span>
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                    {grp.columns.map(col => (
                      <label
                        key={col.key}
                        className="flex items-center gap-2 rounded-md p-2 hover-elevate cursor-pointer"
                        data-testid={`label-column-${col.key}`}
                      >
                        <Checkbox
                          checked={selectedColumnKeys.has(col.key)}
                          onCheckedChange={() => toggleColumn(col.key)}
                          data-testid={`checkbox-column-${col.key}`}
                        />
                        <span className="text-sm">{col.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </ScrollArea>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowColumnChooser(false)}
              data-testid="button-cancel-export"
            >
              Cancel
            </Button>
            <Button
              className="gap-2"
              onClick={runExport}
              disabled={selectedColumnKeys.size === 0}
              data-testid="button-confirm-export"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {guestMemberTarget && canCreateGuestMember && <GuestRegistrationMemberDialog
        key={`${memberInfo?.tenant_id}:${memberInfo?.id}:${guestMemberTarget.isComplex}:${guestMemberTarget.bookingId}:${guestMemberTarget.identity || "attendee"}`}
        {...guestMemberTarget}
        tenantId={memberInfo?.tenant_id}
        viewerId={memberInfo?.id}
        onClose={() => setGuestMemberTarget(null)}
        onSuccess={handleGuestMemberSuccess}
      />}
      <Dialog open={showCancelDialog} onOpenChange={(open) => { if (!open) { setShowCancelDialog(false); setCancelTarget(null); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Request Cancellation</DialogTitle>
            <DialogDescription>
              Submit a cancellation request for{' '}
              <span className="font-medium">
                {cancelTarget ? `${cancelTarget.attendee_first_name || ''} ${cancelTarget.attendee_last_name || ''}`.trim() || cancelTarget.attendee_email : ''}
              </span>
              {cancelTarget?.ticket_class_name ? ` (${cancelTarget.ticket_class_name})` : ''}.
              This will be added to the cancellation review queue.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="text-sm font-medium mb-1.5 block">Reason (optional)</label>
              <Textarea
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Enter a reason for cancellation..."
                className="resize-none"
                rows={3}
                data-testid="input-cancel-reason"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => { setShowCancelDialog(false); setCancelTarget(null); }} data-testid="button-cancel-dialog-close">
              Close
            </Button>
            <Button variant="destructive" onClick={handleCancelSubmit} disabled={submittingCancel} data-testid="button-cancel-submit">
              {submittingCancel && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Submit Request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TransferTicketDialog
        open={showTransferDialog}
        onOpenChange={(open) => { if (!open) { setShowTransferDialog(false); setTransferTarget(null); setTransferIsPublic(false); } }}
        booking={transferTarget}
        onSuccess={handleTransferSuccess}
        isPublicBooking={transferIsPublic}
      />
      {cpdDialog && canReprocessCpd && <CpdPointsReplayDialog
        {...cpdDialog}
        onClose={() => { setCpdDialog(null); queryClient.invalidateQueries({ queryKey: ["cpd-points-replays"] }); }}
      />}
      {bulkAction && <RegistrationBulkActionDialog {...bulkAction}
        onClose={() => setBulkAction(null)}
        onChanged={() => queryClient.invalidateQueries({ queryKey: ['event-registration-report'] })} />}
      {certificateTarget && <AttendeeCpdCertificateDialog
        attendee={certificateTarget.attendee}
        bookingSource={certificateTarget.bookingSource}
        onClose={() => setCertificateTarget(null)}
      />}
      <EventInvoiceRecoveryDialog
        target={invoiceRecoveryTarget}
        open={Boolean(invoiceRecoveryTarget)}
        onOpenChange={(open) => { if (!open) setInvoiceRecoveryTarget(null); }}
        onResolved={() => queryClient.invalidateQueries({ queryKey: ['event-registration-report'] })}
      />
    </div>
  );
}
