import { useTicketConfirmation } from "@/components/booking/useTicketConfirmation";
import { ticketConfirmation, requiresTicketConfirmation } from "@shared/ticketConfirmation.js";
import { useEventReservation, useOwnedEventReservation } from "@/contexts/EventReservationContext";
import { restoreReservationCart, heldReservationQuantity, isGuestOwnedReservation } from "@/lib/eventReservationSelection.mjs";
import { speakersInOrder } from "../../../shared/speakerOrder.js";
import RegistrationAssociationField from "@/components/booking/RegistrationAssociationField";
import { useUnifiedBookingCapability } from "@/hooks/useUnifiedBookingCapability";
import { ticketMemberPolicy } from "@/utils/publicTicketMembers";
import { useEventCodeOfConduct } from "@/hooks/useEventCodeOfConduct";
import CodeOfConductAcceptance from "@/components/booking/CodeOfConductAcceptance";
import { offerEventRegistrationConsent, cancelEventRegistrationConsent } from "@/components/booking/EventRegistrationConsent";
import { requireAttendeeJobTitle, missingAttendeeJobTitle } from "../../../shared/attendeeJobTitleRequirement.js";

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { base44 } from "@/api/base44Client";
import { publicClient } from "@/api/publicClient";
import { supabase } from "@/api/supabaseClient";
import { isImmediateEvent as isImmediateEventTiming } from "@shared/eventTiming";
import { useQuery } from "@tanstack/react-query";
import { useEventData, useEventDataBySlug, useMyGroupIds } from "@/hooks/useEventsData";
import PublicDocumentsSection from "@/components/events/PublicDocumentsSection";
import TicketRestrictionMessage from "@/components/events/TicketRestrictionMessage";
import { canLoginForTicket, ticketLoginInteraction } from "@/components/events/ticketLoginInteraction";
import "@/components/events/eventRegistrationLayout.css";
import JoinGroupToBookCard from "@/components/events/JoinGroupToBookCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from "@/components/ui/tooltip";
import { Calendar, MapPin, Clock, Users, ArrowLeft, Ticket, Plus, Loader2, Video, AlertTriangle, PoundSterling, User, Mic, ChevronRight, ChevronDown, ChevronUp, X, Lock, FileText, LogIn, Bird, ExternalLink } from "lucide-react";
import { getEffectiveTicketPrice, formatTicketPrice } from "@/lib/ticketPricing";
import { getTbcBookingReplacement, isTbcReplacementDisplayActive, resolveTbcCtaLabel } from "@/lib/tbcBookingReplacement.mjs";
import EarlyBirdCountdown from "@/components/EarlyBirdCountdown";
import { Checkbox } from "@/components/ui/checkbox";
import { format } from "date-fns";
import DOMPurify from "dompurify";
import { createPageUrl } from "@/utils";
import { formatEventTime, formatEventDate, getTimezoneAbbreviation } from "@/utils/timeFormat";
import TenantEventTimeDisplay from "@/components/events/TenantEventTimeDisplay";
import { mergeAllocationTicket } from "@/utils/privateTicketAudience";
import { useTicketViewerKey } from "@/hooks/useTicketViewerKey";
import { Link, useParams } from "react-router-dom";
import FunnelStepFallback from "@/components/booking/FunnelStepFallback";
import { toast } from "sonner";
import AttendeeList from "../components/booking/AttendeeList";
import AttendeeOptionsSelector from "../components/booking/AttendeeOptionsSelector";
import { isAttendeeOptionsCollectionEnabled } from "@/lib/attendeeOptionsSetting";
import PaymentOptions from "../components/booking/PaymentOptions";
import EventFunnelInPageJourney from "../components/booking/EventFunnelInPageJourney";
import ColleagueSelector from "../components/booking/ColleagueSelector";
import { membersCanRegisterOthers } from "../../../shared/eventRegisterOthers.js";
import { isGuestWaitingTicket, isGuestWaitingEvent } from "../../../shared/guestWaitingTicket.js";
import PageTour from "../components/tour/PageTour";
import EventSponsorsCard from "@/components/events/EventSponsorsCard";
import EventAwardsSection from "@/components/awards/EventAwardsSection";
import { EventDisclosureHeading, useEventDisclosure } from "@/components/events/EventDisclosure";
import TourButton from "../components/tour/TourButton";
import { getFocalPointStyle } from "@/components/FocalPointPicker";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { resolveProgramRegistrationAttempt, finishProgramRegistrationAttempt, hasProgramRegistrationAttempt } from '@/lib/programRegistrationAttempt.mjs';
import { useEventLogin } from "@/components/auth/useEventLogin";
import { useSpeakerModuleName } from "@/hooks/useSpeakerModuleName";
import { useEventSeatRealtime } from "@/hooks/useEventSeatRealtime";
import { useTicketAvailabilityRealtime } from "@/hooks/useTicketAvailabilityRealtime";
import BookmarkButton from "@/components/bookmarks/BookmarkButton";
import { getSeatStatusLabels } from "@/lib/seatStatusLabels";
import { normalizeAllocationContext } from "@/lib/eventAllocation.mjs";
import { useTicketReleaseClock } from "@/hooks/useTicketReleaseClock";
import { isTicketReleased, isTicketClosed } from "../../../shared/ticketRelease.js";

// Training agenda grouped by day with the same collapse behaviour/styling as
// the complex-event schedule (ComplexEventSchedule.jsx ScheduleGrid): chevron +
// calendar header, collapsed time range, item count, collapsed by default when
// multi-day, per-day toggle. Each header additionally shows the distinct
// agenda line type(s) for that day.
function TrainingAgendaSchedule({ agendaLines, eventSpeakers = [] }) {
  // User toggles stored as overrides so the multi-day default applies until
  // a day is clicked (mirrors ScheduleGrid's dayOverrides pattern).
  const [dayOverrides, setDayOverrides] = useState({});

  const days = useMemo(() => {
    const map = {};
    (agendaLines || []).forEach((line) => {
      const key = line.start_date || 'unscheduled';
      if (!map[key]) map[key] = { dateKey: key, lines: [] };
      map[key].lines.push(line);
    });
    return Object.values(map).sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
  }, [agendaLines]);

  const defaultCollapsed = days.length > 1;
  const isDayCollapsed = (key) => (dayOverrides[key] !== undefined ? dayOverrides[key] : defaultCollapsed);
  const toggleDay = (key) => setDayOverrides((prev) => ({ ...prev, [key]: !isDayCollapsed(key) }));

  const fmtAgendaTime = (t) => {
    const m = String(t || '').match(/^(\d{2}):(\d{2})/);
    if (!m) return '';
    return format(new Date(2000, 0, 1, Number(m[1]), Number(m[2])), 'h:mm a');
  };

  return (
    <div className="space-y-8">
      {days.map((day, dayIndex) => {
        const collapsed = isDayCollapsed(day.dateKey);
        const dayLabel = day.dateKey !== 'unscheduled'
          ? format(new Date(`${day.dateKey}T00:00:00`), 'EEEE, MMMM d, yyyy')
          : 'Date to be confirmed';
        // Day time range: earliest start time to latest end time (HH:MM strings
        // compare correctly lexicographically).
        let dayStart = null;
        let dayEnd = null;
        day.lines.forEach((l) => {
          const st = String(l.start_time || '').slice(0, 5);
          const et = String(l.end_time || '').slice(0, 5);
          if (st && (!dayStart || st < dayStart)) dayStart = st;
          if (et && (!dayEnd || et > dayEnd)) dayEnd = et;
        });
        const dayTypes = [...new Set(day.lines.map((l) => l.item_type).filter(Boolean))];

        return (
          <div key={day.dateKey} data-testid={`agenda-day-${dayIndex}`}>
            <button
              type="button"
              onClick={() => toggleDay(day.dateKey)}
              className="text-lg font-semibold text-slate-900 mb-4 flex items-center gap-2 flex-wrap hover-elevate active-elevate-2 rounded-md px-2 py-1 -ml-2 w-auto text-left"
              data-testid={`agenda-day-toggle-${dayIndex}`}
            >
              {collapsed ? <ChevronRight className="w-5 h-5 text-indigo-600" /> : <ChevronDown className="w-5 h-5 text-indigo-600" />}
              <Calendar className="w-5 h-5 text-indigo-600" />
              {dayLabel}
              {collapsed && dayStart && (
                <span className="text-sm font-normal text-slate-600" data-testid={`agenda-day-times-${dayIndex}`}>
                  {fmtAgendaTime(dayStart)}{dayEnd && dayEnd > dayStart ? ` - ${fmtAgendaTime(dayEnd)}` : ''}
                </span>
              )}
              {dayTypes.length > 0 && (
                <span className="text-sm font-normal text-slate-600" data-testid={`agenda-day-types-${dayIndex}`}>
                  {dayTypes.join(', ')}
                </span>
              )}
              <span className="text-sm font-normal text-slate-500">
                ({day.lines.length} {day.lines.length === 1 ? 'item' : 'items'})
              </span>
            </button>

            {collapsed ? null : (
              <div className="space-y-3">
                {day.lines.map((line, index) => (
                  <div
                    key={line.id || index}
                    className="p-3 rounded-lg border border-slate-200 space-y-2"
                    data-testid={`agenda-line-${line.id || index}`}
                  >
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div className="text-sm font-medium text-slate-900 flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {line.start_date && new Date(`${line.start_date}T00:00:00`).toLocaleDateString(undefined, {
                          weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
                        })}
                        {line.start_time && <> {String(line.start_time).slice(0, 5)}</>}
                        {line.end_date && line.end_date !== line.start_date ? (
                          <> – {new Date(`${line.end_date}T00:00:00`).toLocaleDateString(undefined, {
                            weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
                          })}{line.end_time && <> {String(line.end_time).slice(0, 5)}</>}</>
                        ) : (
                          line.end_time && <> – {String(line.end_time).slice(0, 5)}</>
                        )}
                      </div>
                      {line.item_type && (
                        <Badge variant="secondary" className="text-xs">{line.item_type}</Badge>
                      )}
                    </div>
                    {line.description && (
                      <p className="text-sm text-slate-600">{line.description}</p>
                    )}
                    {line.location && (
                      <div className="text-sm text-slate-600 flex items-center gap-1">
                        <MapPin className="h-3 w-3" />
                        {line.location}
                      </div>
                    )}
                    {/* Per-item speakers/sponsors (Task #3436) */}
                    {Array.isArray(line.speaker_ids) && line.speaker_ids.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-1" data-testid={`agenda-speakers-${line.id || index}`}>
                        {line.speaker_ids.map((sid) => {
                          const sp = eventSpeakers.find((s) => s.id === sid);
                          if (!sp) return null;
                          return (
                            <span key={sid} className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-full bg-purple-50 border border-purple-100 text-xs text-purple-800">
                              {sp.profile_photo_url ? (
                                <img src={sp.profile_photo_url} alt={sp.full_name} className="w-5 h-5 rounded-full object-cover" />
                              ) : (
                                <Mic className="w-3 h-3 text-purple-500" />
                              )}
                              {sp.full_name}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {Array.isArray(line.sponsors) && line.sponsors.length > 0 && (
                      <div className="flex flex-wrap items-center gap-3 pt-1" data-testid={`agenda-sponsors-${line.id || index}`}>
                        {line.sponsors.map((sp) => (
                          <span key={sp.id} className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                            {sp.logo_url && (
                              <img src={sp.logo_url} alt={sp.name} className="w-5 h-5 rounded object-contain bg-white border border-slate-200" />
                            )}
                            {sp.website_url ? (
                              <a href={sp.website_url} target="_blank" rel="noopener noreferrer" className="hover:text-blue-600 underline-offset-2 hover:underline">{sp.name}</a>
                            ) : (
                              sp.name
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                    {line.zoom_join_url && (
                      <div className="pt-1">
                        <a
                          href={line.zoom_join_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-700 font-medium"
                          data-testid={`link-agenda-zoom-${line.id || index}`}
                        >
                          <Video className="h-4 w-4" />
                          Join online session
                        </a>
                      </div>
                    )}
                    {line.lms_url && (
                      <div className="pt-1">
                        <a
                          href={line.lms_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-700 font-medium"
                          data-testid={`link-agenda-lms-${line.id || index}`}
                        >
                          Open learning platform
                        </a>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Complete event-detail experience.
 *
 * Route concerns deliberately stay outside this component so it can also be
 * hosted in another surface (for example, a page builder). `embedded` only
 * removes page-level chrome; it does not trim any event content.
 */
export function EventDetailsExperience({
  eventId: explicitEventId = null,
  eventSlug: explicitEventSlug = null,
  embedded = false,
  editorMode = false,
  embedTenant = null,
  notifyIframeResize = false,
  debugMode = false,
  allocationToken = null,
  // Funnel step view: event content only, with the step's choices in place of
  // the booking column. Unset everywhere else, so normal pages are unchanged.
  funnelStepPanel = null,
}) {
  const stepView = Boolean(funnelStepPanel);
  const ownedReservation = useOwnedEventReservation();
  const ownedGuest = isGuestOwnedReservation(ownedReservation?.snapshot);
  const { memberInfo: browserMemberInfo, organizationInfo: browserOrganizationInfo, memberRole: browserMemberRole, authResolved, sessionValidated, roleStatus, isFeatureExcluded: browserIsFeatureExcluded, reloadMemberInfo, refreshOrganizationInfo } = useMemberAccess();
  // A later browser login never upgrades the audience or purchaser of an
  // already-owned guest reservation. Ownership remains API/cookie verified.
  const memberInfo = ownedGuest ? null : browserMemberInfo;
  const organizationInfo = ownedGuest ? null : browserOrganizationInfo;
  const memberRole = ownedGuest ? null : browserMemberRole;
  const isFeatureExcluded = ownedGuest ? undefined : browserIsFeatureExcluded;
  const [selectedProgramOwner, setSelectedProgramOwner] = useState(null);
  const programTicketOwner = selectedProgramOwner || (organizationInfo?.id ? 'organization' : 'member');
  const { data: personalProgramBalances = {}, error: personalProgramError } = useQuery({
    queryKey: ['personal-program-entitlements', memberInfo?.id],
    enabled: !!memberInfo?.id,
    queryFn: async () => {
      const response = await base44.functions.invoke('getProgramEntitlements', {});
      if (response.data?.error) throw new Error(response.data.error);
      return response.data.personal_balances;
    },
  });
  useEffect(() => {
    if (personalProgramError) toast.error(personalProgramError.message);
  }, [personalProgramError]);
  const { openLogin, loginModal } = useEventLogin();
  const { singular: speakerSingular, plural: speakerPlural } = useSpeakerModuleName();
  const [showTour, setShowTour] = useState(false);
  const [tourAutoShow, setTourAutoShow] = useState(false);

  const currentMemberInfo = authResolved && sessionValidated && roleStatus === 'ready' ? memberInfo : null;
  const viewerKey = useTicketViewerKey(currentMemberInfo);

  const [attendees, setAttendees] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [registrationMode, setRegistrationMode] = useState('colleagues');
  const [memberAttending, setMemberAttending] = useState(false);
  const [activeRegistrationPanel, setActiveRegistrationPanel] = useState(null); // 'team' | 'external' | null
  const [selectedTicketClassId, setSelectedTicketClassId] = useState(() => ownedReservation
    ? Object.keys(restoreReservationCart(ownedReservation.offer))[0] || null : null);
  const confirmedTicketSelection = useRef(null);
  const [earlyBirdExpiredTick, setEarlyBirdExpiredTick] = useState(0);
  const handleEarlyBirdExpired = useCallback(() => setEarlyBirdExpiredTick(t => t + 1), []);
  const [paymentCanProceed, setPaymentCanProceed] = useState(false);
  
  // External attendee form state
  const [externalEmail, setExternalEmail] = useState('');
  const [externalFirstName, setExternalFirstName] = useState('');
  const [externalLastName, setExternalLastName] = useState('');
  const [externalValidating, setExternalValidating] = useState(false);

  // Modal states for speaker profiles
  const [showSpeakerModal, setShowSpeakerModal] = useState(false);
  const [selectedSpeaker, setSelectedSpeaker] = useState(null);
  
  // Description accordion state
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);

  // Terms and conditions state
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [thirdPartyConsent, setThirdPartyConsent] = useState(true);
  
  // Guest registration form state (for non-logged-in users)
  const [guestBookingForSelf, setGuestBookingForSelf] = useState(null);
  const [guestInfo, setGuestInfo] = useState({
    first_name: '',
    last_name: '',
    email: '',
    organization: '',
    phone: '',
    job_title: '',
    dietary_selections: [],
    allergy_selections: [],
    accessibility_selections: []
  });

  const [showMemberEmailModal, setShowMemberEmailModal] = useState(false);
  const [checkingMemberEmail, setCheckingMemberEmail] = useState(false);
  const [guestEmailIsMember, setGuestEmailIsMember] = useState(false);

  // Check if user is a guest (not logged in)
  const isGuestCheckout = !currentMemberInfo;

  // Track if initialization has completed to prevent resets on subsequent renders
  const hasInitialized = useRef(null);

  const { data: allocationPayload, isLoading: allocationLoading, error: allocationError } = useQuery({
    queryKey: ['event-allocation-context', allocationToken, ...viewerKey],
    queryFn: () => publicClient.getEventAllocationContext(allocationToken),
    enabled: Boolean(allocationToken),
    retry: false,
  });
  const allocationContext = useMemo(() => allocationToken ? normalizeAllocationContext(allocationPayload) : null, [allocationPayload, allocationToken]);
  const allocationMode = Boolean(allocationToken && allocationContext?.eventId);
  useEffect(() => {
    if (!allocationMode) return;
    setGuestInfo((current) => ({
      ...current,
      email: allocationContext.delegateEmail || current.email,
      first_name: allocationContext.delegateFirstName || current.first_name,
      last_name: allocationContext.delegateLastName || current.last_name,
      organization: allocationContext.organizationName || current.organization,
    }));
    if (allocationContext.delegateEmail) {
      setRegistrationMode('colleagues');
      setAttendees((current) => current.length ? current : [{
        email: allocationContext.delegateEmail,
        first_name: allocationContext.delegateFirstName || '',
        last_name: allocationContext.delegateLastName || '',
        organization: allocationContext.organizationName || '',
        isValid: true,
        validationStatus: 'external',
      }]);
    }
  }, [allocationMode, allocationContext?.delegateEmail, allocationContext?.delegateFirstName, allocationContext?.delegateLastName, allocationContext?.organizationName]);
  const slugToResolve = allocationMode ? null : explicitEventSlug;
  const isSlugLookup = !!slugToResolve && !explicitEventId;
  const { data: slugResolvedEvent, isLoading: isSlugLoading } = useEventDataBySlug(isSlugLookup ? slugToResolve : null);
  const eventId = allocationContext?.eventId || explicitEventId || (slugResolvedEvent?.id) || null;
  useEffect(() => {
    if (!eventId || !authResolved || allocationToken || editorMode) return;
    const context = { eventId, memberId: currentMemberInfo?.id };
    void offerEventRegistrationConsent(null, context);
    return () => cancelEventRegistrationConsent(context);
  }, [eventId, currentMemberInfo?.id, authResolved, allocationToken, editorMode]);
  const isEmbedMode = embedded;

  // Notify parent iframe of height changes for embed mode
  const notifyParentResize = useCallback(() => {
    if (!notifyIframeResize || editorMode) return;
    setTimeout(() => {
      const height = document.documentElement.scrollHeight;
      window.parent.postMessage({ 
        type: 'iconn-event-resize', 
        height,
        eventId,
        tenant: embedTenant
      }, '*');
    }, 100);
  }, [notifyIframeResize, editorMode, eventId, embedTenant]);

  // Watch for resize in embed mode
  useEffect(() => {
    if (!notifyIframeResize || editorMode) return;
    notifyParentResize();
    const resizeObserver = new ResizeObserver(() => {
      notifyParentResize();
    });
    resizeObserver.observe(document.body);
    return () => resizeObserver.disconnect();
  }, [notifyIframeResize, editorMode, notifyParentResize]);

  // Determine if tours should be shown for this user (never in embed mode)
  const shouldShowTours = !isEmbedMode && !editorMode && !stepView && memberRole?.show_tours !== false;

  // Check if user has seen this page's tour
  const hasSeenTour = currentMemberInfo?.page_tours_seen?.EventDetails === true;

  // Auto-show tour on first visit if tours are enabled
  React.useEffect(() => {
    if (shouldShowTours && !hasSeenTour && currentMemberInfo) {
      setTourAutoShow(true);
      setShowTour(true);
    }
  }, [shouldShowTours, hasSeenTour, currentMemberInfo]);

  // Initialization useEffect - now only runs once per eventId change
  // Always defaults to 'colleagues' mode with Attendees card shown
  useEffect(() => {
    console.log('[EventDetails] Initialization useEffect - hasInitialized.current:', hasInitialized.current, 'eventId:', eventId);
    
    // Only run initialization logic once per eventId
    if (hasInitialized.current === eventId) {
      console.log('[EventDetails] Already initialized for this eventId, skipping initialization');
      return;
    }

    console.log('[EventDetails] Running initialization logic');
    hasInitialized.current = eventId; // Mark as initialized for this eventId

    if (ownedReservation) {
      const restored = restoreReservationCart(ownedReservation.offer);
      const [ticketId, item] = Object.entries(restored)[0] || [];
      const savedAnswers = ownedReservation.offer.draft?.answers;
      setAttendees(item?.attendees || []);
      if (ticketId) setSelectedTicketClassId(ticketId);
      if (savedAnswers?.purchaser || ownedReservation.snapshot.purchaser) setGuestInfo(previous => ({ ...previous,
        ...(ownedReservation.snapshot.purchaser || savedAnswers.purchaser),
        ...(item?.attendees?.[0] || {}) }));
      setGuestBookingForSelf(false);
      return;
    }
    setSelectedTicketClassId(null);
    if (currentMemberInfo && eventId) {
      const savedRegistration = sessionStorage.getItem(`event_registration_${eventId}`);
      console.log('[EventDetails] Saved registration in sessionStorage:', savedRegistration ? 'exists' : 'not found');

      if (savedRegistration) {
        let { attendees: savedAttendees, memberAttending: savedMemberAttending } = JSON.parse(savedRegistration);
        console.log('[EventDetails] Loaded saved registration - attendees:', savedAttendees.length);

        setAttendees(savedAttendees);
        setRegistrationMode('colleagues');
        setMemberAttending(savedMemberAttending !== undefined ? savedMemberAttending : false);
        setActiveRegistrationPanel(null);
      } else {
        // No saved registration - set defaults
        console.log('[EventDetails] No saved registration - initializing defaults');
        setRegistrationMode('colleagues');
        setMemberAttending(false);
        setAttendees([]);
        setActiveRegistrationPanel(null);
      }
    } else {
      // For unauthenticated users
      console.log('[EventDetails] No memberInfo - setting up for unauthenticated user');
      setAttendees([]);
      setRegistrationMode('colleagues');
      setMemberAttending(false);
      setActiveRegistrationPanel(null);
    }
  }, [eventId]); // CRITICAL: Only depends on eventId

  // Separate useEffect to save state to sessionStorage
  useEffect(() => {
    // Only save if initialization has completed for the current eventId
    if (!ownedReservation && !editorMode && eventId && currentMemberInfo && hasInitialized.current === eventId) {
      const registrationData = {
        attendees,
        registrationMode,
        memberAttending
      };
      sessionStorage.setItem(`event_registration_${eventId}`, JSON.stringify(registrationData));
    }
  }, [attendees, registrationMode, memberAttending, eventId, currentMemberInfo, editorMode]);

  // Resolve waiting mode before realtime notifications: interest never sells out.
  const { data: fetchedEvent, isLoading } = useEventData(ownedReservation ? null : eventId);
  const event = useMemo(() => {
    if (!ownedReservation) return fetchedEvent;
    const authorized = ownedReservation.offer.event;
    let pricing = authorized.pricing_config;
    if (typeof pricing === 'string') { try { pricing = JSON.parse(pricing); } catch { pricing = {}; } }
    return { ...authorized, pricing_config: { ...pricing, ticket_classes: ownedReservation.offer.tickets,
      ticket_classes_configured: true } };
  }, [fetchedEvent, ownedReservation?.offer]);
  const reservation = useEventReservation({ eventId, eventKind: 'simple', viewerKey, selectedTicketIds: selectedTicketClassId ? [selectedTicketClassId]
    : event?.pricing_config?.ticket_classes?.length || event?.pricing_config?.ticket_classes_configured ? [] : ['default'],
    enabled: authResolved && !!event && !editorMode && !stepView && !allocationToken && event.waiting_list_enabled !== true });
  const unifiedCapability = useUnifiedBookingCapability({ eventId, viewerId: currentMemberInfo?.id,
    tenantId: currentMemberInfo?.tenant_id || event?.tenant_id,
    enabled: !ownedReservation && authResolved && !!event && (event.waiting_list_enabled === true || !event.program_tag) });
  const unifiedBooking = !ownedReservation && unifiedCapability.data?.version === 2 && unifiedCapability.data.enabled;
  // Owned answers have already passed the reservation contract. Do not turn a
  // previously optional organisation into a new required field when discovery
  // is intentionally disabled to avoid adopting a later login's customer.
  const guestOrganizationOptional = Boolean(ownedReservation) || unifiedBooking;
  const isGuestFormValid = guestInfo.first_name.trim() !== '' && guestInfo.last_name.trim() !== ''
    && guestInfo.email.includes('@') && (guestOrganizationOptional || event?.waiting_list_enabled === true
      || guestInfo.organization.trim() !== '');
  // Set up realtime subscription for seat updates
  const { isConnected: realtimeConnected } = useEventSeatRealtime(eventId, {
    showSoldOutToast: event?.waiting_list_enabled !== true,
    onSoldOut: () => {
      console.log('[EventDetails] Event sold out via realtime update');
    }
  });

  // Use hybrid hook (authenticated: base44, public: publicClient)
  const speakerDisclosure = useEventDisclosure(event?.id, event?.speaker_display_mode);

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

      let ogTitle = document.querySelector('meta[property="og:title"]');
      if (!ogTitle) {
        ogTitle = document.createElement('meta');
        ogTitle.setAttribute('property', 'og:title');
        document.head.appendChild(ogTitle);
      }
      ogTitle.content = event.seo_title || event.title || '';

      let ogDescription = document.querySelector('meta[property="og:description"]');
      if (!ogDescription) {
        ogDescription = document.createElement('meta');
        ogDescription.setAttribute('property', 'og:description');
        document.head.appendChild(ogDescription);
      }
      ogDescription.content = event.seo_description || event.summary || '';

      if (event.image_url) {
        let ogImage = document.querySelector('meta[property="og:image"]');
        if (!ogImage) {
          ogImage = document.createElement('meta');
          ogImage.setAttribute('property', 'og:image');
          document.head.appendChild(ogImage);
        }
        ogImage.content = event.image_url;
      }

      let ogType = document.querySelector('meta[property="og:type"]');
      if (!ogType) {
        ogType = document.createElement('meta');
        ogType.setAttribute('property', 'og:type');
        document.head.appendChild(ogType);
      }
      ogType.content = 'event';
    }

    return () => {
      document.title = 'Portal';
    };
  }, [event, editorMode, stepView]);

  const { data: eventSessions = [] } = useQuery({
    queryKey: ['event-sessions', event?.id],
    queryFn: async () => {
      const response = await fetch(`/api/complex-event-sessions/public?event_id=${event.id}`, { credentials: 'include' });
      if (!response.ok) return [];
      return response.json();
    },
    enabled: !!event?.id && !!event?.is_complex
  });

  // Training-event agenda lines (Task #3419). Never fetched for immediate events.
  const { data: agendaLines = [] } = useQuery({
    queryKey: ['event-agenda', event?.id],
    queryFn: async () => {
      const response = await fetch(`/api/public/event-agenda?event_id=${event.id}`, { credentials: 'include' });
      if (!response.ok) return [];
      return response.json();
    },
    enabled: !!event?.id && !!event?.is_training && !isImmediateEventTiming(event?.status)
  });

  // Speakers assigned to this event — event-level plus any per-agenda-item
  // speakers (Task #3436, additive resolution).
  const allSpeakerIds = useMemo(() => {
    const ids = new Set(!event?.is_training && Array.isArray(event?.speaker_ids) ? event.speaker_ids.filter(Boolean) : []);
    (agendaLines || []).forEach((l) => (Array.isArray(l.speaker_ids) ? l.speaker_ids : []).forEach((id) => id && ids.add(id)));
    return [...ids];
  }, [event?.speaker_ids, event?.is_training, agendaLines]);

  const { data: eventSpeakers = [] } = useQuery({
    queryKey: ['event-speakers', allSpeakerIds],
    queryFn: async () => speakersInOrder(allSpeakerIds, await publicClient.listSpeakers(allSpeakerIds)),
    enabled: allSpeakerIds.length > 0
  });

  // Query for all system settings (using public endpoint for unauthenticated access)
  const { data: systemSettings = [], isLoading: titleSettingsLoading, isError: titleSettingsError } = useQuery({
    queryKey: ['public-system-settings'],
    queryFn: () => publicClient.listSystemSettings()
  });

  // Reset terms acceptance when event changes or terms content changes
  const codeOfConduct = useEventCodeOfConduct(systemSettings, eventId, !titleSettingsLoading && !titleSettingsError);
  // This must be placed before any early returns to maintain hooks order
  const termsSettingValue = Array.isArray(systemSettings) 
    ? systemSettings.find(s => s.setting_key === 'event_booking_terms')?.setting_value || ''
    : '';
  useEffect(() => {
    setTermsAccepted(false);
    setThirdPartyConsent(true);
  }, [eventId, termsSettingValue]);

  // Query for webinar join link visibility settings (using public endpoint)
  const { data: joinLinkSettings } = useQuery({
    queryKey: ['public-webinar-join-link-settings'],
    queryFn: async () => {
      const allSettings = await publicClient.listSystemSettings();
      const setting = allSettings.find(s => s.setting_key === 'webinar_show_join_link');
      if (setting && setting.setting_value) {
        try {
          return JSON.parse(setting.setting_value);
        } catch {
          return {};
        }
      }
      return {};
    }
  });

  // Query for webinars to match URLs to webinar IDs
  // Only runs for authenticated users - skipped on public pages
  const { data: webinars = [] } = useQuery({
    queryKey: ['/api/zoom/webinars'],
    queryFn: async () => {
      try {
        const response = await fetch('/api/zoom/webinars');
        if (!response.ok) return [];
        return await response.json();
      } catch {
        return [];
      }
    },
    enabled: !!memberInfo // Only fetch when authenticated
  });

  // Query for meetings to match URLs to meeting IDs
  // Only runs for authenticated users - skipped on public pages
  const { data: meetings = [] } = useQuery({
    queryKey: ['/api/zoom/meetings'],
    queryFn: async () => {
      try {
        const response = await fetch('/api/zoom/meetings');
        if (!response.ok) return [];
        return await response.json();
      } catch {
        return [];
      }
    },
    enabled: !!memberInfo // Only fetch when authenticated
  });

  // Determine if this is an online event and if join link should be shown
  const isOnlineEvent = event?.location?.toLowerCase().startsWith('online');
  const hasUrlInLocation = event?.location?.includes('https://') || event?.location?.includes('http://');
  
  // Find matching webinar or meeting by URL if location contains a URL
  const getZoomIdFromLocation = () => {
    if (!hasUrlInLocation || !event?.location) return { type: null, id: null };
    const urlMatch = event.location.match(/https?:\/\/[^\s]+/);
    if (!urlMatch) return { type: null, id: null };
    const url = urlMatch[0];
    
    // Check webinars first
    if (webinars?.length) {
      const matchingWebinar = webinars.find(w => w.join_url === url);
      if (matchingWebinar) return { type: 'webinar', id: matchingWebinar.id };
    }
    
    // Then check meetings
    if (meetings?.length) {
      const matchingMeeting = meetings.find(m => m.join_url === url);
      if (matchingMeeting) return { type: 'meeting', id: matchingMeeting.id };
    }
    
    return { type: null, id: null };
  };

  // Check if join link should be shown based on settings
  const shouldShowJoinLink = () => {
    if (!isOnlineEvent || !hasUrlInLocation) return false;
    const { id: zoomId } = getZoomIdFromLocation();
    if (!zoomId || !joinLinkSettings) return false;
    return joinLinkSettings[zoomId] === true;
  };

  // ========== PRICING/TICKET CLASS HOOKS - MUST BE BEFORE EARLY RETURNS ==========
  // These hooks MUST be called unconditionally to avoid React hooks order violations
  
  // Determine if this is a one-off event (guard for null event)
  const isOneOffEvent = event && (event.waiting_list_enabled === true || !event.program_tag || event.program_tag === "");

  // TBC events with "Replace standard booking elements" on: the right column's
  // ticket price / booking summary displays are replaced by a helper-message
  // card and the confirm button (label overridden). Ticket selection, attendee
  // inputs, booking action and terms enforcement are unchanged.
  const waitingListEnabled = event?.waiting_list_enabled === true;
  const tbcBookingReplacement = waitingListEnabled ? null : getTbcBookingReplacement(event);
  const tbcBookingReplacementActive = !!tbcBookingReplacement;
  
  // Get the user's role ID
  const userRoleId = memberRole?.id || currentMemberInfo?.role_id;

  // Load the current member's group assignments so tickets that are
  // restricted by member_group_ids can be matched on the frontend.
  const { data: userMemberGroupIds = [] } = useQuery({
    queryKey: ['member_group_assignment', currentMemberInfo?.id],
    enabled: !!currentMemberInfo?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('member_group_assignment')
        .select('group_id')
        .eq('member_id', currentMemberInfo.id);
      if (error || !Array.isArray(data)) return [];
      return data.map(r => r.group_id).filter(Boolean);
    }
  });
  
  // Tenant-customizable seat-status labels (Event Settings)
  const seatStatusLabels = useMemo(() => getSeatStatusLabels(systemSettings), [systemSettings]);

  // Tenant-wide toggle: when disabled, expose empty option lists so the
  // attendee options selector never renders and no selections can be made.
  const collectAttendeeOptionsEnabled = isAttendeeOptionsCollectionEnabled(systemSettings);

  // One-off event pricing calculations - parse if it's a JSON string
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

  const pricingConfig = useMemo(() => {
    // Guard for missing event or not a one-off event
    if (!event || !isOneOffEvent || !event.pricing_config) return null;
    
    let parsed = null;
    
    // Handle case where pricing_config is a JSON string from the database
    if (typeof event.pricing_config === 'string') {
      try {
        parsed = JSON.parse(event.pricing_config);
      } catch (e) {
        console.error('Failed to parse pricing_config:', e);
        return null;
      }
    } else if (typeof event.pricing_config === 'object' && event.pricing_config !== null) {
      // Already an object - make a shallow copy to avoid mutation issues
      parsed = { ...event.pricing_config };
    }
    
    // Validate that parsed is a plain object
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      console.error('pricing_config is not a valid object:', parsed);
      return null;
    }
    
    return parsed;
  }, [event, isOneOffEvent]);

  // Truly absent legacy pricing is not the same as a configured ticket list
  // with no purchasable classes (or an invalid config). Only the former has no
  // ticket selection to make.
  const legacyWithoutPricingConfig = isOneOffEvent
    && (event?.pricing_config == null || event.pricing_config === '');
  
  // Set up realtime subscription for ticket class availability updates
  // MUST be after pricingConfig is defined to seed initial state
  const { ticketClassAvailability, getTicketClassAvailability } = useTicketAvailabilityRealtime(eventId, {
    showSoldOutToast: !waitingListEnabled,
    initialPricingConfig: pricingConfig, // Seed with initial data
    onTicketSoldOut: (ticketClassId, ticketClassName) => {
      console.log('[EventDetails] Ticket class sold out via realtime update:', ticketClassName);
    }
  });
  
  // Get ALL normalized ticket classes (for display purposes when "show all" toggle is on)
  const allNormalizedTickets = useMemo(() => {
    if (!isOneOffEvent || !pricingConfig) return [];
    
    // Ensure ticket_classes is an array
    const rawTicketClasses = pricingConfig.ticket_classes;
    const ticketClasses = mergeAllocationTicket(Array.isArray(rawTicketClasses) ? rawTicketClasses : [], allocationPayload, allocationMode ? allocationContext : null);
    
    // If no ticket classes defined, use legacy single-price format
    if (ticketClasses.length === 0) {
      // Only suppress the legacy default when the server confirms that
      // configured classes were redacted. Historic empty arrays remain legacy.
      if (pricingConfig.ticket_classes_configured === true) return [];
      return [{
        id: 'default',
        name: 'Standard Ticket',
        price: Number(pricingConfig.ticket_price) || 0,
        role_ids: [],
        member_group_ids: [],
        is_default: true,
        visibility_mode: 'members_only', // Legacy tickets are members only
        role_match_only: false,
        offer_type: String(pricingConfig.offer_type || 'none'),
        bogo_logic_type: String(pricingConfig.bogo_logic_type || 'buy_x_get_y_free'),
        bogo_buy_quantity: Number(pricingConfig.bogo_buy_quantity) || 0,
        bogo_get_free_quantity: Number(pricingConfig.bogo_get_free_quantity) || 0,
        bulk_discount_threshold: Number(pricingConfig.bulk_discount_threshold) || 0,
        bulk_discount_percentage: Number(pricingConfig.bulk_discount_percentage) || 0
      }];
    }
    
    // Normalize ticket classes with backwards compatibility for is_public field
    return ticketClasses
      .filter(tc => tc && typeof tc === 'object' && (tc.audience_mode !== 'selected_members' || (currentMemberInfo && tc.private_ticket_eligible === true) || (allocationMode && tc.allocation_ticket_eligible === true && String(tc.id) === String(allocationContext.ticketTypeId))))
      .map(tc => {
        // Handle backwards compatibility: convert is_public to visibility_mode
        let visibilityMode = tc.visibility_mode;
        if (!visibilityMode) {
          // Legacy tickets: if is_public was true, treat as 'members_and_public', otherwise 'members_only'
          // Handle various truthy/falsy representations of is_public (string "true"/"false", number 1/0, boolean)
          const isPublicValue = tc.is_public;
          const isPublicBool = isPublicValue === true || isPublicValue === 1 || isPublicValue === 'true' || isPublicValue === '1';
          visibilityMode = isPublicBool ? 'members_and_public' : 'members_only';
        }
        
        return {
          ...ticketConfirmation(tc),
          audience_mode: tc.audience_mode || 'legacy',
          allocation_ticket_eligible: tc.allocation_ticket_eligible === true,
          private_ticket_eligible: tc.private_ticket_eligible === true,
          organization_type_eligible: tc.organization_type_eligible === true,
          id: String(tc.id || `ticket-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`),
          name: String(tc.name || 'Ticket'),
          price: Number(tc.price) || 0,
          is_free: Boolean(tc.is_free),
          currency: tc.currency,
          release_at: tc.release_at ?? null,
          release_timezone: tc.release_timezone ?? null,
          close_at: tc.close_at ?? null,
          close_timezone: tc.close_timezone ?? null,
          role_ids: Array.isArray(tc.role_ids) ? tc.role_ids : [],
          member_group_ids: Array.isArray(tc.member_group_ids) ? tc.member_group_ids : [],
          is_default: Boolean(tc.is_default),
          visibility_mode: visibilityMode,
          ...ticketMemberPolicy({ ...tc, visibility_mode: visibilityMode }),
          role_match_only: Boolean(tc.role_match_only),
          offer_type: String(tc.offer_type || 'none'),
          bogo_logic_type: String(tc.bogo_logic_type || 'buy_x_get_y_free'),
          bogo_buy_quantity: Number(tc.bogo_buy_quantity) || 0,
          bogo_get_free_quantity: Number(tc.bogo_get_free_quantity) || 0,
          bulk_discount_threshold: Number(tc.bulk_discount_threshold) || 0,
          bulk_discount_percentage: Number(tc.bulk_discount_percentage) || 0,
          // Ticket class availability fields (count-based: available_count is a
          // fixed maximum; sold_count/is_sold_out come from the public API)
          available_count: tc.available_count,
          is_unlimited_tickets: tc.is_unlimited_tickets,
          sold_count: typeof tc.sold_count === 'number' ? tc.sold_count : undefined,
          is_sold_out: typeof tc.is_sold_out === 'boolean' ? tc.is_sold_out : undefined,
          // Group ticket fields
          is_group_ticket: Boolean(tc.is_group_ticket),
          group_size: tc.group_size ? Number(tc.group_size) : null,
          group_cutoff_date: tc.group_cutoff_date || null,
          early_bird_enabled: Boolean(tc.early_bird_enabled),
          early_bird_price: tc.early_bird_price != null ? Number(tc.early_bird_price) : null,
          early_bird_deadline: tc.early_bird_deadline || null
        };
      });
  }, [isOneOffEvent, pricingConfig, currentMemberInfo, allocationPayload, allocationContext, allocationMode]);
  
  const releaseNowMs = useTicketReleaseClock(allNormalizedTickets);

  // Count-based availability helpers (Task #1758). available_count is a fixed
  // maximum; availability is derived from confirmed-booking counts. Prefer live
  // realtime data, otherwise fall back to the sold_count / is_sold_out embedded
  // on the ticket by the public API.
  const getTicketSoldOut = (ticket) => {
    if (waitingListEnabled) return false;
    if (!ticket) return false;
    const held = heldReservationQuantity(ownedReservation?.snapshot, ownedReservation?.offer.nodeId, ticket.id);
    const quantity = isGuestCheckout ? 1 : attendees.filter(person => person.isValid).length;
    if (held > 0 && quantity <= held) return false;
    const realtimeAvail = getTicketClassAvailability(String(ticket.id));
    if (realtimeAvail) {
      return realtimeAvail.isSoldOut === true;
    }
    const rawAvailCount = ticket.available_count;
    const isUnlimited = ticket.is_unlimited_tickets === true ||
      rawAvailCount === null || rawAvailCount === undefined || rawAvailCount === '';
    if (isUnlimited) return false;
    if (typeof ticket.is_sold_out === 'boolean') return ticket.is_sold_out;
    const max = Number(rawAvailCount);
    if (!Number.isFinite(max)) return false;
    const sold = typeof ticket.sold_count === 'number' ? ticket.sold_count : 0;
    return (max - sold) <= 0;
  };

  // Remaining tickets for display. Returns null for unlimited / no enforceable
  // maximum (caller should not show a count in that case).
  const getTicketRemaining = (ticket) => {
    if (waitingListEnabled) return null;
    if (!ticket) return null;
    const realtimeAvail = getTicketClassAvailability(String(ticket.id));
    if (realtimeAvail) {
      if (realtimeAvail.is_unlimited_tickets || realtimeAvail.remaining === null) return null;
      return Math.max(0, realtimeAvail.remaining);
    }
    const rawAvailCount = ticket.available_count;
    const isUnlimited = ticket.is_unlimited_tickets === true ||
      rawAvailCount === null || rawAvailCount === undefined || rawAvailCount === '';
    if (isUnlimited) return null;
    const max = Number(rawAvailCount);
    if (!Number.isFinite(max)) return null;
    const sold = typeof ticket.sold_count === 'number' ? ticket.sold_count : 0;
    return Math.max(0, max - sold);
  };

  // Helper to check if a ticket is purchasable by the current user
  // Visibility logic:
  // - Members Only: Visible to logged-in members. If role_match_only=true, only if user's role is in role_ids
  // - Members & Public: Same as Members Only + visible to non-logged-in visitors
  // - Public Only: ONLY visible/purchasable by non-logged-in visitors
  const isTicketPurchasable = (ticket) => {
    if (!ticket || isTicketClosed(ticket, releaseNowMs)) return false;
    if (allocationMode && String(ticket.id) === allocationContext.ticketTypeId) return true;
    if (ticket.organization_type_enabled && (!currentMemberInfo || ticket.organization_type_eligible !== true)) return false;
    if (!waitingListEnabled && !isTicketReleased(ticket, releaseNowMs)) return false;
    
    // Count-based availability (Task #1758): availability is derived from the
    // number of confirmed bookings, not from mutating available_count.
    // Prefer the live realtime data; otherwise fall back to the sold_count /
    // is_sold_out the public API embedded on the ticket.
    if (getTicketSoldOut(ticket)) {
      return false;
    }
    
    const visibilityMode = ticket.visibility_mode;

    // For non-logged-in users
    if (!currentMemberInfo) {
      // Can only purchase public_only tickets (and members_and_public tickets)
      if (visibilityMode !== 'public_only' && visibilityMode !== 'members_and_public') {
        return false;
      }
      // Role/group restrictions apply to authenticated members only. Public
      // visibility independently authorizes the guest audience.
      return true;
    }
    
    // For logged-in members
    // Public-only tickets cannot be purchased by logged-in members
    if (visibilityMode === 'public_only') return false;
    
    // Members Only and Members & Public tickets:
    // If role_match_only is false, any logged-in member can purchase
    if (!ticket.role_match_only) return true;

    const ticketRoleIds = Array.isArray(ticket.role_ids) ? ticket.role_ids : [];
    const ticketGroupIds = Array.isArray(ticket.member_group_ids) ? ticket.member_group_ids : [];

    // No restrictions configured -> all roles/groups allowed
    if (ticketRoleIds.length === 0 && ticketGroupIds.length === 0) return true;

    // OR logic: user can purchase if their role matches OR any of their groups match
    const roleMatches = !!userRoleId && ticketRoleIds.includes(userRoleId);
    const groupMatches = (userMemberGroupIds || []).some(g => ticketGroupIds.includes(g));
    return roleMatches || groupMatches;
  };
  
  // Check if admin has enabled showing all tickets to guests
  const allowGuestsToViewAllTickets = pricingConfig?.allowGuestsToViewAllTickets || false;
  
  // Get ticket classes that should be displayed
  // For non-logged-in users: show based on admin setting allowGuestsToViewAllTickets
  // For logged-in users: tickets they have access to based on visibility and role
  const availableTicketClasses = useMemo(() => {
    if (!isOneOffEvent || !pricingConfig) return [];
    const openTickets = allNormalizedTickets.filter(ticket => !isTicketClosed(ticket, releaseNowMs));
    if (allocationMode) {
      return openTickets.filter((ticket) => String(ticket.id) === allocationContext.ticketTypeId);
    }
    
    // For logged-in members, filter based on visibility_mode and role_match_only
    if (currentMemberInfo) {
      return openTickets.filter(tc => {
        // Public-only tickets are NOT visible to logged-in members
        if (tc.visibility_mode === 'public_only') return false;

        // If role_match_only is false or not set, show the ticket
        if (!tc.role_match_only) return true;

        const ticketRoleIds = Array.isArray(tc.role_ids) ? tc.role_ids : [];
        const ticketGroupIds = Array.isArray(tc.member_group_ids) ? tc.member_group_ids : [];

        // No restrictions configured -> visible to all roles/groups
        if (ticketRoleIds.length === 0 && ticketGroupIds.length === 0) return true;

        // OR logic: visible if user's role matches OR any of their groups match
        const roleMatches = !!userRoleId && ticketRoleIds.includes(userRoleId);
        const groupMatches = (userMemberGroupIds || []).some(g => ticketGroupIds.includes(g));
        return roleMatches || groupMatches;
      });
    }
    
    // For non-logged-in users: if admin enabled allowGuestsToViewAllTickets, show ALL tickets
    if (allowGuestsToViewAllTickets) {
      return openTickets;
    }
    
    // Otherwise only show tickets that include public visibility
    return openTickets.filter(tc => {
      if (tc.organization_type_enabled) return false;
      if (tc.visibility_mode !== 'members_and_public' && tc.visibility_mode !== 'public_only') {
        return false;
      }
      return true;
    });
  }, [isOneOffEvent, pricingConfig, currentMemberInfo, userRoleId, userMemberGroupIds, allNormalizedTickets, allowGuestsToViewAllTickets, allocationMode, allocationContext?.ticketTypeId, releaseNowMs]);
  
  // Auto-select first available PURCHASABLE ticket class
  // Also reset selection if currently selected ticket becomes non-purchasable
  const confirmationSelectionKey = ticket => JSON.stringify([eventId, viewerKey, ticket.id, ticket.name, ticketConfirmation(ticket)]);
  useEffect(() => {
    if (ownedReservation && selectedTicketClassId
      && allNormalizedTickets.some(ticket => String(ticket.id) === String(selectedTicketClassId))) return;
    if (allocationMode && allocationContext.ticketTypeId) {
      setSelectedTicketClassId(allocationContext.ticketTypeId);
      return;
    }
    if (availableTicketClasses.length > 0) {
      // Find the currently selected ticket if any
      const currentSelection = selectedTicketClassId 
        ? availableTicketClasses.find(tc => tc.id === selectedTicketClassId)
        : null;
      
      // If no selection or current selection is not purchasable, select first purchasable ticket
      if (!currentSelection || !isTicketPurchasable(currentSelection)
        || (requiresTicketConfirmation(currentSelection) && confirmedTicketSelection.current !== confirmationSelectionKey(currentSelection))) {
        // Find the first purchasable ticket, preferring the default one
        const purchasableTickets = availableTicketClasses.filter(ticket => isTicketPurchasable(ticket) && !requiresTicketConfirmation(ticket));
        if (purchasableTickets.length > 0) {
          const defaultPurchasable = purchasableTickets.find(tc => tc.is_default);
          setSelectedTicketClassId(defaultPurchasable?.id || purchasableTickets[0]?.id);
        } else {
          // No purchasable tickets available - clear selection
          setSelectedTicketClassId(null);
        }
      }
    } else {
      setSelectedTicketClassId(null);
    }
  }, [availableTicketClasses, selectedTicketClassId, allowGuestsToViewAllTickets, currentMemberInfo, userRoleId, allocationMode, allocationContext?.ticketTypeId, releaseNowMs, waitingListEnabled]);
  
  // Get selected ticket class
  const selectedTicketClass = useMemo(() => {
    if (availableTicketClasses.length === 0) return null;
    if (!selectedTicketClassId) return null;
    return availableTicketClasses.find(tc => tc.id === selectedTicketClassId) || null;
  }, [availableTicketClasses, selectedTicketClassId]);

  const ticketPrompt = useTicketConfirmation({
    scope: JSON.stringify([eventId, viewerKey, allocationToken]),
    tickets: availableTicketClasses,
    isAvailable: ticket => !reservation.pending && isTicketPurchasable(ticket),
  });
  const selectTicket = (ticket, control) => {
    if (allocationMode) { setSelectedTicketClassId(String(ticket.id)); return; }
    ticketPrompt.request(ticket, confirmed => {
      confirmedTicketSelection.current = requiresTicketConfirmation(confirmed) ? confirmationSelectionKey(confirmed) : null;
      setSelectedTicketClassId(String(confirmed.id));
    }, control);
  };
  
  // Check if user can self-register based on selected ticket's role/group restrictions.
  // Mirrors the OR logic used by isTicketPurchasable / availableTicketClasses:
  // a member qualifies if their role matches OR any of their member groups match.
  const canSelfRegister = useMemo(() => {
    if (selectedTicketClass?.organization_type_enabled && selectedTicketClass.organization_type_eligible !== true
      && !(allocationMode && String(selectedTicketClass.id) === allocationContext?.ticketTypeId)) return false;
    if (!isOneOffEvent || !selectedTicketClass) return true; // Non-one-off events have no role restrictions

    // Restrictions only apply when role_match_only is enabled
    if (!selectedTicketClass.role_match_only) return true;

    const roleIds = Array.isArray(selectedTicketClass.role_ids) ? selectedTicketClass.role_ids : [];
    const groupIds = Array.isArray(selectedTicketClass.member_group_ids) ? selectedTicketClass.member_group_ids : [];
    // Empty lists -> no restriction, available to all members
    if (roleIds.length === 0 && groupIds.length === 0) return true;

    const roleMatches = !!userRoleId && roleIds.includes(userRoleId);
    const groupMatches = (userMemberGroupIds || []).some(g => groupIds.includes(g));
    return roleMatches || groupMatches;
  }, [isOneOffEvent, selectedTicketClass, userRoleId, userMemberGroupIds, allocationMode, allocationContext?.ticketTypeId]);
  
  // Task #1519: Group events (member_group_id set) force self-only registration.
  // No colleagues / external / multi-attendee booking is permitted.
  const isGroupEvent = !!event?.member_group_id;

  // Group-only events are viewable by direct link but bookable only by
  // members of the linked group. When the viewer isn't a group member the
  // right-hand booking pane is replaced by a "join the group" dialogue.
  // Waits for auth resolution / group-id load to avoid flashing the gate at
  // group members while their memberships are still loading. Uses the
  // my-groups endpoint, which applies the canonical ACTIVE-member definition
  // (unexpired assignment + active group) — matching the server booking guard.
  const { data: myActiveGroupIds = [], isFetched: myActiveGroupIdsFetched } = useMyGroupIds();
  const joinGroupGateActive = isGroupEvent && event.group_event_public !== true && (
    currentMemberInfo
      ? (myActiveGroupIdsFetched && !(myActiveGroupIds || []).includes(event.member_group_id))
      : !!authResolved
  );

  useEffect(() => {
    if (isGroupEvent) setGuestBookingForSelf(true);
  }, [isGroupEvent]);

  // Role-based permission checks for registration buttons
  const canRoleSelfRegister = !isFeatureExcluded || !isFeatureExcluded('element_SelfRegistration');
  // Per-event "Members can register others": when off, signed-in members book only their own place.
  // Allocation invitations fix their own delegate and are exempt (matches the server).
  const memberSelfOnly = !!currentMemberInfo && !allocationMode && !membersCanRegisterOthers(event);
  const canAddTeamMembers = !isGroupEvent && !memberSelfOnly && (!isFeatureExcluded || !isFeatureExcluded('element_AddColleaguesToEvents'));
  const canRegisterExternal = !isGroupEvent && !memberSelfOnly && (!isFeatureExcluded || !isFeatureExcluded('element_RegisterExternalAttendees'));
  useEffect(() => {
    // Drop colleagues/externals restored from an earlier draft once the event is self-only.
    if (memberSelfOnly && attendees.some(a => !a.isSelf)) {
      setAttendees(prev => prev.filter(a => a.isSelf));
      setActiveRegistrationPanel(null);
    }
  }, [memberSelfOnly, attendees]);
  
  // User can add colleagues if they have permission for team members OR external attendees
  const canAddColleagues = canAddTeamMembers || canRegisterExternal;
  
  // Auto-register user if they cannot add colleagues and are logged in
  // This runs after initialization is complete
  useEffect(() => {
    // Only apply if initialization is complete for this event
    if (hasInitialized.current !== eventId) return;
    // Only apply for logged-in users
    if (!currentMemberInfo) return;
    // Only apply if user cannot add colleagues
    if (canAddColleagues) return;
    // Only apply if user can self-register for selected ticket
    if (!canSelfRegister) return;
    
    // Check if user is already in attendees list
    const alreadyAdded = attendees.some(a => a.isSelf);
    if (!alreadyAdded) {
      console.log('[EventDetails] User cannot add colleagues - auto-registering as attendee');
      const memberAsAttendee = {
        email: currentMemberInfo.email || "",
        first_name: currentMemberInfo.first_name || "",
        last_name: currentMemberInfo.last_name || "",
        organization: organizationInfo?.name || currentMemberInfo.organization || "",
        job_title: currentMemberInfo.job_title || '',
        isValid: true,
        isSelf: true
      };
      // Preserve existing colleagues and prepend the self-attendee
      setAttendees(prev => [memberAsAttendee, ...prev.filter(a => !a.isSelf)]);
      setMemberAttending(true);
      setActiveRegistrationPanel(null);
    }
  }, [eventId, currentMemberInfo, canAddColleagues, canSelfRegister, organizationInfo, attendees]);
  
  // When ticket selection changes and user can no longer self-register, handle mode/attendance changes
  useEffect(() => {
    if (isOneOffEvent && !canSelfRegister) {
      // If in self mode, switch to colleagues mode
      if (registrationMode === 'self') {
        console.log('[EventDetails] User can no longer self-register for selected ticket, switching to colleagues mode');
        setRegistrationMode('colleagues');
        setAttendees([]);
        setMemberAttending(false);
      } else if (memberAttending) {
        // If in colleagues mode but was attending, remove self from attendees
        console.log('[EventDetails] User can no longer self-register, removing self from attendees');
        setAttendees(prev => prev.filter(a => !a.isSelf));
        setMemberAttending(false);
      }
    }
  }, [isOneOffEvent, canSelfRegister, registrationMode, memberAttending]);
  
  // Check if guest form should be disabled (non-logged-in user without a purchasable ticket selected)
  // This allows showing member-only events to non-members but prevents them from registering
  // Waiting lists accept guests only for tickets a guest could book; others keep the login prompt.
  const guestWaitingEligible = isGuestCheckout && waitingListEnabled && isGuestWaitingEvent(event)
    && (selectedTicketClass ? isGuestWaitingTicket(selectedTicketClass) : availableTicketClasses.length === 0);
  const isGuestFormDisabled = useMemo(() => {
    // Only applies to guest checkout (non-logged-in users)
    if (!isGuestCheckout) return false;
    if (waitingListEnabled) return !guestWaitingEligible;
    // If no ticket selected, form is disabled
    if (!selectedTicketClass) return true;
    // Check if the selected ticket is purchasable by guests
    const visibilityMode = selectedTicketClass.visibility_mode;
    const isPublicTicket = visibilityMode === 'members_and_public' || visibilityMode === 'public_only';
    return !isPublicTicket;
  }, [isGuestCheckout, selectedTicketClass, waitingListEnabled, guestWaitingEligible]);
  
  // ========== END PRICING/TICKET CLASS HOOKS ==========

  const removeAttendee = (index) => {
    const attendeeToRemove = attendees[index];
    // If removing self, reset memberAttending flag
    if (attendeeToRemove?.isSelf) {
      setMemberAttending(false);
    }
    setAttendees(attendees.filter((_, i) => i !== index));
  };

  const updateAttendee = (index, field, value) => {
    const updated = [...attendees];
    updated[index][field] = value;
    setAttendees(updated);
  };

  const handleColleagueSelect = (colleagueData) => {
    setAttendees([...attendees, {
      ...colleagueData,
      isValid: true,
      isSelf: false
    }]);
    setActiveRegistrationPanel(null);
  };

  // Handle registering self (Register Myself button)
  const handleRegisterMyself = () => {
    if (!currentMemberInfo) return;
    
    // Check if already registered
    if (memberAttending) {
      toast.info('You are already registered for this event');
      return;
    }
    
    const memberAsAttendee = {
      email: currentMemberInfo.email || "",
      job_title: currentMemberInfo.job_title || '',
      first_name: currentMemberInfo.first_name || "",
      last_name: currentMemberInfo.last_name || "",
      isValid: true,
      isSelf: true
    };
    
    if (!attendees.some((a) => a.isSelf)) {
      setAttendees([memberAsAttendee, ...attendees]);
    }
    setMemberAttending(true);
    setActiveRegistrationPanel(null);
    toast.success('You have been added as an attendee');
  };

  // Handle external email submission (Register Someone Else)
  const handleExternalEmailSubmit = async () => {
    if (!externalEmail || !externalEmail.includes('@')) {
      toast.error('Please enter a valid email address');
      return;
    }
    
    if (!externalFirstName.trim() || !externalLastName.trim()) {
      toast.error('Please enter first and last name');
      return;
    }

    setExternalValidating(true);
    
    try {
      // Check if email is already in attendees
      if (attendees.some(a => a.email?.toLowerCase() === externalEmail.toLowerCase())) {
        toast.error('This person is already registered');
        setExternalValidating(false);
        return;
      }
      
      // Add as external attendee with name
      setAttendees([...attendees, {
        email: externalEmail,
        first_name: externalFirstName.trim(),
        last_name: externalLastName.trim(),
        isValid: true,
        validationStatus: 'external',
        validationMessage: 'External attendee',
        isSelf: false
      }]);
      
      // Clear form
      setExternalEmail('');
      setExternalFirstName('');
      setExternalLastName('');
      setActiveRegistrationPanel(null);
      toast.success(`${externalFirstName} ${externalLastName} has been added`);
    } catch (error) {
      console.error('[EventDetails] External email submission error:', error);
      toast.error('Failed to add attendee');
    } finally {
      setExternalValidating(false);
    }
  };

  const toggleMemberAttendance = () => {
    if (!currentMemberInfo) return;

    const newAttendingState = !memberAttending;
    setMemberAttending(newAttendingState);

    if (newAttendingState) {
      const memberAsAttendee = {
        job_title: currentMemberInfo.job_title || '',
        email: currentMemberInfo.email || "",
        first_name: currentMemberInfo.first_name || "",
        last_name: currentMemberInfo.last_name || "",
        isValid: true,
        isSelf: true
      };
      if (!attendees.some((a) => a.isSelf)) {
        setAttendees([memberAsAttendee, ...attendees]);
      } else {
        const filteredAttendees = attendees.filter((a) => !a.isSelf);
        setAttendees([memberAsAttendee, ...filteredAttendees]);
      }
    } else {
      setAttendees(attendees.filter((a) => !a.isSelf));
    }
  };

  const handleTourComplete = async () => {
    setShowTour(false);
    setTourAutoShow(false);
  };

  const handleTourDismiss = async () => {
    setShowTour(false);
    setTourAutoShow(false);
    await updateMemberTourStatus('EventDetails');
  };

  const handleStartTour = () => {
    setShowTour(false);
    setTourAutoShow(false);
    
    setTimeout(() => {
      setShowTour(true);
      setTourAutoShow(true);
    }, 10);
  };

  const updateMemberTourStatus = async (tourKey) => {
    if (currentMemberInfo && !currentMemberInfo.is_team_member) {
      try {
        const allMembers = await base44.entities.Member.listAll();
        const currentMember = allMembers.find(m => m.email === currentMemberInfo.email);
        
        if (currentMember) {
          const updatedTours = { ...(currentMember.page_tours_seen || {}), [tourKey]: true };
          await base44.entities.Member.update(currentMember.id, {
            page_tours_seen: updatedTours
          });
          
          const updatedMemberInfo = { ...currentMemberInfo, page_tours_seen: updatedTours };
          localStorage.setItem('agcas_member', JSON.stringify(updatedMemberInfo));
          
          // Notify Layout to reload memberInfo
          if (reloadMemberInfo) {
            reloadMemberInfo();
          }
        }
      } catch (error) {
        console.error('Failed to update tour status:', error);
      }
    }
  };

  if (stepView && (isLoading || isSlugLoading || !event)) {
    return <FunnelStepFallback loading={isLoading || isSlugLoading} panel={funnelStepPanel} />;
  }
  if (isLoading || isSlugLoading || allocationLoading) {
    return (
      <div className={isEmbedMode
        ? "w-full flex items-center justify-center"
        : "min-h-full bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-center justify-center"}>
        <div className="animate-pulse text-slate-600">Loading event...</div>
      </div>
    );
  }

  if (allocationError) {
    return <div className="min-h-full bg-slate-50 p-6"><Card className="mx-auto max-w-lg border-rose-200"><CardContent className="p-6 text-rose-700"><AlertTriangle className="mr-2 inline h-5 w-5" />This allocation link is invalid, expired, or no longer available.</CardContent></Card></div>;
  }

  if (!event) {
    return (
      <div className={isEmbedMode
        ? "w-full"
        : "min-h-full bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8"}>
        <div className="max-w-4xl mx-auto text-center py-16">
          <h2 className="text-2xl font-bold text-slate-900 mb-4">Event not found</h2>
          {!isEmbedMode && (
            <Link to={createPageUrl('Events')}>
              <Button>Back to Events</Button>
            </Link>
          )}
        </div>
      </div>
    );
  }

  const startDate = event.start_date ? new Date(event.start_date) : null;
  const endDate = event.end_date ? new Date(event.end_date) : null;
  // Use explicit is_unlimited_registration field if set, otherwise fallback to legacy logic
  const hasUnlimitedCapacity = (() => {
    if (event.is_unlimited_registration === true) return true;
    if (event.is_unlimited_registration === false) return false;
    // Legacy fallback: null available_seats = unlimited
    return event.available_seats === null;
  })();
  
  // Calculate ticket count and costs
  // For guest checkout, it's always 1 ticket if form is valid
  const ticketsRequired = isGuestCheckout 
    ? (isGuestFormValid ? 1 : 0)
    : (registrationMode === 'links' ? 0 : attendees.filter((a) => a.isValid).length);
  
  // Use effective ticket price (early bird or standard)
  const effectivePricing = getEffectiveTicketPrice(selectedTicketClass);
  const ticketPrice = allocationMode ? 0 : (legacyWithoutPricingConfig
    ? Number(event.ticket_price) || 0
    : (effectivePricing.price || pricingConfig?.ticket_price || 0));
  
  // Calculate one-off event cost with offers based on selected ticket class
  const calculateOneOffCost = () => {
    if (!isOneOffEvent || (!selectedTicketClass && !legacyWithoutPricingConfig) || ticketsRequired === 0) {
      return { totalCost: 0, ticketsToPay: ticketsRequired, freeTickets: 0, discount: 0, discountDescription: '' };
    }
    if (legacyWithoutPricingConfig) {
      return { totalCost: ticketsRequired * ticketPrice, ticketsToPay: ticketsRequired, freeTickets: 0, discount: 0, discountDescription: '' };
    }
    
    const basePrice = allocationMode ? 0 : (effectivePricing.price || 0);
    let ticketsToPay = ticketsRequired;
    let freeTickets = 0;
    let discount = 0;
    let discountDescription = '';
    
    // Use offer configuration from selected ticket class
    const offerType = selectedTicketClass.offer_type || 'none';
    
    if (offerType === 'bogo' && selectedTicketClass.bogo_buy_quantity && selectedTicketClass.bogo_get_free_quantity) {
      const buyQty = selectedTicketClass.bogo_buy_quantity;
      const freeQty = selectedTicketClass.bogo_get_free_quantity;
      
      if (selectedTicketClass.bogo_logic_type === 'enter_total_pay_less') {
        // "Enter Total, Pay Less" - customer enters total tickets they want
        // For every (buyQty + freeQty) tickets, they only pay for buyQty
        const bundleSize = buyQty + freeQty;
        const fullBundles = Math.floor(ticketsRequired / bundleSize);
        const remainder = ticketsRequired % bundleSize;
        
        ticketsToPay = (fullBundles * buyQty) + remainder;
        freeTickets = ticketsRequired - ticketsToPay;
        discountDescription = `Buy ${buyQty}, get ${freeQty} free`;
      } else {
        // "Buy X, Get Y Free" (legacy) - customer pays for X and gets Y free on top
        const bundleSize = buyQty + freeQty;
        const fullBundles = Math.floor(ticketsRequired / bundleSize);
        const remainder = ticketsRequired % bundleSize;
        
        ticketsToPay = (fullBundles * buyQty) + Math.min(remainder, buyQty);
        freeTickets = ticketsRequired - ticketsToPay;
        discountDescription = `Buy ${buyQty}, get ${freeQty} free`;
      }
    } else if (offerType === 'bulk_discount' && selectedTicketClass.bulk_discount_threshold && selectedTicketClass.bulk_discount_percentage) {
      const threshold = selectedTicketClass.bulk_discount_threshold;
      const percentage = selectedTicketClass.bulk_discount_percentage;
      
      if (ticketsRequired >= threshold) {
        discount = (basePrice * ticketsRequired * percentage) / 100;
        discountDescription = `${percentage}% off for ${threshold}+ tickets`;
      }
    }
    
    const totalCost = Math.max(0, (ticketsToPay * basePrice) - discount);
    
    return { totalCost, ticketsToPay, freeTickets, discount, discountDescription };
  };
  
  const oneOffCostDetails = calculateOneOffCost();
  
  // For program events, use the old logic
  const totalCost = isOneOffEvent 
    ? oneOffCostDetails.totalCost 
    : attendees.filter((a) => a.isValid).length * (event.ticket_price || 0);

  // While the TBC replacement display is active (toggle on and nothing is
  // owed) the ticket selector cards are hidden entirely — attendee inputs,
  // terms enforcement and the booking payload are unaffected.
  const tbcTicketSelectorsHidden = isTbcReplacementDisplayActive(tbcBookingReplacement, totalCost);
  
  const availableProgramTickets = (programTicketOwner === 'member' ? personalProgramBalances
    : organizationInfo?.program_ticket_balances || {})[event.program_tag] || 0;
  
  // Check if user has no tickets available for their role
  const noTicketsForRole = isOneOffEvent && !legacyWithoutPricingConfig && availableTicketClasses.length === 0;

  // CTA override "detail_page" mode: card opens this page, but booking inputs
  // are hidden and replaced with a "Continue to book" button linking out.
  const useCtaOverrideDetailMode = !reservation.intercept && !waitingListEnabled && !!event?.cta_override_url
    && event?.cta_override_mode === 'detail_page';
  
  // Check if event is sold out (not unlimited and available_seats <= 0)
  const selectionHeld = ticketsRequired > 0 && heldReservationQuantity(ownedReservation?.snapshot,
    ownedReservation?.offer.nodeId, selectedTicketClass?.id) >= ticketsRequired;
  const isSoldOut = !selectionHeld && !waitingListEnabled && !hasUnlimitedCapacity && event.available_seats !== null && event.available_seats <= 0;
  
  // Check if registration is closed (event_state is 'closed')
  // Registration is closed if event_state is 'closed' (or legacy status='closed' when event_state is null) OR if registration_closes_at has passed
  const isRegistrationClosed = event?.event_state === 'closed' || 
    (!event?.event_state && event?.status === 'closed') ||
    (event?.registration_closes_at && new Date() > new Date(event.registration_closes_at));
  
  // Check if any attendees are missing required name fields
  const hasAttendeesWithMissingNames = attendees.some((a) => {
    const needsManualName = !a.isSelf && (
      a.validationStatus === 'unregistered_domain_match' ||
      a.validationStatus === 'external');
    return needsManualName && (!a.first_name || !a.last_name);
  });
  
  // For one-off events, use paymentCanProceed from PaymentOptions (includes payment validation)
  // For program events, need enough tickets
  // Also disable if sold out or if attendees are missing required names
  // Note: termsRequirementMet is checked separately for program events button, 
  // and passed to PaymentOptions for one-off events
  const canConfirmBooking = !isSoldOut && !isRegistrationClosed && !hasAttendeesWithMissingNames && (isOneOffEvent 
    ? paymentCanProceed
    : (hasEnoughTickets && event.program_tag && !submitting && ticketsRequired > 0));

  // Check system setting for showing seats (global override)
  // Default to true (show seats) to preserve existing UX - only hide if explicitly set to 'false'
  const showSeatsSetting = Array.isArray(systemSettings) 
    ? systemSettings.find(s => s.setting_key === 'show_event_seats')
    : null;
  const globalShowSeats = showSeatsSetting?.setting_value !== 'false';
  
  // Per-event visibility: when global is ON, check per-event setting (default to true if not set)
  // When global is OFF, never show regardless of per-event setting
  const perEventShowSeats = event?.show_seat_count !== false;
  const showSeatsEnabled = globalShowSeats && perEventShowSeats;
  
  // Combine both role-based permission and system setting
  const showAvailableSeats = !waitingListEnabled && showSeatsEnabled && (!isFeatureExcluded || !isFeatureExcluded('element_AvailableSeatsDisplay'));

  // Get description preview lines setting (default to 3 lines)
  const sponsorsPlacementSetting = Array.isArray(systemSettings)
    ? systemSettings.find(s => s.setting_key === 'event_sponsors_placement')
    : null;
  const sponsorsAfterDate = sponsorsPlacementSetting?.setting_value === 'after_date';

  const descPreviewLinesSetting = Array.isArray(systemSettings) 
    ? systemSettings.find(s => s.setting_key === 'event_description_preview_lines')
    : null;
  const descriptionPreviewLines = parseInt(descPreviewLinesSetting?.setting_value) || 3;

  // Get booking terms and conditions
  const bookingTermsSetting = Array.isArray(systemSettings) 
    ? systemSettings.find(s => s.setting_key === 'event_booking_terms')
    : null;
  const bookingTerms = bookingTermsSetting?.setting_value || '';
  const hasBookingTerms = bookingTerms && bookingTerms.trim() !== '' && bookingTerms !== '<p><br></p>';
  
  // Terms must be accepted if they exist
  const termsRequirementMet = (!hasBookingTerms || termsAccepted) && codeOfConduct.canProceed;

  // Third-party consent: organiser-controlled per event via pricing_config
  const collectThirdPartyConsent = (() => {
    const cfg = event?.pricing_config;
    if (!cfg) return false;
    if (typeof cfg === 'string') {
      try { return JSON.parse(cfg)?.collectThirdPartyConsent === true; } catch { return false; }
    }
    return cfg?.collectThirdPartyConsent === true;
  })();
  const programRetryAvailable = !!currentMemberInfo?.id && hasProgramRegistrationAttempt({
    memberId: currentMemberInfo.id, eventId: event.id, storage: sessionStorage,
    payload: { programTicketOwner, registrationMode, numberOfLinks: 0,
      attendees: attendees.filter(a => a.isValid),
      thirdPartyConsent: collectThirdPartyConsent ? thirdPartyConsent === true : null },
  });
  const hasEnoughTickets = isOneOffEvent || programRetryAvailable || availableProgramTickets >= ticketsRequired;

  const checkGuestEmailIsMember = async (emailToCheck) => {
    if (ownedReservation) return false;
    const email = emailToCheck || guestInfo?.email;
    if (!isGuestCheckout || !email) return false;
    try {
      setCheckingMemberEmail(true);
      const result = await publicClient.checkMemberEmail(email);
      if (emailToCheck && guestInfo?.email !== emailToCheck) {
        return false;
      }
      if (result?.isMember) {
        setGuestEmailIsMember(true);
        setShowMemberEmailModal(true);
        return true;
      }
      setGuestEmailIsMember(false);
      return false;
    } catch (err) {
      console.error('[EventDetails] Member email check failed:', err);
      return false;
    } finally {
      setCheckingMemberEmail(false);
    }
  };

  const handleGuestEmailBlur = async () => {
    if (!isGuestCheckout || !guestInfo?.email || !guestInfo.email.includes('@')) {
      setGuestEmailIsMember(false);
      return;
    }
    await checkGuestEmailIsMember(guestInfo.email);
  };

  const handleConfirmBooking = async () => {
    if (reservation.intercept) return;
    if (!codeOfConduct.canProceed) {
      toast.error('Please accept the Code of Conduct before booking.');
      return;
    }
    if (waitingListEnabled) return;
    if (titleSettingsLoading || titleSettingsError) {
      toast.error('Attendee requirements could not be loaded. Please wait or retry.');
      return;
    }
    const titleError = requireAttendeeJobTitle(systemSettings) && missingAttendeeJobTitle(attendees);
    if (titleError) { toast.error(titleError); return; }
    console.log('[EventDetails] handleConfirmBooking called');
    console.log('[EventDetails] canConfirmBooking:', canConfirmBooking);
    console.log('[EventDetails] hasEnoughTickets:', hasEnoughTickets);
    console.log('[EventDetails] event.program_tag:', event?.program_tag);
    console.log('[EventDetails] submitting:', submitting);
    console.log('[EventDetails] ticketsRequired:', ticketsRequired);
    console.log('[EventDetails] attendees:', attendees);
    
    if (isGuestCheckout) {
      const isMember = await checkGuestEmailIsMember();
      if (isMember) return;
    }

    // Validate attendees have all required information
    console.log('[EventDetails] Checking attendee validation, registrationMode:', registrationMode);
    if (registrationMode === 'colleagues' || registrationMode === 'self') {
      const invalidAttendees = attendees.filter((a) => {
        const needsManualName = !a.isSelf && (
          a.validationStatus === 'unregistered_domain_match' ||
          a.validationStatus === 'external');

        if (needsManualName && (!a.first_name || !a.last_name)) {
          return true;
        }

        return false;
      });

      if (invalidAttendees.length > 0) {
        console.log('[EventDetails] Invalid attendees found:', invalidAttendees);
        toast.error('Please provide first and last names for all attendees');
        return;
      }
    }
    console.log('[EventDetails] Passed attendee validation');

    if (!hasEnoughTickets) {
      console.log('[EventDetails] Not enough tickets');
      toast.error("Insufficient program tickets. Please purchase more tickets first.");
      return;
    }
    console.log('[EventDetails] Passed ticket check');

    if (registrationMode === 'colleagues' && attendees.some((a) => !a.isValid)) {
      console.log('[EventDetails] Some attendees are invalid');
      toast.error("Please remove or fix invalid attendee emails");
      return;
    }
    console.log('[EventDetails] Passed colleagues validation');

    if (ticketsRequired === 0) {
      console.log('[EventDetails] No tickets required');
      toast.error("Please add at least one attendee or specify number of links");
      return;
    }
    console.log('[EventDetails] All validation passed, setting submitting=true');

    setSubmitting(true);

    try {
      console.log('[EventDetails] About to call createBooking API');
      const requestPayload = {
        ...codeOfConduct.payload,
        eventId: event.id,
        memberEmail: currentMemberInfo.email,
        attendees: registrationMode === 'colleagues' || registrationMode === 'self' ? attendees.filter((a) => a.isValid) : [],
        registrationMode: registrationMode,
        numberOfLinks: registrationMode === 'links' ? 0 : 0,
        ticketsRequired: ticketsRequired,
        programTag: event.program_tag,
        thirdPartyConsent: collectThirdPartyConsent ? thirdPartyConsent === true : null
      };
      requestPayload.programTicketOwner = programTicketOwner;
      requestPayload.registrationAttemptId = resolveProgramRegistrationAttempt({
        memberId: currentMemberInfo.id, eventId: event.id, payload: requestPayload,
        storage: sessionStorage, createId: () => crypto.randomUUID(),
      });
      console.log('[EventDetails] Request payload:', JSON.stringify(requestPayload));
      console.log('[EventDetails] Event location:', event.location);
      console.log('[EventDetails] Event backstage_event_id:', event.backstage_event_id);
      
      const response = await base44.functions.invoke('createBooking', requestPayload);
      console.log('[EventDetails] createBooking completed:', response.data.success);
      console.log('[EventDetails] Event type:', response.data.event_type);
      console.log('[EventDetails] Zoom registration:', JSON.stringify(response.data.zoom_registration, null, 2));
      
      if (response.data.warning) {
        console.warn('[EventDetails] Warning:', response.data.warning);
      }

      if (response.data.success) {
        await offerEventRegistrationConsent(response.data, { eventId: event.id, memberId: currentMemberInfo?.id });
        console.log('[EventDetails] Booking succeeded!');
        sessionStorage.removeItem(`event_registration_${event.id}`);

        // Show different messages based on event type
        if (response.data.event_type === 'zoom') {
          if (response.data.zoom_registration?.webinar_found) {
            const successCount = response.data.zoom_registration.registrations?.filter(r => r.success).length || 0;
            toast.success(`Booking confirmed! ${successCount} attendee(s) registered with Zoom.`);
          } else {
            toast.success("Booking confirmed! (Zoom webinar not found - manual registration may be needed)");
          }
        } else {
          toast.success("Booking confirmed!");
        }
        
        // Debug mode: show full response before redirect
        if (debugMode) {
          try {
            const zoomReg = response.data.zoom_registration || {};
            const debugText = [
              'DEBUG MODE - Booking Response:',
              '',
              'Event Type: ' + (response.data.event_type || 'unknown'),
              'Event Location: ' + (event.location || 'null'),
              'Backstage Event ID: ' + (event.backstage_event_id || 'null'),
              '',
              '--- Zoom Registration ---',
              'Webinar Found: ' + (zoomReg.webinar_found ? 'YES' : 'NO'),
              'Extracted Webinar ID: ' + (zoomReg.debug?.extracted_webinar_id || 'null'),
              'Matched Webinar ID: ' + (zoomReg.debug?.webinar_matched_id || 'null'),
              'Registration Count: ' + (zoomReg.registrations?.length || 0),
              '',
              'Warning: ' + (response.data.warning || 'none')
            ].join('\n');
            alert(debugText);
          } catch (e) {
            alert('Debug Error: ' + e.message);
          }
        }
        
        // Defer organization refresh to avoid React state update conflicts
        setTimeout(() => {
          finishProgramRegistrationAttempt({
            memberId: currentMemberInfo.id, eventId: event.id, attemptId: requestPayload.registrationAttemptId, storage: sessionStorage,
          });
          if (refreshOrganizationInfo) {
            refreshOrganizationInfo();
          }
          window.location.href = createPageUrl('Bookings');
        }, debugMode ? 100 : 1500);
        return; // Exit early, don't setSubmitting(false) as we're navigating away
      } else {
        console.log('[EventDetails] Booking failed:', response.data.error);
        toast.error(response.data.error || "Failed to create booking");
      }
    } catch (error) {
      console.error('[EventDetails] createBooking error:', error);
      toast.error(error.message || error.response?.data?.error || "Failed to create booking");
    }
    setSubmitting(false);
  };

  // Funnel tickets: the journey opens over this page and never navigates away.
  const inPageJourney = !ownedReservation && !editorMode && !stepView ? reservation.journeySessionId : null;
  const ticketCardShown = isOneOffEvent && !tbcTicketSelectorsHidden
    && (availableTicketClasses.length > 1 || (availableTicketClasses.length === 1 && !!selectedTicketClass));
  const funnelInline = !inPageJourney && reservation.active && !reservation.owned && ticketCardShown
    && !useCtaOverrideDetailMode && !allocationMode;
  const renderPaymentOptions = (extra = {}) => (
    <PaymentOptions
      reservation={reservation}
      editorMode={editorMode}
      tbcBookingReplacement={tbcBookingReplacement}
      totalCost={totalCost}
      memberInfo={currentMemberInfo}
      organizationInfo={organizationInfo}
      attendees={isGuestCheckout 
        ? (isGuestFormValid ? [{
            email: guestInfo.email,
            first_name: guestInfo.first_name,
            last_name: guestInfo.last_name,
            isValid: true,
            isGuest: true,
            organization: guestInfo.organization,
            registration_association: guestInfo.registration_association || null,
            phone: guestInfo.phone,
            job_title: guestInfo.job_title,
            dietary_selections: guestInfo.dietary_selections,
            allergy_selections: guestInfo.allergy_selections,
            accessibility_selections: guestInfo.accessibility_selections
          }] : [])
        : attendees.filter((a) => a.isValid)}
      numberOfLinks={0}
      event={event}
      submitting={submitting}
      setSubmitting={setSubmitting}
      registrationMode={isGuestCheckout ? 'guest' : registrationMode}
      refreshOrganizationInfo={refreshOrganizationInfo}
      isOneOffEvent={isOneOffEvent}
      oneOffCostDetails={oneOffCostDetails}
      ticketPrice={ticketPrice}
      isFeatureExcluded={isFeatureExcluded}
      selectedTicketClass={selectedTicketClass}
      guestBookingForSelf={guestBookingForSelf}
      ticketSelectionUnavailable={isOneOffEvent && !legacyWithoutPricingConfig && (!selectedTicketClassId || !isTicketPurchasable(selectedTicketClass))}
      onCanProceedChange={setPaymentCanProceed}
      isGuestCheckout={isGuestCheckout}
      guestInfo={guestInfo}
      noTicketsForRole={noTicketsForRole}
      isSoldOut={isSoldOut}
      isRegistrationClosed={isRegistrationClosed}
      hasAttendeesWithMissingNames={hasAttendeesWithMissingNames}
      hasBookingTerms={hasBookingTerms}
      bookingTerms={bookingTerms}
      termsAccepted={termsAccepted}
      setTermsAccepted={setTermsAccepted}
      onShowTermsModal={() => setShowTermsModal(true)}
      collectThirdPartyConsent={collectThirdPartyConsent}
      thirdPartyConsent={thirdPartyConsent}
      setThirdPartyConsent={setThirdPartyConsent}
      checkGuestEmailIsMember={checkGuestEmailIsMember}
      onGuestLoginRequired={openLogin}
      checkingMemberEmail={checkingMemberEmail}
      guestEmailIsMember={guestEmailIsMember}
      allocationContext={allocationMode ? { token: allocationToken, id: allocationContext.id, ticketTypeId: allocationContext.ticketTypeId } : null}
      {...extra}
    />
  );

  return (
    <div
      className={stepView ? "w-full" : isEmbedMode
        ? "w-full event-registration-embed"
        : "min-h-full bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8"}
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
      {ticketPrompt.dialog}
      {showTour && shouldShowTours && (
        <PageTour
          tourGroupName="EventDetails"
          viewId={null}
          onComplete={handleTourComplete}
          onDismissPermanently={handleTourDismiss}
          autoShow={tourAutoShow}
        />
      )}

      <div className="max-w-7xl mx-auto">
        {!isEmbedMode && !stepView && (
          <div className="flex items-center justify-between mb-6">
            <Link to={createPageUrl('Events')} className="inline-flex items-center gap-2 text-slate-600 hover:text-slate-900">
              <ArrowLeft className="w-4 h-4" />
              Back to Events
            </Link>
          </div>
        )}

        <div className={`grid gap-8 ${stepView ? "" : "mb-8 "}${embedded ? "event-registration-grid" : "lg:grid-cols-3"}`}>
          <div className={`space-y-6 ${embedded ? "event-registration-main" : "lg:col-span-2"}`}>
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
                {/* Badges at top left, above title */}
                {(event.program_tag || (event.filter_tags && event.filter_tags.length > 0)) && (
                  <div className="flex flex-wrap gap-2 mb-3">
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
                <div className="flex items-start gap-3 mb-2">
                  <h1 className="text-3xl font-bold text-slate-900 flex-1">{event.title}</h1>
                  {memberInfo && event.id && (
                    <TooltipProvider><BookmarkButton entityType="event" entityId={event.id} /></TooltipProvider>
                  )}
                </div>
                
                <div className="space-y-3 pt-4">
                  {/* Immediate events: no date, time, or timezone */}
                  {!isImmediateEventTiming(event?.status) && startDate && (
                    <div className="flex items-center gap-3 text-slate-700">
                      <Calendar className="w-5 h-5 text-slate-400" />
                      <span className="font-medium">{formatEventDate(startDate, "EEEE, MMMM d, yyyy", event.timezone)}</span>
                      {endDate && startDate.getTime() !== endDate.getTime() && (
                        <span className="text-slate-500">- {formatEventDate(endDate, "MMMM d, yyyy", event.timezone)}</span>
                      )}
                    </div>
                  )}

                  {!isImmediateEventTiming(event?.status) && startDate && (
                    <div className="flex items-center gap-3 text-slate-700">
                      <Clock className="w-5 h-5 text-slate-400" />
                      <TenantEventTimeDisplay event={event} end={event.end_date} disabled={notifyIframeResize}>
                      <span>{formatEventTime(startDate, systemSettings, event?.timezone)}</span>
                      {endDate && (
                        <span className="text-slate-500">- {formatEventTime(endDate, systemSettings, event?.timezone)}</span>
                      )}
                      <span className="text-slate-400 text-sm">({getTimezoneAbbreviation(startDate, event?.timezone)})</span>
                      </TenantEventTimeDisplay>
                    </div>
                  )}

                  {/* Training events define locations per agenda item (Task #3436). */}
                  {event.location && !event.is_training && (
                    <div className="flex items-center gap-3 text-slate-700">
                      {isOnlineEvent ? (
                        <>
                          <Video className="w-5 h-5 text-green-500" />
                          {shouldShowJoinLink() && hasUrlInLocation ? (
                            <span>{event.location}</span>
                          ) : (
                            <span className="text-green-600 font-medium">Online Event</span>
                          )}
                        </>
                      ) : (
                        <>
                          <MapPin className="w-5 h-5 text-slate-400" />
                          <span>{event.location}</span>
                        </>
                      )}
                    </div>
                  )}

                  {showAvailableSeats && (
                    <div className="flex items-center gap-3">
                      <Users className="w-5 h-5 text-slate-400" />
                      {hasUnlimitedCapacity ? (
                        <span className="text-green-600 font-medium">
                          {seatStatusLabels.isUnlimitedCustom ? seatStatusLabels.unlimited : 'Open Registration - No Capacity Limit'}
                        </span>
                      ) : event.available_seats !== undefined && event.available_seats > 0 ? (
                        <span className="text-green-600 font-medium">{seatStatusLabels.available(event.available_seats)}</span>
                      ) : event.available_seats !== undefined ? (
                        <span className="text-red-600 font-medium">{seatStatusLabels.soldOut}</span>
                      ) : null}
                    </div>
                  )}
                </div>
              </CardHeader>

              {/* Sponsors - below date section, above description */}
              {sponsorsAfterDate && (
                <EventSponsorsCard
                  eventId={event.id}
                  eventType="simple"
                  displayMode={event.sponsor_display_mode}
                  presentation="inline"
                />
              )}

              {/* Description Section - Expandable accordion style */}
              {event.description && (
                <CardContent className="pt-6 border-t border-slate-200">
                  <h3 className="font-semibold text-slate-900 mb-3">About this event</h3>
                  <div className="space-y-3">
                    <div 
                      className={`text-slate-600 leading-relaxed prose prose-slate max-w-none prose-headings:text-slate-900 prose-p:text-slate-600 prose-a:text-blue-600 prose-li:text-slate-600 transition-all duration-300 ease-in-out overflow-hidden ${
                        !descriptionExpanded ? 'prose-p:my-1 prose-headings:my-2' : ''
                      }`}
                      style={!descriptionExpanded ? { 
                        display: '-webkit-box',
                        WebkitLineClamp: descriptionPreviewLines,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden'
                      } : {}}
                      data-testid="text-event-description"
                      dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(event.description) }}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-blue-600 hover:text-blue-700 hover:bg-blue-50 px-0 h-auto py-1"
                      onClick={() => setDescriptionExpanded(!descriptionExpanded)}
                      data-testid="button-toggle-description"
                    >
                      {descriptionExpanded ? (
                        <>
                          Show less
                          <ChevronUp className="w-4 h-4 ml-1" />
                        </>
                      ) : (
                        <>
                          Show more
                          <ChevronDown className="w-4 h-4 ml-1" />
                        </>
                      )}
                    </Button>
                  </div>
                </CardContent>
              )}

              {/* Documents */}
              {Array.isArray(event.attached_documents) && event.attached_documents.length > 0 && (
                <CardContent className="pt-6 border-t border-slate-200">
                  <PublicDocumentsSection
                    documents={event.attached_documents}
                    sectionTitle={event.documents_section_title}
                  />
                </CardContent>
              )}

              {/* Sponsors - default position after description & documents */}
              {!sponsorsAfterDate && (
                <EventSponsorsCard
                  eventId={event.id}
                  eventType="simple"
                  displayMode={event.sponsor_display_mode}
                  presentation="inline"
                />
              )}

              {event.id === eventId && <EventAwardsSection eventId={event.id} type="event" memberInfo={currentMemberInfo} enabled={!isLoading && event.id === eventId} inline />}

              {/* Sessions Schedule */}
              {eventSessions.length > 0 && (
                <CardContent className="pt-6 border-t border-slate-200">
                  <h3 className="font-semibold text-slate-900 mb-4 flex items-center gap-2">
                    <Calendar className="w-5 h-5 text-blue-600" />
                    Sessions
                  </h3>
                  <div className="space-y-3">
                    {eventSessions.map((session) => (
                      <div
                        key={session.id}
                        className="p-3 rounded-lg border border-slate-200 space-y-2"
                        data-testid={`session-card-${session.id}`}
                      >
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <div className="flex-1 min-w-0">
                            <div className="font-medium text-slate-900">{session.title}</div>
                            {session.track_name && (
                              <Badge variant="outline" className="text-xs mt-1">{session.track_name}</Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            {session.delivery_mode === 'virtual' && (
                              <Badge variant="secondary" className="text-xs">
                                <Video className="h-3 w-3 mr-1" />Virtual
                              </Badge>
                            )}
                            {session.delivery_mode === 'hybrid' && (
                              <Badge variant="secondary" className="text-xs">
                                <Video className="h-3 w-3 mr-1" />Hybrid
                              </Badge>
                            )}
                            {session.delivery_mode === 'in_person' && (
                              <Badge variant="secondary" className="text-xs">
                                <MapPin className="h-3 w-3 mr-1" />In-Person
                              </Badge>
                            )}
                          </div>
                        </div>
                        {session.start_time && (
                          <div className="text-sm text-slate-600 flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {new Date(session.start_time).toLocaleString(undefined, {
                              weekday: 'short',
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                            {session.duration_minutes && ` (${session.duration_minutes} min)`}
                          </div>
                        )}
                        {session.description && (
                          <p className="text-sm text-slate-500">{session.description}</p>
                        )}
                        {session.zoom_join_url && (session.delivery_mode === 'virtual' || session.delivery_mode === 'hybrid') && (
                          <div className="pt-2">
                            <a
                              href={session.zoom_join_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-700 font-medium"
                              data-testid={`link-session-zoom-${session.id}`}
                            >
                              <Video className="h-4 w-4" />
                              Join Zoom {session.zoom_type === 'webinar' ? 'Webinar' : 'Meeting'}
                            </a>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </CardContent>
              )}

              {/* Training agenda (Task #3419). Hidden for immediate events. */}
              {event.is_training && agendaLines.length > 0 && !isImmediateEventTiming(event?.status) && (
                <CardContent className="pt-6 border-t border-slate-200">
                  <h3 className="font-semibold text-slate-900 mb-4 flex items-center gap-2">
                    <Calendar className="w-5 h-5 text-blue-600" />
                    Agenda
                  </h3>
                  <TrainingAgendaSchedule agendaLines={agendaLines} eventSpeakers={eventSpeakers} />
                </CardContent>
              )}

              {/* Speakers Section */}
              {!speakerDisclosure.hidden && eventSpeakers.length > 0 && (
                <CardContent className="pt-6 border-t border-slate-200">
                  <EventDisclosureHeading
                    expanded={speakerDisclosure.expanded}
                    onToggle={speakerDisclosure.toggle}
                    icon={<Mic className="w-5 h-5 text-purple-600" aria-hidden="true" />}
                    contentId={`event-speakers-${event.id}`}
                    level={3}
                    className={speakerDisclosure.expanded ? "mb-4" : ""}
                    testId="button-toggle-speakers"
                  >
                    {speakerPlural}
                  </EventDisclosureHeading>
                  <div
                    id={`event-speakers-${event.id}`}
                    className={speakerDisclosure.expanded ? `grid gap-4 ${embedded ? "event-registration-speakers" : "grid-cols-1 sm:grid-cols-2"}` : "hidden"}
                    hidden={!speakerDisclosure.expanded}
                  >
                    {eventSpeakers.map((speaker) => (
                      <button
                        key={speaker.id}
                        onClick={() => {
                          setSelectedSpeaker(speaker);
                          setShowSpeakerModal(true);
                        }}
                        className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 hover:border-purple-300 hover:bg-purple-50 transition-colors cursor-pointer text-left group w-full"
                        data-testid={`button-speaker-${speaker.id}`}
                      >
                        <Avatar className="h-12 w-12 shrink-0">
                          {speaker.profile_photo_url ? (
                            <AvatarImage src={speaker.profile_photo_url} alt={speaker.full_name} />
                          ) : null}
                          <AvatarFallback className="bg-purple-100 text-purple-700 font-medium">
                            {speaker.full_name?.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-slate-900 group-hover:text-purple-700 break-words">
                            {speaker.full_name}
                          </div>
                          {(speaker.job_title || speaker.organization) && (
                            <div className="text-sm text-slate-500 break-words">
                              {speaker.job_title}
                              {speaker.job_title && speaker.organization && ', '}
                              {speaker.organization}
                            </div>
                          )}
                        </div>
                        <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-purple-600 ml-2 shrink-0" />
                      </button>
                    ))}
                  </div>
                </CardContent>
              )}
            </Card>

            {/* Hide attendees card if no tickets available for user's role, or if CTA override detail-page mode is active */}
            {!stepView && !noTicketsForRole && !useCtaOverrideDetailMode && !(waitingListEnabled && isGuestCheckout && !guestWaitingEligible) && (
            <Card className="border-slate-200 shadow-sm">
              <CardHeader className="border-b border-slate-200">
                <div className="flex flex-col gap-3">
                  <CardTitle className="text-xl">
                    {isGuestCheckout ? (guestBookingForSelf === false ? 'Attendee Details' : 'Your Details') : 'Attendees'}
                  </CardTitle>
                  {!isGuestCheckout && (canRoleSelfRegister || canAddTeamMembers || canRegisterExternal) && (
                    <div className="flex flex-wrap items-center gap-2">
                      {currentMemberInfo && canSelfRegister && canRoleSelfRegister && (
                        <Button
                          id="register-myself-button"
                          variant={memberAttending ? "default" : "outline"}
                          size="sm"
                          onClick={handleRegisterMyself}
                          disabled={memberAttending}
                          className="gap-2"
                          data-testid="button-register-myself"
                        >
                          <User className="w-4 h-4" />
                          {memberAttending ? 'Registered' : 'Register Myself'}
                        </Button>
                      )}
                      {canAddTeamMembers && (
                        <Button
                          id="register-team-member-button"
                          variant="outline"
                          size="sm"
                          onClick={() => setActiveRegistrationPanel(activeRegistrationPanel === 'team' ? null : 'team')}
                          className={`gap-2 ${activeRegistrationPanel === 'team' ? 'ring-2 ring-blue-500' : ''}`}
                          data-testid="button-register-team-member"
                        >
                          <Users className="w-4 h-4" />
                          Register a Team Member
                        </Button>
                      )}
                      {canRegisterExternal && (
                        <Button
                          id="register-someone-else-button"
                          variant="outline"
                          size="sm"
                          onClick={() => setActiveRegistrationPanel(activeRegistrationPanel === 'external' ? null : 'external')}
                          className={`gap-2 ${activeRegistrationPanel === 'external' ? 'ring-2 ring-blue-500' : ''}`}
                          data-testid="button-register-someone-else"
                        >
                          <Plus className="w-4 h-4" />
                          Register Someone Else
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent className="pt-6 space-y-4">
                {/* Guest Registration Form - shown for non-logged-in users */}
                {isGuestCheckout ? (
                  <div className="space-y-4">
                    {!isGroupEvent && !waitingListEnabled && ticketMemberPolicy(selectedTicketClass).create_member_records && (
                      <fieldset className="space-y-2 rounded-lg border border-slate-200 p-4">
                        <legend className="px-1 font-medium">Are you booking for yourself?</legend>
                        <label className="flex items-center gap-2">
                          <input type="radio" name="guest-booking-for-self" checked={guestBookingForSelf === true}
                            onChange={() => setGuestBookingForSelf(true)} />
                          Yes — use my details for the attendee and purchaser
                        </label>
                        <label className="flex items-center gap-2">
                          <input type="radio" name="guest-booking-for-self" checked={guestBookingForSelf === false}
                            onChange={() => setGuestBookingForSelf(false)} />
                          No — I’m booking for someone else
                        </label>
                      </fieldset>
                    )}
                    {isGuestFormDisabled ? (
                      <div className="flex items-center gap-2 p-3 bg-warning/10 border border-warning/30 rounded-lg">
                        <Lock className="w-5 h-5 text-warning" />
                        <p className="text-sm text-warning">
                          This ticket is for members only. Please <button type="button" onClick={openLogin} className="font-medium underline text-warning hover:text-warning">log in</button> to register, or select a public ticket if available.
                        </p>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                        <User className="w-5 h-5 text-blue-600" />
                        <p className="text-sm text-blue-800">
                          {ticketMemberPolicy(selectedTicketClass).create_member_records
                            ? (guestBookingForSelf === true
                              ? "Enter your details once. They will be used for both the attendee and purchaser."
                              : "Enter the attendee’s own details here. If booking for someone else, enter your purchaser details in the booking summary.")
                            : "Please enter your details to register for this event."}
                        </p>
                      </div>
                    )}

                    <div className={`grid gap-4 ${embedded ? "event-registration-options" : "grid-cols-1 md:grid-cols-2"}`}>
                      <div className="space-y-2">
                        <Label htmlFor="guest-first-name" className={isGuestFormDisabled ? "text-slate-400" : ""}>
                          First Name <span className="text-red-500">*</span>
                        </Label>
                        <Input
                          id="guest-first-name"
                          placeholder="Enter your first name"
                          value={guestInfo.first_name}
                          onChange={(e) => setGuestInfo({...guestInfo, first_name: e.target.value})}
                          disabled={isGuestFormDisabled}
                          className={isGuestFormDisabled ? "bg-slate-100 cursor-not-allowed" : ""}
                          data-testid="input-guest-first-name"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="guest-last-name" className={isGuestFormDisabled ? "text-slate-400" : ""}>
                          Last Name <span className="text-red-500">*</span>
                        </Label>
                        <Input
                          id="guest-last-name"
                          placeholder="Enter your last name"
                          value={guestInfo.last_name}
                          onChange={(e) => setGuestInfo({...guestInfo, last_name: e.target.value})}
                          disabled={isGuestFormDisabled}
                          className={isGuestFormDisabled ? "bg-slate-100 cursor-not-allowed" : ""}
                          data-testid="input-guest-last-name"
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="guest-email" className={isGuestFormDisabled ? "text-slate-400" : ""}>
                        Email Address <span className="text-red-500">*</span>
                      </Label>
                      <Input
                        id="guest-email"
                        type="email"
                        placeholder="your.email@example.com"
                        value={guestInfo.email}
                        onChange={(e) => {
                          setGuestInfo({...guestInfo, email: e.target.value});
                          if (guestEmailIsMember) setGuestEmailIsMember(false);
                        }}
                        onBlur={handleGuestEmailBlur}
                        disabled={isGuestFormDisabled || allocationMode}
                        className={`${isGuestFormDisabled || allocationMode ? "bg-slate-100 cursor-not-allowed" : ""} ${guestEmailIsMember ? "border-warning/50 focus-visible:ring-amber-500" : ""}`}
                        data-testid="input-guest-email"
                      />
                      {guestEmailIsMember && (
                        <p className="text-xs text-warning flex items-center gap-1 mt-1" data-testid="text-member-email-warning">
                          <AlertTriangle className="h-3 w-3" />
                          This email belongs to a member. Please log in to register.
                        </p>
                      )}
                    </div>

                    {!waitingListEnabled && <div className="space-y-2">
                      <Label htmlFor="guest-organization" className={isGuestFormDisabled ? "text-slate-400" : ""}>
                        Organisation {guestOrganizationOptional ? '(optional)' : <span className="text-red-500">*</span>}
                      </Label>
                      {guestOrganizationOptional ? <Input id="guest-organization" value={guestInfo.organization}
                        placeholder="Organisation reference (optional)" disabled={isGuestFormDisabled}
                        onChange={event => setGuestInfo(previous => ({ ...previous, organization: event.target.value }))} /> : <RegistrationAssociationField
                        eventId={eventId}
                        value={guestInfo}
                        id="guest-organization"
                        placeholder="Your company or organisation"
                        onChange={patch => setGuestInfo(prev => ({ ...prev, ...patch }))}
                        disabled={isGuestFormDisabled || allocationMode}
                        className={isGuestFormDisabled || allocationMode ? "bg-slate-100 cursor-not-allowed" : ""}
                        data-testid="input-guest-organization"
                      />}
                    </div>}

                    <div className={`grid gap-4 ${embedded ? "event-registration-options" : "grid-cols-1 md:grid-cols-2"}`}>
                      <div className="space-y-2">
                        <Label htmlFor="guest-job-title" className={isGuestFormDisabled ? "text-slate-400" : ""}>
                          Job Title{requireAttendeeJobTitle(systemSettings) ? ' *' : ''}
                        </Label>
                        <Input
                          id="guest-job-title"
                          placeholder="Your job title"
                          value={guestInfo.job_title}
                          onChange={(e) => setGuestInfo({...guestInfo, job_title: e.target.value})}
                          disabled={isGuestFormDisabled}
                          className={isGuestFormDisabled ? "bg-slate-100 cursor-not-allowed" : ""}
                          data-testid="input-guest-job-title"
                        />
                      </div>
                      {!waitingListEnabled && <div className="space-y-2">
                        <Label htmlFor="guest-phone" className={isGuestFormDisabled ? "text-slate-400" : ""}>
                          Phone Number
                        </Label>
                        <Input
                          id="guest-phone"
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          placeholder="Optional"
                          value={guestInfo.phone}
                          onChange={(e) => setGuestInfo({...guestInfo, phone: e.target.value.replace(/[^0-9]/g, '')})}
                          disabled={isGuestFormDisabled}
                          className={isGuestFormDisabled ? "bg-slate-100 cursor-not-allowed" : ""}
                          data-testid="input-guest-phone"
                        />
                      </div>}
                    </div>

                    <AttendeeOptionsSelector
                      eventOptions={eventOptions}
                      value={guestInfo}
                      onChange={(next) => setGuestInfo((prev) => ({ ...prev, ...next }))}
                      idPrefix="guest"
                    />

                    {!isGuestFormValid && !isGuestFormDisabled && (
                      <p className="text-xs text-slate-500">
                        <span className="text-red-500">*</span> Required fields
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Team Member Search Panel */}
                    {activeRegistrationPanel === 'team' && (
                      <div className="p-4 border border-blue-200 rounded-lg bg-blue-50">
                        <div className="flex items-center justify-between mb-3">
                          <h3 className="font-medium text-slate-900">Register a Team Member</h3>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setActiveRegistrationPanel(null)}
                            data-testid="button-cancel-team-member"
                          >
                            <X className="w-4 h-4" />
                          </Button>
                        </div>
                        <div id="colleague-search-input">
                          <ColleagueSelector
                          requireJobTitle={requireAttendeeJobTitle(systemSettings)}
                            organizationId={currentMemberInfo?.organization_id}
                            onSelect={handleColleagueSelect}
                            memberInfo={currentMemberInfo}
                            ticketRoleIds={selectedTicketClass?.role_ids || []}
                          />
                        </div>
                      </div>
                    )}

                    {/* External Attendee Panel */}
                    {activeRegistrationPanel === 'external' && (
                      <div className="p-4 border border-purple-200 rounded-lg bg-purple-50">
                        <div className="flex items-center justify-between mb-3">
                          <h3 className="font-medium text-slate-900">Register Someone Else</h3>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setActiveRegistrationPanel(null)}
                            data-testid="button-cancel-external"
                          >
                            <X className="w-4 h-4" />
                          </Button>
                        </div>
                        <div className="space-y-3">
                          <p className="text-sm text-slate-600">Enter the details of the person you want to register:</p>
                          <div className="grid grid-cols-2 gap-2">
                            <Input
                              placeholder="First Name"
                              value={externalFirstName}
                              onChange={(e) => setExternalFirstName(e.target.value)}
                              disabled={externalValidating}
                              data-testid="input-external-first-name"
                            />
                            <Input
                              placeholder="Last Name"
                              value={externalLastName}
                              onChange={(e) => setExternalLastName(e.target.value)}
                              disabled={externalValidating}
                              data-testid="input-external-last-name"
                            />
                          </div>
                          <div className="flex gap-2">
                            <Input
                              placeholder="Email address"
                              type="email"
                              value={externalEmail}
                              onChange={(e) => setExternalEmail(e.target.value)}
                              onKeyPress={(e) => e.key === 'Enter' && handleExternalEmailSubmit()}
                              disabled={externalValidating}
                              className="flex-1"
                              data-testid="input-external-email"
                            />
                            <Button 
                              onClick={handleExternalEmailSubmit} 
                              disabled={externalValidating || !externalEmail || !externalFirstName.trim() || !externalLastName.trim()}
                              data-testid="button-add-external"
                            >
                              {externalValidating ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                'Add'
                              )}
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}

                    {attendees.length === 0 ? (
                      <div className="text-center py-8 text-slate-500">
                        <Users className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                        <p>No attendees added yet</p>
                        {currentMemberInfo && canAddColleagues && (
                          <p className="text-sm mt-1">Use the buttons above to register attendees.</p>
                        )}
                      </div>
                    ) : (
                      <>
                        <AttendeeList
                          requireJobTitle={requireAttendeeJobTitle(systemSettings)}
                          attendees={attendees}
                          onUpdate={updateAttendee}
                          onRemove={canAddColleagues ? removeAttendee : null}
                          memberInfo={currentMemberInfo}
                          eventOptions={eventOptions}
                        />
                        
                        {/* Only show confirm button for program events - one-off events use PaymentOptions button */}
                        {!reservation.intercept && !isOneOffEvent && !waitingListEnabled && (
                          <div className="pt-4 border-t border-slate-200 space-y-4">
                            <label className="block text-sm font-medium">
                              Programme ticket owner
                              <select className="block mt-1 w-full rounded border p-2" value={programTicketOwner}
                                onChange={e => setSelectedProgramOwner(e.target.value)} disabled={submitting}>
                                {organizationInfo?.id && <option value="organization">Organisation · {organizationInfo.program_ticket_balances?.[event.program_tag] || 0} available</option>}
                                <option value="member">Personal · {personalProgramBalances[event.program_tag] || 0} available</option>
                              </select>
                            </label>
                            {programRetryAvailable && <p className="text-sm text-slate-600">Retrying this registration will recover its existing booking without spending tickets twice.</p>}
                            {/* TBC replacement: helper message shown in place of the standard booking elements */}
                            {tbcBookingReplacementActive && tbcBookingReplacement.message && (
                              <div className="p-4 rounded-lg border-2 border-blue-200 bg-blue-50" data-testid="card-tbc-booking-replacement">
                                <p className="text-sm text-blue-900 whitespace-pre-line" data-testid="text-tbc-booking-replacement-message">
                                  {tbcBookingReplacement.message}
                                </p>
                              </div>
                            )}
                            {/* Terms and Conditions Checkbox */}
                            {hasBookingTerms && (
                              <div className="flex items-start gap-2">
                                <Checkbox
                                  id="terms-program"
                                  checked={termsAccepted}
                                  onCheckedChange={setTermsAccepted}
                                  data-testid="checkbox-terms-program"
                                />
                                <label 
                                  htmlFor="terms-program" 
                                  className="text-sm text-slate-600 leading-tight cursor-pointer"
                                >
                                  I agree to the{' '}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      setShowTermsModal(true);
                                    }}
                                    className="text-blue-600 hover:text-blue-800 underline"
                                    data-testid="link-terms-program"
                                  >
                                    terms and conditions
                                  </button>
                                </label>
                              </div>
                            )}

                            <CodeOfConductAcceptance policy={codeOfConduct} />
                            {hasBookingTerms && collectThirdPartyConsent && (
                              <div className="flex items-start gap-2">
                                <Checkbox
                                  id="third-party-consent-program"
                                  checked={thirdPartyConsent}
                                  onCheckedChange={(v) => setThirdPartyConsent(v === true)}
                                  data-testid="checkbox-third-party-consent-program"
                                />
                                <label
                                  htmlFor="third-party-consent-program"
                                  className="text-sm text-slate-600 leading-tight cursor-pointer"
                                >
                                  I consent to my name, organisation, email and job title being shared with relevant third-party suppliers in connection with this event.
                                </label>
                              </div>
                            )}

                            <Button
                              onClick={() => {
                                console.log('[EventDetails] Button clicked!');
                                console.log('[EventDetails] Button disabled state:', !canConfirmBooking || !termsRequirementMet);
                                handleConfirmBooking();
                              }}
                              disabled={!canConfirmBooking || !termsRequirementMet || checkingMemberEmail || guestEmailIsMember}
                              className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700"
                              size="lg"
                              data-testid="button-confirm-booking"
                            >
                              {submitting || checkingMemberEmail ? (
                                <>
                                  <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                                  {checkingMemberEmail ? 'Checking...' : 'Processing...'}
                                </>
                              ) : isRegistrationClosed ? (
                                'Registration Closed'
                              ) : isSoldOut ? (
                                'Sold Out'
                              ) : (
                                resolveTbcCtaLabel(tbcBookingReplacement)
                              )}
                            </Button>
                            
                            {!hasEnoughTickets && event.program_tag && (
                              <p className="text-xs text-center text-warning mt-2">
                                Insufficient program tickets. You need {ticketsRequired - availableProgramTickets} more ticket{ticketsRequired - availableProgramTickets > 1 ? 's' : ''}.
                              </p>
                            )}
                            
                            {ticketsRequired === 0 && (
                              <p className="text-xs text-center text-slate-500 mt-2">
                                Add attendees to continue
                              </p>
                            )}
                            
                            {hasAttendeesWithMissingNames && (
                              <p className="text-xs text-center text-red-600 mt-2">
                                Please enter first and last names for all external attendees
                              </p>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
            )}
          </div>

          <div className={`space-y-6 ${embedded ? "event-registration-sidebar" : "lg:col-span-1"}${stepView ? " lg:sticky lg:top-0 lg:self-start" : ""}`}>
            {stepView ? funnelStepPanel : <>
            {/* Registration closed notice */}
            {isRegistrationClosed && (
              <Card className="border-red-200 bg-red-50 shadow-sm mb-4" data-testid="notice-registration-closed">
                <CardContent className="pt-6">
                  <div className="flex items-start gap-3">
                    <Lock className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="font-medium text-red-800" data-testid="text-registration-closed-title">Registration Closed</h3>
                      <p className="text-sm text-red-700 mt-1" data-testid="text-registration-closed-message">
                        Registration for this event has closed. You can still view the event details.
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Task #3508: non-group-member viewers get a join-the-group
                dialogue instead of the booking controls */}
            {joinGroupGateActive ? (
              <JoinGroupToBookCard
                groupId={event.member_group_id}
                groupName={event.member_group_name}
                isAuthenticated={!!currentMemberInfo}
              />
            ) : (
            <>
            {/* No tickets available for role message */}
            {isOneOffEvent && noTicketsForRole && !isRegistrationClosed && !tbcTicketSelectorsHidden && (
              <Card className={`shadow-sm mb-4 ${isGuestCheckout ? 'border-blue-200 bg-blue-50' : 'border-warning/30 bg-warning/10'}`}>
                <CardContent className="pt-6">
                  <div className="flex items-start gap-3">
                    {isGuestCheckout ? (
                      <>
                        <Lock className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
                        <div>
                          <h3 className="font-medium text-blue-800">Member Only Event</h3>
                          <p className="text-sm text-blue-700 mt-1">
                            This event is available to members only. Please log in to register.
                          </p>
                        </div>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
                        <div>
                          <h3 className="font-medium text-warning">No Tickets Available</h3>
                          <p className="text-sm text-warning mt-1">
                            There are no ticket classes available for your role. Please contact the event organizer for assistance.
                          </p>
                        </div>
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>
            )}

            {allocationMode && (
              <Card className="mb-4 border-blue-200 bg-blue-50" data-testid="allocation-context">
                <CardContent className="pt-6">
                  <div className="flex items-start gap-3"><Lock className="mt-0.5 h-5 w-5 text-blue-700" /><div>
                    <p className="font-semibold text-blue-950">Registering an allocated delegate</p>
                    <p className="text-sm text-blue-800">{allocationContext.ticketName} for {allocationContext.organizationName}. Event, ticket and Organisation are fixed.</p>
                  </div></div>
                </CardContent>
              </Card>
            )}

            {/* A configured ticket always needs an explicit choice, even when it is the only ticket. */}
            {isOneOffEvent && ((availableTicketClasses.length > 1 && !tbcTicketSelectorsHidden)
              || availableTicketClasses.some(requiresTicketConfirmation)) && (
              <Card className="border-slate-200 shadow-sm mb-4">
                <CardHeader className="pb-3">
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Ticket className="h-5 w-5 text-blue-600" />
                    Select Ticket Type
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <RadioGroup 
                    value={String(selectedTicketClassId || '')} 
                    onValueChange={(value) => {
                      // Only allow selection of purchasable tickets
                      const ticket = availableTicketClasses.find(tc => String(tc.id) === value);
                      if (ticket && isTicketPurchasable(ticket)) {
                        selectTicket(ticket);
                      }
                    }}
                    className="space-y-3"
                  >
                    {availableTicketClasses.map((tc) => {
                      const ticketId = String(tc.id || '');
                      const ticketPrice = Number(tc.price) || 0;
                      const purchasable = isTicketPurchasable(tc);
                      const loginEnabled = canLoginForTicket({ purchasable,
                        authenticated: !!currentMemberInfo, released: waitingListEnabled || isTicketReleased(tc, releaseNowMs),
                        soldOut: getTicketSoldOut(tc), registrationClosed: isRegistrationClosed, eventSoldOut: isSoldOut });
                      const isSelected = String(selectedTicketClassId) === ticketId;
                      
                      const tcPricing = getEffectiveTicketPrice(tc);
                      
                      return (
                        <div 
                          key={ticketId}
                          className={`relative flex items-center justify-between p-4 rounded-lg border-2 transition-colors ${
                            loginEnabled
                              ? 'border-slate-200 bg-white hover:border-blue-400 hover:bg-blue-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500'
                            : !purchasable
                              ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed' 
                              : isSelected 
                                ? 'border-blue-500 bg-blue-50 cursor-pointer' 
                                : 'border-slate-200 hover:bg-slate-50 cursor-pointer'
                          }`}
                          onClick={(event) => {
                            if (purchasable) {
                              selectTicket(tc, event.currentTarget.querySelector('[role="radio"]'));
                            }
                          }}
                          {...ticketLoginInteraction(loginEnabled, openLogin, tc.name)}
                          data-testid={`ticket-class-${ticketId}`}
                        >
                          <div className="flex items-center gap-3">
                            {!purchasable ? (
                              <div className="relative flex items-center justify-center w-5 h-5 flex-shrink-0">
                                <div className="w-4 h-4 rounded-full border-2 border-slate-300 bg-slate-100"></div>
                                <Lock className="absolute h-3 w-3 text-slate-500" />
                              </div>
                            ) : (
                              <RadioGroupItem 
                                value={ticketId} 
                                id={`ticket-${ticketId}`} 
                              />
                            )}
                            <div className="flex-1 min-w-0">
                              <Label 
                                htmlFor={`ticket-${ticketId}`} 
                                className={`font-medium ${purchasable || loginEnabled ? 'cursor-pointer' : 'cursor-not-allowed'}`}
                              >
                                <span className="flex items-center gap-2 flex-wrap">
                                  {String(tc.name || 'Ticket')}
                                  {tc.is_group_ticket && (
                                    <Badge variant="secondary" className="text-xs" data-testid={`badge-group-ticket-${ticketId}`}>
                                      <Users className="w-3 h-3 mr-1" />
                                      Group ({tc.group_size})
                                    </Badge>
                                  )}
                                  {tcPricing.isEarlyBird && (
                                    <Badge variant="secondary" className="text-xs bg-warning/10 text-warning border-warning/30" data-testid={`badge-early-bird-${ticketId}`}>
                                      <Bird className="w-3 h-3 mr-1" />
                                      Early Bird
                                    </Badge>
                                  )}
                                </span>
                              </Label>
                              <TicketRestrictionMessage ticket={tc} purchasable={purchasable}
                                released={waitingListEnabled || isTicketReleased(tc, releaseNowMs)} soldOut={getTicketSoldOut(tc)}
                                registrationClosed={isRegistrationClosed} eventSoldOut={isSoldOut}
                                authenticated={!!currentMemberInfo} onLogin={openLogin} suffix={ticketId} cardLogin={loginEnabled} />
                              {tc.is_group_ticket && tc.group_size && (
                                <p className="text-xs text-muted-foreground mt-0.5" data-testid={`text-group-info-${ticketId}`}>
                                  Covers {tc.group_size} participants — manage your group after booking
                                </p>
                              )}
                              {tcPricing.isEarlyBird && tcPricing.earlyBirdDeadline && (
                                <EarlyBirdCountdown deadline={tcPricing.earlyBirdDeadline} className="mt-1" onExpired={handleEarlyBirdExpired} />
                              )}
                              {!isGuestCheckout && tc.offer_type && tc.offer_type !== 'none' && (
                                <div className="text-xs text-green-600 mt-0.5">
                                  {tc.offer_type === 'bogo' && `Buy ${tc.bogo_buy_quantity || 0}, get ${tc.bogo_get_free_quantity || 0} free`}
                                  {tc.offer_type === 'bulk_discount' && `${tc.bulk_discount_percentage || 0}% off for ${tc.bulk_discount_threshold || 0}+ tickets`}
                                </div>
                              )}
                              {event.show_ticket_availability && (() => {
                                const remaining = getTicketRemaining(tc);
                                if (remaining === null) return null;
                                if (remaining <= 0) {
                                  return <div className="text-xs text-red-600 mt-0.5">Sold out</div>;
                                } else if (remaining <= 5) {
                                  return <div className="text-xs text-warning mt-0.5">Only {remaining} left</div>;
                                }
                                return <div className="text-xs text-slate-500 mt-0.5">{remaining} available</div>;
                              })()}
                            </div>
                          </div>
                          {!tbcBookingReplacementActive && (
                            <div className="flex flex-col items-end flex-shrink-0">
                              <div className={`flex items-center gap-1 text-lg font-semibold ${purchasable ? 'text-slate-900' : 'text-slate-500'}`}>
                                {formatTicketPrice(tcPricing.price, tc.currency)}
                              </div>
                              {tcPricing.isEarlyBird && (
                                <div className="flex items-center gap-1 text-sm text-slate-400 line-through">
                                  <span className="sr-only">Standard price </span>
                                  <del>{formatTicketPrice(tcPricing.standardPrice, tc.currency)}</del>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </RadioGroup>
                  {funnelInline && <div className="mt-4 border-t border-slate-200 pt-4" data-testid="funnel-inline-continue">{renderPaymentOptions({ renderAsCard: false })}</div>}
                  </CardContent>
              </Card>
            )}

            {/* Single ticket class display - shown when only one option */}
            {isOneOffEvent && availableTicketClasses.length === 1
              && !requiresTicketConfirmation(availableTicketClasses[0]) && !tbcTicketSelectorsHidden && (
              <Card className="border-slate-200 shadow-sm mb-4">
                <CardHeader className="pb-3">
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Ticket className="h-5 w-5 text-blue-600" />
                    Ticket
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {(() => {
                    // Price/release display only; this must not infer a checkout selection.
                    const displayTicket = availableTicketClasses[0];
                    const purchasable = isTicketPurchasable(displayTicket);
                    const loginEnabled = canLoginForTicket({ purchasable,
                      authenticated: !!currentMemberInfo, released: waitingListEnabled || isTicketReleased(displayTicket, releaseNowMs),
                      soldOut: getTicketSoldOut(displayTicket), registrationClosed: isRegistrationClosed, eventSoldOut: isSoldOut });
                    const singlePricing = getEffectiveTicketPrice(displayTicket);
                    return (
                      <div {...ticketLoginInteraction(loginEnabled, openLogin, displayTicket.name)}
                        className={`flex items-center justify-between p-4 rounded-lg border border-slate-200 ${loginEnabled
                          ? 'bg-white hover:border-blue-400 hover:bg-blue-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500'
                          : purchasable ? 'bg-slate-50' : 'bg-slate-50 opacity-80'}`}>
                        <div className="flex items-center gap-3">
                          {!purchasable && (
                            <div className="flex items-center justify-center w-5 h-5 flex-shrink-0">
                              <Lock className="h-4 w-4 text-slate-500" />
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <div className={`font-medium flex items-center gap-2 flex-wrap ${purchasable || loginEnabled ? 'text-slate-900' : 'text-slate-500'}`}>
                              {String(displayTicket.name || 'Ticket')}
                              {singlePricing.isEarlyBird && (
                                <Badge variant="secondary" className="text-xs bg-warning/10 text-warning border-warning/30" data-testid="badge-early-bird-single">
                                  <Bird className="w-3 h-3 mr-1" />
                                  Early Bird
                                </Badge>
                              )}
                            </div>
                            <TicketRestrictionMessage ticket={displayTicket} purchasable={purchasable}
                              released={waitingListEnabled || isTicketReleased(displayTicket, releaseNowMs)} soldOut={getTicketSoldOut(displayTicket)}
                              registrationClosed={isRegistrationClosed} eventSoldOut={isSoldOut}
                              authenticated={!!currentMemberInfo} onLogin={openLogin} suffix="single" cardLogin={loginEnabled} />
                            {singlePricing.isEarlyBird && singlePricing.earlyBirdDeadline && (
                              <EarlyBirdCountdown deadline={singlePricing.earlyBirdDeadline} className="mt-1" onExpired={handleEarlyBirdExpired} />
                            )}
                            {!isGuestCheckout && displayTicket.offer_type && displayTicket.offer_type !== 'none' && (
                              <div className="text-xs text-green-600 mt-0.5">
                                {displayTicket.offer_type === 'bogo' && `Buy ${displayTicket.bogo_buy_quantity || 0}, get ${displayTicket.bogo_get_free_quantity || 0} free`}
                                {displayTicket.offer_type === 'bulk_discount' && `${displayTicket.bulk_discount_percentage || 0}% off for ${displayTicket.bulk_discount_threshold || 0}+ tickets`}
                              </div>
                            )}
                            {event.show_ticket_availability && (() => {
                              const remaining = getTicketRemaining(displayTicket);
                              if (remaining === null) return null;
                              if (remaining <= 0) {
                                return <div className="text-xs text-red-600 mt-0.5">Sold out</div>;
                              } else if (remaining <= 5) {
                                return <div className="text-xs text-warning mt-0.5">Only {remaining} left</div>;
                              }
                              return <div className="text-xs text-slate-500 mt-0.5">{remaining} available</div>;
                            })()}
                          </div>
                        </div>
                        {!tbcBookingReplacementActive && (
                          <div className="flex flex-col items-end flex-shrink-0">
                            <div className={`flex items-center gap-1 text-lg font-semibold ${purchasable ? 'text-slate-900' : 'text-slate-500'}`}>
                              {allocationMode ? <Badge className="bg-emerald-600">Covered by allocation</Badge> : formatTicketPrice(singlePricing.price, displayTicket.currency)}
                            </div>
                            {singlePricing.isEarlyBird && (
                              <div className="flex items-center gap-1 text-sm text-slate-400 line-through">
                                <span className="sr-only">Standard price </span>
                                <del>{formatTicketPrice(singlePricing.standardPrice, displayTicket.currency)}</del>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  {funnelInline && <div className="mt-4 border-t border-slate-200 pt-4" data-testid="funnel-inline-continue">{renderPaymentOptions({ renderAsCard: false })}</div>}
                </CardContent>
              </Card>
            )}

            {useCtaOverrideDetailMode && noTicketsForRole && !isGuestCheckout ? null : useCtaOverrideDetailMode ? (
              <Card className="border-slate-200 shadow-sm" data-testid="card-cta-override-detail">
                <CardContent className="pt-6 space-y-4">
                  {isGuestCheckout && noTicketsForRole ? (
                    <div className="flex items-center gap-2 p-3 bg-blue-50 border border-blue-200 rounded-md">
                      <Lock className="h-4 w-4 text-blue-600 shrink-0" />
                      <span className="text-sm text-blue-800 font-medium">Member only event</span>
                    </div>
                  ) : null}
                  {isGuestCheckout && noTicketsForRole ? (
                    <Button
                      onClick={openLogin}
                      className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700"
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
                      disabled={isSoldOut || isRegistrationClosed}
                      className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700"
                      size="lg"
                      data-testid="button-continue-to-book"
                    >
                      {isRegistrationClosed
                        ? 'Registration Closed'
                        : isSoldOut
                          ? 'Sold Out'
                          : (
                            <>
                              <ExternalLink className="w-5 h-5 mr-2" />
                              Continue to book
                            </>
                          )}
                    </Button>
                  )}
                </CardContent>
              </Card>
            ) : (
            inPageJourney ? (
              <EventFunnelInPageJourney sessionId={inPageJourney} sourceLabel={event.title || 'your event'}
                onExit={reservation.closeJourney} />
            ) : funnelInline ? null : renderPaymentOptions()
            )}
            </>
            )}
            </>}
          </div>
        </div>
      </div>

      {/* Speaker Profile Modal */}
      <Dialog open={showSpeakerModal} onOpenChange={setShowSpeakerModal}>
        <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">{speakerSingular} Profile</DialogTitle>
          </DialogHeader>
          {selectedSpeaker && (
            <div className="mt-4 space-y-6">
              <div className="flex items-center gap-4">
                <Avatar className="h-20 w-20">
                  {selectedSpeaker.profile_photo_url ? (
                    <AvatarImage src={selectedSpeaker.profile_photo_url} alt={selectedSpeaker.full_name} />
                  ) : null}
                  <AvatarFallback className="bg-purple-100 text-purple-700 font-semibold text-2xl">
                    {selectedSpeaker.full_name?.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <h3 className="text-lg font-semibold text-slate-900" data-testid="text-speaker-name">
                    {selectedSpeaker.full_name}
                  </h3>
                  {(selectedSpeaker.job_title || selectedSpeaker.organization) && (
                    <p className="text-slate-500" data-testid="text-speaker-role">
                      {selectedSpeaker.job_title}
                      {selectedSpeaker.job_title && selectedSpeaker.organization && ', '}
                      {selectedSpeaker.organization}
                    </p>
                  )}
                  {selectedSpeaker.email && (
                    <a 
                      href={`mailto:${selectedSpeaker.email}`} 
                      className="text-sm text-blue-600 hover:underline"
                      data-testid="link-speaker-email"
                    >
                      {selectedSpeaker.email}
                    </a>
                  )}
                </div>
              </div>
              {selectedSpeaker.biography && (
                <div>
                  <h4 className="font-medium text-slate-900 mb-2">Biography</h4>
                  <p className="text-slate-600 whitespace-pre-wrap leading-relaxed" data-testid="text-speaker-bio">
                    {selectedSpeaker.biography}
                  </p>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Terms and Conditions Modal */}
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

      <Dialog open={showMemberEmailModal} onOpenChange={setShowMemberEmailModal}>
        <DialogContent className="max-w-md" data-testid="modal-member-email-found">
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold flex items-center gap-2">
              <User className="w-5 h-5" />
              Member Account Found
            </DialogTitle>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <p className="text-slate-600">
              The email address <span className="font-medium text-slate-900">{guestInfo.email}</span> is associated with an existing member account.
            </p>
            <p className="text-slate-600">
              Please log in to your member account to register for this event. This ensures your booking is linked to your membership and you receive all member benefits.
            </p>
          </div>
          <div className="mt-6 pt-4 border-t flex flex-col gap-2">
            <Button
              onClick={(event) => { setShowMemberEmailModal(false); openLogin(event); }}
              className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700"
              data-testid="button-login-redirect"
            >
              <LogIn className="w-4 h-4 mr-2" />
              Log In to Continue
            </Button>
            <Button
              variant="ghost"
              onClick={() => setShowMemberEmailModal(false)}
              className="w-full"
              data-testid="button-dismiss-member-modal"
            >
              Cancel
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Route adapter. Keep URL parsing here so EventDetailsExperience can be given
 * an explicit identifier without depending on the current location.
 */
export default function EventDetailsPage() {
  const routeParams = useParams();
  const urlParams = new URLSearchParams(window.location.search);

  return (
    <EventDetailsExperience
      eventId={urlParams.get('id')}
      eventSlug={routeParams.eventSlug || urlParams.get('slug')}
      embedded={urlParams.get('embed') === 'true'}
      editorMode={false}
      embedTenant={urlParams.get('tenant')}
      notifyIframeResize={urlParams.get('embed') === 'true'}
      debugMode={urlParams.get('debugZoom') === '1'}
      allocationToken={urlParams.get('allocation')}
    />
  );
}
