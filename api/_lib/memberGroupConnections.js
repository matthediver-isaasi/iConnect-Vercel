import {
  MEMBER_GROUPS_ERROR_CODES,
  memberGroupsError,
  memberGroupsUnavailable,
} from './mobileMemberGroupsAccess.js';
import { CONTENT_BLOCKED_MESSAGE, isOffensive } from './contentModeration.js';
import {
  encryptConnectionText,
  decryptConnectionText,
} from './connectionMessageCrypto.js';
import {
  extractTicketQrToken,
  resolveScannedTicketMemberForGroup,
} from './memberGroupTicketQr.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DELETED_EMAIL_RE = /^deleted_.*@deleted\.local$/i;
const MAX_MESSAGE_LENGTH = 3500;
const MAX_STORED_CIPHERTEXT_LENGTH = 5000;
const PREVIEW_LENGTH = 160;
export const CONNECTION_CHAT_PRIVACY_NOTICE =
  'Messages are private between you and this member, are encrypted in storage and are automatically checked for offensive content. Please avoid sharing sensitive personal or financial information.';

export function isMissingConnectionsRelationError(error) {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const text = `${error.message || ''} ${error.details || ''}`;
  return /member_group_connection/i.test(text) && /does not exist|could not find the table/i.test(text);
}

export function isMissingConnectionControlsRelationError(error) {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const text = `${error.message || ''} ${error.details || ''}`;
  return /member_group_connection_(block|preference)|disconnected_at/i.test(text)
    && /does not exist|could not find the table|column/i.test(text);
}

function assertUuid(value, label) {
  if (typeof value !== 'string' || !UUID_RE.test(value.trim())) {
    throw memberGroupsError(400, `Valid ${label} is required.`, MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST);
  }
  return value.trim();
}

export function canonicalMemberPair(memberId1, memberId2) {
  return memberId1 < memberId2
    ? [memberId1, memberId2]
    : [memberId2, memberId1];
}

function isAssignmentCurrent(assignment, nowMs) {
  if (!assignment) return false;
  if (!assignment.expires_at) return true;
  const ts = Date.parse(assignment.expires_at);
  return Number.isNaN(ts) || ts >= nowMs;
}

function formatMemberDisplay(member) {
  const first = (member?.first_name || '').trim();
  const last = (member?.last_name || '').trim();
  const isAnonymized = member?.show_in_directory === false;
  if (isAnonymized) {
    const firstInitial = first ? `${first[0].toUpperCase()}.` : '';
    const displayName = [firstInitial, last].filter(Boolean).join(' ') || 'Member';
    return { displayName, isAnonymized: true };
  }
  const displayName = [first, last].filter(Boolean).join(' ') || 'Member';
  return { displayName, isAnonymized: false };
}

function buildPreview(content) {
  const collapsed = String(content || '').replace(/\s+/g, ' ').trim();
  if (collapsed.length <= PREVIEW_LENGTH) return collapsed;
  return `${collapsed.slice(0, PREVIEW_LENGTH - 1)}…`;
}

/**
 * Projects a connection row strictly from `viewerMemberId`'s point of view.
 *
 * Silent rejection rule:
 * - If status === 'declined' and viewer is the requester, viewer still sees
 *   'pending_outgoing' (never informed of rejection, cannot spam re-requests).
 * - If status === 'declined' and viewer is the recipient, viewer sees 'none'
 *   (notification disappears immediately; clicking Connect later auto-accepts).
 */
export function projectConnectionStatusForViewer(row, viewerMemberId) {
  if (!row || !viewerMemberId) {
    return { connectionStatus: 'none', connectionId: null };
  }
  if (row.status === 'accepted') {
    return { connectionStatus: 'connected', connectionId: row.id };
  }
  if (row.status === 'pending') {
    if (row.requester_id === viewerMemberId) {
      return { connectionStatus: 'pending_outgoing', connectionId: row.id };
    }
    if (row.recipient_id === viewerMemberId) {
      return { connectionStatus: 'pending_incoming', connectionId: row.id };
    }
  }
  if (row.status === 'declined') {
    if (row.requester_id === viewerMemberId) {
      return { connectionStatus: 'pending_outgoing', connectionId: row.id };
    }
    if (row.recipient_id === viewerMemberId) {
      return { connectionStatus: 'none', connectionId: null };
    }
  }
  return { connectionStatus: 'none', connectionId: null };
}

export function isConnectionUnreadForViewer(row, viewerMemberId) {
  if (!row || row.status !== 'accepted' || !row.last_message_at) return false;
  const lastMsgMs = Date.parse(row.last_message_at);
  if (!Number.isFinite(lastMsgMs)) return false;
  const readAt = row.member_a_id === viewerMemberId
    ? row.member_a_last_read_at
    : row.member_b_id === viewerMemberId
      ? row.member_b_last_read_at
      : null;
  if (!readAt) return true;
  const readMs = Date.parse(readAt);
  return !Number.isFinite(readMs) || lastMsgMs > readMs;
}

async function readPaged(buildQuery) {
  const rows = [];
  for (let offset = 0; offset < 20000; offset += 500) {
    const { data, error } = await buildQuery().range(offset, offset + 499);
    if (error) return { data: null, error };
    if (!Array.isArray(data) || data.length === 0) return { data: rows, error: null };
    rows.push(...data);
    if (data.length < 500) return { data: rows, error: null };
  }
  return { data: rows, error: null };
}

async function loadViewerConnectionsInGroup(db, tenantId, groupId, viewerMemberId) {
  const [asA, asB] = await Promise.all([
    readPaged(() => db
      .from('member_group_connection')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('group_id', groupId)
      .eq('member_a_id', viewerMemberId)
      .order('id', { ascending: true })),
    readPaged(() => db
      .from('member_group_connection')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('group_id', groupId)
      .eq('member_b_id', viewerMemberId)
      .order('id', { ascending: true })),
  ]);
  if (asA.error) return { data: null, error: asA.error };
  if (asB.error) return { data: null, error: asB.error };
  const byId = new Map();
  for (const row of [...asA.data, ...asB.data]) {
    if (row?.id) byId.set(row.id, row);
  }
  return { data: [...byId.values()], error: null };
}

async function loadConnectionControlsState(db, tenantId, groupId, viewerMemberId = null) {
  const empty = {
    available: false,
    blockedByViewer: new Map(),
    blockingViewer: new Set(),
    hiddenMemberIds: new Set(),
    isVisible: true,
    blockedCount: 0,
  };

  if (!viewerMemberId) {
    const [blockProbe, prefProbe] = await Promise.all([
      db.from('member_group_connection_block').select('id').eq('tenant_id', tenantId).eq('group_id', groupId).limit(1),
      db.from('member_group_connection_preference').select('id').eq('tenant_id', tenantId).eq('group_id', groupId).limit(1),
    ]);
    if (blockProbe.error || prefProbe.error) return empty;
    return { ...empty, available: true };
  }

  const [byViewerRes, againstViewerRes, hiddenRes] = await Promise.all([
    readPaged(() => db
      .from('member_group_connection_block')
      .select('id,blocker_member_id,blocked_member_id,created_at')
      .eq('tenant_id', tenantId)
      .eq('group_id', groupId)
      .eq('blocker_member_id', viewerMemberId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })),
    readPaged(() => db
      .from('member_group_connection_block')
      .select('id,blocker_member_id,blocked_member_id')
      .eq('tenant_id', tenantId)
      .eq('group_id', groupId)
      .eq('blocked_member_id', viewerMemberId)
      .order('id', { ascending: true })),
    readPaged(() => db
      .from('member_group_connection_preference')
      .select('id,member_id,is_visible')
      .eq('tenant_id', tenantId)
      .eq('group_id', groupId)
      .eq('is_visible', false)
      .order('id', { ascending: true })),
  ]);

  if (byViewerRes.error || againstViewerRes.error || hiddenRes.error) {
    return empty;
  }

  const blockedByViewer = new Map();
  for (const row of byViewerRes.data || []) {
    if (row?.blocked_member_id) blockedByViewer.set(row.blocked_member_id, row);
  }
  const blockingViewer = new Set();
  for (const row of againstViewerRes.data || []) {
    if (row?.blocker_member_id) blockingViewer.add(row.blocker_member_id);
  }
  const hiddenMemberIds = new Set();
  for (const row of hiddenRes.data || []) {
    if (row?.member_id && row.is_visible === false) hiddenMemberIds.add(row.member_id);
  }

  return {
    available: true,
    blockedByViewer,
    blockingViewer,
    hiddenMemberIds,
    isVisible: !hiddenMemberIds.has(viewerMemberId),
    blockedCount: blockedByViewer.size,
  };
}

function isBlockedInEitherDirection(otherMemberId, controls) {
  return Boolean(
    controls?.blockedByViewer?.has(otherMemberId)
    || controls?.blockingViewer?.has(otherMemberId),
  );
}

function computeArchiveState(row, viewerMemberId, controls) {
  const otherId = row.member_a_id === viewerMemberId ? row.member_b_id : row.member_a_id;
  const isDisconnected = row.status === 'disconnected';
  const blocked = isBlockedInEitherDirection(otherId, controls);
  const eitherHidden = Boolean(
    controls?.hiddenMemberIds?.has(viewerMemberId)
    || controls?.hiddenMemberIds?.has(otherId),
  );
  const isArchived = isDisconnected || blocked || eitherHidden;
  const isActiveConnected = row.status === 'accepted' && !isArchived;
  return {
    otherId,
    isArchived,
    canMessage: isActiveConnected,
    canDisconnect: isActiveConnected,
    canBlock: isActiveConnected && !controls?.blockedByViewer?.has(otherId),
  };
}

async function loadMemberSummariesForGroup(db, tenantId, group, memberIds, nowMs) {
  const uniqueIds = [...new Set((memberIds || []).filter(Boolean))];
  const summaryById = new Map();
  if (!uniqueIds.length) return summaryById;

  const [assignments, members] = await Promise.all([
    (async () => {
      const out = [];
      for (let i = 0; i < uniqueIds.length; i += 200) {
        const { data, error } = await db
          .from('member_group_assignment')
          .select('member_id,group_role,expires_at')
          .eq('tenant_id', tenantId)
          .eq('group_id', group.id)
          .in('member_id', uniqueIds.slice(i, i + 200))
          .is('guest_id', null);
        if (error) throw memberGroupsUnavailable(error);
        out.push(...(data || []));
      }
      return out;
    })(),
    (async () => {
      const out = [];
      for (let i = 0; i < uniqueIds.length; i += 200) {
        const { data, error } = await db
          .from('member')
          .select('id,first_name,last_name,job_title,profile_photo_url,show_in_directory,login_enabled,email,organization_id')
          .eq('tenant_id', tenantId)
          .in('id', uniqueIds.slice(i, i + 200));
        if (error) throw memberGroupsUnavailable(error);
        out.push(...(data || []));
      }
      return out;
    })(),
  ]);

  const activeAssignByMember = new Map();
  for (const a of assignments) {
    if (a.member_id && isAssignmentCurrent(a, nowMs)) {
      activeAssignByMember.set(a.member_id, a);
    }
  }

  const orgIds = [...new Set(
    members.filter((m) => m.show_in_directory !== false && m.organization_id).map((m) => m.organization_id),
  )];
  const orgNameById = new Map();
  for (let i = 0; i < orgIds.length; i += 200) {
    const { data, error } = await db
      .from('organization')
      .select('id,name')
      .eq('tenant_id', tenantId)
      .in('id', orgIds.slice(i, i + 200));
    if (error) throw memberGroupsUnavailable(error);
    for (const o of data || []) orgNameById.set(o.id, o.name || null);
  }

  const leadershipRoles = new Set(Array.isArray(group.leadership_roles) ? group.leadership_roles : []);

  for (const m of members) {
    if (m.login_enabled === false || DELETED_EMAIL_RE.test(m.email || '')) continue;
    const assign = activeAssignByMember.get(m.id);
    if (!assign) continue;
    const { displayName, isAnonymized } = formatMemberDisplay(m);
    const groupRole = assign.group_role || null;
    summaryById.set(m.id, {
      id: m.id,
      displayName,
      isAnonymized,
      groupRole,
      isLeader: Boolean(groupRole && leadershipRoles.has(groupRole)),
      profilePhotoUrl: isAnonymized ? null : (m.profile_photo_url || null),
      jobTitle: isAnonymized ? null : (m.job_title || null),
      organizationName: isAnonymized ? null : (m.organization_id ? (orgNameById.get(m.organization_id) || null) : null),
    });
  }

  return summaryById;
}

async function assertTargetIsActiveGroupMember(db, tenantId, groupId, targetMemberId, nowMs) {
  const [{ data: member, error: memberErr }, { data: assignments, error: assignErr }] = await Promise.all([
    db.from('member')
      .select('id,login_enabled,email')
      .eq('tenant_id', tenantId)
      .eq('id', targetMemberId)
      .maybeSingle(),
    db.from('member_group_assignment')
      .select('id,expires_at')
      .eq('tenant_id', tenantId)
      .eq('group_id', groupId)
      .eq('member_id', targetMemberId)
      .is('guest_id', null),
  ]);
  if (memberErr) throw memberGroupsUnavailable(memberErr);
  if (assignErr) throw memberGroupsUnavailable(assignErr);
  if (!member || member.login_enabled === false || DELETED_EMAIL_RE.test(member.email || '')) {
    throw memberGroupsError(404, 'Member not found in this group.', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  const hasActive = (assignments || []).some((a) => isAssignmentCurrent(a, nowMs));
  if (!hasActive) {
    throw memberGroupsError(404, 'Member not found in this group.', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
}

function assertJoinedMemberViewer(viewer, isJoined) {
  if (viewer?.isMasquerading) {
    throw memberGroupsError(
      403,
      'Private member connections and messages are not accessible while masquerading.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  if (!viewer?.memberId || !isJoined) {
    throw memberGroupsError(
      403,
      'You must be an active member of this group to use member connections.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
}

/**
 * Loads connection summary counts for `action=detail`.
 * Degrades cleanly (connectionsV1: false) when the migration is not yet installed.
 */
export async function loadGroupConnectionsSummary(db, viewer, group, isJoined, nowMs) {
  if (viewer?.isMasquerading || !viewer?.memberId || !isJoined) {
    // Still probe table existence so connectionsV1 accurately reflects backend readiness.
    const [probe, controls] = await Promise.all([
      db
        .from('member_group_connection')
        .select('id')
        .eq('tenant_id', viewer.tenantId)
        .eq('group_id', group.id)
        .limit(1),
      loadConnectionControlsState(db, viewer.tenantId, group.id, null),
    ]);
    if (probe.error) {
      if (isMissingConnectionsRelationError(probe.error)) {
        return { connectionsV1: false, connectionControlsV1: false, section: null };
      }
      return { connectionsV1: false, connectionControlsV1: false, section: null };
    }
    return {
      connectionsV1: true,
      connectionControlsV1: controls.available,
      section: {
        available: true,
        locked: true,
        pendingIncomingCount: 0,
        connectedCount: 0,
        unreadConversationCount: 0,
        ...(controls.available ? { isVisible: true, blockedCount: 0 } : {}),
      },
    };
  }

  const [{ data: rows, error }, controls] = await Promise.all([
    loadViewerConnectionsInGroup(db, viewer.tenantId, group.id, viewer.memberId),
    loadConnectionControlsState(db, viewer.tenantId, group.id, viewer.memberId),
  ]);
  if (error) {
    return { connectionsV1: false, connectionControlsV1: false, section: null };
  }

  // Only count connections where the other participant is still an active member of this group.
  const otherIds = rows.map((r) => (r.member_a_id === viewer.memberId ? r.member_b_id : r.member_a_id));
  const activeOthers = otherIds.length
    ? await loadMemberSummariesForGroup(db, viewer.tenantId, group, otherIds, nowMs)
    : new Map();

  let pendingIncomingCount = 0;
  let connectedCount = 0;
  let unreadConversationCount = 0;

  for (const row of rows) {
    const otherId = row.member_a_id === viewer.memberId ? row.member_b_id : row.member_a_id;
    if (!activeOthers.has(otherId)) continue;
    const { connectionStatus } = projectConnectionStatusForViewer(row, viewer.memberId);
    if (connectionStatus === 'pending_incoming') {
      if (!isBlockedInEitherDirection(otherId, controls) && !controls.hiddenMemberIds.has(otherId)) {
        pendingIncomingCount += 1;
      }
    } else if (connectionStatus === 'connected') {
      const { isArchived } = computeArchiveState(row, viewer.memberId, controls);
      if (!isArchived) {
        connectedCount += 1;
        if (isConnectionUnreadForViewer(row, viewer.memberId)) unreadConversationCount += 1;
      }
    }
  }

  return {
    connectionsV1: true,
    connectionControlsV1: controls.available,
    section: {
      available: true,
      locked: false,
      pendingIncomingCount,
      connectedCount,
      unreadConversationCount,
      ...(controls.available ? { isVisible: controls.isVisible, blockedCount: controls.blockedCount } : {}),
    },
  };
}

/**
 * Loads per-member connection status map for `action=members`.
 * Returns `{ connectionsV1, connectionControlsV1, isVisible, excludedMemberIds, statusByMemberId }`.
 */
export async function loadGroupMemberConnectionMap(db, viewer, groupId, isJoined) {
  if (viewer?.isMasquerading || !viewer?.memberId || !isJoined) {
    const [probe, controls] = await Promise.all([
      db
        .from('member_group_connection')
        .select('id')
        .eq('tenant_id', viewer.tenantId)
        .eq('group_id', groupId)
        .limit(1),
      loadConnectionControlsState(db, viewer.tenantId, groupId, null),
    ]);
    if (probe.error) {
      return {
        connectionsV1: false,
        connectionControlsV1: false,
        isVisible: true,
        excludedMemberIds: new Set(),
        statusByMemberId: new Map(),
      };
    }
    const excludedMemberIds = new Set(controls.hiddenMemberIds);
    if (viewer?.memberId) excludedMemberIds.delete(viewer.memberId);
    return {
      connectionsV1: true,
      connectionControlsV1: controls.available,
      isVisible: true,
      excludedMemberIds,
      statusByMemberId: new Map(),
    };
  }

  const [{ data: rows, error }, controls] = await Promise.all([
    loadViewerConnectionsInGroup(db, viewer.tenantId, groupId, viewer.memberId),
    loadConnectionControlsState(db, viewer.tenantId, groupId, viewer.memberId),
  ]);
  if (error) {
    return {
      connectionsV1: false,
      connectionControlsV1: false,
      isVisible: true,
      excludedMemberIds: new Set(),
      statusByMemberId: new Map(),
    };
  }

  const excludedMemberIds = new Set([
    ...controls.blockedByViewer.keys(),
    ...controls.blockingViewer,
    ...controls.hiddenMemberIds,
  ]);
  excludedMemberIds.delete(viewer.memberId);

  const statusByMemberId = new Map();
  for (const row of rows) {
    const otherId = row.member_a_id === viewer.memberId ? row.member_b_id : row.member_a_id;
    statusByMemberId.set(otherId, projectConnectionStatusForViewer(row, viewer.memberId));
  }
  return {
    connectionsV1: true,
    connectionControlsV1: controls.available,
    isVisible: controls.isVisible,
    excludedMemberIds,
    statusByMemberId,
  };
}

export async function listGroupConnectionRequests(db, viewer, group, isJoined, pagination, now) {
  assertJoinedMemberViewer(viewer, isJoined);
  const nowMs = now.getTime();
  const [{ data: rows, error }, controls] = await Promise.all([
    readPaged(() => db
      .from('member_group_connection')
      .select('*')
      .eq('tenant_id', viewer.tenantId)
      .eq('group_id', group.id)
      .eq('recipient_id', viewer.memberId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })),
    loadConnectionControlsState(db, viewer.tenantId, group.id, viewer.memberId),
  ]);
  if (error) {
    if (isMissingConnectionsRelationError(error)) throw memberGroupsUnavailable(error);
    throw memberGroupsUnavailable(error);
  }

  const visibleRows = rows.filter(
    (r) => !isBlockedInEitherDirection(r.requester_id, controls) && !controls.hiddenMemberIds.has(r.requester_id),
  );
  const requesterIds = visibleRows.map((r) => r.requester_id);
  const summaries = await loadMemberSummariesForGroup(db, viewer.tenantId, group, requesterIds, nowMs);

  const items = visibleRows
    .filter((r) => summaries.has(r.requester_id))
    .map((r) => ({
      id: r.id,
      requestedAt: r.created_at,
      requester: summaries.get(r.requester_id),
    }));

  const total = items.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pagination.pageSize);
  const start = (pagination.page - 1) * pagination.pageSize;
  const records = items.slice(start, start + pagination.pageSize);

  return {
    memberGroupsV1: true,
    connectionsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    records,
    pagination: {
      page: pagination.page,
      pageSize: pagination.pageSize,
      total,
      totalPages,
      hasMore: pagination.page < totalPages,
    },
  };
}

export async function listGroupConnections(db, viewer, group, isJoined, pagination, now) {
  assertJoinedMemberViewer(viewer, isJoined);
  const nowMs = now.getTime();
  const [{ data: rows, error }, controls] = await Promise.all([
    loadViewerConnectionsInGroup(db, viewer.tenantId, group.id, viewer.memberId),
    loadConnectionControlsState(db, viewer.tenantId, group.id, viewer.memberId),
  ]);
  if (error) throw memberGroupsUnavailable(error);

  const conversationRows = rows.filter((r) => r.status === 'accepted' || r.status === 'disconnected');
  const otherIds = conversationRows.map((r) => (r.member_a_id === viewer.memberId ? r.member_b_id : r.member_a_id));
  const summaries = await loadMemberSummariesForGroup(db, viewer.tenantId, group, otherIds, nowMs);

  const items = conversationRows
    .map((r) => {
      const otherId = r.member_a_id === viewer.memberId ? r.member_b_id : r.member_a_id;
      const otherMember = summaries.get(otherId);
      if (!otherMember) return null;
      const { isArchived } = computeArchiveState(r, viewer.memberId, controls);
      let decryptedPreview = null;
      if (r.last_message_preview) {
        try {
          decryptedPreview = decryptConnectionText(r.last_message_preview, {
            tenantId: viewer.tenantId,
            groupId: group.id,
            connectionId: r.id,
            field: 'preview',
          });
        } catch (decryptErr) {
          throw memberGroupsUnavailable(decryptErr);
        }
      }
      return {
        id: r.id,
        connectedAt: r.accepted_at || r.updated_at || r.created_at,
        lastMessageAt: r.last_message_at || null,
        lastMessagePreview: decryptedPreview,
        hasUnread: isArchived ? false : isConnectionUnreadForViewer(r, viewer.memberId),
        isArchived,
        otherMember,
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      const aTs = Date.parse(a.lastMessageAt || a.connectedAt || 0) || 0;
      const bTs = Date.parse(b.lastMessageAt || b.connectedAt || 0) || 0;
      if (bTs !== aTs) return bTs - aTs;
      return a.id.localeCompare(b.id);
    });

  const total = items.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pagination.pageSize);
  const start = (pagination.page - 1) * pagination.pageSize;
  const records = items.slice(start, start + pagination.pageSize);

  return {
    memberGroupsV1: true,
    connectionsV1: true,
    connectionControlsV1: controls.available,
    ...(controls.available ? { isVisible: controls.isVisible, blockedCount: controls.blockedCount } : {}),
    serverTime: now.toISOString(),
    groupId: group.id,
    records,
    pagination: {
      page: pagination.page,
      pageSize: pagination.pageSize,
      total,
      totalPages,
      hasMore: pagination.page < totalPages,
    },
  };
}

export async function requestGroupConnection(db, viewer, group, isJoined, body = {}, now) {
  assertJoinedMemberViewer(viewer, isJoined);
  const targetMemberId = assertUuid(body.targetMemberId, 'targetMemberId');
  if (targetMemberId === viewer.memberId) {
    throw memberGroupsError(400, 'You cannot connect with yourself.', MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST);
  }
  const nowMs = now.getTime();
  const [, controls] = await Promise.all([
    assertTargetIsActiveGroupMember(db, viewer.tenantId, group.id, targetMemberId, nowMs),
    loadConnectionControlsState(db, viewer.tenantId, group.id, viewer.memberId),
  ]);

  if (!controls.isVisible) {
    throw memberGroupsError(
      403,
      'Turn on connection visibility in this group to send connection requests.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  if (isBlockedInEitherDirection(targetMemberId, controls) || controls.hiddenMemberIds.has(targetMemberId)) {
    throw memberGroupsError(404, 'Member not found in this group.', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }

  const [memberAId, memberBId] = canonicalMemberPair(viewer.memberId, targetMemberId);
  const { data: existing, error: lookupErr } = await db
    .from('member_group_connection')
    .select('*')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('member_a_id', memberAId)
    .eq('member_b_id', memberBId)
    .maybeSingle();
  if (lookupErr) throw memberGroupsUnavailable(lookupErr);

  const nowIso = now.toISOString();

  if (existing) {
    if (existing.status === 'accepted') {
      return {
        memberGroupsV1: true,
        connectionsV1: true,
        serverTime: nowIso,
        groupId: group.id,
        connectionId: existing.id,
        targetMemberId,
        connectionStatus: 'connected',
      };
    }

    if (existing.status === 'disconnected') {
      const { data: reopened, error: reopenErr } = await db
        .from('member_group_connection')
        .update({
          requester_id: viewer.memberId,
          recipient_id: targetMemberId,
          status: 'pending',
          disconnected_at: null,
          declined_at: null,
          updated_at: nowIso,
        })
        .eq('id', existing.id)
        .eq('tenant_id', viewer.tenantId)
        .select('*')
        .maybeSingle();
      if (reopenErr) throw memberGroupsUnavailable(reopenErr);

      return {
        memberGroupsV1: true,
        connectionsV1: true,
        serverTime: nowIso,
        groupId: group.id,
        connectionId: reopened?.id || existing.id,
        targetMemberId,
        connectionStatus: 'pending_outgoing',
      };
    }

    // Viewer already sent a request (still pending OR silently declined):
    // return pending_outgoing idempotently without re-notifying the recipient.
    if (existing.requester_id === viewer.memberId) {
      return {
        memberGroupsV1: true,
        connectionsV1: true,
        serverTime: nowIso,
        groupId: group.id,
        connectionId: existing.id,
        targetMemberId,
        connectionStatus: 'pending_outgoing',
      };
    }

    // Target previously sent a request to viewer (pending OR viewer had silently declined):
    // clicking Connect on them now immediately accepts and connects both members!
    const { data: updated, error: updateErr } = await db
      .from('member_group_connection')
      .update({
        status: 'accepted',
        accepted_at: nowIso,
        declined_at: null,
        updated_at: nowIso,
      })
      .eq('id', existing.id)
      .eq('tenant_id', viewer.tenantId)
      .select('*')
      .maybeSingle();
    if (updateErr) throw memberGroupsUnavailable(updateErr);

    return {
      memberGroupsV1: true,
      connectionsV1: true,
      serverTime: nowIso,
      groupId: group.id,
      connectionId: updated?.id || existing.id,
      targetMemberId,
      connectionStatus: 'connected',
    };
  }

  const { data: created, error: insertErr } = await db
    .from('member_group_connection')
    .insert({
      tenant_id: viewer.tenantId,
      group_id: group.id,
      member_a_id: memberAId,
      member_b_id: memberBId,
      requester_id: viewer.memberId,
      recipient_id: targetMemberId,
      status: 'pending',
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select('*')
    .maybeSingle();
  if (insertErr) throw memberGroupsUnavailable(insertErr);

  return {
    memberGroupsV1: true,
    connectionsV1: true,
    serverTime: nowIso,
    groupId: group.id,
    connectionId: created.id,
    targetMemberId,
    connectionStatus: 'pending_outgoing',
  };
}

export async function respondGroupConnection(db, viewer, group, isJoined, body = {}, now) {
  assertJoinedMemberViewer(viewer, isJoined);
  const connectionId = assertUuid(body.connectionId, 'connectionId');
  const decision = body.decision;
  if (decision !== 'accept' && decision !== 'reject') {
    throw memberGroupsError(400, 'decision must be "accept" or "reject".', MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST);
  }

  const { data: existing, error: lookupErr } = await db
    .from('member_group_connection')
    .select('*')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('id', connectionId)
    .maybeSingle();
  if (lookupErr) throw memberGroupsUnavailable(lookupErr);
  if (!existing || existing.recipient_id !== viewer.memberId) {
    throw memberGroupsError(404, 'Connection request not found.', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }

  const nowIso = now.toISOString();
  const nowMs = now.getTime();

  if (existing.status === 'accepted') {
    if (decision === 'accept') {
      return {
        memberGroupsV1: true,
        connectionsV1: true,
        serverTime: nowIso,
        groupId: group.id,
        connectionId: existing.id,
        decision: 'accept',
        connectionStatus: 'connected',
      };
    }
    throw memberGroupsError(409, 'This connection has already been accepted.', MEMBER_GROUPS_ERROR_CODES.CONFLICT);
  }

  if (existing.status === 'declined' || existing.status === 'disconnected') {
    if (existing.status === 'declined' && decision === 'reject') {
      return {
        memberGroupsV1: true,
        connectionsV1: true,
        serverTime: nowIso,
        groupId: group.id,
        connectionId: existing.id,
        decision: 'reject',
        connectionStatus: 'none',
      };
    }
    throw memberGroupsError(409, 'This connection request is no longer pending.', MEMBER_GROUPS_ERROR_CODES.CONFLICT);
  }

  if (decision === 'accept') {
    const [, controls] = await Promise.all([
      assertTargetIsActiveGroupMember(db, viewer.tenantId, group.id, existing.requester_id, nowMs),
      loadConnectionControlsState(db, viewer.tenantId, group.id, viewer.memberId),
    ]);
    if (
      !controls.isVisible
      || isBlockedInEitherDirection(existing.requester_id, controls)
      || controls.hiddenMemberIds.has(existing.requester_id)
    ) {
      throw memberGroupsError(404, 'Connection request not found.', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
    }
  }

  const patch = decision === 'accept'
    ? { status: 'accepted', accepted_at: nowIso, declined_at: null, updated_at: nowIso }
    : { status: 'declined', declined_at: nowIso, updated_at: nowIso };

  const { error: updateErr } = await db
    .from('member_group_connection')
    .update(patch)
    .eq('id', existing.id)
    .eq('tenant_id', viewer.tenantId);
  if (updateErr) throw memberGroupsUnavailable(updateErr);

  return {
    memberGroupsV1: true,
    connectionsV1: true,
    serverTime: nowIso,
    groupId: group.id,
    connectionId: existing.id,
    decision,
    connectionStatus: decision === 'accept' ? 'connected' : 'none',
  };
}

export async function listGroupConnectionMessages(db, viewer, group, isJoined, query = {}, pagination, now) {
  assertJoinedMemberViewer(viewer, isJoined);
  const connectionId = assertUuid(query.connectionId, 'connectionId');
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  const [{ data: conn, error: connErr }, controls] = await Promise.all([
    db
      .from('member_group_connection')
      .select('*')
      .eq('tenant_id', viewer.tenantId)
      .eq('group_id', group.id)
      .eq('id', connectionId)
      .maybeSingle(),
    loadConnectionControlsState(db, viewer.tenantId, group.id, viewer.memberId),
  ]);
  if (connErr) throw memberGroupsUnavailable(connErr);
  if (!conn || (conn.member_a_id !== viewer.memberId && conn.member_b_id !== viewer.memberId)) {
    throw memberGroupsError(404, 'Connection not found.', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  if (conn.status !== 'accepted' && conn.status !== 'disconnected') {
    throw memberGroupsError(403, 'Connection must be accepted before viewing messages.', MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN);
  }

  const archiveState = computeArchiveState(conn, viewer.memberId, controls);
  const otherId = archiveState.otherId;
  const summaries = await loadMemberSummariesForGroup(db, viewer.tenantId, group, [viewer.memberId, otherId], nowMs);
  const otherMember = summaries.get(otherId);
  if (!otherMember) {
    throw memberGroupsError(404, 'Connected member is no longer active in this group.', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }

  const { data: allMessages, error: msgErr } = await readPaged(() => db
    .from('member_group_connection_message')
    .select('id,connection_id,sender_member_id,content,created_at')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('connection_id', conn.id)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true }));
  if (msgErr) throw memberGroupsUnavailable(msgErr);

  // Mark conversation as read for the viewer (best-effort; never blocks reading).
  if (!archiveState.isArchived) {
    const readCol = conn.member_a_id === viewer.memberId ? 'member_a_last_read_at' : 'member_b_last_read_at';
    await db
      .from('member_group_connection')
      .update({ [readCol]: nowIso })
      .eq('id', conn.id)
      .eq('tenant_id', viewer.tenantId);
  }

  const total = allMessages.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pagination.pageSize);
  const start = (pagination.page - 1) * pagination.pageSize;
  const slice = allMessages.slice(start, start + pagination.pageSize);

  const records = slice.map((m) => {
    let plaintextContent;
    try {
      plaintextContent = decryptConnectionText(m.content, {
        tenantId: viewer.tenantId,
        groupId: group.id,
        connectionId: conn.id,
        field: 'content',
      });
    } catch (decryptErr) {
      throw memberGroupsUnavailable(decryptErr);
    }
    return {
      id: m.id,
      connectionId: m.connection_id,
      senderMemberId: m.sender_member_id,
      isMine: m.sender_member_id === viewer.memberId,
      senderDisplayName: summaries.get(m.sender_member_id)?.displayName || 'Member',
      content: plaintextContent,
      createdAt: m.created_at,
    };
  });

  return {
    memberGroupsV1: true,
    connectionsV1: true,
    connectionControlsV1: controls.available,
    reportingV1: true,
    serverTime: nowIso,
    groupId: group.id,
    privacyNotice: CONNECTION_CHAT_PRIVACY_NOTICE,
    connection: {
      id: conn.id,
      connectedAt: conn.accepted_at || conn.created_at,
      isArchived: archiveState.isArchived,
      canMessage: archiveState.canMessage,
      canDisconnect: archiveState.canDisconnect,
      canBlock: archiveState.canBlock,
      otherMember,
    },
    records,
    pagination: {
      page: pagination.page,
      pageSize: pagination.pageSize,
      total,
      totalPages,
      hasMore: pagination.page < totalPages,
    },
  };
}

/** A message the other person sent, for a report. Still allowed after blocking or disconnecting. */
export async function loadReportableConnectionMessage(db, viewer, group, isJoined, body = {}) {
  assertJoinedMemberViewer(viewer, isJoined);
  const connectionId = assertUuid(body.connectionId, 'connectionId');
  const messageId = assertUuid(body.messageId, 'messageId');
  const notFound = () => memberGroupsError(404, 'Message not found.', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  const { data: conn, error: connErr } = await db
    .from('member_group_connection')
    .select('id,member_a_id,member_b_id,status')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('id', connectionId)
    .maybeSingle();
  if (connErr) throw memberGroupsUnavailable(connErr);
  if (!conn || (conn.member_a_id !== viewer.memberId && conn.member_b_id !== viewer.memberId)
    || (conn.status !== 'accepted' && conn.status !== 'disconnected')) throw notFound();

  const { data: message, error: msgErr } = await db
    .from('member_group_connection_message')
    .select('id,sender_member_id,content,created_at')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('connection_id', conn.id)
    .eq('id', messageId)
    .maybeSingle();
  if (msgErr) throw memberGroupsUnavailable(msgErr);
  if (!message || message.sender_member_id === viewer.memberId) throw notFound();

  let content;
  try {
    content = decryptConnectionText(message.content, {
      tenantId: viewer.tenantId, groupId: group.id, connectionId: conn.id, field: 'content',
    });
  } catch (decryptErr) {
    throw memberGroupsUnavailable(decryptErr);
  }
  return { id: message.id, senderMemberId: message.sender_member_id, content, createdAt: message.created_at };
}

export async function sendGroupConnectionMessage(db, viewer, group, isJoined, body = {}, now, deps = {}) {
  assertJoinedMemberViewer(viewer, isJoined);
  const connectionId = assertUuid(body.connectionId, 'connectionId');
  const rawContent = typeof body.content === 'string' ? body.content.trim() : '';
  if (!rawContent || rawContent.length > MAX_MESSAGE_LENGTH) {
    throw memberGroupsError(
      400,
      `Message content must be between 1 and ${MAX_MESSAGE_LENGTH} characters.`,
      MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  const [{ data: conn, error: connErr }, controls] = await Promise.all([
    db
      .from('member_group_connection')
      .select('*')
      .eq('tenant_id', viewer.tenantId)
      .eq('group_id', group.id)
      .eq('id', connectionId)
      .maybeSingle(),
    loadConnectionControlsState(db, viewer.tenantId, group.id, viewer.memberId),
  ]);
  if (connErr) throw memberGroupsUnavailable(connErr);
  if (!conn || (conn.member_a_id !== viewer.memberId && conn.member_b_id !== viewer.memberId)) {
    throw memberGroupsError(404, 'Connection not found.', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  if (conn.status === 'disconnected') {
    throw memberGroupsError(403, 'This conversation is archived.', MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN);
  }
  if (conn.status !== 'accepted') {
    throw memberGroupsError(403, 'Connection must be accepted before sending messages.', MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN);
  }

  const archiveState = computeArchiveState(conn, viewer.memberId, controls);
  if (archiveState.isArchived) {
    throw memberGroupsError(403, 'This conversation is archived.', MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN);
  }

  const otherId = archiveState.otherId;
  await assertTargetIsActiveGroupMember(db, viewer.tenantId, group.id, otherId, nowMs);
  if (await isOffensive({ text: rawContent }, deps.moderation)) {
    throw memberGroupsError(400, CONTENT_BLOCKED_MESSAGE, MEMBER_GROUPS_ERROR_CODES.CONTENT_BLOCKED);
  }

  let encryptedContent;
  let encryptedPreview;
  try {
    encryptedContent = encryptConnectionText(rawContent, {
      tenantId: viewer.tenantId,
      groupId: group.id,
      connectionId: conn.id,
      field: 'content',
    });
    encryptedPreview = encryptConnectionText(buildPreview(rawContent), {
      tenantId: viewer.tenantId,
      groupId: group.id,
      connectionId: conn.id,
      field: 'preview',
    });
  } catch (encryptErr) {
    throw memberGroupsUnavailable(encryptErr);
  }

  if (encryptedContent.length > MAX_STORED_CIPHERTEXT_LENGTH) {
    throw memberGroupsError(
      400,
      'Message is too long to send. Please shorten it and try again.',
      MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const { data: created, error: insertErr } = await db
    .from('member_group_connection_message')
    .insert({
      tenant_id: viewer.tenantId,
      group_id: group.id,
      connection_id: conn.id,
      sender_member_id: viewer.memberId,
      content: encryptedContent,
      created_at: nowIso,
    })
    .select('id,connection_id,sender_member_id,content,created_at')
    .maybeSingle();
  if (insertErr) throw memberGroupsUnavailable(insertErr);

  const readCol = conn.member_a_id === viewer.memberId ? 'member_a_last_read_at' : 'member_b_last_read_at';
  await db
    .from('member_group_connection')
    .update({
      last_message_at: created.created_at || nowIso,
      last_message_preview: encryptedPreview,
      [readCol]: created.created_at || nowIso,
      updated_at: nowIso,
    })
    .eq('id', conn.id)
    .eq('tenant_id', viewer.tenantId);

  const senderDisplayName = [viewer.firstName, viewer.lastName].filter(Boolean).join(' ') || 'Member';

  return {
    memberGroupsV1: true,
    connectionsV1: true,
    serverTime: nowIso,
    groupId: group.id,
    message: {
      id: created.id,
      connectionId: created.connection_id,
      senderMemberId: created.sender_member_id,
      isMine: true,
      senderDisplayName,
      content: rawContent,
      createdAt: created.created_at || nowIso,
    },
  };
}

/**
 * Instant in-person QR-scan connection (`action: "connect-by-qr"`).
 * Resolves `qrPayload` strictly within the caller's tenant and `group`'s linked
 * event tickets, rejects self-scans and non-members, and activates the
 * connection immediately (`status = 'accepted'`, API `connectionStatus = 'connected'`).
 */
export async function connectGroupByQr(db, viewer, group, isJoined, body = {}, now) {
  assertJoinedMemberViewer(viewer, isJoined);

  const token = extractTicketQrToken(body.qrPayload);
  if (!token) {
    throw memberGroupsError(
      400,
      'A valid QR code payload is required.',
      MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  let resolved;
  try {
    resolved = await resolveScannedTicketMemberForGroup(db, viewer.tenantId, group.id, token);
  } catch (error) {
    throw memberGroupsUnavailable(error);
  }

  if (!resolved?.memberId) {
    throw memberGroupsError(
      404,
      'That QR code does not match a member of this group.',
      MEMBER_GROUPS_ERROR_CODES.NOT_FOUND,
    );
  }

  const targetMemberId = resolved.memberId;
  if (targetMemberId === viewer.memberId) {
    throw memberGroupsError(
      400,
      'You cannot scan your own QR code.',
      MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  // Verify target is an active member of this group and load privacy-respecting summary.
  const [summaries, controls] = await Promise.all([
    loadMemberSummariesForGroup(db, viewer.tenantId, group, [targetMemberId], nowMs),
    loadConnectionControlsState(db, viewer.tenantId, group.id, viewer.memberId),
  ]);
  const targetSummary = summaries.get(targetMemberId);
  if (!targetSummary) {
    throw memberGroupsError(
      404,
      'That QR code does not match a member of this group.',
      MEMBER_GROUPS_ERROR_CODES.NOT_FOUND,
    );
  }

  if (!controls.isVisible) {
    throw memberGroupsError(
      403,
      'Turn on connection visibility in this group to connect with other members.',
      MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN,
    );
  }
  if (isBlockedInEitherDirection(targetMemberId, controls) || controls.hiddenMemberIds.has(targetMemberId)) {
    throw memberGroupsError(
      404,
      'That QR code does not match a member of this group.',
      MEMBER_GROUPS_ERROR_CODES.NOT_FOUND,
    );
  }

  const [memberAId, memberBId] = canonicalMemberPair(viewer.memberId, targetMemberId);
  const lookupPair = () => db
    .from('member_group_connection')
    .select('*')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('member_a_id', memberAId)
    .eq('member_b_id', memberBId)
    .maybeSingle();

  const { data: existing, error: lookupErr } = await lookupPair();
  if (lookupErr) throw memberGroupsUnavailable(lookupErr);

  const buildResponse = (connectionId, alreadyConnected) => ({
    memberGroupsV1: true,
    connectionsV1: true,
    qrConnectV1: true,
    serverTime: nowIso,
    groupId: group.id,
    connectionId,
    connectionStatus: 'connected',
    alreadyConnected,
    otherMember: {
      memberId: targetSummary.id,
      fullName: targetSummary.displayName,
      jobTitle: targetSummary.jobTitle,
      organisation: targetSummary.organizationName,
      avatarUrl: targetSummary.profilePhotoUrl,
    },
  });

  const promoteToAccepted = async (row) => {
    const patch = {
      status: 'accepted',
      accepted_at: nowIso,
      declined_at: null,
      updated_at: nowIso,
    };
    if (row.status === 'disconnected' || row.disconnected_at) {
      patch.disconnected_at = null;
    }
    const { data: updated, error: updateErr } = await db
      .from('member_group_connection')
      .update(patch)
      .eq('id', row.id)
      .eq('tenant_id', viewer.tenantId)
      .select('*')
      .maybeSingle();
    if (updateErr) throw memberGroupsUnavailable(updateErr);
    return updated?.id || row.id;
  };

  if (existing) {
    if (existing.status === 'accepted') {
      return buildResponse(existing.id, true);
    }
    const connectionId = await promoteToAccepted(existing);
    return buildResponse(connectionId, false);
  }

  const { data: created, error: insertErr } = await db
    .from('member_group_connection')
    .insert({
      tenant_id: viewer.tenantId,
      group_id: group.id,
      member_a_id: memberAId,
      member_b_id: memberBId,
      requester_id: viewer.memberId,
      recipient_id: targetMemberId,
      status: 'accepted',
      accepted_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select('*')
    .maybeSingle();

  if (insertErr) {
    // Handle concurrent mutual QR scans cleanly on the unique pair constraint.
    if (insertErr.code === '23505') {
      const { data: raced, error: rereadErr } = await lookupPair();
      if (rereadErr || !raced) throw memberGroupsUnavailable(rereadErr || insertErr);
      if (raced.status === 'accepted') {
        return buildResponse(raced.id, true);
      }
      const connectionId = await promoteToAccepted(raced);
      return buildResponse(connectionId, false);
    }
    throw memberGroupsUnavailable(insertErr);
  }

  return buildResponse(created.id, false);
}

async function assertConnectionControlsAvailable(db, tenantId, groupId) {
  const [blockProbe, prefProbe] = await Promise.all([
    db.from('member_group_connection_block').select('id').eq('tenant_id', tenantId).eq('group_id', groupId).limit(1),
    db.from('member_group_connection_preference').select('id').eq('tenant_id', tenantId).eq('group_id', groupId).limit(1),
  ]);
  if (blockProbe.error) throw memberGroupsUnavailable(blockProbe.error);
  if (prefProbe.error) throw memberGroupsUnavailable(prefProbe.error);
}

export async function disconnectGroupConnection(db, viewer, group, isJoined, body = {}, now) {
  assertJoinedMemberViewer(viewer, isJoined);
  const connectionId = assertUuid(body.connectionId, 'connectionId');
  await assertConnectionControlsAvailable(db, viewer.tenantId, group.id);

  const { data: conn, error: connErr } = await db
    .from('member_group_connection')
    .select('*')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('id', connectionId)
    .maybeSingle();
  if (connErr) throw memberGroupsUnavailable(connErr);
  if (!conn || (conn.member_a_id !== viewer.memberId && conn.member_b_id !== viewer.memberId)) {
    throw memberGroupsError(404, 'Connection not found.', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  if (conn.status !== 'accepted' && conn.status !== 'disconnected') {
    throw memberGroupsError(403, 'Only an active connection can be disconnected.', MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN);
  }

  const nowIso = now.toISOString();
  if (conn.status === 'accepted') {
    const { error: updateErr } = await db
      .from('member_group_connection')
      .update({
        status: 'disconnected',
        disconnected_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', conn.id)
      .eq('tenant_id', viewer.tenantId);
    if (updateErr) throw memberGroupsUnavailable(updateErr);
  }

  return {
    memberGroupsV1: true,
    connectionsV1: true,
    connectionControlsV1: true,
    serverTime: nowIso,
    groupId: group.id,
    connectionId: conn.id,
    isArchived: true,
  };
}

export async function blockGroupConnection(db, viewer, group, isJoined, body = {}, now) {
  assertJoinedMemberViewer(viewer, isJoined);
  const connectionId = assertUuid(body.connectionId, 'connectionId');
  await assertConnectionControlsAvailable(db, viewer.tenantId, group.id);

  const { data: conn, error: connErr } = await db
    .from('member_group_connection')
    .select('*')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('id', connectionId)
    .maybeSingle();
  if (connErr) throw memberGroupsUnavailable(connErr);
  if (!conn || (conn.member_a_id !== viewer.memberId && conn.member_b_id !== viewer.memberId)) {
    throw memberGroupsError(404, 'Connection not found.', MEMBER_GROUPS_ERROR_CODES.NOT_FOUND);
  }
  if (conn.status !== 'accepted' && conn.status !== 'disconnected') {
    throw memberGroupsError(403, 'Only an active connection can be blocked.', MEMBER_GROUPS_ERROR_CODES.ACTION_FORBIDDEN);
  }

  const blockedMemberId = conn.member_a_id === viewer.memberId ? conn.member_b_id : conn.member_a_id;
  const nowIso = now.toISOString();

  if (conn.status === 'accepted') {
    const { error: updateErr } = await db
      .from('member_group_connection')
      .update({
        status: 'disconnected',
        disconnected_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', conn.id)
      .eq('tenant_id', viewer.tenantId);
    if (updateErr) throw memberGroupsUnavailable(updateErr);
  }

  const { data: existingBlock, error: blockLookupErr } = await db
    .from('member_group_connection_block')
    .select('id')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('blocker_member_id', viewer.memberId)
    .eq('blocked_member_id', blockedMemberId)
    .maybeSingle();
  if (blockLookupErr) throw memberGroupsUnavailable(blockLookupErr);

  if (!existingBlock) {
    const { error: blockInsertErr } = await db
      .from('member_group_connection_block')
      .insert({
        tenant_id: viewer.tenantId,
        group_id: group.id,
        blocker_member_id: viewer.memberId,
        blocked_member_id: blockedMemberId,
        created_at: nowIso,
      });
    if (blockInsertErr && blockInsertErr.code !== '23505') {
      throw memberGroupsUnavailable(blockInsertErr);
    }
  }

  return {
    memberGroupsV1: true,
    connectionsV1: true,
    connectionControlsV1: true,
    serverTime: nowIso,
    groupId: group.id,
    connectionId: conn.id,
    blockedMemberId,
    isArchived: true,
  };
}

export async function listGroupBlockedMembers(db, viewer, group, isJoined, pagination, now) {
  assertJoinedMemberViewer(viewer, isJoined);
  const nowMs = now.getTime();
  const { data: blockRows, error: blockErr } = await readPaged(() => db
    .from('member_group_connection_block')
    .select('id,blocked_member_id,created_at')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('blocker_member_id', viewer.memberId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: true }));
  if (blockErr) throw memberGroupsUnavailable(blockErr);

  const blockedIds = blockRows.map((r) => r.blocked_member_id).filter(Boolean);
  const summaries = await loadMemberSummariesForGroup(db, viewer.tenantId, group, blockedIds, nowMs);

  // Fallback for blocked members who subsequently left the group so the blocker can still see and unblock them.
  const missingIds = blockedIds.filter((id) => !summaries.has(id));
  const fallbackById = new Map();
  for (let i = 0; i < missingIds.length; i += 200) {
    const { data: members, error: memberErr } = await db
      .from('member')
      .select('id,first_name,last_name,job_title,profile_photo_url,show_in_directory,login_enabled,email')
      .eq('tenant_id', viewer.tenantId)
      .in('id', missingIds.slice(i, i + 200));
    if (memberErr) throw memberGroupsUnavailable(memberErr);
    for (const m of members || []) {
      const { displayName, isAnonymized } = formatMemberDisplay(m);
      fallbackById.set(m.id, {
        id: m.id,
        displayName,
        isAnonymized,
        groupRole: null,
        isLeader: false,
        profilePhotoUrl: isAnonymized ? null : (m.profile_photo_url || null),
        jobTitle: isAnonymized ? null : (m.job_title || null),
        organizationName: null,
      });
    }
  }

  const items = blockRows.map((r) => ({
    id: r.id,
    blockedAt: r.created_at,
    member: summaries.get(r.blocked_member_id) || fallbackById.get(r.blocked_member_id) || {
      id: r.blocked_member_id,
      displayName: 'Member',
      isAnonymized: false,
      groupRole: null,
      isLeader: false,
      profilePhotoUrl: null,
      jobTitle: null,
      organizationName: null,
    },
  }));

  const total = items.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pagination.pageSize);
  const start = (pagination.page - 1) * pagination.pageSize;
  const records = items.slice(start, start + pagination.pageSize);

  return {
    memberGroupsV1: true,
    connectionsV1: true,
    connectionControlsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    records,
    pagination: {
      page: pagination.page,
      pageSize: pagination.pageSize,
      total,
      totalPages,
      hasMore: pagination.page < totalPages,
    },
  };
}

export async function unblockGroupMember(db, viewer, group, isJoined, body = {}, now) {
  assertJoinedMemberViewer(viewer, isJoined);
  const targetMemberId = assertUuid(body.targetMemberId, 'targetMemberId');
  await assertConnectionControlsAvailable(db, viewer.tenantId, group.id);

  const { error: deleteErr } = await db
    .from('member_group_connection_block')
    .delete()
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('blocker_member_id', viewer.memberId)
    .eq('blocked_member_id', targetMemberId);
  if (deleteErr) throw memberGroupsUnavailable(deleteErr);

  return {
    memberGroupsV1: true,
    connectionsV1: true,
    connectionControlsV1: true,
    serverTime: now.toISOString(),
    groupId: group.id,
    targetMemberId,
    unblocked: true,
  };
}

export async function setGroupConnectionVisibility(db, viewer, group, isJoined, body = {}, now) {
  assertJoinedMemberViewer(viewer, isJoined);
  if (typeof body.isVisible !== 'boolean') {
    throw memberGroupsError(400, 'isVisible must be a boolean.', MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST);
  }
  await assertConnectionControlsAvailable(db, viewer.tenantId, group.id);

  const nowIso = now.toISOString();
  const { data: existing, error: lookupErr } = await db
    .from('member_group_connection_preference')
    .select('id')
    .eq('tenant_id', viewer.tenantId)
    .eq('group_id', group.id)
    .eq('member_id', viewer.memberId)
    .maybeSingle();
  if (lookupErr) throw memberGroupsUnavailable(lookupErr);

  if (existing) {
    const { error: updateErr } = await db
      .from('member_group_connection_preference')
      .update({
        is_visible: body.isVisible,
        updated_at: nowIso,
      })
      .eq('id', existing.id)
      .eq('tenant_id', viewer.tenantId);
    if (updateErr) throw memberGroupsUnavailable(updateErr);
  } else {
    const { error: insertErr } = await db
      .from('member_group_connection_preference')
      .insert({
        tenant_id: viewer.tenantId,
        group_id: group.id,
        member_id: viewer.memberId,
        is_visible: body.isVisible,
        updated_at: nowIso,
      });
    if (insertErr && insertErr.code === '23505') {
      const { error: retryErr } = await db
        .from('member_group_connection_preference')
        .update({
          is_visible: body.isVisible,
          updated_at: nowIso,
        })
        .eq('tenant_id', viewer.tenantId)
        .eq('group_id', group.id)
        .eq('member_id', viewer.memberId);
      if (retryErr) throw memberGroupsUnavailable(retryErr);
    } else if (insertErr) {
      throw memberGroupsUnavailable(insertErr);
    }
  }

  return {
    memberGroupsV1: true,
    connectionsV1: true,
    connectionControlsV1: true,
    serverTime: nowIso,
    groupId: group.id,
    isVisible: body.isVisible,
  };
}
