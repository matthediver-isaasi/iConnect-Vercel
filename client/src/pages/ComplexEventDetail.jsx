import { useTicketConfirmation } from "@/components/booking/useTicketConfirmation";
import { isGuestWaitingTicket, isGuestWaitingEvent } from "../../../shared/guestWaitingTicket.js";
import { useEventReservation, useOwnedEventReservation } from "@/contexts/EventReservationContext";
import { restoreReservationCart, heldReservationQuantity, isGuestOwnedReservation } from "@/lib/eventReservationSelection.mjs";
import { speakersInOrder } from "../../../shared/speakerOrder.js";
import RegistrationAssociationField from "@/components/booking/RegistrationAssociationField";
import { useUnifiedBookingCapability } from "@/hooks/useUnifiedBookingCapability";
import TenantEventTimeDisplay from "@/components/events/TenantEventTimeDisplay";
import { reconcilePrivateCart, mergeAllocationTicket } from "@/utils/privateTicketAudience";
import { useTicketViewerKey } from "@/hooks/useTicketViewerKey";
import { requireAttendeeJobTitle } from "../../../shared/attendeeJobTitleRequirement.js";
import { membersCanRegisterOthers } from "../../../shared/eventRegisterOthers.js";
import { purchaseIdentity, ticketMemberPolicy } from "@/utils/publicTicketMembers";
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import PublicDocumentsSection from "@/components/events/PublicDocumentsSection";
import "@/components/events/eventRegistrationLayout.css";
import JoinGroupToBookCard from "@/components/events/JoinGroupToBookCard";
import { useMyGroupIds } from "@/hooks/useEventsData";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { parseEventTypes } from "@/lib/utils";
import {
  Calendar, MapPin, Clock, Users, ArrowLeft, Ticket, Loader2,
  Video, User, Mic, AlertCircle, Monitor, Building2,
  Plus, Trash2, Layers, Lock, UserPlus, X, ShoppingCart, Mail, FileText, ChevronDown, ChevronUp,
  ChevronLeft, ChevronRight, Copy, ExternalLink, LogIn, CalendarDays, Info
} from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import ColleagueSelector from "@/components/booking/ColleagueSelector";
import AttendeeOptionsSelector from "@/components/booking/AttendeeOptionsSelector";
import { isAttendeeOptionsCollectionEnabled } from "@/lib/attendeeOptionsSetting";
import { parseISO, isSameDay } from "date-fns";
import DOMPurify from "dompurify";
import {
  DEFAULT_TIMEZONE,
  buildTrackColorStyles,
  buildTrackColorMap,
  formatTime,
  formatDate,
  ScrollableSchedule,
} from "@/components/events/ComplexEventSchedule";
import { publicClient } from "@/api/publicClient";
import { computeComplexEventDayInfo } from "@/lib/complexEventDays";
import { supabase } from "@/api/supabaseClient";
import { getFocalPointStyle } from "@/components/FocalPointPicker";
import { getEffectiveTicketPrice, formatTicketPrice } from "@/lib/ticketPricing";
import { getTbcBookingReplacement, isTbcReplacementDisplayActive } from "@/lib/tbcBookingReplacement.mjs";
import TbcAttendeeControls from "@/components/booking/TbcAttendeeControls.jsx";
import { Link, useParams } from "react-router-dom";
import FunnelStepFallback from "@/components/booking/FunnelStepFallback";
import { toast } from "sonner";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { useEventLogin } from "@/components/auth/useEventLogin";
import { useComplexEventTicketAvailabilityRealtime } from "@/hooks/useComplexEventTicketAvailabilityRealtime";
import PaymentOptions from "@/components/booking/PaymentOptions";
import EventFunnelInPageJourney from "@/components/booking/EventFunnelInPageJourney";
import ComplexFunnelTicketChoice from "@/components/booking/ComplexFunnelTicketChoice";
import EventSponsorsCard from "@/components/events/EventSponsorsCard";
import EventAwardsSection from "@/components/awards/EventAwardsSection";
import { EventDisclosureHeading, useEventDisclosure } from "@/components/events/EventDisclosure";
import { getSeatStatusLabels } from "@/lib/seatStatusLabels";
import { allocationCartUnitPrice, normalizeAllocationContext } from "@/lib/eventAllocation.mjs";
import { useTicketReleaseClock } from "@/hooks/useTicketReleaseClock";
import { isTicketReleased, isTicketClosed, ticketReleaseMessage } from "../../../shared/ticketRelease.js";
import {
  sessionsCoveredByAnyTicket, ticketDaysLabel, ticketsCoveringAnySession, ticketAllDays,
  normalizeValidDays, formatTicketDay,
} from "../../../shared/complexTicketSessionScope.js";


function TicketDaysIndicator({ ticket }) {
  if (ticket?.all_days !== false) return null;
  return (
    <div className="flex items-center gap-1 mt-1.5" data-testid={`ticket-days-${ticket.id}`}>
      <CalendarDays className="w-3 h-3 text-slate-400 shrink-0" />
      <span className="text-[11px] text-slate-600">{ticketDaysLabel(ticket)}</span>
    </div>
  );
}

function TrackAccessIndicator({ ticket, tracks }) {
  return (
    <>
      <TrackAccessBadges ticket={ticket} tracks={tracks} />
      <TicketDaysIndicator ticket={ticket} />
    </>
  );
}

function TrackAccessBadges({ ticket, tracks }) {
  if (!tracks?.length) return null;

  const trackMap = {};
  tracks.forEach(t => { trackMap[String(t.id)] = t; });

  if (ticket.all_tracks) {
    return (
      <div className="flex items-center gap-1 mt-1.5">
        <Layers className="w-3 h-3 text-slate-400 shrink-0" />
        <span className="text-[11px] text-slate-500">Access to all tracks</span>
      </div>
    );
  }

  const linkedIds = ticket.linked_track_ids || [];
  if (linkedIds.length === 0) return null;

  const linkedTracks = linkedIds.map(id => trackMap[String(id)]).filter(Boolean);
  if (linkedTracks.length === 0) return null;

  return (
    <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
      <Layers className="w-3 h-3 text-slate-400 shrink-0" />
      {linkedTracks.map(t => {
        const colorStyles = t.colour ? buildTrackColorStyles(t.colour) : null;
        return (
          <span
            key={t.id}
            className="inline-flex items-center gap-1 text-[11px] text-slate-600"
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={colorStyles?.dotStyle || { backgroundColor: '#94a3b8' }}
            />
            {t.name}
          </span>
        );
      })}
    </div>
  );
}

function TicketScopeBadges({ ticket, tracks }) {
  const trackMap = {};
  (tracks || []).forEach(t => { trackMap[String(t.id)] = t; });
  const days = ticketAllDays(ticket) ? null : normalizeValidDays(ticket.valid_days);
  const linkedTracks = ticket.all_tracks === true
    ? null
    : (ticket.linked_track_ids || []).map(id => trackMap[String(id)]).filter(Boolean);
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-2" data-testid={`ticket-scope-badges-${ticket.id}`}>
      {days === null ? (
        <Badge variant="outline" className="text-[11px] font-normal gap-1" data-testid={`badge-ticket-day-all-${ticket.id}`}>
          <CalendarDays className="w-3 h-3" aria-hidden="true" />All days
        </Badge>
      ) : days.length === 0 ? (
        <Badge variant="outline" className="text-[11px] font-normal gap-1">
          <CalendarDays className="w-3 h-3" aria-hidden="true" />No days
        </Badge>
      ) : days.map(day => (
        <Badge key={day} variant="outline" className="text-[11px] font-normal gap-1" data-testid={`badge-ticket-day-${ticket.id}-${day}`}>
          <CalendarDays className="w-3 h-3" aria-hidden="true" />{formatTicketDay(day)}
        </Badge>
      ))}
      {(tracks || []).length > 0 && (linkedTracks === null ? (
        <Badge variant="outline" className="text-[11px] font-normal gap-1" data-testid={`badge-ticket-track-all-${ticket.id}`}>
          <Layers className="w-3 h-3" aria-hidden="true" />All tracks
        </Badge>
      ) : linkedTracks.map(t => {
        const colorStyles = t.colour ? buildTrackColorStyles(t.colour) : null;
        return (
          <Badge key={t.id} variant="outline" className="text-[11px] font-normal gap-1" data-testid={`badge-ticket-track-${ticket.id}-${t.id}`}>
            <span className="w-2 h-2 rounded-full shrink-0" style={colorStyles?.dotStyle || { backgroundColor: '#94a3b8' }} />
            {t.name}
          </Badge>
        );
      }))}
    </div>
  );
}

function ScheduleTicketsDialog({ scope, onOpenChange, tickets, tracks, timezone }) {
  const covering = useMemo(
    () => (scope ? ticketsCoveringAnySession(tickets, scope.sessions, timezone) : []),
    [scope, tickets, timezone]
  );
  const goToBooking = () => {
    onOpenChange(false);
    const el = typeof document !== 'undefined' ? document.querySelector('[data-testid="booking-section"]') : null;
    if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  return (
    <Dialog open={!!scope} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="dialog-schedule-tickets">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Ticket className="w-5 h-5 text-indigo-600" aria-hidden="true" />
            Tickets for {scope?.label}
          </DialogTitle>
          <DialogDescription>
            {scope?.kind === 'track'
              ? 'These tickets include sessions in this track.'
              : 'These tickets include sessions on this day.'}
          </DialogDescription>
        </DialogHeader>
        {covering.length === 0 ? (
          <p className="text-sm text-slate-500" data-testid="text-schedule-tickets-empty">
            No tickets currently available to you cover this {scope?.kind === 'track' ? 'track' : 'day'}.
          </p>
        ) : (
          <div className="space-y-2 max-h-[60vh] overflow-y-auto">
            {covering.map(tc => {
              const tcPrice = getEffectiveTicketPrice(tc);
              return (
                <div key={tc.id} className="p-3 rounded-md border border-slate-200" data-testid={`schedule-ticket-${tc.id}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-sm text-slate-900">{tc.name}</div>
                      {tc.description && <p className="text-xs text-slate-500 mt-0.5">{tc.description}</p>}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 shrink-0">
                      {formatTicketPrice(tcPrice.price, tc.currency)}
                    </div>
                  </div>
                  <TicketScopeBadges ticket={tc} tracks={tracks} />
                </div>
              );
            })}
          </div>
        )}
        {covering.length > 0 && (
          <Button type="button" onClick={goToBooking} className="w-full" data-testid="button-schedule-tickets-book">
            Go to registration
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddAttendeeModal({ open, onOpenChange, ticketClass, memberInfo, organizationInfo, onAddAttendee, existingEmails, isGroupEvent = false, memberSelfOnly = false, allocationContext = null, requireJobTitle = false, eventId }) {
  const ownedReservation = useOwnedEventReservation();
  const capability = useUnifiedBookingCapability({ eventId, source: "complex", viewerId: memberInfo?.id,
    tenantId: memberInfo?.tenant_id, enabled: open && !ownedReservation });
  const unified = !ownedReservation && capability.data?.version === 2 && capability.data.enabled;
  const [selfJobTitle, setSelfJobTitle] = useState(memberInfo?.job_title || '');
  const [externalJobTitle, setExternalJobTitle] = useState('');
  useEffect(() => { if (open) setSelfJobTitle(memberInfo?.job_title || ''); }, [open, memberInfo?.job_title]);
  const [externalFirstName, setExternalFirstName] = useState('');
  const [externalLastName, setExternalLastName] = useState('');
  const [externalEmail, setExternalEmail] = useState('');
  const [externalOrganization, setExternalOrganization] = useState('');
  const [externalAssociation, setExternalAssociation] = useState(null);
  useEffect(() => {
    if (!open || !allocationContext) return;
    setExternalEmail(allocationContext.delegateEmail || '');
    setExternalFirstName(allocationContext.delegateFirstName || '');
    setExternalLastName(allocationContext.delegateLastName || '');
    setExternalOrganization(allocationContext.organizationName || '');
  }, [open, allocationContext]);

  const resetExternal = () => {
    setExternalFirstName('');
    setExternalLastName('');
    setExternalEmail('');
    setExternalOrganization('');
    setExternalAssociation(null);
    setExternalJobTitle('');
  };

  const isSelfAlreadyAdded = existingEmails.includes((memberInfo?.email || '').toLowerCase());

  const handleRegisterSelf = () => {
    if (!memberInfo) return;
    if (requireJobTitle && !selfJobTitle.trim()) { toast.error('Please enter your job title.'); return; }
    if (isSelfAlreadyAdded) {
      toast.info('You are already registered');
      return;
    }
    onAddAttendee({
      first_name: memberInfo.first_name || '',
      last_name: memberInfo.last_name || '',
      email: memberInfo.email || '',
      job_title: selfJobTitle.trim(),
      organization: organizationInfo?.name || '',
      isSelf: true
    });
    onOpenChange(false);
    toast.success('You have been added as an attendee');
  };

  const handleColleagueSelect = (colleague) => {
    const email = (colleague.email || '').toLowerCase();
    if (existingEmails.includes(email)) {
      toast.error('This person is already registered');
      return;
    }
    onAddAttendee({
      first_name: colleague.first_name || '',
      last_name: colleague.last_name || '',
      email: colleague.email || '',
      job_title: colleague.job_title || '',
      organization: organizationInfo?.name || '',
      isSelf: false
    });
    onOpenChange(false);
    toast.success(`${colleague.first_name} ${colleague.last_name} added`);
  };

  const handleExternalSubmit = () => {
    if (requireJobTitle && !externalJobTitle.trim()) { toast.error('Please enter this attendee’s job title.'); return; }
    if (!externalEmail || !externalEmail.includes('@')) {
      toast.error('Please enter a valid email address');
      return;
    }
    if (!externalFirstName.trim() || !externalLastName.trim()) {
      toast.error('Please enter first and last name');
      return;
    }
    if (!unified && ticketMemberPolicy(ticketClass).create_member_records && !externalOrganization.trim()) {
      toast.error('Please enter this attendee’s organisation');
      return;
    }
    const email = externalEmail.toLowerCase().trim();
    if (existingEmails.includes(email)) {
      toast.error('This person is already registered');
      return;
    }
    onAddAttendee({
      first_name: externalFirstName.trim(),
      last_name: externalLastName.trim(),
      email: email,
      organization: externalOrganization.trim(),
      ...(!memberInfo && externalAssociation ? { registration_association: externalAssociation } : {}),
      job_title: externalJobTitle.trim(),
      isSelf: false
    });
    resetExternal();
    onOpenChange(false);
    toast.success(`${externalFirstName.trim()} ${externalLastName.trim()} added`);
  };

  const ticketRoleIds = ticketClass?.role_ids || [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-indigo-600" />
            Add Attendee
          </DialogTitle>
          <DialogDescription>
            {ticketClass?.name ? `Adding attendee for: ${ticketClass.name}` : 'Add an attendee to your booking'}
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue={allocationContext ? "external" : (memberInfo ? "self" : "external")} className="mt-2">
          <TabsList className="w-full">
            {memberInfo && !allocationContext && <TabsTrigger value="self" className="flex-1" data-testid="tab-self">Myself</TabsTrigger>}
            {!allocationContext && !isGroupEvent && !memberSelfOnly && memberInfo && organizationInfo && (
              <TabsTrigger value="colleague" className="flex-1" data-testid="tab-colleague">Colleague</TabsTrigger>
            )}
            {(!memberInfo || (!isGroupEvent && !memberSelfOnly)) && (
              <TabsTrigger value="external" className="flex-1" data-testid="tab-external">{isGroupEvent ? 'Myself' : 'Other'}</TabsTrigger>
            )}
          </TabsList>

          {memberInfo && (
            <TabsContent value="self" className="space-y-4 mt-4">
              <label className="block text-sm">Job title{requireJobTitle ? ' *' : ' (optional)'}
                <Input value={selfJobTitle} onChange={e => setSelfJobTitle(e.target.value)} />
              </label>
              <div className="p-3 rounded-md border border-slate-200 space-y-1">
                <div className="font-medium text-sm text-slate-900">{memberInfo.first_name} {memberInfo.last_name}</div>
                <div className="text-xs text-slate-500">{memberInfo.email}</div>
                {organizationInfo?.name && <div className="text-xs text-slate-500">{organizationInfo.name}</div>}
              </div>
              <div className="flex gap-2">
                <Button
                  onClick={handleRegisterSelf}
                  disabled={isSelfAlreadyAdded}
                  className="flex-1"
                  data-testid="button-register-myself"
                >
                  <User className="w-4 h-4 mr-1.5" />
                  {isSelfAlreadyAdded ? 'Already Added' : 'Register Myself'}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                  data-testid="button-cancel-self"
                >
                  Cancel
                </Button>
              </div>
            </TabsContent>
          )}

          {memberInfo && organizationInfo && (
            <TabsContent value="colleague" className="space-y-4 mt-4">
              <ColleagueSelector
                requireJobTitle={requireJobTitle}
                organizationId={organizationInfo.id}
                onSelect={handleColleagueSelect}
                memberInfo={memberInfo}
                ticketRoleIds={ticketRoleIds}
              />
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="w-full"
                data-testid="button-cancel-colleague"
              >
                Cancel
              </Button>
            </TabsContent>
          )}

          <TabsContent value="external" className="space-y-3 mt-4">
            <label className="block text-sm">Job title{requireJobTitle ? ' *' : ' (optional)'}
              <Input value={externalJobTitle} onChange={e => setExternalJobTitle(e.target.value)} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <Input
                placeholder="First Name *"
                value={externalFirstName}
                onChange={(e) => setExternalFirstName(e.target.value)}
                data-testid="input-external-first-name"
              />
              <Input
                placeholder="Last Name *"
                value={externalLastName}
                onChange={(e) => setExternalLastName(e.target.value)}
                data-testid="input-external-last-name"
              />
            </div>
            <Input
              type="email"
              placeholder="Email *"
              value={externalEmail}
              onChange={(e) => setExternalEmail(e.target.value)}
                disabled={Boolean(allocationContext)}
              data-testid="input-external-email"
            />
            {!unified && !memberInfo && open && !allocationContext ? <RegistrationAssociationField
              eventId={eventId} eventKind="complex"
              placeholder="Organisation (optional)"
              value={{ organization: externalOrganization, registration_association: externalAssociation }}
              onChange={patch => { setExternalOrganization(patch.organization); setExternalAssociation(patch.registration_association); }}
              data-testid="input-external-org"
            /> : <Input
              placeholder="Organisation (optional)"
              value={externalOrganization}
              onChange={(e) => setExternalOrganization(e.target.value)}
                disabled={Boolean(allocationContext)}
              data-testid="input-external-org"
            />}
            <div className="flex gap-2">
              <Button
                onClick={handleExternalSubmit}
                className="flex-1"
                data-testid="button-add-external"
              >
                <Mail className="w-4 h-4 mr-1.5" />
                Add Attendee
              </Button>
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                data-testid="button-cancel-external"
              >
                Cancel
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function TicketDiscountInput({ ticketClassId, discountInfo, onApply, onRemove, eventId }) {
  const [inputValue, setInputValue] = useState('');
  const [validating, setValidating] = useState(false);
  const hasApplied = !!discountInfo?.code;

  const handleApply = async () => {
    const code = inputValue.trim();
    if (!code) return;
    setValidating(true);
    try {
      const result = await publicClient.validateComplexEventDiscount({
        event_id: eventId,
        ticket_class_id: ticketClassId,
        discount_code: code
      });
      if (result.valid) {
        onApply(ticketClassId, {
          code: code.toUpperCase(),
          discountedPrice: result.discounted_price,
          originalPrice: result.original_price,
          discountType: result.discount_type,
          discountValue: result.discount_value
        });
        toast.success(`Discount applied! Price reduced to \u00a3${result.discounted_price.toFixed(2)}`);
      } else {
        toast.error(result.reason || 'Invalid discount code');
      }
    } catch (err) {
      toast.error('Failed to validate discount code');
    } finally {
      setValidating(false);
    }
  };

  return (
    <div className="mt-2 pt-2 border-t border-slate-100" data-testid={`discount-section-${ticketClassId}`}>
      <div className="flex items-center gap-1.5">
        <Input
          type="text"
          placeholder="Discount code"
          value={hasApplied ? discountInfo.code : inputValue}
          onChange={(e) => setInputValue(e.target.value.toUpperCase())}
          disabled={hasApplied || validating}
          className="h-7 text-xs flex-1"
          data-testid={`input-discount-${ticketClassId}`}
        />
        {hasApplied ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => { onRemove(ticketClassId); setInputValue(''); }}
            className="h-7 px-2 text-xs text-red-600"
            data-testid={`button-remove-discount-${ticketClassId}`}
          >
            <X className="w-3 h-3" />
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleApply}
            disabled={!inputValue.trim() || validating}
            className="h-7 px-2 text-xs"
            data-testid={`button-apply-discount-${ticketClassId}`}
          >
            {validating ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Apply'}
          </Button>
        )}
      </div>
      {hasApplied && (
        <p className="text-[10px] text-green-600 mt-0.5">
          {discountInfo.discountType === 'percentage'
            ? `${discountInfo.discountValue}% off`
            : `\u00a3${discountInfo.discountValue.toFixed(2)} off`}
          {' \u2014 '}{'\u00a3'}{discountInfo.discountedPrice.toFixed(2)} per ticket
        </p>
      )}
    </div>
  );
}

function CartSummary({ cart, ticketClasses, onRemoveAttendee, onUpdateAttendee, getEffectiveTicketPrice, eventOptions, allocationContext = null, requireJobTitle = false }) {
  const entries = Object.entries(cart).filter(([, item]) => item.attendees.length > 0);
  if (entries.length === 0) return null;

  const totalAttendees = entries.reduce((sum, [, item]) => sum + item.attendees.length, 0);

  let grandTotal = 0;
  const itemSubtotals = entries.map(([ticketClassId, item]) => {
    const tc = item.ticketClass;
    const ep = tc && getEffectiveTicketPrice ? getEffectiveTicketPrice(tc) : { price: 0 };
    const di = item.discountInfo;
    const effectiveUnitPrice = allocationCartUnitPrice(
      ticketClassId, di ? di.discountedPrice : ep.price, allocationContext,
    );
    const subtotal = effectiveUnitPrice * item.attendees.length;
    grandTotal += subtotal;
    return { ticketClassId, unitPrice: effectiveUnitPrice, originalPrice: ep.price, subtotal, discountInfo: di };
  });

  return (
    <div className="space-y-3" data-testid="cart-summary">
      <div className="flex items-center gap-2">
        <ShoppingCart className="w-4 h-4 text-indigo-600" />
        <Label className="text-sm font-medium">
          Your Cart ({totalAttendees} attendee{totalAttendees !== 1 ? 's' : ''})
        </Label>
      </div>
      {entries.map(([ticketClassId, item], entryIdx) => {
        const sub = itemSubtotals[entryIdx];
        return (
          <div key={ticketClassId} className="space-y-1.5">
            <div className="text-xs font-medium text-slate-600 flex items-center gap-1.5 flex-wrap">
              <Ticket className="w-3 h-3" />
              {item.ticketClass?.name || 'Ticket'}
              {sub.discountInfo && (
                <Badge variant="secondary" className="text-[10px] bg-green-50 text-green-700 border-green-200">
                  {sub.discountInfo.code}
                </Badge>
              )}
              <span className="ml-auto text-[11px] text-slate-500">
                {item.attendees.length} x{' '}
                {allocationContext && String(ticketClassId) === allocationContext.ticketTypeId ? <span className="font-medium text-emerald-700">Covered</span> :
                (sub.discountInfo ? (
                  <>
                    <span className="line-through text-slate-400">{'\u00a3'}{sub.originalPrice.toFixed(2)}</span>
                    {' '}{'\u00a3'}{sub.unitPrice.toFixed(2)}
                  </>
                ) : (
                  <>{'\u00a3'}{sub.unitPrice.toFixed(2)}</>
                ))}
                {' = '}{'\u00a3'}{sub.subtotal.toFixed(2)}
              </span>
            </div>
            {item.attendees.map((attendee, i) => (
              <div
                key={i}
                className="p-2 rounded-md bg-slate-50 border border-slate-100 space-y-2"
                data-testid={`cart-attendee-${ticketClassId}-${i}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-800 truncate">
                      {attendee.first_name} {attendee.last_name}
                      {attendee.isSelf && <span className="text-indigo-600 text-xs ml-1">(you)</span>}
                    </div>
                    <div className="text-xs text-slate-500 truncate">{attendee.email}</div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="shrink-0"
                    onClick={() => onRemoveAttendee(ticketClassId, i)}
                    disabled={Boolean(allocationContext)
                      && String(ticketClassId) === String(allocationContext.ticketTypeId)}
                    data-testid={`button-remove-cart-attendee-${ticketClassId}-${i}`}
                  >
                    <X className="w-3.5 h-3.5 text-slate-400" />
                  </Button>
                </div>
                {onUpdateAttendee && (
                  <label className="block text-sm">
                    Job title{requireJobTitle ? ' *' : ' (optional)'}
                    <Input value={attendee.job_title || ''} required={requireJobTitle}
                      onChange={e => onUpdateAttendee(ticketClassId, i, { job_title: e.target.value })} />
                    {requireJobTitle && !attendee.job_title?.trim() && <span className="text-xs text-red-600">Enter a job title for {attendee.first_name || `attendee ${i + 1}`}.</span>}
                  </label>
                )}
                {onUpdateAttendee && (
                  <AttendeeOptionsSelector
                    eventOptions={eventOptions}
                    value={attendee}
                    onChange={(next) => onUpdateAttendee(ticketClassId, i, next)}
                    idPrefix={`cart-${ticketClassId}-${i}`}
                  />
                )}
              </div>
            ))}
          </div>
        );
      })}
      <div className="flex items-center justify-between pt-2 border-t border-slate-200" data-testid="cart-grand-total">
        <span className="text-sm font-semibold text-slate-800">Total</span>
        <span className="text-sm font-semibold text-slate-800">{'\u00a3'}{grandTotal.toFixed(2)}</span>
      </div>
    </div>
  );
}

function BookingSection({ event, sessions, memberInfo, organizationInfo, memberGroupIds, onBookingComplete, cart, setCart, openLogin, editorMode = false, allocationContext = null }) {
  const ownedReservation = useOwnedEventReservation();
  const reservationViewerKey = useTicketViewerKey(memberInfo);
  const reservation = useEventReservation({ eventId: event.id, eventKind: 'complex', viewerKey: reservationViewerKey,
    selectedTicketIds: Object.entries(cart).filter(([, item]) => item.attendees.length > 0).map(([id]) => id),
    enabled: !editorMode && !allocationContext && event.waiting_list_enabled !== true });
  const waitingListEnabled = event?.waiting_list_enabled === true;
  const [attendeeModalOpen, setAttendeeModalOpen] = useState(false);
  const [modalTicketClassId, setModalTicketClassId] = useState(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [thirdPartyConsent, setThirdPartyConsent] = useState(true);
  const [funnelReady, setFunnelReady] = useState(false);
  const collectThirdPartyConsent = event?.collect_third_party_consent === true;

  // Task #1519: Group events (member_group_id set) force self-only registration.
  // No colleagues / external / multi-attendee booking is permitted.
  const isGroupEvent = !!event?.member_group_id;
  // Per-event "Members can register others": when off, signed-in members book only their own place.
  const memberSelfOnly = !!memberInfo && !isGroupEvent && !allocationContext && !membersCanRegisterOthers(event);
  const selfOnlyBooking = isGroupEvent || memberSelfOnly;

  const { data: systemSettings = [] } = useQuery({
    queryKey: ['/api/public/system-settings'],
    queryFn: () => publicClient.listSystemSettings()
  });

  const bookingTerms = useMemo(() => {
    const setting = Array.isArray(systemSettings)
      ? systemSettings.find(s => s.setting_key === 'event_booking_terms')
      : null;
    return setting?.setting_value || '';
  }, [systemSettings]);

  const hasBookingTerms = bookingTerms && bookingTerms.trim() !== '' && bookingTerms !== '<p><br></p>';

  const pricingConfig = useMemo(() => {
    if (!event?.pricing_config) return null;
    let parsed = event.pricing_config;
    if (typeof parsed === 'string') {
      try { parsed = JSON.parse(parsed); } catch { return null; }
    }
    return parsed;
  }, [event]);

  const ticketClasses = useMemo(() => {
    if (!pricingConfig?.ticket_classes?.length) return [];

    return pricingConfig.ticket_classes.map(tc => ({
      ...tc,
      id: String(tc.id),
      price: Number(tc.price) || 0
    }));
  }, [pricingConfig]);

  const releaseNowMs = useTicketReleaseClock(ticketClasses);
  const isReleaseBlocked = useCallback((ticket) => {
    if (isTicketClosed(ticket, releaseNowMs)) return true;
    if (waitingListEnabled) return false;
    if (allocationContext?.ticketTypeId && String(ticket?.id) === String(allocationContext.ticketTypeId)) return false;
    return !isTicketReleased(ticket, releaseNowMs);
  }, [allocationContext?.ticketTypeId, releaseNowMs, waitingListEnabled]);

  const isGuest = !memberInfo;
  const userRoleId = memberInfo?.role_id;

  const { getTicketClassAvailability } = useComplexEventTicketAvailabilityRealtime(
    event?.id,
    { initialTicketClasses: ticketClasses, showSoldOutToast: false }
  );

  // Count-based availability (Task #1760): prefer the live derived value, then
  // the count-based fields embedded by the public API, falling back to the
  // raw capacity only when nothing else is available.
  const isTicketSoldOut = useCallback((tc) => {
    if (waitingListEnabled) return false;
    if (allocationContext?.ticketTypeId && String(tc.id) === allocationContext.ticketTypeId) return false;
    const held = heldReservationQuantity(ownedReservation?.snapshot, ownedReservation?.offer.nodeId, tc.id);
    if (held > 0 && (cart[String(tc.id)]?.attendees.length || 0) <= held) return false;
    const live = getTicketClassAvailability(tc.id);
    if (live) return live.isSoldOut;
    const isUnlimited = tc.is_unlimited_tickets === true
      || tc.available_count === null
      || tc.available_count === undefined
      || tc.available_count === '';
    if (isUnlimited) return false;
    if (typeof tc.is_sold_out === 'boolean') return tc.is_sold_out;
    if (typeof tc.remaining === 'number') return tc.remaining <= 0;
    return Number(tc.available_count) <= 0;
  }, [getTicketClassAvailability, allocationContext?.ticketTypeId, waitingListEnabled, ownedReservation?.snapshot, ownedReservation?.offer.nodeId, cart]);

  // Remaining tickets for a finite class, or null when unlimited / unknown.
  const getTicketRemaining = useCallback((tc) => {
    if (waitingListEnabled) return null;
    const live = getTicketClassAvailability(tc.id);
    if (live) return live.is_unlimited_tickets ? null : live.remaining;
    const isUnlimited = tc.is_unlimited_tickets === true
      || tc.available_count === null
      || tc.available_count === undefined
      || tc.available_count === '';
    if (isUnlimited) return null;
    if (typeof tc.remaining === 'number') return tc.remaining;
    return null;
  }, [getTicketClassAvailability, waitingListEnabled]);

  const getTicketVisibility = (tc) => {
    if (tc.visibility_mode) return tc.visibility_mode;
    if (tc.is_public === true) return 'members_and_public';
    if (tc.is_public === false) return 'members_only';
    return 'members_and_public';
  };

  const availableTicketClasses = useMemo(() => {
    return ticketClasses.filter(tc => {
      if (isTicketClosed(tc, releaseNowMs)) return false;
      if (allocationContext?.ticketTypeId
        && String(tc.id) === String(allocationContext.ticketTypeId)
        && (tc.audience_mode !== 'selected_members' || tc.allocation_ticket_eligible === true)) return true;
      if (tc.audience_mode === 'selected_members') return !isGuest && tc.private_ticket_eligible === true;
      if (tc.organization_type_enabled && isGuest) return false;
      const vis = getTicketVisibility(tc);
      const ticketRoleIds = Array.isArray(tc.role_ids) ? tc.role_ids : [];
      const ticketGroupIds = Array.isArray(tc.member_group_ids) ? tc.member_group_ids : [];
      const hasRestrictions = tc.role_match_only && (ticketRoleIds.length > 0 || ticketGroupIds.length > 0);
      if (isGuest) {
        if (vis === 'members_only') return false;
        // Public visibility is independent of signed-in role/group matching.
        return true;
      }
      if (vis === 'public_only') return false;
      if (!hasRestrictions) return true;
      const roleMatches = !!userRoleId && ticketRoleIds.includes(userRoleId);
      const groupMatches = (memberGroupIds || []).some(g => ticketGroupIds.includes(g));
      return roleMatches || groupMatches;
    });
  }, [ticketClasses, isGuest, userRoleId, memberGroupIds, allocationContext?.ticketTypeId, releaseNowMs]);

  const isTicketRestricted = (tc) => {
    if (tc.allocation_ticket_eligible === true && String(tc.id) === String(allocationContext?.ticketTypeId)) return false;
    if (tc.organization_type_enabled && (isGuest || tc.organization_type_eligible !== true)) return true;
    const vis = getTicketVisibility(tc);
    if (isGuest) return vis === 'members_only';
    return vis === 'public_only';
  };

  // Tenant-wide toggle: when disabled, expose empty option lists so the
  // attendee options selector never renders and no selections can be made.
  const collectAttendeeOptionsEnabled = isAttendeeOptionsCollectionEnabled(systemSettings);

  const eventOptions = useMemo(() => {
    if (!collectAttendeeOptionsEnabled) {
      return { dietary_options: [], allergy_options: [], accessibility_options: [] };
    }
    return {
      dietary_options: Array.isArray(event?.dietary_options) ? event.dietary_options : [],
      allergy_options: Array.isArray(event?.allergy_options) ? event.allergy_options : [],
      accessibility_options: Array.isArray(event?.accessibility_options) ? event.accessibility_options : [],
    };
  }, [event, collectAttendeeOptionsEnabled]);

  // Prevent two places on this ticket, not a second day/track entitlement.
  const existingTicketEmails = useMemo(() => {
    const emails = [];
    Object.entries(cart).filter(([id]) => id === String(modalTicketClassId)).forEach(([, item]) => {
      item.attendees.forEach(a => {
        if (a.email) emails.push(a.email.trim().toLowerCase());
      });
    });
    return emails;
  }, [cart, modalTicketClassId]);

  const ticketPrompt = useTicketConfirmation({
    scope: JSON.stringify([event.id, memberInfo?.id, allocationContext?.ticketTypeId]),
    tickets: availableTicketClasses,
    isAvailable: ticket => !reservation.pending && !isTicketRestricted(ticket) && !isReleaseBlocked(ticket) && !isTicketSoldOut(ticket),
  });
  const handleOpenAttendeeModal = (ticketClassId) => {
    const ticket = availableTicketClasses.find(tc => tc.id === ticketClassId);
    // Guests may join waiting lists only for guest-bookable tickets on public events.
    if (waitingListEnabled && !memberInfo && !(isGuestWaitingEvent(event) && isGuestWaitingTicket(ticket))) { openLogin(); return; }
    if (!ticket || isReleaseBlocked(ticket) || isTicketSoldOut(ticket)) return;
    if (!ticket || isTicketRestricted(ticket)) return;
    const openAttendee = confirmed => {
      setModalTicketClassId(confirmed.id);
      setAttendeeModalOpen(true);
    };
    if (allocationContext) openAttendee(ticket);
    else ticketPrompt.request(ticket, openAttendee);
  };

  // Reconcile against current settings, never a ticket snapshot saved in a cart.
  // Already purchased allocations are exempt from the new-sale release gate.
  useEffect(() => {
    setCart(previous => {
      let changed = false;
      const next = {};
      for (const [id, item] of Object.entries(previous)) {
        const ticket = availableTicketClasses.find(tc => String(tc.id) === String(id));
        if (!ticket || (!ownedReservation && (isReleaseBlocked(ticket) || isTicketSoldOut(ticket)))) {
          changed = true;
          continue;
        }
        next[id] = item.ticketClass === ticket ? item : { ...item, ticketClass: ticket };
        if (next[id] !== item) changed = true;
      }
      return changed ? next : previous;
    });
    const modalTicket = availableTicketClasses.find(tc => tc.id === modalTicketClassId);
    if (modalTicketClassId && (!modalTicket || isReleaseBlocked(modalTicket) || isTicketSoldOut(modalTicket))) {
      setAttendeeModalOpen(false);
      setModalTicketClassId(null);
    }
  }, [availableTicketClasses, isReleaseBlocked, isTicketSoldOut, modalTicketClassId, setCart]);

  useEffect(() => {
    if (!allocationContext?.ticketTypeId) return;
    const ticketClassId = String(allocationContext.ticketTypeId);
    const ticketClass = ticketClasses.find((ticket) => String(ticket.id) === ticketClassId);
    if (!ticketClass) return;
    setCart((previous) => {
      const existing = previous[ticketClassId];
      if (existing?.attendees?.length) return previous;
      return {
        ...previous,
        [ticketClassId]: {
          ticketClass,
          attendees: [{
            email: allocationContext.delegateEmail || '',
            first_name: allocationContext.delegateFirstName || '',
            last_name: allocationContext.delegateLastName || '',
            organization: allocationContext.organizationName || '',
          }],
        },
      };
    });
  }, [allocationContext, setCart, ticketClasses]);

  const handleAddAttendee = useCallback((attendee) => {
    if (!modalTicketClassId) return;
    if (reservation.singleChoice && Object.entries(cart).some(([id, item]) => id !== modalTicketClassId && item.attendees.length > 0)) {
      toast.error('Choose one ticket class for this step. Remove the other class first; additional classes can be offered later.');
      return;
    }
    const ticket = availableTicketClasses.find(tc => tc.id === modalTicketClassId);
    if (!ticket || isTicketRestricted(ticket) || isReleaseBlocked(ticket) || isTicketSoldOut(ticket)) {
      toast.error(ticket ? ticketReleaseMessage(ticket) || 'This ticket is no longer available' : 'This ticket is no longer available');
      return;
    }
    setCart(prev => {
      const tc = ticketClasses.find(t => t.id === modalTicketClassId);
      const existing = prev[modalTicketClassId] || { ticketClass: tc, attendees: [] };
      return {
        ...prev,
        [modalTicketClassId]: {
          ...existing,
          ticketClass: tc,
          attendees: [...existing.attendees, attendee]
        }
      };
    });
  }, [modalTicketClassId, ticketClasses, availableTicketClasses, isReleaseBlocked, isTicketSoldOut, reservation.singleChoice, cart]);

  const handleUpdateAttendee = useCallback((ticketClassId, attendeeIndex, patch) => {
    setCart(prev => {
      const existing = prev[ticketClassId];
      if (!existing) return prev;
      const updatedAttendees = existing.attendees.map((a, i) =>
        i === attendeeIndex ? { ...a, ...patch } : a
      );
      return { ...prev, [ticketClassId]: { ...existing, attendees: updatedAttendees } };
    });
  }, []);

  const handleRemoveAttendee = useCallback((ticketClassId, attendeeIndex) => {
    if (allocationContext?.ticketTypeId
      && String(ticketClassId) === String(allocationContext.ticketTypeId)) return;
    setCart(prev => {
      const existing = prev[ticketClassId];
      if (!existing) return prev;
      const updated = { ...existing, attendees: existing.attendees.filter((_, i) => i !== attendeeIndex) };
      if (updated.attendees.length === 0) {
        const next = { ...prev };
        delete next[ticketClassId];
        return next;
      }
      return { ...prev, [ticketClassId]: updated };
    });
  }, [allocationContext?.ticketTypeId]);

  const handleApplyDiscount = useCallback((ticketClassId, discountInfo) => {
    setCart(prev => {
      const existing = prev[ticketClassId];
      if (!existing) return prev;
      return {
        ...prev,
        [ticketClassId]: { ...existing, discountInfo: discountInfo || null }
      };
    });
  }, []);

  const handleRemoveDiscount = useCallback((ticketClassId) => {
    setCart(prev => {
      const existing = prev[ticketClassId];
      if (!existing) return prev;
      return {
        ...prev,
        [ticketClassId]: { ...existing, discountInfo: null }
      };
    });
  }, []);

  const flatAttendees = useMemo(() => {
    const result = [];
    Object.values(cart).forEach(item => {
      item.attendees.forEach(a => result.push(a));
    });
    return result;
  }, [cart]);

  const totalAttendeeCount = flatAttendees.length;

  const cartItems = useMemo(() => {
    return Object.entries(cart)
      .filter(([, item]) => item.attendees.length > 0)
      .map(([ticketClassId, item]) => {
        const tc = item.ticketClass;
        const ep = tc ? getEffectiveTicketPrice(tc) : { price: 0, isEarlyBird: false };
        const di = item.discountInfo;
        const effectiveUnitPrice = allocationCartUnitPrice(
          ticketClassId, di ? di.discountedPrice : ep.price, allocationContext,
        );
        return {
          ticketClassId,
          ticketClass: tc,
          attendees: item.attendees,
          unitPrice: effectiveUnitPrice,
          originalUnitPrice: ep.price,
          subtotal: effectiveUnitPrice * item.attendees.length,
          discountCode: di?.code || null,
          discountInfo: di || null
        };
      });
  }, [cart, allocationContext, releaseNowMs]);

  const grandTotal = useMemo(() => {
    return cartItems.reduce((sum, item) => sum + item.subtotal, 0);
  }, [cartItems]);

  const selectedTicketForModal = useMemo(() => {
    return ticketClasses.find(tc => tc.id === modalTicketClassId) || null;
  }, [ticketClasses, modalTicketClassId]);

  const firstCartTicketClass = useMemo(() => {
    if (cartItems.length === 0) return availableTicketClasses[0] || null;
    return cartItems[0].ticketClass || null;
  }, [cartItems, availableTicketClasses]);

  const complexEventApi = useMemo(() => ({
    createPaymentIntent: (data) => {
      const items = cartItems.map(ci => ({
        ticket_class_id: ci.ticketClassId,
        attendee_count: ci.attendees.length,
        attendees: ci.attendees.map(a => ({ ...purchaseIdentity(a), job_title: a.job_title || '' })),
        discount_code: ci.discountCode || undefined
      }));
      return publicClient.createComplexEventPaymentIntent({
        code_of_conduct_accepted: data.code_of_conduct_accepted,
        code_of_conduct_content: data.code_of_conduct_content,
        event_id: event.id,
        purchaser_email: data.purchaser_email,
        purchaser_info: data.purchaser_info || null,
        purchase_request_id: data.purchase_request_id,
        ...(data.booking_contract_version === 2 ? { booking_contract_version: 2, unifiedInvoiceSelection: data.unifiedInvoiceSelection } : {}),
        ...(data.invoiceAddressSelection ? { invoiceAddressSelection: data.invoiceAddressSelection } : {}),
        items,
        selected_voucher_ids: data.selected_voucher_ids || [],
        voucher_order_manual: data.voucher_order_manual === true,
        training_fund_amount: Number(data.training_fund_amount) || 0,
        allocation_invitation_token: allocationContext?.token || undefined,
      });
    },
    submitBooking: (data) => {
      const savedItems = data._savedCartItems;
      let items;
      if (savedItems && savedItems.length > 0) {
        items = savedItems;
      } else {
        items = cartItems.map(ci => ({
          ticket_class_id: ci.ticketClassId,
          discount_code: ci.discountCode || undefined,
          attendees: ci.attendees.map(a => ({
            email: (a.email || '').toLowerCase().trim(),
            first_name: (a.first_name || '').trim(),
            last_name: (a.last_name || '').trim(),
            organization: (a.organization || '').trim(),
            ...(a.registration_association ? { registration_association: a.registration_association } : {}),
            phone: (a.phone || '').trim(),
            job_title: (a.job_title || '').trim(),
            dietary_selections: a.dietary_selections || [],
            allergy_selections: a.allergy_selections || [],
            accessibility_selections: a.accessibility_selections || []
          }))
        }));
      }
      return publicClient.submitComplexEventBooking({
        code_of_conduct_accepted: data.code_of_conduct_accepted,
        code_of_conduct_content: data.code_of_conduct_content,
        event_id: event.id,
        items,
        payment_method: data.payment_method,
        stripe_payment_intent_id: data.stripe_payment_intent_id || null,
        third_party_consent: typeof data.third_party_consent === 'boolean' ? data.third_party_consent : null,
        purchase_order_number: data.purchase_order_number || null,
        purchaser_info: data.purchaser_info || null,
        purchase_request_id: data.purchase_request_id,
        ...(data.booking_contract_version === 2 ? { booking_contract_version: 2, unifiedInvoiceSelection: data.unifiedInvoiceSelection } : {}),
        selected_voucher_ids: data.selected_voucher_ids || [],
        voucher_order_manual: data.voucher_order_manual === true,
        training_fund_amount: Number(data.training_fund_amount) || 0,
        allocation_invitation_token: allocationContext?.token || undefined
      });
    },
    _getCartItems: () => {
      return cartItems.map(ci => ({
        ticket_class_id: ci.ticketClassId,
        discount_code: ci.discountCode || undefined,
        attendees: ci.attendees.map(a => ({
          email: (a.email || '').toLowerCase().trim(),
          first_name: (a.first_name || '').trim(),
          last_name: (a.last_name || '').trim(),
          organization: (a.organization || '').trim(),
          ...(a.registration_association ? { registration_association: a.registration_association } : {}),
          phone: (a.phone || '').trim(),
          job_title: (a.job_title || '').trim(),
          dietary_selections: a.dietary_selections || [],
          allergy_selections: a.allergy_selections || [],
          accessibility_selections: a.accessibility_selections || []
        }))
      }));
    },
  }), [cartItems, event, allocationContext]);

  const paymentOptionsEvent = useMemo(() => ({
    ...event,
    event_type: 'one_off',
    ticket_classes: ticketClasses,
  }), [event, ticketClasses]);

  const oneOffCostDetails = useMemo(() => ({
    ticketPrice: cartItems.length === 1 ? cartItems[0].unitPrice : grandTotal / Math.max(totalAttendeeCount, 1),
    attendeeCount: totalAttendeeCount,
    totalCost: grandTotal,
    freeTickets: 0,
    discount: 0,
  }), [cartItems, grandTotal, totalAttendeeCount]);

  const registrationClosed = event.registration_closes_at && new Date(event.registration_closes_at) < new Date();

  // CTA override "detail_page" mode: hide ticket add-attendee buttons and
  // payment options; show ticket prices + a "Continue to book" button.
  const useCtaOverrideDetailMode = !reservation.intercept && !waitingListEnabled && !!event?.cta_override_url
    && event?.cta_override_mode === 'detail_page';

  // TBC events with "Replace standard booking elements" on: ticket prices and
  // the cart summary are replaced by a helper-message card and the confirm
  // button (label overridden). Booking action + terms enforcement unchanged.
  const tbcBookingReplacement = waitingListEnabled ? null : getTbcBookingReplacement(event);
  const tbcReplacementActive = !!tbcBookingReplacement;
  // While the replacement display is active (toggle on and nothing is owed)
  // the ticket selection controls are hidden — the Add Attendee inputs,
  // terms enforcement and the booking payload are unaffected.
  const tbcTicketSelectorsHidden = isTbcReplacementDisplayActive(tbcBookingReplacement, grandTotal);
  // Inside an event funnel: one ticket, the person booking is the attendee,
  // details on the page. Complex events outside funnels are unchanged.
  const funnelLayout = reservation.funnelLayout === true && !tbcBookingReplacement && !useCtaOverrideDetailMode;
  const isSoldOut = !waitingListEnabled && event?.available_seats !== null
    && event?.available_seats !== undefined
    && Number(event.available_seats) <= 0
    && event?.is_unlimited_registration !== true;

  if (registrationClosed) {
    return (
      <Card className="border-slate-200">
        <CardContent className="p-6 text-center">
          <AlertCircle className="w-10 h-10 text-slate-400 mx-auto mb-3" />
          <h3 className="font-semibold text-slate-700">Registration Closed</h3>
          <p className="text-sm text-slate-500 mt-1">Registration for this event is no longer available.</p>
        </CardContent>
      </Card>
    );
  }

  const eventTracks = event?.tracks || [];

  // While the replacement display is active the ticket selector cards are
  // hidden entirely; only a minimal Add Attendee control remains so the
  // attendee inputs, terms enforcement and booking payload are unchanged.
  const tbcBookableTicketClass = availableTicketClasses
    .find(tc => !isTicketRestricted(tc) && !isTicketSoldOut(tc) && !isReleaseBlocked(tc)) || null;

  const ticketCards = funnelLayout ? (
    <ComplexFunnelTicketChoice
      eventId={event.id}
      tickets={availableTicketClasses}
      cart={cart}
      setCart={setCart}
      memberInfo={memberInfo}
      organizationInfo={organizationInfo}
      eventOptions={eventOptions}
      requireJobTitle={requireAttendeeJobTitle(systemSettings)}
      isSoldOut={isTicketSoldOut}
      isRestricted={isTicketRestricted}
      isReleaseBlocked={isReleaseBlocked}
      getRemaining={getTicketRemaining}
      showAvailability={!!event?.show_ticket_availability}
      renderTrackAccess={tc => <TrackAccessIndicator ticket={tc} tracks={eventTracks} />}
      disabled={!!reservation.pending}
      onReadyChange={setFunnelReady}
    />
  ) : tbcTicketSelectorsHidden ? (
    <TbcAttendeeControls
      ticketClass={tbcBookableTicketClass}
      attendeeCount={totalAttendeeCount}
      onAdd={handleOpenAttendeeModal}
      isGroupEvent={selfOnlyBooking}
      disabled={selfOnlyBooking && totalAttendeeCount >= 1}
    />
  ) : (
    <div className="space-y-3">
      {availableTicketClasses.length > 0 && (
        <Label className="text-sm font-medium">Tickets</Label>
      )}
      {availableTicketClasses.map(tc => {
        const tcPrice = getEffectiveTicketPrice(tc);
        const restricted = isTicketRestricted(tc);
        const soldOut = isTicketSoldOut(tc);
        const releaseBlocked = isReleaseBlocked(tc);
        const remaining = getTicketRemaining(tc);
        const cartEntry = cart[tc.id];
        const count = cartEntry?.attendees?.length || 0;

        return (
          <div
            key={tc.id}
            className={`p-3 rounded-md border transition-colors ${count > 0 ? 'border-indigo-300 bg-indigo-50/50' : 'border-slate-200'}`}
            data-testid={`ticket-class-${tc.id}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex-1 min-w-0">
                <span className="font-medium text-sm text-slate-900 flex items-center gap-2 flex-wrap">
                  {tc.name}
                  {restricted && (
                    <Badge variant="secondary" className="text-xs bg-slate-100 text-slate-600">
                      <Lock className="w-3 h-3 mr-1" />
                      {tc.organization_type_enabled && tc.organization_type_eligible !== true
                        ? 'Organisation Type required' : isGuest ? 'Members Only' : 'Public Only'}
                    </Badge>
                  )}
                  {tc.is_group_ticket && tc.group_size > 1 && (
                    <Badge variant="secondary" className="text-xs">
                      <Users className="w-3 h-3 mr-1" />
                      Group ({tc.group_size})
                    </Badge>
                  )}
                  {tcPrice.isEarlyBird && (
                    <Badge variant="secondary" className="text-xs bg-warning/10 text-warning border-warning/30">
                      Early Bird
                    </Badge>
                  )}
                  {soldOut && (
                    <Badge variant="destructive" className="text-xs" data-testid={`badge-sold-out-${tc.id}`}>
                      Sold Out
                    </Badge>
                  )}
                </span>
                {releaseBlocked && (
                  <p className="text-xs text-slate-600 mt-1" data-testid={`ticket-release-${tc.id}`} role="status">{ticketReleaseMessage(tc)}</p>
                )}
                {tc.description && (
                  <p className="text-xs text-slate-500 mt-0.5">{tc.description}</p>
                )}
                {event?.show_ticket_availability && !soldOut && remaining !== null && (
                  <p
                    className={`text-xs mt-0.5 ${remaining <= 5 ? 'text-warning' : 'text-slate-500'}`}
                    data-testid={`text-remaining-${tc.id}`}
                  >
                    {remaining <= 5 ? `Only ${remaining} left` : `${remaining} available`}
                  </p>
                )}
                <TrackAccessIndicator ticket={tc} tracks={eventTracks} />
              </div>
              {!tbcReplacementActive && (
                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <div className="text-base font-semibold text-slate-900">
                    {allocationContext?.ticketTypeId === String(tc.id) ? <Badge className="bg-emerald-600">Covered by allocation</Badge> : formatTicketPrice(tcPrice.price, tc.currency)}
                  </div>
                  {tcPrice.isEarlyBird && (
                    <div className="text-xs text-slate-400 line-through">
                      <span className="sr-only">Standard price </span>
                      <del>{formatTicketPrice(tcPrice.standardPrice, tc.currency)}</del>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleOpenAttendeeModal(tc.id)}
                disabled={restricted || soldOut || releaseBlocked || (selfOnlyBooking && totalAttendeeCount >= 1)
                  || (Boolean(allocationContext?.ticketTypeId)
                    && String(tc.id) === String(allocationContext.ticketTypeId) && count >= 1)}
                data-testid={`button-add-attendee-${tc.id}`}
              >
                <UserPlus className="w-3.5 h-3.5 mr-1" />
                {selfOnlyBooking ? 'Register Myself' : 'Add Attendee'}
              </Button>
              {count > 0 && (
                <Badge className="bg-indigo-600 text-white">
                  {count} added
                </Badge>
              )}
            </div>
            {!waitingListEnabled && count > 0 && tcPrice.price > 0
              && String(tc.id) !== String(allocationContext?.ticketTypeId) && (
              <TicketDiscountInput
                ticketClassId={tc.id}
                discountInfo={cartEntry?.discountInfo || null}
                onApply={handleApplyDiscount}
                onRemove={handleRemoveDiscount}
                eventId={event.id}
              />
            )}
          </div>
        );
      })}

      {availableTicketClasses.length === 0 && (
        <p className="text-sm text-center text-slate-500">
          No tickets are currently available for public registration.
        </p>
      )}
    </div>
  );

  const isStripeReturn = !editorMode && typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).has('payment_intent');

  const shouldShowPaymentOptions = waitingListEnabled || isStripeReturn
    || (funnelLayout ? funnelReady && totalAttendeeCount > 0 : totalAttendeeCount > 0);

  const inPageJourney = !ownedReservation && !editorMode ? reservation.journeySessionId : null;
  const paymentOptionsSection = inPageJourney ? (
    <EventFunnelInPageJourney sessionId={inPageJourney} sourceLabel={event.title || 'your event'}
      onExit={reservation.closeJourney} />
  ) : shouldShowPaymentOptions ? (
    <PaymentOptions
      reservation={reservation}
      reservationItems={Object.entries(cart).map(([id, item]) => ({ id, attendees: item.attendees }))}
      editorMode={editorMode}
      waitingListItems={Object.entries(cart).map(([id, item]) => ({ ticket_class_id: id, attendees: item.attendees }))}
      tbcBookingReplacement={tbcBookingReplacement}
      event={paymentOptionsEvent}
      memberInfo={memberInfo}
      organizationInfo={organizationInfo}
      attendees={flatAttendees}
      guestInfo={isGroupEvent ? flatAttendees[0] : undefined}
      guestBookingForSelf={isGroupEvent ? true : undefined}
      attendeeIsPurchaser={funnelLayout}
      registrationMode="colleagues"
      selectedTicketClass={firstCartTicketClass}
      checkoutTicketClasses={cartItems.map(item => ticketClasses.find(tc => String(tc.id) === String(item.ticketClassId)) || item.ticketClass)}
      ticketSelectionUnavailable={cartItems.some(item => {
        const ticket = availableTicketClasses.find(tc => String(tc.id) === String(item.ticketClassId));
        return !ticket || isReleaseBlocked(ticket) || isTicketSoldOut(ticket);
      })}
      allocationContext={allocationContext}
      ticketPrice={oneOffCostDetails.ticketPrice}
      totalCost={grandTotal}
      oneOffCostDetails={oneOffCostDetails}
      isComplexEvent={true}
      onGuestLoginRequired={openLogin}
      complexEventApi={complexEventApi}
      onComplexBookingComplete={onBookingComplete}
      renderAsCard={false}
      hasBookingTerms={hasBookingTerms}
      bookingTerms={bookingTerms}
      termsAccepted={termsAccepted}
      setTermsAccepted={setTermsAccepted}
      onShowTermsModal={() => setShowTermsModal(true)}
      collectThirdPartyConsent={collectThirdPartyConsent}
      thirdPartyConsent={thirdPartyConsent}
      setThirdPartyConsent={setThirdPartyConsent}
      isGuestCheckout={isGuest}
    />
  ) : null;

  return (
    <Card className="border-slate-200" data-testid="booking-section">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Ticket className="w-5 h-5 text-indigo-600" />
          {(tbcTicketSelectorsHidden && tbcBookingReplacement?.title) || 'Register'}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {allocationContext && <div className="flex items-start gap-3 rounded-lg border border-blue-200 bg-blue-50 p-4" data-testid="allocation-context"><Lock className="mt-0.5 h-5 w-5 text-blue-700" /><div><p className="font-semibold text-blue-950">Registering an allocated delegate</p><p className="text-sm text-blue-800">{allocationContext.ticketName} for {allocationContext.organizationName}. Event, ticket and Organisation are fixed.</p></div></div>}
        {useCtaOverrideDetailMode ? (
          <>
            <div className="space-y-3">
              {availableTicketClasses.length > 0 && (
                <Label className="text-sm font-medium">Tickets</Label>
              )}
              {availableTicketClasses.map(tc => {
                const tcPrice = getEffectiveTicketPrice(tc);
                const soldOut = isTicketSoldOut(tc);
                const remaining = getTicketRemaining(tc);
                return (
                  <div
                    key={tc.id}
                    className="p-3 rounded-md border border-slate-200"
                    data-testid={`ticket-class-${tc.id}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <span className="font-medium text-sm text-slate-900 flex items-center gap-2 flex-wrap">
                          {tc.name}
                          {tc.is_group_ticket && tc.group_size > 1 && (
                            <Badge variant="secondary" className="text-xs">
                              <Users className="w-3 h-3 mr-1" />
                              Group ({tc.group_size})
                            </Badge>
                          )}
                          {tcPrice.isEarlyBird && (
                            <Badge variant="secondary" className="text-xs bg-warning/10 text-warning border-warning/30">
                              Early Bird
                            </Badge>
                          )}
                          {soldOut && (
                            <Badge variant="destructive" className="text-xs" data-testid={`badge-sold-out-${tc.id}`}>
                              Sold Out
                            </Badge>
                          )}
                        </span>
                        {isReleaseBlocked(tc) && (
                          <p className="text-xs text-slate-600 mt-1" data-testid={`ticket-release-${tc.id}`} role="status">{ticketReleaseMessage(tc)}</p>
                        )}
                        {tc.description && (
                          <p className="text-xs text-slate-500 mt-0.5">{tc.description}</p>
                        )}
                        {event?.show_ticket_availability && !soldOut && remaining !== null && (
                          <p
                            className={`text-xs mt-0.5 ${remaining <= 5 ? 'text-warning' : 'text-slate-500'}`}
                            data-testid={`text-remaining-${tc.id}`}
                          >
                            {remaining <= 5 ? `Only ${remaining} left` : `${remaining} available`}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <div className="text-base font-semibold text-slate-900">
                          {formatTicketPrice(tcPrice.price, tc.currency)}
                        </div>
                        {tcPrice.isEarlyBird && (
                          <div className="text-xs text-slate-400 line-through">
                            <span className="sr-only">Standard price </span>
                            <del>{formatTicketPrice(tcPrice.standardPrice, tc.currency)}</del>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {availableTicketClasses.length === 0 && isGuest && (
                <div className="flex items-center gap-2 p-3 bg-blue-50 border border-blue-200 rounded-md">
                  <Lock className="h-4 w-4 text-blue-600 shrink-0" />
                  <span className="text-sm text-blue-800 font-medium">Member only event</span>
                </div>
              )}
              {availableTicketClasses.length === 0 && !isGuest && (
                <p className="text-sm text-center text-slate-500">
                  No tickets are currently available for your account.
                </p>
              )}
            </div>
            {availableTicketClasses.length === 0 && !isGuest ? null : availableTicketClasses.length === 0 && isGuest ? (
              <Button
                onClick={openLogin}
                className="w-full bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700"
                size="lg"
                data-testid="button-login-to-register"
              >
                <LogIn className="w-5 h-5 mr-2" />
                Login to register
              </Button>
            ) : (
              <Button
                onClick={() => {
                  if (event.cta_override_url) {
                    window.location.href = event.cta_override_url;
                  }
                }}
                disabled={isSoldOut}
                className="w-full bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700"
                size="lg"
                data-testid="button-continue-to-book"
              >
                {isSoldOut ? 'Sold Out' : (
                  <>
                    <ExternalLink className="w-5 h-5 mr-2" />
                    Continue to book
                  </>
                )}
              </Button>
            )}
          </>
        ) : (
          <>
            {/* TBC replacement: helper message shown in place of ticket prices / cart summary */}
            {tbcReplacementActive && tbcBookingReplacement.message && (
              <div className="p-4 rounded-lg border-2 border-blue-200 bg-blue-50" data-testid="card-tbc-booking-replacement">
                <p className="text-sm text-blue-900 whitespace-pre-line" data-testid="text-tbc-booking-replacement-message">
                  {tbcBookingReplacement.message}
                </p>
              </div>
            )}
            {ticketCards}
            {isGuest && availableTicketClasses.length === 0 && (
              <Button onClick={openLogin} className="w-full" data-testid="button-login-to-register">
                <LogIn className="w-5 h-5 mr-2" />Login to register
              </Button>
            )}
            {!tbcReplacementActive && !funnelLayout && (
              <CartSummary requireJobTitle={requireAttendeeJobTitle(systemSettings)} cart={cart} ticketClasses={ticketClasses} onRemoveAttendee={handleRemoveAttendee} onUpdateAttendee={handleUpdateAttendee} getEffectiveTicketPrice={getEffectiveTicketPrice} eventOptions={eventOptions} allocationContext={allocationContext} />
            )}
            {paymentOptionsSection}
          </>
        )}
      </CardContent>

      {ticketPrompt.dialog}
      <AddAttendeeModal
        eventId={event.id}
        requireJobTitle={requireAttendeeJobTitle(systemSettings)}
        open={attendeeModalOpen}
        onOpenChange={setAttendeeModalOpen}
        ticketClass={selectedTicketForModal}
        memberInfo={memberInfo}
        organizationInfo={organizationInfo}
        onAddAttendee={handleAddAttendee}
        existingEmails={existingTicketEmails}
        isGroupEvent={isGroupEvent}
        memberSelfOnly={memberSelfOnly}
        allocationContext={allocationContext}
      />

      <Dialog open={showTermsModal} onOpenChange={setShowTermsModal}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold flex items-center gap-2">
              <FileText className="w-5 h-5" />
              Terms and Conditions
            </DialogTitle>
          </DialogHeader>
          <div className="mt-4">
            <div
              className="prose prose-slate max-w-none"
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(bookingTerms) }}
              data-testid="terms-content"
            />
          </div>
          <div className="mt-6 pt-4 border-t flex justify-end">
            <Button onClick={() => setShowTermsModal(false)} data-testid="button-close-terms">
              Close
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/**
 * Complete complex-event experience. The event identifier and hosting context
 * are explicit so this can render independently of a route.
 */
export function ComplexEventDetailExperience({
  eventId: explicitEventId = null,
  eventSlug: explicitEventSlug = null,
  embedded = false,
  editorMode = false,
  allocationToken = null,
  // Funnel step view: event content only, with the step's choices in place of
  // the booking column. Unset everywhere else, so normal pages are unchanged.
  funnelStepPanel = null,
}) {
  const stepView = Boolean(funnelStepPanel);
  const ownedReservation = useOwnedEventReservation();
  const ownedGuest = isGuestOwnedReservation(ownedReservation?.snapshot);
  const { memberInfo: sessionMember, organizationInfo: browserOrganizationInfo, isAdmin: browserIsAdmin, authResolved, sessionValidated, roleStatus } = useMemberAccess();
  const memberInfo = !ownedGuest && authResolved && sessionValidated && roleStatus === 'ready' ? sessionMember : null;
  const organizationInfo = ownedGuest ? null : browserOrganizationInfo;
  const isAdmin = !ownedGuest && browserIsAdmin;
  const viewerKey = useTicketViewerKey(memberInfo);
  const { openLogin, loginModal } = useEventLogin();
  // Task #3508: canonical ACTIVE-group-membership signal (unexpired assignment
  // + active group, resolved server-side) used for the join-to-book gate.
  const { data: myActiveGroupIds = [], isFetched: myActiveGroupIdsFetched } = useMyGroupIds();
  const [showSpeakerModal, setShowSpeakerModal] = useState(false);
  const [selectedSpeaker, setSelectedSpeaker] = useState(null);
  const [scheduleTicketsScope, setScheduleTicketsScope] = useState(null);
  const [cart, setCart] = useState(() => ownedReservation ? restoreReservationCart(ownedReservation.offer) : {});
  const { data: allocationPayload, isLoading: allocationLoading, error: allocationError } = useQuery({
    queryKey: ['event-allocation-context', allocationToken, ...viewerKey],
    queryFn: () => publicClient.getEventAllocationContext(allocationToken),
    enabled: Boolean(allocationToken),
    retry: false,
  });
  const allocationContext = useMemo(() => allocationToken ? { ...normalizeAllocationContext(allocationPayload), token: allocationToken } : null, [allocationPayload, allocationToken]);

  // Load the current member's group assignments so tickets restricted by
  // member_group_ids can be matched on the frontend (OR with role match).
  const { data: userMemberGroupIds = [] } = useQuery({
    queryKey: ['member_group_assignment', memberInfo?.id],
    enabled: !!memberInfo?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('member_group_assignment')
        .select('group_id')
        .eq('member_id', memberInfo.id);
      if (error || !Array.isArray(data)) return [];
      return data.map(r => r.group_id).filter(Boolean);
    }
  });

  const isSlugLookup = !!explicitEventSlug && !explicitEventId && !allocationContext?.eventId;

  const { data: slugResolvedEvent, isLoading: isSlugLoading, error: slugError, refetch: retrySlug, isFetching: slugFetching } = useQuery({
    queryKey: ['complex-event-by-slug', explicitEventSlug, ...viewerKey],
    queryFn: async () => await publicClient.getComplexEventBySlug(explicitEventSlug),
    enabled: isSlugLookup
  });

  const eventId = allocationContext?.eventId || explicitEventId || (slugResolvedEvent?.id) || null;

  const { data: queriedEvent, isLoading: eventLoading, error: eventError, refetch: retryEvent, isFetching: eventFetching } = useQuery({
    queryKey: ['complex-event', eventId, ...viewerKey],
    queryFn: async () => await publicClient.getComplexEvent(eventId),
    enabled: !!eventId && !ownedReservation,
    staleTime: 30 * 1000
  });
  const event = useMemo(() => {
    if (ownedReservation) {
      const authorized = ownedReservation.offer.event;
      let pricing = authorized.pricing_config;
      if (typeof pricing === 'string') { try { pricing = JSON.parse(pricing); } catch { pricing = {}; } }
      return { ...authorized, pricing_config: { ...pricing, ticket_classes: ownedReservation.offer.tickets,
        ticket_classes_configured: true } };
    }
    if (!queriedEvent || !allocationContext) return queriedEvent;
    let pricing = queriedEvent.pricing_config;
    if (typeof pricing === 'string') {
      try { pricing = JSON.parse(pricing); } catch { pricing = null; }
    }
    return { ...queriedEvent, pricing_config: { ...pricing, ticket_classes: mergeAllocationTicket(pricing?.ticket_classes || [], allocationPayload, allocationContext) } };
  }, [queriedEvent, allocationPayload, allocationContext, ownedReservation?.offer]);
  const speakerDisclosure = useEventDisclosure(event?.id, event?.speaker_display_mode);

  // The cart outlives BookingSection while an identity-specific query loads.
  // Remove private snapshots immediately, without erasing independent siblings.
  useEffect(() => {
    let pricing = event?.pricing_config;
    if (typeof pricing === 'string') {
      try { pricing = JSON.parse(pricing); } catch { pricing = null; }
    }
    setCart(previous => reconcilePrivateCart(previous, pricing?.ticket_classes || [], memberInfo, allocationContext));
  }, [event, memberInfo?.tenant_id, memberInfo?.id, allocationContext]);

  const { data: sessions = [], isLoading: sessionsLoading } = useQuery({
    queryKey: ['complex-event-sessions-public', eventId, ...viewerKey],
    queryFn: async () => await publicClient.getComplexEventSessions(eventId) || [],
    enabled: !!eventId
  });

  const { data: detailSystemSettings = [] } = useQuery({
    queryKey: ['/api/public/system-settings'],
    queryFn: () => publicClient.listSystemSettings()
  });

  // Tenant-customizable seat-status labels (Event Settings)
  const seatStatusLabels = useMemo(
    () => getSeatStatusLabels(detailSystemSettings, { availableDefault: '{count} places available' }),
    [detailSystemSettings]
  );

  const sponsorsAfterDate = (Array.isArray(detailSystemSettings)
    ? detailSystemSettings.find(s => s.setting_key === 'event_sponsors_placement')
    : null)?.setting_value === 'after_date';

  const allSpeakerIds = useMemo(() => {
    const ids = new Set(event?.speaker_ids || []);
    sessions.forEach(s => (s.speaker_ids || []).forEach(id => ids.add(id)));
    return [...ids];
  }, [event?.speaker_ids, sessions]);

  const { data: speakers = [] } = useQuery({
    queryKey: ['complex-event-speakers', allSpeakerIds],
    queryFn: async () => await publicClient.listSpeakers(allSpeakerIds) || [],
    enabled: allSpeakerIds.length > 0
  });

  const speakerMap = useMemo(() => {
    const map = {};
    speakers.forEach(s => { map[s.id] = s; });
    return map;
  }, [speakers]);

  const trackColorMap = useMemo(
    () => buildTrackColorMap(sessions, event?.tracks || []),
    [sessions, event]
  );

  const scheduleTicketScope = useMemo(() => {
    const eventTracks = event?.tracks || [];

    let pConfig = event?.pricing_config;
    if (typeof pConfig === 'string') {
      try { pConfig = JSON.parse(pConfig); } catch { pConfig = null; }
    }
    const allTickets = (pConfig?.ticket_classes || []).map(tc => ({
      ...tc,
      id: String(tc.id),
      price: Number(tc.price) || 0
    }));
    if (allTickets.length === 0) return pConfig?.ticket_classes_configured === true ? { names: new Set(), tickets: [] } : null;

    const isGuest = !memberInfo;
    const userRoleId = memberInfo?.role_id;

    const getVis = (tc) => {
      if (tc.visibility_mode) return tc.visibility_mode;
      if (tc.is_public === true) return 'members_and_public';
      if (tc.is_public === false) return 'members_only';
      return 'members_and_public';
    };

    const visibleTickets = allTickets.filter(tc => {
      if (isTicketClosed(tc)) return false;
      if (tc.allocation_ticket_eligible === true && String(tc.id) === String(allocationContext?.ticketTypeId)) return true;
      if (tc.audience_mode === 'selected_members') return !isGuest && tc.private_ticket_eligible === true;
      if (tc.organization_type_enabled && (isGuest || tc.organization_type_eligible !== true)) return false;
      const vis = getVis(tc);
      const ticketRoleIds = Array.isArray(tc.role_ids) ? tc.role_ids : [];
      const ticketGroupIds = Array.isArray(tc.member_group_ids) ? tc.member_group_ids : [];
      const hasRestrictions = tc.role_match_only && (ticketRoleIds.length > 0 || ticketGroupIds.length > 0);
      if (isGuest) {
        if (vis === 'members_only') return false;
        // Public visibility is independent of signed-in role/group matching.
        return true;
      }
      if (vis === 'public_only') return false;
      if (!hasRestrictions) return true;
      const roleMatches = !!userRoleId && ticketRoleIds.includes(userRoleId);
      const groupMatches = (userMemberGroupIds || []).some(g => ticketGroupIds.includes(g));
      return roleMatches || groupMatches;
    });

    if (visibleTickets.length === 0) return { names: new Set(), tickets: [] };

    const hasAllTracksTicket = visibleTickets.some(tc => tc.all_tracks);
    if (hasAllTracksTicket || eventTracks.length === 0) return { names: null, tickets: visibleTickets };

    const accessibleIds = new Set();
    visibleTickets.forEach(tc => {
      (tc.linked_track_ids || []).forEach(id => accessibleIds.add(String(id)));
    });

    if (accessibleIds.size === 0) return { names: new Set(), tickets: visibleTickets };

    const trackIdToName = {};
    eventTracks.forEach(t => { trackIdToName[String(t.id)] = t.name; });

    const names = new Set();
    accessibleIds.forEach(id => {
      const name = trackIdToName[id];
      if (name) names.add(name);
    });

    return { names, tickets: visibleTickets };
  }, [event, memberInfo, userMemberGroupIds, allocationContext]);
  const accessibleTrackNames = scheduleTicketScope ? scheduleTicketScope.names : null;



  // Shared ticket entitlement rule: a session is shown when at least one
  // ticket the viewer can buy covers it (tracks AND valid days).
  const filteredSessions = useMemo(() => {
    if (!scheduleTicketScope) return sessions;
    // The public sessions API returns the union of direct and junction track
    // IDs, so coverage is matched by ID exactly as the server does.
    return sessionsCoveredByAnyTicket(scheduleTicketScope.tickets, sessions, event?.timezone);
  }, [sessions, scheduleTicketScope, event]);

  // Task #3266: detect non-consecutive event days (all sessions, not
  // track-filtered) so the header drops the misleading end date.
  const dayInfo = useMemo(
    () => computeComplexEventDayInfo(sessions, event?.timezone),
    [sessions, event?.timezone]
  );
  const showDayCountInsteadOfEndDate = dayInfo.isNonConsecutive && dayInfo.dayCount > 1;

  const filteredTrackColorMap = useMemo(() => {
    if (!accessibleTrackNames) return trackColorMap;
    const filtered = {};
    Object.entries(trackColorMap).forEach(([name, colors]) => {
      if (accessibleTrackNames.has(name)) {
        filtered[name] = colors;
      }
    });
    return filtered;
  }, [trackColorMap, accessibleTrackNames]);

  const speakerSessionsMap = useMemo(() => {
    const map = {};
    filteredSessions.forEach(s => {
      (s.speaker_ids || []).forEach(speakerId => {
        if (!map[speakerId]) map[speakerId] = [];
        map[speakerId].push(s);
      });
    });
    return map;
  }, [filteredSessions]);

  const visibleSpeakers = useMemo(() => {
    return speakersInOrder([
      ...(event?.speaker_ids || []),
      ...filteredSessions.flatMap(s => s.speaker_ids || []),
    ], speakers).filter(s => speakerSessionsMap[s.id]?.length > 0);
  }, [speakers, event?.speaker_ids, filteredSessions, speakerSessionsMap]);

  useEffect(() => {
    if (editorMode || stepView) return;
    if (event) {
      document.title = event.seo_title || event.title || 'Event';
      let metaDescription = document.querySelector('meta[name="description"]');
      if (!metaDescription) {
        metaDescription = document.createElement('meta');
        metaDescription.name = 'description';
        document.head.appendChild(metaDescription);
      }
      metaDescription.content = event.seo_description || event.summary || '';
    }
    return () => { document.title = 'Portal'; };
  }, [event, editorMode, stepView]);

  const isLoading = eventLoading || isSlugLoading || sessionsLoading || allocationLoading;
  const tz = event?.timezone || DEFAULT_TIMEZONE;

  if (stepView && (isLoading || !event || (isSlugLookup && slugError) || eventError)) {
    return <FunnelStepFallback loading={isLoading} panel={funnelStepPanel} />;
  }
  if (isLoading) {
    return (
      <div className={embedded ? "w-full flex items-center justify-center" : "min-h-screen bg-white flex items-center justify-center"}>
        <Loader2 className="w-8 h-8 animate-spin text-slate-400" />
      </div>
    );
  }

  if (allocationError) {
    return <div className="min-h-screen bg-slate-50 p-6"><Card className="mx-auto max-w-lg border-rose-200"><CardContent className="p-6 text-rose-700"><AlertCircle className="mr-2 inline h-5 w-5" />This allocation link is invalid, expired, or no longer available.</CardContent></Card></div>;
  }

  const lookupError = (isSlugLookup && slugError) || eventError;
  if (lookupError && lookupError.status !== 404) {
    return (
      <div className={embedded ? "w-full flex items-center justify-center" : "min-h-screen bg-white flex items-center justify-center"}>
        <Card className="border-slate-200 max-w-md w-full mx-4">
          <CardContent className="p-8 text-center" role="alert">
            <AlertCircle className="w-12 h-12 text-slate-400 mx-auto mb-4" />
            <h2 className="text-xl font-semibold text-slate-900 mb-2" data-testid="text-event-load-error">Unable to load event</h2>
            <p className="text-slate-600 mb-4">We couldn’t load the event details. Please try again.</p>
            <Button onClick={() => isSlugLookup && slugError ? retrySlug() : retryEvent()} disabled={slugFetching || eventFetching} data-testid="button-retry-event">
              Try again
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!event || lookupError?.status === 404) {
    return (
      <div className={embedded ? "w-full flex items-center justify-center" : "min-h-screen bg-white flex items-center justify-center"}>
        <Card className="border-slate-200 max-w-md w-full mx-4">
          <CardContent className="p-8 text-center">
            <Calendar className="w-12 h-12 text-slate-300 mx-auto mb-4" />
            <h2 className="text-xl font-semibold text-slate-900 mb-2" data-testid="text-event-not-found">Event Not Found</h2>
            <p className="text-slate-600 mb-4">This event may have been removed or is not available.</p>
            {!embedded && (
              <Link to="/events">
                <Button variant="outline" data-testid="button-back-to-events">
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back to Events
                </Button>
              </Link>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div
      className={stepView ? "w-full" : embedded ? "w-full event-registration-embed" : "min-h-screen bg-white"}
      onClickCapture={editorMode ? (interactionEvent) => {
        if (interactionEvent.target.closest?.('a, button')) {
          interactionEvent.preventDefault();
          interactionEvent.stopPropagation();
        }
      } : undefined}
      onSubmitCapture={editorMode ? (interactionEvent) => {
        interactionEvent.preventDefault();
        interactionEvent.stopPropagation();
      } : undefined}
      data-editor-mode={editorMode ? "true" : undefined}
      data-event-login-context=""
      tabIndex={-1}
    >
      {loginModal}
      <div className={embedded || stepView ? "max-w-7xl mx-auto" : "max-w-7xl mx-auto px-4 py-8"}>
        {!embedded && !stepView && (
        <div className="flex items-center justify-between mb-6 gap-2 flex-wrap">
          <Link to="/events" className="inline-flex items-center gap-2 text-slate-600 hover:text-slate-900">
            <ArrowLeft className="w-4 h-4" />
            Back to Events
          </Link>
          {memberInfo && event?.id && (
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  const resp = await fetch(`/api/complex-events/${event.id}/duplicate`, {
                    method: 'POST',
                    credentials: 'include',
                    headers: { 'Content-Type': 'application/json' },
                  });
                  if (!resp.ok) {
                    const err = await resp.json().catch(() => ({}));
                    throw new Error(err.error || 'Duplicate failed');
                  }
                  const data = await resp.json();
                  toast.success('Event duplicated as draft');
                  // Carry group context so the duplicate opens directly in the
                  // gated group-event UI and returns to the member group page.
                  let dupUrl = `/CreateComplexEvent?id=${data.id}`;
                  if (event?.member_group_id) {
                    dupUrl += `&group_event=1&group_id=${event.member_group_id}`;
                  }
                  window.location.href = dupUrl;
                } catch (err) {
                  toast.error('Duplicate failed: ' + err.message);
                }
              }}
              data-testid={`button-duplicate-complex-event-detail-${event.id}`}
            >
              <Copy className="w-4 h-4 mr-2" />
              Duplicate Event
            </Button>
          )}
        </div>
        )}

        <div className={`grid gap-8 ${stepView ? "" : "mb-8 "}${embedded ? "event-registration-grid" : "lg:grid-cols-3 lg:items-start"}`}>
          <div className={`min-w-0 space-y-6 ${embedded ? "event-registration-main event-registration-scroll" : stepView ? "lg:col-span-2" : "lg:col-span-2 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto lg:pr-2"}`}>
            {event.image_url && (
              <div className="rounded-xl overflow-hidden shadow-lg aspect-video max-h-[28rem] mx-auto w-full">
                <img
                  src={event.image_url}
                  alt={event.title}
                  className="w-full h-full object-cover"
                  style={getFocalPointStyle(event.image_focal_point)}
                />
              </div>
            )}

            <Card className="border-slate-200 shadow-sm">
              <CardHeader>
                {(event.program_tag || (event.filter_tags && event.filter_tags.length > 0) || parseEventTypes(event.event_type).length > 0) && (
                  <div className="flex flex-wrap gap-2 mb-3">
                    {parseEventTypes(event.event_type).map((typeName, etIdx) => (
                      <Badge key={etIdx} className="bg-purple-100 text-purple-700 border-purple-200">
                        {typeName}
                      </Badge>
                    ))}
                    {event.program_tag && (
                      <Badge className="bg-purple-100 text-purple-700 border-purple-200">
                        {event.program_tag}
                      </Badge>
                    )}
                    {event.filter_tags && event.filter_tags.length > 0 && event.filter_tags.map((tag, index) => (
                      <Badge key={index} className="bg-purple-100 text-purple-700 border-purple-200">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}
                <h1 className="text-3xl font-bold text-slate-900 mb-2" data-testid="text-event-title">
                  {event.title}
                </h1>
                {event.status === 'tbc' && (
                  <Badge variant="outline" className="border-warning/30 text-warning mb-2">Dates TBC</Badge>
                )}

                <div className="space-y-3 pt-4">
                  {event.start_date && (
                    <div className="flex items-center gap-3 text-slate-700">
                      <Calendar className="w-5 h-5 text-slate-400" />
                      <span className="font-medium">{formatDate(event.start_date, tz, "EEEE, MMMM d, yyyy")}</span>
                      {event.end_date && !showDayCountInsteadOfEndDate && !isSameDay(parseISO(event.start_date), parseISO(event.end_date)) && (
                        <span className="text-slate-500">- {formatDate(event.end_date, tz, "MMMM d, yyyy")}</span>
                      )}
                    </div>
                  )}

                  {showDayCountInsteadOfEndDate && (
                    <div className="flex items-center gap-3 text-slate-700" data-testid="text-event-day-count">
                      <CalendarDays className="w-5 h-5 text-slate-400" />
                      <span>{dayInfo.dayCount} days</span>
                    </div>
                  )}
                  {showDayCountInsteadOfEndDate && event.custom_duration_explainer && (
                    <div className="flex items-center gap-3 text-slate-700" data-testid="text-event-duration-explainer">
                      <Info className="w-5 h-5 text-slate-400 shrink-0" />
                      <span>{event.custom_duration_explainer}</span>
                    </div>
                  )}

                  {event.start_date && (
                    <div className="flex items-center gap-3 text-slate-700">
                      <Clock className="w-5 h-5 text-slate-400" />
                      <TenantEventTimeDisplay event={event} end={event.end_date}>
                      <span>{formatTime(event.start_date, tz)}</span>
                      {event.end_date && (
                        <span className="text-slate-500">- {formatTime(event.end_date, tz)}</span>
                      )}
                      </TenantEventTimeDisplay>
                    </div>
                  )}

                  {event.location && (
                    <div className="flex items-center gap-3 text-slate-700">
                      <MapPin className="w-5 h-5 text-slate-400" />
                      <span>{event.location}</span>
                    </div>
                  )}

                  {event.waiting_list_enabled !== true && event.show_seat_count !== false && (
                    <div className="flex items-center gap-3 text-slate-700">
                      <Users className="w-5 h-5 text-slate-400" />
                      {(event.available_seats === 0 || event.available_seats === null) ? (
                        <span className="text-green-600 font-medium">{seatStatusLabels.unlimited}</span>
                      ) : event.available_seats > 0 ? (
                        <span className="text-green-600 font-medium">{seatStatusLabels.available(event.available_seats)}</span>
                      ) : (
                        <span className="text-red-600 font-medium">{seatStatusLabels.soldOut}</span>
                      )}
                    </div>
                  )}

                  {filteredSessions.length > 0 && (
                    <div className="flex items-center gap-3 text-slate-700">
                      <Layers className="w-5 h-5 text-slate-400" />
                      <span>{filteredSessions.length} session{filteredSessions.length !== 1 ? 's' : ''}</span>
                    </div>
                  )}
                </div>
              </CardHeader>
            </Card>

            {sponsorsAfterDate && (
              <EventSponsorsCard eventId={event.id} eventType="complex" displayMode={event.sponsor_display_mode} />
            )}

            {event.id === eventId && <EventAwardsSection eventId={event.id} type="complex" memberInfo={memberInfo} enabled={!eventLoading && event.id === eventId} />}

            {(event.description || event.summary) && (
              <Card className="border-slate-200">
                <CardContent className="p-6">
                  <h2 className="text-lg font-semibold text-slate-900 mb-3" data-testid="text-about-heading">About this Event</h2>
                  {event.description ? (
                    <div
                      className="prose prose-slate max-w-none text-sm"
                      dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(event.description) }}
                    />
                  ) : (
                    <p className="text-slate-600">{event.summary}</p>
                  )}
                </CardContent>
              </Card>
            )}

            {Array.isArray(event.attached_documents) && event.attached_documents.length > 0 && (
              <Card className="border-slate-200">
                <CardContent className="p-6">
                  <PublicDocumentsSection
                    documents={event.attached_documents}
                    sectionTitle={event.documents_section_title}
                  />
                </CardContent>
              </Card>
            )}

            {!sponsorsAfterDate && (
              <EventSponsorsCard eventId={event.id} eventType="complex" displayMode={event.sponsor_display_mode} />
            )}

            {filteredSessions.length > 0 && (
              <Card className="border-slate-200">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Calendar className="w-5 h-5 text-indigo-600" />
                    Schedule
                  </CardTitle>
                  {Object.keys(filteredTrackColorMap).length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {Object.entries(filteredTrackColorMap).map(([track, colors]) => (
                        <Badge
                          key={track}
                          variant="outline"
                          className="text-xs border-0"
                          style={{ ...(colors.bgStyle || {}), ...(colors.textStyle || {}) }}
                        >
                          {track}
                        </Badge>
                      ))}
                    </div>
                  )}
                </CardHeader>
                <CardContent>
                  <ScrollableSchedule
                    event={event}
                    sessions={filteredSessions}
                    timezone={tz}
                    trackColorMap={filteredTrackColorMap}
                    eventTracks={(event?.tracks || []).filter(track => !accessibleTrackNames || accessibleTrackNames.has(track.name))}
                    speakerMap={speakerMap}
                    eventImageUrl={event?.image_url}
                    eventImageFocalPoint={event?.image_focal_point}
                    isAdmin={isAdmin}
                    onSeeTickets={scheduleTicketScope?.tickets?.length ? setScheduleTicketsScope : undefined}
                  />
                  <ScheduleTicketsDialog
                    scope={scheduleTicketsScope}
                    onOpenChange={(open) => { if (!open) setScheduleTicketsScope(null); }}
                    tickets={scheduleTicketScope?.tickets || []}
                    tracks={event?.tracks || []}
                    timezone={event?.timezone}
                  />
                </CardContent>
              </Card>
            )}

            {!speakerDisclosure.hidden && visibleSpeakers.length > 0 && (
              <Card className="border-slate-200">
                <CardHeader className="p-6">
                  <EventDisclosureHeading
                    expanded={speakerDisclosure.expanded}
                    onToggle={speakerDisclosure.toggle}
                    icon={<Mic className="w-5 h-5 text-purple-600" aria-hidden="true" />}
                    contentId={`complex-event-speakers-${event.id}`}
                    level={2}
                    testId="button-toggle-speakers"
                  >
                    Speakers
                  </EventDisclosureHeading>
                </CardHeader>
                <CardContent
                  id={`complex-event-speakers-${event.id}`}
                  hidden={!speakerDisclosure.expanded}
                >
                  <div className={`grid gap-4 ${embedded ? "event-registration-speakers" : "sm:grid-cols-2"}`}>
                    {visibleSpeakers.map(speaker => {
                      const displayName = speaker.full_name || speaker.name || '?';
                      const speakerSessions = speakerSessionsMap[speaker.id] || [];
                      return (
                        <button
                          key={speaker.id}
                          onClick={() => { setSelectedSpeaker(speaker); setShowSpeakerModal(true); }}
                          className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 hover:border-purple-300 hover:bg-purple-50 transition-colors text-left w-full"
                          data-testid={`button-speaker-${speaker.id}`}
                        >
                          <Avatar className="h-12 w-12 shrink-0">
                            {speaker.profile_photo_url ? (
                              <AvatarImage src={speaker.profile_photo_url} alt={displayName} />
                            ) : null}
                            <AvatarFallback className="bg-purple-100 text-purple-700">
                              {displayName.charAt(0)}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-slate-900">{displayName}</div>
                            {speaker.job_title && <div className="text-xs text-slate-500">{speaker.job_title}</div>}
                            {speaker.organization && <div className="text-xs text-slate-500">{speaker.organization}</div>}
                            {speakerSessions.length > 0 && (
                              <div className="mt-1.5 space-y-0.5">
                                <p className="text-xs text-slate-400" data-testid={`speaker-speaking-at-${speaker.id}`}>Speaking at</p>
                                {speakerSessions.map(s => (
                                  <div key={s.id} className="text-xs text-purple-600 truncate" data-testid={`speaker-session-${speaker.id}-${s.id}`}>
                                    {s.title}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

          <div className={`space-y-6 ${embedded ? "event-registration-sidebar event-registration-scroll" : stepView ? "lg:sticky lg:top-0" : "lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto"}`}>
            {stepView ? funnelStepPanel : null}
            {/* Task #3508: group events are viewable by everyone but bookable
                only by members of the linked group — non-members get a
                join-the-group dialogue instead of the booking section. */}
            {!stepView && (() => {
              const joinGroupGateActive = !!event?.member_group_id && event.group_event_public !== true && (
                memberInfo
                  ? (myActiveGroupIdsFetched && !(myActiveGroupIds || []).includes(event.member_group_id))
                  : !!authResolved
              );
              if (joinGroupGateActive) {
                return (
                  <JoinGroupToBookCard
                    groupId={event.member_group_id}
                    groupName={event.member_group_name}
                    isAuthenticated={!!memberInfo}
                  />
                );
              }
              return (
                <BookingSection
                  openLogin={openLogin}
                  event={event}
                  sessions={sessions}
                  memberInfo={memberInfo}
                  organizationInfo={organizationInfo}
                  memberGroupIds={userMemberGroupIds}
                  cart={cart}
                  setCart={setCart}
                  editorMode={editorMode}
                  allocationContext={allocationContext}
                  onBookingComplete={() => { setCart({}); }}
                />
              );
            })()}
          </div>
        </div>
      </div>

      <Dialog open={showSpeakerModal} onOpenChange={setShowSpeakerModal}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{selectedSpeaker?.full_name || selectedSpeaker?.name}</DialogTitle>
          </DialogHeader>
          {selectedSpeaker && (() => {
            const modalDisplayName = selectedSpeaker.full_name || selectedSpeaker.name || '?';
            const modalSpeakerSessions = speakerSessionsMap[selectedSpeaker.id] || [];
            return (
              <div className="space-y-4">
                <div className="flex items-center gap-4">
                  <Avatar className="h-16 w-16">
                    {selectedSpeaker.profile_photo_url ? (
                      <AvatarImage src={selectedSpeaker.profile_photo_url} alt={modalDisplayName} />
                    ) : null}
                    <AvatarFallback className="bg-purple-100 text-purple-700 text-lg">
                      {modalDisplayName.charAt(0)}
                    </AvatarFallback>
                  </Avatar>
                  <div>
                    <div className="font-medium text-slate-900">{modalDisplayName}</div>
                    {selectedSpeaker.job_title && <div className="text-sm text-slate-500">{selectedSpeaker.job_title}</div>}
                    {selectedSpeaker.organization && <div className="text-sm text-slate-500">{selectedSpeaker.organization}</div>}
                  </div>
                </div>
                {modalSpeakerSessions.length > 0 && (
                  <div>
                    <div className="text-sm font-medium text-slate-700 mb-1">Sessions</div>
                    <div className="space-y-1">
                      {modalSpeakerSessions.map(s => (
                        <div key={s.id} className="text-sm text-purple-600" data-testid={`modal-speaker-session-${s.id}`}>{s.title}</div>
                      ))}
                    </div>
                  </div>
                )}
                {(selectedSpeaker.biography || selectedSpeaker.bio) && (
                  <div
                    className="prose prose-slate max-w-none text-sm"
                    dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(selectedSpeaker.biography || selectedSpeaker.bio) }}
                  />
                )}
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

    </div>
  );
}

/** Thin route adapter for the standalone complex-event page. */
export default function ComplexEventDetail() {
  const routeParams = useParams();
  const urlParams = new URLSearchParams(window.location.search);

  return (
    <ComplexEventDetailExperience
      eventId={urlParams.get('id')}
      eventSlug={routeParams.eventSlug || urlParams.get('slug')}
      embedded={urlParams.get('embed') === 'true'}
      editorMode={false}
      allocationToken={urlParams.get('allocation')}
    />
  );
}
