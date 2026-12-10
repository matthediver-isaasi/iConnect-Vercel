import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  ClipboardCheck,
  Search,
  Paperclip,
  Loader2,
  CheckCircle2,
  FileCheck2,
  ShieldAlert,
} from 'lucide-react';
import ManualMarkingDrawer from '@/components/learning/ManualMarkingDrawer';
import { MARKING_STATUS_META, lmsApi } from '@/lib/lmsApi';

const STATUS_FILTERS = [
  { value: 'pending_marking', label: 'Pending Marking' },
  { value: 'resubmission_requested', label: 'Resubmission' },
  { value: 'passed', label: 'Passed' },
  { value: 'failed', label: 'Failed' },
  { value: 'all', label: 'All' },
];

/**
 * Reusable Manual Marking Queue panel.
 * Pass `courseId` to scope to a single course (Course Editor Learners tab),
 * or omit `courseId` for the tenant-wide queue (Learning Overview / Learners).
 */
export default function ManualMarkingPanel({
  courseId = null,
  title = 'Assessment Marking Queue',
  description = 'Review written answers and protected file submissions, assign scores and feedback, and approve or request resubmission.',
  compact = false,
}) {
  const [statusFilter, setStatusFilter] = useState('pending_marking');
  const [search, setSearch] = useState('');
  const [selectedAttemptId, setSelectedAttemptId] = useState(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['lms-marking-queue', courseId || 'tenant', statusFilter, search],
    queryFn: () =>
      lmsApi.listMarkingQueue({
        courseId: courseId || undefined,
        status: statusFilter,
        search: search.trim() || undefined,
      }),
    retry: (failureCount, err) => err?.status !== 403 && failureCount < 1,
  });

  if (error?.status === 403) {
    return (
      <Card className="border-slate-200 bg-slate-50/50" data-testid="marking-panel-no-permission">
        <CardContent className="py-8 text-center space-y-2">
          <ShieldAlert className="w-7 h-7 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-700">Assessment Marking Restricted</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Your role does not currently have the Assessment Marking permission enabled.
          </p>
        </CardContent>
      </Card>
    );
  }

  const items = data?.items || [];
  const counts = data?.counts || {
    pending_marking: 0,
    resubmission_requested: 0,
    passed: 0,
    failed: 0,
    total: 0,
  };

  return (
    <>
      <Card className="border-slate-200" data-testid="manual-marking-panel">
        <CardHeader className={compact ? 'pb-3' : undefined}>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-primary" />
                {title}
                {counts.pending_marking > 0 && (
                  <Badge className="bg-amber-100 text-amber-900 border-amber-200 hover:bg-amber-100">
                    {counts.pending_marking} pending
                  </Badge>
                )}
              </CardTitle>
              <CardDescription className="mt-1">{description}</CardDescription>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search learner or assessment…"
                className="pl-8 h-8 text-xs"
                data-testid="input-marking-search"
              />
            </div>
          </div>

          {/* Status Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5 pt-2">
            {STATUS_FILTERS.map((f) => {
              const count =
                f.value === 'all' ? counts.total : counts[f.value] ?? 0;
              const active = statusFilter === f.value;
              return (
                <Button
                  key={f.value}
                  type="button"
                  size="sm"
                  variant={active ? 'default' : 'outline'}
                  className="h-7 text-xs px-2.5"
                  onClick={() => setStatusFilter(f.value)}
                  data-testid={`filter-marking-${f.value}`}
                >
                  {f.label}
                  <span className={`ml-1.5 text-[11px] ${active ? 'opacity-90' : 'text-slate-400'}`}>
                    {count}
                  </span>
                </Button>
              );
            })}
          </div>
        </CardHeader>

        <CardContent>
          {isLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading marking queue…
            </div>
          ) : error ? (
            <div className="rounded-md border border-red-200 bg-red-50 p-4 text-xs text-red-700">
              {error.message || 'Failed to load assessment submissions'}
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-lg border border-dashed py-10 text-center space-y-2">
              {statusFilter === 'pending_marking' ? (
                <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto" />
              ) : (
                <FileCheck2 className="w-7 h-7 text-slate-300 mx-auto" />
              )}
              <p className="text-sm font-medium text-slate-700">
                {statusFilter === 'pending_marking'
                  ? 'No submissions awaiting manual marking'
                  : 'No submissions match this filter'}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {statusFilter === 'pending_marking'
                  ? 'Written answers and uploaded assignments from learners will appear here ready for review.'
                  : 'Try selecting another status filter or clearing your search.'}
              </p>
            </div>
          ) : (
            <div className="divide-y rounded-lg border overflow-hidden bg-white">
              {items.map((item) => {
                const statusMeta =
                  MARKING_STATUS_META[item.status] || MARKING_STATUS_META.pending_marking;
                return (
                  <div
                    key={item.attempt_id}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                    data-testid={`marking-row-${item.attempt_id}`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {item.learner_name}
                        </span>
                        <Badge variant="outline" className={`text-[10px] ${statusMeta.badgeClass}`}>
                          {statusMeta.label}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px]">
                          {item.assessment_type === 'assignment' ? 'Assignment' : 'Quiz'} • Attempt #{item.attempt_number}
                        </Badge>
                        {item.attachment_count > 0 && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                            <Paperclip className="w-3 h-3" />
                            {item.attachment_count} {item.attachment_count === 1 ? 'file' : 'files'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-700 truncate">
                        <span className="font-medium">{item.assessment_title}</span>
                        {!courseId && item.course_title && (
                          <span className="text-slate-500"> — {item.course_title}</span>
                        )}
                        {item.lesson_title && (
                          <span className="text-slate-400"> ({item.lesson_title})</span>
                        )}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Submitted{' '}
                        {item.submitted_at
                          ? new Date(item.submitted_at).toLocaleString()
                          : 'recently'}
                        {item.score_percent != null && (
                          <span>
                            {' '}
                            • Score: {item.total_score}/{item.max_score} ({item.score_percent}%)
                          </span>
                        )}
                        {item.marked_by_name && <span> • Marked by {item.marked_by_name}</span>}
                      </p>
                    </div>

                    <div className="shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant={item.status === 'pending_marking' ? 'default' : 'outline'}
                        className="h-8 text-xs"
                        onClick={() => setSelectedAttemptId(item.attempt_id)}
                        data-testid={`button-review-${item.attempt_id}`}
                      >
                        {item.status === 'pending_marking' ? 'Review & Mark' : 'View / Update Mark'}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <ManualMarkingDrawer
        attemptId={selectedAttemptId}
        open={Boolean(selectedAttemptId)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setSelectedAttemptId(null);
        }}
      />
    </>
  );
}
