import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  GraduationCap,
  BookOpen,
  Users,
  Settings,
  ArrowRight,
  CheckCircle2,
  Clock,
  TrendingUp,
  ClipboardCheck,
  Award,
  Activity,
  Paperclip,
  Loader2,
  AlertCircle,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import ManualMarkingDrawer from '@/components/learning/ManualMarkingDrawer';
import { MARKING_STATUS_META, lmsApi } from '@/lib/lmsApi';

function formatDateTime(iso) {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ActivityRow({ item, onOpenAttempt }) {
  const isCompletion = item.type === 'completion';
  const isAssessment = item.type === 'assessment_submitted' || item.type === 'assessment_marked';

  return (
    <div
      className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 hover:bg-slate-50/70 transition-colors"
      data-testid={`overview-activity-${item.id}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <div
          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
            isCompletion
              ? 'bg-emerald-100 text-emerald-700'
              : isAssessment
                ? 'bg-amber-100 text-amber-700'
                : 'bg-blue-100 text-blue-700'
          }`}
        >
          {isCompletion ? (
            <Award className="w-4 h-4" />
          ) : isAssessment ? (
            <ClipboardCheck className="w-4 h-4" />
          ) : (
            <GraduationCap className="w-4 h-4" />
          )}
        </div>
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm text-slate-800 leading-snug">
            <Link
              to={`/members/${encodeURIComponent(item.member_id)}?tab=learning`}
              className="font-semibold text-slate-900 hover:text-primary hover:underline"
            >
              {item.learner_name}
            </Link>{' '}
            {isCompletion ? (
              <>
                completed{' '}
                <Link
                  to={`/learning/courses/${encodeURIComponent(item.course_id)}`}
                  className="font-medium text-slate-900 hover:underline"
                >
                  {item.course_title}
                </Link>
              </>
            ) : isAssessment ? (
              <>
                {item.type === 'assessment_marked' ? 'was marked on' : 'submitted'}{' '}
                <span className="font-medium text-slate-900">{item.assessment_title || 'Assessment'}</span>
                {item.course_title && (
                  <span className="text-slate-500"> in {item.course_title}</span>
                )}
              </>
            ) : (
              <>
                enrolled in{' '}
                <Link
                  to={`/learning/courses/${encodeURIComponent(item.course_id)}`}
                  className="font-medium text-slate-900 hover:underline"
                >
                  {item.course_title}
                </Link>
              </>
            )}
          </p>
          <p className="text-xs text-slate-500">
            {formatDateTime(item.occurred_at)}
            {isCompletion && item.cpd_points_awarded > 0 && (
              <span> • {item.cpd_points_awarded} CPD pts</span>
            )}
            {isAssessment && item.score_percent != null && (
              <span> • Score: {item.score_percent}%</span>
            )}
            {isAssessment && item.marked_by_name && (
              <span> • Marked by {item.marked_by_name}</span>
            )}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 pl-11 sm:pl-0">
        {isCompletion && (
          <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 text-xs">
            Completed
          </Badge>
        )}
        {item.type === 'enrolment' && (
          <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200 text-xs">
            Enrolled
          </Badge>
        )}
        {isAssessment && (
          <>
            <Badge
              variant="outline"
              className={`text-xs ${(MARKING_STATUS_META[item.status] || MARKING_STATUS_META.pending_marking).badgeClass}`}
            >
              {(MARKING_STATUS_META[item.status] || MARKING_STATUS_META.pending_marking).label}
            </Badge>
            {(item.status === 'pending_marking' || item.status === 'submitted') && onOpenAttempt && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => onOpenAttempt(item.attempt_id)}
              >
                Mark
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function LearningOverview() {
  const queryClient = useQueryClient();
  const [selectedAttemptId, setSelectedAttemptId] = useState(null);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['lms-overview'],
    queryFn: () => lmsApi.getOverview(),
  });

  const stats = data?.stats || {
    total_courses: 0,
    published_courses: 0,
    draft_courses: 0,
    archived_courses: 0,
    total_enrolments: 0,
    in_progress_enrolments: 0,
    completed_enrolments: 0,
    completion_rate_percent: 0,
    pending_marking_count: 0,
    cpd_points_awarded_total: 0,
  };
  const pendingMarking = data?.pending_marking || [];
  const recentActivity = data?.recent_activity || [];
  const canMark = data?.can_mark_assessments !== false;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6" data-testid="learning-overview-page">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <GraduationCap className="w-6 h-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Learning Overview</h1>
          </div>
          <p className="text-sm text-slate-600 mt-1">
            Monitor published courses, learner progress, completions, and assessments awaiting review.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild data-testid="button-overview-go-learners">
            <Link to="/learning/learners">
              <Users className="w-4 h-4 mr-1.5" />
              Learners
            </Link>
          </Button>
          <Button variant="outline" size="sm" asChild data-testid="button-overview-go-settings">
            <Link to="/learning/settings">
              <Settings className="w-4 h-4 mr-1.5" />
              Settings
            </Link>
          </Button>
          <Button size="sm" asChild data-testid="button-overview-go-courses">
            <Link to="/learning/courses">
              Manage Courses
              <ArrowRight className="w-4 h-4 ml-1.5" />
            </Link>
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 flex items-center justify-between gap-3 text-sm text-red-800"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error.message || 'Failed to load Learning Overview'}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => refetch()}>
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
            Retry
          </Button>
        </div>
      )}

      {/* KPI Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3" data-testid="learning-overview-stats">
        <Card className="border-slate-200">
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Published Courses</span>
              <BookOpen className="w-4 h-4 text-primary" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900" data-testid="stat-published-courses">
              {isLoading ? '—' : stats.published_courses}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {stats.draft_courses} draft • {stats.archived_courses} archived
            </p>
          </CardContent>
        </Card>

        <Card className="border-slate-200">
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Total Enrolments</span>
              <Users className="w-4 h-4 text-blue-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900" data-testid="stat-total-enrolments">
              {isLoading ? '—' : stats.total_enrolments}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">Across all courses</p>
          </CardContent>
        </Card>

        <Card className="border-slate-200">
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>In Progress</span>
              <Clock className="w-4 h-4 text-indigo-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900" data-testid="stat-in-progress">
              {isLoading ? '—' : stats.in_progress_enrolments}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">Active learners</p>
          </CardContent>
        </Card>

        <Card className="border-slate-200">
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Completions</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900" data-testid="stat-completions">
              {isLoading ? '—' : stats.completed_enrolments}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {stats.cpd_points_awarded_total > 0
                ? `${stats.cpd_points_awarded_total} CPD pts awarded`
                : 'Completed courses'}
            </p>
          </CardContent>
        </Card>

        <Card className="border-slate-200">
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Completion Rate</span>
              <TrendingUp className="w-4 h-4 text-teal-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900" data-testid="stat-completion-rate">
              {isLoading ? '—' : `${stats.completion_rate_percent}%`}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">Completed / enrolled</p>
          </CardContent>
        </Card>

        <Card className={stats.pending_marking_count > 0 ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200'}>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Awaiting Marking</span>
              <ClipboardCheck className={`w-4 h-4 ${stats.pending_marking_count > 0 ? 'text-amber-600' : 'text-slate-400'}`} />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900" data-testid="stat-pending-marking">
              {isLoading ? '—' : stats.pending_marking_count}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">Assessments to review</p>
          </CardContent>
        </Card>
      </div>

      {/* Main Content Grid: Assessments Awaiting Marking + Recent Learning Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Outstanding Assessments Requiring Marking */}
        <Card className="border-slate-200" data-testid="overview-pending-marking-card">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-primary" />
                  Assessments Awaiting Marking
                  {stats.pending_marking_count > 0 && (
                    <Badge className="bg-amber-100 text-amber-900 border-amber-200 hover:bg-amber-100">
                      {stats.pending_marking_count}
                    </Badge>
                  )}
                </CardTitle>
                <CardDescription className="mt-1">
                  Open a submission directly in the marking drawer to score and send feedback.
                </CardDescription>
              </div>
              {isFetching && !isLoading && (
                <Loader2 className="w-4 h-4 animate-spin text-slate-400 shrink-0" />
              )}
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading marking queue…
              </div>
            ) : !canMark ? (
              <div className="rounded-lg border border-dashed py-8 text-center space-y-2">
                <ShieldAlert className="w-6 h-6 text-slate-400 mx-auto" />
                <p className="text-sm font-medium text-slate-700">Assessment Marking Restricted</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Your role does not have permission to review and mark learner submissions.
                </p>
              </div>
            ) : pendingMarking.length === 0 ? (
              <div className="rounded-lg border border-dashed py-10 text-center space-y-2">
                <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto" />
                <p className="text-sm font-medium text-slate-700">All caught up</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  There are no written quiz answers or assignment submissions awaiting manual marking.
                </p>
              </div>
            ) : (
              <div className="divide-y rounded-lg border overflow-hidden bg-white">
                {pendingMarking.map((item) => (
                  <div
                    key={item.attempt_id}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                    data-testid={`overview-marking-row-${item.attempt_id}`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/members/${encodeURIComponent(item.member_id)}?tab=learning`}
                          className="text-sm font-semibold text-slate-900 hover:text-primary hover:underline truncate"
                        >
                          {item.learner_name}
                        </Link>
                        <Badge variant="secondary" className="text-[10px]">
                          {item.assessment_type === 'assignment' ? 'Assignment' : 'Quiz'} • #{item.attempt_number}
                        </Badge>
                        {item.attachment_count > 0 && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                            <Paperclip className="w-3 h-3" />
                            {item.attachment_count}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-700 truncate">
                        <span className="font-medium">{item.assessment_title}</span>
                        {item.course_title && <span className="text-slate-500"> — {item.course_title}</span>}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Submitted {formatDateTime(item.submitted_at)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 text-xs shrink-0"
                      onClick={() => setSelectedAttemptId(item.attempt_id)}
                      data-testid={`button-overview-mark-${item.attempt_id}`}
                    >
                      Review &amp; Mark
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Recent Learning Activity */}
        <Card className="border-slate-200" data-testid="overview-recent-activity-card">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <Activity className="w-4 h-4 text-primary" />
                  Recent Learning Activity
                </CardTitle>
                <CardDescription className="mt-1">
                  Latest enrolments, completions, and assessment submissions across all courses.
                </CardDescription>
              </div>
              <Button variant="ghost" size="sm" asChild className="text-xs">
                <Link to="/learning/learners">View all</Link>
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading recent activity…
              </div>
            ) : recentActivity.length === 0 ? (
              <div className="rounded-lg border border-dashed py-10 text-center space-y-2">
                <GraduationCap className="w-7 h-7 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">No learning activity yet</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Enrolments, assessment submissions, and course completions will appear here as learners participate.
                </p>
              </div>
            ) : (
              <div className="divide-y rounded-lg border overflow-hidden bg-white">
                {recentActivity.map((item) => (
                  <ActivityRow
                    key={item.id}
                    item={item}
                    onOpenAttempt={canMark ? setSelectedAttemptId : null}
                  />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Direct Manual Marking Drawer */}
      <ManualMarkingDrawer
        attemptId={selectedAttemptId}
        open={Boolean(selectedAttemptId)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setSelectedAttemptId(null);
        }}
        onMarked={() => {
          queryClient.invalidateQueries({ queryKey: ['lms-overview'] });
        }}
      />
    </div>
  );
}
