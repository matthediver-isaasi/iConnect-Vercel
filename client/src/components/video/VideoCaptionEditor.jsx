import React, { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Subtitles, Upload, Trash2, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

const SAMPLE_VTT = `WEBVTT

00:00:00.000 --> 00:00:04.000
Welcome to this session.
`;

/**
 * Dialog for tenant admins to view, edit, replace, or remove caption tracks (WebVTT)
 * on an iConnect hosted video.
 */
export default function VideoCaptionEditor({
  open,
  onOpenChange,
  video,
  onTracksUpdated,
}) {
  const [tracks, setTracks] = useState(video?.caption_tracks || []);
  const [languageCode, setLanguageCode] = useState('en');
  const [trackName, setTrackName] = useState('English');
  const [replaceTrackId, setReplaceTrackId] = useState('');
  const [vttContent, setVttContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  React.useEffect(() => {
    setTracks(Array.isArray(video?.caption_tracks) ? video.caption_tracks : []);
    setReplaceTrackId('');
    setVttContent('');
  }, [video?.id, open]);

  const handleFileLoad = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setVttContent(text);
      if (!trackName) {
        setTrackName(file.name.replace(/\.vtt$/i, ''));
      }
    } catch {
      toast.error('Could not read caption file');
    } finally {
      e.target.value = '';
    }
  };

  const handleSave = async () => {
    if (!video?.id) return;
    if (!vttContent.trim()) {
      toast.error('Paste WebVTT captions or upload a .vtt file first');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(video.id)}/captions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          vttContent,
          languageCode: languageCode.trim() || 'en',
          name: trackName.trim() || 'English',
          replaceTrackId: replaceTrackId || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save captions');
      }

      const nextTracks = Array.isArray(data.captionTracks) ? data.captionTracks : [];
      setTracks(nextTracks);
      setVttContent('');
      setReplaceTrackId('');
      onTracksUpdated?.(nextTracks);
      toast.success(replaceTrackId ? 'Caption track replaced' : 'Caption track added');
    } catch (err) {
      toast.error(err.message || 'Failed to update captions');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (trackId) => {
    if (!video?.id || !trackId) return;
    setDeletingId(trackId);
    try {
      const res = await fetch(
        `/api/videos/${encodeURIComponent(video.id)}/captions?trackId=${encodeURIComponent(trackId)}`,
        {
          method: 'DELETE',
          credentials: 'include',
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete caption track');
      }
      const nextTracks = Array.isArray(data.captionTracks) ? data.captionTracks : [];
      setTracks(nextTracks);
      onTracksUpdated?.(nextTracks);
      toast.success('Caption track removed');
    } catch (err) {
      toast.error(err.message || 'Failed to remove caption track');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Subtitles className="w-5 h-5" />
            Manage Captions — {video?.title || 'Video'}
          </DialogTitle>
          <DialogDescription>
            Automatic captions are generated when videos are processed. You can replace an existing
            track or upload a corrected WebVTT (.vtt) file.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="space-y-2">
            <Label className="text-xs uppercase tracking-wide text-muted-foreground">
              Existing Caption Tracks ({tracks.length})
            </Label>
            {tracks.length === 0 ? (
              <p className="text-sm text-muted-foreground border rounded-md p-3">
                No caption tracks yet. Automatic captions appear here once generated, or you can add
                one below.
              </p>
            ) : (
              <div className="space-y-2">
                {tracks.map((track) => {
                  const id = track.mux_track_id || track.id;
                  const isSelectedForReplace = replaceTrackId === id;
                  return (
                    <div
                      key={id}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-md border ${
                        isSelectedForReplace ? 'border-primary bg-primary/5' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-medium truncate">{track.name || track.language_code}</span>
                        <Badge variant="outline" className="text-[11px]">
                          {track.language_code || 'en'}
                        </Badge>
                        {track.is_auto_generated && (
                          <Badge variant="secondary" className="text-[11px]">
                            Auto-generated
                          </Badge>
                        )}
                        <Badge variant="outline" className="text-[11px] capitalize">
                          {track.status || 'ready'}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          variant={isSelectedForReplace ? 'default' : 'outline'}
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => {
                            setReplaceTrackId(isSelectedForReplace ? '' : id);
                            setLanguageCode(track.language_code || 'en');
                            setTrackName(
                              (track.name || 'English').replace(/\s*\(auto\)\s*$/i, '')
                            );
                          }}
                        >
                          <RefreshCw className="w-3 h-3 mr-1" />
                          {isSelectedForReplace ? 'Replacing' : 'Replace'}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive"
                          disabled={deletingId === id}
                          onClick={() => handleDelete(id)}
                          title="Delete caption track"
                        >
                          {deletingId === id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <Label className="text-sm font-medium">
                {replaceTrackId ? 'Upload or Edit Replacement Captions' : 'Add Custom Caption Track'}
              </Label>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-primary cursor-pointer hover:underline">
                <Upload className="w-3.5 h-3.5" />
                Load .vtt file
                <input
                  type="file"
                  accept=".vtt,text/vtt"
                  className="hidden"
                  onChange={handleFileLoad}
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="caption-track-name" className="text-xs">
                  Track Label
                </Label>
                <Input
                  id="caption-track-name"
                  value={trackName}
                  onChange={(e) => setTrackName(e.target.value)}
                  placeholder="English"
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="caption-language-code" className="text-xs">
                  Language Code (ISO 639-1)
                </Label>
                <Input
                  id="caption-language-code"
                  value={languageCode}
                  onChange={(e) => setLanguageCode(e.target.value)}
                  placeholder="en"
                  className="mt-1"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="caption-vtt-content" className="text-xs">
                WebVTT Content
              </Label>
              <Textarea
                id="caption-vtt-content"
                value={vttContent}
                onChange={(e) => setVttContent(e.target.value)}
                placeholder={SAMPLE_VTT}
                className="mt-1 font-mono text-xs min-h-[160px]"
                data-testid="textarea-caption-vtt"
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            type="button"
            disabled={saving || !vttContent.trim()}
            onClick={handleSave}
            data-testid="button-save-captions"
          >
            {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {replaceTrackId ? 'Replace Captions' : 'Save Captions'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
