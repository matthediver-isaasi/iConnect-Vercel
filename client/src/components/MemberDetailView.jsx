import React, { useState, useEffect, useRef, useMemo, useCallback, startTransition } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { publicClient } from "@/api/publicClient";
import { supabase } from "@/api/supabaseClient";
import { useWorkflowConfirmation } from "@/hooks/useWorkflowConfirmation";
import WorkflowConfirmationModal from "@/components/WorkflowConfirmationModal";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import RoleBadge from "@/components/RoleBadge";
import MemberLoginStatusBadge from "@/components/MemberLoginStatusBadge";
import { MemberDocumentUpload, MemberNoteDocuments } from "@/components/MemberNoteDocuments";
import GuestAccessControl from "@/components/GuestAccessControl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { 
  User, 
  ArrowLeft, 
  Building2, 
  Mail, 
  Smartphone,
  PhoneCall, 
  Briefcase,
  Pencil, 
  Save, 
  X, 
  Loader2,
  ExternalLink,
  CalendarDays,
  Shield,
  ClipboardList,
  Linkedin,
  Globe,
  LogIn,
  FolderTree,
  Trophy,
  Users,
  StickyNote,
  Trash2,
  MessageSquare,
  Search,
  Plus,
  ChevronLeft,
  ChevronRight,
  Key,
  Copy,
  Check,
  Wallet,
  Tag,
  ChevronsUpDown,
  GraduationCap
} from "lucide-react";
import { format } from "date-fns";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { invalidateSubscriberInputs } from "@/lib/subscriptionCountState.mjs";
import { showZohoCrmSyncToast } from "@/lib/zohoCrmSyncToast";
import { useMemberAccess } from "@/hooks/useMemberAccess";
// DISABLED: import { useRealtimeSubscription } from "@/hooks/useRealtimeSubscription";
// Note: the inbound-Zoho notifier hook is mounted on `pages/MemberDetail.jsx`
// (the route-backed view), not here — this component is only used for the
// new-member creation flow (always rendered with `member={{}}`), so a
// notifier here would never have a real entityId to subscribe with.
import { useDateFormat } from "@/hooks/useDateFormat";
import MemberEmails from "@/components/MemberEmails";
import MemberActivityTimeline from "@/components/MemberActivityTimeline";
import MemberLearningTab from "@/components/MemberLearningTab";
import MemberMembershipTab from "@/components/MemberMembershipTab";
import MemberMembershipOverview from "@/components/MemberMembershipOverview";
import CrmTagInput from "@/components/crm/CrmTagInput";
import { formatTermLength } from "@/lib/memberGroupTermSnapshot";
import { normalizeMemberCategorySelections } from "@/lib/memberResourceCategories";
import { shouldShowMemberMembershipTab } from "@/lib/memberMembershipVisibility";
import { RelatedRecordsDefinitionState, RelatedRecordsPanel, useRelatedRecordDefinitions } from "@/pages/customObjects/RelatedRecordsPanel";
import { labelForSide, relationshipTabValue } from "@/pages/customObjects/relationshipHelpers";
import { memberRelationshipTabs } from "@/lib/memberRelationshipTabs";
import {
  fetchAdminMemberCommunicationPreferences,
  setAdminMemberCommunicationGlobalState,
} from "@/lib/memberCommunicationPreferences";
import {
  EMPTY_QUERY_LIST,
  preferenceValuesToState,
  preserveEqualState,
} from "@/lib/memberDetailState.mjs";
import { normalizeMemberDepartments } from "@/lib/memberListColumnUtils.mjs";
import CustomFieldFileUpload, { CustomFieldFileDisplay } from "@/components/CustomFieldFileUpload";
import { useMemberBalancesVisibility } from '@/hooks/useMemberBalancesVisibility';

// Stable empty-array fallback for disabled/unloaded useQuery data.
// Inline `= []` defaults create a fresh array identity every render, which
// re-triggers sync effects and can starve React Router navigation in an
// infinite render loop (see .agents/memory/usequery-default-array-loop.md).
function formatGroupTermDate(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

// Searchable organisation picker (combobox). Sorts alphabetically and
// filters as the user types; keeps a "No Organisation" option.
function OrganisationCombobox({ organizations = [], value, onChange, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const sortedOrgs = useMemo(
    () => organizations
      .filter(org => org.id)
      .slice()
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' })),
    [organizations]
  );
  const filteredOrgs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sortedOrgs;
    return sortedOrgs.filter(org => (org.name || '').toLowerCase().includes(q));
  }, [sortedOrgs, search]);
  const selectedOrg = sortedOrgs.find(org => org.id === value);
  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setSearch(''); }}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="w-full justify-between font-normal"
          data-testid="select-member-org"
        >
          <span className="truncate">
            {selectedOrg ? selectedOrg.name : (value ? 'Unknown organisation' : 'No Organisation')}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Search organisations..."
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>No organisation found.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="__none__"
                onSelect={() => { onChange(''); setOpen(false); setSearch(''); }}
              >
                <Check className={cn("mr-2 h-4 w-4", !value ? "opacity-100" : "opacity-0")} />
                No Organisation
              </CommandItem>
              {filteredOrgs.map(org => (
                <CommandItem
                  key={org.id}
                  value={org.id}
                  onSelect={() => { onChange(org.id); setOpen(false); setSearch(''); }}
                >
                  <Check className={cn("mr-2 h-4 w-4", value === org.id ? "opacity-100" : "opacity-0")} />
                  {org.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export default function MemberDetailView({ 
  member, 
  onBack, 
  memberCustomFields = [],
  organizations = [],
  roles = [],
  isNew = false,
  onCreated,
  defaultOrganizationId = '',
  onDelete
}) {
  const { isAdmin, memberInfo, isFeatureExcluded } = useMemberAccess();
  const balancesPreference = useMemberBalancesVisibility(memberInfo?.tenant_id);
  const { formatDate } = useDateFormat();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const relatedRecords = useRelatedRecordDefinitions({
    context: { kind: "member", recordId: member?.id },
    enabled: !isNew && !!member?.id,
  });
  const relationshipTabs = useMemo(() => memberRelationshipTabs(relatedRecords.panels), [relatedRecords.panels]);

  const handleNavigateToMembers = useCallback(() => {
    if (onBack) onBack();
    else navigate('/members');
  }, [navigate, onBack]);

  // DISABLED: Realtime subscriptions were causing render storms that blocked navigation
  // These subscriptions constantly invalidate query caches, causing cascading re-renders
  // that prevent React Router from processing navigation events.
  // TODO: Re-enable with debouncing or more selective invalidation if realtime updates are needed
  // 
  // const realtimeEnabled = !!member?.id && !!memberInfo?.tenant_id;
  // useRealtimeSubscription('member', [
  //   ['members-crm-list'],
  //   ['member-direct', member?.id]
  // ], { 
  //   enabled: realtimeEnabled, 
  //   tenantId: memberInfo?.tenant_id 
  // });
  // useRealtimeSubscription('member_preference_value', [
  //   ['member-detail-preference-values', member?.id],
  //   ['all-member-preference-values-crm']
  // ], { 
  //   enabled: realtimeEnabled && !!member?.id,
  //   filter: member?.id ? `member_id=eq.${member.id}` : null
  // });

  const [isEditing, setIsEditing] = useState(isNew);
  // When launched from an organisation detail page, the org context is
  // unambiguous: pre-select it and lock the field.
  const isOrgLocked = isNew && !!defaultOrganizationId;
  const [activeTab, setActiveTab] = useState('overview');
  useEffect(() => {
    if (balancesPreference.resolved && !balancesPreference.visible && activeTab === 'balances') setActiveTab('overview');
  }, [balancesPreference.resolved, balancesPreference.visible, activeTab]);
  useEffect(() => {
    if (isNew || !member?.id) {
      if (activeTab.startsWith('relationship-')) setActiveTab('overview');
      return;
    }
    if (
      !activeTab.startsWith('relationship-')
      || relatedRecords.data == null
      || relatedRecords.isFetching
      || relatedRecords.error
    ) return;
    const selectedPanelExists = relationshipTabs.some(({ definition, side }) =>
      relationshipTabValue(definition, side) === activeTab
    );
    if (!selectedPanelExists) setActiveTab('overview');
  }, [isNew, member?.id, activeTab, relatedRecords.data, relatedRecords.error, relatedRecords.isFetching, relationshipTabs]);
  const [formData, setFormData] = useState({
    first_name: '',
    last_name: '',
    email: '',
    mobile: '',
    landline: '',
    job_title: '',
    biography: '',
    organization_id: defaultOrganizationId,
    organization_group_id: '',
    login_enabled: true,
    show_in_directory: true,
      guest_expires_at: ''
  });

  // Clear category selections immediately when changing the viewed member.
  useEffect(() => {
    setSelectedSubcategories([]);
  }, [member?.id]);

  // Sync formData with member prop when it changes (for realtime updates)
  useEffect(() => {
    if (member?.id && !isEditing) {
      setFormData({
        first_name: member.first_name || '',
        last_name: member.last_name || '',
        email: member.email || '',
        mobile: member.mobile || '',
        landline: member.landline || '',
        job_title: member.job_title || '',
        biography: member.biography || '',
        organization_id: member.organization_id || '',
        organization_group_id: member.organization_group_id || '',
        login_enabled: member.login_enabled !== false,
        show_in_directory: member.show_in_directory !== false,
        guest_expires_at: member.guest_expires_at ? String(member.guest_expires_at).slice(0, 10) : ''
      });
      setSelectedRoleId(member.role_id || null);
    }
  }, [member, isEditing]);

  const getMemberName = (m) => {
    return [m?.first_name, m?.last_name].filter(Boolean).join(' ') || '';
  };
  const {
    pendingWorkflows,
    showConfirmationModal,
    setShowConfirmationModal,
    checkForPendingWorkflows,
    handleConfirmWorkflow,
    handleSkipWorkflow,
    handleSkipAllWorkflows,
  } = useWorkflowConfirmation();
  const [customFieldValues, setCustomFieldValues] = useState({});
  const [selectedRoleId, setSelectedRoleId] = useState(null);
  // selectedSubcategories: Array of {category_id, subcategory_name} pairs
  const [selectedSubcategories, setSelectedSubcategories] = useState([]);
  const [isSavingCategories, setIsSavingCategories] = useState(false);
  
  // Opening balances for engagement metrics
  const [openingBalances, setOpeningBalances] = useState({
    eventsAttended: 0,
    articlesPublished: 0,
    jobsPosted: 0,
    awards: 0,
    engagementAwards: 0
  });
  const [isSavingBalances, setIsSavingBalances] = useState(false);
  
  // Notes state
  const [newNoteContent, setNewNoteContent] = useState('');
  const [noteSearchTerm, setNoteSearchTerm] = useState('');
  const [notesPage, setNotesPage] = useState(1);
  const [editingNoteId, setEditingNoteId] = useState(null);
  const [editingNoteContent, setEditingNoteContent] = useState('');
  const [noteToDelete, setNoteToDelete] = useState(null);
  const notesPerPage = 5;

  // Communication preferences state
  const [updatingCommPrefs, setUpdatingCommPrefs] = useState(new Set());
  const [updatingOptOutAll, setUpdatingOptOutAll] = useState(false);

  // Password reset link state
  const [resetLinkDialogOpen, setResetLinkDialogOpen] = useState(false);
  const [generatedResetLink, setGeneratedResetLink] = useState('');
  const [resetLinkCopied, setResetLinkCopied] = useState(false);
  const [isGeneratingResetLink, setIsGeneratingResetLink] = useState(false);

  const handleGenerateResetLink = async () => {
    if (!member?.id) return;
    
    setIsGeneratingResetLink(true);
    try {
      const response = await fetch(`/api/admin/members/${member.id}/generate-reset-link`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' }
      });
      
      const data = await response.json();
      
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to generate reset link');
      }
      
      setGeneratedResetLink(data.resetUrl);
      setResetLinkCopied(false);
      setResetLinkDialogOpen(true);
    } catch (error) {
      console.error('[Generate Reset Link] Error:', error);
      toast.error(error.message || 'Failed to generate reset link');
    } finally {
      setIsGeneratingResetLink(false);
    }
  };

  const handleCopyResetLink = async () => {
    try {
      await navigator.clipboard.writeText(generatedResetLink);
      setResetLinkCopied(true);
      toast.success('Reset link copied to clipboard');
      setTimeout(() => setResetLinkCopied(false), 2000);
    } catch (error) {
      console.error('[Copy Reset Link] Error:', error);
      toast.error('Failed to copy link');
    }
  };

  const { data: memberValues = EMPTY_QUERY_LIST, isLoading: valuesLoading } = useQuery({
    queryKey: ['member-detail-preference-values', member?.id],
    enabled: !!member?.id,
    queryFn: async () => {
      try {
        const values = await base44.entities.MemberPreferenceValue.list({
          filter: { member_id: member.id }
        });
        return values || [];
      } catch {
        return [];
      }
    }
  });


  const { data: resourceCategories = EMPTY_QUERY_LIST, isLoading: categoriesLoading } = useQuery({
    queryKey: ['resource-categories-for-member-detail'],
    enabled: activeTab === 'categories',
    queryFn: async () => {
      try {
        const categories = await base44.entities.ResourceCategory.list({
          filter: { is_active: true }
        });
        return categories || [];
      } catch {
        return [];
      }
    }
  });

  // Fetch member's category selections from the dedicated backend endpoint
  const { data: memberCategorySelections = EMPTY_QUERY_LIST, isLoading: selectionsLoading } = useQuery({
    queryKey: ['member-resource-categories', member?.id],
    enabled: !!member?.id && activeTab === 'categories',
    queryFn: async () => {
      try {
        const response = await fetch(`/api/members/${member.id}/categories`, {
          credentials: 'include'
        });
        if (!response.ok) return [];
        return await response.json();
      } catch {
        return [];
      }
    }
  });

  const { data: preferenceFields = EMPTY_QUERY_LIST, isLoading: prefFieldsLoading } = useQuery({
    queryKey: ['category-preference-fields'],
    enabled: activeTab === 'categories',
    queryFn: async () => {
      try {
        const fields = await base44.entities.PreferenceField.list({
          filter: { is_active: true }
        });
        return fields || [];
      } catch {
        return [];
      }
    }
  });

  // Fetch role segmentation field setting - only needed for overview tab role selector
  const { data: segmentationFieldSetting } = useQuery({
    queryKey: ['role-segmentation-field-setting'],
    enabled: !!member?.id && activeTab === 'overview',
    queryFn: async () => {
      const allSettings = await base44.entities.SystemSettings.list() || [];
      return allSettings.find(s => s.setting_key === 'role_segmentation_field_id');
    }
  });

  const segmentationFieldId = segmentationFieldSetting?.setting_value || null;

  // Get the member's organization ID
  const memberOrgId = formData.organization_id || member?.organization_id;
  const memberDepartments = useMemo(
    () => normalizeMemberDepartments(member),
    [member?.departments]
  );

  // Fetch the organization's preference values to get the segmentation field value
  const { data: orgPreferenceValues = EMPTY_QUERY_LIST } = useQuery({
    queryKey: ['org-preference-values-for-role-filter', memberOrgId],
    enabled: !!memberOrgId && !!segmentationFieldId,
    queryFn: async () => {
      try {
        const values = await base44.entities.OrganizationPreferenceValue.list({
          filter: { organization_id: memberOrgId }
        });
        return values || [];
      } catch {
        return [];
      }
    }
  });

  // Fetch verified domains for the selected organization
  const { data: orgDomainsData } = useQuery({
    queryKey: ['org-verified-domains', memberOrgId],
    enabled: !!memberOrgId,
    queryFn: async () => {
      try {
        return await publicClient.getOrganizationDomains(memberOrgId);
      } catch {
        return { verified_domains: [] };
      }
    }
  });

  const { data: orgGroups = EMPTY_QUERY_LIST } = useQuery({
    queryKey: ['org-groups-for-member-detail-view'],
    queryFn: async () => {
      try {
        return await base44.entities.OrganizationGroup.list({ sort: { name: 'asc' } });
      } catch {
        return [];
      }
    }
  });

  const verifiedDomains = orgDomainsData?.verified_domains || [];

  const { data: communicationPreferenceData, isLoading: communicationCategoriesLoading } = useQuery({
    queryKey: ["admin-member-communication-preferences", member?.id],
    enabled: !!member?.id && (activeTab === 'communications' || activeTab === 'overview'),
    queryFn: () => fetchAdminMemberCommunicationPreferences(member.id),
  });
  const availableCommCategories = communicationPreferenceData?.categories || EMPTY_QUERY_LIST;

  const { data: groupAssignments = EMPTY_QUERY_LIST, isLoading: groupAssignmentsLoading } = useQuery({
    queryKey: ["member-detail-group-assignments", member?.id],
    enabled: !!member?.id && activeTab === 'roles',
    queryFn: async () => {
      if (!member?.id) return [];
      try {
        return await base44.entities.MemberGroupAssignment.filter({ member_id: member.id }) || [];
      } catch {
        return [];
      }
    },
  });

  const assignmentGroupIds = useMemo(() => {
    const ids = new Set();
    for (const a of groupAssignments) {
      if (a?.group_id) ids.add(a.group_id);
    }
    return Array.from(ids);
  }, [groupAssignments]);

  const { data: assignmentGroups = EMPTY_QUERY_LIST } = useQuery({
    queryKey: ["member-detail-assignment-groups", assignmentGroupIds],
    enabled: assignmentGroupIds.length > 0,
    queryFn: async () => {
      try {
        return await base44.entities.MemberGroup.list({
          filter: { id: { in: assignmentGroupIds } }
        }) || [];
      } catch {
        return [];
      }
    },
  });

  const groupNameById = useMemo(() => {
    const map = new Map();
    for (const g of assignmentGroups) {
      if (g?.id) map.set(g.id, g.name || g.title || 'Group');
    }
    return map;
  }, [assignmentGroups]);

  const handleCommunicationToggle = async (categoryId, isSubscribed) => {
    if (!member?.id) return;
    
    setUpdatingCommPrefs(prev => new Set(prev).add(categoryId));
    
    try {
      const response = await fetch(
        `/api/admin/members/${member.id}/communication-preferences/${categoryId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ is_subscribed: isSubscribed }),
        }
      );

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to update preference');
      }
      
      queryClient.invalidateQueries({ queryKey: ["admin-member-communication-preferences", member.id] });
      invalidateSubscriberInputs(queryClient);
      toast.success(isSubscribed ? "Subscribed to updates" : "Unsubscribed from updates");
    } catch (error) {
      console.error("Failed to update communication preference:", error);
      toast.error(error.message || "Failed to update preference");
    } finally {
      setUpdatingCommPrefs(prev => {
        const next = new Set(prev);
        next.delete(categoryId);
        return next;
      });
    }
  };

  const handleOptOutAllToggle = async (optOut) => {
    if (!member?.id) return;
    setUpdatingOptOutAll(true);
    try {
      const nextState = await setAdminMemberCommunicationGlobalState(member.id, optOut);
      invalidateSubscriberInputs(queryClient);
      queryClient.setQueryData(["admin-member-communication-preferences", member.id], nextState);
      toast.success(optOut ? "Opted out of all communications" : "Communications re-enabled");
    } catch (error) {
      console.error("Failed to update opt-out-all:", error);
      toast.error("Failed to update opt-out preference");
    } finally {
      setUpdatingOptOutAll(false);
    }
  };

  // Filter roles based on organization's segmentation field value
  const filteredRoles = React.useMemo(() => {
    // If no segmentation is configured, show all roles
    if (!segmentationFieldId) return roles;
    
    // Get the organization's value for the segmentation field from preference values
    const segmentPrefValue = orgPreferenceValues.find(pv => pv.field_id === segmentationFieldId);
    const orgSegmentValue = segmentPrefValue?.value || null;
    
    // When segmentation is enabled, only show roles that:
    // - Have segment_values defined AND
    // - Those segment_values include the org's segment value
    // Roles with no segment_values are NOT shown when segmentation is enabled
    return roles.filter(role => {
      const roleSegments = role.segment_values || [];
      // If role has no segment restrictions, hide it when segmentation is enabled
      if (roleSegments.length === 0) return false;
      // If org has a segment value, check if role includes it
      if (orgSegmentValue) {
        return roleSegments.includes(orgSegmentValue);
      }
      // If org has no segment value set, don't show any segmented roles
      return false;
    });
  }, [roles, segmentationFieldId, orgPreferenceValues]);

  // Preselect the default role when creating a new member
  useEffect(() => {
    if (isNew && filteredRoles.length > 0 && selectedRoleId === null) {
      // Find the default role from the filtered roles
      const defaultRole = filteredRoles.find(role => role.is_default);
      if (defaultRole) {
        setSelectedRoleId(defaultRole.id);
      }
    }
  }, [isNew, filteredRoles, selectedRoleId]);

  // Sync customFieldValues with memberValues when they change (for realtime updates)
  // Only sync when not editing to preserve user edits
  useEffect(() => {
    if (!isEditing) {
      const next = preferenceValuesToState(memberCustomFields, memberValues);
      setCustomFieldValues((previous) => preserveEqualState(previous, next));
    }
  }, [memberValues, memberCustomFields, isEditing]);

  // Load selected categories from member_resource_category join table
  // This effect runs whenever memberCategorySelections changes
  // Format: [{resource_category_id, subcategory_name}, ...]
  useEffect(() => {
    if (selectionsLoading) return;

    // No-op while the query is disabled/empty (e.g. Add New mode) so we
    // never setState with a fresh array identity in a render loop.
    const next = normalizeMemberCategorySelections(memberCategorySelections);
    setSelectedSubcategories((previous) => preserveEqualState(previous, next));
  }, [memberCategorySelections, selectionsLoading]);

  // Load opening balances from member data
  // Always reset to zeros when member changes to prevent stale data
  useEffect(() => {
    if (member?.id) {
      const balances = member.engagement_opening_balances || {};
      setOpeningBalances({
        eventsAttended: balances.eventsAttended || 0,
        articlesPublished: balances.articlesPublished || 0,
        jobsPosted: balances.jobsPosted || 0,
        awards: balances.awards || 0,
        engagementAwards: balances.engagementAwards || 0
      });
    } else {
      // Reset to zeros when no member is selected
      setOpeningBalances({
        eventsAttended: 0,
        articlesPublished: 0,
        jobsPosted: 0,
        awards: 0,
        engagementAwards: 0
      });
    }
  }, [member?.id, member?.engagement_opening_balances]);

  // Save opening balances
  const handleSaveOpeningBalances = async () => {
    if (!member?.id) return;
    
    setIsSavingBalances(true);
    try {
      await base44.entities.Member.update(member.id, {
        engagement_opening_balances: openingBalances
      });
      toast.success("Opening balances saved successfully");
      queryClient.invalidateQueries({ queryKey: ['members-paginated'] });
      queryClient.invalidateQueries({ queryKey: ['member-direct', member.id] });
    } catch (error) {
      toast.error("Failed to save opening balances: " + (error.message || "Unknown error"));
    } finally {
      setIsSavingBalances(false);
    }
  };

  const createMutation = useMutation({
    mutationFn: async (data) => {
      return await base44.entities.Member.create(data);
    },
    onSuccess: (createdMember) => {
      toast.success("Member created successfully");
      if (createdMember?._zohoCrmSync) showZohoCrmSyncToast(createdMember._zohoCrmSync);
      queryClient.invalidateQueries({ queryKey: ['members-paginated'] });
      if (onCreated) {
        onCreated(createdMember);
      }
    },
    onError: (error) => {
      toast.error("Failed to create member: " + (error.message || "Unknown error"));
    }
  });

  const updateMutation = useMutation({
    mutationFn: async (data) => {
      return await base44.entities.Member.update(member.id, data);
    }
  });

  const saveCustomField = async (fieldId, value) => {
    const storedValue = Array.isArray(value) ? JSON.stringify(value) : String(value);
    const res = await fetch('/api/entities/member-preference-value/upsert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        member_id: member.id,
        field_id: fieldId,
        value: storedValue
      })
    });
    if (!res.ok) {
      const error = await res.json();
      throw new Error(error.error || 'Failed to save custom field');
    }
    return res.json();
  };

  // Member Notes query
  const { data: memberNotes = EMPTY_QUERY_LIST, isLoading: notesLoading } = useQuery({
    queryKey: ['member-notes', member?.id],
    enabled: !!member?.id && activeTab === 'notes',
    queryFn: async () => {
      const res = await fetch(`/api/admin/members/${member.id}/notes`, {
        credentials: 'include'
      });
      if (!res.ok) throw new Error('Failed to fetch notes');
      return res.json();
    }
  });

  const createNoteMutation = useMutation({
    mutationFn: async ({ content }) => {
      const res = await fetch(`/api/admin/members/${member.id}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ content })
      });
      if (!res.ok) throw new Error('Failed to create note');
      return res.json();
    },
    onSuccess: () => {
      setNewNoteContent('');
      queryClient.invalidateQueries({ queryKey: ['member-notes', member.id] });
      toast.success('Note added');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to create note');
    }
  });

  const updateNoteMutation = useMutation({
    mutationFn: async ({ noteId, content }) => {
      const res = await fetch(`/api/admin/member-notes/${noteId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ content })
      });
      if (!res.ok) throw new Error('Failed to update note');
      return res.json();
    },
    onSuccess: () => {
      setEditingNoteId(null);
      setEditingNoteContent('');
      queryClient.invalidateQueries({ queryKey: ['member-notes', member.id] });
      toast.success('Note updated');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update note');
    }
  });

  const deleteNoteMutation = useMutation({
    mutationFn: async (noteId) => {
      const res = await fetch(`/api/admin/member-notes/${noteId}`, {
        method: 'DELETE',
        credentials: 'include'
      });
      if (!res.ok) throw new Error('Failed to delete note');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['member-notes', member.id] });
      toast.success('Note deleted');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to delete note');
    }
  });

  const handleSave = async () => {
    const textareaFields = (preferenceFields || []).filter(f => 
      (f.field_type === 'textarea' || f.field_type === 'long_text') && (f.min_length || f.max_length)
    );
    for (const field of textareaFields) {
      const val = customFieldValues[field.id] || '';
      const len = val.length;
      if (field.min_length && len > 0 && len < field.min_length) {
        toast.error(`${field.label} must be at least ${field.min_length} characters`);
        return;
      }
      if (field.max_length && len > field.max_length) {
        toast.error(`${field.label} must be at most ${field.max_length} characters`);
        return;
      }
    }

    if (isNew) {
      if (createMutation.isPending) return;
      
      if (!formData.email?.trim()) {
        toast.error('Email is required');
        return;
      }

      const email = formData.email.trim().toLowerCase();
      const emailDomain = email.split('@')[1];

      // Validate domain adherence if organization has verified domains
      if (verifiedDomains.length > 0) {
        if (!verifiedDomains.includes(emailDomain)) {
          const domainList = verifiedDomains.map(d => `@${d}`).join(', ');
          toast.error(`Email domain must be one of: ${domainList}`);
          return;
        }
      }

      // Email uniqueness is enforced by database constraint (per-tenant)
      // The create mutation will return an error if the email already exists in this tenant
      
      const createPayload = { ...formData, role_id: selectedRoleId };
      delete createPayload.guest_expires_at;
      // When an org is set the effective group is org-derived; don't persist
      // the manual value (selector is hidden when org is present).
      if (createPayload.organization_id) delete createPayload.organization_group_id;
      createMutation.mutate(createPayload, {
        onSuccess: async (createdMember) => {
          const currentCustomFieldValues = { ...customFieldValues };
          for (const [fieldId, value] of Object.entries(currentCustomFieldValues)) {
            const storedValue = Array.isArray(value) ? JSON.stringify(value) : String(value ?? '');
            if (storedValue && storedValue !== '[]') {
              try {
                await base44.entities.MemberPreferenceValue.create({
                  member_id: createdMember.id,
                  field_id: fieldId,
                  value: storedValue
                });
              } catch (err) {
                console.error('Failed to save custom field:', fieldId, err);
              }
            }
          }
          queryClient.invalidateQueries({ queryKey: ['all-member-preference-values-crm'] });
        }
      });
    } else {
      const currentCustomFieldValues = { ...customFieldValues };
      const currentMemberValues = [...memberValues];

      const changedFields = Object.entries(currentCustomFieldValues).filter(([fieldId, value]) => {
        const existingVal = currentMemberValues.find(v => v.field_id === fieldId);
        const storedValue = Array.isArray(value) ? JSON.stringify(value) : String(value ?? '');
        const existingStored = existingVal?.value || '';
        return storedValue !== existingStored;
      });

      try {
        const updatePayload = { ...formData, role_id: selectedRoleId };
        // When an org is set the effective group is org-derived; don't overwrite
        // the stored manual value (selector is hidden when org is present).
        if (updatePayload.organization_id) delete updatePayload.organization_group_id;
        const memberOrgForGuest = organizations.find(o => o.id === member?.organization_id);
        if (memberOrgForGuest?.guest_access_enabled) {
          updatePayload.guest_expires_at = formData.guest_expires_at
            ? new Date(`${formData.guest_expires_at}T23:59:59`).toISOString()
            : null;
        } else {
          delete updatePayload.guest_expires_at;
        }
        const updateResult = await updateMutation.mutateAsync(updatePayload);

        const results = [];
        for (const [fieldId, value] of changedFields) {
          const result = await saveCustomField(fieldId, value);
          results.push(result);
        }

        const allPending = [
          ...(updateResult?._pendingWorkflowConfirmations || []),
          ...results.flatMap(r => r?._pendingWorkflowConfirmations || [])
        ];
        const allReverts = [
          ...(updateResult?._workflowReverts || []),
          ...results.flatMap(r => r?._workflowReverts || [])
        ];
        if (allPending.length > 0 || allReverts.length > 0) {
          checkForPendingWorkflows({
            _pendingWorkflowConfirmations: allPending,
            _workflowReverts: allReverts
          });
        }

        toast.success("Member updated successfully");
        if (updateResult?._zohoCrmSync) showZohoCrmSyncToast(updateResult._zohoCrmSync);
        setIsEditing(false);
        queryClient.invalidateQueries({ queryKey: ['members-paginated'] });
        queryClient.invalidateQueries({ queryKey: ['team-members'] });
        queryClient.invalidateQueries({ queryKey: ['member-detail', member?.id] });
        queryClient.invalidateQueries({ queryKey: ['admin-member-communication-preferences', member?.id] });
        queryClient.invalidateQueries({ queryKey: ['member-detail-preference-values', member?.id] });
        queryClient.invalidateQueries({ queryKey: ['all-member-preference-values-crm'] });
      } catch (err) {
        console.error('Failed to save member:', err);
        toast.error("Failed to update member: " + (err.message || "Unknown error"));
      }
    }
  };

  const handleCancel = () => {
    if (isNew) {
      onBack?.();
      return;
    }
    
    setFormData({
      first_name: member.first_name || '',
      last_name: member.last_name || '',
      email: member.email || '',
      mobile: member.mobile || '',
      landline: member.landline || '',
      job_title: member.job_title || '',
      biography: member.biography || '',
      organization_id: member.organization_id || '',
      organization_group_id: member.organization_group_id || '',
      login_enabled: member.login_enabled !== false,
      show_in_directory: member.show_in_directory !== false,
        guest_expires_at: member.guest_expires_at ? String(member.guest_expires_at).slice(0, 10) : ''
    });
    setSelectedRoleId(member.role_id || null);
    setIsEditing(false);
  };

  // Toggle a subcategory selection by category_id + subcategory_name pair
  // For flat categories (no subcategories), subcategoryName can be null
  const toggleSubcategory = (categoryId, subcategoryName) => {
    setSelectedSubcategories(prev => {
      const exists = prev.some(s => 
        s.category_id === categoryId && 
        (subcategoryName === null ? !s.subcategory_name : s.subcategory_name === subcategoryName)
      );
      if (exists) {
        return prev.filter(s => !(
          s.category_id === categoryId && 
          (subcategoryName === null ? !s.subcategory_name : s.subcategory_name === subcategoryName)
        ));
      } else {
        return [...prev, { category_id: categoryId, subcategory_name: subcategoryName }];
      }
    });
  };

  // Check if a subcategory is selected
  // For flat categories, subcategoryName is null
  const isSubcategorySelected = (categoryId, subcategoryName) => {
    return selectedSubcategories.some(s => 
      s.category_id === categoryId && 
      (subcategoryName === null ? !s.subcategory_name : s.subcategory_name === subcategoryName)
    );
  };

  const handleSaveCategories = async () => {
    if (!member?.id) return;
    
    // Guard against saving while data is still loading
    if (categoriesLoading || selectionsLoading) {
      toast.error("Please wait for data to load");
      return;
    }
    
    setIsSavingCategories(true);
    try {
      // Send selections as array of {category_id, subcategory_name} pairs
      const response = await fetch(`/api/members/${member.id}/categories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ selections: selectedSubcategories })
      });
      
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Failed to save categories');
      }
      
      queryClient.invalidateQueries({ queryKey: ['member-resource-categories', member.id] });
      toast.success("Category preferences saved");
    } catch (error) {
      toast.error("Failed to save category preferences: " + (error.message || 'Unknown error'));
      console.error(error);
    } finally {
      setIsSavingCategories(false);
    }
  };

  const getInitials = (name) => {
    if (!name) return '?';
    return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
  };

  const getOrganization = () => {
    return organizations.find(o => o.id === member?.organization_id);
  };

  const getRoleName = (roleId) => {
    if (!roleId) return null;
    return roles.find(r => r.id === roleId)?.name || roleId;
  };

  if (!member && !isNew) return null;

  const org = getOrganization();

  return (
    <div className="bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 sticky top-0 z-10">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            {isNew ? (
              <Button variant="ghost" size="icon" onClick={onBack} data-testid="button-back-to-members">
                <ArrowLeft className="w-5 h-5" />
              </Button>
            ) : (
              <Button variant="ghost" size="icon" onClick={handleNavigateToMembers} data-testid="button-back-to-members">
                <ArrowLeft className="w-5 h-5" />
              </Button>
            )}
            <div className="flex items-center gap-3">
              <Avatar className="h-12 w-12">
                {isNew ? (
                  <AvatarFallback className="bg-green-100 text-green-700">
                    <User className="w-6 h-6" />
                  </AvatarFallback>
                ) : (
                  <>
                    <AvatarImage src={member?.profile_photo_url} />
                    <AvatarFallback className="bg-blue-100 text-blue-700">
                      {getInitials(getMemberName(member))}
                    </AvatarFallback>
                  </>
                )}
              </Avatar>
              <div>
                <h1 className="text-xl font-semibold text-slate-900">
                  {isNew ? 'Add New Member' : (getMemberName(member) || 'Unknown Member')}
                </h1>
                {!isNew && (
                  <p className="text-sm text-slate-500 flex items-center gap-2">
                    {member?.job_title && <span>{member.job_title}</span>}
                    {member?.job_title && org && <span>•</span>}
                    {org && <span>{org.name}</span>}
                  </p>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {!isNew && member?.id && (
              <MemberLoginStatusBadge
                memberId={member.id}
                fallbackEnabled={member?.login_enabled !== false}
              />
            )}
            {!isNew && member?.id && member?.is_guest && (
              <GuestAccessControl
                member={member}
                canManage={isFeatureExcluded && !isFeatureExcluded('element_TeamLoginAccessToggle')}
              />
            )}
            {isAdmin && !isEditing && !isNew && (
              <>
                <Button variant="outline" size="sm" onClick={() => setIsEditing(true)} data-testid="button-edit-member">
                  <Pencil className="w-4 h-4 mr-1" />
                  Edit
                </Button>
                {onDelete && (
                  <Button 
                    variant="outline" 
                    size="icon" 
                    onClick={(e) => onDelete(member, e)}
                    className="text-destructive hover:text-destructive"
                    data-testid="button-delete-member-detail"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                )}
              </>
            )}
            {(isEditing || isNew) && (
              <>
                <Button variant="ghost" size="sm" onClick={handleCancel} data-testid="button-cancel-edit-member">
                  <X className="w-4 h-4 mr-1" />
                  Cancel
                </Button>
                <Button 
                  size="sm" 
                  onClick={handleSave} 
                  disabled={isNew ? createMutation.isPending : updateMutation.isPending} 
                  data-testid="button-save-member"
                >
                  {(isNew ? createMutation.isPending : updateMutation.isPending) ? (
                    <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4 mr-1" />
                  )}
                  {isNew ? 'Create Member' : 'Save'}
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="p-6">
        <Tabs value={activeTab === 'balances' && !balancesPreference.visible ? 'overview' : activeTab} onValueChange={setActiveTab}>
          <div className="max-w-full overflow-x-auto">
          <TabsList className="mb-6">
            <TabsTrigger value="overview" className="gap-1" data-testid="tab-member-overview">
              <User className="w-4 h-4" />
              Overview
            </TabsTrigger>
            <TabsTrigger value="activity" className="gap-1" data-testid="tab-member-activity">
              <ClipboardList className="w-4 h-4" />
              Activity
            </TabsTrigger>
            {!isNew && member?.id && (
              <TabsTrigger value="learning" className="gap-1" data-testid="tab-member-learning">
                <GraduationCap className="w-4 h-4" />
                Learning
              </TabsTrigger>
            )}
            <TabsTrigger value="roles" className="gap-1" data-testid="tab-member-roles">
              <Shield className="w-4 h-4" />
              Roles
            </TabsTrigger>
            <TabsTrigger value="categories" className="gap-1" data-testid="tab-member-categories">
              <FolderTree className="w-4 h-4" />
              Categories
            </TabsTrigger>
            {balancesPreference.visible && <TabsTrigger value="balances" className="gap-1" data-testid="tab-member-balances">
              <Trophy className="w-4 h-4" />
              Opening Balances
            </TabsTrigger>}
            <TabsTrigger value="notes" className="gap-1" data-testid="tab-member-notes">
              <StickyNote className="w-4 h-4" />
              Notes
            </TabsTrigger>
            <TabsTrigger value="communications" className="gap-1" data-testid="tab-member-communications">
              <Mail className="w-4 h-4" />
              Communications
            </TabsTrigger>
            {shouldShowMemberMembershipTab({ member, isNew }) && (
              <TabsTrigger value="membership" className="gap-1" data-testid="tab-member-membership">
                <Wallet className="w-4 h-4" />
                Membership
              </TabsTrigger>
            )}
            {relationshipTabs.map(({ definition, side, count }) => (
              <TabsTrigger key={`${definition.id}-${side}`} value={relationshipTabValue(definition, side)} className="gap-1" data-testid={`tab-relationship-${definition.id}-${side}`}>
                {labelForSide(definition, side)}{!relatedRecords.isFetching && count != null ? ` (${count})` : ""}
              </TabsTrigger>
            ))}
          </TabsList>
          </div>

          <TabsContent value="overview" className="space-y-6">
            {!isNew && member?.id && relatedRecords.data == null && (
              <RelatedRecordsDefinitionState query={relatedRecords} />
            )}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <User className="w-5 h-5 text-blue-600" />
                    Contact Information
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {isEditing ? (
                    <>
                      <div className="space-y-2">
                        <Label>First Name</Label>
                        <Input
                          value={formData.first_name}
                          onChange={(e) => setFormData(prev => ({ ...prev, first_name: e.target.value }))}
                          data-testid="input-member-first-name"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Last Name</Label>
                        <Input
                          value={formData.last_name}
                          onChange={(e) => setFormData(prev => ({ ...prev, last_name: e.target.value }))}
                          data-testid="input-member-last-name"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Email</Label>
                        <Input
                          type="email"
                          value={formData.email}
                          onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))}
                          data-testid="input-member-email"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Mobile</Label>
                        <Input
                          value={formData.mobile}
                          onChange={(e) => setFormData(prev => ({ ...prev, mobile: e.target.value }))}
                          data-testid="input-member-mobile"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Landline</Label>
                        <Input
                          value={formData.landline}
                          onChange={(e) => setFormData(prev => ({ ...prev, landline: e.target.value }))}
                          data-testid="input-member-landline"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Job Title</Label>
                        <Input
                          value={formData.job_title}
                          onChange={(e) => setFormData(prev => ({ ...prev, job_title: e.target.value }))}
                          data-testid="input-member-job-title"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-3 py-2">
                        <User className="w-4 h-4 text-slate-400" />
                        <div>
                          <p className="text-xs text-slate-500">First Name</p>
                          <p className="text-sm font-medium">{member.first_name || '-'}</p>
                        </div>
                      </div>
                      <Separator />
                      <div className="flex items-center gap-3 py-2">
                        <User className="w-4 h-4 text-slate-400" />
                        <div>
                          <p className="text-xs text-slate-500">Last Name</p>
                          <p className="text-sm font-medium">{member.last_name || '-'}</p>
                        </div>
                      </div>
                      <Separator />
                      <div className="flex items-center gap-3 py-2">
                        <Mail className="w-4 h-4 text-slate-400" />
                        <div>
                          <p className="text-xs text-slate-500">Email</p>
                          <p className="text-sm">{member.email || '-'}</p>
                        </div>
                      </div>
                      <Separator />
                      <div className="flex items-center gap-3 py-2">
                        <Smartphone className="w-4 h-4 text-slate-400" />
                        <div>
                          <p className="text-xs text-slate-500">Mobile</p>
                          <p className="text-sm">{member.mobile || '-'}</p>
                        </div>
                      </div>
                      <Separator />
                      <div className="flex items-center gap-3 py-2">
                        <PhoneCall className="w-4 h-4 text-slate-400" />
                        <div>
                          <p className="text-xs text-slate-500">Landline</p>
                          <p className="text-sm">{member.landline || '-'}</p>
                        </div>
                      </div>
                      <Separator />
                      <div className="flex items-center gap-3 py-2">
                        <Briefcase className="w-4 h-4 text-slate-400" />
                        <div>
                          <p className="text-xs text-slate-500">Job Title</p>
                          <p className="text-sm">{member.job_title || '-'}</p>
                        </div>
                      </div>
                      {!isFeatureExcluded('crm.members.password_reset') && (
                        <>
                          <Separator />
                          <div className="pt-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={handleGenerateResetLink}
                              disabled={isGeneratingResetLink}
                              className="w-full"
                              data-testid="button-generate-reset-link"
                            >
                              {isGeneratingResetLink ? (
                                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                              ) : (
                                <Key className="w-4 h-4 mr-2" />
                              )}
                              Generate Reset Password Link
                            </Button>
                          </div>
                        </>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>

              <div className="space-y-6">
                <Card>
                  <CardHeader className="py-3">
                    <CardTitle className="text-base flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-blue-600" />
                      Organisation
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="py-3">
                    {isEditing ? (
                      <div className="space-y-2">
                        <Label>Organisation</Label>
                        {isOrgLocked ? (
                          <div
                            className="flex items-center gap-2 h-10 px-3 rounded-md border border-slate-200 bg-slate-50 text-sm text-slate-700"
                            data-testid="locked-member-org"
                          >
                            <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
                            <span className="truncate">
                              {organizations.find(o => o.id === formData.organization_id)?.name || 'Selected organisation'}
                            </span>
                          </div>
                        ) : (
                          <OrganisationCombobox
                            organizations={organizations}
                            value={formData.organization_id || ''}
                            onChange={(v) => setFormData(prev => ({ ...prev, organization_id: v }))}
                          />
                        )}
                      </div>
                    ) : org ? (
                      <div className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center">
                          <Building2 className="w-4 h-4 text-blue-600" />
                        </div>
                        <div>
                          <p className="font-medium text-slate-900 text-sm">{org.name}</p>
                          {org.website_url && (
                            <a 
                              href={org.website_url} 
                              target="_blank" 
                              rel="noopener noreferrer"
                              className="text-xs text-blue-600 hover:underline flex items-center gap-1"
                            >
                              <Globe className="w-3 h-3" />
                              {org.website_url}
                            </a>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-slate-500">No organisation assigned</p>
                    )}
                  </CardContent>
                </Card>

                {!isNew && (
                  <Card>
                    <CardHeader className="py-3">
                      <CardTitle className="text-base flex items-center gap-2">
                        <FolderTree className="w-4 h-4 text-blue-600" />
                        Departments
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="py-3">
                      {memberDepartments.length > 0 ? (
                        <div className="flex flex-wrap gap-2" data-testid="member-departments">
                          {memberDepartments.map((department) => (
                            <Badge key={department.id || department.name} variant="secondary">
                              {department.name}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-slate-500">No departments assigned</p>
                      )}
                    </CardContent>
                  </Card>
                )}

                {/* Group card: derived from org when member has one, manual selector otherwise */}
                <Card>
                  <CardHeader className="py-3">
                    <CardTitle className="text-base flex items-center gap-2">
                      <Users className="w-4 h-4 text-green-600" />
                      Group
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="py-3">
                    {(() => {
                      // Derive purely from formData so the card follows in-progress edits:
                      // clearing the org reveals the manual selector; changing org shows
                      // the new org's group immediately without waiting for a save.
                      const hasOrg = !!formData.organization_id;
                      const selectedOrgForGroup = organizations.find(o => o.id === formData.organization_id);
                      const derivedGroupId = hasOrg
                        ? (selectedOrgForGroup?.organization_group_id || null)
                        : (isEditing ? (formData.organization_group_id || null) : (member?.organization_group_id || null));
                      const displayedGroup = orgGroups.find(g => g.id === derivedGroupId);

                      if (hasOrg) {
                        return displayedGroup ? (
                          <div>
                            <p className="text-sm font-medium">{displayedGroup.name}</p>
                            <p className="text-xs text-slate-500 mt-0.5">Derived from organisation</p>
                          </div>
                        ) : (
                          <p className="text-sm text-slate-500">No group (via organisation)</p>
                        );
                      }
                      if (isEditing) {
                        return (
                          <div className="space-y-2">
                            <Label>Group</Label>
                            <Select
                              value={formData.organization_group_id || '__none__'}
                              onValueChange={(v) => setFormData(prev => ({ ...prev, organization_group_id: v === '__none__' ? '' : v }))}
                            >
                              <SelectTrigger data-testid="select-member-group">
                                <SelectValue placeholder="Select group" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none__">No Group</SelectItem>
                                {orgGroups.map(g => (
                                  <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        );
                      }
                      return displayedGroup ? (
                        <p className="text-sm font-medium">{displayedGroup.name}</p>
                      ) : (
                        <p className="text-sm text-slate-500">No group</p>
                      );
                    })()}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="py-3">
                    <CardTitle className="text-base flex items-center gap-2">
                      <Shield className="w-4 h-4 text-purple-600" />
                      Membership
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="py-3 space-y-3">
                    {!isNew && (
                      <>
                        <div className="flex items-center gap-3">
                          <CalendarDays className="w-4 h-4 text-slate-400" />
                          <div>
                            <p className="text-xs text-slate-500">Member Since</p>
                            <p className="text-sm font-medium">
                              {member.created_on ? formatDate(member.created_on) : '-'}
                            </p>
                          </div>
                        </div>
                        <Separator />
                        <MemberMembershipOverview memberId={member.id} />
                        <Separator />
                        <div className="flex items-center gap-3">
                          <Shield className="w-4 h-4 text-slate-400" />
                          <div>
                            <p className="text-xs text-slate-500">Role</p>
                            <div className="flex flex-wrap gap-1 mt-1">
                              {member.role_id ? (
                                <RoleBadge
                                  role={roles.find(r => r.id === member.role_id)}
                                  name={getRoleName(member.role_id)}
                                  className="text-xs"
                                />
                              ) : (
                                <span className="text-sm text-slate-500">No role assigned</span>
                              )}
                            </div>
                            {member.role_effective_from && (
                              <p className="text-xs text-slate-500 mt-1">
                                Effective from: {formatDate(member.role_effective_from)}
                              </p>
                            )}
                          </div>
                        </div>
                        <Separator />
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <LogIn className="w-4 h-4 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500">Login Enabled</p>
                              <p className="text-sm font-medium">
                                {isEditing ? (formData.login_enabled ? 'Yes' : 'No') : (member.login_enabled !== false ? 'Yes' : 'No')}
                              </p>
                            </div>
                          </div>
                          {isEditing && (
                            <Switch
                              checked={formData.login_enabled}
                              onCheckedChange={(checked) => setFormData(prev => ({ ...prev, login_enabled: checked }))}
                              data-testid="switch-login-enabled"
                            />
                          )}
                        </div>
                        <Separator />
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <Users className="w-4 h-4 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500">Show in Directory</p>
                              <p className="text-sm font-medium">
                                {isEditing ? (formData.show_in_directory ? 'Yes' : 'No') : (member.show_in_directory !== false ? 'Yes' : 'No')}
                              </p>
                            </div>
                          </div>
                          {isEditing && (
                            <Switch
                              checked={formData.show_in_directory}
                              onCheckedChange={(checked) => setFormData(prev => ({ ...prev, show_in_directory: checked }))}
                              data-testid="switch-show-in-directory"
                            />
                          )}
                        </div>
                        {org?.guest_access_enabled && (
                          <>
                            <Separator />
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 flex-1">
                                <CalendarDays className="w-4 h-4 text-slate-400" />
                                <div className="flex-1">
                                  <p className="text-xs text-slate-500">Expiry Date</p>
                                  {isEditing ? (
                                    <div className="flex items-center gap-2 mt-1">
                                      <Input
                                        type="date"
                                        value={formData.guest_expires_at || ''}
                                        onChange={(e) => setFormData(prev => ({ ...prev, guest_expires_at: e.target.value }))}
                                        className="h-8 w-40 text-sm"
                                        data-testid="input-guest-expiry-date"
                                      />
                                      {formData.guest_expires_at && (
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          className="h-8 px-2 text-xs"
                                          onClick={() => setFormData(prev => ({ ...prev, guest_expires_at: '' }))}
                                          data-testid="button-clear-guest-expiry"
                                        >
                                          Clear
                                        </Button>
                                      )}
                                    </div>
                                  ) : (
                                    <p className="text-sm font-medium" data-testid="text-guest-expiry-date">
                                      {member.guest_expires_at ? formatDate(member.guest_expires_at) : 'No expiry'}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </div>
                          </>
                        )}
                      </>
                    )}
                    {isNew && (
                      <p className="text-sm text-slate-500">Membership details will be shown after creation</p>
                    )}
                  </CardContent>
                </Card>

                {/* Communication Preferences Card */}
                <Card>
                  <CardHeader className="py-3">
                    <CardTitle className="text-base flex items-center gap-2">
                      <Mail className="w-4 h-4 text-blue-600" />
                      Communication Preferences
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="py-3">
                    {isNew ? (
                      <p className="text-sm text-slate-500">Save the member first to manage communication preferences.</p>
                    ) : communicationCategoriesLoading ? (
                      <div className="flex items-center justify-center py-4">
                        <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                      </div>
                    ) : availableCommCategories.length === 0 ? (
                      <p className="text-sm text-slate-500">No communication categories available for this member's role.</p>
                    ) : (() => {
                      const isOptedOutAll = communicationPreferenceData?.optedOutAll === true;
                      return (
                        <>
                          {isOptedOutAll && (
                            <div className="flex items-center gap-2 p-2 bg-red-50 border border-red-200 rounded-lg text-red-700 text-xs mb-2" data-testid="overview-opt-out-warning">
                              <span>Opted out of all communications</span>
                            </div>
                          )}
                          <div className={`space-y-2 ${isOptedOutAll ? 'opacity-50' : ''}`}>
                            {availableCommCategories.map((category) => {
                              const isSubscribed = isOptedOutAll ? false : category.isSubscribed === true;

                              return (
                                <div
                                  key={category.id}
                                  className="flex items-center justify-between py-2"
                                  data-testid={`overview-comm-category-${category.id}`}
                                >
                                  <div className="flex items-center gap-3">
                                    <Mail className="w-4 h-4 text-slate-400" />
                                    <div>
                                      <p className="text-sm font-medium text-slate-900">{category.name}</p>
                                      {category.description && (
                                        <p className="text-xs text-slate-500">{category.description}</p>
                                      )}
                                    </div>
                                  </div>
                                  {isEditing ? (
                                    <Switch
                                      checked={isSubscribed}
                                      onCheckedChange={(checked) => handleCommunicationToggle(category.id, checked)}
                                      disabled={updatingCommPrefs.has(category.id) || isOptedOutAll}
                                      data-testid={`overview-switch-comm-${category.id}`}
                                    />
                                  ) : (
                                    <Badge variant={isSubscribed ? "default" : "secondary"} className="text-xs">
                                      {isSubscribed ? 'Subscribed' : 'Unsubscribed'}
                                    </Badge>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </>
                      );
                    })()}
                  </CardContent>
                </Card>

                {!isNew && (
                  <Card>
                    <CardHeader className="py-3">
                      <CardTitle className="text-base flex items-center gap-2">
                        <Tag className="w-4 h-4 text-blue-600" />
                        Tags
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="py-3">
                      <CrmTagInput
                        tags={member?.tags || []}
                        entityType="member"
                        onChange={async (newTags) => {
                          try {
                            await base44.entities.Member.update(member.id, { tags: newTags });
                            queryClient.invalidateQueries({ queryKey: ['members-paginated'] });
                            queryClient.invalidateQueries({ queryKey: ['member-direct', member.id] });
                            queryClient.invalidateQueries({ queryKey: ['admin-members-tags'] });
                          } catch (err) {
                            toast.error('Failed to update tags: ' + err.message);
                          }
                        }}
                      />
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>

            {(isEditing || member?.biography) && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Biography</CardTitle>
                </CardHeader>
                <CardContent>
                  {isEditing ? (
                    <Textarea
                      value={formData.biography}
                      onChange={(e) => setFormData(prev => ({ ...prev, biography: e.target.value }))}
                      rows={4}
                      data-testid="textarea-member-biography"
                    />
                  ) : (
                    <p className="text-sm text-slate-600 whitespace-pre-wrap">{member.biography}</p>
                  )}
                </CardContent>
              </Card>
            )}

            {memberCustomFields.filter(f => {
              const ft = f.field_type || '';
              return !ft.startsWith('category') && ft !== 'resource_categories' && ft !== 'multiselect';
            }).length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Custom Fields</CardTitle>
                </CardHeader>
                <CardContent>
                  {valuesLoading && !isNew ? (
                    <div className="flex items-center justify-center py-4">
                      <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                    </div>
                  ) : isEditing ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {memberCustomFields.filter(f => {
                        const ft = f.field_type || '';
                        return !ft.startsWith('category') && ft !== 'resource_categories' && ft !== 'multiselect';
                      }).map(field => {
                        const value = customFieldValues[field.id] ?? '';
                        
                        const handleCustomFieldChange = (fieldId, newValue) => {
                          setCustomFieldValues(prev => ({
                            ...prev,
                            [fieldId]: newValue
                          }));
                        };
                        
                        if (field.field_type === 'file') {
                          return (
                            <div key={field.id} className="space-y-2 md:col-span-2">
                              <Label>{field.label}</Label>
                              <CustomFieldFileUpload
                                fieldId={field.id}
                                value={value}
                                onChange={(newValue) => handleCustomFieldChange(field.id, newValue)}
                                allowedTypes={field.allowed_file_types}
                                publicAccess={field.public_access}
                              />
                            </div>
                          );
                        } else if (field.field_type === 'dropdown' || field.field_type === 'picklist') {
                          const options = field.options || [];
                          return (
                            <div key={field.id} className="space-y-2">
                              <Label>{field.label}</Label>
                              <Select
                                value={value || '__none__'}
                                onValueChange={(v) => handleCustomFieldChange(field.id, v === '__none__' ? '' : v)}
                              >
                                <SelectTrigger data-testid={`select-custom-field-${field.id}`}>
                                  <SelectValue placeholder={`Select ${field.label}`} />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="__none__">None</SelectItem>
                                  {options.filter(opt => opt).map((opt, idx) => {
                                    const optValue = typeof opt === 'object' ? opt.value : opt;
                                    const optLabel = typeof opt === 'object' ? (opt.label || opt.value) : opt;
                                    return (
                                      <SelectItem key={optValue || idx} value={optValue}>{optLabel}</SelectItem>
                                    );
                                  })}
                                </SelectContent>
                              </Select>
                            </div>
                          );
                        } else if (field.field_type === 'boolean' || field.field_type === 'checkbox') {
                          return (
                            <div key={field.id} className="flex items-center gap-2 pt-6">
                              <Checkbox
                                id={`custom-field-${field.id}`}
                                checked={value === 'true' || value === true}
                                onCheckedChange={(checked) => handleCustomFieldChange(field.id, checked ? 'true' : 'false')}
                                data-testid={`checkbox-custom-field-${field.id}`}
                              />
                              <Label htmlFor={`custom-field-${field.id}`}>{field.label}</Label>
                            </div>
                          );
                        } else if (field.field_type === 'textarea' || field.field_type === 'long_text') {
                          const taCharCount = (value || '').length;
                          const taMaxLen = field.max_length;
                          const taMinLen = field.min_length;
                          const taOverLimit = taMaxLen && taCharCount > taMaxLen;
                          const taUnderLimit = taMinLen && taCharCount > 0 && taCharCount < taMinLen;
                          return (
                            <div key={field.id} className="space-y-1 md:col-span-2">
                              <Label>{field.label}</Label>
                              <Textarea
                                value={value}
                                onChange={(e) => handleCustomFieldChange(field.id, e.target.value)}
                                rows={3}
                                maxLength={taMaxLen || undefined}
                                className={taOverLimit ? 'border-red-500 focus-visible:ring-red-500' : ''}
                                data-testid={`textarea-custom-field-${field.id}`}
                              />
                              {(taMaxLen || taMinLen) && (
                                <div className="flex justify-between text-xs">
                                  {taMinLen ? (
                                    <span className={taUnderLimit ? 'text-red-500 font-medium' : 'text-slate-400'}>
                                      Min: {taMinLen} characters
                                    </span>
                                  ) : <span />}
                                  {taMaxLen ? (
                                    <span className={taOverLimit ? 'text-red-500 font-medium' : 'text-slate-400'}>
                                      {taCharCount} / {taMaxLen}
                                    </span>
                                  ) : null}
                                </div>
                              )}
                            </div>
                          );
                        } else if (field.field_type === 'date') {
                          return (
                            <div key={field.id} className="space-y-2">
                              <Label>{field.label}</Label>
                              <Input
                                type="date"
                                value={value}
                                onChange={(e) => handleCustomFieldChange(field.id, e.target.value)}
                                data-testid={`input-custom-field-${field.id}`}
                              />
                            </div>
                          );
                        } else if (field.field_type === 'number') {
                          return (
                            <div key={field.id} className="space-y-2">
                              <Label>{field.label}</Label>
                              <Input
                                type="number"
                                value={value}
                                onChange={(e) => handleCustomFieldChange(field.id, e.target.value)}
                                data-testid={`input-custom-field-${field.id}`}
                              />
                            </div>
                          );
                        } else {
                          return (
                            <div key={field.id} className="space-y-2">
                              <Label>{field.label}</Label>
                              <Input
                                type={field.field_type === 'email' ? 'email' : field.field_type === 'url' ? 'url' : 'text'}
                                value={value}
                                onChange={(e) => handleCustomFieldChange(field.id, e.target.value)}
                                placeholder={field.placeholder || ''}
                                data-testid={`input-custom-field-${field.id}`}
                              />
                            </div>
                          );
                        }
                      })}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {memberCustomFields.filter(f => {
                        const ft = f.field_type || '';
                        return !ft.startsWith('category') && ft !== 'resource_categories' && ft !== 'multiselect';
                      }).map(field => {
                        const value = customFieldValues[field.id];
                        let displayValue;
                        
                        if (field.field_type === 'file') {
                          displayValue = <CustomFieldFileDisplay value={value} fieldId={`member-view-${field.id}`} />;
                        } else if (field.field_type === 'date') {
                          displayValue = formatDate(value);
                        } else if (field.field_type === 'email' && value) {
                          displayValue = <a href={`mailto:${value}`} className="text-blue-600 hover:underline">{value}</a>;
                        } else if (field.field_type === 'url' && value) {
                          displayValue = <a href={value} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline flex items-center gap-1">{value} <ExternalLink className="w-3 h-3" /></a>;
                        } else if (field.field_type === 'boolean' || field.field_type === 'checkbox') {
                          displayValue = value === 'true' || value === true ? 'Yes' : 'No';
                        } else if ((field.field_type === 'dropdown' || field.field_type === 'picklist') && value) {
                          // For dropdowns, find the label from options if value is stored
                          const options = field.options || [];
                          const matchedOpt = options.find(opt => 
                            (typeof opt === 'object' ? opt.value : opt) === value
                          );
                          displayValue = matchedOpt 
                            ? (typeof matchedOpt === 'object' ? matchedOpt.label || matchedOpt.value : matchedOpt)
                            : value;
                        } else {
                          displayValue = typeof value === 'object' ? JSON.stringify(value) : (value || '-');
                        }
                        
                        return (
                          <div key={field.id} className="space-y-1">
                            <p className="text-xs text-slate-500">{field.label}</p>
                            {field.field_type === 'file' ? displayValue : <p className="text-sm">{displayValue}</p>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="activity" className="space-y-6">
            {!isNew && member.created_on && (
              <Card>
                <CardContent className="py-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-purple-100 flex items-center justify-center">
                      <CalendarDays className="w-5 h-5 text-purple-600" />
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">Member Since</p>
                      <p className="font-medium text-sm" data-testid="text-member-created-date">
                        {formatDate(member.created_on)}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
            <MemberActivityTimeline
              memberId={member?.id}
              activeTenantId={memberInfo?.tenant_id || memberInfo?.tenantId || null}
              memberEmail={member?.email}
              enabled={activeTab === 'activity'}
              title="Activity Timeline"
              emptyText="No activity found"
              emptyTestId="text-no-bookings"
            />

            {/* Outlook Email History */}
            {member.id && (
              <MemberEmails 
                memberId={member.id}
                memberEmail={member.email}
                memberName={`${member.first_name || ''} ${member.last_name || ''}`.trim() || member.email}
              />
            )}
          </TabsContent>

          {!isNew && member?.id && (
            <TabsContent value="learning" className="space-y-6">
              <MemberLearningTab
                memberId={member.id}
                enabled={activeTab === 'learning'}
                canMark={isAdmin || (isFeatureExcluded && !isFeatureExcluded('learning.assessments.mark'))}
              />
            </TabsContent>
          )}

          <TabsContent value="roles" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Shield className="w-5 h-5 text-blue-600" />
                  Assigned Roles
                </CardTitle>
              </CardHeader>
              <CardContent>
                {isEditing ? (
                  <div className="space-y-3">
                    {filteredRoles.map(role => (
                      <div 
                        key={role.id} 
                        className="flex items-center gap-3 p-3 bg-slate-50 rounded-lg cursor-pointer"
                        onClick={() => setSelectedRoleId(role.id)}
                      >
                        <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                          selectedRoleId === role.id ? 'border-blue-600 bg-blue-600' : 'border-slate-300'
                        }`}>
                          {selectedRoleId === role.id && (
                            <div className="w-2 h-2 bg-white rounded-full" />
                          )}
                        </div>
                        <Label className="flex-1 cursor-pointer">
                          <p className="font-medium text-sm">{role.name}</p>
                          {role.description && (
                            <p className="text-xs text-slate-500">{role.description}</p>
                          )}
                        </Label>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {!member.role_id ? (
                      <p className="text-sm text-slate-500">No role assigned</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <RoleBadge
                          role={roles.find(r => r.id === member.role_id)}
                          name={getRoleName(member.role_id)}
                          className="text-sm"
                        />
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Users className="w-5 h-5 text-blue-600" />
                  Group Roles
                </CardTitle>
              </CardHeader>
              <CardContent>
                {groupAssignmentsLoading ? (
                  <div className="flex items-center gap-2 text-sm text-slate-500" data-testid="status-group-roles-loading">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Loading group roles…
                  </div>
                ) : groupAssignments.length === 0 ? (
                  <p className="text-sm text-slate-500" data-testid="text-group-roles-empty">
                    This member holds no group role assignments.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {groupAssignments.map(assignment => {
                      const groupName = groupNameById.get(assignment.group_id) || 'Group';
                      const length = formatTermLength(assignment);
                      const termNumber = Number(assignment.term_number);
                      const maxTerms = Number(assignment.max_terms);
                      const hasTermNumber = Number.isFinite(termNumber) && termNumber > 0;
                      const hasMaxTerms = Number.isFinite(maxTerms) && maxTerms > 0;
                      const start = formatGroupTermDate(assignment.term_start_date);
                      const end = formatGroupTermDate(assignment.term_end_date);
                      let termLabel = null;
                      if (hasTermNumber && hasMaxTerms) termLabel = `Term ${termNumber} of ${maxTerms}`;
                      else if (hasTermNumber) termLabel = `Term ${termNumber}`;
                      const hasAnyTerm = Boolean(length || hasTermNumber || start || end);
                      return (
                        <div
                          key={assignment.id}
                          className="p-3 bg-slate-50 rounded-lg"
                          data-testid={`card-group-role-${assignment.id}`}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium text-sm" data-testid={`text-group-role-name-${assignment.id}`}>
                              {groupName}
                            </p>
                            {assignment.group_role && (
                              <Badge variant="secondary" className="text-xs">
                                {assignment.group_role}
                              </Badge>
                            )}
                            {assignment.is_group_admin === true && (
                              <Badge variant="outline" className="text-xs" data-testid={`badge-group-admin-${assignment.id}`}>
                                Group admin
                              </Badge>
                            )}
                          </div>
                          {hasAnyTerm && (
                            <div className="mt-1 text-xs text-slate-500 space-y-0.5" data-testid={`text-group-role-term-${assignment.id}`}>
                              {termLabel && <div>{termLabel}{length ? ` · ${length}` : ''}</div>}
                              {!termLabel && length && <div>{length}</div>}
                              {(start || end) && (
                                <div>
                                  {start || '—'}
                                  {' – '}
                                  {end || '—'}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="categories" className="space-y-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-4">
                <CardTitle className="text-lg flex items-center gap-2">
                  <FolderTree className="w-5 h-5 text-blue-600" />
                  Category Preferences
                </CardTitle>
                {!isNew && member?.id && (
                  <Button 
                    size="sm" 
                    onClick={handleSaveCategories} 
                    disabled={isSavingCategories || categoriesLoading || selectionsLoading}
                    data-testid="button-save-categories"
                  >
                    {isSavingCategories ? (
                      <Loader2 className="w-4 h-4 animate-spin mr-1" />
                    ) : (
                      <Save className="w-4 h-4 mr-1" />
                    )}
                    Save Categories
                  </Button>
                )}
              </CardHeader>
              <CardContent>
                {(categoriesLoading || selectionsLoading) ? (
                  <div className="space-y-3">
                    {[1, 2, 3].map(i => (
                      <div key={i} className="border border-slate-200 rounded-lg p-3 animate-pulse">
                        <div className="flex items-center gap-2">
                          <div className="w-4 h-4 bg-slate-200 rounded" />
                          <div className="h-4 bg-slate-200 rounded w-32" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : resourceCategories.length === 0 ? (
                  <p className="text-sm text-slate-500 text-center py-8">No categories available</p>
                ) : (() => {
                  // Separate categories with subcategories from flat categories
                  const categoriesWithSubcats = resourceCategories.filter(c => 
                    c.subcategories && Array.isArray(c.subcategories) && c.subcategories.length > 0
                  );
                  const flatCategories = resourceCategories.filter(c => 
                    !c.subcategories || !Array.isArray(c.subcategories) || c.subcategories.length === 0
                  );
                  
                  return (
                    <div className="space-y-6">
                      <p className="text-sm text-slate-600">
                        Select the categories that interest this member. These preferences help personalize content recommendations.
                      </p>
                      
                      {/* Flat categories (no subcategories) - display as selectable grid */}
                      {flatCategories.length > 0 && (
                        <div className="space-y-3">
                          <h3 className="font-semibold text-slate-900 flex items-center gap-2">
                            <FolderTree className="w-4 h-4 text-slate-500" />
                            Categories
                          </h3>
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                            {flatCategories.map(category => {
                              const isSelected = isSubcategorySelected(category.id, null);
                              return (
                                <div 
                                  key={category.id} 
                                  className={`border rounded-lg p-3 cursor-pointer transition-colors ${
                                    isSelected 
                                      ? 'border-blue-500 bg-blue-50' 
                                      : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                                  }`}
                                  onClick={() => toggleSubcategory(category.id, null)}
                                  data-testid={`category-card-${category.id}`}
                                >
                                  <div className="flex items-start gap-3">
                                    <Checkbox
                                      id={`cat-${category.id}`}
                                      checked={isSelected}
                                      onCheckedChange={() => toggleSubcategory(category.id, null)}
                                      data-testid={`checkbox-category-${category.id}`}
                                    />
                                    <div className="flex-1 min-w-0">
                                      <Label 
                                        htmlFor={`cat-${category.id}`} 
                                        className="font-medium text-sm cursor-pointer text-slate-900"
                                      >
                                        {category.name}
                                      </Label>
                                      {category.description && (
                                        <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                                          {category.description}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                      
                      {/* Categories with subcategories - display as headers with selectable children */}
                      {categoriesWithSubcats.map(category => {
                        const selectedCount = (category.subcategories || []).filter(subName => 
                          isSubcategorySelected(category.id, subName)
                        ).length;
                        
                        return (
                          <div key={category.id} className="space-y-3">
                            <div className="flex items-center justify-between">
                              <h3 className="font-semibold text-slate-900 flex items-center gap-2">
                                <FolderTree className="w-4 h-4 text-slate-500" />
                                {category.name}
                              </h3>
                              {selectedCount > 0 && (
                                <Badge variant="secondary" className="text-xs">
                                  {selectedCount} selected
                                </Badge>
                              )}
                            </div>
                            {category.description && (
                              <p className="text-xs text-slate-500 -mt-1">{category.description}</p>
                            )}
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                              {(category.subcategories || []).map((subcatName, idx) => {
                                const isSelected = isSubcategorySelected(category.id, subcatName);
                                const uniqueKey = `${category.id}-${subcatName}`;
                                return (
                                  <div 
                                    key={uniqueKey} 
                                    className={`border rounded-lg p-3 cursor-pointer transition-colors ${
                                      isSelected 
                                        ? 'border-blue-500 bg-blue-50' 
                                        : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                                    }`}
                                    onClick={() => toggleSubcategory(category.id, subcatName)}
                                    data-testid={`subcategory-card-${category.id}-${idx}`}
                                  >
                                    <div className="flex items-start gap-3">
                                      <Checkbox
                                        id={`subcat-${uniqueKey}`}
                                        checked={isSelected}
                                        onCheckedChange={() => toggleSubcategory(category.id, subcatName)}
                                        data-testid={`checkbox-subcategory-${category.id}-${idx}`}
                                      />
                                      <div className="flex-1 min-w-0">
                                        <Label 
                                          htmlFor={`subcat-${uniqueKey}`} 
                                          className="font-medium text-sm cursor-pointer text-slate-900"
                                        >
                                          {subcatName}
                                        </Label>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                      
                      {selectedSubcategories.length > 0 && (
                        <div className="mt-4 pt-4 border-t border-slate-200">
                          <p className="text-sm text-slate-600">
                            <span className="font-medium">{selectedSubcategories.length}</span> {selectedSubcategories.length === 1 ? 'item' : 'items'} selected
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </CardContent>
            </Card>
          </TabsContent>

          {balancesPreference.visible && <TabsContent value="balances" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Trophy className="w-5 h-5 text-warning" />
                  Engagement Opening Balances
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-slate-600 mb-6">
                  Set opening balances for engagement metrics. These values will be added to the calculated totals in the Team Engagement Report.
                </p>
                
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  <div className="space-y-2">
                    <Label htmlFor="balance-events">Events Attended</Label>
                    <Input
                      id="balance-events"
                      type="number"
                      min="0"
                      value={openingBalances.eventsAttended}
                      onChange={(e) => setOpeningBalances(prev => ({ 
                        ...prev, 
                        eventsAttended: parseInt(e.target.value) || 0 
                      }))}
                      data-testid="input-balance-events"
                    />
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="balance-articles">Articles Published</Label>
                    <Input
                      id="balance-articles"
                      type="number"
                      min="0"
                      value={openingBalances.articlesPublished}
                      onChange={(e) => setOpeningBalances(prev => ({ 
                        ...prev, 
                        articlesPublished: parseInt(e.target.value) || 0 
                      }))}
                      data-testid="input-balance-articles"
                    />
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="balance-jobs">Jobs Posted</Label>
                    <Input
                      id="balance-jobs"
                      type="number"
                      min="0"
                      value={openingBalances.jobsPosted}
                      onChange={(e) => setOpeningBalances(prev => ({ 
                        ...prev, 
                        jobsPosted: parseInt(e.target.value) || 0 
                      }))}
                      data-testid="input-balance-jobs"
                    />
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="balance-awards">Awards (Online + Offline)</Label>
                    <Input
                      id="balance-awards"
                      type="number"
                      min="0"
                      value={openingBalances.awards}
                      onChange={(e) => setOpeningBalances(prev => ({ 
                        ...prev, 
                        awards: parseInt(e.target.value) || 0 
                      }))}
                      data-testid="input-balance-awards"
                    />
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="balance-engagement">Engagement Awards</Label>
                    <Input
                      id="balance-engagement"
                      type="number"
                      min="0"
                      value={openingBalances.engagementAwards}
                      onChange={(e) => setOpeningBalances(prev => ({ 
                        ...prev, 
                        engagementAwards: parseInt(e.target.value) || 0 
                      }))}
                      data-testid="input-balance-engagement"
                    />
                  </div>
                </div>
                
                <div className="mt-6 pt-4 border-t border-slate-200">
                  <Button 
                    onClick={handleSaveOpeningBalances}
                    disabled={isSavingBalances || isNew}
                    data-testid="button-save-balances"
                  >
                    {isSavingBalances ? (
                      <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4 mr-1" />
                    )}
                    Save Opening Balances
                  </Button>
                  {isNew && (
                    <p className="text-sm text-slate-500 mt-2">
                      Save the member first before setting opening balances.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          }
          <TabsContent value="notes" className="space-y-6">
            <MemberDocumentUpload key={member.id} memberId={member.id} />
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <StickyNote className="w-5 h-5 text-blue-600" />
                  Member Notes
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-3">
                  <Textarea
                    placeholder="Add a note..."
                    value={newNoteContent}
                    onChange={(e) => setNewNoteContent(e.target.value)}
                    className="min-h-[100px]"
                    data-testid="input-new-member-note"
                  />
                  <div className="flex justify-end">
                    <Button
                      onClick={() => createNoteMutation.mutate({ content: newNoteContent })}
                      disabled={!newNoteContent.trim() || createNoteMutation.isPending}
                      data-testid="button-add-member-note"
                    >
                      {createNoteMutation.isPending ? (
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      ) : (
                        <Plus className="w-4 h-4 mr-2" />
                      )}
                      Add Note
                    </Button>
                  </div>
                </div>

                <Separator />

                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <Input
                    placeholder="Search notes by content or creator..."
                    value={noteSearchTerm}
                    onChange={(e) => {
                      setNoteSearchTerm(e.target.value);
                      setNotesPage(1);
                    }}
                    className="pl-10"
                    data-testid="input-search-member-notes"
                  />
                </div>

                {(() => {
                  const searchLower = noteSearchTerm.toLowerCase();
                  const filteredNotes = memberNotes.filter(note => 
                    note.content?.toLowerCase().includes(searchLower) ||
                    note.author_name?.toLowerCase().includes(searchLower)
                  );
                  const totalPages = Math.max(1, Math.ceil(filteredNotes.length / notesPerPage));
                  const clampedPage = Math.min(notesPage, totalPages);
                  if (clampedPage !== notesPage && filteredNotes.length > 0) {
                    setTimeout(() => setNotesPage(clampedPage), 0);
                  }
                  const paginatedNotes = filteredNotes.slice(
                    (clampedPage - 1) * notesPerPage,
                    clampedPage * notesPerPage
                  );

                  if (notesLoading) {
                    return (
                      <div className="flex items-center justify-center py-12">
                        <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                      </div>
                    );
                  }

                  if (memberNotes.length === 0) {
                    return (
                      <div className="text-center py-12 text-slate-500">
                        <MessageSquare className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                        <p>No notes yet</p>
                        <p className="text-sm text-slate-400 mt-1">Add a note above to get started</p>
                      </div>
                    );
                  }

                  if (filteredNotes.length === 0) {
                    return (
                      <div className="text-center py-12 text-slate-500">
                        <Search className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                        <p>No notes match your search</p>
                        <p className="text-sm text-slate-400 mt-1">Try a different search term</p>
                      </div>
                    );
                  }

                  return (
                    <>
                      <div className="space-y-4">
                        {paginatedNotes.map(note => (
                          <div key={note.id} className="p-4 bg-slate-50 dark:bg-slate-800 rounded-lg space-y-3" data-testid={`member-note-${note.id}`}>
                            {editingNoteId === note.id ? (
                              <div className="space-y-3">
                                <Textarea
                                  value={editingNoteContent}
                                  onChange={(e) => setEditingNoteContent(e.target.value)}
                                  className="min-h-[80px]"
                                  data-testid={`input-edit-member-note-${note.id}`}
                                />
                                <div className="flex gap-2 justify-end">
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      setEditingNoteId(null);
                                      setEditingNoteContent('');
                                    }}
                                    data-testid={`button-cancel-edit-member-note-${note.id}`}
                                  >
                                    Cancel
                                  </Button>
                                  <Button
                                    size="sm"
                                    onClick={() => updateNoteMutation.mutate({ noteId: note.id, content: editingNoteContent })}
                                    disabled={!editingNoteContent.trim() || updateNoteMutation.isPending}
                                    data-testid={`button-save-member-note-${note.id}`}
                                  >
                                    {updateNoteMutation.isPending ? (
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                      'Save'
                                    )}
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <p className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap">{note.content}</p>
                                <MemberNoteDocuments memberId={member.id} note={note} />
                                <div className="flex items-center justify-between text-sm">
                                  <div className="flex items-center gap-2 text-slate-500">
                                    <User className="w-3 h-3" />
                                    <span>{note.author_name}</span>
                                    <span className="text-slate-300">|</span>
                                    <span>{note.created_at ? format(new Date(note.created_at), 'dd MMM yyyy, HH:mm') : ''}</span>
                                    {note.updated_at && note.updated_at !== note.created_at && (
                                      <span className="italic text-slate-400">(edited)</span>
                                    )}
                                  </div>
                                  <div className="flex gap-1">
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      onClick={() => {
                                        setEditingNoteId(note.id);
                                        setEditingNoteContent(note.content);
                                      }}
                                      data-testid={`button-edit-member-note-${note.id}`}
                                    >
                                      <Pencil className="w-4 h-4 text-slate-400 hover:text-blue-600" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      onClick={() => setNoteToDelete(note.id)}
                                      disabled={deleteNoteMutation.isPending}
                                      data-testid={`button-delete-member-note-${note.id}`}
                                    >
                                      <Trash2 className="w-4 h-4 text-slate-400 hover:text-red-600" />
                                    </Button>
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        ))}
                      </div>

                      {totalPages > 1 && (
                        <div className="flex items-center justify-between pt-4">
                          <p className="text-sm text-slate-500">
                            Showing {(clampedPage - 1) * notesPerPage + 1} - {Math.min(clampedPage * notesPerPage, filteredNotes.length)} of {filteredNotes.length} notes
                          </p>
                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setNotesPage(p => Math.max(1, p - 1))}
                              disabled={clampedPage === 1}
                              data-testid="button-member-notes-prev-page"
                            >
                              <ChevronLeft className="w-4 h-4" />
                            </Button>
                            <span className="text-sm text-slate-600">
                              Page {clampedPage} of {totalPages}
                            </span>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setNotesPage(p => Math.min(totalPages, p + 1))}
                              disabled={clampedPage === totalPages}
                              data-testid="button-member-notes-next-page"
                            >
                              <ChevronRight className="w-4 h-4" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="communications" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Mail className="w-5 h-5 text-blue-600" />
                  Communication Preferences
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {isNew ? (
                  <div className="text-center py-8 text-slate-500">
                    <Mail className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                    <p>Save the member first to manage communication preferences.</p>
                  </div>
                ) : (() => {
                  const isOptedOutAll = communicationPreferenceData?.optedOutAll === true;
                  return (
                    <>
                      <div
                        className={`flex items-center justify-between p-4 rounded-lg border ${isOptedOutAll ? 'bg-red-50 border-red-200' : 'bg-warning/10 border-warning/30'}`}
                        data-testid="comm-opt-out-all"
                      >
                        <div className="space-y-1">
                          <h4 className="font-medium text-slate-900 flex items-center gap-2">
                            Opt out of all communications
                          </h4>
                          <p className="text-sm text-slate-500">
                            {isOptedOutAll
                              ? "This member has opted out of all marketing communications"
                              : "Enable this to stop all marketing communications for this member"}
                          </p>
                        </div>
                        <Switch
                          checked={isOptedOutAll}
                          onCheckedChange={(checked) => handleOptOutAllToggle(checked)}
                          disabled={updatingOptOutAll}
                          data-testid="switch-opt-out-all"
                        />
                      </div>

                      {isOptedOutAll && (
                        <div
                          className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm"
                          data-testid="comm-opt-out-warning"
                        >
                          <span>This member has opted out of all communications. Turn off the toggle above to manage individual preferences.</span>
                        </div>
                      )}

                      {communicationCategoriesLoading ? (
                        <div className="flex items-center justify-center py-8">
                          <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                        </div>
                      ) : availableCommCategories.length === 0 ? (
                        <div className="text-center py-8 text-slate-500">
                          <Mail className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                          <p>No communication categories available for this member's role.</p>
                        </div>
                      ) : (
                        <div className={`space-y-4 ${isOptedOutAll ? 'opacity-50' : ''}`}>
                          {availableCommCategories.map((category) => {
                            const isSubscribed = isOptedOutAll ? false : category.isSubscribed === true;

                            return (
                              <div
                                key={category.id}
                                className="flex items-center justify-between p-4 bg-slate-50 rounded-lg border border-slate-200"
                                data-testid={`comm-category-${category.id}`}
                              >
                                <div className="space-y-1">
                                  <h4 className="font-medium text-slate-900">{category.name}</h4>
                                  {category.description && (
                                    <p className="text-sm text-slate-500">{category.description}</p>
                                  )}
                                </div>
                                <Switch
                                  checked={isSubscribed}
                                  onCheckedChange={(checked) => handleCommunicationToggle(category.id, checked)}
                                  disabled={updatingCommPrefs.has(category.id) || isOptedOutAll}
                                  data-testid={`switch-comm-${category.id}`}
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  );
                })()}
              </CardContent>
            </Card>
          </TabsContent>

          {shouldShowMemberMembershipTab({ member, isNew }) && (
            <TabsContent value="membership" className="space-y-6">
              <MemberMembershipTab memberId={member?.id} memberEmail={member?.email} />
            </TabsContent>
          )}
          {relationshipTabs.map(({ definition, side }) => (
            <TabsContent key={`${definition.id}-${side}`} value={relationshipTabValue(definition, side)} className="space-y-6">
              <RelatedRecordsPanel context={relatedRecords.context} record={member} definition={definition} side={side} showHeading={false} loadingOverlay />
            </TabsContent>
          ))}
          {!isNew && member?.id && activeTab.startsWith('relationship-')
            && !relationshipTabs.some(({ definition, side }) =>
              relationshipTabValue(definition, side) === activeTab)
            && (relatedRecords.data == null || relatedRecords.isFetching || relatedRecords.error) && (
            <div className="space-y-6" data-relationship-discovery>
              <RelatedRecordsDefinitionState query={relatedRecords} />
            </div>
          )}
        </Tabs>

        <AlertDialog open={!!noteToDelete} onOpenChange={(open) => !open && setNoteToDelete(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete Note</AlertDialogTitle>
              <AlertDialogDescription>
                Are you sure you want to delete this note? This action cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel data-testid="button-cancel-delete-member-note">Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  if (noteToDelete) {
                    deleteNoteMutation.mutate(noteToDelete);
                    setNoteToDelete(null);
                  }
                }}
                className="bg-red-600 hover:bg-red-700"
                data-testid="button-confirm-delete-member-note"
              >
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Dialog open={resetLinkDialogOpen} onOpenChange={setResetLinkDialogOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Key className="w-5 h-5 text-blue-600" />
                Password Reset Link
              </DialogTitle>
              <DialogDescription>
                Share this link with the member so they can reset their password. The link expires in 24 hours.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Input
                  value={generatedResetLink}
                  readOnly
                  className="flex-1 text-sm font-mono"
                  data-testid="input-reset-link"
                />
                <Button
                  variant="outline"
                  size="icon"
                  onClick={handleCopyResetLink}
                  data-testid="button-copy-reset-link"
                >
                  {resetLinkCopied ? (
                    <Check className="w-4 h-4 text-green-600" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </Button>
              </div>
              <p className="text-xs text-slate-500">
                Note: Generating a new link will invalidate any previous reset links for this member.
              </p>
            </div>
          </DialogContent>
        </Dialog>
        <WorkflowConfirmationModal
          open={showConfirmationModal}
          onOpenChange={setShowConfirmationModal}
          pendingWorkflows={pendingWorkflows}
          onConfirm={handleConfirmWorkflow}
          onSkip={handleSkipWorkflow}
          onSkipAll={handleSkipAllWorkflows}
        />
      </main>
    </div>
  );
}
