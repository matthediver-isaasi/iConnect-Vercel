import {
  computeHiddenSubcategories,
  filterCategoriesForViewer,
  filterCategorySubcategoriesForViewer,
  isResourceHiddenByCategories,
  stripCategoryAccessFields,
} from './resourceCategoryAccess.js';
import {
  MOBILE_NEWS_ERROR_CODES,
  mobileNewsError,
  mobileNewsUnavailable,
} from './mobileNewsAccess.js';

export const ALLOWED_NEWS_SORTS = Object.freeze(['newest', 'oldest', 'title-asc', 'title-desc']);
const DEFAULT_PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 50;
const NEWS_PAGE_BATCH_SIZE = 500;

const LIST_COLUMNS = 'id,title,slug,author_name,summary,feature_image_url,feature_image_focal_point,subcategories,tags,status,published_date';
const DETAIL_COLUMNS = `${LIST_COLUMNS},content`;

function viewerScope(viewer) {
  return {
    tenantId: viewer.tenantId,
    userId: viewer.userId,
  };
}

function normalizeFocalPoint(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const x = Number(raw.x);
  const y = Number(raw.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return {
    x: Math.max(0, Math.min(100, x)),
    y: Math.max(0, Math.min(100, y)),
  };
}

function isPublishedAndLive(post, now) {
  if (!post || post.status !== 'published') return false;
  if (!post.published_date) return true;
  const publishedTime = Date.parse(post.published_date);
  if (Number.isNaN(publishedTime)) return false;
  return publishedTime <= now.getTime();
}

function parsePositiveInt(raw, fallback, max) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return max ? Math.min(parsed, max) : parsed;
}

function parseRequestedSubcategories(query) {
  const raw = query?.subcategories ?? query?.subcategory;
  if (raw === undefined || raw === null || raw === '') return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const result = [];
  const seen = new Set();
  for (const item of items) {
    if (typeof item !== 'string') continue;
    for (const part of item.split(',')) {
      const trimmed = part.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        result.push(trimmed);
      }
    }
  }
  return result;
}

async function readNewsDisplaySettings(db, tenantId) {
  const { data, error } = await db
    .from('system_settings')
    .select('setting_key,setting_value')
    .eq('tenant_id', tenantId)
    .in('setting_key', ['news_show_image', 'news_show_author']);
  if (error) throw mobileNewsUnavailable(error);
  const byKey = new Map((data || []).map((row) => [row.setting_key, row.setting_value]));
  return {
    showImage: byKey.get('news_show_image') !== 'false',
    showAuthor: byKey.get('news_show_author') !== 'false',
  };
}

async function readNewsCategoryContext(db, tenantId, viewer) {
  const { data, error } = await db
    .from('resource_category')
    .select('id,name,subcategories,display_order,is_active,applies_to_content_types,excluded_role_ids,subcategory_excluded_role_ids')
    .eq('tenant_id', tenantId)
    .eq('is_active', true);
  if (error) throw mobileNewsUnavailable(error);

  const newsCategories = (data || [])
    .filter((cat) => Array.isArray(cat.applies_to_content_types) && cat.applies_to_content_types.includes('News'))
    .sort((a, b) => (a.display_order || 0) - (b.display_order || 0));

  const categoryViewer = {
    roleId: viewer.roleId,
    isGuest: false,
    isPrivileged: viewer.isPrivileged === true,
  };

  const hiddenSubcategories = computeHiddenSubcategories(newsCategories, categoryViewer);
  const visibleCategories = filterCategoriesForViewer(newsCategories, categoryViewer)
    .map((cat) => stripCategoryAccessFields(filterCategorySubcategoriesForViewer(cat, categoryViewer)))
    .map((cat) => ({
      id: cat.id,
      name: cat.name,
      subcategories: Array.isArray(cat.subcategories) ? cat.subcategories : [],
      displayOrder: cat.display_order || 0,
    }));

  const availableSubcategories = Array.from(
    new Set(visibleCategories.flatMap((cat) => cat.subcategories)),
  ).sort((a, b) => a.localeCompare(b));

  return {
    hiddenSubcategories,
    categories: visibleCategories,
    availableSubcategories,
  };
}

async function readAllPublishedTenantNews(db, tenantId) {
  const rows = [];
  for (let offset = 0; ; offset += NEWS_PAGE_BATCH_SIZE) {
    const { data, error } = await db
      .from('news_post')
      .select(LIST_COLUMNS)
      .eq('tenant_id', tenantId)
      .eq('status', 'published')
      .order('published_date', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .range(offset, offset + NEWS_PAGE_BATCH_SIZE - 1);
    if (error) throw mobileNewsUnavailable(error);
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < NEWS_PAGE_BATCH_SIZE) break;
  }
  return rows;
}

function projectNewsSummary(post, { hiddenSubcategories, displaySettings }) {
  const subcategories = (Array.isArray(post.subcategories) ? post.subcategories : [])
    .filter((s) => typeof s === 'string' && s.trim() && !hiddenSubcategories.has(s));
  const tags = Array.isArray(post.tags)
    ? post.tags.filter((t) => typeof t === 'string' && t.trim())
    : [];

  return {
    id: post.id,
    slug: post.slug || null,
    title: post.title || '',
    summary: post.summary || '',
    featureImageUrl: post.feature_image_url || null,
    featureImageFocalPoint: normalizeFocalPoint(post.feature_image_focal_point),
    publishedDate: post.published_date || null,
    authorName: displaySettings.showAuthor ? (post.author_name || null) : null,
    subcategories,
    tags,
  };
}

function sortNewsPosts(posts, sortBy) {
  const sorted = [...posts];
  const dateOf = (p) => (p.published_date ? Date.parse(p.published_date) || 0 : 0);
  switch (sortBy) {
    case 'oldest':
      sorted.sort((a, b) => (dateOf(a) - dateOf(b)) || String(a.id).localeCompare(String(b.id)));
      break;
    case 'title-asc':
      sorted.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')) || String(a.id).localeCompare(String(b.id)));
      break;
    case 'title-desc':
      sorted.sort((a, b) => String(b.title || '').localeCompare(String(a.title || '')) || String(a.id).localeCompare(String(b.id)));
      break;
    case 'newest':
    default:
      sorted.sort((a, b) => (dateOf(b) - dateOf(a)) || String(b.id).localeCompare(String(a.id)));
      break;
  }
  return sorted;
}

export function getMobileNewsCapabilities(viewer) {
  return {
    scope: viewerScope(viewer),
    newsV1: true,
    readOnly: true,
    features: {
      search: true,
      subcategoryFilter: true,
      sort: [...ALLOWED_NEWS_SORTS],
      pagination: true,
      detailByIdOrSlug: true,
    },
  };
}

export async function listMobileNews(db, viewer, query = {}, now = new Date()) {
  const rawSort = typeof query.sort === 'string' && query.sort.trim() ? query.sort.trim() : 'newest';
  if (!ALLOWED_NEWS_SORTS.includes(rawSort)) {
    throw mobileNewsError(
      400,
      `Invalid sort value. Expected one of: ${ALLOWED_NEWS_SORTS.join(', ')}`,
      MOBILE_NEWS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const page = parsePositiveInt(query.page, 1);
  const pageSize = parsePositiveInt(query.pageSize, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (page === null || pageSize === null) {
    throw mobileNewsError(
      400,
      'page and pageSize must be positive integers.',
      MOBILE_NEWS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const rawSearch = typeof (query.q ?? query.search) === 'string' ? (query.q ?? query.search).trim() : '';
  const searchLower = rawSearch.toLowerCase();
  const requestedSubcategories = parseRequestedSubcategories(query);

  const [displaySettings, categoryCtx, rawPosts] = await Promise.all([
    readNewsDisplaySettings(db, viewer.tenantId),
    readNewsCategoryContext(db, viewer.tenantId, viewer),
    readAllPublishedTenantNews(db, viewer.tenantId),
  ]);

  const visiblePosts = rawPosts
    .filter((post) => isPublishedAndLive(post, now))
    .filter((post) => !isResourceHiddenByCategories(post, categoryCtx.hiddenSubcategories))
    .map((post) => projectNewsSummary(post, {
      hiddenSubcategories: categoryCtx.hiddenSubcategories,
      displaySettings,
    }));

  const filtered = visiblePosts.filter((item) => {
    if (searchLower) {
      const matchesTitle = item.title.toLowerCase().includes(searchLower);
      const matchesSummary = item.summary.toLowerCase().includes(searchLower);
      const matchesTags = item.tags.some((tag) => tag.toLowerCase().includes(searchLower));
      if (!matchesTitle && !matchesSummary && !matchesTags) return false;
    }
    if (requestedSubcategories.length > 0) {
      const matchesSub = item.subcategories.some((sub) => requestedSubcategories.includes(sub));
      if (!matchesSub) return false;
    }
    return true;
  });

  const sorted = sortNewsPosts(filtered, rawSort);
  const total = sorted.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const start = (page - 1) * pageSize;
  const items = sorted.slice(start, start + pageSize);

  return {
    scope: viewerScope(viewer),
    items,
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      hasMore: start + items.length < total,
    },
    categories: categoryCtx.categories,
    availableSubcategories: categoryCtx.availableSubcategories,
    displaySettings,
    appliedFilters: {
      q: rawSearch,
      subcategories: requestedSubcategories,
      sort: rawSort,
    },
  };
}

export async function getMobileNewsDetail(db, viewer, query = {}, now = new Date(), { resolveShareBaseUrl } = {}) {
  const id = typeof query.id === 'string' ? query.id.trim() : '';
  const slug = typeof query.slug === 'string' ? query.slug.trim() : '';

  if (!id && !slug) {
    throw mobileNewsError(
      400,
      'Provide either id or slug to load a news article.',
      MOBILE_NEWS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const [displaySettings, categoryCtx] = await Promise.all([
    readNewsDisplaySettings(db, viewer.tenantId),
    readNewsCategoryContext(db, viewer.tenantId, viewer),
  ]);

  // Filter strictly by published status BEFORE selecting a row so a draft sharing
  // the same slug never masks the published article.
  let postQuery = db
    .from('news_post')
    .select(DETAIL_COLUMNS)
    .eq('tenant_id', viewer.tenantId)
    .eq('status', 'published');

  if (id) {
    postQuery = postQuery.eq('id', id).limit(1);
  } else {
    postQuery = postQuery
      .eq('slug', slug)
      .order('published_date', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false });
  }

  const { data: rows, error } = await postQuery;
  if (error) throw mobileNewsUnavailable(error);

  const match = (rows || []).find((row) => isPublishedAndLive(row, now)) || null;
  if (!match || isResourceHiddenByCategories(match, categoryCtx.hiddenSubcategories)) {
    throw mobileNewsError(404, 'News article not found', MOBILE_NEWS_ERROR_CODES.NOT_FOUND);
  }

  const summary = projectNewsSummary(match, {
    hiddenSubcategories: categoryCtx.hiddenSubcategories,
    displaySettings,
  });

  let shareUrl = null;
  if (summary.slug && typeof resolveShareBaseUrl === 'function') {
    const base = await resolveShareBaseUrl(viewer.tenantId);
    if (base) {
      shareUrl = `${base.replace(/\/+$/, '')}/NewsView?slug=${encodeURIComponent(summary.slug)}`;
    }
  }

  return {
    scope: viewerScope(viewer),
    article: {
      ...summary,
      contentHtml: typeof match.content === 'string' ? match.content : '',
      shareUrl,
    },
    displaySettings,
  };
}
