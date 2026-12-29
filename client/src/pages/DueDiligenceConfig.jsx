import { useState, useEffect, useMemo, useCallback } from "react";
import { isAvailableDueDiligenceForm } from "../../../shared/dueDiligenceForms.js";
import { base44 } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { AlertCircle, Plus, Trash2, Save, GripVertical, ChevronDown, ArrowLeft, Loader2, Star, ShieldCheck, Clock, FileText, Settings, ChevronRight, Lock, FileCheck, UserCheck, Play, Mail, Send, Calendar, Pencil, UserPlus, Copy, Wand2, ArrowUp, ArrowDown } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Check, ChevronsUpDown } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "sonner";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { createPageUrl } from "@/utils";
import { DragDropContext, Droppable, Draggable } from "@hello-pangea/dnd";
import { cn } from "@/lib/utils";
import {
  MEMBER_MAPPING_CORE_FIELDS,
  isSupportedMemberCustomFieldType,
} from "@shared/stageMemberMappingContract.js";

const TRANSFORMATIONS = [
  { value: 'none', label: 'No transformation', description: 'Use value as-is' },
  { value: 'trim', label: 'Trim whitespace', description: 'Remove leading/trailing spaces' },
  { value: 'uppercase', label: 'UPPERCASE', description: 'Convert to uppercase' },
  { value: 'lowercase', label: 'lowercase', description: 'Convert to lowercase' },
  { value: 'titlecase', label: 'Title Case', description: 'Capitalize first letter of each word' },
  { value: 'extract_domain', label: 'Extract domain', description: 'Get domain from a website URL or email' },
  { value: 'extract_username', label: 'Extract username', description: 'Get username from email (before @)' },
  { value: 'first_word', label: 'First word', description: 'Extract first word only' },
  { value: 'last_word', label: 'Last word', description: 'Extract last word only' },
  { value: 'remove_spaces', label: 'Remove spaces', description: 'Strip all spaces' },
  { value: 'numbers_only', label: 'Numbers only', description: 'Keep only numeric characters' },
  { value: 'current_date', label: 'Current date', description: 'Use current date (ignores source field)' },
];

const DEFAULT_WORKFLOW_STAGES = [
  { id: "new", label: "New", color: "#f97316", is_initial: true, include_in_housekeeping: true, order: 0 },
  { id: "in_review", label: "In Review", color: "#a855f7", is_initial: false, include_in_housekeeping: true, order: 1 },
  { id: "verified", label: "Verified", color: "#3b82f6", is_initial: false, include_in_housekeeping: true, order: 2 },
  { id: "approved", label: "Approved", color: "#22c55e", is_initial: false, include_in_housekeeping: false, order: 3 },
  { id: "rejected", label: "Rejected", color: "#ef4444", is_initial: false, include_in_housekeeping: false, order: 4 }
];

const DEFAULT_RISK_LEVELS = [
  { name: "Low Risk", threshold: 80, color: "#22c55e" },
  { name: "Medium Risk", threshold: 50, color: "#f59e0b" },
  { name: "High Risk", threshold: 20, color: "#f97316" },
  { name: "Critical Risk", threshold: 0, color: "#ef4444" }
];

const PRESET_COLORS = [
  "#ef4444", "#f97316", "#f59e0b", "#eab308", "#84cc16", "#22c55e",
  "#10b981", "#14b8a6", "#06b6d4", "#0ea5e9", "#3b82f6", "#6366f1",
  "#8b5cf6", "#a855f7", "#d946ef", "#ec4899", "#f43f5e", "#6b7280"
];

const DEFAULT_LIGHT_OPTIONS = [
  { id: 'green', label: 'Green', color: '#22c55e', score: 2 },
  { id: 'amber', label: 'Amber', color: '#f59e0b', score: 1 },
  { id: 'red', label: 'Red', color: '#ef4444', score: 0 }
];

// Keep this list deliberately small. These are the member columns that a
// reviewer can safely update from a DD submission; identifiers, tenant and
// organisation links, role/access flags, and timestamps are never exposed as
// mapping targets.
const MEMBER_CORE_FIELD_LABELS = {
  first_name: 'First name',
  last_name: 'Last name',
  job_title: 'Job title',
  mobile: 'Mobile',
  landline: 'Landline',
};

const MEMBER_CORE_FIELD_OPTIONS = MEMBER_MAPPING_CORE_FIELDS.map(value => ({
  value,
  label: MEMBER_CORE_FIELD_LABELS[value] || value,
}));

const ORGANIZATION_CORE_FIELD_OPTIONS = [
  { value: 'address.city', label: 'Address - City' },
  { value: 'address.country', label: 'Address - Country' },
  { value: 'address.line1', label: 'Address - Line 1' },
  { value: 'address.line2', label: 'Address - Line 2' },
  { value: 'address.postcode', label: 'Address - Post Code' },
  { value: 'address.region', label: 'Address - Region' },
  { value: 'description', label: 'Description' },
  { value: 'email', label: 'Email' },
  { value: 'invoicing_address', label: 'Invoice address' },
  { value: 'invoicing_email', label: 'Invoicing email' },
  { value: 'logo_url', label: 'Logo' },
  { value: 'name', label: 'Organisation Name' },
  { value: 'phone', label: 'Phone' },
  { value: 'website', label: 'Website' },
];

const PICKLIST_FIELD_TYPES = ['select', 'dropdown', 'radio', 'picklist', 'multiselect'];
const DATE_FIELD_TYPES = ['date', 'datetime', 'date_time'];

const getResponseErrorMessage = async (response, fallbackMessage) => {
  try {
    const rawBody = await response.text();
    if (rawBody.trim()) {
      try {
        const payload = JSON.parse(rawBody);
        if (typeof payload === 'string' && payload.trim()) return payload.trim();
        if (payload && typeof payload === 'object') {
          const message = payload.error || payload.message || payload.detail;
          if (typeof message === 'string' && message.trim()) return message.trim();
        }
      } catch {
        return rawBody.trim();
      }
    }
  } catch {
    // Use the operation-specific fallback below when the response body cannot be read.
  }
  return fallbackMessage;
};

const getFieldMappingTargetEntity = (action) => (
  action?.target_entity === 'member' || action?.targetEntity === 'member'
    ? 'member'
    : 'organization'
);

const getFieldMappingSourceModes = (targetField, targetEntity = 'organization') => {
  const fieldType = targetField?.field_type;
  const formFieldMode = targetEntity === 'member' ? 'form_field' : 'field';
  const modes = [
    { value: formFieldMode, label: 'Form field' },
    { value: 'static', label: 'Static value' },
  ];
  if (targetEntity === 'member') {
    modes.push({ value: 'clear', label: 'Clear value' });
  }
  if (DATE_FIELD_TYPES.includes(fieldType)) {
    modes.push({ value: 'current_date', label: 'Current date' });
  }
  return modes;
};

const hasFieldMappingSource = (mapping) => {
  if (mapping?.source_type === 'clear') return true;
  if (mapping?.source_type === 'static') {
    return mapping.static_value !== undefined
      && mapping.static_value !== null
      && mapping.static_value !== '';
  }
  if (mapping?.source_type === 'current_date' || mapping?.transformation === 'current_date') return true;
  return Boolean(mapping?.source_field_id);
};

export default function DueDiligenceConfigPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { isFeatureExcluded, isAccessReady, memberInfo } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  
  const formId = searchParams.get('formId');
  
  const [scoringApproach, setScoringApproach] = useState('dynamic');
  const [defaultReviewState, setDefaultReviewState] = useState('amended');
  const [cardReferenceField, setCardReferenceField] = useState('');
  const [showDescriptionFields, setShowDescriptionFields] = useState(false);
  const [enforceStageSequence, setEnforceStageSequence] = useState(false);
  const [onFirstEditStage, setOnFirstEditStage] = useState('');
  const [scoringRules, setScoringRules] = useState({ rules: [], risk_thresholds: {} });
  const [staticQuestions, setStaticQuestions] = useState([]);
  const [customRiskLevels, setCustomRiskLevels] = useState(DEFAULT_RISK_LEVELS);
  const [workflowStages, setWorkflowStages] = useState(DEFAULT_WORKFLOW_STAGES);
  const [statusWebhooks, setStatusWebhooks] = useState([]);
  const [ownerRoleIds, setOwnerRoleIds] = useState([]);
  const [defaultOwnerName, setDefaultOwnerName] = useState('');
  const [hasInitialized, setHasInitialized] = useState(false);
  const [openStageSection, setOpenStageSection] = useState({}); // { stageIndex: 'conditions' | 'actions' | null }
  const [pendingMeetingRequest, setPendingMeetingRequest] = useState(null); // { stageId, templateId, emailField, firstNameField, editId? }
  const [pendingEmailAction, setPendingEmailAction] = useState(null); // { stageId, templateId, emailField, nameField, ccEmails, promptCustomMessage, editId? }
  const [pendingMemberAction, setPendingMemberAction] = useState(null); // { stageId, firstNameField, lastNameField, emailField, roleId, welcomeEmailTemplateId, fieldMappings, editId? }
  const [pendingFieldMappingAction, setPendingFieldMappingAction] = useState(null); // { stageId, mappings: [], editId? }
  const [seedDialogOpen, setSeedDialogOpen] = useState(false);
  const [seedSourceFormId, setSeedSourceFormId] = useState('');
  const [seeding, setSeeding] = useState(false);

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('page_DueDiligenceConfig')) {
        window.location.href = createPageUrl('FormManagement');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  const { data: ddEnabledForms = [], isLoading: formsLoading } = useQuery({
    queryKey: ['dd-enabled-forms'],
    queryFn: async () => {
      const allForms = await base44.entities.Form.list();
      return allForms.filter(f => f.due_diligence_required === true);
    },
    select: forms => forms.filter(isAvailableDueDiligenceForm),
    enabled: !formId && accessChecked
  });

  const { data: ddConfigs = [] } = useQuery({
    queryKey: ['dd-configs-all'],
    queryFn: async () => {
      return await base44.entities.FormDueDiligenceConfig.list();
    },
    enabled: !formId && accessChecked
  });

  const { data: form, isLoading: formLoading } = useQuery({
    queryKey: ['form-for-dd-config', formId],
    queryFn: async () => {
      const forms = await base44.entities.Form.filter({ id: formId });
      return forms[0];
    },
    enabled: !!formId && accessChecked
  });

  const { data: ddConfig, isLoading: configLoading } = useQuery({
    queryKey: ['dd-config', formId],
    queryFn: async () => {
      const configs = await base44.entities.FormDueDiligenceConfig.filter({ form_id: formId });
      return configs[0];
    },
    enabled: !!formId && accessChecked
  });

  const { data: meetingTemplatesData } = useQuery({
    queryKey: ['meeting-templates'],
    queryFn: async () => {
      const response = await fetch('/api/meeting-templates', { credentials: 'include' });
      if (!response.ok) return [];
      const data = await response.json();
      return data.templates || [];
    },
    enabled: !!formId && accessChecked
  });
  const meetingTemplates = meetingTemplatesData || [];

  const { data: stageMeetingRequestsData, refetch: refetchStageMeetingRequests } = useQuery({
    queryKey: ['stage-meeting-requests', formId],
    queryFn: async () => {
      const response = await fetch(`/api/stage-meeting-requests?formId=${formId}`, { credentials: 'include' });
      if (!response.ok) return [];
      const data = await response.json();
      return data.meeting_requests || [];
    },
    enabled: !!formId && accessChecked
  });
  const stageMeetingRequests = stageMeetingRequestsData || [];

  const { data: emailTemplatesData } = useQuery({
    queryKey: ['email-templates'],
    queryFn: async () => {
      return await base44.entities.EmailTemplate.list();
    },
    enabled: !!formId && accessChecked
  });
  const emailTemplates = emailTemplatesData || [];

  const { data: stageMemberActionsData, refetch: refetchStageMemberActions } = useQuery({
    queryKey: ['stage-member-actions', formId, ddConfig?.id],
    queryFn: async () => {
      const url = ddConfig?.id 
        ? `/api/stage-member-actions?config_id=${ddConfig.id}`
        : `/api/stage-member-actions?formId=${formId}`;
      const response = await fetch(url, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch stage member actions');
      return response.json();
    },
    enabled: !!formId && accessChecked
  });
  const stageMemberActions = stageMemberActionsData || [];

  const { data: rolesData } = useQuery({
    queryKey: ['roles'],
    queryFn: async () => {
      return await base44.entities.Role.list();
    },
    enabled: accessChecked
  });
  const roles = rolesData || [];

  const { data: memberFieldsData } = useQuery({
    queryKey: ['member-preference-fields'],
    queryFn: async () => {
      return await base44.entities.PreferenceField.list();
    },
    enabled: accessChecked
  });
  const memberCustomFields = (memberFieldsData || []).filter(f => (
    f.entity_scope === 'member'
    && f.is_active !== false
    && f.read_only !== true
    && f.is_calculated !== true
    && !f.formula
    && isSupportedMemberCustomFieldType(f.field_type)
  ));
  const organizationCustomFields = (memberFieldsData || []).filter(f => f.entity_scope === 'organization' && f.is_active !== false);

  // A field-mapping's source_field_id is a form field id (id || name). When DD
  // config is copied across forms the id can point at a field that only exists
  // on the OTHER form, so it resolves to nothing here. Detect that so we can
  // surface a "broken — re-select" state instead of a silent blank dropdown.
  const formFieldMatchesSourceId = (sourceId) => {
    if (sourceId === null || sourceId === undefined || sourceId === '') return false;
    const sid = String(sourceId);
    return (form?.fields || []).some(
      f => f && (String(f.id) === sid || (f.name != null && String(f.name) === sid) || (f.key != null && String(f.key) === sid))
    );
  };
  const isMappingSourceBroken = (mapping) => {
    if (!mapping) return false;
    const st = mapping.source_type;
    if (st === 'static' || st === 'current_date' || st === 'clear') return false;
    if (mapping.transformation === 'current_date') return false;
    const sid = mapping.source_field_id;
    // Genuinely-empty rows are handled by the normal "select a field" prompt;
    // only a non-empty id that resolves to nothing is "broken".
    if (sid === null || sid === undefined || sid === '') return false;
    return !formFieldMatchesSourceId(sid);
  };
  const countBrokenMappings = (mappings) => (mappings || []).filter(isMappingSourceBroken).length;

  const { data: stageEmailActionsData, refetch: refetchStageEmailActions } = useQuery({
    queryKey: ['stage-email-actions', formId],
    queryFn: async () => {
      const response = await fetch(`/api/stage-email-actions?formId=${formId}`, { credentials: 'include' });
      if (!response.ok) return [];
      const data = await response.json();
      return data.email_actions || [];
    },
    enabled: !!formId && accessChecked
  });
  const stageEmailActions = stageEmailActionsData || [];

  const addStageMeetingRequest = async (stageId, meetingTemplateId, recipientEmailField, firstNameField) => {
    try {
      const response = await fetch('/api/stage-meeting-requests', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          due_diligence_stage_id: stageId,
          meeting_template_id: meetingTemplateId,
          recipient_email_field: recipientEmailField,
          first_name_field: firstNameField,
          form_id: formId,
          form_due_diligence_config_id: ddConfig?.id || null
        })
      });
      if (!response.ok) throw new Error('Failed to add meeting request');
      await refetchStageMeetingRequests();
      toast.success('Meeting request action added');
    } catch (err) {
      toast.error(err.message || 'Failed to add meeting request');
    }
  };

  const removeStageMeetingRequest = async (id) => {
    try {
      const response = await fetch(`/api/stage-meeting-requests/${id}`, {
        method: 'DELETE',
        credentials: 'include'
      });
      if (!response.ok) throw new Error('Failed to remove meeting request');
      await refetchStageMeetingRequests();
      toast.success('Meeting request action removed');
    } catch (err) {
      toast.error(err.message || 'Failed to remove meeting request');
    }
  };

  const updateStageMeetingRequest = async (id, meetingTemplateId, recipientEmailField, firstNameField) => {
    try {
      const response = await fetch(`/api/stage-meeting-requests/${id}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          meeting_template_id: meetingTemplateId,
          recipient_email_field: recipientEmailField,
          first_name_field: firstNameField
        })
      });
      if (!response.ok) throw new Error('Failed to update meeting request');
      await refetchStageMeetingRequests();
      toast.success('Meeting request action updated');
    } catch (err) {
      toast.error(err.message || 'Failed to update meeting request');
    }
  };

  const addStageEmailAction = async (stageId, emailTemplateId, recipientEmailField, recipientNameField, ccEmails, promptCustomMessage) => {
    try {
      const response = await fetch('/api/stage-email-actions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          due_diligence_stage_id: stageId,
          email_template_id: emailTemplateId,
          recipient_email_field: recipientEmailField,
          recipient_name_field: recipientNameField,
          cc_emails: ccEmails,
          prompt_custom_message: promptCustomMessage,
          form_id: formId
        })
      });
      if (!response.ok) throw new Error('Failed to add email action');
      await refetchStageEmailActions();
      toast.success('Email template action added');
    } catch (err) {
      toast.error(err.message || 'Failed to add email action');
    }
  };

  const removeStageEmailAction = async (id) => {
    try {
      const response = await fetch(`/api/stage-email-actions/${id}`, {
        method: 'DELETE',
        credentials: 'include'
      });
      if (!response.ok) throw new Error('Failed to remove email action');
      await refetchStageEmailActions();
      toast.success('Email template action removed');
    } catch (err) {
      toast.error(err.message || 'Failed to remove email action');
    }
  };

  const updateStageEmailAction = async (id, emailTemplateId, recipientEmailField, recipientNameField, ccEmails, promptCustomMessage) => {
    try {
      const response = await fetch(`/api/stage-email-actions/${id}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email_template_id: emailTemplateId,
          recipient_email_field: recipientEmailField,
          recipient_name_field: recipientNameField,
          cc_emails: ccEmails,
          prompt_custom_message: promptCustomMessage,
          form_id: formId
        })
      });
      if (!response.ok) throw new Error('Failed to update email action');
      await refetchStageEmailActions();
      toast.success('Email template action updated');
    } catch (err) {
      toast.error(err.message || 'Failed to update email action');
    }
  };

  const addStageMemberAction = async (stageId, firstNameField, lastNameField, emailField, roleId, welcomeEmailTemplateId, fieldMappings, loginEnabled) => {
    if (!ddConfig?.id) {
      toast.error('Please save the configuration first before adding member actions');
      return;
    }
    try {
      const existingForStage = stageMemberActions.filter(ma => ma.due_diligence_stage_id === stageId);
      const nextSortOrder = existingForStage.length > 0
        ? Math.max(...existingForStage.map(ma => ma.sort_order || 0)) + 1
        : 0;

      const response = await fetch('/api/stage-member-actions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          due_diligence_stage_id: stageId,
          first_name_field: firstNameField,
          last_name_field: lastNameField,
          email_field: emailField,
          role_id: roleId || null,
          welcome_email_template_id: welcomeEmailTemplateId || null,
          field_mappings: fieldMappings || { core: {}, custom: {} },
          form_id: formId,
          form_due_diligence_config_id: ddConfig.id,
          login_enabled: loginEnabled === true,
          sort_order: nextSortOrder
        })
      });
      if (!response.ok) throw new Error('Failed to add member action');
      await refetchStageMemberActions();
      toast.success('Create Member action added');
    } catch (err) {
      toast.error(err.message || 'Failed to add member action');
    }
  };

  const removeStageMemberAction = async (id) => {
    try {
      const response = await fetch(`/api/stage-member-actions/${id}`, {
        method: 'DELETE',
        credentials: 'include'
      });
      if (!response.ok) throw new Error('Failed to remove member action');
      await refetchStageMemberActions();
      toast.success('Create Member action removed');
    } catch (err) {
      toast.error(err.message || 'Failed to remove member action');
    }
  };

  const toggleStageMemberAction = async (id, currentIsActive) => {
    try {
      const response = await fetch(`/api/stage-member-actions/${id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: !currentIsActive })
      });
      if (!response.ok) throw new Error('Failed to toggle member action');
      await refetchStageMemberActions();
      toast.success(`Create Member action ${currentIsActive ? 'disabled' : 'enabled'}`);
    } catch (err) {
      toast.error(err.message || 'Failed to toggle member action');
    }
  };

  const updateStageMemberAction = async (id, firstNameField, lastNameField, emailField, roleId, welcomeEmailTemplateId, fieldMappings, loginEnabled) => {
    try {
      const response = await fetch(`/api/stage-member-actions/${id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          first_name_field: firstNameField,
          last_name_field: lastNameField,
          email_field: emailField,
          role_id: roleId || null,
          welcome_email_template_id: welcomeEmailTemplateId || null,
          field_mappings: fieldMappings || { core: {}, custom: {} },
          login_enabled: loginEnabled === true
        })
      });
      if (!response.ok) throw new Error('Failed to update member action');
      await refetchStageMemberActions();
      toast.success('Create Member action updated');
    } catch (err) {
      toast.error(err.message || 'Failed to update member action');
    }
  };

  const { data: stageFieldMappingActionsData, refetch: refetchStageFieldMappingActions } = useQuery({
    queryKey: ['stage-field-mapping-actions', formId],
    queryFn: async () => {
      const response = await fetch(`/api/stage-field-mapping-actions?formId=${formId}`, { credentials: 'include' });
      if (!response.ok) return [];
      const data = await response.json();
      return data.field_mapping_actions || [];
    },
    enabled: !!formId && accessChecked
  });
  const stageFieldMappingActions = stageFieldMappingActionsData || [];

  const addStageFieldMappingAction = async (stageId, mappings, targetEntity = 'organization') => {
    try {
      const response = await fetch('/api/stage-field-mapping-actions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          due_diligence_stage_id: stageId,
          field_mappings: mappings,
          form_id: formId,
          target_entity: targetEntity === 'member' ? 'member' : 'organization'
        })
      });
      if (!response.ok) {
        throw new Error(await getResponseErrorMessage(response, 'Failed to add field mapping action'));
      }
      await refetchStageFieldMappingActions();
      toast.success('Field mapping action added');
      return true;
    } catch (err) {
      toast.error(err.message || 'Failed to add field mapping action');
      return false;
    }
  };

  const removeStageFieldMappingAction = async (id) => {
    try {
      const response = await fetch(`/api/stage-field-mapping-actions/${id}`, {
        method: 'DELETE',
        credentials: 'include'
      });
      if (!response.ok) throw new Error('Failed to remove field mapping action');
      await refetchStageFieldMappingActions();
      toast.success('Field mapping action removed');
    } catch (err) {
      toast.error(err.message || 'Failed to remove field mapping action');
    }
  };

  const updateStageFieldMappingAction = async (
    id,
    mappings,
    targetEntity = 'organization',
    isActive
  ) => {
    try {
      const response = await fetch(`/api/stage-field-mapping-actions/${id}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          field_mappings: mappings,
          target_entity: targetEntity === 'member' ? 'member' : 'organization',
          ...(isActive === undefined ? {} : { is_active: isActive })
        })
      });
      if (!response.ok) {
        throw new Error(await getResponseErrorMessage(response, 'Failed to update field mapping action'));
      }
      await refetchStageFieldMappingActions();
      toast.success('Field mapping action updated');
      return true;
    } catch (err) {
      toast.error(err.message || 'Failed to update field mapping action');
      return false;
    }
  };

  const toggleStageFieldMappingAction = async (action) => {
    await updateStageFieldMappingAction(
      action.id,
      action.field_mappings || [],
      action.target_entity === 'member' ? 'member' : 'organization',
      action.is_active === false
    );
  };

  const { data: stageZohoCrmActionsData, refetch: refetchStageZohoCrmActions } = useQuery({
    queryKey: ['stage-zoho-crm-actions', formId],
    queryFn: async () => {
      const response = await fetch(`/api/stage-zoho-crm-actions?form_id=${formId}`, { credentials: 'include' });
      if (!response.ok) return [];
      const data = await response.json();
      return data.actions || [];
    },
    enabled: !!formId && accessChecked
  });
  const stageZohoCrmActions = stageZohoCrmActionsData || [];

  const { data: zohoStatus } = useQuery({
    queryKey: ['zoho-status'],
    queryFn: async () => {
      const response = await fetch('/api/zoho-campaigns/oauth?action=status', { credentials: 'include' });
      if (!response.ok) return { connected: false };
      return response.json();
    },
    enabled: !!formId && accessChecked
  });
  const isZohoCrmConnected = zohoStatus?.connected === true;

  const addStageZohoCrmAction = async (stageId) => {
    try {
      const response = await fetch('/api/stage-zoho-crm-actions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          due_diligence_stage_id: stageId,
          form_id: formId,
          is_active: true
        })
      });
      if (!response.ok) throw new Error('Failed to add Zoho CRM action');
      await refetchStageZohoCrmActions();
      toast.success('Zoho CRM action added');
    } catch (err) {
      toast.error(err.message || 'Failed to add Zoho CRM action');
    }
  };

  const removeStageZohoCrmAction = async (id) => {
    try {
      const response = await fetch(`/api/stage-zoho-crm-actions/${id}`, {
        method: 'DELETE',
        credentials: 'include'
      });
      if (!response.ok) throw new Error('Failed to remove Zoho CRM action');
      await refetchStageZohoCrmActions();
      toast.success('Zoho CRM action removed');
    } catch (err) {
      toast.error(err.message || 'Failed to remove Zoho CRM action');
    }
  };

  const getEmailFields = () => {
    return (form?.fields || []).filter(f => 
      f.type === 'email' || 
      f.type === 'text' || 
      f.type === 'short_text' ||
      f.type === 'long_text' ||
      f.type === 'textarea' ||
      f.type === 'contact' ||
      f.type === 'input' ||
      f.type === 'string' ||
      (f.label || f.name || '').toLowerCase().includes('email')
    );
  };

  const getTextFields = () => {
    return (form?.fields || []).filter(f => 
      f.type === 'text' || 
      f.type === 'short_text' || 
      f.type === 'long_text' ||
      f.type === 'textarea' ||
      f.type === 'name' ||
      f.type === 'contact' ||
      f.type === 'input' ||
      f.type === 'string' ||
      f.type === 'select' ||
      f.type === 'dropdown' ||
      (f.label || f.name || '').toLowerCase().includes('name') ||
      (f.label || f.name || '').toLowerCase().includes('first') ||
      (f.label || f.name || '').toLowerCase().includes('last')
    );
  };

  const normalizeStaticQuestions = (questions) => {
    if (!questions || !Array.isArray(questions)) return [];
    return questions.map(q => {
      if (q.type === 'header') return q;
      if (!q.options || q.options.length === 0) {
        return {
          ...q,
          options: DEFAULT_LIGHT_OPTIONS.map(opt => ({
            ...opt,
            id: `opt_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
          }))
        };
      }
      return {
        ...q,
        options: q.options.map(opt => ({
          ...opt,
          id: opt.id || `opt_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
        }))
      };
    });
  };

  // Reset all state when formId changes to ensure fresh data for each form
  useEffect(() => {
    setHasInitialized(false);
    setScoringApproach('dynamic');
    setDefaultReviewState('amended');
    setCardReferenceField('');
    setShowDescriptionFields(false);
    setOnFirstEditStage('');
    setScoringRules({ rules: [], risk_thresholds: {} });
    setStaticQuestions([]);
    setCustomRiskLevels(DEFAULT_RISK_LEVELS);
    setWorkflowStages(DEFAULT_WORKFLOW_STAGES);
    setStatusWebhooks([]);
    setOpenStageSection({});
    setPendingMeetingRequest(null);
    setPendingEmailAction(null);
    setPendingFieldMappingAction(null);
  }, [formId]);

  useEffect(() => {
    if (ddConfig && !hasInitialized) {
      setScoringApproach(ddConfig.scoring_approach || 'dynamic');
      setDefaultReviewState(ddConfig.default_review_state || 'amended');
      setCardReferenceField(ddConfig.card_reference_field || '');
      setShowDescriptionFields(ddConfig.show_description_fields || false);
      setEnforceStageSequence(ddConfig.enforce_stage_sequence || false);
      setOnFirstEditStage(ddConfig.on_first_edit_stage || '');
      setScoringRules(ddConfig.scoring_rules || { rules: [], risk_thresholds: {} });
      setStaticQuestions(normalizeStaticQuestions(ddConfig.static_questions));
      setCustomRiskLevels(ddConfig.custom_risk_levels?.length > 0 ? ddConfig.custom_risk_levels : DEFAULT_RISK_LEVELS);
      setWorkflowStages(ddConfig.workflow_stages?.length > 0 ? ddConfig.workflow_stages : DEFAULT_WORKFLOW_STAGES);
      setStatusWebhooks(ddConfig.status_change_webhooks || []);
      setOwnerRoleIds(ddConfig.owner_role_ids || []);
      setDefaultOwnerName(ddConfig.default_owner_name || '');
      setHasInitialized(true);
    }
  }, [ddConfig, hasInitialized]);

  const saveMutation = useMutation({
    mutationFn: async (data) => {
      const configData = {
        form_id: formId,
        tenant_id: memberInfo?.tenant_id,
        scoring_approach: data.scoringApproach,
        default_review_state: data.defaultReviewState,
        card_reference_field: data.cardReferenceField || null,
        show_description_fields: data.showDescriptionFields || false,
        enforce_stage_sequence: data.enforceStageSequence || false,
        on_first_edit_stage: data.onFirstEditStage || null,
        scoring_rules: data.scoringRules,
        static_questions: data.staticQuestions,
        custom_risk_levels: data.customRiskLevels,
        workflow_stages: data.workflowStages.map((s, i) => ({ ...s, order: i })),
        status_change_webhooks: data.statusWebhooks,
        owner_role_ids: data.ownerRoleIds || [],
        default_owner_name: data.defaultOwnerName || null,
        is_active: true
      };

      if (ddConfig?.id) {
        return await base44.entities.FormDueDiligenceConfig.update(ddConfig.id, configData);
      } else {
        return await base44.entities.FormDueDiligenceConfig.create(configData);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dd-config', formId] });
      toast.success('Configuration saved successfully');
    },
    onError: (error) => {
      toast.error('Failed to save configuration: ' + error.message);
    }
  });

  const handleSave = () => {
    saveMutation.mutate({
      scoringApproach,
      defaultReviewState,
      cardReferenceField,
      showDescriptionFields,
      enforceStageSequence,
      onFirstEditStage,
      scoringRules,
      staticQuestions,
      customRiskLevels,
      workflowStages,
      statusWebhooks,
      ownerRoleIds,
      defaultOwnerName
    });
  };

  const addStaticQuestion = (type = 'question') => {
    const newItem = {
      id: `${type === 'header' ? 'h' : 'q'}_${Date.now()}`,
      type,
      ...(type === 'question' ? { 
        question: '', 
        weight: 1,
        options: DEFAULT_LIGHT_OPTIONS.map(opt => ({ ...opt, id: `opt_${Date.now()}_${Math.random().toString(36).substr(2, 9)}` }))
      } : { text: '' })
    };
    setStaticQuestions([...staticQuestions, newItem]);
  };

  const updateStaticQuestion = (index, field, value) => {
    const updated = [...staticQuestions];
    updated[index] = { ...updated[index], [field]: value };
    setStaticQuestions(updated);
  };

  const removeStaticQuestion = (index) => {
    setStaticQuestions(staticQuestions.filter((_, i) => i !== index));
  };

  const addLightOption = (questionIndex) => {
    const updated = [...staticQuestions];
    const question = updated[questionIndex];
    const options = question.options || [];
    const newOption = {
      id: `opt_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      label: 'New Option',
      color: PRESET_COLORS[options.length % PRESET_COLORS.length],
      score: 0
    };
    updated[questionIndex] = { ...question, options: [...options, newOption] };
    setStaticQuestions(updated);
  };

  const updateLightOption = (questionIndex, optionIndex, field, value) => {
    const updated = [...staticQuestions];
    const question = updated[questionIndex];
    const options = [...(question.options || [])];
    options[optionIndex] = { ...options[optionIndex], [field]: value };
    updated[questionIndex] = { ...question, options };
    setStaticQuestions(updated);
  };

  const removeLightOption = (questionIndex, optionIndex) => {
    const updated = [...staticQuestions];
    const question = updated[questionIndex];
    const options = question.options || [];
    if (options.length <= 2) {
      toast.error("You must have at least 2 options per question");
      return;
    }
    updated[questionIndex] = { 
      ...question, 
      options: options.filter((_, i) => i !== optionIndex) 
    };
    setStaticQuestions(updated);
  };

  const handleStageDragEnd = (result) => {
    if (!result.destination) return;
    if (result.source.index === result.destination.index && result.source.droppableId === result.destination.droppableId) return;

    const { source, destination, type } = result;

    if (type === 'member-action') {
      if (source.droppableId !== destination.droppableId) return;
      const stageId = source.droppableId.replace('member-actions-', '');
      const stageActions = stageMemberActions
        .filter(ma => ma.due_diligence_stage_id === stageId)
        .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
      const reordered = Array.from(stageActions);
      const [moved] = reordered.splice(source.index, 1);
      reordered.splice(destination.index, 0, moved);
      const orderedIds = reordered.map(a => a.id);
      reorderStageMemberActions(orderedIds);
      return;
    }

    const items = Array.from(workflowStages);
    const [reorderedItem] = items.splice(source.index, 1);
    items.splice(destination.index, 0, reorderedItem);
    setWorkflowStages(items.map((item, index) => ({ ...item, order: index })));
  };

  const reorderStageMemberActions = async (orderedIds) => {
    try {
      const response = await fetch('/api/stage-member-actions/reorder', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedIds })
      });
      if (!response.ok) throw new Error('Failed to reorder member actions');
      await refetchStageMemberActions();
    } catch (err) {
      toast.error(err.message || 'Failed to reorder member actions');
    }
  };

  const handleQuestionDragEnd = (result) => {
    if (!result.destination) return;
    const items = Array.from(staticQuestions);
    const [reorderedItem] = items.splice(result.source.index, 1);
    items.splice(result.destination.index, 0, reorderedItem);
    setStaticQuestions(items);
  };

  const questionNumbers = useMemo(() => {
    const numbers = {};
    let count = 0;
    staticQuestions.forEach((item) => {
      if (item.type !== 'header') {
        count++;
        numbers[item.id] = count;
      }
    });
    return numbers;
  }, [staticQuestions]);

  const addWorkflowStage = () => {
    const newStage = {
      id: `stage_${Date.now()}`,
      label: "New Stage",
      color: "#6b7280",
      is_initial: false,
      include_in_housekeeping: true,
      order: workflowStages.length,
      selection_conditions: {},
      stage_actions: {}
    };
    setWorkflowStages([...workflowStages, newStage]);
  };

  const updateWorkflowStage = (index, field, value) => {
    const updated = [...workflowStages];
    updated[index] = { ...updated[index], [field]: value };
    setWorkflowStages(updated);
  };

  const removeWorkflowStage = (index) => {
    setWorkflowStages(workflowStages.filter((_, i) => i !== index));
  };

  const setInitialStage = (index) => {
    setWorkflowStages(workflowStages.map((s, i) => ({ ...s, is_initial: i === index })));
  };

  const addRiskLevel = () => {
    setCustomRiskLevels([...customRiskLevels, { name: "New Level", threshold: 50, color: "#3b82f6" }]);
  };

  const updateRiskLevel = (index, field, value) => {
    const updated = [...customRiskLevels];
    updated[index] = { ...updated[index], [field]: value };
    setCustomRiskLevels(updated);
  };

  const removeRiskLevel = (index) => {
    if (customRiskLevels.length <= 2) {
      toast.error("You must have at least 2 risk levels");
      return;
    }
    setCustomRiskLevels(customRiskLevels.filter((_, i) => i !== index));
  };

  const addWebhook = () => {
    const newWebhook = {
      id: `webhook_${Date.now()}`,
      name: "New Webhook",
      trigger_status_id: "",
      webhook_url: "",
      enabled: true,
      reminder_interval_days: 0,
      max_reminders: 0
    };
    setStatusWebhooks([...statusWebhooks, newWebhook]);
  };

  const updateWebhook = (index, field, value) => {
    const updated = [...statusWebhooks];
    updated[index] = { ...updated[index], [field]: value };
    setStatusWebhooks(updated);
  };

  const removeWebhook = (index) => {
    setStatusWebhooks(statusWebhooks.filter((_, i) => i !== index));
  };

  const availableFields = useMemo(() => form?.fields || [], [form]);

  const getFieldLabel = (fieldId) => {
    const field = availableFields.find(f => f.id === fieldId || f.name === fieldId);
    return field?.label || field?.name || fieldId;
  };

  // Get contact fields that have an associated contract form (signatories)
  const signatoryFields = useMemo(() => {
    return (form?.fields || []).filter(f => f.type === 'contact' && f.contract_form_id);
  }, [form]);

  const getConfigStatus = (fId) => {
    const config = ddConfigs.find(c => c.form_id === fId);
    return config ? 'Configured' : 'Not configured';
  };

  if (!accessChecked) {
    return (
      <div className="flex items-center justify-center min-h-screen" data-testid="loading-spinner">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!formId) {
    if (formsLoading) {
      return (
        <div className="flex items-center justify-center min-h-screen" data-testid="loading-spinner">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
        </div>
      );
    }

    return (
      <div className="p-6 max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Due Diligence Configuration</h1>
          <p className="text-muted-foreground">Configure due diligence settings for forms that require review</p>
        </div>

        {ddEnabledForms.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center">
              <FileText className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
              <h3 className="text-lg font-semibold mb-2">No Due Diligence Forms</h3>
              <p className="text-muted-foreground mb-4">
                To configure due diligence, first enable "Due Diligence Required" on a form in the Form Builder.
              </p>
              <Button onClick={() => navigate('/admin/FormManagement')} data-testid="button-goto-forms">
                Go to Form Management
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {ddEnabledForms.map((f) => {
              const configStatus = getConfigStatus(f.id);
              const isConfigured = configStatus === 'Configured';
              return (
                <Card 
                  key={f.id} 
                  className="hover-elevate cursor-pointer transition-colors"
                  onClick={() => navigate(`/DueDiligenceConfig?formId=${f.id}`)}
                  data-testid={`card-form-${f.id}`}
                >
                  <CardContent className="py-4">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div className="p-2 rounded-md bg-primary/10">
                          <FileText className="w-5 h-5 text-primary" />
                        </div>
                        <div>
                          <h3 className="font-semibold">{f.name}</h3>
                          <p className="text-sm text-muted-foreground">{f.description || 'No description'}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <Badge variant={isConfigured ? "default" : "secondary"}>
                          {isConfigured ? (
                            <>
                              <Settings className="w-3 h-3 mr-1" />
                              Configured
                            </>
                          ) : (
                            'Not configured'
                          )}
                        </Badge>
                        <ChevronRight className="w-5 h-5 text-muted-foreground" />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (formLoading || configLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen" data-testid="loading-spinner">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!form || form.archived_at) {
    return (
      <div className="p-6">
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{form?.archived_at
            ? 'This form is archived and is not available for due diligence configuration.'
            : 'Form not found. Make sure the form exists and has "Due Diligence Required" enabled.'}</AlertDescription>
        </Alert>
        <Button variant="outline" className="mt-4" onClick={() => navigate('/DueDiligenceConfig')} data-testid="button-back-to-list">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Forms List
        </Button>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-4 max-lg:flex-wrap">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => navigate('/DueDiligenceConfig')} data-testid="button-back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold">Due Diligence Configuration</h1>
            <p className="text-muted-foreground">{form.name}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            onClick={() => { setSeedSourceFormId(''); setSeedDialogOpen(true); }}
            data-testid="button-open-seed-dialog"
          >
            <Copy className="w-4 h-4 mr-2" />
            Seed from another form
          </Button>
          <Button onClick={handleSave} disabled={saveMutation.isPending} data-testid="button-save-config">
            {saveMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Save className="w-4 h-4 mr-2" />}
            Save Configuration
          </Button>
        </div>
      </div>

      <SeedFromFormDialog
        open={seedDialogOpen}
        onOpenChange={setSeedDialogOpen}
        targetFormId={formId}
        targetFormName={form?.name}
        hasExistingConfig={!!ddConfig?.id}
        hasExistingActions={
          (stageMeetingRequests?.length || 0) +
            (stageEmailActions?.length || 0) +
            (stageMemberActions?.length || 0) +
            (stageFieldMappingActions?.length || 0) +
            (stageZohoCrmActions?.length || 0) > 0
        }
        sourceFormId={seedSourceFormId}
        setSourceFormId={setSeedSourceFormId}
        seeding={seeding}
        onConfirm={async () => {
          if (!seedSourceFormId) return;
          setSeeding(true);
          try {
            const res = await fetch('/api/due-diligence/seed-config', {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sourceFormId: seedSourceFormId, targetFormId: formId }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              throw new Error(data?.error || 'Failed to seed configuration');
            }
            const c = data?.cloned || {};
            toast.success(
              `Seeded from "${data.source_form_name}" — copied ${c.email_actions || 0} email, ${c.member_actions || 0} member, ${c.field_mapping_actions || 0} field mapping, ${c.zoho_crm_actions || 0} Zoho, ${c.meeting_requests || 0} meeting actions`
            );
            setHasInitialized(false);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ['dd-config', formId] }),
              queryClient.invalidateQueries({ queryKey: ['form-for-dd-config', formId] }),
              queryClient.invalidateQueries({ queryKey: ['stage-meeting-requests'] }),
              queryClient.invalidateQueries({ queryKey: ['stage-email-actions', formId] }),
              queryClient.invalidateQueries({ queryKey: ['stage-member-actions', formId] }),
              queryClient.invalidateQueries({ queryKey: ['stage-field-mapping-actions', formId] }),
              queryClient.invalidateQueries({ queryKey: ['stage-zoho-crm-actions', formId] }),
              queryClient.invalidateQueries({ queryKey: ['dd-configs-all'] }),
              queryClient.invalidateQueries({ queryKey: ['dd-enabled-forms'] }),
            ]);
            setSeedDialogOpen(false);
          } catch (err) {
            console.error('[seed-config]', err);
            toast.error(err.message || 'Failed to seed configuration');
          } finally {
            setSeeding(false);
          }
        }}
      />

      <Tabs defaultValue="settings" className="space-y-6">
        <TabsList data-testid="tabs-config">
          <TabsTrigger value="settings" data-testid="tab-settings">Settings</TabsTrigger>
          <TabsTrigger value="scoring" data-testid="tab-scoring">Scoring</TabsTrigger>
          <TabsTrigger value="workflow" data-testid="tab-workflow">Workflow Stages</TabsTrigger>
          <TabsTrigger value="risk" data-testid="tab-risk">Risk Levels</TabsTrigger>
          <TabsTrigger value="webhooks" data-testid="tab-webhooks">Webhooks</TabsTrigger>
        </TabsList>

        <TabsContent value="settings" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Review Settings</CardTitle>
              <CardDescription>Configure default behavior for field reviews</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-3">
                <Label className="text-base font-medium">Default Field Review State</Label>
                <p className="text-sm text-muted-foreground">
                  When a reviewer opens a submission, each field will start in this state.
                </p>
                <div className="flex gap-4">
                  <Label 
                    className={cn(
                      "flex items-center gap-3 p-4 border rounded-lg cursor-pointer transition-colors",
                      defaultReviewState === 'approved' && "border-green-500 bg-green-50"
                    )}
                  >
                    <input
                      type="radio"
                      name="defaultReviewState"
                      value="approved"
                      checked={defaultReviewState === 'approved'}
                      onChange={(e) => setDefaultReviewState(e.target.value)}
                      className="w-4 h-4"
                      data-testid="radio-default-approved"
                    />
                    <div>
                      <span className="font-medium">Approved</span>
                      <p className="text-sm text-muted-foreground">Fields start as approved - reviewers amend only what needs changes</p>
                    </div>
                  </Label>
                  <Label 
                    className={cn(
                      "flex items-center gap-3 p-4 border rounded-lg cursor-pointer transition-colors",
                      defaultReviewState === 'amended' && "border-warning/50 bg-warning/10"
                    )}
                  >
                    <input
                      type="radio"
                      name="defaultReviewState"
                      value="amended"
                      checked={defaultReviewState === 'amended'}
                      onChange={(e) => setDefaultReviewState(e.target.value)}
                      className="w-4 h-4"
                      data-testid="radio-default-amended"
                    />
                    <div>
                      <span className="font-medium">Amended</span>
                      <p className="text-sm text-muted-foreground">Fields start as needing review - reviewers must approve each field</p>
                    </div>
                  </Label>
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t">
                <Label className="text-base font-medium">Dashboard Card Reference</Label>
                <p className="text-sm text-muted-foreground">
                  Choose which form field value to display as the reference on dashboard submission cards.
                </p>
                <Select
                  value={cardReferenceField || '__default__'}
                  onValueChange={(val) => setCardReferenceField(val === '__default__' ? '' : val)}
                  data-testid="select-card-reference-field"
                >
                  <SelectTrigger className="w-full max-w-md">
                    <SelectValue placeholder="Select a field..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__default__">None (use default)</SelectItem>
                    <SelectItem value="__organization_name__">Organization Name (linked record)</SelectItem>
                    {availableFields
                      .filter(f => !f.due_diligence && ['text', 'email', 'select', 'country'].includes(f.type))
                      .map((field) => (
                        <SelectItem key={field.id} value={field.name}>
                          {field.label || field.name}
                        </SelectItem>
                      ))
                    }
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-3 pt-4 border-t">
                <div className="flex items-center justify-between">
                  <div>
                    <Label className="text-base font-medium">Show Description Fields</Label>
                    <p className="text-sm text-muted-foreground">
                      Display instruction/description-only fields in the review view. These fields show formatted text but don't collect data.
                    </p>
                  </div>
                  <Switch
                    checked={showDescriptionFields}
                    onCheckedChange={setShowDescriptionFields}
                    data-testid="switch-show-description-fields"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t">
                <div className="flex items-center justify-between">
                  <div>
                    <Label className="text-base font-medium">Enforce Stage Sequence</Label>
                    <p className="text-sm text-muted-foreground">
                      When enabled, reviewers can only move submissions forward through stages. Once a submission moves past a stage, that stage becomes locked and cannot be selected again.
                    </p>
                  </div>
                  <Switch
                    checked={enforceStageSequence}
                    onCheckedChange={setEnforceStageSequence}
                    data-testid="switch-enforce-stage-sequence"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t">
                <Label className="text-base font-medium">Auto-Transition on First Edit</Label>
                <p className="text-sm text-muted-foreground">
                  Automatically move submissions to a specific stage when they are first edited by a reviewer. Any actions configured on the target stage will run as usual.
                </p>
                <Select
                  value={onFirstEditStage || '__none__'}
                  onValueChange={(val) => setOnFirstEditStage(val === '__none__' ? '' : val)}
                  data-testid="select-on-first-edit-stage"
                >
                  <SelectTrigger className="w-full max-w-md">
                    <SelectValue placeholder="Select a stage..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">No automatic transition</SelectItem>
                    {workflowStages
                      .filter(stage => !stage.is_initial)
                      .map((stage) => (
                        <SelectItem key={stage.id} value={stage.id}>
                          <div className="flex items-center gap-2">
                            <div 
                              className="w-3 h-3 rounded-full" 
                              style={{ backgroundColor: stage.color }}
                            />
                            {stage.label}
                          </div>
                        </SelectItem>
                      ))
                    }
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-3 pt-4 border-t">
                <Label className="text-base font-medium">Submission Owner Roles</Label>
                <p className="text-sm text-muted-foreground">
                  Select which roles can be assigned as owners of a submission. Members with these roles will appear in the Owner dropdown on the review page.
                </p>
                <div className="space-y-2 max-w-md">
                  {roles.map((role) => (
                    <Label
                      key={role.id}
                      className="flex items-center gap-3 p-3 border rounded-lg cursor-pointer transition-colors hover:bg-muted/50"
                    >
                      <Checkbox
                        checked={ownerRoleIds.includes(role.id)}
                        onCheckedChange={(checked) => {
                          if (checked) {
                            setOwnerRoleIds(prev => [...prev, role.id]);
                          } else {
                            setOwnerRoleIds(prev => prev.filter(id => id !== role.id));
                          }
                        }}
                        data-testid={`checkbox-owner-role-${role.id}`}
                      />
                      <span className="text-sm">{role.name}</span>
                    </Label>
                  ))}
                  {roles.length === 0 && (
                    <p className="text-sm text-muted-foreground">No roles found. Create roles in Role Management first.</p>
                  )}
                </div>
                <div className="space-y-2 pt-3">
                  <Label className="text-sm font-medium">Default Owner Name</Label>
                  <p className="text-xs text-muted-foreground">
                    Used as the fallback for the {"{{dd_owner}}"} email placeholder when no individual owner is assigned to a submission.
                  </p>
                  <Input
                    value={defaultOwnerName}
                    onChange={(e) => setDefaultOwnerName(e.target.value)}
                    placeholder='e.g. "Global Schools Forum Team"'
                    className="max-w-md"
                    data-testid="input-default-owner-name"
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="scoring" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Scoring Approach</CardTitle>
              <CardDescription>Choose how submissions should be scored</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-4">
                <Label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="scoringApproach"
                    value="dynamic"
                    checked={scoringApproach === 'dynamic'}
                    onChange={(e) => setScoringApproach(e.target.value)}
                    className="w-4 h-4"
                    data-testid="radio-scoring-dynamic"
                  />
                  <span>Dynamic Scoring (based on form field values)</span>
                </Label>
                <Label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="scoringApproach"
                    value="static_traffic_light"
                    checked={scoringApproach === 'static_traffic_light'}
                    onChange={(e) => setScoringApproach(e.target.value)}
                    className="w-4 h-4"
                    data-testid="radio-scoring-traffic-light"
                  />
                  <span>Traffic Light (static questions with green/amber/red)</span>
                </Label>
              </div>

            </CardContent>
          </Card>

          {scoringApproach === 'static_traffic_light' && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Static Questions</CardTitle>
                    <CardDescription>Questions reviewers answer with configurable traffic light options</CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => addStaticQuestion('header')} data-testid="button-add-header">
                      <Plus className="w-4 h-4 mr-1" /> Header
                    </Button>
                    <Button size="sm" onClick={() => addStaticQuestion('question')} data-testid="button-add-question">
                      <Plus className="w-4 h-4 mr-1" /> Question
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <DragDropContext onDragEnd={handleQuestionDragEnd}>
                  <Droppable droppableId="static-questions">
                    {(provided) => (
                      <div {...provided.droppableProps} ref={provided.innerRef} className="space-y-4">
                        {staticQuestions.map((item, index) => {
                          const questionNumber = questionNumbers[item.id];
                          return (
                            <Draggable key={item.id} draggableId={item.id} index={index}>
                              {(provided, snapshot) => (
                                <div
                                  ref={provided.innerRef}
                                  {...provided.draggableProps}
                                  className={cn(
                                    "border rounded-lg",
                                    snapshot.isDragging && "shadow-lg"
                                  )}
                                  data-testid={`static-question-${index}`}
                                >
                                  {item.type === 'header' ? (
                                    <div className="flex items-center gap-3 p-3">
                                      <div {...provided.dragHandleProps} className="cursor-grab">
                                        <GripVertical className="w-4 h-4 text-muted-foreground" />
                                      </div>
                                      <Badge variant="secondary" className="shrink-0">Header</Badge>
                                      <Input
                                        value={item.text || ''}
                                        onChange={(e) => updateStaticQuestion(index, 'text', e.target.value)}
                                        placeholder="Section header..."
                                        className="font-semibold flex-1"
                                        data-testid={`input-header-${index}`}
                                      />
                                      <Button variant="ghost" size="icon" onClick={() => removeStaticQuestion(index)} data-testid={`button-remove-question-${index}`}>
                                        <Trash2 className="w-4 h-4 text-destructive" />
                                      </Button>
                                    </div>
                                  ) : (
                                    <Collapsible>
                                      <div className="flex items-center gap-3 p-3">
                                        <div {...provided.dragHandleProps} className="cursor-grab">
                                          <GripVertical className="w-4 h-4 text-muted-foreground" />
                                        </div>
                                        <span className="text-sm font-medium text-muted-foreground w-6 shrink-0">Q{questionNumber}</span>
                                        <CollapsibleTrigger asChild>
                                          <Button variant="ghost" size="icon" className="shrink-0" data-testid={`button-expand-question-${index}`}>
                                            <ChevronDown className="w-4 h-4" />
                                          </Button>
                                        </CollapsibleTrigger>
                                        <Input
                                          value={item.question || ''}
                                          onChange={(e) => updateStaticQuestion(index, 'question', e.target.value)}
                                          placeholder="Enter question..."
                                          className="flex-1"
                                          data-testid={`input-question-${index}`}
                                        />
                                        <div className="flex items-center gap-2 shrink-0">
                                          <span className="text-sm text-muted-foreground">Weight:</span>
                                          <Input
                                            type="number"
                                            value={item.weight || 1}
                                            onChange={(e) => updateStaticQuestion(index, 'weight', parseInt(e.target.value) || 1)}
                                            className="w-16"
                                            min={1}
                                            data-testid={`input-weight-${index}`}
                                          />
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                          {(item.options || []).map((opt) => (
                                            <div
                                              key={opt.id}
                                              className="w-4 h-4 rounded-full"
                                              style={{ backgroundColor: opt.color }}
                                              title={`${opt.label}: ${opt.score} points`}
                                            />
                                          ))}
                                        </div>
                                        <Button variant="ghost" size="icon" onClick={() => removeStaticQuestion(index)} data-testid={`button-remove-question-${index}`}>
                                          <Trash2 className="w-4 h-4 text-destructive" />
                                        </Button>
                                      </div>
                                      <CollapsibleContent>
                          <div className="px-3 pb-3 pt-0 border-t bg-muted/30">
                            <div className="flex items-center justify-between py-2">
                              <span className="text-sm font-medium">Light Options</span>
                              <Button variant="outline" size="sm" onClick={() => addLightOption(index)} data-testid={`button-add-option-${index}`}>
                                <Plus className="w-3 h-3 mr-1" /> Add Option
                              </Button>
                            </div>
                            <div className="space-y-2">
                              {(item.options || []).map((opt, optIndex) => (
                                <div key={opt.id} className="flex items-center gap-2 p-2 bg-background rounded-md" data-testid={`option-${index}-${optIndex}`}>
                                  <input
                                    type="color"
                                    value={opt.color}
                                    onChange={(e) => updateLightOption(index, optIndex, 'color', e.target.value)}
                                    className="w-8 h-8 rounded-full cursor-pointer border-0 shrink-0"
                                    style={{ backgroundColor: opt.color }}
                                    data-testid={`input-option-color-${index}-${optIndex}`}
                                  />
                                  <div className="flex flex-wrap gap-1 shrink-0">
                                    {PRESET_COLORS.map((presetColor) => (
                                      <button
                                        key={presetColor}
                                        type="button"
                                        className={cn(
                                          "w-5 h-5 rounded-full border transition-transform",
                                          opt.color === presetColor ? "ring-2 ring-offset-1 ring-primary scale-110" : "hover:scale-110"
                                        )}
                                        style={{ backgroundColor: presetColor }}
                                        onClick={() => updateLightOption(index, optIndex, 'color', presetColor)}
                                        data-testid={`button-preset-color-${index}-${optIndex}-${presetColor.replace('#', '')}`}
                                      />
                                    ))}
                                  </div>
                                  <Input
                                    value={opt.label}
                                    onChange={(e) => updateLightOption(index, optIndex, 'label', e.target.value)}
                                    placeholder="Label..."
                                    className="flex-1 min-w-24"
                                    data-testid={`input-option-label-${index}-${optIndex}`}
                                  />
                                  <div className="flex items-center gap-1 shrink-0">
                                    <Input
                                      type="number"
                                      value={opt.score}
                                      onChange={(e) => updateLightOption(index, optIndex, 'score', parseInt(e.target.value) || 0)}
                                      min={0}
                                      className="w-16"
                                      data-testid={`input-option-score-${index}-${optIndex}`}
                                    />
                                    <span className="text-sm text-muted-foreground">pts</span>
                                  </div>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => removeLightOption(index, optIndex)}
                                    data-testid={`button-remove-option-${index}-${optIndex}`}
                                  >
                                    <Trash2 className="w-4 h-4 text-destructive" />
                                  </Button>
                                </div>
                              ))}
                            </div>
                          </div>
                        </CollapsibleContent>
                                      </Collapsible>
                                    )}
                                  </div>
                                )}
                              </Draggable>
                            );
                          })}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                </DragDropContext>
                {staticQuestions.length === 0 && (
                  <p className="text-center text-muted-foreground py-6">No questions added yet</p>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="workflow" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Workflow Stages</CardTitle>
                  <CardDescription>Define the stages submissions progress through</CardDescription>
                </div>
                <Button size="sm" onClick={addWorkflowStage} data-testid="button-add-stage">
                  <Plus className="w-4 h-4 mr-1" /> Add Stage
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <DragDropContext onDragEnd={handleStageDragEnd}>
                <Droppable droppableId="stages" type="stage">
                  {(provided) => (
                    <div {...provided.droppableProps} ref={provided.innerRef} className="space-y-3">
                      {workflowStages.map((stage, index) => (
                        <Draggable key={stage.id} draggableId={stage.id} index={index}>
                          {(provided, snapshot) => (
                            <div
                              ref={provided.innerRef}
                              {...provided.draggableProps}
                              className={cn(
                                "border rounded-lg",
                                snapshot.isDragging && "shadow-lg",
                                stage.is_initial && "border-primary bg-primary/5"
                              )}
                              data-testid={`workflow-stage-${index}`}
                            >
                              <div>
                                <div className="flex items-center gap-3 p-4">
                                  <div {...provided.dragHandleProps} className="cursor-grab">
                                    <GripVertical className="w-5 h-5 text-muted-foreground" />
                                  </div>
                                  <input
                                    type="color"
                                    value={stage.color}
                                    onChange={(e) => updateWorkflowStage(index, 'color', e.target.value)}
                                    className="w-10 h-10 rounded cursor-pointer border-0"
                                    data-testid={`input-stage-color-${index}`}
                                  />
                                  <Input
                                    value={stage.label}
                                    onChange={(e) => updateWorkflowStage(index, 'label', e.target.value)}
                                    className="w-48 flex-shrink-0"
                                    data-testid={`input-stage-label-${index}`}
                                  />
                                  <Button 
                                    variant={openStageSection[index] === 'conditions' ? 'default' : 'outline'} 
                                    size="sm" 
                                    onClick={() => setOpenStageSection(prev => ({ 
                                      ...prev, 
                                      [index]: prev[index] === 'conditions' ? null : 'conditions' 
                                    }))}
                                    className={cn(
                                      (stage.selection_conditions?.score_condition?.enabled || 
                                        stage.selection_conditions?.signatories_received || 
                                        stage.selection_conditions?.documents_approved) && 
                                        openStageSection[index] !== 'conditions' &&
                                        "bg-green-50 border-green-300 text-green-700 hover:bg-green-100 dark:bg-green-950 dark:border-green-800 dark:text-green-300"
                                    )}
                                    data-testid={`button-toggle-conditions-${index}`}
                                  >
                                    <Lock className="w-4 h-4 mr-1" />
                                    Conditions
                                  </Button>
                                  <Button 
                                    variant={openStageSection[index] === 'actions' ? 'default' : 'outline'} 
                                    size="sm" 
                                    onClick={() => setOpenStageSection(prev => ({ 
                                      ...prev, 
                                      [index]: prev[index] === 'actions' ? null : 'actions' 
                                    }))}
                                    className={cn(
                                      (stage.stage_actions?.send_contracts?.length > 0 || 
                                        stageMeetingRequests.some(mr => mr.due_diligence_stage_id === stage.id) ||
                                        stageEmailActions.some(ea => ea.due_diligence_stage_id === stage.id) ||
                                        stageMemberActions.some(ma => ma.due_diligence_stage_id === stage.id) ||
                                        stageFieldMappingActions.some(fa => fa.due_diligence_stage_id === stage.id) ||
                                        stageZohoCrmActions.some(za => za.due_diligence_stage_id === stage.id)) &&
                                        openStageSection[index] !== 'actions' &&
                                        "bg-green-50 border-green-300 text-green-700 hover:bg-green-100 dark:bg-green-950 dark:border-green-800 dark:text-green-300"
                                    )}
                                    data-testid={`button-toggle-actions-${index}`}
                                  >
                                    <Play className="w-4 h-4 mr-1" />
                                    Actions
                                  </Button>
                                  <Button
                                    variant={stage.is_initial ? "default" : "outline"}
                                    size="sm"
                                    onClick={() => setInitialStage(index)}
                                    data-testid={`button-set-initial-${index}`}
                                  >
                                    <Star className={cn("w-4 h-4", stage.is_initial && "fill-current")} />
                                  </Button>
                                  <div className="flex items-center gap-2 px-2 border-l">
                                    <Switch
                                      checked={stage.allow_swap !== false}
                                      onCheckedChange={(checked) => updateWorkflowStage(index, 'allow_swap', checked)}
                                      data-testid={`switch-allow-swap-${index}`}
                                    />
                                    <span className="text-xs text-muted-foreground whitespace-nowrap">Allow Swap</span>
                                  </div>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => removeWorkflowStage(index)}
                                    data-testid={`button-remove-stage-${index}`}
                                  >
                                    <Trash2 className="w-4 h-4 text-destructive" />
                                  </Button>
                                </div>
                                
                                {/* Conditions Section */}
                                {openStageSection[index] === 'conditions' && (
                                  <div className="px-4 pb-4 pt-0 border-t bg-muted/30">
                                    <div className="py-3">
                                      <span className="text-sm font-medium">Selection Conditions</span>
                                      <p className="text-xs text-muted-foreground mt-1">
                                        Set conditions that must be met before this stage can be selected
                                      </p>
                                    </div>
                                    <div className="space-y-4">
                                      <div className="p-3 border rounded-lg bg-background space-y-3">
                                        <div className="flex items-center gap-2">
                                          <Switch
                                            checked={stage.selection_conditions?.score_condition?.enabled || false}
                                            onCheckedChange={(checked) => {
                                              const currentConditions = stage.selection_conditions || {};
                                              const scoreCondition = currentConditions.score_condition || { enabled: false, operator: 'above', value: 50 };
                                              updateWorkflowStage(index, 'selection_conditions', {
                                                ...currentConditions,
                                                score_condition: { ...scoreCondition, enabled: checked }
                                              });
                                            }}
                                            data-testid={`switch-score-condition-${index}`}
                                          />
                                          <ShieldCheck className="w-4 h-4 text-muted-foreground" />
                                          <span className="text-sm font-medium">DD Score Requirement</span>
                                        </div>
                                        {stage.selection_conditions?.score_condition?.enabled && (
                                          <div className="flex items-center gap-3 ml-6">
                                            <span className="text-sm text-muted-foreground">Score must be</span>
                                            <Select
                                              value={stage.selection_conditions?.score_condition?.operator || 'above'}
                                              onValueChange={(val) => {
                                                const currentConditions = stage.selection_conditions || {};
                                                const scoreCondition = currentConditions.score_condition || { enabled: true, operator: 'above', value: 50 };
                                                updateWorkflowStage(index, 'selection_conditions', {
                                                  ...currentConditions,
                                                  score_condition: { ...scoreCondition, operator: val }
                                                });
                                              }}
                                              data-testid={`select-score-operator-${index}`}
                                            >
                                              <SelectTrigger className="w-32">
                                                <SelectValue />
                                              </SelectTrigger>
                                              <SelectContent>
                                                <SelectItem value="above">above</SelectItem>
                                                <SelectItem value="below">below</SelectItem>
                                              </SelectContent>
                                            </Select>
                                            <Input
                                              type="number"
                                              min={0}
                                              max={100}
                                              value={stage.selection_conditions?.score_condition?.value ?? 50}
                                              onChange={(e) => {
                                                const currentConditions = stage.selection_conditions || {};
                                                const scoreCondition = currentConditions.score_condition || { enabled: true, operator: 'above', value: 50 };
                                                updateWorkflowStage(index, 'selection_conditions', {
                                                  ...currentConditions,
                                                  score_condition: { ...scoreCondition, value: parseInt(e.target.value) || 0 }
                                                });
                                              }}
                                              className="w-20"
                                              data-testid={`input-score-value-${index}`}
                                            />
                                            <span className="text-sm text-muted-foreground">%</span>
                                          </div>
                                        )}
                                      </div>

                                      <div className="p-3 border rounded-lg bg-background">
                                        <div className="flex items-center gap-2">
                                          <Switch
                                            checked={stage.selection_conditions?.signatories_received || false}
                                            onCheckedChange={(checked) => {
                                              const currentConditions = stage.selection_conditions || {};
                                              updateWorkflowStage(index, 'selection_conditions', {
                                                ...currentConditions,
                                                signatories_received: checked
                                              });
                                            }}
                                            data-testid={`switch-signatories-condition-${index}`}
                                          />
                                          <UserCheck className="w-4 h-4 text-muted-foreground" />
                                          <span className="text-sm font-medium">All Signatories Received</span>
                                        </div>
                                        <p className="text-xs text-muted-foreground ml-10 mt-1">
                                          All contract signatures must be received before this stage can be selected
                                        </p>
                                      </div>

                                      <div className="p-3 border rounded-lg bg-background">
                                        <div className="flex items-center gap-2">
                                          <Switch
                                            checked={stage.selection_conditions?.documents_approved || false}
                                            onCheckedChange={(checked) => {
                                              const currentConditions = stage.selection_conditions || {};
                                              updateWorkflowStage(index, 'selection_conditions', {
                                                ...currentConditions,
                                                documents_approved: checked
                                              });
                                            }}
                                            data-testid={`switch-documents-condition-${index}`}
                                          />
                                          <FileCheck className="w-4 h-4 text-muted-foreground" />
                                          <span className="text-sm font-medium">All Documents Approved</span>
                                        </div>
                                        <p className="text-xs text-muted-foreground ml-10 mt-1">
                                          All uploaded documents must be approved before this stage can be selected
                                        </p>
                                      </div>
                                    </div>
                                  </div>
                                )}
                                
                                {/* Actions Section */}
                                {openStageSection[index] === 'actions' && (
                                  <div className="px-4 pb-4 pt-0 border-t bg-muted/30">
                                    <div className="py-3">
                                      <span className="text-sm font-medium">Stage Actions</span>
                                      <p className="text-xs text-muted-foreground mt-1">
                                        Actions to perform when this stage is selected
                                      </p>
                                    </div>
                                    <div className="space-y-4">
                                      <div className="p-3 border rounded-lg bg-background">
                                        <div className="flex items-center gap-2 mb-3">
                                          <Send className="w-4 h-4 text-muted-foreground" />
                                          <span className="text-sm font-medium">Send Contracts for Signing</span>
                                        </div>
                                        <p className="text-xs text-muted-foreground mb-3">
                                          Select which signatory contracts to send when this stage is selected. 
                                          The Initial Email Template configured in the contract form will be used.
                                        </p>
                                        {signatoryFields.length === 0 ? (
                                          <p className="text-sm text-muted-foreground italic">
                                            No signatory fields configured in this form. Add contact fields with associated contract forms in the Form Builder.
                                          </p>
                                        ) : (
                                          <div className="space-y-2">
                                            {signatoryFields.map((sigField) => {
                                              const fieldId = sigField.id || sigField.name;
                                              const isSelected = (stage.stage_actions?.send_contracts || []).includes(fieldId);
                                              return (
                                                <div key={fieldId} className="flex items-center gap-2">
                                                  <Checkbox
                                                    id={`send-contract-${index}-${fieldId}`}
                                                    checked={isSelected}
                                                    onCheckedChange={(checked) => {
                                                      const currentActions = stage.stage_actions || {};
                                                      const currentSendContracts = currentActions.send_contracts || [];
                                                      let newSendContracts;
                                                      if (checked) {
                                                        newSendContracts = [...currentSendContracts, fieldId];
                                                      } else {
                                                        newSendContracts = currentSendContracts.filter(id => id !== fieldId);
                                                      }
                                                      updateWorkflowStage(index, 'stage_actions', {
                                                        ...currentActions,
                                                        send_contracts: newSendContracts
                                                      });
                                                    }}
                                                    data-testid={`checkbox-send-contract-${index}-${fieldId}`}
                                                  />
                                                  <label 
                                                    htmlFor={`send-contract-${index}-${fieldId}`}
                                                    className="text-sm cursor-pointer flex items-center gap-2"
                                                  >
                                                    <Mail className="w-4 h-4 text-muted-foreground" />
                                                    {sigField.label || sigField.name}
                                                  </label>
                                                </div>
                                              );
                                            })}
                                          </div>
                                        )}
                                      </div>
                                      
                                      <div className="p-3 border rounded-lg bg-background">
                                        <div className="flex items-center gap-2 mb-3">
                                          <Calendar className="w-4 h-4 text-muted-foreground" />
                                          <span className="text-sm font-medium">Send Meeting Invitations</span>
                                        </div>
                                        <p className="text-xs text-muted-foreground mb-3">
                                          Send meeting booking invitations when this stage is selected.
                                          The email template configured on the meeting type will be used.
                                        </p>
                                        {meetingTemplates.length === 0 ? (
                                          <p className="text-sm text-muted-foreground italic">
                                            No meeting types configured. Create meeting types in the Booking Agents management page.
                                          </p>
                                        ) : (
                                          <div className="space-y-2">
                                            {(() => {
                                              const stageRequests = stageMeetingRequests.filter(mr => mr.due_diligence_stage_id === stage.id);
                                              return (
                                                <>
                                                  {stageRequests.map((mr) => (
                                                    <div key={mr.id} className="flex items-center justify-between gap-2 p-2 border rounded bg-muted/50">
                                                      <div className="flex items-center gap-2 flex-wrap">
                                                        <Calendar className="w-4 h-4 text-muted-foreground" />
                                                        <span className="text-sm">{mr.meeting_template?.name || 'Unknown meeting type'}</span>
                                                        <Badge variant="outline" className="text-xs">Email: {getFieldLabel(mr.recipient_email_field)}</Badge>
                                                        {mr.first_name_field && (
                                                          <Badge variant="outline" className="text-xs">Name: {getFieldLabel(mr.first_name_field)}</Badge>
                                                        )}
                                                      </div>
                                                      <div className="flex items-center gap-1">
                                                        <Button
                                                          size="icon"
                                                          variant="ghost"
                                                          onClick={() => setPendingMeetingRequest({
                                                            stageId: stage.id,
                                                            templateId: mr.meeting_template_id,
                                                            emailField: mr.recipient_email_field,
                                                            firstNameField: mr.first_name_field || '',
                                                            editId: mr.id
                                                          })}
                                                          data-testid={`button-edit-meeting-request-${mr.id}`}
                                                        >
                                                          <Pencil className="w-4 h-4" />
                                                        </Button>
                                                        <Button
                                                          size="icon"
                                                          variant="ghost"
                                                          onClick={() => removeStageMeetingRequest(mr.id)}
                                                          data-testid={`button-remove-meeting-request-${mr.id}`}
                                                        >
                                                          <Trash2 className="w-4 h-4" />
                                                        </Button>
                                                      </div>
                                                    </div>
                                                  ))}
                                                  
                                                  {pendingMeetingRequest?.stageId === stage.id ? (
                                                    <div className="space-y-3 p-3 border rounded bg-muted/30">
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">Meeting Type</Label>
                                                        <Select
                                                          value={pendingMeetingRequest.templateId || ''}
                                                          onValueChange={(v) => setPendingMeetingRequest(prev => ({ ...prev, templateId: v }))}
                                                        >
                                                          <SelectTrigger data-testid={`select-pending-template-${index}`}>
                                                            <SelectValue placeholder="Select meeting type..." />
                                                          </SelectTrigger>
                                                          <SelectContent>
                                                            {meetingTemplates.filter(t => t.email_template_id).map(template => (
                                                              <SelectItem key={template.id} value={template.id}>
                                                                {template.name}
                                                              </SelectItem>
                                                            ))}
                                                          </SelectContent>
                                                        </Select>
                                                      </div>
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">Recipient Email Field</Label>
                                                        <Select
                                                          value={pendingMeetingRequest.emailField || ''}
                                                          onValueChange={(v) => setPendingMeetingRequest(prev => ({ ...prev, emailField: v }))}
                                                        >
                                                          <SelectTrigger data-testid={`select-pending-email-${index}`}>
                                                            <SelectValue placeholder="Select email field..." />
                                                          </SelectTrigger>
                                                          <SelectContent>
                                                            {getEmailFields().map(field => (
                                                              <SelectItem key={field.id || field.name} value={field.name || field.id}>
                                                                {field.label || field.name}
                                                              </SelectItem>
                                                            ))}
                                                            {getEmailFields().length === 0 && (
                                                              <SelectItem value="none" disabled>No email fields in form</SelectItem>
                                                            )}
                                                          </SelectContent>
                                                        </Select>
                                                      </div>
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">First Name Field (optional)</Label>
                                                        <Select
                                                          value={pendingMeetingRequest.firstNameField || 'none'}
                                                          onValueChange={(v) => setPendingMeetingRequest(prev => ({ ...prev, firstNameField: v === 'none' ? '' : v }))}
                                                        >
                                                          <SelectTrigger data-testid={`select-pending-firstname-${index}`}>
                                                            <SelectValue placeholder="Select name field..." />
                                                          </SelectTrigger>
                                                          <SelectContent>
                                                            <SelectItem value="none">None</SelectItem>
                                                            {getTextFields().map(field => (
                                                              <SelectItem key={field.id || field.name} value={field.name || field.id}>
                                                                {field.label || field.name}
                                                              </SelectItem>
                                                            ))}
                                                          </SelectContent>
                                                        </Select>
                                                      </div>
                                                      <div className="flex gap-2">
                                                        <Button
                                                          size="sm"
                                                          variant="outline"
                                                          onClick={() => setPendingMeetingRequest(null)}
                                                        >
                                                          Cancel
                                                        </Button>
                                                        <Button
                                                          size="sm"
                                                          onClick={async () => {
                                                            if (!pendingMeetingRequest.templateId || !pendingMeetingRequest.emailField) {
                                                              toast.error('Please select a meeting type and email field');
                                                              return;
                                                            }
                                                            if (pendingMeetingRequest.editId) {
                                                              await updateStageMeetingRequest(
                                                                pendingMeetingRequest.editId,
                                                                pendingMeetingRequest.templateId,
                                                                pendingMeetingRequest.emailField,
                                                                pendingMeetingRequest.firstNameField || null
                                                              );
                                                            } else {
                                                              await addStageMeetingRequest(
                                                                stage.id,
                                                                pendingMeetingRequest.templateId,
                                                                pendingMeetingRequest.emailField,
                                                                pendingMeetingRequest.firstNameField || null
                                                              );
                                                            }
                                                            setPendingMeetingRequest(null);
                                                          }}
                                                          data-testid={`button-confirm-meeting-request-${index}`}
                                                        >
                                                          {pendingMeetingRequest.editId ? 'Update' : 'Add'}
                                                        </Button>
                                                      </div>
                                                    </div>
                                                  ) : (
                                                    <Button
                                                      size="sm"
                                                      variant="outline"
                                                      onClick={() => setPendingMeetingRequest({ stageId: stage.id, templateId: '', emailField: '', firstNameField: '' })}
                                                      className="mt-2"
                                                      data-testid={`button-add-meeting-request-${index}`}
                                                    >
                                                      <Plus className="w-4 h-4 mr-1" />
                                                      Add Meeting Invitation
                                                    </Button>
                                                  )}
                                                </>
                                              );
                                            })()}
                                          </div>
                                        )}
                                      </div>

                                      <div className="p-3 border rounded-lg bg-background">
                                        <div className="flex items-center gap-2 mb-3">
                                          <Mail className="w-4 h-4 text-muted-foreground" />
                                          <span className="text-sm font-medium">Send Email Template</span>
                                        </div>
                                        <p className="text-xs text-muted-foreground mb-3">
                                          Send an email using a template when this stage is selected.
                                          The recipient email and name will be pulled from the form submission.
                                        </p>
                                        {emailTemplates.length === 0 ? (
                                          <p className="text-sm text-muted-foreground italic">
                                            No email templates configured. Create email templates in Email Template Management.
                                          </p>
                                        ) : (
                                          <div className="space-y-2">
                                            {(() => {
                                              const stageActions = stageEmailActions.filter(ea => ea.due_diligence_stage_id === stage.id);
                                              return (
                                                <>
                                                  {stageActions.map((ea) => (
                                                    <div key={ea.id} className="flex items-center justify-between gap-2 p-2 border rounded bg-muted/50">
                                                      <div className="flex items-center gap-2 flex-wrap">
                                                        <Mail className="w-4 h-4 text-muted-foreground" />
                                                        <span className="text-sm">{ea.email_template?.name || 'Unknown template'}</span>
                                                        <Badge variant="outline" className="text-xs">To: {getFieldLabel(ea.recipient_email_field)}</Badge>
                                                        {ea.recipient_name_field && (
                                                          <Badge variant="outline" className="text-xs">Name: {getFieldLabel(ea.recipient_name_field)}</Badge>
                                                        )}
                                                        {ea.cc_emails && (
                                                          <Badge variant="outline" className="text-xs">CC: {ea.cc_emails}</Badge>
                                                        )}
                                                      </div>
                                                      <div className="flex items-center gap-1">
                                                        <Button
                                                          size="icon"
                                                          variant="ghost"
                                                          onClick={() => setPendingEmailAction({
                                                            stageId: stage.id,
                                                            templateId: ea.email_template_id,
                                                            emailField: ea.recipient_email_field,
                                                            nameField: ea.recipient_name_field || '',
                                                            ccEmails: ea.cc_emails || '',
                                                            promptCustomMessage: ea.prompt_custom_message || false,
                                                            editId: ea.id
                                                          })}
                                                          data-testid={`button-edit-email-action-${ea.id}`}
                                                        >
                                                          <Pencil className="w-4 h-4" />
                                                        </Button>
                                                        <Button
                                                          size="icon"
                                                          variant="ghost"
                                                          onClick={() => removeStageEmailAction(ea.id)}
                                                          data-testid={`button-remove-email-action-${ea.id}`}
                                                        >
                                                          <Trash2 className="w-4 h-4" />
                                                        </Button>
                                                      </div>
                                                    </div>
                                                  ))}
                                                  
                                                  {pendingEmailAction?.stageId === stage.id ? (
                                                    <div className="space-y-3 p-3 border rounded bg-muted/30">
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">Email Template</Label>
                                                        <Select
                                                          value={pendingEmailAction.templateId || ''}
                                                          onValueChange={(v) => setPendingEmailAction(prev => ({ ...prev, templateId: v }))}
                                                        >
                                                          <SelectTrigger data-testid={`select-pending-email-template-${index}`}>
                                                            <SelectValue placeholder="Select email template..." />
                                                          </SelectTrigger>
                                                          <SelectContent>
                                                            {emailTemplates.filter(t => t.id).map(template => (
                                                              <SelectItem key={template.id} value={template.id}>
                                                                {template.name || 'Unnamed Template'}
                                                              </SelectItem>
                                                            ))}
                                                          </SelectContent>
                                                        </Select>
                                                      </div>
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">Recipient Email Field</Label>
                                                        <Select
                                                          value={pendingEmailAction.emailField || ''}
                                                          onValueChange={(v) => setPendingEmailAction(prev => ({ ...prev, emailField: v }))}
                                                        >
                                                          <SelectTrigger data-testid={`select-pending-email-field-${index}`}>
                                                            <SelectValue placeholder="Select email field..." />
                                                          </SelectTrigger>
                                                          <SelectContent>
                                                            {getEmailFields().filter(f => f.id || f.name).map(field => (
                                                              <SelectItem key={field.id || field.name} value={field.id || field.name}>
                                                                {field.label || field.name}
                                                              </SelectItem>
                                                            ))}
                                                          </SelectContent>
                                                        </Select>
                                                      </div>
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">Name Field (optional)</Label>
                                                        <Select
                                                          value={pendingEmailAction.nameField || ''}
                                                          onValueChange={(v) => setPendingEmailAction(prev => ({ ...prev, nameField: v }))}
                                                        >
                                                          <SelectTrigger data-testid={`select-pending-name-field-${index}`}>
                                                            <SelectValue placeholder="Select name field (optional)..." />
                                                          </SelectTrigger>
                                                          <SelectContent>
                                                            <SelectItem value="none">None</SelectItem>
                                                            {getTextFields().filter(f => f.id || f.name).map(field => (
                                                              <SelectItem key={field.id || field.name} value={field.id || field.name}>
                                                                {field.label || field.name}
                                                              </SelectItem>
                                                            ))}
                                                          </SelectContent>
                                                        </Select>
                                                      </div>
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">CC Emails (optional, comma-separated)</Label>
                                                        <Input
                                                          value={pendingEmailAction.ccEmails || ''}
                                                          onChange={(e) => setPendingEmailAction(prev => ({ ...prev, ccEmails: e.target.value }))}
                                                          placeholder="e.g. admin@example.com, team@example.com"
                                                          data-testid={`input-pending-cc-emails-${index}`}
                                                        />
                                                      </div>
                                                      <div className="flex items-center gap-3">
                                                        <Switch
                                                          checked={pendingEmailAction.promptCustomMessage || false}
                                                          onCheckedChange={(checked) => setPendingEmailAction(prev => ({ ...prev, promptCustomMessage: checked }))}
                                                          data-testid={`switch-prompt-custom-message-${index}`}
                                                        />
                                                        <div className="space-y-1">
                                                          <Label className="text-xs">Prompt for Custom Message</Label>
                                                          <p className="text-xs text-muted-foreground">
                                                            When enabled, a modal will prompt for a message when this stage is triggered. Use <code className="bg-muted px-1 rounded">{"{{custom_message}}"}</code> in your template.
                                                          </p>
                                                        </div>
                                                      </div>
                                                      <div className="flex gap-2 justify-end">
                                                        <Button
                                                          size="sm"
                                                          variant="ghost"
                                                          onClick={() => setPendingEmailAction(null)}
                                                          data-testid={`button-cancel-email-action-${index}`}
                                                        >
                                                          Cancel
                                                        </Button>
                                                        <Button
                                                          size="sm"
                                                          disabled={!pendingEmailAction.templateId || !pendingEmailAction.emailField}
                                                          onClick={async () => {
                                                            const nameField = pendingEmailAction.nameField === 'none' ? null : (pendingEmailAction.nameField || null);
                                                            if (pendingEmailAction.editId) {
                                                              await updateStageEmailAction(
                                                                pendingEmailAction.editId,
                                                                pendingEmailAction.templateId,
                                                                pendingEmailAction.emailField,
                                                                nameField,
                                                                pendingEmailAction.ccEmails || null,
                                                                pendingEmailAction.promptCustomMessage || false
                                                              );
                                                            } else {
                                                              await addStageEmailAction(
                                                                stage.id,
                                                                pendingEmailAction.templateId,
                                                                pendingEmailAction.emailField,
                                                                nameField,
                                                                pendingEmailAction.ccEmails || null,
                                                                pendingEmailAction.promptCustomMessage || false
                                                              );
                                                            }
                                                            setPendingEmailAction(null);
                                                          }}
                                                          data-testid={`button-confirm-email-action-${index}`}
                                                        >
                                                          {pendingEmailAction.editId ? 'Update' : 'Add'}
                                                        </Button>
                                                      </div>
                                                    </div>
                                                  ) : (
                                                    <Button
                                                      size="sm"
                                                      variant="outline"
                                                      onClick={() => setPendingEmailAction({ stageId: stage.id, templateId: '', emailField: '', nameField: '', ccEmails: '', promptCustomMessage: false })}
                                                      className="mt-2"
                                                      data-testid={`button-add-email-action-${index}`}
                                                    >
                                                      <Plus className="w-4 h-4 mr-1" />
                                                      Add Email Template
                                                    </Button>
                                                  )}
                                                </>
                                              );
                                            })()}
                                          </div>
                                        )}
                                      </div>

                                      <div className="p-3 border rounded-lg bg-background">
                                        <div className="flex items-center gap-2 mb-3">
                                          <UserPlus className="w-4 h-4 text-muted-foreground" />
                                          <span className="text-sm font-medium">Create Member Record</span>
                                        </div>
                                        <p className="text-xs text-muted-foreground mb-3">
                                          Create a new member record when this stage is selected.
                                          The member will be added to the organization associated with the DD submission.
                                        </p>
                                        <div className="space-y-2">
                                          {(() => {
                                            const stageActions = stageMemberActions
                                              .filter(ma => ma.due_diligence_stage_id === stage.id)
                                              .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
                                            return (
                                              <>
                                                <Droppable droppableId={`member-actions-${stage.id}`} type="member-action">
                                                  {(droppableProvided) => (
                                                    <div ref={droppableProvided.innerRef} {...droppableProvided.droppableProps} className="space-y-2">
                                                      {stageActions.map((ma, maIndex) => (
                                                        <Draggable key={ma.id} draggableId={`ma-${ma.id}`} index={maIndex}>
                                                          {(dragProvided, dragSnapshot) => (
                                                            <div
                                                              ref={dragProvided.innerRef}
                                                              {...dragProvided.draggableProps}
                                                              className={cn(
                                                                "flex items-center justify-between gap-2 p-2 border rounded",
                                                                ma.is_active !== false ? "bg-muted/50" : "bg-muted/20 opacity-60",
                                                                dragSnapshot.isDragging && "shadow-lg ring-2 ring-primary/20"
                                                              )}
                                                            >
                                                              <div className="flex items-center gap-2 flex-wrap">
                                                                <div {...dragProvided.dragHandleProps} className="cursor-grab active:cursor-grabbing" data-testid={`drag-handle-member-action-${ma.id}`}>
                                                                  <GripVertical className="w-4 h-4 text-muted-foreground" />
                                                                </div>
                                                                <Switch
                                                                  checked={ma.is_active !== false}
                                                                  onCheckedChange={() => toggleStageMemberAction(ma.id, ma.is_active !== false)}
                                                                  data-testid={`switch-toggle-member-action-${ma.id}`}
                                                                />
                                                                <UserPlus className="w-4 h-4 text-muted-foreground" />
                                                                <span className="text-sm">Create Member</span>
                                                                {ma.is_active === false && (
                                                                  <Badge variant="secondary" className="text-xs">Disabled</Badge>
                                                                )}
                                                                <Badge variant="outline" className="text-xs">Email: {getFieldLabel(ma.email_field)}</Badge>
                                                                {ma.role?.name && (
                                                                  <Badge variant="outline" className="text-xs">Role: {ma.role.name}</Badge>
                                                                )}
                                                                {ma.welcome_email_template?.name && (
                                                                  <Badge variant="outline" className="text-xs">Welcome: {ma.welcome_email_template.name}</Badge>
                                                                )}
                                                                {ma.login_enabled && (
                                                                  <Badge variant="secondary" className="text-xs">Login Enabled</Badge>
                                                                )}
                                                              </div>
                                                              <div className="flex items-center gap-1">
                                                                <Button
                                                                  size="icon"
                                                                  variant="ghost"
                                                                  onClick={() => setPendingMemberAction({
                                                                    stageId: stage.id,
                                                                    firstNameField: ma.first_name_field,
                                                                    lastNameField: ma.last_name_field,
                                                                    emailField: ma.email_field,
                                                                    roleId: ma.role_id || '',
                                                                    welcomeEmailTemplateId: ma.welcome_email_template_id || '',
                                                                    fieldMappings: ma.field_mappings || { core: {}, custom: {} },
                                                                    loginEnabled: ma.login_enabled === true,
                                                                    editId: ma.id
                                                                  })}
                                                                  data-testid={`button-edit-member-action-${ma.id}`}
                                                                >
                                                                  <Pencil className="w-4 h-4" />
                                                                </Button>
                                                                <Button
                                                                  size="icon"
                                                                  variant="ghost"
                                                                  onClick={() => removeStageMemberAction(ma.id)}
                                                                  data-testid={`button-remove-member-action-${ma.id}`}
                                                                >
                                                                  <Trash2 className="w-4 h-4" />
                                                                </Button>
                                                              </div>
                                                            </div>
                                                          )}
                                                        </Draggable>
                                                      ))}
                                                      {droppableProvided.placeholder}
                                                    </div>
                                                  )}
                                                </Droppable>
                                                
                                                {pendingMemberAction?.stageId === stage.id ? (
                                                  <div className="space-y-3 p-3 border rounded bg-muted/30">
                                                    <div className="grid grid-cols-3 gap-3">
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">First Name Field *</Label>
                                                        <Select
                                                          value={pendingMemberAction.firstNameField || ''}
                                                          onValueChange={(v) => setPendingMemberAction(prev => ({ ...prev, firstNameField: v }))}
                                                        >
                                                          <SelectTrigger data-testid={`select-pending-firstname-field-${index}`}>
                                                            <SelectValue placeholder="Select field..." />
                                                          </SelectTrigger>
                                                          <SelectContent>
                                                            {getTextFields().filter(f => f.id || f.name).map(field => (
                                                              <SelectItem key={field.id || field.name} value={field.id || field.name}>
                                                                {field.label || field.name}
                                                              </SelectItem>
                                                            ))}
                                                          </SelectContent>
                                                        </Select>
                                                      </div>
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">Last Name Field *</Label>
                                                        <Select
                                                          value={pendingMemberAction.lastNameField || ''}
                                                          onValueChange={(v) => setPendingMemberAction(prev => ({ ...prev, lastNameField: v }))}
                                                        >
                                                          <SelectTrigger data-testid={`select-pending-lastname-field-${index}`}>
                                                            <SelectValue placeholder="Select field..." />
                                                          </SelectTrigger>
                                                          <SelectContent>
                                                            {getTextFields().filter(f => f.id || f.name).map(field => (
                                                              <SelectItem key={field.id || field.name} value={field.id || field.name}>
                                                                {field.label || field.name}
                                                              </SelectItem>
                                                            ))}
                                                          </SelectContent>
                                                        </Select>
                                                      </div>
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">Email Field *</Label>
                                                        <Select
                                                          value={pendingMemberAction.emailField || ''}
                                                          onValueChange={(v) => setPendingMemberAction(prev => ({ ...prev, emailField: v }))}
                                                        >
                                                          <SelectTrigger data-testid={`select-pending-member-email-field-${index}`}>
                                                            <SelectValue placeholder="Select field..." />
                                                          </SelectTrigger>
                                                          <SelectContent>
                                                            {getEmailFields().filter(f => f.id || f.name).map(field => (
                                                              <SelectItem key={field.id || field.name} value={field.id || field.name}>
                                                                {field.label || field.name}
                                                              </SelectItem>
                                                            ))}
                                                          </SelectContent>
                                                        </Select>
                                                      </div>
                                                    </div>
                                                    <div className="grid grid-cols-2 gap-3">
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">Role (optional)</Label>
                                                        <Select
                                                          value={pendingMemberAction.roleId || ''}
                                                          onValueChange={(v) => setPendingMemberAction(prev => ({ ...prev, roleId: v === 'default' ? '' : v }))}
                                                        >
                                                          <SelectTrigger data-testid={`select-pending-member-role-${index}`}>
                                                            <SelectValue placeholder="Use default role..." />
                                                          </SelectTrigger>
                                                          <SelectContent>
                                                            <SelectItem value="default">Use default role</SelectItem>
                                                            {roles.filter(r => r.id).map(role => (
                                                              <SelectItem key={role.id} value={role.id}>
                                                                {role.name}{role.is_default ? ' (default)' : ''}
                                                              </SelectItem>
                                                            ))}
                                                          </SelectContent>
                                                        </Select>
                                                      </div>
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">Welcome Email Template (optional)</Label>
                                                        <Select
                                                          value={pendingMemberAction.welcomeEmailTemplateId || ''}
                                                          onValueChange={(v) => setPendingMemberAction(prev => ({ ...prev, welcomeEmailTemplateId: v === 'none' ? '' : v }))}
                                                        >
                                                          <SelectTrigger data-testid={`select-welcome-email-template-${index}`}>
                                                            <SelectValue placeholder="No email..." />
                                                          </SelectTrigger>
                                                          <SelectContent>
                                                            <SelectItem value="none">No email</SelectItem>
                                                            {emailTemplates.filter(t => t.id).map(template => (
                                                              <SelectItem key={template.id} value={template.id}>
                                                                {template.name}
                                                              </SelectItem>
                                                            ))}
                                                          </SelectContent>
                                                        </Select>
                                                      </div>
                                                    </div>
                                                    
                                                    <div className="flex items-center justify-between p-3 border rounded bg-background">
                                                      <div className="space-y-0.5">
                                                        <Label className="text-sm">Enable Login Access</Label>
                                                        <p className="text-xs text-muted-foreground">Allow the created member to log into the portal</p>
                                                      </div>
                                                      <Switch
                                                        checked={pendingMemberAction.loginEnabled === true}
                                                        onCheckedChange={(checked) => setPendingMemberAction(prev => ({ ...prev, loginEnabled: checked }))}
                                                        data-testid={`switch-login-enabled-${index}`}
                                                      />
                                                    </div>
                                                    
                                                    <div className="space-y-2">
                                                      <Label className="text-xs">Core Field Mappings (optional)</Label>
                                                      <div className="space-y-2 p-2 border rounded bg-background">
                                                        {[
                                                          { key: 'mobile', label: 'Mobile' },
                                                          { key: 'landline', label: 'Landline' },
                                                          { key: 'job_title', label: 'Job Title' },
                                                          { key: 'biography', label: 'Biography' },
                                                          { key: 'linkedin_url', label: 'LinkedIn URL' },
                                                          { key: 'website_url', label: 'Website URL' }
                                                        ].map(coreField => {
                                                          const mapping = pendingMemberAction.fieldMappings?.core?.[coreField.key] || null;
                                                          const sourceType = mapping?.source || 'none';
                                                          return (
                                                            <div key={coreField.key} className="flex items-center gap-2">
                                                              <span className="text-xs w-28 truncate" title={coreField.label}>{coreField.label}</span>
                                                              <Select
                                                                value={sourceType}
                                                                onValueChange={(v) => {
                                                                  setPendingMemberAction(prev => {
                                                                    const newMappings = { ...prev.fieldMappings };
                                                                    if (!newMappings.core) newMappings.core = {};
                                                                    if (v === 'none') {
                                                                      delete newMappings.core[coreField.key];
                                                                    } else {
                                                                      newMappings.core[coreField.key] = { source: v, value: '' };
                                                                    }
                                                                    return { ...prev, fieldMappings: newMappings };
                                                                  });
                                                                }}
                                                              >
                                                                <SelectTrigger className="w-32" data-testid={`select-core-source-${coreField.key}`}>
                                                                  <SelectValue placeholder="Don't set" />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                  <SelectItem value="none">Don't set</SelectItem>
                                                                  <SelectItem value="form_field">From form field</SelectItem>
                                                                  <SelectItem value="manual">Manual value</SelectItem>
                                                                </SelectContent>
                                                              </Select>
                                                              {sourceType === 'form_field' && (
                                                                <Select
                                                                  value={mapping?.value || ''}
                                                                  onValueChange={(v) => {
                                                                    setPendingMemberAction(prev => {
                                                                      const newMappings = { ...prev.fieldMappings };
                                                                      if (!newMappings.core) newMappings.core = {};
                                                                      newMappings.core[coreField.key] = { source: 'form_field', value: v };
                                                                      return { ...prev, fieldMappings: newMappings };
                                                                    });
                                                                  }}
                                                                >
                                                                  <SelectTrigger className="flex-1" data-testid={`select-core-field-${coreField.key}`}>
                                                                    <SelectValue placeholder="Select form field..." />
                                                                  </SelectTrigger>
                                                                  <SelectContent>
                                                                    {(form?.fields || []).filter(f => f.id || f.name).map(field => (
                                                                      <SelectItem key={field.id || field.name} value={field.id || field.name}>
                                                                        {field.label || field.name}
                                                                      </SelectItem>
                                                                    ))}
                                                                  </SelectContent>
                                                                </Select>
                                                              )}
                                                              {sourceType === 'manual' && (
                                                                <Input
                                                                  value={mapping?.value || ''}
                                                                  onChange={(e) => {
                                                                    setPendingMemberAction(prev => {
                                                                      const newMappings = { ...prev.fieldMappings };
                                                                      if (!newMappings.core) newMappings.core = {};
                                                                      newMappings.core[coreField.key] = { source: 'manual', value: e.target.value };
                                                                      return { ...prev, fieldMappings: newMappings };
                                                                    });
                                                                  }}
                                                                  placeholder="Enter value..."
                                                                  className="flex-1"
                                                                  data-testid={`input-core-value-${coreField.key}`}
                                                                />
                                                              )}
                                                            </div>
                                                          );
                                                        })}
                                                      </div>
                                                    </div>
                                                    
                                                    {memberCustomFields.length > 0 && (
                                                      <div className="space-y-2">
                                                        <Label className="text-xs">Custom Field Mappings (optional)</Label>
                                                        <div className="space-y-2 p-2 border rounded bg-background">
                                                          {memberCustomFields.map(cf => {
                                                            const mapping = pendingMemberAction.fieldMappings?.custom?.[cf.id] || null;
                                                            const sourceType = mapping?.source || 'none';
                                                            return (
                                                              <div key={cf.id} className="flex items-center gap-2">
                                                                <span className="text-xs w-32 truncate" title={cf.label}>{cf.label}</span>
                                                                <Select
                                                                  value={sourceType}
                                                                  onValueChange={(v) => {
                                                                    setPendingMemberAction(prev => {
                                                                      const newMappings = { ...prev.fieldMappings };
                                                                      if (!newMappings.custom) newMappings.custom = {};
                                                                      if (v === 'none') {
                                                                        delete newMappings.custom[cf.id];
                                                                      } else {
                                                                        newMappings.custom[cf.id] = { source: v, value: '' };
                                                                      }
                                                                      return { ...prev, fieldMappings: newMappings };
                                                                    });
                                                                  }}
                                                                >
                                                                  <SelectTrigger className="w-32" data-testid={`select-cf-source-${cf.id}`}>
                                                                    <SelectValue placeholder="Don't set" />
                                                                  </SelectTrigger>
                                                                  <SelectContent>
                                                                    <SelectItem value="none">Don't set</SelectItem>
                                                                    <SelectItem value="form_field">From form field</SelectItem>
                                                                    <SelectItem value="manual">Manual value</SelectItem>
                                                                  </SelectContent>
                                                                </Select>
                                                                {sourceType === 'form_field' && (
                                                                  <Select
                                                                    value={mapping?.value || ''}
                                                                    onValueChange={(v) => {
                                                                      setPendingMemberAction(prev => {
                                                                        const newMappings = { ...prev.fieldMappings };
                                                                        if (!newMappings.custom) newMappings.custom = {};
                                                                        newMappings.custom[cf.id] = { source: 'form_field', value: v };
                                                                        return { ...prev, fieldMappings: newMappings };
                                                                      });
                                                                    }}
                                                                  >
                                                                    <SelectTrigger className="flex-1" data-testid={`select-cf-field-${cf.id}`}>
                                                                      <SelectValue placeholder="Select form field..." />
                                                                    </SelectTrigger>
                                                                    <SelectContent>
                                                                      {(form?.fields || []).filter(f => f.id || f.name).map(field => (
                                                                        <SelectItem key={field.id || field.name} value={field.id || field.name}>
                                                                          {field.label || field.name}
                                                                        </SelectItem>
                                                                      ))}
                                                                    </SelectContent>
                                                                  </Select>
                                                                )}
                                                                {sourceType === 'manual' && (
                                                                  cf.field_type === 'picklist' || cf.field_type === 'dropdown' || cf.field_type === 'select' ? (
                                                                    <Select
                                                                      value={mapping?.value || ''}
                                                                      onValueChange={(v) => {
                                                                        setPendingMemberAction(prev => {
                                                                          const newMappings = { ...prev.fieldMappings };
                                                                          if (!newMappings.custom) newMappings.custom = {};
                                                                          newMappings.custom[cf.id] = { source: 'manual', value: v };
                                                                          return { ...prev, fieldMappings: newMappings };
                                                                        });
                                                                      }}
                                                                    >
                                                                      <SelectTrigger className="flex-1" data-testid={`select-cf-value-${cf.id}`}>
                                                                        <SelectValue placeholder="Select value..." />
                                                                      </SelectTrigger>
                                                                      <SelectContent>
                                                                        {(cf.options || []).map((opt, oi) => (
                                                                          <SelectItem key={oi} value={typeof opt === 'object' ? opt.value : opt}>
                                                                            {typeof opt === 'object' ? opt.label : opt}
                                                                          </SelectItem>
                                                                        ))}
                                                                      </SelectContent>
                                                                    </Select>
                                                                  ) : (
                                                                    <Input
                                                                      value={mapping?.value || ''}
                                                                      onChange={(e) => {
                                                                        setPendingMemberAction(prev => {
                                                                          const newMappings = { ...prev.fieldMappings };
                                                                          if (!newMappings.custom) newMappings.custom = {};
                                                                          newMappings.custom[cf.id] = { source: 'manual', value: e.target.value };
                                                                          return { ...prev, fieldMappings: newMappings };
                                                                        });
                                                                      }}
                                                                      placeholder="Enter value..."
                                                                      className="flex-1"
                                                                      data-testid={`input-cf-value-${cf.id}`}
                                                                    />
                                                                  )
                                                                )}
                                                              </div>
                                                            );
                                                          })}
                                                        </div>
                                                      </div>
                                                    )}
                                                    
                                                    <div className="flex gap-2 justify-end">
                                                      <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        onClick={() => setPendingMemberAction(null)}
                                                        data-testid={`button-cancel-member-action-${index}`}
                                                      >
                                                        Cancel
                                                      </Button>
                                                      <Button
                                                        size="sm"
                                                        disabled={!pendingMemberAction.firstNameField || !pendingMemberAction.lastNameField || !pendingMemberAction.emailField}
                                                        onClick={async () => {
                                                          if (pendingMemberAction.editId) {
                                                            await updateStageMemberAction(
                                                              pendingMemberAction.editId,
                                                              pendingMemberAction.firstNameField,
                                                              pendingMemberAction.lastNameField,
                                                              pendingMemberAction.emailField,
                                                              pendingMemberAction.roleId || null,
                                                              pendingMemberAction.welcomeEmailTemplateId || null,
                                                              pendingMemberAction.fieldMappings,
                                                              pendingMemberAction.loginEnabled
                                                            );
                                                          } else {
                                                            await addStageMemberAction(
                                                              stage.id,
                                                              pendingMemberAction.firstNameField,
                                                              pendingMemberAction.lastNameField,
                                                              pendingMemberAction.emailField,
                                                              pendingMemberAction.roleId || null,
                                                              pendingMemberAction.welcomeEmailTemplateId || null,
                                                              pendingMemberAction.fieldMappings,
                                                              pendingMemberAction.loginEnabled
                                                            );
                                                          }
                                                          setPendingMemberAction(null);
                                                        }}
                                                        data-testid={`button-confirm-member-action-${index}`}
                                                      >
                                                        {pendingMemberAction.editId ? 'Update' : 'Add'}
                                                      </Button>
                                                    </div>
                                                  </div>
                                                ) : (
                                                  <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() => setPendingMemberAction({ 
                                                      stageId: stage.id, 
                                                      firstNameField: '', 
                                                      lastNameField: '', 
                                                      emailField: '', 
                                                      roleId: '', 
                                                      welcomeEmailTemplateId: '', 
                                                      fieldMappings: { core: {}, custom: {} },
                                                      loginEnabled: false 
                                                    })}
                                                    className="mt-2"
                                                    data-testid={`button-add-member-action-${index}`}
                                                  >
                                                    <Plus className="w-4 h-4 mr-1" />
                                                    Add Create Member
                                                  </Button>
                                                )}
                                              </>
                                            );
                                          })()}
                                        </div>
                                      </div>

                                      <div className="p-3 border rounded-lg bg-background">
                                        <div className="flex items-center gap-2 mb-3">
                                          <FileText className="w-4 h-4 text-muted-foreground" />
                                          <span className="text-sm font-medium">Update Organisation Fields</span>
                                        </div>
                                        <p className="text-xs text-muted-foreground mb-3">
                                          Map form field values to organisation core or custom fields when this stage is selected.
                                        </p>
                                        <div className="space-y-2">
                                          {(() => {
                                             const stageActions = stageFieldMappingActions.filter(fma =>
                                               fma.due_diligence_stage_id === stage.id
                                               && getFieldMappingTargetEntity(fma) === 'organization'
                                             );
                                            return (
                                              <>
                                                {stageActions.map((fma) => {
                                                  const mappingCount = (fma.field_mappings || []).length;
                                                  const brokenCount = countBrokenMappings(fma.field_mappings);
                                                  return (
                                                     <div key={fma.id} className={cn(
                                                       "flex items-center justify-between gap-2 p-2 border rounded",
                                                       fma.is_active === false ? "bg-muted/20 opacity-60" : "bg-muted/50"
                                                     )}>
                                                      <div className="flex items-center gap-2 flex-wrap">
                                                        <FileText className="w-4 h-4 text-muted-foreground" />
                                                        <span className="text-sm">Field Mappings</span>
                                                        <Switch
                                                          checked={fma.is_active !== false}
                                                          onCheckedChange={() => toggleStageFieldMappingAction(fma)}
                                                          data-testid={`switch-toggle-field-mapping-${fma.id}`}
                                                        />
                                                        {fma.is_active === false && (
                                                          <Badge variant="secondary" className="text-xs">Disabled</Badge>
                                                        )}
                                                        <Badge variant="outline" className="text-xs">{mappingCount} field{mappingCount !== 1 ? 's' : ''}</Badge>
                                                        {brokenCount > 0 && (
                                                          <Badge variant="warning" className="text-xs" data-testid={`badge-broken-field-mapping-${fma.id}`}>
                                                            <AlertCircle className="w-3 h-3 mr-1" />
                                                            {brokenCount} need{brokenCount !== 1 ? '' : 's'} re-select
                                                          </Badge>
                                                        )}
                                                      </div>
                                                      <div className="flex items-center gap-1">
                                                        <Button
                                                          size="icon"
                                                          variant="ghost"
                                                          onClick={() => setPendingFieldMappingAction({
                                                            stageId: stage.id,
                                                            mappings: fma.field_mappings || [],
                                                             targetEntity: 'organization',
                                                            editId: fma.id
                                                          })}
                                                          data-testid={`button-edit-field-mapping-${fma.id}`}
                                                        >
                                                          <Pencil className="w-4 h-4" />
                                                        </Button>
                                                        <Button
                                                          size="icon"
                                                          variant="ghost"
                                                          onClick={() => removeStageFieldMappingAction(fma.id)}
                                                          data-testid={`button-remove-field-mapping-${fma.id}`}
                                                        >
                                                          <Trash2 className="w-4 h-4" />
                                                        </Button>
                                                      </div>
                                                    </div>
                                                  );
                                                })}
                                                
                                                 {pendingFieldMappingAction?.stageId === stage.id
                                                   && getFieldMappingTargetEntity(pendingFieldMappingAction) === 'organization' ? (
                                                   <div className="space-y-3 p-3 border rounded bg-muted/30">
                                                    <Label className="text-xs font-medium">Field Mappings</Label>
                                                               <p className="text-xs text-muted-foreground">
                                                      Map form fields to organisation fields. You can add multiple mappings.
                                                    </p>
                                                    
                                                    {(pendingFieldMappingAction.mappings || []).map((mapping, mapIdx) => {
                                                      const sourceType = mapping.source_type || 'field';
                                                      const targetCustomField = mapping.target_type === 'custom' && mapping.target_field 
                                                        ? organizationCustomFields.find(cf => cf.id === mapping.target_field)
                                                        : null;
                                                      const isPicklistTarget = targetCustomField && ['select', 'dropdown', 'radio', 'picklist', 'multiselect'].includes(targetCustomField.field_type);
                                                      const targetOptions = targetCustomField?.options || [];
                                                      const isDateTarget = targetCustomField && targetCustomField.field_type === 'date';
                                                      const isTodayToken = isDateTarget && typeof mapping.static_value === 'string' && mapping.static_value.trim().toLowerCase() === '{today}';
                                                      
                                                      return (
                                                      <div key={mapIdx} className="flex items-center gap-2 p-2 border rounded bg-background">
                                                        <div className="flex-1 space-y-2">
                                                          <div className="grid grid-cols-4 gap-2">
                                                            <Select
                                                              value={sourceType}
                                                              onValueChange={(v) => {
                                                                setPendingFieldMappingAction(prev => {
                                                                  const newMappings = [...(prev.mappings || [])];
                                                                  newMappings[mapIdx] = { 
                                                                    ...newMappings[mapIdx], 
                                                                    source_type: v, 
                                                                     source_field_id: ['static', 'current_date'].includes(v)
                                                                       ? ''
                                                                       : newMappings[mapIdx].source_field_id,
                                                                     static_value: ['field', 'current_date'].includes(v)
                                                                       ? ''
                                                                       : newMappings[mapIdx].static_value
                                                                  };
                                                                  return { ...prev, mappings: newMappings };
                                                                });
                                                              }}
                                                            >
                                                              <SelectTrigger data-testid={`select-source-type-${mapIdx}`}>
                                                                <SelectValue placeholder="Source type..." />
                                                              </SelectTrigger>
                                                               <SelectContent>
                                                                 {getFieldMappingSourceModes(targetCustomField).map(mode => (
                                                                   <SelectItem key={mode.value} value={mode.value}>{mode.label}</SelectItem>
                                                                 ))}
                                                               </SelectContent>
                                                            </Select>
                                                            
                                                             {sourceType === 'field' ? (
                                                              (() => {
                                                                const sourceBroken = isMappingSourceBroken(mapping);
                                                                return (
                                                                  <div className="col-span-1 space-y-1">
                                                                    <Select
                                                                      value={sourceBroken ? '' : (mapping.source_field_id || '')}
                                                                      onValueChange={(v) => {
                                                                        setPendingFieldMappingAction(prev => {
                                                                          const newMappings = [...(prev.mappings || [])];
                                                                          newMappings[mapIdx] = { ...newMappings[mapIdx], source_field_id: v };
                                                                          return { ...prev, mappings: newMappings };
                                                                        });
                                                                      }}
                                                                    >
                                                                      <SelectTrigger
                                                                        data-testid={`select-source-field-${mapIdx}`}
                                                                        className={sourceBroken ? 'border-warning text-warning' : undefined}
                                                                      >
                                                                        <SelectValue placeholder={sourceBroken ? 'Source field missing — re-select' : 'Form field...'} />
                                                                      </SelectTrigger>
                                                                      <SelectContent>
                                                                        {(form?.fields || []).filter(f => f.id || f.name).map(field => (
                                                                          <SelectItem key={field.id || field.name} value={field.id || field.name}>
                                                                            {field.label || field.name}
                                                                          </SelectItem>
                                                                        ))}
                                                                      </SelectContent>
                                                                    </Select>
                                                                    {sourceBroken && (
                                                                      <p className="flex items-center gap-1 text-xs text-warning" data-testid={`text-broken-source-${mapIdx}`}>
                                                                        <AlertCircle className="w-3 h-3 shrink-0" />
                                                                        Source field missing on this form — re-select
                                                                      </p>
                                                                    )}
                                                                  </div>
                                                                );
                                                              })()
                                                             ) : sourceType === 'current_date' ? (
                                                               <div className="col-span-1 flex items-center text-xs text-muted-foreground">
                                                                 Current date when this stage runs
                                                               </div>
                                                             ) : (
                                                              <div className="col-span-1">
                                                                {/* Static value input - shown after target is selected */}
                                                                {!mapping.target_field ? (
                                                                  <Input
                                                                    placeholder="Select target first..."
                                                                    disabled
                                                                    data-testid={`input-static-placeholder-${mapIdx}`}
                                                                  />
                                                                ) : isDateTarget ? (
                                                                  <div className="space-y-1">
                                                                    <Input
                                                                      type="date"
                                                                      value={isTodayToken ? '' : (mapping.static_value || '')}
                                                                      onChange={(e) => {
                                                                        setPendingFieldMappingAction(prev => {
                                                                          const newMappings = [...(prev.mappings || [])];
                                                                          newMappings[mapIdx] = { ...newMappings[mapIdx], static_value: e.target.value };
                                                                          return { ...prev, mappings: newMappings };
                                                                        });
                                                                      }}
                                                                      disabled={isTodayToken}
                                                                      data-testid={`input-static-date-${mapIdx}`}
                                                                    />
                                                                    <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                                                                      <Checkbox
                                                                        checked={isTodayToken}
                                                                        onCheckedChange={(checked) => {
                                                                          setPendingFieldMappingAction(prev => {
                                                                            const newMappings = [...(prev.mappings || [])];
                                                                            newMappings[mapIdx] = { ...newMappings[mapIdx], static_value: checked ? '{today}' : '' };
                                                                            return { ...prev, mappings: newMappings };
                                                                          });
                                                                        }}
                                                                        data-testid={`checkbox-static-today-${mapIdx}`}
                                                                      />
                                                                      <span>Use today's date when this runs</span>
                                                                    </label>
                                                                  </div>
                                                                ) : isPicklistTarget && targetOptions.length > 0 ? (
                                                                  <Select
                                                                    value={mapping.static_value || ''}
                                                                    onValueChange={(v) => {
                                                                      setPendingFieldMappingAction(prev => {
                                                                        const newMappings = [...(prev.mappings || [])];
                                                                        newMappings[mapIdx] = { ...newMappings[mapIdx], static_value: v };
                                                                        return { ...prev, mappings: newMappings };
                                                                      });
                                                                    }}
                                                                  >
                                                                    <SelectTrigger data-testid={`select-static-option-${mapIdx}`}>
                                                                      <SelectValue placeholder="Select value..." />
                                                                    </SelectTrigger>
                                                                    <SelectContent>
                                                                      {targetOptions.map((opt, optIdx) => (
                                                                        <SelectItem key={opt.value || opt.id || optIdx} value={opt.value || opt.label || opt}>
                                                                          {opt.label || opt.value || opt}
                                                                        </SelectItem>
                                                                      ))}
                                                                    </SelectContent>
                                                                  </Select>
                                                                ) : (
                                                                  <Input
                                                                    value={mapping.static_value || ''}
                                                                    onChange={(e) => {
                                                                      setPendingFieldMappingAction(prev => {
                                                                        const newMappings = [...(prev.mappings || [])];
                                                                        newMappings[mapIdx] = { ...newMappings[mapIdx], static_value: e.target.value };
                                                                        return { ...prev, mappings: newMappings };
                                                                      });
                                                                    }}
                                                                    placeholder="Enter static value..."
                                                                    data-testid={`input-static-value-${mapIdx}`}
                                                                  />
                                                                )}
                                                              </div>
                                                            )}
                                                          
                                                          <Select
                                                            value={mapping.target_type || ''}
                                                            onValueChange={(v) => {
                                                              setPendingFieldMappingAction(prev => {
                                                                const newMappings = [...(prev.mappings || [])];
                                                                newMappings[mapIdx] = { ...newMappings[mapIdx], target_type: v, target_field: '' };
                                                                return { ...prev, mappings: newMappings };
                                                              });
                                                            }}
                                                          >
                                                            <SelectTrigger data-testid={`select-target-type-${mapIdx}`}>
                                                              <SelectValue placeholder="Field type..." />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                              <SelectItem value="core">Core Field</SelectItem>
                                                              <SelectItem value="custom">Custom Field</SelectItem>
                                                            </SelectContent>
                                                          </Select>
                                                          
                                                          {mapping.target_type === 'core' && (
                                                            <Select
                                                              value={mapping.target_field || ''}
                                                              onValueChange={(v) => {
                                                                setPendingFieldMappingAction(prev => {
                                                                  const newMappings = [...(prev.mappings || [])];
                                                                  newMappings[mapIdx] = { ...newMappings[mapIdx], target_field: v };
                                                                  return { ...prev, mappings: newMappings };
                                                                });
                                                              }}
                                                            >
                                                              <SelectTrigger data-testid={`select-core-target-${mapIdx}`}>
                                                                <SelectValue placeholder="Core field..." />
                                                              </SelectTrigger>
                                                              <SelectContent>
                                                                 {ORGANIZATION_CORE_FIELD_OPTIONS.map(opt => (
                                                                  <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                                                                ))}
                                                              </SelectContent>
                                                            </Select>
                                                          )}
                                                          
                                                          {mapping.target_type === 'custom' && (
                                                            <Select
                                                              value={mapping.target_field || ''}
                                                              onValueChange={(v) => {
                                                                setPendingFieldMappingAction(prev => {
                                                                  const newMappings = [...(prev.mappings || [])];
                                                                  newMappings[mapIdx] = { ...newMappings[mapIdx], target_field: v };
                                                                  return { ...prev, mappings: newMappings };
                                                                });
                                                              }}
                                                            >
                                                              <SelectTrigger data-testid={`select-custom-target-${mapIdx}`}>
                                                                <SelectValue placeholder="Custom field..." />
                                                              </SelectTrigger>
                                                              <SelectContent>
                                                                {organizationCustomFields.length === 0 ? (
                                                                  <SelectItem value="__none__" disabled>No custom fields available</SelectItem>
                                                                ) : (
                                                                  [...organizationCustomFields]
                                                                    .sort((a, b) => (a.label || '').localeCompare(b.label || ''))
                                                                    .map(cf => (
                                                                      <SelectItem key={cf.id} value={cf.id}>
                                                                        {cf.label}
                                                                      </SelectItem>
                                                                    ))
                                                                )}
                                                              </SelectContent>
                                                            </Select>
                                                          )}

                                                           {/* Transformation row - only show for field-sourced mappings */}
                                                           {sourceType === 'field' && (
                                                            <div className="flex items-center gap-2 pt-2 border-t">
                                                              <Wand2 className="w-4 h-4 text-muted-foreground shrink-0" />
                                                              <Label className="text-xs text-muted-foreground whitespace-nowrap">Transform:</Label>
                                                              <Select
                                                                value={mapping.transformation || 'none'}
                                                                onValueChange={(v) => {
                                                                  setPendingFieldMappingAction(prev => {
                                                                    const newMappings = [...(prev.mappings || [])];
                                                                    newMappings[mapIdx] = { ...newMappings[mapIdx], transformation: v };
                                                                    return { ...prev, mappings: newMappings };
                                                                  });
                                                                }}
                                                              >
                                                                <SelectTrigger className="flex-1" data-testid={`select-transformation-${mapIdx}`}>
                                                                  <SelectValue />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                  {TRANSFORMATIONS.map(t => (
                                                                    <SelectItem key={t.value} value={t.value}>
                                                                      <span>{t.label}</span>
                                                                      <span className="text-xs text-muted-foreground ml-2">- {t.description}</span>
                                                                    </SelectItem>
                                                                  ))}
                                                                </SelectContent>
                                                              </Select>
                                                            </div>
                                                          )}
                                                          </div>
                                                        </div>
                                                        
                                                         <div className="flex flex-col gap-0.5">
                                                         <Button
                                                          size="icon"
                                                          variant="ghost"
                                                           disabled={mapIdx === 0}
                                                           onClick={() => {
                                                             setPendingFieldMappingAction(prev => {
                                                               const newMappings = [...(prev.mappings || [])];
                                                               [newMappings[mapIdx - 1], newMappings[mapIdx]] = [newMappings[mapIdx], newMappings[mapIdx - 1]];
                                                               return { ...prev, mappings: newMappings };
                                                             });
                                                           }}
                                                           data-testid={`button-move-mapping-up-${mapIdx}`}
                                                         >
                                                           <ArrowUp className="w-4 h-4" />
                                                         </Button>
                                                         <Button
                                                           size="icon"
                                                           variant="ghost"
                                                           disabled={mapIdx === (pendingFieldMappingAction.mappings || []).length - 1}
                                                           onClick={() => {
                                                             setPendingFieldMappingAction(prev => {
                                                               const newMappings = [...(prev.mappings || [])];
                                                               [newMappings[mapIdx], newMappings[mapIdx + 1]] = [newMappings[mapIdx + 1], newMappings[mapIdx]];
                                                               return { ...prev, mappings: newMappings };
                                                             });
                                                           }}
                                                           data-testid={`button-move-mapping-down-${mapIdx}`}
                                                         >
                                                           <ArrowDown className="w-4 h-4" />
                                                         </Button>
                                                         </div>
                                                         <Button
                                                           size="icon"
                                                           variant="ghost"
                                                          onClick={() => {
                                                            setPendingFieldMappingAction(prev => {
                                                              const newMappings = [...(prev.mappings || [])];
                                                              newMappings.splice(mapIdx, 1);
                                                              return { ...prev, mappings: newMappings };
                                                            });
                                                          }}
                                                          data-testid={`button-remove-mapping-${mapIdx}`}
                                                        >
                                                          <Trash2 className="w-4 h-4" />
                                                        </Button>
                                                      </div>
                                                    );
                                                    })}
                                                    
                                                    <Button
                                                      size="sm"
                                                      variant="outline"
                                                      onClick={() => {
                                                        setPendingFieldMappingAction(prev => ({
                                                          ...prev,
                                                          mappings: [...(prev.mappings || []), { source_type: 'field', source_field_id: '', target_type: '', target_field: '', static_value: '', transformation: 'none' }]
                                                        }));
                                                      }}
                                                      data-testid={`button-add-mapping-row-${index}`}
                                                    >
                                                      <Plus className="w-4 h-4 mr-1" />
                                                      Add Mapping
                                                    </Button>
                                                    
                                                    <div className="flex gap-2 justify-end">
                                                      <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        onClick={() => setPendingFieldMappingAction(null)}
                                                        data-testid={`button-cancel-field-mapping-${index}`}
                                                      >
                                                        Cancel
                                                      </Button>
                                                      <Button
                                                        size="sm"
                                                        disabled={(pendingFieldMappingAction.mappings || []).length === 0 || 
                                                          (pendingFieldMappingAction.mappings || []).some(m => {
                                                            const hasValidSource = m.source_type === 'static' 
                                                              ? (m.static_value !== undefined && m.static_value !== '') 
                                                              : !!m.source_field_id;
                                                             return !hasFieldMappingSource(m) || !m.target_type || !m.target_field;
                                                          })}
                                                        onClick={async () => {
                                                          const validMappings = (pendingFieldMappingAction.mappings || []).filter(m => {
                                                               const hasValidSource = hasFieldMappingSource(m);
                                                            return hasValidSource && m.target_type && m.target_field;
                                                          });
                                                          if (validMappings.length === 0) return;
                                                          
                                                          if (pendingFieldMappingAction.editId) {
                                                            const saved = await updateStageFieldMappingAction(
                                                             pendingFieldMappingAction.editId,
                                                             validMappings,
                                                             'organization'
                                                           );
                                                            if (saved) setPendingFieldMappingAction(null);
                                                          } else {
                                                            const saved = await addStageFieldMappingAction(stage.id, validMappings, 'organization');
                                                            if (saved) setPendingFieldMappingAction(null);
                                                          }
                                                        }}
                                                        data-testid={`button-confirm-field-mapping-${index}`}
                                                      >
                                                        {pendingFieldMappingAction.editId ? 'Update' : 'Add'}
                                                      </Button>
                                                    </div>
                                                  </div>
                                                ) : (
                                                  <Button
                                                    size="sm"
                                                    variant="outline"
                                                     onClick={() => setPendingFieldMappingAction({
                                                       stageId: stage.id,
                                                       targetEntity: 'organization',
                                                       mappings: []
                                                     })}
                                                    className="mt-2"
                                                    data-testid={`button-add-field-mapping-${index}`}
                                                  >
                                                    <Plus className="w-4 h-4 mr-1" />
                                                    Add Field Mappings
                                                  </Button>
                                                )}
                                              </>
                                            );
                                          })()}
                                        </div>
                                      </div>

                                      <StageMemberFieldMappingCard
                                        stage={stage}
                                        stageIndex={index}
                                        stageFieldMappingActions={stageFieldMappingActions}
                                        memberCustomFields={memberCustomFields}
                                        availableFields={availableFields}
                                        pendingFieldMappingAction={pendingFieldMappingAction}
                                        setPendingFieldMappingAction={setPendingFieldMappingAction}
                                        isMappingSourceBroken={isMappingSourceBroken}
                                        countBrokenMappings={countBrokenMappings}
                                        addStageFieldMappingAction={addStageFieldMappingAction}
                                        updateStageFieldMappingAction={updateStageFieldMappingAction}
                                        removeStageFieldMappingAction={removeStageFieldMappingAction}
                                        toggleStageFieldMappingAction={toggleStageFieldMappingAction}
                                        getFieldLabel={getFieldLabel}
                                      />

                                      <div className="p-3 border rounded-lg bg-background">
                                        <div className="flex items-center gap-2 mb-3">
                                          <svg className="w-4 h-4 text-muted-foreground" viewBox="0 0 24 24" fill="currentColor">
                                            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z"/>
                                          </svg>
                                          <span className="text-sm font-medium">Populate Zoho CRM</span>
                                        </div>
                                        <p className="text-xs text-muted-foreground mb-3">
                                          Create an Organization record in Zoho CRM using form data when this stage is selected.
                                          Field mappings are automatically configured based on form field labels.
                                        </p>
                                        {!isZohoCrmConnected ? (
                                          <p className="text-sm text-muted-foreground italic">
                                            Zoho CRM is not connected. Configure the Zoho integration to enable this action.
                                          </p>
                                        ) : (
                                          <div className="space-y-2">
                                            {(() => {
                                              const stageActions = stageZohoCrmActions.filter(za => za.due_diligence_stage_id === stage.id);
                                              return (
                                                <>
                                                  {stageActions.map((za) => (
                                                    <div key={za.id} className="flex items-center justify-between gap-2 p-2 border rounded bg-muted/50">
                                                      <div className="flex items-center gap-2 flex-wrap">
                                                        <svg className="w-4 h-4 text-muted-foreground" viewBox="0 0 24 24" fill="currentColor">
                                                          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
                                                        </svg>
                                                        <span className="text-sm">Create Zoho CRM Organization</span>
                                                        {za.is_active ? (
                                                          <Badge variant="secondary" className="text-xs">Active</Badge>
                                                        ) : (
                                                          <Badge variant="outline" className="text-xs">Inactive</Badge>
                                                        )}
                                                      </div>
                                                      <Button
                                                        size="icon"
                                                        variant="ghost"
                                                        onClick={() => removeStageZohoCrmAction(za.id)}
                                                        data-testid={`button-remove-zoho-crm-action-${za.id}`}
                                                      >
                                                        <Trash2 className="w-4 h-4" />
                                                      </Button>
                                                    </div>
                                                  ))}
                                                  
                                                  {stageActions.length === 0 && (
                                                    <Button
                                                      size="sm"
                                                      variant="outline"
                                                      onClick={() => addStageZohoCrmAction(stage.id)}
                                                      className="mt-2"
                                                      data-testid={`button-add-zoho-crm-action-${index}`}
                                                    >
                                                      <Plus className="w-4 h-4 mr-1" />
                                                      Enable Zoho CRM Action
                                                    </Button>
                                                  )}
                                                </>
                                              );
                                            })()}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </Draggable>
                      ))}
                      {provided.placeholder}
                    </div>
                  )}
                </Droppable>
              </DragDropContext>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="risk" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Risk Levels</CardTitle>
                  <CardDescription>Define score thresholds for risk categorization</CardDescription>
                </div>
                <Button size="sm" onClick={addRiskLevel} data-testid="button-add-risk-level">
                  <Plus className="w-4 h-4 mr-1" /> Add Level
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {[...customRiskLevels].sort((a, b) => b.threshold - a.threshold).map((level, displayIndex) => {
                const actualIndex = customRiskLevels.findIndex(l => l.name === level.name && l.threshold === level.threshold);
                return (
                  <div key={actualIndex} className="flex items-center gap-4 p-3 border rounded-lg" data-testid={`risk-level-${actualIndex}`}>
                    <input
                      type="color"
                      value={level.color}
                      onChange={(e) => updateRiskLevel(actualIndex, 'color', e.target.value)}
                      className="w-10 h-10 rounded cursor-pointer border-0"
                      data-testid={`input-risk-color-${actualIndex}`}
                    />
                    <Input
                      value={level.name}
                      onChange={(e) => updateRiskLevel(actualIndex, 'name', e.target.value)}
                      placeholder="Risk level name"
                      className="flex-1"
                      data-testid={`input-risk-name-${actualIndex}`}
                    />
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-muted-foreground">Score ≥</span>
                      <Input
                        type="number"
                        value={level.threshold}
                        onChange={(e) => updateRiskLevel(actualIndex, 'threshold', parseInt(e.target.value) || 0)}
                        min={0}
                        max={100}
                        className="w-20"
                        data-testid={`input-risk-threshold-${actualIndex}`}
                      />
                      <span className="text-sm text-muted-foreground">%</span>
                    </div>
                    <Button variant="ghost" size="icon" onClick={() => removeRiskLevel(actualIndex)} data-testid={`button-remove-risk-${actualIndex}`}>
                      <Trash2 className="w-4 h-4 text-destructive" />
                    </Button>
                  </div>
                );
              })}
              
              {customRiskLevels.length > 0 && (
                <div className="mt-6 space-y-2">
                  <span className="text-sm font-medium">Risk Gradient Preview</span>
                  <div className="relative h-8 rounded-lg overflow-hidden" data-testid="risk-gradient-preview">
                    {(() => {
                      const sortedLevels = [...customRiskLevels].sort((a, b) => a.threshold - b.threshold);
                      return (
                        <>
                          <div 
                            className="absolute inset-0"
                            style={{
                              background: `linear-gradient(to right, ${sortedLevels.map((level, i) => {
                                const nextThreshold = sortedLevels[i + 1]?.threshold ?? 100;
                                return `${level.color} ${level.threshold}%, ${level.color} ${nextThreshold}%`;
                              }).join(', ')})`
                            }}
                          />
                          {sortedLevels.map((level, i) => (
                            level.threshold > 0 && (
                              <div
                                key={i}
                                className="absolute top-0 bottom-0 w-0.5 bg-white"
                                style={{ left: `${level.threshold}%` }}
                                title={`${level.name}: ${level.threshold}%`}
                              />
                            )
                          ))}
                        </>
                      );
                    })()}
                  </div>
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>0%</span>
                    <span>100%</span>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="webhooks" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Status Change Webhooks</CardTitle>
                  <CardDescription>Trigger external actions when status changes</CardDescription>
                </div>
                <Button size="sm" onClick={addWebhook} data-testid="button-add-webhook">
                  <Plus className="w-4 h-4 mr-1" /> Add Webhook
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {statusWebhooks.map((webhook, index) => (
                <Card key={webhook.id} className="bg-muted/50" data-testid={`webhook-${index}`}>
                  <CardContent className="pt-4 space-y-4">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 flex-1">
                        <Switch
                          checked={webhook.enabled}
                          onCheckedChange={(v) => updateWebhook(index, 'enabled', v)}
                          data-testid={`switch-webhook-enabled-${index}`}
                        />
                        <Input
                          value={webhook.name}
                          onChange={(e) => updateWebhook(index, 'name', e.target.value)}
                          placeholder="Webhook name"
                          className="flex-1"
                          data-testid={`input-webhook-name-${index}`}
                        />
                      </div>
                      <Button variant="ghost" size="icon" onClick={() => removeWebhook(index)} data-testid={`button-remove-webhook-${index}`}>
                        <Trash2 className="w-4 h-4 text-destructive" />
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label>Trigger on Status</Label>
                        <Select
                          value={webhook.trigger_status_id}
                          onValueChange={(v) => updateWebhook(index, 'trigger_status_id', v)}
                          data-testid={`select-webhook-trigger-${index}`}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select status..." />
                          </SelectTrigger>
                          <SelectContent>
                            {workflowStages.map((stage) => (
                              <SelectItem key={stage.id} value={stage.id}>
                                <div className="flex items-center gap-2">
                                  <div className="w-3 h-3 rounded-full" style={{ backgroundColor: stage.color }} />
                                  {stage.label}
                                </div>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label>Webhook URL</Label>
                        <Input
                          value={webhook.webhook_url}
                          onChange={(e) => updateWebhook(index, 'webhook_url', e.target.value)}
                          placeholder="https://..."
                          data-testid={`input-webhook-url-${index}`}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label>Reminder Interval (days)</Label>
                        <Input
                          type="number"
                          value={webhook.reminder_interval_days || 0}
                          onChange={(e) => updateWebhook(index, 'reminder_interval_days', parseInt(e.target.value) || 0)}
                          min={0}
                          data-testid={`input-webhook-interval-${index}`}
                        />
                      </div>
                      <div>
                        <Label>Max Reminders</Label>
                        <Input
                          type="number"
                          value={webhook.max_reminders || 0}
                          onChange={(e) => updateWebhook(index, 'max_reminders', parseInt(e.target.value) || 0)}
                          min={0}
                          data-testid={`input-webhook-max-${index}`}
                        />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
              {statusWebhooks.length === 0 && (
                <p className="text-center text-muted-foreground py-6">No webhooks configured</p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function StageMemberFieldMappingCard({
  stage,
  stageIndex,
  stageFieldMappingActions,
  memberCustomFields,
  availableFields,
  pendingFieldMappingAction,
  setPendingFieldMappingAction,
  isMappingSourceBroken,
  countBrokenMappings,
  addStageFieldMappingAction,
  updateStageFieldMappingAction,
  removeStageFieldMappingAction,
  toggleStageFieldMappingAction,
}) {
  const stageActions = stageFieldMappingActions
    .filter(action => (
      action.due_diligence_stage_id === stage.id
      && getFieldMappingTargetEntity(action) === 'member'
    ));
  const setMapping = (mapIdx, patch) => {
    setPendingFieldMappingAction(previous => {
      const mappings = [...(previous?.mappings || [])];
      mappings[mapIdx] = { ...mappings[mapIdx], ...patch };
      return { ...previous, mappings };
    });
  };
  const addMapping = () => {
    setPendingFieldMappingAction(previous => ({
      ...previous,
      mappings: [
        ...(previous?.mappings || []),
        {
          source_type: 'form_field',
          source_field_id: '',
          target_type: '',
          target_field: '',
          static_value: '',
          transformation: 'none',
        },
      ],
    }));
  };
  const moveMapping = (mapIdx, direction) => {
    setPendingFieldMappingAction(previous => {
      const mappings = [...(previous?.mappings || [])];
      const nextIndex = mapIdx + direction;
      if (nextIndex < 0 || nextIndex >= mappings.length) return previous;
      [mappings[mapIdx], mappings[nextIndex]] = [mappings[nextIndex], mappings[mapIdx]];
      return { ...previous, mappings };
    });
  };

  return (
    <div className="p-3 border rounded-lg bg-background" data-testid={`card-update-member-fields-${stageIndex}`}>
      <div className="flex items-center gap-2 mb-3">
        <UserCheck className="w-4 h-4 text-muted-foreground" />
        <span className="text-sm font-medium">Update Member Fields</span>
      </div>
      <p className="text-xs text-muted-foreground mb-3">
        Map reviewed form values to safe core or custom fields on the member linked to this submission.
        The runtime uses <code className="bg-muted px-1 rounded">created_member_id</code> first, then
        <code className="bg-muted px-1 rounded ml-1">member_id</code>. If neither is a valid member ID,
        it skips the update; it never guesses a member from email or name.
      </p>

      <div className="space-y-2">
        {stageActions.map(action => {
          const mappingCount = (action.field_mappings || []).length;
          const brokenCount = countBrokenMappings(action.field_mappings);
          return (
            <div
              key={action.id}
              className={cn(
                "flex items-center justify-between gap-2 p-2 border rounded",
                action.is_active === false ? "bg-muted/20 opacity-60" : "bg-muted/50"
              )}
              data-testid={`member-field-mapping-action-${action.id}`}
            >
              <div className="flex items-center gap-2 flex-wrap">
                <FileText className="w-4 h-4 text-muted-foreground" />
                <span className="text-sm">Member field mappings</span>
                <Switch
                  checked={action.is_active !== false}
                  onCheckedChange={() => toggleStageFieldMappingAction(action)}
                  data-testid={`switch-toggle-member-field-mapping-${action.id}`}
                />
                {action.is_active === false && (
                  <Badge variant="secondary" className="text-xs">Disabled</Badge>
                )}
                <Badge variant="outline" className="text-xs">
                  {mappingCount} field{mappingCount !== 1 ? 's' : ''}
                </Badge>
                {brokenCount > 0 && (
                  <Badge
                    variant="warning"
                    className="text-xs"
                    data-testid={`badge-broken-member-field-mapping-${action.id}`}
                  >
                    <AlertCircle className="w-3 h-3 mr-1" />
                    {brokenCount} need{brokenCount === 1 ? 's' : ''} re-select
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => setPendingFieldMappingAction({
                    stageId: stage.id,
                    targetEntity: 'member',
                    mappings: action.field_mappings || [],
                    editId: action.id,
                  })}
                  data-testid={`button-edit-member-field-mapping-${action.id}`}
                >
                  <Pencil className="w-4 h-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => removeStageFieldMappingAction(action.id)}
                  data-testid={`button-remove-member-field-mapping-${action.id}`}
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            </div>
          );
        })}

        {pendingFieldMappingAction?.stageId === stage.id
          && getFieldMappingTargetEntity(pendingFieldMappingAction) === 'member' ? (
          <div className="space-y-3 p-3 border rounded bg-muted/30">
            <Label className="text-xs font-medium">Member Field Mappings</Label>
            <p className="text-xs text-muted-foreground">
              Only safe member core fields and active member custom fields are available as targets.
            </p>

            {(pendingFieldMappingAction.mappings || []).map((mapping, mapIdx) => {
              const sourceType = mapping.source_type === 'field'
                ? 'form_field'
                : (mapping.source_type || 'form_field');
              const targetCustomField = mapping.target_type === 'custom' && mapping.target_field
                ? memberCustomFields.find(field => field.id === mapping.target_field)
                : null;
              const isPicklistTarget = targetCustomField
                && PICKLIST_FIELD_TYPES.includes(targetCustomField.field_type);
              const isBooleanTarget = targetCustomField?.field_type === 'boolean';
              const isDateTarget = targetCustomField
                && DATE_FIELD_TYPES.includes(targetCustomField.field_type);
              const targetOptions = targetCustomField?.options || [];
              const isTodayToken = isDateTarget
                && typeof mapping.static_value === 'string'
                && mapping.static_value.trim().toLowerCase() === '{today}';
              const sourceModes = getFieldMappingSourceModes(targetCustomField, 'member');

              return (
                <div
                  key={`${mapping.target_field || 'mapping'}-${mapIdx}`}
                  className="flex items-center gap-2 p-2 border rounded bg-background"
                  data-testid={`member-field-mapping-row-${mapIdx}`}
                >
                  <div className="flex-1 space-y-2">
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                      <Select
                        value={sourceType}
                        onValueChange={(value) => setMapping(mapIdx, {
                          source_type: value,
                          source_field_id: ['static', 'current_date', 'clear'].includes(value)
                            ? ''
                            : mapping.source_field_id,
                          static_value: ['form_field', 'current_date', 'clear'].includes(value)
                            ? ''
                            : mapping.static_value,
                        })}
                      >
                        <SelectTrigger data-testid={`select-member-source-type-${mapIdx}`}>
                          <SelectValue placeholder="Source type..." />
                        </SelectTrigger>
                        <SelectContent>
                          {sourceModes.map(mode => (
                            <SelectItem key={mode.value} value={mode.value}>{mode.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      {sourceType === 'form_field' ? (
                        <div className="space-y-1">
                          <Select
                            value={isMappingSourceBroken(mapping) ? '' : (mapping.source_field_id || '')}
                            onValueChange={value => setMapping(mapIdx, { source_field_id: value })}
                          >
                            <SelectTrigger
                              data-testid={`select-member-source-field-${mapIdx}`}
                              className={isMappingSourceBroken(mapping) ? 'border-warning text-warning' : undefined}
                            >
                              <SelectValue
                                placeholder={isMappingSourceBroken(mapping)
                                  ? 'Source field missing — re-select'
                                  : 'Form field...'}
                              />
                            </SelectTrigger>
                            <SelectContent>
                              {availableFields.filter(field => field.id || field.name).map(field => (
                                <SelectItem key={field.id || field.name} value={field.id || field.name}>
                                  {field.label || field.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {isMappingSourceBroken(mapping) && (
                            <p
                              className="flex items-center gap-1 text-xs text-warning"
                              data-testid={`text-broken-member-source-${mapIdx}`}
                            >
                              <AlertCircle className="w-3 h-3 shrink-0" />
                              Source field missing on this form — re-select
                            </p>
                          )}
                        </div>
                      ) : sourceType === 'clear' ? (
                        <div className="flex items-center text-xs text-muted-foreground">
                          Clear this member field when the stage runs
                        </div>
                      ) : sourceType === 'current_date' ? (
                        <div className="flex items-center text-xs text-muted-foreground">
                          Current date when this stage runs
                        </div>
                      ) : (
                        <div>
                          {!mapping.target_field ? (
                            <Input placeholder="Select target first..." disabled />
                          ) : isDateTarget ? (
                            <div className="space-y-1">
                              <Input
                                type="date"
                                value={isTodayToken ? '' : (mapping.static_value || '')}
                                onChange={event => setMapping(mapIdx, { static_value: event.target.value })}
                                disabled={isTodayToken}
                                data-testid={`input-member-static-date-${mapIdx}`}
                              />
                              <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                                <Checkbox
                                  checked={isTodayToken}
                                  onCheckedChange={checked => setMapping(mapIdx, {
                                    static_value: checked ? '{today}' : '',
                                  })}
                                  data-testid={`checkbox-member-static-today-${mapIdx}`}
                                />
                                <span>Use today's date when this runs</span>
                              </label>
                            </div>
                          ) : isBooleanTarget ? (
                            <Select
                              value={mapping.static_value || ''}
                              onValueChange={value => setMapping(mapIdx, { static_value: value })}
                            >
                              <SelectTrigger data-testid={`select-member-static-boolean-${mapIdx}`}>
                                <SelectValue placeholder="Select value..." />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="true">Yes</SelectItem>
                                <SelectItem value="false">No</SelectItem>
                              </SelectContent>
                            </Select>
                          ) : isPicklistTarget && targetOptions.length > 0 ? (
                            <Select
                              value={mapping.static_value || ''}
                              onValueChange={value => setMapping(mapIdx, { static_value: value })}
                            >
                              <SelectTrigger data-testid={`select-member-static-option-${mapIdx}`}>
                                <SelectValue placeholder="Select value..." />
                              </SelectTrigger>
                              <SelectContent>
                                {targetOptions.map((option, optionIndex) => {
                                  const value = typeof option === 'object'
                                    ? (option.value ?? option.id ?? option.label)
                                    : option;
                                  const label = typeof option === 'object'
                                    ? (option.label ?? option.value ?? option.id)
                                    : option;
                                  return (
                                    <SelectItem key={value || optionIndex} value={String(value)}>
                                      {label}
                                    </SelectItem>
                                  );
                                })}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              value={mapping.static_value || ''}
                              onChange={event => setMapping(mapIdx, { static_value: event.target.value })}
                              placeholder="Enter static value..."
                              type={
                                ['number', 'decimal'].includes(targetCustomField?.field_type)
                                  ? 'number'
                                  : targetCustomField?.field_type === 'email'
                                    ? 'email'
                                    : targetCustomField?.field_type === 'url'
                                      ? 'url'
                                      : 'text'
                              }
                              data-testid={`input-member-static-value-${mapIdx}`}
                            />
                          )}
                        </div>
                      )}

                      <Select
                        value={mapping.target_type || ''}
                        onValueChange={value => setMapping(mapIdx, {
                          target_type: value,
                          target_field: '',
                        })}
                      >
                        <SelectTrigger data-testid={`select-member-target-type-${mapIdx}`}>
                          <SelectValue placeholder="Field type..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="core">Core field</SelectItem>
                          <SelectItem value="custom">Custom field</SelectItem>
                        </SelectContent>
                      </Select>

                      {mapping.target_type === 'core' && (
                        <Select
                          value={mapping.target_field || ''}
                          onValueChange={value => setMapping(mapIdx, { target_field: value })}
                        >
                          <SelectTrigger data-testid={`select-member-core-target-${mapIdx}`}>
                            <SelectValue placeholder="Core field..." />
                          </SelectTrigger>
                          <SelectContent>
                            {MEMBER_CORE_FIELD_OPTIONS.map(option => (
                              <SelectItem key={option.value} value={option.value}>
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}

                      {mapping.target_type === 'custom' && (
                        <Select
                          value={mapping.target_field || ''}
                          onValueChange={value => setMapping(mapIdx, { target_field: value })}
                        >
                          <SelectTrigger data-testid={`select-member-custom-target-${mapIdx}`}>
                            <SelectValue placeholder="Custom field..." />
                          </SelectTrigger>
                          <SelectContent>
                            {memberCustomFields.length === 0 ? (
                              <SelectItem value="__none__" disabled>No active member fields available</SelectItem>
                            ) : (
                              memberCustomFields.map(field => (
                                <SelectItem key={field.id} value={field.id}>
                                  {field.label || field.name || field.id}
                                </SelectItem>
                              ))
                            )}
                          </SelectContent>
                        </Select>
                      )}
                    </div>

                    {sourceType === 'form_field' && (
                      <div className="flex items-center gap-2 pt-2 border-t">
                        <Wand2 className="w-4 h-4 text-muted-foreground shrink-0" />
                        <Label className="text-xs text-muted-foreground whitespace-nowrap">Transform:</Label>
                        <Select
                          value={mapping.transformation || 'none'}
                          onValueChange={value => setMapping(mapIdx, { transformation: value })}
                        >
                          <SelectTrigger className="flex-1" data-testid={`select-member-transformation-${mapIdx}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {TRANSFORMATIONS.map(transformation => (
                              <SelectItem key={transformation.value} value={transformation.value}>
                                <span>{transformation.label}</span>
                                <span className="text-xs text-muted-foreground ml-2">
                                  - {transformation.description}
                                </span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-0.5">
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={mapIdx === 0}
                      onClick={() => moveMapping(mapIdx, -1)}
                      data-testid={`button-move-member-mapping-up-${mapIdx}`}
                    >
                      <ArrowUp className="w-4 h-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={mapIdx === (pendingFieldMappingAction.mappings || []).length - 1}
                      onClick={() => moveMapping(mapIdx, 1)}
                      data-testid={`button-move-member-mapping-down-${mapIdx}`}
                    >
                      <ArrowDown className="w-4 h-4" />
                    </Button>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => setPendingFieldMappingAction(previous => ({
                      ...previous,
                      mappings: (previous?.mappings || []).filter((_, index) => index !== mapIdx),
                    }))}
                    data-testid={`button-remove-member-mapping-${mapIdx}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              );
            })}

            <Button
              size="sm"
              variant="outline"
              onClick={addMapping}
              data-testid={`button-add-member-mapping-row-${stageIndex}`}
            >
              <Plus className="w-4 h-4 mr-1" />
              Add Mapping
            </Button>

            <div className="flex gap-2 justify-end">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setPendingFieldMappingAction(null)}
                data-testid={`button-cancel-member-field-mapping-${stageIndex}`}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={
                  (pendingFieldMappingAction.mappings || []).length === 0
                  || (pendingFieldMappingAction.mappings || []).some(mapping => (
                    !hasFieldMappingSource(mapping) || !mapping.target_type || !mapping.target_field
                  ))
                }
                onClick={async () => {
                  const mappings = (pendingFieldMappingAction.mappings || [])
                    .filter(mapping => (
                      hasFieldMappingSource(mapping)
                      && mapping.target_type
                      && mapping.target_field
                    ))
                    .map(mapping => ({
                      ...mapping,
                      source_type: mapping.source_type === 'field'
                        ? 'form_field'
                        : (mapping.source_type || 'form_field'),
                    }));
                  if (mappings.length === 0) return;
                  if (pendingFieldMappingAction.editId) {
                    const saved = await updateStageFieldMappingAction(
                      pendingFieldMappingAction.editId,
                      mappings,
                      'member'
                    );
                    if (saved) setPendingFieldMappingAction(null);
                  } else {
                    const saved = await addStageFieldMappingAction(stage.id, mappings, 'member');
                    if (saved) setPendingFieldMappingAction(null);
                  }
                }}
                data-testid={`button-confirm-member-field-mapping-${stageIndex}`}
              >
                {pendingFieldMappingAction.editId ? 'Update' : 'Add'}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setPendingFieldMappingAction({
              stageId: stage.id,
              targetEntity: 'member',
              mappings: [],
            })}
            className="mt-2"
            data-testid={`button-add-member-field-mapping-${stageIndex}`}
          >
            <Plus className="w-4 h-4 mr-1" />
            Add Update Member Fields
          </Button>
        )}
      </div>
    </div>
  );
}

function SeedFromFormDialog({
  open,
  onOpenChange,
  targetFormId,
  targetFormName,
  hasExistingConfig,
  hasExistingActions,
  sourceFormId,
  setSourceFormId,
  seeding,
  onConfirm,
}) {
  const [pickerOpen, setPickerOpen] = useState(false);

  const { data: allForms = [], isLoading: formsLoading } = useQuery({
    queryKey: ['seedable-forms-all'],
    queryFn: async () => await base44.entities.Form.list(),
    select: forms => forms.filter(form => !form.archived_at),
    enabled: open,
  });

  const { data: allConfigs = [], isLoading: configsLoading } = useQuery({
    queryKey: ['seedable-forms-configs'],
    queryFn: async () => await base44.entities.FormDueDiligenceConfig.list(),
    enabled: open,
  });

  const sourceOptions = useMemo(() => {
    const formIdsWithConfig = new Set((allConfigs || []).map(c => c.form_id));
    return (allForms || [])
      .filter(f => f.id !== targetFormId && formIdsWithConfig.has(f.id))
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [allForms, allConfigs, targetFormId]);

  const loading = formsLoading || configsLoading;
  const selectedForm = sourceOptions.find(f => f.id === sourceFormId);
  const overwriteWarn = hasExistingConfig || hasExistingActions;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="dialog-seed-from-form">
        <DialogHeader>
          <DialogTitle>Seed configuration from another form</DialogTitle>
          <DialogDescription>
            Copies the full due diligence setup from a source form onto{' '}
            <span className="font-medium text-foreground">{targetFormName || 'this form'}</span>{' '}
            — including workflow stages, scoring, risk levels, webhooks, and every stage action
            (email, member, field mapping, Zoho CRM, meeting requests).
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="seed-source-form">Source form</Label>
            {loading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading forms…
              </div>
            ) : sourceOptions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No other forms in this workspace have a due diligence configuration to copy from.
              </p>
            ) : (
              <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="seed-source-form"
                    variant="outline"
                    role="combobox"
                    aria-expanded={pickerOpen}
                    className="w-full justify-between font-normal"
                    data-testid="button-seed-source-picker"
                  >
                    <span className="truncate">
                      {selectedForm ? (selectedForm.name || '(unnamed form)') : 'Choose a form to copy from…'}
                    </span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="p-0 w-[--radix-popover-trigger-width]" align="start">
                  <Command>
                    <CommandInput placeholder="Search forms…" data-testid="input-seed-source-search" />
                    <CommandList>
                      <CommandEmpty>No forms match.</CommandEmpty>
                      <CommandGroup>
                        {sourceOptions.map(f => (
                          <CommandItem
                            key={f.id}
                            value={`${f.name || ''} ${f.id}`}
                            onSelect={() => {
                              setSourceFormId(f.id);
                              setPickerOpen(false);
                            }}
                            data-testid={`option-seed-source-${f.id}`}
                          >
                            <Check
                              className={cn(
                                'mr-2 h-4 w-4',
                                sourceFormId === f.id ? 'opacity-100' : 'opacity-0'
                              )}
                            />
                            <span className="truncate">{f.name || '(unnamed form)'}</span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            )}
          </div>

          {overwriteWarn && (
            <Alert variant="warning">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                This form already has{' '}
                {hasExistingConfig && hasExistingActions
                  ? 'a due diligence configuration and stage actions'
                  : hasExistingConfig
                  ? 'a due diligence configuration'
                  : 'stage actions configured'}
                . Seeding will <span className="font-medium">overwrite</span> the existing config
                and delete all of its current stage actions before copying.
              </AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={seeding}
            data-testid="button-seed-cancel"
          >
            Cancel
          </Button>
          <Button
            onClick={onConfirm}
            disabled={!sourceFormId || seeding || sourceOptions.length === 0}
            data-testid="button-seed-confirm"
          >
            {seeding ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin mr-2" />
                Seeding…
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 mr-2" />
                {overwriteWarn ? 'Overwrite & seed' : 'Seed configuration'}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
