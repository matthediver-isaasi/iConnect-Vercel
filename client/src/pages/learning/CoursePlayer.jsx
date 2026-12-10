import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import DOMPurify from 'dompurify';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  Lock,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useLayoutContext } from '@/contexts/LayoutContext';
import SecureVideoPlayer from '@/components/video/SecureVideoPlayer';
import LessonAssessmentPlayer from '@/components/learning/LessonAssessmentPlayer';
import { formatAvailabilityLabel, formatDurationMinutes, lmsApi } from '@/lib/lmsApi';

function LessonVideoBlock({ block, courseId, lessonId, preview, onThresholdMet }) {
  const content = block?.content || {};
  const isMux = content.source !== 'external';
  const [progress, setProgress] = useState(block.video_progress || null);
  const pendingResumeRef = useRef(null);
  const wasThresholdMetRef = useRef(Boolean(block.video_progress?.threshold_met));

  useEffect(() => {
    setProgress(block.video_progress || null);
    wasThresholdMetRef.current = Boolean(block.video_progress?.threshold_met);
  }, [block.id, block.video_progress]);

  const sendVideoProgress = useCallback(
    async ({ segments = [], resumePositionSeconds = null, durationSeconds = null }) => {
      if (preview || !isMux) return;
      try {
        const res = await lmsApi.saveVideoProgress(courseId, {
          lesson_id: lessonId,
          lesson_block_id: block.id,
          segments,
          resume_position_seconds: resumePositionSeconds,
          duration_seconds: durationSeconds,
        });
        if (res?.video_progress) {
          setProgress(res.video_progress);
          const nowMet = Boolean(res.video_progress.threshold_met);
          if (nowMet && !wasThresholdMetRef.current) {
            wasThresholdMetRef.current = true;
            onThresholdMet?.(block.id, res.video_progress);
          }
        }
      } catch {
        // Non-fatal network hiccup; next segment or pause will sync again
      }
    },
    [preview, isMux, courseId, lessonId, block.id, onThresholdMet]
  );

  const handleWatchedSegment = useCallback(
    (seg) => {
      if (preview || !isMux) return;
      sendVideoProgress({
        segments: [{ startSeconds: seg.startSeconds, endSeconds: seg.endSeconds }],
        resumePositionSeconds: seg.endSeconds,
        durationSeconds: progress?.duration_seconds || block.video_asset?.duration_seconds || null,
      });
    },
    [preview, isMux, sendVideoProgress, progress?.duration_seconds, block.video_asset?.duration_seconds]
  );

  const handleResumeChange = useCallback(
    ({ currentTime, duration }) => {
      if (preview || !isMux) return;
      pendingResumeRef.current = currentTime;
      sendVideoProgress({
        segments: [],
        resumePositionSeconds: currentTime,
        durationSeconds: duration || progress?.duration_seconds || null,
      });
    },
    [preview, isMux, sendVideoProgress, progress?.duration_seconds]
  );

  const thresholdEnabled = Boolean(content.watch_threshold_enabled || progress?.threshold_enabled);
  const thresholdPercent = Number(content.watch_threshold_percent || progress?.threshold_percent || 90);
  const watchedPercent = Number(progress?.watched_percent || 0);
  const thresholdMet = Boolean(progress?.threshold_met);

  return (
    <section className="space-y-2.5" aria-label={block.title || 'Lesson video'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {block.title && <h3 className="text-base font-semibold text-slate-900">{block.title}</h3>}
        {isMux && thresholdEnabled && (
          <Badge
            variant="outline"
            className={
              thresholdMet
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 text-xs'
                : 'bg-blue-50 text-blue-700 border-blue-200 text-xs'
            }
            data-testid={`video-threshold-badge-${block.id}`}
          >
            {thresholdMet ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                Viewing requirement met ({Math.round(watchedPercent)}%)
              </>
            ) : (
              <>
                Watch {thresholdPercent}% to complete ({Math.round(watchedPercent)}% watched)
              </>
            )}
          </Badge>
        )}
      </div>

      <SecureVideoPlayer
        videoAssetId={isMux ? block.video_asset_id || content.video_asset_id || null : null}
        externalUrl={!isMux ? content.external_url || null : null}
        preloadedPlayback={isMux ? block.video_playback || null : null}
        title={block.title || 'Lesson video'}
        initialTimeSeconds={isMux && !preview ? Number(progress?.resume_position_seconds || 0) : 0}
        reportUsage={!preview}
        onWatchedSegment={handleWatchedSegment}
        onResumePositionChange={handleResumeChange}
      />

      {isMux && thresholdEnabled && !preview && (
        <div className="space-y-1">
          <Progress value={Math.min(100, watchedPercent)} className="h-1.5" />
          <p className="text-[11px] text-slate-500">
            Progress tracks unique watched segments — skipping ahead does not count toward the{' '}
            {thresholdPercent}% viewing requirement.
          </p>
        </div>
      )}
    </section>
  );
}

function LessonContentBlock({ block, courseId, lessonId, preview, onRequirementRefresh }) {
  const content = block?.content || {};

  if (block.block_type === 'rich_text') {
    const cleanHtml = DOMPurify.sanitize(content.html || '');
    return (
      <section className="space-y-2">
        {block.title && <h3 className="text-base font-semibold text-slate-900">{block.title}</h3>}
        <div
          className="prose prose-slate max-w-none text-slate-700"
          dangerouslySetInnerHTML={{ __html: cleanHtml }}
        />
      </section>
    );
  }

  if (block.block_type === 'image') {
    return (
      <figure className="space-y-2">
        {block.title && <h3 className="text-base font-semibold text-slate-900">{block.title}</h3>}
        {content.url && (
          <img
            src={content.url}
            alt={content.alt || block.title || 'Lesson image'}
            className="rounded-xl border max-h-[32rem] object-contain bg-slate-50 mx-auto"
          />
        )}
        {content.caption && (
          <figcaption className="text-xs text-slate-500 text-center">{content.caption}</figcaption>
        )}
      </figure>
    );
  }

  if (block.block_type === 'video') {
    return (
      <LessonVideoBlock
        block={block}
        courseId={courseId}
        lessonId={lessonId}
        preview={preview}
        onThresholdMet={() => onRequirementRefresh?.()}
      />
    );
  }

  if (block.block_type === 'audio') {
    const src = content.url
      ? content.url.startsWith('/api/storage/secure-url')
        ? `${content.url}&redirect=true`
        : content.url
      : null;
    return (
      <section className="rounded-xl border bg-slate-50 p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Volume2 className="w-4 h-4 text-primary" />
          <span>{block.title || content.file_name || 'Audio'}</span>
        </div>
        {src ? (
          <audio controls src={src} className="w-full" />
        ) : (
          <p className="text-xs text-slate-500">Audio file unavailable.</p>
        )}
        {content.transcript && (
          <details className="text-xs text-slate-600 pt-1">
            <summary className="cursor-pointer font-medium text-slate-700">Transcript</summary>
            <p className="mt-2 whitespace-pre-wrap leading-relaxed">{content.transcript}</p>
          </details>
        )}
      </section>
    );
  }

  if (block.block_type === 'pdf' || block.block_type === 'resource') {
    const href = content.url
      ? content.url.startsWith('/api/storage/secure-url')
        ? `${content.url}&redirect=true${content.allow_download !== false ? '&download=true' : ''}`
        : content.url
      : null;
    return (
      <section className="rounded-xl border bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
            {block.block_type === 'pdf' ? (
              <FileText className="w-5 h-5 text-primary" />
            ) : (
              <Download className="w-5 h-5 text-primary" />
            )}
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              {block.title || content.file_name || (block.block_type === 'pdf' ? 'PDF Document' : 'Downloadable Resource')}
            </h3>
            {content.description && <p className="text-xs text-slate-600 mt-0.5">{content.description}</p>}
            <p className="text-xs text-slate-400 mt-0.5">
              {content.file_name || 'Protected course file'}
              {content.file_size ? ` • ${(content.file_size / (1024 * 1024)).toFixed(2)} MB` : ''}
            </p>
          </div>
        </div>
        {href && (
          <Button size="sm" variant="outline" asChild className="shrink-0">
            <a href={href} target="_blank" rel="noopener noreferrer">
              <Download className="w-3.5 h-3.5 mr-1.5" />
              {block.block_type === 'pdf' ? 'Open PDF' : 'Download'}
            </a>
          </Button>
        )}
      </section>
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
      <section className="rounded-xl border bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900">
            {block.title || content.label || 'External Resource'}
          </h3>
          {content.description && <p className="text-xs text-slate-600 mt-0.5">{content.description}</p>}
          {safeHref && <p className="text-xs text-primary truncate mt-0.5">{safeHref}</p>}
        </div>
        {safeHref && (
          <Button size="sm" variant="outline" asChild className="shrink-0">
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
      </section>
    );
  }

  if (block.block_type === 'event_webinar') {
    const ev = block.event_status || {};
    return (
      <section className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-indigo-100 flex items-center justify-center shrink-0">
            <Calendar className="w-5 h-5 text-indigo-700" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="text-[11px] bg-white border-indigo-200 text-indigo-700">
                Linked Event / Webinar
              </Badge>
              {ev.attended ? (
                <Badge className="text-[11px] bg-emerald-600 text-white border-0">
                  <CheckCircle2 className="w-3 h-3 mr-1" />
                  Attended
                </Badge>
              ) : ev.registered ? (
                <Badge variant="outline" className="text-[11px] bg-emerald-50 text-emerald-700 border-emerald-200">
                  Registered
                </Badge>
              ) : (
                <Badge variant="outline" className="text-[11px] bg-white text-slate-600">
                  Not registered
                </Badge>
              )}
            </div>
            <h3 className="text-sm font-semibold text-slate-900">
              {ev.title || block.title || content.event_title || 'Event / Webinar'}
            </h3>
            {(ev.start_date || content.event_start_date) && (
              <p className="text-xs text-slate-600">
                {new Date(ev.start_date || content.event_start_date).toLocaleString()}
                {ev.location ? ` • ${ev.location}` : ev.is_online ? ' • Online' : ''}
              </p>
            )}
            {content.notes && <p className="text-xs text-slate-600">{content.notes}</p>}
          </div>
        </div>

        {ev.event_url && (
          <Button size="sm" variant="outline" asChild className="bg-white shrink-0">
            <Link to={ev.event_url}>
              {ev.registered ? 'View Event' : 'Register / Details'}
              <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
            </Link>
          </Button>
        )}
      </section>
    );
  }

  if ((block.block_type === 'quiz' || block.block_type === 'assignment') && block.assessment_id) {
    return (
      <LessonAssessmentPlayer
        assessmentId={block.assessment_id}
        courseId={courseId}
        preview={preview}
        onSubmitted={() => onRequirementRefresh?.()}
      />
    );
  }

  return null;
}

function SidebarOutline({
  outline,
  activeLessonId,
  preview,
  onSelectLesson,
}) {
  const renderLessonButton = (lesson) => {
    const isActive = lesson.id === activeLessonId;
    const locked = !lesson.unlocked && !preview;

    return (
      <button
        key={lesson.id}
        type="button"
        onClick={() => onSelectLesson(lesson)}
        aria-current={isActive ? 'page' : undefined}
        aria-disabled={locked || undefined}
        className={`w-full text-left px-3 py-2.5 rounded-lg text-xs transition-colors flex items-start gap-2.5 focus-visible:outline-2 focus-visible:outline-primary ${
          isActive
            ? 'bg-primary/10 text-primary font-semibold'
            : locked
              ? 'text-slate-400 hover:bg-slate-50 cursor-not-allowed'
              : 'text-slate-700 hover:bg-slate-100'
        }`}
        data-testid={`player-sidebar-lesson-${lesson.id}`}
      >
        <span className="mt-0.5 shrink-0" aria-hidden="true">
          {locked ? (
            <Lock className="w-3.5 h-3.5 text-slate-400" />
          ) : lesson.completed ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          ) : (
            <Circle className={`w-3.5 h-3.5 ${isActive ? 'text-primary fill-primary/20' : 'text-slate-300'}`} />
          )}
        </span>
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="block truncate">{lesson.title}</span>
          {locked && lesson.lock_message && (
            <span className="block text-[11px] text-slate-400 font-normal leading-snug">
              {lesson.lock_message}
            </span>
          )}
          {preview && lesson.would_be_locked_for_learner && lesson.lock_message && (
            <span className="block text-[10px] text-amber-700 font-normal">
              Rule: {lesson.lock_message}
            </span>
          )}
          {!locked && lesson.estimated_duration_minutes && (
            <span className="block text-[11px] text-slate-400 font-normal">
              {formatDurationMinutes(lesson.estimated_duration_minutes)}
            </span>
          )}
        </span>
      </button>
    );
  };

  return (
    <nav aria-label="Course modules and lessons" className="p-3 space-y-3">
      {outline?.standalone_lessons?.length > 0 && (
        <div className="space-y-1">
          {outline.standalone_lessons.map((les) => renderLessonButton(les))}
        </div>
      )}

      {(outline?.modules || []).map((mod, idx) => {
        const modLocked = !mod.unlocked && !preview;
        return (
          <Collapsible key={mod.id} defaultOpen>
            <CollapsibleTrigger className="w-full flex items-center justify-between gap-2 px-2 py-2 text-left rounded-md hover:bg-slate-100 group">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                  {modLocked && <Lock className="w-3 h-3 text-slate-400" />}
                  {!modLocked && mod.completed && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                  <span>Module {idx + 1}</span>
                </p>
                <p className="text-xs font-semibold text-slate-900 truncate">{mod.title}</p>
                {modLocked && mod.lock_message && (
                  <p className="text-[11px] text-slate-500 font-normal mt-0.5">{mod.lock_message}</p>
                )}
                {preview && mod.availability_mode !== 'immediate' && (
                  <p className="text-[10px] text-amber-700 font-normal mt-0.5">
                    Rule: {formatAvailabilityLabel(mod)}
                  </p>
                )}
              </div>
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 transition-transform group-data-[state=closed]:-rotate-90" />
            </CollapsibleTrigger>
            <CollapsibleContent className="pl-1 pt-1 space-y-1">
              {(mod.lessons || []).map((les) => renderLessonButton(les))}
            </CollapsibleContent>
          </Collapsible>
        );
      })}
    </nav>
  );
}

export default function CoursePlayer() {
  const { courseId, lessonId: routeLessonId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { authResolved, sessionValidated } = useLayoutContext();

  const preview = searchParams.get('preview') === 'true' || searchParams.get('preview') === '1';
  const queryLessonId = routeLessonId || searchParams.get('lessonId') || null;

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const ready = Boolean(authResolved && sessionValidated && courseId);

  const {
    data: playerData,
    isLoading,
    error,
    refetch: refetchPlayer,
  } = useQuery({
    queryKey: ['lms-course-player', courseId, queryLessonId || 'resume', preview],
    queryFn: () => lmsApi.getCoursePlayer(courseId, { lessonId: queryLessonId, preview }),
    enabled: ready,
    retry: false,
  });

  const course = playerData?.course || null;
  const outline = playerData?.outline || null;
  const activeLesson = playerData?.active_lesson || null;
  const activeLessonError = playerData?.active_lesson_error || null;
  const enrolment = playerData?.enrolment || null;
  const certificate = playerData?.certificate || null;

  const activeLessonId = activeLesson?.id || queryLessonId || outline?.resume_lesson_id || null;

  const navigateToLesson = useCallback(
    (targetLessonId) => {
      if (!targetLessonId) return;
      const suffix = preview ? '?preview=true' : '';
      navigate(`/my-learning/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(targetLessonId)}${suffix}`);
      setMobileDrawerOpen(false);
    },
    [navigate, courseId, preview]
  );

  const handleSelectSidebarLesson = useCallback(
    (lesson) => {
      if (!lesson.unlocked && !preview) {
        toast.info(lesson.lock_message || 'This lesson is currently locked.');
        return;
      }
      navigateToLesson(lesson.id);
    },
    [preview, navigateToLesson]
  );

  const completeMutation = useMutation({
    mutationFn: ({ lessonId, completed }) => lmsApi.setLessonCompleted(courseId, lessonId, completed),
    onSuccess: (res, vars) => {
      queryClient.invalidateQueries({ queryKey: ['lms-course-player', courseId] });
      queryClient.invalidateQueries({ queryKey: ['lms-my-learning'] });
      queryClient.invalidateQueries({ queryKey: ['lms-catalogue'] });
      if (vars.completed) {
        if (res?.course_completed) {
          toast.success('Congratulations! You have completed this course.');
        } else {
          toast.success('Lesson marked as complete');
        }
      } else {
        toast.info('Lesson marked as in progress');
      }
    },
    onError: (err) => {
      toast.error(err.message || 'Unable to update lesson status');
    },
  });

  // Keyboard shortcuts: Alt+Left / Alt+Right for Previous / Next lesson
  useEffect(() => {
    const onKeyDown = (e) => {
      if (!e.altKey) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
        return;
      }
      if (e.key === 'ArrowLeft' && activeLesson?.navigation?.previous?.unlocked) {
        e.preventDefault();
        navigateToLesson(activeLesson.navigation.previous.id);
      } else if (e.key === 'ArrowRight' && activeLesson?.navigation?.next?.unlocked) {
        e.preventDefault();
        navigateToLesson(activeLesson.navigation.next.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLesson?.navigation, navigateToLesson]);

  const progressPercent = Math.round(outline?.progress_percent || enrolment?.progress_percent || 0);

  const completionReqs = activeLesson?.completion_requirements || {
    can_complete: true,
    unmet_requirements: [],
  };

  const prevNav = activeLesson?.navigation?.previous || null;
  const nextNav = activeLesson?.navigation?.next || null;

  if (!authResolved || (ready && isLoading)) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm">Loading course player…</span>
      </div>
    );
  }

  if (error || !course) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <Lock className="w-10 h-10 text-slate-300 mx-auto" />
        <h1 className="text-xl font-semibold text-slate-900">Unable to open course</h1>
        <p className="text-sm text-slate-600">
          {error?.message || 'You may need to enrol in this course before accessing its lessons.'}
        </p>
        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" asChild>
            <Link to="/my-learning">My Learning</Link>
          </Button>
          <Button asChild>
            <Link to={`/courses/${encodeURIComponent(courseId)}`}>View Course Details</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-[calc(100vh-4rem)] bg-slate-50/40" data-testid="course-player-page">
      {/* Admin Learner Preview Banner */}
      {preview && (
        <div
          className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950"
          role="status"
          data-testid="learner-preview-banner"
        >
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="font-semibold">Learner Preview Mode</span>
            <span className="text-amber-800">
              Previewing "{course.title}" ({course.status}). Progress, video watch records, and quiz submissions are not saved.
            </span>
          </div>
          <Button size="sm" variant="outline" className="h-7 bg-white border-amber-300 text-amber-900" asChild>
            <Link to={`/learning/courses/${encodeURIComponent(courseId)}`}>
              <ArrowLeft className="w-3.5 h-3.5 mr-1" />
              Back to Course Editor
            </Link>
          </Button>
        </div>
      )}

      {/* Top Player Header */}
      <header className="sticky top-0 z-20 bg-white border-b px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {/* Mobile menu trigger */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="lg:hidden h-8 w-8 shrink-0"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="Open course navigation"
          >
            <Menu className="w-4 h-4" />
          </Button>

          {/* Desktop sidebar toggle */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="hidden lg:inline-flex h-8 w-8 shrink-0"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-expanded={sidebarOpen}
            aria-controls="course-player-sidebar"
            aria-label={sidebarOpen ? 'Collapse course sidebar' : 'Expand course sidebar'}
            data-testid="button-toggle-sidebar"
          >
            {sidebarOpen ? (
              <PanelLeftClose className="w-4 h-4" />
            ) : (
              <PanelLeftOpen className="w-4 h-4" />
            )}
          </Button>

          <Button variant="ghost" size="sm" asChild className="hidden sm:inline-flex text-slate-600 px-2">
            <Link to={preview ? `/learning/courses/${encodeURIComponent(courseId)}` : '/my-learning'}>
              <ArrowLeft className="w-4 h-4 mr-1" />
              {preview ? 'Editor' : 'My Learning'}
            </Link>
          </Button>

          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-bold text-slate-900 truncate">{course.title}</h1>
            <p className="text-[11px] text-slate-500">
              {outline?.completed_lessons_count || 0} of {outline?.total_lessons_count || 0} lessons completed
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {!preview && (
            <div className="hidden sm:flex items-center gap-2.5 w-36">
              <Progress value={progressPercent} className="h-2 flex-1" />
              <span className="text-xs font-semibold text-slate-700 w-9 text-right">
                {progressPercent}%
              </span>
            </div>
          )}
          {certificate?.certificate_url && (
            <Button size="sm" variant="outline" asChild>
              <a href={certificate.certificate_url} target="_blank" rel="noopener noreferrer">
                <Award className="w-3.5 h-3.5 mr-1.5 text-amber-600" />
                Certificate
              </a>
            </Button>
          )}
        </div>
      </header>

      {/* Main Split Body */}
      <div className="flex flex-1 min-h-0">
        {/* Desktop Collapsible Sidebar */}
        {sidebarOpen && (
          <aside
            id="course-player-sidebar"
            className="hidden lg:flex lg:flex-col w-80 border-r bg-white shrink-0"
            data-testid="course-player-sidebar"
          >
            <ScrollArea className="flex-1 max-h-[calc(100vh-8rem)]">
              <SidebarOutline
                outline={outline}
                activeLessonId={activeLessonId}
                preview={preview}
                onSelectLesson={handleSelectSidebarLesson}
              />
            </ScrollArea>
          </aside>
        )}

        {/* Mobile Drawer */}
        <Sheet open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
          <SheetContent side="left" className="w-80 p-0">
            <SheetHeader className="px-4 py-3 border-b">
              <SheetTitle className="text-sm truncate">{course.title}</SheetTitle>
            </SheetHeader>
            <ScrollArea className="h-[calc(100vh-4rem)]">
              <SidebarOutline
                outline={outline}
                activeLessonId={activeLessonId}
                preview={preview}
                onSelectLesson={handleSelectSidebarLesson}
              />
            </ScrollArea>
          </SheetContent>
        </Sheet>

        {/* Lesson Content Area */}
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
            {activeLessonError ? (
              <div
                className="rounded-2xl border border-amber-200 bg-amber-50/70 p-8 text-center space-y-3"
                data-testid="lesson-locked-state"
              >
                <Lock className="w-10 h-10 text-amber-600 mx-auto" />
                <h2 className="text-lg font-semibold text-slate-900">This lesson is locked</h2>
                <p className="text-sm text-slate-700 max-w-md mx-auto">
                  {activeLessonError.error || 'Complete the required earlier content or wait for the scheduled release date.'}
                </p>
                {activeLessonError.unlock_at && (
                  <p className="text-xs text-amber-800 font-medium">
                    Scheduled unlock: {new Date(activeLessonError.unlock_at).toLocaleString()}
                  </p>
                )}
                {outline?.resume_lesson_id && outline.resume_lesson_id !== queryLessonId && (
                  <Button
                    size="sm"
                    onClick={() => navigateToLesson(outline.resume_lesson_id)}
                  >
                    Go to Current Available Lesson
                  </Button>
                )}
              </div>
            ) : !activeLesson ? (
              <div className="rounded-2xl border bg-white p-10 text-center text-sm text-slate-500">
                This course does not have any lessons yet.
              </div>
            ) : (
              <>
                {/* Lesson Header */}
                <div className="space-y-2 border-b pb-5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    {activeLesson.module_title && (
                      <span className="font-medium text-primary">{activeLesson.module_title}</span>
                    )}
                    {activeLesson.estimated_duration_minutes && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {formatDurationMinutes(activeLesson.estimated_duration_minutes)}
                      </span>
                    )}
                    {activeLesson.completed && (
                      <Badge
                        variant="outline"
                        className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[11px]"
                      >
                        <CheckCircle2 className="w-3 h-3 mr-1" />
                        Completed
                      </Badge>
                    )}
                  </div>
                  <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                    {activeLesson.title}
                  </h2>
                  {activeLesson.summary && (
                    <p className="text-sm text-slate-600 leading-relaxed">{activeLesson.summary}</p>
                  )}
                </div>

                {/* Lesson Blocks */}
                <div className="space-y-6" data-testid="lesson-blocks-container">
                  {(activeLesson.blocks || []).length === 0 ? (
                    <div className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-500">
                      No content blocks have been added to this lesson yet.
                    </div>
                  ) : (
                    activeLesson.blocks.map((block) => (
                      <LessonContentBlock
                        key={block.id}
                        block={block}
                        courseId={courseId}
                        lessonId={activeLesson.id}
                        preview={preview}
                        onRequirementRefresh={() => refetchPlayer()}
                      />
                    ))
                  )}
                </div>

                {/* Unmet Completion Requirements Callout */}
                {!preview &&
                  !activeLesson.completed &&
                  completionReqs.unmet_requirements?.length > 0 && (
                    <div
                      className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 space-y-1.5"
                      data-testid="lesson-unmet-requirements"
                    >
                      <p className="text-xs font-semibold text-blue-900 flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        Complete the following before marking this lesson complete:
                      </p>
                      <ul className="list-disc pl-5 text-xs text-blue-800 space-y-0.5">
                        {completionReqs.unmet_requirements.map((req, idx) => (
                          <li key={idx}>{req.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}
              </>
            )}
          </div>

          {/* Lesson Navigation & Completion Footer */}
          {activeLesson && !activeLessonError && (
            <footer className="sticky bottom-0 z-10 bg-white border-t px-4 sm:px-8 py-3.5">
              <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!prevNav || (!prevNav.unlocked && !preview)}
                  onClick={() => prevNav && navigateToLesson(prevNav.id)}
                  data-testid="button-prev-lesson"
                >
                  <ChevronLeft className="w-4 h-4 mr-1" />
                  <span className="hidden sm:inline">Previous</span>
                </Button>

                {!preview ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={activeLesson.completed ? 'outline' : 'default'}
                    disabled={
                      completeMutation.isPending ||
                      (!activeLesson.completed && !completionReqs.can_complete)
                    }
                    onClick={() =>
                      completeMutation.mutate({
                        lessonId: activeLesson.id,
                        completed: !activeLesson.completed,
                      })
                    }
                    data-testid="button-toggle-lesson-complete"
                  >
                    {completeMutation.isPending ? (
                      <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 mr-1.5" />
                    )}
                    {activeLesson.completed ? 'Completed' : 'Mark as Complete'}
                  </Button>
                ) : (
                  <span className="text-xs text-slate-500">Preview mode — completion disabled</span>
                )}

                <Button
                  type="button"
                  variant={nextNav?.unlocked || preview ? 'default' : 'outline'}
                  size="sm"
                  disabled={!nextNav || (!nextNav.unlocked && !preview)}
                  title={!nextNav?.unlocked && nextNav?.lock_message ? nextNav.lock_message : undefined}
                  onClick={() => nextNav && navigateToLesson(nextNav.id)}
                  data-testid="button-next-lesson"
                >
                  <span className="hidden sm:inline">Next</span>
                  {nextNav && !nextNav.unlocked && !preview ? (
                    <Lock className="w-3.5 h-3.5 ml-1.5" />
                  ) : (
                    <ChevronRight className="w-4 h-4 ml-1" />
                  )}
                </Button>
              </div>
            </footer>
          )}
        </div>
      </div>
    </div>
  );
}
