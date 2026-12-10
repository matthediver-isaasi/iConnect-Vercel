import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import MuxPlayer from '@mux/mux-player-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Loader2,
  AlertCircle,
  RefreshCw,
  ShieldCheck,
  ExternalLink,
  Video,
} from 'lucide-react';
import { parseExternalVideoUrl } from '@/lib/videoUtils';

const SEEK_GAP_THRESHOLD_SECONDS = 2.5;
const MIN_REPORTABLE_SEGMENT_SECONDS = 2;
const RESUME_THROTTLE_MS = 5000;

/**
 * Reusable Secure Video Player.
 *
 * - For iConnect hosted videos (`videoAssetId`):
 *   Requests short-lived signed expiring playback tokens from `/api/videos/:id/playback-token`,
 *   auto-refreshes before expiry, streams adaptively up to 1080p via `@mux/mux-player-react`,
 *   supports automatic & custom captions, disables downloads by default, and exposes
 *   resume (`initialTimeSeconds`, `onResumePositionChange`) and watched-segment (`onWatchedSegment`) hooks.
 * - For externally hosted YouTube / Vimeo embeds (`externalUrl`):
 *   Renders an iframe clearly badged as an external third-party embed.
 */
export default function SecureVideoPlayer({
  videoAssetId = null,
  externalUrl = null,
  preloadedPlayback = null,
  title = '',
  initialTimeSeconds = 0,
  autoPlay = false,
  reportUsage = true,
  showSourceBadge = true,
  onResumePositionChange,
  onWatchedSegment,
  onEnded,
  onRefreshToken,
  className = '',
}) {
  const [tokenData, setTokenData] = useState(preloadedPlayback || null);
  const [loading, setLoading] = useState(Boolean(videoAssetId && !preloadedPlayback));
  const [error, setError] = useState(null);

  const segmentStartRef = useRef(null);
  const lastTimeRef = useRef(null);
  const lastResumeEmitRef = useRef(0);
  const pendingUsageSecondsRef = useRef(0);
  const refreshTimerRef = useRef(null);

  const parsedExternal = useMemo(
    () => (!videoAssetId && externalUrl ? parseExternalVideoUrl(externalUrl) : null),
    [videoAssetId, externalUrl]
  );

  const flushUsage = useCallback(async () => {
    if (!reportUsage || !videoAssetId) return;
    const secs = Math.round(pendingUsageSecondsRef.current * 10) / 10;
    if (secs < MIN_REPORTABLE_SEGMENT_SECONDS) return;
    pendingUsageSecondsRef.current = 0;

    try {
      await fetch(`/api/videos/${encodeURIComponent(videoAssetId)}/usage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        keepalive: true,
        body: JSON.stringify({ watchedSeconds: Math.min(3600, secs) }),
      });
    } catch {
      // Non-fatal analytics/usage report
    }
  }, [reportUsage, videoAssetId]);

  const flushWatchedSegment = useCallback(() => {
    const start = segmentStartRef.current;
    const end = lastTimeRef.current;
    segmentStartRef.current = null;

    if (start == null || end == null) return;
    const duration = end - start;
    if (duration >= MIN_REPORTABLE_SEGMENT_SECONDS) {
      onWatchedSegment?.({
        videoAssetId,
        startSeconds: Math.round(start * 100) / 100,
        endSeconds: Math.round(end * 100) / 100,
        durationSeconds: Math.round(duration * 100) / 100,
      });
      pendingUsageSecondsRef.current += duration;
      if (pendingUsageSecondsRef.current >= 15) {
        flushUsage();
      }
    }
  }, [onWatchedSegment, videoAssetId, flushUsage]);

  const fetchPlaybackToken = useCallback(async () => {
    if (!videoAssetId) return;
    setLoading(true);
    setError(null);
    try {
      let data;
      if (typeof onRefreshToken === 'function') {
        data = await onRefreshToken();
      } else {
        const res = await fetch(`/api/videos/${encodeURIComponent(videoAssetId)}/playback-token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
        });
        data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Unable to authorise video playback');
        }
      }
      if (!data?.playbackId) {
        throw new Error('Unable to authorise video playback');
      }
      setTokenData(data);

      // Schedule automatic refresh 2 minutes before expiry
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      const ttlMs = (Number(data.ttlSeconds) || 3600) * 1000;
      const refreshInMs = Math.max(60_000, ttlMs - 120_000);
      refreshTimerRef.current = setTimeout(() => {
        fetchPlaybackToken();
      }, refreshInMs);
    } catch (err) {
      setError(err.message || 'Unable to load video');
    } finally {
      setLoading(false);
    }
  }, [videoAssetId, onRefreshToken]);

  useEffect(() => {
    if (!videoAssetId) {
      setTokenData(null);
      setLoading(false);
      setError(null);
      return;
    }
    if (preloadedPlayback?.playbackId) {
      setTokenData(preloadedPlayback);
      setLoading(false);
      setError(null);
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      const ttlMs = (Number(preloadedPlayback.ttlSeconds) || 3600) * 1000;
      const refreshInMs = Math.max(60_000, ttlMs - 120_000);
      refreshTimerRef.current = setTimeout(() => {
        fetchPlaybackToken();
      }, refreshInMs);
    } else {
      fetchPlaybackToken();
    }
    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      flushWatchedSegment();
      flushUsage();
    };
  }, [videoAssetId, preloadedPlayback, fetchPlaybackToken, flushWatchedSegment, flushUsage]);

  const handleTimeUpdate = (evt) => {
    const media = evt?.target;
    if (!media) return;
    const currentTime = Number(media.currentTime);
    const duration = Number(media.duration);
    if (!Number.isFinite(currentTime)) return;

    // Continuous watched-segment tracking
    if (segmentStartRef.current === null) {
      segmentStartRef.current = currentTime;
    } else if (
      lastTimeRef.current !== null &&
      Math.abs(currentTime - lastTimeRef.current) > SEEK_GAP_THRESHOLD_SECONDS
    ) {
      // User seeked: flush previous continuous segment and start a new one
      flushWatchedSegment();
      segmentStartRef.current = currentTime;
    }
    lastTimeRef.current = currentTime;

    // Throttled resume position callback
    const now = Date.now();
    if (onResumePositionChange && now - lastResumeEmitRef.current >= RESUME_THROTTLE_MS) {
      lastResumeEmitRef.current = now;
      onResumePositionChange({
        videoAssetId,
        currentTime: Math.round(currentTime * 100) / 100,
        duration: Number.isFinite(duration) ? Math.round(duration * 100) / 100 : null,
      });
    }
  };

  const handlePause = (evt) => {
    flushWatchedSegment();
    flushUsage();
    const media = evt?.target;
    if (media && onResumePositionChange && Number.isFinite(Number(media.currentTime))) {
      onResumePositionChange({
        videoAssetId,
        currentTime: Math.round(Number(media.currentTime) * 100) / 100,
        duration: Number.isFinite(Number(media.duration)) ? Math.round(Number(media.duration) * 100) / 100 : null,
      });
    }
  };

  const handleEnded = (evt) => {
    flushWatchedSegment();
    flushUsage();
    onEnded?.(evt);
  };

  // External YouTube / Vimeo embed path
  if (!videoAssetId && externalUrl) {
    if (!parsedExternal) {
      return (
        <div
          className={`aspect-video rounded-lg border border-amber-200 bg-amber-50 flex flex-col items-center justify-center p-6 text-center gap-2 ${className}`}
          data-testid="video-player-invalid-external"
        >
          <AlertCircle className="w-8 h-8 text-amber-600" />
          <p className="text-sm font-medium text-amber-900">Unsupported external video URL</p>
          <p className="text-xs text-amber-800">Only HTTPS YouTube and Vimeo links are supported.</p>
        </div>
      );
    }

    return (
      <div className={`space-y-2 ${className}`} data-testid="video-player-external">
        {showSourceBadge && (
          <div className="flex items-center justify-between">
            <Badge variant="outline" className="bg-amber-50 text-amber-900 border-amber-300 text-xs">
              <ExternalLink className="w-3 h-3 mr-1" />
              External embed ({parsedExternal.providerLabel})
            </Badge>
          </div>
        )}
        <div className="relative aspect-video rounded-lg overflow-hidden bg-black">
          <iframe
            src={parsedExternal.embedUrl}
            title={title || `${parsedExternal.providerLabel} video`}
            className="absolute inset-0 w-full h-full"
            frameBorder="0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      </div>
    );
  }

  if (!videoAssetId) {
    return (
      <div
        className={`aspect-video rounded-lg border bg-slate-100 flex flex-col items-center justify-center gap-2 text-slate-500 ${className}`}
        data-testid="video-player-empty"
      >
        <Video className="w-8 h-8 text-slate-400" />
        <p className="text-sm">No video selected</p>
      </div>
    );
  }

  if (loading && !tokenData) {
    return (
      <div
        className={`aspect-video rounded-lg bg-slate-950 flex flex-col items-center justify-center gap-2 text-slate-300 ${className}`}
        data-testid="video-player-loading"
      >
        <Loader2 className="w-7 h-7 animate-spin" />
        <p className="text-xs">Authorising secure video stream…</p>
      </div>
    );
  }

  if (error || !tokenData?.playbackId) {
    return (
      <div
        className={`aspect-video rounded-lg border border-red-200 bg-red-50 flex flex-col items-center justify-center p-6 text-center gap-2.5 ${className}`}
        data-testid="video-player-error"
      >
        <AlertCircle className="w-8 h-8 text-red-600" />
        <p className="text-sm font-medium text-red-900">{error || 'Video unavailable'}</p>
        <Button type="button" variant="outline" size="sm" onClick={fetchPlaybackToken}>
          <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className={`space-y-2 ${className}`} data-testid="video-player-hosted">
      {showSourceBadge && (
        <div className="flex items-center justify-between">
          <Badge variant="outline" className="bg-emerald-50 text-emerald-800 border-emerald-200 text-xs">
            <ShieldCheck className="w-3 h-3 mr-1" />
            Securely hosted in iConnect
          </Badge>
        </div>
      )}
      <div className="relative aspect-video rounded-lg overflow-hidden bg-black">
        <MuxPlayer
          playbackId={tokenData.playbackId}
          tokens={tokenData.tokens}
          streamType="on-demand"
          maxResolution="1080p"
          startTime={initialTimeSeconds > 0 ? initialTimeSeconds : undefined}
          autoPlay={autoPlay}
          metadata={{
            video_id: videoAssetId,
            video_title: title || tokenData.title || 'Hosted video',
          }}
          style={{ width: '100%', height: '100%', display: 'block' }}
          onTimeUpdate={handleTimeUpdate}
          onPause={handlePause}
          onEnded={handleEnded}
        />
      </div>
    </div>
  );
}
