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
      exclusions,
      canCreateForumThread: !isResourceExcluded(exclusions, 'forum.threads.create'),
      canReplyForumThread: !isResourceExcluded(exclusions, 'forum.threads.reply'),
    };
  }

  await assertMobileDestinationEnabled(db, tenantId, 'member_groups', session);

  return {
    tenantId,
    memberId: null,
    roleId: null,
    email: typeof user.email === 'string' ? user.email.trim() : null,
    firstName: user.first_name || '',
    lastName: user.last_name || '',
    isTenantUser: true,
    exclusions: [],
    canCreateForumThread: false,
    canReplyForumThread: false,
  };
}

export function sendMemberGroupsError(res, error) {
  const status = [400, 401, 403, 404, 409].includes(error?.status) ? error.status : 503;
  return res.status(status).json({
    error: status === 503
      ? 'Member groups information could not be verified. Please retry.'
      : error.message,
    code: status === 503
      ? MEMBER_GROUPS_ERROR_CODES.UNAVAILABLE
      : (error.code || MEMBER_GROUPS_ERROR_CODES.UNAVAILABLE),
  });
}
