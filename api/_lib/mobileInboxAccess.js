import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import { MOBILE_INBOX_FEATURE, MOBILE_INBOX_DENIED } from './mobileAccess.js';
import { assertMobileDestinationEnabled, MOBILE_DESTINATION_DISABLED } from './mobileNavigation.js';
import { resolveLinkedMemberForTenantUser } from './mobileLinkedMember.js';

export const MOBILE_INBOX_ERROR_CODES = {
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  ACCESS_FORBIDDEN: MOBILE_INBOX_DENIED,
  DESTINATION_DISABLED: MOBILE_DESTINATION_DISABLED,
  NOT_FOUND: 'MOBILE_INBOX_NOT_FOUND',
  FOLDER_NOT_FOUND: 'MOBILE_INBOX_FOLDER_NOT_FOUND',
  INVALID_REQUEST: 'MOBILE_INBOX_INVALID_REQUEST',
  UNAVAILABLE: 'MOBILE_INBOX_UNAVAILABLE',
};

export function mobileInboxHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

export function mobileInboxError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

export function mobileInboxUnavailable(cause) {
  return Object.assign(
    mobileInboxError(
      503,
      'Inbox could not be verified. Please retry.',
      MOBILE_INBOX_ERROR_CODES.UNAVAILABLE,
    ),
    { cause },
  );
}

/**
 * Resolve and authorize the authenticated member for mobile Inbox endpoints.
 * Re-reads session, member identity, tenant match, role exclusions (`communication.inbox`),
 * and Mobile App Navigation enablement (`inbox`) on every request (fail closed).
 */
export async function resolveMobileInboxViewer(req, {
  db,
  readSession = getSession,
  readMember = getSessionMember,
  readUser = getSessionTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw mobileInboxError(401, 'Authentication required', MOBILE_INBOX_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const member = await readMember(req, session);
  if (!member) {
    const user = await readUser(req, session);
    if (!user) {
      throw mobileInboxError(401, 'Authentication required', MOBILE_INBOX_ERROR_CODES.AUTHENTICATION_REQUIRED);
    }
    const tenantId = user._sessionTenantId || user.tenant_id || null;
    if (!tenantId || tenantId !== session.data.tenantId) {
      throw mobileInboxError(403, 'Inbox access denied', MOBILE_INBOX_ERROR_CODES.ACCESS_FORBIDDEN);
    }
    if (!db) throw mobileInboxUnavailable();

    const userEmail = (typeof user.email === 'string' && user.email.trim())
      || (typeof session.data.tenantUserEmail === 'string' && session.data.tenantUserEmail.trim())
      || null;

    const resolveLinkedMember = resolveLinkedMemberForTenantUser;
    const [, linkedMember] = await Promise.all([
      assertMobileDestinationEnabled(db, tenantId, 'inbox', session),
      resolveLinkedMember(db, {
        tenantId,
        identityId: session.data.identityId || user.identity_id || null,
        membershipId: session.data.membershipId || null,
        email: userEmail,
      }).catch((err) => {
        throw mobileInboxUnavailable(err);
      }),
    ]);

    if (!linkedMember?.id) {
      throw mobileInboxError(403, 'Member session required to access the inbox.', MOBILE_INBOX_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    const linkedEmail = (typeof linkedMember.email === 'string' && linkedMember.email.trim()) || userEmail;
    return {
      tenantId,
      memberId: linkedMember.id,
      roleId: linkedMember.role_id || null,
      email: linkedEmail,
      isTenantUser: true,
      context: {
        isAuthenticated: true,
        tenantId,
        tenantMismatch: false,
        tenantUserId: String(user.id || session.data.tenantUserId || ''),
        memberId: linkedMember.id,
        roleId: linkedMember.role_id || null,
        memberExcludedFeatures: Array.isArray(linkedMember.member_excluded_features)
          ? linkedMember.member_excluded_features
          : [],
      },
    };
  }

  const tenantId = member.tenant_id || member.organization?.tenant_id || null;
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw mobileInboxError(403, 'Inbox access denied', MOBILE_INBOX_ERROR_CODES.ACCESS_FORBIDDEN);
  }

  if (!db) throw mobileInboxUnavailable();

  const memberExclusions = Array.isArray(member.member_excluded_features) ? member.member_excluded_features : [];

  if (member.role_id) {
    const [{ data: role, error: roleError }] = await Promise.all([
      db
        .from('role')
        .select('id,tenant_id,excluded_features,is_admin')
        .eq('tenant_id', tenantId)
        .eq('id', member.role_id)
        .maybeSingle(),
      assertMobileDestinationEnabled(db, tenantId, 'inbox', session),
    ]);
    if (roleError) throw mobileInboxUnavailable(roleError);

    if (
      !role
      || role.id !== member.role_id
      || role.tenant_id !== tenantId
      || (role.excluded_features !== null && !Array.isArray(role.excluded_features))
    ) {
      throw mobileInboxError(403, 'Inbox access denied', MOBILE_INBOX_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    const exclusions = [...(role.excluded_features || []), ...memberExclusions];
    if (isResourceExcluded(exclusions, MOBILE_INBOX_FEATURE)) {
      throw mobileInboxError(403, 'You do not have access to the inbox.', MOBILE_INBOX_ERROR_CODES.ACCESS_FORBIDDEN);
    }
  } else {
    await assertMobileDestinationEnabled(db, tenantId, 'inbox', session);
    if (isResourceExcluded(memberExclusions, MOBILE_INBOX_FEATURE)) {
      throw mobileInboxError(403, 'You do not have access to the inbox.', MOBILE_INBOX_ERROR_CODES.ACCESS_FORBIDDEN);
    }
  }

  return {
    tenantId,
    memberId: member.id,
    roleId: member.role_id || null,
    email: typeof member.email === 'string' ? member.email.trim() : null,
    context: {
      isAuthenticated: true,
      tenantId,
      tenantMismatch: false,
      tenantUserId: null,
      memberId: member.id,
      roleId: member.role_id || null,
      memberExcludedFeatures: memberExclusions,
    },
  };
}

export function sendMobileInboxError(res, error) {
  const status = [400, 401, 403, 404, 409].includes(error?.status) ? error.status : 503;
  return res.status(status).json({
    error: status === 503
      ? 'Inbox could not be verified. Please retry.'
      : error.message,
    code: status === 503
      ? MOBILE_INBOX_ERROR_CODES.UNAVAILABLE
      : (error.code || MOBILE_INBOX_ERROR_CODES.UNAVAILABLE),
    ...(error?.destination ? { destination: error.destination } : {}),
  });
}
