
import React, { useState, useEffect, useRef } from "react";
import EventFunnelSettings from "@/components/events/EventFunnelSettings";
import { EVENT_CODE_OF_CONDUCT_KEY, parseEventCodeOfConduct, hasCodeOfConductContent } from "@/lib/eventCodeOfConduct.mjs";
import { base44 as base44Api } from "@/api/base44Client";
import { createEventSettingsWriter, createSettingsCollector, saveCollectedSettings, EVENT_SETTINGS_SAVE_KEYS } from "@/lib/eventSettingsSaving";
import { DEFAULT_TBC_ANCHOR, normalizeTbcAnchor, isValidTbcAnchor } from "@/lib/tbcEventsBanner";
import { EventSettingsSaveBoundary, Button, CardContent, Dialog, DialogContent } from "@/components/events/EventSettingsSaveBoundary";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Settings, Calendar, CalendarDays, Clock, MapPin, Ticket, RefreshCw, Save, Image as ImageIcon, Upload, X, FileText, Plus, Trash2, Edit2, Tag, Gift, Star } from "lucide-react";
import { LucideIconPicker } from "@/components/canvas/LucideIconPicker";
import DynamicLucideIcon from "@/components/common/DynamicLucideIcon";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { format } from "date-fns";
import { toast } from "sonner";
import { createPageUrl } from "@/utils";
import { DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { usePackageAccess } from "@/hooks/usePackageAccess";
import { AGENDA_ITEM_TYPES_SETTING_KEY, parseAgendaItemTypes, AGENDA_TYPE_BEHAVIOUR_OPTIONS, inferAgendaTypeBehaviour } from "@/hooks/useAgendaItemTypes";
import { INTERNAL_EVENT_TYPES_SETTING_KEY, parseInternalEventTypes } from "@/lib/internalEventTypes";
import { resolveEventPaymentPolicy } from "../../../shared/eventPaymentPolicy.js";
import { EVENT_DISPLAY_TIMEZONES_KEY, parseEventDisplayTimezones } from "../../../shared/eventDisplayTimezones.js";
import EventDisplayTimezoneEditor from "@/components/events/EventDisplayTimezoneEditor";
import { Link } from "react-router-dom";
import ReactQuill from "react-quill";
import "react-quill/dist/quill.snow.css";

export default function EventSettingsPage() {
  const hydrated = useRef(false);
  const acknowledgedRows = useRef([]);
  const writeGeneration = useRef(0);
  const [settingsReady, setSettingsReady] = useState(false);
  const { isAdmin, isFeatureExcluded, isAccessReady } = useMemberAccess();
  const { lacks } = usePackageAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  const [cancellationDeadlineHours, setCancellationDeadlineHours] = useState(24);
  const [allowTicketTransfer, setAllowTicketTransfer] = useState(true);
  const [allowTicketCancellation, setAllowTicketCancellation] = useState(true);
  const [allowTicketTransferDev, setAllowTicketTransferDev] = useState(true);
  const [allowTicketCancellationDev, setAllowTicketCancellationDev] = useState(true);
  const [xeroInvoiceEnabled, setXeroInvoiceEnabled] = useState(false);
  const [xeroSalesAccountCode, setXeroSalesAccountCode] = useState("");
  const [xeroStripeBankAccountCode, setXeroStripeBankAccountCode] = useState("");
  const [poSubmissionNotificationEmail, setPoSubmissionNotificationEmail] = useState("");
  const [xeroInvoiceStatus, setXeroInvoiceStatus] = useState("DRAFT");
  const [summaryMaxLength, setSummaryMaxLength] = useState(150);
  const [descriptionPreviewLines, setDescriptionPreviewLines] = useState(3);
  const [showEventSeats, setShowEventSeats] = useState(true);
  const [eventCardTitleClamp, setEventCardTitleClamp] = useState(true);
  const [showEventCardPrices, setShowEventCardPrices] = useState(false);
  const [sponsorsPlacement, setSponsorsPlacement] = useState("after_documents");
  const [donationEnabled, setDonationEnabled] = useState(false);
  const [featuredBgMode, setFeaturedBgMode] = useState("solid");
  const [featuredBgColor, setFeaturedBgColor] = useState("#f0f9ff");
  const [featuredBgFrom, setFeaturedBgFrom] = useState("#dbeafe");
  const [featuredBgTo, setFeaturedBgTo] = useState("#ede9fe");
  const [featuredHeaderTextColor, setFeaturedHeaderTextColor] = useState("#0f172a");
  const [featuredHeaderIconColor, setFeaturedHeaderIconColor] = useState("#b45309");
  // TBC events banner (pre-registration section demarcation on /events)
  const [tbcBannerEnabled, setTbcBannerEnabled] = useState(false);
  const [tbcBannerAnchor, setTbcBannerAnchor] = useState(DEFAULT_TBC_ANCHOR);
  const [tbcBannerMode, setTbcBannerMode] = useState("solid");
  const [tbcBannerColor, setTbcBannerColor] = useState("#eff6ff");
  const [tbcBannerFrom, setTbcBannerFrom] = useState("#dbeafe");
  const [tbcBannerTo, setTbcBannerTo] = useState("#e0e7ff");
  const [tbcBannerTextColor, setTbcBannerTextColor] = useState("#1e3a8a");
  const [tbcBannerIconColor, setTbcBannerIconColor] = useState("#2563eb");
  const [tbcBannerTitle, setTbcBannerTitle] = useState("Events open for pre-registration");
  const [tbcBannerJumpLabel, setTbcBannerJumpLabel] = useState("Jump to pre-registration events");
  const [tbcBannerJumpDescription, setTbcBannerJumpDescription] = useState("Some events are open for pre-registration while their dates are confirmed.");
  const [isSaving, setIsSaving] = useState(false);
  const [editingEventImage, setEditingEventImage] = useState(null);
  const [selectedImage, setSelectedImage] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [editingEventDescription, setEditingEventDescription] = useState("");
  const [editingEventPublicUrl, setEditingEventPublicUrl] = useState("");
  const [uploadingImage, setUploadingImage] = useState(false);
  
  const [editingProgram, setEditingProgram] = useState(null);
  const [selectedProgramImage, setSelectedProgramImage] = useState(null);
  const [programImagePreview, setProgramImagePreview] = useState(null);
  const [editingProgramDescription, setEditingProgramDescription] = useState("");
  const [editingOfferType, setEditingOfferType] = useState("none");
  const [editingBogoLogicType, setEditingBogoLogicType] = useState("buy_x_get_y_free");
  const [editingBogoBuyQty, setEditingBogoBuyQty] = useState("");
  const [editingBogoGetFreeQty, setEditingBogoGetFreeQty] = useState("");
  const [editingBulkThreshold, setEditingBulkThreshold] = useState("");
  const [editingBulkPercentage, setEditingBulkPercentage] = useState("");
  const [uploadingProgram, setUploadingProgram] = useState(false);
  
  const [creatingProgram, setCreatingProgram] = useState(false);
  const [newProgramName, setNewProgramName] = useState("");
  const [newProgramTag, setNewProgramTag] = useState("");
  const [newProgramPrice, setNewProgramPrice] = useState("");
  const [newProgramDescription, setNewProgramDescription] = useState("");
  const [newProgramImage, setNewProgramImage] = useState(null);
  const [newProgramImagePreview, setNewProgramImagePreview] = useState(null);
  const [newOfferType, setNewOfferType] = useState("none");
  const [newBogoLogicType, setNewBogoLogicType] = useState("buy_x_get_y_free");
  const [newBogoBuyQty, setNewBogoBuyQty] = useState("");
  const [newBogoGetFreeQty, setNewBogoGetFreeQty] = useState("");
  const [newBulkThreshold, setNewBulkThreshold] = useState("");
  const [newBulkPercentage, setNewBulkPercentage] = useState("");
  const [savingNewProgram, setSavingNewProgram] = useState(false);
  
  // Event Types state - now stores objects with {name, bgColor, textColor}
  const [eventTypes, setEventTypes] = useState([]);
  const [newEventType, setNewEventType] = useState("");
  const [newEventTypeBgColor, setNewEventTypeBgColor] = useState("#dcfce7"); // green-100
  const [newEventTypeTextColor, setNewEventTypeTextColor] = useState("#15803d"); // green-700
  const [editingEventTypeIndex, setEditingEventTypeIndex] = useState(null);
  const [editingEventTypeValue, setEditingEventTypeValue] = useState("");
  const [editingEventTypeBgColor, setEditingEventTypeBgColor] = useState("");
  const [editingEventTypeTextColor, setEditingEventTypeTextColor] = useState("");
  const [savingEventTypes, setSavingEventTypes] = useState(false);
  const [internalEventTypes, setInternalEventTypes] = useState([]);
  const [newInternalEventType, setNewInternalEventType] = useState("");
  const [editingInternalEventTypeIndex, setEditingInternalEventTypeIndex] = useState(null);
  const [editingInternalEventTypeValue, setEditingInternalEventTypeValue] = useState("");
  const [savingInternalEventTypes, setSavingInternalEventTypes] = useState(false);

  // Cost Types state (Event Budget) - array of name strings
  const [costTypes, setCostTypes] = useState([]);
  const [newCostType, setNewCostType] = useState("");
  const [editingCostTypeIndex, setEditingCostTypeIndex] = useState(null);
  const [editingCostTypeValue, setEditingCostTypeValue] = useState("");
  const [savingCostTypes, setSavingCostTypes] = useState(false);

  // Agenda Item Types state (Task #3419) - objects {name, includeInClashChecks}
  const [agendaItemTypes, setAgendaItemTypes] = useState([]);
  const [newAgendaItemType, setNewAgendaItemType] = useState("");
  const [editingAgendaTypeIndex, setEditingAgendaTypeIndex] = useState(null);
  const [editingAgendaTypeValue, setEditingAgendaTypeValue] = useState("");
  const [savingAgendaItemTypes, setSavingAgendaItemTypes] = useState(false);
  const [agendaIconPickerIndex, setAgendaIconPickerIndex] = useState(null);
  
  // CTA Button configuration
  const [ctaButtonStyle, setCtaButtonStyle] = useState("default"); // "default" or "gradient"
  const [ctaButtonLabel, setCtaButtonLabel] = useState("View Details");
  const [savingCtaConfig, setSavingCtaConfig] = useState(false);
  
  // Time format setting (12 or 24 hour)
  const [use24HourFormat, setUse24HourFormat] = useState(false);
  const [eventDisplayTimezones, setEventDisplayTimezones] = useState([]);
  
  // Default VAT rate for ticket classes
  const [defaultVatRate, setDefaultVatRate] = useState(null); // Stores { taxType, name, effectiveRate }
  
  // Booking terms and conditions
  const [bookingTerms, setBookingTerms] = useState("");
  const [savingBookingTerms, setSavingBookingTerms] = useState(false);
  const [codeOfConduct, setCodeOfConduct] = useState({ content: '', required: false });
  const [savingCodeOfConduct, setSavingCodeOfConduct] = useState(false);
  
  // Transfer role restriction
  const [transferRestrictByRole, setTransferRestrictByRole] = useState(true);
  
  // Require internal reference on events
  const [requireInternalReference, setRequireInternalReference] = useState(false);
  const [requireJobTitle, setRequireJobTitle] = useState(false);
  
  // Allow vouchers to be used for events after their expiry date
  const [allowVoucherAfterExpiry, setAllowVoucherAfterExpiry] = useState(true);

  // Event checkout payment methods (default on for backwards compatibility)
  const [allowVoucherPayment, setAllowVoucherPayment] = useState(true);
  const [allowTrainingFundPayment, setAllowTrainingFundPayment] = useState(true);
  
  // Collect dietary & accessibility needs at booking (default on)
  const [collectAttendeeOptions, setCollectAttendeeOptions] = useState(true);

  // Seat availability labels (blank = default wording)
  const [seatLabelUnlimited, setSeatLabelUnlimited] = useState("");
  const [seatLabelAvailable, setSeatLabelAvailable] = useState("");
  const [seatLabelSoldOut, setSeatLabelSoldOut] = useState("");
  
  const queryClient = useQueryClient();
  const settingsWriter = createEventSettingsWriter({
    entity: base44Api.entities.SystemSettings,
    getRows: () => acknowledgedRows.current,
    acknowledge: row => {
      writeGeneration.current += 1;
      acknowledgedRows.current = [...acknowledgedRows.current.filter(item => item.setting_key !== row.setting_key), row];
      queryClient.setQueryData(['system-settings'], acknowledgedRows.current);
      queryClient.invalidateQueries({ queryKey: ['public-system-settings'] });
      queryClient.invalidateQueries({ queryKey: ['event-display-settings'] });
    },
  });
  const base44 = {
    ...base44Api,
    entities: new Proxy(base44Api.entities, {
      get: (target, key) => key === 'SystemSettings' ? settingsWriter : target[key],
    }),
  };

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('page_EventSettings')) {
        window.location.href = createPageUrl('Events');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  const { data: events = [], isLoading: loadingEvents } = useQuery({
    queryKey: ['events'],
    queryFn: () => base44.entities.Event.list('-start_date'),
    staleTime: 0,
    refetchOnMount: true,
  });

  const { data: settings = [], isLoading: loadingSettings, isError: settingsLoadFailed, isFetchedAfterMount: settingsFetchedAfterMount, isFetching: fetchingSettings } = useQuery({
    queryKey: ['system-settings'],
    queryFn: async ({ signal }) => {
      const generation = writeGeneration.current;
      const rows = await base44Api.entities.SystemSettings.list({ signal });
      if (!Array.isArray(rows)) throw new Error('Invalid settings response');
      // A request that started before a successful write cannot undo that
      // acknowledgement. Later authoritative reads update the write baseline,
      // but never replace this mounted editor's drafts.
      if (signal.aborted || generation !== writeGeneration.current) return acknowledgedRows.current;
      acknowledgedRows.current = rows;
      return rows;
    },
    staleTime: 0,
    refetchOnMount: true,
  });

  const { data: programs = [], isLoading: loadingPrograms } = useQuery({
    queryKey: ['programs'],
    queryFn: () => base44.entities.Program.filter({ is_active: true }),
    staleTime: 0,
    refetchOnMount: true,
  });

  // Load current setting values
  useEffect(() => {
    // This mounted editor owns its drafts. Refetches (including other cards'
    // save invalidations) must not rehydrate them. A new visit loads afresh.
    if (loadingSettings || fetchingSettings || !settingsFetchedAfterMount || settingsLoadFailed || hydrated.current) return;
    hydrated.current = true;
    setSettingsReady(true);
    const deadlineSetting = settings.find(s => s.setting_key === 'cancellation_deadline_hours');
    if (deadlineSetting) {
      setCancellationDeadlineHours(parseInt(deadlineSetting.setting_value) || 0);
    }

    const allowTransferSetting = settings.find(s => s.setting_key === 'allow_ticket_transfer');
    if (allowTransferSetting) {
      setAllowTicketTransfer(allowTransferSetting.setting_value !== 'false');
    }

    const allowCancellationSetting = settings.find(s => s.setting_key === 'allow_ticket_cancellation');
    if (allowCancellationSetting) {
      setAllowTicketCancellation(allowCancellationSetting.setting_value !== 'false');
    }

    const allowTransferDevSetting = settings.find(s => s.setting_key === 'allow_ticket_transfer__dev');
    if (allowTransferDevSetting) {
      setAllowTicketTransferDev(allowTransferDevSetting.setting_value !== 'false');
    }

    const allowCancellationDevSetting = settings.find(s => s.setting_key === 'allow_ticket_cancellation__dev');
    if (allowCancellationDevSetting) {
      setAllowTicketCancellationDev(allowCancellationDevSetting.setting_value !== 'false');
    }

    const xeroSetting = settings.find(s => s.setting_key === 'xero_invoice_enabled');
    if (xeroSetting) {
      setXeroInvoiceEnabled(xeroSetting.setting_value === 'true');
    }
    
    const xeroAccountSetting = settings.find(s => s.setting_key === 'xero_sales_account_code');
    if (xeroAccountSetting) {
      setXeroSalesAccountCode(xeroAccountSetting.setting_value || '');
    }
    
    const xeroStatusSetting = settings.find(s => s.setting_key === 'xero_invoice_status');
    if (xeroStatusSetting) {
      setXeroInvoiceStatus(xeroStatusSetting.setting_value || 'DRAFT');
    }
    
    const xeroStripeBankSetting = settings.find(s => s.setting_key === 'xero_stripe_bank_account_code');
    if (xeroStripeBankSetting) {
      setXeroStripeBankAccountCode(xeroStripeBankSetting.setting_value || '');
    }

    const poNotifSetting = settings.find(s => s.setting_key === 'po_submission_notification_email');
    if (poNotifSetting) {
      setPoSubmissionNotificationEmail(poNotifSetting.setting_value || '');
    }
    
    // Load event types - migrate old string format to new object format
    const eventTypesSetting = settings.find(s => s.setting_key === 'event_types');
    if (eventTypesSetting?.setting_value) {
      try {
        const parsed = JSON.parse(eventTypesSetting.setting_value);
        // Migrate old string format to new object format
        const migrated = parsed.map(type => {
          if (typeof type === 'string') {
            return {
              name: type,
              bgColor: '#dcfce7', // green-100
              textColor: '#15803d' // green-700
            };
          }
          return type;
        });
        setEventTypes(migrated);
      } catch (e) {
        console.error('Failed to parse event types:', e);
      }
    }

    const internalEventTypesSetting = settings.find(s => s.setting_key === INTERNAL_EVENT_TYPES_SETTING_KEY);
    setInternalEventTypes(parseInternalEventTypes(internalEventTypesSetting?.setting_value));

    // Load budget cost types (Event Budget)
    const costTypesSetting = settings.find(s => s.setting_key === 'event_cost_types');
    if (costTypesSetting?.setting_value) {
      try {
        const parsedCostTypes = JSON.parse(costTypesSetting.setting_value);
        if (Array.isArray(parsedCostTypes)) {
          setCostTypes(parsedCostTypes.filter(t => typeof t === 'string'));
        }
      } catch (e) {
        console.error('Failed to parse event cost types:', e);
      }
    }

    // Load agenda item types (Task #3419); seed defaults when absent.
    const agendaTypesSetting = settings.find(s => s.setting_key === AGENDA_ITEM_TYPES_SETTING_KEY);
    setAgendaItemTypes(parseAgendaItemTypes(agendaTypesSetting?.setting_value));
    
    // Load summary max length setting
    const summaryLengthSetting = settings.find(s => s.setting_key === 'event_summary_max_length');
    if (summaryLengthSetting) {
      setSummaryMaxLength(parseInt(summaryLengthSetting.setting_value) || 150);
    }
    
    // Load show event seats setting
    const showSeatsSetting = settings.find(s => s.setting_key === 'show_event_seats');
    if (showSeatsSetting) {
      setShowEventSeats(showSeatsSetting.setting_value === 'true');
    }
    
    // Load event card title clamp setting
    const titleClampSetting = settings.find(s => s.setting_key === 'event_card_title_clamp');
    if (titleClampSetting) {
      setEventCardTitleClamp(titleClampSetting.setting_value !== 'false');
    }
    
    // Load show event card prices setting
    const showPricesSetting = settings.find(s => s.setting_key === 'show_event_card_prices');
    if (showPricesSetting) {
      setShowEventCardPrices(showPricesSetting.setting_value === 'true');
    }
    
    // Load sponsor card placement setting
    const sponsorsPlacementSetting = settings.find(s => s.setting_key === 'event_sponsors_placement');
    if (sponsorsPlacementSetting) {
      setSponsorsPlacement(sponsorsPlacementSetting.setting_value === 'after_date' ? 'after_date' : 'after_documents');
    }
    
    // Load description preview lines setting
    const descPreviewLinesSetting = settings.find(s => s.setting_key === 'event_description_preview_lines');
    if (descPreviewLinesSetting) {
      setDescriptionPreviewLines(parseInt(descPreviewLinesSetting.setting_value) || 3);
    }
    
    // Load CTA button configuration
    const ctaButtonSetting = settings.find(s => s.setting_key === 'event_cta_button');
    if (ctaButtonSetting?.setting_value) {
      try {
        const ctaConfig = JSON.parse(ctaButtonSetting.setting_value);
        setCtaButtonStyle(ctaConfig.style || 'default');
        setCtaButtonLabel(ctaConfig.label || 'View Details');
      } catch (e) {
        console.error('Failed to parse CTA button config:', e);
      }
    }
    
    // Load default VAT rate for ticket classes
    const defaultVatSetting = settings.find(s => s.setting_key === 'event_default_vat_rate');
    if (defaultVatSetting?.setting_value) {
      try {
        setDefaultVatRate(JSON.parse(defaultVatSetting.setting_value));
      } catch (e) {
        console.error('Failed to parse default VAT rate:', e);
      }
    }
    
    // Load booking terms and conditions
    setCodeOfConduct(parseEventCodeOfConduct(settings));
    const bookingTermsSetting = settings.find(s => s.setting_key === 'event_booking_terms');
    if (bookingTermsSetting?.setting_value) {
      setBookingTerms(bookingTermsSetting.setting_value);
    }
    
    // Load time format setting (12 or 24 hour)
    const displayTimezonesSetting = settings.find(s => s.setting_key === EVENT_DISPLAY_TIMEZONES_KEY);
    setEventDisplayTimezones(parseEventDisplayTimezones(displayTimezonesSetting?.setting_value));
    const timeFormatSetting = settings.find(s => s.setting_key === 'event_time_format_24h');
    if (timeFormatSetting) {
      setUse24HourFormat(timeFormatSetting.setting_value === 'true');
    }
    
    const donationSetting = settings.find(s => s.setting_key === 'event_donation_enabled');
    if (donationSetting) {
      setDonationEnabled(donationSetting.setting_value === 'true');
    }
    
    const transferRoleSetting = settings.find(s => s.setting_key === 'transfer_restrict_by_role');
    if (transferRoleSetting) {
      setTransferRestrictByRole(transferRoleSetting.setting_value !== 'false');
    }

    const requireInternalRefSetting = settings.find(s => s.setting_key === 'require_internal_reference');
    setRequireJobTitle(settings.find(s => s.setting_key === 'require_attendee_job_title')?.setting_value === 'true');
    if (requireInternalRefSetting) {
      setRequireInternalReference(requireInternalRefSetting.setting_value === 'true');
    }

    const voucherExpirySetting = settings.find(s => s.setting_key === 'allow_voucher_use_after_expiry');
    if (voucherExpirySetting) {
      setAllowVoucherAfterExpiry(voucherExpirySetting.setting_value !== 'false');
    }

    const eventPaymentPolicy = resolveEventPaymentPolicy(settings);
    setAllowVoucherPayment(eventPaymentPolicy.allowVoucherPayment);
    setAllowTrainingFundPayment(eventPaymentPolicy.allowTrainingFundPayment);

    const collectAttendeeOptionsSetting = settings.find(s => s.setting_key === 'collect_attendee_options');
    if (collectAttendeeOptionsSetting) {
      setCollectAttendeeOptions(collectAttendeeOptionsSetting.setting_value !== 'false');
    }

    // Load seat availability labels
    setSeatLabelUnlimited(settings.find(s => s.setting_key === 'seat_label_unlimited')?.setting_value || '');
    setSeatLabelAvailable(settings.find(s => s.setting_key === 'seat_label_available')?.setting_value || '');
    setSeatLabelSoldOut(settings.find(s => s.setting_key === 'seat_label_sold_out')?.setting_value || '');

    const featuredBgSetting = settings.find(s => s.setting_key === 'featured_events_background');
    if (featuredBgSetting?.setting_value) {
      try {
        const bgConfig = JSON.parse(featuredBgSetting.setting_value);
        setFeaturedBgMode(bgConfig.mode || 'solid');
        if (bgConfig.mode === 'gradient') {
          setFeaturedBgFrom(bgConfig.from || '#dbeafe');
          setFeaturedBgTo(bgConfig.to || '#ede9fe');
        } else {
          setFeaturedBgColor(bgConfig.color || '#f0f9ff');
        }
        setFeaturedHeaderTextColor(bgConfig.headerTextColor || '#0f172a');
        setFeaturedHeaderIconColor(bgConfig.headerIconColor || '#b45309');
      } catch (e) {
        console.error('Failed to parse featured events background:', e);
      }
    }

    const tbcBannerSetting = settings.find(s => s.setting_key === 'tbc_events_banner');
    if (tbcBannerSetting?.setting_value) {
      try {
        const cfg = JSON.parse(tbcBannerSetting.setting_value);
        setTbcBannerEnabled(cfg.enabled === true);
        setTbcBannerAnchor(normalizeTbcAnchor(cfg.sectionAnchor));
        setTbcBannerMode(cfg.mode || 'solid');
        if (cfg.mode === 'gradient') {
          setTbcBannerFrom(cfg.from || '#dbeafe');
          setTbcBannerTo(cfg.to || '#e0e7ff');
        } else {
          setTbcBannerColor(cfg.color || '#eff6ff');
        }
        setTbcBannerTextColor(cfg.textColor || '#1e3a8a');
        setTbcBannerIconColor(cfg.iconColor || '#2563eb');
        setTbcBannerTitle(cfg.title || 'Events open for pre-registration');
        setTbcBannerJumpLabel(cfg.jumpLabel || 'Jump to pre-registration events');
        setTbcBannerJumpDescription(cfg.jumpDescription || 'Some events are open for pre-registration while their dates are confirmed.');
      } catch (e) {
        console.error('Failed to parse TBC events banner config:', e);
      }
    }
  }, [settings, loadingSettings, settingsLoadFailed, settingsFetchedAfterMount, fetchingSettings]);

  const syncEventsMutation = useMutation({
    mutationFn: () => base44.functions.invoke('syncBackstageEvents', {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['events'] });
      toast.success('Events synced successfully');
    },
    onError: (error) => {
      toast.error('Failed to sync events: ' + error.message);
    }
  });

  const handleSaveSettings = async (event) => {
    const keys = event.currentTarget.dataset.saveKeys?.split(' ')
      || EVENT_SETTINGS_SAVE_KEYS[event.currentTarget.dataset.testid];
    const collector = createSettingsCollector(settings);
    // Keep the existing serialization and validation contracts, without doing
    // network I/O until the intended section has been selected below.
    const base44 = { entities: { SystemSettings: collector } };
    if (!settingsReady || fetchingSettings || loadingSettings || settingsLoadFailed) {
      toast.error(
          !settingsReady || fetchingSettings || loadingSettings
          ? 'Please wait for settings to finish loading before saving.'
          : 'Settings could not be loaded. Reload the page before saving.'
      );
      return;
    }
    const trimmedPoEmail = (poSubmissionNotificationEmail || '').trim();
    if (keys?.includes('po_submission_notification_email') && trimmedPoEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedPoEmail)) {
      toast.error('Please enter a valid PO submission notification email address (or leave it blank).');
      return;
    }
    if (keys?.includes('tbc_events_banner') && !isValidTbcAnchor(tbcBannerAnchor)) {
      toast.error('Use a section anchor starting with a letter, followed by letters, numbers, hyphens or underscores (up to 80 characters). Do not include #.');
      return;
    }
    setIsSaving(true);
    try {
      const titleSetting = settings.find(s => s.setting_key === 'require_attendee_job_title');
      const titleValue = { setting_value: String(requireJobTitle), description: 'Require each event attendee’s own job title' };
      if (titleSetting) await base44.entities.SystemSettings.update(titleSetting.id, titleValue);
      else await base44.entities.SystemSettings.create({ setting_key: 'require_attendee_job_title', ...titleValue });
      // Save cancellation deadline setting
      const deadlineSetting = settings.find(s => s.setting_key === 'cancellation_deadline_hours');
      
      if (deadlineSetting) {
        await base44.entities.SystemSettings.update(deadlineSetting.id, {
          setting_value: cancellationDeadlineHours.toString(),
          description: 'Number of hours before event start that cancellations are allowed'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'cancellation_deadline_hours',
          setting_value: cancellationDeadlineHours.toString(),
          description: 'Number of hours before event start that cancellations are allowed'
        });
      }
      
      // Save allow ticket transfer setting
      const allowTransferSetting = settings.find(s => s.setting_key === 'allow_ticket_transfer');
      
      if (allowTransferSetting) {
        await base44.entities.SystemSettings.update(allowTransferSetting.id, {
          setting_value: allowTicketTransfer.toString(),
          description: 'Globally enable or disable ticket transfer feature'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'allow_ticket_transfer',
          setting_value: allowTicketTransfer.toString(),
          description: 'Globally enable or disable ticket transfer feature'
        });
      }
      
      // Save allow ticket cancellation setting
      const allowCancellationSetting = settings.find(s => s.setting_key === 'allow_ticket_cancellation');
      
      if (allowCancellationSetting) {
        await base44.entities.SystemSettings.update(allowCancellationSetting.id, {
          setting_value: allowTicketCancellation.toString(),
          description: 'Globally enable or disable ticket cancellation feature'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'allow_ticket_cancellation',
          setting_value: allowTicketCancellation.toString(),
          description: 'Globally enable or disable ticket cancellation feature'
        });
      }

      const allowTransferDevSetting = settings.find(s => s.setting_key === 'allow_ticket_transfer__dev');
      if (allowTransferDevSetting) {
        await base44.entities.SystemSettings.update(allowTransferDevSetting.id, {
          setting_value: allowTicketTransferDev.toString(),
          description: 'Enable or disable ticket transfer on dev domains'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'allow_ticket_transfer__dev',
          setting_value: allowTicketTransferDev.toString(),
          description: 'Enable or disable ticket transfer on dev domains'
        });
      }

      const allowCancellationDevSetting = settings.find(s => s.setting_key === 'allow_ticket_cancellation__dev');
      if (allowCancellationDevSetting) {
        await base44.entities.SystemSettings.update(allowCancellationDevSetting.id, {
          setting_value: allowTicketCancellationDev.toString(),
          description: 'Enable or disable ticket cancellation on dev domains'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'allow_ticket_cancellation__dev',
          setting_value: allowTicketCancellationDev.toString(),
          description: 'Enable or disable ticket cancellation on dev domains'
        });
      }
      
      // Save Xero invoice setting
      const xeroSetting = settings.find(s => s.setting_key === 'xero_invoice_enabled');
      
      if (xeroSetting) {
        await base44.entities.SystemSettings.update(xeroSetting.id, {
          setting_value: xeroInvoiceEnabled.toString(),
          description: 'Enable or disable Xero invoice generation for program ticket purchases'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'xero_invoice_enabled',
          setting_value: xeroInvoiceEnabled.toString(),
          description: 'Enable or disable Xero invoice generation for program ticket purchases'
        });
      }
      
      // Save Xero sales account code
      const xeroAccountSetting = settings.find(s => s.setting_key === 'xero_sales_account_code');
      
      if (xeroAccountSetting) {
        await base44.entities.SystemSettings.update(xeroAccountSetting.id, {
          setting_value: xeroSalesAccountCode,
          description: 'Default Xero account code for event invoices'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'xero_sales_account_code',
          setting_value: xeroSalesAccountCode,
          description: 'Default Xero account code for event invoices'
        });
      }
      
      // Save Xero invoice status (DRAFT or AUTHORISED)
      const xeroStatusSetting = settings.find(s => s.setting_key === 'xero_invoice_status');
      
      if (xeroStatusSetting) {
        await base44.entities.SystemSettings.update(xeroStatusSetting.id, {
          setting_value: xeroInvoiceStatus,
          description: 'Default Xero invoice status - DRAFT or AUTHORISED (Live)'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'xero_invoice_status',
          setting_value: xeroInvoiceStatus,
          description: 'Default Xero invoice status - DRAFT or AUTHORISED (Live)'
        });
      }
      
      // Save Xero Stripe bank account code
      const xeroStripeBankSetting = settings.find(s => s.setting_key === 'xero_stripe_bank_account_code');
      
      if (xeroStripeBankSetting) {
        await base44.entities.SystemSettings.update(xeroStripeBankSetting.id, {
          setting_value: xeroStripeBankAccountCode,
          description: 'Xero bank account code for Stripe payments'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'xero_stripe_bank_account_code',
          setting_value: xeroStripeBankAccountCode,
          description: 'Xero bank account code for Stripe payments'
        });
      }

      // Save PO submission notification email
      const poNotifSetting = settings.find(s => s.setting_key === 'po_submission_notification_email');
      if (poNotifSetting) {
        await base44.entities.SystemSettings.update(poNotifSetting.id, {
          setting_value: trimmedPoEmail,
          description: 'Recipient address for purchase order submission notifications'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'po_submission_notification_email',
          setting_value: trimmedPoEmail,
          description: 'Recipient address for purchase order submission notifications'
        });
      }
      
      // Save summary max length setting
      const summaryLengthSetting = settings.find(s => s.setting_key === 'event_summary_max_length');
      
      if (summaryLengthSetting) {
        await base44.entities.SystemSettings.update(summaryLengthSetting.id, {
          setting_value: summaryMaxLength.toString(),
          description: 'Maximum character length for event summaries'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_summary_max_length',
          setting_value: summaryMaxLength.toString(),
          description: 'Maximum character length for event summaries'
        });
      }
      
      // Save show event seats setting
      const showSeatsSetting = settings.find(s => s.setting_key === 'show_event_seats');
      
      if (showSeatsSetting) {
        await base44.entities.SystemSettings.update(showSeatsSetting.id, {
          setting_value: showEventSeats.toString(),
          description: 'Show available seats on event cards and details pages'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'show_event_seats',
          setting_value: showEventSeats.toString(),
          description: 'Show available seats on event cards and details pages'
        });
      }
      
      // Save seat availability labels (blank = fall back to default wording)
      const seatLabelEntries = [
        ['seat_label_unlimited', seatLabelUnlimited, 'Label shown when an event has unlimited capacity (blank = "Open Registration")'],
        ['seat_label_available', seatLabelAvailable, 'Label shown when seats remain; use {count} for the number (blank = "{count} seats available")'],
        ['seat_label_sold_out', seatLabelSoldOut, 'Label shown when an event is sold out (blank = "Sold out")'],
      ];
      for (const [key, value, description] of seatLabelEntries) {
        const existing = settings.find(s => s.setting_key === key);
        const trimmed = (value || '').trim();
        if (existing) {
          await base44.entities.SystemSettings.update(existing.id, { setting_value: trimmed, description });
        } else if (trimmed) {
          await base44.entities.SystemSettings.create({ setting_key: key, setting_value: trimmed, description });
        }
      }

      // Save description preview lines setting
      const descPreviewLinesSetting = settings.find(s => s.setting_key === 'event_description_preview_lines');
      
      if (descPreviewLinesSetting) {
        await base44.entities.SystemSettings.update(descPreviewLinesSetting.id, {
          setting_value: descriptionPreviewLines.toString(),
          description: 'Number of lines to show in event description preview before Show More'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_description_preview_lines',
          setting_value: descriptionPreviewLines.toString(),
          description: 'Number of lines to show in event description preview before Show More'
        });
      }
      
      // Save event card title clamp setting
      const titleClampSetting = settings.find(s => s.setting_key === 'event_card_title_clamp');
      
      if (titleClampSetting) {
        await base44.entities.SystemSettings.update(titleClampSetting.id, {
          setting_value: eventCardTitleClamp.toString(),
          description: 'Enable line clamping on event card titles'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_card_title_clamp',
          setting_value: eventCardTitleClamp.toString(),
          description: 'Enable line clamping on event card titles'
        });
      }
      
      // Save show event card prices setting
      const showPricesSetting = settings.find(s => s.setting_key === 'show_event_card_prices');
      
      if (showPricesSetting) {
        await base44.entities.SystemSettings.update(showPricesSetting.id, {
          setting_value: showEventCardPrices.toString(),
          description: 'Show ticket prices on event cards'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'show_event_card_prices',
          setting_value: showEventCardPrices.toString(),
          description: 'Show ticket prices on event cards'
        });
      }
      
      // Save sponsor card placement setting
      const sponsorsPlacementSetting = settings.find(s => s.setting_key === 'event_sponsors_placement');
      
      if (sponsorsPlacementSetting) {
        await base44.entities.SystemSettings.update(sponsorsPlacementSetting.id, {
          setting_value: sponsorsPlacement,
          description: 'Where the sponsors card appears on event detail pages'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_sponsors_placement',
          setting_value: sponsorsPlacement,
          description: 'Where the sponsors card appears on event detail pages'
        });
      }
      
      // Save default VAT rate setting
      const defaultVatSetting = settings.find(s => s.setting_key === 'event_default_vat_rate');
      const vatRateValue = defaultVatRate ? JSON.stringify(defaultVatRate) : '';
      
      if (defaultVatSetting) {
        await base44.entities.SystemSettings.update(defaultVatSetting.id, {
          setting_value: vatRateValue,
          description: 'Default VAT rate for new event ticket classes'
        });
      } else if (vatRateValue) {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_default_vat_rate',
          setting_value: vatRateValue,
          description: 'Default VAT rate for new event ticket classes'
        });
      }
      
      // Save time format setting (12 or 24 hour)
      const timeFormatSetting = settings.find(s => s.setting_key === 'event_time_format_24h');
      
      if (timeFormatSetting) {
        await base44.entities.SystemSettings.update(timeFormatSetting.id, {
          setting_value: use24HourFormat.toString(),
          description: 'Use 24-hour time format for event times'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_time_format_24h',
          setting_value: use24HourFormat.toString(),
          description: 'Use 24-hour time format for event times'
        });
      }
      
      // Save event donation enabled setting
      const displayTimezonesSetting = settings.find(s => s.setting_key === EVENT_DISPLAY_TIMEZONES_KEY);
      const displayTimezonesData = {
        setting_value: JSON.stringify(parseEventDisplayTimezones(eventDisplayTimezones)),
        description: 'Ordered timezones and optional labels for displaying event times',
      };
      if (displayTimezonesSetting) {
        await base44.entities.SystemSettings.update(displayTimezonesSetting.id, displayTimezonesData);
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: EVENT_DISPLAY_TIMEZONES_KEY,
          ...displayTimezonesData,
        });
      }

      const donationSetting = settings.find(s => s.setting_key === 'event_donation_enabled');
      
      if (donationSetting) {
        await base44.entities.SystemSettings.update(donationSetting.id, {
          setting_value: donationEnabled.toString(),
          description: 'Enable donation option during event registration checkout'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_donation_enabled',
          setting_value: donationEnabled.toString(),
          description: 'Enable donation option during event registration checkout'
        });
      }
      
      const transferRoleSetting = settings.find(s => s.setting_key === 'transfer_restrict_by_role');
      
      if (transferRoleSetting) {
        await base44.entities.SystemSettings.update(transferRoleSetting.id, {
          setting_value: transferRestrictByRole.toString(),
          description: 'Restrict ticket transfers to members with the same role within the organisation'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'transfer_restrict_by_role',
          setting_value: transferRestrictByRole.toString(),
          description: 'Restrict ticket transfers to members with the same role within the organisation'
        });
      }

      // Save require internal reference setting
      const requireInternalRefSetting = settings.find(s => s.setting_key === 'require_internal_reference');
      if (requireInternalRefSetting) {
        await base44.entities.SystemSettings.update(requireInternalRefSetting.id, {
          setting_value: requireInternalReference.toString(),
          description: 'Require an internal reference when creating or editing events'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'require_internal_reference',
          setting_value: requireInternalReference.toString(),
          description: 'Require an internal reference when creating or editing events'
        });
      }

      // Save voucher expiry vs event date setting
      const voucherExpirySetting = settings.find(s => s.setting_key === 'allow_voucher_use_after_expiry');
      if (voucherExpirySetting) {
        await base44.entities.SystemSettings.update(voucherExpirySetting.id, {
          setting_value: allowVoucherAfterExpiry.toString(),
          description: 'Allow training vouchers to be used for events that take place after the voucher expiry date'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'allow_voucher_use_after_expiry',
          setting_value: allowVoucherAfterExpiry.toString(),
          description: 'Allow training vouchers to be used for events that take place after the voucher expiry date'
        });
      }

      const allowVoucherPaymentSetting = settings.find(s => s.setting_key === 'event_allow_voucher_payment');
      if (allowVoucherPaymentSetting) {
        await base44.entities.SystemSettings.update(allowVoucherPaymentSetting.id, {
          setting_value: allowVoucherPayment.toString(),
          description: 'Allow vouchers as a payment method for event bookings'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_allow_voucher_payment',
          setting_value: allowVoucherPayment.toString(),
          description: 'Allow vouchers as a payment method for event bookings'
        });
      }

      const allowTrainingFundPaymentSetting = settings.find(s => s.setting_key === 'event_allow_training_fund_payment');
      if (allowTrainingFundPaymentSetting) {
        await base44.entities.SystemSettings.update(allowTrainingFundPaymentSetting.id, {
          setting_value: allowTrainingFundPayment.toString(),
          description: 'Allow training funds as a payment method for event bookings'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_allow_training_fund_payment',
          setting_value: allowTrainingFundPayment.toString(),
          description: 'Allow training funds as a payment method for event bookings'
        });
      }

      // Save collect dietary & accessibility needs setting
      const collectAttendeeOptionsSetting = settings.find(s => s.setting_key === 'collect_attendee_options');
      if (collectAttendeeOptionsSetting) {
        await base44.entities.SystemSettings.update(collectAttendeeOptionsSetting.id, {
          setting_value: collectAttendeeOptions.toString(),
          description: 'Collect dietary, allergy and accessibility needs from attendees at booking'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'collect_attendee_options',
          setting_value: collectAttendeeOptions.toString(),
          description: 'Collect dietary, allergy and accessibility needs from attendees at booking'
        });
      }

      const featuredHeaderColors = {
        headerTextColor: featuredHeaderTextColor,
        headerIconColor: featuredHeaderIconColor,
      };
      const featuredBgValue = featuredBgMode === 'gradient'
        ? JSON.stringify({ mode: 'gradient', from: featuredBgFrom, to: featuredBgTo, ...featuredHeaderColors })
        : JSON.stringify({ mode: 'solid', color: featuredBgColor, ...featuredHeaderColors });
    const featuredBgSetting = settings.find(s => s.setting_key === 'featured_events_background');

      if (featuredBgSetting) {
        await base44.entities.SystemSettings.update(featuredBgSetting.id, {
          setting_value: featuredBgValue,
          description: 'Background style for the Featured Events card on event listings'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'featured_events_background',
          setting_value: featuredBgValue,
          description: 'Background style for the Featured Events card on event listings'
        });
      }

      // Save TBC events banner config
      const tbcBannerCommon = {
        sectionAnchor: normalizeTbcAnchor(tbcBannerAnchor),
        enabled: tbcBannerEnabled,
        textColor: tbcBannerTextColor,
        iconColor: tbcBannerIconColor,
        title: (tbcBannerTitle || '').trim() || 'Events open for pre-registration',
        jumpLabel: (tbcBannerJumpLabel || '').trim() || 'Jump to pre-registration events',
        jumpDescription: (tbcBannerJumpDescription || '').trim() || 'Some events are open for pre-registration while their dates are confirmed.',
      };
      const tbcBannerValue = tbcBannerMode === 'gradient'
        ? JSON.stringify({ mode: 'gradient', from: tbcBannerFrom, to: tbcBannerTo, ...tbcBannerCommon })
        : JSON.stringify({ mode: 'solid', color: tbcBannerColor, ...tbcBannerCommon });
      const tbcBannerSetting = settings.find(s => s.setting_key === 'tbc_events_banner');

      if (tbcBannerSetting) {
        await base44.entities.SystemSettings.update(tbcBannerSetting.id, {
          setting_value: tbcBannerValue,
          description: 'Banner shown above "To be confirmed" (pre-registration) events on event listings'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'tbc_events_banner',
          setting_value: tbcBannerValue,
          description: 'Banner shown above "To be confirmed" (pre-registration) events on event listings'
        });
      }
      
      await saveCollectedSettings(collector.entries, keys, settingsWriter);
      queryClient.invalidateQueries({ queryKey: ['system-settings'] });
      queryClient.invalidateQueries({ queryKey: ['public-system-settings'] });
      queryClient.invalidateQueries({ queryKey: ['/api/public/system-settings'] });
      queryClient.invalidateQueries({ queryKey: ['event-display-settings'] });
      toast.success('Settings saved successfully');
    } catch (error) {
      toast.error('Could not save all selected settings. Your draft is retained for retry: ' + error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSyncEvents = async () => {
    try { await syncEventsMutation.mutateAsync(); }
    catch { /* The mutation's onError supplies the failure feedback. */ }
  };

  // Event Types handlers
  const handleAddEventType = () => {
    const trimmedType = newEventType.trim();
    if (!trimmedType) {
      toast.error('Please enter an event type');
      return;
    }
    if (eventTypes.some(t => t.name === trimmedType)) {
      toast.error('This event type already exists');
      return;
    }
    setEventTypes([...eventTypes, {
      name: trimmedType,
      bgColor: newEventTypeBgColor,
      textColor: newEventTypeTextColor
    }]);
    setNewEventType("");
    setNewEventTypeBgColor("#dcfce7");
    setNewEventTypeTextColor("#15803d");
  };

  const handleRemoveEventType = (index) => {
    const updated = eventTypes.filter((_, i) => i !== index);
    setEventTypes(updated);
  };

  const handleStartEditEventType = (index) => {
    const eventType = eventTypes[index];
    setEditingEventTypeIndex(index);
    setEditingEventTypeValue(eventType.name);
    setEditingEventTypeBgColor(eventType.bgColor || '#dcfce7');
    setEditingEventTypeTextColor(eventType.textColor || '#15803d');
  };

  const handleSaveEditEventType = () => {
    const trimmedValue = editingEventTypeValue.trim();
    if (!trimmedValue) {
      toast.error('Event type cannot be empty');
      return;
    }
    if (eventTypes.some((t, i) => i !== editingEventTypeIndex && t.name === trimmedValue)) {
      toast.error('This event type already exists');
      return;
    }
    const updated = [...eventTypes];
    updated[editingEventTypeIndex] = {
      name: trimmedValue,
      bgColor: editingEventTypeBgColor,
      textColor: editingEventTypeTextColor
    };
    setEventTypes(updated);
    setEditingEventTypeIndex(null);
    setEditingEventTypeValue("");
    setEditingEventTypeBgColor("");
    setEditingEventTypeTextColor("");
  };

  const handleCancelEditEventType = () => {
    setEditingEventTypeIndex(null);
    setEditingEventTypeValue("");
    setEditingEventTypeBgColor("");
    setEditingEventTypeTextColor("");
  };

  const handleUpdateEventTypeColor = (index, colorType, value) => {
    const updated = [...eventTypes];
    updated[index] = { ...updated[index], [colorType]: value };
    setEventTypes(updated);
  };

  const handleSaveEventTypes = async () => {
    setSavingEventTypes(true);
    try {
      const eventTypesSetting = settings.find(s => s.setting_key === 'event_types');
      const value = JSON.stringify(eventTypes);
      
      if (eventTypesSetting) {
        await base44.entities.SystemSettings.update(eventTypesSetting.id, {
          setting_value: value
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_types',
          setting_value: value
        });
      }
      
      queryClient.invalidateQueries({ queryKey: ['system-settings'] });
      toast.success('Event types saved successfully');
    } catch (error) {
      console.error('Failed to save event types:', error);
      toast.error('Failed to save event types: ' + (error.message || 'Unknown error'));
    } finally {
      setSavingEventTypes(false);
    }
  };

  const handleAddInternalEventType = () => {
    const value = newInternalEventType.trim();
    if (!value) return toast.error('Please enter an internal event type');
    if (internalEventTypes.some((item) => item.toLowerCase() === value.toLowerCase())) {
      return toast.error('This internal event type already exists');
    }
    setInternalEventTypes([...internalEventTypes, value]);
    setNewInternalEventType("");
  };

  const handleSaveInternalEventTypeEdit = () => {
    const value = editingInternalEventTypeValue.trim();
    if (!value) return toast.error('Internal event type cannot be empty');
    if (internalEventTypes.some((item, index) =>
      index !== editingInternalEventTypeIndex && item.toLowerCase() === value.toLowerCase()
    )) return toast.error('This internal event type already exists');
    const next = [...internalEventTypes];
    next[editingInternalEventTypeIndex] = value;
    setInternalEventTypes(next);
    setEditingInternalEventTypeIndex(null);
    setEditingInternalEventTypeValue("");
  };

  const handleSaveInternalEventTypes = async () => {
    setSavingInternalEventTypes(true);
    try {
      const existing = settings.find(s => s.setting_key === INTERNAL_EVENT_TYPES_SETTING_KEY);
      const payload = {
        setting_value: JSON.stringify(internalEventTypes),
        description: 'Private tenant-managed classifications for events'
      };
      if (existing) await base44.entities.SystemSettings.update(existing.id, payload);
      else await base44.entities.SystemSettings.create({ setting_key: INTERNAL_EVENT_TYPES_SETTING_KEY, ...payload });
      queryClient.invalidateQueries({ queryKey: ['system-settings'] });
      queryClient.invalidateQueries({ queryKey: ['/api/entities/SystemSettings'] });
      toast.success('Internal event types saved successfully');
    } catch (error) {
      toast.error('Failed to save internal event types: ' + (error.message || 'Unknown error'));
    } finally {
      setSavingInternalEventTypes(false);
    }
  };

  // Cost Types handlers (Event Budget)
  const handleAddCostType = () => {
    const trimmed = newCostType.trim();
    if (!trimmed) {
      toast.error('Please enter a cost type');
      return;
    }
    if (costTypes.some(t => t.toLowerCase() === trimmed.toLowerCase())) {
      toast.error('This cost type already exists');
      return;
    }
    setCostTypes([...costTypes, trimmed]);
    setNewCostType("");
  };

  const handleRemoveCostType = (index) => {
    setCostTypes(costTypes.filter((_, i) => i !== index));
  };

  const handleStartEditCostType = (index) => {
    setEditingCostTypeIndex(index);
    setEditingCostTypeValue(costTypes[index]);
  };

  const handleSaveEditCostType = () => {
    const trimmed = editingCostTypeValue.trim();
    if (!trimmed) {
      toast.error('Cost type cannot be empty');
      return;
    }
    if (costTypes.some((t, i) => i !== editingCostTypeIndex && t.toLowerCase() === trimmed.toLowerCase())) {
      toast.error('This cost type already exists');
      return;
    }
    const updated = [...costTypes];
    updated[editingCostTypeIndex] = trimmed;
    setCostTypes(updated);
    setEditingCostTypeIndex(null);
    setEditingCostTypeValue("");
  };

  const handleSaveCostTypes = async () => {
    setSavingCostTypes(true);
    try {
      const existing = settings.find(s => s.setting_key === 'event_cost_types');
      const value = JSON.stringify(costTypes);
      if (existing) {
        await base44.entities.SystemSettings.update(existing.id, { setting_value: value });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_cost_types',
          setting_value: value,
          description: 'Cost types available for event budget cost line items'
        });
      }
      queryClient.invalidateQueries({ queryKey: ['system-settings'] });
      queryClient.invalidateQueries({ queryKey: ['event-cost-types-setting'] });
      toast.success('Cost types saved successfully');
    } catch (error) {
      console.error('Failed to save cost types:', error);
      toast.error('Failed to save cost types: ' + (error.message || 'Unknown error'));
    } finally {
      setSavingCostTypes(false);
    }
  };

  // Agenda Item Types handlers (Task #3419)
  const handleAddAgendaItemType = () => {
    const trimmed = newAgendaItemType.trim();
    if (!trimmed) {
      toast.error('Please enter an agenda item type');
      return;
    }
    if (agendaItemTypes.some(t => t.name.toLowerCase() === trimmed.toLowerCase())) {
      toast.error('This agenda item type already exists');
      return;
    }
    // New types default to a behaviour inferred from the name (Task #3561);
    // the admin can change it with the selector before saving.
    setAgendaItemTypes([...agendaItemTypes, { name: trimmed, includeInClashChecks: true, behaviour: inferAgendaTypeBehaviour(trimmed) }]);
    setNewAgendaItemType("");
  };

  const handleRemoveAgendaItemType = (index) => {
    setAgendaItemTypes(agendaItemTypes.filter((_, i) => i !== index));
  };

  const handleStartEditAgendaType = (index) => {
    setEditingAgendaTypeIndex(index);
    setEditingAgendaTypeValue(agendaItemTypes[index].name);
  };

  const handleSaveEditAgendaType = () => {
    const trimmed = editingAgendaTypeValue.trim();
    if (!trimmed) {
      toast.error('Agenda item type cannot be empty');
      return;
    }
    if (agendaItemTypes.some((t, i) => i !== editingAgendaTypeIndex && t.name.toLowerCase() === trimmed.toLowerCase())) {
      toast.error('This agenda item type already exists');
      return;
    }
    const updated = [...agendaItemTypes];
    updated[editingAgendaTypeIndex] = { ...updated[editingAgendaTypeIndex], name: trimmed };
    setAgendaItemTypes(updated);
    setEditingAgendaTypeIndex(null);
    setEditingAgendaTypeValue("");
  };

  const handleToggleAgendaTypeClash = (index, checked) => {
    const updated = [...agendaItemTypes];
    updated[index] = { ...updated[index], includeInClashChecks: checked === true };
    setAgendaItemTypes(updated);
  };

  // Behaviour selector (Task #3561): which conditional field the training
  // agenda editor shows for lines of this type.
  const handleSetAgendaTypeBehaviour = (index, behaviour) => {
    const updated = [...agendaItemTypes];
    updated[index] = { ...updated[index], behaviour };
    setAgendaItemTypes(updated);
  };

  // Set (or clear, with null) a type's Lucide icon; shown on event-card mini
  // agenda lines. Persisted by the same Save Agenda Item Types flow.
  const handleSetAgendaTypeIcon = (index, iconName) => {
    const updated = [...agendaItemTypes];
    updated[index] = { ...updated[index], icon: iconName || null };
    setAgendaItemTypes(updated);
  };

  const handleSaveAgendaItemTypes = async () => {
    if (agendaItemTypes.length === 0) {
      toast.error('Please keep at least one agenda item type');
      return;
    }
    setSavingAgendaItemTypes(true);
    try {
      const existing = settings.find(s => s.setting_key === AGENDA_ITEM_TYPES_SETTING_KEY);
      const value = JSON.stringify(agendaItemTypes);
      if (existing) {
        await base44.entities.SystemSettings.update(existing.id, { setting_value: value });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: AGENDA_ITEM_TYPES_SETTING_KEY,
          setting_value: value
        });
      }
      queryClient.invalidateQueries({ queryKey: ['system-settings'] });
      queryClient.invalidateQueries({ queryKey: ['public-agenda-item-types-setting'] });
      toast.success('Agenda item types saved successfully');
    } catch (error) {
      console.error('Failed to save agenda item types:', error);
      toast.error('Failed to save agenda item types: ' + (error.message || 'Unknown error'));
    } finally {
      setSavingAgendaItemTypes(false);
    }
  };

  // CTA Button configuration handler
  const handleSaveCtaConfig = async () => {
    setSavingCtaConfig(true);
    try {
      const ctaConfig = { style: ctaButtonStyle, label: ctaButtonLabel };
      const ctaButtonSetting = settings.find(s => s.setting_key === 'event_cta_button');
      const value = JSON.stringify(ctaConfig);
      
      if (ctaButtonSetting) {
        await base44.entities.SystemSettings.update(ctaButtonSetting.id, {
          setting_value: value
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_cta_button',
          setting_value: value
        });
      }
      
      queryClient.invalidateQueries({ queryKey: ['system-settings'] });
      toast.success('CTA button configuration saved successfully');
    } catch (error) {
      console.error('Failed to save CTA button config:', error);
      toast.error('Failed to save CTA button config: ' + (error.message || 'Unknown error'));
    } finally {
      setSavingCtaConfig(false);
    }
  };

  // Booking terms and conditions handler
  const handleSaveBookingTerms = async () => {
    setSavingBookingTerms(true);
    try {
      const bookingTermsSetting = settings.find(s => s.setting_key === 'event_booking_terms');
      
      if (bookingTermsSetting) {
        await base44.entities.SystemSettings.update(bookingTermsSetting.id, {
          setting_value: bookingTerms,
          description: 'Terms and conditions displayed during event booking'
        });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'event_booking_terms',
          setting_value: bookingTerms,
          description: 'Terms and conditions displayed during event booking'
        });
      }
      
      queryClient.invalidateQueries({ queryKey: ['system-settings'] });
      toast.success('Booking terms and conditions saved successfully');
    } catch (error) {
      console.error('Failed to save booking terms:', error);
      toast.error('Failed to save booking terms: ' + (error.message || 'Unknown error'));
    } finally {
      setSavingBookingTerms(false);
    }
  };

  const handleSaveCodeOfConduct = async () => {
    if (!settingsReady || fetchingSettings || settingsLoadFailed) {
      toast.error('Please wait for settings to finish loading before saving.');
      return;
    }
    if (codeOfConduct.required && !hasCodeOfConductContent(codeOfConduct.content)) {
      toast.error('Enter Code of Conduct content before requiring acceptance.');
      return;
    }
    setSavingCodeOfConduct(true);
    try {
      await settingsWriter.create({
        setting_key: EVENT_CODE_OF_CONDUCT_KEY,
        setting_value: JSON.stringify(codeOfConduct),
        description: 'Workspace-wide event Code of Conduct and booking acceptance requirement',
      });
      queryClient.invalidateQueries({ queryKey: ['/api/public/system-settings'] });
      toast.success('Code of Conduct saved successfully');
    } catch (error) {
      toast.error('Failed to save Code of Conduct: ' + error.message);
    } finally {
      setSavingCodeOfConduct(false);
    }
  };

  const handleEditImage = (event) => {
    setEditingEventImage(event);
    setSelectedImage(null);
    setImagePreview(null);
    setEditingEventDescription(event.description || "");
    setEditingEventPublicUrl(event.backstage_public_url || ""); // Initialize public URL
  };

  const handleImageSelect = (e) => {
    const file = e.target.files[0];
    if (file) {
      setSelectedImage(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setImagePreview(reader.result);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleImageUpload = async () => {
    if (!editingEventImage) return;
    
    // Check if there are any changes to save
    const hasImageChange = selectedImage !== null;
    const hasDescriptionChange = editingEventDescription !== (editingEventImage.description || "");
    const hasUrlChange = editingEventPublicUrl !== (editingEventImage.backstage_public_url || ""); // Check for URL change
    
    if (!hasImageChange && !hasDescriptionChange && !hasUrlChange) { // Update condition
      toast.error('No changes to save');
      return;
    }
    
    setUploadingImage(true);
    try {
      // Get user email from session storage
      const storedMember = localStorage.getItem('agcas_member');
      const memberInfo = storedMember ? JSON.parse(storedMember) : null;
      
      if (!memberInfo || !memberInfo.email) {
        throw new Error('User session not found. Please log in again.');
      }
      
      // Prepare payload
      const payload = {
        eventId: editingEventImage.id,
        userEmail: memberInfo.email,
        description: editingEventDescription,
        backstagePublicUrl: editingEventPublicUrl // Add public URL to payload
      };
      
      // If image is selected, convert to base64 and add to payload
      if (hasImageChange) {
        const reader = new FileReader();
        reader.readAsDataURL(selectedImage);
        
        await new Promise((resolve, reject) => {
          reader.onload = () => {
            payload.imageBase64 = reader.result;
            payload.fileName = selectedImage.name;
            resolve();
          };
          reader.onerror = () => {
            reject(new Error('Failed to read image file'));
          };
        });
      }
      
      // Use the Base44 SDK to invoke the function
      const response = await base44.functions.invoke('updateEventImage', payload);
      
      if (response.data && response.data.success) {
        queryClient.invalidateQueries({ queryKey: ['events'] });
        toast.success('Event updated successfully');
        setEditingEventImage(null);
        setSelectedImage(null);
        setImagePreview(null);
        setEditingEventDescription("");
        setEditingEventPublicUrl(""); // Reset public URL
      } else {
        throw new Error(response.data ? response.data.error : 'Failed to update event');
      }
      
    } catch (error) {
      console.error('Event update error:', error);
      toast.error('Failed to update event: ' + error.message);
    } finally {
      setUploadingImage(false);
    }
  };

  // Program editing handlers
  const handleEditProgram = (program) => {
    setEditingProgram(program);
    setSelectedProgramImage(null);
    setProgramImagePreview(null);
    setEditingProgramDescription(program.description || "");
    
    // Determine offer type based on existing data
    let offerType = program.offer_type || "none";
    if (!program.offer_type) {
      // Backward compatibility: infer from existing fields
      if (program.bogo_buy_quantity !== null && program.bogo_get_free_quantity !== null) {
        offerType = "bogo";
      } else if (program.bulk_discount_threshold !== null && program.bulk_discount_percentage !== null) {
        offerType = "bulk_discount";
      }
    }
    setEditingOfferType(offerType);
    
    // BOGO fields
    setEditingBogoLogicType(program.bogo_logic_type || "buy_x_get_y_free");
    setEditingBogoBuyQty(program.bogo_buy_quantity === null || program.bogo_buy_quantity === undefined ? "" : program.bogo_buy_quantity.toString());
    setEditingBogoGetFreeQty(program.bogo_get_free_quantity === null || program.bogo_get_free_quantity === undefined ? "" : program.bogo_get_free_quantity.toString());
    
    // Bulk discount fields
    setEditingBulkThreshold(program.bulk_discount_threshold === null || program.bulk_discount_threshold === undefined ? "" : program.bulk_discount_threshold.toString());
    setEditingBulkPercentage(program.bulk_discount_percentage === null || program.bulk_discount_percentage === undefined ? "" : program.bulk_discount_percentage.toString());
  };

  const handleProgramImageSelect = (e) => {
    const file = e.target.files[0];
    if (file) {
      setSelectedProgramImage(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setProgramImagePreview(reader.result);
      };
      reader.readAsDataURL(file);
    }
  };

  // Helper to build a comparable offer state object
  // `offerType` here is expected to be already correctly determined ("none", "bogo", "bulk_discount")
  const buildComparableOfferState = (
    offerType,
    bogoBuyQty,
    bogoGetFreeQty,
    bogoLogicType,
    bulkThreshold,
    bulkPercentage
  ) => {
    const state = {
      offerType: offerType,
      bogoBuyQuantity: null,
      bogoGetFreeQuantity: null,
      bogoLogicType: null,
      bulkDiscountThreshold: null,
      bulkDiscountPercentage: null,
    };

    if (offerType === "bogo") {
      state.bogoBuyQuantity = bogoBuyQty === "" || bogoBuyQty === null ? null : parseInt(bogoBuyQty);
      state.bogoGetFreeQuantity = bogoGetFreeQty === "" || bogoGetFreeQty === null ? null : parseInt(bogoGetFreeQty);
      state.bogoLogicType = bogoLogicType;
    } else if (offerType === "bulk_discount") {
      state.bulkDiscountThreshold = bulkThreshold === "" || bulkThreshold === null ? null : parseInt(bulkThreshold);
      state.bulkDiscountPercentage = bulkPercentage === "" || bulkPercentage === null ? null : parseFloat(bulkPercentage);
    }
    return state;
  };

  const handleProgramUpdate = async () => {
    if (!editingProgram) return;
    
    const hasImageChange = selectedProgramImage !== null;
    const hasDescriptionChange = editingProgramDescription !== (editingProgram.description || "");

    // Determine the 'current' effective offer type from the program data (with backward compatibility)
    let currentEffectiveOfferType = editingProgram.offer_type || "none";
    if (!editingProgram.offer_type) {
      if (editingProgram.bogo_buy_quantity !== null && editingProgram.bogo_get_free_quantity !== null) {
        currentEffectiveOfferType = "bogo";
      } else if (editingProgram.bulk_discount_threshold !== null && editingProgram.bulk_discount_percentage !== null) {
        currentEffectiveOfferType = "bulk_discount";
      }
    }

    // Build original state from `editingProgram` using actual stored values
    const originalOfferState = buildComparableOfferState(
      currentEffectiveOfferType,
      editingProgram.bogo_buy_quantity,
      editingProgram.bogo_get_free_quantity,
      editingProgram.bogo_logic_type,
      editingProgram.bulk_discount_threshold,
      editingProgram.bulk_discount_percentage
    );

    // Build proposed state from current dialog states (convert inputs to numbers/null for comparison)
    const proposedOfferState = buildComparableOfferState(
      editingOfferType,
      editingBogoBuyQty,
      editingBogoGetFreeQty,
      editingBogoLogicType,
      editingBulkThreshold,
      editingBulkPercentage
    );
    
    const hasOfferSettingsChange = JSON.stringify(originalOfferState) !== JSON.stringify(proposedOfferState);
    
    if (!hasImageChange && !hasDescriptionChange && !hasOfferSettingsChange) {
      toast.error('No changes to save');
      return;
    }
    
    // Validate offer-specific fields
    if (editingOfferType === "bogo") {
      if (!editingBogoBuyQty || !editingBogoGetFreeQty) {
        toast.error('Please enter both BOGO buy and free quantities');
        return;
      }
      const buyQty = parseInt(editingBogoBuyQty);
      const freeQty = parseInt(editingBogoGetFreeQty);
      if (isNaN(buyQty) || buyQty < 1 || isNaN(freeQty) || freeQty < 1) {
        toast.error('BOGO quantities must be positive integers');
        return;
      }
    }
    
    if (editingOfferType === "bulk_discount") {
      if (!editingBulkThreshold || !editingBulkPercentage) {
        toast.error('Please enter both bulk discount threshold and percentage');
        return;
      }
      const threshold = parseInt(editingBulkThreshold);
      const percentage = parseFloat(editingBulkPercentage);
      if (isNaN(threshold) || threshold < 2) {
        toast.error('Bulk discount threshold must be an integer of at least 2');
        return;
      }
      if (isNaN(percentage) || percentage < 0 || percentage > 100) {
        toast.error('Bulk discount percentage must be a number between 0 and 100');
        return;
      }
    }
    
    setUploadingProgram(true);
    try {
      // Get user email from session storage
      const storedMember = localStorage.getItem('agcas_member');
      const memberInfo = storedMember ? JSON.parse(storedMember) : null;
      
      if (!memberInfo || !memberInfo.email) {
        throw new Error('User session not found. Please log in again.');
      }
      
      // Prepare payload
      const payload = {
        programId: editingProgram.id,
        userEmail: memberInfo.email,
        description: editingProgramDescription,
        offerType: editingOfferType // Add offer type to payload
      };
      
      // Add offer-specific fields based on type, or clear if not applicable
      if (editingOfferType === "bogo") {
        payload.bogoBuyQuantity = parseInt(editingBogoBuyQty);
        payload.bogoGetFreeQuantity = parseInt(editingBogoGetFreeQty);
        payload.bogoLogicType = editingBogoLogicType;
        // Explicitly clear other offer types
        payload.bulkDiscountThreshold = null;
        payload.bulkDiscountPercentage = null;
      } else if (editingOfferType === "bulk_discount") {
        payload.bulkDiscountThreshold = parseInt(editingBulkThreshold);
        payload.bulkDiscountPercentage = parseFloat(editingBulkPercentage);
        // Explicitly clear other offer types
        payload.bogoBuyQuantity = null;
        payload.bogoGetFreeQuantity = null;
        payload.bogoLogicType = null;
      } else { // editingOfferType === "none"
        payload.bogoBuyQuantity = null;
        payload.bogoGetFreeQuantity = null;
        payload.bogoLogicType = null;
        payload.bulkDiscountThreshold = null;
        payload.bulkDiscountPercentage = null;
      }
      
      // If image is selected, convert to base64 and add to payload
      if (hasImageChange) {
        const reader = new FileReader();
        reader.readAsDataURL(selectedProgramImage);
        
        await new Promise((resolve, reject) => {
          reader.onload = () => {
            payload.imageBase64 = reader.result;
            payload.fileName = selectedProgramImage.name;
            resolve();
          };
          reader.onerror = () => {
            reject(new Error('Failed to read image file'));
          };
        });
      }
      
      // Use the Base44 SDK to invoke the function
      const response = await base44.functions.invoke('updateProgramDetails', payload);
      
      if (response.data && response.data.success) {
        queryClient.invalidateQueries({ queryKey: ['programs'] });
        toast.success('Program updated successfully');
        setEditingProgram(null);
        setSelectedProgramImage(null);
        setProgramImagePreview(null);
        setEditingProgramDescription("");
        setEditingOfferType("none"); // Reset all new states
        setEditingBogoLogicType("buy_x_get_y_free");
        setEditingBogoBuyQty("");
        setEditingBogoGetFreeQty("");
        setEditingBulkThreshold("");
        setEditingBulkPercentage("");
      } else {
        throw new Error(response.data ? response.data.error : 'Failed to update program');
      }
      
    } catch (error) {
      console.error('Program update error:', error);
      toast.error('Failed to update program: ' + error.message);
    } finally {
      setUploadingProgram(false);
    }
  };

  const handleNewProgramImageSelect = (e) => {
    const file = e.target.files[0];
    if (file) {
      setNewProgramImage(file);
      const reader = new FileReader();
      reader.onload = (e) => {
        setNewProgramImagePreview(e.target.result);
      };
      reader.readAsDataURL(file);
    }
  };

  const resetCreateProgramForm = () => {
    setCreatingProgram(false);
    setNewProgramName("");
    setNewProgramTag("");
    setNewProgramPrice("");
    setNewProgramDescription("");
    setNewProgramImage(null);
    setNewProgramImagePreview(null);
    setNewOfferType("none");
    setNewBogoLogicType("buy_x_get_y_free");
    setNewBogoBuyQty("");
    setNewBogoGetFreeQty("");
    setNewBulkThreshold("");
    setNewBulkPercentage("");
  };

  const handleCreateProgram = async () => {
    if (!newProgramName.trim()) {
      toast.error('Program name is required');
      return;
    }
    if (!newProgramTag.trim()) {
      toast.error('Program tag is required');
      return;
    }
    if (!newProgramPrice || parseFloat(newProgramPrice) < 0) {
      toast.error('Please enter a valid ticket price');
      return;
    }

    if (newOfferType === "bogo") {
      const buyQty = parseInt(newBogoBuyQty);
      const freeQty = parseInt(newBogoGetFreeQty);
      if (isNaN(buyQty) || buyQty < 1) {
        toast.error('BOGO buy quantity must be at least 1');
        return;
      }
      if (isNaN(freeQty) || freeQty < 1) {
        toast.error('BOGO free quantity must be at least 1');
        return;
      }
    }

    if (newOfferType === "bulk_discount") {
      const threshold = parseInt(newBulkThreshold);
      const percentage = parseFloat(newBulkPercentage);
      if (isNaN(threshold) || threshold < 2) {
        toast.error('Bulk discount threshold must be at least 2');
        return;
      }
      if (isNaN(percentage) || percentage < 0 || percentage > 100) {
        toast.error('Bulk discount percentage must be between 0 and 100');
        return;
      }
    }

    setSavingNewProgram(true);
    try {
      const programData = {
        name: newProgramName.trim(),
        program_tag: newProgramTag.trim(),
        program_ticket_price: parseFloat(newProgramPrice),
        description: newProgramDescription.trim() || null,
        is_active: true,
        offer_type: newOfferType,
      };

      if (newOfferType === "bogo") {
        programData.bogo_buy_quantity = parseInt(newBogoBuyQty);
        programData.bogo_get_free_quantity = parseInt(newBogoGetFreeQty);
        programData.bogo_logic_type = newBogoLogicType;
      } else if (newOfferType === "bulk_discount") {
        programData.bulk_discount_threshold = parseInt(newBulkThreshold);
        programData.bulk_discount_percentage = parseFloat(newBulkPercentage);
      }

      if (newProgramImage) {
        const reader = new FileReader();
        const imageBase64 = await new Promise((resolve, reject) => {
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(newProgramImage);
        });

        const storedMember = localStorage.getItem('agcas_member');
        const memberInfo = storedMember ? JSON.parse(storedMember) : null;
        
        if (!memberInfo?.email) throw new Error('User session not found. Please log in again.');
        if (memberInfo?.email) {
          const uploadResponse = await base44.functions.invoke('uploadProgramImage', {
            imageBase64,
            fileName: newProgramImage.name,
            userEmail: memberInfo.email,
          });
          
          if (uploadResponse.data?.imageUrl) {
            programData.image_url = uploadResponse.data.imageUrl;
          } else throw new Error(uploadResponse.data?.error || 'Program image upload failed. Your draft has been retained.');
        }
      }

      await base44.entities.Program.create(programData);
      
      queryClient.invalidateQueries({ queryKey: ['programs'] });
      toast.success('Program created successfully');
      resetCreateProgramForm();
    } catch (error) {
      console.error('Create program error:', error);
      toast.error('Failed to create program: ' + error.message);
    } finally {
      setSavingNewProgram(false);
    }
  };

  const isLoading = loadingEvents || loadingSettings || loadingPrograms;

  if (!accessChecked) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <div className="animate-pulse text-slate-600">Loading...</div>
      </div>
    );
  }

  return (
    <EventSettingsSaveBoundary unavailable={!settingsReady || fetchingSettings || settingsLoadFailed}>
    <div className="min-h-screen p-4 md:p-8">
      {settingsLoadFailed && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-4 text-red-800">Settings could not be loaded. Reload the page before editing or saving.</p>}
      {!settingsReady && !settingsLoadFailed && <p role="status" className="mb-4 text-slate-600">Loading settings…</p>}
      {settingsReady && fetchingSettings && <p role="status" className="mb-4 text-slate-600">Refreshing saved settings… Your drafts are retained.</p>}
      <div className="max-w-7xl mx-auto">
        <div className="flex items-center justify-between mb-8 max-lg:flex-wrap max-lg:gap-3">
          <div>
            <h1 className="text-3xl md:text-4xl font-bold text-slate-900 mb-2">
              Event Settings
            </h1>
            <p className="text-slate-600">
              Manage synced events and system configuration
            </p>
          </div>
          <Button 
            onClick={handleSyncEvents} 
            disabled={syncEventsMutation.isPending}
            className="bg-blue-600 hover:bg-blue-700"
          >
            <RefreshCw className={`w-4 h-4 mr-2 ${syncEventsMutation.isPending ? 'animate-spin' : ''}`} />
            Sync Events
          </Button>
        </div>

        {!lacks('event-funnels') && <EventFunnelSettings />}
        {/* Configuration Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Settings className="w-5 h-5 text-warning" />
              <CardTitle>Cancellation Settings</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-4">
              <div className="space-y-1 mb-2">
                <Label>Allow ticket cancellation</Label>
                <p className="text-xs text-slate-500">
                  When enabled, members can submit cancellation requests for their tickets. When disabled, cancellation buttons are hidden.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="flex items-center justify-between p-3 rounded-lg border border-slate-200">
                  <Label htmlFor="allow-cancellation-toggle" className="text-sm">Production</Label>
                  <Switch
                    id="allow-cancellation-toggle"
                    checked={allowTicketCancellation}
                    onCheckedChange={setAllowTicketCancellation}
                    data-testid="switch-allow-ticket-cancellation"
                  />
                </div>
                <div className="flex items-center justify-between p-3 rounded-lg border border-warning/30 bg-warning/50">
                  <Label htmlFor="allow-cancellation-dev-toggle" className="text-sm">Dev</Label>
                  <Switch
                    id="allow-cancellation-dev-toggle"
                    checked={allowTicketCancellationDev}
                    onCheckedChange={setAllowTicketCancellationDev}
                    data-testid="switch-allow-ticket-cancellation-dev"
                  />
                </div>
              </div>

              <div className="space-y-1 mb-2 mt-4">
                <Label>Allow ticket transfer</Label>
                <p className="text-xs text-slate-500">
                  When enabled, members can request to transfer their tickets to another member. When disabled, transfer buttons are hidden.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="flex items-center justify-between p-3 rounded-lg border border-slate-200">
                  <Label htmlFor="allow-transfer-toggle" className="text-sm">Production</Label>
                  <Switch
                    id="allow-transfer-toggle"
                    checked={allowTicketTransfer}
                    onCheckedChange={setAllowTicketTransfer}
                    data-testid="switch-allow-ticket-transfer"
                  />
                </div>
                <div className="flex items-center justify-between p-3 rounded-lg border border-warning/30 bg-warning/50">
                  <Label htmlFor="allow-transfer-dev-toggle" className="text-sm">Dev</Label>
                  <Switch
                    id="allow-transfer-dev-toggle"
                    checked={allowTicketTransferDev}
                    onCheckedChange={setAllowTicketTransferDev}
                    data-testid="switch-allow-ticket-transfer-dev"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="cancellation-deadline">
                  Cancellation Deadline (Hours Before Event)
                </Label>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <Input
                    id="cancellation-deadline"
                    type="number"
                    min="0"
                    step="1"
                    value={cancellationDeadlineHours}
                    onChange={(e) => setCancellationDeadlineHours(parseInt(e.target.value) || 0)}
                    className="w-32"
                  />
                  <span className="text-sm text-slate-600">hours</span>
                  <Button
                    onClick={handleSaveSettings}
                    disabled={isSaving}
                    className="ml-auto"
                    data-save-keys="cancellation_deadline_hours allow_ticket_transfer allow_ticket_cancellation allow_ticket_transfer__dev allow_ticket_cancellation__dev"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Save Settings
                  </Button>
                </div>
                <p className="text-xs text-slate-500">
                  Members will not be able to cancel tickets within this timeframe before the event starts.
                  Set to 0 to allow cancellations up until the event start time.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Transfer Settings Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Ticket className="w-5 h-5 text-blue-600" />
              <CardTitle>Ticket Transfer Settings</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <Label htmlFor="transfer-restrict-role-toggle">
                    Restrict ticket transfers to same role
                  </Label>
                  <p className="text-xs text-slate-500">
                    When enabled, members can only transfer tickets to other members within the same organisation who share the same role.
                    When disabled, tickets can be transferred to any member in the same organisation regardless of role.
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <Switch
                    id="transfer-restrict-role-toggle"
                    checked={transferRestrictByRole}
                    onCheckedChange={setTransferRestrictByRole}
                    data-testid="switch-transfer-restrict-role"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <Button
                  onClick={handleSaveSettings}
                  disabled={isSaving}
                  data-testid="button-save-transfer-settings"
                >
                  <Save className="w-4 h-4 mr-2" />
                  Save
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Donation Settings Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Gift className="w-5 h-5 text-pink-600" />
              <CardTitle>Donation Settings</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <Label htmlFor="donation-enabled-toggle">
                    Enable Donation
                  </Label>
                  <p className="text-xs text-slate-500">
                    When enabled, users paying by card will be offered the option to make a donation during event registration. 
                    You can configure donation amounts and messages per event in the event editor.
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <Switch
                    id="donation-enabled-toggle"
                    checked={donationEnabled}
                    onCheckedChange={setDonationEnabled}
                    data-testid="switch-donation-enabled"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <Button
                  onClick={handleSaveSettings}
                  disabled={isSaving}
                  data-testid="button-save-donation-settings"
                >
                  <Save className="w-4 h-4 mr-2" />
                  Save
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Event Payment Methods Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Ticket className="w-5 h-5 text-blue-600" />
              <CardTitle>Event Payment Methods</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="allow-voucher-payment-toggle">
                    Allow voucher payment
                  </Label>
                  <p className="text-xs text-slate-500">
                    When enabled, eligible organisations can use available vouchers towards event bookings.
                  </p>
                </div>
                <Switch
                  id="allow-voucher-payment-toggle"
                  checked={allowVoucherPayment}
                  onCheckedChange={setAllowVoucherPayment}
                  disabled={loadingSettings || settingsLoadFailed || isSaving}
                  data-testid="switch-event-allow-voucher-payment"
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="allow-training-fund-payment-toggle">
                    Allow training fund payment
                  </Label>
                  <p className="text-xs text-slate-500">
                    When enabled, eligible organisations can use available training funds towards event bookings.
                  </p>
                </div>
                <Switch
                  id="allow-training-fund-payment-toggle"
                  checked={allowTrainingFundPayment}
                  onCheckedChange={setAllowTrainingFundPayment}
                  disabled={loadingSettings || settingsLoadFailed || isSaving}
                  data-testid="switch-event-allow-training-fund-payment"
                />
              </div>
              {settingsLoadFailed && (
                <p className="text-sm text-red-600" role="alert">
                  Payment method settings could not be loaded. Reload the page before making changes.
                </p>
              )}
              <div className="flex justify-end pt-2">
                <Button
                  onClick={handleSaveSettings}
                  disabled={isSaving || loadingSettings || settingsLoadFailed}
                  data-testid="button-save-event-payment-methods"
                >
                  <Save className="w-4 h-4 mr-2" />
                  Save
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Voucher Settings Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Ticket className="w-5 h-5 text-blue-600" />
              <CardTitle>Voucher Settings</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="voucher-after-expiry-toggle">
                    Allow vouchers to be used for events after their expiry date
                  </Label>
                  <p className="text-xs text-slate-500">
                    When enabled, a voucher can pay for an event that takes place after the voucher expires, as long as the voucher is still valid at the time of booking.
                    When disabled, a voucher can only be used for events that start before the voucher's expiry date.
                  </p>
                </div>
                <Switch
                  id="voucher-after-expiry-toggle"
                  checked={allowVoucherAfterExpiry}
                  onCheckedChange={setAllowVoucherAfterExpiry}
                  data-testid="switch-allow-voucher-after-expiry"
                />
              </div>
              <div className="flex justify-end pt-2">
                <Button
                  onClick={handleSaveSettings}
                  disabled={isSaving}
                  data-testid="button-save-voucher-settings"
                >
                  <Save className="w-4 h-4 mr-2" />
                  Save
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Attendee Needs Collection Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Settings className="w-5 h-5 text-blue-600" />
              <CardTitle>Attendee Needs Collection</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="collect-attendee-options-toggle">
                    Collect dietary &amp; accessibility needs
                  </Label>
                  <p className="text-xs text-slate-500">
                    When enabled, events can define dietary, allergy and accessibility option lists and registrants are asked for each attendee's needs during booking.
                    When disabled, these editors and booking questions are hidden everywhere; previously collected selections still appear in check-in and registration reports.
                  </p>
                </div>
                <Switch
                  id="collect-attendee-options-toggle"
                  checked={collectAttendeeOptions}
                  onCheckedChange={setCollectAttendeeOptions}
                  data-testid="switch-collect-attendee-options"
                />
              </div>
              <div className="flex justify-end pt-2">
                <Button
                  onClick={handleSaveSettings}
                  disabled={isSaving}
                  data-testid="button-save-attendee-options-settings"
                >
                  <Save className="w-4 h-4 mr-2" />
                  Save
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Invoice Settings Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-green-600" />
              <CardTitle>Invoice Settings</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <Label htmlFor="xero-invoice-toggle">
                    Generate Xero Invoices
                  </Label>
                  <p className="text-xs text-slate-500">
                    When enabled, Xero invoices will be automatically generated for program ticket purchases.
                    Disable this during testing to avoid creating invoices in your accounting system.
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <Switch
                    id="xero-invoice-toggle"
                    checked={xeroInvoiceEnabled}
                    onCheckedChange={setXeroInvoiceEnabled}
                    data-testid="switch-xero-invoice"
                  />
                </div>
              </div>
              
              {/* Default Xero Account Code */}
              <div className="flex items-center justify-between pt-4 border-t border-slate-200 max-md:flex-col max-md:items-start max-md:gap-3">
                <div className="space-y-1">
                  <Label htmlFor="xero-account-code">
                    Default Xero Account Code
                  </Label>
                  <p className="text-xs text-slate-500">
                    The Xero account code to use for event invoice line items (e.g., 200 for Sales).
                    Check your Xero Chart of Accounts for valid codes.
                  </p>
                </div>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <Input
                    id="xero-account-code"
                    type="text"
                    value={xeroSalesAccountCode}
                    onChange={(e) => setXeroSalesAccountCode(e.target.value)}
                    placeholder="e.g., 200"
                    className="w-32"
                    data-testid="input-xero-account-code"
                  />
                </div>
              </div>
              
              {/* Invoice Status (Draft vs Live) */}
              <div className="flex items-center justify-between pt-4 border-t border-slate-200 max-md:flex-col max-md:items-start max-md:gap-3">
                <div className="space-y-1">
                  <Label htmlFor="xero-invoice-status">
                    Default Invoice Status
                  </Label>
                  <p className="text-xs text-slate-500">
                    Choose whether invoices are created as Draft (for review before approval) or Live (approved and ready to send).
                  </p>
                </div>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className={`text-sm ${xeroInvoiceStatus === 'DRAFT' ? 'font-medium' : 'text-slate-500'}`}>Draft</span>
                    <Switch
                      id="xero-invoice-status"
                      checked={xeroInvoiceStatus === 'AUTHORISED'}
                      onCheckedChange={(checked) => setXeroInvoiceStatus(checked ? 'AUTHORISED' : 'DRAFT')}
                      data-testid="switch-xero-invoice-status"
                    />
                    <span className={`text-sm ${xeroInvoiceStatus === 'AUTHORISED' ? 'font-medium' : 'text-slate-500'}`}>Live</span>
                  </div>
                  <Button
                    onClick={handleSaveSettings}
                    disabled={isSaving}
                    size="sm"
                    data-save-keys="xero_invoice_enabled xero_sales_account_code xero_invoice_status xero_stripe_bank_account_code"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Save
                  </Button>
                </div>
              </div>
              
              {/* Stripe Bank Account Code */}
              <div className="flex items-center justify-between pt-4 border-t border-slate-200 max-md:flex-col max-md:items-start max-md:gap-3">
                <div className="space-y-1">
                  <Label htmlFor="xero-stripe-bank-code">
                    Stripe Bank Account Code
                  </Label>
                  <p className="text-xs text-slate-500">
                    The Xero bank account code where Stripe payments are deposited.
                    Used when recording payments against invoices for Stripe transactions.
                  </p>
                </div>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <Input
                    id="xero-stripe-bank-code"
                    type="text"
                    value={xeroStripeBankAccountCode}
                    onChange={(e) => setXeroStripeBankAccountCode(e.target.value)}
                    placeholder="e.g., 090"
                    className="w-32"
                    data-testid="input-xero-stripe-bank-code"
                  />
                </div>
              </div>

              {/* PO Submission Notification Email */}
              <div className="flex items-center justify-between pt-4 border-t border-slate-200 max-md:flex-col max-md:items-start max-md:gap-3">
                <div className="space-y-1">
                  <Label htmlFor="po-submission-notification-email">
                    PO submission notification email
                  </Label>
                  <p className="text-xs text-slate-500">
                    When a booker submits a Purchase Order number for a booking, a notification will be sent to this address.
                    Leave blank to disable PO submission notifications.
                  </p>
                </div>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <Input
                    id="po-submission-notification-email"
                    type="email"
                    value={poSubmissionNotificationEmail}
                    onChange={(e) => setPoSubmissionNotificationEmail(e.target.value)}
                    placeholder="finance@example.com"
                    className="w-64 max-md:w-full"
                    data-testid="input-po-notification-email"
                  />
                  <Button
                    onClick={handleSaveSettings}
                    disabled={isSaving}
                    size="sm"
                    data-testid="button-save-po-notification-email"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Save
                  </Button>
                </div>
              </div>
              
              {/* Default VAT Rate Setting */}
              <div className="pt-4 border-t border-slate-200">
                <div className="flex items-center justify-between max-md:flex-col max-md:items-start max-md:gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="default-vat-rate">
                      Default VAT Rate for Ticket Classes
                    </Label>
                    <p className="text-xs text-slate-500">
                      This VAT rate will be automatically applied to new ticket classes when creating events.
                      Select a synced accounting tax rate, including for zero-rated or exempt tickets.
                      Sync rates from your accounting package in Workspace settings (Admin > Settings) if none are available.
                    </p>
                  </div>
                  <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                    <Select
                      value={defaultVatRate?.taxType || ""}
                      onValueChange={(value) => {
                        if (value === "none") {
                          setDefaultVatRate(null);
                        } else {
                          const vatRates = settings.find(s => s.setting_key === 'xero_vat_rates');
                          if (vatRates?.setting_value) {
                            try {
                              const parsed = JSON.parse(vatRates.setting_value);
                              const selectedRate = parsed.rates?.find(r => r.taxType === value);
                              if (selectedRate) {
                                setDefaultVatRate({
                                  taxType: selectedRate.taxType,
                                  name: selectedRate.name,
                                  effectiveRate: selectedRate.effectiveRate
                                });
                              }
                            } catch (e) {
                              console.error('Failed to parse VAT rates:', e);
                            }
                          }
                        }
                      }}
                    >
                      <SelectTrigger className="w-[220px] max-md:w-full" data-testid="select-default-vat-rate">
                        <SelectValue placeholder="Select VAT rate..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none" disabled>Not configured — select an accounting tax rate</SelectItem>
                        {(() => {
                          const vatRates = settings.find(s => s.setting_key === 'xero_vat_rates');
                          if (vatRates?.setting_value) {
                            try {
                              const parsed = JSON.parse(vatRates.setting_value);
                              return parsed.rates?.map((rate) => (
                                <SelectItem key={rate.taxType} value={rate.taxType}>
                                  {rate.name} ({rate.effectiveRate}%)
                                </SelectItem>
                              ));
                            } catch (e) {
                              return null;
                            }
                          }
                          return null;
                        })()}
                      </SelectContent>
                    </Select>
                    <Button
                      onClick={handleSaveSettings}
                      disabled={isSaving}
                      size="sm"
                      data-save-keys="event_default_vat_rate"
                    >
                      <Save className="w-4 h-4 mr-2" />
                      Save
                    </Button>
                  </div>
                </div>
                {defaultVatRate && (
                  <p className="text-xs text-green-600 mt-2">
                    Current default: {defaultVatRate.name} ({defaultVatRate.effectiveRate}%)
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Event Summary Settings Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-cyan-600" />
              <CardTitle>Event Summary Settings</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-4">
              <div className="space-y-2">
                <Label htmlFor="summary-max-length">
                  Summary Maximum Character Length
                </Label>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <Input
                    id="summary-max-length"
                    type="number"
                    min="50"
                    max="500"
                    step="10"
                    value={summaryMaxLength}
                    onChange={(e) => setSummaryMaxLength(parseInt(e.target.value) || 150)}
                    className="w-32"
                    data-testid="input-summary-max-length"
                  />
                  <span className="text-sm text-slate-600">characters</span>
                  <Button
                    onClick={handleSaveSettings}
                    disabled={isSaving}
                    className="ml-auto"
                    data-testid="button-save-summary-settings"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Save Settings
                  </Button>
                </div>
                <p className="text-xs text-slate-500">
                  This limit applies when creating or editing events. The summary is displayed on event cards and listings.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Event Field Requirements Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-indigo-600" />
              <CardTitle>Event Field Requirements</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between gap-4 mb-4 max-w-2xl">
              <Label htmlFor="require-attendee-job-title">Require attendee job title</Label>
              <Switch id="require-attendee-job-title" checked={requireJobTitle} onCheckedChange={setRequireJobTitle} />
            </div>
            <div className="max-w-2xl space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="require-internal-reference-toggle">
                    Require internal reference on events
                  </Label>
                  <p className="text-xs text-slate-500">
                    When enabled, the Internal Reference field must be filled in before an event can be saved in the event editors.
                  </p>
                </div>
                <Switch
                  id="require-internal-reference-toggle"
                  checked={requireInternalReference}
                  onCheckedChange={setRequireInternalReference}
                  data-testid="switch-require-internal-reference"
                />
              </div>
              <div className="flex justify-end pt-2">
                <Button
                  onClick={handleSaveSettings}
                  disabled={isSaving}
                  data-testid="button-save-field-requirements"
                >
                  <Save className="w-4 h-4 mr-2" />
                  Save
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Event Description Preview Settings */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-teal-600" />
              <CardTitle>Event Description Preview</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-4">
              <div className="space-y-2">
                <Label htmlFor="description-preview-lines">
                  Lines to Show Before "Show More"
                </Label>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <Input
                    id="description-preview-lines"
                    type="number"
                    min="1"
                    max="20"
                    step="1"
                    value={descriptionPreviewLines}
                    onChange={(e) => setDescriptionPreviewLines(parseInt(e.target.value) || 3)}
                    className="w-32"
                    data-testid="input-description-preview-lines"
                  />
                  <span className="text-sm text-slate-600">lines</span>
                  <Button
                    onClick={handleSaveSettings}
                    disabled={isSaving}
                    className="ml-auto"
                    data-testid="button-save-description-preview-settings"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Save Settings
                  </Button>
                </div>
                <p className="text-xs text-slate-500">
                  On the event details page, the description will be truncated to this number of lines with a "Show more" button to reveal the rest.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Event Display Settings Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Settings className="w-5 h-5 text-purple-600" />
              <CardTitle>Event Display Settings</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-4">
              <div className="flex items-center justify-between p-4 bg-slate-50 rounded-lg border border-slate-200 max-md:flex-col max-md:items-start max-md:gap-3">
                <div className="space-y-1">
                  <Label htmlFor="show-event-seats" className="font-medium">
                    Enable Seat Visibility
                  </Label>
                  <p className="text-sm text-slate-500">
                    Master switch for seat counts. When OFF, seats are hidden everywhere. When ON, you can control visibility per event.
                  </p>
                </div>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <Switch
                    id="show-event-seats"
                    checked={showEventSeats}
                    onCheckedChange={setShowEventSeats}
                    data-testid="switch-show-event-seats"
                  />
                  <Button
                    onClick={handleSaveSettings}
                    disabled={isSaving}
                    size="sm"
                    data-testid="button-save-display-settings"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Save
                  </Button>
                </div>
              </div>
              
              <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-3">
                <div className="space-y-1">
                  <Label className="font-medium">Seat Availability Labels</Label>
                  <p className="text-sm text-slate-500">
                    Customise the seat-status wording shown on event cards and detail pages. Leave a field blank to use the default wording.
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor="seat-label-unlimited" className="text-xs text-slate-600">Unlimited capacity</Label>
                    <Input
                      id="seat-label-unlimited"
                      value={seatLabelUnlimited}
                      onChange={(e) => setSeatLabelUnlimited(e.target.value)}
                      placeholder="Open Registration"
                      data-testid="input-seat-label-unlimited"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="seat-label-available" className="text-xs text-slate-600">Seats available</Label>
                    <Input
                      id="seat-label-available"
                      value={seatLabelAvailable}
                      onChange={(e) => setSeatLabelAvailable(e.target.value)}
                      placeholder="{count} seats available"
                      data-testid="input-seat-label-available"
                    />
                    <p className="text-[11px] text-slate-400">Use {'{count}'} where the number should appear.</p>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="seat-label-sold-out" className="text-xs text-slate-600">Sold out</Label>
                    <Input
                      id="seat-label-sold-out"
                      value={seatLabelSoldOut}
                      onChange={(e) => setSeatLabelSoldOut(e.target.value)}
                      placeholder="Sold out"
                      data-testid="input-seat-label-sold-out"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button
                    onClick={handleSaveSettings}
                    disabled={isSaving}
                    size="sm"
                    data-testid="button-save-seat-labels"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Save
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between p-4 bg-slate-50 rounded-lg border border-slate-200 max-md:flex-col max-md:items-start max-md:gap-3">
                <div className="space-y-1">
                  <Label htmlFor="event-card-title-clamp" className="font-medium">
                    Limit Event Title Lines
                  </Label>
                  <p className="text-sm text-slate-500">
                    When ON, event titles on cards are limited to 2 lines. When OFF, the full title is displayed regardless of length.
                  </p>
                </div>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <Switch
                    id="event-card-title-clamp"
                    checked={eventCardTitleClamp}
                    onCheckedChange={setEventCardTitleClamp}
                    data-testid="switch-event-card-title-clamp"
                  />
                  <Button
                    onClick={handleSaveSettings}
                    disabled={isSaving}
                    size="sm"
                    data-testid="button-save-title-clamp-settings"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Save
                  </Button>
                </div>
              </div>
              
              <div className="flex items-center justify-between p-4 bg-slate-50 rounded-lg border border-slate-200 max-md:flex-col max-md:items-start max-md:gap-3">
                <div className="space-y-1">
                  <Label htmlFor="show-event-card-prices" className="font-medium">
                    Show Ticket Prices on Cards
                  </Label>
                  <p className="text-sm text-slate-500">
                    When ON, event cards display the cheapest ticket price (e.g., "Price from £10.00" or "Free to register").
                  </p>
                </div>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <Switch
                    id="show-event-card-prices"
                    checked={showEventCardPrices}
                    onCheckedChange={setShowEventCardPrices}
                    data-testid="switch-show-event-card-prices"
                  />
                  <Button
                    onClick={handleSaveSettings}
                    disabled={isSaving}
                    size="sm"
                    data-testid="button-save-prices-settings"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Save
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 p-4 bg-slate-50 rounded-lg border border-slate-200 max-md:flex-col max-md:items-start max-md:gap-3">
                <div className="space-y-1">
                  <Label htmlFor="sponsors-placement" className="font-medium">
                    Sponsor Card Placement
                  </Label>
                  <p className="text-sm text-slate-500">
                    Choose where the sponsors card appears on event detail pages (applies to both simple and session-based events).
                  </p>
                </div>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <Select value={sponsorsPlacement} onValueChange={setSponsorsPlacement}>
                    <SelectTrigger className="w-64 max-md:w-full" id="sponsors-placement" data-testid="select-sponsors-placement">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="after_documents" data-testid="option-sponsors-after-documents">
                        After description &amp; documents (default)
                      </SelectItem>
                      <SelectItem value="after_date" data-testid="option-sponsors-after-date">
                        Below date section, above description
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    onClick={handleSaveSettings}
                    disabled={isSaving}
                    size="sm"
                    data-testid="button-save-sponsors-placement"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Save
                  </Button>
                </div>
              </div>

              <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-4">
                <div className="space-y-1">
                  <Label className="font-medium">Featured Events Background</Label>
                  <p className="text-sm text-slate-500">
                    Choose the background style for the Featured Events section on event listing pages.
                  </p>
                </div>
                <RadioGroup
                  value={featuredBgMode}
                  onValueChange={setFeaturedBgMode}
                  className="flex gap-4"
                  data-testid="radio-featured-bg-mode"
                >
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="solid" id="featured-bg-solid" data-testid="radio-featured-bg-solid" />
                    <Label htmlFor="featured-bg-solid" className="cursor-pointer">Solid Colour</Label>
                  </div>
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="gradient" id="featured-bg-gradient" data-testid="radio-featured-bg-gradient" />
                    <Label htmlFor="featured-bg-gradient" className="cursor-pointer">Gradient</Label>
                  </div>
                </RadioGroup>
                {featuredBgMode === 'solid' ? (
                  <div className="flex items-center gap-3">
                    <Label className="text-sm text-slate-600">Colour:</Label>
                    <input
                      type="color"
                      value={featuredBgColor}
                      onChange={(e) => setFeaturedBgColor(e.target.value)}
                      className="w-10 h-10 rounded border border-slate-300 cursor-pointer"
                      data-testid="input-featured-bg-color"
                    />
                    <Input
                      value={featuredBgColor}
                      onChange={(e) => setFeaturedBgColor(e.target.value)}
                      className="w-28"
                      data-testid="input-featured-bg-color-text"
                    />
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <Label className="text-sm text-slate-600">From:</Label>
                      <input
                        type="color"
                        value={featuredBgFrom}
                        onChange={(e) => setFeaturedBgFrom(e.target.value)}
                        className="w-10 h-10 rounded border border-slate-300 cursor-pointer"
                        data-testid="input-featured-bg-from"
                      />
                      <Input
                        value={featuredBgFrom}
                        onChange={(e) => setFeaturedBgFrom(e.target.value)}
                        className="w-28"
                        data-testid="input-featured-bg-from-text"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Label className="text-sm text-slate-600">To:</Label>
                      <input
                        type="color"
                        value={featuredBgTo}
                        onChange={(e) => setFeaturedBgTo(e.target.value)}
                        className="w-10 h-10 rounded border border-slate-300 cursor-pointer"
                        data-testid="input-featured-bg-to"
                      />
                      <Input
                        value={featuredBgTo}
                        onChange={(e) => setFeaturedBgTo(e.target.value)}
                        className="w-28"
                        data-testid="input-featured-bg-to-text"
                      />
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2">
                    <Label className="text-sm text-slate-600">Header Text Colour:</Label>
                    <input
                      type="color"
                      value={featuredHeaderTextColor}
                      onChange={(e) => setFeaturedHeaderTextColor(e.target.value)}
                      className="w-10 h-10 rounded border border-slate-300 cursor-pointer"
                      data-testid="input-featured-header-text-color"
                    />
                    <Input
                      value={featuredHeaderTextColor}
                      onChange={(e) => setFeaturedHeaderTextColor(e.target.value)}
                      className="w-28"
                      data-testid="input-featured-header-text-color-text"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Label className="text-sm text-slate-600">Header Icon Colour:</Label>
                    <input
                      type="color"
                      value={featuredHeaderIconColor}
                      onChange={(e) => setFeaturedHeaderIconColor(e.target.value)}
                      className="w-10 h-10 rounded border border-slate-300 cursor-pointer"
                      data-testid="input-featured-header-icon-color"
                    />
                    <Input
                      value={featuredHeaderIconColor}
                      onChange={(e) => setFeaturedHeaderIconColor(e.target.value)}
                      className="w-28"
                      data-testid="input-featured-header-icon-color-text"
                    />
                  </div>
                </div>
                <div
                  className="h-12 rounded-lg border border-slate-200 flex items-center px-4 gap-2"
                  style={
                    featuredBgMode === 'gradient'
                      ? { background: `linear-gradient(to right, ${featuredBgFrom}, ${featuredBgTo})` }
                      : { background: featuredBgColor }
                  }
                  data-testid="preview-featured-bg"
                >
                  <Star className="h-4 w-4" style={{ color: featuredHeaderIconColor }} />
                  <span className="text-sm font-semibold" style={{ color: featuredHeaderTextColor }}>Featured Events</span>
                </div>
                <Button
                  onClick={handleSaveSettings}
                  disabled={isSaving}
                  size="sm"
                  data-testid="button-save-featured-bg"
                >
                  <Save className="w-4 h-4 mr-2" />
                  Save
                </Button>
              </div>

              <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="space-y-1">
                    <Label className="font-medium">"To Be Confirmed" Events Banner</Label>
                    <p className="text-sm text-slate-500">
                      Show a banner above the first "To be confirmed" event on the events list, marking the pre-registration section.
                    </p>
                  </div>
                  <Switch
                    checked={tbcBannerEnabled}
                    onCheckedChange={setTbcBannerEnabled}
                    data-testid="switch-tbc-banner-enabled"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <Label className="text-sm text-slate-600 whitespace-nowrap">Banner Title:</Label>
                  <Input
                    value={tbcBannerTitle}
                    onChange={(e) => setTbcBannerTitle(e.target.value)}
                    placeholder="Events open for pre-registration"
                    className="max-w-md"
                    data-testid="input-tbc-banner-title"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <Label className="text-sm text-slate-600 whitespace-nowrap">Jump Button Label:</Label>
                  <Input
                    value={tbcBannerJumpLabel}
                    onChange={(e) => setTbcBannerJumpLabel(e.target.value)}
                    placeholder="Jump to pre-registration events"
                    className="max-w-md"
                    data-testid="input-tbc-banner-jump-label"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <Label className="text-sm text-slate-600 whitespace-nowrap">Jump Helper Text:</Label>
                  <Input
                    value={tbcBannerJumpDescription}
                    onChange={(e) => setTbcBannerJumpDescription(e.target.value)}
                    placeholder="Some events are open for pre-registration while their dates are confirmed."
                    className="max-w-md"
                    data-testid="input-tbc-banner-jump-description"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="tbc-section-anchor">Section anchor</Label>
                  <Input
                    id="tbc-section-anchor"
                    value={tbcBannerAnchor}
                    onChange={event => setTbcBannerAnchor(event.target.value)}
                    placeholder={DEFAULT_TBC_ANCHOR}
                    aria-invalid={!isValidTbcAnchor(tbcBannerAnchor)}
                    aria-describedby="tbc-anchor-help"
                    data-testid="input-tbc-section-anchor"
                  />
                  <p id="tbc-anchor-help" className="text-sm text-slate-500">
                    Start with a letter; use letters, numbers, hyphens or underscores, without #.
                    Leave blank for the default. Example: <code>/events#{normalizeTbcAnchor(tbcBannerAnchor)}</code>.
                    {' '}Existing /events#tbc-events-banner links continue to work.
                  </p>
                </div>
                <RadioGroup
                  value={tbcBannerMode}
                  onValueChange={setTbcBannerMode}
                  className="flex gap-4"
                  data-testid="radio-tbc-banner-mode"
                >
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="solid" id="tbc-banner-solid" data-testid="radio-tbc-banner-solid" />
                    <Label htmlFor="tbc-banner-solid" className="cursor-pointer">Solid Colour</Label>
                  </div>
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="gradient" id="tbc-banner-gradient" data-testid="radio-tbc-banner-gradient" />
                    <Label htmlFor="tbc-banner-gradient" className="cursor-pointer">Gradient</Label>
                  </div>
                </RadioGroup>
                {tbcBannerMode === 'solid' ? (
                  <div className="flex items-center gap-3">
                    <Label className="text-sm text-slate-600">Colour:</Label>
                    <input
                      type="color"
                      value={tbcBannerColor}
                      onChange={(e) => setTbcBannerColor(e.target.value)}
                      className="w-10 h-10 rounded border border-slate-300 cursor-pointer"
                      data-testid="input-tbc-banner-color"
                    />
                    <Input
                      value={tbcBannerColor}
                      onChange={(e) => setTbcBannerColor(e.target.value)}
                      className="w-28"
                      data-testid="input-tbc-banner-color-text"
                    />
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <Label className="text-sm text-slate-600">From:</Label>
                      <input
                        type="color"
                        value={tbcBannerFrom}
                        onChange={(e) => setTbcBannerFrom(e.target.value)}
                        className="w-10 h-10 rounded border border-slate-300 cursor-pointer"
                        data-testid="input-tbc-banner-from"
                      />
                      <Input
                        value={tbcBannerFrom}
                        onChange={(e) => setTbcBannerFrom(e.target.value)}
                        className="w-28"
                        data-testid="input-tbc-banner-from-text"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Label className="text-sm text-slate-600">To:</Label>
                      <input
                        type="color"
                        value={tbcBannerTo}
                        onChange={(e) => setTbcBannerTo(e.target.value)}
                        className="w-10 h-10 rounded border border-slate-300 cursor-pointer"
                        data-testid="input-tbc-banner-to"
                      />
                      <Input
                        value={tbcBannerTo}
                        onChange={(e) => setTbcBannerTo(e.target.value)}
                        className="w-28"
                        data-testid="input-tbc-banner-to-text"
                      />
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2">
                    <Label className="text-sm text-slate-600">Text Colour:</Label>
                    <input
                      type="color"
                      value={tbcBannerTextColor}
                      onChange={(e) => setTbcBannerTextColor(e.target.value)}
                      className="w-10 h-10 rounded border border-slate-300 cursor-pointer"
                      data-testid="input-tbc-banner-text-color"
                    />
                    <Input
                      value={tbcBannerTextColor}
                      onChange={(e) => setTbcBannerTextColor(e.target.value)}
                      className="w-28"
                      data-testid="input-tbc-banner-text-color-text"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Label className="text-sm text-slate-600">Icon Colour:</Label>
                    <input
                      type="color"
                      value={tbcBannerIconColor}
                      onChange={(e) => setTbcBannerIconColor(e.target.value)}
                      className="w-10 h-10 rounded border border-slate-300 cursor-pointer"
                      data-testid="input-tbc-banner-icon-color"
                    />
                    <Input
                      value={tbcBannerIconColor}
                      onChange={(e) => setTbcBannerIconColor(e.target.value)}
                      className="w-28"
                      data-testid="input-tbc-banner-icon-color-text"
                    />
                  </div>
                </div>
                <div
                  className="h-12 rounded-lg border border-slate-200 flex items-center px-4 gap-2"
                  style={
                    tbcBannerMode === 'gradient'
                      ? { background: `linear-gradient(to right, ${tbcBannerFrom}, ${tbcBannerTo})` }
                      : { background: tbcBannerColor }
                  }
                  data-testid="preview-tbc-banner"
                >
                  <Clock className="h-4 w-4" style={{ color: tbcBannerIconColor }} />
                  <span className="text-sm font-semibold" style={{ color: tbcBannerTextColor }}>
                    {(tbcBannerTitle || '').trim() || 'Events open for pre-registration'}
                  </span>
                </div>
                <Button
                  onClick={handleSaveSettings}
                  disabled={isSaving}
                  size="sm"
                  data-testid="button-save-tbc-banner"
                >
                  <Save className="w-4 h-4 mr-2" />
                  Save
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Time Settings Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-cyan-600" />
              <CardTitle>Time Settings</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-4">
              <div className="flex items-center justify-between p-4 bg-slate-50 rounded-lg border border-slate-200 max-md:flex-col max-md:items-start max-md:gap-3">
                <div className="space-y-1">
                  <Label htmlFor="use-24-hour-format" className="font-medium">
                    Use 24-Hour Time Format
                  </Label>
                  <p className="text-sm text-slate-500">
                    When ON, times display in 24-hour format (e.g., 14:00). When OFF, times display in 12-hour format (e.g., 2:00 PM).
                  </p>
                </div>
                <div className="flex items-center gap-4 max-md:w-full max-md:flex-wrap">
                  <Switch
                    id="use-24-hour-format"
                    checked={use24HourFormat}
                    onCheckedChange={setUse24HourFormat}
                    data-testid="switch-use-24-hour-format"
                  />
                  <Button
                    onClick={handleSaveSettings}
                    disabled={isSaving}
                    size="sm"
                    data-testid="button-save-time-format-settings"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Save
                  </Button>
                </div>
              </div>
              <EventDisplayTimezoneEditor
                value={eventDisplayTimezones}
                onChange={setEventDisplayTimezones}
                disabled={isSaving || loadingSettings || settingsLoadFailed}
              />
            </div>
          </CardContent>
        </Card>

        {/* Event Types Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Tag className="w-5 h-5 text-indigo-600" />
              <CardTitle>Event Types</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Define event types (e.g., Workshop, Self-paced Training, Conference) that can be assigned to events. Each type has customizable badge colors.
              </p>
              
              {/* Add New Event Type */}
              <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-3">
                <Label className="text-sm font-medium">Add New Event Type</Label>
                <div className="flex flex-wrap items-center gap-3">
                  <Input
                    placeholder="Enter event type name..."
                    value={newEventType}
                    onChange={(e) => setNewEventType(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddEventType()}
                    className="flex-1 min-w-[200px]"
                    data-testid="input-new-event-type"
                  />
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1">
                      <Label className="text-xs text-slate-500">Background:</Label>
                      <input
                        type="color"
                        value={newEventTypeBgColor}
                        onChange={(e) => setNewEventTypeBgColor(e.target.value)}
                        className="w-8 h-8 rounded border border-slate-300 cursor-pointer"
                        data-testid="input-new-event-type-bg-color"
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <Label className="text-xs text-slate-500">Text:</Label>
                      <input
                        type="color"
                        value={newEventTypeTextColor}
                        onChange={(e) => setNewEventTypeTextColor(e.target.value)}
                        className="w-8 h-8 rounded border border-slate-300 cursor-pointer"
                        data-testid="input-new-event-type-text-color"
                      />
                    </div>
                  </div>
                  {newEventType && (
                    <Badge 
                      style={{ backgroundColor: newEventTypeBgColor, color: newEventTypeTextColor }}
                      className="border-0"
                    >
                      {newEventType || 'Preview'}
                    </Badge>
                  )}
                  <Button
                    onClick={handleAddEventType}
                    variant="outline"
                    data-testid="button-add-event-type"
                  >
                    <Plus className="w-4 h-4 mr-2" />
                    Add
                  </Button>
                </div>
              </div>
              
              {/* Event Types List */}
              {eventTypes.length === 0 ? (
                <p className="text-sm text-slate-500 py-4">No event types defined yet. Add your first event type above.</p>
              ) : (
                <div className="space-y-2">
                  {eventTypes.map((type, index) => (
                    <div 
                      key={index} 
                      className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 rounded-lg border border-slate-200"
                      data-testid={`event-type-item-${index}`}
                    >
                      {editingEventTypeIndex === index ? (
                        <div className="flex flex-wrap items-center gap-3 flex-1">
                          <Input
                            value={editingEventTypeValue}
                            onChange={(e) => setEditingEventTypeValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSaveEditEventType();
                              if (e.key === 'Escape') handleCancelEditEventType();
                            }}
                            className="flex-1 min-w-[150px]"
                            autoFocus
                            data-testid={`input-edit-event-type-${index}`}
                          />
                          <div className="flex items-center gap-2">
                            <div className="flex items-center gap-1">
                              <Label className="text-xs text-slate-500">Bg:</Label>
                              <input
                                type="color"
                                value={editingEventTypeBgColor}
                                onChange={(e) => setEditingEventTypeBgColor(e.target.value)}
                                className="w-8 h-8 rounded border border-slate-300 cursor-pointer"
                                data-testid={`input-edit-event-type-bg-color-${index}`}
                              />
                            </div>
                            <div className="flex items-center gap-1">
                              <Label className="text-xs text-slate-500">Text:</Label>
                              <input
                                type="color"
                                value={editingEventTypeTextColor}
                                onChange={(e) => setEditingEventTypeTextColor(e.target.value)}
                                className="w-8 h-8 rounded border border-slate-300 cursor-pointer"
                                data-testid={`input-edit-event-type-text-color-${index}`}
                              />
                            </div>
                          </div>
                          <Badge 
                            style={{ backgroundColor: editingEventTypeBgColor, color: editingEventTypeTextColor }}
                            className="border-0"
                          >
                            {editingEventTypeValue || 'Preview'}
                          </Badge>
                          <div className="flex items-center gap-1">
                            <Button
                              onClick={handleSaveEditEventType}
                              size="sm"
                              data-testid={`button-save-event-type-${index}`}
                            >
                              <Save className="w-4 h-4" />
                            </Button>
                            <Button
                              onClick={handleCancelEditEventType}
                              size="sm"
                              variant="outline"
                              data-testid={`button-cancel-edit-event-type-${index}`}
                            >
                              <X className="w-4 h-4" />
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-3">
                            <Badge 
                              style={{ backgroundColor: type.bgColor || '#dcfce7', color: type.textColor || '#15803d' }}
                              className="border-0 shadow-sm"
                            >
                              {type.name}
                            </Badge>
                            <div className="flex items-center gap-2">
                              <div className="flex items-center gap-1">
                                <Label className="text-xs text-slate-500">Bg:</Label>
                                <input
                                  type="color"
                                  value={type.bgColor || '#dcfce7'}
                                  onChange={(e) => handleUpdateEventTypeColor(index, 'bgColor', e.target.value)}
                                  className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                                  data-testid={`input-event-type-bg-color-${index}`}
                                />
                              </div>
                              <div className="flex items-center gap-1">
                                <Label className="text-xs text-slate-500">Text:</Label>
                                <input
                                  type="color"
                                  value={type.textColor || '#15803d'}
                                  onChange={(e) => handleUpdateEventTypeColor(index, 'textColor', e.target.value)}
                                  className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                                  data-testid={`input-event-type-text-color-${index}`}
                                />
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              onClick={() => handleStartEditEventType(index)}
                              size="sm"
                              variant="ghost"
                              data-testid={`button-edit-event-type-${index}`}
                            >
                              <Edit2 className="w-4 h-4" />
                            </Button>
                            <Button
                              onClick={() => handleRemoveEventType(index)}
                              size="sm"
                              variant="ghost"
                              className="text-red-600 hover:text-red-700 hover:bg-red-50"
                              data-testid={`button-remove-event-type-${index}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
              
              <div className="pt-4 border-t border-slate-200">
                <Button
                  onClick={handleSaveEventTypes}
                  disabled={savingEventTypes}
                  data-testid="button-save-event-types"
                >
                  {savingEventTypes ? (
                    <>
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4 mr-2" />
                      Save Event Types
                    </>
                  )}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Agenda Item Types Section (Task #3419) */}
        {isAdmin && (
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Tag className="w-5 h-5 text-indigo-600" />
              <CardTitle>Internal Event Types</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6 space-y-4">
            <p className="text-sm text-slate-600">
              Private classifications for administrators and accounting teams. These are never shown on public event pages.
            </p>
            <div className="flex gap-3">
              <Input
                value={newInternalEventType}
                onChange={(e) => setNewInternalEventType(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddInternalEventType()}
                placeholder="e.g. Member Engagement"
                data-testid="input-new-internal-event-type"
              />
              <Button type="button" variant="outline" onClick={handleAddInternalEventType} data-testid="button-add-internal-event-type">
                <Plus className="w-4 h-4 mr-2" />Add
              </Button>
            </div>
            {internalEventTypes.length === 0 ? (
              <p className="text-sm text-slate-500">No internal event types defined yet.</p>
            ) : (
              <div className="space-y-2">
                {internalEventTypes.map((item, index) => (
                  <div key={`${item}-${index}`} className="flex items-center gap-2 p-3 bg-slate-50 rounded-lg border">
                    {editingInternalEventTypeIndex === index ? (
                      <>
                        <Input
                          value={editingInternalEventTypeValue}
                          onChange={(e) => setEditingInternalEventTypeValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveInternalEventTypeEdit();
                            if (e.key === 'Escape') setEditingInternalEventTypeIndex(null);
                          }}
                          data-testid={`input-edit-internal-event-type-${index}`}
                        />
                        <Button size="sm" onClick={handleSaveInternalEventTypeEdit}><Save className="w-4 h-4" /></Button>
                        <Button size="sm" variant="outline" onClick={() => setEditingInternalEventTypeIndex(null)}><X className="w-4 h-4" /></Button>
                      </>
                    ) : (
                      <>
                        <span className="flex-1 text-sm font-medium">{item}</span>
                        <Button size="sm" variant="ghost" onClick={() => {
                          setEditingInternalEventTypeIndex(index);
                          setEditingInternalEventTypeValue(item);
                        }} data-testid={`button-edit-internal-event-type-${index}`}><Edit2 className="w-4 h-4" /></Button>
                        <Button size="sm" variant="ghost" className="text-red-600" onClick={() =>
                          setInternalEventTypes(internalEventTypes.filter((_, itemIndex) => itemIndex !== index))
                        } data-testid={`button-remove-internal-event-type-${index}`}><Trash2 className="w-4 h-4" /></Button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
            <Button onClick={handleSaveInternalEventTypes} disabled={savingInternalEventTypes} data-testid="button-save-internal-event-types">
              {savingInternalEventTypes ? <RefreshCw className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
              Save Internal Event Types
            </Button>
            <p className="text-xs text-slate-500">
              Renaming or removing an option does not rewrite existing events; their saved classification remains available while editing.
            </p>
          </CardContent>
        </Card>
        )}

        {/* Agenda Item Types Section (Task #3419) */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Calendar className="w-5 h-5 text-indigo-600" />
              <CardTitle>Agenda Item Types</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Types available for Training event agenda lines (e.g., In person, Online, Self study).
                The toggle controls whether agenda lines of that type count in time-clash checks.
                The behaviour selector controls which extra field the agenda editor asks for:
                an in-person location, a Zoom/Teams webinar or meeting (with a join link on the event page),
                a self-study learning platform (LMS) link, or none. Behaviour is kept when a type is renamed.
              </p>

              {/* Add new agenda item type */}
              <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-3">
                <Label className="text-sm font-medium">Add New Agenda Item Type</Label>
                <div className="flex flex-wrap items-center gap-3">
                  <Input
                    placeholder="Enter agenda item type name..."
                    value={newAgendaItemType}
                    onChange={(e) => setNewAgendaItemType(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddAgendaItemType()}
                    className="flex-1 min-w-[200px]"
                    data-testid="input-new-agenda-item-type"
                  />
                  <Button onClick={handleAddAgendaItemType} variant="outline" data-testid="button-add-agenda-item-type">
                    <Plus className="w-4 h-4 mr-2" />
                    Add
                  </Button>
                </div>
              </div>

              {/* Agenda item types list */}
              {agendaItemTypes.length === 0 ? (
                <p className="text-sm text-slate-500 py-4">No agenda item types defined yet. Add your first type above.</p>
              ) : (
                <div className="space-y-2">
                  {agendaItemTypes.map((type, index) => (
                    <div
                      key={index}
                      className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 rounded-lg border border-slate-200"
                      data-testid={`agenda-item-type-${index}`}
                    >
                      {editingAgendaTypeIndex === index ? (
                        <div className="flex flex-wrap items-center gap-3 flex-1">
                          <Input
                            value={editingAgendaTypeValue}
                            onChange={(e) => setEditingAgendaTypeValue(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && handleSaveEditAgendaType()}
                            className="flex-1 min-w-[160px]"
                            data-testid={`input-edit-agenda-type-${index}`}
                          />
                          <Button size="sm" onClick={handleSaveEditAgendaType} data-testid={`button-save-edit-agenda-type-${index}`}>
                            <Save className="w-4 h-4" />
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => { setEditingAgendaTypeIndex(null); setEditingAgendaTypeValue(""); }}>
                            <X className="w-4 h-4" />
                          </Button>
                        </div>
                      ) : (
                        <>
                          <span className="flex items-center gap-2 font-medium text-slate-800">
                            <DynamicLucideIcon
                              name={type.icon}
                              fallback={CalendarDays}
                              className={`w-4 h-4 shrink-0 ${type.icon ? 'text-slate-600' : 'text-slate-400'}`}
                              data-testid={`icon-preview-agenda-type-${index}`}
                            />
                            {type.name}
                          </span>
                          <div className="flex flex-wrap items-center gap-4">
                            <div className="flex items-center gap-2">
                              <Label className="text-xs text-slate-500">Behaviour</Label>
                              <Select
                                value={type.behaviour || 'none'}
                                onValueChange={(value) => handleSetAgendaTypeBehaviour(index, value)}
                              >
                                <SelectTrigger className="w-[220px]" data-testid={`select-agenda-type-behaviour-${index}`}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {AGENDA_TYPE_BEHAVIOUR_OPTIONS.map((opt) => (
                                    <SelectItem key={opt.value} value={opt.value}>
                                      <div>
                                        <div>{opt.label}</div>
                                        <div className="text-xs text-slate-500">{opt.description}</div>
                                      </div>
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setAgendaIconPickerIndex(index)}
                              data-testid={`button-agenda-type-icon-${index}`}
                            >
                              {type.icon ? 'Change Icon' : 'Choose Icon'}
                            </Button>
                            {type.icon && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleSetAgendaTypeIcon(index, null)}
                                data-testid={`button-agenda-type-icon-clear-${index}`}
                              >
                                Clear Icon
                              </Button>
                            )}
                            <div className="flex items-center gap-2">
                              <Label className="text-xs text-slate-500">Include in clash checks</Label>
                              <Switch
                                checked={type.includeInClashChecks !== false}
                                onCheckedChange={(checked) => handleToggleAgendaTypeClash(index, checked)}
                                data-testid={`switch-agenda-type-clash-${index}`}
                              />
                            </div>
                            <Button size="sm" variant="ghost" onClick={() => handleStartEditAgendaType(index)} data-testid={`button-edit-agenda-type-${index}`}>
                              <Edit2 className="w-4 h-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-red-600 hover:text-red-700 hover:bg-red-50"
                              onClick={() => handleRemoveAgendaItemType(index)}
                              data-testid={`button-remove-agenda-type-${index}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <LucideIconPicker
                open={agendaIconPickerIndex !== null}
                onClose={() => setAgendaIconPickerIndex(null)}
                currentValue={agendaIconPickerIndex !== null ? (agendaItemTypes[agendaIconPickerIndex]?.icon || '') : ''}
                onSelect={(name) => {
                  if (agendaIconPickerIndex !== null) handleSetAgendaTypeIcon(agendaIconPickerIndex, name);
                  setAgendaIconPickerIndex(null);
                }}
              />

              <div className="pt-4 border-t border-slate-200">
                <Button
                  onClick={handleSaveAgendaItemTypes}
                  disabled={savingAgendaItemTypes}
                  data-testid="button-save-agenda-item-types"
                >
                  {savingAgendaItemTypes ? (
                    <>
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4 mr-2" />
                      Save Agenda Item Types
                    </>
                  )}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Cost Types Section (Event Budget) */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Ticket className="w-5 h-5 text-indigo-600" />
              <CardTitle>Cost Types</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Cost types available when itemising actual costs on an event's Budget tab (e.g., Venue hire, Catering).
              </p>

              {/* Add new cost type */}
              <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-3">
                <Label className="text-sm font-medium">Add New Cost Type</Label>
                <div className="flex flex-wrap items-center gap-3">
                  <Input
                    placeholder="Enter cost type name..."
                    value={newCostType}
                    onChange={(e) => setNewCostType(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddCostType()}
                    className="flex-1 min-w-[200px]"
                    data-testid="input-new-cost-type"
                  />
                  <Button onClick={handleAddCostType} variant="outline" data-testid="button-add-cost-type">
                    <Plus className="w-4 h-4 mr-2" />
                    Add
                  </Button>
                </div>
              </div>

              {/* Cost types list */}
              {costTypes.length === 0 ? (
                <p className="text-sm text-slate-500 py-4">No cost types defined yet. Add your first type above.</p>
              ) : (
                <div className="space-y-2">
                  {costTypes.map((type, index) => (
                    <div
                      key={index}
                      className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 rounded-lg border border-slate-200"
                      data-testid={`cost-type-${index}`}
                    >
                      {editingCostTypeIndex === index ? (
                        <div className="flex flex-wrap items-center gap-3 flex-1">
                          <Input
                            value={editingCostTypeValue}
                            onChange={(e) => setEditingCostTypeValue(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && handleSaveEditCostType()}
                            className="flex-1 min-w-[160px]"
                            data-testid={`input-edit-cost-type-${index}`}
                          />
                          <Button size="sm" onClick={handleSaveEditCostType} data-testid={`button-save-edit-cost-type-${index}`}>
                            <Save className="w-4 h-4" />
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => { setEditingCostTypeIndex(null); setEditingCostTypeValue(""); }}>
                            <X className="w-4 h-4" />
                          </Button>
                        </div>
                      ) : (
                        <>
                          <span className="font-medium text-slate-800">{type}</span>
                          <div className="flex items-center gap-2">
                            <Button size="sm" variant="ghost" onClick={() => handleStartEditCostType(index)} data-testid={`button-edit-cost-type-${index}`}>
                              <Edit2 className="w-4 h-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-red-600 hover:text-red-700 hover:bg-red-50"
                              onClick={() => handleRemoveCostType(index)}
                              data-testid={`button-remove-cost-type-${index}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-4 border-t border-slate-200">
                <Button
                  onClick={handleSaveCostTypes}
                  disabled={savingCostTypes}
                  data-testid="button-save-cost-types"
                >
                  {savingCostTypes ? (
                    <>
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4 mr-2" />
                      Save Cost Types
                    </>
                  )}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* CTA Button Configuration Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Settings className="w-5 h-5 text-blue-600" />
              <CardTitle>Event Card CTA Button</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="max-w-2xl space-y-6">
              <p className="text-sm text-slate-600">
                Configure the appearance and label of the call-to-action button displayed on event cards.
              </p>
              
              {/* Button Style Selection */}
              <div className="space-y-3">
                <Label className="text-sm font-medium">Button Style</Label>
                <RadioGroup 
                  value={ctaButtonStyle} 
                  onValueChange={setCtaButtonStyle}
                  className="flex flex-col gap-3"
                >
                  <div className="flex items-center gap-4 p-4 bg-slate-50 rounded-lg border border-slate-200">
                    <RadioGroupItem value="default" id="cta-default" data-testid="radio-cta-default" />
                    <Label htmlFor="cta-default" className="flex-1 cursor-pointer">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium">Default Button</p>
                          <p className="text-sm text-slate-500">Standard solid button with primary color</p>
                        </div>
                        <Button size="sm" className="pointer-events-none">
                          {ctaButtonLabel || 'View Details'}
                        </Button>
                      </div>
                    </Label>
                  </div>
                  <div className="flex items-center gap-4 p-4 bg-slate-50 rounded-lg border border-slate-200">
                    <RadioGroupItem value="gradient" id="cta-gradient" data-testid="radio-cta-gradient" />
                    <Label htmlFor="cta-gradient" className="flex-1 cursor-pointer">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium">Gradient Button</p>
                          <p className="text-sm text-slate-500">Eye-catching gradient with animation</p>
                        </div>
                        <Button 
                          size="sm" 
                          className="pointer-events-none bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 hover:from-indigo-700 hover:via-purple-700 hover:to-pink-700 text-white shadow-lg"
                        >
                          {ctaButtonLabel || 'View Details'}
                        </Button>
                      </div>
                    </Label>
                  </div>
                </RadioGroup>
              </div>
              
              {/* Button Label */}
              <div className="space-y-2">
                <Label htmlFor="cta-label" className="text-sm font-medium">Button Label</Label>
                <Input
                  id="cta-label"
                  value={ctaButtonLabel}
                  onChange={(e) => setCtaButtonLabel(e.target.value)}
                  placeholder="View Details"
                  className="max-w-xs"
                  data-testid="input-cta-label"
                />
                <p className="text-xs text-slate-500">The text displayed on the button (e.g., "View Details", "Learn More", "Register Now")</p>
              </div>
              
              <div className="pt-4 border-t border-slate-200">
                <Button
                  onClick={handleSaveCtaConfig}
                  disabled={savingCtaConfig}
                  data-testid="button-save-cta-config"
                >
                  {savingCtaConfig ? (
                    <>
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4 mr-2" />
                      Save CTA Configuration
                    </>
                  )}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Booking Terms and Conditions Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-600" />
              <CardTitle>Booking Terms and Conditions</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Add terms and conditions that members must accept before confirming an event booking. 
                If left empty, no terms acceptance will be required.
              </p>
              
              <div className="space-y-2">
                <Label className="text-sm font-medium">Terms and Conditions Content</Label>
                <div className="border rounded-md">
                  <ReactQuill
                    value={bookingTerms}
                    onChange={setBookingTerms}
                    placeholder="Enter your booking terms and conditions here..."
                    theme="snow"
                    modules={{
                      toolbar: [
                        [{ 'header': [1, 2, 3, false] }],
                        ['bold', 'italic', 'underline'],
                        [{ 'list': 'ordered'}, { 'list': 'bullet' }],
                        ['link'],
                        ['clean']
                      ]
                    }}
                    style={{ minHeight: '200px' }}
                    data-testid="input-booking-terms"
                  />
                </div>
              </div>
              
              <div className="pt-4 border-t border-slate-200">
                <Button
                  onClick={handleSaveBookingTerms}
                  disabled={savingBookingTerms}
                  data-testid="button-save-booking-terms"
                >
                  {savingBookingTerms ? (
                    <>
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4 mr-2" />
                      Save Terms and Conditions
                    </>
                  )}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Programs Section */}
        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-600" />
              <CardTitle>Code of Conduct</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="space-y-4">
              <p className="text-sm text-slate-600">Set the Code of Conduct for all event bookings.</p>
              <div className="space-y-2">
                <Label>Code of Conduct Content</Label>
                <div className="border rounded-md">
                  <ReactQuill value={codeOfConduct.content}
                    onChange={content => setCodeOfConduct(current => ({ ...current, content }))}
                    placeholder="Enter your Code of Conduct here..." theme="snow"
                    modules={{ toolbar: [[{ header: [1, 2, 3, false] }], ['bold', 'italic', 'underline'], [{ list: 'ordered' }, { list: 'bullet' }], ['link'], ['clean']] }}
                    style={{ minHeight: '200px' }} data-testid="input-code-of-conduct" />
                </div>
              </div>
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="require-code-of-conduct">Require acceptance during event booking</Label>
                <Switch id="require-code-of-conduct" checked={codeOfConduct.required}
                  onCheckedChange={required => setCodeOfConduct(current => ({ ...current, required }))}
                  data-testid="switch-require-code-of-conduct" />
              </div>
              <div className="pt-4 border-t border-slate-200">
                <Button onClick={handleSaveCodeOfConduct} disabled={savingCodeOfConduct || !settingsReady}
                  data-testid="button-save-code-of-conduct">
                  {savingCodeOfConduct ? <RefreshCw className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
                  {savingCodeOfConduct ? 'Saving...' : 'Save Code of Conduct'}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-sm mb-8">
          <CardHeader className="border-b border-slate-200">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Ticket className="w-5 h-5 text-purple-600" />
                <CardTitle>Programs</CardTitle>
              </div>
              <Button
                onClick={() => setCreatingProgram(true)}
                className="bg-purple-600 hover:bg-purple-700"
                data-testid="button-create-program"
              >
                <Plus className="w-4 h-4 mr-2" />
                Create Program
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pt-6">
            {programs.length === 0 ? (
              <p className="text-center text-slate-500 py-8">No active programs found</p>
            ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {programs.map((program) => (
                  <Card key={program.id} className="border-slate-200 shadow-sm hover:shadow-md transition-shadow">
                    {program.image_url && (
                      <div className="h-32 overflow-hidden bg-slate-100">
                        <img 
                          src={program.image_url} 
                          alt={program.name}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <CardHeader className="border-b border-slate-200">
                      <CardTitle className="text-base">{program.name}</CardTitle>
                      {program.description && (
                        <p className="text-sm text-slate-600 line-clamp-2 mt-2">
                          {program.description}
                        </p>
                      )}
                    </CardHeader>
                    <CardContent className="pt-4">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleEditProgram(program)}
                        className="w-full"
                      >
                        <ImageIcon className="w-3 h-3 mr-2" />
                        Edit Program
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Event Edit Dialog */}
      <Dialog open={!!editingEventImage} onOpenChange={(open) => {
        if (!open) {
          setEditingEventImage(null);
          setSelectedImage(null);
          setImagePreview(null);
          setEditingEventDescription("");
          setEditingEventPublicUrl("");
        }
      }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Event Details</DialogTitle>
          </DialogHeader>
          
          {editingEventImage && (
            <div className="space-y-4">
              <div>
                <h3 className="font-semibold text-slate-900 mb-2">{editingEventImage.title}</h3>
                <p className="text-sm text-slate-600">
                  Update the image, description, and public event link
                </p>
              </div>

              {/* Current Image */}
              <div>
                <Label className="text-sm font-medium text-slate-700 mb-2 block">Current Image</Label>
                {editingEventImage.image_url ? (
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <img 
                      src={editingEventImage.image_url} 
                      alt="Current event image"
                      className="w-full h-48 object-cover"
                    />
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-lg p-8 text-center bg-slate-50">
                    <ImageIcon className="w-12 h-12 text-slate-300 mx-auto mb-2" />
                    <p className="text-sm text-slate-500">No image set</p>
                  </div>
                )}
              </div>

              {/* Image Preview */}
              {imagePreview && (
                <div>
                  <Label className="text-sm font-medium text-slate-700 mb-2 block">New Image Preview</Label>
                  <div className="border border-blue-200 rounded-lg overflow-hidden">
                    <img 
                      src={imagePreview} 
                      alt="Preview"
                      className="w-full h-48 object-cover"
                    />
                  </div>
                </div>
              )}

              {/* File Input */}
              <div>
                <Label htmlFor="image-upload" className="text-sm font-medium text-slate-700 mb-2 block">
                  Select New Image (Optional)
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="image-upload"
                    type="file"
                    accept="image/*"
                    onChange={handleImageSelect}
                    className="flex-1"
                  />
                  {selectedImage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setSelectedImage(null);
                        setImagePreview(null);
                      }}
                    >
                      <X className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Description Editor */}
              <div>
                <Label htmlFor="event-description" className="text-sm font-medium text-slate-700 mb-2 block">
                  Event Description
                </Label>
                <Textarea
                  id="event-description"
                  value={editingEventDescription}
                  onChange={(e) => setEditingEventDescription(e.target.value)}
                  placeholder="Enter event description..."
                  rows={6}
                  className="w-full"
                />
                <p className="text-xs text-slate-500 mt-1">
                  This description will override the synced description from Backstage
                </p>
              </div>

              {/* Public Event URL */}
              <div>
                <Label htmlFor="event-public-url" className="text-sm font-medium text-slate-700 mb-2 block">
                  Public Event Page URL
                </Label>
                <Input
                  id="event-public-url"
                  type="url"
                  value={editingEventPublicUrl}
                  onChange={(e) => setEditingEventPublicUrl(e.target.value)}
                  placeholder="https://agcasevents.zohobackstage.eu/event/..."
                  className="w-full"
                />
                <p className="text-xs text-slate-500 mt-1">
                  Paste the public Backstage event link that attendees will use to view event details
                </p>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setEditingEventImage(null);
                setSelectedImage(null);
                setImagePreview(null);
                setEditingEventDescription("");
                setEditingEventPublicUrl("");
              }}
              disabled={uploadingImage}
            >
              Cancel
            </Button>
            <Button
              onClick={handleImageUpload}
              disabled={uploadingImage}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {uploadingImage ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 mr-2" />
                  Save Changes
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Program Edit Dialog */}
      <Dialog open={!!editingProgram} onOpenChange={(open) => {
        if (!open) {
          setEditingProgram(null);
          setSelectedProgramImage(null);
          setProgramImagePreview(null);
          setEditingProgramDescription("");
          setEditingOfferType("none"); // Reset new states
          setEditingBogoLogicType("buy_x_get_y_free");
          setEditingBogoBuyQty("");
          setEditingBogoGetFreeQty("");
          setEditingBulkThreshold("");
          setEditingBulkPercentage("");
        }
      }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Program Details</DialogTitle>
          </DialogHeader>
          
          {editingProgram && (
            <div className="space-y-4">
              <div>
                <h3 className="font-semibold text-slate-900 mb-2">{editingProgram.name}</h3>
                <p className="text-sm text-slate-600">
                  Update the image, description, and offer details for this program
                </p>
              </div>

              {/* Current Image */}
              <div>
                <Label className="text-sm font-medium text-slate-700 mb-2 block">Current Image</Label>
                {editingProgram.image_url ? (
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <img 
                      src={editingProgram.image_url} 
                      alt="Current program image"
                      className="w-full h-48 object-cover"
                    />
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-lg p-8 text-center bg-slate-50">
                    <ImageIcon className="w-12 h-12 text-slate-300 mx-auto mb-2" />
                    <p className="text-sm text-slate-500">No image set</p>
                  </div>
                )}
              </div>

              {/* Image Preview */}
              {programImagePreview && (
                <div>
                  <Label className="text-sm font-medium text-slate-700 mb-2 block">New Image Preview</Label>
                  <div className="border border-blue-200 rounded-lg overflow-hidden">
                    <img 
                      src={programImagePreview} 
                      alt="Preview"
                      className="w-full h-48 object-cover"
                    />
                  </div>
                </div>
              )}

              {/* File Input */}
              <div>
                <Label htmlFor="program-image-upload" className="text-sm font-medium text-slate-700 mb-2 block">
                  Select New Image (Optional)
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="program-image-upload"
                    type="file"
                    accept="image/*"
                    onChange={handleProgramImageSelect}
                    className="flex-1"
                  />
                  {selectedProgramImage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setSelectedProgramImage(null);
                        setProgramImagePreview(null);
                      }}
                    >
                      <X className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Description Editor */}
              <div>
                <Label htmlFor="program-description" className="text-sm font-medium text-slate-700 mb-2 block">
                  Program Description
                </Label>
                <Textarea
                  id="program-description"
                  value={editingProgramDescription}
                  onChange={(e) => setEditingProgramDescription(e.target.value)}
                  placeholder="Enter program description..."
                  rows={6}
                  className="w-full"
                />
                <p className="text-xs text-slate-500 mt-1">
                  This description will be displayed on the program cards
                </p>
              </div>

              {/* Offer Configuration */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-4">
                <div>
                  <Label className="text-sm font-medium text-slate-700 mb-3 block">
                    Offer Type
                  </Label>
                  <RadioGroup value={editingOfferType} onValueChange={setEditingOfferType}>
                    <div className="space-y-3">
                      <div 
                        className={`flex items-start gap-3 p-3 rounded-lg border-2 cursor-pointer transition-colors ${
                          editingOfferType === 'none' 
                            ? 'border-blue-500 bg-blue-50' 
                            : 'border-slate-200 hover:bg-slate-100'
                        }`}
                        onClick={() => setEditingOfferType('none')}
                      >
                        <RadioGroupItem value="none" id="offer-none" className="mt-1" />
                        <div className="flex-1">
                          <Label htmlFor="offer-none" className="font-medium cursor-pointer">No Offer</Label>
                          <p className="text-xs text-slate-600 mt-1">
                            Standard pricing with no discounts
                          </p>
                        </div>
                      </div>

                      <div 
                        className={`flex items-start gap-3 p-3 rounded-lg border-2 cursor-pointer transition-colors ${
                          editingOfferType === 'bogo' 
                            ? 'border-blue-500 bg-blue-50' 
                            : 'border-slate-200 hover:bg-slate-100'
                        }`}
                        onClick={() => setEditingOfferType('bogo')}
                      >
                        <RadioGroupItem value="bogo" id="offer-bogo" className="mt-1" />
                        <div className="flex-1">
                          <Label htmlFor="offer-bogo" className="font-medium cursor-pointer">BOGO (Buy X Get Y Free)</Label>
                          <p className="text-xs text-slate-600 mt-1">
                            Customers receive free tickets with their purchase
                          </p>
                        </div>
                      </div>

                      <div 
                        className={`flex items-start gap-3 p-3 rounded-lg border-2 cursor-pointer transition-colors ${
                          editingOfferType === 'bulk_discount' 
                            ? 'border-blue-500 bg-blue-50' 
                            : 'border-slate-200 hover:bg-slate-100'
                        }`}
                        onClick={() => setEditingOfferType('bulk_discount')}
                      >
                        <RadioGroupItem value="bulk_discount" id="offer-bulk" className="mt-1" />
                        <div className="flex-1">
                          <Label htmlFor="offer-bulk" className="font-medium cursor-pointer">Bulk Discount</Label>
                          <p className="text-xs text-slate-600 mt-1">
                            Percentage discount when buying multiple tickets
                          </p>
                        </div>
                      </div>
                    </div>
                  </RadioGroup>
                </div>

                {/* BOGO Configuration */}
                {editingOfferType === 'bogo' && (
                  <div className="space-y-4 pt-4 border-t border-slate-300">
                    <div>
                      <Label className="text-sm font-medium text-slate-700 mb-2 block">
                        BOGO Configuration
                      </Label>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label htmlFor="bogo-buy-qty" className="text-xs text-slate-600 mb-1 block">
                            Buy Quantity
                          </Label>
                          <Input
                            id="bogo-buy-qty"
                            type="number"
                            min="1"
                            value={editingBogoBuyQty}
                            onChange={(e) => setEditingBogoBuyQty(e.target.value)}
                            placeholder="e.g., 4"
                          />
                        </div>
                        <div>
                          <Label htmlFor="bogo-free-qty" className="text-xs text-slate-600 mb-1 block">
                            Get Free Quantity
                          </Label>
                          <Input
                            id="bogo-free-qty"
                            type="number"
                            min="1"
                            value={editingBogoGetFreeQty}
                            onChange={(e) => setEditingBogoGetFreeQty(e.target.value)}
                            placeholder="e.g., 1"
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <Label className="text-sm font-medium text-slate-700 mb-2 block">
                        BOGO Logic Type
                      </Label>
                      <RadioGroup value={editingBogoLogicType} onValueChange={setEditingBogoLogicType}>
                        <div className="space-y-2">
                          <div className="flex items-start gap-2">
                            <RadioGroupItem value="buy_x_get_y_free" id="logic-legacy" className="mt-1" />
                            <div className="flex-1">
                              <Label htmlFor="logic-legacy" className="text-sm cursor-pointer">
                                Buy X, Get Y Free (Legacy)
                              </Label>
                              <p className="text-xs text-slate-500 mt-0.5">
                                User enters {editingBogoBuyQty || 'X'} &rarr; Receives {editingBogoBuyQty && editingBogoGetFreeQty ? parseInt(editingBogoBuyQty) + parseInt(editingBogoGetFreeQty) : 'X+Y'} &rarr; Pays for {editingBogoBuyQty || 'X'}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-start gap-2">
                            <RadioGroupItem value="enter_total_pay_less" id="logic-new" className="mt-1" />
                            <div className="flex-1">
                              <Label htmlFor="logic-new" className="text-sm cursor-pointer">
                                Enter Total, Pay for Fewer
                              </Label>
                              <p className="text-xs text-slate-500 mt-0.5">
                                User enters {editingBogoBuyQty && editingBogoGetFreeQty ? parseInt(editingBogoBuyQty) + parseInt(editingBogoGetFreeQty) : 'X+Y'} &rarr; Receives {editingBogoBuyQty && editingBogoGetFreeQty ? parseInt(editingBogoBuyQty) + parseInt(editingBogoGetFreeQty) : 'X+Y'} &rarr; Pays for {editingBogoBuyQty || 'X'}
                              </p>
                            </div>
                          </div>
                        </div>
                      </RadioGroup>
                    </div>
                  </div>
                )}

                {/* Bulk Discount Configuration */}
                {editingOfferType === 'bulk_discount' && (
                  <div className="space-y-4 pt-4 border-t border-slate-300">
                    <div>
                      <Label className="text-sm font-medium text-slate-700 mb-2 block">
                        Bulk Discount Configuration
                      </Label>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label htmlFor="bulk-threshold" className="text-xs text-slate-600 mb-1 block">
                            Minimum Tickets
                          </Label>
                          <Input
                            id="bulk-threshold"
                            type="number"
                            min="2"
                            value={editingBulkThreshold}
                            onChange={(e) => setEditingBulkThreshold(e.target.value)}
                            placeholder="e.g., 10"
                          />
                        </div>
                        <div>
                          <Label htmlFor="bulk-percentage" className="text-xs text-slate-600 mb-1 block">
                            Discount %
                          </Label>
                          <Input
                            id="bulk-percentage"
                            type="number"
                            min="0"
                            max="100"
                            step="0.1"
                            value={editingBulkPercentage}
                            onChange={(e) => setEditingBulkPercentage(e.target.value)}
                            placeholder="e.g., 15"
                          />
                        </div>
                      </div>
                      <p className="text-xs text-slate-500 mt-2">
                        {editingBulkThreshold && editingBulkPercentage 
                          ? `Customers buying ${editingBulkThreshold}+ tickets will receive ${editingBulkPercentage}% off`
                          : 'Enter values to see preview'}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setEditingProgram(null);
                setSelectedProgramImage(null);
                setProgramImagePreview(null);
                setEditingProgramDescription("");
                setEditingOfferType("none");
                setEditingBogoLogicType("buy_x_get_y_free");
                setEditingBogoBuyQty("");
                setEditingBogoGetFreeQty("");
                setEditingBulkThreshold("");
                setEditingBulkPercentage("");
              }}
              disabled={uploadingProgram}
            >
              Cancel
            </Button>
            <Button
              onClick={handleProgramUpdate}
              disabled={uploadingProgram}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {uploadingProgram ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 mr-2" />
                  Save Changes
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create Program Dialog */}
      <Dialog open={creatingProgram} onOpenChange={(open) => {
        if (!open) {
          resetCreateProgramForm();
        }
      }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create New Program</DialogTitle>
          </DialogHeader>
          
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="new-program-name" className="text-sm font-medium text-slate-700 mb-2 block">
                  Program Name *
                </Label>
                <Input
                  id="new-program-name"
                  value={newProgramName}
                  onChange={(e) => setNewProgramName(e.target.value)}
                  placeholder="e.g., Annual Conference"
                  data-testid="input-new-program-name"
                />
              </div>
              <div>
                <Label htmlFor="new-program-tag" className="text-sm font-medium text-slate-700 mb-2 block">
                  Program Tag *
                </Label>
                <Input
                  id="new-program-tag"
                  value={newProgramTag}
                  onChange={(e) => setNewProgramTag(e.target.value)}
                  placeholder="e.g., CONF2025"
                  data-testid="input-new-program-tag"
                />
                <p className="text-xs text-slate-500 mt-1">
                  Used to link events to this program
                </p>
              </div>
            </div>

            <div>
              <Label htmlFor="new-program-price" className="text-sm font-medium text-slate-700 mb-2 block">
                Ticket Price (£) *
              </Label>
              <Input
                id="new-program-price"
                type="number"
                min="0"
                step="0.01"
                value={newProgramPrice}
                onChange={(e) => setNewProgramPrice(e.target.value)}
                placeholder="0.00"
                className="w-40"
                data-testid="input-new-program-price"
              />
            </div>

            <div>
              <Label htmlFor="new-program-description" className="text-sm font-medium text-slate-700 mb-2 block">
                Description
              </Label>
              <Textarea
                id="new-program-description"
                value={newProgramDescription}
                onChange={(e) => setNewProgramDescription(e.target.value)}
                placeholder="Enter program description..."
                rows={4}
                className="w-full"
                data-testid="textarea-new-program-description"
              />
            </div>

            <div>
              <Label htmlFor="new-program-image" className="text-sm font-medium text-slate-700 mb-2 block">
                Program Image (Optional)
              </Label>
              {newProgramImagePreview && (
                <div className="mb-2 border border-blue-200 rounded-lg overflow-hidden">
                  <img 
                    src={newProgramImagePreview} 
                    alt="Preview"
                    className="w-full h-32 object-cover"
                  />
                </div>
              )}
              <div className="flex items-center gap-2">
                <Input
                  id="new-program-image"
                  type="file"
                  accept="image/*"
                  onChange={handleNewProgramImageSelect}
                  className="flex-1"
                  data-testid="input-new-program-image"
                />
                {newProgramImage && (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      setNewProgramImage(null);
                      setNewProgramImagePreview(null);
                    }}
                  >
                    <X className="w-4 h-4" />
                  </Button>
                )}
              </div>
            </div>

            {/* Offer Configuration */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-4">
              <div>
                <Label className="text-sm font-medium text-slate-700 mb-3 block">
                  Offer Type
                </Label>
                <RadioGroup value={newOfferType} onValueChange={setNewOfferType}>
                  <div className="space-y-3">
                    <div 
                      className={`flex items-start gap-3 p-3 rounded-lg border-2 cursor-pointer transition-colors ${
                        newOfferType === 'none' 
                          ? 'border-blue-500 bg-blue-50' 
                          : 'border-slate-200 hover:bg-slate-100'
                      }`}
                      onClick={() => setNewOfferType('none')}
                    >
                      <RadioGroupItem value="none" id="new-offer-none" className="mt-1" />
                      <div className="flex-1">
                        <Label htmlFor="new-offer-none" className="font-medium cursor-pointer">No Offer</Label>
                        <p className="text-xs text-slate-600 mt-1">
                          Standard pricing with no discounts
                        </p>
                      </div>
                    </div>

                    <div 
                      className={`flex items-start gap-3 p-3 rounded-lg border-2 cursor-pointer transition-colors ${
                        newOfferType === 'bogo' 
                          ? 'border-blue-500 bg-blue-50' 
                          : 'border-slate-200 hover:bg-slate-100'
                      }`}
                      onClick={() => setNewOfferType('bogo')}
                    >
                      <RadioGroupItem value="bogo" id="new-offer-bogo" className="mt-1" />
                      <div className="flex-1">
                        <Label htmlFor="new-offer-bogo" className="font-medium cursor-pointer">BOGO (Buy X Get Y Free)</Label>
                        <p className="text-xs text-slate-600 mt-1">
                          Customers receive free tickets with their purchase
                        </p>
                      </div>
                    </div>

                    <div 
                      className={`flex items-start gap-3 p-3 rounded-lg border-2 cursor-pointer transition-colors ${
                        newOfferType === 'bulk_discount' 
                          ? 'border-blue-500 bg-blue-50' 
                          : 'border-slate-200 hover:bg-slate-100'
                      }`}
                      onClick={() => setNewOfferType('bulk_discount')}
                    >
                      <RadioGroupItem value="bulk_discount" id="new-offer-bulk" className="mt-1" />
                      <div className="flex-1">
                        <Label htmlFor="new-offer-bulk" className="font-medium cursor-pointer">Bulk Discount</Label>
                        <p className="text-xs text-slate-600 mt-1">
                          Percentage discount when buying multiple tickets
                        </p>
                      </div>
                    </div>
                  </div>
                </RadioGroup>
              </div>

              {/* BOGO Configuration */}
              {newOfferType === 'bogo' && (
                <div className="space-y-4 pt-4 border-t border-slate-300">
                  <div>
                    <Label className="text-sm font-medium text-slate-700 mb-2 block">
                      BOGO Configuration
                    </Label>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label htmlFor="new-bogo-buy-qty" className="text-xs text-slate-600 mb-1 block">
                          Buy Quantity
                        </Label>
                        <Input
                          id="new-bogo-buy-qty"
                          type="number"
                          min="1"
                          value={newBogoBuyQty}
                          onChange={(e) => setNewBogoBuyQty(e.target.value)}
                          placeholder="e.g., 4"
                          data-testid="input-new-bogo-buy-qty"
                        />
                      </div>
                      <div>
                        <Label htmlFor="new-bogo-free-qty" className="text-xs text-slate-600 mb-1 block">
                          Get Free Quantity
                        </Label>
                        <Input
                          id="new-bogo-free-qty"
                          type="number"
                          min="1"
                          value={newBogoGetFreeQty}
                          onChange={(e) => setNewBogoGetFreeQty(e.target.value)}
                          placeholder="e.g., 1"
                          data-testid="input-new-bogo-free-qty"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <Label className="text-sm font-medium text-slate-700 mb-2 block">
                      BOGO Logic Type
                    </Label>
                    <RadioGroup value={newBogoLogicType} onValueChange={setNewBogoLogicType}>
                      <div className="space-y-2">
                        <div className="flex items-start gap-2">
                          <RadioGroupItem value="buy_x_get_y_free" id="new-logic-legacy" className="mt-1" />
                          <div className="flex-1">
                            <Label htmlFor="new-logic-legacy" className="text-sm cursor-pointer">
                              Buy X, Get Y Free (Legacy)
                            </Label>
                            <p className="text-xs text-slate-500 mt-0.5">
                              User enters {newBogoBuyQty || 'X'} &rarr; Receives {newBogoBuyQty && newBogoGetFreeQty ? parseInt(newBogoBuyQty) + parseInt(newBogoGetFreeQty) : 'X+Y'} &rarr; Pays for {newBogoBuyQty || 'X'}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-start gap-2">
                          <RadioGroupItem value="enter_total_pay_less" id="new-logic-new" className="mt-1" />
                          <div className="flex-1">
                            <Label htmlFor="new-logic-new" className="text-sm cursor-pointer">
                              Enter Total, Pay for Fewer
                            </Label>
                            <p className="text-xs text-slate-500 mt-0.5">
                              User enters {newBogoBuyQty && newBogoGetFreeQty ? parseInt(newBogoBuyQty) + parseInt(newBogoGetFreeQty) : 'X+Y'} &rarr; Receives {newBogoBuyQty && newBogoGetFreeQty ? parseInt(newBogoBuyQty) + parseInt(newBogoGetFreeQty) : 'X+Y'} &rarr; Pays for {newBogoBuyQty || 'X'}
                            </p>
                          </div>
                        </div>
                      </div>
                    </RadioGroup>
                  </div>
                </div>
              )}

              {/* Bulk Discount Configuration */}
              {newOfferType === 'bulk_discount' && (
                <div className="space-y-4 pt-4 border-t border-slate-300">
                  <div>
                    <Label className="text-sm font-medium text-slate-700 mb-2 block">
                      Bulk Discount Configuration
                    </Label>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label htmlFor="new-bulk-threshold" className="text-xs text-slate-600 mb-1 block">
                          Minimum Tickets
                        </Label>
                        <Input
                          id="new-bulk-threshold"
                          type="number"
                          min="2"
                          value={newBulkThreshold}
                          onChange={(e) => setNewBulkThreshold(e.target.value)}
                          placeholder="e.g., 10"
                          data-testid="input-new-bulk-threshold"
                        />
                      </div>
                      <div>
                        <Label htmlFor="new-bulk-percentage" className="text-xs text-slate-600 mb-1 block">
                          Discount %
                        </Label>
                        <Input
                          id="new-bulk-percentage"
                          type="number"
                          min="0"
                          max="100"
                          step="0.1"
                          value={newBulkPercentage}
                          onChange={(e) => setNewBulkPercentage(e.target.value)}
                          placeholder="e.g., 15"
                          data-testid="input-new-bulk-percentage"
                        />
                      </div>
                    </div>
                    <p className="text-xs text-slate-500 mt-2">
                      {newBulkThreshold && newBulkPercentage 
                        ? `Customers buying ${newBulkThreshold}+ tickets will receive ${newBulkPercentage}% off`
                        : 'Enter values to see preview'}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={resetCreateProgramForm}
              disabled={savingNewProgram}
            >
              Cancel
            </Button>
            <Button
              onClick={handleCreateProgram}
              disabled={savingNewProgram}
              className="bg-purple-600 hover:bg-purple-700"
              data-testid="button-save-new-program"
            >
              {savingNewProgram ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Creating...
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4 mr-2" />
                  Create Program
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </EventSettingsSaveBoundary>
  );
}
