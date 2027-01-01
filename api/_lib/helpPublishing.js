// The platform team's guide workflow: draft, publish, archive, revisions.
// Edits to a published guide wait in help_article_draft until published.
import { reindexArticle, getDefaultOpenAIClient } from './helpArticleIndexer.js';
import { loadVideo } from './helpVideo.js';
import { AUDIENCES, headingAnchor, timingProblem } from '../../shared/helpContent.js';
import { SELECTABLE_FEATURES } from '../../shared/packageAccess.js';

export class HelpError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export const EDITABLE = ['title', 'slug', 'summary', 'body', 'category_id', 'audiences', 'tags', 'required_feature',
  'package_feature', 'example_question', 'featured', 'recommended', 'related_ids', 'video_id', 'chapters',
  'transcript', 'last_reviewed_at'];

export const slugify = (value) => String(value || '').toLowerCase().trim()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

const text = (v, max) => String(v ?? '').trim().slice(0, max);
const orNull = (v, max = 200) => text(v, max) || null;
const uuids = (v) => (Array.isArray(v) ? v.filter((x) => /^[0-9a-f-]{36}$/i.test(x)) : []);
const time = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export function cleanContent(input = {}) {
  const out = {};
  for (const key of EDITABLE) {
    if (!(key in input)) continue;
    const v = input[key];
    if (key === 'title') out.title = text(v, 200);
    else if (key === 'slug') out.slug = slugify(v);
    else if (key === 'body') out.body = String(v ?? '').slice(0, 100000);
    else if (key === 'audiences') out.audiences = AUDIENCES.map((a) => a.key).filter((k) => v?.includes(k));
    else if (key === 'tags') out.tags = [...new Set((Array.isArray(v) ? v : []).map((t) => text(t, 60)).filter(Boolean))].slice(0, 30);
    else if (key === 'featured' || key === 'recommended') out[key] = v === true;
    else if (key === 'related_ids') out.related_ids = uuids(v).slice(0, 8);
    else if (key === 'category_id' || key === 'video_id') out[key] = uuids([v])[0] || null;
    else if (key === 'package_feature') out.package_feature = SELECTABLE_FEATURES.some((f) => f.key === v) ? v : null;
    else if (key === 'last_reviewed_at') out.last_reviewed_at = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
    else if (key === 'chapters') {
      out.chapters = (Array.isArray(v) ? v : []).map((c) => ({
        title: text(c.title, 150), start_seconds: time(c.start_seconds), anchor: c.anchor ? headingAnchor(c.anchor) : null,
      })).filter((c) => c.title).slice(0, 100);
    } else if (key === 'transcript') {
      out.transcript = (Array.isArray(v) ? v : []).map((c) => ({ start: time(c.start), end: time(c.end), text: text(c.text, 2000) }))
        .filter((c) => c.text).slice(0, 3000);
    } else out[key] = orNull(v, key === 'summary' ? 400 : 200);
  }
  return out;
}

async function one(query) {
  const { data, error } = await query;
  if (error) {
    if (error.code === '23505') throw new HelpError('Another guide already uses that address.', 409);
    throw error;
  }
  return data;
}

export async function getArticle(db, id) {
  const article = await one(db.from('help_article').select('*').eq('id', id || '00000000-0000-0000-0000-000000000000').maybeSingle());
  if (!article) throw new HelpError('Guide not found.', 404);
  return article;
}

const getDraft = (db, id) => one(db.from('help_article_draft').select('data').eq('article_id', id).maybeSingle());

/** The guide as the editor sees it: live values with any waiting edits on top. */
export async function editorArticle(db, id) {
  const live = await getArticle(db, id);
  const draft = await getDraft(db, id);
  return { ...live, ...(draft?.data || {}), status: live.status, live_slug: live.slug, has_draft: Boolean(draft) };
}

async function slugTaken(db, slug, id) {
  const other = await one(db.from('help_article').select('id').eq('slug', slug).maybeSingle());
  if (other && other.id !== id) return true;
  const alias = await one(db.from('help_slug_alias').select('article_id').eq('slug', slug).maybeSingle());
  return Boolean(alias && alias.article_id !== id);
}

async function record(db, id, action, by) {
  const snapshot = await getArticle(db, id);
  await one(db.from('help_article_revision').insert({ article_id: id, action, snapshot, created_by: by }));
}

async function reindex(db, article) {
  try {
    await reindexArticle(article, { supabase: db, openai: getDefaultOpenAIClient() });
    return null;
  } catch (error) {
    // Saved and live; search never serves anything but readable, published guides.
    console.error('[help publishing] re-index failed:', error.message);
    return 'Saved, but search could not be updated. Use "Rebuild search" to retry.';
  }
}

export async function createArticle(db, input) {
  const fields = cleanContent(input);
  if (!fields.title) throw new HelpError('Title is required.');
  fields.slug = fields.slug || slugify(fields.title);
  if (!fields.slug || await slugTaken(db, fields.slug, null)) throw new HelpError('Another guide already uses that address.', 409);
  return one(db.from('help_article').insert({ body: '', ...fields, status: 'draft' }).select().single());
}

export async function saveDraft(db, id, input, by) {
  const live = await getArticle(db, id);
  const fields = cleanContent(input);
  if ('title' in fields && !fields.title) throw new HelpError('Title cannot be empty.');
  if ('slug' in fields && (!fields.slug || await slugTaken(db, fields.slug, id))) {
    throw new HelpError('Another guide already uses that address.', 409);
  }
  const updated_at = new Date().toISOString();
  if (live.status !== 'published') {
    // A guide that was published before keeps its old address working.
    if (live.published_at && fields.slug && fields.slug !== live.slug) {
      await one(db.from('help_slug_alias').upsert({ slug: live.slug, article_id: id }));
    }
    return one(db.from('help_article').update({ ...fields, updated_at }).eq('id', id).select().single());
  }
  const draft = await getDraft(db, id);
  await one(db.from('help_article_draft')
    .upsert({ article_id: id, data: { ...(draft?.data || {}), ...fields }, updated_by: by, updated_at }));
  return editorArticle(db, id);
}

export async function publish(db, id, by) {
  const live = await getArticle(db, id);
  const merged = await editorArticle(db, id);
  const fields = cleanContent(Object.fromEntries(EDITABLE.map((k) => [k, merged[k]])));
  if (!fields.title || !fields.slug) throw new HelpError('A title and address are required.');
  const video = fields.video_id ? await loadVideo(db, fields.video_id) : null;
  if (fields.video_id && video?.status !== 'ready') throw new HelpError('The video is still processing. Publish when it is ready, or remove it.', 409);
  if (video && !fields.transcript.length) throw new HelpError('Add a transcript before publishing a video guide, or remove the video.');
  if (!video && !String(fields.body || '').trim()) throw new HelpError('Add the written guide before publishing.');
  const timing = timingProblem(fields.chapters, fields.transcript, Number(video?.duration_seconds) || null);
  if (video && timing) throw new HelpError(timing);
  if (await slugTaken(db, fields.slug, id)) throw new HelpError('Another guide already uses that address.', 409);

  if (live.status === 'published') await record(db, id, 'replaced', by);
  const now = new Date().toISOString();
  await one(db.from('help_article').update({ ...fields, status: 'published', published_at: now, updated_at: now }).eq('id', id));
  // A published address that changes keeps working.
  if (live.published_at && live.slug !== fields.slug) {
    await one(db.from('help_slug_alias').upsert({ slug: live.slug, article_id: id }));
  }
  await one(db.from('help_slug_alias').delete().eq('slug', fields.slug).eq('article_id', id));
  await one(db.from('help_article_draft').delete().eq('article_id', id));
  await record(db, id, 'published', by);
  return { warning: await reindex(db, await getArticle(db, id)) };
}

export async function setStatus(db, id, status, by) {
  const live = await getArticle(db, id);
  // Waiting edits are kept, applied to the guide now that it is not live.
  const draft = await getDraft(db, id);
  await record(db, id, status === 'archived' ? 'archived' : 'unpublished', by);
  await one(db.from('help_article')
    .update({ ...(draft?.data || {}), slug: live.slug, status, updated_at: new Date().toISOString() }).eq('id', id));
  await one(db.from('help_article_draft').delete().eq('article_id', id));
  return { warning: await reindex(db, { ...live, status }) };
}

export async function duplicate(db, id) {
  const source = await editorArticle(db, id);
  let slug = `${slugify(source.slug)}-copy`;
  for (let n = 2; await slugTaken(db, slug, null); n += 1) slug = `${slugify(source.slug)}-copy-${n}`;
  const fields = Object.fromEntries(EDITABLE.map((k) => [k, source[k]]));
  return createArticle(db, { ...fields, slug, title: `${source.title} (copy)`, featured: false, recommended: false });
}
