import { resolveMemberGroupsViewer } from './mobileMemberGroupsAccess.js';
import { isMissingLinkedEventsRelationError } from './memberGroupLinkedEvents.js';
import { isMemberGroupAccessClosed } from '../../shared/memberGroupAccess.js';
import { isValidUuid } from '../../shared/uuid.js';

const GROUP_COLUMNS_WITH_CLOSE = 'id,tenant_id,name,description,header_image_url,is_active,hide_on_group_page,allow_self_join,access_closes_at';
const GROUP_COLUMNS_NO_CLOSE = 'id,tenant_id,name,description,header_image_url,is_active,hide_on_group_page,allow_self_join';

function isMissingAccessClosesAtError(error) {
  return Boolean(
    error
    && ['42703', 'PGRST204'].includes(error.code)
    && /\baccess_closes_at\b/.test(error.message || ''),
  );
}

function isAssignmentCurrent(assignment, nowMs) {
  if (!assignment) return false;
  if (!assignment.expires_at) return true;
  const expiry = Date.parse(assignment.expires_at);
  return !Number.isFinite(expiry) || expiry > nowMs;
}

async function loadCandidateGroupIds(db, tenantId, { type, eventId, ownerGroupId }) {
  const groupIds = new Set();
  if (typeof ownerGroupId === 'string' && isValidUuid(ownerGroupId)) {
    groupIds.add(ownerGroupId);
  }

  const linkedEventType = type === 'complex' ? 'complex' : 'standard';
  const { data, error } = await db
    .from('member_group_linked_event')
    .select('group_id,tenant_id')
    .eq('tenant_id', tenantId)
    .eq('event_type', linkedEventType)
    .eq('event_id', eventId);

  if (error) {
    if (!isMissingLinkedEventsRelationError(error)) {
      throw error;
    }
  } else {
    for (const row of data || []) {
      if (row && row.tenant_id === tenantId && typeof row.group_id === 'string' && isValidUuid(row.group_id)) {
        groupIds.add(row.group_id);
      }
    }
  }

  return [...groupIds];
}

async function loadGroupsByIds(db, tenantId, groupIds) {
  if (groupIds.length === 0) return [];
  let result = await db
    .from('member_group')
    .select(GROUP_COLUMNS_WITH_CLOSE)
    .eq('tenant_id', tenantId)
    .in('id', groupIds);

  if (result.error && isMissingAccessClosesAtError(result.error)) {
    result = await db
      .from('member_group')
      .select(GROUP_COLUMNS_NO_CLOSE)
      .eq('tenant_id', tenantId)
      .in('id', groupIds);
  }
  if (result.error) throw result.error;
  return (result.data || []).filter((g) => g && g.tenant_id === tenantId);
}

async function loadJoinedGroupIds(db, tenantId, memberId, groupIds, nowMs) {
  if (!memberId || groupIds.length === 0) return new Set();
  const { data, error } = await db
    .from('member_group_assignment')
    .select('id,tenant_id,group_id,member_id,guest_id,expires_at')
    .eq('tenant_id', tenantId)
    .eq('member_id', memberId)
    .in('group_id', groupIds)
    .is('guest_id', null);

  if (error) throw error;
  const joined = new Set();
  for (const row of data || []) {
    if (row && row.tenant_id === tenantId && row.group_id && isAssignmentCurrent(row, nowMs)) {
      joined.add(row.group_id);
    }
  }
  return joined;
}

/**
 * Resolve Member Groups linked to a conference agenda event (either via
 * event.member_group_id / complex_event.member_group_id ownership or via
 * member_group_linked_event) for the signed-in mobile viewer.
 *
 * Returns:
 * - { linkedMemberGroupsV1: true, linkedMemberGroups: AgendaLinkedMemberGroup[] }
 *   on authoritative resolution (including [] when Member Groups is disabled
 *   or excluded for the viewer/tenant).
 * - { linkedMemberGroupsV1: false, linkedMemberGroups: [] }
 *   on transient error so the conference agenda still renders and mobile fails closed.
 */
export async function conferenceLinkedMemberGroups(db, viewer, {
  type,
  eventId,
  ownerGroupId = null,
  now = new Date(),
  req,
  readSession,
  readMember,
  readUser,
} = {}) {
  if (!db || !viewer?.tenantId || !req) {
    return { linkedMemberGroupsV1: false, linkedMemberGroups: [] };
  }

  let mgViewer;
  try {
    const authOpts = { db };
    if (readSession) authOpts.readSession = readSession;
    if (readMember) authOpts.readMember = readMember;
    if (readUser) authOpts.readUser = readUser;
    mgViewer = await resolveMemberGroupsViewer(req, authOpts);
  } catch (error) {
    if (error && (error.status === 401 || error.status === 403)) {
      return { linkedMemberGroupsV1: true, linkedMemberGroups: [] };
    }
    return { linkedMemberGroupsV1: false, linkedMemberGroups: [] };
  }

  if (!mgViewer || mgViewer.tenantId !== viewer.tenantId) {
    return { linkedMemberGroupsV1: true, linkedMemberGroups: [] };
  }

  try {
    const candidateIds = await loadCandidateGroupIds(db, viewer.tenantId, {
      type,
      eventId,
      ownerGroupId,
    });
    if (candidateIds.length === 0) {
      return { linkedMemberGroupsV1: true, linkedMemberGroups: [] };
    }

    const nowMs = now instanceof Date ? now.getTime() : Date.now();
    const [groups, joinedIds] = await Promise.all([
      loadGroupsByIds(db, viewer.tenantId, candidateIds),
      loadJoinedGroupIds(db, viewer.tenantId, mgViewer.memberId, candidateIds, nowMs),
    ]);

    const seen = new Set();
    const visible = [];
    for (const g of groups) {
      if (!g?.id || seen.has(g.id)) continue;
      seen.add(g.id);
      if (g.is_active === false) continue;
      if (isMemberGroupAccessClosed(g, nowMs)) continue;

      const isJoined = joinedIds.has(g.id);
      // Mirror /api/mobile/member-groups?action=detail and action=list:
      // joined members can always open active non-closed groups; non-members
      // can only open directory-visible self-joinable groups.
      const isDirectoryOpen = g.allow_self_join === true && g.hide_on_group_page !== true;
      if (!isJoined && !isDirectoryOpen) continue;

      visible.push({
        groupId: g.id,
        name: g.name || '',
        description: g.description ?? null,
        headerImageUrl: g.header_image_url ?? null,
        isJoined,
        accessClosesAt: g.access_closes_at ?? null,
      });
    }

    visible.sort((a, b) => {
      if (a.isJoined !== b.isJoined) return a.isJoined ? -1 : 1;
      const nameCmp = a.name.localeCompare(b.name);
      if (nameCmp !== 0) return nameCmp;
      return a.groupId.localeCompare(b.groupId);
    });

    return {
      linkedMemberGroupsV1: true,
      linkedMemberGroups: visible,
    };
  } catch {
    return { linkedMemberGroupsV1: false, linkedMemberGroups: [] };
  }
}
