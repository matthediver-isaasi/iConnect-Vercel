import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createUpload } from '@mux/upchunk';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import {
  Upload,
  Video,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  Pause,
  Play,
  X,
  Lock,
} from 'lucide-react';
import { formatVideoDuration, VIDEO_STATUS_META } from '@/lib/videoUtils';

const POLL_INTERVAL_MS = 4000;

/**
 * Reusable direct resumable video uploader.
 *
 * Uploads video files directly from the browser via chunked resumable HTTP (UpChunk)
 * without routing video bytes through Vercel or Supabase.
 * Shows Uploading, Processing, Ready, and Failed states with retry support while
 * tenant administrators continue working.
 */
export default function VideoUploader({
  onUploadCreated,
  onVideoReady,
  onSelectVideo,
  uploadsRestricted = false,
  restrictionReason = null,
  configured = true,
  multiple = true,
  compact = false,
  className = '',
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [items, setItems] = useState([]);
  const fileInputRef = useRef(null);
  const upchunkMapRef = useRef(new Map());
  const pollTimersRef = useRef(new Map());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const timer of pollTimersRef.current.values()) {
        clearInterval(timer);
      }
      pollTimersRef.current.clear();
      for (const uploader of upchunkMapRef.current.values()) {
        try {
          uploader.abort();
        } catch {
          // ignore
        }
      }
      upchunkMapRef.current.clear();
    };
  }, []);

  const updateItem = useCallback((localId, patch) => {
    if (!mountedRef.current) return;
    setItems((prev) => prev.map((it) => (it.localId === localId ? { ...it, ...patch } : it)));
  }, []);

  const stopPolling = useCallback((localId) => {
    const existing = pollTimersRef.current.get(localId);
    if (existing) {
      clearInterval(existing);
      pollTimersRef.current.delete(localId);
    }
  }, []);

  const startPollingProcessing = useCallback(
    (localId, videoAssetId) => {
      stopPolling(localId);
      const poll = async () => {
        try {
          const res = await fetch(`/api/videos/${encodeURIComponent(videoAssetId)}?sync=true`, {
            credentials: 'include',
          });
          if (!res.ok) return;
          const data = await res.json();
          const video = data?.video;
          if (!video) return;

          if (video.status === 'ready') {
            stopPolling(localId);
            updateItem(localId, {
              status: 'ready',
              progress: 100,
              videoAsset: video,
              errorMessage: null,
            });
            onVideoReady?.(video);
          } else if (video.status === 'failed') {
            stopPolling(localId);
            updateItem(localId, {
              status: 'failed',
              videoAsset: video,
              errorMessage: video.error_message || 'Video processing failed',
            });
          } else {
            updateItem(localId, {
              status: video.status === 'uploading' ? 'processing' : video.status,
              videoAsset: video,
            });
          }
        } catch {
          // keep polling transiently
        }
      };

      const timer = setInterval(poll, POLL_INTERVAL_MS);
      pollTimersRef.current.set(localId, timer);
      poll();
    },
    [stopPolling, updateItem, onVideoReady]
  );

  const reportClientStatus = async (videoAssetId, status, errorMessage) => {
    try {
      await fetch(`/api/videos/${encodeURIComponent(videoAssetId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status, error_message: errorMessage }),
      });
    } catch {
      // non-fatal
    }
  };

  const beginDirectUpload = useCallback(
    async (localId, file, retryVideoAssetId = null) => {
      updateItem(localId, {
        status: 'uploading',
        progress: 0,
        paused: false,
        errorMessage: null,
      });

      try {
        const res = await fetch('/api/videos/upload-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.type || 'video/mp4',
            title: file.name.replace(/\.[^.]+$/, ''),
            generateCaptions: true,
            retryVideoAssetId: retryVideoAssetId || undefined,
          }),
        });

        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(payload.error || 'Could not start video upload');
        }

        const { videoAsset, uploadUrl } = payload;
        updateItem(localId, {
          videoAssetId: videoAsset.id,
          videoAsset,
          status: 'uploading',
        });
        onUploadCreated?.(videoAsset);

        const upload = createUpload({
          endpoint: uploadUrl,
          file,
          chunkSize: 5120, // 5 MB chunks (resumable)
          attempts: 5,
          delayBeforeAttempt: 2,
        });

        upchunkMapRef.current.set(localId, upload);

        upload.on('progress', (evt) => {
          const pct = Math.min(100, Math.max(0, Math.round(Number(evt.detail) || 0)));
          updateItem(localId, { progress: pct, status: 'uploading' });
        });

        upload.on('success', () => {
          upchunkMapRef.current.delete(localId);
          updateItem(localId, { status: 'processing', progress: 100, paused: false });
          reportClientStatus(videoAsset.id, 'processing');
          startPollingProcessing(localId, videoAsset.id);
        });

        upload.on('error', (evt) => {
          upchunkMapRef.current.delete(localId);
          const msg = evt?.detail?.message || 'Upload interrupted. You can retry without re-selecting the file.';
          updateItem(localId, { status: 'failed', errorMessage: msg, paused: false });
          reportClientStatus(videoAsset.id, 'failed', msg);
        });
      } catch (err) {
        updateItem(localId, {
          status: 'failed',
          errorMessage: err.message || 'Failed to start video upload',
        });
      }
    },
    [onUploadCreated, startPollingProcessing, updateItem]
  );

  const enqueueFiles = useCallback(
    (fileList) => {
      if (uploadsRestricted || !configured) return;
      const incoming = Array.from(fileList || []).filter((f) => {
        if (!f) return false;
        if (f.type && f.type.startsWith('video/')) return true;
        return /\.(mp4|mov|m4v|webm|mkv|avi|wmv|mpeg|mpg)$/i.test(f.name || '');
      });

      if (incoming.length === 0) return;

      const batch = multiple ? incoming : [incoming[0]];
      const created = batch.map((file) => ({
        localId: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        file,
        fileName: file.name,
        fileSize: file.size,
        status: 'uploading',
        progress: 0,
        paused: false,
        videoAssetId: null,
        videoAsset: null,
        errorMessage: null,
      }));

      setItems((prev) => [...created, ...prev]);

      for (const item of created) {
        beginDirectUpload(item.localId, item.file, null);
      }
    },
    [uploadsRestricted, configured, multiple, beginDirectUpload]
  );

  const handleTogglePause = (item) => {
    const up = upchunkMapRef.current.get(item.localId);
    if (!up) return;
    if (item.paused) {
      up.resume();
      updateItem(item.localId, { paused: false });
    } else {
      up.pause();
      updateItem(item.localId, { paused: true });
    }
  };

  const handleRetry = (item) => {
    if (!item.file) return;
    beginDirectUpload(item.localId, item.file, item.videoAssetId);
  };

  const handleDismiss = (item) => {
    stopPolling(item.localId);
    const up = upchunkMapRef.current.get(item.localId);
    if (up) {
      try {
        up.abort();
      } catch {
        // ignore
      }
      upchunkMapRef.current.delete(item.localId);
    }
    setItems((prev) => prev.filter((it) => it.localId !== item.localId));
  };

  const isDisabled = uploadsRestricted || !configured;

  return (
    <div className={`space-y-4 ${className}`} data-testid="video-uploader">
      {uploadsRestricted ? (
        <div
          className="rounded-lg border border-amber-200 bg-amber-50 p-4 flex items-start gap-3"
          data-testid="video-upload-restricted-banner"
        >
          <Lock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-medium text-amber-900">Video uploads are currently paused</p>
            <p className="text-amber-800 mt-0.5">
              {restrictionReason ||
                'Your organisation has reached a video upload restriction. Existing videos continue to stream normally.'}
            </p>
          </div>
        </div>
      ) : !configured ? (
        <div
          className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex items-start gap-3"
          data-testid="video-upload-unconfigured-banner"
        >
          <AlertCircle className="w-5 h-5 text-slate-600 shrink-0 mt-0.5" />
          <div className="text-sm text-slate-700">
            <p className="font-medium">Hosted video service is not yet configured</p>
            <p className="text-slate-600 mt-0.5">
              Contact platform support to enable hosted video uploads for this environment.
            </p>
          </div>
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!isDisabled) setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
            if (!isDisabled) enqueueFiles(e.dataTransfer.files);
          }}
          onClick={() => !isDisabled && fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !isDisabled) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`border-2 border-dashed rounded-lg transition-colors cursor-pointer text-center ${
            compact ? 'p-5' : 'p-8'
          } ${
            isDragging
              ? 'border-primary bg-primary/5'
              : 'border-slate-300 hover:border-primary/60 bg-slate-50/60'
          }`}
          data-testid="video-dropzone"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            multiple={multiple}
            className="hidden"
            onChange={(e) => {
              enqueueFiles(e.target.files);
              e.target.value = '';
            }}
            data-testid="input-video-file"
          />
          <div className="flex flex-col items-center gap-2">
            <div className="w-11 h-11 rounded-full bg-primary/10 flex items-center justify-center">
              <Upload className="w-5 h-5 text-primary" />
            </div>
            <p className="text-sm font-medium text-slate-900">
              Drag and drop a video here, or click to browse
            </p>
            <p className="text-xs text-slate-500 max-w-md">
              Securely hosted in iConnect with adaptive streaming up to 1080p, automatic thumbnails,
              and automatic captions. Uploads resume automatically if interrupted.
            </p>
          </div>
        </div>
      )}

      {items.length > 0 && (
        <div className="space-y-2.5" data-testid="video-upload-queue">
          {items.map((item) => {
            const meta = VIDEO_STATUS_META[item.status] || VIDEO_STATUS_META.uploading;
            return (
              <div
                key={item.localId}
                className="rounded-lg border bg-card p-3 flex flex-col gap-2"
                data-testid={`video-upload-item-${item.status}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.status === 'ready' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : item.status === 'failed' ? (
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                    ) : (
                      <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{item.fileName}</p>
                      <p className="text-xs text-muted-foreground">
                        {(item.fileSize / (1024 * 1024)).toFixed(1)} MB
                        {item.videoAsset?.duration_seconds
                          ? ` • ${formatVideoDuration(item.videoAsset.duration_seconds)}`
                          : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant="outline" className={meta.badgeClass}>
                      {item.paused ? 'Paused' : meta.label}
                    </Badge>

                    {item.status === 'uploading' && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        onClick={() => handleTogglePause(item)}
                        title={item.paused ? 'Resume upload' : 'Pause upload'}
                      >
                        {item.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                      </Button>
                    )}

                    {item.status === 'failed' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => handleRetry(item)}
                        data-testid="button-retry-video-upload"
                      >
                        <RefreshCw className="w-3.5 h-3.5 mr-1" />
                        Retry
                      </Button>
                    )}

                    {item.status === 'ready' && onSelectVideo && item.videoAsset && (
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => onSelectVideo(item.videoAsset)}
                        data-testid="button-use-uploaded-video"
                      >
                        <Video className="w-3.5 h-3.5 mr-1" />
                        Use video
                      </Button>
                    )}

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground"
                      onClick={() => handleDismiss(item)}
                      title="Dismiss"
                    >
                      <X className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>

                {item.status === 'uploading' && (
                  <div className="space-y-1">
                    <Progress value={item.progress} className="h-1.5" />
                    <p className="text-[11px] text-muted-foreground">
                      {item.paused
                        ? `Upload paused at ${item.progress}%`
                        : `Uploading directly (${item.progress}%) — you can continue working`}
                    </p>
                  </div>
                )}

                {item.status === 'processing' && (
                  <p className="text-xs text-amber-700">
                    Encoding adaptive streams and generating thumbnails & automatic captions…
                  </p>
                )}

                {item.status === 'failed' && item.errorMessage && (
                  <p className="text-xs text-red-600">{item.errorMessage}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
