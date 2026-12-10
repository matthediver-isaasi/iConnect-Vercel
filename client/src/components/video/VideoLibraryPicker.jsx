import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Video,
  Upload,
  Link2,
  Search,
  ShieldCheck,
  ExternalLink,
  Subtitles,
  Trash2,
  Loader2,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Lock,
} from 'lucide-react';
import { toast } from 'sonner';
import VideoUploader from './VideoUploader';
import VideoCaptionEditor from './VideoCaptionEditor';
import {
  formatVideoDuration,
  parseExternalVideoUrl,
  VIDEO_STATUS_META,
} from '@/lib/videoUtils';

/**
 * Shared reusable Video Media Picker.
 *
 * Allows tenant admins to:
 * 1. Pick an existing securely hosted iConnect video from the tenant library
 * 2. Drag and drop / upload a new video directly without leaving the workflow
 * 3. Optionally embed an externally hosted YouTube or Vimeo video (clearly distinguished
 *    from securely hosted iConnect videos)
 */
export default function VideoLibraryPicker({
  onSelect,
  selectedVideoAssetId = null,
  allowExternalEmbed = true,
  defaultTab = 'library',
  className = '',
}) {
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [videos, setVideos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [uploadPolicy, setUploadPolicy] = useState({
    configured: true,
    uploadsRestricted: false,
    restrictionReason: null,
    warnings: [],
  });
  const [captionVideo, setCaptionVideo] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  // External embed state
  const [externalInput, setExternalInput] = useState('');
  const [externalTitle, setExternalTitle] = useState('');

  const parsedExternal = useMemo(() => parseExternalVideoUrl(externalInput), [externalInput]);

  const fetchVideos = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      params.set('limit', '50');

      const res = await fetch(`/api/videos?${params.toString()}`, {
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to load video library');
      }
      const data = await res.json();
      setVideos(Array.isArray(data.videos) ? data.videos : []);
      if (data.uploadPolicy) {
        setUploadPolicy(data.uploadPolicy);
      }
    } catch (err) {
      toast.error(err.message || 'Could not load video library');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchVideos();
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchVideos]);

  const handleSelectHosted = (video) => {
    onSelect?.({
      sourceType: 'hosted',
      videoAssetId: video.id,
      title: video.title,
      durationSeconds: video.duration_seconds,
      status: video.status,
      thumbnailUrl: video.thumbnail_url,
      captionTracks: video.caption_tracks || [],
    });
  };

  const handleSelectExternal = () => {
    if (!parsedExternal) {
      toast.error('Enter a valid HTTPS YouTube or Vimeo video URL');
      return;
    }
    onSelect?.({
      sourceType: 'external',
      provider: parsedExternal.provider,
      providerLabel: parsedExternal.providerLabel,
      videoId: parsedExternal.videoId,
      url: parsedExternal.canonicalUrl,
      embedUrl: parsedExternal.embedUrl,
      title: externalTitle.trim() || `${parsedExternal.providerLabel} video`,
    });
  };

  const handleDeleteVideo = async (video) => {
    setDeletingId(video.id);
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(video.id)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409) {
          toast.error(data.error || 'This video is in use or under a retention hold and cannot be deleted');
        } else {
          toast.error(data.error || 'Failed to delete video');
        }
        return;
      }
      setVideos((prev) => prev.filter((v) => v.id !== video.id));
      toast.success('Video deleted');
    } catch (err) {
      toast.error(err.message || 'Failed to delete video');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className={`space-y-4 ${className}`} data-testid="video-library-picker">
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className={`grid w-full ${allowExternalEmbed ? 'grid-cols-3' : 'grid-cols-2'}`}>
          <TabsTrigger value="library" data-testid="tab-video-library">
            <Video className="w-4 h-4 mr-2" />
            Video Library
          </TabsTrigger>
          <TabsTrigger value="upload" data-testid="tab-video-upload">
            <Upload className="w-4 h-4 mr-2" />
            Upload Video
          </TabsTrigger>
          {allowExternalEmbed && (
            <TabsTrigger value="external" data-testid="tab-video-external">
              <Link2 className="w-4 h-4 mr-2" />
              External Embed
            </TabsTrigger>
          )}
        </TabsList>

        {/* Tab 1: Existing Tenant Video Library */}
        <TabsContent value="library" className="space-y-4 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search hosted videos..."
                className="pl-9"
                data-testid="input-search-videos"
              />
            </div>
            <div className="flex items-center gap-1">
              {['all', 'ready', 'processing', 'failed'].map((st) => (
                <Button
                  key={st}
                  type="button"
                  size="sm"
                  variant={statusFilter === st ? 'default' : 'outline'}
                  className="text-xs capitalize"
                  onClick={() => setStatusFilter(st)}
                >
                  {st}
                </Button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground">
              <Loader2 className="w-5 h-5 animate-spin mr-2" />
              Loading videos...
            </div>
          ) : videos.length === 0 ? (
            <div className="border rounded-lg p-8 text-center space-y-2 bg-slate-50/50">
              <Video className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-800">No hosted videos found</p>
              <p className="text-xs text-slate-500">
                Upload a video directly to build your organisation&apos;s reusable video library.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={() => setActiveTab('upload')}
              >
                <Upload className="w-3.5 h-3.5 mr-1.5" />
                Upload a video
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[420px] overflow-y-auto pr-1">
              {videos.map((video) => {
                const meta = VIDEO_STATUS_META[video.status] || VIDEO_STATUS_META.processing;
                const isSelected = selectedVideoAssetId === video.id;
                const canSelect = video.status === 'ready' || video.status === 'processing';
                const captionCount = Array.isArray(video.caption_tracks) ? video.caption_tracks.length : 0;
                const isProtected = video.reference_count > 0 || video.retention_hold_active;

                return (
                  <div
                    key={video.id}
                    className={`rounded-lg border overflow-hidden flex flex-col bg-card transition-shadow hover:shadow-sm ${
                      isSelected ? 'ring-2 ring-primary border-primary' : ''
                    }`}
                    data-testid={`video-library-card-${video.id}`}
                  >
                    <div className="relative aspect-video bg-slate-900 flex items-center justify-center overflow-hidden">
                      {video.thumbnail_url ? (
                        <img
                          src={video.thumbnail_url}
                          alt={video.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Video className="w-8 h-8 text-slate-500" />
                      )}

                      <div className="absolute top-2 left-2 flex items-center gap-1.5">
                        <Badge variant="outline" className={`text-[11px] ${meta.badgeClass}`}>
                          {meta.label}
                        </Badge>
                        <Badge className="text-[10px] bg-slate-900/80 text-white border-0">
                          <ShieldCheck className="w-3 h-3 mr-1" />
                          Hosted
                        </Badge>
                      </div>

                      {video.duration_seconds != null && (
                        <span className="absolute bottom-2 right-2 bg-black/75 text-white text-[11px] px-1.5 py-0.5 rounded font-mono flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatVideoDuration(video.duration_seconds)}
                        </span>
                      )}
                    </div>

                    <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium line-clamp-1" title={video.title}>
                          {video.title}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-muted-foreground">
                          {captionCount > 0 && (
                            <span className="inline-flex items-center gap-1">
                              <Subtitles className="w-3 h-3" />
                              {captionCount} caption{captionCount > 1 ? 's' : ''}
                            </span>
                          )}
                          {video.reference_count > 0 && (
                            <span>
                              Used in {video.reference_count} place{video.reference_count > 1 ? 's' : ''}
                            </span>
                          )}
                          {video.retention_hold_active && (
                            <span className="inline-flex items-center gap-1 text-amber-700">
                              <Lock className="w-3 h-3" />
                              Retention hold
                            </span>
                          )}
                        </div>
                        {video.status === 'failed' && video.error_message && (
                          <p className="text-xs text-red-600 mt-1 line-clamp-2">
                            {video.error_message}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-1.5 pt-1 border-t">
                        <div className="flex items-center gap-1">
                          {video.status === 'ready' && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              onClick={() => setCaptionVideo(video)}
                              title="Edit or replace captions"
                            >
                              <Subtitles className="w-3.5 h-3.5 mr-1" />
                              Captions
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            disabled={deletingId === video.id}
                            title={
                              isProtected
                                ? 'In use or under retention hold — deletion blocked'
                                : 'Delete video'
                            }
                            onClick={() => handleDeleteVideo(video)}
                          >
                            {deletingId === video.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </Button>
                        </div>

                        <Button
                          type="button"
                          size="sm"
                          variant={isSelected ? 'secondary' : 'default'}
                          className="h-7 text-xs"
                          disabled={!canSelect}
                          onClick={() => handleSelectHosted(video)}
                          data-testid={`button-select-video-${video.id}`}
                        >
                          {isSelected ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                              Selected
                            </>
                          ) : (
                            'Select'
                          )}
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* Tab 2: Direct Resumable Upload */}
        <TabsContent value="upload" className="pt-3">
          <VideoUploader
            uploadsRestricted={uploadPolicy.uploadsRestricted}
            restrictionReason={uploadPolicy.restrictionReason}
            configured={uploadPolicy.configured}
            onUploadCreated={() => {
              fetchVideos();
            }}
            onVideoReady={(video) => {
              fetchVideos();
              toast.success(`"${video.title}" is ready to stream`);
            }}
            onSelectVideo={(video) => handleSelectHosted(video)}
          />
        </TabsContent>

        {/* Tab 3: External YouTube / Vimeo Embed */}
        {allowExternalEmbed && (
          <TabsContent value="external" className="space-y-4 pt-3">
            <div
              className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 flex items-start gap-2.5"
              data-testid="external-video-distinction-notice"
            >
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 space-y-1">
                <p className="font-medium">Externally hosted video (YouTube or Vimeo)</p>
                <p>
                  External embeds are hosted outside iConnect. Unlike securely hosted iConnect videos,
                  external embeds do not use expiring signed access tokens, automatic iConnect captions,
                  or private access controls.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <Label htmlFor="external-video-url">YouTube or Vimeo URL</Label>
                <Input
                  id="external-video-url"
                  value={externalInput}
                  onChange={(e) => setExternalInput(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=... or https://vimeo.com/..."
                  className="mt-1"
                  data-testid="input-external-video-url"
                />
              </div>

              <div>
                <Label htmlFor="external-video-title">Title (optional)</Label>
                <Input
                  id="external-video-title"
                  value={externalTitle}
                  onChange={(e) => setExternalTitle(e.target.value)}
                  placeholder="Descriptive title for accessibility"
                  className="mt-1"
                  data-testid="input-external-video-title"
                />
              </div>

              {parsedExternal && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge variant="outline" className="bg-amber-100 text-amber-900 border-amber-300">
                      <ExternalLink className="w-3 h-3 mr-1" />
                      External • {parsedExternal.providerLabel}
                    </Badge>
                    <span className="text-xs text-slate-600 truncate">
                      {parsedExternal.canonicalUrl}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSelectExternal}
                    data-testid="button-use-external-video"
                  >
                    Use External Embed
                  </Button>
                </div>
              )}

              {externalInput.trim() && !parsedExternal && (
                <p className="text-xs text-red-600">
                  Only HTTPS YouTube and Vimeo video URLs are supported for external embeds.
                </p>
              )}
            </div>
          </TabsContent>
        )}
      </Tabs>

      <VideoCaptionEditor
        open={Boolean(captionVideo)}
        onOpenChange={(open) => {
          if (!open) setCaptionVideo(null);
        }}
        video={captionVideo}
        onTracksUpdated={(nextTracks) => {
          setVideos((prev) =>
            prev.map((v) => (v.id === captionVideo?.id ? { ...v, caption_tracks: nextTracks } : v))
          );
          setCaptionVideo((prev) => (prev ? { ...prev, caption_tracks: nextTracks } : null));
        }}
      />
    </div>
  );
}

export function VideoLibraryPickerDialog({
  open,
  onOpenChange,
  title = 'Select or Upload Video',
  description = 'Choose a securely hosted iConnect video, upload a new one, or link an external YouTube or Vimeo video.',
  onSelect,
  ...pickerProps
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <VideoLibraryPicker
          {...pickerProps}
          onSelect={(selection) => {
            onSelect?.(selection);
            onOpenChange?.(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
