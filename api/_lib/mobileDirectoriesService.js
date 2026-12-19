import { organizationDisplayName } from '../../shared/organizationDisplayName.js';
import { projectOrganisationCoreValues } from '../../shared/organisationDirectoryCore.js';
import { matchesDirectoryExpression } from '../../shared/directoryExpression.js';
import {
  directoryEligibleIds,
  revalidateDirectoryInclusion,
  readDirectoryPages,
  validateDirectoryConfiguration,
} from './directoryExpression.js';
import {
  canReadOrganisationDirectory,
  revalidateOrganisationPublication,
} from './organisationDirectoryPublication.js';
import {
  createOrganisationDirectoryFilters,
  OrganisationDirectoryFilterError,
  readCompleteOrganisationDirectoryPages,
} from './organisationDirectoryFilters.js';
import {
  MEMBER_BACK_DEFAULT_ORDER,
  ORG_BACK_DEFAULT_ORDER,
  applyCoreFieldVisibility,
  enrichField,
  fetchMemberDisplaySettings,
  fetchMemberFields,
  fetchOrgDisplaySettings,
  fetchRoles,
  isMemberFieldVisibleOnBack,
  isMemberFieldVisibleOnFront,
  isOrgCoreItemVisible,
  isVisibleInDirectory,
  resolveBackFieldOrder,
  resolveCustomFieldsLabel,
  resolveMemberOrganizationGroupNames,
  resolveOrgViewMembersRoleIds,
  sortFieldsForDirectory,
} from './directoryConfig.js';
import {
  listDepartmentOptions,
  resolveDepartmentMemberIds,
  enrichMembersWithDepartments,
} from './memberDepartments.js';
import {
  MOBILE_DIRECTORIES_ERROR_CODES,
  mobileDirectoriesError,
  mobileDirectoriesUnavailable,
} from './mobileDirectoriesAccess.js';

export const ALLOWED_DIRECTORY_SORTS = Object.freeze(['name-asc', 'name-desc']);
const DEFAULT_PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 50;
const BATCH_SIZE = 500;
const ID_CHUNK_SIZE = 200;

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

function parseSort(raw) {
  const value = typeof raw === 'string' && raw.trim() ? raw.trim() : 'name-asc';
  if (!ALLOWED_DIRECTORY_SORTS.includes(value)) {
    throw mobileDirectoriesError(
      400,
      `Invalid sort. Expected one of: ${ALLOWED_DIRECTORY_SORTS.join(', ')}`,
      MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST,
    );
  }
  return value;
}

function parseJsonObjectParam(raw, paramName) {
  if (raw === undefined || raw === null || raw === '') return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') {
    throw mobileDirectoriesError(400, `${paramName} must be a JSON object.`, MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST);
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not object');
    }
    return parsed;
  } catch {
    throw mobileDirectoriesError(400, `${paramName} must be a valid JSON object.`, MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST);
  }
}

function safeExternalUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function safeLinkedInUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return safeExternalUrl(withProto);
}

function normalizeCustomValue(raw) {
  if (raw === undefined || raw === null) return [];
  if (Array.isArray(raw)) {
    return raw
      .flatMap((v) => (v === null || v === undefined ? [] : [String(v).trim()]))
      .filter(Boolean);
  }
  const str = String(raw).trim();
  if (!str) return [];
  if ((str.startsWith('[') && str.endsWith(']')) || (str.startsWith('{') && str.endsWith('}'))) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v ?? '').trim()).filter(Boolean);
      }
    } catch {}
  }
  return [str];
}

function formatCustomFieldOptions(field) {
  let raw = field?.options;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { raw = []; }
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .map((opt) => {
      if (opt && typeof opt === 'object') {
        const value = opt.value !== undefined ? String(opt.value) : '';
        const label = opt.label !== undefined ? String(opt.label) : value;
        return value ? { value, label } : null;
      }
      const value = opt !== undefined && opt !== null ? String(opt) : '';
      return value ? { value, label: value } : null;
    })
    .filter(Boolean);
}

function serializeFilterableField(field) {
  return {
    id: field.id,
    label: field._displayLabel || field.label || '',
    fieldType: field.field_type || 'text',
    options: formatCustomFieldOptions(field),
    isFilterable: field.is_filterable === true,
  };
}

function isCustomFieldVisibleOnSide(field, side, globalCustomFields = null) {
  const override = side === 'front' ? field._visFront : field._visBack;
  if (typeof override === 'boolean') return override;
  const globalEntry = globalCustomFields?.[field.id];
  if (typeof globalEntry === 'boolean') return globalEntry;
  if (globalEntry && typeof globalEntry === 'object' && typeof globalEntry[side] === 'boolean') {
    return globalEntry[side];
  }
  return side === 'back';
}

function parseBooleanParam(raw, fallback = true) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const normalized = String(raw).trim().toLowerCase();
  if (['0', 'false', 'no'].includes(normalized)) return false;
  if (['1', 'true', 'yes'].includes(normalized)) return true;
  return fallback;
}

function sanitizePostgrestIlike(raw) {
  return String(raw || '').replace(/[,()*%\\]/g, ' ').trim();
}

/**
 * Fast eligibility resolver for dynamic directories.
 * For simple single-field equality rules (no multi-clause filter_expression), queries
 * `${entity}_preference_value` directly by `field_id` + `ilike` instead of scanning all
 * tenant entities in sequential 100-ID chunks, while still validating the field config
 * and verifying exact semantic equality via `matchesDirectoryExpression`.
 */
async function resolveDirectoryEligibleIdsFast(db, tenantId, directory, candidateIds = null) {
  if (!directory) return candidateIds;
  const hasSimpleSingleField = !directory.filter_expression
    && typeof directory.filter_field_id === 'string'
    && directory.filter_field_id.trim()
    && directory.filter_value !== null
    && directory.filter_value !== undefined
    && String(directory.filter_value).trim() !== '';

  if (!hasSimpleSingleField) {
    return directoryEligibleIds(db, tenantId, directory, candidateIds);
  }

  const expression = await validateDirectoryConfiguration(db, tenantId, directory);
  if (!expression) return candidateIds;

  const entity = directory.entity_type;
  const idCol = `${entity}_id`;
  const fieldId = directory.filter_field_id.trim();
  const targetVal = String(directory.filter_value).trim();
  const escaped = targetVal.replace(/[%_\\]/g, '\\$&');

  const rows = await readDirectoryPages(() => db
    .from(`${entity}_preference_value`)
    .select(`${idCol}, field_id, value`)
    .eq('field_id', fieldId)
    .ilike('value', `%${escaped}%`)
    .order('id'));

  const byEntity = new Map();
  for (const row of rows) {
    const id = row[idCol];
    if (!id) continue;
    let map = byEntity.get(id);
    if (!map) {
      map = new Map();
      byEntity.set(id, map);
    }
    const existing = map.get(row.field_id) || [];
    existing.push(row.value);
    map.set(row.field_id, existing);
  }

  const candidateSet = Array.isArray(candidateIds) ? new Set(candidateIds) : null;
  const matched = [];
  for (const [id, map] of byEntity.entries()) {
    if (candidateSet && !candidateSet.has(id)) continue;
    if (matchesDirectoryExpression(expression, map)) matched.push(id);
  }
  return matched;
}

/**
 * Resolve member IDs matching all active custom-field filters directly in SQL.
 * Returns null if no active custom-field filters were supplied.
 */
async function resolveCustomFilteredMemberIds(db, filtersObj) {
  const entries = Object.entries(filtersObj || {})
    .map(([fieldId, rawExpected]) => {
      const expectedList = Array.isArray(rawExpected)
        ? rawExpected.map((v) => String(v ?? '').trim()).filter((v) => v && v.toLowerCase() !== 'all')
        : [String(rawExpected ?? '').trim()].filter((v) => v && v.toLowerCase() !== 'all');
      return [fieldId, expectedList];
    })
    .filter(([, list]) => list.length > 0);

  if (entries.length === 0) return null;

  const perFieldSets = await Promise.all(entries.map(async ([fieldId, expectedList]) => {
    const rows = await readDirectoryPages(() => db
      .from('member_preference_value')
      .select('member_id, value')
      .eq('field_id', fieldId)
      .order('id'));
    const expectedLower = expectedList.map((v) => v.toLowerCase());
    const matched = new Set();
    for (const row of rows) {
      if (!row?.member_id) continue;
      const vals = normalizeCustomValue(row.value).map((v) => v.toLowerCase());
      if (expectedLower.some((exp) => vals.includes(exp))) {
        matched.add(row.member_id);
      }
    }
    return matched;
  }));

  let intersection = perFieldSets[0];
  for (let i = 1; i < perFieldSets.length; i += 1) {
    const next = perFieldSets[i];
    intersection = new Set([...intersection].filter((id) => next.has(id)));
  }
  return [...intersection];
}

function buildShareUrl(shareBaseUrl, path) {
  if (!shareBaseUrl) return null;
  return `${shareBaseUrl.replace(/\/+$/, '')}${path}`;
}

async function countVisibleOrgMembers(db, tenantId, organizationIds, viewMembersRoleIds = []) {
  const counts = new Map();
  if (!Array.isArray(organizationIds) || organizationIds.length === 0) return counts;
  for (let i = 0; i < organizationIds.length; i += ID_CHUNK_SIZE) {
    const chunk = organizationIds.slice(i, i + ID_CHUNK_SIZE);
    const rows = await readDirectoryPages(() => {
      let query = db
        .from('member')
        .select('id, organization_id')
        .eq('tenant_id', tenantId)
        .in('organization_id', chunk)
        .or('show_in_directory.is.null,show_in_directory.neq.false')
        .or('login_enabled.is.null,login_enabled.neq.false')
        .not('email', 'ilike', 'deleted_%@deleted.local')
        .order('id');
      if (Array.isArray(viewMembersRoleIds) && viewMembersRoleIds.length > 0) {
        query = query.in('role_id', viewMembersRoleIds);
      }
      return query;
    });
    for (const row of rows) {
      if (!row?.organization_id) continue;
      const key = String(row.organization_id);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return counts;
}

async function fetchPreferenceValuesForPage(db, table, idColumn, ids, fieldIds = null) {
  if (!ids.length) return [];
  let query = db
    .from(table)
    .select(`${idColumn}, field_id, value`)
    .in(idColumn, ids)
    .order('id')
    .limit(1000);
  if (Array.isArray(fieldIds) && fieldIds.length > 0) {
    query = query.in('field_id', fieldIds);
  }
  const { data, error } = await query;
  if (error) throw mobileDirectoriesUnavailable(error);
  const rows = data || [];
  if (rows.length < 1000) return rows;
  return fetchPreferenceValuesChunked(db, table, idColumn, ids, fieldIds);
}

async function fetchPreferenceValuesChunked(db, table, idColumn, ids, fieldIds = null) {
  if (!ids.length) return [];
  const results = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + ID_CHUNK_SIZE);
    const rows = await readDirectoryPages(() => {
      let query = db
        .from(table)
        .select(`${idColumn}, field_id, value`)
        .in(idColumn, chunk)
        .order('id');
      if (Array.isArray(fieldIds) && fieldIds.length > 0) {
        query = query.in('field_id', fieldIds);
      }
      return query;
    });
    results.push(...rows);
  }
  return results;
}

function groupValuesByEntity(rows, idColumn) {
  const byEntity = new Map();
  for (const row of rows || []) {
    const entityId = row[idColumn];
    if (!entityId || !row.field_id) continue;
    let map = byEntity.get(entityId);
    if (!map) {
      map = new Map();
      byEntity.set(entityId, map);
    }
    const existing = map.get(row.field_id) || [];
    existing.push(...normalizeCustomValue(row.value));
    map.set(row.field_id, existing);
  }
  return byEntity;
}

function matchesCustomFilters(valueMap, filtersObj) {
  for (const [fieldId, rawExpected] of Object.entries(filtersObj || {})) {
    const expectedList = Array.isArray(rawExpected)
      ? rawExpected.map((v) => String(v ?? '').trim()).filter((v) => v && v.toLowerCase() !== 'all')
      : [String(rawExpected ?? '').trim()].filter((v) => v && v.toLowerCase() !== 'all');
    if (expectedList.length === 0) continue;
    const actualValues = (valueMap?.get(fieldId) || []).map((v) => v.toLowerCase());
    const matched = expectedList.some((expected) => actualValues.includes(expected.toLowerCase()));
    if (!matched) return false;
  }
  return true;
}

function buildCustomFieldItems(fields, valueMap, side, globalCustomFields = null) {
  const items = [];
  for (const field of fields || []) {
    if (!isCustomFieldVisibleOnSide(field, side, globalCustomFields)) continue;
    const values = valueMap?.get(field.id) || [];
    if (values.length === 0) continue;
    items.push({
      id: field.id,
      key: `custom:${field.id}`,
      label: field._displayLabel || field.label || '',
      fieldType: field.field_type || 'text',
      values,
      displayValue: values.join(', '),
    });
  }
  return items;
}

async function resolveTargetDirectory(db, viewer, query = {}) {
  const rawKind = typeof query.kind === 'string' ? query.kind.trim() : '';
  const rawSlug = typeof query.slug === 'string' ? query.slug.trim() : '';

  if (rawKind === 'core_organization' || (!rawKind && rawSlug === 'organisation-directory')) {
    if (!viewer.canAccessOrgDirectory) {
      throw mobileDirectoriesError(403, 'Organisation Directory access denied', MOBILE_DIRECTORIES_ERROR_CODES.ACCESS_FORBIDDEN);
    }
    return {
      kind: 'core_organization',
      entityType: 'organization',
      id: 'main',
      slug: 'organisation-directory',
      name: 'Organisation Directory',
      description: null,
      row: null,
    };
  }

  if (rawKind === 'core_member' || (!rawKind && rawSlug === 'member-directory')) {
    if (!viewer.canAccessMemberDirectory) {
      throw mobileDirectoriesError(403, 'Member Directory access denied', MOBILE_DIRECTORIES_ERROR_CODES.ACCESS_FORBIDDEN);
    }
    return {
      kind: 'core_member',
      entityType: 'member',
      id: 'main',
      slug: 'member-directory',
      name: 'Member Directory',
      description: null,
      row: null,
    };
  }

  if (rawKind && !['dynamic', 'dynamic_organization', 'dynamic_member'].includes(rawKind)) {
    throw mobileDirectoriesError(
      400,
      'Invalid directory kind. Expected core_organization, core_member, or dynamic.',
      MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST,
    );
  }

  if (!rawSlug) {
    throw mobileDirectoriesError(
      400,
      'slug is required for dynamic directories.',
      MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const { data: rows, error } = await db
    .from('dynamic_directory')
    .select('*')
    .eq('tenant_id', viewer.tenantId)
    .eq('slug', rawSlug)
    .eq('is_active', true)
    .limit(1);
  if (error) throw mobileDirectoriesUnavailable(error);

  const dir = rows?.[0];
  if (!dir) {
    throw mobileDirectoriesError(404, 'Directory not found.', MOBILE_DIRECTORIES_ERROR_CODES.NOT_FOUND);
  }

  if (!canReadOrganisationDirectory(dir, viewer.context, viewer.tenantId)) {
    throw mobileDirectoriesError(403, 'Directory access denied', MOBILE_DIRECTORIES_ERROR_CODES.ACCESS_FORBIDDEN);
  }

  if (!['organization', 'member'].includes(dir.entity_type)) {
    throw mobileDirectoriesError(
      400,
      `Directory entity type '${dir.entity_type}' is not supported.`,
      MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST,
    );
  }

  return {
    kind: dir.entity_type === 'organization' ? 'dynamic_organization' : 'dynamic_member',
    entityType: dir.entity_type,
    id: dir.id,
    slug: dir.slug,
    name: dir.name || dir.slug,
    description: dir.description || null,
    row: dir,
  };
}

export function getMobileDirectoriesCapabilities(viewer) {
  return {
    scope: viewerScope(viewer),
    directoriesV1: true,
    readOnly: true,
    supportedKinds: [
      'core_organization',
      'core_member',
      'dynamic_organization',
      'dynamic_member',
    ],
    features: {
      catalog: true,
      search: true,
      customFieldFilters: true,
      coreOrganisationFilters: true,
      sort: [...ALLOWED_DIRECTORY_SORTS],
      pagination: true,
      detailById: true,
      orgMembersDrilldown: true,
    },
  };
}

export async function listMobileDirectoryCatalog(db, viewer, { shareBaseUrl = null } = {}) {
  const { data: dynamicRows, error } = await db
    .from('dynamic_directory')
    .select('id,name,slug,entity_type,is_active,allowed_role_ids')
    .eq('tenant_id', viewer.tenantId)
    .eq('is_active', true);
  if (error) throw mobileDirectoriesUnavailable(error);

  const directories = [];

  if (viewer.canAccessOrgDirectory) {
    directories.push({
      kind: 'core_organization',
      id: 'core_organization',
      slug: 'organisation-directory',
      name: 'Organisation Directory',
      description: null,
      entityType: 'organization',
      shareUrl: buildShareUrl(shareBaseUrl, '/OrganisationDirectory'),
    });
  }

  if (viewer.canAccessMemberDirectory) {
    directories.push({
      kind: 'core_member',
      id: 'core_member',
      slug: 'member-directory',
      name: 'Member Directory',
      description: null,
      entityType: 'member',
      shareUrl: buildShareUrl(shareBaseUrl, '/MemberDirectory'),
    });
  }

  const visibleDynamic = (dynamicRows || [])
    .filter((dir) => ['organization', 'member'].includes(dir.entity_type))
    .filter((dir) => canReadOrganisationDirectory(dir, viewer.context, viewer.tenantId))
    .sort((a, b) => String(a.name || a.slug || '').localeCompare(String(b.name || b.slug || ''), undefined, { sensitivity: 'base' }));

  for (const dir of visibleDynamic) {
    directories.push({
      kind: dir.entity_type === 'organization' ? 'dynamic_organization' : 'dynamic_member',
      id: dir.id,
      slug: dir.slug,
      name: dir.name || dir.slug,
      description: dir.description || null,
      entityType: dir.entity_type,
      shareUrl: buildShareUrl(shareBaseUrl, `/directory/${encodeURIComponent(dir.slug)}`),
    });
  }

  if (directories.length === 0) {
    throw mobileDirectoriesError(403, 'Directory access denied', MOBILE_DIRECTORIES_ERROR_CODES.ACCESS_FORBIDDEN);
  }

  return {
    scope: viewerScope(viewer),
    directories,
  };
}

// --- Core Organisation Directory --------------------------------------------

async function listCoreOrganizationDirectory(db, viewer, target, query, { shareBaseUrl, createOrgFilters }) {
  const sort = parseSort(query.sort);
  const page = parsePositiveInt(query.page, 1, null);
  const pageSize = parsePositiveInt(query.pageSize ?? query.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (page === null || pageSize === null) {
    throw mobileDirectoriesError(400, 'page and pageSize must be positive integers.', MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST);
  }
  const search = typeof (query.q ?? query.search) === 'string' ? (query.q ?? query.search).trim() : '';
  const filters = parseJsonObjectParam(query.filters, 'filters');

  const factory = createOrgFilters || createOrganisationDirectoryFilters;
  const service = factory({ db, context: viewer.context, isAdmin: viewer.isPrivileged });

  let result;
  try {
    result = await service.search({
      search,
      sort: sort === 'name-desc' ? 'desc' : 'asc',
      filters,
      page,
      pageSize,
    });
  } catch (err) {
    if (err instanceof OrganisationDirectoryFilterError) {
      throw mobileDirectoriesError(err.status, err.message, err.status === 409 ? MOBILE_DIRECTORIES_ERROR_CODES.CONFLICT : MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST);
    }
    throw mobileDirectoriesUnavailable(err);
  }

  const [displaySettings, viewMembersRoleIds] = await Promise.all([
    fetchOrgDisplaySettings(db, viewer.tenantId),
    resolveOrgViewMembersRoleIds(db, viewer.tenantId, { id: 'main' }),
  ]);

  const canViewMembers = viewMembersRoleIds.length > 0;
  const total = result.total || 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);

  return {
    scope: viewerScope(viewer),
    directory: {
      kind: target.kind,
      id: target.id,
      slug: target.slug,
      name: target.name,
      description: target.description,
      entityType: 'organization',
      shareUrl: buildShareUrl(shareBaseUrl, '/OrganisationDirectory'),
    },
    items: (result.organizations || []).map((org) => ({
      id: org.id,
      name: org.name || '',
      logoUrl: safeExternalUrl(org.logo_url),
      domain: org.domain || null,
      websiteUrl: safeExternalUrl(org.website_url),
      phone: org.phone || null,
      description: org.description || null,
      invoicingAddress: org.invoicing_address || null,
      memberCount: typeof org.member_count === 'number' ? org.member_count : null,
      canViewMembers,
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      hasMore: page < totalPages,
    },
    availableFilters: result.fields || [],
    displaySettings: {
      showLogo: displaySettings.showLogo,
      showTitle: displaySettings.showTitle,
      showDomains: displaySettings.showDomains,
      showMemberCount: displaySettings.showMemberCount,
      canViewMembers,
    },
    appliedFilters: {
      q: search,
      filters,
      sort,
    },
  };
}

// --- Dynamic Organisation Directory -----------------------------------------

async function listDynamicOrganizationDirectory(db, viewer, target, query, { shareBaseUrl }) {
  const sort = parseSort(query.sort);
  const page = parsePositiveInt(query.page, 1, null);
  const pageSize = parsePositiveInt(query.pageSize ?? query.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (page === null || pageSize === null) {
    throw mobileDirectoriesError(400, 'page and pageSize must be positive integers.', MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST);
  }
  const search = typeof (query.q ?? query.search) === 'string' ? (query.q ?? query.search).trim() : '';
  const searchLower = search.toLowerCase();
  const filters = parseJsonObjectParam(query.filters, 'filters');

  const directory = target.row;
  const dirId = directory.id;

  const [displaySettings, orgRows, fieldRows, viewMembersRoleIds] = await Promise.all([
    fetchOrgDisplaySettings(db, viewer.tenantId),
    readCompleteOrganisationDirectoryPages(
      () => db
        .from('organization')
        .select('id, name, directory_name, logo_url, website_url, phone, description, invoicing_address')
        .eq('tenant_id', viewer.tenantId)
        .order('name', { ascending: true })
        .order('id', { ascending: true }),
      'Organisation inventory',
    ),
    readDirectoryPages(() => db
      .from('preference_field')
      .select('*')
      .eq('tenant_id', viewer.tenantId)
      .eq('is_active', true)
      .eq('entity_scope', 'organization')
      .order('display_order', { ascending: true })
      .order('id')),
    resolveOrgViewMembersRoleIds(db, viewer.tenantId, directory),
  ]);

  const showMemberCount = isOrgCoreItemVisible(
    directory.core_field_visibility,
    'org_member_count',
    displaySettings.showMemberCount,
  );
  const showMembersList = isOrgCoreItemVisible(
    directory.core_field_visibility,
    'org_members_list',
    directory.show_members_on_card_back !== false,
  );
  const canViewMembers = showMembersList && viewMembersRoleIds.length > 0;

  const orgCustomFields = sortFieldsForDirectory(
    (fieldRows || [])
      .filter((f) => isVisibleInDirectory(f, dirId))
      .map((f) => enrichField(f, dirId)),
  );
  const visibleFieldIds = orgCustomFields.map((f) => f.id);

  let organizations = orgRows || [];
  const allOrgIds = organizations.map((o) => o.id);
  const eligible = await resolveDirectoryEligibleIdsFast(db, viewer.tenantId, directory, allOrgIds);
  if (eligible !== null) {
    const eligibleSet = new Set(eligible);
    organizations = organizations.filter((o) => eligibleSet.has(o.id));
  }

  const eligibleIds = organizations.map((o) => o.id);
  const hasCustomFilter = Object.values(filters || {}).some((val) => {
    const list = Array.isArray(val) ? val : [val];
    return list.some((v) => String(v ?? '').trim() && String(v ?? '').trim().toLowerCase() !== 'all');
  });
  const needsAllPrefValues = (hasCustomFilter || Boolean(searchLower)) && visibleFieldIds.length > 0;

  const [allPrefRows, publicationValid] = await Promise.all([
    needsAllPrefValues
      ? fetchPreferenceValuesChunked(db, 'organization_preference_value', 'organization_id', eligibleIds, visibleFieldIds)
      : Promise.resolve(null),
    revalidateOrganisationPublication({ db, tenantId: viewer.tenantId, directory, settings: displaySettings, context: viewer.context })
      .catch(() => true),
  ]);

  if (!publicationValid) {
    throw mobileDirectoriesError(409, 'Directory configuration changed; please retry.', MOBILE_DIRECTORIES_ERROR_CODES.CONFLICT);
  }

  let valuesByOrg = allPrefRows ? groupValuesByEntity(allPrefRows, 'organization_id') : new Map();

  const filtered = organizations.filter((org) => {
    const valueMap = valuesByOrg.get(org.id);
    if (hasCustomFilter && !matchesCustomFilters(valueMap, filters)) return false;
    if (!searchLower) return true;
    const displayName = organizationDisplayName(org).toLowerCase();
    if (displayName.includes(searchLower)) return true;
    const projected = projectOrganisationCoreValues(org, displaySettings.corePublication, directory.core_field_visibility);
    if (typeof projected.description === 'string' && projected.description.toLowerCase().includes(searchLower)) return true;
    if (typeof projected.website_url === 'string' && projected.website_url.toLowerCase().includes(searchLower)) return true;
    for (const field of orgCustomFields) {
      const vals = valueMap?.get(field.id) || [];
      if (vals.some((v) => v.toLowerCase().includes(searchLower))) return true;
    }
    return false;
  });

  filtered.sort((a, b) => {
    const cmp = organizationDisplayName(a).localeCompare(organizationDisplayName(b), undefined, { sensitivity: 'base' })
      || String(a.id).localeCompare(String(b.id));
    return sort === 'name-desc' ? -cmp : cmp;
  });

  const total = filtered.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const start = (page - 1) * pageSize;
  const pageOrgs = filtered.slice(start, start + pageSize);
  const pageOrgIds = pageOrgs.map((o) => o.id);

  // Hydrate preference values (if not already loaded) and member counts ONLY for the requested page
  const [pagePrefRows, memberCountMap] = await Promise.all([
    !needsAllPrefValues && visibleFieldIds.length > 0 && pageOrgIds.length > 0
      ? fetchPreferenceValuesForPage(db, 'organization_preference_value', 'organization_id', pageOrgIds, visibleFieldIds)
      : Promise.resolve(null),
    showMemberCount && pageOrgIds.length > 0
      ? countVisibleOrgMembers(db, viewer.tenantId, pageOrgIds, viewMembersRoleIds)
        .catch(() => new Map())
      : Promise.resolve(new Map()),
  ]);
  if (pagePrefRows) {
    valuesByOrg = groupValuesByEntity(pagePrefRows, 'organization_id');
  }

  const pageItems = pageOrgs.map((org) => {
    const projected = projectOrganisationCoreValues(org, displaySettings.corePublication, directory.core_field_visibility);
    const valueMap = valuesByOrg.get(org.id);
    return {
      id: org.id,
      name: organizationDisplayName(org),
      logoUrl: displaySettings.showLogo ? safeExternalUrl(org.logo_url) : null,
      websiteUrl: safeExternalUrl(projected.website_url),
      phone: projected.phone || null,
      description: projected.description || null,
      invoicingAddress: typeof org.invoicing_address === 'string' && org.invoicing_address.trim()
        ? org.invoicing_address.trim()
        : null,
      memberCount: showMemberCount ? (memberCountMap.get(String(org.id)) ?? 0) : null,
      canViewMembers,
      customFields: buildCustomFieldItems(orgCustomFields, valueMap, 'front'),
    };
  });

  const filterableFields = orgCustomFields.filter((f) => f.is_filterable).map(serializeFilterableField);

  return {
    scope: viewerScope(viewer),
    directory: {
      kind: target.kind,
      id: target.id,
      slug: target.slug,
      name: target.name,
      description: target.description,
      entityType: 'organization',
      shareUrl: buildShareUrl(shareBaseUrl, `/directory/${encodeURIComponent(target.slug)}`),
    },
    items: pageItems,
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      hasMore: page < totalPages,
    },
    availableFilters: filterableFields,
    displaySettings: {
      showLogo: displaySettings.showLogo,
      showTitle: displaySettings.showTitle,
      showMemberCount,
      canViewMembers,
      customFieldsLabel: resolveCustomFieldsLabel(directory.custom_fields_label, displaySettings.customFieldsLabel),
    },
    appliedFilters: {
      q: search,
      filters,
      sort,
    },
  };
}

// --- Member Directory (Core & Dynamic) --------------------------------------

async function fetchActiveDirectoryMembers(db, tenantId, { eligibleIds = null, organizationId = null, roleIds = null } = {}) {
  const all = [];
  let offset = 0;
  while (true) {
    let query = db
      .from('member')
      .select('id, first_name, last_name, email, job_title, profile_photo_url, linkedin_url, biography, role_id, organization_id, organization_group_id, show_in_directory, login_enabled')
      .eq('tenant_id', tenantId)
      .or('show_in_directory.is.null,show_in_directory.neq.false')
      .or('login_enabled.is.null,login_enabled.neq.false')
      .not('email', 'ilike', 'deleted_%@deleted.local')
      .order('first_name', { ascending: true })
      .order('last_name', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + BATCH_SIZE - 1);

    if (organizationId) query = query.eq('organization_id', organizationId);
    if (Array.isArray(roleIds) && roleIds.length > 0) query = query.in('role_id', roleIds);

    const { data, error } = await query;
    if (error) throw mobileDirectoriesUnavailable(error);
    const batch = data || [];
    all.push(...batch);
    if (batch.length < BATCH_SIZE) break;
    offset += BATCH_SIZE;
  }

  if (eligibleIds !== null) {
    const eligibleSet = new Set(eligibleIds);
    return all.filter((m) => eligibleSet.has(m.id));
  }
  return all;
}

function projectMemberCard(member, {
  side,
  displaySettings,
  roleById,
  orgById,
  orgGroupByMemberId,
  customFields,
  valueMap,
  canViewBiography,
}) {
  const vis = (key) => (side === 'front'
    ? isMemberFieldVisibleOnFront(displaySettings, key)
    : isMemberFieldVisibleOnBack(displaySettings, key));

  const roleRow = member.role_id ? roleById.get(member.role_id) || null : null;
  const orgRow = member.organization_id ? orgById.get(member.organization_id) || null : null;

  const base = {
    id: member.id,
    firstName: member.first_name || '',
    lastName: member.last_name || '',
    fullName: [member.first_name, member.last_name].filter(Boolean).join(' ').trim(),
    profilePhotoUrl: vis('show_profile_photo') ? safeExternalUrl(member.profile_photo_url) : null,
    role: vis('show_role') && roleRow
      ? {
        id: roleRow.id,
        name: roleRow.name || '',
        badgeBackgroundColour: roleRow.badge_background_colour || null,
        badgeTextColour: roleRow.badge_text_colour || null,
      }
      : null,
    jobTitle: vis('show_job_title') ? (member.job_title || null) : null,
    organizationId: vis('show_organization') ? (member.organization_id || null) : null,
    organizationName: vis('show_organization') && orgRow ? organizationDisplayName(orgRow) : null,
    organizationGroupName: vis('show_organization_group') ? (orgGroupByMemberId.get(member.id) || null) : null,
    linkedinUrl: vis('show_linkedin') ? safeLinkedInUrl(member.linkedin_url) : null,
    email: vis('show_email') ? (member.email || null) : null,
    customFields: buildCustomFieldItems(customFields, valueMap, side, displaySettings?.custom_fields),
  };

  if (side === 'back') {
    base.biography = (canViewBiography && vis('show_bio_in_popup') && typeof member.biography === 'string' && member.biography.trim())
      ? member.biography.trim()
      : null;
  }

  return base;
}

const MEMBER_LIST_COLUMNS = 'id, first_name, last_name, email, job_title, profile_photo_url, linkedin_url, biography, role_id, organization_id, organization_group_id, show_in_directory, login_enabled';
const SQL_IN_LIMIT = 400;

async function queryPaginatedDirectoryMembers(db, tenantId, {
  eligibleIds = null,
  organizationId = null,
  roleIds = null,
  search = '',
  showJobTitle = false,
  showEmail = false,
  matchingOrgIds = [],
  sort = 'name-asc',
  page = 1,
  pageSize = DEFAULT_PAGE_SIZE,
} = {}) {
  if (Array.isArray(eligibleIds) && eligibleIds.length === 0) {
    return { members: [], total: 0 };
  }

  const ascending = sort !== 'name-desc';
  const offset = (page - 1) * pageSize;

  // Single-query SQL pagination when eligibleIds is null or fits comfortably in a URL IN clause.
  if (eligibleIds === null || eligibleIds.length <= SQL_IN_LIMIT) {
    let query = db
      .from('member')
      .select(MEMBER_LIST_COLUMNS, { count: 'exact' })
      .eq('tenant_id', tenantId)
      .or('show_in_directory.is.null,show_in_directory.neq.false')
      .or('login_enabled.is.null,login_enabled.neq.false')
      .not('email', 'ilike', 'deleted_%@deleted.local');

    if (organizationId) query = query.eq('organization_id', organizationId);
    if (Array.isArray(roleIds) && roleIds.length > 0) query = query.in('role_id', roleIds);
    if (Array.isArray(eligibleIds)) query = query.in('id', eligibleIds);

    const safeSearch = sanitizePostgrestIlike(search);
    if (safeSearch) {
      const pattern = `%${safeSearch}%`;
      const orClauses = [
        `first_name.ilike.${pattern}`,
        `last_name.ilike.${pattern}`,
      ];
      if (showJobTitle) orClauses.push(`job_title.ilike.${pattern}`);
      if (showEmail) orClauses.push(`email.ilike.${pattern}`);
      if (Array.isArray(matchingOrgIds) && matchingOrgIds.length > 0) {
        orClauses.push(`organization_id.in.(${matchingOrgIds.slice(0, 200).join(',')})`);
      }
      query = query.or(orClauses.join(','));
    }

    query = query
      .order('first_name', { ascending })
      .order('last_name', { ascending })
      .order('id', { ascending })
      .range(offset, offset + pageSize - 1);

    const { data, count, error } = await query;
    if (error) throw mobileDirectoriesUnavailable(error);
    const members = data || [];
    const total = typeof count === 'number' ? count : members.length;
    return { members, total };
  }

  // Fallback for very large explicit ID subsets (> 400 IDs)
  const all = await fetchActiveDirectoryMembers(db, tenantId, {
    eligibleIds,
    organizationId,
    roleIds,
  });
  const searchLower = search.trim().toLowerCase();
  const orgIdSet = new Set(matchingOrgIds || []);
  const filtered = !searchLower ? all : all.filter((m) => {
    const fullName = `${m.first_name || ''} ${m.last_name || ''}`.trim().toLowerCase();
    if (fullName.includes(searchLower)) return true;
    if (showJobTitle && (m.job_title || '').toLowerCase().includes(searchLower)) return true;
    if (showEmail && (m.email || '').toLowerCase().includes(searchLower)) return true;
    if (m.organization_id && orgIdSet.has(m.organization_id)) return true;
    return false;
  });
  filtered.sort((a, b) => {
    const aName = `${a.first_name || ''} ${a.last_name || ''}`.trim();
    const bName = `${b.first_name || ''} ${b.last_name || ''}`.trim();
    const cmp = aName.localeCompare(bName, undefined, { sensitivity: 'base' })
      || String(a.id).localeCompare(String(b.id));
    return ascending ? cmp : -cmp;
  });
  return {
    members: filtered.slice(offset, offset + pageSize),
    total: filtered.length,
  };
}

async function listMemberDirectory(db, viewer, target, query, { shareBaseUrl }) {
  const sort = parseSort(query.sort);
  const page = parsePositiveInt(query.page, 1, null);
  const pageSize = parsePositiveInt(query.pageSize ?? query.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (page === null || pageSize === null) {
    throw mobileDirectoriesError(400, 'page and pageSize must be positive integers.', MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST);
  }
  const search = typeof (query.q ?? query.search) === 'string' ? (query.q ?? query.search).trim() : '';
  const organizationIdFilter = typeof query.organizationId === 'string' && query.organizationId.trim()
    ? query.organizationId.trim()
    : null;
  const filters = parseJsonObjectParam(query.filters, 'filters');
  const includeFilters = parseBooleanParam(query.includeFilters, true);

  const isDynamic = target.kind === 'dynamic_member';
  const dirId = isDynamic ? target.id : 'main';
  const hasCustomFilters = Object.values(filters || {}).some((val) => {
    const list = Array.isArray(val) ? val : [val];
    return list.some((v) => String(v ?? '').trim() && String(v ?? '').trim().toLowerCase() !== 'all');
  });
  const canPrefetchCorePage = !isDynamic && !search && !hasCustomFilters;

  const [
    baseDisplaySettings,
    roles,
    { memberCustomFields, directoryCustomFields },
    dynamicEligibleIds,
    customFilteredIds,
    prefetchedCorePage,
  ] = await Promise.all([
    fetchMemberDisplaySettings(db, viewer.tenantId),
    fetchRoles(db, viewer.tenantId),
    fetchMemberFields(db, viewer.tenantId, dirId),
    isDynamic
      ? resolveDirectoryEligibleIdsFast(db, viewer.tenantId, target.row)
      : Promise.resolve(null),
    hasCustomFilters
      ? resolveCustomFilteredMemberIds(db, filters)
      : Promise.resolve(null),
    canPrefetchCorePage
      ? queryPaginatedDirectoryMembers(db, viewer.tenantId, {
        eligibleIds: null,
        organizationId: organizationIdFilter,
        search: '',
        sort,
        page,
        pageSize,
      })
      : Promise.resolve(null),
  ]);

  const displaySettings = isDynamic
    ? applyCoreFieldVisibility(baseDisplaySettings, target.row.core_field_visibility)
    : baseDisplaySettings;

  const showEmailFront = isMemberFieldVisibleOnFront(displaySettings, 'show_email');
  const showJobTitleFront = isMemberFieldVisibleOnFront(displaySettings, 'show_job_title');
  const showOrgFront = isMemberFieldVisibleOnFront(displaySettings, 'show_organization');

  let pageMembers;
  let total;
  if (prefetchedCorePage) {
    pageMembers = prefetchedCorePage.members;
    total = prefetchedCorePage.total;
  } else {
    let eligibleIds = dynamicEligibleIds;
    if (customFilteredIds !== null) {
      if (eligibleIds === null) {
        eligibleIds = customFilteredIds;
      } else {
        const customSet = new Set(customFilteredIds);
        eligibleIds = eligibleIds.filter((id) => customSet.has(id));
      }
    }

    // Only query matching org IDs when searching by text and orgs are visible on front
    let matchingOrgIds = [];
    const safeSearch = sanitizePostgrestIlike(search);
    if (safeSearch && showOrgFront) {
      const pattern = `%${safeSearch}%`;
      const { data: matchedOrgs } = await db
        .from('organization')
        .select('id')
        .eq('tenant_id', viewer.tenantId)
        .or(`name.ilike.${pattern},directory_name.ilike.${pattern}`)
        .limit(200);
      matchingOrgIds = (matchedOrgs || []).map((o) => o.id).filter(Boolean);
    }

    const queried = await queryPaginatedDirectoryMembers(db, viewer.tenantId, {
      eligibleIds,
      organizationId: organizationIdFilter,
      search,
      showJobTitle: showJobTitleFront,
      showEmail: showEmailFront,
      matchingOrgIds,
      sort,
      page,
      pageSize,
    });
    pageMembers = queried.members;
    total = queried.total;
  }

  // Hydrate organisations, custom field values, and org groups ONLY for the 12-50 members on this page
  const pageMemberIds = pageMembers.map((m) => m.id);
  const pageOrgIds = [...new Set(pageMembers.map((m) => m.organization_id).filter(Boolean))];
  const frontCustomFieldIds = directoryCustomFields
    .filter((f) => isCustomFieldVisibleOnSide(f, 'front', displaySettings?.custom_fields))
    .map((f) => f.id);

  const [pageOrgRows, prefRows] = await Promise.all([
    pageOrgIds.length > 0 && (showOrgFront || isMemberFieldVisibleOnFront(displaySettings, 'show_organization_group'))
      ? (async () => {
        const { data } = await db
          .from('organization')
          .select('id, name, directory_name, organization_group_id')
          .eq('tenant_id', viewer.tenantId)
          .in('id', pageOrgIds);
        return data || [];
      })()
      : Promise.resolve([]),
    frontCustomFieldIds.length > 0 && pageMemberIds.length > 0
      ? fetchPreferenceValuesForPage(db, 'member_preference_value', 'member_id', pageMemberIds, frontCustomFieldIds)
      : Promise.resolve([]),
  ]);

  const orgById = new Map((pageOrgRows || []).map((o) => [o.id, o]));
  const roleById = new Map((roles || []).map((r) => [r.id, r]));
  const orgGroupByMemberId = isMemberFieldVisibleOnFront(displaySettings, 'show_organization_group') && pageMembers.length > 0
    ? await resolveMemberOrganizationGroupNames(db, viewer.tenantId, pageMembers, orgById).catch(() => new Map())
    : new Map();

  const valuesByMember = groupValuesByEntity(prefRows, 'member_id');

  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const pageItems = pageMembers.map((m) => projectMemberCard(m, {
    side: 'front',
    displaySettings,
    roleById,
    orgById,
    orgGroupByMemberId,
    customFields: directoryCustomFields,
    valueMap: valuesByMember.get(m.id),
    canViewBiography: viewer.canViewBiography,
  }));

  return {
    scope: viewerScope(viewer),
    directory: {
      kind: target.kind,
      id: target.id,
      slug: target.slug,
      name: target.name,
      description: target.description,
      entityType: 'member',
      shareUrl: buildShareUrl(
        shareBaseUrl,
        isDynamic ? `/directory/${encodeURIComponent(target.slug)}` : '/MemberDirectory',
      ),
    },
    items: pageItems,
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      hasMore: page < totalPages,
    },
    ...(includeFilters ? { availableFilters: memberCustomFields.map(serializeFilterableField) } : {}),
    displaySettings: {
      showProfilePhoto: isMemberFieldVisibleOnFront(displaySettings, 'show_profile_photo'),
      showRole: isMemberFieldVisibleOnFront(displaySettings, 'show_role'),
      showOrganization: showOrgFront,
      showOrganizationGroup: isMemberFieldVisibleOnFront(displaySettings, 'show_organization_group'),
      showJobTitle: showJobTitleFront,
      showLinkedin: isMemberFieldVisibleOnFront(displaySettings, 'show_linkedin'),
      showEmail: showEmailFront,
      customFieldsLabel: resolveCustomFieldsLabel(isDynamic ? target.row.custom_fields_label : null),
    },
    appliedFilters: {
      q: search,
      organizationId: organizationIdFilter,
      filters,
      sort,
    },
  };
}

// --- Public Service Entrypoints ---------------------------------------------

export async function listMobileDirectoryEntries(db, viewer, query = {}, opts = {}) {
  const target = await resolveTargetDirectory(db, viewer, query);
  if (target.kind === 'core_organization') {
    return listCoreOrganizationDirectory(db, viewer, target, query, opts);
  }
  if (target.kind === 'dynamic_organization') {
    return listDynamicOrganizationDirectory(db, viewer, target, query, opts);
  }
  return listMemberDirectory(db, viewer, target, query, opts);
}

export async function getMobileDirectoryEntryDetail(db, viewer, query = {}, { shareBaseUrl = null } = {}) {
  const id = typeof query.id === 'string' ? query.id.trim() : '';
  if (!id) {
    throw mobileDirectoriesError(400, 'id query parameter is required.', MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST);
  }

  const target = await resolveTargetDirectory(db, viewer, query);

  if (target.entityType === 'organization') {
    const isDynamic = target.kind === 'dynamic_organization';
    const dirId = isDynamic ? target.id : 'main';
    const directory = target.row;

    const { data: org, error } = await db
      .from('organization')
      .select('id, tenant_id, name, directory_name, logo_url, website_url, phone, description, invoicing_address')
      .eq('tenant_id', viewer.tenantId)
      .eq('id', id)
      .maybeSingle();
    if (error) throw mobileDirectoriesUnavailable(error);
    if (!org) {
      throw mobileDirectoriesError(404, 'Organisation not found in this directory.', MOBILE_DIRECTORIES_ERROR_CODES.NOT_FOUND);
    }

    const [displaySettings, fieldRows, viewMembersRoleIds] = await Promise.all([
      fetchOrgDisplaySettings(db, viewer.tenantId),
      readDirectoryPages(() => db
        .from('preference_field')
        .select('*')
        .eq('tenant_id', viewer.tenantId)
        .eq('is_active', true)
        .eq('entity_scope', 'organization')
        .order('display_order', { ascending: true })
        .order('id')),
      resolveOrgViewMembersRoleIds(db, viewer.tenantId, directory || { id: 'main' }),
    ]);

    if (isDynamic) {
      const eligible = await directoryEligibleIds(db, viewer.tenantId, directory, [org.id]);
      if (eligible !== null && !eligible.includes(org.id)) {
        throw mobileDirectoriesError(404, 'Organisation not found in this directory.', MOBILE_DIRECTORIES_ERROR_CODES.NOT_FOUND);
      }
    } else if (Array.isArray(displaySettings.excludedOrgIds) && displaySettings.excludedOrgIds.includes(org.id)) {
      throw mobileDirectoriesError(404, 'Organisation not found in this directory.', MOBILE_DIRECTORIES_ERROR_CODES.NOT_FOUND);
    }

    const orgCustomFields = sortFieldsForDirectory(
      (fieldRows || [])
        .filter((f) => isVisibleInDirectory(f, dirId))
        .map((f) => enrichField(f, dirId)),
    );
    const visibleFieldIds = orgCustomFields.map((f) => f.id);

    const showMemberCount = isDynamic
      ? isOrgCoreItemVisible(directory.core_field_visibility, 'org_member_count', displaySettings.showMemberCount)
      : displaySettings.showMemberCount;
    const showMembersList = isDynamic
      ? isOrgCoreItemVisible(directory.core_field_visibility, 'org_members_list', directory.show_members_on_card_back !== false)
      : true;
    const canViewMembers = showMembersList && viewMembersRoleIds.length > 0;

    const [prefRows, countMap] = await Promise.all([
      visibleFieldIds.length > 0
        ? fetchPreferenceValuesChunked(db, 'organization_preference_value', 'organization_id', [org.id], visibleFieldIds)
        : Promise.resolve([]),
      showMemberCount
        ? countVisibleOrgMembers(db, viewer.tenantId, [org.id], viewMembersRoleIds)
          .catch(() => new Map())
        : Promise.resolve(new Map()),
    ]);

    const valueMap = groupValuesByEntity(prefRows, 'organization_id').get(org.id);
    const projected = projectOrganisationCoreValues(
      org,
      displaySettings.corePublication,
      isDynamic ? directory.core_field_visibility : null,
    );

    const backFieldOrder = resolveBackFieldOrder({
      directoryOrder: isDynamic ? directory.back_field_order : null,
      tenantOrder: displaySettings.backFieldOrder,
      defaultOrder: ORG_BACK_DEFAULT_ORDER,
      customFields: orgCustomFields,
    });

    return {
      scope: viewerScope(viewer),
      directory: {
        kind: target.kind,
        id: target.id,
        slug: target.slug,
        name: target.name,
        entityType: 'organization',
      },
      entry: {
        id: org.id,
        name: organizationDisplayName(org),
        logoUrl: displaySettings.showLogo ? safeExternalUrl(org.logo_url) : null,
        websiteUrl: safeExternalUrl(projected.website_url),
        phone: projected.phone || null,
        description: projected.description || null,
        invoicingAddress: typeof org.invoicing_address === 'string' && org.invoicing_address.trim()
          ? org.invoicing_address.trim()
          : null,
        memberCount: showMemberCount ? (countMap.get(String(org.id)) ?? 0) : null,
        canViewMembers,
        customFields: buildCustomFieldItems(orgCustomFields, valueMap, 'back'),
        backFieldOrder,
        customFieldsLabel: resolveCustomFieldsLabel(isDynamic ? directory.custom_fields_label : null, displaySettings.customFieldsLabel),
        shareUrl: buildShareUrl(
          shareBaseUrl,
          isDynamic ? `/directory/${encodeURIComponent(target.slug)}` : '/OrganisationDirectory',
        ),
      },
    };
  }

  // Member detail (core or dynamic)
  const isDynamic = target.kind === 'dynamic_member';
  const dirId = isDynamic ? target.id : 'main';

  const { data: member, error } = await db
    .from('member')
    .select('id, tenant_id, first_name, last_name, email, job_title, profile_photo_url, linkedin_url, biography, role_id, organization_id, organization_group_id, show_in_directory, login_enabled')
    .eq('tenant_id', viewer.tenantId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw mobileDirectoriesUnavailable(error);

  if (
    !member
    || member.show_in_directory === false
    || member.login_enabled === false
    || /^deleted_.*@deleted\.local$/i.test(member.email || '')
  ) {
    throw mobileDirectoriesError(404, 'Member not found in this directory.', MOBILE_DIRECTORIES_ERROR_CODES.NOT_FOUND);
  }

  if (isDynamic) {
    const eligible = await directoryEligibleIds(db, viewer.tenantId, target.row, [member.id]);
    if (eligible !== null && !eligible.includes(member.id)) {
      throw mobileDirectoriesError(404, 'Member not found in this directory.', MOBILE_DIRECTORIES_ERROR_CODES.NOT_FOUND);
    }
  }

  const [baseDisplaySettings, roles, { directoryCustomFields }] = await Promise.all([
    fetchMemberDisplaySettings(db, viewer.tenantId),
    fetchRoles(db, viewer.tenantId),
    fetchMemberFields(db, viewer.tenantId, dirId),
  ]);

  const displaySettings = isDynamic
    ? applyCoreFieldVisibility(baseDisplaySettings, target.row.core_field_visibility)
    : baseDisplaySettings;

  let orgById = new Map();
  if (member.organization_id) {
    const { data: orgRow } = await db
      .from('organization')
      .select('id, name, directory_name, organization_group_id')
      .eq('tenant_id', viewer.tenantId)
      .eq('id', member.organization_id)
      .maybeSingle();
    if (orgRow) orgById.set(orgRow.id, orgRow);
  }

  const visibleFieldIds = directoryCustomFields.map((f) => f.id);
  const [prefRows, orgGroupByMemberId] = await Promise.all([
    visibleFieldIds.length > 0
      ? fetchPreferenceValuesChunked(db, 'member_preference_value', 'member_id', [member.id], visibleFieldIds)
      : Promise.resolve([]),
    isMemberFieldVisibleOnBack(displaySettings, 'show_organization_group')
      ? resolveMemberOrganizationGroupNames(db, viewer.tenantId, [member], orgById).catch(() => new Map())
      : Promise.resolve(new Map()),
  ]);

  const roleById = new Map((roles || []).map((r) => [r.id, r]));
  const valueMap = groupValuesByEntity(prefRows, 'member_id').get(member.id);

  const backFieldOrder = resolveBackFieldOrder({
    directoryOrder: isDynamic ? target.row.back_field_order : null,
    tenantOrder: displaySettings.back_field_order,
    defaultOrder: MEMBER_BACK_DEFAULT_ORDER,
    customFields: directoryCustomFields,
  });

  return {
    scope: viewerScope(viewer),
    directory: {
      kind: target.kind,
      id: target.id,
      slug: target.slug,
      name: target.name,
      entityType: 'member',
    },
    entry: {
      ...projectMemberCard(member, {
        side: 'back',
        displaySettings,
        roleById,
        orgById,
        orgGroupByMemberId,
        customFields: directoryCustomFields,
        valueMap,
        canViewBiography: viewer.canViewBiography,
      }),
      backFieldOrder,
      customFieldsLabel: resolveCustomFieldsLabel(isDynamic ? target.row.custom_fields_label : null),
    },
  };
}

export async function listMobileDirectoryOrgMembers(db, viewer, query = {}) {
  const organizationId = typeof (query.organizationId ?? query.organization_id) === 'string'
    ? (query.organizationId ?? query.organization_id).trim()
    : '';
  if (!organizationId) {
    throw mobileDirectoriesError(400, 'organizationId is required.', MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST);
  }

  const page = parsePositiveInt(query.page, 1, null);
  const pageSize = parsePositiveInt(query.pageSize ?? query.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (page === null || pageSize === null) {
    throw mobileDirectoriesError(400, 'page and pageSize must be positive integers.', MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST);
  }

  const search = typeof (query.q ?? query.search) === 'string' ? (query.q ?? query.search).trim() : '';
  const searchLower = search.toLowerCase();
  const departmentId = typeof (query.departmentId ?? query.department_id) === 'string'
    ? (query.departmentId ?? query.department_id).trim()
    : '';

  const target = await resolveTargetDirectory(db, viewer, query);
  if (target.entityType !== 'organization') {
    throw mobileDirectoriesError(
      400,
      'org-members requires an organisation directory.',
      MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const isDynamic = target.kind === 'dynamic_organization';
  const directory = target.row;

  const { data: org, error: orgError } = await db
    .from('organization')
    .select('id, tenant_id, name, directory_name, logo_url, organization_group_id')
    .eq('tenant_id', viewer.tenantId)
    .eq('id', organizationId)
    .maybeSingle();
  if (orgError) throw mobileDirectoriesUnavailable(orgError);
  if (!org) {
    throw mobileDirectoriesError(404, 'Organisation not found in this directory.', MOBILE_DIRECTORIES_ERROR_CODES.NOT_FOUND);
  }

  const [orgDisplaySettings, memberDisplaySettings, roles, viewMembersRoleIds] = await Promise.all([
    fetchOrgDisplaySettings(db, viewer.tenantId),
    fetchMemberDisplaySettings(db, viewer.tenantId),
    fetchRoles(db, viewer.tenantId),
    resolveOrgViewMembersRoleIds(db, viewer.tenantId, directory || { id: 'main' }),
  ]);

  if (isDynamic) {
    const eligible = await directoryEligibleIds(db, viewer.tenantId, directory, [org.id]);
    if (eligible !== null && !eligible.includes(org.id)) {
      throw mobileDirectoriesError(404, 'Organisation not found in this directory.', MOBILE_DIRECTORIES_ERROR_CODES.NOT_FOUND);
    }
    const showMembersList = isOrgCoreItemVisible(
      directory.core_field_visibility,
      'org_members_list',
      directory.show_members_on_card_back !== false,
    );
    if (!showMembersList) {
      return {
        scope: viewerScope(viewer),
        organization: { id: org.id, name: organizationDisplayName(org), logoUrl: safeExternalUrl(org.logo_url) },
        items: [],
        departments: [],
        pagination: { page, pageSize, total: 0, totalPages: 0, hasMore: false },
      };
    }
  } else if (Array.isArray(orgDisplaySettings.excludedOrgIds) && orgDisplaySettings.excludedOrgIds.includes(org.id)) {
    throw mobileDirectoriesError(404, 'Organisation not found in this directory.', MOBILE_DIRECTORIES_ERROR_CODES.NOT_FOUND);
  }

  const departments = await listDepartmentOptions(db, viewer.tenantId, [org.id]).catch(() => []);

  if (viewMembersRoleIds.length === 0) {
    return {
      scope: viewerScope(viewer),
      organization: { id: org.id, name: organizationDisplayName(org), logoUrl: safeExternalUrl(org.logo_url) },
      items: [],
      departments,
      pagination: { page, pageSize, total: 0, totalPages: 0, hasMore: false },
    };
  }

  let departmentMemberIds = null;
  if (departmentId) {
    const requestedDeptIds = departmentId.split(',').map((d) => d.trim()).filter(Boolean).slice(0, 100);
    const eligibleDeptIds = new Set((departments || []).map((d) => d.id));
    if (requestedDeptIds.some((id) => !eligibleDeptIds.has(id))) {
      throw mobileDirectoriesError(
        400,
        'departmentId is not available for this organisation.',
        MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST,
      );
    }
    departmentMemberIds = await resolveDepartmentMemberIds(db, viewer.tenantId, requestedDeptIds);
  }

  const showEmailFront = isMemberFieldVisibleOnFront(memberDisplaySettings, 'show_email');
  const showJobTitleFront = isMemberFieldVisibleOnFront(memberDisplaySettings, 'show_job_title');

  const { members: pageSlice, total } = await queryPaginatedDirectoryMembers(db, viewer.tenantId, {
    eligibleIds: departmentMemberIds,
    organizationId: org.id,
    roleIds: viewMembersRoleIds,
    search,
    showJobTitle: showJobTitleFront,
    showEmail: showEmailFront,
    sort: 'name-asc',
    page,
    pageSize,
  });

  const orgById = new Map([[org.id, org]]);
  const roleById = new Map((roles || []).map((r) => [r.id, r]));
  const [orgGroupByMemberId, enrichedSlice] = await Promise.all([
    isMemberFieldVisibleOnFront(memberDisplaySettings, 'show_organization_group') && pageSlice.length > 0
      ? resolveMemberOrganizationGroupNames(db, viewer.tenantId, pageSlice, orgById).catch(() => new Map())
      : Promise.resolve(new Map()),
    pageSlice.length > 0
      ? enrichMembersWithDepartments(db, viewer.tenantId, pageSlice).catch(() => pageSlice)
      : Promise.resolve([]),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);

  const items = enrichedSlice.map((m) => ({
    ...projectMemberCard(m, {
      side: 'front',
      displaySettings: memberDisplaySettings,
      roleById,
      orgById,
      orgGroupByMemberId,
      customFields: [],
      valueMap: null,
      canViewBiography: viewer.canViewBiography,
    }),
    departments: Array.isArray(m.departments) ? m.departments : [],
  }));

  return {
    scope: viewerScope(viewer),
    organization: {
      id: org.id,
      name: organizationDisplayName(org),
      logoUrl: orgDisplaySettings.showLogo ? safeExternalUrl(org.logo_url) : null,
    },
    items,
    departments,
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      hasMore: page < totalPages,
    },
  };
}

export async function getMobileDirectoryFilterOptions(db, viewer, query = {}, { createOrgFilters } = {}) {
  const target = await resolveTargetDirectory(db, viewer, query);
  if (target.kind !== 'core_organization') {
    throw mobileDirectoriesError(
      400,
      'filter-options is supported for core_organization directories.',
      MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST,
    );
  }
  const fieldKey = typeof query.fieldKey === 'string' ? query.fieldKey.trim() : '';
  if (!fieldKey) {
    throw mobileDirectoriesError(400, 'fieldKey is required.', MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST);
  }
  const search = typeof (query.q ?? query.search) === 'string' ? (query.q ?? query.search).trim() : '';
  const filters = parseJsonObjectParam(query.filters, 'filters');

  const factory = createOrgFilters || createOrganisationDirectoryFilters;
  const service = factory({ db, context: viewer.context, isAdmin: viewer.isPrivileged });
  try {
    const result = await service.options({ fieldKey, search, filters });
    return {
      scope: viewerScope(viewer),
      fieldKey,
      options: result?.options || [],
    };
  } catch (err) {
    if (err instanceof OrganisationDirectoryFilterError) {
      throw mobileDirectoriesError(err.status, err.message, MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST);
    }
    throw mobileDirectoriesUnavailable(err);
  }
}
