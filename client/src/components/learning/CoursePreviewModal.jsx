import React, { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Clock,
  BookOpen,
  Layers,
  Lock,
  CheckCircle2,
  FileText,
  Download,
  ExternalLink,
  Calendar,
  Volume2,
  User,
  Loader2,
  Eye,
  ClipboardCheck,
  FileUp,
} from 'lucide-react';
import SecureVideoPlayer from '@/components/video/SecureVideoPlayer';
import {
  ASSESSMENT_QUESTION_TYPES,
  COURSE_STATUS_META,
  formatAvailabilityLabel,
  formatDurationMinutes,
  lmsApi,
} from '@/lib/lmsApi';

function PreviewBlock({ block }) {
  const content = block?.content || {};

  if (block.block_type === 'rich_text') {
    const cleanHtml = DOMPurify.sanitize(content.html || '');
    return (
      <div className="space-y-1.5">
        {block.title && <h4 className="text-sm font-semibold text-slate-900">{block.title}</h4>}
        <div
          className="prose prose-sm max-w-none text-slate-700"
          dangerouslySetInnerHTML={{ __html: cleanHtml || '<p class="text-slate-400">No text content yet.</p>' }}
        />
      </div>
    );
  }

  if (block.block_type === 'image') {
    return (
      <figure className="space-y-2">
        {block.title && <h4 className="text-sm font-semibold text-slate-900">{block.title}</h4>}
        {content.url ? (
          <img
            src={content.url}
            alt={content.alt || block.title || 'Lesson image'}
            className="rounded-lg border max-h-96 object-contain bg-slate-50"
          />
        ) : (
          <div className="rounded-lg border border-dashed p-6 text-center text-xs text-slate-400">
            No image uploaded yet
          </div>
        )}
        {content.caption && <figcaption className="text-xs text-slate-500">{content.caption}</figcaption>}
      </figure>
    );
  }

  if (block.block_type === 'video') {
    const isMux = content.source !== 'external';
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          {block.title && <h4 className="text-sm font-semibold text-slate-900">{block.title}</h4>}
          {isMux && content.watch_threshold_enabled && (
            <Badge variant="outline" className="text-xs bg-blue-50 text-blue-700 border-blue-200">
              Watch {content.watch_threshold_percent || 90}% to complete
            </Badge>
          )}
        </div>
        <SecureVideoPlayer
          videoAssetId={isMux ? (block.video_asset_id || content.video_asset_id || null) : null}
          externalUrl={!isMux ? content.external_url || null : null}
          title={block.title || 'Lesson video'}
          reportUsage={false}
        />
      </div>
    );
  }

  if (block.block_type === 'audio') {
    const src = content.url
      ? content.url.startsWith('/api/storage/secure-url')
        ? `${content.url}&redirect=true`
        : content.url
      : null;
    return (
      <div className="rounded-lg border bg-slate-50 p-4 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Volume2 className="w-4 h-4 text-primary" />
          <span>{block.title || content.file_name || 'Audio Clip'}</span>
        </div>
        {src ? (
          <audio controls src={src} className="w-full" />
        ) : (
          <p className="text-xs text-slate-500">No audio file uploaded yet.</p>
        )}
        {content.transcript && (
          <details className="text-xs text-slate-600 pt-1">
            <summary className="cursor-pointer font-medium text-slate-700">Transcript</summary>
            <p className="mt-1 whitespace-pre-wrap">{content.transcript}</p>
          </details>
        )}
      </div>
    );
  }

  if (block.block_type === 'pdf' || block.block_type === 'resource') {
    const href = content.url
      ? content.url.startsWith('/api/storage/secure-url')
        ? `${content.url}&redirect=true${content.allow_download !== false ? '&download=true' : ''}`
        : content.url
      : null;
    return (
      <div className="rounded-lg border bg-white p-4 flex items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
            {block.block_type === 'pdf' ? (
              <FileText className="w-4 h-4 text-primary" />
            ) : (
              <Download className="w-4 h-4 text-primary" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900 truncate">
              {block.title || content.file_name || (block.block_type === 'pdf' ? 'PDF Document' : 'Resource')}
            </p>
            {content.description && <p className="text-xs text-slate-600 mt-0.5">{content.description}</p>}
            <p className="text-xs text-slate-400 mt-0.5">
              {content.file_name || 'Private course file'}
              {content.file_size ? ` • ${(content.file_size / (1024 * 1024)).toFixed(2)} MB` : ''}
            </p>
          </div>
        </div>
        {href && (
          <Button size="sm" variant="outline" asChild>
            <a href={href} target="_blank" rel="noopener noreferrer">
              <Download className="w-3.5 h-3.5 mr-1.5" />
              {block.block_type === 'pdf' ? 'Open PDF' : 'Download'}
            </a>
          </Button>
        )}
      </div>
    );
  }

  if (block.block_type === 'external_link') {
    const safeHref = (() => {
      if (!content.url) return null;
      try {
        const parsed = new URL(content.url);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
      } catch {
        return null;
      }
    })();
    return (
      <div className="rounded-lg border bg-white p-4 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-900">
            {block.title || content.label || 'External Resource'}
          </p>
          {content.description && <p className="text-xs text-slate-600 mt-0.5">{content.description}</p>}
          {safeHref && <p className="text-xs text-primary truncate mt-0.5">{safeHref}</p>}
        </div>
        {safeHref && (
          <Button size="sm" variant="outline" asChild>
            <a
              href={safeHref}
              target={content.open_in_new_tab !== false ? '_blank' : '_self'}
              rel="noopener noreferrer"
            >
              <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
              {content.label || 'Open Link'}
            </a>
          </Button>
        )}
      </div>
    );
  }

  if (block.block_type === 'event_webinar') {
    return (
      <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-4 flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-indigo-100 flex items-center justify-center shrink-0">
          <Calendar className="w-4 h-4 text-indigo-700" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="text-[11px] bg-white border-indigo-200 text-indigo-700">
              Linked iConnect Event
            </Badge>
          </div>
          <p className="text-sm font-semibold text-slate-900 mt-1">
            {block.title || content.event_title || 'Unlinked Event / Webinar'}
          </p>
          {content.event_start_date && (
            <p className="text-xs text-slate-600 mt-0.5">
              {new Date(content.event_start_date).toLocaleString()}
            </p>
          )}
          {content.notes && <p className="text-xs text-slate-600 mt-1">{content.notes}</p>}
        </div>
      </div>
    );
  }

  if (block.block_type === 'quiz' || block.block_type === 'assignment') {
    const assessment = block.assessment || {};
    const questions = Array.isArray(assessment.questions) ? assessment.questions : [];
    const isAssignment = block.block_type === 'assignment';
    const Icon = isAssignment ? FileUp : ClipboardCheck;
    return (
      <div className="rounded-lg border border-primary/20 bg-primary/5 p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4 text-primary" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="text-[11px] bg-white">
                  {isAssignment ? 'Assignment' : 'Quiz / Assessment'}
                </Badge>
                {assessment.passing_score_percent != null && (
                  <Badge variant="outline" className="text-[11px] bg-white">
                    Pass: {assessment.passing_score_percent}%
                  </Badge>
                )}
                <Badge variant="outline" className="text-[11px] bg-white">
                  {assessment.max_attempts ? `Max ${assessment.max_attempts} attempts` : 'Unlimited attempts'}
                </Badge>
                {assessment.is_required !== false && (
                  <Badge variant="outline" className="text-[11px] bg-blue-50 text-blue-700 border-blue-200">
                    Mandatory
                  </Badge>
                )}
              </div>
              <p className="text-sm font-semibold text-slate-900 mt-1">
                {assessment.title || block.title || (isAssignment ? 'Assignment' : 'Quiz')}
              </p>
            </div>
          </div>
        </div>

        {isAssignment && (assessment.settings?.instructions || assessment.description) && (
          <div
            className="prose prose-sm max-w-none text-slate-700 bg-white rounded-md border p-3"
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(assessment.settings?.instructions || assessment.description || ''),
            }}
          />
        )}

        {!isAssignment && assessment.description && (
          <p className="text-xs text-slate-600">{assessment.description}</p>
        )}

        {questions.length > 0 && (
          <div className="space-y-2">
            {questions.map((q, idx) => {
              const typeLabel =
                ASSESSMENT_QUESTION_TYPES.find((t) => t.value === q.question_type)?.label ||
                q.question_type;
              return (
                <div key={q.id || idx} className="rounded-md border bg-white p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-900">
                      {idx + 1}. {q.prompt || 'Untitled question'}
                    </span>
                    <span className="text-[11px] text-slate-500 shrink-0">
                      {typeLabel} • {q.points ?? 1} pt{Number(q.points ?? 1) === 1 ? '' : 's'}
                    </span>
                  </div>
                  {(q.question_type === 'multiple_choice' || q.question_type === 'multi_select') &&
                    Array.isArray(q.options) && (
                      <ul className="pl-4 list-disc text-xs text-slate-600 space-y-0.5 pt-1">
                        {q.options.map((opt) => (
                          <li key={opt.id}>{opt.label}</li>
                        ))}
                      </ul>
                    )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return null;
}

/**
 * Course Preview Modal.
 * Accepts either a pre-loaded `course` object (for live unsaved preview in the editor)
 * or a `courseId` (fetched on open from the Courses list).
 */
export default function CoursePreviewModal({ open, onOpenChange, course: initialCourse = null, courseId = null }) {
  const [fetchedCourse, setFetchedCourse] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selectedLessonId, setSelectedLessonId] = useState(null);

  useEffect(() => {
    if (!open) return;
    if (initialCourse) {
      setFetchedCourse(null);
      return;
    }
    if (!courseId) return;
    let cancelled = false;
    setLoading(true);
    lmsApi
      .getCourse(courseId)
      .then((res) => {
        if (!cancelled) setFetchedCourse(res.course || null);
      })
      .catch(() => {
        if (!cancelled) setFetchedCourse(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, courseId, initialCourse]);

  const course = initialCourse || fetchedCourse;

  const allLessons = useMemo(() => {
    if (!course) return [];
    const list = [];
    for (const les of course.standalone_lessons || []) {
      list.push({ ...les, _moduleTitle: null });
    }
    for (const mod of course.modules || []) {
      for (const les of mod.lessons || []) {
        list.push({ ...les, _moduleTitle: mod.title });
      }
    }
    return list;
  }, [course]);

  useEffect(() => {
    if (open && allLessons.length > 0) {
      setSelectedLessonId((prev) => (allLessons.some((l) => l.id === prev) ? prev : allLessons[0].id));
    } else if (!open) {
      setSelectedLessonId(null);
    }
  }, [open, allLessons]);

  const activeLesson = allLessons.find((l) => l.id === selectedLessonId) || null;
  const statusMeta = COURSE_STATUS_META[course?.status] || COURSE_STATUS_META.draft;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl max-h-[90vh] flex flex-col p-0 overflow-hidden" data-testid="course-preview-modal">
        <DialogHeader className="px-6 py-4 border-b bg-slate-50 flex flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Eye className="w-4 h-4 text-primary shrink-0" />
            <DialogTitle className="text-base truncate">
              Course Preview{course?.title ? `: ${course.title}` : ''}
            </DialogTitle>
            {course && (
              <Badge variant="outline" className={statusMeta.badgeClass}>
                {statusMeta.label}
              </Badge>
            )}
          </div>
        </DialogHeader>

        {loading ? (
          <div className="py-20 flex items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>Loading course preview…</span>
          </div>
        ) : !course ? (
          <div className="py-16 text-center text-sm text-slate-500">
            Unable to load course preview.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 flex-1 min-h-0 overflow-hidden">
            {/* Left outline */}
            <ScrollArea className="md:col-span-4 border-r bg-slate-50/50 p-4 max-h-[75vh]">
              <div className="space-y-4">
                {course.banner_image_url && (
                  <img
                    src={course.banner_image_url}
                    alt={course.title}
                    className="w-full h-32 object-cover rounded-lg border"
                  />
                )}
                <div>
                  <h3 className="font-semibold text-slate-900">{course.title || 'Untitled Course'}</h3>
                  <div className="flex flex-wrap items-center gap-2 mt-2 text-xs text-slate-600">
                    {course.category && <Badge variant="secondary">{course.category}</Badge>}
                    {formatDurationMinutes(course.estimated_duration_minutes) && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {formatDurationMinutes(course.estimated_duration_minutes)}
                      </span>
                    )}
                    {course.sequential_learning && (
                      <span className="inline-flex items-center gap-1 text-amber-700">
                        <Lock className="w-3.5 h-3.5" />
                        Sequential
                      </span>
                    )}
                  </div>
                </div>

                {course.tutor_name && (
                  <div className="flex items-center gap-2.5 rounded-lg border bg-white p-2.5">
                    {course.tutor_avatar_url ? (
                      <img
                        src={course.tutor_avatar_url}
                        alt={course.tutor_name}
                        className="w-9 h-9 rounded-full object-cover"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center">
                        <User className="w-4 h-4 text-slate-500" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 truncate">{course.tutor_name}</p>
                      {course.tutor_title && (
                        <p className="text-[11px] text-slate-500 truncate">{course.tutor_title}</p>
                      )}
                    </div>
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Course Outline ({allLessons.length} {allLessons.length === 1 ? 'lesson' : 'lessons'})
                  </p>

                  {allLessons.length === 0 ? (
                    <p className="text-xs text-slate-500 py-2">No lessons added yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {(course.standalone_lessons || []).length > 0 && (
                        <div className="space-y-1">
                          {(course.standalone_lessons || []).map((les) => (
                            <button
                              key={les.id}
                              type="button"
                              onClick={() => setSelectedLessonId(les.id)}
                              className={`w-full text-left px-2.5 py-2 rounded-md text-xs transition-colors ${
                                selectedLessonId === les.id
                                  ? 'bg-primary text-primary-foreground font-medium'
                                  : 'hover:bg-slate-200/70 text-slate-700'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate">{les.title}</span>
                                {les.availability_mode && les.availability_mode !== 'immediate' && (
                                  <span className="text-[10px] opacity-80 shrink-0">
                                    {formatAvailabilityLabel(les)}
                                  </span>
                                )}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}

                      {(course.modules || []).map((mod, mIdx) => (
                        <div key={mod.id} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 px-1">
                            <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                              <Layers className="w-3.5 h-3.5 text-slate-500" />
                              {mIdx + 1}. {mod.title}
                            </span>
                            {mod.availability_mode && mod.availability_mode !== 'immediate' && (
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                {formatAvailabilityLabel(mod)}
                              </Badge>
                            )}
                          </div>
                          <div className="pl-3 space-y-1">
                            {(mod.lessons || []).map((les) => (
                              <button
                                key={les.id}
                                type="button"
                                onClick={() => setSelectedLessonId(les.id)}
                                className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                                  selectedLessonId === les.id
                                    ? 'bg-primary text-primary-foreground font-medium'
                                    : 'hover:bg-slate-200/70 text-slate-700'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate">{les.title}</span>
                                  {les.availability_mode && les.availability_mode !== 'immediate' && (
                                    <span className="text-[10px] opacity-80 shrink-0">
                                      {formatAvailabilityLabel(les)}
                                    </span>
                                  )}
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </ScrollArea>

            {/* Right content preview */}
            <ScrollArea className="md:col-span-8 p-6 max-h-[75vh]">
              {activeLesson ? (
                <div className="space-y-6">
                  <div className="border-b pb-4">
                    {activeLesson._moduleTitle && (
                      <p className="text-xs font-medium text-primary mb-1">{activeLesson._moduleTitle}</p>
                    )}
                    <h2 className="text-xl font-bold text-slate-900">{activeLesson.title}</h2>
                    {activeLesson.summary && (
                      <p className="text-sm text-slate-600 mt-1">{activeLesson.summary}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      <Badge variant="outline" className="text-xs">
                        {formatAvailabilityLabel(activeLesson)}
                      </Badge>
                      {formatDurationMinutes(activeLesson.estimated_duration_minutes) && (
                        <Badge variant="secondary" className="text-xs">
                          <Clock className="w-3 h-3 mr-1" />
                          {formatDurationMinutes(activeLesson.estimated_duration_minutes)}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {(activeLesson.blocks || []).length === 0 ? (
                    <div className="rounded-lg border border-dashed p-10 text-center text-sm text-slate-500">
                      This lesson has no content blocks yet.
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {(activeLesson.blocks || []).map((blk) => (
                        <PreviewBlock key={blk.id} block={blk} />
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-6">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">{course.title || 'Untitled Course'}</h2>
                    {course.description ? (
                      <div
                        className="prose prose-sm max-w-none mt-3 text-slate-700"
                        dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(course.description) }}
                      />
                    ) : (
                      <p className="text-sm text-slate-500 mt-2">No course description added yet.</p>
                    )}
                  </div>

                  {(course.learning_objectives || []).length > 0 && (
                    <div className="rounded-lg border bg-slate-50 p-4 space-y-2">
                      <h3 className="text-sm font-semibold text-slate-900">Learning Objectives</h3>
                      <ul className="space-y-1.5">
                        {course.learning_objectives.map((obj, idx) => (
                          <li key={idx} className="flex items-start gap-2 text-sm text-slate-700">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{obj}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="rounded-lg border border-dashed p-8 text-center text-sm text-slate-500">
                    <BookOpen className="w-6 h-6 mx-auto mb-2 text-slate-400" />
                    Add lessons in the Content tab to preview lesson blocks here.
                  </div>
                </div>
              )}
            </ScrollArea>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
