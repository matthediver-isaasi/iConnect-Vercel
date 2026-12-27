import SampleBadge from "@/components/common/SampleBadge";
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Users,
  BookOpen,
  Search,
  Download,
  Loader2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Award,
  CheckCircle2,
  Clock,
  ClipboardCheck,
  X,
  FileText,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import ManualMarkingDrawer from '@/components/learning/ManualMarkingDrawer';
import { MARKING_STATUS_META, lmsApi } from '@/lib/lmsApi';

const COMPLETION_STATUS_META = {
  completed: { label: 'Completed', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  in_progress: { label: 'In Progress', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200' },
  not_started: { label: 'Not Started', badgeClass: 'bg-slate-100 text-slate-700 border-slate-200' },
  expired: { label: 'Expired', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' },
  cancelled: { label: 'Cancelled', badgeClass: 'bg-slate-100 text-slate-500 border-slate-200' },
};

function formatDate(iso) {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function LearnerDetailSheet({ enrolmentId, open, onOpenChange, onOpenMarking }) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['lms-learner-detail', enrolmentId],
    queryFn: () => lmsApi.getLearnerDetail(enrolmentId),
    enabled: Boolean(open && enrolmentId),
  });

  const enrolment = data?.enrolment;
  const learner = data?.learner;
  const course = data?.course;
  const completion = data?.completion;
  const lessons = data?.lessons || [];
  const assessments = data?.assessments || [];
  const statusMeta = COMPLETION_STATUS_META[enrolment?.completion_status] || COMPLETION_STATUS_META.not_started;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-2xl p-0 flex flex-col" data-testid="learner-detail-sheet">
        <SheetHeader className="px-6 py-4 border-b bg-slate-50/70 shrink-0">
          <SheetTitle className="text-base truncate">
            {learner?.name || 'Learner Progress'}
          </SheetTitle>
          <SheetDescription className="truncate">
            {course?.title || 'Course progress and assessment records'}
          </SheetDescription>
        </SheetHeader>

        <ScrollArea className="flex-1">
          <div className="p-6 space-y-6">
            {isLoading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading learner progress…
              </div>
            ) : error ? (
              <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700 flex items-center justify-between gap-2">
                <span>{error.message || 'Failed to load learner progress'}</span>
                <Button type="button" size="sm" variant="outline" onClick={() => refetch()}>
                  Retry
                </Button>
              </div>
            ) : !enrolment ? null : (
              <>
                {/* Learner & Course Links */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-slate-50/60 p-4">
                  <div className="space-y-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900">{learner?.name}</p>
                    {learner?.email && <p className="text-xs text-slate-600">{learner.email}</p>}
                    <div className="flex flex-wrap gap-2 text-xs text-slate-500">
                      {learner?.organization_name && <span>{learner.organization_name}</span>}
                      {learner?.classification_name && <span>• {learner.classification_name}</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {learner?.member_id && (
                      <Button variant="outline" size="sm" asChild data-testid="link-drawer-crm-member">
                        <Link to={`/members/${encodeURIComponent(learner.member_id)}?tab=learning`}>
                          Open CRM Record
                          <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
                        </Link>
                      </Button>
                    )}
                    {course?.id && (
                      <Button variant="outline" size="sm" asChild>
                        <Link to={`/learning/courses/${encodeURIComponent(course.id)}`}>
                          Open Course
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>

                {/* Progress & Completion Summary */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg border p-3">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Status</p>
                    <Badge variant="outline" className={`mt-1.5 ${statusMeta.badgeClass}`}>
                      {statusMeta.label}
                    </Badge>
                  </div>
                  <div className="rounded-lg border p-3">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Progress</p>
                    <p className="mt-1 text-lg font-bold text-slate-900">{enrolment.progress_percent}%</p>
                  </div>
                  <div className="rounded-lg border p-3">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Enrolled</p>
                    <p className="mt-1 text-sm font-medium text-slate-900">{formatDate(enrolment.enrolled_at)}</p>
                  </div>
                  <div className="rounded-lg border p-3">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Completed</p>
                    <p className="mt-1 text-sm font-medium text-slate-900">{formatDate(enrolment.completed_at)}</p>
                  </div>
                </div>

                {/* CPD & Certificate */}
                {completion && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-emerald-900 flex items-center gap-1.5">
                        <Award className="w-4 h-4 text-emerald-600" />
                        Completion Rewards
                      </p>
                      <p className="text-xs text-emerald-800">
                        CPD Points:{' '}
                        <strong>
                          {completion.cpd_points_awarded != null ? `${completion.cpd_points_awarded} pts` : 'None configured'}
                        </strong>
                        {completion.certificate_number && (
                          <span> • Certificate #{completion.certificate_number}</span>
                        )}
                      </p>
                    </div>
                    {completion.certificate_download_url && (
                      <Button variant="outline" size="sm" asChild className="bg-white">
                        <a
                          href={completion.certificate_download_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="link-drawer-certificate"
                        >
                          <FileText className="w-3.5 h-3.5 mr-1.5" />
                          Download Certificate
                        </a>
                      </Button>
                    )}
                  </div>
                )}

                {/* Lesson Breakdown */}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Lesson Progress ({lessons.filter((l) => l.status === 'completed').length}/{lessons.length} completed)
                  </h3>
                  {lessons.length === 0 ? (
                    <p className="text-xs text-slate-500">No lessons configured in this course.</p>
                  ) : (
                    <div className="divide-y rounded-lg border bg-white">
                      {lessons.map((lesson) => (
                        <div key={lesson.lesson_id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">{lesson.title}</p>
                            {lesson.module_title && (
                              <p className="text-[11px] text-slate-500 truncate">{lesson.module_title}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {lesson.completed_at && (
                              <span className="text-[11px] text-slate-500">{formatDate(lesson.completed_at)}</span>
                            )}
                            <Badge
                              variant="outline"
                              className={
                                lesson.status === 'completed'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]'
                                  : lesson.status === 'in_progress'
                                    ? 'bg-blue-50 text-blue-700 border-blue-200 text-[10px]'
                                    : 'bg-slate-50 text-slate-500 border-slate-200 text-[10px]'
                              }
                            >
                              {lesson.status === 'completed'
                                ? 'Completed'
                                : lesson.status === 'in_progress'
                                  ? 'In Progress'
                                  : 'Not Started'}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Assessment Attempts */}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Assessment Records ({assessments.length})
                  </h3>
                  {assessments.length === 0 ? (
                    <p className="text-xs text-slate-500">No assessment attempts submitted yet.</p>
                  ) : (
                    <div className="divide-y rounded-lg border bg-white">
                      {assessments.map((att) => {
                        const attMeta = MARKING_STATUS_META[att.status] || MARKING_STATUS_META.pending_marking;
                        const needsMarking = att.status === 'pending_marking' || att.status === 'submitted';
                        return (
                          <div key={att.attempt_id} className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-slate-900">{att.assessment_title}</span>
                                <Badge variant="outline" className={`text-[10px] ${attMeta.badgeClass}`}>
                                  {attMeta.label}
                                </Badge>
                                <span className="text-slate-500">Attempt #{att.attempt_number}</span>
                              </div>
                              <p className="text-slate-500">
                                Submitted {formatDate(att.submitted_at)}
                                {att.score_percent != null && (
                                  <span>
                                    {' '}• Score: {att.total_score}/{att.max_score} ({att.score_percent}%)
                                  </span>
                                )}
                                {att.marked_by_name && <span> • Marked by {att.marked_by_name}</span>}
                              </p>
                              {att.feedback && (
                                <p className="text-slate-600 italic mt-1">&ldquo;{att.feedback}&rdquo;</p>
                              )}
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant={needsMarking ? 'default' : 'outline'}
                              className="h-7 text-xs shrink-0"
                              onClick={() => onOpenMarking(att.attempt_id)}
                              data-testid={`button-drawer-mark-${att.attempt_id}`}
                            >
                              {needsMarking ? 'Review & Mark' : 'View Mark'}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}

export default function LearningLearners() {
  const [search, setSearch] = useState('');
  const [courseId, setCourseId] = useState('all');
  const [organizationId, setOrganizationId] = useState('all');
  const [roleId, setRoleId] = useState('all');
  const [status, setStatus] = useState('all');
  const [enrolledFrom, setEnrolledFrom] = useState('');
  const [enrolledTo, setEnrolledTo] = useState('');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  const [selectedEnrolmentId, setSelectedEnrolmentId] = useState(null);
  const [markingAttemptId, setMarkingAttemptId] = useState(null);

  const filterParams = useMemo(
    () => ({
      search: search.trim() || undefined,
      courseId,
      organizationId,
      roleId,
      status,
      enrolledFrom: enrolledFrom || undefined,
      enrolledTo: enrolledTo || undefined,
      page,
      pageSize: 25,
      includeOptions: true,
    }),
    [search, courseId, organizationId, roleId, status, enrolledFrom, enrolledTo, page]
  );

  const dateRangeInvalid = Boolean(enrolledFrom && enrolledTo && enrolledFrom > enrolledTo);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['lms-learners', filterParams],
    queryFn: () => lmsApi.listLearners(filterParams),
    enabled: !dateRangeInvalid,
  });

  const items = data?.items || [];
  const pagination = data?.pagination || { page: 1, pageSize: 25, total: 0, totalPages: 1 };
  const summary = data?.summary || { total: 0, completed: 0, in_progress: 0, pending_marking: 0 };
  const options = data?.options || { courses: [], organizations: [], classifications: [] };

  const hasActiveFilters = Boolean(
    search.trim() ||
      courseId !== 'all' ||
      organizationId !== 'all' ||
      roleId !== 'all' ||
      status !== 'all' ||
      enrolledFrom ||
      enrolledTo
  );

  const clearFilters = () => {
    setSearch('');
    setCourseId('all');
    setOrganizationId('all');
    setRoleId('all');
    setStatus('all');
    setEnrolledFrom('');
    setEnrolledTo('');
    setPage(1);
  };

  const handleExportCsv = async () => {
    if (dateRangeInvalid) return;
    setExporting(true);
    try {
      const url = lmsApi.getLearnersCsvUrl(filterParams);
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to export CSV');
      }
      const truncated = res.headers.get('X-Export-Truncated') === 'true';
      const totalRows = res.headers.get('X-Export-Total-Rows');
      const blob = await res.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = `learning-learners-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(downloadUrl);
      if (truncated) {
        toast.info(`Exported the first 5,000 of ${totalRows} matching rows. Narrow your filters to export all rows.`);
      } else {
        toast.success('Learners CSV exported');
      }
    } catch (err) {
      toast.error(err.message || 'CSV export failed');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6" data-testid="learning-learners-page">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Users className="w-6 h-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Learners</h1>
          </div>
          <p className="text-sm text-slate-600 mt-1">
            Search, filter, and export learner enrolments, progress, assessments, and completions across all courses.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={exporting || dateRangeInvalid || summary.total === 0}
            onClick={handleExportCsv}
            data-testid="button-export-learners-csv"
          >
            {exporting ? (
              <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
            ) : (
              <Download className="w-4 h-4 mr-1.5" />
            )}
            Export CSV
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/learning/courses">
              <BookOpen className="w-4 h-4 mr-1.5" />
              Courses
            </Link>
          </Button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="border-slate-200">
          <CardContent className="p-3.5">
            <p className="text-xs text-slate-500">Matching Enrolments</p>
            <p className="text-xl font-bold text-slate-900 mt-1" data-testid="learners-summary-total">
              {isLoading ? '—' : summary.total}
            </p>
          </CardContent>
        </Card>
        <Card className="border-slate-200">
          <CardContent className="p-3.5">
            <p className="text-xs text-slate-500">Active / In Progress</p>
            <p className="text-xl font-bold text-slate-900 mt-1">{isLoading ? '—' : summary.in_progress}</p>
          </CardContent>
        </Card>
        <Card className="border-slate-200">
          <CardContent className="p-3.5">
            <p className="text-xs text-slate-500">Completed</p>
            <p className="text-xl font-bold text-emerald-700 mt-1">{isLoading ? '—' : summary.completed}</p>
          </CardContent>
        </Card>
        <Card className="border-slate-200">
          <CardContent className="p-3.5">
            <p className="text-xs text-slate-500">Pending Marking</p>
            <p className="text-xl font-bold text-amber-700 mt-1">{isLoading ? '—' : summary.pending_marking}</p>
          </CardContent>
        </Card>
      </div>

      {/* Filters Card */}
      <Card className="border-slate-200">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Filter Learners</CardTitle>
              <CardDescription>Filter by course, organisation, member classification, completion status, or enrolment date.</CardDescription>
            </div>
            {hasActiveFilters && (
              <Button type="button" variant="ghost" size="sm" onClick={clearFilters} data-testid="button-clear-learner-filters">
                <X className="w-3.5 h-3.5 mr-1" />
                Clear filters
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Search */}
            <div className="relative md:col-span-2 lg:col-span-1">
              <Label className="text-xs text-slate-600 mb-1 block">Search</Label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-2.5" />
                <Input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Name, email, org, course…"
                  className="pl-8 h-9 text-sm"
                  data-testid="input-learners-search"
                />
              </div>
            </div>

            {/* Course */}
            <div>
              <Label className="text-xs text-slate-600 mb-1 block">Course</Label>
              <Select value={courseId} onValueChange={(v) => { setCourseId(v); setPage(1); }}>
                <SelectTrigger className="h-9 text-sm" data-testid="select-learners-course">
                  <SelectValue placeholder="All courses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All courses</SelectItem>
                  {options.courses.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Organisation */}
            <div>
              <Label className="text-xs text-slate-600 mb-1 block">Organisation</Label>
              <Select value={organizationId} onValueChange={(v) => { setOrganizationId(v); setPage(1); }}>
                <SelectTrigger className="h-9 text-sm" data-testid="select-learners-org">
                  <SelectValue placeholder="All organisations" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All organisations</SelectItem>
                  {options.organizations.map((o) => (
                    <SelectItem key={o.id} value={o.id}>{o.name}<SampleBadge record={o} /></SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Classification */}
            <div>
              <Label className="text-xs text-slate-600 mb-1 block">Member Classification</Label>
              <Select value={roleId} onValueChange={(v) => { setRoleId(v); setPage(1); }}>
                <SelectTrigger className="h-9 text-sm" data-testid="select-learners-classification">
                  <SelectValue placeholder="All classifications" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All classifications</SelectItem>
                  <SelectItem value="non_member">Non-member</SelectItem>
                  {options.classifications.map((r) => (
                    <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Completion Status */}
            <div>
              <Label className="text-xs text-slate-600 mb-1 block">Completion Status</Label>
              <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
                <SelectTrigger className="h-9 text-sm" data-testid="select-learners-status">
                  <SelectValue placeholder="All statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="in_progress">In Progress</SelectItem>
                  <SelectItem value="not_started">Not Started</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="expired">Expired</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Enrolment Date From */}
            <div>
              <Label htmlFor="learners-enrolled-from" className="text-xs text-slate-600 mb-1 block">
                Enrolled From (UTC)
              </Label>
              <Input
                id="learners-enrolled-from"
                type="date"
                value={enrolledFrom}
                onChange={(e) => { setEnrolledFrom(e.target.value); setPage(1); }}
                className="h-9 text-sm"
                data-testid="input-learners-enrolled-from"
              />
            </div>

            {/* Enrolment Date To */}
            <div>
              <Label htmlFor="learners-enrolled-to" className="text-xs text-slate-600 mb-1 block">
                Enrolled To (UTC)
              </Label>
              <Input
                id="learners-enrolled-to"
                type="date"
                value={enrolledTo}
                onChange={(e) => { setEnrolledTo(e.target.value); setPage(1); }}
                className="h-9 text-sm"
                data-testid="input-learners-enrolled-to"
              />
            </div>
          </div>

          {dateRangeInvalid && (
            <p role="alert" className="text-xs text-red-600">
              Enrolled From date must be on or before Enrolled To date.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Results Table */}
      <Card className="border-slate-200 overflow-hidden">
        <CardContent className="p-0">
          {error ? (
            <div className="p-6 flex items-center justify-between gap-3 text-sm text-red-700 bg-red-50">
              <span className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {error.message || 'Failed to load learners'}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={() => refetch()}>
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                Retry
              </Button>
            </div>
          ) : isLoading ? (
            <div className="py-14 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading learners…
            </div>
          ) : items.length === 0 ? (
            <div className="py-14 text-center space-y-2 px-4">
              <Users className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-700">
                {hasActiveFilters ? 'No learners match the current filters' : 'No learners enrolled yet'}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {hasActiveFilters
                  ? 'Try adjusting or clearing your filter criteria.'
                  : 'Once members enrol in a course, their progress and assessment records will appear here.'}
              </p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left" data-testid="table-learning-learners">
                  <thead className="bg-slate-50 border-b text-xs text-slate-500 uppercase">
                    <tr>
                      <th className="px-4 py-3 font-medium">Learner</th>
                      <th className="px-4 py-3 font-medium">Organisation &amp; Classification</th>
                      <th className="px-4 py-3 font-medium">Course</th>
                      <th className="px-4 py-3 font-medium">Enrolled</th>
                      <th className="px-4 py-3 font-medium">Progress &amp; Status</th>
                      <th className="px-4 py-3 font-medium">Assessments / CPD</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y bg-white">
                    {items.map((row) => {
                      const cMeta =
                        COMPLETION_STATUS_META[row.completion_status] || COMPLETION_STATUS_META.not_started;
                      return (
                        <tr
                          key={row.enrolment_id}
                          className="hover:bg-slate-50/60 transition-colors"
                          data-testid={`learner-row-${row.enrolment_id}`}
                        >
                          <td className="px-4 py-3">
                            <Link
                              to={`/members/${encodeURIComponent(row.member_id)}?tab=learning`}
                              className="font-medium text-slate-900 hover:text-primary hover:underline"
                            >
                              {row.learner_name}
                            </Link>
                            {row.learner_email && (
                              <div className="text-xs text-slate-500">{row.learner_email}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600">
                            <div className="font-medium text-slate-700">
                              {row.organization_name || '—'}
                            </div>
                            <div className="text-slate-500">{row.classification_name || '—'}</div>
                          </td>
                          <td className="px-4 py-3">
                            <Link
                              to={`/learning/courses/${encodeURIComponent(row.course_id)}`}
                              className="font-medium text-slate-900 hover:text-primary hover:underline"
                            >
                              {row.course_title}
                            </Link>
                            <div className="text-xs text-slate-500 capitalize">{row.source}</div>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                            <div>{formatDate(row.enrolled_at)}</div>
                            {row.completed_at && (
                              <div className="text-emerald-700">Done {formatDate(row.completed_at)}</div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className={`text-[11px] ${cMeta.badgeClass}`}>
                                {cMeta.label}
                              </Badge>
                              <span className="text-xs font-mono text-slate-600">
                                {row.progress_percent}%
                              </span>
                            </div>
                            <div className="mt-1.5 h-1.5 w-24 rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  row.completion_status === 'completed' ? 'bg-emerald-500' : 'bg-primary'
                                }`}
                                style={{ width: `${Math.min(100, Math.max(0, row.progress_percent))}%` }}
                              />
                            </div>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {row.assessments_pending_marking > 0 && (
                                <Badge className="bg-amber-100 text-amber-900 border-amber-200 hover:bg-amber-100 text-[10px]">
                                  {row.assessments_pending_marking} to mark
                                </Badge>
                              )}
                              {row.assessments_passed > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-emerald-700">
                                  <CheckCircle2 className="w-3 h-3" />
                                  {row.assessments_passed} passed
                                </span>
                              )}
                              {row.cpd_points_awarded > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-slate-700">
                                  <Award className="w-3 h-3 text-amber-600" />
                                  {row.cpd_points_awarded} CPD
                                </span>
                              )}
                              {row.certificate_status === 'issued' && (
                                <Badge variant="outline" className="text-[10px] bg-emerald-50 text-emerald-700 border-emerald-200">
                                  Cert issued
                                </Badge>
                              )}
                              {!row.assessments_pending_marking &&
                                !row.assessments_passed &&
                                !row.cpd_points_awarded &&
                                row.certificate_status !== 'issued' && <span className="text-slate-400">—</span>}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {row.pending_attempt_id && (
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-7 text-xs"
                                  onClick={() => setMarkingAttemptId(row.pending_attempt_id)}
                                  data-testid={`button-learner-mark-${row.enrolment_id}`}
                                >
                                  <ClipboardCheck className="w-3.5 h-3.5 mr-1" />
                                  Mark
                                </Button>
                              )}
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs"
                                onClick={() => setSelectedEnrolmentId(row.enrolment_id)}
                                data-testid={`button-learner-detail-${row.enrolment_id}`}
                              >
                                View Progress
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-xs text-slate-600 bg-slate-50/40">
                <span className="flex items-center gap-2">
                  Showing {(pagination.page - 1) * pagination.pageSize + 1}–
                  {Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total} enrolments
                  {isFetching && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={pagination.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    data-testid="button-learners-prev-page"
                  >
                    <ChevronLeft className="w-3.5 h-3.5 mr-1" />
                    Previous
                  </Button>
                  <span>
                    Page {pagination.page} of {pagination.totalPages}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                    data-testid="button-learners-next-page"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5 ml-1" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Drill-down Sheet */}
      <LearnerDetailSheet
        enrolmentId={selectedEnrolmentId}
        open={Boolean(selectedEnrolmentId)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setSelectedEnrolmentId(null);
        }}
        onOpenMarking={(attemptId) => setMarkingAttemptId(attemptId)}
      />

      {/* Manual Marking Drawer */}
      <ManualMarkingDrawer
        attemptId={markingAttemptId}
        open={Boolean(markingAttemptId)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setMarkingAttemptId(null);
        }}
      />
    </div>
  );
}
