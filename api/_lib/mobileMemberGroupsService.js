import {
  MEMBER_GROUPS_ERROR_CODES,
  memberGroupsError,
  memberGroupsUnavailable,
} from './mobileMemberGroupsAccess.js';
import { loadGroupDefinitions } from './memberGroupCustomFields.js';
import { groupDisplayValues } from '../../shared/memberGroupCustomFields.js';
import { loadMemberGroupSponsors } from './memberGroupSponsors.js';
import { loadViewerForumThreadPreferenceMap } from './mobileNotificationsService.js';
import {
  LINKED_EVENT_TYPES,
  loadMemberGroupLinkedAgendas,
  loadMemberGroupLinkedEvents,
} from './memberGroupLinkedEvents.js';
import {
  loadGroupConnectionsSummary,
  loadGroupMemberConnectionMap,
  listGroupConnectionRequests,
  listGroupConnections,
  listGroupConnectionMessages,
  requestGroupConnection,
  respondGroupConnection,
  sendGroupConnectionMessage,
  connectGroupByQr,
  disconnectGroupConnection,
  blockGroupConnection,
  listGroupBlockedMembers,
  loadReportableConnectionMessage,
  unblockGroupMember,
  setGroupConnectionVisibility,
} from './memberGroupConnections.js';
import { readReport, sendContentReport } from './contentReports.js';
import { CONTENT_BLOCKED_MESSAGE, isOffensive } from './contentModeration.js';
import { resolveViewerTicketQrForGroup } from './memberGroupTicketQr.js';
import { recordMemberGroupActivity } from './memberGroupActivity.js';
import {
  fetchCategoriesWithAccess,
  computeHiddenSubcategories,
  isResourceHiddenByCategories,
} from './resourceCategoryAccess.js';
import {
  resourceBelongsToGroup,
  persistedResourceStorageTarget,
  authorizedResourceStorageTarget,
} from './publicMemberGroupAccess.js';
import { isResourceReleased } from '../../shared/resourceRelease.js';
import { isMemberGroupAccessClosed } from '../../shared/memberGroupAccess.js';
import { groupPinnedResourcesFirst } from '../../shared/resourcePinOrder.mjs';
import { extractVideoEmbedSrc } from '../../client/src/lib/resourceVideoEmbed.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DELETED_EMAIL_RE = /^deleted_.*@deleted\.local$/i;

const GROUP_BASE_COLUMN_LIST = [
  'id',
  'tenant_id',
  'name',
  'description',
  'who_is_it_for',
  'about_the_group',
  'header_image_url',
  'terms_of_reference',
  'is_active',
  'hide_on_group_page',
  'allow_self_join',
  'self_join_closed',
  'self_join_closed_label',
  'default_self_join_role',
  'allow_members_to_leave',
  'access_closes_at',
  'roles',
  'leadership_roles',
  'forum_enabled',
  'forum_enabled_roles',
  'resource_subcategories',
  'events_enabled',
  'complex_events_enabled',
];

const GROUP_BASE_COLUMNS = GROUP_BASE_COLUMN_LIST.join(',');
const GROUP_BASE_COLUMNS_NO_CLOSE = GROUP_BASE_COLUMN_LIST.filter((c) => c !== 'access_closes_at').join(',');

function isMissingOptionalColumnError(error, columnName) {
  return Boolean(
    error
    && ['42703', 'PGRST204'].includes(error.code)
    && new RegExp(`\\b${columnName}\\b`).test(error.message || ''),
  );
}

function assertUuid(value, fieldName) {
  if (typeof value !== 'string' || !UUID_RE.test(value.trim())) {
    throw memberGroupsError(
      400,
      `Valid ${fieldName} is required`,
      MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
    );
  }
  return value.trim();
}

function parseBoolFlag(value) {
  return value === true || value === 'true' || value === '1';
}

function parsePagination(query = {}, defaultSize = 24) {
  const page = Math.min(10000, Math.max(1, Number.parseInt(query.page, 10) || 1));
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(query.pageSize ?? query.limit, 10) || defaultSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function paginateArray(items, { page, pageSize, offset }) {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const records = items.slice(offset, offset + pageSize);
  return {
    records,
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      hasMore: offset + pageSize < total,
    },
  };
}

function stripHtml(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
}

function hasRichText(value) {
  return stripHtml(value).length > 0;
}

function isAssignmentCurrent(assignment, nowMs) {
  if (!assignment) return false;
  if (!assignment.expires_at) return true;
  const expiry = Date.parse(assignment.expires_at);
  return !Number.isFinite(expiry) || expiry > nowMs;
}

function isActiveAdminAssignment(assignment, nowMs) {
  return assignment?.is_group_admin === true && isAssignmentCurrent(assignment, nowMs);
}

function isClosingDatePast(vacancy, now) {
  const raw = vacancy?.closing_date;
  if (!raw) return false;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return false;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const closing = new Date(d);
  closing.setHours(0, 0, 0, 0);
  return closing < today;
}

function isVacancyClosed(vacancy, now) {
  return vacancy?.status === 'closed' || isClosingDatePast(vacancy, now);
}

function isEventInPast(event, now) {
  const dateStr = event?.end_date || event?.start_date;
  if (!dateStr) return false;
  const ts = Date.parse(dateStr);
  if (!Number.isFinite(ts)) return false;
  return ts < now.getTime();
}

function parseEventTypes(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string') {
    return value.split(',').map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

function formatMemberDisplay(member) {
  const first = (member?.first_name || '').trim();
  const last = (member?.last_name || '').trim();
  const anonymised = member?.show_in_directory === false;
  if (anonymised) {
    const lastInitial = last ? `${last[0].toUpperCase()}.` : '';
    const displayName = [first, lastInitial].filter(Boolean).join(' ') || 'Anonymous member';
    return { displayName, isAnonymized: true };
  }
  const displayName = [first, last].filter(Boolean).join(' ') || 'Unknown member';
  return { displayName, isAnonymized: false };
}

function generateThreadSlug(title) {
  const base = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'thread';
  return `${base}-${Date.now().toString(36)}`;
}

async function readRows(query) {
  const { data, error } = await query;
  if (error) throw memberGroupsUnavailable(error);
  return data || [];
}

async function readAllRows(makeQuery) {
  const rows = [];
  for (let offset = 0; offset < 50000; offset += 1000) {
    const batch = await readRows(makeQuery().order('id', { ascending: true }).range(offset, offset + 999));
    rows.push(...batch);
    if (batch.length < 1000) break;
  }
  return rows;
}

async function loadViewerCurrentAssignments(db, viewer, nowMs) {
  if (!viewer.memberId) return [];
  const rows = await readAllRows(() => db
    .from('member_group_assignment')
    .select('id,group_id,member_id,guest_id,group_role,is_group_admin,expires_at,created_at')
    .eq('tenant_id', viewer.tenantId)
    .eq('member_id', viewer.memberId)
    .is('guest_id', null));
  return rows.filter((a) => a.group_id && isAssignmentCurrent(a, nowMs));
}

async function loadActiveTenantGroups(db, tenantId) {
  try {
    return await readAllRows(() => db
      .from('member_group')
      .select(GROUP_BASE_COLUMNS)
      .eq('tenant_id', tenantId)
      .neq('is_active', false));
  } catch (error) {
    if (isMissingOptionalColumnError(error?.cause || error, 'access_closes_at')) {
      return readAllRows(() => db
        .from('member_group')
        .select(GROUP_BASE_COLUMNS_NO_CLOSE)
        .eq('tenant_id', tenantId)
        .neq('is_active', false));
    }
    throw error;
  }
}

async function loadGroupById(db, tenantId, groupId, { includeCustomFields = false } = {}) {
  let columns = includeCustomFields ? [...GROUP_BASE_COLUMN_LIST, 'custom_field_values'] : [...GROUP_BASE_COLUMN_LIST];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data, error } = await db
      .from('member_group')
      .select(columns.join(','))
      .eq('tenant_id', tenantId)
      .eq('id', groupId)
      .maybeSingle();

    if (!error) return data || null;

    if (includeCustomFields && columns.includes('custom_field_values') && isMissingOptionalColumnError(error, 'custom_field_values')) {
      columns = columns.filter((c) => c !== 'custom_field_values');
      continue;
    }
    if (columns.includes('access_closes_at') && isMissingOptionalColumnError(error, 'access_closes_at')) {
      columns = columns.filter((c) => c !== 'access_closes_at');
      continue;
    }
    throw memberGroupsUnavailable(error);
  }
  return null;
}

async function loadViewerGroupAssignment(db, viewer, groupId, nowMs) {
  if (!viewer.memberId) return null;
  const rows = await readRows(db
    .from('member_group_assignment')
    .select('id,group_id,member_id,guest_id,group_role,is_group_admin,expires_at,created_at')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', groupId)
    .eq('member_id', viewer.memberId)
    .is('guest_id', null));
  const current = rows.filter((a) => isAssignmentCurrent(a, nowMs));
  return current.length > 0 ? current[current.length - 1] : null;
}

async function resolveVisibleGroup(db, viewer, groupId, nowMs, { includeCustomFields = false } = {}) {
  const validGroupId = assertUuid(groupId, 'groupId');
  const [group, assignment] = await Promise.all([
    loadGroupById(db, viewer.tenantId, validGroupId, { includeCustomFields }),
    loadViewerGroupAssignment(db, viewer, validGroupId, nowMs),
  ]);

  if (!group || group.is_active === false || isMemberGroupAccessClosed(group, nowMs)) {
    throw memberGroupsError(404, 'Member group not found', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  const isJoined = !!assignment;
  if (!isJoined && group.allow_self_join !== true) {
    throw memberGroupsError(404, 'Member group not found', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  return { group, assignment, isJoined };
}

async function resolveEffectiveTerms(db, tenantId, group) {
  const settings = await readRows(db
    .from('system_settings')
    .select('setting_key,setting_value')
    .eq('tenant_id', tenantId)
    .in('setting_key', ['member_group_default_terms_of_reference', 'member_group_allow_terms_override']));
  const values = Object.fromEntries(settings.map((s) => [s.setting_key, s.setting_value]));
  const allowOverride = values.member_group_allow_terms_override !== 'false';
  const effectiveTerms = (allowOverride && hasRichText(group.terms_of_reference))
    ? group.terms_of_reference
    : (values.member_group_default_terms_of_reference || '');
  return {
    termsOfReference: effectiveTerms,
    hasTermsOfReference: hasRichText(effectiveTerms),
  };
}

function isForumRoleEligible(group, assignment) {
  if (!assignment) return false;
  const allowedRoles = Array.isArray(group?.forum_enabled_roles)
    ? group.forum_enabled_roles.filter((r) => typeof r === 'string' && r.trim())
    : [];
  if (allowedRoles.length === 0) return true;
  return Boolean(assignment.group_role && allowedRoles.includes(assignment.group_role));
}

async function loadActiveGroupForumCategory(db, tenantId, groupId) {
  const rows = await readRows(db
    .from('forum_category')
    .select('id,name,description,slug,is_active')
    .eq('tenant_id', tenantId)
    .eq('group_id', groupId)
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1));
  return rows[0] || null;
}

async function checkSoleActiveAdmin(db, tenantId, groupId, assignment, nowMs) {
  if (!isActiveAdminAssignment(assignment, nowMs)) return false;
  const rows = await readAllRows(() => db
    .from('member_group_assignment')
    .select('id,member_id,is_group_admin,expires_at')
    .eq('tenant_id', tenantId)
    .eq('group_id', groupId));
  const otherActiveAdmins = rows.filter(
    (a) => a.id !== assignment.id && isActiveAdminAssignment(a, nowMs),
  );
  return otherActiveAdmins.length === 0;
}

function groupSponsorsByCategory(raw) {
  const sponsorById = new Map((raw?.sponsors || []).map((s) => [s.id, {
    id: s.id,
    name: s.name ?? '',
    logoUrl: s.logo_url ?? null,
    websiteUrl: s.website_url ?? null,
    description: s.description ?? null,
  }]));
  const itemsByCategory = new Map();
  const uncategorized = [];

  for (const a of raw?.assignments || []) {
    const sponsor = sponsorById.get(a.sponsor_id);
    if (!sponsor) continue;
    const entry = { sponsor, sponsorshipDetail: a.sponsorship_detail ?? null };
    if (a.category_id) {
      if (!itemsByCategory.has(a.category_id)) itemsByCategory.set(a.category_id, []);
      itemsByCategory.get(a.category_id).push(entry);
    } else {
      uncategorized.push(entry);
    }
  }

  const categories = (raw?.categories || [])
    .map((c) => ({
      id: c.id,
      name: c.name ?? '',
      displayOrder: c.display_order ?? 0,
      items: itemsByCategory.get(c.id) || [],
    }))
    .filter((c) => c.items.length > 0);

  return { categories, uncategorized };
}

function resolveJoinState(group, viewer, isJoined, hasTermsOfReference) {
  if (isJoined) {
    return { canJoin: false, joinBlockedReason: 'already_joined', requiresTermsAgreement: hasTermsOfReference };
  }
  if (!viewer.memberId) {
    return { canJoin: false, joinBlockedReason: 'member_required', requiresTermsAgreement: hasTermsOfReference };
  }
  if (group.allow_self_join !== true) {
    return { canJoin: false, joinBlockedReason: 'self_join_disabled', requiresTermsAgreement: hasTermsOfReference };
  }
  if (group.self_join_closed === true) {
    return { canJoin: false, joinBlockedReason: 'self_join_closed', requiresTermsAgreement: hasTermsOfReference };
  }
  const hasValidDefaultRole = Boolean(
    group.default_self_join_role
    && (!Array.isArray(group.roles) || group.roles.includes(group.default_self_join_role)),
  );
  if (!hasValidDefaultRole) {
    return { canJoin: false, joinBlockedReason: 'no_default_role', requiresTermsAgreement: hasTermsOfReference };
  }
  return { canJoin: true, joinBlockedReason: null, requiresTermsAgreement: hasTermsOfReference };
}

function resolveLeaveState(group, viewer, isJoined, isSoleActiveAdmin) {
  if (!isJoined) return { canLeave: false, leaveBlockedReason: 'not_joined' };
  if (!viewer.memberId) return { canLeave: false, leaveBlockedReason: 'member_required' };
  if (group.allow_members_to_leave === false) {
    return { canLeave: false, leaveBlockedReason: 'managed_membership' };
  }
  if (isSoleActiveAdmin) {
    return { canLeave: false, leaveBlockedReason: 'sole_active_admin' };
  }
  return { canLeave: true, leaveBlockedReason: null };
}

function isResourceRoleEligible(resource, viewer) {
  const allowed = Array.isArray(resource?.allowed_role_ids) ? resource.allowed_role_ids.filter(Boolean) : [];
  if (allowed.length === 0) return true;
  if (viewer.isTenantUser) return true;
  return Boolean(viewer.roleId && allowed.includes(viewer.roleId));
}

function isResourceEligibleForMember(resource, group, hiddenSubcategories, viewer, nowMs) {
  return Boolean(
    resource
    && resource.status === 'active'
    && resourceBelongsToGroup(resource, group)
    && isResourceReleased(resource, nowMs)
    && !isResourceHiddenByCategories(resource, hiddenSubcategories)
    && isResourceRoleEligible(resource, viewer),
  );
}

function isEventVisibleToMember(event) {
  if (!event) return false;
  const isDraft = event.event_state === 'draft' || (!event.event_state && event.status === 'draft');
  if (isDraft) return false;
  if (event.status && !['published', 'tbc', 'immediate'].includes(event.status)) return false;
  if (event.is_bespoke_rsvp === true && event.rsvp_status === 'dormant') return false;
  return true;
}

async function resolveForumAuthorMap(db, tenantId, postsOrThreads) {
  const memberIds = [...new Set(
    postsOrThreads
      .filter((item) => item.created_by_type === 'member' && item.created_by)
      .map((item) => item.created_by),
  )];
  const authorMap = new Map();
  if (memberIds.length === 0) return authorMap;

  const members = await readRows(db
    .from('member')
    .select('id,first_name,last_name,show_in_directory,login_enabled,email')
    .eq('tenant_id', tenantId)
    .in('id', memberIds));

  for (const m of members) {
    if (m.login_enabled === false || DELETED_EMAIL_RE.test(m.email || '')) {
      authorMap.set(m.id, 'Former member');
    } else {
      authorMap.set(m.id, formatMemberDisplay(m).displayName);
    }
  }
  return authorMap;
}

function sanitizeForumImageUrls(rawUrls, tenantId, storageOrigin) {
  if (!Array.isArray(rawUrls) || !storageOrigin) return [];
  let origin;
  try { origin = new URL(storageOrigin).origin; } catch { return []; }
  return rawUrls.slice(0, 10).flatMap((url) => {
    const stored = persistedResourceStorageTarget(url, tenantId, storageOrigin);
    if (!stored || stored.bucket !== 'public-assets' || !stored.path.startsWith(`${tenantId}/forum/`)) {
      return [];
    }
    return [`${origin}/storage/v1/object/public/public-assets/${stored.path.split('/').map(encodeURIComponent).join('/')}`];
  });
}

// ---------------------------------------------------------------------------
// Step 2: Group directory & detail reads
// ---------------------------------------------------------------------------

export async function listMobileMemberGroups(db, viewer, query = {}, now = new Date()) {
  const nowMs = now.getTime();
  const joinedOnly = parseBoolFlag(query.joinedOnly);
  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';
  const pagination = parsePagination(query, 24);

  const [groups, assignments, openVacancies] = await Promise.all([
    loadActiveTenantGroups(db, viewer.tenantId),
    loadViewerCurrentAssignments(db, viewer, nowMs),
    readAllRows(() => db
      .from('vacancy')
      .select('id,member_group_id,status,closing_date')
      .eq('tenant_id', viewer.tenantId)
      .eq('status', 'open')),
  ]);

  const assignmentByGroupId = new Map();
  for (const a of assignments) {
    assignmentByGroupId.set(a.group_id, a);
  }

  const openVacancyCountByGroup = new Map();
  for (const v of openVacancies) {
    if (v.member_group_id && !isVacancyClosed(v, now)) {
      openVacancyCountByGroup.set(
        v.member_group_id,
        (openVacancyCountByGroup.get(v.member_group_id) || 0) + 1,
      );
    }
  }

  const visible = groups
    .filter((g) => {
      if (g.is_active === false) return false;
      if (isMemberGroupAccessClosed(g, nowMs)) return false;
      const isJoined = assignmentByGroupId.has(g.id);
      const isDirectoryVisible = g.hide_on_group_page !== true;
      if (!isDirectoryVisible && !isJoined) return false;
      if (joinedOnly && !isJoined) return false;
      if (search) {
        const nameMatch = (g.name || '').toLowerCase().includes(search);
        const descMatch = stripHtml(g.description || '').toLowerCase().includes(search);
        if (!nameMatch && !descMatch) return false;
      }
      return true;
    })
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  const mapped = visible.map((g) => {
    const assignment = assignmentByGroupId.get(g.id) || null;
    return {
      id: g.id,
      name: g.name || '',
      description: g.description || null,
      headerImageUrl: g.header_image_url || null,
      allowSelfJoin: g.allow_self_join === true,
      selfJoinClosed: g.self_join_closed === true,
      selfJoinClosedLabel: (g.self_join_closed_label || '').trim() || 'Registrations closed',
      defaultSelfJoinRole: g.default_self_join_role || null,
      allowMembersToLeave: g.allow_members_to_leave !== false,
      accessClosesAt: g.access_closes_at || null,
      // Same rule as resolveVisibleGroup: a listed group may still be for its members only.
      canOpen: !!assignment || g.allow_self_join === true,
      openVacancyCount: openVacancyCountByGroup.get(g.id) || 0,
      membership: {
        isJoined: !!assignment,
        groupRole: assignment?.group_role || null,
        joinedAt: assignment?.created_at || assignment?.assigned_date || null,
        expiresAt: assignment?.expires_at || null,
      },
    };
  });

  const paged = paginateArray(mapped, pagination);
  return {
    memberGroupsV1: true,
    serverTime: now.toISOString(),
    ...paged,
  };
}

export async function getMobileMemberGroupDetail(db, viewer, groupId, now = new Date()) {
  const nowMs = now.getTime();
  const { group, assignment, isJoined } = await resolveVisibleGroup(
    db, viewer, groupId, nowMs, { includeCustomFields: true },
  );

  const [terms, customFieldDefs, sponsorsRaw, linkedEventsRaw, activeForumCategory, isSoleActiveAdmin] = await Promise.all([
    resolveEffectiveTerms(db, viewer.tenantId, group),
    loadGroupDefinitions(db, viewer.tenantId).catch(() => ({ fields: [] })),
    loadMemberGroupSponsors(db, viewer.tenantId, group.id),
    loadMemberGroupLinkedEvents(db, viewer.tenantId, group.id, { publishedOnly: true }),
    group.forum_enabled === true
      ? loadActiveGroupForumCategory(db, viewer.tenantId, group.id)
      : Promise.resolve(null),
    isJoined
      ? checkSoleActiveAdmin(db, viewer.tenantId, group.id, assignment, nowMs)
      : Promise.resolve(false),
  ]);

  const customFields = groupDisplayValues(group.custom_field_values, customFieldDefs.fields || []);
  const sponsors = groupSponsorsByCategory(sponsorsRaw);
  const linkedEvents = (linkedEventsRaw || []).map((link) => ({
    id: link.id,
    eventType: link.eventType,
    eventId: link.eventId,
    title: link.event.title,
    startDate: link.event.startDate,
    endDate: link.event.endDate,
    timezone: link.event.timezone,
    location: link.event.location,
    isOnline: link.event.isOnline,
    isTraining: link.event.isTraining,
    imageUrl: link.event.imageUrl,
    status: link.event.status,
    showAgenda: link.showAgenda,
    includeSponsors: link.includeSponsors,
    displayOrder: link.displayOrder,
  }));
  const agendaLinks = linkedEvents.filter((l) => l.showAgenda);
  const joinState = resolveJoinState(group, viewer, isJoined, terms.hasTermsOfReference);
  const leaveState = resolveLeaveState(group, viewer, isJoined, isSoleActiveAdmin);

  const forumAvailable = group.forum_enabled === true && !!activeForumCategory;
  const forumRoleEligible = isJoined && isForumRoleEligible(group, assignment);
  const canReadForum = forumAvailable && forumRoleEligible;

  let connectionsSummary = { connectionsV1: false, connectionControlsV1: false, section: null };
  try {
    connectionsSummary = await loadGroupConnectionsSummary(db, viewer, group, isJoined, nowMs);
  } catch {
    connectionsSummary = { connectionsV1: false, connectionControlsV1: false, section: null };
  }

  let viewerTicketQr = null;
  if (connectionsSummary.connectionsV1 && isJoined && viewer.memberId && !viewer.isMasquerading) {
    try {
      viewerTicketQr = await resolveViewerTicketQrForGroup(db, viewer, group, isJoined, {
        linkedEvents: linkedEventsRaw,
        now,
      });
    } catch {
      viewerTicketQr = null;
    }
  }

  return {
    memberGroupsV1: true,
    ...(connectionsSummary.connectionsV1 ? { connectionsV1: true } : { connectionsV1: false }),
    qrConnectV1: Boolean(connectionsSummary.connectionsV1),
    connectionControlsV1: Boolean(connectionsSummary.connectionControlsV1),
    viewerTicketQr,
    serverTime: now.toISOString(),
    group: {
      id: group.id,
      name: group.name || '',
      description: group.description || null,
      whoIsItFor: group.who_is_it_for || null,
      aboutTheGroup: group.about_the_group || null,
      headerImageUrl: group.header_image_url || null,
      termsOfReference: terms.termsOfReference || null,
      hasTermsOfReference: terms.hasTermsOfReference,
      allowSelfJoin: group.allow_self_join === true,
      selfJoinClosed: group.self_join_closed === true,
      selfJoinClosedLabel: (group.self_join_closed_label || '').trim() || 'Registrations closed',
      defaultSelfJoinRole: group.default_self_join_role || null,
      allowMembersToLeave: group.allow_members_to_leave !== false,
      accessClosesAt: group.access_closes_at || null,
      customFields,
      sponsors,
      linkedEvents,
    },
    membership: {
      isJoined,
      groupRole: assignment?.group_role || null,
      joinedAt: assignment?.created_at || assignment?.assigned_date || null,
      expiresAt: assignment?.expires_at || null,
      ...joinState,
      ...leaveState,
    },
    sections: {
      members: { available: true, locked: false },
      resources: { available: true, locked: !isJoined },
      events: {
        available: group.events_enabled !== false || group.complex_events_enabled === true,
        locked: !isJoined,
      },
      agenda: {
        available: agendaLinks.length > 0,
        locked: !isJoined,
        linkedEventCount: agendaLinks.length,
      },
      vacancies: { available: true, locked: !isJoined },
      forum: {
        available: forumAvailable,
        locked: !canReadForum,
        canRead: canReadForum,
        canCreateThread: canReadForum && viewer.canCreateForumThread,
        canReply: canReadForum && viewer.canReplyForumThread,
      },
      ...(connectionsSummary.connectionsV1 && connectionsSummary.section
        ? { connections: connectionsSummary.section }
        : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Step 3: Self-service join and leave mutations
// ---------------------------------------------------------------------------

export async function joinMobileMemberGroup(db, viewer, body = {}, now = new Date()) {
  if (!viewer.memberId) {
    throw memberGroupsError(
      403,
      'A member account is required to join a group.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  const groupId = assertUuid(body.groupId, 'groupId');
  const nowMs = now.getTime();
  const group = await loadGroupById(db, viewer.tenantId, groupId);
  if (!group || group.is_active === false || isMemberGroupAccessClosed(group, nowMs)) {
    throw memberGroupsError(404, 'Member group not found', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }

  if (group.allow_self_join !== true) {
    throw memberGroupsError(
      403,
      'This group is not open for self-join.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  if (group.self_join_closed === true) {
    throw memberGroupsError(
      403,
      'Self-join registrations for this group are currently closed.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  if (!group.default_self_join_role) {
    throw memberGroupsError(
      403,
      'This group has no default self-join role configured.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  if (Array.isArray(group.roles) && !group.roles.includes(group.default_self_join_role)) {
    throw memberGroupsError(
      403,
      'Group default role is no longer valid.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }

  const terms = await resolveEffectiveTerms(db, viewer.tenantId, group);
  if (terms.hasTermsOfReference && body.termsAgreed !== true) {
    throw memberGroupsError(
      400,
      'You must agree to the Terms of Reference to join this group.',
      MEMBER_GROUPS_ERROR_CODES.TERMS_REQUIRED,
    );
  }

  const existing = await loadViewerGroupAssignment(db, viewer, group.id, nowMs);
  if (existing) {
    throw memberGroupsError(
      409,
      'You are already a member of this group.',
      MEMBER_GROUPS_ERROR_CODES.CONFLICT,
    );
  }

  const { data: inserted, error: insertError } = await db
    .from('member_group_assignment')
    .insert({
      tenant_id: viewer.tenantId,
      group_id: group.id,
      member_id: viewer.memberId,
      group_role: group.default_self_join_role,
      is_group_admin: false,
    })
    .select('id,group_role,created_at,expires_at')
    .single();

  if (insertError) {
    if (insertError.code === '23505') {
      throw memberGroupsError(
        409,
        'You are already a member of this group.',
        MEMBER_GROUPS_ERROR_CODES.CONFLICT,
      );
    }
    throw memberGroupsUnavailable(insertError);
  }

  await recordMemberGroupActivity({
    memberId: viewer.memberId,
    groupId: group.id,
    groupName: group.name,
    action: 'joined',
    actorEmail: viewer.email,
    tenantId: viewer.tenantId,
    supabaseClient: db,
  });

  return {
    memberGroupsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    joined: true,
    assignmentId: inserted?.id || null,
    groupRole: inserted?.group_role || group.default_self_join_role,
  };
}

export async function leaveMobileMemberGroup(db, viewer, body = {}, now = new Date()) {
  if (!viewer.memberId) {
    throw memberGroupsError(
      403,
      'A member account is required to leave a group.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  const groupId = assertUuid(body.groupId, 'groupId');
  const nowMs = now.getTime();
  const [group, assignment] = await Promise.all([
    loadGroupById(db, viewer.tenantId, groupId),
    loadViewerGroupAssignment(db, viewer, groupId, nowMs),
  ]);

  if (!group || isMemberGroupAccessClosed(group, nowMs)) {
    throw memberGroupsError(404, 'Member group not found', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  if (!assignment) {
    throw memberGroupsError(
      404,
      'You are not a member of this group.',
      MEMBER_GROUPS_ERROR_CODES.NOT_FOUND,
    );
  }

  if (group.allow_members_to_leave === false) {
    throw memberGroupsError(
      403,
      'Membership in this group is managed automatically and cannot be left manually.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }

  const soleAdmin = await checkSoleActiveAdmin(db, viewer.tenantId, group.id, assignment, nowMs);
  if (soleAdmin) {
    throw memberGroupsError(
      409,
      "You can't leave this group while you're its only admin. Promote another member to admin first.",
      MEMBER_GROUPS_ERROR_CODES.SOLE_ADMIN,
    );
  }

  const { error: deleteError } = await db
    .from('member_group_assignment')
    .delete()
    .eq('tenant_id', viewer.tenantId)
    .eq('id', assignment.id)
    .eq('member_id', viewer.memberId);

  if (deleteError) throw memberGroupsUnavailable(deleteError);

  await recordMemberGroupActivity({
    memberId: viewer.memberId,
    groupId: group.id,
    groupName: group.name,
    action: 'left',
    actorEmail: viewer.email,
    tenantId: viewer.tenantId,
    supabaseClient: db,
  });

  return {
    memberGroupsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    left: true,
  };
}

// ---------------------------------------------------------------------------
// Step 4: Members, resources, signed downloads, events, and vacancies
// ---------------------------------------------------------------------------

export async function listMobileMemberGroupMembers(db, viewer, query = {}, now = new Date()) {
  const nowMs = now.getTime();
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, query.groupId, nowMs);
  const pagination = parsePagination(query, 24);
  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';

  let connState = {
    connectionsV1: false,
    connectionControlsV1: false,
    isVisible: true,
    excludedMemberIds: new Set(),
    statusByMemberId: new Map(),
  };
  try {
    connState = await loadGroupMemberConnectionMap(db, viewer, group.id, isJoined);
  } catch {
    connState = {
      connectionsV1: false,
      connectionControlsV1: false,
      isVisible: true,
      excludedMemberIds: new Set(),
      statusByMemberId: new Map(),
    };
  }

  const assignments = await readAllRows(() => db
    .from('member_group_assignment')
    .select('id,member_id,guest_id,group_role,expires_at')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .not('member_id', 'is', null)
    .is('guest_id', null));

  const currentByMemberId = new Map();
  for (const a of assignments) {
    if (a.member_id && isAssignmentCurrent(a, nowMs)) {
      currentByMemberId.set(a.member_id, a);
    }
  }

  const memberIds = [...currentByMemberId.keys()];
  const members = [];
  for (let i = 0; i < memberIds.length; i += 200) {
    const batchIds = memberIds.slice(i, i + 200);
    const batch = await readRows(db
      .from('member')
      .select('id,first_name,last_name,job_title,profile_photo_url,show_in_directory,login_enabled,email,organization_id')
      .eq('tenant_id', viewer.tenantId)
      .in('id', batchIds));
    members.push(...batch);
  }

  const visibleOrgIds = [...new Set(
    members
      .filter((m) => m.show_in_directory !== false && m.organization_id)
      .map((m) => m.organization_id),
  )];
  const orgNameById = new Map();
  for (let i = 0; i < visibleOrgIds.length; i += 200) {
    const orgs = await readRows(db
      .from('organization')
      .select('id,name')
      .eq('tenant_id', viewer.tenantId)
      .in('id', visibleOrgIds.slice(i, i + 200)));
    for (const o of orgs) orgNameById.set(o.id, o.name || null);
  }

  const leadershipRoles = new Set(Array.isArray(group.leadership_roles) ? group.leadership_roles : []);

  const excludedMemberIds = connState.excludedMemberIds || new Set();

  const projected = members
    .filter((m) => m.login_enabled !== false && !DELETED_EMAIL_RE.test(m.email || ''))
    .filter((m) => !(excludedMemberIds.has(m.id) && m.id !== viewer.memberId))
    .map((m) => {
      const assignment = currentByMemberId.get(m.id);
      const { displayName, isAnonymized } = formatMemberDisplay(m);
      const groupRole = assignment?.group_role || null;
      const isLeader = Boolean(groupRole && leadershipRoles.has(groupRole));
      const isSelf = Boolean(viewer.memberId && m.id === viewer.memberId);
      const rel = connState.statusByMemberId.get(m.id) || { connectionStatus: 'none', connectionId: null };
      const canConnect = Boolean(
        connState.connectionsV1
        && connState.isVisible !== false
        && isJoined
        && viewer.memberId
        && !isSelf
        && rel.connectionStatus === 'none',
      );
      return {
        id: m.id,
        displayName,
        isAnonymized,
        groupRole,
        isLeader,
        profilePhotoUrl: isAnonymized ? null : (m.profile_photo_url || null),
        jobTitle: isAnonymized ? null : (m.job_title || null),
        organizationName: isAnonymized ? null : (m.organization_id ? (orgNameById.get(m.organization_id) || null) : null),
        isSelf,
        ...(connState.connectionsV1 ? {
          canConnect,
          connectionStatus: isSelf ? 'none' : rel.connectionStatus,
          connectionId: isSelf ? null : rel.connectionId,
        } : {}),
      };
    })
    .filter((entry) => {
      // Search strictly against displayName so directory-hidden surnames cannot be discovered.
      if (!search) return true;
      return entry.displayName.toLowerCase().includes(search);
    })
    .sort((a, b) => {
      if (a.isLeader !== b.isLeader) return a.isLeader ? -1 : 1;
      const cmp = a.displayName.localeCompare(b.displayName);
      if (cmp !== 0) return cmp;
      return a.id.localeCompare(b.id);
    });

  const paged = paginateArray(projected, pagination);
  return {
    memberGroupsV1: true,
    connectionsV1: connState.connectionsV1,
    serverTime: now.toISOString(),
    groupId: group.id,
    ...paged,
  };
}

export async function listMobileMemberGroupResources(db, viewer, query = {}, now = new Date(), {
  storageOrigin = process.env.SUPABASE_URL,
} = {}) {
  const nowMs = now.getTime();
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, query.groupId, nowMs);
  const pagination = parsePagination(query, 24);
  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';

  const categories = await fetchCategoriesWithAccess(db, viewer.tenantId);
  const hiddenSubcategories = computeHiddenSubcategories(categories, {
    roleId: viewer.roleId,
    isGuest: false,
    isPrivileged: viewer.isTenantUser,
  });

  const owned = await readAllRows(() => db
    .from('resource')
    .select('*')
    .eq('tenant_id', viewer.tenantId)
    .eq('member_group_id', group.id)
    .eq('status', 'active'));

  const linkedSubcategories = Array.isArray(group.resource_subcategories)
    ? group.resource_subcategories.filter((s) => typeof s === 'string' && s.trim())
    : [];

  const linked = linkedSubcategories.length > 0
    ? await readAllRows(() => db
      .from('resource')
      .select('*')
      .eq('tenant_id', viewer.tenantId)
      .is('member_group_id', null)
      .eq('status', 'active')
      .overlaps('subcategories', linkedSubcategories))
    : [];

  const seenIds = new Set();
  const combined = [...owned, ...linked].filter((r) => {
    if (!r?.id || seenIds.has(r.id)) return false;
    seenIds.add(r.id);
    return isResourceEligibleForMember(r, group, hiddenSubcategories, viewer, nowMs);
  }).filter((r) => {
    if (!search) return true;
    return (r.title || '').toLowerCase().includes(search)
      || stripHtml(r.description || '').toLowerCase().includes(search);
  });

  combined.sort((a, b) => (
    new Date(b.published_date || b.created_date || 0).getTime()
    - new Date(a.published_date || a.created_date || 0).getTime()
  ));

  const ordered = groupPinnedResourcesFirst(combined, group.id);
  const locked = !isJoined;

  const projected = ordered.map((r) => {
    const isGroupPinned = r.member_group_id === group.id && r.is_group_pinned === true;
    const stored = r.resource_type === 'download'
      ? persistedResourceStorageTarget(r.target_url, viewer.tenantId, storageOrigin)
      : null;
    const isExternalHttp = typeof r.target_url === 'string'
      && /^https?:\/\//i.test(r.target_url)
      && !r.target_url.includes('/storage/v1/');

    let targetUrl = null;
    let embedUrl = null;
    let canDownload = false;

    if (!locked) {
      if (r.resource_type === 'video') {
        embedUrl = extractVideoEmbedSrc(r.target_url) || null;
      }
      if (r.resource_type === 'download' && stored) {
        canDownload = true;
      } else if (['external_link', 'download'].includes(r.resource_type) && isExternalHttp) {
        targetUrl = r.target_url;
      }
    }

    return {
      id: r.id,
      title: r.title || '',
      description: r.description || null,
      imageUrl: r.image_url || null,
      resourceType: r.resource_type || 'external_link',
      authorName: r.author_name || null,
      publishedDate: r.published_date || r.created_date || null,
      subcategories: Array.isArray(r.subcategories) ? r.subcategories.filter((s) => !hiddenSubcategories.has(s)) : [],
      isGroupPinned,
      locked,
      canDownload,
      targetUrl,
      embedUrl,
    };
  });

  const paged = paginateArray(projected, pagination);
  return {
    memberGroupsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    locked,
    ...paged,
  };
}

export async function getMobileMemberGroupResourceDownload(db, viewer, query = {}, now = new Date(), {
  storageOrigin = process.env.SUPABASE_URL,
} = {}) {
  const nowMs = now.getTime();
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, query.groupId, nowMs);
  if (!isJoined) {
    throw memberGroupsError(
      403,
      'Join this group to download its resources.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  const resourceId = assertUuid(query.resourceId, 'resourceId');

  const rows = await readRows(db
    .from('resource')
    .select('*')
    .eq('tenant_id', viewer.tenantId)
    .eq('id', resourceId)
    .limit(1));
  const resource = rows[0] || null;
  if (!resource) {
    throw memberGroupsError(404, 'Resource not found', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }

  const categories = await fetchCategoriesWithAccess(db, viewer.tenantId);
  const hiddenSubcategories = computeHiddenSubcategories(categories, {
    roleId: viewer.roleId,
    isGuest: false,
    isPrivileged: viewer.isTenantUser,
  });

  if (!isResourceEligibleForMember(resource, group, hiddenSubcategories, viewer, nowMs)) {
    throw memberGroupsError(404, 'Resource not found', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }

  // Client bucket/path parameters are never accepted — derived solely from persisted resource row.
  const storage = await authorizedResourceStorageTarget(db, resource, viewer.tenantId, group, storageOrigin);
  if (!storage) {
    throw memberGroupsError(404, 'Download not available for this resource', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }

  const { data, error } = await db.storage.from(storage.bucket).createSignedUrl(storage.path, 60, { download: true });
  if (error || !data?.signedUrl) {
    throw memberGroupsUnavailable(error || new Error('Signed URL creation failed'));
  }

  return {
    memberGroupsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    resourceId: resource.id,
    downloadUrl: data.signedUrl,
    expiresInSeconds: 60,
  };
}

export async function listMobileMemberGroupEvents(db, viewer, query = {}, now = new Date()) {
  const nowMs = now.getTime();
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, query.groupId, nowMs);
  const pagination = parsePagination(query, 24);
  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';
  const eventType = typeof query.eventType === 'string' && query.eventType.trim() && query.eventType !== 'all'
    ? query.eventType.trim()
    : null;
  const deliveryMode = ['online', 'in_person'].includes(query.deliveryMode) ? query.deliveryMode : 'all';
  const includePast = parseBoolFlag(query.includePast);
  const sort = ['date-asc', 'date-desc', 'name-asc', 'name-desc'].includes(query.sort) ? query.sort : 'date-asc';

  const [simpleRows, complexRows] = await Promise.all([
    group.events_enabled !== false
      ? readAllRows(() => db
        .from('event')
        .select('id,title,description,image_url,start_date,end_date,timezone,location,is_online,event_type,status,event_state')
        .eq('tenant_id', viewer.tenantId)
        .eq('member_group_id', group.id))
      : Promise.resolve([]),
    group.complex_events_enabled === true
      ? readAllRows(() => db
        .from('complex_event')
        .select('id,title,description,image_url,start_date,end_date,timezone,location,is_online,event_type,status,event_state')
        .eq('tenant_id', viewer.tenantId)
        .eq('member_group_id', group.id))
      : Promise.resolve([]),
  ]);

  const accessible = [
    ...simpleRows.map((e) => ({ ...e, __isComplex: false })),
    ...complexRows.map((e) => ({ ...e, __isComplex: true })),
  ].filter(isEventVisibleToMember);

  const pastCount = accessible.filter((e) => isEventInPast(e, now)).length;
  const locked = !isJoined;

  const filtered = accessible
    .filter((e) => {
      if (search) {
        const hit = (e.title || '').toLowerCase().includes(search)
          || stripHtml(e.description || '').toLowerCase().includes(search)
          || (e.location || '').toLowerCase().includes(search);
        if (!hit) return false;
      }
      if (eventType && !parseEventTypes(e.event_type).includes(eventType)) return false;
      if (deliveryMode === 'online' && e.is_online !== true) return false;
      if (deliveryMode === 'in_person' && e.is_online === true) return false;
      if (!includePast && isEventInPast(e, now)) return false;
      return true;
    })
    .sort((a, b) => {
      if (sort === 'name-asc') return (a.title || '').localeCompare(b.title || '');
      if (sort === 'name-desc') return (b.title || '').localeCompare(a.title || '');
      const aTbc = a.status === 'tbc' || !a.start_date;
      const bTbc = b.status === 'tbc' || !b.start_date;
      if (aTbc && !bTbc) return 1;
      if (!aTbc && bTbc) return -1;
      if (aTbc && bTbc) return (a.title || '').localeCompare(b.title || '');
      const diff = Date.parse(a.start_date) - Date.parse(b.start_date);
      return sort === 'date-desc' ? -diff : diff;
    })
    .map((e) => ({
      id: e.id,
      eventType: e.__isComplex ? 'complex' : 'simple',
      title: e.title || '',
      description: e.description || null,
      imageUrl: e.image_url || null,
      startDate: e.start_date || null,
      endDate: e.end_date || null,
      timezone: e.timezone || null,
      location: e.location || null,
      isOnline: e.is_online === true,
      categories: parseEventTypes(e.event_type),
      status: e.status || null,
      isPast: isEventInPast(e, now),
      locked,
      canBook: !locked,
    }));

  const paged = paginateArray(filtered, pagination);
  return {
    memberGroupsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    locked,
    pastCount,
    ...paged,
  };
}

export async function getMobileMemberGroupAgenda(db, viewer, query = {}, now = new Date()) {
  const nowMs = now.getTime();
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, query.groupId, nowMs);

  let eventId = null;
  if (query.eventId !== undefined && query.eventId !== null && String(query.eventId).trim() !== '') {
    eventId = assertUuid(query.eventId, 'eventId');
  }
  let eventType = null;
  if (query.eventType !== undefined && query.eventType !== null && String(query.eventType).trim() !== '') {
    const rawType = String(query.eventType).trim();
    if (!LINKED_EVENT_TYPES.has(rawType)) {
      throw memberGroupsError(
        400,
        'eventType must be "standard" or "complex"',
        MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
      );
    }
    eventType = rawType;
  }

  if (!isJoined) {
    return {
      memberGroupsV1: true,
      serverTime: now.toISOString(),
      groupId: group.id,
      locked: true,
      agendas: [],
    };
  }

  const rawAgendas = await loadMemberGroupLinkedAgendas(db, viewer.tenantId, group.id, {
    eventId,
    eventType,
    viewerMember: viewer.member || (viewer.memberId ? { id: viewer.memberId, tenant_id: viewer.tenantId } : null),
    isGuest: false,
  });

  const agendas = rawAgendas.map((item) => {
    const speakers = (item.speakers || []).map((s) => ({
      id: s.id,
      fullName: s.full_name || '',
      jobTitle: s.job_title || null,
      organization: s.organization || null,
      bio: s.bio || null,
      profilePhotoUrl: s.profile_photo_url || null,
    }));
    const speakerById = new Map(speakers.map((s) => [s.id, s]));

    return {
      linkId: item.linkId,
      eventType: item.eventType,
      eventId: item.eventId,
      event: {
        id: item.event.id,
        title: item.event.title,
        startDate: item.event.startDate,
        endDate: item.event.endDate,
        timezone: item.event.timezone,
        location: item.event.location,
        isOnline: item.event.isOnline,
        isTraining: item.event.isTraining,
        imageUrl: item.event.imageUrl,
        status: item.event.status,
      },
      tracks: (item.tracks || []).map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        colour: t.colour,
        displayOrder: t.display_order ?? 0,
      })),
      sessions: (item.sessions || []).map((s) => ({
        id: s.id,
        title: s.title || '',
        description: s.description || null,
        startTime: s.start_time || null,
        endTime: s.end_time || null,
        location: s.location || null,
        sessionType: s.session_type || null,
        isOnline: s.is_online === true,
        displayOrder: s.display_order ?? 0,
        trackIds: Array.isArray(s.track_ids) ? s.track_ids : [],
        trackNames: Array.isArray(s.track_names) ? s.track_names : [],
        trackColours: Array.isArray(s.track_colours) ? s.track_colours : [],
        categories: Array.isArray(s.categories) ? s.categories : [],
        speakerIds: Array.isArray(s.speaker_ids) ? s.speaker_ids : [],
        speakers: (Array.isArray(s.speaker_ids) ? s.speaker_ids : [])
          .map((sid) => speakerById.get(sid))
          .filter(Boolean),
      })),
      agendaLines: (item.agendaLines || []).map((l) => ({
        id: l.id,
        startDate: l.start_date || null,
        startTime: l.start_time || null,
        endDate: l.end_date || null,
        endTime: l.end_time || null,
        description: l.description || null,
        itemType: l.item_type || null,
        location: l.location || null,
        sortOrder: l.sort_order ?? 0,
        zoomJoinUrl: l.zoom_join_url || null,
        zoomTopic: l.zoom_topic || null,
        lmsUrl: l.lms_url || null,
        speakerIds: Array.isArray(l.speaker_ids) ? l.speaker_ids : [],
        speakers: (Array.isArray(l.speaker_ids) ? l.speaker_ids : [])
          .map((sid) => speakerById.get(sid))
          .filter(Boolean),
        sponsors: (Array.isArray(l.sponsors) ? l.sponsors : []).map((sp) => ({
          id: sp.id,
          name: sp.name || '',
          logoUrl: sp.logo_url || null,
          websiteUrl: sp.website_url || null,
        })),
      })),
      speakers,
    };
  });

  return {
    memberGroupsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    locked: false,
    agendas,
  };
}

export async function listMobileMemberGroupVacancies(db, viewer, query = {}, now = new Date()) {
  const nowMs = now.getTime();
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, query.groupId, nowMs);
  const pagination = parsePagination(query, 24);
  const includeClosed = parseBoolFlag(query.includeClosed);

  const vacancies = await readAllRows(() => db
    .from('vacancy')
    .select('id,role_title,role_description,status,closing_date,positions_available,commitment_value,commitment_unit,term_value,term_unit,max_terms,application_form_id,created_at')
    .eq('tenant_id', viewer.tenantId)
    .eq('member_group_id', group.id));

  vacancies.sort((a, b) => (Date.parse(b.created_at || 0) || 0) - (Date.parse(a.created_at || 0) || 0));

  const vacancyIds = vacancies.map((v) => v.id);
  const formIds = [...new Set(vacancies.map((v) => v.application_form_id).filter(Boolean))];

  const [myApps, linkedForms] = await Promise.all([
    viewer.memberId && vacancyIds.length > 0
      ? readRows(db
        .from('vacancy_application')
        .select('id,vacancy_id')
        .eq('tenant_id', viewer.tenantId)
        .eq('member_id', viewer.memberId)
        .in('vacancy_id', vacancyIds))
      : Promise.resolve([]),
    formIds.length > 0
      ? readRows(db
        .from('form')
        .select('id,slug,name,is_active')
        .eq('tenant_id', viewer.tenantId)
        .in('id', formIds))
      : Promise.resolve([]),
  ]);

  const appliedVacancyIds = new Set(myApps.map((a) => a.vacancy_id));
  const formById = new Map(
    linkedForms
      .filter((f) => f && f.is_active !== false && f.slug)
      .map((f) => [f.id, { id: f.id, slug: f.slug, name: f.name || f.slug }]),
  );

  const closedCount = vacancies.filter((v) => isVacancyClosed(v, now)).length;
  const locked = !isJoined;

  const filtered = vacancies
    .filter((v) => includeClosed || !isVacancyClosed(v, now))
    .map((v) => {
      const closed = isVacancyClosed(v, now);
      const hasExpressedInterest = appliedVacancyIds.has(v.id);
      const applicationForm = v.application_form_id ? (formById.get(v.application_form_id) || null) : null;
      return {
        id: v.id,
        roleTitle: v.role_title || '',
        roleDescription: v.role_description || null,
        status: closed ? 'closed' : (v.status || 'open'),
        isClosed: closed,
        closingDate: v.closing_date || null,
        positionsAvailable: Number(v.positions_available) > 0 ? Number(v.positions_available) : 1,
        commitmentValue: v.commitment_value ?? null,
        commitmentUnit: v.commitment_unit || null,
        termValue: v.term_value ?? null,
        termUnit: v.term_unit || null,
        maxTerms: v.max_terms ?? null,
        applicationForm: locked ? null : applicationForm,
        hasApplicationForm: Boolean(v.application_form_id),
        hasExpressedInterest,
        locked,
        canExpressInterest: !locked && !closed && !hasExpressedInterest && Boolean(viewer.memberId),
      };
    });

  const paged = paginateArray(filtered, pagination);
  return {
    memberGroupsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    locked,
    closedCount,
    ...paged,
  };
}

export async function expressMobileVacancyInterest(db, viewer, body = {}, now = new Date()) {
  if (!viewer.memberId) {
    throw memberGroupsError(
      403,
      'A member account is required to express interest in a vacancy.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  const nowMs = now.getTime();
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, body.groupId, nowMs);
  if (!isJoined) {
    throw memberGroupsError(
      403,
      'Join this group to express interest in its vacancies.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  const vacancyId = assertUuid(body.vacancyId, 'vacancyId');

  const rows = await readRows(db
    .from('vacancy')
    .select('id,member_group_id,status,closing_date,application_form_id,role_title')
    .eq('tenant_id', viewer.tenantId)
    .eq('member_group_id', group.id)
    .eq('id', vacancyId)
    .limit(1));
  const vacancy = rows[0] || null;
  if (!vacancy) {
    throw memberGroupsError(404, 'Vacancy not found', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  if (isVacancyClosed(vacancy, now)) {
    throw memberGroupsError(
      409,
      'This vacancy is closed and no longer accepting interest.',
      MEMBER_GROUPS_ERROR_CODES.CONFLICT,
    );
  }

  if (vacancy.application_form_id) {
    const formRows = await readRows(db
      .from('form')
      .select('id,slug,name,is_active')
      .eq('tenant_id', viewer.tenantId)
      .eq('id', vacancy.application_form_id)
      .limit(1));
    const form = formRows[0] || null;
    if (!form || form.is_active === false || !form.slug) {
      throw memberGroupsError(
        409,
        "This vacancy's application form is currently unavailable.",
        MEMBER_GROUPS_ERROR_CODES.CONFLICT,
      );
    }
    return {
      memberGroupsV1: true,
      serverTime: now.toISOString(),
      groupId: group.id,
      vacancyId: vacancy.id,
      mode: 'application_form',
      applicationForm: {
        id: form.id,
        slug: form.slug,
        name: form.name || form.slug,
        memberId: viewer.memberId,
      },
    };
  }

  if (body.message !== undefined && body.message !== null && typeof body.message !== 'string') {
    throw memberGroupsError(400, 'Message must be a string', MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST);
  }
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (message.length > 2000) {
    throw memberGroupsError(
      400,
      'Message must be at most 2000 characters',
      MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const existing = await readRows(db
    .from('vacancy_application')
    .select('id')
    .eq('tenant_id', viewer.tenantId)
    .eq('vacancy_id', vacancy.id)
    .eq('member_id', viewer.memberId)
    .limit(1));
  if (existing.length > 0) {
    throw memberGroupsError(
      409,
      'You have already expressed interest in this vacancy.',
      MEMBER_GROUPS_ERROR_CODES.CONFLICT,
    );
  }

  const { data: inserted, error: insertError } = await db
    .from('vacancy_application')
    .insert({
      tenant_id: viewer.tenantId,
      vacancy_id: vacancy.id,
      member_id: viewer.memberId,
      message: message || null,
    })
    .select('id')
    .single();

  if (insertError) {
    if (insertError.code === '23505') {
      throw memberGroupsError(
        409,
        'You have already expressed interest in this vacancy.',
        MEMBER_GROUPS_ERROR_CODES.CONFLICT,
      );
    }
    throw memberGroupsUnavailable(insertError);
  }

  return {
    memberGroupsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    vacancyId: vacancy.id,
    mode: 'direct_interest',
    applicationId: inserted?.id || null,
  };
}

// ---------------------------------------------------------------------------
// Step 5: Group forum read & member participation endpoints
// ---------------------------------------------------------------------------

async function resolveGroupForumAccess(db, viewer, groupId, nowMs) {
  const { group, assignment, isJoined } = await resolveVisibleGroup(db, viewer, groupId, nowMs);
  if (group.forum_enabled !== true) {
    throw memberGroupsError(404, 'Group forum is not enabled', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  const category = await loadActiveGroupForumCategory(db, viewer.tenantId, group.id);
  if (!category) {
    throw memberGroupsError(404, 'Group forum is not available', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  if (!isJoined || !isForumRoleEligible(group, assignment)) {
    throw memberGroupsError(
      403,
      'You must be an eligible member of this group to access its forum.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  return { group, assignment, category };
}

export async function listMobileGroupForumThreads(db, viewer, query = {}, now = new Date()) {
  const nowMs = now.getTime();
  const { group, category } = await resolveGroupForumAccess(db, viewer, query.groupId, nowMs);
  const pagination = parsePagination(query, 15);
  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';
  const sort = ['latest_activity', 'newest', 'most_replies'].includes(query.sort)
    ? query.sort
    : 'latest_activity';

  const threads = await readAllRows(() => db
    .from('forum_thread')
    .select('id,category_id,title,is_pinned,is_locked,is_hidden,post_count,view_count,created_by,created_by_type,created_at,last_post_at')
    .eq('tenant_id', viewer.tenantId)
    .eq('category_id', category.id));

  const visible = threads.filter((t) => {
    if (t.is_hidden === true || t.is_deleted === true) return false;
    if (search && !(t.title || '').toLowerCase().includes(search)) return false;
    return true;
  });

  const [authorMap, threadPushPrefMap] = await Promise.all([
    resolveForumAuthorMap(db, viewer.tenantId, visible),
    loadViewerForumThreadPreferenceMap(
      db,
      viewer.tenantId,
      viewer.userId || viewer.memberId,
      visible.map((t) => t.id),
    ).catch(() => new Map()),
  ]);

  const sortFn = (a, b) => {
    if (sort === 'newest') {
      return (b.created_at || '').localeCompare(a.created_at || '');
    }
    if (sort === 'most_replies') {
      return (b.post_count || 0) - (a.post_count || 0);
    }
    return (b.last_post_at || b.created_at || '').localeCompare(a.last_post_at || a.created_at || '');
  };

  const pinned = visible.filter((t) => t.is_pinned === true).sort(sortFn);
  const unpinned = visible.filter((t) => t.is_pinned !== true).sort(sortFn);
  const ordered = [...pinned, ...unpinned].map((t) => {
    const prefVal = threadPushPrefMap.has(t.id) ? threadPushPrefMap.get(t.id) : null;
    const pushPreference = prefVal === false ? 'muted' : (prefVal === true ? 'enabled' : 'default');
    return {
      id: t.id,
      title: t.title || '',
      isPinned: t.is_pinned === true,
      isLocked: t.is_locked === true,
      postCount: Number(t.post_count) || 0,
      viewCount: Number(t.view_count) || 0,
      createdAt: t.created_at || null,
      lastPostAt: t.last_post_at || t.created_at || null,
      authorName: authorMap.get(t.created_by)
        || (t.created_by_type === 'tenant_user' ? 'Group moderator' : 'Group member'),
      pushMuted: prefVal === false,
      pushPreference,
    };
  });

  const paged = paginateArray(ordered, pagination);
  return {
    memberGroupsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    category: {
      id: category.id,
      name: category.name || '',
      description: category.description || null,
    },
    permissions: {
      canCreateThread: Boolean(viewer.memberId && viewer.canCreateForumThread),
      canReply: Boolean(viewer.memberId && viewer.canReplyForumThread),
    },
    ...paged,
  };
}

export async function listMobileGroupForumPosts(db, viewer, query = {}, now = new Date(), {
  storageOrigin = process.env.SUPABASE_URL,
} = {}) {
  const nowMs = now.getTime();
  const { group, category } = await resolveGroupForumAccess(db, viewer, query.groupId, nowMs);
  const threadId = assertUuid(query.threadId, 'threadId');
  const pagination = parsePagination(query, 24);

  const threadRows = await readRows(db
    .from('forum_thread')
    .select('id,category_id,title,is_pinned,is_locked,is_hidden,post_count,view_count,created_by,created_by_type,created_at,last_post_at')
    .eq('tenant_id', viewer.tenantId)
    .eq('category_id', category.id)
    .eq('id', threadId)
    .limit(1));
  const thread = threadRows[0] || null;
  if (!thread || thread.is_hidden === true || thread.is_deleted === true) {
    throw memberGroupsError(404, 'Forum thread not found', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }

  const posts = await readAllRows(() => db
    .from('forum_post')
    .select('id,thread_id,content,parent_post_id,image_urls,is_hidden,is_deleted,created_by,created_by_type,created_at,updated_at')
    .eq('tenant_id', viewer.tenantId)
    .eq('thread_id', thread.id));

  const visiblePosts = posts
    .filter((p) => p.is_hidden !== true && p.is_deleted !== true)
    .sort((a, b) => {
      const cmp = (a.created_at || '').localeCompare(b.created_at || '');
      return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
    });

  const [authorMap, threadPushPrefMap] = await Promise.all([
    resolveForumAuthorMap(db, viewer.tenantId, [thread, ...visiblePosts]),
    loadViewerForumThreadPreferenceMap(
      db,
      viewer.tenantId,
      viewer.userId || viewer.memberId,
      [thread.id],
    ).catch(() => new Map()),
  ]);
  const threadPrefVal = threadPushPrefMap.has(thread.id) ? threadPushPrefMap.get(thread.id) : null;
  const threadPushPreference = threadPrefVal === false
    ? 'muted'
    : (threadPrefVal === true ? 'enabled' : 'default');

  const projected = visiblePosts.map((p) => ({
    id: p.id,
    content: p.content || '',
    parentPostId: p.parent_post_id || null,
    createdAt: p.created_at || null,
    updatedAt: p.updated_at || null,
    authorName: authorMap.get(p.created_by)
      || (p.created_by_type === 'tenant_user' ? 'Group moderator' : 'Group member'),
    imageUrls: sanitizeForumImageUrls(p.image_urls, viewer.tenantId, storageOrigin),
  }));

  const paged = paginateArray(projected, pagination);
  return {
    memberGroupsV1: true,
    reportingV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    thread: {
      id: thread.id,
      title: thread.title || '',
      isPinned: thread.is_pinned === true,
      isLocked: thread.is_locked === true,
      postCount: Number(thread.post_count) || visiblePosts.length,
      createdAt: thread.created_at || null,
      lastPostAt: thread.last_post_at || thread.created_at || null,
      authorName: authorMap.get(thread.created_by)
        || (thread.created_by_type === 'tenant_user' ? 'Group moderator' : 'Group member'),
      pushMuted: threadPrefVal === false,
      pushPreference: threadPushPreference,
    },
    permissions: {
      canReply: Boolean(viewer.memberId && viewer.canReplyForumThread && thread.is_locked !== true),
    },
    ...paged,
  };
}

function contentReporter(viewer) {
  return {
    id: viewer.memberId || viewer.userId,
    name: [viewer.firstName, viewer.lastName].filter(Boolean).join(' ') || 'Member',
    email: viewer.email,
  };
}

export async function reportMobileForumPost(db, viewer, body = {}, now = new Date(), deps = {}) {
  const report = readReport(body, 'MEMBER_GROUPS');
  const { group, category } = await resolveGroupForumAccess(db, viewer, body.groupId, now.getTime());
  const threadId = assertUuid(body.threadId, 'threadId');
  const postId = assertUuid(body.postId, 'postId');
  const [threads, posts] = await Promise.all([
    readRows(db.from('forum_thread').select('id,title,is_hidden')
      .eq('tenant_id', viewer.tenantId).eq('category_id', category.id).eq('id', threadId).limit(1)),
    readRows(db.from('forum_post').select('id,content,image_urls,is_hidden,is_deleted,created_by,created_by_type,created_at')
      .eq('tenant_id', viewer.tenantId).eq('thread_id', threadId).eq('id', postId).limit(1)),
  ]);
  const [thread, post] = [threads[0], posts[0]];
  if (!thread || thread.is_hidden === true || !post || post.is_hidden === true || post.is_deleted === true) {
    throw memberGroupsError(404, 'Forum post not found', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  const authors = await resolveForumAuthorMap(db, viewer.tenantId, [post]);
  const sent = await sendContentReport(db, {
    ...report, codePrefix: 'MEMBER_GROUPS', kind: 'Forum post', tenantId: viewer.tenantId,
    reporter: contentReporter(viewer),
    author: { id: post.created_by, name: authors.get(post.created_by) },
    context: [['Group', `${group.name} (${group.id})`], ['Thread', `${thread.title} (${thread.id})`], ['Post', `${post.id}, ${post.created_at}`]],
    content: post.content, imageUrls: sanitizeForumImageUrls(post.image_urls, viewer.tenantId, deps.storageOrigin),
  }, deps);
  return { memberGroupsV1: true, groupId: group.id, ...sent };
}

export async function reportMobileConnectionMessage(db, viewer, body = {}, now = new Date(), deps = {}) {
  const report = readReport(body, 'MEMBER_GROUPS');
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, body.groupId, now.getTime());
  const message = await loadReportableConnectionMessage(db, viewer, group, isJoined, body);
  const sent = await sendContentReport(db, {
    ...report, codePrefix: 'MEMBER_GROUPS', kind: 'Connection message', tenantId: viewer.tenantId,
    reporter: contentReporter(viewer), author: { id: message.senderMemberId },
    context: [['Group', `${group.name} (${group.id})`], ['Message', `${message.id}, ${message.createdAt}`]],
    content: message.content,
  }, deps);
  return { memberGroupsV1: true, groupId: group.id, ...sent };
}

async function assertAcceptable(text, deps) {
  if (await isOffensive({ text }, deps.moderation)) {
    throw memberGroupsError(400, CONTENT_BLOCKED_MESSAGE, MEMBER_GROUPS_ERROR_CODES.CONTENT_BLOCKED);
  }
}

export async function createMobileGroupForumThread(db, viewer, body = {}, now = new Date(), deps = {}) {
  if (!viewer.memberId) {
    throw memberGroupsError(
      403,
      'A member account is required to create a forum thread.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  if (!viewer.canCreateForumThread) {
    throw memberGroupsError(
      403,
      'You do not have permission to create forum threads.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }

  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const { group, category } = await resolveGroupForumAccess(db, viewer, body.groupId, nowMs);

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!title || title.length > 200) {
    throw memberGroupsError(
      400,
      'Thread title must be between 1 and 200 characters.',
      MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
    );
  }
  if (!content || content.length > 20000) {
    throw memberGroupsError(
      400,
      'Thread content must be between 1 and 20000 characters.',
      MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  await assertAcceptable(`${title}\n${content}`, deps);

  const { data: thread, error: threadError } = await db
    .from('forum_thread')
    .insert({
      tenant_id: viewer.tenantId,
      category_id: category.id,
      title,
      slug: generateThreadSlug(title),
      created_by: viewer.memberId,
      created_by_type: 'member',
      post_count: 1,
      last_post_at: nowIso,
      last_post_by: viewer.memberId,
      is_pinned: false,
      is_locked: false,
      is_hidden: false,
    })
    .select('id,title,is_pinned,is_locked,post_count,created_at,last_post_at')
    .single();

  if (threadError || !thread) throw memberGroupsUnavailable(threadError);

  const { data: post, error: postError } = await db
    .from('forum_post')
    .insert({
      tenant_id: viewer.tenantId,
      thread_id: thread.id,
      content,
      created_by: viewer.memberId,
      created_by_type: 'member',
      is_hidden: false,
      is_deleted: false,
    })
    .select('id,content,created_at')
    .single();

  if (postError || !post) throw memberGroupsUnavailable(postError);

  return {
    memberGroupsV1: true,
    serverTime: nowIso,
    groupId: group.id,
    thread: {
      id: thread.id,
      title: thread.title,
      isPinned: false,
      isLocked: false,
      postCount: 1,
      createdAt: thread.created_at || nowIso,
      lastPostAt: thread.last_post_at || nowIso,
    },
    post: {
      id: post.id,
      content: post.content,
      createdAt: post.created_at || nowIso,
    },
  };
}

export async function replyMobileGroupForumThread(db, viewer, body = {}, now = new Date(), deps = {}) {
  if (!viewer.memberId) {
    throw memberGroupsError(
      403,
      'A member account is required to reply to a forum thread.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  if (!viewer.canReplyForumThread) {
    throw memberGroupsError(
      403,
      'You do not have permission to reply to forum threads.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }

  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const { group, category } = await resolveGroupForumAccess(db, viewer, body.groupId, nowMs);
  const threadId = assertUuid(body.threadId, 'threadId');

  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content || content.length > 20000) {
    throw memberGroupsError(
      400,
      'Reply content must be between 1 and 20000 characters.',
      MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const threadRows = await readRows(db
    .from('forum_thread')
    .select('id,category_id,is_locked,is_hidden,post_count')
    .eq('tenant_id', viewer.tenantId)
    .eq('category_id', category.id)
    .eq('id', threadId)
    .limit(1));
  const thread = threadRows[0] || null;
  if (!thread || thread.is_hidden === true || thread.is_deleted === true) {
    throw memberGroupsError(404, 'Forum thread not found', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  if (thread.is_locked === true) {
    throw memberGroupsError(
      409,
      'This thread is locked and cannot accept new replies.',
      MEMBER_GROUPS_ERROR_CODES.THREAD_LOCKED,
    );
  }

  let parentPostId = null;
  if (body.parentPostId !== undefined && body.parentPostId !== null && body.parentPostId !== '') {
    parentPostId = assertUuid(body.parentPostId, 'parentPostId');
    const parentRows = await readRows(db
      .from('forum_post')
      .select('id,is_hidden,is_deleted')
      .eq('tenant_id', viewer.tenantId)
      .eq('thread_id', thread.id)
      .eq('id', parentPostId)
      .limit(1));
    const parent = parentRows[0] || null;
    if (!parent || parent.is_hidden === true || parent.is_deleted === true) {
      throw memberGroupsError(
        400,
        'Parent post not found in this thread.',
        MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
      );
    }
  }

  await assertAcceptable(content, deps);

  const { data: post, error: postError } = await db
    .from('forum_post')
    .insert({
      tenant_id: viewer.tenantId,
      thread_id: thread.id,
      content,
      parent_post_id: parentPostId,
      created_by: viewer.memberId,
      created_by_type: 'member',
      is_hidden: false,
      is_deleted: false,
    })
    .select('id,content,parent_post_id,created_at')
    .single();

  if (postError || !post) throw memberGroupsUnavailable(postError);

  const { error: updateError } = await db
    .from('forum_thread')
    .update({
      post_count: (Number(thread.post_count) || 0) + 1,
      last_post_at: nowIso,
      last_post_by: viewer.memberId,
    })
    .eq('tenant_id', viewer.tenantId)
    .eq('id', thread.id);

  if (updateError) throw memberGroupsUnavailable(updateError);

  return {
    memberGroupsV1: true,
    serverTime: nowIso,
    groupId: group.id,
    threadId: thread.id,
    post: {
      id: post.id,
      content: post.content,
      parentPostId: post.parent_post_id || null,
      createdAt: post.created_at || nowIso,
    },
  };
}

// ---------------------------------------------------------------------------
// Member-to-member connections & 1-to-1 group chat
// ---------------------------------------------------------------------------

export async function listMobileGroupConnectionRequests(db, viewer, query = {}, now = new Date()) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, query.groupId, now.getTime());
  const pagination = parsePagination(query, 24);
  return listGroupConnectionRequests(db, viewer, group, isJoined, pagination, now);
}

export async function listMobileGroupConnections(db, viewer, query = {}, now = new Date()) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, query.groupId, now.getTime());
  const pagination = parsePagination(query, 24);
  return listGroupConnections(db, viewer, group, isJoined, pagination, now);
}

export async function listMobileGroupConnectionMessages(db, viewer, query = {}, now = new Date()) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, query.groupId, now.getTime());
  const pagination = parsePagination(query, 30);
  return listGroupConnectionMessages(db, viewer, group, isJoined, query, pagination, now);
}

export async function requestMobileGroupConnection(db, viewer, body = {}, now = new Date()) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, body.groupId, now.getTime());
  return requestGroupConnection(db, viewer, group, isJoined, body, now);
}

export async function respondMobileGroupConnection(db, viewer, body = {}, now = new Date()) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, body.groupId, now.getTime());
  return respondGroupConnection(db, viewer, group, isJoined, body, now);
}

export async function sendMobileGroupConnectionMessage(db, viewer, body = {}, now = new Date(), deps = {}) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, body.groupId, now.getTime());
  return sendGroupConnectionMessage(db, viewer, group, isJoined, body, now, deps);
}

export async function connectMobileGroupByQr(db, viewer, body = {}, now = new Date()) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, body.groupId, now.getTime());
  return connectGroupByQr(db, viewer, group, isJoined, body, now);
}

export async function disconnectMobileGroupConnection(db, viewer, body = {}, now = new Date()) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, body.groupId, now.getTime());
  return disconnectGroupConnection(db, viewer, group, isJoined, body, now);
}

export async function blockMobileGroupConnection(db, viewer, body = {}, now = new Date()) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, body.groupId, now.getTime());
  return blockGroupConnection(db, viewer, group, isJoined, body, now);
}

export async function listMobileGroupBlockedMembers(db, viewer, query = {}, now = new Date()) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, query.groupId, now.getTime());
  const pagination = parsePagination(query, 24);
  return listGroupBlockedMembers(db, viewer, group, isJoined, pagination, now);
}

export async function unblockMobileGroupMember(db, viewer, body = {}, now = new Date()) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, body.groupId, now.getTime());
  return unblockGroupMember(db, viewer, group, isJoined, body, now);
}

export async function setMobileGroupConnectionVisibility(db, viewer, body = {}, now = new Date()) {
  const { group, isJoined } = await resolveVisibleGroup(db, viewer, body.groupId, now.getTime());
  return setGroupConnectionVisibility(db, viewer, group, isJoined, body, now);
}
