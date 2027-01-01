import { randomUUID } from 'node:crypto';
import { supabase } from '../../_lib/database.js';
import { getSessionPlatformOwner } from '../../_lib/platformSession.js';
import {
  HelpError, createArticle, saveDraft, publish, setStatus, duplicate, editorArticle, getArticle, slugify,
} from '../../_lib/helpPublishing.js';
import { HelpVideoError, startUpload, syncVideo, playback, fetchCaptions, applyCaptions } from '../../_lib/helpVideo.js';
import { card, guidePayload } from '../../_lib/helpCentre.js';

async function rows(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function listing() {
  const [articles, categories, drafts, feedback, videos] = await Promise.all([
    rows(supabase.from('help_article').select('*').order('sort_order').order('created_at')),
    rows(supabase.from('help_category').select('*').order('sort_order')),
    rows(supabase.from('help_article_draft').select('article_id')),
    rows(supabase.from('help_feedback').select('article_id, helpful, comment, created_at').order('created_at', { ascending: false }).limit(1000)),
    rows(supabase.from('help_video').select('*').eq('status', 'ready')),
  ]);
  const waiting = new Set(drafts.map((d) => d.article_id));
  const catalogue = { categories, videos: new Map(videos.map((v) => [v.id, v])) };
  return {
    categories,
    articles: articles.map((a) => ({
      ...card(a, catalogue, { withVideo: true }),
      status: a.status,
      category_id: a.category_id,
      required_feature: a.required_feature,
      generation_instructions: a.generation_instructions,
      featured: a.featured,
      recommended: a.recommended,
      sort_order: a.sort_order,
      has_draft: waiting.has(a.id),
      updated_at: a.updated_at,
      last_reviewed_at: a.last_reviewed_at,
      helpful: feedback.filter((f) => f.article_id === a.id && f.helpful).length,
      unhelpful: feedback.filter((f) => f.article_id === a.id && !f.helpful).length,
    })),
    comments: feedback.filter((f) => f.comment).slice(0, 100),
  };
}

async function editor(id) {
  const article = await editorArticle(supabase, id);
  let video = null;
  if (article.video_id) {
    try { video = await syncVideo(supabase, article.video_id); } catch (error) { console.error('[help video] sync:', error.message); }
  }
  const [categories, published, videos, revisions] = await Promise.all([
    rows(supabase.from('help_category').select('*').order('sort_order')),
    rows(supabase.from('help_article').select('*').eq('status', 'published')),
    rows(supabase.from('help_video').select('*').eq('status', 'ready')),
    rows(supabase.from('help_article_revision').select('id, action, created_by, created_at').eq('article_id', id).order('created_at', { ascending: false }).limit(20)),
  ]);
  const catalogue = { articles: published, categories, videos: new Map(videos.map((v) => [v.id, v])) };
  return {
    article,
    categories,
    revisions,
    video: video && { id: video.id, status: video.status, error_message: video.error_message, original_filename: video.original_filename, duration_seconds: Number(video.duration_seconds) || null },
    // Exactly what the guide page would receive.
    preview: { ...guidePayload(article, catalogue, video), video: playback(video) },
  };
}

const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

const ACTIONS = {
  async image_upload_url(b) {
    const extension = IMAGE_TYPES[b.contentType];
    if (!extension || !(b.size > 0 && b.size <= 10 * 1024 * 1024)) throw new HelpError('Upload a PNG, JPG or WebP image up to 10 MB.');
    const bucket = supabase.storage.from('public-assets');
    const path = `platform/help/${randomUUID()}.${extension}`;
    const { data, error } = await bucket.createSignedUploadUrl(path);
    if (error) throw error;
    return { uploadUrl: data.signedUrl, publicUrl: bucket.getPublicUrl(path).data.publicUrl };
  },
  create: (b) => createArticle(supabase, b.article),
  save: (b, by) => saveDraft(supabase, b.id, b.article, by),
  publish: (b, by) => publish(supabase, b.id, by),
  unpublish: (b, by) => setStatus(supabase, b.id, 'draft', by),
  archive: (b, by) => setStatus(supabase, b.id, 'archived', by),
  duplicate: (b) => duplicate(supabase, b.id),
  async discard_draft(b) {
    await rows(supabase.from('help_article_draft').delete().eq('article_id', b.id));
    return { ok: true };
  },
  async delete(b) {
    const article = await getArticle(supabase, b.id);
    if (article.published_at) throw new HelpError('A guide that has been published is archived, not deleted.', 409);
    await rows(supabase.from('help_article').delete().eq('id', b.id));
    return { ok: true };
  },
  async reorder(b) {
    const ids = (Array.isArray(b.order) ? b.order : []).filter((x) => typeof x === 'string');
    for (let i = 0; i < ids.length; i += 1) {
      await rows(supabase.from('help_article').update({ sort_order: i }).eq('id', ids[i]));
    }
    return { ok: true };
  },
  async category_save(b) {
    const c = b.category || {};
    const name = String(c.name || '').trim().slice(0, 80);
    if (!name) throw new HelpError('A topic needs a name.');
    const fields = {
      name,
      description: String(c.description || '').trim().slice(0, 200) || null,
      icon_key: String(c.icon_key || '').slice(0, 30) || null,
      sort_order: Number(c.sort_order) || 0,
      updated_at: new Date().toISOString(),
    };
    const query = c.id
      ? supabase.from('help_category').update(fields).eq('id', c.id)
      : supabase.from('help_category').insert({ ...fields, slug: slugify(c.slug || name) });
    const { error } = await query;
    if (error?.code === '23505') throw new HelpError('Another topic already uses that name.', 409);
    if (error) throw error;
    return { ok: true };
  },
  async category_delete(b) {
    const used = await rows(supabase.from('help_article').select('id').eq('category_id', b.id).limit(1));
    if (used.length) throw new HelpError('Move this topic\'s guides elsewhere first.', 409);
    await rows(supabase.from('help_category').delete().eq('id', b.id));
    return { ok: true };
  },
  video_upload: (b, by, req) => startUpload(supabase, { filename: b.filename, origin: req.headers.origin }),
  async video_status(b) {
    const video = await syncVideo(supabase, b.videoId);
    return { status: video?.status || 'failed', error_message: video?.error_message || null, duration_seconds: Number(video?.duration_seconds) || null };
  },
  video_captions: async (b) => ({ vtt: await fetchCaptions(supabase, b.videoId) }),
  async video_apply_captions(b) {
    await applyCaptions(supabase, b.videoId, b.transcript);
    return { ok: true };
  },
};

export default async function handler(req, res) {
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  const owner = await getSessionPlatformOwner(req);
  if (!owner) return res.status(403).json({ error: 'Platform owner access required' });
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      return res.status(200).json(req.query.id ? await editor(String(req.query.id)) : await listing());
    }
    if (req.method === 'POST') {
      const action = ACTIONS[req.body?.action];
      if (!action) return res.status(400).json({ error: 'Unknown action' });
      return res.status(200).json(await action(req.body, owner.email || null, req));
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    if (error instanceof HelpError || error instanceof HelpVideoError) return res.status(error.status).json({ error: error.message });
    console.error('[platform help]', error.message);
    return res.status(500).json({ error: 'Could not complete the request.' });
  }
}
