// Who may read which help guide, and what the library and guide pages receive.
// Audience is only a way to find guides; access is required_feature (role),
// package_feature (plan) and publication status, all decided here.
import { supabase as defaultDb } from './database.js';
import { getSessionMember, getSessionTenantUser } from './session.js';
import { getTenantContext } from './tenantContext.js';
import { resolveMemberExclusions, makeFeatureAccessChecker } from './memberFeatureAccess.js';
import { getTenantAccess } from './packageAccess.js';
import { loadVideo, playback } from './helpVideo.js';
import { AUDIENCES, visibleBody, plainText, headingAnchor } from '../../shared/helpContent.js';

export const PAGE_SIZE = 20;

/** null when the request is not signed in, or a member's role hides Help. */
export async function resolveViewer(req, { surface, db = defaultDb, deps = {} } = {}) {
  const d = { getSessionMember, getSessionTenantUser, getTenantContext, getTenantAccess, ...deps };
  const adminSurface = surface === 'admin' && Boolean(await d.getSessionTenantUser(req));
  const member = adminSurface ? null : await d.getSessionMember(req);
  let exclusions = [];
  let tenantId = null;
  if (member) {
    exclusions = await resolveMemberExclusions({ roleId: member.role_id, memberExcludedFeatures: member.member_excluded_features }, db);
    tenantId = member.tenant_id;
  } else {
    const ctx = await d.getTenantContext(req);
    if (!ctx?.isAuthenticated) return null;
    tenantId = ctx.tenantId;
  }
  const access = makeFeatureAccessChecker(exclusions);
  const isAdmin = !member || access.canAccessFeature('admin.role-management');
  if (!isAdmin && access.isFeatureExcluded('page_Help')) return null;
  const plan = tenantId ? await d.getTenantAccess(db, tenantId) : null;
  const planFeatures = plan?.features ? new Set(plan.features) : null;
  return {
    isAdmin,
    adminSurface,
    access,
    hasPlanFeature: (key) => !planFeatures || planFeatures.has(key),
  };
}

export function canRead(viewer, article) {
  return article.status === 'published'
    && (!article.required_feature || viewer.access.canAccessFeature(article.required_feature))
    && (!article.package_feature || viewer.hasPlanFeature(article.package_feature));
}

export async function loadCatalogue(db, viewer) {
  const [articles, categories, videos] = await Promise.all([
    db.from('help_article').select('*').eq('status', 'published').order('sort_order', { ascending: true }),
    db.from('help_category').select('*').order('sort_order', { ascending: true }),
    db.from('help_video').select('*').eq('status', 'ready'),
  ]);
  for (const r of [articles, categories, videos]) if (r.error) throw r.error;
  return {
    articles: (articles.data || []).filter((a) => canRead(viewer, a))
      .map((a) => ({ ...a, body: visibleBody(a.body, viewer.access.canAccessFeature) })),
    categories: categories.data || [],
    videos: new Map((videos.data || []).map((v) => [v.id, v])),
  };
}

export function card(article, { categories, videos }, { withVideo = false } = {}) {
  const category = categories.find((c) => c.id === article.category_id);
  const video = article.video_id ? videos.get(article.video_id) : null;
  return {
    id: article.id,
    slug: article.slug,
    title: article.title,
    summary: article.summary,
    category: category ? { slug: category.slug, name: category.name } : null,
    audiences: article.audiences || [],
    format: video ? 'video' : 'written',
    duration_seconds: video ? Number(video.duration_seconds) || null : null,
    poster: video && withVideo ? playback(video)?.poster || null : null,
  };
}

const normalise = (value) => String(value || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

export function matchesQuery(article, categoryName, query) {
  const words = normalise(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = normalise([
    article.title, article.summary, categoryName, (article.tags || []).join(' '), plainText(article.body),
    article.video_id ? (article.transcript || []).map((c) => c.text).join(' ') : '',
  ].join(' '));
  return words.every((word) => haystack.includes(word));
}

export function buildLibrary(catalogue, { q = '', audience = '', format = '', category = '', page = 1 } = {}) {
  const { articles, categories, videos } = catalogue;
  const isVideo = (a) => Boolean(a.video_id && videos.has(a.video_id));
  const filtering = Boolean(q.trim() || audience || format || category);
  const results = articles.filter((a) => {
    const found = categories.find((c) => c.id === a.category_id);
    return (!audience || (a.audiences || []).includes(audience))
      && (!format || (format === 'video' ? isVideo(a) : !isVideo(a)))
      && (!category || found?.slug === category)
      && matchesQuery(a, found?.name, q);
  });
  const pages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const current = Math.min(pages, Math.max(1, Number(page) || 1));
  const view = (a, opts) => card(a, catalogue, opts);

  let featured = [];
  let recommended = [];
  let recommendedLabel = 'Recommended guides';
  if (!filtering) {
    featured = articles.filter((a) => isVideo(a) && a.featured).slice(0, 4).map((a) => view(a, { withVideo: true }));
    const shown = new Set(featured.map((a) => a.id));
    const curated = articles.filter((a) => a.recommended && !shown.has(a.id));
    let picks = curated;
    if (!picks.length) {
      recommendedLabel = 'Recently published';
      picks = articles.filter((a) => !shown.has(a.id))
        .sort((a, b) => String(b.published_at || '').localeCompare(String(a.published_at || '')));
    }
    recommended = picks.slice(0, 5).map((a) => view(a));
  }

  return {
    total: results.length,
    page: current,
    pages,
    guides: results.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((a) => view(a, { withVideo: true })),
    featured,
    recommended,
    recommendedLabel,
    topics: categories
      .map((c) => ({ slug: c.slug, name: c.name, description: c.description, icon_key: c.icon_key, count: articles.filter((a) => a.category_id === c.id).length }))
      .filter((c) => c.count > 0),
    audiences: AUDIENCES.filter((a) => articles.some((g) => (g.audiences || []).includes(a.key))),
    hasVideos: articles.some(isVideo),
    suggestions: articles.map((a) => a.example_question).filter(Boolean).slice(0, 3),
  };
}

/** The guide page's data. `article.body` must already be filtered for the reader. */
export function guidePayload(article, catalogue, video) {
  const { articles, categories } = catalogue;
  const category = categories.find((c) => c.id === article.category_id);
  const chosen = (article.related_ids || []).map((id) => articles.find((a) => a.id === id)).filter(Boolean);
  const sameTopic = articles.filter((a) => a.category_id && a.category_id === article.category_id);
  const related = [...new Map([...chosen, ...sameTopic].filter((a) => a.id !== article.id).map((a) => [a.id, a])).values()];
  const player = playback(video);
  return {
    id: article.id,
    slug: article.slug,
    title: article.title,
    summary: article.summary,
    body: article.body,
    category: category ? { slug: category.slug, name: category.name } : null,
    audiences: article.audiences || [],
    last_reviewed_at: article.last_reviewed_at || null,
    format: video?.status === 'ready' ? 'video' : 'written',
    video: player,
    chapters: player ? (article.chapters || []).map((c) => ({ ...c, anchor: c.anchor ? headingAnchor(c.anchor) : null })) : [],
    transcript: player ? article.transcript || [] : [],
    related: related.slice(0, 4).map((a) => card(a, catalogue)),
  };
}

export async function loadGuide(db, viewer, slug) {
  const catalogue = await loadCatalogue(db, viewer);
  let article = catalogue.articles.find((a) => a.slug === slug);
  if (!article) {
    const { data, error } = await db.from('help_slug_alias').select('article_id').eq('slug', slug).maybeSingle();
    if (error) throw error;
    const moved = data && catalogue.articles.find((a) => a.id === data.article_id);
    return moved ? { redirect: moved.slug } : null;
  }
  const video = article.video_id ? catalogue.videos.get(article.video_id) || await loadVideo(db, article.video_id) : null;
  return { guide: guidePayload(article, catalogue, video) };
}
