import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  CheckCircle2,
  XCircle,
  RotateCcw,
  Download,
  FileText,
  Loader2,
  User,
  Clock,
  History,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { ASSESSMENT_QUESTION_TYPES, MARKING_STATUS_META, lmsApi } from '@/lib/lmsApi';

const OBJECTIVE_TYPES = new Set(['multiple_choice', 'multi_select', 'true_false']);

function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatAnswerDisplay(question, rawAnswer) {
  if (rawAnswer === null || rawAnswer === undefined || rawAnswer === '') {
    return 'No answer submitted';
  }
  if (question.question_type === 'true_false') {
    return rawAnswer === true || rawAnswer === 'true' ? 'True' : 'False';
  }
  if (question.question_type === 'multiple_choice') {
    const opts = Array.isArray(question.options) ? question.options : [];
    const found = opts.find((o) => o.id === rawAnswer);
    return found ? found.label : String(rawAnswer);
  }
  if (question.question_type === 'multi_select') {
    const opts = Array.isArray(question.options) ? question.options : [];
    const selected = Array.isArray(rawAnswer) ? rawAnswer : [];
    if (selected.length === 0) return 'No options selected';
    return selected
      .map((id) => opts.find((o) => o.id === id)?.label || id)
      .join(', ');
  }
  if (typeof rawAnswer === 'string') return rawAnswer;
  return JSON.stringify(rawAnswer);
}

/**
 * Slide-over manual marking drawer for reviewing a learner's assessment or
 * assignment attempt, downloading protected attachments, assigning manual
 * scores/feedback, and approving or requesting resubmission.
 */
export default function ManualMarkingDrawer({ attemptId, open, onOpenChange, onMarked }) {
  const queryClient = useQueryClient();
  const [questionMarks, setQuestionMarks] = useState({});
  const [directManualScore, setDirectManualScore] = useState('');
  const [feedback, setFeedback] = useState('');
  const [downloadingPath, setDownloadingPath] = useState(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['lms-marking-detail', attemptId],
    queryFn: () => lmsApi.getMarkingSubmission(attemptId),
    enabled: Boolean(open && attemptId),
  });

  const submission = data?.submission || null;

  useEffect(() => {
    if (!submission) return;
    const initMarks = {};
    for (const q of submission.questions || []) {
      const existing = submission.question_marks?.[q.id] || {};
      initMarks[q.id] = {
        score: existing.score !== null && existing.score !== undefined ? String(existing.score) : '',
        feedback: existing.feedback || '',
      };
    }
    setQuestionMarks(initMarks);
    setDirectManualScore(
      submission.manual_score !== null && submission.manual_score !== undefined
        ? String(submission.manual_score)
        : ''
    );
    setFeedback(submission.feedback || '');
  }, [submission?.attempt_id, submission?.marked_at]);

  const liveTotals = useMemo(() => {
    if (!submission) return { auto: 0, manual: 0, total: 0, max: 0, percent: 0 };
    const questions = submission.questions || [];
    if (submission.assessment_type === 'assignment' && questions.length === 0) {
      const max = Number(submission.max_score ?? submission.settings?.max_score ?? 100);
      const manual = Number(directManualScore) || 0;
      const pct = max > 0 ? Math.min(100, Math.max(0, Math.round((manual / max) * 10000) / 100)) : 0;
      return { auto: 0, manual, total: manual, max, percent: pct };
    }
    let auto = 0;
    let manual = 0;
    let max = 0;
    for (const q of questions) {
      const pts = Number(q.points ?? 1);
      max += pts;
      if (OBJECTIVE_TYPES.has(q.question_type)) {
        auto += Number(submission.question_marks?.[q.id]?.score ?? 0);
      } else {
        manual += Number(questionMarks[q.id]?.score) || 0;
      }
    }
    const total = Math.round((auto + manual) * 100) / 100;
    const pct = max > 0 ? Math.min(100, Math.max(0, Math.round((total / max) * 10000) / 100)) : 100;
    return { auto, manual, total, max, percent: pct };
  }, [submission, questionMarks, directManualScore]);

  const gradeMutation = useMutation({
    mutationFn: async (decision) => {
      const payload = {
        decision,
        feedback,
      };
      if ((submission?.questions || []).length > 0) {
        const marksPayload = {};
        for (const q of submission.questions) {
          if (!OBJECTIVE_TYPES.has(q.question_type)) {
            const entry = questionMarks[q.id] || {};
            marksPayload[q.id] = {
              score: entry.score === '' ? 0 : Number(entry.score),
              feedback: entry.feedback || '',
            };
          }
        }
        payload.question_marks = marksPayload;
      } else if (directManualScore !== '') {
        payload.manual_score = Number(directManualScore);
      }
      return lmsApi.gradeMarkingSubmission(attemptId, payload);
    },
    onSuccess: (res, decision) => {
      queryClient.invalidateQueries({ queryKey: ['lms-marking-queue'] });
      queryClient.invalidateQueries({ queryKey: ['lms-overview'] });
      queryClient.invalidateQueries({ queryKey: ['lms-learners'] });
      queryClient.invalidateQueries({ queryKey: ['lms-learner-detail'] });
      queryClient.invalidateQueries({ queryKey: ['member-learning'] });
      queryClient.setQueryData(['lms-marking-detail', attemptId], res);
      const label =
        decision === 'passed'
          ? 'Submission approved as Passed'
          : decision === 'resubmission_requested'
            ? 'Returned for resubmission'
            : 'Submission marked as Failed';
      toast.success(label);
      onMarked?.(res.submission);
      onOpenChange(false);
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to save marking decision');
    },
  });

  const handleDownloadAttachment = async (att) => {
    if (!att?.storage_path || !attemptId) return;
    setDownloadingPath(att.storage_path);
    try {
      const res = await lmsApi.getMarkingAttachmentDownloadUrl(attemptId, att.storage_path);
      if (res.signedUrl) {
        window.open(res.signedUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      toast.error(err.message || 'Failed to generate download link');
    } finally {
      setDownloadingPath(null);
    }
  };

  const statusMeta = MARKING_STATUS_META[submission?.status] || MARKING_STATUS_META.pending_marking;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-2xl p-0 flex flex-col"
        data-testid="manual-marking-drawer"
      >
        <SheetHeader className="px-6 py-4 border-b bg-slate-50/70 shrink-0">
          <div className="flex items-start justify-between gap-3 pr-6">
            <div className="min-w-0">
              <SheetTitle className="text-base truncate">
                {submission?.assessment_title || 'Review Submission'}
              </SheetTitle>
              <SheetDescription className="text-xs mt-0.5 truncate">
                {submission
                  ? `${submission.course_title}${submission.lesson_title ? ` • ${submission.lesson_title}` : ''} • Attempt #${submission.attempt_number}`
                  : 'Inspect learner answers and attachments'}
              </SheetDescription>
            </div>
            {submission && (
              <Badge variant="outline" className={`${statusMeta.badgeClass} shrink-0`}>
                {statusMeta.label}
              </Badge>
            )}
          </div>
        </SheetHeader>

        {isLoading ? (
          <div className="flex-1 flex items-center justify-center gap-2 text-slate-500 text-sm">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading submission…
          </div>
        ) : error || !submission ? (
          <div className="p-6 text-sm text-red-600">
            {error?.message || 'Unable to load submission details.'}
          </div>
        ) : (
          <>
            <ScrollArea className="flex-1 px-6 py-4">
              <div className="space-y-5 pb-4">
                {/* Learner & Score Summary */}
                <div className="rounded-lg border bg-slate-50/60 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                      <User className="w-4 h-4 text-primary" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{submission.learner_name}</p>
                      {submission.learner_email && (
                        <p className="text-slate-500 truncate">{submission.learner_email}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {submission.submitted_at
                        ? new Date(submission.submitted_at).toLocaleString()
                        : 'Submitted'}
                    </span>
                    <Badge variant="outline" className="bg-white font-semibold">
                      Score: {liveTotals.total} / {liveTotals.max} ({liveTotals.percent}%)
                    </Badge>
                    {submission.passing_score_percent != null && (
                      <span className="text-[11px] text-slate-500">
                        Pass: {submission.passing_score_percent}%
                      </span>
                    )}
                  </div>
                </div>

                {/* Assignment Written Response & Attachments (if present) */}
                {(submission.assessment_type === 'assignment' ||
                  submission.submission_text ||
                  (submission.attachments || []).some((a) => !a.question_id)) && (
                  <div className="rounded-lg border bg-white p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                        Assignment Submission
                      </h3>
                      <Badge variant="outline" className="text-[11px] bg-slate-50">
                        <ShieldCheck className="w-3 h-3 mr-1 text-emerald-600" />
                        Protected
                      </Badge>
                    </div>

                    {submission.submission_text ? (
                      <div className="rounded-md border bg-slate-50 p-3 text-sm text-slate-800 whitespace-pre-wrap">
                        {submission.submission_text}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 italic">No written assignment text entered.</p>
                    )}

                    {(submission.attachments || []).filter((a) => !a.question_id).length > 0 && (
                      <div className="space-y-1.5">
                        <Label className="text-xs text-slate-600">Uploaded Files</Label>
                        <div className="space-y-1.5">
                          {(submission.attachments || [])
                            .filter((a) => !a.question_id)
                            .map((att) => (
                              <div
                                key={att.storage_path}
                                className="flex items-center justify-between gap-2 rounded-md border bg-slate-50/70 px-3 py-2 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <FileText className="w-4 h-4 text-primary shrink-0" />
                                  <div className="min-w-0">
                                    <p className="font-medium text-slate-900 truncate">{att.file_name}</p>
                                    {att.file_size && (
                                      <p className="text-[11px] text-slate-500">
                                        {formatFileSize(att.file_size)}
                                      </p>
                                    )}
                                  </div>
                                </div>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-xs shrink-0"
                                  disabled={downloadingPath === att.storage_path}
                                  onClick={() => handleDownloadAttachment(att)}
                                  data-testid="button-download-submission-file"
                                >
                                  {downloadingPath === att.storage_path ? (
                                    <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5 mr-1" />
                                  )}
                                  Download
                                </Button>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}

                    {/* Direct score input when assignment has no individual questions */}
                    {(submission.questions || []).length === 0 && (
                      <div className="pt-2 border-t flex items-center gap-3">
                        <Label htmlFor="direct-assignment-score" className="text-xs font-medium">
                          Assigned Score
                        </Label>
                        <Input
                          id="direct-assignment-score"
                          type="number"
                          min={0}
                          max={submission.max_score || 100}
                          step="0.5"
                          value={directManualScore}
                          onChange={(e) => setDirectManualScore(e.target.value)}
                          placeholder="0"
                          className="h-8 w-24 text-xs"
                          data-testid="input-assignment-score"
                        />
                        <span className="text-xs text-slate-500">
                          / {submission.max_score || 100} pts
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Per-Question Review & Manual Scoring */}
                {(submission.questions || []).length > 0 && (
                  <div className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Questions &amp; Responses ({submission.questions.length})
                    </h3>
                    {submission.questions.map((q, idx) => {
                      const isObjective = OBJECTIVE_TYPES.has(q.question_type);
                      const existingMark = submission.question_marks?.[q.id] || {};
                      const learnerAns = submission.answers?.[q.id];
                      const qAttachments = (submission.attachments || []).filter(
                        (a) => a.question_id === q.id
                      );
                      const typeLabel =
                        ASSESSMENT_QUESTION_TYPES.find((t) => t.value === q.question_type)?.label ||
                        q.question_type;

                      return (
                        <div
                          key={q.id}
                          className="rounded-lg border bg-white p-3.5 space-y-2.5"
                          data-testid={`marking-question-${idx}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap mb-1">
                                <Badge variant="outline" className="text-[10px]">
                                  Q{idx + 1} • {typeLabel}
                                </Badge>
                                {isObjective ? (
                                  <Badge
                                    variant="outline"
                                    className={
                                      existingMark.is_correct
                                        ? 'text-[10px] bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : 'text-[10px] bg-red-50 text-red-700 border-red-200'
                                    }
                                  >
                                    {existingMark.is_correct ? 'Auto-marked: Correct' : 'Auto-marked: Incorrect'} (
                                    {existingMark.score ?? 0}/{q.points})
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] bg-amber-50 text-amber-800 border-amber-200"
                                  >
                                    Manual Marking (Max {q.points} pts)
                                  </Badge>
                                )}
                              </div>
                              <p className="text-sm font-medium text-slate-900">{q.prompt}</p>
                            </div>
                          </div>

                          {q.question_type === 'file_upload' ? (
                            <div className="space-y-1.5">
                              {qAttachments.length === 0 ? (
                                <p className="text-xs text-slate-500 italic">No files uploaded.</p>
                              ) : (
                                qAttachments.map((att) => (
                                  <div
                                    key={att.storage_path}
                                    className="flex items-center justify-between gap-2 rounded-md border bg-slate-50 px-3 py-2 text-xs"
                                  >
                                    <span className="truncate flex items-center gap-2 font-medium text-slate-800">
                                      <FileText className="w-3.5 h-3.5 text-primary shrink-0" />
                                      <span className="truncate">{att.file_name}</span>
                                    </span>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      className="h-7 text-xs shrink-0"
                                      disabled={downloadingPath === att.storage_path}
                                      onClick={() => handleDownloadAttachment(att)}
                                    >
                                      {downloadingPath === att.storage_path ? (
                                        <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                                      ) : (
                                        <Download className="w-3 h-3 mr-1" />
                                      )}
                                      Download
                                    </Button>
                                  </div>
                                ))
                              )}
                            </div>
                          ) : (
                            <div className="rounded-md bg-slate-50 border px-3 py-2 text-xs text-slate-800 whitespace-pre-wrap">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block mb-0.5">
                                Learner Answer
                              </span>
                              {formatAnswerDisplay(q, learnerAns)}
                            </div>
                          )}

                          {!isObjective && (
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-1">
                              <div className="sm:col-span-4 space-y-1">
                                <Label className="text-[11px] text-slate-600">
                                  Score (0 – {q.points})
                                </Label>
                                <Input
                                  type="number"
                                  min={0}
                                  max={q.points}
                                  step="0.5"
                                  value={questionMarks[q.id]?.score ?? ''}
                                  onChange={(e) =>
                                    setQuestionMarks((prev) => ({
                                      ...prev,
                                      [q.id]: { ...(prev[q.id] || {}), score: e.target.value },
                                    }))
                                  }
                                  placeholder="0"
                                  className="h-8 text-xs"
                                  data-testid={`input-manual-score-${idx}`}
                                />
                              </div>
                              <div className="sm:col-span-8 space-y-1">
                                <Label className="text-[11px] text-slate-600">
                                  Question Feedback (optional)
                                </Label>
                                <Input
                                  value={questionMarks[q.id]?.feedback ?? ''}
                                  onChange={(e) =>
                                    setQuestionMarks((prev) => ({
                                      ...prev,
                                      [q.id]: { ...(prev[q.id] || {}), feedback: e.target.value },
                                    }))
                                  }
                                  placeholder="Specific feedback on this answer…"
                                  className="h-8 text-xs"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Overall Feedback */}
                <div className="space-y-1.5">
                  <Label htmlFor="overall-marker-feedback" className="text-xs font-semibold text-slate-800">
                    Overall Marker Feedback
                  </Label>
                  <Textarea
                    id="overall-marker-feedback"
                    rows={3}
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                    placeholder="Provide clear, constructive feedback for the learner (shown alongside their result)…"
                    className="text-xs"
                    data-testid="input-overall-feedback"
                  />
                </div>

                {/* Attempt History */}
                {(submission.attempt_history || []).length > 1 && (
                  <div className="rounded-lg border bg-slate-50/60 p-3 space-y-2">
                    <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-slate-500" />
                      Learner Attempt History ({submission.attempt_history.length})
                    </p>
                    <div className="space-y-1.5">
                      {submission.attempt_history.map((h) => {
                        const hm = MARKING_STATUS_META[h.status] || MARKING_STATUS_META.pending_marking;
                        return (
                          <div
                            key={h.id}
                            className="flex items-center justify-between text-xs bg-white rounded border px-2.5 py-1.5"
                          >
                            <span className="font-medium text-slate-800">
                              Attempt #{h.attempt_number}
                              {h.id === submission.attempt_id ? ' (Current)' : ''}
                            </span>
                            <div className="flex items-center gap-2">
                              {h.score_percent != null && (
                                <span className="text-slate-600">{h.score_percent}%</span>
                              )}
                              <Badge variant="outline" className={`text-[10px] ${hm.badgeClass}`}>
                                {hm.label}
                              </Badge>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </ScrollArea>

            {/* Sticky Decision Footer */}
            <div className="border-t bg-white px-6 py-3.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="text-xs text-slate-600">
                Total:{' '}
                <strong className="text-slate-900">
                  {liveTotals.total} / {liveTotals.max} ({liveTotals.percent}%)
                </strong>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-red-700 border-red-200 hover:bg-red-50"
                  disabled={gradeMutation.isPending}
                  onClick={() => gradeMutation.mutate('failed')}
                  data-testid="button-mark-failed"
                >
                  <XCircle className="w-3.5 h-3.5 mr-1" />
                  Mark Failed
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-amber-800 border-amber-200 hover:bg-amber-50"
                  disabled={gradeMutation.isPending}
                  onClick={() => gradeMutation.mutate('resubmission_requested')}
                  data-testid="button-request-resubmission"
                >
                  <RotateCcw className="w-3.5 h-3.5 mr-1" />
                  Request Resubmission
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  disabled={gradeMutation.isPending}
                  onClick={() => gradeMutation.mutate('passed')}
                  data-testid="button-mark-passed"
                >
                  {gradeMutation.isPending ? (
                    <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                  )}
                  Approve &amp; Pass
                </Button>
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
