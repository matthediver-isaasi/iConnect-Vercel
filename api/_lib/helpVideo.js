// Platform-owned help videos. Deliberately separate from tenant video_asset:
// they belong to no workspace and never count towards anyone's usage.
import { getMuxClient, createSignedPlaybackTokens, extractSignedPlaybackId, extractCaptionTracksFromMuxAsset } from './muxService.js';
import { getMuxConfig } from './muxConfig.js';
import { toVtt } from '../../shared/helpContent.js';

export class HelpVideoError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

function requireMux() {
  if (!getMuxConfig().configured) throw new HelpVideoError('Video hosting is not configured here.', 503);
  return getMuxClient();
}

export async function loadVideo(db, id) {
  if (!id) return null;
  const { data, error } = await db.from('help_video').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

async function patch(db, id, fields) {
  const { data, error } = await db.from('help_video')
    .update({ ...fields, updated_at: new Date().toISOString() }).eq('id', id).select('*').single();
  if (error) throw error;
  return data;
}

export async function startUpload(db, { filename, origin }) {
  const mux = requireMux();
  const environment = getMuxConfig().environment;
  const { data: video, error } = await db.from('help_video')
    .insert({ environment, original_filename: String(filename || '').slice(0, 300) }).select('*').single();
  if (error) throw error;
  const upload = await mux.video.uploads.create({
    cors_origin: origin || '*',
    timeout: 3600,
    new_asset_settings: {
      playback_policy: ['signed'],
      max_resolution_tier: '1080p',
      video_quality: 'plus',
      mp4_support: 'none',
      passthrough: JSON.stringify({ help: video.id }),
      input: [{ generated_subtitles: [{ language_code: 'en', name: 'English (auto)' }] }],
    },
  });
  await patch(db, video.id, { mux_upload_id: upload.id });
  return { videoId: video.id, uploadUrl: upload.url };
}

/** Brings the record up to date with the video service. */
export async function syncVideo(db, id) {
  let video = await loadVideo(db, id);
  if (!video || video.status === 'ready' || video.status === 'failed') return video;
  const mux = requireMux();
  let assetId = video.mux_asset_id;
  if (!assetId && video.mux_upload_id) {
    const upload = await mux.video.uploads.retrieve(video.mux_upload_id);
    if (['errored', 'cancelled', 'timed_out'].includes(upload.status)) {
      return patch(db, id, { status: 'failed', error_message: 'The upload did not complete.' });
    }
    assetId = upload.asset_id || null;
  }
  if (!assetId) return video;
  const asset = await mux.video.assets.retrieve(assetId);
  if (asset.status === 'errored') {
    return patch(db, id, { mux_asset_id: assetId, status: 'failed', error_message: 'The video could not be processed.' });
  }
  const { playbackId } = extractSignedPlaybackId(asset);
  return patch(db, id, {
    mux_asset_id: assetId,
    mux_playback_id: playbackId,
    duration_seconds: asset.duration || null,
    status: asset.status === 'ready' && playbackId ? 'ready' : 'processing',
  });
}

/** What a permitted viewer's player needs. Never throws: written steps must still load. */
export function playback(video) {
  if (!video || video.status !== 'ready' || !video.mux_playback_id) return null;
  const base = { duration_seconds: Number(video.duration_seconds) || null };
  try {
    const signed = createSignedPlaybackTokens(video.mux_playback_id, { expiresInSeconds: 7200 });
    return { ...base, playbackId: signed.playbackId, tokens: signed.tokens, poster: signed.thumbnailUrl };
  } catch (error) {
    console.error('[help video] playback unavailable:', error.code || error.message);
    return base;
  }
}

async function textTracks(mux, video) {
  const asset = await mux.video.assets.retrieve(video.mux_asset_id);
  return extractCaptionTracksFromMuxAsset(asset);
}

/** The automatic captions as VTT, for an editor to review. */
export async function fetchCaptions(db, id) {
  const mux = requireMux();
  const video = await loadVideo(db, id);
  if (video?.status !== 'ready') throw new HelpVideoError('The video is not ready yet.', 409);
  const track = (await textTracks(mux, video)).find((t) => t.status === 'ready');
  if (!track) throw new HelpVideoError('Captions are not ready yet. Try again in a few minutes.', 409);
  const token = createSignedPlaybackTokens(video.mux_playback_id).tokens.playback;
  const response = await fetch(`https://stream.mux.com/${video.mux_playback_id}/text/${track.id}.vtt?token=${token}`);
  if (!response.ok) throw new HelpVideoError('Could not read the captions.', 502);
  return response.text();
}

/** Replace the player's captions with the reviewed transcript. */
export async function applyCaptions(db, id, cues) {
  const vtt = toVtt(cues);
  if (!vtt) throw new HelpVideoError('The transcript needs start and end times to be used as captions.');
  const mux = requireMux();
  const video = await loadVideo(db, id);
  if (video?.status !== 'ready') throw new HelpVideoError('The video is not ready yet.', 409);
  const path = `platform/help-captions/${id}-${Date.now()}.vtt`;
  const bucket = db.storage.from('private-uploads');
  const { error } = await bucket.upload(path, Buffer.from(vtt, 'utf8'), { contentType: 'text/vtt' });
  if (error) throw error;
  const { data, error: signError } = await bucket.createSignedUrl(path, 3600);
  if (signError) throw signError;
  const old = await textTracks(mux, video);
  await mux.video.assets.createTrack(video.mux_asset_id, {
    url: data.signedUrl, type: 'text', text_type: 'subtitles', language_code: 'en', name: `English ${new Date().toISOString().slice(0, 16)}`,
  });
  for (const track of old) await mux.video.assets.deleteTrack(video.mux_asset_id, track.id);
}
