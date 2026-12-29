import { withoutProviderName } from "@shared/emailProviderWording.js";
import EventAudiencePicker from "@/components/EventAudiencePicker";
import { useState, useEffect, useRef, useCallback, lazy, Suspense } from "react";
import { resolveEventEmailPreview } from '@/lib/eventEmailPreview';
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import EmailBuilderPhoneNotice from "@/components/email-builder/EmailBuilderPhoneNotice";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { 
  Mail, ArrowLeft, Save, Send, Eye, Users, Code, 
  Loader2, TestTube2, Clock, Calendar, Search, AlertTriangle, Wand2, X, Check,
  Monitor, Smartphone, Reply, Forward, Trash2, Archive, MoreHorizontal, Star, Paperclip,
  Plus, Download, ChevronLeft, ChevronRight
} from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import CampaignEventSurveySettings from '@/components/CampaignEventSurveySettings';
import { maybeEmitPlanQuotaFromBody } from "@/lib/queryClient";
import { dispatchCampaignSendFeedback } from "@/lib/campaignSendFeedback";
import { designToHtml } from '@/components/email-builder/mjmlConverter';
import { ReadOnlyBlockPreview } from '@/components/email-builder/BlockRenderer';
import { defaultEmailDesign, normalizeEmailDesign, normalizeDuplicateDynamicTokens } from '@/components/email-builder/types';
import { applyCampaignTemplate, resolveCampaignContent } from '@/lib/campaignEmailContent';
import { campaignEditorSnapshot } from '@/lib/campaignEditorSnapshot';
import { isCampaignEditable, isCampaignSendableStatus } from '@/lib/campaignEditorState';
import { usePopupUnsavedChanges } from '@/hooks/usePopupUnsavedChanges';
import CampaignUnsavedChangesDialog from '@/components/communications/CampaignUnsavedChangesDialog';
import TestSendDialog from '@/components/TestSendDialog';
import { cn } from "@/lib/utils";
import { ChevronsUpDown } from "lucide-react";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

const EmailBuilder = lazy(() => import('@/components/email-builder/EmailBuilder').then(m => ({ default: m.default })));

const CAMPAIGN_SENDER_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getSenderEmailError(value) {
  const email = typeof value === 'string' ? value.trim() : '';
  if (email && email === value && CAMPAIGN_SENDER_EMAIL_REGEX.test(email)) return null;
  return `Enter a valid sender email address (for example, name@example.com). The current value "${email || '(empty)'}" cannot be used to send.`;
}

function getMemberSenderLabel(member) {
  return [member.first_name, member.last_name].filter(Boolean).join(" ") || member.email || "Unknown";
}

// Typeahead to pick a tenant member as the campaign sender. Selecting a member
// fills the sender fields via onSelectMember; nothing is persisted about the
// member itself — the picker is a convenience for pre-filling the inputs.
// Results are scoped to the tenant's primary organisation via the
// organization_id=__primary__ sentinel (resolved server-side).
function MemberSenderPicker({ selectedMember, onSelectMember, onClear }) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const timerRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const searchMembers = useCallback((query) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (abortRef.current) abortRef.current.abort();

    if (!query || query.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    timerRef.current = setTimeout(async () => {
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const resp = await fetch(
          `/api/members/search?q=${encodeURIComponent(query)}&limit=15&organization_id=__primary__`,
          { credentials: "include", signal: controller.signal }
        );
        if (resp.ok) {
          const data = await resp.json();
          setResults(data);
        }
      } catch (e) {
        if (e.name !== "AbortError") {
          console.error("Member search error:", e);
        }
      } finally {
        setLoading(false);
      }
    }, 300);
  }, []);

  useEffect(() => {
    if (open) {
      searchMembers(searchQuery);
    }
  }, [searchQuery, open, searchMembers]);

  useEffect(() => {
    if (!open) {
      setSearchQuery("");
      setResults([]);
    }
  }, [open]);

  const handleSelect = (memberId) => {
    const member = results.find((m) => m.id === memberId);
    if (member) onSelectMember(member);
    setOpen(false);
  };

  return (
    <div className="flex items-center gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="w-full sm:w-[320px] justify-between font-normal"
            data-testid="combobox-sender-member"
          >
            <span className="truncate">
              {selectedMember ? getMemberSenderLabel(selectedMember) : "Search members..."}
            </span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[320px] p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput
              placeholder="Search by name or email..."
              value={searchQuery}
              onValueChange={setSearchQuery}
              data-testid="combobox-sender-member-search"
            />
            <CommandList>
              {loading && (
                <div className="flex items-center justify-center py-4">
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                </div>
              )}
              {!loading && searchQuery.length >= 2 && results.length === 0 && (
                <p className="py-4 text-center text-sm text-muted-foreground">No members found.</p>
              )}
              {!loading && searchQuery.length < 2 && (
                <p className="py-4 text-center text-sm text-muted-foreground">Type at least 2 characters to search.</p>
              )}
              <CommandGroup>
                {results.map((m) => {
                  const label = getMemberSenderLabel(m);
                  return (
                    <CommandItem
                      key={m.id}
                      value={m.id}
                      onSelect={() => handleSelect(m.id)}
                      data-testid={`combobox-sender-member-option-${m.id}`}
                    >
                      <Check className={cn("mr-2 h-4 w-4", selectedMember?.id === m.id ? "opacity-100" : "opacity-0")} />
                      <div className="flex flex-col min-w-0">
                        <span className="text-sm truncate">{label}</span>
                        {m.email && <span className="text-xs text-muted-foreground truncate">{m.email}</span>}
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {selectedMember && (
        <Button
          variant="ghost"
          size="icon"
          onClick={onClear}
          title="Clear selected member"
          data-testid="button-clear-sender-member"
        >
          <X className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

export default function EmailCampaignEdit() {
  const navigate = useNavigate();
  const { id } = useParams();
  const queryClient = useQueryClient();
  const isEditing = id && id !== 'new';

  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [showSendConfirmDialog, setShowSendConfirmDialog] = useState(false);
  const [testSending, setTestSending] = useState(false);
  const [editorTab, setEditorTab] = useState('html');
  const [showVisualEditor, setShowVisualEditor] = useState(false);
  const isMobile = useIsMobile();
  const [contentReplacement, setContentReplacement] = useState(null);
  const hydratedCampaignId = useRef(null);
  const [showPreview, setShowPreview] = useState(false);
  const [previewMode, setPreviewMode] = useState('desktop');
  const [recipientPreviewCount, setRecipientPreviewCount] = useState(null);
  const [recipientStats, setRecipientStats] = useState(null);
  const [loadingRecipientCount, setLoadingRecipientCount] = useState(false);
  const [showTestEmailDialog, setShowTestEmailDialog] = useState(false);
  const [scheduleMode, setScheduleMode] = useState('immediate');

  const [showRecipientListDialog, setShowRecipientListDialog] = useState(false);
  const [recipientList, setRecipientList] = useState([]);
  const [recipientDetailedLists, setRecipientDetailedLists] = useState(null);
  const [loadingRecipientList, setLoadingRecipientList] = useState(false);
  const [recipientTab, setRecipientTab] = useState('filtered');
  const [serverRecipientCount, setServerRecipientCount] = useState(null);
  const [serverChannelStats, setServerChannelStats] = useState(null);
  const [loadingServerCount, setLoadingServerCount] = useState(false);
  const [serverCountError, setServerCountError] = useState(null);
  const [recipientCountMismatch, setRecipientCountMismatch] = useState(false);
  const [trialWarning, setTrialWarning] = useState(null);
  const [recipientPage, setRecipientPage] = useState(1);
  const RECIPIENTS_PER_PAGE = 50;

  const [selectedListIds, setSelectedListIds] = useState([]);
  const [directAudienceType, setDirectAudienceType] = useState('audience_list');
  const [selectedEventIds, setSelectedEventIds] = useState([]);
  const selectedAudienceIds = directAudienceType === 'audience_list' ? selectedListIds : selectedEventIds;
  const campaignTargetAudiences = [{ type: directAudienceType, ids: selectedAudienceIds }];
  const [senderMember, setSenderMember] = useState(null);
  const [reviewSelections, setReviewSelections] = useState({ audience: false, category: false });
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [reviewResolved, setReviewResolved] = useState(false);

  const [formData, setFormData] = useState({
    name: '',
    subject: '',
    from_name: '',
    from_email: '',
    reply_to: '',
    email_template_id: '',
    html_content: '',
    design_json: null,
    event_survey_context: null,
    target_audiences: [],
    deliver_to_inbox_when_opted_out: false,
    communication_category_id: '',
    scheduled_at: '',
    is_test_mode: false
  });
  const [editorMode, setEditorMode] = useState('visual');
  const savedRecordId = useRef(null);
  const saveBusy = useRef(false);
  const snapshot = campaignEditorSnapshot({ formData, directAudienceType, selectedAudienceIds,
    scheduleMode, reviewSelections, reviewConfirmed });
  const latestSnapshot = useRef(snapshot);
  latestSnapshot.current = snapshot;
  const baseline = useRef(isEditing ? null : snapshot);
  const isReadOnlyRef = useRef(false);
  const leaveGuard = usePopupUnsavedChanges({
    isDirty: () => !isReadOnlyRef.current && (saveBusy.current || (baseline.current !== null && baseline.current !== latestSnapshot.current)),
    busy: saving,
    onSave: ({ leave }) => handleSaveCampaign({ replaceCreatedRoute: !leave, forNavigation: true }),
  });
  // Identity changes must not reuse an earlier campaign's fields or baseline.
  // A create -> saved URL replacement, however, retains this editor and its edits.
  const routeIdentity = useRef(id);
  useEffect(() => {
    if (routeIdentity.current === id) return;
    routeIdentity.current = id;
    if (savedRecordId.current === id) {
      hydratedCampaignId.current = id;
      return;
    }
    savedRecordId.current = null;
    baseline.current = null;
    hydratedCampaignId.current = null;
    setSelectedListIds([]);
    setSelectedEventIds([]);
    setSenderMember(null);
    setShowVisualEditor(false);
    setReviewSelections({ audience: false, category: false });
    setReviewConfirmed(false);
    setReviewResolved(false);
    if (!isEditing) {
      const emptyForm = { name: '', subject: '', from_name: '', from_email: '', reply_to: '',
        email_template_id: '', html_content: '', design_json: null, event_survey_context: null,
        target_audiences: [], deliver_to_inbox_when_opted_out: false,
        communication_category_id: '', scheduled_at: '', is_test_mode: false };
      setFormData(emptyForm);
      baseline.current = campaignEditorSnapshot({ formData: emptyForm, directAudienceType: 'audience_list',
        selectedAudienceIds: [], scheduleMode: 'immediate',
        reviewSelections: { audience: false, category: false }, reviewConfirmed: false });
      setDirectAudienceType('audience_list');
      setScheduleMode('immediate');
      setEditorMode('visual');
    }
  }, [id, isEditing]);
  useEffect(() => {
    if (baseline.current === null && (!isEditing || hydratedCampaignId.current === id)) {
      baseline.current = snapshot;
    }
  }, [snapshot, id, isEditing]);
  const hasSurveyToken = /\{\{(?:event_(?:survey_url|survey_list|sponsors)|attendee_(?:first_name|last_name|name|email))\}\}|\[\[(?:event\.(?:survey_url|sponsors)|event_survey_list|attendee\.(?:first_name|last_name|email))\]\]/i.test(`${formData.subject}\n${formData.html_content}`);
  const { data: surveyPreview, error: surveyPreviewError } = useQuery({
    queryKey: ['campaign-event-survey-preview', formData.event_survey_context, formData.subject, formData.html_content],
    enabled: hasSurveyToken,
    retry: false,
    queryFn: async () => {
      const response = await fetch('/api/email-campaigns/preview-survey', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event_survey_context: formData.event_survey_context, subject: formData.subject, html_content: formData.html_content }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not preview event survey');
      return result;
    },
  });
  const resolveSurveyPreview = html => resolveEventEmailPreview(html, surveyPreview);

  const { data: campaign, isLoading: campaignLoading } = useQuery({
    queryKey: ['email-campaign', id],
    queryFn: async () => {
      if (!isEditing) return null;
      const response = await fetch(`/api/email-campaigns/${id}`, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch campaign');
      return response.json();
    },
    enabled: isEditing,
    staleTime: 30000
  });

  useEffect(() => {
    if (campaign && hydratedCampaignId.current !== id) {
      hydratedCampaignId.current = id;
      setReviewSelections({ audience: false, category: false });
      setReviewConfirmed(false);
      setReviewResolved(false);
      const content = resolveCampaignContent(campaign);
      setEditorMode(content.editorMode);
      let audiences = campaign.target_audiences;
      if (!Array.isArray(audiences) || audiences.length === 0) {
        if (campaign.target_type) {
          audiences = [{ type: campaign.target_type, ids: campaign.target_ids || [] }];
        } else {
          audiences = [];
        }
      }
      const listAudience = audiences.find(a => a.type === 'audience_list');
      const eventAudience = audiences.find(a => ['event_attendees', 'event_waiting_list'].includes(a.type));
      setDirectAudienceType(eventAudience?.type || 'audience_list');
      setSelectedEventIds(eventAudience?.ids || []);
      setSelectedListIds(listAudience?.ids || []);
      const hydratedForm = {
        name: campaign.name || '',
        subject: campaign.subject || '',
        from_name: campaign.from_name || '',
        from_email: campaign.from_email || '',
        reply_to: campaign.reply_to || '',
        email_template_id: campaign.email_template_id || '',
        html_content: content.html_content,
        design_json: content.design_json,
        event_survey_context: campaign.event_survey_context || null,
        target_audiences: audiences,
        deliver_to_inbox_when_opted_out: campaign.deliver_to_inbox_when_opted_out === true,
        communication_category_id: campaign.communication_category_id || '',
        scheduled_at: campaign.scheduled_at ? new Date(campaign.scheduled_at).toISOString().slice(0, 16) : '',
        is_test_mode: campaign.is_test_mode || false
      };
      setFormData(hydratedForm);
      setScheduleMode(campaign.scheduled_at ? 'scheduled' : 'immediate');
      baseline.current = campaignEditorSnapshot({
        formData: hydratedForm, directAudienceType: eventAudience?.type || 'audience_list',
        selectedAudienceIds: eventAudience?.ids || listAudience?.ids || [],
        scheduleMode: campaign.scheduled_at ? 'scheduled' : 'immediate',
        reviewSelections: { audience: false, category: false }, reviewConfirmed: false,
      });
    }
  }, [campaign, id]);

  const { data: footerData, isLoading: footerLoading, error: footerError } = useQuery({
    queryKey: ['email-footer-preview'],
    queryFn: async () => {
      const response = await fetch('/api/email-campaigns/preview-footer', { credentials: 'include' });
      if (!response.ok) {
        console.error('[Footer Preview] Response not ok:', response.status);
        return { footer: null, hasFooter: false, error: true };
      }
      return response.json();
    },
    staleTime: 60000
  });

  const { data: emailTemplates = [] } = useQuery({
    queryKey: ['email-templates'],
    queryFn: async () => {
      try {
        return await base44.entities.EmailTemplate.list({ filter: { is_active: true } });
      } catch (e) {
        return [];
      }
    },
    staleTime: 60000
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['communication-categories'],
    queryFn: async () => {
      try {
        return await base44.entities.CommunicationCategory.list();
      } catch (e) {
        return [];
      }
    },
    staleTime: 60000
  });


  const { data: audienceLists = [] } = useQuery({
    queryKey: ['audience-lists'],
    queryFn: async () => {
      try {
        const response = await fetch('/api/audience-lists', { credentials: 'include' });
        if (!response.ok) return [];
        return response.json();
      } catch (e) {
        return [];
      }
    },
    staleTime: 60000
  });
  const affectedSelectedList = audienceLists.find(
    list => directAudienceType === 'audience_list' && list.category_review_required && selectedListIds.includes(list.id)
  );

  useEffect(() => {
    if (selectedAudienceIds.length > 0) {
      setFormData(prev => ({
        ...prev,
        target_audiences: [{ type: directAudienceType, ids: selectedAudienceIds }]
      }));
    }
  }, [selectedListIds, selectedEventIds, directAudienceType]);

  useEffect(() => {
    const fetchRecipientCount = async () => {
      if (selectedAudienceIds.length === 0 || affectedSelectedList) {
        setRecipientPreviewCount(null);
        setRecipientStats(null);
        return;
      }

      const audiences = [{ type: directAudienceType, ids: selectedAudienceIds }];

      setLoadingRecipientCount(true);
      try {
        const response = await fetch('/api/email-campaigns/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ 
            campaignId: 'preview',
            deliver_to_inbox_when_opted_out: formData.deliver_to_inbox_when_opted_out,
            preview: true,
            targetAudiences: audiences,
            communicationCategoryId: formData.communication_category_id || null
          })
        });
        if (response.ok) {
          const data = await response.json();
          setRecipientPreviewCount(data.recipientCount);
          setRecipientStats(data.stats || null);
        }
      } catch (e) {
        console.error('Failed to fetch recipient count:', e);
      } finally {
        setLoadingRecipientCount(false);
      }
    };

    const debounceTimer = setTimeout(fetchRecipientCount, 300);
    return () => clearTimeout(debounceTimer);
  }, [selectedListIds, selectedEventIds, directAudienceType, formData.communication_category_id, formData.deliver_to_inbox_when_opted_out, affectedSelectedList]);

  const linkedTemplate = emailTemplates.find(t => t.id === formData.email_template_id);
  const canReloadVisualTemplate = linkedTemplate && linkedTemplate.editor_type !== 'html' && normalizeEmailDesign(linkedTemplate.design_json);
  const hasCurrentContent = !!(formData.html_content.trim() || formData.design_json);
  const categoryReviewRequired = Boolean(campaign?.category_review_required) && !reviewResolved;
  const categoryReviewReady = reviewSelections.audience && reviewSelections.category && reviewConfirmed;
  const isReadOnly = isEditing && Boolean(campaign) && !isCampaignEditable(campaign, { categoryReviewRequired });
  isReadOnlyRef.current = isReadOnly;
  const hasUnsavedChanges = !isReadOnly && baseline.current !== null && baseline.current !== snapshot;
  const senderEmailError = getSenderEmailError(formData.from_email);

  const applyTemplate = (template) => {
    const next = applyCampaignTemplate(formData, template);
    setFormData(next);
    setEditorMode(resolveCampaignContent(next).editorMode);
    setShowVisualEditor(false);
  };

  const startNewDesign = () => {
    const design = normalizeEmailDesign(defaultEmailDesign);
    setFormData(prev => ({ ...prev, design_json: design, html_content: designToHtml(design) }));
    setEditorMode('visual');
    setShowVisualEditor(true);
  };

  const openVisualEditor = () => {
    if (isReadOnly) return;
    if (formData.design_json) setShowVisualEditor(true);
    else if (hasCurrentContent) setContentReplacement({ type: 'blank' });
    // Merely opening a blank builder is a display action. Its first authored
    // change supplies the design; do not turn an untouched new draft dirty.
    else setShowVisualEditor(true);
  };

  const handleTemplateSelect = (templateId) => {
    if (isReadOnly) return;
    const actualId = templateId === 'none' ? null : templateId;
    if (!actualId) {
      // Unlinking is not a request to discard the campaign's content.
      setFormData(prev => ({ ...prev, email_template_id: null }));
      return;
    }
    const template = emailTemplates.find(t => t.id === actualId);
    if (!template) return;
    if (hasCurrentContent) setContentReplacement({ type: 'template', template });
    else applyTemplate(template);
  };

  const handleSaveCampaign = async ({ replaceCreatedRoute = true, forNavigation = false } = {}) => {
    if (isReadOnly) {
      toast.error('This campaign can no longer be edited.');
      return false;
    }
    if (saveBusy.current) return false;
    if (!formData.name || !formData.subject) {
      toast.error('Name and subject are required');
      return false;
    }

    saveBusy.current = true;
    const submittedSnapshot = snapshot;
    setSaving(true);
    try {
      if (selectedAudienceIds.length === 0) {
        toast.error('Please select at least one audience list or event before saving');
        setSaving(false);
        return false;
      }
      if (affectedSelectedList) {
        toast.error(`Remove the affected list “${affectedSelectedList.name}” and select or create a valid replacement list before saving.`);
        setSaving(false);
        return false;
      }
      let saveData = { ...formData };
      saveData.target_audiences = campaignTargetAudiences;
      saveData.target_type = directAudienceType;
      saveData.target_ids = selectedAudienceIds;
      if (saveData.communication_category_id === '') {
        saveData.communication_category_id = null;
      }
      if (saveData.email_template_id === '' || saveData.email_template_id === 'none') {
        saveData.email_template_id = null;
      }
      // Only an explicit audience/category review acknowledgement may clear
      // the server marker. Ordinary content saves deliberately omit this.
      if (categoryReviewRequired && categoryReviewReady) {
        saveData.category_review_confirmed = true;
      }
      if (saveData.design_json && Array.isArray(saveData.design_json.blocks)) {
        // Guard: repair duplicated dynamic tokens before persisting.
        const { design: repairedDesign, changed } = normalizeDuplicateDynamicTokens(saveData.design_json);
        if (changed) saveData.design_json = repairedDesign;
        try {
          const fHtml = footerData?.hasFooter ? footerData.footer : null;
          const freshHtml = designToHtml(saveData.design_json, { footerHtml: fHtml });
          if (freshHtml) {
            saveData.html_content = freshHtml;
          }
        } catch (e) {
          console.warn('[Save] Failed to regenerate HTML from design, using existing html_content');
        }
      }

      const recordId = savedRecordId.current || (isEditing ? id : null);
      const url = recordId
        ? `/api/email-campaigns/${recordId}`
        : '/api/email-campaigns';
      
      const response = await fetch(url, {
        method: recordId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(saveData)
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        if (response.status === 409 && isEditing) {
          queryClient.invalidateQueries({ queryKey: ['email-campaign', id] });
        }
        throw new Error(error.error || 'Failed to save campaign');
      }

      const result = await response.json();
      if (result.success === false || (!recordId && !result.id)) {
        throw new Error(result.error || 'The campaign save was not confirmed. Please retry.');
      }
      const unchangedDuringSave = latestSnapshot.current === submittedSnapshot;
      savedRecordId.current = recordId || result.id;
      const resolvedReview = categoryReviewRequired && categoryReviewReady && result.category_review_required !== true;
      const savedSnapshot = campaignEditorSnapshot({
        formData: saveData, directAudienceType, selectedAudienceIds, scheduleMode,
        reviewSelections: resolvedReview ? { audience: false, category: false } : reviewSelections,
        reviewConfirmed: resolvedReview ? false : reviewConfirmed,
      });
      baseline.current = savedSnapshot;
      // Apply normalized content only if it cannot overwrite edits made in flight.
      if (unchangedDuringSave) {
        setFormData(prev => ({ ...prev, design_json: saveData.design_json, html_content: saveData.html_content }));
        latestSnapshot.current = savedSnapshot;
      }
      if (
        categoryReviewRequired
        && categoryReviewReady
        && result.category_review_required !== true
      ) {
        setReviewResolved(true);
        setReviewConfirmed(false);
        setReviewSelections({ audience: false, category: false });
      }
      toast.success(isEditing ? 'Campaign updated' : 'Campaign created');
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
      if (isEditing) {
        queryClient.setQueryData(['email-campaign', id], (prev) => (prev ? { ...prev, ...result } : result));
        queryClient.invalidateQueries({ queryKey: ['email-campaign', id] });
      }
      
      if (!isEditing && replaceCreatedRoute) {
        leaveGuard.withoutBlocking(() => navigate(`/EmailCampaignEdit/${savedRecordId.current}`, { replace: true }));
      }
      if (forNavigation && !unchangedDuringSave) {
        toast.error('Changes made while saving are still unsaved. Save again before leaving.');
        return false;
      }
      return true;
    } catch (error) {
      toast.error(withoutProviderName(error.message));
      return false;
    } finally {
      saveBusy.current = false;
      setSaving(false);
    }
  };

  const handleTestSend = async (recipients, sourceRecipientEmail = null) => {
    if (JSON.stringify(formData.event_survey_context) !== JSON.stringify(campaign?.event_survey_context || null)) {
      toast.error('Save the campaign event survey settings before sending a test.');
      return;
    }
    if (!isEditing) {
      toast.error('Please save the campaign first before sending a test');
      return;
    }

    if (!formData.subject || !formData.html_content) {
      toast.error('Subject and content are required for test send');
      return;
    }

    if (senderEmailError) {
      toast.error(senderEmailError);
      return;
    }

    const list = Array.isArray(recipients) ? recipients : [recipients];
    if (list.length === 0) return;

    setTestSending(true);
    try {
      const response = await fetch('/api/email-campaigns/test-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          campaignId: id,
          testEmails: list,
          sourceRecipientEmail,
        })
      });

      const result = await response.json();

      if (!response.ok && !result?.failures) {
        throw new Error(result.error || 'Failed to send test email');
      }

      const succeeded = result.succeededCount ?? (result.sentTo ? result.sentTo.length : 0);
      const failed = result.failedCount ?? (result.failures ? result.failures.length : 0);

      if (succeeded > 0 && failed === 0) {
        toast.success(result.message || `Test email sent to ${succeeded} recipient${succeeded > 1 ? 's' : ''}`);
      } else if (succeeded > 0 && failed > 0) {
        const failedList = (result.failures || []).map((f) => f.email).join(', ');
        toast.warning(
          `Sent to ${succeeded} of ${succeeded + failed} recipients. Failed: ${withoutProviderName(failedList)}`
        );
      } else {
        const failedList = (result.failures || []).map((f) => f.email).join(', ');
        toast.error(result.message || `Failed to send test email${failedList ? ` to ${failedList}` : ''}`);
      }

      setShowTestEmailDialog(false);
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    } finally {
      setTestSending(false);
    }
  };

  const handleOpenSendConfirm = async () => {
    if (!isEditing || !id || isReadOnly || saving || sending) return;
    if (senderEmailError) {
      toast.error(senderEmailError);
      return;
    }
    if (saveBusy.current || (baseline.current !== null && baseline.current !== latestSnapshot.current)) {
      const saved = await handleSaveCampaign({ replaceCreatedRoute: false });
      if (!saved) return;
      if (baseline.current !== null && baseline.current !== latestSnapshot.current) {
        toast.error('Please save your changes before sending.');
        return;
      }
    }
    setShowSendConfirmDialog(true);
    setLoadingServerCount(true);
    setServerRecipientCount(null);
    setServerChannelStats(null);
    setServerCountError(null);
    setRecipientCountMismatch(false);
    setTrialWarning(null);
    try {
      const response = await fetch('/api/email-campaigns/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ campaignId: id, preview: true })
      });
      if (response.ok) {
        const data = await response.json();
        setServerRecipientCount(data.recipientCount);
        setServerChannelStats(data.stats || null);
        setTrialWarning(data.trialWarning || null);
        if (recipientPreviewCount !== null && data.recipientCount !== recipientPreviewCount) {
          setRecipientCountMismatch(true);
        }
      } else {
        const data = await response.json().catch(() => null);
        setServerCountError(data?.error || `Recipient count failed (HTTP ${response.status})`);
      }
    } catch (e) {
      console.error('Failed to fetch server-side recipient count:', e);
      setServerCountError('Recipient count could not be loaded. Check your connection and try again.');
    } finally {
      setLoadingServerCount(false);
    }
  };

  const handleSendCampaign = async () => {
    if (isReadOnly || !isCampaignSendableStatus(campaign)) {
      toast.error('This campaign can no longer be sent from the editor.');
      return;
    }
    if (saveBusy.current || (baseline.current !== null && baseline.current !== latestSnapshot.current)) {
      toast.error('Please save your changes before sending.');
      return;
    }
    if (JSON.stringify(formData.event_survey_context) !== JSON.stringify(campaign?.event_survey_context || null)) {
      toast.error('Save the campaign event survey settings before sending.');
      return;
    }
    if (!isEditing) {
      toast.error('Please save the campaign first');
      return;
    }

    if (senderEmailError) {
      toast.error(senderEmailError);
      return;
    }

    setSending(true);
    setShowSendConfirmDialog(false);
    try {
      const payload = { campaignId: id };

      if (scheduleMode === 'scheduled' && formData.scheduled_at) {
        payload.scheduledAt = new Date(formData.scheduled_at).toISOString();
      }

      const response = await fetch('/api/email-campaigns/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload)
      });

      const result = await response.json();

      if (!response.ok) {
        maybeEmitPlanQuotaFromBody(result);
        throw new Error(result.error || 'Failed to send campaign');
      }

      if (scheduleMode === 'scheduled') {
        toast.success('Campaign scheduled successfully');
      } else {
        dispatchCampaignSendFeedback(result, toast);
      }

      baseline.current = latestSnapshot.current;
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
      queryClient.invalidateQueries({ queryKey: ['email-campaign', id] });
      leaveGuard.withoutBlocking(() => navigate('/CommunicationsManagement'));
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    } finally {
      setSending(false);
    }
  };

  const hasAudienceSelected = selectedAudienceIds.length > 0;
  const canSendCampaign = isEditing && 
    !isReadOnly &&
    isCampaignSendableStatus(campaign) &&
    formData.subject && 
    formData.html_content && 
    !senderEmailError &&
    hasAudienceSelected &&
    !affectedSelectedList &&
    !categoryReviewRequired &&
    (scheduleMode === 'immediate' || formData.scheduled_at);

  if (isEditing && campaignLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="container mx-auto py-6 max-w-5xl">
      <div className="flex items-center justify-between mb-6 max-lg:flex-wrap max-lg:gap-3">
        <div className="flex items-center gap-4">
          <Button 
            variant="ghost" 
            size="icon"
            onClick={() => navigate('/CommunicationsManagement')}
            data-testid="button-back"
          >
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold">
              {isEditing ? 'Edit Campaign' : 'Create Campaign'}
            </h1>
            <p className="text-muted-foreground">
              Configure your email campaign settings and content
            </p>
          </div>
        </div>
        
        <div className="flex items-center gap-2 max-lg:flex-wrap">
          <Button
            variant="outline"
            onClick={() => {
              if (!isEditing) {
                toast.error('Please save the campaign first before sending a test');
                return;
              }
              setShowTestEmailDialog(true);
            }}
            disabled={testSending || !formData.subject || !formData.html_content || Boolean(senderEmailError)}
            data-testid="button-test-send"
          >
            {testSending ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Sending...
              </>
            ) : (
              <>
                <TestTube2 className="w-4 h-4 mr-2" />
                Send Test
              </>
            )}
          </Button>
          <Button
            onClick={handleSaveCampaign}
            disabled={saving || isReadOnly}
            data-testid="button-save-campaign"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Save className="w-4 h-4 mr-2" />
                {isEditing ? 'Update' : 'Save'} Campaign
              </>
            )}
          </Button>
          {isEditing && (
            <Button
              onClick={handleOpenSendConfirm}
              disabled={!canSendCampaign || sending || saving}
              className="bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-700 hover:to-emerald-700"
              data-testid="button-send-campaign"
            >
              {sending ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Sending...
                </>
              ) : (
                <>
                  <Send className="w-4 h-4 mr-2" />
                  {scheduleMode === 'scheduled' ? 'Schedule' : 'Send'} Campaign
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      <div className="space-y-6">
        {isReadOnly && (
          <Alert className="border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40" data-testid="alert-campaign-read-only">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <AlertDescription>
              {campaign?.archived_at
                ? 'This campaign is archived and cannot be edited or sent. Restore it from Communications Management to make changes.'
                : `This campaign is currently ${campaign?.status} and can no longer be edited or sent from the editor.`}
            </AlertDescription>
          </Alert>
        )}
        {categoryReviewRequired && (
          <Alert className="border-warning/50 bg-warning/5" data-testid="alert-category-review-required">
            <AlertTriangle className="h-4 w-4 text-warning" />
            <AlertDescription className="space-y-3">
              <div>
                <p className="font-medium">Audience review required</p>
                <p>
                  The subscription category “{campaign?.deleted_category_name || 'previously used by this campaign'}” was deleted.
                  Sending, scheduling, and resuming are blocked until you explicitly review both the audience lists and subscription category, then save.
                </p>
              </div>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={reviewConfirmed}
                  onChange={(event) => setReviewConfirmed(event.target.checked)}
                  disabled={!reviewSelections.audience || !reviewSelections.category}
                  className="mt-0.5"
                  data-testid="checkbox-confirm-category-review"
                />
                <span>I have reviewed the selected audience and category and want to use them for this campaign.</span>
              </label>
              {(!reviewSelections.audience || !reviewSelections.category) && (
                <p className="text-xs">Change or re-select at least one audience list and the subscription category below to enable confirmation.</p>
              )}
            </AlertDescription>
          </Alert>
        )}
        <fieldset disabled={isReadOnly} className={cn("space-y-6", isReadOnly && "opacity-75")}>
        <Card>
          <CardHeader className="pb-4">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Mail className="w-5 h-5 text-blue-600" />
              Campaign Details
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="min-w-0 space-y-2">
                <Label htmlFor="name">Campaign Name *</Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g., January Newsletter"
                  data-testid="input-campaign-name"
                />
              </div>
              <div className="min-w-0 space-y-2">
                <Label htmlFor="subject">Email Subject *</Label>
                <Input
                  id="subject"
                  value={formData.subject}
                  onChange={(e) => setFormData(prev => ({ ...prev, subject: e.target.value }))}
                  placeholder="e.g., Your Monthly Update"
                  data-testid="input-campaign-subject"
                />
              </div>
            </div>
            <CampaignEventSurveySettings wideLayout value={formData.event_survey_context} onChange={value => setFormData(prev => ({ ...prev, event_survey_context: value }))} />
            {hasSurveyToken && surveyPreviewError && <p role="alert" className="text-sm text-destructive">{surveyPreviewError.message}</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-4">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Send className="w-5 h-5 text-blue-600" />
              Sender Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Use a member as sender</Label>
              <MemberSenderPicker
                selectedMember={senderMember}
                onSelectMember={(member) => {
                  setSenderMember(member);
                  const fullName = [member.first_name, member.last_name].filter(Boolean).join(" ");
                  setFormData(prev => ({
                    ...prev,
                    from_name: fullName || prev.from_name,
                    from_email: member.email || prev.from_email,
                    reply_to: member.email || prev.reply_to
                  }));
                }}
                onClear={() => setSenderMember(null)}
              />
              <p className="text-xs text-muted-foreground">
                Picking a member fills the fields below from their record. You can still edit them — what's in the fields is what gets saved.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="from_name">From Name</Label>
                <Input
                  id="from_name"
                  value={formData.from_name}
                  onChange={(e) => setFormData(prev => ({ ...prev, from_name: e.target.value }))}
                  placeholder="e.g., ACME Company"
                  data-testid="input-from-name"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="from_email">From Email</Label>
                <Input
                  id="from_email"
                  type="email"
                  value={formData.from_email}
                  onChange={(e) => setFormData(prev => ({ ...prev, from_email: e.target.value }))}
                  placeholder="e.g., news@company.com"
                  aria-invalid={Boolean(senderEmailError)}
                  aria-describedby={senderEmailError ? "from-email-error" : undefined}
                  data-testid="input-from-email"
                />
                {senderEmailError && (
                  <p id="from-email-error" className="text-xs text-destructive" data-testid="error-from-email">
                    {senderEmailError}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="reply_to">Reply-To Email</Label>
                <Input
                  id="reply_to"
                  type="email"
                  value={formData.reply_to}
                  onChange={(e) => setFormData(prev => ({ ...prev, reply_to: e.target.value }))}
                  placeholder="e.g., support@company.com"
                  data-testid="input-reply-to"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-4">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Users className="w-5 h-5 text-blue-600" />
              Target Audience
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Audience type</Label>
              <Select value={directAudienceType} onValueChange={value => {
                setDirectAudienceType(value);
                if (categoryReviewRequired) { setReviewSelections(prev => ({ ...prev, audience: true })); setReviewConfirmed(false); }
              }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="audience_list">Audience lists</SelectItem>
                  <SelectItem value="event_attendees">Event attendees</SelectItem>
                  <SelectItem value="event_waiting_list">Event waiting list</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {directAudienceType !== 'audience_list' && <div className="space-y-2">
              <Label>Select events</Label>
              {directAudienceType === 'event_waiting_list' && <p className="text-xs text-muted-foreground">Active waiting list contacts only. Withdrawn entries are excluded at send time. This does not subscribe anyone to unrelated marketing.</p>}
              <EventAudiencePicker waitingListOnly={directAudienceType === 'event_waiting_list'} value={selectedEventIds} onChange={ids => {
                setSelectedEventIds(ids);
                if (categoryReviewRequired) { setReviewSelections(prev => ({ ...prev, audience: true })); setReviewConfirmed(false); }
              }} />
            </div>}
            {directAudienceType === 'audience_list' && (
            <div className="space-y-2">
              <Label>Select Lists</Label>
              <p className="text-xs text-muted-foreground">
                Choose one or more lists to send this campaign to. Lists are managed in Communications.
              </p>
              <p className="text-xs text-muted-foreground">
                Lists marked “Review required” were affected by a deleted category and cannot be selected. Create or select a valid replacement list.
              </p>
              {audienceLists.length === 0 ? (
                <div className="text-sm text-muted-foreground py-4 text-center border rounded-md">
                  No lists found. Create lists in Communications first.
                </div>
              ) : (
                <div className="border rounded-md p-3 max-h-48 overflow-y-auto space-y-2 bg-background">
                  {audienceLists.map(list => {
                    const isAffected = list.category_review_required === true;
                    const isSelected = selectedListIds.includes(list.id);
                    return (
                    <div
                      key={list.id}
                      className={cn("flex items-center gap-2", isAffected ? "text-muted-foreground" : "cursor-pointer")}
                      data-testid={`list-option-${list.id}`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={isAffected}
                        onChange={(e) => {
                          if (categoryReviewRequired) {
                            setReviewSelections(prev => ({ ...prev, audience: true }));
                            setReviewConfirmed(false);
                          }
                          if (e.target.checked) {
                            setSelectedListIds(prev => [...prev, list.id]);
                          } else {
                            setSelectedListIds(prev => prev.filter(i => i !== list.id));
                          }
                        }}
                        className="rounded"
                      />
                      <span className="text-sm font-medium flex-1">{list.name}</span>
                      {isAffected && (
                        <>
                          <span className="text-xs rounded border border-warning/50 px-2 py-0.5 text-warning">
                            Review required{list.deleted_category_name ? `: ${list.deleted_category_name}` : ''}
                          </span>
                          {isSelected && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setSelectedListIds(prev => prev.filter(id => id !== list.id));
                                if (categoryReviewRequired) {
                                  setReviewSelections(prev => ({ ...prev, audience: true }));
                                  setReviewConfirmed(false);
                                }
                              }}
                              data-testid={`button-remove-affected-list-${list.id}`}
                            >
                              Remove
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  )})}
                </div>
              )}
            </div>

            )}
            <div className="space-y-2">
              <Label>Subscription Category</Label>
              <p className="text-xs text-muted-foreground">
                The selected lists will be filtered through this category: members who have opted out of this category or all communications will be excluded.
              </p>
              <Select
                value={formData.communication_category_id || '__none__'}
                onValueChange={(value) => {
                  if (categoryReviewRequired) {
                    setReviewSelections(prev => ({ ...prev, category: true }));
                    setReviewConfirmed(false);
                  }
                  setFormData(prev => ({
                    ...prev,
                    communication_category_id: value === '__none__' ? '' : value
                  }));
                }}
              >
                <SelectTrigger data-testid="select-campaign-category">
                  <SelectValue placeholder="Select a subscription category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">No category filter</SelectItem>
                  {categories.filter(c => c.is_active !== false).map(cat => (
                    <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" data-testid="campaign-inbox-opted-out"
                  checked={formData.deliver_to_inbox_when_opted_out}
                  disabled={!!campaign?.preparation_generation || (campaign && !['draft', 'scheduled'].includes(campaign.status))}
                  onChange={event => setFormData(prev => ({ ...prev, deliver_to_inbox_when_opted_out: event.target.checked }))} />
                Deliver to member inbox even if email is opted out
              </label>
              <p className="text-xs text-muted-foreground">
                Email consent is still enforced and saved preferences are not changed. Your organisation must establish an appropriate lawful basis and honour applicable marketing objections across channels. Inbox delivery does not automatically make a campaign GDPR compliant.
              </p>
              {formData.deliver_to_inbox_when_opted_out && recipientStats && <p className="text-sm">
                {recipientStats.emailEligible ?? 0} email eligible · {recipientStats.inboxOnly ?? 0} inbox-only candidates. Eligibility is checked again at delivery.
              </p>}
            </div>

            {hasAudienceSelected && (
              <div className="bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-md p-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex-1 min-w-0">
                    {loadingRecipientCount ? (
                      <div className="flex items-center gap-2 text-blue-700 dark:text-blue-300">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Calculating recipients...</span>
                      </div>
                    ) : recipientPreviewCount !== null && recipientStats ? (
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-blue-700 dark:text-blue-300">
                          <Mail className="w-4 h-4 flex-shrink-0" />
                          <span className="font-medium">
                            {recipientStats.finalCount} {recipientStats.finalCount === 1 ? 'recipient' : 'recipients'} will receive this email
                          </span>
                        </div>
                        <div className="text-xs text-muted-foreground ml-6 space-y-0.5">
                          <div data-testid="text-audience-total">Audience total: {recipientStats.totalAudience}</div>
                          <div data-testid="text-global-optouts" className={recipientStats.globalOptOuts > 0 ? 'text-warning dark:text-warning' : ''}>
                            Globally opted out: -{recipientStats.globalOptOuts}
                          </div>
                          {formData.communication_category_id && (
                            <div data-testid="text-category-optouts" className={recipientStats.categoryOptOuts > 0 ? 'text-warning dark:text-warning' : ''}>
                              Category opted out: -{recipientStats.categoryOptOuts}
                            </div>
                          )}
                          {recipientStats.duplicatesRemoved > 0 && (
                            <div data-testid="text-duplicates-removed">
                              Duplicates removed: -{recipientStats.duplicatesRemoved}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : recipientPreviewCount !== null ? (
                      <div className="flex items-center gap-2 text-blue-700 dark:text-blue-300">
                        <Mail className="w-4 h-4" />
                        <span className="font-medium">
                          {recipientPreviewCount} {recipientPreviewCount === 1 ? 'recipient' : 'recipients'} will receive this email
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 text-blue-700 dark:text-blue-300">
                        <Mail className="w-4 h-4" />
                        <span>Calculating...</span>
                      </div>
                    )}
                  </div>
                  {recipientPreviewCount !== null && recipientPreviewCount > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        setLoadingRecipientList(true);
                        setShowRecipientListDialog(true);
                        setRecipientPage(1);
                        setRecipientTab('filtered');
                        try {
                          const response = await fetch('/api/email-campaigns/send', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            credentials: 'include',
                            body: JSON.stringify({
                              campaignId: 'preview',
                              preview: true,
                              previewList: true,
                              targetAudiences: campaignTargetAudiences,
                              communicationCategoryId: formData.communication_category_id || null
                            })
                          });
                          if (response.ok) {
                            const data = await response.json();
                            setRecipientList(data.recipients || []);
                            setRecipientDetailedLists(data.detailedLists || null);
                          }
                        } catch (e) {
                          console.error('Failed to fetch recipient list:', e);
                          toast.error('Failed to load recipient list');
                        } finally {
                          setLoadingRecipientList(false);
                        }
                      }}
                      data-testid="button-view-recipients"
                    >
                      <Users className="w-4 h-4 mr-1" />
                      View Recipients
                    </Button>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-4">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Clock className="w-5 h-5 text-blue-600" />
              Scheduling
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-3">
              <label className="flex items-center gap-3 cursor-pointer p-3 rounded-lg border hover-elevate">
                <input
                  type="radio"
                  name="scheduleMode"
                  value="immediate"
                  checked={scheduleMode === 'immediate'}
                  onChange={() => {
                    setScheduleMode('immediate');
                    setFormData(prev => ({ ...prev, scheduled_at: '' }));
                  }}
                  className="w-4 h-4"
                  data-testid="radio-send-immediate"
                />
                <div>
                  <div className="font-medium">Send immediately</div>
                  <div className="text-sm text-muted-foreground">
                    Campaign will be sent as soon as you click the Send button
                  </div>
                </div>
              </label>
              
              <label className="flex items-center gap-3 cursor-pointer p-3 rounded-lg border hover-elevate">
                <input
                  type="radio"
                  name="scheduleMode"
                  value="scheduled"
                  checked={scheduleMode === 'scheduled'}
                  onChange={() => setScheduleMode('scheduled')}
                  className="w-4 h-4"
                  data-testid="radio-send-scheduled"
                />
                <div className="flex-1">
                  <div className="font-medium">Schedule for later</div>
                  <div className="text-sm text-muted-foreground">
                    Choose a specific date and time to send the campaign
                  </div>
                </div>
              </label>
            </div>

            {scheduleMode === 'scheduled' && (
              <div className="pl-7 space-y-2">
                <Label htmlFor="scheduled_at">Send Date & Time</Label>
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-muted-foreground" />
                  <Input
                    id="scheduled_at"
                    type="datetime-local"
                    value={formData.scheduled_at}
                    onChange={(e) => setFormData(prev => ({ ...prev, scheduled_at: e.target.value }))}
                    min={new Date().toISOString().slice(0, 16)}
                    className="max-w-xs"
                    data-testid="input-scheduled-at"
                  />
                </div>
                {formData.scheduled_at && (
                  <p className="text-sm text-muted-foreground">
                    Scheduled for: {new Date(formData.scheduled_at).toLocaleString()}
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-4">
            <CardTitle className="flex items-center gap-2 text-lg">
              <TestTube2 className="w-5 h-5 text-blue-600" />
              Test Mode
            </CardTitle>
          </CardHeader>
          <CardContent>
            <label className="flex items-start gap-3 cursor-pointer p-3 rounded-lg border hover-elevate">
              <input
                type="checkbox"
                checked={formData.is_test_mode}
                onChange={(e) => setFormData(prev => ({ ...prev, is_test_mode: e.target.checked }))}
                className="w-4 h-4 mt-0.5"
                data-testid="checkbox-test-mode"
              />
              <div>
                <div className="font-medium">Enable test mode</div>
                <div className="text-sm text-muted-foreground">
                  When enabled, the full sending pipeline runs (recipients queued, batches processed, statuses updated) but the emails will not be delivered. Use this to safely validate campaign setup and audience targeting.
                </div>
              </div>
            </label>
            {formData.is_test_mode && (
              <Alert className="mt-3">
                <TestTube2 className="h-4 w-4" />
                <AlertDescription>
                  Test mode is active. No emails will be delivered to recipients when this campaign is sent.
                </AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-4">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Code className="w-5 h-5 text-blue-600" />
              Email Content
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="template">Email Template (Optional)</Label>
              <Select
                value={formData.email_template_id || 'none'}
                onValueChange={handleTemplateSelect}
              >
                <SelectTrigger data-testid="select-template">
                  <SelectValue placeholder="Select a template (optional)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No template</SelectItem>
                  {emailTemplates.map(template => (
                    <SelectItem key={template.id} value={template.id}>
                      {template.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-4">
              <div className="flex items-center gap-4 pb-2 border-b">
                <Label className="text-sm font-medium">Editor Mode:</Label>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant={editorMode === 'visual' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setEditorMode('visual')}
                    className="flex items-center gap-2"
                    data-testid="button-visual-mode"
                  >
                    <Wand2 className="w-4 h-4" />
                    Visual Builder
                  </Button>
                  <Button
                    type="button"
                    variant={editorMode === 'html' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => {
                      if (editorMode === 'visual' && formData.design_json) {
                        toast.info('Editing the HTML will remove the editable visual design from this campaign.');
                      }
                      setEditorMode('html');
                    }}
                    className="flex items-center gap-2"
                    data-testid="button-html-mode"
                  >
                    <Code className="w-4 h-4" />
                    HTML Code
                  </Button>
                </div>
              </div>

              {!formData.design_json && hasCurrentContent && (
                <Alert data-testid="alert-html-only-design">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription className="space-y-3">
                    <p>This campaign has HTML content but no valid visual design. Your HTML has been kept unchanged. It cannot be opened as editable blocks.</p>
                    <div className="flex flex-wrap gap-2">
                      {canReloadVisualTemplate && (
                        <Button type="button" variant="outline" size="sm"
                          data-testid="button-reload-template"
                          onClick={() => setContentReplacement({ type: 'template', template: linkedTemplate })}>
                          Reload linked visual template
                        </Button>
                      )}
                      <Button type="button" variant="outline" size="sm"
                        data-testid="button-start-new-design"
                        onClick={() => setContentReplacement({ type: 'blank' })}>
                        Start a new blank design
                      </Button>
                    </div>
                  </AlertDescription>
                </Alert>
              )}

              {editorMode === 'visual' && (
                <div className="space-y-4">
                  <div className="border rounded-md p-6 bg-muted/10 text-center space-y-4">
                    <div className="flex flex-col items-center gap-2">
                      <Wand2 className="w-12 h-12 text-primary/60" />
                      <h3 className="text-lg font-medium">Visual Email Builder</h3>
                      <p className="text-sm text-muted-foreground max-w-md">
                        Design your email with drag-and-drop blocks including text, images, buttons, columns, and more.
                      </p>
                    </div>
                    
                    {formData.design_json && (
                      <p className="text-sm text-green-600 flex items-center justify-center gap-1">
                        <Check className="w-4 h-4" />
                        Campaign-local visual design
                      </p>
                    )}
                    
                    <Button
                      type="button"
                      onClick={openVisualEditor}
                      disabled={!formData.design_json && hasCurrentContent}
                      className="gap-2"
                      data-testid="button-open-visual-editor"
                    >
                      <Wand2 className="w-4 h-4" />
                      {formData.design_json ? 'Edit Design' : 'Open Visual Builder'}
                    </Button>
                  </div>
                  
                  {(formData.design_json || formData.html_content) && (
                    <div className="space-y-2">
                      <Label className="text-sm">Preview</Label>
                      <div 
                        className="border rounded-md overflow-hidden bg-white"
                        data-testid="visual-preview"
                      >
                        {(() => {
                          try {
                            const fHtml = footerData?.hasFooter ? footerData.footer : null;
                            const html = formData.design_json 
                              ? designToHtml(formData.design_json, { footerHtml: fHtml }) 
                              : formData.html_content;
                            if (!html) return null;
                            return (
                              <iframe
                                srcDoc={resolveSurveyPreview(html)}
                                title="Email Preview"
                                className="w-full border-0"
                                style={{ minHeight: '300px' }}
                                sandbox="allow-same-origin"
                                data-testid="iframe-visual-preview"
                              />
                            );
                          } catch {
                            return (
                              <div className="flex items-center justify-center h-48 text-muted-foreground text-sm">
                                Unable to generate preview.
                              </div>
                            );
                          }
                        })()}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {editorMode === 'html' && (
                <div className="space-y-2">
                  {formData.design_json && (
                    <Alert>
                      <AlertTriangle className="h-4 w-4" />
                      <AlertDescription>
                        Editing this HTML removes the campaign's editable visual design. Your HTML edits will be preserved;
                        returning to visual editing will require explicitly replacing the content with a template or a new design.
                      </AlertDescription>
                    </Alert>
                  )}
                  
                  <Tabs value={editorTab} onValueChange={setEditorTab} className="w-full">
                    <TabsList className="w-full grid grid-cols-2">
                      <TabsTrigger value="html" className="flex items-center gap-2">
                        <Code className="w-4 h-4" />
                        HTML
                      </TabsTrigger>
                      <TabsTrigger value="preview" className="flex items-center gap-2">
                        <Eye className="w-4 h-4" />
                        Preview
                      </TabsTrigger>
                    </TabsList>
                    
                    <TabsContent value="html" className="mt-3">
                      <textarea
                        value={formData.html_content}
                        onChange={(e) => setFormData(prev => ({ ...prev, html_content: e.target.value, design_json: null }))}
                        placeholder="Enter raw HTML content..."
                        className="w-full min-h-[500px] p-4 font-mono text-sm border rounded-md bg-muted/30 focus:outline-none focus:ring-2 focus:ring-ring resize-y"
                        spellCheck={false}
                        data-testid="textarea-html-content"
                      />
                      <p className="text-xs text-muted-foreground mt-2">
                        Available placeholders: {'{{first_name}}'}, {'{{last_name}}'}, {'{{email}}'}, {'{{unsubscribe_link}}'}
                      </p>
                    </TabsContent>
                    
                    <TabsContent value="preview" className="mt-3">
                      <div 
                        className="border rounded-md p-4 min-h-[500px] bg-white prose prose-sm max-w-none"
                        data-testid="preview-html-content"
                      >
                        <div dangerouslySetInnerHTML={{ __html: resolveSurveyPreview(formData.html_content) || '<p class="text-muted-foreground italic">No content yet. Enter HTML in the HTML tab.</p>' }} />
                        {footerData?.footer && (
                          <>
                            <hr className="my-4 border-gray-200" />
                            <div 
                              className="text-xs text-gray-500"
                              dangerouslySetInnerHTML={{ __html: footerData.footer }}
                            />
                          </>
                        )}
                        {footerLoading && formData.html_content && (
                          <p className="text-xs text-muted-foreground italic mt-4 border-t pt-2">
                            Loading email footer...
                          </p>
                        )}
                        {!footerLoading && !footerData?.footer && formData.html_content && (
                          <p className="text-xs text-muted-foreground italic mt-4 border-t pt-2">
                            {footerData?.error 
                              ? 'Unable to load email footer preview.'
                              : 'Email footer will be added when the campaign is sent.'}
                          </p>
                        )}
                      </div>
                    </TabsContent>
                  </Tabs>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
        </fieldset>
      </div>

      <Dialog open={showSendConfirmDialog} onOpenChange={setShowSendConfirmDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {scheduleMode === 'scheduled' ? 'Schedule Campaign' : 'Send Campaign'}
            </DialogTitle>
            <DialogDescription>
              {scheduleMode === 'scheduled' 
                ? `This campaign will be scheduled to send on ${formData.scheduled_at ? new Date(formData.scheduled_at).toLocaleString() : 'the selected date'}.`
                : 'This campaign will be sent immediately and cannot be undone.'
              }
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Subject</span>
              <span className="font-medium truncate max-w-[250px]">{resolveSurveyPreview(formData.subject)}</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Recipients (saved campaign)</span>
              <span className="font-medium">
                {loadingServerCount ? (
                  <Loader2 className="w-4 h-4 animate-spin inline" />
                ) : serverRecipientCount !== null ? (
                  `${serverRecipientCount} recipient${serverRecipientCount === 1 ? '' : 's'}`
                ) : serverCountError ? (
                  <span className="text-destructive" data-testid="text-recipient-count-error">Unavailable</span>
                ) : (
                  'Calculating...'
                )}
              </span>
            </div>
            {serverChannelStats && <p className="text-sm" data-testid="campaign-channel-confirmation">
              {serverChannelStats.emailEligible ?? serverRecipientCount} email eligible · {serverChannelStats.inboxOnly ?? 0} inbox-only candidates.
              {' '}Email exclusions will not receive email. Counts are rechecked at delivery.
            </p>}
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">From</span>
              <span className="font-medium">{formData.from_name || 'Not set'} &lt;{formData.from_email || 'Not set'}&gt;</span>
            </div>
            {scheduleMode === 'scheduled' && formData.scheduled_at && (
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Scheduled for</span>
                <span className="font-medium">{new Date(formData.scheduled_at).toLocaleString()}</span>
              </div>
            )}
          </div>
          {campaign?.is_test_mode && (
            <Alert className="border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950">
              <TestTube2 className="h-4 w-4 text-blue-600" />
              <AlertDescription className="text-blue-800 dark:text-blue-200">
                <strong>Test Mode</strong> — No emails will be delivered. The full pipeline will run but no messages will be sent.
              </AlertDescription>
            </Alert>
          )}
          {formData.is_test_mode !== (campaign?.is_test_mode || false) && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>
                Test mode setting has unsaved changes. The saved campaign has test mode <strong>{campaign?.is_test_mode ? 'enabled' : 'disabled'}</strong>, but your current form has it <strong>{formData.is_test_mode ? 'enabled' : 'disabled'}</strong>. Please save your changes first.
              </AlertDescription>
            </Alert>
          )}
          {trialWarning && (
            <Alert variant="destructive" data-testid="alert-trial-allowance">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>{trialWarning}</AlertDescription>
            </Alert>
          )}
          {serverCountError && (
            <p className="text-sm text-destructive" role="alert" data-testid="campaign-recipient-count-error">
              Recipients could not be calculated, so the campaign cannot be sent yet: {serverCountError}
            </p>
          )}
          {recipientCountMismatch && serverRecipientCount !== null && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>
                Recipient count mismatch detected. The saved campaign will send to <strong>{serverRecipientCount}</strong> recipients,
                but your current form shows {recipientPreviewCount}. Please save your changes first before sending.
              </AlertDescription>
            </Alert>
          )}
          {!loadingServerCount && serverRecipientCount === 0 && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>
                No recipients found for the saved campaign targeting. Please check your audience list settings.
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setShowSendConfirmDialog(false)}
              data-testid="button-cancel-send"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSendCampaign}
              disabled={sending || saving || isReadOnly || hasUnsavedChanges || loadingServerCount || serverRecipientCount === 0 || serverRecipientCount === null || recipientCountMismatch || formData.is_test_mode !== (campaign?.is_test_mode || false)}
              className="bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-700 hover:to-emerald-700"
              data-testid="button-confirm-send"
            >
              {sending ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {scheduleMode === 'scheduled' ? 'Scheduling...' : 'Sending...'}
                </>
              ) : (
                <>
                  <Send className="w-4 h-4 mr-2" />
                  {scheduleMode === 'scheduled' ? 'Schedule Campaign' : 'Send Now'}
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showRecipientListDialog} onOpenChange={setShowRecipientListDialog}>
        <DialogContent className="max-w-2xl max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="w-5 h-5" />
              Recipient Breakdown
            </DialogTitle>
            <DialogDescription>
              View audience members at each filtering stage
            </DialogDescription>
          </DialogHeader>
          {loadingRecipientList ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <Tabs value={recipientTab} onValueChange={(v) => { setRecipientTab(v); setRecipientPage(1); }} className="flex-1 min-h-0 flex flex-col">
              <TabsList className="w-full flex-wrap justify-start gap-1" data-testid="tabs-recipient-breakdown">
                <TabsTrigger value="audience" data-testid="tab-audience">
                  Audience ({recipientDetailedLists?.audience?.length ?? 0})
                </TabsTrigger>
                <TabsTrigger value="global-optouts" data-testid="tab-global-optouts">
                  Global Opt-Outs ({recipientDetailedLists?.globalOptOuts?.length ?? 0})
                </TabsTrigger>
                {formData.communication_category_id && (
                  <TabsTrigger value="category-optouts" data-testid="tab-category-optouts">
                    Category Opt-Outs ({recipientDetailedLists?.categoryOptOuts?.length ?? 0})
                  </TabsTrigger>
                )}
                <TabsTrigger value="filtered" data-testid="tab-filtered">
                  Will Receive ({recipientList.length})
                </TabsTrigger>
              </TabsList>
              {(() => {
                const tabDataMap = {
                  'audience': recipientDetailedLists?.audience || [],
                  'global-optouts': recipientDetailedLists?.globalOptOuts || [],
                  'category-optouts': recipientDetailedLists?.categoryOptOuts || [],
                  'filtered': recipientList,
                };
                const activeList = tabDataMap[recipientTab] || [];
                const totalPages = Math.ceil(activeList.length / RECIPIENTS_PER_PAGE);
                const pageItems = activeList.slice((recipientPage - 1) * RECIPIENTS_PER_PAGE, recipientPage * RECIPIENTS_PER_PAGE);
                return (
                  <div className="flex-1 min-h-0 flex flex-col mt-2">
                    <div className="flex-1 min-h-0 overflow-auto">
                      {activeList.length === 0 ? (
                        <div className="text-center py-12 text-muted-foreground">
                          {recipientTab === 'global-optouts' ? 'No global opt-outs' :
                           recipientTab === 'category-optouts' ? 'No category opt-outs' :
                           recipientTab === 'audience' ? 'No audience members' :
                           'No recipients'}
                        </div>
                      ) : (
                        <table className="w-full text-sm">
                          <thead className="sticky top-0 bg-background border-b z-10">
                            <tr>
                              <th className="text-left py-2 px-3 font-medium">#</th>
                              <th className="text-left py-2 px-3 font-medium">Email</th>
                              <th className="text-left py-2 px-3 font-medium">Name</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pageItems.map((r, i) => (
                              <tr key={i} className="border-b last:border-b-0" data-testid={`recipient-row-${recipientTab}-${i}`}>
                                <td className="py-2 px-3 text-muted-foreground">{(recipientPage - 1) * RECIPIENTS_PER_PAGE + i + 1}</td>
                                <td className="py-2 px-3">{r.email}</td>
                                <td className="py-2 px-3">{[r.firstName, r.lastName].filter(Boolean).join(' ') || '\u2014'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                    {totalPages > 1 && (
                      <div className="flex items-center justify-between gap-2 pt-3 px-3 border-t">
                        <span className="text-sm text-muted-foreground">
                          Page {recipientPage} of {totalPages}
                        </span>
                        <div className="flex items-center gap-1">
                          <Button variant="outline" size="sm" disabled={recipientPage <= 1}
                            onClick={() => setRecipientPage(p => p - 1)} data-testid="button-recipients-prev">
                            <ChevronLeft className="w-4 h-4" />
                          </Button>
                          <Button variant="outline" size="sm" disabled={recipientPage >= totalPages}
                            onClick={() => setRecipientPage(p => p + 1)} data-testid="button-recipients-next">
                            <ChevronRight className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </Tabs>
          )}
          <DialogFooter className="gap-2 flex-wrap">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const tabDataMap = {
                  'audience': recipientDetailedLists?.audience || [],
                  'global-optouts': recipientDetailedLists?.globalOptOuts || [],
                  'category-optouts': recipientDetailedLists?.categoryOptOuts || [],
                  'filtered': recipientList,
                };
                const activeList = tabDataMap[recipientTab] || [];
                if (activeList.length === 0) return;
                const tabLabel = recipientTab === 'audience' ? 'audience' : recipientTab === 'global-optouts' ? 'global_optouts' : recipientTab === 'category-optouts' ? 'category_optouts' : 'filtered_recipients';
                const csv = ['Email,First Name,Last Name', ...activeList.map(r =>
                  `"${(r.email || '').replace(/"/g, '""')}","${(r.firstName || '').replace(/"/g, '""')}","${(r.lastName || '').replace(/"/g, '""')}"`
                )].join('\n');
                const blob = new Blob([csv], { type: 'text/csv' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${tabLabel}.csv`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              disabled={(() => {
                const tabDataMap = {
                  'audience': recipientDetailedLists?.audience || [],
                  'global-optouts': recipientDetailedLists?.globalOptOuts || [],
                  'category-optouts': recipientDetailedLists?.categoryOptOuts || [],
                  'filtered': recipientList,
                };
                return (tabDataMap[recipientTab] || []).length === 0;
              })()}
              data-testid="button-export-csv"
            >
              <Download className="w-4 h-4 mr-1" />
              Export CSV
            </Button>
            <Button variant="outline" onClick={() => setShowRecipientListDialog(false)} data-testid="button-close-recipients">
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TestSendDialog
        campaignId={id}
        open={showTestEmailDialog}
        onOpenChange={setShowTestEmailDialog}
        description="Send a test email to preview how the campaign will look"
        onSend={handleTestSend}
        sending={testSending}
      />

      <Dialog open={!!contentReplacement} onOpenChange={(open) => { if (!open) setContentReplacement(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Replace campaign content?</DialogTitle>
            <DialogDescription>
              {contentReplacement?.type === 'template'
                ? `Loading "${contentReplacement.template.name}" will replace this campaign's current HTML and visual design with the template's current content. The template may have changed since this campaign was created.`
                : "Starting a blank design will replace this campaign's current HTML and visual design. Existing HTML cannot be converted to editable blocks."}
              {' '}Any campaign content edits will be lost. The source template will not be changed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setContentReplacement(null)}>Keep current content</Button>
            <Button data-testid="button-confirm-content-replacement" onClick={() => {
              if (contentReplacement.type === 'template') applyTemplate(contentReplacement.template);
              else startNewDesign();
              setContentReplacement(null);
            }}>Replace content</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Full-screen Visual Email Editor Modal */}
      <Dialog open={showVisualEditor} onOpenChange={setShowVisualEditor}>
        <DialogContent className="max-w-[100vw] w-[100vw] h-[100vh] max-h-[100vh] p-0 gap-0 flex flex-col">
          {isMobile ? <EmailBuilderPhoneNotice onBack={() => setShowVisualEditor(false)} /> : <>
          <div className="flex flex-col flex-1 min-h-0">
            <div className="flex items-center justify-between px-4 py-3 border-b bg-background">
              <div className="flex items-center gap-3">
                <Wand2 className="w-5 h-5 text-primary" />
                <h2 className="text-lg font-semibold">Visual Email Builder</h2>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setPreviewMode('desktop');
                    setShowPreview(true);
                  }}
                  data-testid="button-preview-email"
                >
                  <Eye className="w-4 h-4 mr-1" />
                  Preview
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowVisualEditor(false)}
                  data-testid="button-cancel-visual-editor"
                >
                  <X className="w-4 h-4 mr-1" />
                  Cancel
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    handleSaveCampaign();
                  }}
                  disabled={saving}
                  data-testid="button-save-no-close"
                >
                  <Save className="w-4 h-4 mr-1" />
                  {saving ? 'Saving...' : 'Save'}
                </Button>
                <Button
                  size="sm"
                  onClick={async () => {
                    if (await handleSaveCampaign()) setShowVisualEditor(false);
                  }}
                  disabled={saving}
                  data-testid="button-save-visual-editor"
                >
                  <Check className="w-4 h-4 mr-1" />
                  Save & Close
                </Button>
              </div>
            </div>
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <Suspense fallback={
                <div className="flex items-center justify-center h-full bg-muted/10">
                  <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
                </div>
              }>
                <EmailBuilder
                  initialDesign={formData.design_json}
                  immediateDesignChanges
                  onChange={({ design, html }) => {
                    setFormData(prev => ({
                      ...prev,
                      design_json: design,
                      html_content: html || prev.html_content,
                    }));
                  }}
                />
              </Suspense>
            </div>
          </div>
          </>}
        </DialogContent>
      </Dialog>

      <CampaignUnsavedChangesDialog guard={leaveGuard} />

      <Dialog open={showPreview} onOpenChange={setShowPreview}>
        <DialogContent className="max-w-[90vw] w-[90vw] h-[85vh] max-h-[85vh] p-0 gap-0 flex flex-col">
          <DialogHeader className="flex flex-row items-center justify-between px-4 py-3 border-b bg-background flex-shrink-0 space-y-0">
            <DialogTitle className="text-sm font-semibold" data-testid="text-preview-title">Email Preview</DialogTitle>
            <DialogDescription className="sr-only">Preview how your email will look on desktop and mobile devices</DialogDescription>
            <div className="flex items-center gap-1 bg-muted rounded-md p-0.5">
              <Button
                variant={previewMode === 'desktop' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => setPreviewMode('desktop')}
                data-testid="button-preview-desktop"
              >
                <Monitor className="w-4 h-4 mr-1" />
                Desktop
              </Button>
              <Button
                variant={previewMode === 'mobile' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => setPreviewMode('mobile')}
                data-testid="button-preview-mobile"
              >
                <Smartphone className="w-4 h-4 mr-1" />
                Mobile
              </Button>
            </div>
          </DialogHeader>
          <div className="flex-1 overflow-auto bg-muted/30 flex justify-center p-6" data-testid="preview-container">
            <div
              className="bg-white dark:bg-zinc-900 rounded-md shadow-md overflow-hidden transition-all duration-300 h-fit border border-border"
              style={{ width: previewMode === 'mobile' ? '375px' : '100%', maxWidth: '800px' }}
            >
              <div className="border-b border-border bg-muted/40 px-4 py-2 flex items-center justify-between gap-2 flex-wrap" data-testid="preview-email-toolbar">
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1} data-testid="button-preview-archive">
                    <Archive className="w-3.5 h-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1} data-testid="button-preview-trash">
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1} data-testid="button-preview-reply">
                    <Reply className="w-3.5 h-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1} data-testid="button-preview-forward">
                    <Forward className="w-3.5 h-3.5" />
                  </Button>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1} data-testid="button-preview-star">
                    <Star className="w-3.5 h-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1} data-testid="button-preview-more">
                    <MoreHorizontal className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>

              <div className="border-b border-border px-4 py-3 space-y-1.5 bg-background" data-testid="preview-email-headers">
                <div className="text-base font-semibold text-foreground" data-testid="text-preview-subject">
                  {resolveSurveyPreview(formData.subject) || 'No subject'}
                </div>
                <div className="flex items-start gap-3">
                  <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center mt-0.5">
                    <Mail className="w-4 h-4 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-foreground" data-testid="text-preview-from-name">
                        {formData.from_name || 'Sender Name'}
                      </span>
                      <span className="text-xs text-muted-foreground" data-testid="text-preview-from-email">
                        &lt;{formData.from_email || 'sender@example.com'}&gt;
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5" data-testid="text-preview-to">
                      to <span className="font-medium">recipient@example.com</span>
                    </div>
                  </div>
                  <div className="flex-shrink-0 flex items-center gap-2">
                    <span className="text-xs text-muted-foreground" data-testid="text-preview-date">
                      {new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
                    </span>
                    <Paperclip className="w-3.5 h-3.5 text-muted-foreground opacity-0" />
                  </div>
                </div>
              </div>

              <div data-testid="preview-email-body" style={{ backgroundColor: formData.design_json?.globalStyles?.backgroundColor || '#f4f4f4' }}>
                {formData.design_json ? (
                  <ReadOnlyBlockPreview
                    blocks={formData.design_json.blocks}
                    globalStyles={formData.design_json.globalStyles}
                    footerHtml={footerData?.hasFooter ? footerData.footer : null}
                  />
                ) : (
                  <div className="flex items-center justify-center h-96 text-muted-foreground text-sm" data-testid="text-no-design">
                    No design to preview. Add some content blocks first.
                  </div>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
