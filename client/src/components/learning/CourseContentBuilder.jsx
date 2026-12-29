import { SampleMark } from "@/components/common/useSampleRecords";
import React, { useMemo, useState } from 'react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  GripVertical,
  Plus,
  Trash2,
  Layers,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Lock,
  Clock,
  FileText,
  Image as ImageIcon,
  Video,
  Volume2,
  Download,
  ExternalLink,
  Calendar,
  Upload,
  Loader2,
  CheckCircle2,
  Search,
  ClipboardCheck,
  FileUp,
} from 'lucide-react';
import { toast } from 'sonner';
import SimpleRichTextEditor from '@/components/SimpleRichTextEditor';
import AssessmentBlockEditor, { createDefaultAssessment } from '@/components/learning/AssessmentBlockEditor';
import VideoUploader from '@/components/video/VideoUploader';
import SecureVideoPlayer from '@/components/video/SecureVideoPlayer';
import { parseExternalVideoUrl, formatVideoDuration } from '@/lib/videoUtils';
import {
  AVAILABILITY_MODES,
  LESSON_BLOCK_TYPES,
  formatAvailabilityLabel,
  lmsApi,
} from '@/lib/lmsApi';

const BLOCK_ICON_MAP = {
  rich_text: FileText,
  image: ImageIcon,
  video: Video,
  audio: Volume2,
  pdf: FileText,
  resource: Download,
  external_link: ExternalLink,
  event_webinar: Calendar,
  quiz: ClipboardCheck,
  assignment: FileUp,
};

function makeLocalId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function toDatetimeLocalValue(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function AvailabilityControls({ value, onChange, label = 'Availability / Drip Release' }) {
  const mode = value?.availability_mode || 'immediate';
  return (
    <div className="rounded-lg border bg-slate-50/70 p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-semibold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5" />
          {label}
        </Label>
        <Badge variant="outline" className="text-[11px] bg-white">
          {formatAvailabilityLabel(value)}
        </Badge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Select
          value={mode}
          onValueChange={(nextMode) =>
            onChange({
              availability_mode: nextMode,
              availability_days_after_enrolment:
                nextMode === 'days_after_enrolment'
                  ? value?.availability_days_after_enrolment ?? 7
                  : null,
              availability_date:
                nextMode === 'specific_date' ? value?.availability_date || '' : null,
            })
          }
        >
          <SelectTrigger className="bg-white h-9 text-xs" data-testid="select-availability-mode">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AVAILABILITY_MODES.map((m) => (
              <SelectItem key={m.value} value={m.value}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {mode === 'days_after_enrolment' && (
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min={0}
              max={3650}
              className="bg-white h-9 text-xs w-24"
              value={value?.availability_days_after_enrolment ?? 0}
              onChange={(e) =>
                onChange({
                  availability_days_after_enrolment: Math.max(0, parseInt(e.target.value, 10) || 0),
                })
              }
              data-testid="input-availability-days"
            />
            <span className="text-xs text-slate-600">days after enrolment</span>
          </div>
        )}

        {mode === 'specific_date' && (
          <Input
            type="datetime-local"
            className="bg-white h-9 text-xs"
            value={toDatetimeLocalValue(value?.availability_date)}
            onChange={(e) => {
              const raw = e.target.value;
              onChange({
                availability_date: raw ? new Date(raw).toISOString() : null,
              });
            }}
            data-testid="input-availability-date"
          />
        )}
      </div>
    </div>
  );
}

function SortableOutlineItem({ id, isSelected, onClick, icon: Icon, title, subtitle, dripLabel }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`group flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs transition-colors ${
        isSelected
          ? 'border-primary bg-primary/5 text-slate-900 font-medium'
          : 'border-transparent hover:bg-slate-100 text-slate-700'
      }`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-600 p-0.5 shrink-0"
        aria-label={`Reorder ${title}`}
      >
        <GripVertical className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={onClick}
        className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon className="w-3.5 h-3.5 shrink-0 text-slate-500" />
          <span className="truncate">{title || 'Untitled'}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {dripLabel && dripLabel !== 'Immediate' && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-amber-50 text-amber-800 border-amber-200">
              {dripLabel}
            </Badge>
          )}
          {subtitle && <span className="text-[10px] text-slate-400">{subtitle}</span>}
        </div>
      </button>
    </div>
  );
}

function SortableModuleGroup({
  module,
  isSelected,
  collapsed,
  onToggleCollapse,
  onSelectModule,
  onAddLesson,
  selectedLessonId,
  onSelectLesson,
  onReorderLessons,
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: module.id,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const lessons = module.lessons || [];
  const drip = formatAvailabilityLabel(module);

  const handleLessonDragEnd = (event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = lessons.findIndex((l) => l.id === active.id);
    const newIndex = lessons.findIndex((l) => l.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    onReorderLessons(module.id, arrayMove(lessons, oldIndex, newIndex));
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="rounded-lg border border-slate-200 bg-white overflow-hidden"
      data-testid={`outline-module-${module.id}`}
    >
      <div
        className={`flex items-center gap-1 px-2 py-2 border-b text-xs ${
          isSelected ? 'bg-primary/5 border-primary/20' : 'bg-slate-50/70'
        }`}
      >
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-600 p-0.5"
          aria-label={`Reorder module ${module.title}`}
        >
          <GripVertical className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="text-slate-500 hover:text-slate-800 p-0.5"
          aria-label={collapsed ? 'Expand module' : 'Collapse module'}
        >
          {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
        <button
          type="button"
          onClick={onSelectModule}
          className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left font-semibold text-slate-800"
        >
          <span className="truncate flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-primary shrink-0" />
            {module.title || 'Untitled Module'}
          </span>
          {drip !== 'Immediate' && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-amber-50 text-amber-800 border-amber-200 shrink-0">
              {drip}
            </Badge>
          )}
        </button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-6 w-6 shrink-0"
          onClick={onAddLesson}
          title="Add lesson to module"
          data-testid={`button-add-lesson-module-${module.id}`}
        >
          <Plus className="w-3.5 h-3.5" />
        </Button>
      </div>

      {!collapsed && (
        <div className="p-1.5 space-y-1">
          {lessons.length === 0 ? (
            <button
              type="button"
              onClick={onAddLesson}
              className="w-full py-2 text-[11px] text-slate-400 hover:text-primary border border-dashed rounded text-center"
            >
              + Add first lesson
            </button>
          ) : (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleLessonDragEnd}>
              <SortableContext items={lessons.map((l) => l.id)} strategy={verticalListSortingStrategy}>
                {lessons.map((lesson) => (
                  <SortableOutlineItem
                    key={lesson.id}
                    id={lesson.id}
                    isSelected={selectedLessonId === lesson.id}
                    onClick={() => onSelectLesson(lesson.id)}
                    icon={BookOpen}
                    title={lesson.title}
                    subtitle={`${(lesson.blocks || []).length}`}
                    dripLabel={formatAvailabilityLabel(lesson)}
                  />
                ))}
              </SortableContext>
            </DndContext>
          )}
        </div>
      )}
    </div>
  );
}

function VideoBlockEditor({ block, onChange, defaultVideoThreshold }) {
  const content = block.content || {};
  const source = content.source === 'external' ? 'external' : 'mux';
  const [videoSearch, setVideoSearch] = useState('');
  const [showUploader, setShowUploader] = useState(false);

  const { data: videoLibraryData, refetch: refetchVideos } = useQuery({
    queryKey: ['lms-video-library', videoSearch],
    queryFn: () => lmsApi.listVideos(videoSearch),
    enabled: source === 'mux',
  });

  const videos = videoLibraryData?.videos || [];
  const uploadPolicy = videoLibraryData?.uploadPolicy || { configured: true, uploadsRestricted: false };
  const selectedVideoId = block.video_asset_id || content.video_asset_id || null;
  const selectedVideo =
    block.video_asset || videos.find((v) => v.id === selectedVideoId) || null;

  const parsedExternal = useMemo(
    () => (source === 'external' ? parseExternalVideoUrl(content.external_url || '') : null),
    [source, content.external_url]
  );

  const setContentPatch = (patch, extraBlockPatch = {}) => {
    onChange({
      ...extraBlockPatch,
      content: { ...content, ...patch },
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={source === 'mux' ? 'default' : 'outline'}
          onClick={() =>
            setContentPatch({
              source: 'mux',
              watch_threshold_percent: content.watch_threshold_percent ?? defaultVideoThreshold ?? 90,
            })
          }
          data-testid="button-video-source-mux"
        >
          iConnect Hosted Video (Mux)
        </Button>
        <Button
          type="button"
          size="sm"
          variant={source === 'external' ? 'default' : 'outline'}
          onClick={() =>
            setContentPatch(
              { source: 'external', video_asset_id: null, watch_threshold_enabled: false },
              { video_asset_id: null, video_asset: null }
            )
          }
          data-testid="button-video-source-external"
        >
          External Embed (YouTube / Vimeo)
        </Button>
      </div>

      {source === 'mux' ? (
        <div className="space-y-3">
          {selectedVideoId && (
            <div className="rounded-lg border bg-slate-50 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">
                    {selectedVideo?.title || 'Selected Hosted Video'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {selectedVideo?.duration_seconds
                      ? formatVideoDuration(selectedVideo.duration_seconds)
                      : 'Mux Asset'}
                    {selectedVideo?.status ? ` • ${selectedVideo.status}` : ''}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-xs text-red-600 h-7"
                  onClick={() =>
                    setContentPatch({ video_asset_id: null }, { video_asset_id: null, video_asset: null })
                  }
                >
                  Change Video
                </Button>
              </div>
              {selectedVideo?.status === 'ready' && (
                <SecureVideoPlayer
                  videoAssetId={selectedVideoId}
                  title={block.title || selectedVideo.title}
                  reportUsage={false}
                />
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <Label className="text-xs font-medium text-slate-700">
              {selectedVideoId ? 'Or select another hosted video' : 'Select from Video Library or Upload New'}
            </Label>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => setShowUploader((v) => !v)}
            >
              <Upload className="w-3 h-3 mr-1" />
              {showUploader ? 'Hide Uploader' : 'Upload New Video'}
            </Button>
          </div>

          {showUploader && (
            <VideoUploader
              compact
              multiple={false}
              configured={uploadPolicy.configured}
              uploadsRestricted={uploadPolicy.uploadsRestricted}
              restrictionReason={uploadPolicy.restrictionReason}
              onUploadCreated={(asset) => {
                setContentPatch(
                  { source: 'mux', video_asset_id: asset.id },
                  { video_asset_id: asset.id, video_asset: asset }
                );
              }}
              onVideoReady={(asset) => {
                refetchVideos();
                setContentPatch(
                  { source: 'mux', video_asset_id: asset.id },
                  { video_asset_id: asset.id, video_asset: asset }
                );
                setShowUploader(false);
                toast.success(`Video "${asset.title}" ready and attached`);
              }}
              onSelectVideo={(asset) => {
                setContentPatch(
                  { source: 'mux', video_asset_id: asset.id },
                  { video_asset_id: asset.id, video_asset: asset }
                );
                setShowUploader(false);
              }}
            />
          )}

          <div className="space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={videoSearch}
                onChange={(e) => setVideoSearch(e.target.value)}
                placeholder="Search workspace video library…"
                className="pl-8 h-8 text-xs"
              />
            </div>
            <div className="max-h-40 overflow-y-auto rounded-md border divide-y bg-white">
              {videos.length === 0 ? (
                <p className="p-3 text-xs text-slate-500 text-center">
                  No hosted videos found. Upload a video above or switch to an external embed.
                </p>
              ) : (
                videos.map((vid) => {
                  const active = vid.id === selectedVideoId;
                  return (
                    <button
                      key={vid.id}
                      type="button"
                      onClick={() =>
                        setContentPatch(
                          { source: 'mux', video_asset_id: vid.id },
                          { video_asset_id: vid.id, video_asset: vid }
                        )
                      }
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-slate-50 ${
                        active ? 'bg-primary/5 font-medium' : ''
                      }`}
                    >
                      <span className="truncate flex items-center gap-2">
                        {active && <CheckCircle2 className="w-3.5 h-3.5 text-primary shrink-0" />}
                        <span className="truncate">{vid.title}</span>
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {vid.duration_seconds ? formatVideoDuration(vid.duration_seconds) : vid.status}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Watched-percentage threshold rule (tracked Mux sources only) */}
          <div className="rounded-lg border bg-blue-50/40 border-blue-100 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label className="text-xs font-medium text-slate-900">
                  Require watched percentage to complete
                </Label>
                <p className="text-[11px] text-slate-500">
                  Tracked automatically on iConnect hosted videos. Defaults to {defaultVideoThreshold || 90}%.
                </p>
              </div>
              <Switch
                checked={Boolean(content.watch_threshold_enabled)}
                onCheckedChange={(checked) =>
                  setContentPatch({
                    watch_threshold_enabled: checked,
                    watch_threshold_percent:
                      content.watch_threshold_percent ?? defaultVideoThreshold ?? 90,
                  })
                }
                data-testid="switch-video-watch-threshold"
              />
            </div>

            {content.watch_threshold_enabled && (
              <div className="flex items-center gap-2 pt-1">
                <Label className="text-xs text-slate-700">Minimum watched:</Label>
                <Input
                  type="number"
                  min={1}
                  max={100}
                  className="w-20 h-8 text-xs bg-white"
                  value={content.watch_threshold_percent ?? defaultVideoThreshold ?? 90}
                  onChange={(e) =>
                    setContentPatch({
                      watch_threshold_percent: Math.min(100, Math.max(1, Number(e.target.value) || 90)),
                    })
                  }
                  data-testid="input-video-watch-threshold"
                />
                <span className="text-xs text-slate-600">%</span>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">YouTube or Vimeo URL</Label>
            <Input
              value={content.external_url || ''}
              onChange={(e) => setContentPatch({ external_url: e.target.value })}
              placeholder="https://www.youtube.com/watch?v=... or https://vimeo.com/..."
              className="h-9 text-xs"
              data-testid="input-external-video-url"
            />
            <p className="text-[11px] text-slate-500">
              Watched-percentage tracking is available only for iConnect hosted (Mux) videos.
            </p>
          </div>
          {content.external_url && (
            <SecureVideoPlayer
              externalUrl={content.external_url}
              title={block.title || 'External video'}
              reportUsage={false}
            />
          )}
          {content.external_url && !parsedExternal && (
            <p className="text-xs text-amber-700">Enter a valid HTTPS YouTube or Vimeo link.</p>
          )}
        </div>
      )}
    </div>
  );
}

function EventWebinarBlockEditor({ block, onChange }) {
  const content = block.content || {};
  const [search, setSearch] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['lms-events', search],
    queryFn: () => lmsApi.listEvents(search),
  });

  const events = data?.events || [];

  return (
    <div className="space-y-3">
      {content.event_id && (
        <div className="rounded-md border border-indigo-200 bg-indigo-50/50 p-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {content.event_title || 'Linked Event'}
            </p>
            {content.event_start_date && (
              <p className="text-[11px] text-slate-600">
                {new Date(content.event_start_date).toLocaleString()}
              </p>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-xs text-red-600"
            onClick={() =>
              onChange({
                content: {
                  ...content,
                  event_id: null,
                  event_title: '',
                  event_start_date: null,
                },
              })
            }
          >
            Unlink
          </Button>
        </div>
      )}

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search iConnect events & webinars…"
          className="pl-8 h-8 text-xs"
        />
      </div>

      <div className="max-h-40 overflow-y-auto rounded-md border divide-y bg-white">
        {isLoading ? (
          <p className="p-3 text-xs text-slate-500 text-center">Loading events…</p>
        ) : events.length === 0 ? (
          <p className="p-3 text-xs text-slate-500 text-center">No iConnect events found.</p>
        ) : (
          events.map((evt) => {
            const active = content.event_id === evt.id;
            return (
              <button
                key={`${evt.event_kind}-${evt.id}`}
                type="button"
                onClick={() =>
                  onChange({
                    title: block.title || evt.title,
                    content: {
                      ...content,
                      event_id: evt.id,
                      event_kind: evt.event_kind,
                      event_title: evt.title,
                      event_start_date: evt.start_date,
                    },
                  })
                }
                className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-slate-50 ${
                  active ? 'bg-indigo-50 font-medium' : ''
                }`}
              >
                <span className="truncate">{evt.title}<SampleMark id={evt.id} /></span>
                <span className="text-[11px] text-slate-400 shrink-0">
                  {evt.start_date ? new Date(evt.start_date).toLocaleDateString() : 'No date'}
                </span>
              </button>
            );
          })
        )}
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs">Attendance / Session Notes (optional)</Label>
        <Textarea
          rows={2}
          value={content.notes || ''}
          onChange={(e) => onChange({ content: { ...content, notes: e.target.value } })}
          placeholder="Instructions for joining the live session or watching the recording…"
          className="text-xs"
        />
      </div>
    </div>
  );
}

function SortableBlockCard({ block, courseId, defaultVideoThreshold, onChange, onDelete }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
  });
  const [uploading, setUploading] = useState(false);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
  };

  const Icon = BLOCK_ICON_MAP[block.block_type] || FileText;
  const meta = LESSON_BLOCK_TYPES.find((b) => b.type === block.block_type);
  const content = block.content || {};

  const handleFileUpload = async (file, uploadType, contentMapper) => {
    if (!file) return;
    setUploading(true);
    try {
      const uploaded = await lmsApi.uploadFile(file, uploadType, courseId);
      onChange({
        content: {
          ...content,
          ...contentMapper(uploaded),
        },
      });
      toast.success(`Uploaded "${file.name}"`);
    } catch (err) {
      toast.error(err.message || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="rounded-lg border border-slate-200 bg-white overflow-hidden"
      data-testid={`lesson-block-${block.block_type}`}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 border-b">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            {...attributes}
            {...listeners}
            className="cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-600"
            aria-label="Reorder content block"
          >
            <GripVertical className="w-4 h-4" />
          </button>
          <Badge variant="secondary" className="text-[11px] shrink-0 flex items-center gap-1">
            <Icon className="w-3 h-3" />
            {meta?.label || block.block_type}
          </Badge>
          <Input
            value={block.title || ''}
            onChange={(e) => onChange({ title: e.target.value })}
            placeholder="Block heading (optional)"
            className="h-7 text-xs bg-white border-slate-200 max-w-xs"
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-slate-400 hover:text-red-600 shrink-0"
          onClick={onDelete}
          aria-label="Remove content block"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
      </div>

      <div className="p-3.5 space-y-3">
        {block.block_type === 'rich_text' && (
          <SimpleRichTextEditor
            content={content.html || ''}
            onChange={(html) => onChange({ content: { ...content, html } })}
            placeholder="Write lesson content…"
          />
        )}

        {block.block_type === 'image' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex">
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    handleFileUpload(e.target.files?.[0], 'lms-image', (up) => ({
                      url: up.file_url,
                      file_name: up.file_name,
                    }));
                    e.target.value = '';
                  }}
                />
                <Button type="button" size="sm" variant="outline" asChild disabled={uploading}>
                  <span className="cursor-pointer">
                    {uploading ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Upload className="w-3.5 h-3.5 mr-1.5" />}
                    Upload Image
                  </span>
                </Button>
              </label>
              <Input
                value={content.url || ''}
                onChange={(e) => onChange({ content: { ...content, url: e.target.value } })}
                placeholder="Or paste image URL"
                className="h-8 text-xs flex-1 min-w-[200px]"
              />
            </div>
            {content.url && (
              <img
                src={content.url}
                alt={content.alt || 'Preview'}
                className="max-h-48 rounded border object-contain bg-slate-50"
              />
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Input
                value={content.alt || ''}
                onChange={(e) => onChange({ content: { ...content, alt: e.target.value } })}
                placeholder="Alt text for accessibility"
                className="h-8 text-xs"
              />
              <Input
                value={content.caption || ''}
                onChange={(e) => onChange({ content: { ...content, caption: e.target.value } })}
                placeholder="Optional caption"
                className="h-8 text-xs"
              />
            </div>
          </div>
        )}

        {block.block_type === 'video' && (
          <VideoBlockEditor
            block={block}
            onChange={onChange}
            defaultVideoThreshold={defaultVideoThreshold}
          />
        )}

        {block.block_type === 'audio' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex">
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    handleFileUpload(e.target.files?.[0], 'lms-audio', (up) => ({
                      url: up.file_url,
                      file_name: up.file_name,
                      storage_path: up.storage_path,
                      bucket: up.bucket,
                    }));
                    e.target.value = '';
                  }}
                />
                <Button type="button" size="sm" variant="outline" asChild disabled={uploading}>
                  <span className="cursor-pointer">
                    {uploading ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Upload className="w-3.5 h-3.5 mr-1.5" />}
                    Upload Audio (Private)
                  </span>
                </Button>
              </label>
              {content.file_name && (
                <Badge variant="outline" className="text-xs">
                  {content.file_name}
                </Badge>
              )}
            </div>
            <Textarea
              rows={2}
              value={content.transcript || ''}
              onChange={(e) => onChange({ content: { ...content, transcript: e.target.value } })}
              placeholder="Optional audio transcript for accessibility…"
              className="text-xs"
            />
          </div>
        )}

        {(block.block_type === 'pdf' || block.block_type === 'resource') && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex">
                <input
                  type="file"
                  accept={block.block_type === 'pdf' ? 'application/pdf,.pdf' : '*/*'}
                  className="hidden"
                  onChange={(e) => {
                    handleFileUpload(
                      e.target.files?.[0],
                      block.block_type === 'pdf' ? 'lms-pdf' : 'lms-resource',
                      (up) => ({
                        url: up.file_url,
                        file_name: up.file_name,
                        file_size: up.file_size,
                        mime_type: up.mime_type,
                        storage_path: up.storage_path,
                        bucket: up.bucket,
                      })
                    );
                    e.target.value = '';
                  }}
                />
                <Button type="button" size="sm" variant="outline" asChild disabled={uploading}>
                  <span className="cursor-pointer">
                    {uploading ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Upload className="w-3.5 h-3.5 mr-1.5" />}
                    {block.block_type === 'pdf' ? 'Upload Private PDF' : 'Upload Private Resource'}
                  </span>
                </Button>
              </label>
              {content.file_name && (
                <Badge variant="outline" className="text-xs">
                  {content.file_name}
                  {content.file_size ? ` (${(content.file_size / (1024 * 1024)).toFixed(2)} MB)` : ''}
                </Badge>
              )}
            </div>
            <Input
              value={content.description || ''}
              onChange={(e) => onChange({ content: { ...content, description: e.target.value } })}
              placeholder="Short description of this file (optional)"
              className="h-8 text-xs"
            />
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600">Allow learners to download file</span>
              <Switch
                checked={content.allow_download !== false}
                onCheckedChange={(checked) =>
                  onChange({ content: { ...content, allow_download: checked } })
                }
              />
            </div>
          </div>
        )}

        {block.block_type === 'external_link' && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Input
                value={content.url || ''}
                onChange={(e) => onChange({ content: { ...content, url: e.target.value } })}
                placeholder="https://example.org/reading"
                className="h-8 text-xs"
              />
              <Input
                value={content.label || ''}
                onChange={(e) => onChange({ content: { ...content, label: e.target.value } })}
                placeholder="Button label (e.g. Read Guidance)"
                className="h-8 text-xs"
              />
            </div>
            <Input
              value={content.description || ''}
              onChange={(e) => onChange({ content: { ...content, description: e.target.value } })}
              placeholder="Brief note about this link (optional)"
              className="h-8 text-xs"
            />
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600">Open in a new browser tab</span>
              <Switch
                checked={content.open_in_new_tab !== false}
                onCheckedChange={(checked) =>
                  onChange({ content: { ...content, open_in_new_tab: checked } })
                }
              />
            </div>
          </div>
        )}

        {block.block_type === 'event_webinar' && (
          <EventWebinarBlockEditor block={block} onChange={onChange} />
        )}

        {(block.block_type === 'quiz' || block.block_type === 'assignment') && (
          <AssessmentBlockEditor block={block} onChange={onChange} />
        )}
      </div>
    </div>
  );
}

/**
 * Visual drag-and-drop Course -> optional Modules -> Lessons -> Content Blocks builder.
 */
export default function CourseContentBuilder({
  courseId,
  modules,
  standaloneLessons,
  sequentialLearning,
  defaultVideoThreshold = 90,
  onChange,
}) {
  const [selectedType, setSelectedType] = useState(null); // 'module' | 'lesson' | null
  const [selectedId, setSelectedId] = useState(null);
  const [collapsedModules, setCollapsedModules] = useState({});

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const emit = (next) => {
    onChange({
      modules: next.modules ?? modules,
      standalone_lessons: next.standalone_lessons ?? standaloneLessons,
      sequential_learning:
        next.sequential_learning !== undefined ? next.sequential_learning : sequentialLearning,
    });
  };

  // Locate currently selected module or lesson
  const selectedModule =
    selectedType === 'module' ? modules.find((m) => m.id === selectedId) || null : null;

  const selectedLessonInfo = useMemo(() => {
    if (selectedType !== 'lesson' || !selectedId) return null;
    const standalone = standaloneLessons.find((l) => l.id === selectedId);
    if (standalone) return { lesson: standalone, moduleId: null };
    for (const mod of modules) {
      const found = (mod.lessons || []).find((l) => l.id === selectedId);
      if (found) return { lesson: found, moduleId: mod.id };
    }
    return null;
  }, [selectedType, selectedId, standaloneLessons, modules]);

  const handleAddModule = () => {
    const newMod = {
      id: makeLocalId('mod'),
      title: `Module ${modules.length + 1}`,
      description: '',
      availability_mode: 'immediate',
      availability_days_after_enrolment: null,
      availability_date: null,
      lessons: [],
    };
    emit({ modules: [...modules, newMod] });
    setSelectedType('module');
    setSelectedId(newMod.id);
  };

  const handleAddLesson = (targetModuleId = null) => {
    const newLesson = {
      id: makeLocalId('les'),
      module_id: targetModuleId,
      title: 'New Lesson',
      summary: '',
      estimated_duration_minutes: null,
      is_required: true,
      availability_mode: 'immediate',
      availability_days_after_enrolment: null,
      availability_date: null,
      blocks: [],
    };

    if (!targetModuleId) {
      emit({ standalone_lessons: [...standaloneLessons, newLesson] });
    } else {
      emit({
        modules: modules.map((m) =>
          m.id === targetModuleId ? { ...m, lessons: [...(m.lessons || []), newLesson] } : m
        ),
      });
      setCollapsedModules((prev) => ({ ...prev, [targetModuleId]: false }));
    }
    setSelectedType('lesson');
    setSelectedId(newLesson.id);
  };

  const handleUpdateModule = (moduleId, patch) => {
    emit({
      modules: modules.map((m) => (m.id === moduleId ? { ...m, ...patch } : m)),
    });
  };

  const handleDeleteModule = (moduleId) => {
    emit({ modules: modules.filter((m) => m.id !== moduleId) });
    if (selectedType === 'module' && selectedId === moduleId) {
      setSelectedType(null);
      setSelectedId(null);
    }
  };

  const handleUpdateLesson = (lessonId, patch) => {
    if (standaloneLessons.some((l) => l.id === lessonId)) {
      emit({
        standalone_lessons: standaloneLessons.map((l) =>
          l.id === lessonId ? { ...l, ...patch } : l
        ),
      });
      return;
    }
    emit({
      modules: modules.map((m) => ({
        ...m,
        lessons: (m.lessons || []).map((l) => (l.id === lessonId ? { ...l, ...patch } : l)),
      })),
    });
  };

  const handleMoveLessonToModule = (lessonId, nextModuleId) => {
    if (!selectedLessonInfo) return;
    const { lesson, moduleId: prevModuleId } = selectedLessonInfo;
    if (prevModuleId === nextModuleId) return;

    const updatedLesson = { ...lesson, module_id: nextModuleId };
    let nextStandalone = standaloneLessons.filter((l) => l.id !== lessonId);
    let nextModules = modules.map((m) => ({
      ...m,
      lessons: (m.lessons || []).filter((l) => l.id !== lessonId),
    }));

    if (!nextModuleId) {
      nextStandalone = [...nextStandalone, updatedLesson];
    } else {
      nextModules = nextModules.map((m) =>
        m.id === nextModuleId ? { ...m, lessons: [...m.lessons, updatedLesson] } : m
      );
    }

    emit({ modules: nextModules, standalone_lessons: nextStandalone });
  };

  const handleDeleteLesson = (lessonId) => {
    emit({
      standalone_lessons: standaloneLessons.filter((l) => l.id !== lessonId),
      modules: modules.map((m) => ({
        ...m,
        lessons: (m.lessons || []).filter((l) => l.id !== lessonId),
      })),
    });
    if (selectedType === 'lesson' && selectedId === lessonId) {
      setSelectedType(null);
      setSelectedId(null);
    }
  };

  const handleAddBlock = (blockType) => {
    if (!selectedLessonInfo) return;
    const { lesson } = selectedLessonInfo;
    const defaultContent =
      blockType === 'video'
        ? {
            source: 'mux',
            video_asset_id: null,
            watch_threshold_enabled: false,
            watch_threshold_percent: defaultVideoThreshold || 90,
          }
        : blockType === 'rich_text'
          ? { html: '' }
          : blockType === 'external_link'
            ? { url: '', label: 'Open Link', description: '', open_in_new_tab: true }
            : blockType === 'pdf' || blockType === 'resource'
              ? { url: '', file_name: '', description: '', allow_download: true }
              : {};

    const isAssessmentBlock = blockType === 'quiz' || blockType === 'assignment';
    const initialAssessment = isAssessmentBlock ? createDefaultAssessment(blockType) : null;

    const newBlock = {
      id: makeLocalId('blk'),
      block_type: blockType,
      title: initialAssessment ? initialAssessment.title : '',
      content: isAssessmentBlock ? { assessment_type: blockType } : defaultContent,
      video_asset_id: null,
      ...(initialAssessment ? { assessment: initialAssessment } : {}),
    };

    handleUpdateLesson(lesson.id, {
      blocks: [...(lesson.blocks || []), newBlock],
    });
  };

  const handleUpdateBlock = (lessonId, blockId, patch) => {
    if (!selectedLessonInfo) return;
    const nextBlocks = (selectedLessonInfo.lesson.blocks || []).map((b) =>
      b.id === blockId ? { ...b, ...patch } : b
    );
    handleUpdateLesson(lessonId, { blocks: nextBlocks });
  };

  const handleDeleteBlock = (lessonId, blockId) => {
    if (!selectedLessonInfo) return;
    const nextBlocks = (selectedLessonInfo.lesson.blocks || []).filter((b) => b.id !== blockId);
    handleUpdateLesson(lessonId, { blocks: nextBlocks });
  };

  const handleModuleDragEnd = (event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = modules.findIndex((m) => m.id === active.id);
    const newIndex = modules.findIndex((m) => m.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    emit({ modules: arrayMove(modules, oldIndex, newIndex) });
  };

  const handleStandaloneDragEnd = (event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = standaloneLessons.findIndex((l) => l.id === active.id);
    const newIndex = standaloneLessons.findIndex((l) => l.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    emit({ standalone_lessons: arrayMove(standaloneLessons, oldIndex, newIndex) });
  };

  const handleBlockDragEnd = (event) => {
    if (!selectedLessonInfo) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const blocks = selectedLessonInfo.lesson.blocks || [];
    const oldIndex = blocks.findIndex((b) => b.id === active.id);
    const newIndex = blocks.findIndex((b) => b.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    handleUpdateLesson(selectedLessonInfo.lesson.id, {
      blocks: arrayMove(blocks, oldIndex, newIndex),
    });
  };

  return (
    <div className="space-y-4" data-testid="course-content-builder">
      {/* Top progression bar */}
      <Card>
        <CardContent className="py-3.5 px-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3">
            <Switch
              id="sequential-learning-toggle"
              checked={Boolean(sequentialLearning)}
              onCheckedChange={(checked) => emit({ sequential_learning: checked })}
              data-testid="switch-sequential-learning"
            />
            <div>
              <Label htmlFor="sequential-learning-toggle" className="text-sm font-medium flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-500" />
                Sequential Learning
              </Label>
              <p className="text-xs text-slate-500">
                When enabled, learners must complete lessons in order before advancing.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleAddModule}
              data-testid="button-add-module"
            >
              <Layers className="w-3.5 h-3.5 mr-1.5" />
              Add Module
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => handleAddLesson(null)}
              data-testid="button-add-standalone-lesson"
            >
              <Plus className="w-3.5 h-3.5 mr-1.5" />
              Add Lesson
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Split builder: Outline left, Editor right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Course Outline */}
        <Card className="lg:col-span-4">
          <CardHeader className="py-3 px-4 border-b">
            <CardTitle className="text-sm font-semibold">Course Outline</CardTitle>
          </CardHeader>
          <CardContent className="p-3 space-y-3">
            {standaloneLessons.length === 0 && modules.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <BookOpen className="w-7 h-7 text-slate-300 mx-auto" />
                <p className="text-xs text-slate-500">
                  Add standalone lessons directly, or group lessons inside optional modules.
                </p>
              </div>
            ) : (
              <>
                {standaloneLessons.length > 0 && (
                  <div className="space-y-1">
                    {modules.length > 0 && (
                      <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400 px-1">
                        Standalone Lessons
                      </p>
                    )}
                    <DndContext
                      sensors={sensors}
                      collisionDetection={closestCenter}
                      onDragEnd={handleStandaloneDragEnd}
                    >
                      <SortableContext
                        items={standaloneLessons.map((l) => l.id)}
                        strategy={verticalListSortingStrategy}
                      >
                        {standaloneLessons.map((lesson) => (
                          <SortableOutlineItem
                            key={lesson.id}
                            id={lesson.id}
                            isSelected={selectedType === 'lesson' && selectedId === lesson.id}
                            onClick={() => {
                              setSelectedType('lesson');
                              setSelectedId(lesson.id);
                            }}
                            icon={BookOpen}
                            title={lesson.title}
                            subtitle={`${(lesson.blocks || []).length}`}
                            dripLabel={formatAvailabilityLabel(lesson)}
                          />
                        ))}
                      </SortableContext>
                    </DndContext>
                  </div>
                )}

                {modules.length > 0 && (
                  <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={handleModuleDragEnd}
                  >
                    <SortableContext
                      items={modules.map((m) => m.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="space-y-2">
                        {modules.map((mod) => (
                          <SortableModuleGroup
                            key={mod.id}
                            module={mod}
                            isSelected={selectedType === 'module' && selectedId === mod.id}
                            collapsed={Boolean(collapsedModules[mod.id])}
                            onToggleCollapse={() =>
                              setCollapsedModules((prev) => ({
                                ...prev,
                                [mod.id]: !prev[mod.id],
                              }))
                            }
                            onSelectModule={() => {
                              setSelectedType('module');
                              setSelectedId(mod.id);
                            }}
                            onAddLesson={() => handleAddLesson(mod.id)}
                            selectedLessonId={selectedType === 'lesson' ? selectedId : null}
                            onSelectLesson={(lessonId) => {
                              setSelectedType('lesson');
                              setSelectedId(lessonId);
                            }}
                            onReorderLessons={(moduleId, nextLessons) => {
                              handleUpdateModule(moduleId, { lessons: nextLessons });
                            }}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {/* Right: Selected Module or Lesson Inspector */}
        <div className="lg:col-span-8 space-y-4">
          {selectedModule ? (
            <Card data-testid="module-inspector">
              <CardHeader className="py-3.5 px-4 border-b flex flex-row items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-primary" />
                  <CardTitle className="text-sm font-semibold">Module Settings</CardTitle>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-red-600 hover:text-red-700 h-8"
                  onClick={() => handleDeleteModule(selectedModule.id)}
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1" />
                  Delete Module
                </Button>
              </CardHeader>
              <CardContent className="p-4 space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="module-title">Module Title *</Label>
                  <Input
                    id="module-title"
                    value={selectedModule.title}
                    onChange={(e) => handleUpdateModule(selectedModule.id, { title: e.target.value })}
                    data-testid="input-module-title"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="module-desc">Description (optional)</Label>
                  <Textarea
                    id="module-desc"
                    rows={3}
                    value={selectedModule.description || ''}
                    onChange={(e) =>
                      handleUpdateModule(selectedModule.id, { description: e.target.value })
                    }
                    placeholder="Short overview of what this module covers…"
                  />
                </div>
                <AvailabilityControls
                  value={selectedModule}
                  onChange={(patch) => handleUpdateModule(selectedModule.id, patch)}
                  label="Module Drip Release"
                />
                <div className="pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleAddLesson(selectedModule.id)}
                  >
                    <Plus className="w-3.5 h-3.5 mr-1.5" />
                    Add Lesson to This Module
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : selectedLessonInfo ? (
            <div className="space-y-4" data-testid="lesson-inspector">
              <Card>
                <CardHeader className="py-3.5 px-4 border-b flex flex-row items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-primary" />
                    <CardTitle className="text-sm font-semibold">Lesson Details</CardTitle>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-red-600 hover:text-red-700 h-8"
                    onClick={() => handleDeleteLesson(selectedLessonInfo.lesson.id)}
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1" />
                    Delete Lesson
                  </Button>
                </CardHeader>
                <CardContent className="p-4 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2 space-y-1.5">
                      <Label htmlFor="lesson-title">Lesson Title *</Label>
                      <Input
                        id="lesson-title"
                        value={selectedLessonInfo.lesson.title}
                        onChange={(e) =>
                          handleUpdateLesson(selectedLessonInfo.lesson.id, { title: e.target.value })
                        }
                        data-testid="input-lesson-title"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="lesson-duration">Duration (mins)</Label>
                      <Input
                        id="lesson-duration"
                        type="number"
                        min={0}
                        value={selectedLessonInfo.lesson.estimated_duration_minutes ?? ''}
                        onChange={(e) =>
                          handleUpdateLesson(selectedLessonInfo.lesson.id, {
                            estimated_duration_minutes:
                              e.target.value === '' ? null : Math.max(0, parseInt(e.target.value, 10) || 0),
                          })
                        }
                        placeholder="e.g. 15"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="lesson-summary">Summary (optional)</Label>
                    <Input
                      id="lesson-summary"
                      value={selectedLessonInfo.lesson.summary || ''}
                      onChange={(e) =>
                        handleUpdateLesson(selectedLessonInfo.lesson.id, { summary: e.target.value })
                      }
                      placeholder="Brief takeaway shown under the lesson title"
                    />
                  </div>

                  {modules.length > 0 && (
                    <div className="space-y-1.5">
                      <Label>Module Placement</Label>
                      <Select
                        value={selectedLessonInfo.moduleId || '__standalone__'}
                        onValueChange={(val) =>
                          handleMoveLessonToModule(
                            selectedLessonInfo.lesson.id,
                            val === '__standalone__' ? null : val
                          )
                        }
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__standalone__">Standalone (no module)</SelectItem>
                          {modules.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  <AvailabilityControls
                    value={selectedLessonInfo.lesson}
                    onChange={(patch) => handleUpdateLesson(selectedLessonInfo.lesson.id, patch)}
                    label="Lesson Drip Release"
                  />
                </CardContent>
              </Card>

              {/* Lesson Content Blocks */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Content Blocks ({(selectedLessonInfo.lesson.blocks || []).length})
                  </h3>

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" size="sm" data-testid="button-add-content-block">
                        <Plus className="w-3.5 h-3.5 mr-1.5" />
                        Add Content Block
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-64">
                      {LESSON_BLOCK_TYPES.map((bt) => {
                        const BtIcon = BLOCK_ICON_MAP[bt.type] || FileText;
                        return (
                          <DropdownMenuItem
                            key={bt.type}
                            onClick={() => handleAddBlock(bt.type)}
                            data-testid={`menu-add-block-${bt.type}`}
                          >
                            <BtIcon className="w-4 h-4 mr-2 text-primary shrink-0" />
                            <div className="min-w-0">
                              <p className="text-xs font-medium">{bt.label}</p>
                              <p className="text-[11px] text-slate-500 truncate">{bt.description}</p>
                            </div>
                          </DropdownMenuItem>
                        );
                      })}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                {(selectedLessonInfo.lesson.blocks || []).length === 0 ? (
                  <Card className="border-dashed">
                    <CardContent className="py-10 text-center space-y-2">
                      <p className="text-sm font-medium text-slate-700">No content blocks yet</p>
                      <p className="text-xs text-slate-500">
                        Add rich text, images, Mux or external videos, audio, private PDFs, downloadable resources, external links, or linked iConnect events.
                      </p>
                    </CardContent>
                  </Card>
                ) : (
                  <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={handleBlockDragEnd}
                  >
                    <SortableContext
                      items={(selectedLessonInfo.lesson.blocks || []).map((b) => b.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="space-y-3">
                        {(selectedLessonInfo.lesson.blocks || []).map((blk) => (
                          <SortableBlockCard
                            key={blk.id}
                            block={blk}
                            courseId={courseId}
                            defaultVideoThreshold={defaultVideoThreshold}
                            onChange={(patch) =>
                              handleUpdateBlock(selectedLessonInfo.lesson.id, blk.id, patch)
                            }
                            onDelete={() =>
                              handleDeleteBlock(selectedLessonInfo.lesson.id, blk.id)
                            }
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                )}
              </div>
            </div>
          ) : (
            <Card className="border-dashed">
              <CardContent className="py-16 text-center space-y-2">
                <Layers className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">
                  Select a module or lesson from the outline
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Drag handles reorder modules, lessons, and content blocks. Click &ldquo;Add Module&rdquo; or &ldquo;Add Lesson&rdquo; above to begin building your course.
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
