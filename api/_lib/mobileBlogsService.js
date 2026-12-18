import { isArticlePublished } from '../../shared/articlePublication.js';
import {
  computeHiddenSubcategories,
  filterCategoriesForViewer,
  filterCategorySubcategoriesForViewer,
  isResourceHiddenByCategories,
  stripCategoryAccessFields,
} from './resourceCategoryAccess.js';
import {
  MOBILE_BLOGS_ERROR_CODES,
  mobileBlogsError,
  mobileBlogsUnavailable,
} from './mobileBlogsAccess.js';

export const ALLOWED_BLOG_SORTS = Object.freeze(['newest', 'oldest', 'title-asc', 'title-desc']);
const DEFAULT_PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 50;
const BLOGS_PAGE_BATCH_SIZE = 500;

const LIST_COLUMNS = 'id,title,slug,author_id,guest_writer_id,summary,feature_image_url,feature_image_focal_point,subcategories,tags,status,published_date';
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

async function readBlogDisplaySettings(db, tenantId) {
  const { data, error } = await db
    .from('system_settings')
    .select('setting_key,setting_value')
    .eq('tenant_id', tenantId)
    .in('setting_key', [
      'article_display_name',
      'article_show_author_bio',
      'article_show_about_author_label',
      'article_show_author_photo',
    ]);
  if (error) throw mobileBlogsUnavailable(error);
  const byKey = new Map((data || []).map((row) => [row.setting_key, row.setting_value]));
  const rawName = byKey.get('article_display_name');
  return {
    displayName: typeof rawName === 'string' && rawName.trim() ? rawName.trim() : 'Articles',
    showAuthorBio: byKey.get('article_show_author_bio') !== 'false',
    showAboutAuthorLabel: byKey.get('article_show_about_author_label') !== 'false',
    showAuthorPhoto: byKey.get('article_show_author_photo') !== 'false',
  };
}

async function readBlogCategoryContext(db, tenantId, viewer) {
  const { data, error } = await db
    .from('resource_category')
    .select('id,name,subcategories,display_order,is_active,applies_to_content_types,excluded_role_ids,subcategory_excluded_role_ids')
    .eq('tenant_id', tenantId)
    .eq('is_active', true);
  if (error) throw mobileBlogsUnavailable(error);

  const blogCategories = (data || [])
    .filter((cat) => Array.isArray(cat.applies_to_content_types) && cat.applies_to_content_types.includes('Articles'))
    .sort((a, b) => (a.display_order || 0) - (b.display_order || 0));

  const categoryViewer = {
    roleId: viewer.roleId,
    isGuest: false,
    isPrivileged: viewer.isPrivileged === true,
  };

  const hiddenSubcategories = computeHiddenSubcategories(blogCategories, categoryViewer);
  const visibleCategories = filterCategoriesForViewer(blogCategories, categoryViewer)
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

async function readAllPublishedTenantBlogs(db, tenantId) {
  const rows = [];
  for (let offset = 0; ; offset += BLOGS_PAGE_BATCH_SIZE) {
    const { data, error } = await db
      .from('blog_post')
      .select(LIST_COLUMNS)
      .eq('tenant_id', tenantId)
      .eq('status', 'published')
      .order('published_date', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .range(offset, offset + BLOGS_PAGE_BATCH_SIZE - 1);
    if (error) throw mobileBlogsUnavailable(error);
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < BLOGS_PAGE_BATCH_SIZE) break;
  }
  return rows;
}

async function loadPrimaryAuthors(db, tenantId, posts, { includeBio = false } = {}) {
  const memberIds = [...new Set(posts.map((p) => p.author_id).filter(Boolean))];
  const guestIds = [...new Set(posts.map((p) => p.guest_writer_id).filter(Boolean))];
  const membersById = new Map();
  const guestsById = new Map();

  if (memberIds.length > 0) {
    const memberCols = includeBio
      ? 'id,first_name,last_name,handle,profile_photo_url,biography'
      : 'id,first_name,last_name,handle,profile_photo_url';
    const { data, error } = await db
      .from('member')
      .select(memberCols)
      .eq('tenant_id', tenantId)
      .in('id', memberIds);
    if (error) throw mobileBlogsUnavailable(error);
    for (const m of data || []) membersById.set(m.id, m);
  }

  if (guestIds.length > 0) {
    const guestCols = includeBio
      ? 'id,full_name,profile_photo_url,biography'
      : 'id,full_name,profile_photo_url';
    const { data, error } = await db
      .from('guest_writer')
      .select(guestCols)
      .eq('tenant_id', tenantId)
      .in('id', guestIds);
    if (error) throw mobileBlogsUnavailable(error);
    for (const g of data || []) guestsById.set(g.id, g);
  }

  return { membersById, guestsById };
}

function buildAuthorCard(post, { membersById, guestsById }, displaySettings, { includeBio = false } = {}) {
  if (post.guest_writer_id && guestsById.has(post.guest_writer_id)) {
    const g = guestsById.get(post.guest_writer_id);
    const name = typeof g.full_name === 'string' ? g.full_name.trim() : '';
    if (!name) return null;
    return {
      name,
      handle: null,
      photoUrl: displaySettings.showAuthorPhoto ? (g.profile_photo_url || null) : null,
      isGuestWriter: true,
      ...(includeBio ? { biography: displaySettings.showAuthorBio ? (g.biography || null) : null } : {}),
    };
  }
  if (post.author_id && membersById.has(post.author_id)) {
    const m = membersById.get(post.author_id);
    const name = `${m.first_name || ''} ${m.last_name || ''}`.trim();
    if (!name) return null;
    return {
      name,
      handle: m.handle || null,
      photoUrl: displaySettings.showAuthorPhoto ? (m.profile_photo_url || null) : null,
      isGuestWriter: false,
      ...(includeBio ? { biography: displaySettings.showAuthorBio ? (m.biography || null) : null } : {}),
    };
  }
  return null;
}

function projectBlogSummary(post, { hiddenSubcategories, authors, displaySettings, includeBio = false }) {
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
    author: buildAuthorCard(post, authors, displaySettings, { includeBio }),
    subcategories,
    tags,
  };
}

function sortBlogPosts(posts, sortBy) {
  const sorted = [...posts];
  const dateOf = (p) => (p.publishedDate ? Date.parse(p.publishedDate) || 0 : 0);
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

export function getMobileBlogsCapabilities(viewer) {
  return {
    scope: viewerScope(viewer),
    blogsV1: true,
    readOnly: true,
    features: {
      search: true,
      subcategoryFilter: true,
      sort: [...ALLOWED_BLOG_SORTS],
      pagination: true,
      detailByIdOrSlug: true,
    },
  };
}

export async function listMobileBlogs(db, viewer, query = {}, now = new Date()) {
  const rawSort = typeof query.sort === 'string' && query.sort.trim() ? query.sort.trim() : 'newest';
  if (!ALLOWED_BLOG_SORTS.includes(rawSort)) {
    throw mobileBlogsError(
      400,
      `Invalid sort value. Expected one of: ${ALLOWED_BLOG_SORTS.join(', ')}`,
      MOBILE_BLOGS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const page = parsePositiveInt(query.page, 1);
  const pageSize = parsePositiveInt(query.pageSize, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (page === null || pageSize === null) {
    throw mobileBlogsError(
      400,
      'page and pageSize must be positive integers.',
      MOBILE_BLOGS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const rawSearch = typeof (query.q ?? query.search) === 'string' ? (query.q ?? query.search).trim() : '';
  const searchLower = rawSearch.toLowerCase();
  const requestedSubcategories = parseRequestedSubcategories(query);

  const [displaySettings, categoryCtx, rawPosts] = await Promise.all([
    readBlogDisplaySettings(db, viewer.tenantId),
    readBlogCategoryContext(db, viewer.tenantId, viewer),
    readAllPublishedTenantBlogs(db, viewer.tenantId),
  ]);

  const liveVisibleRaw = rawPosts
    .filter((post) => isArticlePublished(post, now.getTime()))
    .filter((post) => !isResourceHiddenByCategories(post, categoryCtx.hiddenSubcategories));

  const authors = await loadPrimaryAuthors(db, viewer.tenantId, liveVisibleRaw, { includeBio: false });

  const projected = liveVisibleRaw.map((post) => projectBlogSummary(post, {
    hiddenSubcategories: categoryCtx.hiddenSubcategories,
    authors,
    displaySettings,
  }));

  const filtered = projected.filter((item) => {
    if (searchLower) {
      const matchesTitle = item.title.toLowerCase().includes(searchLower);
      const matchesSummary = item.summary.toLowerCase().includes(searchLower);
      const matchesTags = item.tags.some((tag) => tag.toLowerCase().includes(searchLower));
      const matchesAuthor = item.author?.name ? item.author.name.toLowerCase().includes(searchLower) : false;
      if (!matchesTitle && !matchesSummary && !matchesTags && !matchesAuthor) return false;
    }
    if (requestedSubcategories.length > 0) {
      const matchesSub = item.subcategories.some((sub) => requestedSubcategories.includes(sub));
      if (!matchesSub) return false;
    }
    return true;
  });

  const sorted = sortBlogPosts(filtered, rawSort);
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

export async function getMobileBlogDetail(db, viewer, query = {}, now = new Date(), { resolveShareBaseUrl } = {}) {
  const id = typeof query.id === 'string' ? query.id.trim() : '';
  const slug = typeof query.slug === 'string' ? query.slug.trim() : '';

  if (!id && !slug) {
    throw mobileBlogsError(
      400,
      'Provide either id or slug to load a blog article.',
      MOBILE_BLOGS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const [displaySettings, categoryCtx] = await Promise.all([
    readBlogDisplaySettings(db, viewer.tenantId),
    readBlogCategoryContext(db, viewer.tenantId, viewer),
  ]);

  // Filter strictly by published status BEFORE selecting a row so a draft sharing
  // the same slug never masks the published article.
  let postQuery = db
    .from('blog_post')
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
  if (error) throw mobileBlogsUnavailable(error);

  const match = (rows || []).find((row) => isArticlePublished(row, now.getTime())) || null;
  if (!match || isResourceHiddenByCategories(match, categoryCtx.hiddenSubcategories)) {
    throw mobileBlogsError(404, 'Blog article not found', MOBILE_BLOGS_ERROR_CODES.NOT_FOUND);
  }

  const authors = await loadPrimaryAuthors(db, viewer.tenantId, [match], { includeBio: true });
  const summary = projectBlogSummary(match, {
    hiddenSubcategories: categoryCtx.hiddenSubcategories,
    authors,
    displaySettings,
    includeBio: true,
  });

  let shareUrl = null;
  if (summary.slug && typeof resolveShareBaseUrl === 'function') {
    const base = await resolveShareBaseUrl(viewer.tenantId);
    if (base) {
      shareUrl = `${base.replace(/\/+$/, '')}/ArticleView?slug=${encodeURIComponent(summary.slug)}`;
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
