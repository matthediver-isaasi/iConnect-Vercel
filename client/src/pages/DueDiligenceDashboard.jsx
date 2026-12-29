import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { ScrollArea } from "@/components/ui/scroll-area";
import { toast } from "sonner";
import { Search, Filter, RefreshCw, FileText, TrendingUp, AlertTriangle, CheckCircle, CheckCircle2, Clock, Loader2, Settings, GripVertical, Trash2, ArrowRightLeft, ArrowRight, Check, X, FileSignature } from "lucide-react";
import { format } from 'date-fns';
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { base44 } from "@/api/base44Client";
import {
  formatRelationshipAnswerDisplayValue,
  getSubmissionFieldValue,
  isRelationshipDropdownField,
  resolveSubmissionField,
} from "@/lib/relationshipDisplayLabels";
import { getDueDiligenceReferenceLabel } from "../../../shared/dueDiligenceReference.js";
import { isAvailableDueDiligenceForm } from "../../../shared/dueDiligenceForms.js";

const DEFAULT_COLUMN_WIDTHS = {
  reference: 200,
  status: 120,
  formName: 180,
  riskLevel: 130,
  created: 120,
  lastUpdated: 120,
  owner: 160,
  swap: 160,
  actions: 80
};

const COLUMN_WIDTH_STORAGE_KEY = 'dd_dashboard_column_widths';

async function apiRequest(method, url, body = null) {
  const options = {
    method,
    credentials: 'include',
    headers: {}
  };
  if (body) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(error.details?.length
      ? error.details.map(item => `${item.fieldLabel || 'Field'}: ${item.message || 'Invalid answer'}`).join('\n')
      : error.error || 'Request failed');
  }
  return response.json();
}

const DEFAULT_WORKFLOW_STAGES = [
  { id: "new", label: "New", color: "#f97316" },
  { id: "in_review", label: "In Review", color: "#a855f7" },
  { id: "verified", label: "Verified", color: "#3b82f6" },
  { id: "approved", label: "Approved", color: "#22c55e" },
  { id: "rejected", label: "Rejected", color: "#ef4444" }
];

const DEFAULT_RISK_LEVELS = [
  { name: "low", color: "#22c55e" },
  { name: "medium", color: "#f59e0b" },
  { name: "high", color: "#f97316" },
  { name: "critical", color: "#ef4444" }
];

function StatCard({ title, value, icon: Icon, color, subtitle }) {
  return (
    <Card className="hover-elevate" data-testid={`stat-card-${title.toLowerCase().replace(/\s+/g, '-')}`}>
      <CardContent className="pt-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm text-muted-foreground">{title}</p>
            <p className="text-3xl font-bold">{value}</p>
            {subtitle && <p className="text-xs text-muted-foreground mt-1">{subtitle}</p>}
          </div>
          <div className="p-3 rounded-full" style={{ backgroundColor: `${color}20` }}>
            <Icon className="w-6 h-6" style={{ color }} />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function RiskLevelsCard({ breakdown, avgRiskLevel, avgScore }) {
  return (
    <Card className="hover-elevate" data-testid="stat-card-risk-levels">
      <CardContent className="pt-6">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">Risk Levels</p>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground" data-testid="text-overall-avg-score">
              Avg score: {avgScore !== null && avgScore !== undefined ? avgScore : '--'}
            </span>
            {avgRiskLevel ? (
              <Badge
                variant="outline"
                style={{ borderColor: avgRiskLevel.color, color: avgRiskLevel.color }}
                data-testid="badge-avg-risk-level"
              >
                Avg: {String(avgRiskLevel.name).replace(/_/g, ' ')}
              </Badge>
            ) : (
              <span className="text-xs text-muted-foreground" data-testid="text-avg-risk-level">Avg: --</span>
            )}
          </div>
        </div>
        <div className="mt-3 space-y-1.5">
          {breakdown.length > 0 ? (
            breakdown.map(level => (
              <div
                key={level.value}
                className="flex items-center justify-between gap-2"
                data-testid={`row-risk-level-${level.value}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: level.color }}
                  />
                  <span className="text-sm capitalize truncate">{String(level.name).replace(/_/g, ' ')}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs text-muted-foreground" data-testid={`text-risk-avg-score-${level.value}`}>
                    avg {level.avgScore !== null && level.avgScore !== undefined ? level.avgScore : '—'}
                  </span>
                  <span className="text-sm font-semibold" data-testid={`text-risk-count-${level.value}`}>{level.count}</span>
                </div>
              </div>
            ))
          ) : (
            <p className="text-xs text-muted-foreground">No risk data</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function SubmissionRow({ submission, workflowStages, riskLevels, onClick, onDelete, onSwap, displayReference, columnWidths, eligibleForms }) {
  const stage = workflowStages.find(s => s.id === submission.workflow_status) || { label: submission.workflow_status, color: '#6b7280' };
  // Match risk config using normalized value (which matches stored risk_level format)
  const riskConfig = riskLevels.find(r => r.value === submission.risk_level) || { color: '#6b7280' };
  
  const currentFormId = submission.form_submission?.form_id;

  const ownerDisplay = submission.owner_name || '--';

  const handleDeleteClick = (e) => {
    e.stopPropagation();
    onDelete(submission);
  };

  const handleSwapSelect = (targetFormId) => {
    if (targetFormId) {
      onSwap(submission, targetFormId);
    }
  };

  const swapTargetForms = eligibleForms.filter(f => f.id !== currentFormId);
  const isSwapAllowed = stage.allow_swap !== false;
  
  return (
    <TableRow 
      className="cursor-pointer hover:bg-muted/50" 
      onClick={() => onClick(submission.id)}
      data-testid={`submission-row-${submission.id}`}
    >
      <TableCell className="font-medium" style={{ width: columnWidths.reference, minWidth: columnWidths.reference }}>{displayReference}</TableCell>
      <TableCell style={{ width: columnWidths.status, minWidth: columnWidths.status }}>
        <Badge 
          style={{ backgroundColor: stage.color, color: '#fff' }}
          className="text-xs no-default-hover-elevate no-default-active-elevate"
        >
          {stage.label}
        </Badge>
      </TableCell>
      <TableCell style={{ width: columnWidths.formName, minWidth: columnWidths.formName }}>
        <span className="text-sm truncate block" title={submission.form_name}>
          {submission.form_name || '--'}
        </span>
      </TableCell>
      <TableCell style={{ width: columnWidths.riskLevel, minWidth: columnWidths.riskLevel }}>
        {submission.risk_level ? (
          <Badge 
            variant="outline" 
            style={{ borderColor: riskConfig.color, color: riskConfig.color }}
          >
            {submission.risk_level.replace(/_/g, ' ')}
          </Badge>
        ) : (
          <span className="text-muted-foreground text-sm">--</span>
        )}
      </TableCell>
      <TableCell className="text-muted-foreground text-sm" style={{ width: columnWidths.created, minWidth: columnWidths.created }}>
        {submission.created_at ? format(new Date(submission.created_at), 'MMM d, yyyy') : '--'}
      </TableCell>
      <TableCell className="text-muted-foreground text-sm" style={{ width: columnWidths.lastUpdated, minWidth: columnWidths.lastUpdated }}>
        {submission.updated_at ? format(new Date(submission.updated_at), 'MMM d, yyyy') : '--'}
      </TableCell>
      <TableCell className="text-muted-foreground text-sm" style={{ width: columnWidths.owner, minWidth: columnWidths.owner }}>
        {ownerDisplay}
      </TableCell>
      <TableCell style={{ width: columnWidths.swap, minWidth: columnWidths.swap }} onClick={(e) => e.stopPropagation()}>
        {!isSwapAllowed ? (
          <span className="text-muted-foreground text-xs">Swap disabled</span>
        ) : swapTargetForms.length > 0 ? (
          <Select onValueChange={handleSwapSelect}>
            <SelectTrigger className="h-8 text-xs" data-testid={`select-swap-form-${submission.id}`}>
              <SelectValue placeholder="Swap form..." />
            </SelectTrigger>
            <SelectContent>
              {swapTargetForms.map(form => (
                <SelectItem key={form.id} value={form.id}>
                  <div className="flex items-center gap-2">
                    <ArrowRightLeft className="w-3 h-3" />
                    <span className="truncate">{form.name}</span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-muted-foreground text-xs">No other forms</span>
        )}
      </TableCell>
      <TableCell style={{ width: columnWidths.actions, minWidth: columnWidths.actions }}>
        <Button
          variant="ghost"
          size="icon"
          onClick={handleDeleteClick}
          data-testid={`button-delete-dd-${submission.id}`}
          title="Delete submission"
        >
          <Trash2 className="w-4 h-4 text-red-600" />
        </Button>
      </TableCell>
    </TableRow>
  );
}

function ResizableTableHead({ label, columnKey, width, onResize }) {
  const [isResizing, setIsResizing] = useState(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(0);

  const handleMouseDown = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);
    startXRef.current = e.clientX;
    startWidthRef.current = width;
  }, [width]);

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e) => {
      const delta = e.clientX - startXRef.current;
      const newWidth = Math.max(60, startWidthRef.current + delta);
      onResize(columnKey, newWidth);
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing, columnKey, onResize]);

  return (
    <TableHead 
      className="relative select-none" 
      style={{ width, minWidth: width }}
    >
      <div className="flex items-center justify-between">
        <span>{label}</span>
        <div
          className={`absolute right-0 top-0 bottom-0 w-2 cursor-col-resize flex items-center justify-center hover:bg-primary/20 ${isResizing ? 'bg-primary/30' : ''}`}
          onMouseDown={handleMouseDown}
          data-testid={`resize-handle-${columnKey}`}
        >
          <div className="w-0.5 h-4 bg-border rounded-full" />
        </div>
      </div>
    </TableHead>
  );
}

export default function DueDiligenceDashboardPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAccessReady, memberInfo } = useMemberAccess();

  // Read drill-through filters from URL (?status=verified&riskLevel=high&formId=...&reviewer=...&outstandingDays=10)
  const initialUrlFilters = useMemo(() => {
    if (typeof window === 'undefined') return {};
    try {
      const params = new URLSearchParams(window.location.search);
      return {
        status: params.get('status') || undefined,
        riskLevel: params.get('riskLevel') || undefined,
        formId: params.get('formId') || undefined,
        reviewer: params.get('reviewer') || undefined,
        outstandingDays: params.get('outstandingDays') || undefined,
      };
    } catch {
      return {};
    }
  }, []);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState(initialUrlFilters.status || 'all');
  const [riskFilter, setRiskFilter] = useState(initialUrlFilters.riskLevel || 'all');
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [selectedFormId, setSelectedFormId] = useState(initialUrlFilters.formId || 'all');
  const [outstandingDaysFilter] = useState(initialUrlFilters.outstandingDays || '');
  const [reviewerUrlFilter] = useState(initialUrlFilters.reviewer || '');
  // Submission-date range. Draft state is edited freely in the date pickers;
  // applied state (committed via the Apply button / Enter) drives the query.
  // Values are date-only strings (YYYY-MM-DD) in the admin's local timezone.
  const [startDateFilter, setStartDateFilter] = useState('');
  const [endDateFilter, setEndDateFilter] = useState('');
  const [appliedStartDate, setAppliedStartDate] = useState('');
  const [appliedEndDate, setAppliedEndDate] = useState('');

  // Valid when either bound is empty, or end is not before start.
  // Date-only ISO strings compare correctly lexicographically.
  const dateRangeInvalid = Boolean(
    startDateFilter && endDateFilter && endDateFilter < startDateFilter
  );

  // Convert applied dates to inclusive ISO bounds: start-of-day for the start,
  // end-of-day for the end, both in the admin's local timezone.
  const appliedStartIso = appliedStartDate ? new Date(`${appliedStartDate}T00:00:00`).toISOString() : '';
  const appliedEndIso = appliedEndDate ? new Date(`${appliedEndDate}T23:59:59.999`).toISOString() : '';

  const dateDraftMatchesApplied = startDateFilter === appliedStartDate && endDateFilter === appliedEndDate;
  const dateRangeApplied = Boolean(appliedStartDate || appliedEndDate);

  const applyDateRange = () => {
    if (dateRangeInvalid) return;
    setAppliedStartDate(startDateFilter);
    setAppliedEndDate(endDateFilter);
  };

  const clearDateRange = () => {
    setStartDateFilter('');
    setEndDateFilter('');
    setAppliedStartDate('');
    setAppliedEndDate('');
  };

  const handleDateKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyDateRange();
    }
  };

  const formatAppliedDate = (d) => {
    try {
      return format(new Date(`${d}T00:00:00`), 'd MMM yyyy');
    } catch {
      return d;
    }
  };
  
  const [submissionToDelete, setSubmissionToDelete] = useState(null);
  const [deleteConfirmStep, setDeleteConfirmStep] = useState(1);
  const isTransitioningRef = useRef(false);
  
  const [swapModalOpen, setSwapModalOpen] = useState(false);
  const [swapSubmission, setSwapSubmission] = useState(null);
  const [swapTargetFormId, setSwapTargetFormId] = useState(null);
  const [swapPreview, setSwapPreview] = useState(null);
  const [swapPreviewLoading, setSwapPreviewLoading] = useState(false);
  const [swapConfirmStep, setSwapConfirmStep] = useState('preview');
  
  const [columnWidths, setColumnWidths] = useState(() => {
    try {
      const saved = localStorage.getItem(COLUMN_WIDTH_STORAGE_KEY);
      if (saved) {
        return { ...DEFAULT_COLUMN_WIDTHS, ...JSON.parse(saved) };
      }
    } catch (e) {}
    return DEFAULT_COLUMN_WIDTHS;
  });

  const handleColumnResize = useCallback((columnKey, newWidth) => {
    setColumnWidths(prev => {
      const updated = { ...prev, [columnKey]: newWidth };
      try {
        localStorage.setItem(COLUMN_WIDTH_STORAGE_KEY, JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });
  }, []);
  
  const { data: allDdForms = [], isLoading: formsLoading, isSuccess: formsLoaded } = useQuery({
    queryKey: ['dd-enabled-forms'],
    queryFn: async () => {
      const forms = await base44.entities.Form.list();
      return forms.filter(f => f.due_diligence_required);
    },
    enabled: isAccessReady
  });

  const ddForms = useMemo(() => allDdForms.filter(isAvailableDueDiligenceForm), [allDdForms]);
  useEffect(() => {
    if (formsLoaded && selectedFormId !== 'all' && !ddForms.some(form => form.id === selectedFormId)) {
      setSelectedFormId('all');
    }
  }, [formsLoaded, ddForms, selectedFormId]);

  const { data: ddConfigs = [] } = useQuery({
    queryKey: ['dd-configs-all'],
    queryFn: async () => {
      return await base44.entities.FormDueDiligenceConfig.list();
    },
    enabled: isAccessReady
  });

  const cardReferenceFieldByFormId = useMemo(() => {
    const lookup = {};
    ddConfigs.forEach(config => {
      if (config.form_id && config.card_reference_field) {
        lookup[config.form_id] = config.card_reference_field;
      }
    });
    return lookup;
  }, [ddConfigs]);

  const formsById = useMemo(
    () => Object.fromEntries(allDdForms.filter((form) => form?.id).map((form) => [String(form.id), form])),
    [allDdForms],
  );

  const workflowStagesByFormId = useMemo(() => {
    const lookup = {};
    ddConfigs.forEach(config => {
      if (config.form_id && config.workflow_stages?.length > 0) {
        lookup[config.form_id] = config.workflow_stages;
      }
    });
    return lookup;
  }, [ddConfigs]);

  const riskLevelsByFormId = useMemo(() => {
    const lookup = {};
    ddConfigs.forEach(config => {
      if (config.form_id && config.custom_risk_levels?.length > 0) {
        lookup[config.form_id] = config.custom_risk_levels;
      }
    });
    return lookup;
  }, [ddConfigs]);

  const { data: submissionsData, isLoading: submissionsLoading, isFetching: submissionsFetching, refetch } = useQuery({
    queryKey: ['dd-submissions', statusFilter, riskFilter, selectedFormId, appliedStartIso, appliedEndIso],
    queryFn: async () => {
      // Fetch ALL matching submissions in pages so search, filters and the
      // stats operate over the complete dataset (the endpoint caps each
      // request, and `total` counts rows BEFORE the formId join filter, so
      // page by offset against that total).
      const FETCH_PAGE_SIZE = 200;
      const baseParams = () => {
        const params = new URLSearchParams();
        if (statusFilter !== 'all') params.set('status', statusFilter);
        if (riskFilter !== 'all') params.set('riskLevel', riskFilter);
        if (selectedFormId !== 'all') params.set('formId', selectedFormId);
        if (appliedStartIso) params.set('startDate', appliedStartIso);
        if (appliedEndIso) params.set('endDate', appliedEndIso);
        params.set('limit', String(FETCH_PAGE_SIZE));
        return params;
      };
      const all = [];
      let offset = 0;
      let total = null;
      let first = null;
      // Hard safety cap so a bad `total` can never loop forever.
      for (let page = 0; page < 100; page++) {
        const params = baseParams();
        params.set('offset', String(offset));
        const res = await apiRequest('GET', `/api/due-diligence/list-submissions?${params.toString()}`);
        if (!first) first = res;
        const batch = res?.submissions || [];
        all.push(...batch);
        total = typeof res?.total === 'number' ? res.total : null;
        offset += FETCH_PAGE_SIZE;
        if (total === null ? batch.length < FETCH_PAGE_SIZE : offset >= total) break;
      }
      return { ...(first || {}), submissions: all, total: total ?? all.length };
    },
    enabled: isAccessReady
  });

  const submissions = submissionsData?.submissions || [];

  const relationshipLabelBatches = useMemo(() => {
    const batches = [];
    for (let offset = 0; offset < submissions.length; offset += 2000) {
      const submissionBatch = submissions.slice(offset, offset + 2000);
      const submissionIds = [];
      const ddSubmissionIds = [];
      const recordIds = new Set();

      submissionBatch.forEach((submission) => {
        const formSubmissionId = submission?.form_submission?.id || submission?.form_submission_id;
        if (!formSubmissionId) return;
        submissionIds.push(String(formSubmissionId));
        if (submission?.id) ddSubmissionIds.push(String(submission.id));

        const formId = submission.form_submission?.form_id;
        const configuredKey = formId ? cardReferenceFieldByFormId[formId] : null;
        const field = resolveSubmissionField(formsById[formId]?.fields, configuredKey);
        if (!isRelationshipDropdownField(field)) return;

        const value = getSubmissionFieldValue(
          submission.form_submission?.submission_data,
          field,
        );
        for (const entry of (Array.isArray(value) ? value : [value])) {
          if (entry != null && entry !== '') recordIds.add(String(entry));
        }
      });

      if (submissionIds.length && recordIds.size) {
        batches.push({
          submissionIds: [...new Set(submissionIds)],
          ddSubmissionIds,
          recordIds: [...recordIds],
        });
      }
    }
    return batches;
  }, [submissions, formsById, cardReferenceFieldByFormId]);

  const {
    data: relationshipLabelsByRecordId = {},
    isFetching: relationshipLabelsLoading,
  } = useQuery({
    queryKey: ['dd-dashboard-relationship-labels', relationshipLabelBatches],
    enabled: isAccessReady && relationshipLabelBatches.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const labels = {};
      for (const batch of relationshipLabelBatches) {
        for (let offset = 0; offset < batch.recordIds.length; offset += 2000) {
          const result = await apiRequest('POST', '/api/admin/relationship-display-labels', {
            recordIds: batch.recordIds.slice(offset, offset + 2000),
            submissionIds: batch.submissionIds,
            context: 'review-submission',
          });
          Object.assign(labels, result.labels || {});
        }
      }
      return labels;
    },
  });

  const getDisplayReference = useCallback((submission) => {
    if (!submission) return '';
    const formId = submission.form_submission?.form_id;
    const cardReferenceField = formId ? cardReferenceFieldByFormId[formId] : null;
    const formValues = submission.form_submission?.submission_data || {};
    const linkedMember = submission.form_submission?.member
      || (submission.member_name ? { full_name: submission.member_name } : null);
    const linkedOrg = submission.form_submission?.organization
      || (submission.organization_name ? { name: submission.organization_name } : null);
    const configuredField = resolveSubmissionField(formsById[formId]?.fields, cardReferenceField);
    const configuredValue = configuredField
      ? getSubmissionFieldValue(formValues, configuredField)
      : undefined;
    const hasConfiguredValue = configuredValue !== undefined
      && configuredValue !== null
      && configuredValue !== '';

    const displayConfiguredValue = cardReferenceField && hasConfiguredValue
      ? (
        isRelationshipDropdownField(configuredField)
          ? formatRelationshipAnswerDisplayValue(
            configuredField,
            configuredValue,
            relationshipLabelsByRecordId,
            formValues,
          )
          : configuredValue
      )
      : undefined;

    return getDueDiligenceReferenceLabel({
      member: linkedMember,
      memberId: submission.form_submission?.member_reference_id
        || submission.form_submission?.created_member_id
        || submission.form_submission?.member_id,
      organization: linkedOrg,
      organizationId: submission.form_submission?.organization_reference_id
        || submission.form_submission?.created_organization_id
        || submission.form_submission?.organization_id,
      applicationLevel: submission.application_level
        || formsById[formId]?.application_level
        || 'member',
      cardReferenceField,
      configuredValue: displayConfiguredValue,
      formValues,
      applicationUid: submission.application_uid,
    });
  }, [cardReferenceFieldByFormId, formsById, relationshipLabelsByRecordId]);
  
  const stats = useMemo(() => {
    const total = submissions.length;
    const byStatus = {};
    const byRisk = {};
    const scoreByRisk = {};
    const scoredCountByRisk = {};
    let scoredCount = 0;
    let totalScore = 0;
    
    submissions.forEach(sub => {
      byStatus[sub.workflow_status] = (byStatus[sub.workflow_status] || 0) + 1;
      if (sub.risk_level) {
        byRisk[sub.risk_level] = (byRisk[sub.risk_level] || 0) + 1;
      }
      if (sub.due_diligence_score !== null && sub.due_diligence_score !== undefined) {
        scoredCount++;
        totalScore += sub.due_diligence_score;
        if (sub.risk_level) {
          scoreByRisk[sub.risk_level] = (scoreByRisk[sub.risk_level] || 0) + sub.due_diligence_score;
          scoredCountByRisk[sub.risk_level] = (scoredCountByRisk[sub.risk_level] || 0) + 1;
        }
      }
    });
    
    // Build the ordered risk-level scale used for the breakdown card.
    // Use the selected form's custom levels when a single form is selected,
    // otherwise fall back to the default low/medium/high/critical set.
    const norm = (name) => String(name).toLowerCase().replace(/\s+/g, '_');
    const baseScale = selectedFormId !== 'all'
      ? (riskLevelsByFormId[selectedFormId] || DEFAULT_RISK_LEVELS)
      : DEFAULT_RISK_LEVELS;
    // Order ascending by risk (highest threshold = lowest risk first) when
    // thresholds are available; otherwise preserve the configured array order.
    const hasThresholds = baseScale.length > 0 && baseScale.every(l => typeof l.threshold === 'number');
    const orderedScale = hasThresholds
      ? [...baseScale].sort((a, b) => b.threshold - a.threshold)
      : baseScale;
    const scale = orderedScale.map(l => ({ value: norm(l.name), name: l.name, color: l.color }));

    // Append any risk levels present in the data but not in the scale
    // (e.g. submissions from other forms with custom levels).
    const scaleValues = new Set(scale.map(l => l.value));
    const extras = Object.keys(byRisk)
      .filter(v => !scaleValues.has(v))
      .map(v => ({ value: v, name: v, color: '#6b7280' }));

    const riskBreakdown = [...scale, ...extras].map(l => ({
      ...l,
      count: byRisk[l.value] || 0,
      avgScore: scoredCountByRisk[l.value]
        ? Math.round(scoreByRisk[l.value] / scoredCountByRisk[l.value])
        : null
    }));

    // Average risk level via ordinal scale (index = severity), rounded back to a label.
    let ordinalSum = 0;
    let riskScoredCount = 0;
    riskBreakdown.forEach((l, idx) => {
      ordinalSum += idx * l.count;
      riskScoredCount += l.count;
    });
    const avgRiskIndex = riskScoredCount > 0 ? Math.round(ordinalSum / riskScoredCount) : null;
    const avgRiskLevel = avgRiskIndex !== null ? (riskBreakdown[avgRiskIndex] || null) : null;

    return {
      total,
      byStatus,
      byRisk,
      riskBreakdown,
      avgRiskLevel,
      avgScore: scoredCount > 0 ? Math.round(totalScore / scoredCount) : null,
      pendingReview: byStatus['new'] || 0,
      approved: byStatus['approved'] || 0,
      highRisk: (byRisk['high'] || 0) + (byRisk['critical'] || 0)
    };
  }, [submissions, selectedFormId, riskLevelsByFormId]);

  const uniqueOwners = useMemo(() => {
    const owners = new Map();
    submissions.forEach(sub => {
      if (sub.owner_member_id && sub.owner_name) {
        owners.set(sub.owner_member_id, sub.owner_name);
      }
    });
    return Array.from(owners.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [submissions]);

  const filteredSubmissions = useMemo(() => {
    let filtered = submissions;

    if (ownerFilter !== 'all') {
      if (ownerFilter === '__unassigned__') {
        filtered = filtered.filter(sub => !sub.owner_member_id);
      } else {
        filtered = filtered.filter(sub => sub.owner_member_id === ownerFilter);
      }
    }

    // Drill-through: only show submissions older than N days in their current stage
    if (outstandingDaysFilter) {
      const minDays = parseInt(outstandingDaysFilter, 10);
      if (!Number.isNaN(minDays) && minDays > 0) {
        const now = Date.now();
        filtered = filtered.filter((sub) => {
          const enteredAtRaw = sub.current_stage_entered_at || sub.updated_at || sub.created_at;
          if (!enteredAtRaw) return false;
          const ageDays = (now - new Date(enteredAtRaw).getTime()) / 86_400_000;
          return ageDays >= minDays;
        });
      }
    }

    // Drill-through: filter by reviewer email
    if (reviewerUrlFilter) {
      const target = reviewerUrlFilter.toLowerCase();
      filtered = filtered.filter((sub) => (sub.reviewed_by || '').toLowerCase() === target);
    }

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(sub => {
        const uid = sub.application_uid?.toLowerCase() || '';
        const displayRef = String(getDisplayReference(sub) || '').toLowerCase();
        
        return uid.includes(query) || displayRef.includes(query);
      });
    }

    return filtered;
  }, [submissions, searchQuery, ownerFilter, outstandingDaysFilter, reviewerUrlFilter, getDisplayReference]);

  // Display pagination (applied AFTER filtering so search/filters cover the
  // whole dataset). Any filter change snaps back to page 1.
  const PAGE_SIZE = 25;
  const [currentPage, setCurrentPage] = useState(1);
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, ownerFilter, statusFilter, riskFilter, selectedFormId, outstandingDaysFilter, reviewerUrlFilter, appliedStartIso, appliedEndIso]);
  const totalPages = Math.max(1, Math.ceil(filteredSubmissions.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedSubmissions = useMemo(
    () => filteredSubmissions.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredSubmissions, safePage]
  );

  // Derive available stages based on selected form
  const availableStages = useMemo(() => {
    if (selectedFormId !== 'all') {
      // Use form-specific stages if available, otherwise fall back to defaults
      return workflowStagesByFormId[selectedFormId] || DEFAULT_WORKFLOW_STAGES;
    }
    
    // When "all" forms selected, aggregate unique stages from all forms
    const allFormStages = Object.values(workflowStagesByFormId);
    if (allFormStages.length === 0) {
      return DEFAULT_WORKFLOW_STAGES;
    }
    
    // Combine all stages, keeping unique by id
    const stageMap = new Map();
    allFormStages.forEach(stages => {
      stages.forEach(stage => {
        if (!stageMap.has(stage.id)) {
          stageMap.set(stage.id, stage);
        }
      });
    });
    
    // If no custom stages found, use defaults
    if (stageMap.size === 0) {
      return DEFAULT_WORKFLOW_STAGES;
    }
    
    return Array.from(stageMap.values());
  }, [selectedFormId, workflowStagesByFormId]);

  // Helper to normalize risk level name to match stored format (lowercase, spaces to underscores)
  const normalizeRiskLevelName = useCallback((name) => {
    return name.toLowerCase().replace(/\s+/g, '_');
  }, []);

  // Derive available risk levels based on selected form (only when form is selected)
  // Adds a normalized 'value' field for filtering that matches the stored risk_level format
  const availableRiskLevels = useMemo(() => {
    const baseLevels = selectedFormId !== 'all' 
      ? (riskLevelsByFormId[selectedFormId] || DEFAULT_RISK_LEVELS)
      : DEFAULT_RISK_LEVELS;
    
    // Add normalized value for each level to match stored format
    return baseLevels.map(level => ({
      ...level,
      value: normalizeRiskLevelName(level.name)
    }));
  }, [selectedFormId, riskLevelsByFormId, normalizeRiskLevelName]);

  // riskLevels for table row display - uses form-specific or defaults, with normalized values
  const getRiskLevelsForForm = useCallback((formId) => {
    const baseLevels = riskLevelsByFormId[formId] || DEFAULT_RISK_LEVELS;
    return baseLevels.map(level => ({
      ...level,
      value: normalizeRiskLevelName(level.name)
    }));
  }, [riskLevelsByFormId, normalizeRiskLevelName]);

  // When initialised from a URL drill-through (status/risk/outstandingDays
  // present without an explicit formId), preserve those filters even though
  // selectedFormId starts as 'all'. The reset effects below skip their first
  // run in that case so the deep link stays intact until the user changes
  // the form selector themselves.
  const hasUrlDrillThroughRef = useRef(
    Boolean(initialUrlFilters.status || initialUrlFilters.riskLevel || initialUrlFilters.outstandingDays)
  );
  const skipNextStatusResetRef = useRef(hasUrlDrillThroughRef.current);
  const skipNextRiskResetRef = useRef(hasUrlDrillThroughRef.current);

  // Reset status filter when form changes to 'all' or current stage is not in the new form's stages
  useEffect(() => {
    if (selectedFormId === 'all') {
      if (skipNextStatusResetRef.current) {
        skipNextStatusResetRef.current = false;
        return;
      }
      // Disable stage filtering when "All Forms" is selected
      setStatusFilter('all');
    } else if (statusFilter !== 'all') {
      const stageExists = availableStages.some(s => s.id === statusFilter);
      if (!stageExists) {
        setStatusFilter('all');
      }
    }
  }, [selectedFormId, availableStages, statusFilter]);

  // Reset owner filter when form changes to 'all'
  useEffect(() => {
    if (selectedFormId === 'all') {
      setOwnerFilter('all');
    }
  }, [selectedFormId]);

  // Reset risk filter when form changes to 'all' or current level is not in the new form's levels
  useEffect(() => {
    if (selectedFormId === 'all') {
      if (skipNextRiskResetRef.current) {
        skipNextRiskResetRef.current = false;
        return;
      }
      // Disable risk filtering when "All Forms" is selected
      setRiskFilter('all');
    } else if (riskFilter !== 'all') {
      // Check if current filter value exists in available levels (using normalized value)
      const levelExists = availableRiskLevels.some(l => l.value === riskFilter);
      if (!levelExists) {
        setRiskFilter('all');
      }
    }
  }, [selectedFormId, availableRiskLevels, riskFilter]);

  const handleRowClick = (submissionId) => {
    navigate(`/ReviewSubmission?id=${submissionId}`);
  };

  const handleDeleteClick = (submission) => {
    setSubmissionToDelete(submission);
    setDeleteConfirmStep(1);
  };

  const handleCancelDelete = () => {
    setSubmissionToDelete(null);
    setDeleteConfirmStep(1);
  };

  const handleFirstConfirm = () => {
    isTransitioningRef.current = true;
    setDeleteConfirmStep(2);
    setTimeout(() => { isTransitioningRef.current = false; }, 100);
  };

  const deleteMutation = useMutation({
    mutationFn: async (ddSubmissionId) => {
      const response = await apiRequest('DELETE', `/api/due-diligence/delete-submission/${ddSubmissionId}`);
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dd-submissions'] });
      toast.success('Due diligence submission deleted successfully');
      handleCancelDelete();
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to delete submission');
    }
  });

  const handleFinalDelete = () => {
    if (submissionToDelete) {
      deleteMutation.mutate(submissionToDelete.id);
    }
  };

  const handleSwapClick = async (submission, targetFormId) => {
    setSwapSubmission(submission);
    setSwapTargetFormId(targetFormId);
    setSwapPreview(null);
    setSwapConfirmStep('preview');
    setSwapModalOpen(true);
    setSwapPreviewLoading(true);
    
    try {
      const response = await apiRequest('POST', '/api/due-diligence/swap-preview', {
        sourceSubmissionId: submission.id,
        targetFormId
      });
      setSwapPreview(response.preview);
    } catch (error) {
      console.error('[Swap] Preview error:', error);
      toast.error('Failed to generate swap preview');
      setSwapModalOpen(false);
    } finally {
      setSwapPreviewLoading(false);
    }
  };

  const handleCancelSwap = () => {
    setSwapModalOpen(false);
    setSwapSubmission(null);
    setSwapTargetFormId(null);
    setSwapPreview(null);
    setSwapConfirmStep('preview');
  };

  const swapMutation = useMutation({
    mutationFn: async ({ sourceSubmissionId, targetFormId }) => {
      const response = await apiRequest('POST', '/api/due-diligence/swap-execute', {
        sourceSubmissionId,
        targetFormId,
        contractAction: 'relink'
      });
      return response;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['dd-submissions'] });
      toast.success('Form swapped successfully');
      handleCancelSwap();
      if (data.newSubmission?.id) {
        navigate(`/ReviewSubmission?id=${data.newSubmission.id}`);
      }
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to swap form');
    }
  });

  const handleConfirmSwap = () => {
    if (swapSubmission && swapTargetFormId) {
      swapMutation.mutate({
        sourceSubmissionId: swapSubmission.id,
        targetFormId: swapTargetFormId
      });
    }
  };

  if (!isAccessReady || formsLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen" data-testid="loading-spinner">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between gap-4 max-lg:flex-wrap">
        <div>
          <h1 className="text-2xl font-bold">Due Diligence Dashboard</h1>
          <p className="text-muted-foreground">Review and manage form submissions</p>
        </div>
        <div className="flex items-center gap-2 max-lg:flex-wrap">
          <Button variant="outline" onClick={() => refetch()} data-testid="button-refresh">
            <RefreshCw className="w-4 h-4 mr-2" />
            Refresh
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        <StatCard
          title="Total Submissions"
          value={stats.total}
          icon={FileText}
          color="#3b82f6"
          subtitle="All time"
        />
        <StatCard
          title="Pending Review"
          value={stats.pendingReview}
          icon={Clock}
          color="#f97316"
          subtitle="Awaiting action"
        />
        <StatCard
          title="Approved"
          value={stats.approved}
          icon={CheckCircle}
          color="#22c55e"
          subtitle="Completed"
        />
        <StatCard
          title="High Risk"
          value={stats.highRisk}
          icon={AlertTriangle}
          color="#ef4444"
          subtitle="Needs attention"
        />
        <RiskLevelsCard breakdown={stats.riskBreakdown} avgRiskLevel={stats.avgRiskLevel} avgScore={stats.avgScore} />
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <CardTitle>Submissions</CardTitle>
              <CardDescription>Click on a submission to review</CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search..."
                  className="pl-9 w-48"
                  data-testid="input-search"
                />
              </div>
              <Select value={selectedFormId} onValueChange={setSelectedFormId} data-testid="select-form">
                <SelectTrigger className="w-44">
                  <SelectValue placeholder="All Forms" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Forms</SelectItem>
                  {ddForms.map(form => (
                    <SelectItem key={form.id} value={form.id}>{form.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select 
                value={statusFilter} 
                onValueChange={setStatusFilter} 
                disabled={selectedFormId === 'all'}
                data-testid="select-status"
              >
                <SelectTrigger className="w-36">
                  <SelectValue placeholder={selectedFormId === 'all' ? 'Select a form first' : 'All Statuses'} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  {availableStages.map(stage => (
                    <SelectItem key={stage.id} value={stage.id}>
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full" style={{ backgroundColor: stage.color }} />
                        {stage.label}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select 
                value={riskFilter} 
                onValueChange={setRiskFilter} 
                disabled={selectedFormId === 'all'}
                data-testid="select-risk"
              >
                <SelectTrigger className="w-36">
                  <SelectValue placeholder={selectedFormId === 'all' ? 'Select a form first' : 'All Risk Levels'} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Risk Levels</SelectItem>
                  {availableRiskLevels.map(level => (
                    <SelectItem key={level.value} value={level.value}>
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full" style={{ backgroundColor: level.color }} />
                        {level.name}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={ownerFilter}
                onValueChange={setOwnerFilter}
                disabled={selectedFormId === 'all'}
                data-testid="select-owner-filter"
              >
                <SelectTrigger className="w-44">
                  <SelectValue placeholder={selectedFormId === 'all' ? 'Select a form first' : 'All Owners'} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" data-testid="option-owner-all">All Owners</SelectItem>
                  <SelectItem value="__unassigned__" data-testid="option-owner-unassigned">Unassigned</SelectItem>
                  {uniqueOwners.map(owner => (
                    <SelectItem key={owner.id} value={owner.id} data-testid={`option-owner-${owner.id}`}>
                      {owner.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-col">
                  <Input
                    type="date"
                    value={startDateFilter}
                    onChange={(e) => setStartDateFilter(e.target.value)}
                    onKeyDown={handleDateKeyDown}
                    className="w-40"
                    aria-label="Submitted from"
                    title="Submitted from"
                    data-testid="input-date-from"
                  />
                </div>
                <span className="text-sm text-muted-foreground">to</span>
                <div className="flex flex-col">
                  <Input
                    type="date"
                    value={endDateFilter}
                    onChange={(e) => setEndDateFilter(e.target.value)}
                    onKeyDown={handleDateKeyDown}
                    className={`w-40 ${dateRangeInvalid ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                    aria-label="Submitted until"
                    title="Submitted until (inclusive)"
                    data-testid="input-date-to"
                  />
                </div>
                <Button
                  size="sm"
                  onClick={applyDateRange}
                  disabled={dateRangeInvalid || dateDraftMatchesApplied}
                  data-testid="button-apply-date-range"
                >
                  Apply
                </Button>
                {(startDateFilter || endDateFilter || dateRangeApplied) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={clearDateRange}
                    data-testid="button-clear-date-range"
                  >
                    <X className="w-4 h-4 mr-1" />
                    Clear dates
                  </Button>
                )}
                {dateRangeApplied && (
                  <Badge variant="secondary" className="gap-1" data-testid="badge-applied-date-range">
                    {submissionsFetching && <Loader2 className="w-3 h-3 animate-spin" />}
                    {appliedStartDate && appliedEndDate
                      ? `${formatAppliedDate(appliedStartDate)} – ${formatAppliedDate(appliedEndDate)}`
                      : appliedStartDate
                        ? `From ${formatAppliedDate(appliedStartDate)}`
                        : `Until ${formatAppliedDate(appliedEndDate)}`}
                  </Badge>
                )}
              </div>
            </div>
          </div>
          {dateRangeInvalid && (
            <p className="text-sm text-red-600 mt-2" data-testid="text-date-range-error">
              End date must not be before start date — fix the range to apply the date filter.
            </p>
          )}
        </CardHeader>
        <CardContent>
          {submissionsLoading || formsLoading || relationshipLabelsLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
          ) : filteredSubmissions.length > 0 ? (
            <div className="rounded-md border overflow-x-auto">
              <Table style={{ tableLayout: 'fixed', width: 'max-content', minWidth: '100%' }}>
                <TableHeader>
                  <TableRow>
                    <ResizableTableHead label="Reference" columnKey="reference" width={columnWidths.reference} onResize={handleColumnResize} />
                    <ResizableTableHead label="Status" columnKey="status" width={columnWidths.status} onResize={handleColumnResize} />
                    <ResizableTableHead label="Form" columnKey="formName" width={columnWidths.formName} onResize={handleColumnResize} />
                    <ResizableTableHead label="Risk Level" columnKey="riskLevel" width={columnWidths.riskLevel} onResize={handleColumnResize} />
                    <ResizableTableHead label="Created" columnKey="created" width={columnWidths.created} onResize={handleColumnResize} />
                    <ResizableTableHead label="Last Updated" columnKey="lastUpdated" width={columnWidths.lastUpdated} onResize={handleColumnResize} />
                    <ResizableTableHead label="Owner" columnKey="owner" width={columnWidths.owner} onResize={handleColumnResize} />
                    <ResizableTableHead label="Swap Form" columnKey="swap" width={columnWidths.swap} onResize={handleColumnResize} />
                    <TableHead style={{ width: columnWidths.actions, minWidth: columnWidths.actions }}>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedSubmissions.map((submission) => {
                    const formId = submission.form_submission?.form_id;
                    const formWorkflowStages = (formId && workflowStagesByFormId[formId]) || DEFAULT_WORKFLOW_STAGES;
                    const formRiskLevels = getRiskLevelsForForm(formId);
                    return (
                      <SubmissionRow
                        key={submission.id}
                        submission={submission}
                        workflowStages={formWorkflowStages}
                        riskLevels={formRiskLevels}
                        onClick={handleRowClick}
                        onDelete={handleDeleteClick}
                        onSwap={handleSwapClick}
                        displayReference={getDisplayReference(submission)}
                        columnWidths={columnWidths}
                        eligibleForms={ddForms}
                      />
                    );
                  })}
                </TableBody>
              </Table>
              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
                  <p className="text-sm text-muted-foreground" data-testid="text-pagination-summary">
                    Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredSubmissions.length)} of {filteredSubmissions.length}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      data-testid="button-page-prev"
                    >
                      Previous
                    </Button>
                    <span className="text-sm text-muted-foreground" data-testid="text-page-indicator">
                      Page {safePage} of {totalPages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={safePage >= totalPages}
                      onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                      data-testid="button-page-next"
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="text-center py-12 text-muted-foreground">
              <FileText className="w-12 h-12 mx-auto mb-3 opacity-50" />
              <p>No submissions found</p>
              <p className="text-sm mt-1">Submissions will appear here when forms with due diligence are submitted</p>
            </div>
          )}
        </CardContent>
      </Card>

      {ddForms.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Due Diligence Enabled Forms</CardTitle>
            <CardDescription>Forms configured for due diligence review</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {ddForms.map(form => {
                const formSubmissionCount = submissions.filter(s => s.form_submission?.form_id === form.id).length;
                return (
                  <Card key={form.id} className="hover-elevate" data-testid={`form-card-${form.id}`}>
                    <CardContent className="pt-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium">{form.name}</p>
                          <p className="text-sm text-muted-foreground">{formSubmissionCount} submissions</p>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => navigate(`/DueDiligenceConfig?formId=${form.id}`)}
                          data-testid={`button-config-${form.id}`}
                        >
                          <Settings className="w-4 h-4" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      <AlertDialog open={!!submissionToDelete && deleteConfirmStep === 1} onOpenChange={(open) => { if (!open && !isTransitioningRef.current) handleCancelDelete(); }}>
        <AlertDialogContent data-testid="delete-dd-confirm-step1">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-600" />
              Delete Due Diligence Submission
            </AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <p>
                Are you sure you want to delete this due diligence submission? 
                This action cannot be undone.
              </p>
              <p className="font-medium text-foreground">
                The following data will be permanently removed:
              </p>
              <ul className="list-disc list-inside text-sm space-y-1 pl-2">
                <li>Due diligence review data and scoring</li>
                <li>Related form submission and uploaded documents</li>
                <li>Contract instances and scheduled reminder jobs</li>
                <li>Reminder logs and notification history</li>
              </ul>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete-step1">Cancel</AlertDialogCancel>
            <AlertDialogAction 
              onClick={handleFirstConfirm} 
              variant="destructive"
              data-testid="button-confirm-delete-step1"
            >
              Continue
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!submissionToDelete && deleteConfirmStep === 2} onOpenChange={(open) => { if (!open && !deleteMutation.isPending) handleCancelDelete(); }}>
        <AlertDialogContent data-testid="delete-dd-confirm-step2">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600">
              <AlertTriangle className="w-5 h-5" />
              Final Confirmation
            </AlertDialogTitle>
            <AlertDialogDescription>
              <p className="text-base font-medium text-foreground mb-2">
                This is your final confirmation. 
              </p>
              <p>
                Deleting this submission will remove all associated data including scheduled 
                tasks and uploaded documents. This data cannot be recovered.
              </p>
              {submissionToDelete && (
                <p className="mt-3 p-2 bg-muted rounded text-sm">
                  <span className="font-medium">Submission Reference:</span>{' '}
                  {relationshipLabelsLoading
                    ? 'Loading related record…'
                    : getDisplayReference(submissionToDelete)}
                </p>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete-step2">Go Back</AlertDialogCancel>
            <Button 
              onClick={handleFinalDelete}
              disabled={deleteMutation.isPending}
              variant="destructive"
              data-testid="button-confirm-delete-final"
            >
              {deleteMutation.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Deleting...
                </>
              ) : (
                'Delete Permanently'
              )}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={swapModalOpen} onOpenChange={(open) => { if (!open && !swapMutation.isPending) handleCancelSwap(); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-hidden flex flex-col" data-testid="swap-form-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowRightLeft className="w-5 h-5" />
              Swap Due Diligence Form
            </DialogTitle>
            <DialogDescription>
              {swapPreview ? (
                <>Swap from <strong>{swapPreview.sourceForm?.name}</strong> to <strong>{swapPreview.targetForm?.name}</strong></>
              ) : 'Loading preview...'}
            </DialogDescription>
          </DialogHeader>
          
          {swapPreviewLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
          ) : swapPreview ? (
            <ScrollArea className="flex-1 max-h-[50vh]">
              <div className="space-y-6 pr-4">
                <div className="grid grid-cols-3 gap-4 text-center">
                  <Card className="p-3">
                    <div className="text-2xl font-bold text-green-600">{swapPreview.summary.fieldsWithValues}</div>
                    <div className="text-xs text-muted-foreground">Fields copied</div>
                  </Card>
                  <Card className="p-3">
                    <div className="text-2xl font-bold text-warning">{swapPreview.summary.newEmptyFieldsCount}</div>
                    <div className="text-xs text-muted-foreground">New empty fields</div>
                  </Card>
                  <Card className="p-3">
                    <div className="text-2xl font-bold text-slate-500">{swapPreview.summary.ignoredFieldsWithValues}</div>
                    <div className="text-xs text-muted-foreground">Fields ignored</div>
                  </Card>
                </div>

                {swapPreview.fieldMapping.mapped.length > 0 && (
                  <div>
                    <h4 className="font-medium text-sm mb-2 flex items-center gap-2">
                      <Check className="w-4 h-4 text-green-600" />
                      Fields to Copy ({swapPreview.fieldMapping.mapped.filter(f => f.hasValue).length})
                    </h4>
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {swapPreview.fieldMapping.mapped.filter(f => f.hasValue).map((field, idx) => (
                        <div key={idx} className="flex items-center gap-2 text-xs bg-muted/50 p-2 rounded">
                          <span className="truncate flex-1">{field.sourceFieldLabel}</span>
                          <ArrowRight className="w-3 h-3 text-muted-foreground flex-shrink-0" />
                          <span className="truncate flex-1">{field.targetFieldLabel}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {swapPreview.fieldMapping.newEmpty.length > 0 && (
                  <div>
                    <h4 className="font-medium text-sm mb-2 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-warning" />
                      New Empty Fields ({swapPreview.fieldMapping.newEmpty.length})
                    </h4>
                    <div className="space-y-1 max-h-24 overflow-y-auto">
                      {swapPreview.fieldMapping.newEmpty.map((field, idx) => (
                        <div key={idx} className="flex items-center gap-2 text-xs bg-warning/10 p-2 rounded">
                          <span className="truncate">{field.fieldLabel}</span>
                          {field.required && <Badge variant="outline" className="text-[10px] h-4">Required</Badge>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {swapPreview.fieldMapping.ignored.filter(f => f.hasValue).length > 0 && (
                  <div>
                    <h4 className="font-medium text-sm mb-2 flex items-center gap-2">
                      <X className="w-4 h-4 text-slate-500" />
                      Fields to Ignore ({swapPreview.fieldMapping.ignored.filter(f => f.hasValue).length})
                    </h4>
                    <div className="space-y-1 max-h-24 overflow-y-auto">
                      {swapPreview.fieldMapping.ignored.filter(f => f.hasValue).map((field, idx) => (
                        <div key={idx} className="text-xs bg-muted/50 p-2 rounded text-muted-foreground">
                          {field.fieldLabel}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {swapPreview.contractStatus.totalActive > 0 && (
                  <div className="border-t pt-4">
                    <h4 className="font-medium text-sm mb-2 flex items-center gap-2">
                      <FileSignature className="w-4 h-4" />
                      Contract Status
                    </h4>
                    {swapPreview.contractStatus.willRelink.length > 0 && (
                      <div className="mb-2">
                        <span className="text-xs text-green-600 font-medium">Will be moved to new submission:</span>
                        <div className="space-y-1 mt-1">
                          {swapPreview.contractStatus.willRelink.map((contract, idx) => (
                            <div key={idx} className="text-xs bg-green-500/10 p-2 rounded flex items-center gap-2">
                              <Badge variant="outline" className="text-[10px]">{contract.status}</Badge>
                              <span>{contract.sourceContactFieldLabel}</span>
                              <ArrowRight className="w-3 h-3" />
                              <span>{contract.targetContactFieldLabel}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {swapPreview.contractStatus.willArchive.length > 0 && (
                      <div>
                        <span className="text-xs text-warning font-medium">Will remain with archived submission:</span>
                        <div className="space-y-1 mt-1">
                          {swapPreview.contractStatus.willArchive.map((contract, idx) => (
                            <div key={idx} className="text-xs bg-warning/10 p-2 rounded flex items-center gap-2">
                              <Badge variant="outline" className="text-[10px]">{contract.status}</Badge>
                              <span>{contract.sourceContactFieldLabel}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="bg-muted/50 p-3 rounded text-sm">
                  <strong>Note:</strong> The original submission will be archived. You can still view it by 
                  including archived submissions in your search.
                </div>
              </div>
            </ScrollArea>
          ) : null}

          <DialogFooter className="mt-4">
            {swapPreview?.problems?.length > 0 && (
              <div role="alert" className="text-sm text-destructive">
                {swapPreview.problems.map((problem, index) => (
                  <p key={`${problem.fieldId}-${index}`}><strong>{problem.fieldLabel}:</strong> {problem.message}</p>
                ))}
              </div>
            )}
            <Button variant="outline" onClick={handleCancelSwap} disabled={swapMutation.isPending} data-testid="button-cancel-swap">
              Cancel
            </Button>
            <Button 
              onClick={handleConfirmSwap} 
              disabled={swapPreviewLoading || swapMutation.isPending || !swapPreview || swapPreview.canSwap === false}
              data-testid="button-confirm-swap"
            >
              {swapMutation.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Swapping...
                </>
              ) : (
                <>
                  <ArrowRightLeft className="w-4 h-4 mr-2" />
                  Confirm Swap
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
