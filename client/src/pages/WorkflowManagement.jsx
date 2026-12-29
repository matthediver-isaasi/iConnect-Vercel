import { SampleMark } from "@/components/common/useSampleRecords";
import SampleBadge from "@/components/common/SampleBadge";
import { useState, useEffect, useSyncExternalStore } from "react";
import { workflowMemberFields, preserveWorkflowRoleValue } from "../lib/workflowRoleFields.mjs";
import { base44, getActiveTenantId, subscribeToActiveTenantId } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, SelectGroup, SelectLabel } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Zap, Plus, Pencil, Trash2, AlertCircle, Mail, Play, Pause, 
  ChevronRight, ChevronLeft, Building2, User, Settings, Clock,
  CheckCircle2, XCircle, History, Filter, ArrowRight, Users, AlertTriangle, Check, ChevronsUpDown, Briefcase, FileSignature, Send, Copy, CreditCard
} from "lucide-react";
import { toast } from "sonner";
import { createPageUrl } from "@/utils";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { useNavigate } from "react-router-dom";
import { format } from "date-fns";
import CommunicationSubscriptionFields from "@/components/workflows/CommunicationSubscriptionFields";
import {
  isWorkflowCommunicationConfig, normalizeWorkflowCommunicationConfig,
  workflowUpdateFieldSelection, clearIncompatibleCommunicationActions,
} from "../../../shared/workflowCommunicationSubscriptions.js";

const TRIGGER_TYPES = [
  { value: 'field_change', label: 'Field Value Changes', description: 'Triggers when a specific field value changes' },
  { value: 'record_create', label: 'Record Created', description: 'Triggers when a new record is created' },
  { value: 'record_update', label: 'Record Updated', description: 'Triggers when any field is updated' },
  { value: 'scheduled', label: 'Scheduled', description: 'Runs on a schedule and checks every record against the conditions below' },
  { value: 'event_attendance_result', label: 'Event Attendance Result', description: 'Runs when an attendee result is finalised for an event, session, or agenda item' },
];

const ATTENDANCE_OUTCOMES = [
  { value: 'attended', label: 'Attended' },
  { value: 'below_threshold', label: 'Below threshold' },
  { value: 'absent', label: 'Absent' },
];

// These names mirror the attendance result context supplied to the workflow
// engine. Keeping them in their own field type prevents an attendance value
// from being mistaken for a member or organisation column.
const ATTENDANCE_FIELDS = [
  { id: 'target_type', label: 'Attendance target type', type: 'text', options: [
    { value: 'event', label: 'Event' },
    { value: 'complex_event_session', label: 'Session' },
    { value: 'agenda_item', label: 'Agenda item' },
  ] },
  { id: 'target_id', label: 'Attendance target ID', type: 'text' },
  { id: 'attendance_target_id', label: 'Attendance target ledger ID', type: 'text' },
  { id: 'event_id', label: 'Parent event ID', type: 'text' },
  { id: 'event_name', label: 'Parent event name', type: 'text' },
  { id: 'target_name', label: 'Attendance target name', type: 'text' },
  { id: 'attendee_id', label: 'Attendee ID', type: 'text' },
  { id: 'attendee_email', label: 'Attendee email', type: 'email' },
  { id: 'attendee_name', label: 'Attendee name', type: 'text' },
  { id: 'member_id', label: 'Member ID', type: 'text' },
  { id: 'booking_type', label: 'Booking type', type: 'text' },
  { id: 'booking_id', label: 'Booking ID', type: 'text' },
  { id: 'booking_reference', label: 'Booking reference', type: 'text' },
  { id: 'provider', label: 'Attendance provider', type: 'text' },
  { id: 'duration_seconds', label: 'Attendance duration (seconds)', type: 'number' },
  { id: 'duration_minutes', label: 'Attendance duration (minutes)', type: 'number' },
  { id: 'threshold_minutes', label: 'Attendance threshold (minutes)', type: 'number' },
  { id: 'ticket_id', label: 'Ticket / ticket class ID', type: 'text' },
  { id: 'ticket_name', label: 'Ticket / ticket class name', type: 'text' },
  { id: 'ticket_type', label: 'Ticket / booking type', type: 'text' },
  { id: 'outcome', label: 'Attendance outcome', type: 'text', options: ATTENDANCE_OUTCOMES },
];

const attendanceTriggerDefaults = {
  outcomes: ['attended'],
  event_id: '',
  event_type: '',
  session_id: '',
  agenda_item_id: '',
};

const attendanceOutcomeLabel = (value) =>
  ATTENDANCE_OUTCOMES.find((outcome) => outcome.value === value)?.label || value;

const attendanceFieldLabel = (fieldId) =>
  ATTENDANCE_FIELDS.find((field) => field.id === fieldId)?.label || fieldId;

const getAttendanceLogData = (triggerData) => {
  if (!triggerData) return null;
  const nested = triggerData.attendance_result || triggerData.attendance || {};
  const data = { ...triggerData, ...nested };
  const outcome = data.outcome || data.status;
  const isAttendance = triggerData.trigger_type === 'event_attendance_result' ||
    triggerData.type === 'event_attendance_result' ||
    Boolean(triggerData.attendance_result) ||
    Boolean(triggerData.attendance);
  return isAttendance ? { ...data, outcome } : null;
};

const formatAttendanceDuration = (seconds) => {
  const numericSeconds = Number(seconds);
  if (!Number.isFinite(numericSeconds)) return null;
  if (numericSeconds < 60) return `${numericSeconds} sec`;
  const minutes = Math.floor(numericSeconds / 60);
  const remainder = numericSeconds % 60;
  return remainder ? `${minutes} min ${remainder} sec` : `${minutes} min`;
};

const CONDITION_OPERATORS = [
  { value: 'equals', label: 'Equals' },
  { value: 'not_equals', label: 'Does Not Equal' },
  { value: 'contains', label: 'Contains' },
  { value: 'not_contains', label: 'Does Not Contain' },
  { value: 'starts_with', label: 'Starts With' },
  { value: 'ends_with', label: 'Ends With' },
  { value: 'is_empty', label: 'Is Empty' },
  { value: 'is_not_empty', label: 'Is Not Empty' },
  { value: 'changed_to', label: 'Changed To' },
  { value: 'changed_from', label: 'Changed From' },
];

const NUMBER_CONDITION_OPERATORS = [
  { value: 'equals', label: 'Equals' },
  { value: 'not_equals', label: 'Does Not Equal' },
  { value: 'greater_than', label: 'Is Greater Than' },
  { value: 'greater_than_or_equal', label: 'Is Greater Than or Equal To' },
  { value: 'less_than', label: 'Is Less Than' },
  { value: 'less_than_or_equal', label: 'Is Less Than or Equal To' },
  { value: 'is_empty', label: 'Is Empty' },
  { value: 'is_not_empty', label: 'Is Not Empty' },
];

// Date-specific operators, offered only when the selected condition field is a
// date. "today" semantics are date-only in UTC; "past"/"future" use the full
// timestamp. The relative operators require a whole-number N value.
const DATE_CONDITION_OPERATORS = [
  { value: 'date_is_today', label: 'Is Today' },
  { value: 'date_before_today', label: 'Is Before Today' },
  { value: 'date_after_today', label: 'Is After Today' },
  { value: 'date_in_past', label: 'Is In The Past' },
  { value: 'date_in_future', label: 'Is In The Future' },
  { value: 'date_days_ago', label: 'Is N Days Ago' },
  { value: 'date_days_from_now', label: 'Is N Days From Now' },
  { value: 'date_within_days', label: 'Is Within Next N Days' },
];

// Relative date operators that need a numeric N value.
const RELATIVE_DATE_OPERATORS = ['date_days_ago', 'date_days_from_now', 'date_within_days'];

// Operators that take no value input at all.
const NO_VALUE_OPERATORS = [
  'is_empty', 'is_not_empty',
  'date_is_today', 'date_before_today', 'date_after_today', 'date_in_past', 'date_in_future',
];

const getOperatorsForField = (field) => {
  if (field?.type === 'number') {
    return NUMBER_CONDITION_OPERATORS;
  }
  if (field?.type === 'date') {
    return [
      ...DATE_CONDITION_OPERATORS,
      { value: 'is_empty', label: 'Is Empty' },
      { value: 'is_not_empty', label: 'Is Not Empty' },
    ];
  }
  return CONDITION_OPERATORS;
};

const ACTION_TYPES = [
  { value: 'send_email', label: 'Send Email', icon: Mail, description: 'Send an email notification' },
  { value: 'update_field', label: 'Update Field', icon: Settings, description: 'Update a field value on the record' },
  { value: 'create_contract', label: 'Create Contract', icon: FileSignature, description: 'Create a contract from a template and optionally send for signing' },
  { value: 'create_membership', label: 'Create Membership', icon: CreditCard, description: 'Create a membership record for the organisation using the current tier configuration' },
];

const ORGANIZATION_CORE_FIELDS = [
  { id: 'id', label: 'ID', type: 'text' },
  { id: 'name', label: 'Name', type: 'text' },
  { id: 'status', label: 'Status', type: 'text' },
  { id: 'phone', label: 'Phone', type: 'text' },
  { id: 'invoicing_email', label: 'Invoicing Email', type: 'email' },
  { id: 'invoicing_address', label: 'Invoicing Address', type: 'text' },
  { id: 'website_url', label: 'Website URL', type: 'url' },
  { id: 'address_line_1', label: 'Address Line 1', type: 'text' },
  { id: 'address_line_2', label: 'Address Line 2', type: 'text' },
  { id: 'city', label: 'City', type: 'text' },
  { id: 'region', label: 'Region', type: 'text' },
  { id: 'postcode', label: 'Postcode', type: 'text' },
  { id: 'country', label: 'Country', type: 'text' },
  { id: 'description', label: 'Description', type: 'text' },
  { id: 'logo_url', label: 'Logo URL', type: 'url' },
  { id: 'account_owner_id', label: 'Account Owner ID', type: 'text' },
  { id: 'payment_status', label: 'Membership Payment Status', type: 'text', options: [
    { label: 'Unpaid', value: 'unpaid' },
    { label: 'Paid', value: 'paid' },
    { label: 'Partial', value: 'partial' },
    { label: 'Voided', value: 'voided' },
  ]},
  { id: 'paid_at', label: 'Membership Invoice Paid At', type: 'date' },
  { id: 'last_membership_invoice_number', label: 'Last Membership Invoice Number', type: 'text' },
  { id: 'last_membership_invoice_paid_at', label: 'Last Membership Invoice Paid At', type: 'date' },
];

const MEMBER_CORE_FIELDS = [
  { id: 'id', label: 'ID', type: 'text' },
  { id: 'email', label: 'Email', type: 'email' },
  { id: 'first_name', label: 'First Name', type: 'text' },
  { id: 'last_name', label: 'Last Name', type: 'text' },
  { id: 'full_name', label: 'Full Name', type: 'text' },
  { id: 'phone', label: 'Phone', type: 'text' },
  { id: 'mobile', label: 'Mobile', type: 'text' },
  { id: 'landline', label: 'Landline', type: 'text' },
  { id: 'job_title', label: 'Job Title', type: 'text' },
  { id: 'status', label: 'Status', type: 'text' },
  { id: 'organization_id', label: 'Organisation ID', type: 'text' },
  { id: 'role_id', label: 'Role', type: 'dropdown' },
  { id: 'biography', label: 'Biography', type: 'text' },
  { id: 'profile_photo_url', label: 'Profile Photo URL', type: 'url' },
  { id: 'show_in_directory', label: 'Show in Directory', type: 'boolean' },
  { id: 'is_admin', label: 'Is Admin', type: 'boolean' },
  { id: 'login_enabled', label: 'Login Enabled', type: 'boolean' },
  { id: 'payment_status', label: 'Membership Payment Status', type: 'text', options: [
    { label: 'Unpaid', value: 'unpaid' },
    { label: 'Paid', value: 'paid' },
    { label: 'Partial', value: 'partial' },
    { label: 'Voided', value: 'voided' },
  ]},
  { id: 'paid_at', label: 'Membership Invoice Paid At', type: 'date' },
  { id: 'last_membership_invoice_number', label: 'Last Membership Invoice Number', type: 'text' },
  { id: 'last_membership_invoice_paid_at', label: 'Last Membership Invoice Paid At', type: 'date' },
];

const JOB_POSTING_CORE_FIELDS = [
  { id: 'id', label: 'ID', type: 'text' },
  { id: 'title', label: 'Job Title', type: 'text' },
  { id: 'status', label: 'Status', type: 'text', options: [
    { label: 'Pending Approval', value: 'pending_approval' },
    { label: 'Active', value: 'active' },
    { label: 'Expired', value: 'expired' },
    { label: 'Rejected', value: 'rejected' },
    { label: 'Pending Payment', value: 'pending_payment' },
  ]},
  { id: 'company_name', label: 'Company Name', type: 'text' },
  { id: 'contact_email', label: 'Contact Email', type: 'email' },
  { id: 'contact_name', label: 'Contact Name', type: 'text' },
  { id: 'location', label: 'Location', type: 'text' },
  { id: 'job_type', label: 'Job Type', type: 'text' },
  { id: 'hours', label: 'Hours', type: 'text' },
  { id: 'salary_range', label: 'Salary Range', type: 'text' },
  { id: 'is_member_post', label: 'Is Member Post', type: 'boolean' },
  { id: 'payment_status', label: 'Payment Status', type: 'text', options: [
    { label: 'N/A', value: 'N/A' },
    { label: 'Pending', value: 'pending' },
    { label: 'Paid', value: 'paid' },
    { label: 'Failed', value: 'failed' },
  ]},
  { id: 'featured', label: 'Featured', type: 'boolean' },
  { id: 'closing_date', label: 'Closing Date', type: 'date' },
  { id: 'expiry_date', label: 'Expiry Date', type: 'date' },
  { id: 'posted_by_member_id', label: 'Posted By Member ID', type: 'text' },
  { id: 'posted_by_organization_id', label: 'Posted By Organisation ID', type: 'text' },
];

// Extract placeholders from template content - both {{placeholder}} and [[placeholder]] syntax
const extractPlaceholders = (template) => {
  if (!template) return [];
  const placeholders = new Set();
  
  // Match {{placeholder}} syntax
  const curlyMatches = template.match(/\{\{([^}]+)\}\}/g) || [];
  curlyMatches.forEach(match => {
    const placeholder = match.replace(/[{}]/g, '');
    placeholders.add(placeholder);
  });
  
  // Match [[placeholder]] syntax
  const bracketMatches = template.match(/\[\[([^\]]+)\]\]/g) || [];
  bracketMatches.forEach(match => {
    const placeholder = match.replace(/[\[\]]/g, '');
    placeholders.add(placeholder);
  });
  
  return Array.from(placeholders);
};

export default function WorkflowManagementPage() {
  const { isFeatureExcluded, isAccessReady } = useMemberAccess();
  const activeTenantId = useSyncExternalStore(subscribeToActiveTenantId, getActiveTenantId, () => null);
  const [showDialog, setShowDialog] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [workflowToDelete, setWorkflowToDelete] = useState(null);
  const [editingWorkflow, setEditingWorkflow] = useState(null);
  const [activeTab, setActiveTab] = useState('workflows');
  const [builderStep, setBuilderStep] = useState(1);
  const [accessChecked, setAccessChecked] = useState(false);
  
  // "Run against all records" (manual backfill) dialog state
  const [backfillWorkflow, setBackfillWorkflow] = useState(null);
  const [backfillPhase, setBackfillPhase] = useState('idle'); // idle | previewing | preview | running | done | error
  const [backfillPreview, setBackfillPreview] = useState(null);
  const [backfillResult, setBackfillResult] = useState(null);
  const [backfillProgress, setBackfillProgress] = useState(null);
  const [backfillError, setBackfillError] = useState(null);

  const [showDryRunDialog, setShowDryRunDialog] = useState(false);
  const [dryRunActionIndex, setDryRunActionIndex] = useState(null);
  const [dryRunEntityId, setDryRunEntityId] = useState('');
  const [dryRunMemberSearch, setDryRunMemberSearch] = useState('');
  const [dryRunOrgSearch, setDryRunOrgSearch] = useState('');
  const [dryRunOrgListOpen, setDryRunOrgListOpen] = useState(false);
  const [dryRunResult, setDryRunResult] = useState(null);
  const [dryRunLoading, setDryRunLoading] = useState(false);

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    entity_type: 'organization',
    trigger_type: 'field_change',
    trigger_config: { field_id: '', field_type: 'core', operator: 'changed_to', value: '', requires_confirmation: false },
    trigger_mode: 'every_time',
    conditions: [],
    actions: [],
    is_active: true,
    revert_trigger_on_condition_fail: false,
  });

  const navigate = useNavigate();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('communication.workflows')) {
        window.location.href = createPageUrl('Events');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  const { data: workflows = [], isLoading } = useQuery({
    queryKey: ['workflows'],
    queryFn: async () => {
      const result = await base44.entities.Workflow.list();
      return result || [];
    },
    enabled: accessChecked,
  });

  const { data: workflowLogs = [] } = useQuery({
    queryKey: ['workflow-logs'],
    queryFn: async () => {
      const result = await base44.entities.WorkflowLog.list();
      return (result || []).sort((a, b) => new Date(b.executed_at) - new Date(a.executed_at));
    },
    enabled: accessChecked && activeTab === 'logs',
  });

  const { data: emailTemplates = [] } = useQuery({
    queryKey: ['email-templates'],
    queryFn: async () => {
      const result = await base44.entities.EmailTemplate.list();
      return (result || []).filter(t => t.is_active !== false);
    },
    enabled: accessChecked,
  });

  const { data: customFields = [] } = useQuery({
    queryKey: ['preference-fields'],
    queryFn: async () => {
      const result = await base44.entities.PreferenceField.list();
      return result || [];
    },
    enabled: accessChecked,
  });

  const { data: roles = [] } = useQuery({
    queryKey: ['roles'],
    queryFn: async () => {
      const result = await base44.entities.Role.list();
      return result || [];
    },
    enabled: accessChecked,
  });

  const { data: communicationCategories = [], isLoading: categoriesLoading, error: categoriesError } = useQuery({
    queryKey: ['workflow-communication-categories', activeTenantId],
    queryFn: () => base44.entities.CommunicationCategory.listAll(),
    enabled: accessChecked && showDialog && formData.entity_type === 'member',
  });

  const { data: contractForms = [] } = useQuery({
    queryKey: ['contract-forms'],
    queryFn: async () => {
      const result = await base44.entities.Form.list();
      return (result || []).filter(f => f.is_contract === true);
    },
    enabled: accessChecked,
  });

  const { data: organizations = [] } = useQuery({
    queryKey: ['organizations', 'all-unfiltered'],
    queryFn: async () => {
      const result = await base44.entities.Organization.listAll({
        queryParams: { skipDirectoryFilters: 'true' }
      });
      return (result || []).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    },
    enabled: accessChecked,
  });

  // Entity requests are tenant-scoped by the authenticated entity API (and
  // carry the active tenant header). Do not use public event endpoints here:
  // the workflow author must never see another tenant's unpublished events.
  const attendanceSelectorEnabled = accessChecked && showDialog &&
    formData.trigger_type === 'event_attendance_result';

  const { data: attendanceEvents = [] } = useQuery({
    queryKey: ['workflow-attendance-events'],
    queryFn: async () => {
      const [events, complexEvents] = await Promise.all([
        base44.entities.Event.listAll(),
        base44.entities.ComplexEvent.listAll(),
      ]);
      return [
        ...(events || []).map((event) => ({ ...event, workflow_event_type: 'event' })),
        ...(complexEvents || []).map((event) => ({ ...event, workflow_event_type: 'complex_event' })),
      ].sort((a, b) => (a.title || a.name || '').localeCompare(b.title || b.name || ''));
    },
    enabled: attendanceSelectorEnabled,
  });

  const selectedAttendanceEventId = formData.trigger_config?.event_id || '';
  const selectedAttendanceEventType = formData.trigger_config?.event_type || '';

  const { data: attendanceSessions = [] } = useQuery({
    queryKey: ['workflow-attendance-sessions', selectedAttendanceEventId],
    queryFn: () => base44.entities.ComplexEventSession.list({
      filter: { complex_event_id: selectedAttendanceEventId },
    }),
    enabled: attendanceSelectorEnabled && selectedAttendanceEventType === 'complex_event' &&
      Boolean(selectedAttendanceEventId),
  });

  const { data: attendanceAgendaItems = [] } = useQuery({
    queryKey: ['workflow-attendance-agenda-items', selectedAttendanceEventId],
    queryFn: () => base44.entities.EventAgendaItem.list({
      filter: { event_id: selectedAttendanceEventId },
    }),
    enabled: attendanceSelectorEnabled && selectedAttendanceEventType === 'event' &&
      Boolean(selectedAttendanceEventId),
  });

  const { data: members = [] } = useQuery({
    queryKey: ['members-for-dry-run'],
    queryFn: async () => {
      const result = await base44.entities.Member.list();
      return result || [];
    },
    enabled: accessChecked && showDryRunDialog && formData.entity_type === 'member',
  });

  // Get role name by ID
  const getRoleName = (roleId) => {
    const role = roles.find(r => r.id === roleId);
    return role?.name || roleId;
  };

  const executeDryRun = async () => {
    if (!dryRunEntityId) {
      toast.error('Please select an entity first');
      return;
    }
    const action = formData.actions[dryRunActionIndex];
    if (!action) return;

    setDryRunLoading(true);
    setDryRunResult(null);
    try {
      const workflowId = editingWorkflow?.id;
      if (!workflowId) {
        toast.error('Please save the workflow first before running a dry run');
        setDryRunLoading(false);
        return;
      }
      const res = await fetch('/api/dry-run-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action,
          workflow_id: workflowId,
          entity_type: formData.entity_type,
          entity_id: dryRunEntityId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Dry run failed');
        setDryRunResult({ success: false, error: data.error });
      } else {
        setDryRunResult(data);
      }
    } catch (err) {
      toast.error('Dry run failed: ' + err.message);
      setDryRunResult({ success: false, error: err.message });
    } finally {
      setDryRunLoading(false);
    }
  };

  // ---------------------------------------------------------------------
  // "Run against all records" (manual backfill)
  // ---------------------------------------------------------------------
  const BACKFILL_PAGE_SIZE = 200;
  // Overall wall-clock cap for the whole browser-driven loop. Chunks are now
  // time-budgeted server-side (~45s each) and may process far fewer than
  // page_size records, so a fixed chunk-count cap would be wrong — a slow
  // tenant legitimately needs many small chunks.
  const BACKFILL_MAX_RUN_MS = 2 * 60 * 60 * 1000; // 2 hours
  const BACKFILL_CHUNK_RETRIES = 3;
  const BACKFILL_RETRYABLE_STATUSES = [502, 503, 504];
  const BACKFILL_SAFE_RERUN_NOTE = 'The run stopped partway through, but it is safe to run again: records that already ran are logged, and workflows set to run once per record will skip them automatically.';

  const workflowUsesChangeOperators = (workflow) =>
    (workflow?.conditions || []).some(c => c?.operator === 'changed_to' || c?.operator === 'changed_from');

  const backfillRequest = async (workflowId, mode, offset) => {
    const res = await fetch('/api/workflows/run-backfill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ workflow_id: workflowId, mode, offset, page_size: BACKFILL_PAGE_SIZE }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  };

  // Retry a chunk on transient gateway errors (502/503/504) or network
  // failures (no status) with a short backoff, so one hiccup doesn't kill
  // the whole run mid-way. Real 4xx/5xx application errors are not retried.
  const backfillRequestWithRetry = async (workflowId, mode, offset) => {
    let lastErr;
    for (let attempt = 1; attempt <= BACKFILL_CHUNK_RETRIES; attempt++) {
      try {
        return await backfillRequest(workflowId, mode, offset);
      } catch (err) {
        lastErr = err;
        const retryable = err.status === undefined || BACKFILL_RETRYABLE_STATUSES.includes(err.status);
        if (!retryable || attempt === BACKFILL_CHUNK_RETRIES) break;
        await new Promise(r => setTimeout(r, 1500 * attempt));
      }
    }
    throw lastErr;
  };

  // Drive chunked requests until the run reports complete, accumulating the
  // summary across chunks so large tenants never hit the serverless timeout.
  const runBackfillLoop = async (workflowId, mode, onProgress) => {
    const totals = { evaluated: 0, matched: 0, executed: 0, skipped: 0, errors: 0 };
    let offset = 0;
    let stalledChunks = 0;
    const startedAt = Date.now();
    while (true) {
      if (Date.now() - startedAt > BACKFILL_MAX_RUN_MS) {
        throw new Error(`This run took longer than 2 hours and was stopped as a safety measure. ${mode === 'execute' ? BACKFILL_SAFE_RERUN_NOTE : 'Please try again or contact support.'}`);
      }
      let data;
      try {
        data = await backfillRequestWithRetry(workflowId, mode, offset);
      } catch (err) {
        if (mode === 'execute') {
          throw new Error(`${err.message}. ${BACKFILL_SAFE_RERUN_NOTE}`);
        }
        throw err;
      }
      totals.evaluated += data.evaluated || 0;
      totals.matched += data.matched || 0;
      totals.executed += data.executed || 0;
      totals.skipped += data.skipped || 0;
      totals.errors += data.errors || 0;
      if (onProgress) onProgress({ ...totals });
      if (data.complete !== false) return totals;
      const next = data.nextOffset ?? (offset + BACKFILL_PAGE_SIZE);
      // Guard against a server that reports incomplete but makes no progress.
      if (next <= offset && (data.evaluated || 0) === 0) {
        stalledChunks++;
        if (stalledChunks >= 3) {
          throw new Error(`The run stopped making progress. ${mode === 'execute' ? BACKFILL_SAFE_RERUN_NOTE : 'Please try again or contact support.'}`);
        }
      } else {
        stalledChunks = 0;
      }
      offset = next;
    }
  };

  const openBackfillDialog = async (workflow) => {
    setBackfillWorkflow(workflow);
    setBackfillPreview(null);
    setBackfillResult(null);
    setBackfillProgress(null);
    setBackfillError(null);

    if (workflowUsesChangeOperators(workflow)) {
      setBackfillPhase('error');
      setBackfillError('This workflow has conditions using "Changed To" or "Changed From", which compare a record\'s previous value to its new value. A run against all records only sees each record\'s current value, so these conditions can\'t be evaluated. Edit the workflow to use current-value operators (e.g. Equals / Contains) first.');
      return;
    }

    setBackfillPhase('previewing');
    try {
      const totals = await runBackfillLoop(workflow.id, 'dry_run', (p) => setBackfillProgress(p));
      setBackfillPreview(totals);
      setBackfillPhase('preview');
    } catch (err) {
      setBackfillError(err.message);
      setBackfillPhase('error');
    }
  };

  const executeBackfill = async () => {
    if (!backfillWorkflow) return;
    setBackfillPhase('running');
    setBackfillProgress(null);
    try {
      const totals = await runBackfillLoop(backfillWorkflow.id, 'execute', (p) => setBackfillProgress(p));
      setBackfillResult(totals);
      setBackfillPhase('done');
      queryClient.invalidateQueries({ queryKey: ['workflows'] });
      queryClient.invalidateQueries({ queryKey: ['workflow-logs'] });
    } catch (err) {
      setBackfillError(err.message);
      setBackfillPhase('error');
      queryClient.invalidateQueries({ queryKey: ['workflow-logs'] });
    }
  };

  const closeBackfillDialog = () => {
    // Don't allow closing mid-execution to avoid a half-finished run going unnoticed
    if (backfillPhase === 'running') return;
    setBackfillWorkflow(null);
    setBackfillPhase('idle');
    setBackfillPreview(null);
    setBackfillResult(null);
    setBackfillProgress(null);
    setBackfillError(null);
  };

  const orgCustomFields = customFields.filter(f => f.entity_scope === 'organization');
  const memberCustomFields = customFields.filter(f => !f.entity_scope || f.entity_scope === 'member');
  const memberCoreFields = workflowMemberFields(MEMBER_CORE_FIELDS, roles);

  // Returns all member, organization, and job posting fields (core and custom) for conditions
  // All entity types' fields are always available since workflows may need cross-entity conditions
  const getAvailableFields = () => {
    return {
      memberCore: memberCoreFields.map(f => ({ ...f, field_type: 'member_core', entity: 'member', options: f.options || null })),
      memberCustom: memberCustomFields.map(f => ({ 
        id: f.id, 
        label: f.label, 
        type: f.field_type,
        field_type: 'member_custom',
        entity: 'member',
        options: f.options || null
      })),
      orgCore: ORGANIZATION_CORE_FIELDS.map(f => ({ ...f, field_type: 'org_core', entity: 'organization', options: f.options || null })),
      orgCustom: orgCustomFields.map(f => ({ 
        id: f.id, 
        label: f.label, 
        type: f.field_type,
        field_type: 'org_custom',
        entity: 'organization',
        options: f.options || null
      })),
      jobPostingCore: JOB_POSTING_CORE_FIELDS.map(f => ({ ...f, field_type: 'job_posting_core', entity: 'job_posting', options: f.options || null })),
      attendance: ATTENDANCE_FIELDS.map(f => ({ ...f, field_type: 'attendance', entity: 'attendance', options: f.options || null })),
    };
  };
  
  // Flatten all fields for lookups
  const getAllFieldsFlat = () => {
    const fields = getAvailableFields();
    return [...fields.memberCore, ...fields.memberCustom, ...fields.orgCore, ...fields.orgCustom, ...fields.jobPostingCore, ...fields.attendance];
  };
  
  // Get entity-specific fields for triggers and update actions
  const getEntitySpecificFields = (entityType) => {
    let coreFields;
    let customFieldsList = [];
    
    if (entityType === 'organization') {
      coreFields = ORGANIZATION_CORE_FIELDS;
      customFieldsList = orgCustomFields;
    } else if (entityType === 'job_posting') {
      coreFields = JOB_POSTING_CORE_FIELDS;
      customFieldsList = []; // Job postings don't have custom fields
    } else {
      coreFields = memberCoreFields;
      customFieldsList = memberCustomFields;
    }
    
    return {
      core: coreFields.map(f => ({ ...f, field_type: 'core', options: f.options || null })),
      custom: customFieldsList.map(f => ({ 
        id: f.id, 
        label: f.label, 
        type: f.field_type,
        field_type: 'custom',
        options: f.options || null
      }))
    };
  };

  const getSelectedField = (fieldType, fieldId, entityType) => {
    if (fieldType === 'attendance') {
      return ATTENDANCE_FIELDS.find(f => f.id === fieldId);
    }
    if (fieldType === 'core' || fieldType === 'custom') {
      const entityFields = getEntitySpecificFields(entityType || formData.entity_type);
      const pool = fieldType === 'core' ? entityFields.core : entityFields.custom;
      return pool.find(f => f.id === fieldId);
    }
    const allFields = getAllFieldsFlat();
    return allFields.find(f => f.field_type === fieldType && f.id === fieldId);
  };

  const createMutation = useMutation({
    mutationFn: async (data) => {
      return await base44.entities.Workflow.create(data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workflows'] });
      toast.success('Workflow created successfully');
      handleCloseDialog();
    },
    onError: (error) => {
      toast.error('Failed to create workflow: ' + error.message);
    }
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }) => {
      return await base44.entities.Workflow.update(id, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workflows'] });
      toast.success('Workflow updated successfully');
      handleCloseDialog();
    },
    onError: (error) => {
      toast.error('Failed to update workflow: ' + error.message);
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (id) => {
      return await base44.entities.Workflow.delete(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workflows'] });
      toast.success('Workflow deleted');
      setShowDeleteConfirm(false);
      setWorkflowToDelete(null);
    },
    onError: (error) => {
      toast.error('Failed to delete workflow: ' + error.message);
    }
  });

  const toggleActiveMutation = useMutation({
    mutationFn: async ({ id, is_active }) => {
      return await base44.entities.Workflow.update(id, { is_active });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workflows'] });
    },
    onError: (error) => {
      toast.error('Failed to toggle workflow: ' + error.message);
    }
  });

  const handleCloseDialog = () => {
    setShowDialog(false);
    setEditingWorkflow(null);
    setBuilderStep(1);
    setFormData({
      name: '',
      description: '',
      entity_type: 'organization',
      trigger_type: 'field_change',
      trigger_config: { field_id: '', field_type: 'core', operator: 'changed_to', value: '', requires_confirmation: false },
      trigger_mode: 'every_time',
      conditions: [],
      actions: [],
      is_active: true,
      revert_trigger_on_condition_fail: false,
    });
  };

  const handleEditWorkflow = (workflow) => {
    setEditingWorkflow(workflow);
    const existingTriggerConfig = workflow.trigger_config || { field_id: '', field_type: 'core', operator: 'changed_to', value: '' };
    setFormData({
      name: workflow.name || '',
      description: workflow.description || '',
      entity_type: workflow.entity_type || 'organization',
      trigger_type: workflow.trigger_type || 'field_change',
      trigger_config: workflow.trigger_type === 'event_attendance_result'
        ? { ...attendanceTriggerDefaults, ...existingTriggerConfig }
        : { ...existingTriggerConfig, requires_confirmation: existingTriggerConfig.requires_confirmation || false },
      trigger_mode: workflow.trigger_mode || 'every_time',
      conditions: workflow.conditions || [],
      actions: workflow.actions || [],
      is_active: workflow.is_active !== false,
      revert_trigger_on_condition_fail: workflow.revert_trigger_on_condition_fail || false,
    });
    setBuilderStep(1);
    setShowDialog(true);
  };

  const handleDuplicateWorkflow = (workflow) => {
    setEditingWorkflow(null);
    const existingTriggerConfig = workflow.trigger_config || { field_id: '', field_type: 'core', operator: 'changed_to', value: '' };
    setFormData({
      name: `${workflow.name || ''} (Copy)`,
      description: workflow.description || '',
      entity_type: workflow.entity_type || 'organization',
      trigger_type: workflow.trigger_type || 'field_change',
      trigger_config: workflow.trigger_type === 'event_attendance_result'
        ? { ...attendanceTriggerDefaults, ...existingTriggerConfig }
        : { ...existingTriggerConfig, requires_confirmation: existingTriggerConfig.requires_confirmation || false },
      trigger_mode: workflow.trigger_mode || 'every_time',
      conditions: workflow.conditions ? JSON.parse(JSON.stringify(workflow.conditions)) : [],
      actions: workflow.actions ? JSON.parse(JSON.stringify(workflow.actions)) : [],
      is_active: workflow.is_active !== false,
      revert_trigger_on_condition_fail: workflow.revert_trigger_on_condition_fail || false,
    });
    setBuilderStep(1);
    setShowDialog(true);
  };

  const handleSaveWorkflow = () => {
    if (!formData.name.trim()) {
      toast.error('Please enter a workflow name');
      return;
    }
    if (formData.actions.length === 0) {
      toast.error('Please add at least one action');
      return;
    }
    if (formData.trigger_type === 'event_attendance_result') {
      if (!formData.trigger_config?.outcomes?.length) {
        toast.error('Please select at least one attendance outcome');
        return;
      }
      const hasSpecificChild = formData.trigger_config.session_id || formData.trigger_config.agenda_item_id;
      if (hasSpecificChild && !formData.trigger_config.event_id) {
        toast.error('Please select the parent event for this attendance target');
        return;
      }
    }

    const payload = {
      ...formData,
      updated_at: new Date().toISOString(),
    };

    try {
      payload.actions = formData.actions.map(action => {
        if (action.type !== 'update_field' || !isWorkflowCommunicationConfig(action.config)) return action;
        const config = normalizeWorkflowCommunicationConfig(action.config, formData.entity_type);
        if (categoriesLoading || categoriesError) throw new Error('Communication categories must load before saving');
        if (config.communication_subscription.category_ids.some(id =>
          !communicationCategories.some(category => category.id === id && category.is_active !== false && !category.system_key))) {
          throw new Error('Remove unavailable communication categories before saving');
        }
        return { ...action, config };
      });
    } catch (error) {
      toast.error(error.message);
      return;
    }

    if (editingWorkflow) {
      updateMutation.mutate({ id: editingWorkflow.id, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const addCondition = () => {
    setFormData(prev => ({
      ...prev,
      conditions: [
        ...prev.conditions,
        formData.trigger_type === 'event_attendance_result'
          ? { field_id: '', field_type: 'attendance', operator: 'equals', value: '', logic: 'AND' }
          : { field_id: '', field_type: 'core', operator: 'equals', value: '', logic: 'AND' }
      ]
    }));
  };

  const updateCondition = (index, updates) => {
    setFormData(prev => ({
      ...prev,
      conditions: prev.conditions.map((c, i) => i === index ? { ...c, ...updates } : c)
    }));
  };

  const removeCondition = (index) => {
    setFormData(prev => ({
      ...prev,
      conditions: prev.conditions.filter((_, i) => i !== index)
    }));
  };

  const addAction = (type) => {
    const newAction = { type };
    if (type === 'send_email') {
      newAction.config = { 
        to: '', 
        to_mode: 'manual',
        cc: '',
        cc_mode: 'manual',
        bcc: '',
        bcc_mode: 'manual',
        subject: '', 
        body: '' 
      };
    } else if (type === 'update_field') {
      newAction.config = { field_id: '', field_type: 'core', value: '' };
    }
    setFormData(prev => ({
      ...prev,
      actions: [...prev.actions, newAction]
    }));
  };

  const updateAction = (index, updates) => {
    setFormData(prev => ({
      ...prev,
      actions: prev.actions.map((a, i) => i === index ? { ...a, ...updates } : a)
    }));
  };

  const removeAction = (index) => {
    setFormData(prev => ({
      ...prev,
      actions: prev.actions.filter((_, i) => i !== index)
    }));
  };

  const availableFieldsGrouped = getAvailableFields();
  const availableFieldsFlat = getAllFieldsFlat();

  if (!accessChecked) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  return (
    <div className="container mx-auto py-6 px-4 max-w-7xl">
      <div className="flex items-center justify-between mb-6 max-lg:flex-wrap max-lg:gap-3">
        <div className="flex items-center gap-3">
          <Zap className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">Workflow Automation</h1>
            <p className="text-muted-foreground">Automate actions based on field changes</p>
          </div>
        </div>
        <Button onClick={() => setShowDialog(true)} data-testid="button-create-workflow">
          <Plus className="h-4 w-4 mr-2" />
          Create Workflow
        </Button>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="workflows" data-testid="tab-workflows">
            <Zap className="h-4 w-4 mr-2" />
            Workflows
          </TabsTrigger>
          <TabsTrigger value="logs" data-testid="tab-logs">
            <History className="h-4 w-4 mr-2" />
            Execution Logs
          </TabsTrigger>
        </TabsList>

        <TabsContent value="workflows">
          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
            </div>
          ) : workflows.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-12">
                <Zap className="h-12 w-12 text-muted-foreground mb-4" />
                <h3 className="text-lg font-medium mb-2">No Workflows Yet</h3>
                <p className="text-muted-foreground text-center mb-4">
                  Create your first workflow to automate actions based on field changes.
                </p>
                <Button onClick={() => setShowDialog(true)}>
                  <Plus className="h-4 w-4 mr-2" />
                  Create Workflow
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4">
              {workflows.map((workflow) => (
                <Card key={workflow.id} className="hover-elevate" data-testid={`card-workflow-${workflow.id}`}>
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between">
                      <div className="flex items-start gap-4">
                        <div className={`p-2 rounded-lg ${workflow.is_active ? 'bg-green-100 dark:bg-green-900/30' : 'bg-gray-100 dark:bg-gray-800'}`}>
                          <Zap className={`h-5 w-5 ${workflow.is_active ? 'text-green-600' : 'text-gray-400'}`} />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 mb-1">
                            <h3 className="font-semibold">{workflow.name}</h3>
                            <Badge variant={workflow.is_active ? "default" : "secondary"}>
                              {workflow.is_active ? 'Active' : 'Inactive'}
                            </Badge>
                            <Badge variant="outline">
                              {workflow.entity_type === 'organization' ? (
                                <><Building2 className="h-3 w-3 mr-1" /> Organisation</>
                              ) : workflow.entity_type === 'job_posting' ? (
                                <><Briefcase className="h-3 w-3 mr-1" /> Job Posting</>
                              ) : (
                                <><User className="h-3 w-3 mr-1" /> Member</>
                              )}
                            </Badge>
                          </div>
                          {workflow.description && (
                            <p className="text-sm text-muted-foreground mb-2">{workflow.description}</p>
                          )}
                          <div className="flex items-center gap-4 text-xs text-muted-foreground">
                            <span>
                              Trigger: {TRIGGER_TYPES.find(t => t.value === workflow.trigger_type)?.label || workflow.trigger_type}
                            </span>
                            <span>
                              {workflow.actions?.length || 0} action(s)
                            </span>
                            {workflow.conditions?.length > 0 && (
                              <span>
                                {workflow.conditions.length} condition(s){workflow.revert_trigger_on_condition_fail ? ' (reverts trigger)' : ''}
                              </span>
                            )}
                            <span className={workflow.trigger_mode === 'once_per_record' ? 'text-warning dark:text-warning font-medium' : ''}>
                              {workflow.trigger_mode === 'once_per_record' ? 'Runs once per record' : 'Runs every time'}
                            </span>
                            {workflow.trigger_type === 'field_change' && workflow.trigger_config?.requires_confirmation && (
                              <span className="text-blue-600 dark:text-blue-400 font-medium flex items-center gap-1">
                                <AlertTriangle className="h-3 w-3" />
                                Requires confirmation
                              </span>
                            )}
                            {workflow.trigger_type === 'scheduled' && (
                              <span className="flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                {(workflow.trigger_config?.frequency || 'daily') === 'hourly'
                                  ? 'Hourly'
                                  : `Daily at ${workflow.trigger_config?.run_time || '00:00'} UTC`}
                              </span>
                            )}
                            {workflow.trigger_type === 'event_attendance_result' && (
                              <span>
                                Outcomes: {(workflow.trigger_config?.outcomes || [])
                                  .map(attendanceOutcomeLabel).join(', ') || 'None selected'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={workflow.is_active}
                          onCheckedChange={(checked) => toggleActiveMutation.mutate({ id: workflow.id, is_active: checked })}
                          data-testid={`switch-workflow-active-${workflow.id}`}
                        />
                        {workflow.trigger_type !== 'event_attendance_result' && (
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Run against all records"
                            onClick={() => openBackfillDialog(workflow)}
                            data-testid={`button-run-all-records-${workflow.id}`}
                          >
                            <Play className="h-4 w-4" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" onClick={() => handleEditWorkflow(workflow)} data-testid={`button-edit-workflow-${workflow.id}`}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => handleDuplicateWorkflow(workflow)} data-testid={`button-duplicate-workflow-${workflow.id}`}>
                          <Copy className="h-4 w-4" />
                        </Button>
                        <Button 
                          variant="ghost" 
                          size="icon" 
                          onClick={() => {
                            setWorkflowToDelete(workflow);
                            setShowDeleteConfirm(true);
                          }}
                          data-testid={`button-delete-workflow-${workflow.id}`}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="logs">
          {workflowLogs.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-12">
                <History className="h-12 w-12 text-muted-foreground mb-4" />
                <h3 className="text-lg font-medium mb-2">No Execution Logs</h3>
                <p className="text-muted-foreground text-center">
                  Workflow execution logs will appear here once workflows are triggered.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {workflowLogs.map((log) => {
                const workflow = workflows.find(w => w.id === log.workflow_id);
                const attendance = getAttendanceLogData(log.trigger_data);
                const attendanceDuration = formatAttendanceDuration(attendance?.duration_seconds);
                const attendee = attendance?.attendee_name || attendance?.participant_name ||
                  attendance?.attendee_email || attendance?.participant_email ||
                  (attendance?.member_id ? `Member ${attendance.member_id}` : null);
                const target = attendance?.target_name || attendance?.session_title ||
                  attendance?.agenda_item_title || attendance?.event_title ||
                  (attendance?.target_type && attendance?.target_id
                    ? `${String(attendance.target_type).replaceAll('_', ' ')} ${attendance.target_id}`
                    : null);
                return (
                  <Card key={log.id} data-testid={`card-log-${log.id}`}>
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between">
                        <div className="flex items-start gap-3">
                          {log.status === 'success' ? (
                            <CheckCircle2 className="h-5 w-5 text-green-500 mt-0.5" />
                          ) : log.status === 'partial' ? (
                            <AlertCircle className="h-5 w-5 text-warning mt-0.5" />
                          ) : log.status === 'skipped' ? (
                            <Pause className="h-5 w-5 text-muted-foreground mt-0.5" />
                          ) : (
                            <XCircle className="h-5 w-5 text-red-500 mt-0.5" />
                          )}
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="font-medium">{workflow?.name || 'Unknown Workflow'}</p>
                              {log.trigger_data?.trigger_type === 'manual_backfill' && (
                                <Badge variant="outline" data-testid={`badge-manual-run-${log.id}`}>
                                  <Play className="h-3 w-3 mr-1" />
                                  Manual run
                                </Badge>
                              )}
                              {log.trigger_data?.system_initiated === true && (
                                <Badge variant="outline" data-testid={`badge-system-initiated-${log.id}`}>
                                  {log.trigger_data?.triggered_by_workflow?.name
                                    ? `Triggered by: ${log.trigger_data.triggered_by_workflow.name}`
                                    : 'Triggered by workflow'}
                                </Badge>
                              )}
                              {log.status === 'skipped' && (
                                <Badge variant="secondary" data-testid={`badge-skipped-${log.id}`}>
                                  {log.trigger_data?.reason === 'chain_loop_guard'
                                    ? 'Skipped — would loop back to a workflow already run in this chain'
                                    : log.trigger_data?.reason === 'chain_depth_cap'
                                    ? 'Skipped — workflow chain limit reached'
                                    : 'Skipped — conditions not met'}
                                </Badge>
                              )}
                              {attendance?.outcome && (
                                <Badge
                                  variant={attendance.outcome === 'attended' ? 'default' : 'secondary'}
                                  data-testid={`badge-attendance-outcome-${log.id}`}
                                >
                                  Attendance: {attendanceOutcomeLabel(attendance.outcome)}
                                </Badge>
                              )}
                            </div>
                            {attendance ? (
                              <div className="mt-1 space-y-0.5 text-sm text-muted-foreground" data-testid={`attendance-log-details-${log.id}`}>
                                <p>
                                  {[attendee, target].filter(Boolean).join(' — ') || `${log.entity_type} #${log.entity_id}`}
                                </p>
                                <p className="text-xs">
                                  {[
                                    attendanceDuration && `Duration ${attendanceDuration}`,
                                    attendance.threshold_minutes != null && `Threshold ${attendance.threshold_minutes} min`,
                                    attendance.provider && `Provider ${attendance.provider}`,
                                    (attendance.ticket_name || attendance.ticket_label) &&
                                      `Ticket ${attendance.ticket_name || attendance.ticket_label}`,
                                    attendance.booking_id && `Booking ${attendance.booking_id}`,
                                  ].filter(Boolean).join(' · ')}
                                </p>
                              </div>
                            ) : (
                              <p className="text-sm text-muted-foreground">
                                {log.entity_type} #{log.entity_id}
                              </p>
                            )}
                            {log.error_message && (
                              <p className="text-sm text-red-500 mt-1">{log.error_message}</p>
                            )}
                            {Array.isArray(log.actions_executed) && log.actions_executed.some(a => a?.status === 'skipped' || a?.status === 'failed') && (
                              <div className="mt-1 space-y-0.5" data-testid={`action-problems-${log.id}`}>
                                {log.actions_executed.filter(a => a?.status === 'skipped' || a?.status === 'failed').map((a, idx) => (
                                  <p key={idx} className={`text-xs ${a.status === 'failed' ? 'text-red-500' : 'text-warning'}`}>
                                    {a.status === 'failed' ? '✗' : '⏸'} {a.action_type || 'Action'} {a.status === 'failed' ? 'failed' : 'skipped'}{a.message ? ` — ${a.message}` : a.error ? ` — ${a.error}` : ''}
                                  </p>
                                ))}
                              </div>
                            )}
                            {(log.actions_executed || []).flatMap((action, actionIndex) =>
                              (action.result?.categories || []).map(outcome => (
                                <p key={`${actionIndex}-${outcome.category_id}`} className="text-xs mt-1">
                                  {outcome.is_subscribed ? 'Subscribe' : 'Unsubscribe'} · {outcome.category_id}: {outcome.status} · {outcome.reason}
                                  {outcome.error ? ` — ${outcome.error}` : ''}
                                </p>
                              )))}
                            {log.status === 'skipped' && Array.isArray(log.trigger_data?.condition_results) && log.trigger_data.condition_results.length > 0 && (
                              <div className="mt-1 space-y-0.5" data-testid={`skip-conditions-${log.id}`}>
                                {log.trigger_data.condition_results.map((cr, idx) => (
                                  <p key={idx} className={`text-xs ${cr.met ? 'text-muted-foreground' : 'text-warning'}`}>
                                    {cr.met ? '✓' : '✗'} {attendanceFieldLabel(cr.field_id)} {String(cr.operator || '').replaceAll('_', ' ')} “{String(cr.expected ?? '')}” — actual: “{String(cr.actual ?? '')}”
                                  </p>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Clock className="h-4 w-4" />
                          {log.executed_at ? format(new Date(log.executed_at), 'MMM d, yyyy HH:mm') : '-'}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={showDialog} onOpenChange={(open) => !open && handleCloseDialog()}>
        <DialogContent className="max-w-3xl h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>
              {editingWorkflow ? 'Edit Workflow' : 'Create Workflow'}
            </DialogTitle>
            <DialogDescription>
              Define triggers, conditions, and actions for your automation
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center justify-center gap-2 py-4">
            {[1, 2, 3, 4].map((step) => (
              <div key={step} className="flex items-center">
                <button
                  onClick={() => setBuilderStep(step)}
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium transition-colors ${
                    builderStep === step 
                      ? 'bg-primary text-primary-foreground' 
                      : builderStep > step 
                        ? 'bg-green-500 text-white' 
                        : 'bg-muted text-muted-foreground'
                  }`}
                  data-testid={`button-step-${step}`}
                >
                  {builderStep > step ? <CheckCircle2 className="h-4 w-4" /> : step}
                </button>
                {step < 4 && (
                  <div className={`w-12 h-0.5 mx-1 ${builderStep > step ? 'bg-green-500' : 'bg-muted'}`} />
                )}
              </div>
            ))}
          </div>
          <div className="flex justify-center gap-8 text-xs text-muted-foreground mb-4">
            <span className={builderStep === 1 ? 'text-primary font-medium' : ''}>Basics</span>
            <span className={builderStep === 2 ? 'text-primary font-medium' : ''}>Trigger</span>
            <span className={builderStep === 3 ? 'text-primary font-medium' : ''}>Conditions</span>
            <span className={builderStep === 4 ? 'text-primary font-medium' : ''}>Actions</span>
          </div>

          <ScrollArea className="flex-1 min-h-0 px-1 pb-4">
            {builderStep === 1 && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="name">Workflow Name *</Label>
                  <Input
                    id="name"
                    value={formData.name}
                    onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                    placeholder="e.g., Send welcome email when status changes"
                    data-testid="input-workflow-name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="description">Description</Label>
                  <Textarea
                    id="description"
                    value={formData.description}
                    onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                    placeholder="Describe what this workflow does..."
                    data-testid="input-workflow-description"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Entity Type</Label>
                  <div className="grid grid-cols-3 gap-3">
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, entity_type: 'organization',
                        actions: clearIncompatibleCommunicationActions(prev.actions, 'organization') }))}
                      className={`p-4 rounded-lg border-2 flex flex-col items-center gap-2 transition-colors ${
                        formData.entity_type === 'organization' 
                          ? 'border-primary bg-primary/5' 
                          : 'border-border hover:border-primary/50'
                      }`}
                      data-testid="button-entity-organization"
                    >
                      <Building2 className="h-6 w-6" />
                      <div className="text-center">
                        <p className="font-medium">Organisation</p>
                        <p className="text-xs text-muted-foreground">Trigger on org changes</p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, entity_type: 'member' }))}
                      className={`p-4 rounded-lg border-2 flex flex-col items-center gap-2 transition-colors ${
                        formData.entity_type === 'member' 
                          ? 'border-primary bg-primary/5' 
                          : 'border-border hover:border-primary/50'
                      }`}
                      data-testid="button-entity-member"
                    >
                      <User className="h-6 w-6" />
                      <div className="text-center">
                        <p className="font-medium">Member</p>
                        <p className="text-xs text-muted-foreground">Trigger on member changes</p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, entity_type: 'job_posting',
                        actions: clearIncompatibleCommunicationActions(prev.actions, 'job_posting') }))}
                      className={`p-4 rounded-lg border-2 flex flex-col items-center gap-2 transition-colors ${
                        formData.entity_type === 'job_posting' 
                          ? 'border-primary bg-primary/5' 
                          : 'border-border hover:border-primary/50'
                      }`}
                      data-testid="button-entity-job-posting"
                    >
                      <Briefcase className="h-6 w-6" />
                      <div className="text-center">
                        <p className="font-medium">Job Posting</p>
                        <p className="text-xs text-muted-foreground">Trigger on job changes</p>
                      </div>
                    </button>
                  </div>
                </div>
                
                <Separator className="my-4" />
                
                <div className="space-y-2">
                  <Label>Trigger Mode</Label>
                  <p className="text-sm text-muted-foreground mb-3">
                    Control how often this workflow runs for each record
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, trigger_mode: 'every_time' }))}
                      className={`p-4 rounded-lg border-2 flex items-center gap-3 transition-colors ${
                        formData.trigger_mode === 'every_time' 
                          ? 'border-primary bg-primary/5' 
                          : 'border-border hover:border-primary/50'
                      }`}
                      data-testid="button-trigger-mode-every-time"
                    >
                      <Clock className="h-6 w-6" />
                      <div className="text-left">
                        <p className="font-medium">Every Time</p>
                        <p className="text-xs text-muted-foreground">Run each time the trigger condition is met</p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, trigger_mode: 'once_per_record' }))}
                      className={`p-4 rounded-lg border-2 flex items-center gap-3 transition-colors ${
                        formData.trigger_mode === 'once_per_record' 
                          ? 'border-primary bg-primary/5' 
                          : 'border-border hover:border-primary/50'
                      }`}
                      data-testid="button-trigger-mode-once"
                    >
                      <CheckCircle2 className="h-6 w-6" />
                      <div className="text-left">
                        <p className="font-medium">Only Once</p>
                        <p className="text-xs text-muted-foreground">Run only the first time per record (prevents duplicates)</p>
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {builderStep === 2 && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>Trigger Type</Label>
                  <div className="grid gap-3">
                    {TRIGGER_TYPES.map((trigger) => (
                      <button
                        key={trigger.value}
                        type="button"
                        onClick={() => setFormData(prev => ({
                          ...prev,
                          entity_type: trigger.value === 'event_attendance_result' ? 'member' : prev.entity_type,
                          trigger_type: trigger.value,
                          trigger_config: trigger.value === 'event_attendance_result'
                            ? { ...attendanceTriggerDefaults }
                            : trigger.value === 'field_change'
                              ? {
                                  field_id: '',
                                  field_type: 'core',
                                  operator: 'changed_to',
                                  value: '',
                                  requires_confirmation: false,
                                }
                              : trigger.value === 'scheduled'
                                ? { frequency: 'daily', run_time: '00:00' }
                                : {},
                        }))}
                        className={`p-4 rounded-lg border-2 text-left transition-colors ${
                          formData.trigger_type === trigger.value 
                            ? 'border-primary bg-primary/5' 
                            : 'border-border hover:border-primary/50'
                        }`}
                        data-testid={`button-trigger-${trigger.value}`}
                      >
                        <p className="font-medium">{trigger.label}</p>
                        <p className="text-sm text-muted-foreground">{trigger.description}</p>
                      </button>
                    ))}
                  </div>
                </div>

                {formData.trigger_type === 'field_change' && (
                  <div className="space-y-4 p-4 bg-muted/50 rounded-lg">
                    <div className="space-y-2">
                      <Label>When this field</Label>
                      <Select
                        value={`${formData.trigger_config.field_type}:${formData.trigger_config.field_id}`}
                        onValueChange={(val) => {
                          const [fieldType, fieldId] = val.split(':');
                          setFormData(prev => ({
                            ...prev,
                            trigger_config: { ...prev.trigger_config, field_type: fieldType, field_id: fieldId }
                          }));
                        }}
                      >
                        <SelectTrigger data-testid="select-trigger-field">
                          <SelectValue placeholder="Select a field" />
                        </SelectTrigger>
                        <SelectContent className="max-h-[300px] overflow-y-auto">
                          <SelectGroup>
                            <SelectLabel>Core Fields</SelectLabel>
                            {getEntitySpecificFields(formData.entity_type).core.map((field) => (
                              <SelectItem key={`core:${field.id}`} value={`core:${field.id}`}>
                                {field.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                          {getEntitySpecificFields(formData.entity_type).custom.length > 0 && (
                            <SelectGroup>
                              <SelectLabel>Custom Fields</SelectLabel>
                              {getEntitySpecificFields(formData.entity_type).custom.map((field) => (
                                <SelectItem key={`custom:${field.id}`} value={`custom:${field.id}`}>
                                  {field.label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2">
                      <Label>Operator</Label>
                      <Select
                        value={formData.trigger_config.operator}
                        onValueChange={(val) => setFormData(prev => ({
                          ...prev,
                          trigger_config: { ...prev.trigger_config, operator: val }
                        }))}
                      >
                        <SelectTrigger data-testid="select-trigger-operator">
                          <SelectValue placeholder="Select operator" />
                        </SelectTrigger>
                        <SelectContent>
                          {CONDITION_OPERATORS.map((op) => (
                            <SelectItem key={op.value} value={op.value}>{op.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {!['is_empty', 'is_not_empty'].includes(formData.trigger_config.operator) && (() => {
                      const selectedField = preserveWorkflowRoleValue(getSelectedField(formData.trigger_config.field_type, formData.trigger_config.field_id), formData.trigger_config.value);
                      const hasOptions = selectedField?.type === 'dropdown' || selectedField?.options?.length > 0;
                      
                      return (
                        <div className="space-y-2">
                          <Label>Value</Label>
                          {hasOptions ? (
                            <Select
                              value={formData.trigger_config.value || ''}
                              onValueChange={(val) => val && setFormData(prev => ({
                                ...prev,
                                trigger_config: { ...prev.trigger_config, value: val }
                              }))}
                            >
                              <SelectTrigger data-testid="select-trigger-value">
                                <SelectValue placeholder="Select a value" />
                              </SelectTrigger>
                              <SelectContent>
                                {(selectedField.options || []).map((option) => (
                                  <SelectItem key={option.value || option.label} value={option.value || option.label}>
                                    {option.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              value={formData.trigger_config.value || ''}
                              onChange={(e) => setFormData(prev => ({
                                ...prev,
                                trigger_config: { ...prev.trigger_config, value: e.target.value }
                              }))}
                              placeholder="Enter value"
                              data-testid="input-trigger-value"
                            />
                          )}
                        </div>
                      );
                    })()}

                    <Separator className="my-4" />
                    
                    <div className="flex items-center justify-between">
                      <div className="space-y-0.5">
                        <Label htmlFor="requires-confirmation">Requires user confirmation</Label>
                        <p className="text-xs text-muted-foreground">
                          When enabled, a confirmation dialog will appear before running this workflow
                        </p>
                      </div>
                      <Switch
                        id="requires-confirmation"
                        checked={formData.trigger_config.requires_confirmation || false}
                        onCheckedChange={(checked) => setFormData(prev => ({
                          ...prev,
                          trigger_config: { ...prev.trigger_config, requires_confirmation: checked }
                        }))}
                        data-testid="switch-requires-confirmation"
                      />
                    </div>
                  </div>
                )}

                {formData.trigger_type === 'event_attendance_result' && (
                  <div className="space-y-5 p-4 bg-muted/50 rounded-lg" data-testid="attendance-trigger-config">
                    <div className="space-y-2">
                      <Label>Final attendance outcomes *</Label>
                      <div className="grid grid-cols-3 gap-2">
                        {ATTENDANCE_OUTCOMES.map((outcome) => {
                          const selected = (formData.trigger_config.outcomes || []).includes(outcome.value);
                          return (
                            <label
                              key={outcome.value}
                              className={`flex items-center gap-2 rounded-md border p-3 cursor-pointer ${
                                selected ? 'border-primary bg-primary/5' : 'border-border'
                              }`}
                            >
                              <Checkbox
                                checked={selected}
                                onCheckedChange={(checked) => setFormData(prev => {
                                  const current = prev.trigger_config.outcomes || [];
                                  const outcomes = checked
                                    ? [...new Set([...current, outcome.value])]
                                    : current.filter(value => value !== outcome.value);
                                  return {
                                    ...prev,
                                    trigger_config: { ...prev.trigger_config, outcomes },
                                  };
                                })}
                                data-testid={`checkbox-attendance-outcome-${outcome.value}`}
                              />
                              <span className="text-sm">{outcome.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label>Event (optional)</Label>
                      <Select
                        value={formData.trigger_config.event_id || '__all__'}
                        onValueChange={(value) => {
                          const event = attendanceEvents.find(item => item.id === value);
                          setFormData(prev => ({
                            ...prev,
                            trigger_config: {
                              ...prev.trigger_config,
                              event_id: value === '__all__' ? '' : value,
                              event_type: event?.workflow_event_type || '',
                              session_id: '',
                              agenda_item_id: '',
                            },
                          }));
                        }}
                      >
                        <SelectTrigger data-testid="select-attendance-event">
                          <SelectValue placeholder="All events" />
                        </SelectTrigger>
                        <SelectContent className="max-h-[300px]">
                          <SelectItem value="__all__">All events</SelectItem>
                          {attendanceEvents.map(event => (
                            <SelectItem key={`${event.workflow_event_type}:${event.id}`} value={event.id}>
                              {event.title || event.name || `Event ${event.id}`}
                              {event.workflow_event_type === 'complex_event' ? ' (complex event)' : ''}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground">
                        Leave this as all events to run for any workspace event with attendance tracking.
                      </p>
                    </div>

                    {selectedAttendanceEventType === 'complex_event' && (
                      <div className="space-y-2">
                        <Label>Session (optional)</Label>
                        <Select
                          value={formData.trigger_config.session_id || '__all__'}
                          onValueChange={(value) => setFormData(prev => ({
                            ...prev,
                            trigger_config: {
                              ...prev.trigger_config,
                              session_id: value === '__all__' ? '' : value,
                              agenda_item_id: '',
                            },
                          }))}
                        >
                          <SelectTrigger data-testid="select-attendance-session">
                            <SelectValue placeholder="All sessions" />
                          </SelectTrigger>
                          <SelectContent className="max-h-[300px]">
                            <SelectItem value="__all__">All sessions / event-level result</SelectItem>
                            {attendanceSessions.map(session => (
                              <SelectItem key={session.id} value={session.id}>
                                {session.title || session.name || `Session ${session.id}`}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {selectedAttendanceEventType === 'event' && (
                      <div className="space-y-2">
                        <Label>Agenda item (optional)</Label>
                        <Select
                          value={formData.trigger_config.agenda_item_id || '__all__'}
                          onValueChange={(value) => setFormData(prev => ({
                            ...prev,
                            trigger_config: {
                              ...prev.trigger_config,
                              agenda_item_id: value === '__all__' ? '' : value,
                              session_id: '',
                            },
                          }))}
                        >
                          <SelectTrigger data-testid="select-attendance-agenda-item">
                            <SelectValue placeholder="All agenda items" />
                          </SelectTrigger>
                          <SelectContent className="max-h-[300px]">
                            <SelectItem value="__all__">All agenda items / event-level result</SelectItem>
                            {attendanceAgendaItems.map(item => (
                              <SelectItem key={item.id} value={item.id}>
                                {item.description || item.title || item.name || `Agenda item ${item.id}`}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    <div className="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-100">
                      Attendance results are finalised after the provider report has been processed. The
                      workflow runs from that final result—not from a join, leave, or check-in event—so
                      duration, threshold, booking matching, and absent attendees are settled first.
                    </div>
                  </div>
                )}

                {formData.trigger_type === 'scheduled' && (
                  <div className="space-y-4 p-4 bg-muted/50 rounded-lg">
                    <p className="text-sm text-muted-foreground">
                      This workflow runs on a schedule and checks every {formData.entity_type === 'organization' ? 'organisation' : formData.entity_type === 'job_posting' ? 'job posting' : 'member'} record against the conditions you set in the next step, then runs the actions for any record that matches. Use date conditions (e.g. "Closing Date is within next 7 days") to target records by date.
                    </p>
                    <div className="space-y-2">
                      <Label>Frequency</Label>
                      <Select
                        value={formData.trigger_config?.frequency || 'daily'}
                        onValueChange={(val) => setFormData(prev => ({
                          ...prev,
                          trigger_config: { ...prev.trigger_config, frequency: val }
                        }))}
                      >
                        <SelectTrigger data-testid="select-schedule-frequency">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="daily">Daily</SelectItem>
                          <SelectItem value="hourly">Hourly</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {(formData.trigger_config?.frequency || 'daily') === 'daily' && (
                      <div className="space-y-2">
                        <Label>Run time (UTC)</Label>
                        <Input
                          type="time"
                          value={formData.trigger_config?.run_time || '00:00'}
                          onChange={(e) => setFormData(prev => ({
                            ...prev,
                            trigger_config: { ...prev.trigger_config, run_time: e.target.value }
                          }))}
                          data-testid="input-schedule-run-time"
                        />
                        <p className="text-xs text-muted-foreground">
                          The workflow runs once a day at this time. Times are in UTC.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {builderStep === 3 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-medium">Additional Conditions</p>
                    <p className="text-sm text-muted-foreground">Optional: Add conditions that must also be met</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={addCondition} data-testid="button-add-condition">
                    <Plus className="h-4 w-4 mr-2" />
                    Add Condition
                  </Button>
                </div>

                {formData.conditions.length === 0 ? (
                  <Card>
                    <CardContent className="flex flex-col items-center justify-center py-8">
                      <Filter className="h-8 w-8 text-muted-foreground mb-2" />
                      <p className="text-sm text-muted-foreground">No additional conditions</p>
                      <p className="text-xs text-muted-foreground">The workflow will run whenever the trigger fires</p>
                    </CardContent>
                  </Card>
                ) : (
                  <div className="space-y-3">
                    {formData.conditions.map((condition, index) => (
                      <Card key={index}>
                        <CardContent className="p-4">
                          <div className="flex items-start gap-3">
                            {index > 0 && (
                              <Select
                                value={condition.logic}
                                onValueChange={(val) => updateCondition(index, { logic: val })}
                              >
                                <SelectTrigger className="w-20">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="AND">AND</SelectItem>
                                  <SelectItem value="OR">OR</SelectItem>
                                </SelectContent>
                              </Select>
                            )}
                            <div className="flex-1 grid grid-cols-3 gap-3">
                              <Select
                                value={`${condition.field_type}:${condition.field_id}`}
                                onValueChange={(val) => {
                                  const [fieldType, fieldId] = val.split(':');
                                  const selected = getSelectedField(fieldType, fieldId);
                                  const operator = getOperatorsForField(selected)[0]?.value || 'equals';
                                  updateCondition(index, {
                                    field_type: fieldType,
                                    field_id: fieldId,
                                    operator,
                                    value: '',
                                  });
                                }}
                              >
                                <SelectTrigger>
                                  <SelectValue placeholder="Select field" />
                                </SelectTrigger>
                                <SelectContent className="max-h-[300px] overflow-y-auto">
                                  {formData.trigger_type === 'event_attendance_result' && (
                                    <SelectGroup>
                                      <SelectLabel>Attendance Result Fields</SelectLabel>
                                      {availableFieldsGrouped.attendance.map((field) => (
                                        <SelectItem key={`attendance:${field.id}`} value={`attendance:${field.id}`}>
                                          {field.label}
                                        </SelectItem>
                                      ))}
                                    </SelectGroup>
                                  )}
                                  <SelectGroup>
                                    <SelectLabel>Member Core Fields</SelectLabel>
                                    {availableFieldsGrouped.memberCore.map((field) => (
                                      <SelectItem key={`member_core:${field.id}`} value={`member_core:${field.id}`}>
                                        {field.label}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                  {availableFieldsGrouped.memberCustom.length > 0 && (
                                    <SelectGroup>
                                      <SelectLabel>Member Custom Fields</SelectLabel>
                                      {availableFieldsGrouped.memberCustom.map((field) => (
                                        <SelectItem key={`member_custom:${field.id}`} value={`member_custom:${field.id}`}>
                                          {field.label}
                                        </SelectItem>
                                      ))}
                                    </SelectGroup>
                                  )}
                                  <SelectGroup>
                                    <SelectLabel>Organisation Core Fields</SelectLabel>
                                    {availableFieldsGrouped.orgCore.map((field) => (
                                      <SelectItem key={`org_core:${field.id}`} value={`org_core:${field.id}`}>
                                        {field.label}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                  {availableFieldsGrouped.orgCustom.length > 0 && (
                                    <SelectGroup>
                                      <SelectLabel>Organisation Custom Fields</SelectLabel>
                                      {availableFieldsGrouped.orgCustom.map((field) => (
                                        <SelectItem key={`org_custom:${field.id}`} value={`org_custom:${field.id}`}>
                                          {field.label}
                                        </SelectItem>
                                      ))}
                                    </SelectGroup>
                                  )}
                                  <SelectGroup>
                                    <SelectLabel>Job Posting Fields</SelectLabel>
                                    {availableFieldsGrouped.jobPostingCore.map((field) => (
                                      <SelectItem key={`job_posting_core:${field.id}`} value={`job_posting_core:${field.id}`}>
                                        {field.label}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                              <Select
                                value={condition.operator}
                                onValueChange={(val) => updateCondition(index, {
                                  operator: val,
                                  ...(NO_VALUE_OPERATORS.includes(val) ? { value: '' } : {}),
                                })}
                              >
                                <SelectTrigger>
                                  <SelectValue placeholder="Operator" />
                                </SelectTrigger>
                                <SelectContent>
                                  {getOperatorsForField(getSelectedField(condition.field_type, condition.field_id)).map((op) => (
                                    <SelectItem key={op.value} value={op.value}>{op.label}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {!NO_VALUE_OPERATORS.includes(condition.operator) && (() => {
                                const conditionField = preserveWorkflowRoleValue(getSelectedField(condition.field_type, condition.field_id), condition.value);
                                const hasConditionOptions = conditionField?.type === 'dropdown' || conditionField?.options?.length > 0;

                                if (RELATIVE_DATE_OPERATORS.includes(condition.operator)) {
                                  return (
                                    <Input
                                      type="number"
                                      min="0"
                                      value={condition.value || ''}
                                      onChange={(e) => updateCondition(index, { value: e.target.value })}
                                      placeholder="Number of days"
                                    />
                                  );
                                }

                                return hasConditionOptions ? (
                                  <Select
                                    value={condition.value || ''}
                                    onValueChange={(val) => val && updateCondition(index, { value: val })}
                                  >
                                    <SelectTrigger>
                                      <SelectValue placeholder="Select value" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {(conditionField.options || []).map((option) => (
                                        <SelectItem key={option.value || option.label} value={option.value || option.label}>
                                          {option.label}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                ) : (
                                  <Input
                                    type={conditionField?.type === 'number' ? 'number' : 'text'}
                                    value={condition.value || ''}
                                    onChange={(e) => updateCondition(index, { value: e.target.value })}
                                    placeholder="Value"
                                  />
                                );
                              })()}
                            </div>
                            <Button 
                              variant="ghost" 
                              size="icon" 
                              onClick={() => removeCondition(index)}
                              data-testid={`button-remove-condition-${index}`}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}

                {formData.conditions.length > 0 && formData.trigger_type === 'field_change' && (
                  <Card>
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="font-medium text-sm">Revert trigger if conditions not met</p>
                          <p className="text-xs text-muted-foreground">
                            If conditions fail, the field that triggered this workflow will be reverted to its previous value
                          </p>
                        </div>
                        <Switch
                          checked={formData.revert_trigger_on_condition_fail}
                          onCheckedChange={(checked) => setFormData(prev => ({ ...prev, revert_trigger_on_condition_fail: checked }))}
                          data-testid="switch-revert-trigger"
                        />
                      </div>
                    </CardContent>
                  </Card>
                )}
              </div>
            )}

            {builderStep === 4 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-medium">Actions</p>
                    <p className="text-sm text-muted-foreground">Define what happens when the workflow triggers</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {ACTION_TYPES.map((action) => (
                    <button
                      key={action.value}
                      type="button"
                      onClick={() => addAction(action.value)}
                      className="p-4 rounded-lg border-2 border-dashed border-border hover:border-primary/50 text-left transition-colors"
                      data-testid={`button-add-action-${action.value}`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <action.icon className="h-5 w-5" />
                        <p className="font-medium">{action.label}</p>
                      </div>
                      <p className="text-xs text-muted-foreground">{action.description}</p>
                    </button>
                  ))}
                </div>

                {formData.actions.length > 0 && (
                  <div className="space-y-3 mt-4">
                    <Separator />
                    <p className="font-medium">Configured Actions</p>
                    {formData.actions.map((action, index) => (
                      <Card key={index}>
                        <CardContent className="p-4">
                          <div className="flex items-start justify-between mb-3">
                            <div className="flex items-center gap-2">
                              <Badge variant="secondary" className="uppercase text-xs">
                                {index + 1}
                              </Badge>
                              <span className="font-medium">
                                {ACTION_TYPES.find(a => a.value === action.type)?.label || action.type}
                              </span>
                            </div>
                            <Button 
                              variant="ghost" 
                              size="icon" 
                              onClick={() => removeAction(index)}
                              data-testid={`button-remove-action-${index}`}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </div>

                          {action.type === 'send_email' && (
                            <div className="space-y-3">
                              <div className="space-y-2">
                                <Label>Email Source</Label>
                                <Select
                                  value={action.config?.mode || 'custom'}
                                  onValueChange={(val) => {
                                    if (val === 'template') {
                                      updateAction(index, { 
                                        config: { 
                                          ...action.config,
                                          mode: 'template', 
                                          template_id: null
                                        } 
                                      });
                                    } else {
                                      updateAction(index, { 
                                        config: { 
                                          ...action.config,
                                          mode: 'custom', 
                                          subject: action.config?.subject || '', 
                                          body: action.config?.body || '' 
                                        } 
                                      });
                                    }
                                  }}
                                >
                                  <SelectTrigger data-testid={`select-email-mode-${index}`}>
                                    <SelectValue placeholder="Choose email source" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="template">Use Email Template</SelectItem>
                                    <SelectItem value="custom">Custom Email (enter manually)</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>

                              {action.config?.mode === 'template' && (
                                <div className="space-y-2">
                                  <Label>Email Template</Label>
                                  <Select
                                    value={action.config?.template_id || '_none'}
                                    onValueChange={(val) => {
                                      const selectedTpl = val !== '_none' ? emailTemplates.find(t => t.id === val) : null;
                                      updateAction(index, { 
                                        config: { 
                                          ...action.config, 
                                          template_id: val === '_none' ? null : val,
                                          template_name: selectedTpl?.name || null,
                                          field_mappings: {}
                                        } 
                                      });
                                    }}
                                  >
                                    <SelectTrigger data-testid={`select-email-template-${index}`}>
                                      <SelectValue placeholder="Select a template" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="_none">-- Select template --</SelectItem>
                                      {emailTemplates.map(t => (
                                        <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  <p className="text-xs text-muted-foreground">
                                    Template content will be fetched when the workflow runs, so updates to the template will automatically apply.
                                  </p>

                                  {formData.entity_type === 'member' && (
                                    <div className="mt-2 p-2 bg-blue-50 dark:bg-blue-900/20 rounded border border-blue-200 dark:border-blue-800">
                                      <p className="text-xs text-blue-700 dark:text-blue-300 font-medium">Special Placeholders Available</p>
                                      <p className="text-xs text-blue-600 dark:text-blue-400 mt-1">
                                        Use <code className="bg-blue-100 dark:bg-blue-800 px-1 rounded">{"{{set_password_url}}"}</code> in your template to include a password setup link for new members. 
                                        This generates a secure tokenized URL (valid for 7 days) that allows the member to set their initial password.
                                      </p>
                                      <p className="text-xs text-blue-600 dark:text-blue-400 mt-1">
                                        Use <code className="bg-blue-100 dark:bg-blue-800 px-1 rounded">{"{{communication_preferences_link}}"}</code> to insert a clickable link allowing the member to manage their communication preferences, or <code className="bg-blue-100 dark:bg-blue-800 px-1 rounded">{"{{communication_preferences_url}}"}</code> for just the URL.
                                      </p>
                                    </div>
                                  )}

                                  {/* Placeholder Mapping UI */}
                                  {action.config?.template_id && (() => {
                                    const selectedTemplate = emailTemplates.find(t => t.id === action.config.template_id);
                                    if (!selectedTemplate) return null;
                                    
                                    const templateContent = (selectedTemplate.subject || '') + ' ' + (selectedTemplate.body || '');
                                    const placeholders = extractPlaceholders(templateContent);
                                    
                                    if (placeholders.length === 0) return null;
                                    
                                    return (
                                      <div className="mt-4 p-3 border rounded-md bg-muted/30">
                                        <Label className="text-sm font-medium mb-2 block">Template Placeholder Mappings</Label>
                                        <p className="text-xs text-muted-foreground mb-3">
                                          Map each placeholder to a member or organisation field.
                                        </p>
                                        <div className="space-y-2">
                                          {placeholders.map((placeholder) => (
                                            <div key={placeholder} className="flex items-center gap-2">
                                              <Badge variant="outline" className="font-mono text-xs shrink-0">
                                                {placeholder}
                                              </Badge>
                                              <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" />
                                              <Select
                                                value={action.config?.field_mappings?.[placeholder] || '_auto'}
                                                onValueChange={(val) => {
                                                  updateAction(index, {
                                                    config: {
                                                      ...action.config,
                                                      field_mappings: {
                                                        ...action.config.field_mappings,
                                                        [placeholder]: val === '_auto' ? null : val
                                                      }
                                                    }
                                                  });
                                                }}
                                              >
                                                <SelectTrigger className="flex-1" data-testid={`select-mapping-${placeholder}-${index}`}>
                                                  <SelectValue placeholder="Select field" />
                                                </SelectTrigger>
                                                <SelectContent className="max-h-[300px] overflow-y-auto">
                                                  <SelectItem value="_auto">Auto (use placeholder name)</SelectItem>
                                                  <SelectGroup>
                                                    <SelectLabel>Member Core Fields</SelectLabel>
                                                    {availableFieldsGrouped.memberCore.map((field) => (
                                                      <SelectItem key={`member_core-${field.id}`} value={`member_core:${field.id}`}>
                                                        {field.label}
                                                      </SelectItem>
                                                    ))}
                                                  </SelectGroup>
                                                  {availableFieldsGrouped.memberCustom.length > 0 && (
                                                    <SelectGroup>
                                                      <SelectLabel>Member Custom Fields</SelectLabel>
                                                      {availableFieldsGrouped.memberCustom.map((field) => (
                                                        <SelectItem key={`member_custom-${field.id}`} value={`member_custom:${field.id}`}>
                                                          {field.label}
                                                        </SelectItem>
                                                      ))}
                                                    </SelectGroup>
                                                  )}
                                                  <SelectGroup>
                                                    <SelectLabel>Organisation Core Fields</SelectLabel>
                                                    {availableFieldsGrouped.orgCore.map((field) => (
                                                      <SelectItem key={`org_core-${field.id}`} value={`org_core:${field.id}`}>
                                                        {field.label}
                                                      </SelectItem>
                                                    ))}
                                                  </SelectGroup>
                                                  {availableFieldsGrouped.orgCustom.length > 0 && (
                                                    <SelectGroup>
                                                      <SelectLabel>Organisation Custom Fields</SelectLabel>
                                                      {availableFieldsGrouped.orgCustom.map((field) => (
                                                        <SelectItem key={`org_custom-${field.id}`} value={`org_custom:${field.id}`}>
                                                          {field.label}
                                                        </SelectItem>
                                                      ))}
                                                    </SelectGroup>
                                                  )}
                                                  <SelectGroup>
                                                    <SelectLabel>Job Posting Fields</SelectLabel>
                                                    {availableFieldsGrouped.jobPostingCore.map((field) => (
                                                      <SelectItem key={`job_posting_core-${field.id}`} value={`job_posting_core:${field.id}`}>
                                                        {field.label}
                                                      </SelectItem>
                                                    ))}
                                                  </SelectGroup>
                                                </SelectContent>
                                              </Select>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    );
                                  })()}
                                </div>
                              )}

                              {/* To Field */}
                              <div className="space-y-2">
                                <Label>To</Label>
                                <div className="flex gap-2">
                                  <Select
                                    value={action.config?.to_mode || 'manual'}
                                    onValueChange={(val) => {
                                      updateAction(index, { 
                                        config: { ...action.config, to_mode: val, to: '', to_role_id: '', to_role_ids: [] } 
                                      });
                                    }}
                                  >
                                    <SelectTrigger className="w-[160px]" data-testid={`select-to-mode-${index}`}>
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="manual">Enter Email</SelectItem>
                                      <SelectItem value="field">Select Field</SelectItem>
                                      <SelectItem value="role">Send to Role(s)</SelectItem>
                                    </SelectContent>
                                  </Select>
                                  {(action.config?.to_mode || 'manual') === 'manual' && (
                                    <Input
                                      className="flex-1"
                                      value={action.config?.to || ''}
                                      onChange={(e) => updateAction(index, { 
                                        config: { ...action.config, to: e.target.value } 
                                      })}
                                      placeholder="email@example.com or {{member.email}}"
                                      data-testid={`input-action-email-to-${index}`}
                                    />
                                  )}
                                  {action.config?.to_mode === 'field' && (
                                    <Select
                                      value={action.config?.to || '_none'}
                                      onValueChange={(val) => updateAction(index, { 
                                        config: { ...action.config, to: val === '_none' ? '' : val } 
                                      })}
                                    >
                                      <SelectTrigger className="flex-1" data-testid={`select-to-field-${index}`}>
                                        <SelectValue placeholder="Select email field" />
                                      </SelectTrigger>
                                      <SelectContent className="max-h-[300px] overflow-y-auto">
                                        <SelectItem value="_none">-- Select field --</SelectItem>
                                        {availableFieldsFlat.filter(f => f.type === 'email').map(f => (
                                          <SelectItem key={`${f.field_type}-${f.id}`} value={`{{${f.id}}}`}>{f.label}</SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  )}
                                  {action.config?.to_mode === 'role' && (
                                    <Popover>
                                      <PopoverTrigger asChild>
                                        <Button
                                          variant="outline"
                                          role="combobox"
                                          className="flex-1 justify-between"
                                          data-testid={`select-to-roles-${index}`}
                                        >
                                          {(() => {
                                            const selectedIds = action.config?.to_role_ids || (action.config?.to_role_id ? [action.config.to_role_id] : []);
                                            if (selectedIds.length === 0) return "Select role(s)...";
                                            if (selectedIds.length === 1) return getRoleName(selectedIds[0]);
                                            return `${selectedIds.length} roles selected`;
                                          })()}
                                          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                                        </Button>
                                      </PopoverTrigger>
                                      <PopoverContent className="w-[300px] p-0" align="start">
                                        <div className="p-2 border-b">
                                          <p className="text-sm font-medium">Select roles to receive email</p>
                                          <p className="text-xs text-muted-foreground">Members with any selected role will receive the email</p>
                                        </div>
                                        <ScrollArea className="h-[200px]">
                                          <div className="p-2 space-y-1">
                                            {roles.map(role => {
                                              const selectedIds = action.config?.to_role_ids || (action.config?.to_role_id ? [action.config.to_role_id] : []);
                                              const isChecked = selectedIds.includes(role.id);
                                              return (
                                                <div 
                                                  key={role.id}
                                                  className="flex items-center gap-2 p-2 rounded-md hover-elevate cursor-pointer"
                                                  onClick={() => {
                                                    let newIds;
                                                    if (isChecked) {
                                                      newIds = selectedIds.filter(id => id !== role.id);
                                                    } else {
                                                      newIds = [...selectedIds, role.id];
                                                    }
                                                    updateAction(index, { 
                                                      config: { ...action.config, to_role_ids: newIds, to_role_id: '', to: '' } 
                                                    });
                                                  }}
                                                >
                                                  <Checkbox 
                                                    checked={isChecked} 
                                                    data-testid={`checkbox-to-role-${role.id}-${index}`}
                                                  />
                                                  <Users className="h-4 w-4 text-muted-foreground" />
                                                  <span className="flex-1">{role.name}</span>
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </ScrollArea>
                                      </PopoverContent>
                                    </Popover>
                                  )}
                                </div>
                              </div>

                              {/* CC Field */}
                              <div className="space-y-2">
                                <Label>CC (optional)</Label>
                                <div className="flex gap-2">
                                  <Select
                                    value={action.config?.cc_mode || 'manual'}
                                    onValueChange={(val) => updateAction(index, { 
                                      config: { ...action.config, cc_mode: val, cc: '', cc_role_ids: [] } 
                                    })}
                                  >
                                    <SelectTrigger className="w-[160px]" data-testid={`select-cc-mode-${index}`}>
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="manual">Enter Email</SelectItem>
                                      <SelectItem value="field">Select Field</SelectItem>
                                      <SelectItem value="role">CC Role(s)</SelectItem>
                                    </SelectContent>
                                  </Select>
                                  {(action.config?.cc_mode || 'manual') === 'manual' && (
                                    <Input
                                      className="flex-1"
                                      value={action.config?.cc || ''}
                                      onChange={(e) => updateAction(index, { 
                                        config: { ...action.config, cc: e.target.value } 
                                      })}
                                      placeholder="cc@example.com"
                                      data-testid={`input-action-email-cc-${index}`}
                                    />
                                  )}
                                  {action.config?.cc_mode === 'field' && (
                                    <Select
                                      value={action.config?.cc || '_none'}
                                      onValueChange={(val) => updateAction(index, { 
                                        config: { ...action.config, cc: val === '_none' ? '' : val } 
                                      })}
                                    >
                                      <SelectTrigger className="flex-1" data-testid={`select-cc-field-${index}`}>
                                        <SelectValue placeholder="Select email field" />
                                      </SelectTrigger>
                                      <SelectContent className="max-h-[300px] overflow-y-auto">
                                        <SelectItem value="_none">-- Select field --</SelectItem>
                                        {availableFieldsFlat.filter(f => f.type === 'email').map(f => (
                                          <SelectItem key={`${f.field_type}-${f.id}`} value={`{{${f.id}}}`}>{f.label}</SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  )}
                                  {action.config?.cc_mode === 'role' && (
                                    <Popover>
                                      <PopoverTrigger asChild>
                                        <Button
                                          variant="outline"
                                          role="combobox"
                                          className="flex-1 justify-between"
                                          data-testid={`select-cc-roles-${index}`}
                                        >
                                          {(() => {
                                            const selectedIds = action.config?.cc_role_ids || [];
                                            if (selectedIds.length === 0) return "Select role(s)...";
                                            if (selectedIds.length === 1) return getRoleName(selectedIds[0]);
                                            return `${selectedIds.length} roles selected`;
                                          })()}
                                          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                                        </Button>
                                      </PopoverTrigger>
                                      <PopoverContent className="w-[300px] p-0" align="start">
                                        <div className="p-2 border-b">
                                          <p className="text-sm font-medium">Select roles to CC</p>
                                          <p className="text-xs text-muted-foreground">Members with selected roles will be CC'd</p>
                                        </div>
                                        <ScrollArea className="h-[200px]">
                                          <div className="p-2 space-y-1">
                                            {roles.map(role => {
                                              const selectedIds = action.config?.cc_role_ids || [];
                                              const isChecked = selectedIds.includes(role.id);
                                              return (
                                                <div 
                                                  key={role.id}
                                                  className="flex items-center gap-2 p-2 rounded-md hover-elevate cursor-pointer"
                                                  onClick={() => {
                                                    let newIds;
                                                    if (isChecked) {
                                                      newIds = selectedIds.filter(id => id !== role.id);
                                                    } else {
                                                      newIds = [...selectedIds, role.id];
                                                    }
                                                    updateAction(index, { 
                                                      config: { ...action.config, cc_role_ids: newIds, cc: '' } 
                                                    });
                                                  }}
                                                >
                                                  <Checkbox 
                                                    checked={isChecked} 
                                                    data-testid={`checkbox-cc-role-${role.id}-${index}`}
                                                  />
                                                  <Users className="h-4 w-4 text-muted-foreground" />
                                                  <span className="flex-1">{role.name}</span>
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </ScrollArea>
                                      </PopoverContent>
                                    </Popover>
                                  )}
                                </div>
                              </div>

                              {/* BCC Field */}
                              <div className="space-y-2">
                                <Label>BCC (optional)</Label>
                                <div className="flex gap-2">
                                  <Select
                                    value={action.config?.bcc_mode || 'manual'}
                                    onValueChange={(val) => updateAction(index, { 
                                      config: { ...action.config, bcc_mode: val, bcc: '' } 
                                    })}
                                  >
                                    <SelectTrigger className="w-[140px]" data-testid={`select-bcc-mode-${index}`}>
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="manual">Enter Email</SelectItem>
                                      <SelectItem value="field">Select Field</SelectItem>
                                    </SelectContent>
                                  </Select>
                                  {(action.config?.bcc_mode || 'manual') === 'manual' ? (
                                    <Input
                                      className="flex-1"
                                      value={action.config?.bcc || ''}
                                      onChange={(e) => updateAction(index, { 
                                        config: { ...action.config, bcc: e.target.value } 
                                      })}
                                      placeholder="bcc@example.com"
                                      data-testid={`input-action-email-bcc-${index}`}
                                    />
                                  ) : (
                                    <Select
                                      value={action.config?.bcc || '_none'}
                                      onValueChange={(val) => updateAction(index, { 
                                        config: { ...action.config, bcc: val === '_none' ? '' : val } 
                                      })}
                                    >
                                      <SelectTrigger className="flex-1" data-testid={`select-bcc-field-${index}`}>
                                        <SelectValue placeholder="Select email field" />
                                      </SelectTrigger>
                                      <SelectContent className="max-h-[300px] overflow-y-auto">
                                        <SelectItem value="_none">-- Select field --</SelectItem>
                                        {availableFieldsFlat.filter(f => f.type === 'email').map(f => (
                                          <SelectItem key={`${f.field_type}-${f.id}`} value={`{{${f.id}}}`}>{f.label}</SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  )}
                                </div>
                              </div>

                              {action.config?.mode !== 'template' && (
                                <>
                                  <div className="space-y-2">
                                    <Label>Subject</Label>
                                    <Input
                                      value={action.config?.subject || ''}
                                      onChange={(e) => updateAction(index, { 
                                        config: { ...action.config, subject: e.target.value } 
                                      })}
                                      placeholder="Email subject"
                                      data-testid={`input-action-email-subject-${index}`}
                                    />
                                  </div>
                                  <div className="space-y-2">
                                    <Label>Body</Label>
                                    <Textarea
                                      value={action.config?.body || ''}
                                      onChange={(e) => updateAction(index, { 
                                        config: { ...action.config, body: e.target.value } 
                                      })}
                                      placeholder="Email body content..."
                                      rows={4}
                                      data-testid={`input-action-email-body-${index}`}
                                    />
                                  </div>
                                  {formData.entity_type === 'member' && (
                                    <div className="p-2 bg-blue-50 dark:bg-blue-900/20 rounded border border-blue-200 dark:border-blue-800">
                                      <p className="text-xs text-blue-700 dark:text-blue-300 font-medium">Special Placeholders Available</p>
                                      <p className="text-xs text-blue-600 dark:text-blue-400 mt-1">
                                        Use <code className="bg-blue-100 dark:bg-blue-800 px-1 rounded">{"{{set_password_url}}"}</code> in your email body to include a password setup link for new members. 
                                        This generates a secure tokenized URL (valid for 7 days) that allows the member to set their initial password.
                                      </p>
                                      <p className="text-xs text-blue-600 dark:text-blue-400 mt-1">
                                        Use <code className="bg-blue-100 dark:bg-blue-800 px-1 rounded">{"{{communication_preferences_link}}"}</code> to insert a clickable link allowing the member to manage their communication preferences, or <code className="bg-blue-100 dark:bg-blue-800 px-1 rounded">{"{{communication_preferences_url}}"}</code> for just the URL.
                                      </p>
                                    </div>
                                  )}
                                </>
                              )}

                              {/* Dry Run Button */}
                              {(action.config?.template_id || action.config?.subject || action.config?.body) && (
                                <div className="pt-2 border-t">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      setDryRunActionIndex(index);
                                      setDryRunEntityId('');
                                      setDryRunMemberSearch('');
                                      setDryRunResult(null);
                                      setShowDryRunDialog(true);
                                    }}
                                    data-testid={`button-dry-run-${index}`}
                                  >
                                    <Play className="w-3 h-3 mr-1" />
                                    Dry Run Preview
                                  </Button>
                                </div>
                              )}
                            </div>
                          )}

                          {action.type === 'update_field' && (
                            <div className="space-y-3">
                              <div className="space-y-2">
                                <Label>Field to Update</Label>
                                <Select
                                  value={`${action.config?.field_type || 'core'}:${action.config?.field_id || ''}`}
                                  onValueChange={(val) => {
                                    const [fieldType, fieldId] = val.split(':');
                                    const allFields = [
                                      ...getEntitySpecificFields(formData.entity_type).core,
                                      ...getEntitySpecificFields(formData.entity_type).custom
                                    ];
                                    const matchedField = allFields.find(f => f.id === fieldId);
                                    updateAction(index, { 
                                      config: workflowUpdateFieldSelection(fieldType, fieldId, matchedField?.label)
                                    });
                                  }}
                                >
                                  <SelectTrigger data-testid={`select-action-field-${index}`}>
                                    <SelectValue placeholder="Select field" />
                                  </SelectTrigger>
                                  <SelectContent className="max-h-[300px] overflow-y-auto">
                                    {formData.entity_type === 'member' && (
                                      <SelectItem value="communication_categories:communication_categories">Communication Categories</SelectItem>
                                    )}
                                    <SelectGroup>
                                      <SelectLabel>Core Fields</SelectLabel>
                                      {getEntitySpecificFields(formData.entity_type).core.map((field) => (
                                        <SelectItem key={`core:${field.id}`} value={`core:${field.id}`}>
                                          {field.label}
                                        </SelectItem>
                                      ))}
                                    </SelectGroup>
                                    {getEntitySpecificFields(formData.entity_type).custom.length > 0 && (
                                      <SelectGroup>
                                        <SelectLabel>Custom Fields</SelectLabel>
                                        {getEntitySpecificFields(formData.entity_type).custom.map((field) => (
                                          <SelectItem key={`custom:${field.id}`} value={`custom:${field.id}`}>
                                            {field.label}
                                          </SelectItem>
                                        ))}
                                      </SelectGroup>
                                    )}
                                  </SelectContent>
                                </Select>
                              </div>
                              {(() => {
                                if (isWorkflowCommunicationConfig(action.config)) {
                                  return <CommunicationSubscriptionFields config={action.config}
                                    categories={communicationCategories} loading={categoriesLoading} error={categoriesError}
                                    onChange={config => updateAction(index, { config })} />;
                                }
                                const selectedField = preserveWorkflowRoleValue(getSelectedField(action.config?.field_type, action.config?.field_id), action.config?.value);
                                const fieldType = selectedField?.type || 'text';
                                const fieldOptions = selectedField?.options || null;

                                if (fieldType === 'boolean') {
                                  return (
                                    <div className="space-y-2">
                                      <Label>New Value</Label>
                                      <Select
                                        value={action.config?.value || ''}
                                        onValueChange={(val) => updateAction(index, { 
                                          config: { ...action.config, value: val } 
                                        })}
                                      >
                                        <SelectTrigger data-testid={`input-action-field-value-${index}`}>
                                          <SelectValue placeholder="Select value" />
                                        </SelectTrigger>
                                        <SelectContent>
                                          <SelectItem value="true">Yes</SelectItem>
                                          <SelectItem value="false">No</SelectItem>
                                        </SelectContent>
                                      </Select>
                                    </div>
                                  );
                                }

                                if (fieldType === 'date') {
                                  return (
                                    <div className="space-y-2">
                                      <Label>New Value</Label>
                                      <Select
                                        value={action.config?.value === '{{current_date}}' ? '{{current_date}}' : 'custom'}
                                        onValueChange={(val) => {
                                          if (val === '{{current_date}}') {
                                            updateAction(index, { config: { ...action.config, value: '{{current_date}}' } });
                                          } else {
                                            updateAction(index, { config: { ...action.config, value: '' } });
                                          }
                                        }}
                                      >
                                        <SelectTrigger data-testid={`select-action-date-mode-${index}`}>
                                          <SelectValue placeholder="Choose date option" />
                                        </SelectTrigger>
                                        <SelectContent>
                                          <SelectItem value="{{current_date}}">Current Date (when workflow runs)</SelectItem>
                                          <SelectItem value="custom">Specific Date</SelectItem>
                                        </SelectContent>
                                      </Select>
                                      {action.config?.value !== '{{current_date}}' && (
                                        <Input
                                          type="date"
                                          value={action.config?.value || ''}
                                          onChange={(e) => updateAction(index, { 
                                            config: { ...action.config, value: e.target.value } 
                                          })}
                                          data-testid={`input-action-field-value-${index}`}
                                        />
                                      )}
                                    </div>
                                  );
                                }

                                if (fieldType === 'dropdown' || (fieldType === 'text' && fieldOptions?.length > 0)) {
                                  return (
                                    <div className="space-y-2">
                                      <Label>New Value</Label>
                                      <Select
                                        value={action.config?.value || ''}
                                        onValueChange={(val) => val && updateAction(index, {
                                          config: { ...action.config, value: val } 
                                        })}
                                      >
                                        <SelectTrigger data-testid={`input-action-field-value-${index}`}>
                                          <SelectValue placeholder="Select value" />
                                        </SelectTrigger>
                                        <SelectContent>
                                          {(fieldOptions || []).map((opt) => (
                                            <SelectItem key={opt.value} value={opt.value}>
                                              {opt.label}
                                            </SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                    </div>
                                  );
                                }

                                if (fieldType === 'picklist' && fieldOptions && fieldOptions.length > 0) {
                                  const currentValues = action.config?.value ? (Array.isArray(action.config.value) ? action.config.value : action.config.value.split(',').filter(Boolean)) : [];
                                  return (
                                    <div className="space-y-2">
                                      <Label>New Value</Label>
                                      <div className="border rounded-md p-3 space-y-2 max-h-[200px] overflow-y-auto">
                                        {fieldOptions.map((opt) => (
                                          <div key={opt.value} className="flex items-center gap-2">
                                            <Checkbox
                                              id={`picklist-${index}-${opt.value}`}
                                              checked={currentValues.includes(opt.value)}
                                              onCheckedChange={(checked) => {
                                                const newValues = checked 
                                                  ? [...currentValues, opt.value]
                                                  : currentValues.filter(v => v !== opt.value);
                                                updateAction(index, { 
                                                  config: { ...action.config, value: newValues.join(',') } 
                                                });
                                              }}
                                              data-testid={`checkbox-picklist-${index}-${opt.value}`}
                                            />
                                            <label htmlFor={`picklist-${index}-${opt.value}`} className="text-sm cursor-pointer">
                                              {opt.label}
                                            </label>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  );
                                }

                                if (fieldType === 'number' || fieldType === 'decimal') {
                                  return (
                                    <div className="space-y-2">
                                      <Label>New Value</Label>
                                      <Input
                                        type="number"
                                        step={fieldType === 'decimal' ? '0.01' : '1'}
                                        value={action.config?.value || ''}
                                        onChange={(e) => updateAction(index, { 
                                          config: { ...action.config, value: e.target.value } 
                                        })}
                                        placeholder={`Enter ${fieldType} value`}
                                        data-testid={`input-action-field-value-${index}`}
                                      />
                                    </div>
                                  );
                                }

                                return (
                                  <div className="space-y-2">
                                    <Label>New Value</Label>
                                    <Input
                                      value={action.config?.value || ''}
                                      onChange={(e) => updateAction(index, { 
                                        config: { ...action.config, value: e.target.value } 
                                      })}
                                      placeholder="New value"
                                      data-testid={`input-action-field-value-${index}`}
                                    />
                                  </div>
                                );
                              })()}
                            </div>
                          )}

                          {action.type === 'create_contract' && (
                            <div className="space-y-4">
                              <div className="space-y-2">
                                <Label>Contract Template</Label>
                                <Select
                                  value={action.config?.contract_form_id || '_none'}
                                  onValueChange={(val) => {
                                    const existingMappings = action.config?.signer_mappings || [];
                                    const signerMappings = existingMappings.length > 0 ? existingMappings : [{
                                      first_name_field: '',
                                      last_name_field: '',
                                      email_field: ''
                                    }];
                                    updateAction(index, { 
                                      config: { 
                                        ...action.config, 
                                        contract_form_id: val === '_none' ? null : val,
                                        signer_mappings: signerMappings
                                      } 
                                    });
                                  }}
                                >
                                  <SelectTrigger data-testid={`select-contract-template-${index}`}>
                                    <SelectValue placeholder="Select contract template..." />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="_none">Select contract template...</SelectItem>
                                    {contractForms.map(form => (
                                      <SelectItem key={form.id} value={form.id}>
                                        {form.name}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                {contractForms.length === 0 && (
                                  <p className="text-xs text-warning">No contract templates found. Create a form with Contract Mode enabled first.</p>
                                )}
                              </div>

                              {action.config?.contract_form_id && (
                                <>
                                  <div className="space-y-2">
                                    <Label>Link to Organisation</Label>
                                    <Select
                                      value={action.config?.organization_mapping || '_trigger'}
                                      onValueChange={(val) => updateAction(index, { 
                                        config: { ...action.config, organization_mapping: val } 
                                      })}
                                    >
                                      <SelectTrigger data-testid={`select-contract-org-${index}`}>
                                        <SelectValue placeholder="Select organisation source..." />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="_trigger">From Trigger Record</SelectItem>
                                        <SelectItem value="_trigger_org_id">Organisation ID from Trigger</SelectItem>
                                        {formData.entity_type === 'member' && (
                                          <SelectItem value="_member_org">Member's Organisation</SelectItem>
                                        )}
                                        <SelectGroup>
                                          <SelectLabel>Specific Organisation</SelectLabel>
                                          {organizations.map(org => (
                                            <SelectItem key={org.id} value={`static:${org.id}`}>{org.name}<SampleBadge record={org} /></SelectItem>
                                          ))}
                                        </SelectGroup>
                                      </SelectContent>
                                    </Select>
                                    <p className="text-xs text-slate-500">
                                      {action.config?.organization_mapping === '_trigger' && formData.entity_type === 'organization' && 'Will use the organisation that triggered the workflow'}
                                      {action.config?.organization_mapping === '_trigger' && formData.entity_type === 'member' && 'Will use the member record as the trigger context'}
                                      {action.config?.organization_mapping === '_member_org' && 'Will use the member\'s linked organisation'}
                                      {action.config?.organization_mapping?.startsWith('static:') && 'Will always use this specific organisation'}
                                    </p>
                                  </div>

                                  <Separator />

                                  <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                      <div className="flex items-center gap-2">
                                        <Users className="w-4 h-4 text-slate-500" />
                                        <Label className="font-medium">Signer Mappings</Label>
                                      </div>
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => {
                                          const mappings = [...(action.config?.signer_mappings || [])];
                                          mappings.push({ first_name_field: '', last_name_field: '', email_field: '' });
                                          updateAction(index, { config: { ...action.config, signer_mappings: mappings } });
                                        }}
                                        data-testid={`button-add-signer-${index}`}
                                      >
                                        <Plus className="w-3 h-3 mr-1" />
                                        Add Signer
                                      </Button>
                                    </div>
                                    <p className="text-xs text-slate-500">
                                      Map fields from the trigger record to each signer's details.
                                    </p>

                                    {(action.config?.signer_mappings || []).map((signer, signerIdx) => (
                                      <Card key={signerIdx} className="bg-slate-50">
                                        <CardContent className="p-3 space-y-3">
                                          <div className="flex items-center justify-between">
                                            <Badge variant="outline" className="text-xs">Signer {signerIdx + 1}</Badge>
                                            {(action.config?.signer_mappings || []).length > 1 && (
                                              <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon"
                                                className="h-6 w-6 text-slate-400 hover:text-red-500"
                                                onClick={() => {
                                                  const mappings = [...(action.config?.signer_mappings || [])];
                                                  mappings.splice(signerIdx, 1);
                                                  updateAction(index, { config: { ...action.config, signer_mappings: mappings } });
                                                }}
                                                data-testid={`button-remove-signer-${signerIdx}-${index}`}
                                              >
                                                <Trash2 className="w-3 h-3" />
                                              </Button>
                                            )}
                                          </div>
                                          <div className="grid grid-cols-3 gap-2">
                                            <div className="space-y-1">
                                              <Label className="text-xs">First Name</Label>
                                              <Select
                                                value={signer.first_name_field || '_none'}
                                                onValueChange={(val) => {
                                                  const mappings = [...(action.config?.signer_mappings || [])];
                                                  mappings[signerIdx] = { ...mappings[signerIdx], first_name_field: val === '_none' ? '' : val };
                                                  updateAction(index, { config: { ...action.config, signer_mappings: mappings } });
                                                }}
                                              >
                                                <SelectTrigger className="h-8 text-xs" data-testid={`select-signer-${signerIdx}-first-name-${index}`}>
                                                  <SelectValue placeholder="Select field" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                  <SelectItem value="_none">Select field...</SelectItem>
                                                  <SelectItem value="_static">Static value</SelectItem>
                                                  {getEntitySpecificFields(formData.entity_type).core.map(f => (
                                                    <SelectItem key={f.id} value={`core:${f.id}`}>{f.label}</SelectItem>
                                                  ))}
                                                </SelectContent>
                                              </Select>
                                              {signer.first_name_field === '_static' && (
                                                <Input
                                                  className="h-8 text-xs mt-1"
                                                  placeholder="Enter first name"
                                                  value={signer.first_name_static || ''}
                                                  onChange={(e) => {
                                                    const mappings = [...(action.config?.signer_mappings || [])];
                                                    mappings[signerIdx] = { ...mappings[signerIdx], first_name_static: e.target.value };
                                                    updateAction(index, { config: { ...action.config, signer_mappings: mappings } });
                                                  }}
                                                />
                                              )}
                                            </div>
                                            <div className="space-y-1">
                                              <Label className="text-xs">Last Name</Label>
                                              <Select
                                                value={signer.last_name_field || '_none'}
                                                onValueChange={(val) => {
                                                  const mappings = [...(action.config?.signer_mappings || [])];
                                                  mappings[signerIdx] = { ...mappings[signerIdx], last_name_field: val === '_none' ? '' : val };
                                                  updateAction(index, { config: { ...action.config, signer_mappings: mappings } });
                                                }}
                                              >
                                                <SelectTrigger className="h-8 text-xs" data-testid={`select-signer-${signerIdx}-last-name-${index}`}>
                                                  <SelectValue placeholder="Select field" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                  <SelectItem value="_none">Select field...</SelectItem>
                                                  <SelectItem value="_static">Static value</SelectItem>
                                                  {getEntitySpecificFields(formData.entity_type).core.map(f => (
                                                    <SelectItem key={f.id} value={`core:${f.id}`}>{f.label}</SelectItem>
                                                  ))}
                                                </SelectContent>
                                              </Select>
                                              {signer.last_name_field === '_static' && (
                                                <Input
                                                  className="h-8 text-xs mt-1"
                                                  placeholder="Enter last name"
                                                  value={signer.last_name_static || ''}
                                                  onChange={(e) => {
                                                    const mappings = [...(action.config?.signer_mappings || [])];
                                                    mappings[signerIdx] = { ...mappings[signerIdx], last_name_static: e.target.value };
                                                    updateAction(index, { config: { ...action.config, signer_mappings: mappings } });
                                                  }}
                                                />
                                              )}
                                            </div>
                                            <div className="space-y-1">
                                              <Label className="text-xs">Email</Label>
                                              <Select
                                                value={signer.email_field || '_none'}
                                                onValueChange={(val) => {
                                                  const mappings = [...(action.config?.signer_mappings || [])];
                                                  mappings[signerIdx] = { ...mappings[signerIdx], email_field: val === '_none' ? '' : val };
                                                  updateAction(index, { config: { ...action.config, signer_mappings: mappings } });
                                                }}
                                              >
                                                <SelectTrigger className="h-8 text-xs" data-testid={`select-signer-${signerIdx}-email-${index}`}>
                                                  <SelectValue placeholder="Select field" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                  <SelectItem value="_none">Select field...</SelectItem>
                                                  <SelectItem value="_static">Static value</SelectItem>
                                                  {getEntitySpecificFields(formData.entity_type).core.filter(f => f.type === 'email' || f.id.includes('email')).map(f => (
                                                    <SelectItem key={f.id} value={`core:${f.id}`}>{f.label}</SelectItem>
                                                  ))}
                                                  {getEntitySpecificFields(formData.entity_type).core.filter(f => f.type !== 'email' && !f.id.includes('email')).map(f => (
                                                    <SelectItem key={f.id} value={`core:${f.id}`}>{f.label}</SelectItem>
                                                  ))}
                                                </SelectContent>
                                              </Select>
                                              {signer.email_field === '_static' && (
                                                <Input
                                                  className="h-8 text-xs mt-1"
                                                  type="email"
                                                  placeholder="Enter email"
                                                  value={signer.email_static || ''}
                                                  onChange={(e) => {
                                                    const mappings = [...(action.config?.signer_mappings || [])];
                                                    mappings[signerIdx] = { ...mappings[signerIdx], email_static: e.target.value };
                                                    updateAction(index, { config: { ...action.config, signer_mappings: mappings } });
                                                  }}
                                                />
                                              )}
                                            </div>
                                          </div>
                                        </CardContent>
                                      </Card>
                                    ))}
                                  </div>

                                  <Separator />

                                  <div className="flex items-center gap-3 p-3 bg-blue-50 rounded-lg">
                                    <Checkbox
                                      id={`send-for-signing-${index}`}
                                      checked={action.config?.send_for_signing ?? true}
                                      onCheckedChange={(checked) => updateAction(index, { 
                                        config: { ...action.config, send_for_signing: checked } 
                                      })}
                                      data-testid={`checkbox-send-for-signing-${index}`}
                                    />
                                    <div className="flex-1">
                                      <Label htmlFor={`send-for-signing-${index}`} className="flex items-center gap-2 font-medium cursor-pointer">
                                        <Send className="w-4 h-4 text-blue-600" />
                                        Send for Signing Immediately
                                      </Label>
                                      <p className="text-xs text-slate-500 mt-1">
                                        When enabled, the contract will be emailed to signers immediately after creation using the template's initial email.
                                      </p>
                                    </div>
                                  </div>
                                </>
                              )}
                            </div>
                          )}

                          {action.type === 'create_membership' && (
                            <div className="space-y-3">
                              <div className="p-3 rounded-md border bg-muted/30">
                                <p className="text-sm text-muted-foreground">
                                  This action will automatically create a membership record for the organisation using the current tier configuration. 
                                  The system will determine the correct tier band, calculate any applicable discounts (pro-rata, free period, rollover) 
                                  based on the organisation's go-live date, and create the membership history record for the current membership year.
                                </p>
                                <ul className="mt-2 text-xs text-muted-foreground space-y-1 list-disc list-inside">
                                  <li>If a membership record already exists for the current year, it will be skipped</li>
                                  <li>First-year discounts (pro-rata, free period) apply when go_live falls in the current year</li>
                                  <li>Rollover discount applies in the second year if enabled</li>
                                  <li>Ensure the "Update Field" action sets the go_live date before this action runs</li>
                                </ul>
                              </div>
                              <div className="flex items-center justify-between p-3 rounded-md border">
                                <div className="space-y-0.5">
                                  <Label className="text-sm font-medium">Dry Run</Label>
                                  <p className="text-xs text-muted-foreground">
                                    Simulate the membership calculation without creating a record. Shows a detailed breakdown of what would happen.
                                  </p>
                                </div>
                                <Switch
                                  checked={action.config?.dry_run || false}
                                  onCheckedChange={(checked) => updateAction(index, {
                                    config: { ...action.config, dry_run: checked }
                                  })}
                                  data-testid={`switch-dry-run-${index}`}
                                />
                              </div>
                              {(formData.entity_type !== 'organization' && formData.entity_type !== 'member') && (
                                <div className="p-2 rounded border border-warning/30 bg-warning/10 dark:bg-warning/20 dark:border-warning">
                                  <p className="text-xs text-warning dark:text-warning flex items-center gap-1">
                                    <AlertTriangle className="h-3 w-3" />
                                    This action works best with Organisation or Member entity types.
                                  </p>
                                </div>
                              )}
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </div>
            )}
          </ScrollArea>

          <DialogFooter className="flex items-center justify-between mt-4 pt-4 border-t">
            <div>
              {builderStep > 1 && (
                <Button variant="outline" onClick={() => setBuilderStep(prev => prev - 1)} data-testid="button-step-back">
                  <ChevronLeft className="h-4 w-4 mr-2" />
                  Back
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={handleCloseDialog} data-testid="button-cancel">
                Cancel
              </Button>
              {builderStep < 4 ? (
                <Button onClick={() => setBuilderStep(prev => prev + 1)} data-testid="button-step-next">
                  Next
                  <ChevronRight className="h-4 w-4 ml-2" />
                </Button>
              ) : (
                <Button 
                  onClick={handleSaveWorkflow} 
                  disabled={createMutation.isPending || updateMutation.isPending}
                  data-testid="button-save-workflow"
                >
                  {(createMutation.isPending || updateMutation.isPending) && (
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2" />
                  )}
                  {editingWorkflow ? 'Update Workflow' : 'Create Workflow'}
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Workflow</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete "{workflowToDelete?.name}"? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDeleteConfirm(false)}>
              Cancel
            </Button>
            <Button 
              variant="destructive" 
              onClick={() => workflowToDelete && deleteMutation.mutate(workflowToDelete.id)}
              disabled={deleteMutation.isPending}
              data-testid="button-confirm-delete"
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Run against all records (manual backfill) dialog */}
      <Dialog open={!!backfillWorkflow} onOpenChange={(open) => !open && closeBackfillDialog()}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Run Against All Records</DialogTitle>
            <DialogDescription>
              {backfillWorkflow?.name} — checks every{' '}
              {backfillWorkflow?.entity_type === 'organization' ? 'organisation' : backfillWorkflow?.entity_type === 'job_posting' ? 'job posting' : 'member'}{' '}
              against this workflow's conditions and runs its actions on the ones that match.
            </DialogDescription>
          </DialogHeader>

          {backfillPhase === 'previewing' && (
            <div className="flex flex-col items-center gap-3 py-6" data-testid="status-backfill-previewing">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
              <p className="text-sm text-muted-foreground">
                Checking records{backfillProgress ? ` — ${backfillProgress.evaluated} checked, ${backfillProgress.matched} match` : '...'}
              </p>
            </div>
          )}

          {backfillPhase === 'preview' && backfillPreview && (
            <div className="space-y-4 py-2" data-testid="status-backfill-preview">
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-md border p-3">
                  <p className="text-2xl font-semibold" data-testid="text-backfill-evaluated">{backfillPreview.evaluated}</p>
                  <p className="text-xs text-muted-foreground">Records checked</p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="text-2xl font-semibold" data-testid="text-backfill-matched">{backfillPreview.matched}</p>
                  <p className="text-xs text-muted-foreground">Match conditions</p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="text-2xl font-semibold" data-testid="text-backfill-skipped">{backfillPreview.skipped}</p>
                  <p className="text-xs text-muted-foreground">Already run (skipped)</p>
                </div>
              </div>
              {backfillPreview.matched > 0 ? (
                <p className="text-sm text-muted-foreground">
                  Confirming will run this workflow's {backfillWorkflow?.actions?.length || 0} action(s) on each of the {backfillPreview.matched} matching record(s). This cannot be undone.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No records currently match this workflow's conditions, so there is nothing to run.
                </p>
              )}
            </div>
          )}

          {backfillPhase === 'running' && (
            <div className="flex flex-col items-center gap-3 py-6" data-testid="status-backfill-running">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
              <p className="text-sm text-muted-foreground">
                Running workflow{backfillProgress ? ` — ${backfillProgress.executed} run of ${backfillProgress.evaluated} checked` : '...'}
              </p>
              <p className="text-xs text-muted-foreground">Please keep this window open until the run finishes.</p>
            </div>
          )}

          {backfillPhase === 'done' && backfillResult && (
            <div className="space-y-4 py-2" data-testid="status-backfill-done">
              <div className="flex items-center gap-2">
                {backfillResult.errors > 0 ? (
                  <AlertCircle className="h-5 w-5 text-warning" />
                ) : (
                  <CheckCircle2 className="h-5 w-5 text-green-500" />
                )}
                <p className="font-medium">{backfillResult.errors > 0 ? 'Run finished with some errors' : 'Run complete'}</p>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="flex justify-between rounded-md border p-2 gap-2"><span className="text-muted-foreground">Checked</span><span data-testid="text-backfill-result-evaluated">{backfillResult.evaluated}</span></div>
                <div className="flex justify-between rounded-md border p-2 gap-2"><span className="text-muted-foreground">Matched</span><span data-testid="text-backfill-result-matched">{backfillResult.matched}</span></div>
                <div className="flex justify-between rounded-md border p-2 gap-2"><span className="text-muted-foreground">Actions run</span><span data-testid="text-backfill-result-executed">{backfillResult.executed}</span></div>
                <div className="flex justify-between rounded-md border p-2 gap-2"><span className="text-muted-foreground">Skipped</span><span data-testid="text-backfill-result-skipped">{backfillResult.skipped}</span></div>
                <div className="flex justify-between rounded-md border p-2 gap-2 col-span-2"><span className="text-muted-foreground">Errors</span><span data-testid="text-backfill-result-errors">{backfillResult.errors}</span></div>
              </div>
              <p className="text-xs text-muted-foreground">Each run is recorded in the Execution Logs tab, marked as a manual run.</p>
            </div>
          )}

          {backfillPhase === 'error' && (
            <div className="flex items-start gap-2 py-2" data-testid="status-backfill-error">
              <AlertTriangle className="h-5 w-5 text-warning mt-0.5 shrink-0" />
              <p className="text-sm">{backfillError}</p>
            </div>
          )}

          <DialogFooter>
            {backfillPhase === 'preview' && (
              <>
                <Button variant="outline" onClick={closeBackfillDialog} data-testid="button-backfill-cancel">
                  Cancel
                </Button>
                <Button
                  onClick={executeBackfill}
                  disabled={!backfillPreview || backfillPreview.matched === 0}
                  data-testid="button-backfill-confirm"
                >
                  <Play className="h-4 w-4 mr-2" />
                  Run on {backfillPreview?.matched ?? 0} record(s)
                </Button>
              </>
            )}
            {(backfillPhase === 'done' || backfillPhase === 'error') && (
              <Button onClick={closeBackfillDialog} data-testid="button-backfill-close">
                Close
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dry Run Email Preview Dialog */}
      <Dialog open={showDryRunDialog} onOpenChange={(open) => {
        if (!open) {
          setShowDryRunDialog(false);
          setDryRunResult(null);
          setDryRunOrgSearch('');
          setDryRunOrgListOpen(false);
        }
      }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Dry Run Email Preview</DialogTitle>
            <DialogDescription>
              Select {formData.entity_type === 'member' ? 'a member' : 'an organisation'} to preview the email with all placeholders resolved. No email will be sent.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {formData.entity_type === 'organization' ? (
              <div className="space-y-2">
                <Label>Search Organisation</Label>
                <div className="flex gap-2 items-center">
                  <Input
                    value={dryRunOrgSearch}
                    onChange={(e) => {
                      setDryRunOrgSearch(e.target.value);
                      setDryRunOrgListOpen(e.target.value.length >= 1);
                    }}
                    placeholder="Type to search by name..."
                    data-testid="input-dry-run-org-search"
                  />
                  {dryRunEntityId && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setDryRunEntityId('');
                        setDryRunOrgSearch('');
                        setDryRunOrgListOpen(true);
                      }}
                      data-testid="button-dry-run-org-clear"
                    >
                      Clear
                    </Button>
                  )}
                </div>
                {dryRunEntityId && !dryRunOrgListOpen && (
                  <p className="text-sm text-muted-foreground" data-testid="text-dry-run-org-selected">
                    Selected: <span className="font-medium text-foreground">{organizations.find(o => o.id === dryRunEntityId)?.name || dryRunEntityId}</span>
                  </p>
                )}
                {dryRunOrgListOpen && dryRunOrgSearch.length >= 1 && (() => {
                  const search = dryRunOrgSearch.toLowerCase();
                  const filtered = organizations.filter(org => (org.name || '').toLowerCase().includes(search));
                  return (
                    <div className="border rounded-md max-h-[200px] overflow-y-auto" data-testid="list-dry-run-org-results">
                      {filtered.slice(0, 30).map(org => (
                        <Button
                          key={org.id}
                          type="button"
                          variant={dryRunEntityId === org.id ? 'secondary' : 'ghost'}
                          className="w-full justify-start rounded-none"
                          size="sm"
                          onClick={() => {
                            setDryRunEntityId(org.id);
                            setDryRunOrgSearch(org.name || org.id);
                            setDryRunOrgListOpen(false);
                          }}
                          data-testid={`button-dry-run-org-${org.id}`}
                        >
                          {org.name || org.id}
<SampleMark id={org.id} />                        </Button>
                      ))}
                      {filtered.length === 0 && (
                        <p className="px-3 py-2 text-sm text-muted-foreground" data-testid="text-dry-run-no-orgs">No organisations found</p>
                      )}
                      {filtered.length > 30 && (
                        <p className="px-3 py-2 text-xs text-muted-foreground">Showing 30 of {filtered.length} results. Type more to narrow down.</p>
                      )}
                    </div>
                  );
                })()}
              </div>
            ) : (
              <div className="space-y-2">
                <Label>Search Member</Label>
                <Input
                  value={dryRunMemberSearch}
                  onChange={(e) => setDryRunMemberSearch(e.target.value)}
                  placeholder="Type to search by name or email..."
                  data-testid="input-dry-run-member-search"
                />
                {dryRunMemberSearch.length >= 2 && (() => {
                  const filtered = members.filter(m => {
                    const search = dryRunMemberSearch.toLowerCase();
                    return (
                      (m.first_name || '').toLowerCase().includes(search) ||
                      (m.last_name || '').toLowerCase().includes(search) ||
                      (m.email || '').toLowerCase().includes(search)
                    );
                  });
                  return (
                    <div className="border rounded-md max-h-[200px] overflow-y-auto" data-testid="list-dry-run-member-results">
                      {filtered.slice(0, 20).map(m => (
                        <Button
                          key={m.id}
                          type="button"
                          variant={dryRunEntityId === m.id ? 'secondary' : 'ghost'}
                          className="w-full justify-start rounded-none"
                          size="sm"
                          onClick={() => {
                            setDryRunEntityId(m.id);
                            setDryRunMemberSearch(`${m.first_name || ''} ${m.last_name || ''} (${m.email || ''})`);
                          }}
                          data-testid={`button-dry-run-member-${m.id}`}
                        >
                          <span className="font-medium">{m.first_name} {m.last_name}<SampleMark id={m.id} /></span>
                          <span className="text-muted-foreground ml-2 truncate">{m.email}</span>
                        </Button>
                      ))}
                      {filtered.length === 0 && (
                        <p className="px-3 py-2 text-sm text-muted-foreground" data-testid="text-dry-run-no-members">No members found</p>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            <Button
              onClick={executeDryRun}
              disabled={!dryRunEntityId || dryRunLoading}
              data-testid="button-execute-dry-run"
            >
              {dryRunLoading ? (
                <>
                  <Settings className="w-4 h-4 mr-2 animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 mr-2" />
                  Run Preview
                </>
              )}
            </Button>

            {dryRunResult && !dryRunResult.success && (
              <div className="p-3 rounded-md bg-destructive/10 border border-destructive/20" data-testid="text-dry-run-error">
                <p className="text-sm text-destructive font-medium">
                  <AlertCircle className="w-4 h-4 inline mr-1" />
                  {dryRunResult.error}
                </p>
              </div>
            )}

            {dryRunResult?.success && (
              <div className="space-y-4 border-t pt-4" data-testid="section-dry-run-result">
                {dryRunResult.warning && (
                  <div className="p-3 rounded-md bg-warning/10 dark:bg-warning/20 border border-warning/30 dark:border-warning" data-testid="text-dry-run-warning">
                    <p className="text-sm text-warning dark:text-warning">
                      <AlertTriangle className="w-4 h-4 inline mr-1" />
                      {dryRunResult.warning}
                    </p>
                  </div>
                )}

                {dryRunResult.unresolved_placeholders?.length > 0 && (
                  <div className="p-3 rounded-md bg-warning/10 dark:bg-warning/20 border border-warning/30 dark:border-warning" data-testid="text-dry-run-unresolved">
                    <p className="text-sm text-warning dark:text-warning font-medium">
                      <AlertTriangle className="w-4 h-4 inline mr-1" />
                      Unresolved placeholders detected:
                    </p>
                    <ul className="mt-1 ml-5 list-disc text-xs text-warning dark:text-warning">
                      {dryRunResult.unresolved_placeholders.map((p, i) => (
                        <li key={i}><code>{p}</code></li>
                      ))}
                    </ul>
                  </div>
                )}

                {dryRunResult.is_role_based && dryRunResult.recipients?.length > 0 && (
                  <div className="space-y-2">
                    <Label className="text-sm font-medium" data-testid="text-dry-run-recipients-count">
                      Recipients ({dryRunResult.recipients.length} member{dryRunResult.recipients.length !== 1 ? 's' : ''})
                    </Label>
                    <div className="flex flex-wrap gap-1" data-testid="list-dry-run-recipients">
                      {dryRunResult.recipients.map((r, i) => (
                        <Badge key={i} variant="secondary" data-testid={`badge-recipient-${i}`}>
                          {r.first_name} {r.last_name}<SampleMark id={r.id} /> ({r.email})
                        </Badge>
                      ))}
                    </div>
                    {dryRunResult.preview_member && (
                      <p className="text-xs text-muted-foreground" data-testid="text-dry-run-preview-member">
                        Preview shown for: {dryRunResult.preview_member.first_name} {dryRunResult.preview_member.last_name}
                      </p>
                    )}
                  </div>
                )}

                {!dryRunResult.is_role_based && dryRunResult.to && (
                  <div className="space-y-1">
                    <Label className="text-sm font-medium">To</Label>
                    <p className="text-sm" data-testid="text-dry-run-to">{dryRunResult.to}</p>
                  </div>
                )}

                <div className="space-y-1">
                  <Label className="text-sm font-medium">Subject</Label>
                  <div className="p-2 rounded-md bg-muted text-sm" data-testid="text-dry-run-subject">
                    {dryRunResult.subject || '(empty)'}
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-sm font-medium">Body</Label>
                  <div 
                    className="p-3 rounded-md border bg-background text-sm max-h-[300px] overflow-y-auto"
                    data-testid="text-dry-run-body"
                    dangerouslySetInnerHTML={{ __html: dryRunResult.body || '<em>(empty)</em>' }}
                  />
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
