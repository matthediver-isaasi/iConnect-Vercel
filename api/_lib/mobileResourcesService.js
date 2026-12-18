import { isResourceReleased } from '../../shared/resourceRelease.js';
import { pinnedResourcesFirst } from '../../shared/resourcePinOrder.mjs';
import { loadSessionCoverageContext, loadTicketClassesById, ticketCoversContext } from './complexTicketScope.js';
import { persistedResourceStorageTarget } from './publicMemberGroupAccess.js';
import {
  computeHiddenSubcategories,
  filterCategoriesForViewer,
  filterCategorySubcategoriesForViewer,
  isResourceHiddenByCategories,
  stripCategoryAccessFields,
} from './resourceCategoryAccess.js';
import {
  MOBILE_RESOURCES_ERROR_CODES,
  mobileResourcesError,
  mobileResourcesUnavailable,
} from './mobileResourcesAccess.js';

export const ALLOWED_RESOURCE_SORTS = Object.freeze(['newest', 'oldest', 'title-asc', 'title-desc']);
const DEFAULT_PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 50;
const RESOURCES_PAGE_BATCH_SIZE = 500;
const SIGNED_URL_TTL_SECONDS = 60;

const RESOURCE_COLUMNS = [
  'id',
  'title',
  'description',
  'subcategories',
  'resource_type',
  'target_url',
  'open_in_new_tab',
  'image_url',
  'release_date',
  'is_public',
  'allowed_role_ids',
  'tags',
  'author_name',
  'status',
  'linked_events',
  'member_group_id',
  'is_pinned',
].join(',');

function viewerScope(viewer) {
  return {
    tenantId: viewer.tenantId,
    userId: viewer.userId,
  };
}

function parsePositiveInt(raw, fallback, max) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return max ? Math.min(parsed, max) : parsed;
}

function parseStringList(raw) {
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

function isSafeExternalUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

async function readResourceDisplaySettings(db, tenantId) {
  const { data, error } = await db
    .from('system_settings')
    .select('setting_key,setting_value')
    .eq('tenant_id', tenantId)
    .in('setting_key', ['resource_show_author']);
  if (error) throw mobileResourcesUnavailable(error);
  const byKey = new Map((data || []).map((row) => [row.setting_key, row.setting_value]));
  return {
    showAuthor: byKey.get('resource_show_author') !== 'false',
  };
}

async function readResourceCategoryContext(db, tenantId, viewer) {
  const { data, error } = await db
    .from('resource_category')
    .select('id,name,subcategories,display_order,is_active,applies_to_content_types,excluded_role_ids,subcategory_excluded_role_ids')
    .eq('tenant_id', tenantId)
    .eq('is_active', true);
  if (error) throw mobileResourcesUnavailable(error);

  const resourceCategories = (data || [])
    .filter((cat) => Array.isArray(cat.applies_to_content_types) && cat.applies_to_content_types.includes('Resources'))
    .sort((a, b) => (a.display_order || 0) - (b.display_order || 0));

  const categoryViewer = {
    roleId: viewer.roleId,
    isGuest: false,
    isPrivileged: viewer.isPrivileged === true,
  };

  const hiddenSubcategories = computeHiddenSubcategories(resourceCategories, categoryViewer);
  const visibleCategories = filterCategoriesForViewer(resourceCategories, categoryViewer)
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

async function readAllActiveTenantResources(db, tenantId) {
  const rows = [];
  for (let offset = 0; ; offset += RESOURCES_PAGE_BATCH_SIZE) {
    const { data, error } = await db
      .from('resource')
      .select(RESOURCE_COLUMNS)
      .eq('tenant_id', tenantId)
      .eq('status', 'active')
      .order('release_date', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .range(offset, offset + RESOURCES_PAGE_BATCH_SIZE - 1);
    if (error) throw mobileResourcesUnavailable(error);
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < RESOURCES_PAGE_BATCH_SIZE) break;
  }
  return rows;
}

async function resolveAccessibleLinkedEvents(db, viewer, resources) {
  const accessibleEventIds = new Set();
  const accessibleSessionIds = new Set();
  if (viewer.isPrivileged || !viewer.memberId) {
    return { accessibleEventIds, accessibleSessionIds };
  }

  const allEntries = [];
  for (const r of resources) {
    if (!Array.isArray(r.linked_events)) continue;
    for (const entry of r.linked_events) {
      if (entry && typeof entry.event_id === 'string' && entry.event_id) {
        allEntries.push(entry);
      }
    }
  }
  if (allEntries.length === 0) {
    return { accessibleEventIds, accessibleSessionIds };
  }

  const eventIds = [...new Set(allEntries.map((e) => e.event_id))];
  const sessionEntries = allEntries.filter((e) => typeof e.session_id === 'string' && e.session_id);

  let stdQuery = db
    .from('booking')
    .select('event_id')
    .eq('tenant_id', viewer.tenantId)
    .eq('status', 'confirmed')
    .in('event_id', eventIds);
  stdQuery = viewer.email
    ? stdQuery.or(`member_id.eq.${viewer.memberId},attendee_email.ilike.${viewer.email}`)
    : stdQuery.eq('member_id', viewer.memberId);
  const { data: stdBookings, error: stdError } = await stdQuery;
  if (stdError) throw mobileResourcesUnavailable(stdError);
  for (const b of stdBookings || []) accessibleEventIds.add(b.event_id);

  let complexQuery = db
    .from('complex_event_booking')
    .select('event_id,ticket_class_id')
    .eq('tenant_id', viewer.tenantId)
    .eq('status', 'confirmed')
    .in('event_id', eventIds);
  complexQuery = viewer.email
    ? complexQuery.or(`member_id.eq.${viewer.memberId},attendee_email.ilike.${viewer.email}`)
    : complexQuery.eq('member_id', viewer.memberId);
  const { data: complexBookings, error: complexError } = await complexQuery;
  if (complexError) throw mobileResourcesUnavailable(complexError);
  for (const b of complexBookings || []) accessibleEventIds.add(b.event_id);

  if (sessionEntries.length > 0 && complexBookings && complexBookings.length > 0) {
    const ticketClassIds = [...new Set(complexBookings.map((b) => b.ticket_class_id).filter(Boolean))];
    const sessionIds = [...new Set(sessionEntries.map((e) => e.session_id))];
    if (ticketClassIds.length > 0 && sessionIds.length > 0) {
      const [ticketClasses, coverage] = await Promise.all([
        loadTicketClassesById(db, viewer.tenantId, ticketClassIds),
        loadSessionCoverageContext(db, viewer.tenantId, sessionIds),
      ]);
      for (const se of sessionEntries) {
        const ctx = coverage.get(se.session_id);
        if (!ctx) continue;
        const eventBookings = complexBookings.filter((b) => b.event_id === se.event_id);
        const covered = eventBookings.some((b) => ticketCoversContext(ticketClasses.get(b.ticket_class_id), ctx));
        if (covered) accessibleSessionIds.add(se.session_id);
      }
    }
  }

  return { accessibleEventIds, accessibleSessionIds };
}

function isResourceVisibleToViewer(resource, viewer, hiddenSubcategories, eventAccess, nowMs) {
  if (!resource || resource.status !== 'active') return false;
  // Main library excludes group-owned resources (served via /api/mobile/member-groups).
  if (resource.member_group_id) return false;
  if (!isResourceReleased(resource, nowMs)) return false;
  if (isResourceHiddenByCategories(resource, hiddenSubcategories)) return false;

  if (!viewer.isPrivileged) {
    if (Array.isArray(resource.allowed_role_ids) && resource.allowed_role_ids.length > 0) {
      if (!viewer.roleId || !resource.allowed_role_ids.includes(viewer.roleId)) return false;
    }

    if (Array.isArray(resource.linked_events) && resource.linked_events.length > 0) {
      const validEntries = resource.linked_events.filter((le) => le && typeof le.event_id === 'string' && le.event_id);
      if (validEntries.length > 0) {
        const entitled = validEntries.some((le) => (
          le.session_id
            ? eventAccess.accessibleSessionIds.has(le.session_id)
            : eventAccess.accessibleEventIds.has(le.event_id)
        ));
        if (!entitled) return false;
      }
    }
  }

  return true;
}

function projectResource(resource, { hiddenSubcategories, displaySettings, tenantId, storageOrigin }) {
  const subcategories = (Array.isArray(resource.subcategories) ? resource.subcategories : [])
    .filter((s) => typeof s === 'string' && s.trim() && !hiddenSubcategories.has(s));
  const tags = Array.isArray(resource.tags)
    ? resource.tags.filter((t) => typeof t === 'string' && t.trim())
    : [];

  const storageTarget = persistedResourceStorageTarget(resource.target_url, tenantId, storageOrigin);
  const requiresSignedDownload = Boolean(storageTarget && storageTarget.bucket === 'private-uploads');
  const targetUrl = requiresSignedDownload
    ? null
    : (isSafeExternalUrl(resource.target_url) ? resource.target_url.trim() : null);

  return {
    id: resource.id,
    title: resource.title || '',
    description: resource.description || '',
    resourceType: resource.resource_type || 'external_link',
    imageUrl: resource.image_url || null,
    releaseDate: resource.release_date || null,
    authorName: displaySettings.showAuthor ? (resource.author_name || null) : null,
    subcategories,
    tags,
    isPinned: resource.is_pinned === true,
    targetUrl,
    requiresSignedDownload,
    openInNewTab: resource.open_in_new_tab !== false,
  };
}

function sortResources(items, sortBy) {
  const sorted = [...items];
  const dateOf = (r) => (r.releaseDate ? Date.parse(r.releaseDate) || 0 : 0);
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
  return pinnedResourcesFirst(sorted.map((r) => ({ ...r, is_pinned: r.isPinned })))
    .map(({ is_pinned, ...rest }) => rest);
}

export function getMobileResourcesCapabilities(viewer) {
  return {
    scope: viewerScope(viewer),
    resourcesV1: true,
    readOnly: true,
    features: {
      search: true,
      subcategoryFilter: true,
      resourceTypeFilter: true,
      sort: [...ALLOWED_RESOURCE_SORTS],
      pagination: true,
      detailById: true,
      signedDownload: true,
    },
  };
}

export async function listMobileResources(db, viewer, query = {}, now = new Date(), { storageOrigin } = {}) {
  const rawSort = typeof query.sort === 'string' && query.sort.trim() ? query.sort.trim() : 'newest';
  if (!ALLOWED_RESOURCE_SORTS.includes(rawSort)) {
    throw mobileResourcesError(
      400,
      `Invalid sort value. Expected one of: ${ALLOWED_RESOURCE_SORTS.join(', ')}`,
      MOBILE_RESOURCES_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const page = parsePositiveInt(query.page, 1);
  const pageSize = parsePositiveInt(query.pageSize, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (page === null || pageSize === null) {
    throw mobileResourcesError(
      400,
      'page and pageSize must be positive integers.',
      MOBILE_RESOURCES_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const rawSearch = typeof (query.q ?? query.search) === 'string' ? (query.q ?? query.search).trim() : '';
  const searchLower = rawSearch.toLowerCase();
  const requestedSubcategories = parseStringList(query.subcategories ?? query.subcategory);
  const requestedTypes = parseStringList(query.resourceType ?? query.type);

  const [displaySettings, categoryCtx, rawResources] = await Promise.all([
    readResourceDisplaySettings(db, viewer.tenantId),
    readResourceCategoryContext(db, viewer.tenantId, viewer),
    readAllActiveTenantResources(db, viewer.tenantId),
  ]);

  const eventAccess = await resolveAccessibleLinkedEvents(db, viewer, rawResources);
  const nowMs = now.getTime();

  const visible = rawResources
    .filter((r) => isResourceVisibleToViewer(r, viewer, categoryCtx.hiddenSubcategories, eventAccess, nowMs))
    .map((r) => projectResource(r, {
      hiddenSubcategories: categoryCtx.hiddenSubcategories,
      displaySettings,
      tenantId: viewer.tenantId,
      storageOrigin,
    }));

  const availableResourceTypes = Array.from(
    new Set(visible.map((r) => r.resourceType).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));

  const filtered = visible.filter((item) => {
    if (searchLower) {
      const matchesTitle = item.title.toLowerCase().includes(searchLower);
      const matchesDesc = item.description.toLowerCase().includes(searchLower);
      const matchesTags = item.tags.some((t) => t.toLowerCase().includes(searchLower));
      const matchesAuthor = item.authorName ? item.authorName.toLowerCase().includes(searchLower) : false;
      if (!matchesTitle && !matchesDesc && !matchesTags && !matchesAuthor) return false;
    }
    if (requestedSubcategories.length > 0) {
      if (!item.subcategories.some((s) => requestedSubcategories.includes(s))) return false;
    }
    if (requestedTypes.length > 0) {
      if (!requestedTypes.includes(item.resourceType)) return false;
    }
    return true;
  });

  const sorted = sortResources(filtered, rawSort);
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
    availableResourceTypes,
    displaySettings,
    appliedFilters: {
      q: rawSearch,
      subcategories: requestedSubcategories,
      resourceTypes: requestedTypes,
      sort: rawSort,
    },
  };
}

async function loadAuthorizedResource(db, viewer, resourceId, now) {
  const id = typeof resourceId === 'string' ? resourceId.trim() : '';
  if (!id) {
    throw mobileResourcesError(
      400,
      'Provide id to load a resource.',
      MOBILE_RESOURCES_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const [displaySettings, categoryCtx, { data: resource, error }] = await Promise.all([
    readResourceDisplaySettings(db, viewer.tenantId),
    readResourceCategoryContext(db, viewer.tenantId, viewer),
    db
      .from('resource')
      .select(RESOURCE_COLUMNS)
      .eq('tenant_id', viewer.tenantId)
      .eq('id', id)
      .maybeSingle(),
  ]);
  if (error) throw mobileResourcesUnavailable(error);
  if (!resource) {
    throw mobileResourcesError(404, 'Resource not found', MOBILE_RESOURCES_ERROR_CODES.NOT_FOUND);
  }

  const eventAccess = await resolveAccessibleLinkedEvents(db, viewer, [resource]);
  if (!isResourceVisibleToViewer(resource, viewer, categoryCtx.hiddenSubcategories, eventAccess, now.getTime())) {
    throw mobileResourcesError(404, 'Resource not found', MOBILE_RESOURCES_ERROR_CODES.NOT_FOUND);
  }

  return { resource, displaySettings, categoryCtx };
}

export async function getMobileResourceDetail(db, viewer, query = {}, now = new Date(), { resolveShareBaseUrl, storageOrigin } = {}) {
  const { resource, displaySettings, categoryCtx } = await loadAuthorizedResource(db, viewer, query.id, now);
  const projected = projectResource(resource, {
    hiddenSubcategories: categoryCtx.hiddenSubcategories,
    displaySettings,
    tenantId: viewer.tenantId,
    storageOrigin,
  });

  let shareUrl = null;
  if (typeof resolveShareBaseUrl === 'function') {
    const base = await resolveShareBaseUrl(viewer.tenantId);
    if (base) {
      shareUrl = `${base.replace(/\/+$/, '')}/resources?resourceId=${encodeURIComponent(projected.id)}`;
    }
  }

  return {
    scope: viewerScope(viewer),
    resource: {
      ...projected,
      shareUrl,
    },
    displaySettings,
  };
}

export async function getMobileResourceDownload(db, viewer, query = {}, now = new Date(), { storageOrigin } = {}) {
  const { resource } = await loadAuthorizedResource(db, viewer, query.id, now);
  const storage = persistedResourceStorageTarget(resource.target_url, viewer.tenantId, storageOrigin);
  if (!storage) {
    throw mobileResourcesError(
      404,
      'Download not available for this resource',
      MOBILE_RESOURCES_ERROR_CODES.NOT_FOUND,
    );
  }

  const { data, error } = await db.storage
    .from(storage.bucket)
    .createSignedUrl(storage.path, SIGNED_URL_TTL_SECONDS, { download: true });
  if (error || !data?.signedUrl) {
    throw mobileResourcesUnavailable(error || new Error('Signed URL creation failed'));
  }

  return {
    scope: viewerScope(viewer),
    resourceId: resource.id,
    downloadUrl: data.signedUrl,
    expiresInSeconds: SIGNED_URL_TTL_SECONDS,
  };
}
