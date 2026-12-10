import React, { useEffect, useState } from 'react';
import DOMPurify from 'dompurify';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileUp,
  Loader2,
  Paperclip,
  RefreshCw,
  Send,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { lmsApi, MARKING_STATUS_META } from '@/lib/lmsApi';

/**
 * Interactive Quiz & Assignment taker inside the Course Player.
 * Supports all 6 question types, assignment text + protected file uploads,
 * score/feedback display, attempt history, and non-persisting Learner Preview mode.
 */
export default function LessonAssessmentPlayer({
  assessmentId,
  courseId,
  preview = false,
  onSubmitted,
}) {
  const [answers, setAnswers] = useState({});
  const [submissionText, setSubmissionText] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [uploadingKey, setUploadingKey] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [takingAttempt, setTakingAttempt] = useState(false);
  const [previewResult, setPreviewResult] = useState(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['lms-learner-assessment', assessmentId, preview],
    queryFn: () => lmsApi.getAssessment(assessmentId, { preview }),
    enabled: Boolean(assessmentId),
  });

  const assessment = data?.assessment || null;
  const questions = data?.questions || [];
  const latestAttempt = preview ? previewResult : data?.latest_attempt || null;
  const attempts = data?.attempts || [];
  const canAttempt = preview ? true : Boolean(data?.can_attempt);
  const isAssignment = assessment?.assessment_type === 'assignment';

  useEffect(() => {
    setAnswers({});
    setSubmissionText('');
    setAttachments([]);
    setPreviewResult(null);
    setTakingAttempt(false);
  }, [assessmentId]);

  // Show form automatically if no attempt exists yet and learner can attempt
  const showForm =
    takingAttempt ||
    (!latestAttempt && canAttempt) ||
    (latestAttempt?.status === 'resubmission_requested' && canAttempt);

  const handleFileUpload = async (file, targetKey) => {
    if (!file) return;
    if (preview) {
      toast.info('File upload is simulated in Learner Preview mode.');
      const fake = {
        storage_path: `preview/${file.name}`,
        bucket: 'private-uploads',
        file_name: file.name,
        file_size: file.size,
        mime_type: file.type,
      };
      if (targetKey === '__assignment__') {
        setAttachments((prev) => [...prev, fake]);
      } else {
        setAnswers((prev) => ({
          ...prev,
          [targetKey]: [...(Array.isArray(prev[targetKey]) ? prev[targetKey] : []), fake],
        }));
      }
      return;
    }

    setUploadingKey(targetKey);
    try {
      const uploaded = await lmsApi.uploadFile(file, 'lms-submission', courseId || assessmentId);
      const storagePath = uploaded.storage_path || uploaded.storagePath || uploaded.path || null;
      if (!storagePath) {
        throw new Error('Upload succeeded but did not return a valid storage path');
      }
      const entry = {
        storage_path: storagePath,
        bucket: uploaded.bucket || 'private-uploads',
        file_name: uploaded.file_name || uploaded.fileName || file.name,
        file_size: uploaded.file_size ?? uploaded.fileSize ?? file.size,
        mime_type: uploaded.mime_type || uploaded.mimeType || file.type,
      };
      if (targetKey === '__assignment__') {
        setAttachments((prev) => [...prev, entry]);
      } else {
        setAnswers((prev) => ({
          ...prev,
          [targetKey]: [...(Array.isArray(prev[targetKey]) ? prev[targetKey] : []), entry],
        }));
      }
      toast.success(`Uploaded ${file.name}`);
    } catch (err) {
      toast.error(err.message || 'File upload failed');
    } finally {
      setUploadingKey(null);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!assessment) return;

    if (preview) {
      setPreviewResult({
        attempt_number: 1,
        status: 'submitted',
        feedback: 'Preview submission simulated — no real attempt was recorded.',
        submitted_at: new Date().toISOString(),
      });
      setTakingAttempt(false);
      toast.info('Learner Preview: submission simulated without saving.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await lmsApi.submitAssessmentAttempt(assessmentId, {
        answers,
        question_order: data?.question_order || questions.map((q) => q.id),
        submission_text: submissionText,
        attachments,
      });
      setTakingAttempt(false);
      await refetch();
      onSubmitted?.(res);
      if (res?.attempt?.status === 'passed') {
        toast.success(`Passed! Score: ${res.attempt.score_percent ?? 100}%`);
      } else if (res?.attempt?.status === 'pending_marking') {
        toast.success('Submitted for marking. You will see your result once reviewed.');
      } else if (res?.attempt?.status === 'failed') {
        toast.error(`Score: ${res.attempt.score_percent ?? 0}%. Pass mark is ${assessment.passing_score_percent}%.`);
      } else {
        toast.success('Assessment submitted');
      }
    } catch (err) {
      toast.error(err.message || 'Failed to submit assessment');
    } finally {
      setSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="rounded-xl border bg-slate-50 p-6 flex items-center gap-2 text-sm text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading assessment…</span>
      </div>
    );
  }

  if (error || !assessment) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>{error?.message || 'Assessment is unavailable.'}</span>
      </div>
    );
  }

  const Icon = isAssignment ? FileUp : ClipboardCheck;
  const latestMeta = latestAttempt
    ? MARKING_STATUS_META[latestAttempt.status] || {
        label: latestAttempt.status,
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
      }
    : null;

  return (
    <section
      className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden"
      aria-label={assessment.title}
      data-testid={`lesson-assessment-${assessment.id}`}
    >
      {/* Header */}
      <div className="px-5 py-4 bg-slate-50 border-b flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
            <Icon className="w-4 h-4 text-primary" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="text-[11px] bg-white">
                {isAssignment ? 'Assignment' : 'Quiz'}
              </Badge>
              {assessment.is_required !== false && (
                <Badge variant="outline" className="text-[11px] bg-blue-50 text-blue-700 border-blue-200">
                  Required
                </Badge>
              )}
              {assessment.passing_score_percent != null && (
                <Badge variant="outline" className="text-[11px] bg-white">
                  Pass mark: {assessment.passing_score_percent}%
                </Badge>
              )}
              {assessment.max_attempts != null && (
                <Badge variant="outline" className="text-[11px] bg-white">
                  {data?.attempts_used || 0} / {assessment.max_attempts} attempts
                </Badge>
              )}
            </div>
            <h3 className="text-base font-semibold text-slate-900 mt-1">{assessment.title}</h3>
          </div>
        </div>

        {latestMeta && (
          <Badge variant="outline" className={latestMeta.badgeClass}>
            {latestAttempt.status === 'passed' && <CheckCircle2 className="w-3.5 h-3.5 mr-1" />}
            {latestAttempt.status === 'failed' && <XCircle className="w-3.5 h-3.5 mr-1" />}
            {(latestAttempt.status === 'pending_marking' || latestAttempt.status === 'submitted') && (
              <Clock className="w-3.5 h-3.5 mr-1" />
            )}
            {latestMeta.label}
            {latestAttempt.score_percent != null ? ` (${latestAttempt.score_percent}%)` : ''}
          </Badge>
        )}
      </div>

      <div className="p-5 space-y-5">
        {/* Instructions / description */}
        {isAssignment && (assessment.settings?.instructions || assessment.description) && (
          <div
            className="prose prose-sm max-w-none text-slate-700 rounded-lg border bg-slate-50/70 p-4"
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(assessment.settings?.instructions || assessment.description || ''),
            }}
          />
        )}
        {!isAssignment && assessment.description && (
          <p className="text-sm text-slate-600">{assessment.description}</p>
        )}

        {/* Latest Attempt Feedback Banner */}
        {latestAttempt && !takingAttempt && (
          <div
            className={`rounded-lg border p-4 space-y-2 ${
              latestAttempt.status === 'passed'
                ? 'bg-emerald-50/60 border-emerald-200'
                : latestAttempt.status === 'failed'
                  ? 'bg-red-50/60 border-red-200'
                  : 'bg-amber-50/60 border-amber-200'
            }`}
            data-testid="assessment-latest-result"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-slate-900">
                Attempt #{latestAttempt.attempt_number}: {latestMeta?.label}
                {latestAttempt.score_percent != null && (
                  <span className="ml-2 font-normal text-slate-700">
                    {latestAttempt.total_score != null && latestAttempt.max_score != null
                      ? `${latestAttempt.total_score} / ${latestAttempt.max_score} pts (${latestAttempt.score_percent}%)`
                      : `${latestAttempt.score_percent}%`}
                  </span>
                )}
              </div>
              {canAttempt && latestAttempt.status !== 'passed' && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setAnswers({});
                    setSubmissionText('');
                    setAttachments([]);
                    setTakingAttempt(true);
                  }}
                >
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                  {latestAttempt.status === 'resubmission_requested' ? 'Resubmit' : 'Try Again'}
                </Button>
              )}
            </div>

            {latestAttempt.feedback && (
              <div className="text-sm text-slate-700 bg-white/80 rounded border p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Marker Feedback
                  {latestAttempt.marked_by_name ? ` — ${latestAttempt.marked_by_name}` : ''}
                </p>
                <p className="whitespace-pre-wrap">{latestAttempt.feedback}</p>
              </div>
            )}

            {/* Question explanations if allowed */}
            {latestAttempt.question_feedback &&
              Object.keys(latestAttempt.question_feedback).length > 0 && (
                <div className="space-y-1.5 pt-2">
                  <p className="text-xs font-semibold text-slate-700">Question Review</p>
                  {questions.map((q, idx) => {
                    const mark = latestAttempt.question_marks?.[q.id];
                    const fb = latestAttempt.question_feedback?.[q.id];
                    if (!mark && !fb) return null;
                    return (
                      <div key={q.id} className="text-xs rounded bg-white border p-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-slate-900">
                            {idx + 1}. {q.prompt}
                          </span>
                          {mark?.is_correct === true && (
                            <span className="text-emerald-700 font-medium shrink-0">Correct</span>
                          )}
                          {mark?.is_correct === false && (
                            <span className="text-red-700 font-medium shrink-0">Incorrect</span>
                          )}
                        </div>
                        {fb?.explanation && <p className="text-slate-600">{fb.explanation}</p>}
                      </div>
                    );
                  })}
                </div>
              )}
          </div>
        )}

        {/* Interactive Form */}
        {showForm && (
          <form onSubmit={handleSubmit} className="space-y-5">
            {isAssignment && assessment.settings?.allow_text_response !== false && (
              <div className="space-y-2">
                <Label htmlFor={`assignment-text-${assessment.id}`}>Your Response</Label>
                <Textarea
                  id={`assignment-text-${assessment.id}`}
                  rows={5}
                  value={submissionText}
                  onChange={(e) => setSubmissionText(e.target.value)}
                  placeholder="Write your assignment response here…"
                />
              </div>
            )}

            {isAssignment && assessment.settings?.allow_file_upload !== false && (
              <div className="space-y-2">
                <Label>Attach Files</Label>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-2 px-3 py-2 rounded-md border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 cursor-pointer text-xs font-medium text-slate-700">
                    {uploadingKey === '__assignment__' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>Upload file</span>
                    <input
                      type="file"
                      className="sr-only"
                      disabled={uploadingKey !== null}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleFileUpload(f, '__assignment__');
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                {attachments.length > 0 && (
                  <ul className="space-y-1.5">
                    {attachments.map((att, idx) => (
                      <li
                        key={`${att.storage_path}-${idx}`}
                        className="flex items-center justify-between gap-2 text-xs rounded border bg-slate-50 px-3 py-1.5"
                      >
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <Paperclip className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate">{att.file_name}</span>
                        </span>
                        <button
                          type="button"
                          className="text-slate-400 hover:text-red-600"
                          aria-label={`Remove ${att.file_name}`}
                          onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {questions.map((q, idx) => (
              <fieldset key={q.id} className="rounded-lg border p-4 space-y-3 bg-slate-50/40">
                <legend className="text-sm font-medium text-slate-900 px-1">
                  {idx + 1}. {q.prompt}
                  {q.is_required !== false && <span className="text-red-500 ml-1">*</span>}
                  <span className="ml-2 text-xs font-normal text-slate-500">
                    ({q.points} pt{Number(q.points) === 1 ? '' : 's'})
                  </span>
                </legend>

                {q.question_type === 'multiple_choice' && (
                  <div className="space-y-2">
                    {(Array.isArray(q.options) ? q.options : []).map((opt) => (
                      <label
                        key={opt.id}
                        className={`flex items-center gap-2.5 rounded-md border p-2.5 text-sm cursor-pointer transition-colors ${
                          answers[q.id] === opt.id
                            ? 'border-primary bg-primary/5 text-slate-900'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`q-${q.id}`}
                          value={opt.id}
                          checked={answers[q.id] === opt.id}
                          onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: opt.id }))}
                          className="accent-primary"
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>
                )}

                {q.question_type === 'multi_select' && (
                  <div className="space-y-2">
                    {(Array.isArray(q.options) ? q.options : []).map((opt) => {
                      const current = Array.isArray(answers[q.id]) ? answers[q.id] : [];
                      const checked = current.includes(opt.id);
                      return (
                        <label
                          key={opt.id}
                          className={`flex items-center gap-2.5 rounded-md border p-2.5 text-sm cursor-pointer transition-colors ${
                            checked
                              ? 'border-primary bg-primary/5 text-slate-900'
                              : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = checked
                                ? current.filter((v) => v !== opt.id)
                                : [...current, opt.id];
                              setAnswers((prev) => ({ ...prev, [q.id]: next }));
                            }}
                            className="accent-primary"
                          />
                          <span>{opt.label}</span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {q.question_type === 'true_false' && (
                  <div className="flex items-center gap-3">
                    {[
                      { value: true, label: 'True' },
                      { value: false, label: 'False' },
                    ].map((opt) => (
                      <label
                        key={String(opt.value)}
                        className={`flex-1 flex items-center justify-center gap-2 rounded-md border p-2.5 text-sm cursor-pointer transition-colors ${
                          answers[q.id] === opt.value
                            ? 'border-primary bg-primary/5 font-medium text-slate-900'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`q-${q.id}`}
                          checked={answers[q.id] === opt.value}
                          onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: opt.value }))}
                          className="accent-primary"
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>
                )}

                {q.question_type === 'short_text' && (
                  <Input
                    value={answers[q.id] || ''}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    placeholder="Type your short answer…"
                  />
                )}

                {q.question_type === 'long_text' && (
                  <Textarea
                    rows={4}
                    value={answers[q.id] || ''}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    placeholder="Type your detailed answer…"
                  />
                )}

                {q.question_type === 'file_upload' && (
                  <div className="space-y-2">
                    {q.options?.instructions && (
                      <p className="text-xs text-slate-600">{q.options.instructions}</p>
                    )}
                    <label className="inline-flex items-center gap-2 px-3 py-2 rounded-md border border-dashed border-slate-300 bg-white hover:bg-slate-50 cursor-pointer text-xs font-medium text-slate-700">
                      {uploadingKey === q.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      <span>Upload file</span>
                      <input
                        type="file"
                        className="sr-only"
                        disabled={uploadingKey !== null}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleFileUpload(f, q.id);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {Array.isArray(answers[q.id]) && answers[q.id].length > 0 && (
                      <ul className="space-y-1">
                        {answers[q.id].map((att, fIdx) => (
                          <li
                            key={`${att.storage_path}-${fIdx}`}
                            className="flex items-center justify-between gap-2 text-xs rounded border bg-white px-2.5 py-1.5"
                          >
                            <span className="truncate">{att.file_name}</span>
                            <button
                              type="button"
                              className="text-slate-400 hover:text-red-600"
                              onClick={() =>
                                setAnswers((prev) => ({
                                  ...prev,
                                  [q.id]: (prev[q.id] || []).filter((_, i) => i !== fIdx),
                                }))
                              }
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </fieldset>
            ))}

            <div className="flex items-center justify-end gap-2 pt-2">
              {takingAttempt && latestAttempt && (
                <Button type="button" variant="ghost" onClick={() => setTakingAttempt(false)}>
                  Cancel
                </Button>
              )}
              <Button type="submit" disabled={submitting || uploadingKey !== null}>
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Submitting…
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4 mr-2" />
                    {preview
                      ? 'Simulate Submit (Preview)'
                      : isAssignment
                        ? 'Submit Assignment'
                        : 'Submit Quiz'}
                  </>
                )}
              </Button>
            </div>
          </form>
        )}

        {/* Attempt history summary */}
        {!preview && attempts.length > 1 && (
          <details className="text-xs text-slate-600 pt-2 border-t">
            <summary className="cursor-pointer font-medium text-slate-700">
              Previous attempts ({attempts.length})
            </summary>
            <div className="mt-2 space-y-1.5">
              {attempts.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center justify-between rounded border bg-slate-50 px-3 py-1.5"
                >
                  <span>
                    Attempt #{att.attempt_number} •{' '}
                    {att.submitted_at ? new Date(att.submitted_at).toLocaleDateString() : ''}
                  </span>
                  <span className="font-medium">
                    {MARKING_STATUS_META[att.status]?.label || att.status}
                    {att.score_percent != null ? ` (${att.score_percent}%)` : ''}
                  </span>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    </section>
  );
}
