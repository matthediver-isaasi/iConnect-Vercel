import { useParams, Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { isValidUuid } from "../../../shared/uuid.js";
import { useState, useEffect, useMemo } from "react";
import { supabase } from "@/api/supabaseClient";
import { Loader2, ArrowLeft, User, Pencil, Save, X, Building2, Mail, Smartphone, PhoneCall, Briefcase, Shield, CalendarDays, LogIn, Users, Globe, ClipboardList, FolderTree, Trophy, Award, StickyNote, Plus, Search, MessageSquare, Trash2, ChevronLeft, ChevronRight, Key, Copy, Check, UserCheck, LayoutGrid, ChevronDown, ChevronUp, ExternalLink, AlertTriangle, Wallet, Settings2, Tag, Lock, ClipboardCheck, Eye, GitMerge, GraduationCap } from "lucide-react";
import MemberEmails from "@/components/MemberEmails";
import MemberMeetings from "@/components/meetings/MemberMeetings";
import { MemberDocumentUpload, MemberNoteDocuments } from "@/components/MemberNoteDocuments";
import MemberActivityTimeline from "@/components/MemberActivityTimeline";
import MemberMembershipTab from "@/components/MemberMembershipTab";
import MemberBadgesTab from "@/components/MemberBadgesTab";
import MemberRecordCpdContent from "@/components/MemberRecordCpdContent";
import MemberLearningTab from "@/components/MemberLearningTab";
import CrmTagInput from "@/components/crm/CrmTagInput";
import { Checkbox } from "@/components/ui/checkbox";
import { format } from "date-fns";
import { useMemberDetailLayout, mergeLayoutWithCustomFields, MEMBER_CORE_FIELDS } from "@/hooks/useMemberDetailLayout";
import { withoutInvoicingAddress, isInvoicingAddressField } from "@/lib/invoicingAddressFields";
import { useInvoicingAddress } from "@/hooks/useInvoicingAddress";
import InvoicingAddressField, { InvoicingAddressStatus } from "@/components/InvoicingAddressField";
import { CORE_FIELDS as ORG_CORE_FIELDS } from "@/hooks/useOrgDetailLayout";
import MemberDetailLayoutEditor from "@/components/MemberDetailLayoutEditor";
import { useMemberTerminology } from "@/contexts/MemberTerminologyContext";
import { useMemberFieldVisibilityRules, evaluateVisibilityRules } from "@/hooks/useMemberFieldVisibilityRules";
import MemberFieldVisibilityRulesEditor from "@/components/MemberFieldVisibilityRulesEditor";
import MemberMergeDialog from "@/components/MemberMergeDialog";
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { useZohoInboundUpdateNotifier } from "@/hooks/useZohoInboundUpdateNotifier";
import { useDateFormat } from "@/hooks/useDateFormat";
import { useWorkflowConfirmation } from "@/hooks/useWorkflowConfirmation";
import WorkflowConfirmationModal from "@/components/WorkflowConfirmationModal";
import { toast } from "sonner";
import { invalidateSubscriberInputs } from "@/lib/subscriptionCountState.mjs";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import MemberBounceWarning from "@/components/communications/MemberBounceWarning";
import MemberGraceWarning from "@/components/MemberGraceWarning";
import MemberMembershipOverview from "@/components/MemberMembershipOverview";
import { Badge } from "@/components/ui/badge";
import RoleBadge from "@/components/RoleBadge";
import MemberLoginStatusBadge from "@/components/MemberLoginStatusBadge";
import GuestAccessControl from "@/components/GuestAccessControl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { COUNTRIES } from "@/data/countries";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from "@/components/ui/command";
import { ChevronsUpDown } from "lucide-react";
import { listOrganizationsForAdmin } from '@/lib/adminOrgList';
import { normalizeMemberCategorySelections } from '@/lib/memberResourceCategories';
import { shouldShowMemberMembershipTab } from '@/lib/memberMembershipVisibility';
import { RelatedRecordsDefinitionState, RelatedRecordsPanel, useRelatedRecordDefinitions } from "@/pages/customObjects/RelatedRecordsPanel";
import { labelForSide, relationshipTabValue } from "@/pages/customObjects/relationshipHelpers";
import { memberRelationshipTabs } from "@/lib/memberRelationshipTabs";
import {
  fetchAdminMemberCommunicationPreferences,
  setAdminMemberCommunicationGlobalState,
} from "@/lib/memberCommunicationPreferences";
import {
  EMPTY_QUERY_LIST,
  memberTabFromSearch,
  preferenceValuesToState,
  preserveEqualState,
  searchForMemberTab,
} from "@/lib/memberDetailState.mjs";
import CustomFieldFileUpload, { CustomFieldFileDisplay } from "@/components/CustomFieldFileUpload";
import { normalizeMemberLanding } from "@shared/memberLanding.js";
import { useMemberBalancesVisibility } from '@/hooks/useMemberBalancesVisibility';

// Stable empty-array fallback for disabled/unloaded queries. Using an inline
// `= []` destructure default creates a NEW array identity on every render,
// which re-triggers any useEffect depending on it; combined with a setState
// of a fresh object inside that effect this caused an infinite re-render loop
// (org-less members: the org-pref-values query is disabled, so its data stays
// undefined forever) that starved React Router's navigation transitions —
// the URL changed but the page never repainted.
function MemberDetailCountryMultiSelect({ fieldId, selectedValues, availableCountries, onChange, label }) {
  const [open, setOpen] = useState(false);

  const toggleCountry = (countryName) => {
    if (selectedValues.includes(countryName)) {
      onChange(selectedValues.filter(v => v !== countryName));
    } else {
      onChange([...selectedValues, countryName]);
    }
  };

  return (
    <div className="space-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="justify-between font-normal w-full min-h-9"
            data-testid={`select-countries-${fieldId}`}
          >
            <span className="truncate text-left flex-1 text-sm">
              {selectedValues.length === 0
                ? `Select ${label.toLowerCase()}`
                : `${selectedValues.length} countr${selectedValues.length === 1 ? 'y' : 'ies'} selected`}
            </span>
            <ChevronsUpDown className="ml-1 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[300px] p-0" align="start">
          <Command>
            <CommandInput placeholder="Search countries..." />
            <CommandList>
              <CommandEmpty>No countries found.</CommandEmpty>
              <CommandGroup className="max-h-[250px] overflow-auto">
                {availableCountries.map(country => (
                  <CommandItem
                    key={country.code}
                    value={country.name}
                    onSelect={() => toggleCountry(country.name)}
                  >
                    <Check className={`mr-2 h-4 w-4 ${selectedValues.includes(country.name) ? 'opacity-100' : 'opacity-0'}`} />
                    {country.name}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {selectedValues.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {selectedValues.map(name => (
            <Badge key={name} variant="secondary" className="text-xs">
              {name}
              <button
                type="button"
                onClick={() => toggleCountry(name)}
                className="ml-1"
                data-testid={`button-remove-country-${name}`}
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}

export default function MemberDetail() {
  const { id } = useParams();
  const hasValidId = isValidUuid(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin, isAccessReady, isFeatureExcluded, memberInfo } = useMemberAccess();
  const balancesPreference = useMemberBalancesVisibility(memberInfo?.tenant_id);
  const { memberLabel, listPath } = useMemberTerminology();
  const { formatDate } = useDateFormat();
  const relatedRecords = useRelatedRecordDefinitions({
    context: { kind: "member", recordId: id },
    enabled: isAccessReady && hasValidId,
  });
  const relationshipTabs = useMemo(() => memberRelationshipTabs(relatedRecords.panels), [relatedRecords.panels]);

  const {
    pendingWorkflows,
    showConfirmationModal,
    setShowConfirmationModal,
    checkForPendingWorkflows,
    handleConfirmWorkflow,
    handleSkipWorkflow,
    handleSkipAllWorkflows,
  } = useWorkflowConfirmation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [isEditing, setIsEditing] = useState(false);
  const [activeTab, setActiveTab] = useState(() => memberTabFromSearch(searchParams));
  useEffect(() => {
    if (balancesPreference.resolved && !balancesPreference.visible && memberTabFromSearch(searchParams) === 'balances') {
      setActiveTab('overview');
      setSearchParams(searchForMemberTab(searchParams, 'overview'), { replace: true });
    }
  }, [balancesPreference.resolved, balancesPreference.visible, searchParams, setSearchParams]);
  const [deleteSubmissionId, setDeleteSubmissionId] = useState(null);
  const [deleteConfirmStep, setDeleteConfirmStep] = useState(0);
  const [formData, setFormData] = useState({
    first_name: '',
    last_name: '',
    email: '',
    mobile: '',
    landline: '',
    job_title: '',
    biography: '',
    organization_id: '',
    organization_group_id: '',
    login_enabled: true,
    show_in_directory: true,
      guest_expires_at: ''
  });
  const [selectedRoleId, setSelectedRoleId] = useState(null);
  const [selectedSubcategories, setSelectedSubcategories] = useState([]);
  const [isSavingCategories, setIsSavingCategories] = useState(false);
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
  const notesPerPage = 10;
  
  // Layout state
  const [showLayoutEditor, setShowLayoutEditor] = useState(false);
  const [showRulesEditor, setShowRulesEditor] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState({});
  const [customFieldValues, setCustomFieldValues] = useState({});
  // Linked-organisation editing state (mirrors member core/custom state)
  const [orgFormData, setOrgFormData] = useState({});
  const [orgCustomFieldValues, setOrgCustomFieldValues] = useState({});

  // Keep browser back/forward navigation aligned with the route-backed tab.
  useEffect(() => {
    const routeTab = memberTabFromSearch(searchParams);
    setActiveTab((current) => current === routeTab ? current : routeTab);
  }, [searchParams]);

  useEffect(() => {
    if (
      !activeTab.startsWith('relationship-')
      || relatedRecords.data == null
      || relatedRecords.isFetching
      || relatedRecords.error
    ) return;
    const selectedPanelExists = relationshipTabs.some(({ definition, side }) =>
      relationshipTabValue(definition, side) === activeTab
    );
    if (selectedPanelExists) return;
    setActiveTab('overview');
    setSearchParams(searchForMemberTab(searchParams, 'overview'), { replace: true });
  }, [activeTab, relatedRecords.data, relatedRecords.error, relatedRecords.isFetching, relationshipTabs, searchParams, setSearchParams]);

  // Delete member state
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showMergeDialog, setShowMergeDialog] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  // Communications state
  const [updatingCommPrefs, setUpdatingCommPrefs] = useState(new Set());
  const [updatingOptOutAll, setUpdatingOptOutAll] = useState(false);
  
  // Password reset state
  const [isGeneratingResetLink, setIsGeneratingResetLink] = useState(false);
  const [generatedResetLink, setGeneratedResetLink] = useState('');
  const [linkCopied, setLinkCopied] = useState(false);
  
  // Handler for generating password reset link
  const handleGenerateResetLink = async () => {
    if (!member?.id) return;
    
    setIsGeneratingResetLink(true);
    setGeneratedResetLink('');
    setLinkCopied(false);
    try {
      const response = await fetch(`/api/admin/members/${member.id}/generate-reset-link`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      
      const data = await response.json();
      
      if (!response.ok) {
        throw new Error(data.error || 'Failed to generate reset link');
      }
      
      setGeneratedResetLink(data.resetUrl);
      toast.success('Password reset link generated! Valid for 24 hours.');
    } catch (error) {
      console.error('Error generating reset link:', error);
      toast.error(error.message || 'Failed to generate password reset link');
    } finally {
      setIsGeneratingResetLink(false);
    }
  };
  
  const [isMasquerading, setIsMasquerading] = useState(false);

  const handleMasquerade = async () => {
    if (!member?.id) return;
    
    setIsMasquerading(true);
    try {
      const response = await fetch('/api/auth/masquerade', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberId: member.id, returnUrl: window.location.pathname + window.location.search + window.location.hash }),
      });
      
      const data = await response.json();
      
      if (!response.ok) {
        throw new Error(data.error || 'Failed to start masquerade');
      }
      
      toast.success(`Now viewing as ${member.first_name} ${member.last_name}`);
      window.location.href = normalizeMemberLanding(data.landingUrl);
    } catch (error) {
      console.error('Error starting masquerade:', error);
      toast.error(error.message || 'Failed to masquerade as member');
    } finally {
      setIsMasquerading(false);
    }
  };

  // Handler for copying reset link to clipboard
  const handleCopyResetLink = async () => {
    if (!generatedResetLink) return;
    try {
      await navigator.clipboard.writeText(generatedResetLink);
      setLinkCopied(true);
      toast.success('Link copied to clipboard!');
      setTimeout(() => setLinkCopied(false), 2000);
    } catch (error) {
      toast.error('Failed to copy link');
    }
  };

  // Data queries
  const { data: member, isLoading: memberLoading, isError: memberError } = useQuery({
    queryKey: ['member-detail', id],
    enabled: isAccessReady && hasValidId,
    retry: (failureCount, err) => err?.status !== 404 && failureCount < 2,
    queryFn: () => base44.entities.Member.get(id)
  });

  const { data: gocardlessMandate = null } = useQuery({
    queryKey: ['member-gocardless-mandate', id],
    enabled: isAccessReady && hasValidId,
    queryFn: async () => {
      const response = await fetch(`/api/admin/members/${id}/gocardless-mandate`, {
        credentials: 'include'
      });
      if (response.status === 403 || response.status === 404) return null;
      if (!response.ok) throw new Error('Failed to load GoCardless mandate');
      return response.json();
    }
  });

  // Toast + refresh when this member is updated by an inbound Zoho sync.
  useZohoInboundUpdateNotifier({
    entityType: 'member',
    entityId: id,
    enabled: hasValidId && isAccessReady,
    queryKeysToInvalidate: [
      ['member-detail', id],
      ['member-pref-values', id],
      ['members-paginated']
    ]
  });

  const { data: organizations = EMPTY_QUERY_LIST } = useQuery({
    queryKey: ['organizations-for-member-detail'],
    enabled: isAccessReady && hasValidId,
    queryFn: () => listOrganizationsForAdmin('name')
  });

  const { data: orgGroups = EMPTY_QUERY_LIST } = useQuery({
    queryKey: ['org-groups-for-member-detail'],
    enabled: isAccessReady && hasValidId,
    queryFn: async () => {
      try {
        return await base44.entities.OrganizationGroup.list({ sort: { name: 'asc' } });
      } catch {
        return [];
      }
    }
  });

  const { data: roles = EMPTY_QUERY_LIST } = useQuery({
    queryKey: ['roles-for-member-detail'],
    enabled: isAccessReady && hasValidId,
    queryFn: () => base44.entities.Role.list()
  });

  const { layoutConfig, isLoading: isLayoutLoading, saveLayout, isSaving: isLayoutSaving } = useMemberDetailLayout({ enabled: isAccessReady && hasValidId });
  const { rulesConfig, saveRules, isSaving: isRulesSaving } = useMemberFieldVisibilityRules({ enabled: isAccessReady && hasValidId });

  const { data: memberCustomFields = EMPTY_QUERY_LIST } = useQuery({
    queryKey: ['member-custom-fields-for-detail'],
    enabled: isAccessReady && hasValidId,
    queryFn: async () => {
      try {
        const fields = await base44.entities.PreferenceField.list({
          filter: { is_active: true, entity_scope: 'member' },
          sort: { display_order: 'asc' }
        });
        return (fields || []).filter(f => f.entity_scope === 'member');
      } catch {
        try {
          const allFields = await base44.entities.PreferenceField.list({
            filter: { is_active: true },
            sort: { display_order: 'asc' }
          });
          return (allFields || []).filter(f => !f.entity_scope || f.entity_scope === 'member');
        } catch {
          return [];
        }
      }
    }
  });

  const { data: memberPrefValues = EMPTY_QUERY_LIST } = useQuery({
    queryKey: ['member-pref-values', id],
    enabled: hasValidId && isAccessReady,
    queryFn: async () => {
      try {
        const values = await base44.entities.MemberPreferenceValue.list({
          filter: { member_id: id }
        });
        return values || [];
      } catch {
        return [];
      }
    }
  });

  // Linked organisation: custom field defs, the org record, and its preference values.
  const { data: orgCustomFields = EMPTY_QUERY_LIST } = useQuery({
    queryKey: ['org-custom-fields-for-member-detail'],
    enabled: isAccessReady && hasValidId,
    queryFn: async () => {
      try {
        const fields = await base44.entities.PreferenceField.list({
          filter: { is_active: true, entity_scope: 'organization' },
          sort: { display_order: 'asc' }
        });
        return (fields || []).filter(f => f.entity_scope === 'organization');
      } catch {
        return [];
      }
    }
  });

  const { data: linkedOrg = null } = useQuery({
    queryKey: ['organization-direct', member?.organization_id],
    enabled: !!member?.organization_id && isAccessReady,
    queryFn: async () => {
      try {
        return await base44.entities.Organization.get(member.organization_id);
      } catch {
        return null;
      }
    }
  });

  const { data: orgPrefValues = EMPTY_QUERY_LIST } = useQuery({
    queryKey: ['org-detail-preference-values', member?.organization_id],
    enabled: !!member?.organization_id && isAccessReady,
    queryFn: async () => {
      try {
        const values = await base44.entities.OrganizationPreferenceValue.list({
          filter: { organization_id: member.organization_id }
        });
        return values || [];
      } catch {
        return [];
      }
    }
  });

  const effectiveLayout = useMemo(() => 
    mergeLayoutWithCustomFields(
      layoutConfig,
      memberCustomFields,
      relatedRecords.data != null ? relatedRecords.panels : null
    ),
    [layoutConfig, memberCustomFields, relatedRecords.data, relatedRecords.panels]
  );

  const toggleSection = (cardId) => {
    setCollapsedSections(prev => ({ ...prev, [cardId]: !prev[cardId] }));
  };


  // Categories tab queries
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

  const { data: memberCategorySelections = EMPTY_QUERY_LIST, isLoading: selectionsLoading } = useQuery({
    queryKey: ['member-resource-categories', id],
    enabled: hasValidId && activeTab === 'categories',
    queryFn: async () => {
      try {
        const response = await fetch(`/api/members/${id}/categories`, {
          credentials: 'include'
        });
        if (!response.ok) return [];
        return await response.json();
      } catch {
        return [];
      }
    }
  });

  // Notes query
  const { data: memberNotes = EMPTY_QUERY_LIST, isLoading: notesLoading } = useQuery({
    queryKey: ['member-notes', id],
    enabled: hasValidId && activeTab === 'notes',
    queryFn: async () => {
      const res = await fetch(`/api/admin/members/${id}/notes`, {
        credentials: 'include'
      });
      if (!res.ok) throw new Error('Failed to fetch notes');
      return res.json();
    }
  });

  // Notes mutations
  const createNoteMutation = useMutation({
    mutationFn: async ({ content }) => {
      const res = await fetch(`/api/admin/members/${id}/notes`, {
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
      queryClient.invalidateQueries({ queryKey: ['member-notes', id] });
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
      queryClient.invalidateQueries({ queryKey: ['member-notes', id] });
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
      setNoteToDelete(null);
      queryClient.invalidateQueries({ queryKey: ['member-notes', id] });
      toast.success('Note deleted');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to delete note');
    }
  });

  const deletionBilling = useQuery({
    queryKey: ['member-deletion-billing', id],
    enabled: hasValidId && showDeleteDialog,
    staleTime: 0,
    retry: false,
    queryFn: async () => {
      const res = await fetch(`/api/entities/Member/${id}?deletionSafety=true`, { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to check recurring payments');
      return data;
    },
  });

  const deleteMemberMutation = useMutation({
    mutationFn: async () => {
      await base44.entities.Member.delete(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['members-paginated'] });
      setShowDeleteDialog(false);
      setDeleteConfirmText('');
      toast.success(`${memberLabel} deleted successfully`);
      navigate(listPath);
    },
    onError: (error) => {
      deletionBilling.refetch();
      toast.error(error.message || `Could not delete ${memberLabel.toLowerCase()}. Please try again.`);
    }
  });

  const { data: communicationPreferenceData, isLoading: communicationCategoriesLoading } = useQuery({
    queryKey: ["admin-member-communication-preferences", id],
    enabled: hasValidId && (activeTab === 'communications' || activeTab === 'overview'),
    queryFn: () => fetchAdminMemberCommunicationPreferences(id),
  });
  const availableCommCategories = communicationPreferenceData?.categories || EMPTY_QUERY_LIST;

  const { data: memberFormSubmissions = EMPTY_QUERY_LIST, isLoading: formSubmissionsLoading, isError: formSubmissionsError, refetch: refetchFormSubmissions } = useQuery({
    queryKey: ['member-form-submissions', id, member?.email],
    enabled: hasValidId && !!member && activeTab === 'forms',
    queryFn: async () => {
      const memberEmail = (member?.email || '').trim().toLowerCase();
      const [byEmail, byCreatedMember] = await Promise.all([
        memberEmail
          ? base44.entities.FormSubmission.list({ filter: { submitted_by_email: { ilike: memberEmail.replace(/([\\%_])/g, '\\$1') } } })
          : Promise.resolve([]),
        base44.entities.FormSubmission.list({ filter: { created_member_id: id } })
      ]);
      const seen = new Set();
      const merged = [];
      for (const sub of [...(byEmail || []), ...(byCreatedMember || [])]) {
        if (!sub?.id || seen.has(sub.id)) continue;
        seen.add(sub.id);
        merged.push(sub);
      }
      return merged.sort((a, b) =>
        new Date(b.created_date || 0) - new Date(a.created_date || 0)
      );
    }
  });

  const { data: memberFormsMap = {} } = useQuery({
    queryKey: ['member-forms-for-submissions', memberFormSubmissions.map(s => s.form_id).join(',')],
    enabled: memberFormSubmissions.length > 0,
    queryFn: async () => {
      try {
        const formIds = [...new Set(memberFormSubmissions.map(s => s.form_id).filter(Boolean))];
        const formsData = {};
        for (const formId of formIds) {
          const form = await base44.entities.Form.get(formId);
          if (form) formsData[formId] = form;
        }
        return formsData;
      } catch {
        return {};
      }
    }
  });

  const deleteFormSubmissionMutation = useMutation({
    mutationFn: async (submissionId) => {
      await base44.entities.FormSubmission.delete(submissionId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['member-form-submissions', id] });
      toast.success('Form submission deleted');
      setDeleteSubmissionId(null);
      setDeleteConfirmStep(0);
    },
    onError: (error) => {
      toast.error('Failed to delete submission: ' + error.message);
    }
  });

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
      
      queryClient.invalidateQueries({ queryKey: ["admin-member-communication-preferences", id] });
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
      queryClient.setQueryData(["admin-member-communication-preferences", id], nextState);
      toast.success(optOut ? "Opted out of all communications" : "Communications re-enabled");
    } catch (error) {
      console.error("Failed to update opt-out-all:", error);
      toast.error("Failed to update opt-out preference");
    } finally {
      setUpdatingOptOutAll(false);
    }
  };

  // Sync formData with member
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

  useEffect(() => {
    const next = preferenceValuesToState(memberCustomFields, memberPrefValues);
    setCustomFieldValues((previous) => preserveEqualState(previous, next));
  }, [memberPrefValues, memberCustomFields]);

  // Sync linked-organisation core form data
  useEffect(() => {
    if (!isEditing) {
      const next = linkedOrg ? {
        name: linkedOrg.name || '',
        description: linkedOrg.description || '',
        email: linkedOrg.email || '',
        invoicing_email: linkedOrg.invoicing_email || '',
        phone: linkedOrg.phone || '',
        website_url: linkedOrg.website_url || '',
        invoicing_address: linkedOrg.invoicing_address || '',
        created_at: linkedOrg.created_at || ''
      } : {};
      setOrgFormData((previous) => preserveEqualState(previous, next));
    }
  }, [linkedOrg, isEditing]);

  // Sync linked-organisation custom field values
  useEffect(() => {
    const next = preferenceValuesToState(orgCustomFields, orgPrefValues);
    setOrgCustomFieldValues((previous) => preserveEqualState(previous, next));
  }, [orgPrefValues, orgCustomFields]);

  // Clear category selections immediately when navigating to another member,
  // then replace them with the authoritative endpoint response.
  useEffect(() => {
    setSelectedSubcategories((previous) => preserveEqualState(previous, []));
  }, [id]);

  useEffect(() => {
    if (selectionsLoading) return;
    const next = normalizeMemberCategorySelections(memberCategorySelections);
    setSelectedSubcategories((previous) => preserveEqualState(previous, next));
  }, [memberCategorySelections, selectionsLoading]);

  // Sync opening balances from member data
  useEffect(() => {
    if (member?.opening_balances) {
      const ob = member.opening_balances;
      setOpeningBalances({
        eventsAttended: ob.eventsAttended || 0,
        articlesPublished: ob.articlesPublished || 0,
        jobsPosted: ob.jobsPosted || 0,
        awards: ob.awards || 0,
        engagementAwards: ob.engagementAwards || 0
      });
    }
  }, [member?.opening_balances]);

  const memberAddress = useInvoicingAddress("member", id);
  const orgAddress = useInvoicingAddress("organization", linkedOrg?.id);
  useEffect(() => {
    setIsEditing(false);
    memberAddress.reset();
    orgAddress.reset();
  }, [id]);

  // Mutation
  const updateMutation = useMutation({
    mutationFn: async (data) => {
      await memberAddress.save();
      if (linkedOrg?.id) await orgAddress.save();
      await base44.entities.Member.update(id, withoutInvoicingAddress(data));
      await saveCustomFieldValues();
      await saveOrgFieldChanges();
    },
    onSuccess: async () => {
      toast.success(`${memberLabel} updated successfully`);
      setIsEditing(false);
      queryClient.invalidateQueries({ queryKey: ['members-paginated'] });
      queryClient.invalidateQueries({ queryKey: ['member-detail', id] });
      queryClient.invalidateQueries({ queryKey: ['admin-member-communication-preferences', id] });
      queryClient.invalidateQueries({ queryKey: ['team-members'] });
    },
    onError: (error) => {
      toast.error("Failed to update member: " + (error.message || "Unknown error"));
    }
  });

  // Helpers
  const getMemberName = (m) => [m?.first_name, m?.last_name].filter(Boolean).join(' ') || '';
  const getInitials = (name) => {
    if (!name) return '?';
    return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
  };
  const getOrganization = () => organizations.find(o => o.id === member?.organization_id);
  const getRoleName = (roleId) => {
    const role = roles.find(r => r.id === roleId);
    if (role) return role.name;
    // Role not in this tenant's loaded role list — surface a clear "Unknown
    // role" label and emit a console.warn so cross-tenant role leaks (see
    // task-647) become visible immediately instead of being hidden behind a
    // raw UUID render. Never expose the offending UUID in the UI.
    if (roleId) {
      console.warn('[MemberDetail] Unknown role on member', {
        role_id: roleId,
        member_id: member?.id,
        tenant_id: member?.tenant_id,
      });
    }
    return 'Unknown role';
  };

  // Category helpers
  const isSubcategorySelected = (categoryId, subcategoryName) => {
    return selectedSubcategories.some(s => 
      s.category_id === categoryId && s.subcategory_name === subcategoryName
    );
  };

  const toggleSubcategory = (categoryId, subcategoryName) => {
    setSelectedSubcategories(prev => {
      const exists = prev.some(s => 
        s.category_id === categoryId && s.subcategory_name === subcategoryName
      );
      if (exists) {
        return prev.filter(s => 
          !(s.category_id === categoryId && s.subcategory_name === subcategoryName)
        );
      } else {
        return [...prev, { category_id: categoryId, subcategory_name: subcategoryName }];
      }
    });
  };

  const handleSaveCategories = async () => {
    if (!member?.id) return;
    setIsSavingCategories(true);
    try {
      const response = await fetch(`/api/members/${member.id}/categories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ selections: selectedSubcategories })
      });
      if (!response.ok) throw new Error('Failed to save');
      toast.success('Category preferences saved');
      queryClient.invalidateQueries({ queryKey: ['member-resource-categories', id] });
    } catch (error) {
      toast.error('Failed to save category preferences');
    } finally {
      setIsSavingCategories(false);
    }
  };

  const handleSaveOpeningBalances = async () => {
    if (!member?.id) return;
    setIsSavingBalances(true);
    try {
      await base44.entities.Member.update(member.id, {
        opening_balances: openingBalances
      });
      toast.success('Opening balances saved');
      queryClient.invalidateQueries({ queryKey: ['member-detail', id] });
    } catch (error) {
      toast.error('Failed to save opening balances');
    } finally {
      setIsSavingBalances(false);
    }
  };

  const saveCustomFieldValues = async () => {
    if (!member?.id || Object.keys(customFieldValues).length === 0) return;
    const updates = Object.entries(customFieldValues).map(async ([fieldId, value]) => {
      const existingValue = memberPrefValues.find(pv => pv.field_id === fieldId);
      const field = memberCustomFields.find(f => f.id === fieldId);
      let storedValue = value;
      if ((field?.field_type === 'picklist' || field?.field_type === 'list' || field?.field_type === 'countries') && Array.isArray(value)) {
        storedValue = JSON.stringify(value);
      }
      const existingStored = existingValue?.value || '';
      const newStored = Array.isArray(storedValue) ? JSON.stringify(storedValue) : String(storedValue ?? '');
      if (newStored === existingStored) return;
      if (!existingValue && (storedValue === undefined || storedValue === '' || storedValue === null)) return;

      const res = await fetch('/api/entities/member-preference-value/upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          member_id: member.id,
          field_id: fieldId,
          value: newStored
        })
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || 'Failed to save custom field');
      }
      const data = await res.json();
      checkForPendingWorkflows(data);
      return data;
    });
    await Promise.all(updates);
    queryClient.invalidateQueries({ queryKey: ['member-pref-values', id] });
    queryClient.invalidateQueries({ queryKey: ['all-member-preference-values-crm'] });
  };

  // Persist edits made to LINKED-ORGANISATION fields surfaced on the member page.
  // Core fields write straight to the organisation record; custom fields go
  // through the org preference-value upsert endpoint. Only changed values are
  // written, and org caches are invalidated so other org views stay in sync.
  const saveOrgFieldChanges = async () => {
    const orgId = linkedOrg?.id;
    if (!orgId) return;

    const ORG_CORE_KEYS = ['name', 'description', 'email', 'invoicing_email', 'phone', 'website_url', 'invoicing_address'];
    const coreUpdates = {};
    ORG_CORE_KEYS.forEach(key => {
      const next = orgFormData[key] ?? '';
      const current = linkedOrg[key] ?? '';
      if (next !== current) coreUpdates[key] = next;
    });
    if (Object.keys(coreUpdates).length > 0) {
      await base44.entities.Organization.update(orgId, coreUpdates);
    }

    const customUpdates = Object.entries(orgCustomFieldValues).map(async ([fieldId, value]) => {
      const existingValue = orgPrefValues.find(pv => pv.field_id === fieldId);
      const field = orgCustomFields.find(f => f.id === fieldId);
      let storedValue = value;
      if ((field?.field_type === 'picklist' || field?.field_type === 'list' || field?.field_type === 'countries') && Array.isArray(value)) {
        storedValue = JSON.stringify(value);
      }
      const existingStored = existingValue?.value || '';
      const newStored = Array.isArray(storedValue) ? JSON.stringify(storedValue) : String(storedValue ?? '');
      if (newStored === existingStored) return;
      if (!existingValue && (storedValue === undefined || storedValue === '' || storedValue === null)) return;

      const res = await fetch('/api/entities/organization-preference-value/upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          organization_id: orgId,
          field_id: fieldId,
          value: newStored
        })
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || 'Failed to save organisation field');
      }
      const data = await res.json();
      checkForPendingWorkflows(data);
      return data;
    });
    await Promise.all(customUpdates);

    queryClient.invalidateQueries({ queryKey: ['organization-direct', orgId] });
    queryClient.invalidateQueries({ queryKey: ['org-detail-preference-values', orgId] });
    queryClient.invalidateQueries({ queryKey: ['all-org-preference-values-crm'] });
    queryClient.invalidateQueries({ queryKey: ['organizations-crm-list'] });
    queryClient.invalidateQueries({ queryKey: ['organizations-for-member-detail'] });
  };

  // Handlers
  const handleSave = () => {
    const textareaFields = (memberCustomFields || []).filter(f =>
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
    const payload = { ...withoutInvoicingAddress(formData), role_id: selectedRoleId };
    if (linkedOrg?.guest_access_enabled) {
      payload.guest_expires_at = formData.guest_expires_at
        ? new Date(`${formData.guest_expires_at}T23:59:59`).toISOString()
        : null;
    } else {
      delete payload.guest_expires_at;
    }
    // When an org is set the effective group is org-derived; don't overwrite
    // the stored manual value from this page (the selector is hidden).
    if (payload.organization_id) {
      delete payload.organization_group_id;
    }
    updateMutation.mutate(payload);
  };

  const handleCancel = () => {
    memberAddress.reset();
    orgAddress.reset();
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
    if (linkedOrg) {
      setOrgFormData({
        name: linkedOrg.name || '',
        description: linkedOrg.description || '',
        email: linkedOrg.email || '',
        invoicing_email: linkedOrg.invoicing_email || '',
        phone: linkedOrg.phone || '',
        website_url: linkedOrg.website_url || '',
        invoicing_address: linkedOrg.invoicing_address || '',
        created_at: linkedOrg.created_at || ''
      });
    }
    const orgVals = {};
    orgPrefValues.forEach(pv => {
      const field = orgCustomFields.find(f => f.id === pv.field_id);
      if (field) {
        if ((field.field_type === 'picklist' || field.field_type === 'list' || field.field_type === 'countries') && typeof pv.value === 'string') {
          try { orgVals[field.id] = JSON.parse(pv.value); } catch { orgVals[field.id] = pv.value; }
        } else {
          orgVals[field.id] = pv.value;
        }
      }
    });
    setOrgCustomFieldValues(orgVals);
    setIsEditing(false);
  };

  // Generic custom-field editor reused for both member and linked-organisation
  // custom fields. `value`/`setValue` decouple it from a specific state bucket,
  // and `prefix` keeps data-testids unique per source ('member' | 'org').
  const renderCustomFieldEditor = (field, { value, setValue, isLocked = false, prefix = 'member' }) => {
    const disabledOverride = !isEditing || isLocked;
    switch (field.field_type) {
      case 'text':
        return isEditing ? (
          <Input value={value || ''} onChange={(e) => setValue(e.target.value)} disabled={isLocked} data-testid={`input-${prefix}-custom-${field.id}`} />
        ) : (
          <p className="text-sm">{value || '-'}</p>
        );
      case 'number':
      case 'decimal':
        return isEditing ? (
          <Input type="number" step={field.field_type === 'decimal' ? '0.01' : '1'} value={value || ''} onChange={(e) => setValue(e.target.value)} disabled={isLocked} data-testid={`input-${prefix}-custom-${field.id}`} />
        ) : (
          <p className="text-sm">{value || '-'}</p>
        );
      case 'dropdown':
        return isEditing ? (
          <Select value={value || ''} onValueChange={(v) => setValue(v === '__clear__' ? '' : v)} disabled={isLocked}>
            <SelectTrigger data-testid={`select-${prefix}-custom-${field.id}`}><SelectValue placeholder={`Select ${field.label}`} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__clear__" className="text-muted-foreground italic" data-testid={`select-${prefix}-custom-${field.id}-clear`}>None (clear selection)</SelectItem>
              {(field.options || []).map((opt, idx) => (
                <SelectItem key={idx} value={opt.value}>{opt.label || opt.value}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm">{(field.options || []).find(o => o.value === value)?.label || value || '-'}</p>
        );
      case 'picklist': {
        const selectedValues = Array.isArray(value) ? value : [];
        return isEditing ? (
          <div className="space-y-2">
            {(field.options || []).map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <Checkbox
                  checked={selectedValues.includes(opt.value)}
                  onCheckedChange={(checked) => {
                    if (isLocked) return;
                    const newValues = checked ? [...selectedValues, opt.value] : selectedValues.filter(v => v !== opt.value);
                    setValue(newValues);
                  }}
                  disabled={isLocked}
                  data-testid={`checkbox-${prefix}-custom-${field.id}-${opt.value}`}
                />
                <span className="text-sm">{opt.label || opt.value}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm">{selectedValues.length > 0 ? selectedValues.join(', ') : '-'}</p>
        );
      }
      case 'date':
        return isEditing ? (
          <Input type="date" value={value || ''} onChange={(e) => setValue(e.target.value)} disabled={isLocked} data-testid={`input-${prefix}-custom-date-${field.id}`} />
        ) : (
          <p className="text-sm">{value ? formatDate(value) : '-'}</p>
        );
      case 'email':
        return isEditing ? (
          <Input type="email" value={value || ''} onChange={(e) => setValue(e.target.value)} disabled={isLocked} data-testid={`input-${prefix}-custom-email-${field.id}`} />
        ) : (
          <p className="text-sm">{value ? <a href={`mailto:${value}`} className="text-blue-600 hover:underline">{value}</a> : '-'}</p>
        );
      case 'url':
        return isEditing ? (
          <Input type="url" value={value || ''} onChange={(e) => setValue(e.target.value)} placeholder="https://" disabled={isLocked} data-testid={`input-${prefix}-custom-url-${field.id}`} />
        ) : (
          <p className="text-sm">{value ? <a href={value} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline inline-flex items-center gap-1">{value} <ExternalLink className="w-3 h-3" /></a> : '-'}</p>
        );
      case 'file':
        return isEditing ? (
          <CustomFieldFileUpload
            fieldId={`${prefix}-${field.id}`}
            value={value}
            onChange={setValue}
            allowedTypes={field.allowed_file_types}
            publicAccess={field.public_access}
            disabled={isLocked}
          />
        ) : (
          <CustomFieldFileDisplay value={value} fieldId={`${prefix}-${field.id}`} />
        );
      case 'textarea':
      case 'long_text': {
        const taCharCount = (value || '').length;
        const taMaxLen = field.max_length;
        const taMinLen = field.min_length;
        const taOverLimit = taMaxLen && taCharCount > taMaxLen;
        const taUnderLimit = taMinLen && taCharCount > 0 && taCharCount < taMinLen;
        return isEditing ? (
          <div className="space-y-1">
            <Textarea
              value={value || ''}
              onChange={(e) => setValue(e.target.value)}
              rows={3}
              maxLength={taMaxLen || undefined}
              disabled={isLocked}
              className={taOverLimit ? 'border-red-500 focus-visible:ring-red-500' : ''}
              data-testid={`textarea-${prefix}-custom-${field.id}`}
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
        ) : (
          <p className="text-sm whitespace-pre-wrap">{value || '-'}</p>
        );
      }
      case 'boolean':
        return (
          <div className="flex items-center gap-3">
            <Switch
              checked={value === 'true' || value === true}
              onCheckedChange={(checked) => setValue(checked ? 'true' : 'false')}
              disabled={disabledOverride}
              data-testid={`switch-${prefix}-custom-${field.id}`}
            />
            <span className="text-sm">{value === 'true' || value === true ? 'Yes' : 'No'}</span>
          </div>
        );
      case 'country': {
        const availableCountries = field.all_countries !== false
          ? COUNTRIES
          : COUNTRIES.filter(c => {
              const sel = Array.isArray(field.selected_countries) ? field.selected_countries : [];
              return sel.includes(c.code) || sel.includes(c.name);
            });
        const resolvedValue = (() => {
          if (!value) return '';
          const byCode = COUNTRIES.find(c => c.code === value);
          return byCode ? byCode.name : value;
        })();
        return isEditing ? (
          <Select value={resolvedValue} onValueChange={(v) => setValue(v === '__clear__' ? '' : v)} disabled={isLocked}>
            <SelectTrigger data-testid={`select-${prefix}-custom-${field.id}`}><SelectValue placeholder={`Select ${field.label}`} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__clear__" className="text-muted-foreground italic" data-testid={`select-${prefix}-custom-${field.id}-clear`}>None (clear selection)</SelectItem>
              {availableCountries.map((country) => (
                <SelectItem key={country.code} value={country.name}>{country.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm">{resolvedValue || '-'}</p>
        );
      }
      case 'countries': {
        const selectedCountries = Array.isArray(value) ? value : [];
        const normalizedSelected = selectedCountries.map(v => {
          const byCode = COUNTRIES.find(c => c.code === v);
          return byCode ? byCode.name : v;
        });
        const availableCountriesList = field.all_countries !== false
          ? COUNTRIES
          : COUNTRIES.filter(c => {
              const sel = Array.isArray(field.selected_countries) ? field.selected_countries : [];
              return sel.includes(c.code) || sel.includes(c.name);
            });
        if (!isEditing) {
          return <p className="text-sm">{normalizedSelected.length > 0 ? normalizedSelected.join(', ') : '-'}</p>;
        }
        return (
          <MemberDetailCountryMultiSelect
            fieldId={`${prefix}-${field.id}`}
            selectedValues={normalizedSelected}
            availableCountries={availableCountriesList}
            onChange={(newValues) => setValue(newValues)}
            label={field.label}
            disabled={isLocked}
          />
        );
      }
      default:
        return isEditing ? (
          <Input value={value || ''} onChange={(e) => setValue(e.target.value)} disabled={isLocked} data-testid={`input-${prefix}-custom-${field.id}`} />
        ) : (
          <p className="text-sm">{value || '-'}</p>
        );
    }
  };

  const renderMemberCustomFieldEditor = (field, isLocked = false) =>
    renderCustomFieldEditor(field, {
      value: customFieldValues[field.id],
      setValue: (v) => setCustomFieldValues(prev => ({ ...prev, [field.id]: v })),
      isLocked,
      prefix: 'member'
    });

  const renderOrgCustomFieldEditor = (field, isLocked = false) =>
    renderCustomFieldEditor(field, {
      value: orgCustomFieldValues[field.id],
      setValue: (v) => setOrgCustomFieldValues(prev => ({ ...prev, [field.id]: v })),
      isLocked,
      prefix: 'org'
    });

  const renderMemberCoreField = (fieldKey, isLocked = false) => {
    if (isInvoicingAddressField(fieldKey)) return <InvoicingAddressField address={memberAddress} fieldKey={fieldKey} isEditing={isEditing} isLocked={isLocked} prefix="member-" />;
    const coreFieldDef = MEMBER_CORE_FIELDS.find(f => f.fieldKey === fieldKey);
    if (!coreFieldDef) return null;
    const label = coreFieldDef.label;
    const lockBadge = isLocked && isEditing ? (
      <Lock className="w-3 h-3 text-slate-400" data-testid={`lock-icon-member-${fieldKey}`} />
    ) : null;

    switch (fieldKey) {
      case 'gocardless_mandate_id':
      case 'gocardless_mandate_status': {
        const value = fieldKey === 'gocardless_mandate_id'
          ? gocardlessMandate?.mandateId
          : gocardlessMandate?.statusLabel;
        return (
          <div className="space-y-1">
            <Label className="text-xs text-slate-500">{label}</Label>
            <p className="text-sm font-medium" data-testid={`text-member-${fieldKey}`}>
              {value || '-'}
            </p>
          </div>
        );
      }
      case 'first_name':
      case 'last_name':
      case 'mobile':
      case 'landline':
      case 'job_title':
      case 'invoicing_address_line1':
      case 'invoicing_address_line2':
      case 'invoicing_city':
      case 'invoicing_region':
      case 'invoicing_postal_code':
      case 'invoicing_country':
        return (
          <div className="space-y-1">
            <Label className="text-xs text-slate-500 flex items-center gap-1">{label}{lockBadge}</Label>
            {isEditing ? (
              <Input value={formData[fieldKey] || ''} maxLength={coreFieldDef.maxLength} onChange={(e) => setFormData(prev => ({ ...prev, [fieldKey]: e.target.value }))} disabled={isLocked} data-testid={`input-member-${fieldKey}`} />
            ) : (
              <p className="text-sm font-medium">{member[fieldKey] || '-'}</p>
            )}
          </div>
        );
      case 'email':
        return (
          <div className="space-y-1">
            <Label className="text-xs text-slate-500 flex items-center gap-1">{label}{lockBadge}</Label>
            {isEditing ? (
              <Input type="email" value={formData.email || ''} onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))} disabled={isLocked} data-testid="input-member-email" />
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-sm">{member.email ? <a href={`mailto:${member.email}`} className="text-blue-600 hover:underline">{member.email}</a> : '-'}
                <MemberBounceWarning memberId={member.id} email={member.email} enabled={isAccessReady} />
              </div>
            )}
          </div>
        );
      case 'biography':
        return (
          <div className="space-y-1">
            <Label className="text-xs text-slate-500 flex items-center gap-1">{label}{lockBadge}</Label>
            {isEditing ? (
              <Textarea value={formData.biography || ''} onChange={(e) => setFormData(prev => ({ ...prev, biography: e.target.value }))} rows={4} disabled={isLocked} data-testid="textarea-member-biography" />
            ) : (
              <p className="text-sm whitespace-pre-wrap">{member.biography || '-'}</p>
            )}
          </div>
        );
      default:
        return null;
    }
  };

  // Render a LINKED-ORGANISATION core field on the member page. Carries a clear
  // org-sourced visual cue (purple label + Building2), an empty state when the
  // member has no linked org, and writes edits back to orgFormData.
  const renderOrgCoreField = (fieldKey, isLocked = false) => {
    if (linkedOrg && isInvoicingAddressField(fieldKey)) return <InvoicingAddressField address={orgAddress} fieldKey={fieldKey} isEditing={isEditing} isLocked={isLocked} prefix="org-" />;
    const def = ORG_CORE_FIELDS.find(f => f.fieldKey === fieldKey);
    if (!def) return null;
    const lockBadge = isLocked && isEditing ? (
      <Lock className="w-3 h-3 text-slate-400" data-testid={`lock-icon-org-${fieldKey}`} />
    ) : null;
    const orgLabel = (
      <Label className="text-xs text-purple-600 flex items-center gap-1">
        <Building2 className="w-3 h-3" />
        {def.label}
        {lockBadge}
      </Label>
    );
    if (!linkedOrg) {
      return (
        <div className="space-y-1">
          {orgLabel}
          <p className="text-sm text-slate-400 italic" data-testid={`text-org-empty-${fieldKey}`}>No linked organisation</p>
        </div>
      );
    }
    const value = orgFormData[fieldKey];
    const readOnly = fieldKey === 'created_at';
    let control;
    if (readOnly) {
      control = <p className="text-sm">{linkedOrg.created_at ? formatDate(linkedOrg.created_at) : '-'}</p>;
    } else if (!isEditing) {
      switch (def.type) {
        case 'email':
          control = <p className="text-sm">{linkedOrg[fieldKey] ? <a href={`mailto:${linkedOrg[fieldKey]}`} className="text-blue-600 hover:underline">{linkedOrg[fieldKey]}</a> : '-'}</p>;
          break;
        case 'url':
          control = <p className="text-sm">{linkedOrg[fieldKey] ? <a href={linkedOrg[fieldKey]} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline inline-flex items-center gap-1">{linkedOrg[fieldKey]} <ExternalLink className="w-3 h-3" /></a> : '-'}</p>;
          break;
        case 'textarea':
          control = <p className="text-sm whitespace-pre-wrap">{linkedOrg[fieldKey] || '-'}</p>;
          break;
        default:
          control = <p className="text-sm font-medium">{linkedOrg[fieldKey] || '-'}</p>;
      }
    } else if (def.type === 'textarea') {
      control = <Textarea value={value || ''} onChange={(e) => setOrgFormData(prev => ({ ...prev, [fieldKey]: e.target.value }))} rows={3} disabled={isLocked} data-testid={`textarea-org-${fieldKey}`} />;
    } else {
      const inputType = def.type === 'email' ? 'email' : def.type === 'url' ? 'url' : 'text';
      control = <Input type={inputType} maxLength={def.maxLength} value={value || ''} onChange={(e) => setOrgFormData(prev => ({ ...prev, [fieldKey]: e.target.value }))} disabled={isLocked} data-testid={`input-org-${fieldKey}`} />;
    }
    return (
      <div className="space-y-1">
        {orgLabel}
        {control}
      </div>
    );
  };

  const { hiddenFields, hiddenCards, lockedFields, lockedCards } = evaluateVisibilityRules(
    rulesConfig,
    {
      ...formData,
      custom_field_values: customFieldValues,
      org_data: linkedOrg || {},
      org_custom_field_values: orgCustomFieldValues,
      org_custom_fields: orgCustomFields
    },
    memberCustomFields
  );

  const renderLayoutCard = (card) => {
    if (card.fields.length === 0) return null;
    if (hiddenCards.has(card.id)) return null;
    const gridCols = card.columns === 1 ? 'grid-cols-1' : card.columns === 2 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-3';
    const isCollapsed = collapsedSections[card.id];
    const isCardLocked = lockedCards.has(card.id);

    const renderField = (field) => {
      if (hiddenFields.has(field.id)) return null;
      const isFieldLocked = isCardLocked || lockedFields.has(field.id);
      if (field.type === 'relationship') {
        const panel = relatedRecords.panels.find(({ definition, side }) =>
          String(definition.id) === String(field.definitionId) && side === field.side
        );
        if (!panel) {
          if (relatedRecords.data != null) return null;
          return (
            <div key={field.id} className="md:col-span-full" data-testid={`member-layout-${field.id}`}>
              <RelatedRecordsDefinitionState query={relatedRecords} />
            </div>
          );
        }
        return (
          <div key={field.id} className="md:col-span-full" data-testid={`member-layout-${field.id}`}>
            <RelatedRecordsPanel
              context={relatedRecords.context}
              record={member}
              definition={panel.definition}
              side={panel.side}
              showHeading={false}
              embedded
              loadingOverlay
              displayMode={field.displayMode}
            />
          </div>
        );
      }
      if (field.type === 'core') {
        return <div key={field.id}>{renderMemberCoreField(field.fieldKey, isFieldLocked)}</div>;
      }
      if (field.type === 'org_core') {
        return <div key={field.id}>{renderOrgCoreField(field.fieldKey, isFieldLocked)}</div>;
      }
      if (field.type === 'org_custom') {
        const ocf = orgCustomFields.find(cf => cf.id === field.fieldId);
        if (!ocf) return null;
        return (
          <div key={field.id} className="space-y-1">
            <Label className="text-xs text-purple-600 flex items-center gap-1">
              <Building2 className="w-3 h-3" />
              {ocf.label}
              {isFieldLocked && isEditing && (
                <Lock className="w-3 h-3 text-slate-400" data-testid={`lock-icon-org-custom-${ocf.id}`} />
              )}
            </Label>
            {linkedOrg ? (
              renderOrgCustomFieldEditor(ocf, isFieldLocked)
            ) : (
              <p className="text-sm text-slate-400 italic" data-testid={`text-org-custom-empty-${ocf.id}`}>No linked organisation</p>
            )}
          </div>
        );
      }
      const customField = memberCustomFields.find(cf => cf.id === field.fieldId);
      if (!customField) return null;
      return (
        <div key={field.id} className="space-y-1">
          <Label className="text-xs text-slate-500 flex items-center gap-1">
            {customField.label}
            {isFieldLocked && isEditing && (
              <Lock className="w-3 h-3 text-slate-400" data-testid={`lock-icon-member-custom-${customField.id}`} />
            )}
          </Label>
          {renderMemberCustomFieldEditor(customField, isFieldLocked)}
        </div>
      );
    };

    return (
      <Card key={card.id}>
        <CardHeader className="cursor-pointer select-none" onClick={() => toggleSection(card.id)} data-testid={`member-card-header-${card.id}`}>
          <CardTitle className="text-base flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-blue-600" />
            {card.title}
            <span className="ml-auto">
              {isCollapsed ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronUp className="w-4 h-4 text-slate-400" />}
            </span>
          </CardTitle>
        </CardHeader>
        {!isCollapsed && (
          <CardContent>
            <div className={`grid ${gridCols} gap-4`}>
              {Array.from({ length: card.columns }).map((_, colIndex) => {
                const colFields = card.fields.filter(f =>
                  f.columnIndex !== undefined ? f.columnIndex === colIndex : (card.fields.indexOf(f) % card.columns === colIndex)
                );
                return (
                  <div key={colIndex} className="space-y-4">
                    {colFields.map(field => renderField(field))}
                  </div>
                );
              })}
            </div>
          </CardContent>
        )}
      </Card>
    );
  };

  if (!hasValidId || (isAccessReady && !memberLoading && (memberError || !member))) {
    return (
      <div className="p-6" data-testid="member-not-found">
        <div className="max-w-lg mx-auto my-16 text-center space-y-4">
          <h1 className="text-xl font-semibold text-slate-900">
            {memberLabel} not found
          </h1>
          <p className="text-sm text-slate-600">
            The {memberLabel.toLowerCase()} you are looking for does not exist or may have been removed.
          </p>
          <Link to={listPath} data-testid="link-back-to-members">
            <Button variant="outline">
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back to {memberLabel}s
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  if (!isAccessReady || memberLoading) {
    return (
      <div className="flex items-center justify-center h-96">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  const org = getOrganization();

  return (
    <div className="p-6 space-y-6">
      <InvoicingAddressStatus address={memberAddress} />
      {linkedOrg && <InvoicingAddressStatus address={orgAddress} />}
      {/* Page Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link to={listPath} data-testid="link-back-to-members">
            <Button variant="ghost" size="icon">
              <ArrowLeft className="w-5 h-5" />
            </Button>
          </Link>
          <div className="flex items-center gap-3">
            <Avatar className="h-12 w-12">
              <AvatarImage src={member?.profile_photo_url} />
              <AvatarFallback className="bg-blue-100 text-blue-700">
                {getInitials(getMemberName(member))}
              </AvatarFallback>
            </Avatar>
            <div>
              <h1 className="text-xl font-semibold text-slate-900">
                {getMemberName(member) || `Unknown ${memberLabel}`}
              </h1>
              <p className="text-sm text-slate-500 flex items-center gap-2">
                {member?.job_title && <span>{member.job_title}</span>}
                {member?.job_title && org && <span>•</span>}
                {org && <span>{org.name}</span>}
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {member?.id && (
            <MemberLoginStatusBadge
              memberId={member.id}
              fallbackEnabled={member?.login_enabled !== false}
            />
          )}
          {member?.id && member?.is_guest && (
            <GuestAccessControl
              member={member}
              canManage={isAccessReady && isFeatureExcluded && !isFeatureExcluded('element_TeamLoginAccessToggle')}
            />
          )}
          {isAdmin && !isEditing && (
            <>
              <Button variant="outline" size="sm" onClick={() => setShowLayoutEditor(true)} disabled={isLayoutLoading} data-testid="button-customize-member-layout">
                <LayoutGrid className="w-4 h-4 mr-1" />
                Customize Layout
              </Button>
              <Button variant="outline" size="sm" onClick={() => setShowRulesEditor(true)} data-testid="button-member-visibility-rules">
                <Settings2 className="w-4 h-4 mr-1" />
                Rules
              </Button>
              <Button variant="outline" size="sm" onClick={() => setIsEditing(true)} data-testid="button-edit-member">
                <Pencil className="w-4 h-4 mr-1" />
                Edit
              </Button>
              {!member?.is_guest && (
                <Button variant="outline" size="sm" onClick={() => setShowMergeDialog(true)} data-testid="button-merge-member">
                  <GitMerge className="w-4 h-4 mr-1" />
                  Merge
                </Button>
              )}
              <Button 
                variant="outline" 
                size="icon" 
                onClick={() => setShowDeleteDialog(true)}
                className="text-destructive hover:text-destructive"
                data-testid="button-delete-member-detail"
              >
                <Trash2 className="w-4 h-4" />
              </Button>
            </>
          )}
          {isEditing && (
            <>
              <Button variant="ghost" size="sm" onClick={handleCancel} data-testid="button-cancel-edit-member">
                <X className="w-4 h-4 mr-1" />
                Cancel
              </Button>
              <Button 
                size="sm" 
                onClick={handleSave} 
                disabled={updateMutation.isPending} 
                data-testid="button-save-member"
              >
                {updateMutation.isPending ? (
                  <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                ) : (
                  <Save className="w-4 h-4 mr-1" />
                )}
                Save
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Tabs */}
      {activeTab !== 'overview' && <MemberGraceWarning memberId={member?.id} enabled={isAccessReady} />}
      <Tabs value={activeTab === 'balances' && !balancesPreference.visible ? 'overview' : activeTab} onValueChange={(tab) => {
        setActiveTab((current) => current === tab ? current : tab);
        const next = searchForMemberTab(searchParams, tab);
        setSearchParams(next, { replace: true });
      }}>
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
          <TabsTrigger value="roles" className="gap-1" data-testid="tab-member-roles">
            <Shield className="w-4 h-4" />
            Roles
          </TabsTrigger>
          <TabsTrigger value="badges" className="gap-1" data-testid="tab-member-badges">
            <Award className="w-4 h-4" />
            Badges
          </TabsTrigger>
          <TabsTrigger value="cpd-points" className="gap-1" data-testid="tab-member-cpd-points">
            <Trophy className="w-4 h-4" />
            {balancesPreference.cpdTabLabel}
          </TabsTrigger>
          <TabsTrigger value="learning" className="gap-1" data-testid="tab-member-learning">
            <GraduationCap className="w-4 h-4" />
            Learning
          </TabsTrigger>
          <TabsTrigger value="categories" className="gap-1" data-testid="tab-member-categories">
            <FolderTree className="w-4 h-4" />
            Categories
          </TabsTrigger>
          {balancesPreference.visible && <TabsTrigger value="balances" className="gap-1" data-testid="tab-member-balances">
            <Trophy className="w-4 h-4" />
            Balances
          </TabsTrigger>}
          <TabsTrigger value="notes" className="gap-1" data-testid="tab-member-notes">
            <StickyNote className="w-4 h-4" />
            Notes
          </TabsTrigger>
          <TabsTrigger value="communications" className="gap-1" data-testid="tab-member-communications">
            <Mail className="w-4 h-4" />
            Communications
          </TabsTrigger>
          <TabsTrigger value="forms" className="gap-1" data-testid="tab-member-forms">
            <ClipboardCheck className="w-4 h-4" />
            Forms
          </TabsTrigger>
          {shouldShowMemberMembershipTab({ member }) && (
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

        {/* Overview Tab */}
        <TabsContent value="overview" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Left column - customizable layout */}
            <div className="space-y-6">
              {effectiveLayout.cards.map(card => renderLayoutCard(card))}

              {!isEditing && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <Key className="w-4 h-4 text-blue-600" />
                      Account Actions
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {isAccessReady && isFeatureExcluded && !isFeatureExcluded('crm.members.password_reset') && (
                      <div className="space-y-3">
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
                        {generatedResetLink && (
                          <div className="space-y-1">
                            <p className="text-xs text-slate-500">Password Reset Link (valid for 24 hours)</p>
                            <div className="flex items-center gap-2">
                              <Input readOnly value={generatedResetLink} className="text-xs font-mono" data-testid="input-reset-link" />
                              <Button variant="outline" size="icon" onClick={handleCopyResetLink} data-testid="button-copy-reset-link">
                                {linkCopied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {isAccessReady && isFeatureExcluded && !isFeatureExcluded('crm.members.masquerade') && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleMasquerade}
                        disabled={isMasquerading}
                        className="w-full"
                        data-testid="button-masquerade"
                      >
                        {isMasquerading ? (
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        ) : (
                          <UserCheck className="w-4 h-4 mr-2" />
                        )}
                        Masquerade as {memberLabel}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              )}
            </div>

            {/* Right column - Organisation & Membership */}
            <div className="space-y-6">
              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-blue-600" />
                    Organisation
                  </CardTitle>
                </CardHeader>
                <CardContent className="py-3">
                  {member?.supplied_organization_name && (
                    <div className="mb-3 rounded border p-3 text-sm">
                      <p className="font-medium">Supplied organisation name</p>
                      <p>{member.supplied_organization_name}</p>
                      <p className="text-xs text-slate-500">Unverified purchase information. This does not grant organisation affiliation or access.</p>
                    </div>
                  )}
                  {isEditing ? (
                    <div className="space-y-2">
                      <Label>Organisation</Label>
                      <Select
                        value={formData.organization_id || '__none__'}
                        onValueChange={(v) => setFormData(prev => ({ ...prev, organization_id: v === '__none__' ? '' : v }))}
                      >
                        <SelectTrigger data-testid="select-member-org">
                          <SelectValue placeholder="Select organisation" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">No Organisation</SelectItem>
                          {organizations.filter(o => o.id).map(o => (
                            <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : org ? (
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center">
                        <Building2 className="w-4 h-4 text-blue-600" />
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5">
                          <p className="font-medium text-slate-900 text-sm">{org.name}</p>
                          <Link to={`/organisations/${org.id}`} className="text-slate-400 hover:text-blue-600 transition-colors" data-testid="link-go-to-org">
                            <ExternalLink className="w-3.5 h-3.5" />
                          </Link>
                        </div>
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
                  <div className="flex items-center gap-3">
                    <CalendarDays className="w-4 h-4 text-slate-400" />
                    <div>
                      <p className="text-xs text-slate-500">{memberLabel} Since</p>
                      <p className="text-sm font-medium">
                        {member.created_on ? formatDate(member.created_on) : '-'}
                      </p>
                    </div>
                  </div>
                  <Separator />
                  <MemberMembershipOverview memberId={member.id} enabled={isAccessReady} />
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
                  {linkedOrg?.guest_access_enabled && (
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
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Mail className="w-4 h-4 text-blue-600" />
                    Communication Preferences
                  </CardTitle>
                </CardHeader>
                <CardContent className="py-3 space-y-3">
                  {(() => {
                    const isOptedOutAll = communicationPreferenceData?.optedOutAll === true;
                    return (
                      <>
                        <div
                          className={`flex items-center justify-between gap-3 p-3 rounded-lg border ${isOptedOutAll ? 'bg-red-50 border-red-200' : 'bg-warning/10 border-warning/30'}`}
                          data-testid="comm-opt-out-all"
                        >
                          <div className="space-y-0.5">
                            <h4 className="text-sm font-medium text-slate-900">
                              Opt out of all communications
                            </h4>
                            <p className="text-xs text-slate-500">
                              {isOptedOutAll
                                ? "Opted out of all marketing communications"
                                : "Stop all marketing communications"}
                            </p>
                          </div>
                          <Switch
                            checked={isOptedOutAll}
                            onCheckedChange={(checked) => handleOptOutAllToggle(checked)}
                            disabled={updatingOptOutAll}
                            data-testid="switch-opt-out-all"
                          />
                        </div>

                        {communicationCategoriesLoading ? (
                          <div className="flex items-center justify-center py-4">
                            <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                          </div>
                        ) : availableCommCategories.length === 0 ? (
                          <p className="text-sm text-slate-500 text-center py-4">No communication categories available.</p>
                        ) : (
                          <div className={`space-y-2 ${isOptedOutAll ? 'opacity-50' : ''}`}>
                            {availableCommCategories.map((category) => {
                              const isSubscribed = isOptedOutAll ? false : category.isSubscribed === true;
                              return (
                                <div
                                  key={category.id}
                                  className="flex items-center justify-between gap-3 p-3 bg-slate-50 rounded-lg border border-slate-200"
                                  data-testid={`comm-category-${category.id}`}
                                >
                                  <div className="space-y-0.5">
                                    <h4 className="text-sm font-medium text-slate-900">{category.name}</h4>
                                    {category.description && (
                                      <p className="text-xs text-slate-500">{category.description}</p>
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
                        queryClient.invalidateQueries({ queryKey: ['member-detail', id] });
                        queryClient.invalidateQueries({ queryKey: ['members-paginated'] });
                        queryClient.invalidateQueries({ queryKey: ['admin-members-tags'] });
                      } catch (err) {
                        toast.error('Failed to update tags: ' + err.message);
                      }
                    }}
                  />
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* Roles Tab */}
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
                  {roles.map(role => (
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
        </TabsContent>

        <TabsContent value="badges" className="space-y-6">
          <MemberBadgesTab memberId={id} enabled={activeTab === 'badges'} />
        </TabsContent>

        <TabsContent value="cpd-points" className="space-y-6">
          <MemberRecordCpdContent
            memberId={id}
            preferences={balancesPreference}
            enabled={isAccessReady && activeTab === 'cpd-points'}
            canCorrect={isAccessReady && isFeatureExcluded && !isFeatureExcluded('cpd.points-corrections')}
          />
        </TabsContent>

        <TabsContent value="learning" className="space-y-6">
          <MemberLearningTab
            memberId={id}
            enabled={isAccessReady && activeTab === 'learning'}
            canMark={isAccessReady && (isAdmin || (isFeatureExcluded && !isFeatureExcluded('learning.assessments.mark')))}
          />
        </TabsContent>

        {/* Activity Tab */}
        <TabsContent value="activity" className="space-y-6">
          {member.created_on && (
            <Card>
              <CardContent className="py-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-purple-100 flex items-center justify-center">
                    <CalendarDays className="w-5 h-5 text-purple-600" />
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{memberLabel} Since</p>
                    <p className="font-medium text-sm" data-testid="text-member-created-date">
                      {formatDate(member.created_on)}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
          <MemberActivityTimeline
            memberId={id}
            activeTenantId={memberInfo?.tenant_id || memberInfo?.tenantId || null}
            memberEmail={member?.email}
            enabled={activeTab === 'activity'}
            title="Activity Timeline"
            emptyText="No activity found"
            emptyTestId="text-no-activity"
          />
        </TabsContent>

        {/* Categories Tab */}
        <TabsContent value="categories" className="space-y-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-4">
              <CardTitle className="text-lg flex items-center gap-2">
                <FolderTree className="w-5 h-5 text-blue-600" />
                Category Preferences
              </CardTitle>
              {member?.id && (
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

        {/* Balances Tab */}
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
                  disabled={isSavingBalances}
                  data-testid="button-save-balances"
                >
                  {isSavingBalances ? (
                    <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4 mr-1" />
                  )}
                  Save Opening Balances
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        }
        {/* Notes Tab */}
        <TabsContent value="notes" className="space-y-6">
          <MemberDocumentUpload key={id} memberId={id} />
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
                              <MemberNoteDocuments memberId={id} note={note} />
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

        {/* Communications Tab */}
        <TabsContent value="communications" className="space-y-6">
          {member.id && (
            <>
              <MemberEmails
                memberId={member.id}
                memberEmail={member.email}
                memberName={`${member.first_name || ''} ${member.last_name || ''}`.trim() || member.email}
              />
              <MemberMeetings
                key={`${member.tenant_id || ''}:${member.id}`}
                memberId={member.id}
                tenantId={member.tenant_id}
                memberName={`${member.first_name || ''} ${member.last_name || ''}`.trim() || member.email}
              />
            </>
          )}
        </TabsContent>

          <TabsContent value="forms" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ClipboardCheck className="w-5 h-5 text-blue-600" />
                  Form Submissions
                </CardTitle>
              </CardHeader>
              <CardContent>
                {formSubmissionsLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                  </div>
                ) : formSubmissionsError ? (
                  <div className="text-center py-12 text-slate-500" data-testid="text-form-submissions-error">
                    <ClipboardCheck className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                    <p>Couldn't load form submissions</p>
                    <p className="text-sm text-slate-400 mt-1">Something went wrong fetching this {memberLabel.toLowerCase()}'s submissions.</p>
                    <Button variant="outline" size="sm" className="mt-3" onClick={() => refetchFormSubmissions()} data-testid="button-retry-form-submissions">
                      Try again
                    </Button>
                  </div>
                ) : memberFormSubmissions.length === 0 ? (
                  <div className="text-center py-12 text-slate-500">
                    <ClipboardCheck className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                    <p>No form submissions for this {memberLabel.toLowerCase()}</p>
                    <p className="text-sm text-slate-400 mt-1">
                      Form submissions linked to this {memberLabel.toLowerCase()} will appear here
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {memberFormSubmissions.map(submission => {
                      const form = memberFormsMap[submission.form_id];
                      const isDeleting = deleteSubmissionId === submission.id;
                      return (
                        <div
                          key={submission.id}
                          className="p-4 bg-slate-50 dark:bg-slate-800 rounded-lg"
                          data-testid={`submission-${submission.id}`}
                        >
                          <div className="flex items-start justify-between gap-4">
                            <div className="flex-1 min-w-0">
                              <h4 className="font-medium text-slate-900 dark:text-slate-100">
                                {form?.name || 'Unknown Form'}
                              </h4>
                              <p className="text-sm text-slate-500 mt-1">
                                Submitted: {submission.created_date ? format(new Date(submission.created_date), 'dd MMM yyyy, HH:mm') : 'Unknown'}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0">
                              <Link to={`/FormSubmission/${submission.id}?back=${encodeURIComponent(`${listPath}/${id}?tab=forms`)}`}>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  data-testid={`button-view-submission-${submission.id}`}
                                >
                                  <Eye className="w-4 h-4 mr-1" />
                                  View Full
                                </Button>
                              </Link>
                              {isAdmin && (
                                <Button
                                  variant={isDeleting && deleteConfirmStep === 1 ? 'destructive' : 'outline'}
                                  size="sm"
                                  onClick={() => {
                                    if (isDeleting && deleteConfirmStep === 1) {
                                      deleteFormSubmissionMutation.mutate(submission.id);
                                    } else {
                                      setDeleteSubmissionId(submission.id);
                                      setDeleteConfirmStep(1);
                                    }
                                  }}
                                  disabled={deleteFormSubmissionMutation.isPending}
                                  data-testid={`button-delete-submission-${submission.id}`}
                                >
                                  {deleteFormSubmissionMutation.isPending && isDeleting ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <>
                                      <Trash2 className="w-4 h-4 mr-1" />
                                      {isDeleting && deleteConfirmStep === 1 ? 'Confirm Delete' : 'Delete'}
                                    </>
                                  )}
                                </Button>
                              )}
                              {isDeleting && deleteConfirmStep === 1 && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    setDeleteSubmissionId(null);
                                    setDeleteConfirmStep(0);
                                  }}
                                  data-testid={`button-cancel-delete-${submission.id}`}
                                >
                                  Cancel
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {shouldShowMemberMembershipTab({ member }) && (
            <TabsContent value="membership" className="space-y-6">
              <MemberMembershipTab memberId={member?.id} memberEmail={member?.email} memberTenantId={member?.tenant_id} />
            </TabsContent>
          )}
          {relationshipTabs.map(({ definition, side }) => (
            <TabsContent key={`${definition.id}-${side}`} value={relationshipTabValue(definition, side)} className="space-y-6">
              <RelatedRecordsPanel context={relatedRecords.context} record={member} definition={definition} side={side} showHeading={false} loadingOverlay />
            </TabsContent>
          ))}
          {activeTab.startsWith('relationship-')
            && !relationshipTabs.some(({ definition, side }) =>
              relationshipTabValue(definition, side) === activeTab)
            && (relatedRecords.data == null || relatedRecords.isFetching || relatedRecords.error) && (
            <div className="space-y-6" data-relationship-discovery>
              <RelatedRecordsDefinitionState query={relatedRecords} />
            </div>
          )}
      </Tabs>

      {/* Delete Note Confirmation Dialog */}
      <AlertDialog open={!!noteToDelete} onOpenChange={() => setNoteToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Note</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this note? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteNoteMutation.mutate(noteToDelete)}
              className="bg-red-600 hover:bg-red-700"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Member Confirmation Dialog */}
      <MemberMergeDialog
        open={showMergeDialog}
        onOpenChange={setShowMergeDialog}
        currentMember={member}
        customFields={memberCustomFields}
        organizations={organizations}
        onMerged={(result, { sourceId, targetId }) => {
          queryClient.invalidateQueries();
          // If the record we're viewing was the source and it got removed,
          // send the admin to the kept (target) record instead.
          if (sourceId === id && result?.summary?.sourceOutcome !== 'keep') {
            navigate(`${listPath}/${targetId}`);
          }
        }}
      />

      <Dialog open={showDeleteDialog} onOpenChange={(open) => { if (!open) { setShowDeleteDialog(false); setDeleteConfirmText(''); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="w-5 h-5" />
              Delete {memberLabel}
            </DialogTitle>
            <DialogDescription className="text-left space-y-3 pt-2">
              <p>
                You are about to permanently delete <strong>{member?.first_name} {member?.last_name}</strong>.
              </p>
              <div className="bg-destructive/10 border border-destructive/20 rounded-md p-3 text-destructive text-sm">
                <strong>Warning:</strong> This action cannot be undone.
              </div>
              <p className="text-sm">
                Deletion removes access and anonymises this member; it does not cancel Stripe or GoCardless payments.
                Financial records are retained. Any cancellation must be separately authorised in the billing controls.
              </p>
              <div role="status" className="text-sm">
                {deletionBilling.isFetching ? 'Checking recurring payment agreements…'
                  : deletionBilling.isError ? deletionBilling.error.message
                  : deletionBilling.data?.error || 'No unresolved recurring payment records found.'}
                {deletionBilling.data?.blockers?.map((item) => (
                  <p key={`${item.kind}-${item.id}`}>{item.provider} {item.kind}: {item.status} ({item.id})</p>
                ))}
                {deletionBilling.data?.code === 'RECURRING_BILLING_UNRESOLVED' && (
                  <p className="mt-2" data-testid="text-delete-member-cancel-first">
                    This member still has recurring payments set up. Cancel their membership first using
                    {' '}<strong>Cancel membership</strong> on the Membership tab. Once Stripe or GoCardless confirms the
                    payments have stopped, recheck here and the member can be deleted.
                  </p>
                )}
                {(deletionBilling.isError || deletionBilling.data?.success === false) && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    <Button variant="outline" size="sm" onClick={() => deletionBilling.refetch()} disabled={deletionBilling.isFetching}>
                      Recheck after resolving billing
                    </Button>
                    {deletionBilling.data?.code === 'RECURRING_BILLING_UNRESOLVED' && (
                      <Button variant="outline" size="sm" data-testid="button-delete-member-open-membership" onClick={() => {
                        setShowDeleteDialog(false);
                        setDeleteConfirmText('');
                        setActiveTab('membership');
                        setSearchParams(searchForMemberTab(searchParams, 'membership'), { replace: true });
                      }}>
                        Go to Membership tab
                      </Button>
                    )}
                  </div>
                )}
              </div>
              <p className="text-sm">
                To confirm, please type <strong>DELETE</strong> below:
              </p>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Input 
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="Type DELETE to confirm"
              data-testid="input-delete-member-confirm"
            />
          </div>
          <DialogFooter>
            <Button 
              variant="outline" 
              onClick={() => { setShowDeleteDialog(false); setDeleteConfirmText(''); }}
              data-testid="button-cancel-member-delete"
            >
              Cancel
            </Button>
            <Button 
              variant="destructive"
              onClick={() => deleteMemberMutation.mutate()}
              disabled={deleteConfirmText !== 'DELETE' || deleteMemberMutation.isPending || deletionBilling.isFetching || deletionBilling.isError || deletionBilling.data?.success !== true}
              data-testid="button-confirm-member-delete"
            >
              {deleteMemberMutation.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin mr-2" />
                  Deleting...
                </>
              ) : (
                <>
                  <Trash2 className="w-4 h-4 mr-2" />
                  Delete {memberLabel}
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {showLayoutEditor && (
        <MemberDetailLayoutEditor
          layout={effectiveLayout}
          customFields={memberCustomFields}
          orgCustomFields={orgCustomFields}
          relationshipPanels={relatedRecords.panels}
          onSave={async (newLayout) => {
            await saveLayout(newLayout);
            setShowLayoutEditor(false);
          }}
          onCancel={() => setShowLayoutEditor(false)}
          isSaving={isLayoutSaving}
        />
      )}

      <MemberFieldVisibilityRulesEditor
        open={showRulesEditor}
        onOpenChange={setShowRulesEditor}
        rulesConfig={rulesConfig}
        customFields={memberCustomFields}
        orgCustomFields={orgCustomFields}
        layoutCards={effectiveLayout?.cards || []}
        relationshipPanels={relatedRecords.panels}
        onSave={saveRules}
        onCancel={() => setShowRulesEditor(false)}
        isSaving={isRulesSaving}
      />

      <WorkflowConfirmationModal
        open={showConfirmationModal}
        onOpenChange={setShowConfirmationModal}
        pendingWorkflows={pendingWorkflows}
        onConfirm={handleConfirmWorkflow}
        onSkip={handleSkipWorkflow}
        onSkipAll={handleSkipAllWorkflows}
      />
    </div>
  );
}
