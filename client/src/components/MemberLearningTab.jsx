import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  GraduationCap,
  Award,
  CheckCircle2,
  Clock,
  FileText,
  ClipboardCheck,
  Loader2,
  AlertCircle,
  RefreshCw,
  ExternalLink,
} from 'lucide-react';
import { useDateFormat } from '@/hooks/useDateFormat';
import ManualMarkingDrawer from '@/components/learning/ManualMarkingDrawer';
import { MARKING_STATUS_META, lmsApi } from '@/lib/lmsApi';

const COMPLETION_STATUS_BADGE = {
  completed: { label: 'Completed', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  in_progress: { label: 'In Progress', className: 'bg-blue-50 text-blue-700 border-blue-200' },
  not_started: { label: 'Not Started', className: 'bg-slate-100 text-slate-700 border-slate-200' },
  expired: { label: 'Expired', className: 'bg-amber-50 text-amber-800 border-amber-200' },
  cancelled: { label: 'Cancelled', className: 'bg-slate-100 text-slate-500 border-slate-200' },
};

/**
 * Displays a member's LMS course enrolments, progress, completion dates,
 * assessment results, CPD awards, and certificates directly from LMS and CPD tables
 * without creating duplicate CRM records.
 */
export default function MemberLearningTab({ memberId, enabled = true, canMark = false }) {
  const { formatDate } = useDateFormat();
  const [markingAttemptId, setMarkingAttemptId] = useState(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['member-learning', memberId],
    queryFn: () => lmsApi.getMemberLearning(memberId),
    enabled: Boolean(memberId && enabled),
  });

  const summary = data?.summary || {
    total_enrolments: 0,
    in_progress_count: 0,
    completed_count: 0,
    pending_marking_count: 0,
    total_cpd_points: 0,
    certificates_count: 0,
  };
  const enrolments = data?.enrolments || [];

  const displayDate = (iso) => {
    if (!iso) return '—';
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '—';
    return formatDate(iso);
  };

  return (
    <div className="space-y-6" data-testid="member-learning-tab">
      {/* Summary Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <Card>
          <CardContent className="p-3.5">
            <p className="text-xs text-slate-500">Enrolled Courses</p>
            <p className="text-xl font-bold text-slate-900 mt-1" data-testid="member-learning-enrolled">
              {isLoading ? '—' : summary.total_enrolments}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-xs text-slate-500">In Progress</p>
            <p className="text-xl font-bold text-blue-700 mt-1">{isLoading ? '—' : summary.in_progress_count}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-xs text-slate-500">Completed</p>
            <p className="text-xl font-bold text-emerald-700 mt-1" data-testid="member-learning-completed">
              {isLoading ? '—' : summary.completed_count}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-xs text-slate-500">Learning CPD</p>
            <p className="text-xl font-bold text-slate-900 mt-1" data-testid="member-learning-cpd">
              {isLoading ? '—' : summary.total_cpd_points}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-xs text-slate-500">Certificates</p>
            <p className="text-xl font-bold text-slate-900 mt-1" data-testid="member-learning-certificates">
              {isLoading ? '—' : summary.certificates_count}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Course Enrolments & Assessment Results */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-blue-600" />
            Course Enrolments &amp; Results
          </CardTitle>
          <CardDescription>
            Live course progress, completions, assessment results, CPD awards, and issued certificates.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading learning history…
            </div>
          ) : error ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 p-4 flex items-center justify-between gap-3 text-sm text-red-700"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {error.message || 'Failed to load learning records'}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={() => refetch()}>
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                Retry
              </Button>
            </div>
          ) : enrolments.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8" data-testid="text-no-member-learning">
              No course enrolments recorded for this member.
            </p>
          ) : (
            <div className="space-y-4">
              {enrolments.map((item) => {
                const statusMeta =
                  COMPLETION_STATUS_BADGE[item.completion_status] || COMPLETION_STATUS_BADGE.not_started;
                return (
                  <div
                    key={item.enrolment_id}
                    className="rounded-lg border bg-white p-4 space-y-3"
                    data-testid={`member-enrolment-card-${item.enrolment_id}`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/learning/courses/${encodeURIComponent(item.course_id)}`}
                            className="font-semibold text-slate-900 hover:text-primary hover:underline inline-flex items-center gap-1"
                          >
                            {item.course_title}
                            <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                          </Link>
                          <Badge variant="outline" className={`text-xs ${statusMeta.className}`}>
                            {statusMeta.label}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            Enrolled: {displayDate(item.enrolled_at)}
                          </span>
                          {item.completed_at && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Completed: {displayDate(item.completed_at)}
                            </span>
                          )}
                          {item.cpd_points_awarded > 0 && (
                            <span className="inline-flex items-center gap-1 text-amber-800 font-medium">
                              <Award className="w-3.5 h-3.5 text-amber-600" />
                              {item.cpd_points_awarded} CPD pts
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {item.certificate_download_url && (
                          <Button variant="outline" size="sm" asChild className="h-8 text-xs">
                            <a
                              href={item.certificate_download_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-testid={`link-member-cert-${item.enrolment_id}`}
                            >
                              <FileText className="w-3.5 h-3.5 mr-1.5" />
                              Certificate
                              {item.certificate_number ? ` (#${item.certificate_number})` : ''}
                            </a>
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Progress bar */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs text-slate-600">
                        <span>Course Progress</span>
                        <span className="font-mono font-medium">{item.progress_percent}%</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            item.completion_status === 'completed' ? 'bg-emerald-500' : 'bg-primary'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, item.progress_percent))}%` }}
                        />
                      </div>
                    </div>

                    {/* Assessment Results */}
                    {Array.isArray(item.assessments) && item.assessments.length > 0 && (
                      <div className="pt-2 border-t space-y-2">
                        <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                          <ClipboardCheck className="w-3.5 h-3.5 text-slate-500" />
                          Assessment Results ({item.assessments.length})
                        </p>
                        <div className="divide-y rounded-md border bg-slate-50/50">
                          {item.assessments.map((att) => {
                            const attMeta =
                              MARKING_STATUS_META[att.status] || MARKING_STATUS_META.pending_marking;
                            const needsMarking =
                              att.status === 'pending_marking' || att.status === 'submitted';
                            return (
                              <div
                                key={att.attempt_id}
                                className="px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                                data-testid={`member-assessment-row-${att.attempt_id}`}
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium text-slate-900">
                                      {att.assessment_title}
                                    </span>
                                    <Badge variant="outline" className={`text-[10px] ${attMeta.badgeClass}`}>
                                      {attMeta.label}
                                    </Badge>
                                    <span className="text-slate-500">Attempt #{att.attempt_number}</span>
                                  </div>
                                  <p className="text-slate-500">
                                    {displayDate(att.marked_at || att.submitted_at)}
                                    {att.score_percent != null && (
                                      <span>
                                        {' '}• Score: {att.total_score}/{att.max_score} ({att.score_percent}%)
                                      </span>
                                    )}
                                    {att.marked_by_name && <span> • Marked by {att.marked_by_name}</span>}
                                  </p>
                                  {att.feedback && (
                                    <p className="text-slate-600 italic">&ldquo;{att.feedback}&rdquo;</p>
                                  )}
                                </div>
                                {canMark && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={needsMarking ? 'default' : 'outline'}
                                    className="h-7 text-xs shrink-0"
                                    onClick={() => setMarkingAttemptId(att.attempt_id)}
                                  >
                                    {needsMarking ? 'Review & Mark' : 'View Mark'}
                                  </Button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {canMark && (
        <ManualMarkingDrawer
          attemptId={markingAttemptId}
          open={Boolean(markingAttemptId)}
          onOpenChange={(isOpen) => {
            if (!isOpen) setMarkingAttemptId(null);
          }}
        />
      )}
    </div>
  );
}
