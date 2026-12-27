import { withoutProviderName } from "@shared/emailProviderWording.js";
import { SampleMark } from "@/components/common/useSampleRecords";
import { useState, useMemo, useEffect, useRef, useCallback, Fragment } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import RecipientDeliveryStatus from "@/components/communications/RecipientDeliveryStatus";
import RecipientDeliveryOutcomeFilter from "@/components/communications/RecipientDeliveryOutcomeFilter";
import { matchesDeliveryOutcome } from "@/components/communications/bounceModel.mjs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import CampaignDeliverySummary from "./communications/CampaignDeliverySummary";
import CampaignTimingDialog from "./CampaignTimingDialog";
import { campaignRecipientLabel, isExcludedCampaignRecipient, campaignDisplayStatus } from "../../../shared/campaignDeliverySummary.js";
import { Label } from "@/components/ui/label";
import { 
  Mail, Plus, Pencil, Trash2, Send, Eye, BarChart3, Copy,
  Loader2, Calendar, Clock, Users, MousePointerClick,
  CheckCircle2, TrendingUp, TestTube2, Target, MailOpen, Link2, Search,
  ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Download, Square, AlertTriangle,
  RefreshCw, Monitor, Smartphone, Reply, Forward, Archive, MoreHorizontal, Star, Paperclip,
  Flame, Pause, Play
} from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import { maybeEmitPlanQuotaFromBody } from "@/lib/queryClient";
import { ReadOnlyBlockPreview } from '@/components/email-builder/BlockRenderer';
import { defaultEmailDesign } from '@/components/email-builder/types';
import DOMPurify from 'dompurify';
import TestSendDialog from '@/components/TestSendDialog';
import { getCampaignSendFeedback } from '@shared/campaignSendFeedback.js';
import { canDownloadCampaignPdf } from '@/lib/campaignPdfEligibility';

export default function EmailCampaigns() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [campaignToDelete, setCampaignToDelete] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [archiveView, setArchiveView] = useState('active');
  const [campaignSearch, setCampaignSearch] = useState('');
  const [lifecycleError, setLifecycleError] = useState('');
  const lifecycleBusy = useRef(false);
  const pdfBusy = useRef(new Set());
  const [pdfDownloads, setPdfDownloads] = useState(new Set());
  const handleDownloadPdf = async (campaign) => {
    if (pdfBusy.current.has(campaign.id)) return;
    pdfBusy.current.add(campaign.id);
    setPdfDownloads(new Set(pdfBusy.current));
    try {
      const { downloadCampaignPdf } = await import('@/lib/campaignPdf');
      await downloadCampaignPdf(campaign.id);
      toast.success('Campaign PDF downloaded. This is a generic saved preview, not a recipient-specific delivery archive.');
    } catch (error) {
      toast.error(withoutProviderName(error.message) || 'PDF download failed. Please retry.');
    } finally {
      pdfBusy.current.delete(campaign.id);
      setPdfDownloads(new Set(pdfBusy.current));
    }
  };
  const [showPreviewDialog, setShowPreviewDialog] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [showStatsDialog, setShowStatsDialog] = useState(false);
  const [timingCampaign, setTimingCampaign] = useState(null);
  const [statsData, setStatsData] = useState(null);
  const [sending, setSending] = useState(false);
  const [testSending, setTestSending] = useState(false);
  const [scheduleMode, setScheduleMode] = useState(false);
  const [scheduleDateTime, setScheduleDateTime] = useState('');
  const [showTestEmailDialog, setShowTestEmailDialog] = useState(false);
  const [testEmailCampaign, setTestEmailCampaign] = useState(null);
  const [duplicating, setDuplicating] = useState(null);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [campaignToCancel, setCampaignToCancel] = useState(null);
  const [cancelPreviewStats, setCancelPreviewStats] = useState(null);
  const [loadingCancelPreview, setLoadingCancelPreview] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const [pausing, setPausing] = useState(null);
  const [resuming, setResuming] = useState(null);
  const [showResumeStuckConfirm, setShowResumeStuckConfirm] = useState(false);
  const [campaignToResume, setCampaignToResume] = useState(null);
  const [statsDetailView, setStatsDetailView] = useState(false);
  const [statsRecipients, setStatsRecipients] = useState([]);
  const [loadingRecipients, setLoadingRecipients] = useState(false);
  const [statsFilter, setStatsFilter] = useState(null);
  const [deliveryOutcome, setDeliveryOutcome] = useState(null);
  const [statsCampaignId, setStatsCampaignId] = useState(null);
  const [expandedRecipients, setExpandedRecipients] = useState(new Set());
  const [statsLinkFilter, setStatsLinkFilter] = useState(null);
  const [syncingStats, setSyncingStats] = useState(false);
  const [showEmailPreview, setShowEmailPreview] = useState(false);
  const [emailPreviewData, setEmailPreviewData] = useState(null);
  const [emailPreviewLoading, setEmailPreviewLoading] = useState(false);
  const [emailPreviewMode, setEmailPreviewMode] = useState('desktop');
  const [emailPreviewFooter, setEmailPreviewFooter] = useState(null);
  const [emailPreviewHeatmap, setEmailPreviewHeatmap] = useState(null);
  const heatmapPreviewRef = useRef(null);

  const PAGE_SIZE = 20;
  const [currentPage, setCurrentPage] = useState(1);

  const readCampaignResponse = async (response, fallback) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.success === false) throw Object.assign(new Error(data.error || fallback), { code: data.code });
    return data;
  };
  const { data: lifecycle, error: readinessError } = useQuery({
    queryKey: ['email-campaigns', 'lifecycle'],
    queryFn: async () => {
      const data = await readCampaignResponse(
        await fetch('/api/email-campaigns?lifecycle=ready', { credentials: 'include' }),
        'Campaign archive/delete schema is not ready.'
      );
      if (data.ready !== true) throw new Error('Campaign archive/delete schema is not ready.');
      return data;
    },
    retry: false
  });
  const lifecycleReady = lifecycle?.ready === true && !readinessError;
  const { data: campaignsData, isSuccess: campaignsLoaded, error: campaignsError } = useQuery({
    queryKey: ['email-campaigns', 'list', archiveView],
    queryFn: async () => {
      return readCampaignResponse(
        await fetch(`/api/email-campaigns?archive=${archiveView}`, { credentials: 'include' }),
        'Failed to fetch campaigns'
      );
    },
    // Ordinary reads remain available even before the archive migration is ready.
    enabled: archiveView !== 'archived' || lifecycleReady,
    staleTime: 30000,
    refetchInterval: (query) => {
      const data = query.state.data;
      // Poll while a campaign is actively progressing or could be flipped
      // back to active by an operator (paused → resume).
      if (Array.isArray(data) && data.some(c => c.status === 'sending' || c.status === 'preparing' || c.status === 'paused')) {
        return 5000;
      }
      return false;
    }
  });
  const campaigns = campaignsData || [];
  const hasCampaignsSnapshot = Array.isArray(campaignsData);

  const { data: categories = [] } = useQuery({
    queryKey: ['communication-categories'],
    queryFn: async () => {
      try {
        return await base44.entities.CommunicationCategory.list();
      } catch (e) {
        return [];
      }
    }
  });

  const { data: memberGroups = [] } = useQuery({
    queryKey: ['member-groups'],
    queryFn: async () => {
      try {
        return await base44.entities.MemberGroup.list();
      } catch (e) {
        return [];
      }
    }
  });

  const { data: roles = [] } = useQuery({
    queryKey: ['roles'],
    queryFn: async () => {
      try {
        return await base44.entities.Role.list();
      } catch (e) {
        return [];
      }
    }
  });

  // Member-originated campaigns (created via /GroupEmail) — used to render an
  // audit badge on the tenant table. Only fetched lazily and only the minimal
  // fields needed for label resolution.
  const memberOwnerIds = useMemo(() => {
    return [...new Set((campaigns || []).map(c => c.created_by_member_id).filter(Boolean))];
  }, [campaigns]);
  const { data: memberOwners = [] } = useQuery({
    queryKey: ['member-campaign-owners', memberOwnerIds.sort().join(',')],
    queryFn: async () => {
      if (memberOwnerIds.length === 0) return [];
      try {
        return await base44.entities.Member.filter({ id: memberOwnerIds });
      } catch (e) {
        return [];
      }
    },
    enabled: memberOwnerIds.length > 0,
  });
  const memberOwnerMap = useMemo(() => {
    const map = new Map();
    memberOwners.forEach(m => map.set(m.id, m));
    return map;
  }, [memberOwners]);
  const memberGroupMap = useMemo(() => {
    const map = new Map();
    (memberGroups || []).forEach(g => map.set(g.id, g));
    return map;
  }, [memberGroups]);

  // Summary only aggregates status='sent' campaigns; polling it every 5s during
  // an active send scans all historical recipients with no change. Refresh on
  // stale/invalidation (e.g. when a send completes) instead.
  const { data: stats, error: summaryError, isLoading: summaryLoading } = useQuery({
    queryKey: ['email-campaigns', 'summary'],
    queryFn: async () => readCampaignResponse(
      await fetch('/api/email-campaigns?summary=true', { credentials: 'include' }),
      'Failed to fetch campaign totals'
    ),
    staleTime: 60000,
  });
  const { data: removal, error: removalError, isFetching: removalLoading } = useQuery({
    queryKey: ['email-campaigns', 'removal', campaignToDelete?.id],
    enabled: showDeleteConfirm && !!campaignToDelete?.id && lifecycleReady,
    queryFn: async () => {
      const data = await readCampaignResponse(
        await fetch(`/api/email-campaigns/${campaignToDelete.id}?removal=true`, { credentials: 'include' }),
        'Unable to verify removal eligibility. Refresh and try again.'
      );
      if (typeof data?.archiveAllowed !== 'boolean' || typeof data?.deleteAllowed !== 'boolean'
        || !Number.isSafeInteger(data?.queued) || data.queued < 0
        || !Number.isSafeInteger(data?.processing) || data.processing < 0) {
        throw new Error('Removal eligibility is incomplete. Refresh and try again.');
      }
      return data;
    },
    staleTime: 0,
    retry: false,
  });
  const removalBlocked = (action) => removalLoading || !!removalError || removal?.[`${action}Allowed`] !== true;
  const archivedGuard = (campaign) => {
    if (!campaign?.archived_at) return false;
    toast.error('Archived campaigns are read-only. Restore or duplicate as a draft first.');
    return true;
  };
  const handleLifecycleAction = async (action, campaign = campaignToDelete) => {
    if (!campaign || lifecycleBusy.current || !lifecycleReady) return;
    if (action !== 'restore' && removalBlocked(action)) return;

    lifecycleBusy.current = true;
    setIsDeleting(true);
    setLifecycleError('');
    try {
      const response = await fetch(`/api/email-campaigns/${campaign.id}`, {
        method: action === 'delete' ? 'DELETE' : 'POST',
        credentials: 'include',
        ...(action === 'delete' ? {} : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action })
        })
      });

      const confirmation = await readCampaignResponse(response, `Failed to ${action} campaign`);
      if (confirmation.success !== true) throw new Error('The campaign operation was not confirmed. Refresh the list before retrying.');

      toast.success(action === 'restore' ? 'Campaign restored. No emails scheduled or sent.' : action === 'archive' ? 'Campaign archived. Statistics retained.' : 'Campaign permanently deleted');
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
      queryClient.invalidateQueries({ queryKey: ['email-campaign', campaign.id] });
      setShowDeleteConfirm(false);
      setCampaignToDelete(null);
    } catch (error) {
      setLifecycleError(error.message);
      toast.error(withoutProviderName(error.message));
    } finally {
      lifecycleBusy.current = false;
      setIsDeleting(false);
    }
  };

  const handleDuplicateCampaign = async (campaign) => {
    if (campaign.category_review_required) {
      toast.error('Review and save this campaign’s audience and subscription category before duplicating.');
      return;
    }
    setDuplicating(campaign.id);
    try {
      const response = await fetch(`/api/email-campaigns/${campaign.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'duplicate' })
      });

      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || 'Failed to duplicate campaign');
      }

      const newCampaign = await response.json();
      toast.success('Campaign duplicated');
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
      navigate(`/EmailCampaignEdit/${newCampaign.id}`);
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    } finally {
      setDuplicating(null);
    }
  };

  const handleOpenCancelDialog = async (campaign) => {
    setCampaignToCancel(campaign);
    setCancelPreviewStats(null);
    setShowCancelConfirm(true);

    if (campaign.status === 'sending') {
      setLoadingCancelPreview(true);
      try {
        const response = await fetch(`/api/email-campaigns/${campaign.id}?stats=true`, {
          credentials: 'include'
        });
        if (response.ok) {
          const data = await response.json();
          const sent = data.stats?.sent || 0;
          const total = data.stats?.total || 0;
          const pending = total - sent - (data.stats?.bounced || 0) - (data.stats?.failed || 0);
          setCancelPreviewStats({ sent, pending: Math.max(0, pending), total });
        }
      } catch (e) {
        // Stats are informational — dialog still works without them
      } finally {
        setLoadingCancelPreview(false);
      }
    }
  };

  const handleCancelCampaign = async () => {
    if (!campaignToCancel) return;
    setCancelling(campaignToCancel.id);
    setShowCancelConfirm(false);
    try {
      const response = await fetch(`/api/email-campaigns/${campaignToCancel.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'cancel' })
      });

      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || 'Failed to cancel campaign');
      }

      const result = await response.json();
      toast.success(`Campaign stopped. ${result.alreadySent} emails already sent, ${result.cancelledRecipients} cancelled.`);
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    } finally {
      setCancelling(null);
      setCampaignToCancel(null);
      setCancelPreviewStats(null);
    }
  };

  const handlePauseCampaign = async (campaign) => {
    if (pausing) return;
    setPausing(campaign.id);
    try {
      const response = await fetch(`/api/email-campaigns/${campaign.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'pause' })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to pause campaign');
      toast.success(`Campaign paused. ${data.pendingCount} recipients still queued — click Resume to continue.`);
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    } finally {
      setPausing(null);
    }
  };

  // Single resume entry point. For 'paused' campaigns we resume immediately.
  // For finished campaigns ('sent'/'failed'/'cancelled') that still have
  // pending recipients (the GRAFTAs-style stuck case), we open a confirm
  // dialog first because resuming a "completed" campaign is unusual and
  // operators should explicitly acknowledge what they're doing.
  const handleResumeClick = (campaign) => {
    if (archivedGuard(campaign)) return;
    if (campaign.category_review_required) {
      toast.error('Review and save this campaign’s audience and subscription category before resuming.');
      return;
    }
    if (campaign.status === 'paused') {
      doResumeCampaign(campaign);
      return;
    }
    setCampaignToResume(campaign);
    setShowResumeStuckConfirm(true);
  };

  const doResumeCampaign = async (campaign) => {
    if (archivedGuard(campaign)) return;
    if (resuming) return;
    setResuming(campaign.id);
    setShowResumeStuckConfirm(false);
    try {
      const response = await fetch(`/api/email-campaigns/${campaign.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'resume' })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to resume campaign');
      const wasStuck = data.stuckRecovery;
      toast.success(
        wasStuck
          ? `Resuming campaign — draining ${data.pendingCount} remaining recipients (~${Math.ceil(data.pendingCount / 100)} min).`
          : `Campaign resumed — ${data.pendingCount} recipients will be sent.`
      );
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    } finally {
      setResuming(null);
      setCampaignToResume(null);
    }
  };

  const handlePreviewRecipients = async (campaign) => {
    if (archivedGuard(campaign)) return;
    if (campaign.category_review_required) {
      toast.error('Review and save this campaign’s audience and subscription category before sending or scheduling.');
      return;
    }
    try {
      const response = await fetch('/api/email-campaigns/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ campaignId: campaign.id, preview: true })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to preview recipients');
      setPreviewData({ campaign, ...data });
      setShowPreviewDialog(true);
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    }
  };

  const handleTestSend = async (campaign, recipients) => {
    if (archivedGuard(campaign)) return;
    if (testSending) return;
    const list = Array.isArray(recipients) ? recipients : [recipients];
    if (list.length === 0) return;

    setTestSending(true);

    try {
      const response = await fetch('/api/email-campaigns/test-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ campaignId: campaign.id, testEmails: list })
      });

      const data = await response.json();

      if (!response.ok && !data?.failures) {
        throw new Error(data.error || 'Failed to send test email');
      }

      const succeeded = data.succeededCount ?? (data.sentTo ? data.sentTo.length : 0);
      const failed = data.failedCount ?? (data.failures ? data.failures.length : 0);

      if (succeeded > 0 && failed === 0) {
        toast.success(data.message || `Test email sent to ${succeeded} recipient${succeeded > 1 ? 's' : ''}`);
      } else if (succeeded > 0 && failed > 0) {
        const failedList = (data.failures || []).map((f) => f.email).join(', ');
        toast.warning(`Sent to ${succeeded} of ${succeeded + failed} recipients. Failed: ${withoutProviderName(failedList)}`);
      } else {
        const failedList = (data.failures || []).map((f) => f.email).join(', ');
        toast.error(withoutProviderName(data.message) || `Failed to send test email${failedList ? ` to ${failedList}` : ''}`);
      }

      setShowTestEmailDialog(false);
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    } finally {
      setTestSending(false);
    }
  };

  const handleSendCampaign = async (campaign) => {
    if (archivedGuard(campaign)) return;
    if (sending) return;
    if (campaign?.category_review_required) {
      toast.error('Review and save this campaign’s audience and subscription category before sending.');
      return;
    }
    setSending(true);

    try {
      const response = await fetch('/api/email-campaigns/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ campaignId: campaign.id })
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        maybeEmitPlanQuotaFromBody(error);
        throw new Error(error.error || 'Failed to send campaign');
      }

      const result = await response.json();
      const feedback = getCampaignSendFeedback(result);
      toast[feedback.type](feedback.message);
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
      setShowPreviewDialog(false);
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    } finally {
      setSending(false);
    }
  };

  const handleScheduleCampaign = async (campaign, scheduledAtLocal) => {
    if (archivedGuard(campaign)) return;
    if (sending) return;
    if (campaign?.category_review_required) {
      toast.error('Review and save this campaign’s audience and subscription category before scheduling.');
      return;
    }
    setSending(true);

    try {
      const scheduledAtUTC = new Date(scheduledAtLocal).toISOString();
      
      const response = await fetch('/api/email-campaigns/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ campaignId: campaign.id, scheduledAt: scheduledAtUTC })
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        maybeEmitPlanQuotaFromBody(error);
        throw new Error(error.error || 'Failed to schedule campaign');
      }

      toast.success(`Campaign scheduled for ${new Date(scheduledAtLocal).toLocaleString()}`);
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
      setShowPreviewDialog(false);
      setScheduleMode(false);
      setScheduleDateTime('');
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    } finally {
      setSending(false);
    }
  };

  const handleEmailPreview = async (campaign) => {
    setShowEmailPreview(true);
    setEmailPreviewLoading(true);
    setEmailPreviewData(null);
    setEmailPreviewFooter(null);
    setEmailPreviewHeatmap(null);
    setEmailPreviewMode('desktop');
    try {
      const [campaignRes, footerRes] = await Promise.all([
        fetch(`/api/email-campaigns/${campaign.id}?preview=true`, { credentials: 'include' }),
        fetch('/api/email-campaigns/preview-footer', { credentials: 'include' })
      ]);
      if (!campaignRes.ok) throw new Error('Failed to fetch campaign');
      const campaignData = await campaignRes.json();
      let parsedDesign = campaignData.design_json;
      if (typeof parsedDesign === 'string') {
        try {
          parsedDesign = JSON.parse(parsedDesign);
        } catch (e) {
          parsedDesign = null;
        }
      }
      const hasDesign = parsedDesign && typeof parsedDesign === 'object' &&
        (parsedDesign.type === 'custom-email-builder' || Array.isArray(parsedDesign.blocks));
      if (hasDesign) {
        parsedDesign = {
          ...parsedDesign,
          globalStyles: {
            ...defaultEmailDesign.globalStyles,
            ...(parsedDesign.globalStyles || {}),
          },
        };
      }
      campaignData.design_json = hasDesign ? parsedDesign : null;
      setEmailPreviewData(campaignData);
      if (footerRes.ok) {
        const footerData = await footerRes.json();
        setEmailPreviewFooter(footerData);
      }
    } catch (error) {
      toast.error('Failed to load email preview');
      setShowEmailPreview(false);
    } finally {
      setEmailPreviewLoading(false);
    }
  };

  const handleHeatmapPreview = async () => {
    if (!statsCampaignId || !statsData?.heatmapData) return;
    setShowEmailPreview(true);
    setEmailPreviewLoading(true);
    setEmailPreviewData(null);
    setEmailPreviewFooter(null);
    setEmailPreviewHeatmap(statsData.heatmapData);
    setEmailPreviewMode('desktop');
    try {
      const [campaignRes, footerRes] = await Promise.all([
        fetch(`/api/email-campaigns/${statsCampaignId}?preview=true`, { credentials: 'include' }),
        fetch('/api/email-campaigns/preview-footer', { credentials: 'include' })
      ]);
      if (!campaignRes.ok) throw new Error('Failed to fetch campaign');
      const campaignData = await campaignRes.json();
      let parsedDesign = campaignData.design_json;
      if (typeof parsedDesign === 'string') {
        try { parsedDesign = JSON.parse(parsedDesign); } catch (e) { parsedDesign = null; }
      }
      const hasDesign = parsedDesign && typeof parsedDesign === 'object' &&
        (parsedDesign.type === 'custom-email-builder' || Array.isArray(parsedDesign.blocks));
      if (hasDesign) {
        parsedDesign = {
          ...parsedDesign,
          globalStyles: { ...defaultEmailDesign.globalStyles, ...(parsedDesign.globalStyles || {}) },
        };
      }
      campaignData.design_json = hasDesign ? parsedDesign : null;
      setEmailPreviewData(campaignData);
      if (footerRes.ok) {
        const footerData = await footerRes.json();
        setEmailPreviewFooter(footerData);
      }
    } catch (error) {
      toast.error('Failed to load email preview');
      setShowEmailPreview(false);
      setEmailPreviewHeatmap(null);
    } finally {
      setEmailPreviewLoading(false);
    }
  };

  const normalizeUrl = useCallback((rawUrl) => {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      const parsed = new URL(rawUrl);
      return (parsed.origin + parsed.pathname).replace(/\/+$/, '').toLowerCase();
    } catch {
      return rawUrl.replace(/\/+$/, '').toLowerCase();
    }
  }, []);

  const heatmapClickMap = useMemo(() => {
    if (!emailPreviewHeatmap || emailPreviewHeatmap.length === 0) return null;
    const byIndex = {};
    const byUrl = {};
    emailPreviewHeatmap.forEach(item => {
      if (!item || typeof item.url !== 'string') return;
      const clicks = typeof item.clicks === 'number' ? item.clicks : 0;
      let key = null;
      if (item.index != null) {
        key = item.index;
      } else if (item.position) {
        const match = item.position.match(/^link-(\d+)$/);
        if (match) key = parseInt(match[1], 10);
      }
      if (key != null) {
        byIndex[key] = { clicks, url: item.url, index: key };
      } else {
        const normalized = normalizeUrl(item.url);
        if (normalized) {
          byUrl[normalized] = (byUrl[normalized] || 0) + clicks;
        }
      }
    });
    return { byIndex, byUrl };
  }, [emailPreviewHeatmap, normalizeUrl]);

  const applyHeatmapOverlay = useCallback(() => {
    if (!heatmapPreviewRef.current || !heatmapClickMap) return;

    const container = heatmapPreviewRef.current;
    container.querySelectorAll('[data-heatmap-badge]').forEach(el => el.remove());

    const links = container.querySelectorAll('a[href]');
    if (links.length === 0) return;

    const { byIndex, byUrl } = heatmapClickMap;
    const allClickValues = [
      ...Object.values(byIndex).map(e => e.clicks),
      ...Object.values(byUrl),
    ];
    const maxClicks = Math.max(...allClickValues, 1);

    let linkIndex = 0;
    links.forEach(link => {
      const rawHref = link.getAttribute('href') || '';
      if (!rawHref || rawHref === '#' || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:') || rawHref.includes('/email-preferences')) return;

      const currentIndex = linkIndex;
      linkIndex++;

      let clicks;
      const indexEntry = byIndex[currentIndex];
      if (indexEntry) {
        clicks = indexEntry.clicks;
      } else {
        const normalizedHref = normalizeUrl(rawHref);
        clicks = byUrl[normalizedHref];
      }
      if (clicks === undefined || clicks === 0) return;

      const intensity = maxClicks > 0 ? clicks / maxClicks : 0;

      let bgColor, textColor, borderColor;
      if (clicks === 0) {
        bgColor = 'rgba(148, 163, 184, 0.15)';
        textColor = 'rgb(100, 116, 139)';
        borderColor = 'rgba(148, 163, 184, 0.3)';
      } else if (intensity <= 0.25) {
        bgColor = 'rgba(59, 130, 246, 0.15)';
        textColor = 'rgb(37, 99, 235)';
        borderColor = 'rgba(59, 130, 246, 0.3)';
      } else if (intensity <= 0.5) {
        bgColor = 'rgba(34, 197, 94, 0.2)';
        textColor = 'rgb(22, 163, 74)';
        borderColor = 'rgba(34, 197, 94, 0.4)';
      } else if (intensity <= 0.75) {
        bgColor = 'rgba(249, 115, 22, 0.2)';
        textColor = 'rgb(234, 88, 12)';
        borderColor = 'rgba(249, 115, 22, 0.4)';
      } else {
        bgColor = 'rgba(239, 68, 68, 0.2)';
        textColor = 'rgb(220, 38, 38)';
        borderColor = 'rgba(239, 68, 68, 0.4)';
      }

      const badge = document.createElement('span');
      badge.setAttribute('data-heatmap-badge', 'true');
      badge.textContent = `${clicks} click${clicks !== 1 ? 's' : ''}`;
      badge.style.cssText = `
        display: inline-flex;
        align-items: center;
        margin-left: 4px;
        padding: 1px 6px;
        font-size: 10px;
        font-weight: 600;
        line-height: 16px;
        border-radius: 9999px;
        white-space: nowrap;
        vertical-align: middle;
        background: ${bgColor};
        color: ${textColor};
        border: 1px solid ${borderColor};
        pointer-events: none;
      `;
      link.style.position = 'relative';
      link.insertAdjacentElement('afterend', badge);
    });
  }, [heatmapClickMap, normalizeUrl]);

  useEffect(() => {
    if (!showEmailPreview || !heatmapClickMap || !emailPreviewData || emailPreviewLoading) return;

    const timer = setTimeout(applyHeatmapOverlay, 100);

    let observer;
    let debounceTimer;
    let isApplying = false;
    if (heatmapPreviewRef.current) {
      observer = new MutationObserver((mutations) => {
        if (isApplying) return;
        const isOnlyBadgeChange = mutations.every(m =>
          [...m.addedNodes, ...m.removedNodes].every(n =>
            n.nodeType === 1 && n.getAttribute && n.getAttribute('data-heatmap-badge')
          )
        );
        if (isOnlyBadgeChange) return;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          isApplying = true;
          applyHeatmapOverlay();
          isApplying = false;
        }, 150);
      });
      observer.observe(heatmapPreviewRef.current, { childList: true, subtree: true });
    }

    return () => {
      clearTimeout(timer);
      clearTimeout(debounceTimer);
      if (observer) observer.disconnect();
    };
  }, [showEmailPreview, heatmapClickMap, emailPreviewData, emailPreviewLoading, emailPreviewMode, applyHeatmapOverlay]);

  const handleViewStats = async (campaign) => {
    try {
      const statsResponse = await fetch(`/api/email-campaigns/${campaign.id}?stats=true`, {
        credentials: 'include'
      });

      if (!statsResponse.ok) throw new Error('Failed to fetch campaign stats');

      const result = await statsResponse.json();
      const stats = result.stats || {};
      const campaignData = result.campaign || campaign;
      
      let heatmapData = [];
      if (stats.clicked > 0) {
        const heatmapResponse = await fetch(`/api/email-campaigns/${campaign.id}?heatmap=true`, {
          credentials: 'include'
        });
        if (heatmapResponse.ok) {
          const heatmapResult = await heatmapResponse.json();
          heatmapData = heatmapResult.heatmapData || [];
        }
      }

      setStatsCampaignId(campaign.id);
      setStatsDetailView(false);
      setStatsRecipients([]);
      setStatsFilter(null);
      setStatsData({
        name: campaignData.name,
        sent: stats.sent || 0,
        sent_only: stats.sent_only || 0,
        delivered: stats.delivered || 0,
        opened: stats.opened || 0,
        clicked: stats.clicked || 0,
        totalTrackedClicks: stats.totalTrackedClicks ?? null,
        estimatedClicks: stats.estimatedClicks ?? null,
        estimatedClickedRecipients: stats.estimatedClickedRecipients ?? null,
        suspectedAutomatedClicks: stats.suspectedAutomatedClicks ?? null,
        bounced: stats.bounced || 0,
        unsubscribed: stats.unsubscribed || 0,
        complained: stats.complained || 0,
        failed: stats.failed || 0,
        pending: stats.pending || 0,
        queued: stats.queued || 0,
        processing: stats.processing || 0,
        excluded: stats.excluded ?? null,
        reconciliationAlert: stats.reconciliationAlert || null,
        cancelled: stats.cancelled || 0,
        errors: Array.isArray(stats.errors) ? stats.errors : [],
        openRate: stats.openRate || 0,
        clickRate: stats.clickRate || 0,
        bounceRate: stats.bounceRate || 0,
        total: stats.total || 0,
        heatmapData
      });
      setShowStatsDialog(true);
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    }
  };

  const handleShowDetails = async () => {
    if (!statsCampaignId) return;
    setLoadingRecipients(true);
    try {
      const response = await fetch(`/api/email-campaigns/${statsCampaignId}?recipients=true`, {
        credentials: 'include'
      });
      if (!response.ok) throw new Error('Failed to fetch recipient details');
      const result = await response.json();
      setStatsRecipients(result.recipients || []);
      setStatsDetailView(true);
      setDeliveryOutcome(null);
      setStatsFilter(null);
      setStatsLinkFilter(null);
      setExpandedRecipients(new Set());
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    } finally {
      setLoadingRecipients(false);
    }
  };

  const getFilteredRecipients = () => {
    let filtered = statsRecipients.filter(r => !deliveryOutcome || matchesDeliveryOutcome(r, deliveryOutcome));
    if (statsFilter) {
      filtered = filtered.filter(r => {
        switch (statsFilter) {
          case 'sent':
            return ['sent', 'delivered', 'opened', 'clicked', 'bounced', 'complained'].includes(r.status) ||
              (r.status === 'unsubscribed' && !isExcludedCampaignRecipient(r));
          case 'delivered':
            return r.status === 'delivered' || r.status === 'opened' || r.status === 'clicked';
          case 'opened':
            return r.status === 'opened' || r.status === 'clicked' || r.open_count > 0;
          case 'clicked':
            return r.click_count > 0;
          case 'bounced':
            return r.status === 'bounced';
          case 'unsubscribed':
            return r.status === 'unsubscribed';
          case 'complained':
            return r.status === 'complained';
          case 'failed':
            return r.status === 'failed';
          case 'pending':
            return r.status === 'pending' || r.status === 'processing';
          case 'queued':
            return r.status === 'pending';
          case 'processing':
            return r.status === 'processing';
          case 'excluded':
            return isExcludedCampaignRecipient(r);
          case 'cancelled':
            return r.status === 'cancelled';
          default:
            return true;
        }
      });
    }
    if (statsLinkFilter) {
      filtered = filtered.filter(r =>
        r.link_clicks && r.link_clicks.some(c => c.url === statsLinkFilter)
      );
    }
    return filtered;
  };

  const handleExportStatsCSV = () => {
    if (!statsData) return;
    const rows = [];
    const escapeCell = (val) => {
      if (val == null) return '';
      let str = String(val);
      if (/^[=+\-@\t\r]/.test(str)) {
        str = "'" + str;
      }
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return '"' + str.replace(/"/g, '""') + '"';
      }
      return str;
    };

    rows.push(['Campaign Statistics']);
    rows.push(['Campaign', statsData.name]);
    rows.push([]);
    rows.push(['Metric', 'Count']);
    rows.push(['Accepted by provider', statsData.sent]);
    rows.push(['Delivered', statsData.delivered]);
    rows.push(['Tracking-image requests (recipients; may include privacy preloading)', statsData.opened]);
    rows.push(['Unique recipients clicked', statsData.clicked]);
    rows.push(['Total tracked clicks (iConnect requests)', statsData.totalTrackedClicks ?? 'Unavailable']);
    rows.push(['Estimated reader clicks', statsData.estimatedClicks ?? 'Unavailable']);
    rows.push(['Estimated clicked recipients', statsData.estimatedClickedRecipients ?? 'Unavailable']);
    rows.push(['Suspected automated requests', statsData.suspectedAutomatedClicks ?? 'Unavailable']);
    rows.push(['Click evidence', 'Retained iConnect requests only; may include automated requests. Historical coverage may be incomplete. Not an exact human-click count.']);
    rows.push(['Bounced', statsData.bounced]);
    rows.push(['Unsubscribed', statsData.unsubscribed]);
    rows.push(['Complaints', statsData.complained]);
    rows.push(['Failed', statsData.failed]);
    rows.push(['Queued', statsData.queued]);
    rows.push(['Awaiting reconciliation', statsData.processing]);
    rows.push(['Excluded (skipped, not sent)', statsData.excluded ?? 'Unavailable']);

    if (statsData.heatmapData && statsData.heatmapData.length > 0) {
      rows.push([]);
      rows.push(['Link Click Heatmap']);
      rows.push(['URL', 'Raw requests', 'Estimated clicks', 'Suspected automated requests']);
      statsData.heatmapData.forEach(link => {
        rows.push([link.url, link.clicks, link.estimatedClicks, link.suspectedAutomatedClicks]);
      });
    }

    if (statsDetailView && statsRecipients.length > 0) {
      const recipients = getFilteredRecipients();
      rows.push([]);
      const title = 'Recipients' +
        (statsFilter ? ` (filtered: ${statsFilter})` : '') +
        (statsLinkFilter ? ` (link: ${statsLinkFilter})` : '');
      rows.push([title]);
      rows.push(['Email', 'Status', 'Tracking-image requests (may include privacy preloading)', 'Raw clicks', 'Estimated clicks', 'Sent At']);
      recipients.forEach(r => {
        rows.push([
          r.email,
          campaignRecipientLabel(r),
          r.open_count || 0,
          r.click_count || 0,
          r.estimated_click_count ?? 'Unavailable',
          r.sent_at ? new Date(r.sent_at).toISOString() : ''
        ]);
      });
    }

    const csvContent = rows.map(row => row.map(escapeCell).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName = (statsData.name || 'campaign').replace(/[^a-z0-9]/gi, '-').toLowerCase();
    link.download = `campaign-stats-${safeName}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const handleSyncMailgunEvents = async () => {
    if (!statsCampaignId) return;
    setSyncingStats(true);
    try {
      const response = await fetch('/api/functions/sync-mailgun-events', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaignId: statsCampaignId })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Failed to sync events');
      }

      const result = await response.json();
      const { summary } = result;
      const reconciliation = `${summary.acceptance_recovered || 0} uncertain sends confirmed; ${summary.awaiting_reconciliation || 0} still awaiting evidence. No emails resent.`;
      if (result.partial) {
        toast.info(`Partial resync: ${reconciliation} Run resync again to continue.`);
      } else if (summary.awaiting_reconciliation > 0) {
        toast.info(`${reconciliation} Checked ${summary.acceptance_checked || 0} uncertain recipients this time. You can resync again to check more.`);
      } else {
        toast.success(`Resync complete: ${summary.processed} events processed. ${reconciliation}`);
      }

      const campaign = campaigns.find(c => c.id === statsCampaignId);
      if (campaign) {
        await handleViewStats(campaign);
      }
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
    } catch (error) {
      toast.error(withoutProviderName(error.message));
    } finally {
      setSyncingStats(false);
    }
  };

  const toggleRecipientExpand = (recipientId) => {
    setExpandedRecipients(prev => {
      const next = new Set(prev);
      if (next.has(recipientId)) {
        next.delete(recipientId);
      } else {
        next.add(recipientId);
      }
      return next;
    });
  };

  const getStatusBadge = (status) => {
    const statusConfig = {
      draft: { label: 'Draft', variant: 'secondary' },
      scheduled: { label: 'Scheduled', variant: 'outline', className: 'border-blue-500 text-blue-600' },
      preparing: { label: 'Preparing', variant: 'outline', className: 'border-warning/50 text-warning' },
      sending: { label: 'Sending', variant: 'outline', className: 'border-warning/50 text-warning' },
      needs_attention: { label: 'Sent, tidying up', variant: 'outline', className: 'border-warning/50 text-warning' },
      paused: { label: 'Paused', variant: 'outline', className: 'border-slate-400 text-slate-600' },
      sent: { label: 'Completed', variant: 'outline', className: 'border-green-500 text-green-600' },
      failed: { label: 'Failed', variant: 'destructive' },
      cancelled: { label: 'Cancelled', variant: 'secondary' }
    };

    const config = statusConfig[status] || statusConfig.draft;
    return <Badge variant={config.variant} className={config.className}>{config.label}</Badge>;
  };

  const getSegmentLabel = (type, ids) => {
    const typeLabels = {
      communication_category: 'Categories',
      member_group: 'Groups',
      role: 'Roles',
      form: 'Forms',
      fundraisers: 'Fundraisers',
      donors: 'Donors',
      all_members: 'All Members',
      event_waiting_list: 'Event waiting list',
      event_attendees: 'Event attendees'
    };
    if (type === 'all_members') return 'All Members';
    let names = [];
    if (type === 'communication_category') {
      names = (ids || []).map(id => categories.find(c => c.id === id)?.name).filter(Boolean);
    } else if (type === 'member_group') {
      names = (ids || []).map(id => memberGroups.find(g => g.id === id)?.name).filter(Boolean);
    } else if (type === 'role') {
      names = (ids || []).map(id => roles.find(r => r.id === id)?.name).filter(Boolean);
    }
    if (names.length > 0) return `${typeLabels[type] || type}: ${names.join(', ')}`;
    return typeLabels[type] || type;
  };

  const getTargetLabel = (campaign) => {
    const audiences = campaign.target_audiences;
    if (Array.isArray(audiences) && audiences.length > 0) {
      return audiences.map(a => getSegmentLabel(a.type, a.ids)).join(' + ');
    }
    return getSegmentLabel(campaign.target_type, campaign.target_ids);
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return '-';
    return new Date(dateStr).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  };

  const filteredCampaigns = campaigns.filter(c => `${c.name || ''} ${c.subject || ''}`.toLowerCase().includes(campaignSearch.toLowerCase()));
  const totalPages = Math.max(1, Math.ceil(filteredCampaigns.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedCampaigns = filteredCampaigns.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  useEffect(() => {
    setCurrentPage(prev => {
      const max = Math.max(1, Math.ceil(campaigns.length / PAGE_SIZE));
      return prev > max ? 1 : prev;
    });
  }, [campaigns.length]);

  return (
    <div className="space-y-6">
      {timingCampaign && (
        <CampaignTimingDialog
          key={timingCampaign.id}
          campaign={timingCampaign}
          open
          onOpenChange={(open) => { if (!open) setTimingCampaign(null); }}
          onInspect={handleViewStats}
        />
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Email Campaigns</h1>
          <p className="text-muted-foreground">
            Create, send, and track email campaigns to engage your members
          </p>
        </div>
        <Button 
          onClick={() => navigate('/EmailCampaignEdit/new')}
          size="lg"
          data-testid="button-create-campaign"
        >
          <Plus className="w-5 h-5 mr-2" />
          Create Campaign
        </Button>
      </div>

      {readinessError && <p role="alert">Campaign archive/delete is unavailable: {readinessError.message} No archive or delete actions are enabled.</p>}
      {lifecycleError && !showDeleteConfirm && <p role="alert">{lifecycleError}</p>}
      {summaryError && <p role="alert">Campaign totals unavailable: {summaryError.message}</p>}
      {summaryLoading && <p role="status">Loading campaign totals…</p>}
      <p className="text-sm text-muted-foreground">Statistics include active and archived campaigns. Permanent deletion removes a campaign from these totals.</p>
      {stats && !summaryError && <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card data-testid="stat-campaigns-sent">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Campaigns Sent</CardTitle>
            <Send className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.sentCampaigns}</div>
            <p className="text-xs text-muted-foreground">
              {stats.draftCount} drafts, {stats.scheduledCount} scheduled
            </p>
          </CardContent>
        </Card>

        <Card data-testid="stat-emails-delivered">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Emails Accepted</CardTitle>
            <Mail className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.totalSent.toLocaleString()}</div>
            <p className="text-xs text-muted-foreground">
              Accepted by the email provider; delivery may still be pending
            </p>
          </CardContent>
        </Card>

        <Card data-testid="stat-open-rate">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Tracking-image request rate</CardTitle>
            <MailOpen className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.avgOpenRate}%</div>
            <p className="text-xs text-muted-foreground">
              {stats.totalOpened.toLocaleString()} tracking-image recipient records (may include privacy preloading)
            </p>
          </CardContent>
        </Card>

        <Card data-testid="stat-click-rate">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Click Rate</CardTitle>
            <Link2 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.avgClickRate}%</div>
            <p className="text-xs text-muted-foreground">
              {stats.totalClicked.toLocaleString()} recipient clicks across campaigns
            </p>
          </CardContent>
        </Card>
      </div>}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>{archiveView === 'all' ? 'All' : archiveView === 'archived' ? 'Archived' : 'Active'} Campaigns{campaignsLoaded && !campaignsError ? ` (${campaigns.length})` : ''}</CardTitle>
            <p className="text-sm text-muted-foreground mt-1">
              Your email campaigns and their performance
            </p>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex gap-2 flex-wrap mb-4">
            {['active', 'archived', 'all'].map(view => (
              <Button key={view} variant={archiveView === view ? 'default' : 'outline'} aria-pressed={archiveView === view}
                data-testid={`campaign-view-${view}`} disabled={view === 'archived' && !lifecycleReady}
                onClick={() => { setArchiveView(view); setCurrentPage(1); setLifecycleError(''); }}>
                {view === 'active' ? 'Active' : view === 'archived' ? 'Archived' : 'All'}
              </Button>
            ))}
            <Input aria-label="Search campaigns" placeholder="Search campaigns" value={campaignSearch}
              onChange={event => { setCampaignSearch(event.target.value); setCurrentPage(1); }} className="max-w-xs" />
          </div>
          {campaignsError && hasCampaignsSnapshot && (
            <div role="status" className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="campaign-refresh-warning">
              Temporary refresh error ({campaignsError.message}) — showing the last loaded campaign list. Active sends continue in the background.
            </div>
          )}
          {campaignsError && !hasCampaignsSnapshot ? <p role="alert">Campaign list unavailable: {campaignsError.message}</p> : !campaignsLoaded && !hasCampaignsSnapshot ? (
            <div role="status" aria-label="Loading campaigns" className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
            </div>
          ) : filteredCampaigns.length === 0 ? (
            <div className="text-center py-12 border-2 border-dashed rounded-lg">
              <Mail className="w-12 h-12 text-muted-foreground/50 mx-auto mb-4" />
              <h3 className="text-lg font-medium mb-2">No {archiveView === 'all' ? '' : `${archiveView} `}campaigns{campaignSearch ? ' match your search' : ''}</h3>
              <p className="text-muted-foreground mb-4 max-w-sm mx-auto">
                Create your first email campaign to start engaging with your members
              </p>
              <Button 
                onClick={() => navigate('/EmailCampaignEdit/new')}
                data-testid="button-create-first-campaign"
              >
                <Plus className="w-4 h-4 mr-2" />
                Create First Campaign
              </Button>
            </div>
          ) : (
            <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Campaign</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Audience</TableHead>
                    <TableHead className="text-right">Accepted</TableHead>
                    <TableHead className="text-right whitespace-nowrap w-20">Failures</TableHead>
                    <TableHead className="text-right">Tracking-image requests</TableHead>
                    <TableHead className="text-right">Unique recipients clicked</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pagedCampaigns.map((campaign) => {
                    const openRate = campaign.sent_count > 0 
                      ? ((campaign.opened_count || 0) / campaign.sent_count * 100).toFixed(1)
                      : 0;
                    const clickRate = campaign.sent_count > 0 
                      ? ((campaign.clicked_count || 0) / campaign.sent_count * 100).toFixed(1)
                      : 0;
                    // Exact recipient counts only; missing enrichment is not a verified zero.
                    const failureCount = campaign.failed_count ?? campaign.delivery_summary?.failed;

                    return (
                      <TableRow key={campaign.id} data-testid={`row-campaign-${campaign.id}`}>
                        <TableCell>
                          <div>
                            <div className="font-medium">{campaign.name}</div>
                            <div className="text-sm text-muted-foreground truncate max-w-[200px]">
                              {campaign.subject}
                            </div>
                            {campaign.created_by_member_id && (() => {
                              const owner = memberOwnerMap.get(campaign.created_by_member_id);
                              const grp = memberGroupMap.get(campaign.member_group_id);
                              const ownerName = owner ? `${owner.first_name || ''} ${owner.last_name || ''}`.trim() || owner.email : 'member';
                              const grpName = grp ? grp.name : 'group';
                              return (
                                <Badge variant="outline" className="mt-1 border-warning/50 text-warning" data-testid={`badge-member-owner-${campaign.id}`}>
                                  By {ownerName} · {grpName}
                                </Badge>
                              );
                            })()}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-1 flex-wrap">
                              {getStatusBadge(campaign.status === 'sent' ? 'sent' : campaignDisplayStatus(campaign))}
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
                                aria-label={`View timings and status details for ${campaign.name}`}
                                aria-haspopup="dialog"
                                title="Campaign timings and status details"
                                data-testid={`button-campaign-timings-${campaign.id}`}
                                onClick={() => setTimingCampaign(campaign)}
                              >
                                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                              </Button>
                              {campaign.archived_at && <Badge variant="secondary" data-testid={`badge-archived-${campaign.id}`}>Archived</Badge>}
                              {campaign.deleted_category_name && (
                                <Badge
                                  variant="outline"
                                  className="border-muted-foreground/40 text-muted-foreground"
                                  data-testid={`badge-deleted-category-${campaign.id}`}
                                >
                                  Category deleted: {campaign.deleted_category_name}
                                </Badge>
                              )}
                              {campaign.category_review_required && (
                                <Badge
                                  variant="outline"
                                  className="border-warning/50 text-warning"
                                  data-testid={`badge-category-review-${campaign.id}`}
                                  title={`Deleted category: ${campaign.deleted_category_name || 'Unknown'}`}
                                >
                                  <AlertTriangle className="w-3 h-3 mr-1" />
                                  Audience review required
                                </Badge>
                              )}
                              {campaign.is_test_mode && (
                                <Badge variant="outline" className="border-blue-500 text-blue-600" data-testid={`badge-test-mode-${campaign.id}`}>
                                  <TestTube2 className="w-3 h-3 mr-1" />
                                  Test
                                </Badge>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
                            <Target className="w-3 h-3 text-muted-foreground" />
                            <span className="text-sm truncate max-w-[120px]">
                              {getTargetLabel(campaign)}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {campaign.delivery_summary?.sent ?? campaign.sent_count ?? 0}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums" data-testid={`campaign-failures-${campaign.id}`}>
                          {failureCount ?? <span aria-label="Failure count unavailable" title="Failure count unavailable">—</span>}
                        </TableCell>
                        <TableCell className="text-right">
                          {campaign.status === 'sent' ? (
                            <div>
                              <span className="font-medium">{campaign.opened_count || 0}</span>
                              <span className="text-muted-foreground text-xs ml-1">
                                ({openRate}%)
                              </span>
                            </div>
                          ) : '-'}
                        </TableCell>
                        <TableCell className="text-right">
                          {campaign.status === 'sent' ? (
                            <div>
                              <span className="font-medium">{campaign.clicked_count || 0}</span>
                              <span className="text-muted-foreground text-xs ml-1">
                                ({clickRate}%)
                              </span>
                            </div>
                          ) : '-'}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            {campaign.status === 'draft' && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => navigate(`/EmailCampaignEdit/${campaign.id}`)}
                                  disabled={!!campaign.archived_at}
                                  title="Edit"
                                  data-testid={`button-edit-${campaign.id}`}
                                >
                                  <Pencil className="w-4 h-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => {
                                    setTestEmailCampaign(campaign);
                                    setShowTestEmailDialog(true);
                                  }}
                                  disabled={testSending || !!campaign.archived_at}
                                  title="Send Test"
                                  data-testid={`button-test-${campaign.id}`}
                                >
                                  <TestTube2 className="w-4 h-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => handlePreviewRecipients(campaign)}
                                  disabled={campaign.category_review_required || !!campaign.archived_at}
                                  title="Preview & Send"
                                  data-testid={`button-preview-${campaign.id}`}
                                >
                                  <Send className="w-4 h-4" />
                                </Button>
                              </>
                            )}
                            {(campaign.status === 'sending' || campaign.status === 'preparing') && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handlePauseCampaign(campaign)}
                                  disabled={pausing === campaign.id || !!campaign.archived_at}
                                title="Pause Campaign"
                                data-testid={`button-pause-${campaign.id}`}
                              >
                                {pausing === campaign.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Pause className="w-4 h-4" />
                                )}
                              </Button>
                            )}
                            {campaign.status === 'paused' && (campaign.queued_count > 0 || (campaign.preparation && !['complete', 'failed'].includes(campaign.preparation.phase))) && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleResumeClick(campaign)}
                                disabled={resuming === campaign.id || campaign.category_review_required || !!campaign.archived_at}
                                title={campaign.category_review_required ? "Review audience and category before resuming" : "Resume Campaign"}
                                data-testid={`button-resume-${campaign.id}`}
                              >
                                {resuming === campaign.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Play className="w-4 h-4" />
                                )}
                              </Button>
                            )}
                            {/* Stuck-campaign recovery: a finished campaign
                                that still has pending recipients (e.g. the
                                GRAFTAs incident or any future race/timeout)
                                gets a Resume button to drain the remainder. */}
                            {(campaign.status === 'sent' || campaign.status === 'failed' || campaign.status === 'cancelled') && campaign.preparation?.phase !== 'failed' && (campaign.queued_count || 0) > 0 && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleResumeClick(campaign)}
                                disabled={resuming === campaign.id || campaign.category_review_required || !!campaign.archived_at}
                                title={campaign.category_review_required ? "Review audience and category before resuming" : `Resume sending (${campaign.queued_count} recipients still queued)`}
                                className="text-warning hover:text-warning"
                                data-testid={`button-resume-stuck-${campaign.id}`}
                              >
                                {resuming === campaign.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Play className="w-4 h-4" />
                                )}
                              </Button>
                            )}
                            {(campaign.status === 'sending' || campaign.status === 'preparing' || campaign.status === 'paused' || campaign.status === 'scheduled') && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleOpenCancelDialog(campaign)}
                                disabled={cancelling === campaign.id || !!campaign.archived_at}
                                title="Stop Campaign"
                                className="text-destructive hover:text-destructive"
                                data-testid={`button-cancel-${campaign.id}`}
                              >
                                {cancelling === campaign.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Square className="w-4 h-4" />
                                )}
                              </Button>
                            )}
                            {(campaign.archived_at || campaign.status === 'sent' || campaign.status === 'failed' || campaign.status === 'cancelled') && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleEmailPreview(campaign)}
                                title="Preview Email"
                                data-testid={`button-preview-email-${campaign.id}`}
                              >
                                <Eye className="w-4 h-4" />
                              </Button>
                            )}
                            {canDownloadCampaignPdf(campaign) && (
                              <Button variant="ghost" size="icon"
                                onClick={() => handleDownloadPdf(campaign)}
                                disabled={pdfDownloads.has(campaign.id)}
                                aria-busy={pdfDownloads.has(campaign.id)}
                                aria-label={`Download PDF for ${campaign.name || campaign.subject}`}
                                title="Download PDF — generic saved campaign preview"
                                data-testid={`button-download-pdf-${campaign.id}`}>
                                {pdfDownloads.has(campaign.id) ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                              </Button>
                            )}
                            {campaign.status === 'sent' && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleViewStats(campaign)}
                                title="View Statistics"
                                data-testid={`button-stats-${campaign.id}`}
                              >
                                <BarChart3 className="w-4 h-4" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleDuplicateCampaign(campaign)}
                              disabled={duplicating === campaign.id || campaign.category_review_required}
                              title={campaign.category_review_required ? "Review audience and category before duplicating" : "Duplicate as draft"}
                              data-testid={`button-duplicate-${campaign.id}`}
                            >
                              {duplicating === campaign.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Copy className="w-4 h-4" />
                              )}
                            </Button>
                            {campaign.archived_at && <Button variant="ghost" size="icon"
                              onClick={() => handleLifecycleAction('restore', campaign)} disabled={isDeleting || !lifecycleReady}
                              title="Restore (does not schedule or send)" data-testid={`button-restore-${campaign.id}`}>
                              <RefreshCw className="w-4 h-4" />
                            </Button>}
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => {
                                setCampaignToDelete(campaign);
                                setLifecycleError('');
                                setShowDeleteConfirm(true);
                              }}
                              disabled={!lifecycleReady || isDeleting}
                              title="Archive or delete"
                              className="text-destructive hover:text-destructive"
                              data-testid={`button-delete-${campaign.id}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            {filteredCampaigns.length > PAGE_SIZE && (
              <div className="flex items-center justify-between pt-4 gap-2 flex-wrap" data-testid="campaigns-pagination">
                <p className="text-sm text-muted-foreground" data-testid="text-pagination-range">
                  Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredCampaigns.length)} of {filteredCampaigns.length}
                </p>
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => setCurrentPage(1)}
                    disabled={safePage === 1}
                    data-testid="button-pagination-first"
                    title="First page"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    disabled={safePage === 1}
                    data-testid="button-pagination-prev"
                    title="Previous page"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                  <span className="text-sm px-2" data-testid="text-pagination-page">
                    Page {safePage} of {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    disabled={safePage === totalPages}
                    data-testid="button-pagination-next"
                    title="Next page"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => setCurrentPage(totalPages)}
                    disabled={safePage === totalPages}
                    data-testid="button-pagination-last"
                    title="Last page"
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

      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archive or delete campaign</DialogTitle>
            <DialogDescription>
              Choose what to do with "{campaignToDelete?.name}". Archive hides it from the active list while retaining its preview, recipient history and statistics, including headline totals. You can restore it later without scheduling or sending email.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm">Delete permanently cannot be undone. It removes this campaign, its recipient history, tracking statistics and campaign inbox entries. It does not recall emails already delivered to recipients’ inboxes. Headline statistics will decrease.</p>
          {removalLoading && <p role="status">Checking delivery work before removal…</p>}
          {removalError && <p role="alert" className="text-sm text-destructive">{removalError.message}</p>}
          {!removalLoading && !removalError && removal && <>
            <p className="text-sm text-muted-foreground">Queued recipients: {removal.queued}. Processing or sending: {removal.processing}.</p>
            {(removal.archiveReason || removal.deleteReason) && <p role="alert" className="text-sm text-destructive">{removal.archiveReason || removal.deleteReason}</p>}
          </>}
          {lifecycleError && <p role="alert" className="text-sm text-destructive">{lifecycleError}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDeleteConfirm(false)} disabled={isDeleting}>
              Cancel
            </Button>
            {!campaignToDelete?.archived_at && <Button variant="outline" onClick={() => handleLifecycleAction('archive')}
              disabled={isDeleting || !lifecycleReady || removalBlocked('archive')} data-testid="button-confirm-archive">
              Archive
            </Button>}
            <Button variant="destructive" onClick={() => handleLifecycleAction('delete')} disabled={isDeleting || !lifecycleReady || removalBlocked('delete')} data-testid="button-confirm-delete">
              {isDeleting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Working...</> : 'Delete permanently'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showResumeStuckConfirm} onOpenChange={(open) => { setShowResumeStuckConfirm(open); if (!open) setCampaignToResume(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-warning" />
              Resume Sending
            </DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-3">
                <p>
                  "{campaignToResume?.name}" is marked as <span className="font-medium">{campaignToResume?.status}</span>, but {campaignToResume?.queued_count} recipient{campaignToResume?.queued_count === 1 ? '' : 's'} remain queued and have not been submitted.
                </p>
                <div className="rounded-md border border-warning/50 bg-warning/10 dark:bg-warning/20 p-3 text-sm">
                  Resuming sends only queued recipients after fresh eligibility checks. Recipients awaiting reconciliation will not be retried.
                </div>
                <p className="text-sm text-muted-foreground">
                  Estimated time: ~{Math.max(1, Math.ceil((campaignToResume?.pending_count || 0) / 100))} minute{((campaignToResume?.pending_count || 0) > 100) ? 's' : ''} (sent in batches of 100 per minute by the background worker).
                </p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowResumeStuckConfirm(false); setCampaignToResume(null); }} disabled={resuming === campaignToResume?.id} data-testid="button-resume-cancel">
              Cancel
            </Button>
            <Button onClick={() => doResumeCampaign(campaignToResume)} disabled={resuming === campaignToResume?.id} data-testid="button-confirm-resume">
              {resuming === campaignToResume?.id ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Resuming...</> : <><Play className="mr-2 h-4 w-4" /> Resume sending</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showCancelConfirm} onOpenChange={setShowCancelConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-destructive" />
              Stop Campaign
            </DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-3">
                <p>
                  Are you sure you want to stop "{campaignToCancel?.name}"?
                </p>
                {campaignToCancel?.status === 'sending' && (
                  <>
                    <div className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
                      This campaign is currently sending. Some emails may have already been delivered.
                      Stopping will cancel all remaining unsent emails.
                    </div>
                    {loadingCancelPreview ? (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Loading delivery status...
                      </div>
                    ) : cancelPreviewStats ? (
                      <div className="rounded-md border p-3 text-sm space-y-1">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Already sent:</span>
                          <span className="font-medium">{cancelPreviewStats.sent} emails</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Will be cancelled:</span>
                          <span className="font-medium text-destructive">{cancelPreviewStats.pending} emails</span>
                        </div>
                        <div className="flex justify-between border-t pt-1 mt-1">
                          <span className="text-muted-foreground">Total recipients:</span>
                          <span className="font-medium">{cancelPreviewStats.total}</span>
                        </div>
                      </div>
                    ) : campaignToCancel?.total_recipients ? (
                      <div className="rounded-md border p-3 text-sm">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Total recipients:</span>
                          <span className="font-medium">{campaignToCancel.total_recipients}</span>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
                {campaignToCancel?.status === 'scheduled' && (
                  <p className="text-muted-foreground">
                    This campaign is scheduled but has not started sending yet. No emails have been sent.
                    {campaignToCancel.total_recipients ? ` ${campaignToCancel.total_recipients} emails will be cancelled.` : ''}
                  </p>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowCancelConfirm(false); setCampaignToCancel(null); }} data-testid="button-cancel-stop-dismiss">
              Keep Running
            </Button>
            <Button variant="destructive" onClick={handleCancelCampaign} data-testid="button-cancel-stop-confirm">
              <Square className="w-4 h-4 mr-2" />
              Stop Campaign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showPreviewDialog} onOpenChange={(open) => {
        setShowPreviewDialog(open);
        if (!open) {
          setScheduleMode(false);
          setScheduleDateTime('');
        }
      }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Send Campaign</DialogTitle>
            <DialogDescription>
              Review recipients before sending "{previewData?.campaign?.name}"
            </DialogDescription>
          </DialogHeader>
          
          {previewData && (
            <div className="space-y-4">
              <div className="bg-muted/50 rounded-lg p-4">
                <div className="flex items-center gap-2 mb-2">
                  <Users className="w-5 h-5 text-blue-600" />
                  <span className="font-semibold text-lg">
                    {previewData.recipientCount} Recipients
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">
                  Eligible recipients under this campaign’s current category and consent settings. Eligibility is checked again during preparation.
                </p>
                {previewData.stats && (
                  <p className="text-sm text-muted-foreground mt-2">
                    {previewData.stats.totalAudience} matching contacts; {previewData.stats.globalOptOuts} global email consent exclusions; {previewData.stats.categoryOptOuts} category email exclusions; {previewData.stats.duplicatesRemoved} duplicates removed.
                    {' '}{previewData.stats.emailEligible ?? previewData.recipientCount} email eligible; {previewData.stats.inboxOnly ?? 0} inbox-only candidates. Eligibility is rechecked at delivery.
                  </p>
                )}
                {previewData.eligibilityMessage && (
                  <p className="text-sm mt-2" role="status">{previewData.eligibilityMessage}</p>
                )}
              </div>

              {previewData.trialWarning && (
                <Alert variant="destructive" data-testid="alert-trial-allowance">
                  <AlertDescription>{previewData.trialWarning}</AlertDescription>
                </Alert>
              )}

              {previewData.recipients && previewData.recipients.length > 0 && (
                <div className="max-h-48 overflow-y-auto border rounded-md">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Email</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {previewData.recipients.slice(0, 20).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell className="text-sm">{r.name}<SampleMark id={r.member_id || r.id} /></TableCell>
                          <TableCell className="text-sm text-muted-foreground">{r.email}</TableCell>
                        </TableRow>
                      ))}
                      {previewData.recipients.length > 20 && (
                        <TableRow>
                          <TableCell colSpan={2} className="text-center text-sm text-muted-foreground">
                            ... and {previewData.recipients.length - 20} more
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              )}

              {previewData?.campaign?.is_test_mode && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950 p-3 flex items-start gap-2">
                  <TestTube2 className="w-4 h-4 mt-0.5 text-blue-600 shrink-0" />
                  <div className="text-sm text-blue-800 dark:text-blue-200">
                    <span className="font-semibold">Test Mode</span> — No emails will be delivered. The full pipeline will run but nothing will be sent any messages.
                  </div>
                </div>
              )}

              {scheduleMode ? (
                <div className="space-y-3 pt-2 border-t">
                  <Label htmlFor="schedule-datetime">Schedule Date & Time</Label>
                  <Input
                    id="schedule-datetime"
                    type="datetime-local"
                    value={scheduleDateTime}
                    onChange={(e) => setScheduleDateTime(e.target.value)}
                    min={new Date().toISOString().slice(0, 16)}
                    data-testid="input-schedule-datetime"
                  />
                </div>
              ) : null}
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setShowPreviewDialog(false)}>
              Cancel
            </Button>
            {!scheduleMode ? (
              <>
                <Button 
                  variant="outline"
                  onClick={() => setScheduleMode(true)}
                  data-testid="button-schedule-mode"
                >
                  <Clock className="w-4 h-4 mr-2" />
                  Schedule
                </Button>
                <Button 
                  onClick={() => handleSendCampaign(previewData?.campaign)}
                  disabled={sending || !previewData?.recipientCount}
                  data-testid="button-confirm-send"
                >
                  {sending ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4 mr-2" />
                  )}
                  Send Now
                </Button>
              </>
            ) : (
              <>
                <Button 
                  variant="outline"
                  onClick={() => {
                    setScheduleMode(false);
                    setScheduleDateTime('');
                  }}
                >
                  Back
                </Button>
                <Button 
                  onClick={() => handleScheduleCampaign(previewData?.campaign, scheduleDateTime)}
                  disabled={sending || !scheduleDateTime}
                  data-testid="button-confirm-schedule"
                >
                  {sending ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Calendar className="w-4 h-4 mr-2" />
                  )}
                  Schedule Campaign
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showStatsDialog} onOpenChange={(open) => {
        setShowStatsDialog(open);
        if (!open) {
          setStatsDetailView(false);
          setStatsFilter(null);
          setStatsLinkFilter(null);
          setExpandedRecipients(new Set());
        }
      }}>
        <DialogContent className={`transition-all duration-300 ${statsDetailView ? 'w-[95vw] max-w-[95vw] h-[95vh] max-h-[95vh]' : 'max-w-3xl w-[95vw] max-h-[85vh]'} overflow-hidden flex flex-col`}>
          <DialogHeader className="flex-shrink-0">
            <div>
              <DialogTitle>Campaign Statistics</DialogTitle>
              <DialogDescription>
                Performance metrics for "{statsData?.name}"
              </DialogDescription>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleSyncMailgunEvents}
                  disabled={syncingStats || !statsCampaignId}
                  data-testid="button-sync-mailgun-stats"
                >
                  {syncingStats ? (
                    <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4 mr-1" />
                  )}
                  {syncingStats ? 'Checking delivery status...' : 'Resync delivery status'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleExportStatsCSV}
                  disabled={!statsData}
                  data-testid="button-export-stats-csv"
                >
                  <Download className="w-4 h-4 mr-1" />
                  Export CSV
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleHeatmapPreview}
                  disabled={!statsData?.heatmapData?.length}
                  data-testid="button-preview-with-stats"
                >
                  <Flame className="w-4 h-4 mr-1" />
                  Preview with Stats
                </Button>
                {statsDetailView ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => { setStatsDetailView(false); setStatsFilter(null); setStatsLinkFilter(null); setExpandedRecipients(new Set()); }}
                    data-testid="button-back-to-summary"
                  >
                    <BarChart3 className="w-4 h-4 mr-1" />
                    Back to Summary
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleShowDetails}
                    disabled={loadingRecipients || !statsData?.total}
                    data-testid="button-view-details"
                  >
                    {loadingRecipients ? (
                      <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                    ) : (
                      <Users className="w-4 h-4 mr-1" />
                    )}
                    View Details
                  </Button>
                )}
              </div>
          </DialogHeader>
          
          {statsData && (
            <div className="flex-1 overflow-y-auto space-y-6 p-1">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { key: 'sent', label: 'Accepted', icon: Send, value: statsData.sent, bg: 'bg-blue-50 dark:bg-blue-950', text: 'text-blue-700 dark:text-blue-300', accent: 'text-blue-600', ring: 'ring-blue-400' },
                  { key: 'delivered', label: 'Delivered', icon: CheckCircle2, value: statsData.delivered, bg: 'bg-green-50 dark:bg-green-950', text: 'text-green-700 dark:text-green-300', accent: 'text-green-600', ring: 'ring-green-400' },
                  { key: 'opened', label: 'Tracking-image recipients', icon: Eye, value: statsData.opened, bg: 'bg-purple-50 dark:bg-purple-950', text: 'text-purple-700 dark:text-purple-300', accent: 'text-purple-600', ring: 'ring-purple-400' },
                  { key: 'clicked', label: 'Unique recipients clicked', icon: MousePointerClick, value: statsData.clicked, bg: 'bg-warning/10 dark:bg-warning/20', text: 'text-warning dark:text-warning', accent: 'text-warning', ring: 'ring-amber-400' },
                ].map(({ key, label, icon: Icon, value, bg, text, accent, ring }) => (
                  <div
                    key={key}
                    className={`text-center p-4 ${bg} rounded-lg ${statsDetailView ? `cursor-pointer hover-elevate ${statsFilter === key ? `ring-2 ${ring}` : ''}` : ''}`}
                    onClick={() => statsDetailView && setStatsFilter(statsFilter === key ? null : key)}
                    data-testid={`stat-card-${key}`}
                  >
                    <Icon className={`w-5 h-5 mx-auto mb-1 ${accent}`} />
                    <div data-testid={`text-stats-${key}`} className={`text-2xl font-bold ${text}`}>
                      {value}
                    </div>
                    <div className={`text-xs ${accent}`}>{label}</div>
                  </div>
                ))}
              </div>

              <div className="rounded-lg border p-3 text-sm" data-testid="click-counting-explanation">
                <div className="font-medium">Total tracked clicks: {statsData.totalTrackedClicks ?? 'Unavailable'}</div>
                <div>Estimated reader clicks: {statsData.estimatedClicks ?? 'Unavailable'} · Estimated clicked recipients: {statsData.estimatedClickedRecipients ?? 'Unavailable'} · Suspected automated requests: {statsData.suspectedAutomatedClicks ?? 'Unavailable'}</div>
                <p className="text-muted-foreground">
                  Estimates exclude requests for three or more different links within one second
                  from the same recipient and client, and narrowly matched verified provider bot
                  events. Later qualifying requests still count. These rules can miss scanners or
                  flag genuine activity; estimates do not confirm human actions. Opens are
                  tracking-image requests and may include privacy preloading.
                </p>
                <p className="text-muted-foreground">
                  Counts retained iConnect link requests, including repeat requests. Unique recipients
                  counts each campaign recipient once. Provider click events are kept separately and
                  are not added to these totals. Automated scanners may be included; these are not
                  exact human-click counts. Historical coverage may be incomplete.
                </p>
              </div>

              {statsData.sent_only > 0 && statsData.delivered < statsData.sent && (
                <div className="flex items-start gap-3 p-3 bg-warning/10 dark:bg-warning/20 border border-warning/30 dark:border-warning rounded-lg" data-testid="warning-incomplete-stats">
                  <AlertTriangle className="w-4 h-4 text-warning mt-0.5 flex-shrink-0" />
                  <div className="text-sm">
                    <span className="font-medium text-warning dark:text-warning">
                      {statsData.sent_only} provider-accepted emails do not yet have delivery confirmation.
                    </span>
                    <span className="text-warning dark:text-warning ml-1">
                      This may indicate delayed or missing delivery reports. Use "Resync delivery status" to check missing events. No emails will be resent.
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                {[
                  { key: 'bounced', label: 'Bounced', value: statsData.bounced, color: 'text-red-600', ring: 'ring-red-400' },
                  { key: 'failed', label: 'Failed', value: statsData.failed, color: 'text-red-600', ring: 'ring-red-400' },
                  { key: 'queued', label: 'Queued', value: statsData.queued, color: 'text-warning', ring: 'ring-amber-400' },
                  { key: 'processing', label: 'Awaiting reconciliation', value: statsData.processing, color: 'text-warning', ring: 'ring-amber-400' },
                  { key: 'excluded', label: 'Excluded (skipped)', value: statsData.excluded ?? 'Unavailable', color: 'text-muted-foreground', ring: 'ring-slate-400' },
                  { key: 'unsubscribed', label: 'Unsubscribed', value: statsData.unsubscribed, color: 'text-warning', ring: 'ring-orange-400' },
                  { key: 'complained', label: 'Complaints', value: statsData.complained, color: 'text-rose-600', ring: 'ring-rose-400' },
                ].map(({ key, label, value, color, ring }) => (
                  <div
                    key={key}
                    className={`text-center p-3 border rounded-lg ${statsDetailView ? `cursor-pointer hover-elevate ${statsFilter === key ? `ring-2 ${ring}` : ''}` : ''}`}
                    onClick={() => statsDetailView && setStatsFilter(statsFilter === key ? null : key)}
                    data-testid={`stat-card-${key}`}
                  >
                    <div data-testid={`text-stats-${key}`} className={`text-lg font-semibold ${color}`}>
                      {value}
                    </div>
                    <div className="text-xs text-muted-foreground">{label}</div>
                  </div>
                ))}
              </div>

              {statsData.excluded !== null && <CampaignDeliverySummary summary={statsData} onInspect={statsDetailView ? undefined : handleShowDetails} />}
              {statsData.pending > 0 && (
                <div className="flex items-start gap-3 p-3 bg-warning/10 border border-warning/30 rounded-lg" data-testid="notice-pending-recipients">
                  <Clock className="w-4 h-4 text-warning mt-0.5 flex-shrink-0" />
                  <div className="text-sm">
                    <span className="font-medium">{statsData.pending} recipient{statsData.pending === 1 ? '' : 's'} pending.</span>
                    <span className="text-muted-foreground ml-1">
                      {statsData.queued} queued and {statsData.processing} awaiting reconciliation. Uncertain deliveries must not be retried.
                      {' '}Resync delivery status checks delivery records for proof of sending; recipients without evidence remain awaiting reconciliation.
                    </span>
                  </div>
                </div>
              )}

              {statsData.errors.length > 0 && (
                <div className="p-3 bg-destructive/10 border border-destructive/30 rounded-lg" data-testid="campaign-failure-errors">
                  <div className="flex items-center gap-2 text-sm font-medium text-destructive mb-2">
                    <AlertTriangle className="w-4 h-4" />
                    Delivery errors
                  </div>
                  <ul className="space-y-1 text-sm">
                    {statsData.errors.map((failure, index) => (
                      <li key={`${failure.email || 'recipient'}-${index}`} className="break-words">
                        {failure.email && <span className="font-medium">{failure.email}: </span>}
                        {failure.error || 'Unknown provider error'}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {!statsDetailView && statsData.heatmapData && statsData.heatmapData.length > 0 && (
                <div>
                  <h4 className="font-semibold mb-3 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4" />
                    Link Click Heatmap
                  </h4>
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {statsData.heatmapData.map((link, i) => {
                      const maxClicks = Math.max(...statsData.heatmapData.map(l => l.clicks));
                      const intensity = maxClicks > 0 ? (link.clicks / maxClicks) * 100 : 0;
                      
                      return (
                        <div key={i} className="flex items-center gap-3">
                          <div className="flex-1 min-w-0">
                            <div 
                              className="h-8 rounded flex items-center px-3 text-sm truncate"
                              style={{
                                background: `linear-gradient(90deg, rgba(59, 130, 246, ${0.1 + intensity * 0.005}) ${intensity}%, transparent ${intensity}%)`,
                                border: '1px solid rgba(59, 130, 246, 0.2)'
                              }}
                            >
                              <a 
                                href={link.url} 
                                target="_blank" 
                                rel="noopener noreferrer"
                                className="text-blue-600 hover:underline truncate"
                              >
                                {link.url}
                              </a>
                            </div>
                          </div>
                          <div className="text-sm font-medium w-16 text-right">
                            {link.clicks} raw · {link.estimatedClicks} estimated
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {statsDetailView && statsData.heatmapData && statsData.heatmapData.length > 0 && (
                <div>
                  <h4 className="font-semibold mb-3 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4" />
                    Link Click Heatmap
                    <span className="text-xs font-normal text-muted-foreground ml-1">Click a link to filter recipients</span>
                  </h4>
                  <div className="space-y-2">
                    {statsData.heatmapData.map((link, i) => {
                      const maxClicks = Math.max(...statsData.heatmapData.map(l => l.clicks));
                      const intensity = maxClicks > 0 ? (link.clicks / maxClicks) * 100 : 0;
                      const isActive = statsLinkFilter === link.url;
                      
                      return (
                        <div
                          key={i}
                          className={`flex items-center gap-3 cursor-pointer rounded-lg p-1 ${isActive ? 'ring-2 ring-blue-400' : ''}`}
                          onClick={() => setStatsLinkFilter(isActive ? null : link.url)}
                          data-testid={`heatmap-link-${i}`}
                        >
                          <div className="flex-1 min-w-0">
                            <div 
                              className="h-8 rounded flex items-center px-3 text-sm truncate"
                              style={{
                                background: `linear-gradient(90deg, rgba(59, 130, 246, ${0.1 + intensity * 0.005}) ${intensity}%, transparent ${intensity}%)`,
                                border: '1px solid rgba(59, 130, 246, 0.2)'
                              }}
                            >
                              <span className="truncate">{link.url}</span>
                            </div>
                          </div>
                          <div className="text-sm font-medium w-16 text-right shrink-0">
                            {link.clicks} raw · {link.estimatedClicks} estimated
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {statsDetailView && (
                <div>
                  <RecipientDeliveryOutcomeFilter value={deliveryOutcome} onChange={setDeliveryOutcome} />
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="font-semibold flex items-center gap-2">
                      <Users className="w-4 h-4" />
                      {statsFilter ? `${statsFilter.charAt(0).toUpperCase() + statsFilter.slice(1)} Recipients` : 'All Recipients'}
                      {statsLinkFilter && <span className="text-xs font-normal text-muted-foreground truncate max-w-xs">filtered by link</span>}
                      <Badge variant="secondary" className="ml-1">{getFilteredRecipients().length}</Badge>
                    </h4>
                    <div className="flex items-center gap-2">
                      {statsLinkFilter && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setStatsLinkFilter(null)}
                          data-testid="button-clear-link-filter"
                        >
                          Clear link filter
                        </Button>
                      )}
                      {statsFilter && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setStatsFilter(null)}
                          data-testid="button-clear-filter"
                        >
                          Clear status filter
                        </Button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground mb-3">
                    Click any stat card to filter by status, or a heatmap link to filter by link. Click a recipient row to see their specific link clicks.
                  </p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-8"></TableHead>
                        <TableHead>Email</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Tracking-image requests</TableHead>
                        <TableHead className="text-right">Clicks</TableHead>
                        <TableHead>Sent At</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {getFilteredRecipients().length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                            No recipients found{statsFilter ? ` for "${statsFilter}"` : ''}{statsLinkFilter ? ' with this link' : ''}
                          </TableCell>
                        </TableRow>
                      ) : (
                        getFilteredRecipients().map((recipient) => {
                          const isExpanded = expandedRecipients.has(recipient.id);
                          const hasClicks = recipient.link_clicks && recipient.link_clicks.length > 0;
                          return (
                            <Fragment key={recipient.id}>
                              <TableRow
                                className={`${hasClicks ? 'cursor-pointer' : ''}`}
                                onClick={() => hasClicks && toggleRecipientExpand(recipient.id)}
                                data-testid={`row-recipient-${recipient.id}`}
                              >
                                <TableCell className="w-8 px-2">
                                  {hasClicks && (
                                    isExpanded
                                      ? <ChevronDown className="w-4 h-4 text-muted-foreground" />
                                      : <ChevronRight className="w-4 h-4 text-muted-foreground" />
                                  )}
                                </TableCell>
                                <TableCell className="font-medium">{recipient.email}</TableCell>
                                <TableCell>
                                  <RecipientDeliveryStatus recipient={recipient} />
                                </TableCell>
                                <TableCell className="text-right">{recipient.open_count || 0}</TableCell>
                                <TableCell className="text-right">{recipient.click_count || 0} raw / {recipient.estimated_click_count ?? '—'} estimated</TableCell>
                                <TableCell className="text-sm text-muted-foreground">
                                  {recipient.sent_at ? new Date(recipient.sent_at).toLocaleString() : '-'}
                                </TableCell>
                              </TableRow>
                              {isExpanded && (
                                <TableRow data-testid={`row-recipient-clicks-${recipient.id}`}>
                                  <TableCell colSpan={6} className="bg-muted/30 px-8 py-3">
                                    <div className="text-xs font-medium text-muted-foreground mb-2">Links clicked:</div>
                                    <div className="space-y-1.5">
                                      {recipient.link_clicks.map((click, ci) => (
                                        <div key={ci} className="flex items-center gap-3 text-sm">
                                          <ExternalLink className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                                          <a
                                            href={click.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-blue-600 hover:underline truncate max-w-md"
                                            onClick={(e) => e.stopPropagation()}
                                          >
                                            {click.link_text || click.url}
                                          </a>
                                          <span className="text-muted-foreground shrink-0">
                                            {click.clicked_at ? new Date(click.clicked_at).toLocaleString() : ''}
                                          </span>
                                          <span className="text-xs text-muted-foreground">
                                            {click.suspected_automated
                                              ? `Suspected automated: ${(click.classification_reasons || []).map(reason =>
                                                reason === 'rapid_multi_link_burst'
                                                  ? '3+ different links within 1 second from the same client'
                                                  : 'matched verified provider bot indicator').join('; ')}`
                                              : 'Included in estimate; not confirmed human'}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </TableCell>
                                </TableRow>
                              )}
                            </Fragment>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          )}

        </DialogContent>
      </Dialog>

      <TestSendDialog
        open={showTestEmailDialog}
        onOpenChange={(open) => {
          setShowTestEmailDialog(open);
          if (!open) setTestEmailCampaign(null);
        }}
        description={testEmailCampaign?.name ? `Send a test email for "${testEmailCampaign.name}" to preview how it will look` : 'Send a test email to preview how the campaign will look'}
        onSend={(recipients) => testEmailCampaign && handleTestSend(testEmailCampaign, recipients)}
        sending={testSending}
        testIdSuffix="-list"
      />

      <Dialog open={showEmailPreview} onOpenChange={(open) => {
        setShowEmailPreview(open);
        if (!open) setEmailPreviewHeatmap(null);
      }}>
        <DialogContent className="max-w-[90vw] w-[90vw] h-[85vh] max-h-[85vh] p-0 gap-0 flex flex-col">
          <DialogHeader className="flex flex-row items-center justify-between px-4 py-3 border-b bg-background flex-shrink-0 space-y-0">
            <DialogTitle className="text-sm font-semibold flex items-center gap-2" data-testid="text-sent-preview-title">
              {emailPreviewHeatmap ? (
                <>
                  <Flame className="w-4 h-4 text-warning" />
                  Email Preview — Click Heatmap
                </>
              ) : (
                'Email Preview'
              )}
            </DialogTitle>
            <DialogDescription className="sr-only">Preview how the sent email appeared to recipients</DialogDescription>
            <div className="flex items-center gap-1 bg-muted rounded-md p-0.5">
              <Button
                variant={emailPreviewMode === 'desktop' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => setEmailPreviewMode('desktop')}
                data-testid="button-sent-preview-desktop"
              >
                <Monitor className="w-4 h-4 mr-1" />
                Desktop
              </Button>
              <Button
                variant={emailPreviewMode === 'mobile' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => setEmailPreviewMode('mobile')}
                data-testid="button-sent-preview-mobile"
              >
                <Smartphone className="w-4 h-4 mr-1" />
                Mobile
              </Button>
            </div>
          </DialogHeader>
          {emailPreviewHeatmap && (
            <div className="flex-shrink-0 px-4 py-2 border-b bg-muted/20 flex items-center justify-between gap-4 flex-wrap" data-testid="heatmap-legend">
              <span className="text-xs text-muted-foreground">Click intensity:</span>
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-1">
                  <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: 'rgba(148, 163, 184, 0.4)' }} />
                  <span className="text-xs text-muted-foreground">0</span>
                </div>
                <div className="flex items-center gap-1">
                  <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: 'rgba(59, 130, 246, 0.5)' }} />
                  <span className="text-xs text-muted-foreground">Low</span>
                </div>
                <div className="flex items-center gap-1">
                  <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: 'rgba(34, 197, 94, 0.5)' }} />
                  <span className="text-xs text-muted-foreground">Medium</span>
                </div>
                <div className="flex items-center gap-1">
                  <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: 'rgba(249, 115, 22, 0.5)' }} />
                  <span className="text-xs text-muted-foreground">High</span>
                </div>
                <div className="flex items-center gap-1">
                  <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: 'rgba(239, 68, 68, 0.5)' }} />
                  <span className="text-xs text-muted-foreground">Max</span>
                </div>
              </div>
            </div>
          )}
          <div className="flex-1 overflow-auto bg-muted/30 flex justify-center p-6" data-testid="sent-preview-container">
            {emailPreviewLoading ? (
              <div className="flex items-center justify-center h-full">
                <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" data-testid="loader-email-preview" />
              </div>
            ) : emailPreviewData ? (
              <div
                className="bg-white dark:bg-zinc-900 rounded-md shadow-md overflow-hidden transition-all duration-300 h-fit border border-border"
                style={{ width: emailPreviewMode === 'mobile' ? '375px' : '100%', maxWidth: '800px' }}
              >
                <div className="border-b border-border bg-muted/40 px-4 py-2 flex items-center justify-between gap-2 flex-wrap" data-testid="sent-preview-email-toolbar">
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1}>
                      <Archive className="w-3.5 h-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1}>
                      <Reply className="w-3.5 h-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1}>
                      <Forward className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1}>
                      <Star className="w-3.5 h-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 opacity-50 cursor-default" tabIndex={-1}>
                      <MoreHorizontal className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="border-b border-border px-4 py-3 space-y-1.5 bg-background" data-testid="sent-preview-email-headers">
                  <div className="text-base font-semibold text-foreground" data-testid="text-sent-preview-subject">
                    {emailPreviewData.subject || 'No subject'}
                  </div>
                  <div className="flex items-start gap-3">
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center mt-0.5">
                      <Mail className="w-4 h-4 text-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-foreground" data-testid="text-sent-preview-from-name">
                          {emailPreviewData.from_name || 'Sender Name'}
                        </span>
                        <span className="text-xs text-muted-foreground" data-testid="text-sent-preview-from-email">
                          &lt;{emailPreviewData.from_email || 'sender@example.com'}&gt;
                        </span>
                      </div>
                      <div className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                        to <span className="font-medium">recipient@example.com</span>
                      </div>
                    </div>
                    <div className="flex-shrink-0 flex items-center gap-2">
                      <span className="text-xs text-muted-foreground" data-testid="text-sent-preview-date">
                        {emailPreviewData.sent_at
                          ? new Date(emailPreviewData.sent_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
                          : 'Unknown date'}
                      </span>
                      <Paperclip className="w-3.5 h-3.5 text-muted-foreground opacity-0" />
                    </div>
                  </div>
                </div>

                <div ref={heatmapPreviewRef} data-testid="sent-preview-email-body" style={{ backgroundColor: emailPreviewData.design_json?.globalStyles?.backgroundColor || '#f4f4f4' }}>
                  {emailPreviewData.design_json && Array.isArray(emailPreviewData.design_json.blocks) ? (
                    <ReadOnlyBlockPreview
                      blocks={emailPreviewData.design_json.blocks}
                      globalStyles={emailPreviewData.design_json.globalStyles}
                      footerHtml={emailPreviewFooter?.hasFooter ? emailPreviewFooter.footer : null}
                    />
                  ) : emailPreviewData.html_content ? (
                    <div
                      className="p-4"
                      dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(emailPreviewData.html_content, { ALLOWED_TAGS: ['div', 'span', 'p', 'br', 'b', 'i', 'u', 'strong', 'em', 'a', 'img', 'table', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'hr', 'center', 'font', 'sup', 'sub', 'pre', 'code'], ALLOWED_ATTR: ['style', 'class', 'href', 'src', 'alt', 'width', 'height', 'align', 'valign', 'border', 'cellpadding', 'cellspacing', 'bgcolor', 'color', 'size', 'face', 'target', 'rel'] }) }}
                      data-testid="sent-preview-raw-html"
                    />
                  ) : (
                    <div className="flex items-center justify-center h-96 text-muted-foreground text-sm" data-testid="text-no-visual-design">
                      No visual design data available for this campaign.
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
