import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import { MOBILE_BLOGS_FEATURE, MOBILE_BLOGS_DENIED } from './mobileAccess.js';
import { assertMobileDestinationEnabled, MOBILE_DESTINATION_DISABLED } from './mobileNavigation.js';

export const MOBILE_BLOGS_ERROR_CODES = {
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  ACCESS_FORBIDDEN: MOBILE_BLOGS_DENIED,
  DESTINATION_DISABLED: MOBILE_DESTINATION_DISABLED,
  NOT_FOUND: 'MOBILE_BLOGS_NOT_FOUND',
  INVALID_REQUEST: 'MOBILE_BLOGS_INVALID_REQUEST',
  UNAVAILABLE: 'MOBILE_BLOGS_UNAVAILABLE',
};

export function mobileBlogsHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

export function mobileBlogsError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

export function mobileBlogsUnavailable(cause) {
  return Object.assign(
    mobileBlogsError(
      503,
      'Blogs could not be verified. Please retry.',
      MOBILE_BLOGS_ERROR_CODES.UNAVAILABLE,
    ),
    { cause },
  );
}

/**
 * Resolve and authorize the authenticated viewer for read-only mobile Blogs endpoints.
 * Re-reads session, identity, tenant match, RBAC exclusions (`content.articles`),
 * and Mobile App Navigation enablement (`blogs`) on every request (fail closed).
 */
export async function resolveMobileBlogsViewer(req, {
  db,
  readSession = getSession,
  readMember = getSessionMember,
  readUser = getSessionTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw mobileBlogsError(401, 'Authentication required', MOBILE_BLOGS_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const member = await readMember(req, session);
  const user = member ? null : await readUser(req, session);
  const identity = member || user;
  if (!identity) {
    throw mobileBlogsError(401, 'Authentication required', MOBILE_BLOGS_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const tenantId = member
    ? (member.tenant_id || member.organization?.tenant_id || null)
    : (user._sessionTenantId || user.tenant_id || null);
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw mobileBlogsError(403, 'Blogs access denied', MOBILE_BLOGS_ERROR_CODES.ACCESS_FORBIDDEN);
  }

  if (!db) throw mobileBlogsUnavailable();

  if (member) {
    if (!member.role_id) {
      throw mobileBlogsError(403, 'Blogs access denied', MOBILE_BLOGS_ERROR_CODES.ACCESS_FORBIDDEN);
    }
    const { data: role, error: roleError } = await db
      .from('role')
      .select('id,tenant_id,excluded_features,is_admin')
      .eq('tenant_id', tenantId)
      .eq('id', member.role_id)
      .maybeSingle();
    if (roleError) throw mobileBlogsUnavailable(roleError);

    if (
      !role
      || role.id !== member.role_id
      || role.tenant_id !== tenantId
      || (role.excluded_features !== null && !Array.isArray(role.excluded_features))
    ) {
      throw mobileBlogsError(403, 'Blogs access denied', MOBILE_BLOGS_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    const exclusions = [
      ...(role.excluded_features || []),
      ...(Array.isArray(member.member_excluded_features) ? member.member_excluded_features : []),
    ];

    if (isResourceExcluded(exclusions, MOBILE_BLOGS_FEATURE)) {
      throw mobileBlogsError(403, 'Blogs access denied', MOBILE_BLOGS_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    await assertMobileDestinationEnabled(db, tenantId, 'blogs', session);

    return {
      tenantId,
      userId: String(member.id),
      memberId: member.id,
      roleId: member.role_id,
      isPrivileged: role.is_admin === true,
      isTenantUser: false,
    };
  }

  await assertMobileDestinationEnabled(db, tenantId, 'blogs', session);

  return {
    tenantId,
    userId: String(user.id || session.data.tenantUserId || ''),
    memberId: null,
    roleId: null,
    isPrivileged: true,
    isTenantUser: true,
  };
}

export function sendMobileBlogsError(res, error) {
  const status = [400, 401, 403, 404].includes(error?.status) ? error.status : 503;
  return res.status(status).json({
    error: status === 503
      ? 'Blogs could not be verified. Please retry.'
      : error.message,
    code: status === 503
      ? MOBILE_BLOGS_ERROR_CODES.UNAVAILABLE
      : (error.code || MOBILE_BLOGS_ERROR_CODES.UNAVAILABLE),
    ...(error?.destination ? { destination: error.destination } : {}),
  });
}
