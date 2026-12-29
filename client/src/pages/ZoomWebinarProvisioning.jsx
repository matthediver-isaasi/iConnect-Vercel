import { useState, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import ReactQuill from 'react-quill';
import 'react-quill/dist/quill.snow.css';
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { AlertTriangle, Video, Plus, Trash2, Calendar, Clock, Users, Link as LinkIcon, ExternalLink, Copy, Check, RefreshCw, AlertCircle, Edit, Save, Mail, User, Eye, EyeOff, Download } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { format, parseISO } from "date-fns";
import { formatInTimeZone, toZonedTime, fromZonedTime } from "date-fns-tz";
import { toast } from "sonner";
import { createPageUrl } from "@/utils";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { base44 } from "@/api/base44Client";
import WebinarDurationFields from "@/components/WebinarDurationFields";
import { isValidWebinarDuration, WEBINAR_DURATION_ERROR } from "@shared/zoomWebinarDuration.js";
import { countRegistrationOff, matchesRegistrationFilter, registrationRequiredOf } from "@/lib/zoomRegistrationSetting";

function looksLikeEmail(value) {
  if (!value || value.includes(' ')) return false;
  const parts = value.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || !domain) return false;
  const dotIndex = domain.indexOf('.');
  if (dotIndex < 1 || dotIndex === domain.length - 1) return false;
  return true;
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    credentials: 'include',
    headers: {
      ...options.headers
    }
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ message: response.statusText }));
    throw new Error(errorData.message || errorData.error || `Request failed: ${response.status}`);
  }
  return response.json();
}

export default function ZoomWebinarProvisioning() {
  const { isFeatureExcluded, isAccessReady } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  const queryClient = useQueryClient();
  
  // Tab state for switching between webinars and meetings
  const [activeTab, setActiveTab] = useState("webinars");
  const [registrationFilter, setRegistrationFilter] = useState("all");
  
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [showDetailsDialog, setShowDetailsDialog] = useState(false);
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [selectedWebinar, setSelectedWebinar] = useState(null);
  const [editingWebinar, setEditingWebinar] = useState(null);
  const [webinarToDelete, setWebinarToDelete] = useState(null);
  const [copiedField, setCopiedField] = useState(null);
  
  // Meeting-specific states
  const [showMeetingCreateDialog, setShowMeetingCreateDialog] = useState(false);
  const [showMeetingDetailsDialog, setShowMeetingDetailsDialog] = useState(false);
  const [showMeetingEditDialog, setShowMeetingEditDialog] = useState(false);
  const [showMeetingDeleteConfirm, setShowMeetingDeleteConfirm] = useState(false);
  const [selectedMeeting, setSelectedMeeting] = useState(null);
  const [editingMeeting, setEditingMeeting] = useState(null);
  const [meetingToDelete, setMeetingToDelete] = useState(null);
  
  const [formData, setFormData] = useState({
    topic: "",
    agenda: "",
    start_date: "",
    start_time: "",
    duration_minutes: 60,
    timezone: "Europe/London",
    registration_required: true,
    host_id: "",
    panelists: [],
    webinar_mode: "standard",
    hub_id: ""
  });

  // Meeting form data (meetings don't have panelists)
  const [meetingFormData, setMeetingFormData] = useState({
    topic: "",
    agenda: "",
    start_date: "",
    start_time: "",
    duration_minutes: 60,
    timezone: "Europe/London",
    registration_required: false,
    participant_video: true,
    host_id: ""
  });
  
  const timezoneOptions = [
    { value: "Europe/London", label: "London (GMT/BST)" },
    { value: "Europe/Dublin", label: "Dublin (GMT/IST)" },
    { value: "Europe/Paris", label: "Paris (CET/CEST)" },
    { value: "Europe/Berlin", label: "Berlin (CET/CEST)" },
    { value: "Europe/Amsterdam", label: "Amsterdam (CET/CEST)" },
    { value: "Europe/Brussels", label: "Brussels (CET/CEST)" },
    { value: "Europe/Madrid", label: "Madrid (CET/CEST)" },
    { value: "Europe/Rome", label: "Rome (CET/CEST)" },
    { value: "Europe/Lisbon", label: "Lisbon (WET/WEST)" },
    { value: "Europe/Athens", label: "Athens (EET/EEST)" },
    { value: "America/New_York", label: "New York (EST/EDT)" },
    { value: "America/Chicago", label: "Chicago (CST/CDT)" },
    { value: "America/Denver", label: "Denver (MST/MDT)" },
    { value: "America/Los_Angeles", label: "Los Angeles (PST/PDT)" },
    { value: "America/Toronto", label: "Toronto (EST/EDT)" },
    { value: "Asia/Dubai", label: "Dubai (GST)" },
    { value: "Asia/Singapore", label: "Singapore (SGT)" },
    { value: "Asia/Hong_Kong", label: "Hong Kong (HKT)" },
    { value: "Asia/Tokyo", label: "Tokyo (JST)" },
    { value: "Australia/Sydney", label: "Sydney (AEST/AEDT)" },
    { value: "Pacific/Auckland", label: "Auckland (NZST/NZDT)" },
    { value: "UTC", label: "UTC (Coordinated Universal Time)" }
  ];
  
  const [newPanelist, setNewPanelist] = useState({ name: "", email: "" });
  
  // Rich text editor configuration
  const quillModules = {
    toolbar: [
      [{ 'header': [1, 2, 3, false] }],
      ['bold', 'italic', 'underline'],
      [{ 'list': 'ordered'}, { 'list': 'bullet' }],
      ['link'],
      ['clean']
    ],
  };
  
  const quillFormats = [
    'header',
    'bold', 'italic', 'underline',
    'list', 'bullet',
    'link'
  ];
  const [conflicts, setConflicts] = useState([]);
  const [checkingConflicts, setCheckingConflicts] = useState(false);
  const isSubmitting = useRef(false);
  
  // States for webinar details (panelists and registrants)
  const [webinarDetails, setWebinarDetails] = useState(null);
  const [registrants, setRegistrants] = useState([]);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [loadingRegistrants, setLoadingRegistrants] = useState(false);
  
  // States for adding panelists/registrants in details modal
  const [detailsPanelist, setDetailsPanelist] = useState({ name: "", email: "" });
  const [detailsRegistrant, setDetailsRegistrant] = useState({ first_name: "", last_name: "", email: "" });

  // Function to download registrants as CSV
  const downloadRegistrantsCSV = () => {
    if (!registrants || registrants.length === 0) {
      toast.error('No registrants to download');
      return;
    }

    // Build CSV content
    const headers = ['First Name', 'Last Name', 'Email', 'Status', 'Registration Time'];
    const rows = registrants.map(r => [
      r.first_name || '',
      r.last_name || '',
      r.email || '',
      r.status || 'Registered',
      r.create_time ? format(parseISO(r.create_time), 'yyyy-MM-dd HH:mm') : ''
    ]);

    // Escape CSV values (handle commas and quotes)
    const escapeCSV = (value) => {
      const str = String(value);
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.map(escapeCSV).join(','))
    ].join('\n');

    // Create and download the file
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    
    // Create filename from webinar topic
    const sanitizedTopic = (selectedWebinar?.topic || 'webinar')
      .replace(/[^a-zA-Z0-9]/g, '_')
      .substring(0, 50);
    const dateStr = format(new Date(), 'yyyy-MM-dd');
    link.download = `${sanitizedTopic}_registrants_${dateStr}.csv`;
    
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    
    toast.success(`Downloaded ${registrants.length} registrant${registrants.length !== 1 ? 's' : ''}`);
  };

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('page_ZoomWebinarProvisioning')) {
        window.location.href = createPageUrl('Events');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  const { data: zoomStatus, isLoading: loadingZoomStatus } = useQuery({
    queryKey: ['/api/zoom/status'],
    queryFn: () => apiRequest('/api/zoom/status'),
    enabled: accessChecked,
    staleTime: 30000
  });

  const { data: webinars = [], isLoading: loadingWebinars, refetch: refetchWebinars } = useQuery({
    queryKey: ['/api/zoom/webinars'],
    queryFn: () => apiRequest('/api/zoom/webinars'),
    enabled: accessChecked && zoomStatus?.connected === true,
    staleTime: 0,
    refetchOnMount: true
  });

  // Query for Zoom meetings
  const { data: meetings = [], isLoading: loadingMeetings, refetch: refetchMeetings } = useQuery({
    queryKey: ['/api/zoom/meetings'],
    queryFn: () => apiRequest('/api/zoom/meetings'),
    enabled: accessChecked && zoomStatus?.connected === true,
    staleTime: 0,
    refetchOnMount: true
  });

  const { data: zoomUsers = [], isLoading: loadingUsers } = useQuery({
    queryKey: ['/api/zoom/users'],
    queryFn: () => apiRequest('/api/zoom/users'),
    enabled: accessChecked && zoomStatus?.connected === true,
    staleTime: 60000
  });

  const { data: zoomHubsData, isLoading: loadingHubs } = useQuery({
    queryKey: ['/api/zoom/hubs'],
    queryFn: async () => {
      const response = await fetch('/api/zoom/hubs', { credentials: 'include' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        return { supported: false, hubs: [], missing_scopes: [], message: data.error || 'Could not load Zoom Events hubs' };
      }
      return data;
    },
    enabled: accessChecked && zoomStatus?.connected === true,
    staleTime: 60000,
    retry: false,
  });

  const isWebinarsPlusMode = formData.webinar_mode === 'webinars_plus';
  const webinarsPlusHubs = zoomHubsData?.hubs || [];
  const webinarsPlusReady = zoomHubsData?.supported === true && webinarsPlusHubs.length > 0;

  // Query for webinar show join link settings
  const { data: joinLinkSettings, refetch: refetchJoinLinkSettings } = useQuery({
    queryKey: ['webinar-join-link-settings'],
    queryFn: async () => {
      const allSettings = await base44.entities.SystemSettings.list();
      const setting = allSettings.find(s => s.setting_key === 'webinar_show_join_link');
      if (setting && setting.setting_value) {
        try {
          return { id: setting.id, settings: JSON.parse(setting.setting_value) };
        } catch {
          return { id: setting.id, settings: {} };
        }
      }
      return { id: null, settings: {} };
    },
    enabled: accessChecked
  });

  // Get show join link status for a webinar
  const getShowJoinLink = (webinarId) => {
    if (!joinLinkSettings?.settings || !webinarId) return false;
    return joinLinkSettings.settings[webinarId] === true;
  };

  // Mutation to save join link settings
  const saveJoinLinkSettingMutation = useMutation({
    mutationFn: async ({ webinarId, showJoinLink }) => {
      const currentSettings = joinLinkSettings?.settings || {};
      const updatedSettings = { ...currentSettings, [webinarId]: showJoinLink };
      const settingsJson = JSON.stringify(updatedSettings);

      if (joinLinkSettings?.id) {
        return await base44.entities.SystemSettings.update(joinLinkSettings.id, {
          setting_value: settingsJson
        });
      } else {
        return await base44.entities.SystemSettings.create({
          setting_key: 'webinar_show_join_link',
          setting_value: settingsJson,
          description: 'Controls whether Zoom join links are visible on event pages'
        });
      }
    },
    onSuccess: () => {
      refetchJoinLinkSettings();
      toast.success('Join link visibility updated');
    },
    onError: (error) => {
      toast.error('Failed to update setting: ' + (error.message || 'Unknown error'));
    }
  });

  const createWebinarMutation = useMutation({
    mutationFn: async (data) => {
      console.log('[CreateWebinar] Starting mutation with data:', data);
      try {
        const response = await apiRequest('/api/zoom/webinars', {
          method: 'POST',
          body: JSON.stringify(data),
          headers: { 'Content-Type': 'application/json' }
        });
        console.log('[CreateWebinar] Success response:', response);
        return response;
      } catch (error) {
        console.error('[CreateWebinar] Error:', error);
        throw error;
      }
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['/api/zoom/webinars'] });
      toast.success('Webinar created successfully');
      setShowCreateDialog(false);
      resetForm();
      if (data.webinar) {
        setSelectedWebinar(data.webinar);
        setShowDetailsDialog(true);
      }
    },
    onError: (error) => {
      toast.error('Failed to create webinar: ' + (error.message || 'Unknown error'));
    }
  });

  const deleteWebinarMutation = useMutation({
    mutationFn: async (id) => {
      return apiRequest(`/api/zoom/webinars/${id}?deleteFromZoom=true`, {
        method: 'DELETE'
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/zoom/webinars'] });
      toast.success('Webinar deprovisioned successfully');
      setShowDetailsDialog(false);
      setSelectedWebinar(null);
    },
    onError: (error) => {
      toast.error('Failed to deprovision webinar: ' + (error.message || 'Unknown error'));
    }
  });

  const updateWebinarMutation = useMutation({
    mutationFn: async ({ id, data }) => {
      return apiRequest(`/api/zoom/webinars/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' }
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/zoom/webinars'] });
      toast.success('Webinar updated successfully');
      setShowEditDialog(false);
      setEditingWebinar(null);
      resetForm();
    },
    onError: (error) => {
      toast.error('Failed to update webinar: ' + (error.message || 'Unknown error'));
    }
  });

  // Add panelist to existing webinar (from details modal)
  const addPanelistMutation = useMutation({
    mutationFn: async ({ webinarId, name, email }) => {
      return apiRequest(`/api/zoom/webinars/${webinarId}/panelists`, {
        method: 'POST',
        body: JSON.stringify({ name, email }),
        headers: { 'Content-Type': 'application/json' }
      });
    },
    onSuccess: () => {
      toast.success('Panelist added successfully');
      setDetailsPanelist({ name: "", email: "" });
      // Invalidate webinar list cache and refresh details
      queryClient.invalidateQueries({ queryKey: ['/api/zoom/webinars'] });
      if (selectedWebinar) {
        fetchWebinarDetails(selectedWebinar.id);
      }
    },
    onError: (error) => {
      toast.error('Failed to add panelist: ' + (error.message || 'Unknown error'));
    }
  });

  // Remove panelist from webinar
  const removePanelistMutation = useMutation({
    mutationFn: async ({ webinarId, panelistId }) => {
      return apiRequest(`/api/zoom/webinars/${webinarId}/panelists/${panelistId}`, {
        method: 'DELETE'
      });
    },
    onSuccess: () => {
      toast.success('Panelist removed successfully');
      // Invalidate webinar list cache and refresh details
      queryClient.invalidateQueries({ queryKey: ['/api/zoom/webinars'] });
      if (selectedWebinar) {
        fetchWebinarDetails(selectedWebinar.id);
      }
    },
    onError: (error) => {
      toast.error('Failed to remove panelist: ' + (error.message || 'Unknown error'));
    }
  });

  // Add registrant to webinar
  const addRegistrantMutation = useMutation({
    mutationFn: async ({ webinarId, first_name, last_name, email }) => {
      return apiRequest(`/api/zoom/webinars/${webinarId}/registrants`, {
        method: 'POST',
        body: JSON.stringify({ first_name, last_name, email }),
        headers: { 'Content-Type': 'application/json' }
      });
    },
    onSuccess: async () => {
      toast.success('Registrant added successfully');
      setDetailsRegistrant({ first_name: "", last_name: "", email: "" });
      // Refresh registrants list from Zoom to get accurate data
      if (selectedWebinar) {
        setLoadingRegistrants(true);
        try {
          const regData = await apiRequest(`/api/zoom/webinars/${selectedWebinar.id}/registrants`);
          setRegistrants(regData.registrants || []);
        } catch (error) {
          console.error('Failed to refresh registrants:', error);
        } finally {
          setLoadingRegistrants(false);
        }
      }
    },
    onError: (error) => {
      toast.error('Failed to add registrant: ' + (error.message || 'Unknown error'));
    }
  });

  const resetForm = () => {
    setFormData({
      topic: "",
      agenda: "",
      start_date: "",
      start_time: "",
      duration_minutes: 60,
      timezone: "Europe/London",
      registration_required: true,
      host_id: "",
      panelists: [],
      webinar_mode: "standard",
      hub_id: ""
    });
    setNewPanelist({ name: "", email: "" });
    setConflicts([]);
  };

  const resetMeetingForm = () => {
    setMeetingFormData({
      topic: "",
      agenda: "",
      start_date: "",
      start_time: "",
      duration_minutes: 60,
      timezone: "Europe/London",
      registration_required: false,
      participant_video: true,
      host_id: ""
    });
  };

  // Meeting mutations
  const createMeetingMutation = useMutation({
    mutationFn: async (data) => {
      return apiRequest('/api/zoom/meetings', {
        method: 'POST',
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' }
      });
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['/api/zoom/meetings'] });
      toast.success('Meeting created successfully');
      setShowMeetingCreateDialog(false);
      resetMeetingForm();
      if (data.meeting) {
        setSelectedMeeting(data.meeting);
        setShowMeetingDetailsDialog(true);
      }
    },
    onError: (error) => {
      toast.error('Failed to create meeting: ' + (error.message || 'Unknown error'));
    }
  });

  const deleteMeetingMutation = useMutation({
    mutationFn: async (id) => {
      return apiRequest(`/api/zoom/meetings/${id}?deleteFromZoom=true`, {
        method: 'DELETE'
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/zoom/meetings'] });
      toast.success('Meeting deprovisioned successfully');
      setShowMeetingDetailsDialog(false);
      setSelectedMeeting(null);
    },
    onError: (error) => {
      toast.error('Failed to deprovision meeting: ' + (error.message || 'Unknown error'));
    }
  });

  const updateMeetingMutation = useMutation({
    mutationFn: async ({ id, data }) => {
      return apiRequest(`/api/zoom/meetings/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' }
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/zoom/meetings'] });
      toast.success('Meeting updated successfully');
      queryClient.invalidateQueries({ queryKey: ['zoom_meeting'] });
      queryClient.invalidateQueries({ queryKey: ['event-zoom-evidence'] });
      setShowMeetingEditDialog(false);
      setEditingMeeting(null);
      resetMeetingForm();
    },
    onError: (error) => {
      toast.error('Failed to update meeting: ' + (error.message || 'Unknown error'));
    }
  });

  const openMeetingDetailsDialog = async (meeting) => {
    setSelectedMeeting(meeting);
    setShowMeetingDetailsDialog(true);
  };

  const openMeetingEditDialog = (meeting) => {
    setEditingMeeting(meeting);
    const meetingTimezone = meeting.timezone || "Europe/London";
    setMeetingFormData({
      topic: meeting.topic || "",
      agenda: meeting.agenda || "",
      start_date: formatInTimeZone(parseISO(meeting.start_time), meetingTimezone, "yyyy-MM-dd"),
      start_time: formatInTimeZone(parseISO(meeting.start_time), meetingTimezone, "HH:mm"),
      duration_minutes: meeting.duration_minutes || 60,
      timezone: meetingTimezone,
      registration_required: meeting.registration_required || false,
      host_id: meeting.zoom_host_id || ""
    });
    setShowMeetingDetailsDialog(false);
    setShowMeetingEditDialog(true);
  };

  const handleMeetingEditSubmit = () => {
    if (!meetingFormData.topic) {
      toast.error('Please enter a meeting topic');
      return;
    }
    if (!meetingFormData.start_date || !meetingFormData.start_time) {
      toast.error('Please select date and time');
      return;
    }
    
    const startTime = new Date(`${meetingFormData.start_date}T${meetingFormData.start_time}`);
    
    if (startTime < new Date()) {
      toast.error('Start time must be in the future');
      return;
    }
    
    const startTimeLocal = `${meetingFormData.start_date}T${meetingFormData.start_time}:00`;
    
    updateMeetingMutation.mutate({
      id: editingMeeting.id,
      data: {
        topic: meetingFormData.topic,
        agenda: meetingFormData.agenda,
        start_time: startTimeLocal,
        duration_minutes: meetingFormData.duration_minutes,
        timezone: meetingFormData.timezone,
        registration_required: meetingFormData.registration_required
      }
    });
  };

  const handleMeetingCreate = () => {
    if (!meetingFormData.topic) {
      toast.error('Please enter a meeting topic');
      return;
    }
    if (!meetingFormData.host_id) {
      toast.error('Please select a host');
      return;
    }
    if (!meetingFormData.start_date || !meetingFormData.start_time) {
      toast.error('Please select date and time');
      return;
    }
    
    const startTime = new Date(`${meetingFormData.start_date}T${meetingFormData.start_time}`);
    
    if (startTime < new Date()) {
      toast.error('Start time must be in the future');
      return;
    }
    
    const startTimeLocal = `${meetingFormData.start_date}T${meetingFormData.start_time}:00`;
    
    createMeetingMutation.mutate({
      topic: meetingFormData.topic,
      agenda: meetingFormData.agenda,
      start_time: startTimeLocal,
      duration_minutes: meetingFormData.duration_minutes,
      timezone: meetingFormData.timezone,
      participant_video: meetingFormData.participant_video,
      registration_required: meetingFormData.registration_required,
      host_id: meetingFormData.host_id || undefined
    });
  };

  const openEditDialog = (webinar) => {
    setEditingWebinar(webinar);
    // Use the webinar's stored timezone for display, not the browser's local timezone
    const webinarTimezone = webinar.timezone || "Europe/London";
    setFormData({
      topic: webinar.topic || "",
      agenda: webinar.agenda || "",
      start_date: formatInTimeZone(parseISO(webinar.start_time), webinarTimezone, "yyyy-MM-dd"),
      start_time: formatInTimeZone(parseISO(webinar.start_time), webinarTimezone, "HH:mm"),
      duration_minutes: webinar.duration_minutes ?? 60,
      timezone: webinarTimezone,
      registration_required: webinar.registration_required || false,
      host_id: webinar.zoom_host_id || "",
      panelists: webinar.panelists || []
    });
    setShowDetailsDialog(false);
    setShowEditDialog(true);
  };

  const handleEditSubmit = () => {
    if (!isValidWebinarDuration(formData.duration_minutes)) {
      toast.error(WEBINAR_DURATION_ERROR);
      return;
    }
    if (!formData.topic) {
      toast.error('Please enter a webinar topic');
      return;
    }
    if (!formData.start_date || !formData.start_time) {
      toast.error('Please select date and time');
      return;
    }
    
    const startTime = new Date(`${formData.start_date}T${formData.start_time}`);
    
    if (startTime < new Date()) {
      toast.error('Start time must be in the future');
      return;
    }
    
    const startTimeLocal = `${formData.start_date}T${formData.start_time}:00`;
    
    updateWebinarMutation.mutate({
      id: editingWebinar.id,
      data: {
        topic: formData.topic,
        agenda: formData.agenda,
        start_time: startTimeLocal,
        duration_minutes: formData.duration_minutes,
        timezone: formData.timezone
      }
    });
  };

  const checkForConflicts = async () => {
    if (!formData.start_date || !formData.start_time || !isValidWebinarDuration(formData.duration_minutes)) return;
    
    setCheckingConflicts(true);
    try {
      // Send time as local time (without UTC conversion) with the selected timezone
      const startTimeLocal = `${formData.start_date}T${formData.start_time}:00`;
      const response = await apiRequest('/api/zoom/check-conflicts', {
        method: 'POST',
        body: JSON.stringify({
          start_time: startTimeLocal,
          duration_minutes: formData.duration_minutes,
          host_id: formData.host_id || undefined,
          timezone: formData.timezone,
          exclude_webinar_id: editingWebinar?.id
        }),
        headers: { 'Content-Type': 'application/json' }
      });
      setConflicts(response.conflicts || []);
    } catch (error) {
      console.error('Conflict check failed:', error);
    } finally {
      setCheckingConflicts(false);
    }
  };

  useEffect(() => {
    if (formData.start_date && formData.start_time) {
      const timer = setTimeout(checkForConflicts, 500);
      return () => clearTimeout(timer);
    }
  }, [formData.start_date, formData.start_time, formData.duration_minutes, formData.host_id, formData.timezone, editingWebinar?.id]);

  const addPanelist = () => {
    if (!newPanelist.name || !newPanelist.email) {
      toast.error('Please enter panelist name and email');
      return;
    }
    if (!looksLikeEmail(newPanelist.email)) {
      toast.error('Please enter a valid email address (e.g. name@example.com)');
      return;
    }
    setFormData(prev => ({
      ...prev,
      panelists: [...prev.panelists, { ...newPanelist }]
    }));
    setNewPanelist({ name: "", email: "" });
  };

  const removePanelist = (index) => {
    setFormData(prev => ({
      ...prev,
      panelists: prev.panelists.filter((_, i) => i !== index)
    }));
  };

  const handleSubmit = () => {
    if (!isValidWebinarDuration(formData.duration_minutes)) {
      toast.error(WEBINAR_DURATION_ERROR);
      return;
    }
    console.log('[CreateWebinar] handleSubmit called, formData:', JSON.stringify(formData));
    console.log('[CreateWebinar] isSubmitting.current:', isSubmitting.current);
    
    // Prevent double invocation (React StrictMode issue)
    if (isSubmitting.current) {
      console.log('[CreateWebinar] Already submitting, skipping');
      return;
    }
    
    console.log('[CreateWebinar] Passed isSubmitting check');
    
    if (!formData.topic) {
      console.log('[CreateWebinar] Failed: no topic');
      toast.error('Please enter a webinar topic');
      return;
    }
    console.log('[CreateWebinar] Passed topic check');
    
    if (formData.webinar_mode === 'webinars_plus') {
      if (!webinarsPlusReady) {
        toast.error(zoomHubsData?.message || 'Zoom Webinars Plus scopes and an active hub are required');
        return;
      }
      if (!formData.hub_id) {
        toast.error('Please select a Zoom Events Hub');
        return;
      }
    } else if (!formData.host_id) {
      console.log('[CreateWebinar] Failed: no host selected');
      toast.error('Please select a host');
      return;
    }
    console.log('[CreateWebinar] Passed host/hub check');
    
    if (!formData.start_date || !formData.start_time) {
      console.log('[CreateWebinar] Failed: no date/time');
      toast.error('Please select date and time');
      return;
    }
    console.log('[CreateWebinar] Passed date/time check');
    
    // Convert the entered time from the SELECTED timezone to UTC for proper comparison
    // This ensures a user in CET entering a London time will compare correctly
    const localDateTimeStr = `${formData.start_date}T${formData.start_time}:00`;
    const startTimeUtc = fromZonedTime(localDateTimeStr, formData.timezone);
    const now = new Date();
    const fiveMinutesAgo = new Date(now.getTime() - 5 * 60 * 1000);
    console.log('[CreateWebinar] Selected timezone:', formData.timezone);
    console.log('[CreateWebinar] Input time (in selected tz):', localDateTimeStr);
    console.log('[CreateWebinar] startTimeUtc:', startTimeUtc.toISOString(), 'now:', now.toISOString());
    
    if (startTimeUtc < fiveMinutesAgo) {
      console.log('[CreateWebinar] Failed: time too far in past');
      toast.error('Start time must be in the future');
      return;
    }
    console.log('[CreateWebinar] Passed future time check');
    
    // Capture form data before any state changes
    const submitData = {
      topic: formData.topic,
      agenda: formData.agenda,
      start_time: `${formData.start_date}T${formData.start_time}:00`,
      duration_minutes: formData.duration_minutes,
      timezone: formData.timezone,
      registration_required: formData.webinar_mode === 'webinars_plus' ? true : formData.registration_required,
      host_id: formData.host_id || undefined,
      panelists: formData.webinar_mode === 'webinars_plus' ? [] : [...formData.panelists],
      webinar_mode: formData.webinar_mode,
      hub_id: formData.webinar_mode === 'webinars_plus' ? formData.hub_id : undefined,
    };
    
    console.log('[CreateWebinar] About to call mutation.mutate() with data:', JSON.stringify(submitData));
    isSubmitting.current = true;
    
    try {
      createWebinarMutation.mutate(submitData, {
        onSettled: () => {
          console.log('[CreateWebinar] onSettled called');
          isSubmitting.current = false;
        }
      });
      console.log('[CreateWebinar] mutation.mutate() called successfully');
    } catch (e) {
      console.error('[CreateWebinar] Error calling mutate:', e);
      isSubmitting.current = false;
    }
  };

  const copyToClipboard = (text, field) => {
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    toast.success('Copied to clipboard');
    setTimeout(() => setCopiedField(null), 2000);
  };

  // Fetch webinar details (with panelists) and registrants when opening details dialog
  const fetchWebinarDetails = async (webinarId) => {
    setLoadingDetails(true);
    setLoadingRegistrants(true);
    setWebinarDetails(null);
    setRegistrants([]);
    
    try {
      // Fetch webinar details with panelists
      const details = await apiRequest(`/api/zoom/webinars/${webinarId}`);
      setWebinarDetails(details);
    } catch (error) {
      console.error('Failed to fetch webinar details:', error);
      toast.error('Failed to load panelist details');
    } finally {
      setLoadingDetails(false);
    }
    
    try {
      // Fetch registrants from Zoom
      const regData = await apiRequest(`/api/zoom/webinars/${webinarId}/registrants`);
      setRegistrants(regData.registrants || []);
    } catch (error) {
      console.error('Failed to fetch registrants:', error);
      toast.error('Failed to load registrant list');
    } finally {
      setLoadingRegistrants(false);
    }
  };

  const openDetailsDialog = (webinar) => {
    setSelectedWebinar(webinar);
    setShowDetailsDialog(true);
    setDetailsPanelist({ name: "", email: "" });
    setDetailsRegistrant({ first_name: "", last_name: "", email: "" });
    fetchWebinarDetails(webinar.id);
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'scheduled':
        return <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200">Scheduled</Badge>;
      case 'started':
        return <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200">In Progress</Badge>;
      case 'ended':
        return <Badge variant="outline" className="bg-gray-50 text-gray-700 border-gray-200">Ended</Badge>;
      case 'cancelled':
        return <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200">Cancelled</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const formatWebinarDate = (dateStr, timezone = "Europe/London") => {
    try {
      return formatInTimeZone(parseISO(dateStr), timezone, "EEE, d MMM yyyy 'at' HH:mm");
    } catch {
      return dateStr;
    }
  };

  const isPlusWebinar = (webinar) => Boolean(
    webinar && (webinar.webinar_mode === 'webinars_plus' || webinar.zoom_events_event_id)
  );

  const webinarTypeBadge = (webinar) => {
    if (isPlusWebinar(webinar)) {
      return (
        <Badge
          variant="outline"
          className="bg-indigo-50 text-indigo-700 border-indigo-200 text-xs"
          data-testid={`badge-webinars-plus-${webinar.id}`}
        >
          Webinars Plus
        </Badge>
      );
    }
    return (
      <Badge
        variant="outline"
        className="bg-slate-50 text-slate-700 border-slate-200 text-xs"
        data-testid={`badge-webinar-standard-${webinar.id}`}
      >
        Standard
      </Badge>
    );
  };

  const registrationBadge = (item) => {
    const required = registrationRequiredOf(item);
    if (required === null) return null;
    return required
      ? <Badge variant="outline" className="border-green-300 text-green-700" data-testid={`badge-registration-required-${item.id}`}>Registration Required</Badge>
      : <Badge variant="outline" className="border-amber-400 text-amber-700" title="Zoom will not report most attendees' emails, so attendance cannot be matched to bookings automatically" data-testid={`badge-registration-off-${item.id}`}>Registration Off</Badge>;
  };
  const byRegistration = item => matchesRegistrationFilter(item, registrationFilter);

  const upcomingWebinars = webinars.filter(w => 
    w.status !== 'cancelled' && new Date(w.start_time) > new Date()
  );
  const pastWebinars = webinars.filter(w => 
    w.status !== 'cancelled' && new Date(w.start_time) <= new Date()
  );
  const cancelledWebinars = webinars.filter(w => w.status === 'cancelled');

  // Meeting lists
  const upcomingMeetings = meetings.filter(m => 
    m.status !== 'cancelled' && new Date(m.start_time) > new Date()
  );
  const pastMeetings = meetings.filter(m => 
    m.status !== 'cancelled' && new Date(m.start_time) <= new Date()
  );

  // Check if a webinar has conflicts with other upcoming webinars
  const getWebinarConflicts = (webinar) => {
    const webinarStart = new Date(webinar.start_time);
    const webinarEnd = new Date(webinarStart.getTime() + webinar.duration_minutes * 60 * 1000);
    
    return upcomingWebinars.filter(other => {
      if (other.id === webinar.id) return false;
      
      const otherStart = new Date(other.start_time);
      const otherEnd = new Date(otherStart.getTime() + other.duration_minutes * 60 * 1000);
      
      // Check for overlap: webinar starts before other ends AND webinar ends after other starts
      return webinarStart < otherEnd && webinarEnd > otherStart;
    });
  };

  if (!accessChecked || loadingZoomStatus) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <div className="animate-pulse text-slate-600">Loading...</div>
      </div>
    );
  }

  if (zoomStatus && !zoomStatus.connected) {
    return (
      <div className="min-h-screen p-4 md:p-8">
        <div className="max-w-2xl mx-auto mt-16">
          <Card>
            <CardHeader className="text-center">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-warning/10">
                <AlertCircle className="h-6 w-6 text-warning" />
              </div>
              <CardTitle data-testid="text-zoom-not-configured">Zoom Not Configured</CardTitle>
              <CardDescription>
                Your organisation does not have Zoom credentials set up yet. To use Zoom webinars and meetings, an administrator needs to configure Zoom integration credentials.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-center">
              <Button
                variant="default"
                onClick={() => window.location.href = '/admin/integrations'}
                data-testid="button-go-to-integrations"
              >
                Go to Admin Integrations
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen p-4 md:p-8">
      <div className="max-w-7xl mx-auto" data-testid="zoom-webinar-page">
      <div className="flex items-center justify-between mb-6 max-lg:flex-wrap max-lg:gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900" data-testid="text-page-title">Zoom Provisioning</h1>
          <p className="text-slate-600 mt-1">Create and manage Zoom webinars and meetings for events</p>
        </div>
      </div>

      {/* Tab navigation for Webinars vs Meetings */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="mb-6">
        <div className="flex items-center justify-between">
          <TabsList>
            <TabsTrigger value="webinars" data-testid="tab-webinars">
              <Video className="w-4 h-4 mr-2" />
              Webinars ({webinars.filter(w => w.status !== 'cancelled').length})
            </TabsTrigger>
            <TabsTrigger value="meetings" data-testid="tab-meetings">
              <Users className="w-4 h-4 mr-2" />
              Meetings ({meetings.filter(m => m.status !== 'cancelled').length})
            </TabsTrigger>
          </TabsList>
          <div className="flex gap-2">
            {activeTab === "webinars" ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => refetchWebinars()}
                  data-testid="button-refresh-webinars"
                >
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Refresh
                </Button>
                <Button
                  onClick={() => {
                    resetForm();
                    setShowCreateDialog(true);
                  }}
                  className="bg-warning hover:bg-warning/90 text-warning-foreground"
                  data-testid="button-create-webinar"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  Create Webinar
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="outline"
                  onClick={() => refetchMeetings()}
                  data-testid="button-refresh-meetings"
                >
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Refresh
                </Button>
                <Button
                  onClick={() => {
                    resetMeetingForm();
                    setShowMeetingCreateDialog(true);
                  }}
                  className="bg-warning hover:bg-warning/90 text-warning-foreground"
                  data-testid="button-create-meeting"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  Create Meeting
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3" data-testid="registration-filter-bar">
          <Label htmlFor="registration-filter" className="text-sm text-slate-600">Registration</Label>
          <Select value={registrationFilter} onValueChange={setRegistrationFilter}>
            <SelectTrigger id="registration-filter" className="w-48" data-testid="select-registration-filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="required">Registration Required</SelectItem>
              <SelectItem value="off">Registration Off</SelectItem>
            </SelectContent>
          </Select>
          {(() => {
            const upcoming = activeTab === "webinars" ? upcomingWebinars : upcomingMeetings;
            const off = countRegistrationOff(upcoming);
            return off > 0 ? (
              <span className="text-sm text-amber-700" data-testid="text-registration-off-count">
                {off} upcoming {activeTab === "webinars" ? "webinar" : "meeting"}{off === 1 ? "" : "s"} with registration off: attendance cannot be matched to bookings automatically.
              </span>
            ) : null;
          })()}
        </div>

        {/* Webinars Tab Content */}
        <TabsContent value="webinars" className="mt-4">

      {upcomingWebinars.length > 0 && (
        <Card className="mb-6" data-testid="card-upcoming-webinars">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Calendar className="w-5 h-5 text-blue-600" />
              Upcoming Webinars ({upcomingWebinars.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {upcomingWebinars.filter(byRegistration).map(webinar => {
                const webinarConflicts = getWebinarConflicts(webinar);
                const hasConflict = webinarConflicts.length > 0;
                
                return (
                  <div 
                    key={webinar.id}
                    className={`flex items-center justify-between p-4 border rounded-lg hover:bg-slate-50 cursor-pointer transition-colors ${hasConflict ? 'border-warning/30 bg-warning/30' : ''}`}
                    onClick={() => openDetailsDialog(webinar)}
                    data-testid={`webinar-row-${webinar.id}`}
                  >
                    <div className="flex items-center gap-4">
                      <div className={`p-2 rounded-lg ${hasConflict ? 'bg-warning/10' : 'bg-blue-50'}`}>
                        <Video className={`w-5 h-5 ${hasConflict ? 'text-warning' : 'text-blue-600'}`} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-medium text-slate-900">{webinar.topic}</p>
                          {webinarTypeBadge(webinar)}
                          {hasConflict && (
                            <div className="group relative">
                              <AlertTriangle className="w-4 h-4 text-warning" />
                              <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block z-50">
                                <div className="bg-slate-900 text-white text-xs rounded-lg px-3 py-2 whitespace-nowrap shadow-lg">
                                  <p className="font-medium mb-1">Scheduling overlap with:</p>
                                  {webinarConflicts.map(c => (
                                    <p key={c.id} className="text-slate-300">• {c.topic}</p>
                                  ))}
                                </div>
                                <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-slate-900"></div>
                              </div>
                            </div>
                          )}
                        </div>
                        <p className="text-sm text-slate-500">{formatWebinarDate(webinar.start_time, webinar.timezone)}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm text-slate-500">{webinar.duration_minutes} min</span>
                      {hasConflict && (
                        <Badge variant="outline" className="bg-warning/10 text-warning border-warning/30">
                          Overlap
                        </Badge>
                      )}
                      {registrationBadge(webinar)}
                      {getStatusBadge(webinar.status)}
                      {webinar.status !== 'cancelled' && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700"
                          onClick={(e) => {
                            e.stopPropagation();
                            setWebinarToDelete(webinar);
                            setShowDeleteConfirm(true);
                          }}
                          disabled={deleteWebinarMutation.isPending}
                          data-testid={`button-deprovision-webinar-${webinar.id}`}
                        >
                          <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                          Deprovision
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {pastWebinars.length > 0 && (
        <Card className="mb-6" data-testid="card-past-webinars">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2 text-slate-600">
              <Clock className="w-5 h-5" />
              Past Webinars ({pastWebinars.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {pastWebinars.filter(byRegistration).slice(0, 5).map(webinar => (
                <div 
                  key={webinar.id}
                  className="flex items-center justify-between p-4 border rounded-lg hover:bg-slate-50 cursor-pointer transition-colors opacity-75"
                  onClick={() => openDetailsDialog(webinar)}
                  data-testid={`webinar-past-row-${webinar.id}`}
                >
                  <div className="flex items-center gap-4">
                    <div className="p-2 bg-slate-100 rounded-lg">
                      <Video className="w-5 h-5 text-slate-500" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-slate-700">{webinar.topic}</p>
                        {webinarTypeBadge(webinar)}
                      </div>
                      <p className="text-sm text-slate-500">{formatWebinarDate(webinar.start_time, webinar.timezone)}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm text-slate-500">{webinar.duration_minutes} min</span>
                    {getStatusBadge(webinar.status)}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {loadingWebinars && (
        <div className="flex items-center justify-center py-12">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-warning"></div>
        </div>
      )}

      {!loadingWebinars && webinars.length === 0 && (
        <Card className="text-center py-12">
          <CardContent>
            <Video className="w-12 h-12 text-slate-300 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-slate-900 mb-2">No webinars yet</h3>
            <p className="text-slate-500 mb-4">Create your first Zoom webinar to get started</p>
            <Button
              onClick={() => {
                resetForm();
                setShowCreateDialog(true);
              }}
              className="bg-warning hover:bg-warning/90 text-warning-foreground"
              data-testid="button-create-first-webinar"
            >
              <Plus className="w-4 h-4 mr-2" />
              Create Webinar
            </Button>
          </CardContent>
        </Card>
      )}

        </TabsContent>

        {/* Meetings Tab Content */}
        <TabsContent value="meetings" className="mt-4">
          {upcomingMeetings.length > 0 && (
            <Card className="mb-6" data-testid="card-upcoming-meetings">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-blue-600" />
                  Upcoming Meetings ({upcomingMeetings.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {upcomingMeetings.filter(byRegistration).map(meeting => (
                    <div 
                      key={meeting.id}
                      className="flex items-center justify-between p-4 border rounded-lg hover:bg-slate-50 cursor-pointer transition-colors"
                      onClick={() => openMeetingDetailsDialog(meeting)}
                      data-testid={`meeting-row-${meeting.id}`}
                    >
                      <div className="flex items-center gap-4">
                        <div className="p-2 rounded-lg bg-green-50">
                          <Users className="w-5 h-5 text-green-600" />
                        </div>
                        <div>
                          <p className="font-medium text-slate-900">{meeting.topic}</p>
                          <p className="text-sm text-slate-500">{formatWebinarDate(meeting.start_time, meeting.timezone)}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-sm text-slate-500">{meeting.duration_minutes} min</span>
                        {registrationBadge(meeting)}
                        {getStatusBadge(meeting.status)}
                        {meeting.status !== 'cancelled' && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMeetingToDelete(meeting);
                              setShowMeetingDeleteConfirm(true);
                            }}
                            disabled={deleteMeetingMutation.isPending}
                            data-testid={`button-deprovision-meeting-${meeting.id}`}
                          >
                            <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                            Deprovision
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {pastMeetings.length > 0 && (
            <Card className="mb-6" data-testid="card-past-meetings">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2 text-slate-600">
                  <Clock className="w-5 h-5" />
                  Past Meetings ({pastMeetings.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {pastMeetings.filter(byRegistration).slice(0, 5).map(meeting => (
                    <div 
                      key={meeting.id}
                      className="flex items-center justify-between p-4 border rounded-lg hover:bg-slate-50 cursor-pointer transition-colors opacity-75"
                      onClick={() => openMeetingDetailsDialog(meeting)}
                      data-testid={`meeting-past-row-${meeting.id}`}
                    >
                      <div className="flex items-center gap-4">
                        <div className="p-2 bg-slate-100 rounded-lg">
                          <Users className="w-5 h-5 text-slate-500" />
                        </div>
                        <div>
                          <p className="font-medium text-slate-700">{meeting.topic}</p>
                          <p className="text-sm text-slate-500">{formatWebinarDate(meeting.start_time, meeting.timezone)}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-sm text-slate-500">{meeting.duration_minutes} min</span>
                        {registrationBadge(meeting)}
                        {getStatusBadge(meeting.status)}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {loadingMeetings && (
            <div className="flex items-center justify-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-warning"></div>
            </div>
          )}

          {!loadingMeetings && meetings.length === 0 && (
            <Card className="text-center py-12">
              <CardContent>
                <Users className="w-12 h-12 text-slate-300 mx-auto mb-4" />
                <h3 className="text-lg font-medium text-slate-900 mb-2">No meetings yet</h3>
                <p className="text-slate-500 mb-4">Create your first Zoom meeting to get started</p>
                <Button
                  onClick={() => {
                    resetMeetingForm();
                    setShowMeetingCreateDialog(true);
                  }}
                  className="bg-warning hover:bg-warning/90 text-warning-foreground"
                  data-testid="button-create-first-meeting"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  Create Meeting
                </Button>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Video className="w-5 h-5" />
              Create Zoom Webinar
            </DialogTitle>
            <DialogDescription>
              Schedule a new Zoom webinar with panelists
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6 py-4">
            <div className="space-y-2">
              <Label htmlFor="webinar_mode">Webinar Type</Label>
              <Select
                value={formData.webinar_mode}
                onValueChange={(value) => setFormData(prev => ({
                  ...prev,
                  webinar_mode: value,
                  registration_required: value === 'webinars_plus' ? true : prev.registration_required,
                  hub_id: value === 'webinars_plus' && !prev.hub_id && webinarsPlusHubs[0]?.hub_id
                    ? webinarsPlusHubs[0].hub_id
                    : prev.hub_id,
                }))}
              >
                <SelectTrigger data-testid="select-webinar-mode">
                  <SelectValue placeholder="Select webinar type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">Standard Zoom Webinar</SelectItem>
                  <SelectItem value="webinars_plus">Zoom Webinars Plus (Single-Session Hub Event)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {isWebinarsPlusMode && (
              <div className="space-y-2">
                <Label htmlFor="hub_id">Zoom Events Hub *</Label>
                {loadingHubs ? (
                  <p className="text-sm text-slate-500">Checking Zoom Webinars Plus hubs...</p>
                ) : webinarsPlusReady ? (
                  <Select
                    value={formData.hub_id || ""}
                    onValueChange={(value) => setFormData(prev => ({ ...prev, hub_id: value }))}
                  >
                    <SelectTrigger data-testid="select-zoom-hub">
                      <SelectValue placeholder="Select a Zoom Events Hub" />
                    </SelectTrigger>
                    <SelectContent>
                      {webinarsPlusHubs.map(hub => (
                        <SelectItem key={hub.hub_id} value={hub.hub_id}>
                          {hub.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-sm text-amber-900" data-testid="webinars-plus-scope-warning">
                    <p className="font-medium">Zoom Webinars Plus is not ready on this Zoom connection</p>
                    <p className="text-xs mt-1 text-amber-800">
                      {zoomHubsData?.message || 'Enable the Zoom Events scopes on your Zoom Server-to-Server OAuth app and ensure at least one active Hub exists.'}
                    </p>
                    {zoomHubsData?.missing_scopes?.length > 0 && (
                      <p className="text-[11px] font-mono mt-1.5 text-amber-800 break-all">
                        Missing scopes: {zoomHubsData.missing_scopes.join(', ')}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="topic">Webinar Topic *</Label>
              <Input
                id="topic"
                value={formData.topic}
                onChange={(e) => setFormData(prev => ({ ...prev, topic: e.target.value }))}
                placeholder="Enter webinar topic"
                data-testid="input-topic"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="agenda">Description</Label>
              <div className="border rounded-md">
                <ReactQuill
                  id="agenda"
                  theme="snow"
                  value={formData.agenda}
                  onChange={(value) => setFormData(prev => ({ ...prev, agenda: value }))}
                  modules={quillModules}
                  formats={quillFormats}
                  placeholder="Enter webinar description (optional)"
                  className="bg-white"
                  data-testid="input-agenda"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="start_date">Date *</Label>
                <Input
                  id="start_date"
                  type="date"
                  value={formData.start_date}
                  onChange={(e) => setFormData(prev => ({ ...prev, start_date: e.target.value }))}
                  min={new Date().toISOString().split('T')[0]}
                  data-testid="input-start-date"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="start_time">Time *</Label>
                <Input
                  id="start_time"
                  type="time"
                  value={formData.start_time}
                  onChange={(e) => setFormData(prev => ({ ...prev, start_time: e.target.value }))}
                  data-testid="input-start-time"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="timezone">Timezone</Label>
              <Select
                value={formData.timezone}
                onValueChange={(value) => setFormData(prev => ({ ...prev, timezone: value }))}
              >
                <SelectTrigger data-testid="select-timezone">
                  <SelectValue placeholder="Select timezone" />
                </SelectTrigger>
                <SelectContent>
                  {timezoneOptions.map(tz => (
                    <SelectItem key={tz.value} value={tz.value}>
                      {tz.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className={isWebinarsPlusMode ? "grid grid-cols-1 gap-4" : "grid grid-cols-2 gap-4"}>
              {showCreateDialog && (
                <WebinarDurationFields
                  id="duration"
                  durationMinutes={formData.duration_minutes}
                  onChange={(duration_minutes) => setFormData(prev => ({ ...prev, duration_minutes }))}
                />
              )}
              {!isWebinarsPlusMode && (
                <div className="space-y-2">
                  <Label htmlFor="host">Host</Label>
                  <Select
                    value={formData.host_id || ""}
                    onValueChange={(value) => setFormData(prev => ({ ...prev, host_id: value }))}
                  >
                    <SelectTrigger data-testid="select-host">
                      <SelectValue placeholder="Select a host" />
                    </SelectTrigger>
                    <SelectContent>
                      {zoomUsers.map(user => (
                        <SelectItem key={user.id} value={user.id}>
                          {user.first_name} {user.last_name} ({user.email})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {conflicts.length > 0 && (
              <div className="p-4 bg-warning/10 border border-warning/30 rounded-lg" data-testid="conflict-warning">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-warning flex-shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="font-medium text-warning">Scheduling Conflict Detected</p>
                    <p className="text-sm text-warning mt-1">
                      The following {conflicts.length === 1 ? 'webinar overlaps' : 'webinars overlap'} with your selected time slot:
                    </p>
                    <div className="mt-3 space-y-2">
                      {conflicts.map(c => {
                        const startTime = parseISO(c.start_time);
                        const endTime = new Date(startTime.getTime() + c.duration_minutes * 60 * 1000);
                        return (
                          <div key={c.id} className="p-3 bg-white/60 border border-warning/30 rounded-md">
                            <p className="font-medium text-warning">{c.topic}</p>
                            <div className="flex items-center gap-4 mt-1 text-sm text-warning">
                              <span className="flex items-center gap-1">
                                <Calendar className="w-3.5 h-3.5" />
                                {format(startTime, "EEE, d MMM yyyy")}
                              </span>
                              <span className="flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5" />
                                {format(startTime, "HH:mm")} - {format(endTime, "HH:mm")}
                              </span>
                              <span>({c.duration_minutes} min)</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <p className="text-xs text-warning mt-3">
                      You can still create this webinar despite the overlap. Zoom allows multiple webinars at the same time.
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between p-4 bg-slate-50 rounded-lg">
              <div>
                <Label htmlFor="registration" className="font-medium">Require Registration</Label>
                <p className="text-sm text-slate-500">
                  {isWebinarsPlusMode
                    ? 'Always enabled for Zoom Webinars Plus ticket registration'
                    : 'Attendees must register before joining'}
                </p>
              </div>
              <Switch
                id="registration"
                checked={isWebinarsPlusMode ? true : formData.registration_required}
                disabled={isWebinarsPlusMode}
                onCheckedChange={(checked) => setFormData(prev => ({ ...prev, registration_required: checked }))}
                data-testid="switch-registration"
              />
            </div>

            {!isWebinarsPlusMode && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <Label className="font-medium">Panelists</Label>
                <span className="text-sm text-slate-500">{formData.panelists.length} added</span>
              </div>
              
              <div className="flex gap-2">
                <Input
                  placeholder="Name"
                  value={newPanelist.name}
                  onChange={(e) => setNewPanelist(prev => ({ ...prev, name: e.target.value }))}
                  className="flex-1"
                  data-testid="input-panelist-name"
                />
                <Input
                  placeholder="Email"
                  type="email"
                  value={newPanelist.email}
                  onChange={(e) => setNewPanelist(prev => ({ ...prev, email: e.target.value }))}
                  className="flex-1"
                  data-testid="input-panelist-email"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={addPanelist}
                  data-testid="button-add-panelist"
                >
                  <Plus className="w-4 h-4" />
                </Button>
              </div>

              {formData.panelists.length > 0 && (
                <div className="space-y-2">
                  {formData.panelists.map((p, idx) => (
                    <div key={idx} className="flex items-center justify-between p-3 bg-white border rounded-lg">
                      <div className="flex items-center gap-3">
                        <Users className="w-4 h-4 text-slate-400" />
                        <div>
                          <p className="font-medium text-sm">{p.name}</p>
                          <p className="text-xs text-slate-500">{p.email}</p>
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => removePanelist(idx)}
                        data-testid={`button-remove-panelist-${idx}`}
                      >
                        <Trash2 className="w-4 h-4 text-red-500" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            )}
          </div>

          <DialogFooter className="flex-col sm:flex-row gap-2">
            {conflicts.length > 0 && !createWebinarMutation.isPending && (
              <p className="text-xs text-warning sm:mr-auto flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                Overlaps with {conflicts.length} existing {conflicts.length === 1 ? 'webinar' : 'webinars'}
              </p>
            )}
            <Button
              variant="outline"
              onClick={() => setShowCreateDialog(false)}
              data-testid="button-cancel-create"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={
                createWebinarMutation.isPending
                || !formData.topic
                || !formData.start_date
                || !formData.start_time
                || (isWebinarsPlusMode && (!webinarsPlusReady || !formData.hub_id))
              }
              className={conflicts.length > 0 ? "bg-warning hover:bg-warning/90 text-warning-foreground" : "bg-warning hover:bg-warning/90 text-warning-foreground"}
              data-testid="button-submit-webinar"
            >
              {createWebinarMutation.isPending ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Creating...
                </>
              ) : conflicts.length > 0 ? (
                <>
                  <AlertTriangle className="w-4 h-4 mr-2" />
                  Create Anyway
                </>
              ) : (
                <>
                  <Video className="w-4 h-4 mr-2" />
                  Create Webinar
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showDetailsDialog} onOpenChange={setShowDetailsDialog}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Video className="w-5 h-5" />
              Webinar Details
            </DialogTitle>
            <DialogDescription>
              View webinar information, panelists, and registered attendees
            </DialogDescription>
          </DialogHeader>

          {selectedWebinar && (
            <Tabs defaultValue="info" className="flex-1">
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="info" data-testid="tab-webinar-info">
                  Info
                </TabsTrigger>
                <TabsTrigger value="panelists" data-testid="tab-webinar-panelists">
                  Panelists {webinarDetails?.panelists?.length > 0 && `(${webinarDetails.panelists.length})`}
                </TabsTrigger>
                <TabsTrigger value="registrants" data-testid="tab-webinar-registrants">
                  Registrants {registrants.length > 0 && `(${registrants.length})`}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="info" className="mt-4">
                <div className="space-y-6">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-semibold text-lg text-slate-900" data-testid="text-webinar-topic">
                        {selectedWebinar.topic}
                      </h3>
                      {webinarTypeBadge(selectedWebinar)}
                    </div>
                    {selectedWebinar.agenda && (
                      <p className="text-slate-600 mt-1">{selectedWebinar.agenda}</p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-sm text-slate-500">Date & Time</p>
                      <p className="font-medium">{formatWebinarDate(selectedWebinar.start_time, selectedWebinar.timezone)}</p>
                    </div>
                    <div>
                      <p className="text-sm text-slate-500">Duration</p>
                      <p className="font-medium">{selectedWebinar.duration_minutes} minutes</p>
                    </div>
                  </div>

                  <div>
                    <p className="text-sm text-slate-500 mb-1">Status</p>
                    {getStatusBadge(selectedWebinar.status)}
                  </div>

                  {selectedWebinar.join_url && (
                    <div className="space-y-2">
                      <p className="text-sm text-slate-500">Join URL</p>
                      <div className="flex items-center gap-2">
                        <Input
                          value={selectedWebinar.join_url}
                          readOnly
                          className="text-sm"
                          data-testid="input-join-url"
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => copyToClipboard(selectedWebinar.join_url, 'join')}
                          data-testid="button-copy-join-url"
                        >
                          {copiedField === 'join' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => window.open(selectedWebinar.join_url, '_blank')}
                          data-testid="button-open-join-url"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Show Join Link Toggle */}
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        {getShowJoinLink(selectedWebinar.id) ? (
                          <Eye className="w-5 h-5 text-green-600" />
                        ) : (
                          <EyeOff className="w-5 h-5 text-slate-400" />
                        )}
                        <div>
                          <p className="font-medium text-slate-900">Show Join Link on Events</p>
                          <p className="text-sm text-slate-600">
                            {getShowJoinLink(selectedWebinar.id) 
                              ? "Join link will be visible to members on event pages" 
                              : "Join link is hidden - members must register to receive it"}
                          </p>
                        </div>
                      </div>
                      <Switch
                        checked={getShowJoinLink(selectedWebinar.id)}
                        onCheckedChange={(checked) => {
                          saveJoinLinkSettingMutation.mutate({
                            webinarId: selectedWebinar.id,
                            showJoinLink: checked
                          });
                        }}
                        disabled={saveJoinLinkSettingMutation.isPending}
                        data-testid="switch-show-join-link"
                      />
                    </div>
                  </div>

                  {selectedWebinar.registration_url && (
                    <div className="space-y-2">
                      <p className="text-sm text-slate-500">Registration URL</p>
                      <div className="flex items-center gap-2">
                        <Input
                          value={selectedWebinar.registration_url}
                          readOnly
                          className="text-sm"
                          data-testid="input-registration-url"
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => copyToClipboard(selectedWebinar.registration_url, 'reg')}
                          data-testid="button-copy-registration-url"
                        >
                          {copiedField === 'reg' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        </Button>
                      </div>
                    </div>
                  )}

                  {selectedWebinar.password && (
                    <div className="space-y-2">
                      <p className="text-sm text-slate-500">Passcode</p>
                      <div className="flex items-center gap-2">
                        <Input
                          value={selectedWebinar.password}
                          readOnly
                          className="text-sm font-mono"
                          data-testid="input-password"
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => copyToClipboard(selectedWebinar.password, 'pass')}
                          data-testid="button-copy-password"
                        >
                          {copiedField === 'pass' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        </Button>
                      </div>
                    </div>
                  )}

                  {selectedWebinar.zoom_webinar_id && (
                    <div>
                      <p className="text-sm text-slate-500">Zoom Webinar ID</p>
                      <p className="font-mono text-sm">{selectedWebinar.zoom_webinar_id}</p>
                    </div>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="panelists" className="mt-4">
                <div className="space-y-4">
                  {/* Add Panelist Form */}
                  {selectedWebinar?.status === 'scheduled' && new Date(selectedWebinar.start_time) > new Date() && (
                    <div className="p-3 border rounded-lg bg-slate-50">
                      <p className="text-sm font-medium text-slate-700 mb-2">Add Panelist</p>
                      <div className="flex gap-2">
                        <Input
                          placeholder="Name"
                          value={detailsPanelist.name}
                          onChange={(e) => setDetailsPanelist(prev => ({ ...prev, name: e.target.value }))}
                          className="flex-1"
                          data-testid="input-add-panelist-name"
                        />
                        <Input
                          placeholder="Email"
                          type="email"
                          value={detailsPanelist.email}
                          onChange={(e) => setDetailsPanelist(prev => ({ ...prev, email: e.target.value }))}
                          className="flex-1"
                          data-testid="input-add-panelist-email"
                        />
                        <Button
                          size="sm"
                          onClick={() => {
                            if (!detailsPanelist.name || !detailsPanelist.email) {
                              toast.error('Please enter name and email');
                              return;
                            }
                            if (!looksLikeEmail(detailsPanelist.email)) {
                              toast.error('Please enter a valid email address (e.g. name@example.com)');
                              return;
                            }
                            addPanelistMutation.mutate({
                              webinarId: selectedWebinar.id,
                              name: detailsPanelist.name,
                              email: detailsPanelist.email
                            });
                          }}
                          disabled={addPanelistMutation.isPending || !detailsPanelist.name || !detailsPanelist.email}
                          className="bg-purple-600 hover:bg-purple-700"
                          data-testid="button-add-panelist"
                        >
                          {addPanelistMutation.isPending ? (
                            <RefreshCw className="w-4 h-4 animate-spin" />
                          ) : (
                            <Plus className="w-4 h-4" />
                          )}
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Panelists List */}
                  <ScrollArea className="h-[220px]">
                    {loadingDetails ? (
                      <div className="flex items-center justify-center py-8">
                        <RefreshCw className="w-6 h-6 animate-spin text-slate-400" />
                      </div>
                    ) : webinarDetails?.panelists?.length > 0 ? (
                      <div className="space-y-2">
                        {webinarDetails.panelists.map((panelist, index) => (
                          <div 
                            key={panelist.id || index}
                            className="flex items-center gap-3 p-3 border rounded-lg"
                            data-testid={`panelist-row-${index}`}
                          >
                            <div className="p-2 bg-purple-50 rounded-full">
                              <User className="w-4 h-4 text-purple-600" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="font-medium text-slate-900 truncate">{panelist.name}</p>
                              <p className="text-sm text-slate-500 truncate flex items-center gap-1">
                                <Mail className="w-3 h-3" />
                                {panelist.email}
                              </p>
                            </div>
                            <Badge variant="outline" className="text-xs">
                              {panelist.role || 'Panelist'}
                            </Badge>
                            {selectedWebinar?.status === 'scheduled' && new Date(selectedWebinar.start_time) > new Date() && (
                              <Button
                                size="icon"
                                variant="ghost"
                                className="text-red-500 hover:text-red-700 hover:bg-red-50"
                                onClick={() => removePanelistMutation.mutate({
                                  webinarId: selectedWebinar.id,
                                  panelistId: panelist.id
                                })}
                                disabled={removePanelistMutation.isPending}
                                data-testid={`button-remove-panelist-${index}`}
                              >
                                {removePanelistMutation.isPending ? (
                                  <RefreshCw className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Trash2 className="w-4 h-4" />
                                )}
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-center py-8 text-slate-500">
                        <Users className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                        <p>No panelists added</p>
                      </div>
                    )}
                  </ScrollArea>
                </div>
              </TabsContent>

              <TabsContent value="registrants" className="mt-4">
                <div className="space-y-4">
                  {/* Add Registrant Form */}
                  {selectedWebinar?.registration_required && selectedWebinar?.status === 'scheduled' && new Date(selectedWebinar.start_time) > new Date() && (
                    <div className="p-3 border rounded-lg bg-slate-50">
                      <p className="text-sm font-medium text-slate-700 mb-2">Add Registrant</p>
                      <div className="grid grid-cols-3 gap-2">
                        <Input
                          placeholder="First Name"
                          value={detailsRegistrant.first_name}
                          onChange={(e) => setDetailsRegistrant(prev => ({ ...prev, first_name: e.target.value }))}
                          data-testid="input-add-registrant-first-name"
                        />
                        <Input
                          placeholder="Last Name"
                          value={detailsRegistrant.last_name}
                          onChange={(e) => setDetailsRegistrant(prev => ({ ...prev, last_name: e.target.value }))}
                          data-testid="input-add-registrant-last-name"
                        />
                        <div className="flex gap-2">
                          <Input
                            placeholder="Email"
                            type="email"
                            value={detailsRegistrant.email}
                            onChange={(e) => setDetailsRegistrant(prev => ({ ...prev, email: e.target.value }))}
                            className="flex-1"
                            data-testid="input-add-registrant-email"
                          />
                          <Button
                            size="sm"
                            onClick={() => {
                              if (!detailsRegistrant.first_name || !detailsRegistrant.last_name || !detailsRegistrant.email) {
                                toast.error('Please fill in all fields');
                                return;
                              }
                              addRegistrantMutation.mutate({
                                webinarId: selectedWebinar.id,
                                first_name: detailsRegistrant.first_name,
                                last_name: detailsRegistrant.last_name,
                                email: detailsRegistrant.email
                              });
                            }}
                            disabled={addRegistrantMutation.isPending || !detailsRegistrant.first_name || !detailsRegistrant.last_name || !detailsRegistrant.email}
                            className="bg-green-600 hover:bg-green-700"
                            data-testid="button-add-registrant"
                          >
                            {addRegistrantMutation.isPending ? (
                              <RefreshCw className="w-4 h-4 animate-spin" />
                            ) : (
                              <Plus className="w-4 h-4" />
                            )}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Registrants Header with Download Button */}
                  {selectedWebinar?.registration_required && registrants.length > 0 && (
                    <div className="flex items-center justify-between">
                      <p className="text-sm text-slate-600">
                        {registrants.length} registrant{registrants.length !== 1 ? 's' : ''}
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={downloadRegistrantsCSV}
                        className="gap-2"
                        data-testid="button-download-registrants-csv"
                      >
                        <Download className="w-4 h-4" />
                        Download CSV
                      </Button>
                    </div>
                  )}

                  {/* Registrants List */}
                  <ScrollArea className="h-[220px]">
                    {loadingRegistrants ? (
                      <div className="flex items-center justify-center py-8">
                        <RefreshCw className="w-6 h-6 animate-spin text-slate-400" />
                      </div>
                    ) : !selectedWebinar.registration_required ? (
                      <div className="text-center py-8 text-slate-500">
                        <Users className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                        <p>Registration not required for this webinar</p>
                      </div>
                    ) : registrants.length > 0 ? (
                      <div className="space-y-2">
                        {registrants.map((registrant, index) => (
                          <div 
                            key={registrant.id || index}
                            className="flex items-center gap-3 p-3 border rounded-lg"
                            data-testid={`registrant-row-${index}`}
                          >
                            <div className="p-2 bg-green-50 rounded-full">
                              <User className="w-4 h-4 text-green-600" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="font-medium text-slate-900 truncate">
                                {registrant.first_name} {registrant.last_name}
                              </p>
                              <p className="text-sm text-slate-500 truncate flex items-center gap-1">
                                <Mail className="w-3 h-3" />
                                {registrant.email}
                              </p>
                            </div>
                            <Badge 
                              variant="outline" 
                              className={`text-xs ${
                                registrant.status === 'approved' 
                                  ? 'bg-green-50 text-green-700 border-green-200' 
                                  : registrant.status === 'pending'
                                  ? 'bg-warning/10 text-warning border-warning/30'
                                  : 'bg-slate-50 text-slate-700 border-slate-200'
                              }`}
                            >
                              {registrant.status || 'Registered'}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-center py-8 text-slate-500">
                        <Users className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                        <p>No registrants yet</p>
                      </div>
                    )}
                  </ScrollArea>
                </div>
              </TabsContent>
            </Tabs>
          )}

          <DialogFooter className="flex-col sm:flex-row gap-2 pt-4 border-t">
            {selectedWebinar?.status === 'scheduled' && new Date(selectedWebinar.start_time) > new Date() && (
              <>
                <Button
                  variant="destructive"
                  onClick={() => {
                    setWebinarToDelete(selectedWebinar);
                    setShowDeleteConfirm(true);
                  }}
                  disabled={deleteWebinarMutation.isPending}
                  data-testid="button-cancel-webinar"
                >
                  {deleteWebinarMutation.isPending ? (
                    <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Trash2 className="w-4 h-4 mr-2" />
                  )}
                  Deprovision
                </Button>
                <Button
                  variant="outline"
                  onClick={() => openEditDialog(selectedWebinar)}
                  data-testid="button-edit-webinar"
                >
                  <Edit className="w-4 h-4 mr-2" />
                  Edit
                </Button>
              </>
            )}
            <Button
              variant="outline"
              onClick={() => setShowDetailsDialog(false)}
              data-testid="button-close-details"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Webinar Dialog */}
      <Dialog open={showEditDialog} onOpenChange={(open) => {
        setShowEditDialog(open);
        if (!open) {
          setEditingWebinar(null);
          resetForm();
        }
      }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Edit className="w-5 h-5" />
              Edit Webinar
            </DialogTitle>
            <DialogDescription>
              Update the webinar details. Changes will be synced with Zoom.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6 py-4">
            <div className="space-y-2">
              <Label htmlFor="edit-topic">Webinar Title *</Label>
              <Input
                id="edit-topic"
                placeholder="e.g., Monthly Member Webinar"
                value={formData.topic}
                onChange={(e) => setFormData(prev => ({ ...prev, topic: e.target.value }))}
                data-testid="input-edit-topic"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-agenda">Description</Label>
              <div className="border rounded-md">
                <ReactQuill
                  id="edit-agenda"
                  theme="snow"
                  value={formData.agenda}
                  onChange={(value) => setFormData(prev => ({ ...prev, agenda: value }))}
                  modules={quillModules}
                  formats={quillFormats}
                  placeholder="Brief description of the webinar"
                  className="bg-white"
                  data-testid="input-edit-agenda"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="edit-date">Date *</Label>
                <Input
                  id="edit-date"
                  type="date"
                  value={formData.start_date}
                  onChange={(e) => setFormData(prev => ({ ...prev, start_date: e.target.value }))}
                  min={format(new Date(), "yyyy-MM-dd")}
                  data-testid="input-edit-date"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-time">Time *</Label>
                <Input
                  id="edit-time"
                  type="time"
                  value={formData.start_time}
                  onChange={(e) => setFormData(prev => ({ ...prev, start_time: e.target.value }))}
                  data-testid="input-edit-time"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="edit-timezone">Timezone</Label>
                <Select
                  value={formData.timezone}
                  onValueChange={(value) => setFormData(prev => ({ ...prev, timezone: value }))}
                >
                  <SelectTrigger data-testid="select-edit-timezone">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {timezoneOptions.map(tz => (
                      <SelectItem key={tz.value} value={tz.value}>
                        {tz.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {showEditDialog && (
                <WebinarDurationFields
                  key={editingWebinar?.id}
                  id="edit-duration"
                  durationMinutes={formData.duration_minutes}
                  onChange={(duration_minutes) => setFormData(prev => ({ ...prev, duration_minutes }))}
                />
              )}
            </div>

            {conflicts.length > 0 && (
              <div className="p-4 bg-warning/10 border border-warning/30 rounded-lg" data-testid="edit-conflict-warning">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-warning flex-shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="font-medium text-warning">Scheduling Conflict Detected</p>
                    <p className="text-sm text-warning mt-1">
                      The following {conflicts.length === 1 ? 'webinar overlaps' : 'webinars overlap'} with your selected time slot:
                    </p>
                    <div className="mt-3 space-y-2">
                      {conflicts.filter(c => c.id !== editingWebinar?.id).map(c => {
                        const startTime = parseISO(c.start_time);
                        const endTime = new Date(startTime.getTime() + c.duration_minutes * 60 * 1000);
                        return (
                          <div key={c.id} className="p-3 bg-white/60 border border-warning/30 rounded-md">
                            <p className="font-medium text-warning">{c.topic}</p>
                            <div className="flex items-center gap-4 mt-1 text-sm text-warning">
                              <span className="flex items-center gap-1">
                                <Calendar className="w-3.5 h-3.5" />
                                {format(startTime, "EEE, d MMM yyyy")}
                              </span>
                              <span className="flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5" />
                                {format(startTime, "HH:mm")} - {format(endTime, "HH:mm")}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setShowEditDialog(false);
                setEditingWebinar(null);
                resetForm();
              }}
              data-testid="button-cancel-edit"
            >
              Cancel
            </Button>
            <Button
              onClick={handleEditSubmit}
              disabled={updateWebinarMutation.isPending || !formData.topic || !formData.start_date || !formData.start_time}
              className="bg-warning hover:bg-warning/90 text-warning-foreground"
              data-testid="button-save-webinar"
            >
              {updateWebinarMutation.isPending ? (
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

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-500" />
              Deprovision Webinar
            </AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <p>Are you sure you want to deprovision this webinar?</p>
              {webinarToDelete && (
                <div className="p-3 bg-slate-50 rounded-md mt-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-medium text-slate-900">{webinarToDelete.topic}</p>
                    {webinarTypeBadge(webinarToDelete)}
                  </div>
                  <p className="text-sm text-slate-500">{formatWebinarDate(webinarToDelete.start_time, webinarToDelete.timezone)}</p>
                </div>
              )}
              <p className="text-sm text-red-600 mt-2">
                This will cancel/remove the webinar in Zoom, unlink it from any connected iConnect events or sessions, and mark it cancelled in iConnect. This cannot be undone.
              </p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel 
              onClick={() => {
                setShowDeleteConfirm(false);
                setWebinarToDelete(null);
              }}
              data-testid="button-cancel-delete"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (webinarToDelete) {
                  deleteWebinarMutation.mutate(webinarToDelete.id);
                  setShowDeleteConfirm(false);
                  setWebinarToDelete(null);
                }
              }}
              className="bg-red-600 hover:bg-red-700 text-white"
              data-testid="button-confirm-delete"
            >
              <Trash2 className="w-4 h-4 mr-2" />
              Deprovision Webinar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Meeting Create Dialog */}
      <Dialog open={showMeetingCreateDialog} onOpenChange={(open) => {
        setShowMeetingCreateDialog(open);
        if (!open) resetMeetingForm();
      }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="w-5 h-5" />
              Create Zoom Meeting
            </DialogTitle>
            <DialogDescription>
              Schedule a new Zoom meeting
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6 py-4">
            <div className="space-y-2">
              <Label htmlFor="meeting-topic">Meeting Topic *</Label>
              <Input
                id="meeting-topic"
                value={meetingFormData.topic}
                onChange={(e) => setMeetingFormData(prev => ({ ...prev, topic: e.target.value }))}
                placeholder="Enter meeting topic"
                data-testid="input-meeting-topic"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="meeting-agenda">Description</Label>
              <div className="border rounded-md">
                <ReactQuill
                  id="meeting-agenda"
                  theme="snow"
                  value={meetingFormData.agenda}
                  onChange={(value) => setMeetingFormData(prev => ({ ...prev, agenda: value }))}
                  modules={quillModules}
                  formats={quillFormats}
                  placeholder="Enter meeting description (optional)"
                  className="bg-white"
                  data-testid="input-meeting-agenda"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="meeting-start-date">Date *</Label>
                <Input
                  id="meeting-start-date"
                  type="date"
                  value={meetingFormData.start_date}
                  onChange={(e) => setMeetingFormData(prev => ({ ...prev, start_date: e.target.value }))}
                  min={new Date().toISOString().split('T')[0]}
                  data-testid="input-meeting-start-date"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="meeting-start-time">Time *</Label>
                <Input
                  id="meeting-start-time"
                  type="time"
                  value={meetingFormData.start_time}
                  onChange={(e) => setMeetingFormData(prev => ({ ...prev, start_time: e.target.value }))}
                  data-testid="input-meeting-start-time"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="meeting-timezone">Timezone</Label>
              <Select
                value={meetingFormData.timezone}
                onValueChange={(value) => setMeetingFormData(prev => ({ ...prev, timezone: value }))}
              >
                <SelectTrigger data-testid="select-meeting-timezone">
                  <SelectValue placeholder="Select timezone" />
                </SelectTrigger>
                <SelectContent>
                  {timezoneOptions.map(tz => (
                    <SelectItem key={tz.value} value={tz.value}>
                      {tz.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="meeting-duration">Duration (minutes)</Label>
              <Input
                id="meeting-duration"
                type="number"
                min={15}
                max={480}
                step={15}
                value={meetingFormData.duration_minutes}
                onChange={(e) => setMeetingFormData(prev => ({ ...prev, duration_minutes: parseInt(e.target.value) || 60 }))}
                data-testid="input-meeting-duration"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="meeting-participant-video">Participant video on entry</Label>
                <Switch
                  id="meeting-participant-video"
                  aria-describedby="meeting-participant-video-help"
                  checked={meetingFormData.participant_video}
                  onCheckedChange={(checked) => setMeetingFormData(prev => ({ ...prev, participant_video: checked }))}
                />
              </div>
              <p id="meeting-participant-video-help" className="text-sm text-muted-foreground">
                Off starts participants with video off. They can still enable their video later.
              </p>
            </div>

            <div className="flex items-center justify-between gap-4 p-4 bg-slate-50 rounded-lg">
              <div>
                <Label htmlFor="meeting-registration">Require Registration</Label>
                <p id="meeting-registration-help" className="text-sm text-slate-500">
                  Attendees must register with Zoom before joining. Registrations are approved automatically.
                  Without registration Zoom does not report most attendees' emails, so tracked attendance cannot be matched to bookings automatically.
                  Confirmed bookers are registered automatically for whole-event and agenda-item meetings.
                  For agenda items, only bookings confirmed after registration is enabled are registered.
                </p>
              </div>
              <Switch
                id="meeting-registration"
                aria-describedby="meeting-registration-help"
                checked={meetingFormData.registration_required}
                onCheckedChange={(checked) => setMeetingFormData(prev => ({ ...prev, registration_required: checked }))}
                data-testid="switch-meeting-registration"
              />
            </div>

            {zoomUsers.length > 0 && (
              <div className="space-y-2">
                <Label htmlFor="meeting-host">Host</Label>
                <Select
                  value={meetingFormData.host_id || ""}
                  onValueChange={(value) => setMeetingFormData(prev => ({ ...prev, host_id: value }))}
                >
                  <SelectTrigger data-testid="select-meeting-host">
                    <SelectValue placeholder="Select a host" />
                  </SelectTrigger>
                  <SelectContent>
                    {zoomUsers.map(user => (
                      <SelectItem key={user.id} value={user.id}>
                        {user.first_name} {user.last_name} ({user.email})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowMeetingCreateDialog(false);
                resetMeetingForm();
              }}
              data-testid="button-cancel-create-meeting"
            >
              Cancel
            </Button>
            <Button
              onClick={handleMeetingCreate}
              disabled={createMeetingMutation.isPending || !meetingFormData.topic || !meetingFormData.start_date || !meetingFormData.start_time}
              className="bg-warning hover:bg-warning/90 text-warning-foreground"
              data-testid="button-submit-create-meeting"
            >
              {createMeetingMutation.isPending ? (
                <>
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                  Creating...
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4 mr-2" />
                  Create Meeting
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Meeting Details Dialog */}
      <Dialog open={showMeetingDetailsDialog} onOpenChange={setShowMeetingDetailsDialog}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="w-5 h-5" />
              Meeting Details
            </DialogTitle>
          </DialogHeader>

          {selectedMeeting && (
            <div className="space-y-6 py-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">{selectedMeeting.topic}</h3>
                <p className="text-slate-500 mt-1">{formatWebinarDate(selectedMeeting.start_time, selectedMeeting.timezone)}</p>
                <p className="text-sm text-slate-500">{selectedMeeting.duration_minutes} minutes</p>
              </div>

              {selectedMeeting.agenda && (
                <div>
                  <Label className="text-slate-600">Description</Label>
                  <div className="mt-2 p-3 bg-slate-50 rounded-lg prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: selectedMeeting.agenda }} />
                </div>
              )}

              <div className="space-y-3">
                <div className="flex items-center justify-between p-3 bg-slate-50 rounded-lg">
                  <div className="flex items-center gap-3">
                    <LinkIcon className="w-4 h-4 text-slate-400" />
                    <div>
                      <p className="text-sm font-medium">Join URL</p>
                      <p className="text-xs text-slate-500 truncate max-w-[300px]">{selectedMeeting.join_url}</p>
                    </div>
                  </div>
                  <Button 
                    size="icon" 
                    variant="ghost"
                    onClick={() => {
                      navigator.clipboard.writeText(selectedMeeting.join_url);
                      toast.success('Join URL copied');
                    }}
                    data-testid="button-copy-meeting-join-url"
                  >
                    <Copy className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              <div className="flex gap-2 pt-4 border-t">
                <Button
                  variant="outline"
                  onClick={() => openMeetingEditDialog(selectedMeeting)}
                  data-testid="button-edit-meeting"
                >
                  <Edit className="w-4 h-4 mr-2" />
                  Edit
                </Button>
                <Button
                  variant="outline"
                  className="text-red-600 hover:text-red-700"
                  onClick={() => {
                    setMeetingToDelete(selectedMeeting);
                    setShowMeetingDeleteConfirm(true);
                  }}
                  data-testid="button-delete-meeting"
                >
                  <Trash2 className="w-4 h-4 mr-2" />
                  Deprovision
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Meeting Edit Dialog */}
      <Dialog open={showMeetingEditDialog} onOpenChange={setShowMeetingEditDialog}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Edit className="w-5 h-5" />
              Edit Meeting
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-6 py-4">
            <div className="space-y-2">
              <Label htmlFor="edit-meeting-topic">Meeting Topic *</Label>
              <Input
                id="edit-meeting-topic"
                value={meetingFormData.topic}
                onChange={(e) => setMeetingFormData(prev => ({ ...prev, topic: e.target.value }))}
                placeholder="Enter meeting topic"
                data-testid="input-edit-meeting-topic"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-meeting-agenda">Description</Label>
              <div className="border rounded-md">
                <ReactQuill
                  id="edit-meeting-agenda"
                  theme="snow"
                  value={meetingFormData.agenda}
                  onChange={(value) => setMeetingFormData(prev => ({ ...prev, agenda: value }))}
                  modules={quillModules}
                  formats={quillFormats}
                  placeholder="Enter meeting description (optional)"
                  className="bg-white"
                  data-testid="input-edit-meeting-agenda"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="edit-meeting-start-date">Date *</Label>
                <Input
                  id="edit-meeting-start-date"
                  type="date"
                  value={meetingFormData.start_date}
                  onChange={(e) => setMeetingFormData(prev => ({ ...prev, start_date: e.target.value }))}
                  data-testid="input-edit-meeting-start-date"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-meeting-start-time">Time *</Label>
                <Input
                  id="edit-meeting-start-time"
                  type="time"
                  value={meetingFormData.start_time}
                  onChange={(e) => setMeetingFormData(prev => ({ ...prev, start_time: e.target.value }))}
                  data-testid="input-edit-meeting-start-time"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-meeting-timezone">Timezone</Label>
              <Select
                value={meetingFormData.timezone}
                onValueChange={(value) => setMeetingFormData(prev => ({ ...prev, timezone: value }))}
              >
                <SelectTrigger data-testid="select-edit-meeting-timezone">
                  <SelectValue placeholder="Select timezone" />
                </SelectTrigger>
                <SelectContent>
                  {timezoneOptions.map(tz => (
                    <SelectItem key={tz.value} value={tz.value}>
                      {tz.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-meeting-duration">Duration (minutes)</Label>
              <Input
                id="edit-meeting-duration"
                type="number"
                min={15}
                max={480}
                step={15}
                value={meetingFormData.duration_minutes}
                onChange={(e) => setMeetingFormData(prev => ({ ...prev, duration_minutes: parseInt(e.target.value) || 60 }))}
                data-testid="input-edit-meeting-duration"
              />
            </div>

            <div className="flex items-start justify-between gap-4 p-4 bg-slate-50 rounded-lg">
              <div>
                <Label htmlFor="edit-meeting-registration">Require Registration</Label>
                <p id="edit-meeting-registration-help" className="text-sm text-slate-500">
                  Attendees must register with Zoom before joining. Registrations are approved automatically.
                  Without registration, Zoom does not report most attendees' emails, preventing automatic attendance matching.
                  Saving changes the meeting setting only; it does not register existing bookings or send application confirmation emails.
                  For a whole-event meeting, use Location &amp; Media → Zoom Link → Reconcile registrations to register existing confirmed attendees.
                  Agenda-item meetings register new confirmed bookings only; earlier bookers must register separately.
                  Previously shared links may no longer give direct access. Zoom may send its own registration notifications.
                </p>
              </div>
              <Switch
                id="edit-meeting-registration"
                aria-describedby="edit-meeting-registration-help"
                checked={meetingFormData.registration_required}
                onCheckedChange={(checked) => setMeetingFormData(prev => ({ ...prev, registration_required: checked }))}
                data-testid="switch-edit-meeting-registration"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowMeetingEditDialog(false);
                setEditingMeeting(null);
                resetMeetingForm();
              }}
              data-testid="button-cancel-edit-meeting"
            >
              Cancel
            </Button>
            <Button
              onClick={handleMeetingEditSubmit}
              disabled={updateMeetingMutation.isPending || !meetingFormData.topic || !meetingFormData.start_date || !meetingFormData.start_time}
              className="bg-warning hover:bg-warning/90 text-warning-foreground"
              data-testid="button-save-meeting"
            >
              {updateMeetingMutation.isPending ? (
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

      {/* Meeting Delete Confirmation Dialog */}
      <AlertDialog open={showMeetingDeleteConfirm} onOpenChange={setShowMeetingDeleteConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-500" />
              Deprovision Meeting
            </AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <p>Are you sure you want to deprovision this meeting?</p>
              {meetingToDelete && (
                <div className="p-3 bg-slate-50 rounded-md mt-2">
                  <p className="font-medium text-slate-900">{meetingToDelete.topic}</p>
                  <p className="text-sm text-slate-500">{formatWebinarDate(meetingToDelete.start_time, meetingToDelete.timezone)}</p>
                </div>
              )}
              <p className="text-sm text-red-600 mt-2">
                This will remove the meeting from Zoom, unlink it from any connected iConnect events or sessions, and mark it cancelled in iConnect. This cannot be undone.
              </p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel 
              onClick={() => {
                setShowMeetingDeleteConfirm(false);
                setMeetingToDelete(null);
              }}
              data-testid="button-cancel-delete-meeting"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (meetingToDelete) {
                  deleteMeetingMutation.mutate(meetingToDelete.id);
                  setShowMeetingDeleteConfirm(false);
                  setMeetingToDelete(null);
                }
              }}
              className="bg-red-600 hover:bg-red-700 text-white"
              data-testid="button-confirm-delete-meeting"
            >
              <Trash2 className="w-4 h-4 mr-2" />
              Deprovision Meeting
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </div>
    </div>
  );
}
