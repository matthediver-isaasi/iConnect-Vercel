import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import { MOBILE_MEMBER_GROUPS_FEATURE, MOBILE_MEMBER_GROUPS_DENIED } from './mobileAccess.js';
import { assertMobileDestinationEnabled, MOBILE_DESTINATION_DISABLED } from './mobileNavigation.js';

export const MEMBER_GROUPS_ERROR_CODES = {
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  ACCESS_FORBIDDEN: MOBILE_MEMBER_GROUPS_DENIED,
  DESTINATION_DISABLED: MOBILE_DESTINATION_DISABLED,
  ACTION_FORBIDDEN: 'MEMBER_GROUPS_ACTION_FORBIDDEN',
  NOT_FOUND: 'MEMBER_GROUPS_NOT_FOUND',
  CONFLICT: 'MEMBER_GROUPS_CONFLICT',
  SOLE_ADMIN: 'MEMBER_GROUPS_SOLE_ADMIN',
  TERMS_REQUIRED: 'MEMBER_GROUPS_TERMS_REQUIRED',
  THREAD_LOCKED: 'MEMBER_GROUPS_THREAD_LOCKED',
  CONTENT_BLOCKED: 'MEMBER_GROUPS_CONTENT_BLOCKED',
  INVALID_REQUEST: 'MEMBER_GROUPS_INVALID_REQUEST',
  UNAVAILABLE: 'MEMBER_GROUPS_UNAVAILABLE',
};

export function mobileMemberGroupsHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

export function memberGroupsError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

export function memberGroupsUnavailable(cause) {
  return Object.assign(
    memberGroupsError(
      503,
      'Member groups information could not be verified. Please retry.',
      MEMBER_GROUPS_ERROR_CODES.UNAVAILABLE,
    ),
    { cause },
  );
}

const LINKED_MEMBER_COLUMNS = 'id,tenant_id,role_id,email,first_name,last_name,login_enabled';

function isSoftDeletedMember(member) {
  if (!member) return false;
  if (member.lifecycle_state === 'deleted') return true;
  const email = typeof member.email === 'string' ? member.email.toLowerCase() : '';
  return email.startsWith('deleted_') && email.endsWith('@deleted.local');
}

/**
 * Resolve an active member record in the same tenant for a dual-access
 * tenant_user session (e.g. mobile bearer login for an admin who is also a
 * member). Fails closed with 503 on database errors and avoids guessing when
 * multiple active rows match without an explicit link.
 */
export async function resolveLinkedMemberForTenantUser(db, {
  tenantId,
  identityId = null,
  membershipId = null,
  email = null,
} = {}) {
  if (!db || !tenantId) return null;

  if (identityId) {
    const { data: memberships, error: membershipError } = await db
      .from('tenant_membership')
      .select('id,member_id')
      .eq('tenant_id', tenantId)
      .eq('identity_id', identityId)
      .eq('status', 'active')
      .not('member_id', 'is', null);
    if (membershipError) throw memberGroupsUnavailable(membershipError);

    const rows = Array.isArray(memberships) ? memberships.filter((r) => r?.member_id) : [];
    const preferred = (membershipId && rows.find((r) => r.id === membershipId)) || rows[0] || null;
    if (preferred?.member_id) {
      const { data: linked, error: linkedError } = await db
        .from('member')
        .select(LINKED_MEMBER_COLUMNS)
        .eq('tenant_id', tenantId)
        .eq('id', preferred.member_id)
        .maybeSingle();
      if (linkedError) throw memberGroupsUnavailable(linkedError);
      if (linked && linked.tenant_id === tenantId && !isSoftDeletedMember(linked)) {
        return linked;
      }
    }

    const { data: byIdentity, error: byIdentityError } = await db
      .from('member')
      .select(LINKED_MEMBER_COLUMNS)
      .eq('tenant_id', tenantId)
      .eq('identity_id', identityId);
    if (byIdentityError) throw memberGroupsUnavailable(byIdentityError);
    const activeByIdentity = (byIdentity || []).filter(
      (r) => r && r.tenant_id === tenantId && !isSoftDeletedMember(r),
    );
    if (activeByIdentity.length === 1) return activeByIdentity[0];
    if (activeByIdentity.length > 1) return null;
  }

  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (normalizedEmail) {
    const emailPattern = `^${normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
    const { data: byEmail, error: byEmailError } = await db
      .from('member')
      .select(LINKED_MEMBER_COLUMNS)
      .eq('tenant_id', tenantId)
      .filter('email', 'imatch', emailPattern);
    if (byEmailError) throw memberGroupsUnavailable(byEmailError);
    const activeByEmail = (byEmail || []).filter(
      (r) => r && r.tenant_id === tenantId && !isSoftDeletedMember(r),
    );
    if (activeByEmail.length === 1) return activeByEmail[0];
  }

  return null;
}

/**
 * Resolve and authorize the authenticated viewer for mobile Member Groups
 * endpoints. Re-reads session, member/tenant-user identity, tenant match,
 * and role + member RBAC exclusions on every request (fail closed).
 */
export async function resolveMemberGroupsViewer(req, {
  db,
  readSession = getSession,
  readMember = getSessionMember,
  readUser = getSessionTenantUser,
  resolveLinkedMember = resolveLinkedMemberForTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw memberGroupsError(401, 'Authentication required', MEMBER_GROUPS_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const member = await readMember(req, session);
  const user = member ? null : await readUser(req, session);
  const identity = member || user;
  if (!identity) {
    throw memberGroupsError(401, 'Authentication required', MEMBER_GROUPS_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const tenantId = member
    ? (member.tenant_id || member.organization?.tenant_id || null)
    : (user._sessionTenantId || user.tenant_id || null);
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw memberGroupsError(403, 'Member groups access denied', MEMBER_GROUPS_ERROR_CODES.ACCESS_FORBIDDEN);
  }

  if (!db) throw memberGroupsUnavailable();

  if (member) {
    if (!member.role_id) {
      throw memberGroupsError(403, 'Member groups access denied', MEMBER_GROUPS_ERROR_CODES.ACCESS_FORBIDDEN);
    }
    const { data: role, error: roleError } = await db
      .from('role')
      .select('id,tenant_id,excluded_features')
      .eq('tenant_id', tenantId)
      .eq('id', member.role_id)
      .maybeSingle();
    if (roleError) throw memberGroupsUnavailable(roleError);

    if (
      !role
      || role.id !== member.role_id
      || role.tenant_id !== tenantId
      || (role.excluded_features !== null && !Array.isArray(role.excluded_features))
    ) {
      throw memberGroupsError(403, 'Member groups access denied', MEMBER_GROUPS_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    const exclusions = [
      ...(role.excluded_features || []),
      ...(Array.isArray(member.member_excluded_features) ? member.member_excluded_features : []),
    ];

    if (isResourceExcluded(exclusions, MOBILE_MEMBER_GROUPS_FEATURE)) {
      throw memberGroupsError(403, 'Member groups access denied', MEMBER_GROUPS_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    await assertMobileDestinationEnabled(db, tenantId, 'member_groups', session);

    return {
      tenantId,
      memberId: member.id,
      roleId: member.role_id,
      email: typeof member.email === 'string' ? member.email.trim() : null,
      firstName: member.first_name || '',
      lastName: member.last_name || '',
      isTenantUser: false,
      isMasquerading: Boolean(
        session.data.isMasquerading
        || session.data.isPlatformImpersonation
        || session.data.masqueradeAdminSessionId,
      ),
      exclusions,
      canCreateForumThread: !isResourceExcluded(exclusions, 'forum.threads.create'),
      canReplyForumThread: !isResourceExcluded(exclusions, 'forum.threads.reply'),
    };
  }

  await assertMobileDestinationEnabled(db, tenantId, 'member_groups', session);

  const userEmail = (typeof user.email === 'string' && user.email.trim())
    || (typeof session.data.tenantUserEmail === 'string' && session.data.tenantUserEmail.trim())
    || null;
  const linkedMember = await resolveLinkedMember(db, {
    tenantId,
    identityId: session.data.identityId || user.identity_id || null,
    membershipId: session.data.membershipId || null,
    email: userEmail,
  });

  return {
    tenantId,
    memberId: linkedMember?.id || null,
    roleId: linkedMember?.role_id || null,
    email: userEmail || (typeof linkedMember?.email === 'string' ? linkedMember.email.trim() : null),
    firstName: user.first_name || linkedMember?.first_name || '',
    lastName: user.last_name || linkedMember?.last_name || '',
    isTenantUser: true,
    isMasquerading: Boolean(
      session.data.isMasquerading
      || session.data.isPlatformImpersonation
      || session.data.masqueradeAdminSessionId,
    ),
    exclusions: [],
    canCreateForumThread: Boolean(linkedMember),
    canReplyForumThread: Boolean(linkedMember),
  };
}

export function sendMemberGroupsError(res, error) {
  const status = [400, 401, 403, 404, 409, 429].includes(error?.status) ? error.status : 503;
  return res.status(status).json({
    error: status === 503
      ? 'Member groups information could not be verified. Please retry.'
      : error.message,
    code: status === 503
      ? MEMBER_GROUPS_ERROR_CODES.UNAVAILABLE
      : (error.code || MEMBER_GROUPS_ERROR_CODES.UNAVAILABLE),
  });
}
