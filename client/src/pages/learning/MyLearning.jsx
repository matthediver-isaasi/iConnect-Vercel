import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import {
  AlertCircle,
  Award,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  GraduationCap,
  Loader2,
  Play,
  Search,
  Sparkles,
} from 'lucide-react';
import { useLayoutContext } from '@/contexts/LayoutContext';
import { lmsApi, MARKING_STATUS_META } from '@/lib/lmsApi';

const STATUS_TABS = [
  { value: 'all', label: 'All' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'not_started', label: 'Not Started' },
  { value: 'completed', label: 'Completed' },
  { value: 'expired', label: 'Expired' },
];

const COURSE_ENROLMENT_STATUS_BADGE = {
  in_progress: 'bg-blue-50 text-blue-700 border-blue-200',
  not_started: 'bg-slate-100 text-slate-700 border-slate-200',
  completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  expired: 'bg-red-50 text-red-700 border-red-200',
};

const COURSE_ENROLMENT_STATUS_LABEL = {
  in_progress: 'In Progress',
  not_started: 'Not Started',
  completed: 'Completed',
  expired: 'Access Expired',
};

export default function MyLearning() {
  const { authResolved, sessionValidated, memberInfo } = useLayoutContext();
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const ready = Boolean(authResolved && sessionValidated && memberInfo?.id);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['lms-my-learning', memberInfo?.id, statusFilter, search],
    queryFn: () => lmsApi.getMyLearning({ status: statusFilter, search: search.trim() }),
    enabled: ready,
  });

  const title = data?.my_learning_title || 'My Learning';
  const continueLearning = data?.continue_learning || null;
  const summary = data?.summary || { total: 0, in_progress: 0, not_started: 0, completed: 0, expired: 0 };
  const courses = data?.courses || [];

  if (!authResolved || (ready && isLoading)) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm">Loading your learning…</span>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6" data-testid="my-learning-page">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
            <GraduationCap className="w-4 h-4" />
            <span>Learner Dashboard</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">{title}</h1>
          <p className="text-sm text-slate-600">
            Resume your courses, track assessment results and feedback, and download earned certificates.
          </p>
        </div>

        <Button variant="outline" asChild>
          <Link to="/courses">
            <BookOpen className="w-4 h-4 mr-2" />
            Browse Course Catalogue
          </Link>
        </Button>
      </div>

      {/* Prominent Continue Learning Banner */}
      {continueLearning && (
        <Card
          className="overflow-hidden border-primary/20 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white shadow-md"
          data-testid="continue-learning-card"
        >
          <CardContent className="p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="flex items-start gap-4 min-w-0 flex-1">
              {continueLearning.banner_image_url ? (
                <img
                  src={continueLearning.banner_image_url}
                  alt={continueLearning.title}
                  className="hidden sm:block w-28 h-20 rounded-lg object-cover border border-white/15 shrink-0"
                />
              ) : (
                <div className="hidden sm:flex w-28 h-20 rounded-lg bg-white/10 items-center justify-center shrink-0">
                  <GraduationCap className="w-8 h-8 text-white/60" />
                </div>
              )}
              <div className="space-y-2 min-w-0 flex-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Continue where you left off</span>
                </div>
                <h2 className="text-lg sm:text-xl font-bold text-white truncate">
                  {continueLearning.title}
                </h2>
                {continueLearning.resume_target?.lesson_title && (
                  <p className="text-xs text-slate-300 truncate">
                    {continueLearning.resume_target.module_title
                      ? `${continueLearning.resume_target.module_title} • `
                      : ''}
                    {continueLearning.resume_target.lesson_title}
                  </p>
                )}
                <div className="max-w-sm space-y-1 pt-1">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>
                      {continueLearning.completed_lessons_count} of {continueLearning.total_lessons_count}{' '}
                      lessons completed
                    </span>
                    <span className="font-semibold text-white">
                      {Math.round(continueLearning.progress_percent)}%
                    </span>
                  </div>
                  <Progress
                    value={continueLearning.progress_percent}
                    className="h-2 bg-white/20"
                  />
                </div>
              </div>
            </div>

            <Button
              size="lg"
              className="bg-white text-slate-900 hover:bg-slate-100 shrink-0 w-full md:w-auto"
              asChild
              data-testid="button-continue-learning-hero"
            >
              <Link to={continueLearning.resume_target?.player_url || `/my-learning/courses/${continueLearning.course_id}`}>
                <Play className="w-4 h-4 mr-2 fill-current" />
                Continue Learning
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Enrolled', value: summary.total },
          { label: 'In Progress', value: summary.in_progress },
          { label: 'Completed', value: summary.completed },
          { label: 'Not Started', value: summary.not_started },
        ].map((stat) => (
          <Card key={stat.label} className="border-slate-200">
            <CardContent className="p-4">
              <p className="text-xs text-slate-500">{stat.label}</p>
              <p className="text-2xl font-bold text-slate-900 mt-0.5">{stat.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Filter Tabs & Search */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between bg-white rounded-xl border p-3.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter courses by status">
          {STATUS_TABS.map((tab) => {
            const active = statusFilter === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(tab.value)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                  active
                    ? 'bg-primary text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="relative flex-1 max-w-xs">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter your courses…"
            className="pl-9"
            aria-label="Filter your courses"
          />
        </div>
      </div>

      {/* Course List */}
      {error ? (
        <Card className="border-red-200 bg-red-50/50">
          <CardContent className="py-10 text-center space-y-3">
            <p className="text-sm font-medium text-red-900">
              {error.message || 'Unable to load your enrolled courses.'}
            </p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : courses.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center space-y-3">
            <GraduationCap className="w-10 h-10 text-slate-300 mx-auto" />
            <h2 className="text-base font-semibold text-slate-900">
              {summary.total === 0 ? 'You have not enrolled in any courses yet' : 'No courses match this filter'}
            </h2>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              {summary.total === 0
                ? 'Explore the Course Catalogue to find courses, earn CPD credits, and track your learning progress.'
                : 'Try switching to All courses or clearing your search.'}
            </p>
            {summary.total === 0 ? (
              <Button asChild>
                <Link to="/courses">Explore Course Catalogue</Link>
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setStatusFilter('all');
                  setSearch('');
                }}
              >
                Show all courses
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {courses.map((item) => {
            const playerUrl =
              item.resume_target?.player_url || `/my-learning/courses/${item.course_id}`;
            const statusClass =
              COURSE_ENROLMENT_STATUS_BADGE[item.status] || COURSE_ENROLMENT_STATUS_BADGE.not_started;
            const statusLabel = COURSE_ENROLMENT_STATUS_LABEL[item.status] || item.status;

            return (
              <Card
                key={item.enrolment_id}
                className="overflow-hidden border-slate-200 hover:shadow-sm transition-shadow"
                data-testid={`my-learning-course-${item.course_id}`}
              >
                <CardContent className="p-5 space-y-4">
                  <div className="flex flex-col md:flex-row gap-5">
                    {/* Thumbnail */}
                    <div className="w-full md:w-48 aspect-[16/10] rounded-lg overflow-hidden bg-slate-100 shrink-0">
                      {item.banner_image_url ? (
                        <img
                          src={item.banner_image_url}
                          alt={item.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-slate-700 to-slate-500 flex items-center justify-center">
                          <GraduationCap className="w-8 h-8 text-white/40" />
                        </div>
                      )}
                    </div>

                    {/* Main Details */}
                    <div className="flex-1 min-w-0 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="outline" className={statusClass}>
                              {item.status === 'completed' && (
                                <CheckCircle2 className="w-3 h-3 mr-1" />
                              )}
                              {statusLabel}
                            </Badge>
                            {item.category && (
                              <Badge variant="outline" className="text-xs bg-slate-50">
                                {item.category}
                              </Badge>
                            )}
                            {item.cpd_points != null && item.cpd_points > 0 && (
                              <Badge
                                variant="outline"
                                className="text-xs bg-amber-50 text-amber-800 border-amber-200"
                              >
                                <Award className="w-3 h-3 mr-1" />
                                {item.cpd_points} CPD
                              </Badge>
                            )}
                          </div>
                          <h3 className="text-lg font-semibold text-slate-900 truncate">
                            {item.title}
                          </h3>
                        </div>

                        {/* Primary Action */}
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {item.certificate?.certificate_url && (
                            <Button size="sm" variant="outline" asChild>
                              <a
                                href={item.certificate.certificate_url}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <Download className="w-3.5 h-3.5 mr-1.5" />
                                Certificate
                              </a>
                            </Button>
                          )}
                          {!item.access_expired && (
                            <Button size="sm" asChild>
                              <Link to={playerUrl}>
                                <Play className="w-3.5 h-3.5 mr-1.5" />
                                {item.status === 'completed'
                                  ? 'Review Course'
                                  : item.status === 'in_progress'
                                    ? 'Continue Learning'
                                    : 'Start Course'}
                              </Link>
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Progress Bar */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs text-slate-600">
                          <span>
                            {item.completed_lessons_count} of {item.total_lessons_count} lessons completed
                          </span>
                          <span className="font-semibold text-slate-900">
                            {Math.round(item.progress_percent)}%
                          </span>
                        </div>
                        <Progress value={item.progress_percent} className="h-2" />
                      </div>

                      {/* Meta Row: Upcoming drip release, Expiry, Completion date */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
                        {item.next_drip_release && (
                          <span className="inline-flex items-center gap-1 text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-md px-2 py-0.5">
                            <CalendarClock className="w-3.5 h-3.5" />
                            Next release: {item.next_drip_release.title} on{' '}
                            {new Date(item.next_drip_release.unlock_at).toLocaleDateString()}
                          </span>
                        )}
                        {item.expires_at && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 border ${
                              item.access_expired
                                ? 'bg-red-50 text-red-700 border-red-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            <Clock className="w-3.5 h-3.5" />
                            {item.access_expired ? 'Access expired' : 'Access expires'}{' '}
                            {new Date(item.expires_at).toLocaleDateString()}
                          </span>
                        )}
                        {item.completed_at && (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Completed {new Date(item.completed_at).toLocaleDateString()}
                          </span>
                        )}
                        {item.certificate?.certificate_number && (
                          <span className="inline-flex items-center gap-1 text-slate-600">
                            <Award className="w-3.5 h-3.5 text-amber-600" />
                            Certificate #{item.certificate.certificate_number}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Assessment Results & Feedback */}
                  {Array.isArray(item.assessment_results) && item.assessment_results.length > 0 && (
                    <div className="border-t pt-3 space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                        <ClipboardCheck className="w-3.5 h-3.5" />
                        Assessment Results & Feedback
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {item.assessment_results.map((res) => {
                          const meta = MARKING_STATUS_META[res.status] || {
                            label: res.status,
                            badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
                          };
                          return (
                            <div
                              key={res.assessment_id}
                              className="rounded-lg border bg-slate-50/70 p-3 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-slate-900 truncate">
                                  {res.title}
                                </span>
                                <Badge variant="outline" className={`text-[11px] ${meta.badgeClass}`}>
                                  {meta.label}
                                  {res.score_percent != null ? ` (${res.score_percent}%)` : ''}
                                </Badge>
                              </div>
                              {res.feedback && (
                                <p className="text-xs text-slate-600 line-clamp-2">
                                  <span className="font-medium text-slate-700">Feedback: </span>
                                  {res.feedback}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {item.access_expired && (
                    <div className="rounded-lg border border-red-200 bg-red-50/70 px-3.5 py-2.5 text-xs text-red-800 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>
                        Your access window for this course has ended. Contact an administrator if you need an extension.
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
