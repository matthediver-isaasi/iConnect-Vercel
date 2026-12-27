import { SampleMark } from "@/components/common/useSampleRecords";
import { formatCartReceipt } from "@/lib/formCart";
import { submissionCheckoutText } from "@/lib/formSubmissionCheckout";
import { useEffect, useRef, useState } from "react";
import { useParams, Link, useSearchParams, useNavigate } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, ArrowLeft, FileText, Calendar, User, Building2, ChevronDown, ChevronUp, Pencil, AlertTriangle, Info, Trash2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { reconcileDeletedSubmission, submissionDeletionRestriction } from "@/lib/formSubmissionDeletion";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { toast } from "sonner";
import FormRenderer from "../components/forms/FormRenderer";
import SubmissionOrganisationValue from "../components/forms/SubmissionOrganisationValue";
import { CustomFieldFileDisplay } from "../components/CustomFieldFileUpload";
import SingleFieldEditModal from "@/components/SingleFieldEditModal";
import SubmissionReplies from "@/components/forms/SubmissionReplies";
import SubmissionInvoiceActions from "@/components/forms/SubmissionInvoiceActions";
import { format } from "date-fns";
import {
  collectRelationshipRecordIds,
  formatRelationshipAnswerDisplayValue,
  getSubmissionFieldValue,
  resolveSubmissionField,
} from "@/lib/relationshipDisplayLabels";
import {
  containsFormNotListedValue,
  FORM_NOT_LISTED_LABELS_KEY,
  FORM_NOT_LISTED_TEXT_KEY,
  resolveFormNotListedDisplayValue,
  resolveFormNotListedText,
} from "../../../shared/formNotListedChoice.js";
import {
  collectRepeatableRelationshipRecordIds,
  formatRepeatableCellValue,
  formatRepeatableRows,
  resolveRepeatableOrganisationLabel,
} from "../../../shared/repeatableFormRowsFormat.js";
import { isRepeatableRowField } from "../../../shared/formRepeatableRows.js";
import {
  getFormSubmissionPaymentReview,
  getSafeProcessingNoteDetails,
} from "@/lib/formSubmissionPaymentReview";

function RepeatableRowsTable({ field, value, submissionData, relationshipLabelsByRecordId, organisationNamesById }) {
  const model = formatRepeatableRows(field, value, {
    submissionData,
    formatCell: (cellValue, child, row) => child?.type === 'relationship_dropdown'
      ? formatRelationshipAnswerDisplayValue(
        child,
        cellValue,
        relationshipLabelsByRecordId,
        submissionData,
        { parentField: field, row },
      )
      : child?.type === 'organisation_dropdown'
        ? resolveRepeatableOrganisationLabel(cellValue, organisationNamesById)
      : formatRepeatableCellValue(cellValue, child),
  });
  if (!model.rows.length) return <p className="text-slate-400 italic">Not provided</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr>
            {model.columns.map((column) => (
              <th key={column.id} className="text-left font-medium p-2 border bg-slate-50 dark:bg-slate-900">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {model.rows.map((row, rowIndex) => (
            <tr key={row.rowId}>
              {row.cells.map((cell, columnIndex) => (
                <td key={model.columns[columnIndex]?.id || columnIndex} className="p-2 border align-top whitespace-pre-wrap">
                  {model.columns[columnIndex]?.child?.type === 'file' && value?.[rowIndex]?.[model.columns[columnIndex].id]
                    ? <CustomFieldFileDisplay
                        value={value[rowIndex][model.columns[columnIndex].id]}
                        compact
                        fieldId={`${field.id}-${row.rowId}-${model.columns[columnIndex].id}`}
                      />
                    : cell || <span className="text-slate-400">-</span>}
                  <span className="sr-only"> Row {rowIndex + 1}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SUBMISSION_STATUSES = [
  { value: 'new', label: 'New', className: 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300' },
  { value: 'actioned', label: 'Actioned', className: 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300' },
  { value: 'junk', label: 'Junk', className: 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300' },
];

export default function FormSubmissionView() {
  const { memberInfo, sessionValidated, isAccessReady, isFeatureExcluded } = useMemberAccess();
  const { submissionId } = useParams();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const deleteInFlight = useRef(false);
  const [expandedSections, setExpandedSections] = useState({});
  const [editField, setEditField] = useState(null);
  const [editModalOpen, setEditModalOpen] = useState(false);

  const fromOrg = searchParams.get('from') === 'org';
  const orgId = searchParams.get('orgId');
  const backParam = searchParams.get('back');
  const safeBackPath = (() => {
    if (!backParam) return null;
    if (typeof backParam !== 'string') return null;
    if (!backParam.startsWith('/')) return null;
    if (backParam.startsWith('//')) return null;
    if (backParam.startsWith('/\\')) return null;
    return backParam;
  })();
  const defaultBackPath = fromOrg && orgId ? `/organisations/${orgId}` : '/FormSubmissions';
  const backPath = safeBackPath || defaultBackPath;
  const backLabel = fromOrg ? 'Back to Organisation' : 'Back to Submissions';

  // Protected reads wait for a validated session. A signed-out visitor is
  // redirected to login by Layout; firing these first would 401 and trigger a
  // session-rejected cache clear (and chrome remount) before that redirect.
  const canReadProtected = !!memberInfo?.id && sessionValidated;

  const { data: submission, isLoading: submissionLoading, error: submissionError } = useQuery({
    queryKey: ['form-submission', submissionId],
    queryFn: async () => {
      return await base44.entities.FormSubmission.get(submissionId);
    },
    enabled: canReadProtected && !!submissionId && !deleted
  });

  const { data: form, isLoading: formLoading, isSuccess: formLoaded, isFetching: formFetching, error: formError, refetch: refetchForm } = useQuery({
    queryKey: ['form-for-submission', submission?.form_id],
    queryFn: async () => {
      return await base44.entities.Form.get(submission.form_id);
    },
    enabled: canReadProtected && !!submission?.form_id
  });

  const relationshipRecordIds = [
    ...collectRelationshipRecordIds(form?.fields || [], submission?.submission_data),
    ...collectRepeatableRelationshipRecordIds(form?.fields || [], submission?.submission_data),
  ].filter((id, index, all) => all.indexOf(id) === index).slice(0, 2000);
  const { data: relationshipLabelsByRecordId = {} } = useQuery({
    queryKey: ['form-submission-relationship-labels', relationshipRecordIds.join(',')],
    enabled: canReadProtected && relationshipRecordIds.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const response = await fetch('/api/admin/relationship-display-labels', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recordIds: relationshipRecordIds,
          submissionIds: [submissionId],
          context: 'form-submissions',
        }),
      });
      if (!response.ok) throw new Error('Failed to resolve relationship labels');
      return (await response.json()).labels || {};
    },
  });

  const { data: organization } = useQuery({
    queryKey: ['organization-for-submission', submission?.organization_id],
    queryFn: async () => {
      return await base44.entities.Organization.get(submission.organization_id);
    },
    enabled: canReadProtected && !!submission?.organization_id
  });
  const { data: organisationsForRepeatableRows = [], isLoading: organisationNamesLoading, error: organisationNamesError } = useQuery({
    queryKey: ['organizations-for-repeatable-submission-display'],
    queryFn: async () => base44.entities.Organization.listAll(),
    enabled: canReadProtected,
    staleTime: 5 * 60 * 1000,
  });
  const organisationNamesById = Object.fromEntries(
    organisationsForRepeatableRows.filter((item) => item?.id).map((item) => [item.id, item.name || '']),
  );

  const { data: submittedByMember } = useQuery({
    queryKey: ['member-for-submission', submission?.submitted_by_email],
    queryFn: async () => {
      const results = await base44.entities.Member.filter({ email: submission.submitted_by_email });
      return results?.[0] || null;
    },
    enabled: canReadProtected && !!submission?.submitted_by_email
  });

  const toggleSection = (sectionId) => {
    setExpandedSections(prev => ({
      ...prev,
      [sectionId]: !prev[sectionId]
    }));
  };

  const updateStatusMutation = useMutation({
    mutationFn: async (newStatus) => {
      return await base44.entities.FormSubmission.update(submissionId, { status: newStatus });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['form-submission', submissionId] });
      queryClient.invalidateQueries({ queryKey: ['form-submissions'] });
      toast.success('Status updated successfully');
    },
    onError: (error) => {
      toast.error('Failed to update status: ' + error.message);
    }
  });

  const handleStatusChange = (newStatus) => {
    updateStatusMutation.mutate(newStatus);
  };

  const canManageSubmissions = !!memberInfo && sessionValidated && isAccessReady
    && !isFeatureExcluded('page_FormSubmissions');
  const deleteRestriction = !canManageSubmissions
    ? 'Form Submissions management access is required to delete this submission.'
    : submissionDeletionRestriction({
    submission,
    form,
    formReady: formLoaded && !formFetching && !formError,
  });
  const deleteMutation = useMutation({
    mutationFn: id => base44.entities.FormSubmission.delete(id),
    retry: false,
    onSuccess: async (_, id) => {
      await queryClient.cancelQueries({ queryKey: ['form-submission', id], exact: true });
      await reconcileDeletedSubmission(queryClient, id);
      setDeleted(true);
    },
    onError: () => {
      deleteInFlight.current = false;
    },
  });
  // Wait for the disabled detail query to render before evicting it, avoiding
  // a refetch/not-found flash while the successful deletion leaves this page.
  useEffect(() => {
    if (!deleted) return;
    queryClient.removeQueries({ queryKey: ['form-submission', submissionId], exact: true });
    toast.success('Submission deleted');
    navigate(backPath, { replace: true });
  }, [deleted, queryClient, submissionId, navigate, backPath]);

  const confirmDelete = (event) => {
    event.preventDefault(); // Keep the confirmation open for pending/error states.
    if (deleteRestriction || deleteInFlight.current || updateStatusMutation.isPending) return;
    deleteInFlight.current = true; // Synchronous guard, including clicks before React renders.
    deleteMutation.mutate(submissionId);
  };

  if (deleted) return <div role="status" className="p-8">Returning to submissions…</div>;

  if (!canReadProtected || submissionLoading || formLoading) {
    return (
      <div className="min-h-screen dark:from-slate-900 dark:to-slate-800 p-4 md:p-8 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (submissionError || !submission) {
    return (
      <div className="min-h-screen dark:from-slate-900 dark:to-slate-800 p-4 md:p-8">
        <div className="max-w-4xl mx-auto">
          <Card className="border-red-200">
            <CardContent className="p-12 text-center">
              <FileText className="w-16 h-16 text-red-300 mx-auto mb-4" />
              <h3 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mb-2">
                Submission not found
              </h3>
              <p className="text-slate-600 dark:text-slate-400 mb-4">
                The form submission you're looking for doesn't exist or you don't have access to it.
              </p>
              <Link to={backPath}>
                <Button variant="outline">
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  {backLabel}
                </Button>
              </Link>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const submissionData = submission.submission_data || {};
  const paymentReview = getFormSubmissionPaymentReview(submission);
  const fields = form?.fields || [];
  
  const hasPages = form?.layout_type !== 'card_swipe' && form?.pages && form.pages.length > 0;
  
  // Fields are linked to pages via field.page_id
  // Filter out due_diligence fields - they should not be shown to end users
  const visibleFields = fields.filter(f => !f.due_diligence);
  
  const getFieldsForPage = (page) => {
    if (!hasPages || !page) return visibleFields;
    // Filter fields that belong to this page
    return visibleFields.filter(f => f.page_id === page.id);
  };


  const handleEditField = (field, value) => {
    setEditField({ field, value });
    setEditModalOpen(true);
  };

  const renderField = (field) => {
    if (!field) return null;
    const checkoutText = submissionCheckoutText(field, submission);
    if (checkoutText !== null) {
      return <div key={field.id} className="rounded-lg border bg-slate-50 p-4">
        <p className="mb-1 text-sm font-medium">{field.label || field.id}</p>
        <p className="whitespace-pre-wrap text-sm">{checkoutText}</p>
      </div>;
    }
    
    // Instructions fields are display-only, render them directly (no edit button)
    if (field.type === 'instructions') {
      return (
        <div key={field.id}>
          <FormRenderer
            field={field}
            value=""
            onChange={() => {}}
            disabled={true}
          />
        </div>
      );
    }
    
    const value = getSubmissionFieldValue(submissionData, field);
    const notListedDisplayValue = resolveFormNotListedDisplayValue(field, value, submissionData);
    const isEditable = !['page_break', 'sales_cart'].includes(field.type);
    if (field.type === 'sales_cart' || field.id === submissionData.__cart_receipt?.fieldId) {
      return <div key={field.id} className="space-y-2 rounded-lg border bg-slate-50 p-4"><p className="text-sm font-medium">{field.label || 'Cart receipt'}</p><p className="whitespace-pre-wrap text-sm">{formatCartReceipt(submissionData.__cart_receipt) || 'Cart receipt unavailable'}</p></div>;
    }
    
    if (value === undefined || value === null || value === '') {
      return (
        <div key={field.id} className="p-4 bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-slate-200 dark:border-slate-700">
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1">
              <p className="text-sm font-medium text-slate-600 dark:text-slate-400 mb-1">{field.label || field.id}</p>
              <p className="text-slate-400 dark:text-slate-500 italic">Not provided</p>
            </div>
            {isEditable && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 flex-shrink-0"
                onClick={() => handleEditField(field, value)}
                data-testid={`button-edit-${field.id}`}
              >
                <Pencil className="w-4 h-4 text-slate-400 hover:text-slate-600" />
              </Button>
            )}
          </div>
        </div>
      );
    }

    return (
      <div key={field.id} className="p-4 bg-white dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
        <div className="flex items-start justify-between gap-2">
          <div className="flex-1 min-w-0">
            {field.type === 'relationship_dropdown' ? (
              <div>
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400 mb-1">
                  {field.label || field.id}
                </p>
                <p className="text-slate-900 dark:text-slate-100">
                  {formatRelationshipAnswerDisplayValue(
                    field,
                    value,
                    relationshipLabelsByRecordId,
                    submissionData,
                  )}
                </p>
              </div>
            ) : containsFormNotListedValue(value) ? (
              <div>
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400 mb-1">
                  {field.label || field.id}
                </p>
                <p className="text-slate-900 dark:text-slate-100">
                  {Array.isArray(notListedDisplayValue) ? notListedDisplayValue.join(', ') : notListedDisplayValue}
                </p>
              </div>
            ) : field.type === 'organisation_dropdown' ? (
              <div>
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400 mb-1">{field.label || field.id}</p>
                <SubmissionOrganisationValue
                  value={value}
                  namesById={organisationNamesById}
                  loading={organisationNamesLoading}
                  error={organisationNamesError}
                />
              </div>
            ) : isRepeatableRowField(field) ? (
              <div>
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400 mb-2">
                  {field.label || field.id}
                </p>
                <RepeatableRowsTable
                  field={field}
                  value={value}
                  submissionData={submissionData}
                  relationshipLabelsByRecordId={relationshipLabelsByRecordId}
                  organisationNamesById={organisationNamesById}
                />
              </div>
            ) : (
              <FormRenderer
                field={field}
                value={value}
                onChange={() => {}}
                disabled={true}
              />
            )}
          </div>
          {isEditable && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 flex-shrink-0"
              onClick={() => handleEditField(field, value)}
              data-testid={`button-edit-${field.id}`}
            >
              <Pencil className="w-4 h-4 text-slate-400 hover:text-slate-600" />
            </Button>
          )}
        </div>
      </div>
    );
  };

  const renderAllFields = () => {
    if (hasPages) {
      return form.pages.map((page, pageIndex) => {
        const pageFields = getFieldsForPage(page);
        const isExpanded = expandedSections[`page-${page.id}`] !== false;
        
        // Skip pages with no fields
        if (pageFields.length === 0) return null;
        
        return (
          <div key={page.id || pageIndex} className="border border-blue-200 dark:border-blue-800 rounded-lg overflow-hidden">
            <button
              onClick={() => toggleSection(`page-${page.id}`)}
              className="w-full flex items-center justify-between p-4 bg-blue-100 dark:bg-blue-900/50 hover:bg-blue-200 dark:hover:bg-blue-800/50 transition-colors"
              data-testid={`section-toggle-${pageIndex}`}
            >
              <h3 className="font-semibold text-blue-900 dark:text-blue-100">
                {page.title || `Section ${pageIndex + 1}`}
              </h3>
              {isExpanded ? (
                <ChevronUp className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              ) : (
                <ChevronDown className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              )}
            </button>
            {isExpanded && (
              <div className="p-4 space-y-4 bg-white dark:bg-slate-900">
                {pageFields.map(field => renderField(field))}
              </div>
            )}
          </div>
        );
      }).filter(Boolean);
    }
    
    return (
      <div className="space-y-4">
        {visibleFields.map(field => renderField(field))}
      </div>
    );
  };

  return (
    <div className="min-h-screen dark:from-slate-900 dark:to-slate-800 p-4 md:p-8">
      <div className="max-w-4xl mx-auto">
        <div className="mb-6">
          <Link to={backPath}>
            <Button variant="ghost" size="sm" className="mb-4" data-testid="button-back">
              <ArrowLeft className="w-4 h-4 mr-2" />
              {backLabel}
            </Button>
          </Link>
          
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <div className="flex items-center gap-3 mb-2">
                <FileText className="w-8 h-8 text-blue-600" />
                <h1 className="text-2xl md:text-3xl font-bold text-slate-900 dark:text-slate-100">
                  {form?.name || 'Form Submission'}
                </h1>
              </div>
              {form?.description && (
                <p className="text-slate-600 dark:text-slate-400 mt-1">{form.description}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
            <Select
              value={submission.status || 'new'}
              onValueChange={handleStatusChange}
              disabled={updateStatusMutation.isPending || deleteMutation.isPending}
            >
              <SelectTrigger 
                className="w-[140px]" 
                data-testid="select-submission-status"
              >
                <SelectValue placeholder="Select status" />
              </SelectTrigger>
              <SelectContent>
                {SUBMISSION_STATUSES.map((status) => (
                  <SelectItem 
                    key={status.value} 
                    value={status.value}
                    data-testid={`select-status-${status.value}`}
                  >
                    {status.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="destructive"
              disabled={!!deleteRestriction || deleteMutation.isPending || updateStatusMutation.isPending}
              aria-describedby={deleteRestriction ? 'submission-delete-restriction' : undefined}
              onClick={() => { deleteMutation.reset(); setDeleteOpen(true); }}
              data-testid="button-delete-submission"
            >
              <Trash2 className="w-4 h-4 mr-2" aria-hidden="true" />
              Delete
            </Button>
            </div>
          </div>
          {deleteRestriction && (
            <p id="submission-delete-restriction" className="text-sm text-slate-600 dark:text-slate-400 mt-3">
              {deleteRestriction}
              {formError && (
                <Button variant="link" size="sm" onClick={() => refetchForm()} disabled={formFetching}>
                  Retry loading form
                </Button>
              )}
            </p>
          )}
        </div>

        <AlertDialog open={deleteOpen} onOpenChange={open => {
          if (!deleteInFlight.current) setDeleteOpen(open);
        }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete submission?</AlertDialogTitle>
              <AlertDialogDescription>
                Delete the submission for “{form?.name || submission.form_name || 'Form Submission'}”
                {submission.submitted_by_name ? ` from ${submission.submitted_by_name}` : ''}?
                {' '}This permanently deletes the submission and cannot be undone.
                {(form?.form_type === 'survey' || submission.survey_version_id) &&
                  ' Its answers will also be removed from survey statistics.'}
                {' '}It does not refund payments or undo processing, or delete linked member or organisation records.
                <span className="block mt-2 break-all">Submission ID: {submissionId}</span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteRestriction && <p role="alert" className="text-sm">{deleteRestriction}</p>}
            {deleteMutation.isError && (
              <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                Failed to delete submission: {deleteMutation.error?.message || 'Please try again.'}
                {' '}You can retry or cancel.
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={confirmDelete}
                disabled={!!deleteRestriction || deleteMutation.isPending || updateStatusMutation.isPending}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {deleteMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
                {deleteMutation.isPending ? 'Deleting…' : deleteMutation.isError ? 'Retry deletion' : 'Delete submission'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Card className="mb-6 border-slate-200 dark:border-slate-700">
          <CardContent className="p-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-slate-400" />
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Submitted</p>
                  <p className="font-medium text-slate-900 dark:text-slate-100">
                    {submission.created_date 
                      ? format(new Date(submission.created_date), 'dd MMM yyyy, HH:mm')
                      : 'Unknown'}
                  </p>
                </div>
              </div>
              
              {submission.submitted_by_name && (
                <div className="flex items-center gap-2">
                  <User className="w-4 h-4 text-slate-400" />
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Submitted by</p>
                    {submittedByMember?.id ? (
                      <Link to={`/members/${submittedByMember.id}`} className="font-medium text-primary hover:underline" data-testid="link-submitted-by-member">
                        {submission.submitted_by_name}
                      </Link>
                    ) : (
                      <p className="font-medium text-slate-900 dark:text-slate-100">
                        {submission.submitted_by_name}
                      </p>
                    )}
                  </div>
                </div>
              )}
              
              {organization && (
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-slate-400" />
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Organisation</p>
                    <Link to={`/organisations/${organization.id}`} className="font-medium text-primary hover:underline" data-testid="link-organisation">
                      {organization.name}<SampleMark id={organization.id} />
                    </Link>
                  </div>
                </div>
              )}

              {/* Task #3483: form payment details */}
              {submission.payment_status && (
                <div className={`flex items-center gap-2 ${submission.payment_provider === 'invoice' ? 'md:col-span-2 lg:col-span-4' : ''}`} data-testid="submission-payment-details">
                  <FileText className="w-4 h-4 text-slate-400" />
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Payment</p>
                    <p className="font-medium text-slate-900 dark:text-slate-100">
                      {submission.payment_status === 'paid' ? 'Paid' : submission.payment_status === 'pending_payment' ? 'Awaiting payment' : submission.payment_status === 'failed' ? 'Failed' : submission.payment_status}
                      {submission.payment_amount != null
                        ? ` — ${(submission.payment_currency || 'GBP').toUpperCase()} ${Number(submission.payment_amount).toFixed(2)}`
                        : ''}
                      {submission.payment_provider
                        ? ` (${submission.payment_provider === 'invoice' ? 'Invoice' : submission.payment_provider === 'gocardless' ? 'Direct Debit' : 'Card'})`
                        : ''}
                    </p>
                    <SubmissionInvoiceActions key={submission.id} submission={submission} />
                    {submission.payment_reference && (
                      <p className="text-xs text-slate-500 font-mono">{submission.payment_reference}</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {paymentReview && (
          <Card
            className="mb-6 border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30"
            data-testid="card-payment-review"
          >
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-400" />
                Needs review
              </CardTitle>
              <CardDescription className="text-amber-950 dark:text-amber-100">
                {paymentReview.reason}
              </CardDescription>
            </CardHeader>
          </Card>
        )}

        {Array.isArray(submission.processing_notes) && submission.processing_notes.length > 0 && (
          <Card className="mb-6 border-warning/30 dark:border-warning" data-testid="card-processing-notes">
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-warning dark:text-warning" />
                Processing Notes
              </CardTitle>
              <CardDescription>
                Issues recorded by the application processor. Investigate any errors before treating this submission as fully applied.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2">
                {submission.processing_notes.map((note, idx) => {
                  const level = note?.level || 'info';
                  const safeDetails = getSafeProcessingNoteDetails(note);
                  const levelClass = level === 'error'
                    ? 'border-red-300 bg-red-50 dark:bg-red-950/30 dark:border-red-900'
                    : level === 'warn'
                      ? 'border-warning/30 bg-warning/10 dark:bg-warning/30 dark:border-warning'
                      : 'border-slate-200 bg-slate-50 dark:bg-slate-800/50 dark:border-slate-700';
                  const Icon = level === 'info' ? Info : AlertTriangle;
                  const iconClass = level === 'error'
                    ? 'text-red-600 dark:text-red-400'
                    : level === 'warn'
                      ? 'text-warning dark:text-warning'
                      : 'text-slate-500 dark:text-slate-400';
                  return (
                    <li
                      key={idx}
                      className={`p-3 rounded-md border ${levelClass}`}
                      data-testid={`processing-note-${idx}`}
                    >
                      <div className="flex items-start gap-2">
                        <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${iconClass}`} />
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            <span data-testid={`processing-note-level-${idx}`}>{level}</span>
                            {note?.kind && <span>· {note.kind}</span>}
                            {note?.stage && <span>· {note.stage}</span>}
                            {note?.entity_scope && <span>· {note.entity_scope}</span>}
                            {note?.field_id && <span className="font-mono normal-case">field {note.field_id}</span>}
                            {note?.at && <span>· {note.at}</span>}
                          </div>
                          {note?.message && (
                            <p className="mt-1 text-sm text-slate-900 dark:text-slate-100 whitespace-pre-wrap break-words">
                              {note.message}
                            </p>
                          )}
                          {Object.keys(safeDetails).length > 0 && (
                            <pre className="mt-2 text-xs text-slate-600 dark:text-slate-400 whitespace-pre-wrap break-words font-mono">
                              {JSON.stringify(safeDetails, null, 2)}
                            </pre>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        )}

        <Card className="border-slate-200 dark:border-slate-700">
          <CardHeader>
            <CardTitle className="text-lg">Submitted Data</CardTitle>
            <CardDescription>
              Click the pencil icon next to any field to edit its value
            </CardDescription>
          </CardHeader>
          <CardContent>
            {formatCartReceipt(submissionData.__cart_receipt) && !visibleFields.some(field => field.type === 'sales_cart' || field.id === submissionData.__cart_receipt.fieldId) && <div className="mb-4 space-y-2 rounded-lg border bg-slate-50 p-4"><p className="text-sm font-medium">Cart receipt</p><p className="whitespace-pre-wrap text-sm">{formatCartReceipt(submissionData.__cart_receipt)}</p></div>}
            {visibleFields.length > 0 ? (
              <div className="space-y-4">
                {renderAllFields()}
              </div>
            ) : (
              <div className="space-y-4">
                {Object.entries(submissionData)
                  .filter(([key]) => key !== '__cart_receipt' && key !== submissionData.__cart_receipt?.fieldId && key !== FORM_NOT_LISTED_LABELS_KEY && key !== FORM_NOT_LISTED_TEXT_KEY)
                  .map(([key, value]) => {
                  const field = resolveSubmissionField(fields, key);
                  const displayValue = field?.type === 'relationship_dropdown'
                    ? formatRelationshipAnswerDisplayValue(
                      field,
                      value,
                      relationshipLabelsByRecordId,
                      submissionData,
                    )
                    : containsFormNotListedValue(value)
                    ? resolveFormNotListedDisplayValue(field, value, submissionData)
                    : Array.isArray(value)
                      ? value.join(', ')
                      : typeof value === 'object'
                        ? JSON.stringify(value, null, 2)
                        : String(value);
                  return (
                  <div key={key} className="p-4 bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-slate-200 dark:border-slate-700">
                    <p className="text-sm font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {field?.label || key.replace(/_/g, ' ').replace(/([A-Z])/g, ' $1').trim()}
                    </p>
                    {isRepeatableRowField(field) ? (
                      <RepeatableRowsTable field={field} value={value} submissionData={submissionData} relationshipLabelsByRecordId={relationshipLabelsByRecordId} organisationNamesById={organisationNamesById} />
                    ) : (
                      <p className="text-slate-900 dark:text-slate-100 whitespace-pre-wrap">
                        {displayValue}
                      </p>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="mt-6 border-slate-200 dark:border-slate-700" data-testid="card-submission-replies">
          <CardHeader>
            <CardTitle className="text-lg">Replies</CardTitle>
            <CardDescription>
              Send a reply email to the submitter and review previously sent replies.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SubmissionReplies
              submissionId={submission.id}
              defaultEmail={submission.submitted_by_email || ''}
              formName={form?.name || ''}
            />
          </CardContent>
        </Card>
      </div>

      <SingleFieldEditModal
        open={editModalOpen}
        onOpenChange={(open) => {
          setEditModalOpen(open);
          if (!open) setEditField(null);
        }}
        field={editField?.field}
        currentValue={editField?.value}
        currentNotListedText={resolveFormNotListedText(editField?.field, submissionData)}
        submissionId={submissionId}
        formId={form?.id}
      />
    </div>
  );
}
