import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import { MOBILE_NEWS_FEATURE, MOBILE_NEWS_DENIED } from './mobileAccess.js';
import { assertMobileDestinationEnabled, MOBILE_DESTINATION_DISABLED } from './mobileNavigation.js';

export const MOBILE_NEWS_ERROR_CODES = {
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  ACCESS_FORBIDDEN: MOBILE_NEWS_DENIED,
  DESTINATION_DISABLED: MOBILE_DESTINATION_DISABLED,
  NOT_FOUND: 'MOBILE_NEWS_NOT_FOUND',
  INVALID_REQUEST: 'MOBILE_NEWS_INVALID_REQUEST',
  UNAVAILABLE: 'MOBILE_NEWS_UNAVAILABLE',
};

export function mobileNewsHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

export function mobileNewsError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

export function mobileNewsUnavailable(cause) {
  return Object.assign(
    mobileNewsError(
      503,
      'News could not be verified. Please retry.',
      MOBILE_NEWS_ERROR_CODES.UNAVAILABLE,
    ),
    { cause },
  );
}

/**
 * Resolve and authorize the authenticated viewer for read-only mobile News endpoints.
 * Re-reads session, identity, tenant match, RBAC exclusions (`content.news`),
 * and Mobile App Navigation enablement (`news`) on every request (fail closed).
 */
export async function resolveMobileNewsViewer(req, {
  db,
  readSession = getSession,
  readMember = getSessionMember,
  readUser = getSessionTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw mobileNewsError(401, 'Authentication required', MOBILE_NEWS_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const member = await readMember(req, session);
  const user = member ? null : await readUser(req, session);
  const identity = member || user;
  if (!identity) {
    throw mobileNewsError(401, 'Authentication required', MOBILE_NEWS_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const tenantId = member
    ? (member.tenant_id || member.organization?.tenant_id || null)
    : (user._sessionTenantId || user.tenant_id || null);
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw mobileNewsError(403, 'News access denied', MOBILE_NEWS_ERROR_CODES.ACCESS_FORBIDDEN);
  }

  if (!db) throw mobileNewsUnavailable();

  if (member) {
    if (!member.role_id) {
      throw mobileNewsError(403, 'News access denied', MOBILE_NEWS_ERROR_CODES.ACCESS_FORBIDDEN);
    }
    const { data: role, error: roleError } = await db
      .from('role')
      .select('id,tenant_id,excluded_features,is_admin')
      .eq('tenant_id', tenantId)
      .eq('id', member.role_id)
      .maybeSingle();
    if (roleError) throw mobileNewsUnavailable(roleError);

    if (
      !role
      || role.id !== member.role_id
      || role.tenant_id !== tenantId
      || (role.excluded_features !== null && !Array.isArray(role.excluded_features))
    ) {
      throw mobileNewsError(403, 'News access denied', MOBILE_NEWS_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    const exclusions = [
      ...(role.excluded_features || []),
      ...(Array.isArray(member.member_excluded_features) ? member.member_excluded_features : []),
    ];

    if (isResourceExcluded(exclusions, MOBILE_NEWS_FEATURE)) {
      throw mobileNewsError(403, 'News access denied', MOBILE_NEWS_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    await assertMobileDestinationEnabled(db, tenantId, 'news', session);

    return {
      tenantId,
      userId: String(member.id),
      memberId: member.id,
      roleId: member.role_id,
      isPrivileged: role.is_admin === true,
      isTenantUser: false,
    };
  }

  await assertMobileDestinationEnabled(db, tenantId, 'news', session);

  return {
    tenantId,
    userId: String(user.id || session.data.tenantUserId || ''),
    memberId: null,
    roleId: null,
    isPrivileged: true,
    isTenantUser: true,
  };
}

export function sendMobileNewsError(res, error) {
  const status = [400, 401, 403, 404].includes(error?.status) ? error.status : 503;
  return res.status(status).json({
    error: status === 503
      ? 'News could not be verified. Please retry.'
      : error.message,
    code: status === 503
      ? MOBILE_NEWS_ERROR_CODES.UNAVAILABLE
      : (error.code || MOBILE_NEWS_ERROR_CODES.UNAVAILABLE),
    ...(error?.destination ? { destination: error.destination } : {}),
  });
}
