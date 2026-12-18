import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import { MOBILE_RESOURCES_FEATURE, MOBILE_RESOURCES_DENIED } from './mobileAccess.js';
import { assertMobileDestinationEnabled, MOBILE_DESTINATION_DISABLED } from './mobileNavigation.js';

export const MOBILE_RESOURCES_ERROR_CODES = {
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  ACCESS_FORBIDDEN: MOBILE_RESOURCES_DENIED,
  DESTINATION_DISABLED: MOBILE_DESTINATION_DISABLED,
  NOT_FOUND: 'MOBILE_RESOURCES_NOT_FOUND',
  INVALID_REQUEST: 'MOBILE_RESOURCES_INVALID_REQUEST',
  UNAVAILABLE: 'MOBILE_RESOURCES_UNAVAILABLE',
};

export function mobileResourcesHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

export function mobileResourcesError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

export function mobileResourcesUnavailable(cause) {
  return Object.assign(
    mobileResourcesError(
      503,
      'Resources could not be verified. Please retry.',
      MOBILE_RESOURCES_ERROR_CODES.UNAVAILABLE,
    ),
    { cause },
  );
}

/**
 * Resolve and authorize the authenticated viewer for read-only mobile Resources endpoints.
 * Re-reads session, identity, tenant match, RBAC exclusions (`content.resources`),
 * and Mobile App Navigation enablement (`resources`) on every request (fail closed).
 */
export async function resolveMobileResourcesViewer(req, {
  db,
  readSession = getSession,
  readMember = getSessionMember,
  readUser = getSessionTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw mobileResourcesError(401, 'Authentication required', MOBILE_RESOURCES_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const member = await readMember(req, session);
  const user = member ? null : await readUser(req, session);
  const identity = member || user;
  if (!identity) {
    throw mobileResourcesError(401, 'Authentication required', MOBILE_RESOURCES_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const tenantId = member
    ? (member.tenant_id || member.organization?.tenant_id || null)
    : (user._sessionTenantId || user.tenant_id || null);
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw mobileResourcesError(403, 'Resources access denied', MOBILE_RESOURCES_ERROR_CODES.ACCESS_FORBIDDEN);
  }

  if (!db) throw mobileResourcesUnavailable();

  if (member) {
    if (!member.role_id) {
      throw mobileResourcesError(403, 'Resources access denied', MOBILE_RESOURCES_ERROR_CODES.ACCESS_FORBIDDEN);
    }
    const { data: role, error: roleError } = await db
      .from('role')
      .select('id,tenant_id,excluded_features,is_admin')
      .eq('tenant_id', tenantId)
      .eq('id', member.role_id)
      .maybeSingle();
    if (roleError) throw mobileResourcesUnavailable(roleError);

    if (
      !role
      || role.id !== member.role_id
      || role.tenant_id !== tenantId
      || (role.excluded_features !== null && !Array.isArray(role.excluded_features))
    ) {
      throw mobileResourcesError(403, 'Resources access denied', MOBILE_RESOURCES_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    const exclusions = [
      ...(role.excluded_features || []),
      ...(Array.isArray(member.member_excluded_features) ? member.member_excluded_features : []),
    ];

    if (isResourceExcluded(exclusions, MOBILE_RESOURCES_FEATURE)) {
      throw mobileResourcesError(403, 'Resources access denied', MOBILE_RESOURCES_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    await assertMobileDestinationEnabled(db, tenantId, 'resources', session);

    return {
      tenantId,
      userId: String(member.id),
      memberId: member.id,
      email: typeof member.email === 'string' ? member.email.trim() : null,
      roleId: member.role_id,
      isPrivileged: role.is_admin === true,
      isTenantUser: false,
    };
  }

  await assertMobileDestinationEnabled(db, tenantId, 'resources', session);

  return {
    tenantId,
    userId: String(user.id || session.data.tenantUserId || ''),
    memberId: null,
    email: typeof user.email === 'string' ? user.email.trim() : null,
    roleId: null,
    isPrivileged: true,
    isTenantUser: true,
  };
}

export function sendMobileResourcesError(res, error) {
  const status = [400, 401, 403, 404].includes(error?.status) ? error.status : 503;
  return res.status(status).json({
    error: status === 503
      ? 'Resources could not be verified. Please retry.'
      : error.message,
    code: status === 503
      ? MOBILE_RESOURCES_ERROR_CODES.UNAVAILABLE
      : (error.code || MOBILE_RESOURCES_ERROR_CODES.UNAVAILABLE),
    ...(error?.destination ? { destination: error.destination } : {}),
  });
}
