import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import {
  MOBILE_ORG_DIRECTORY_FEATURE,
  MOBILE_MEMBER_DIRECTORY_FEATURE,
  MOBILE_MEMBER_DIRECTORY_BIO_FEATURE,
  MOBILE_DIRECTORIES_DENIED,
} from './mobileAccess.js';
import { assertMobileDestinationEnabled, MOBILE_DESTINATION_DISABLED } from './mobileNavigation.js';

export const MOBILE_DIRECTORIES_ERROR_CODES = {
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  ACCESS_FORBIDDEN: MOBILE_DIRECTORIES_DENIED,
  DESTINATION_DISABLED: MOBILE_DESTINATION_DISABLED,
  NOT_FOUND: 'MOBILE_DIRECTORIES_NOT_FOUND',
  INVALID_REQUEST: 'MOBILE_DIRECTORIES_INVALID_REQUEST',
  CONFLICT: 'MOBILE_DIRECTORIES_CONFLICT',
  UNAVAILABLE: 'MOBILE_DIRECTORIES_UNAVAILABLE',
};

export function mobileDirectoriesHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

export function mobileDirectoriesError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

export function mobileDirectoriesUnavailable(cause) {
  return Object.assign(
    mobileDirectoriesError(
      503,
      'Directories could not be verified. Please retry.',
      MOBILE_DIRECTORIES_ERROR_CODES.UNAVAILABLE,
    ),
    { cause },
  );
}

/**
 * Resolve and authorize the authenticated viewer for read-only mobile Directories endpoints.
 * Re-reads session, identity, tenant match, role exclusions, and Mobile App Navigation
 * enablement (`directories`) on every request (fail closed).
 */
export async function resolveMobileDirectoriesViewer(req, {
  db,
  readSession = getSession,
  readMember = getSessionMember,
  readUser = getSessionTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw mobileDirectoriesError(401, 'Authentication required', MOBILE_DIRECTORIES_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const member = await readMember(req, session);
  const user = member ? null : await readUser(req, session);
  const identity = member || user;
  if (!identity) {
    throw mobileDirectoriesError(401, 'Authentication required', MOBILE_DIRECTORIES_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const tenantId = member
    ? (member.tenant_id || member.organization?.tenant_id || null)
    : (user._sessionTenantId || user.tenant_id || null);
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw mobileDirectoriesError(403, 'Directory access denied', MOBILE_DIRECTORIES_ERROR_CODES.ACCESS_FORBIDDEN);
  }

  if (!db) throw mobileDirectoriesUnavailable();

  if (member) {
    if (!member.role_id) {
      throw mobileDirectoriesError(403, 'Directory access denied', MOBILE_DIRECTORIES_ERROR_CODES.ACCESS_FORBIDDEN);
    }
    const [{ data: role, error: roleError }] = await Promise.all([
      db
        .from('role')
        .select('id,tenant_id,excluded_features,is_admin')
        .eq('tenant_id', tenantId)
        .eq('id', member.role_id)
        .maybeSingle(),
      assertMobileDestinationEnabled(db, tenantId, 'directories', session),
    ]);
    if (roleError) throw mobileDirectoriesUnavailable(roleError);

    if (
      !role
      || role.id !== member.role_id
      || role.tenant_id !== tenantId
      || (role.excluded_features !== null && !Array.isArray(role.excluded_features))
    ) {
      throw mobileDirectoriesError(403, 'Directory access denied', MOBILE_DIRECTORIES_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    const exclusions = [
      ...(role.excluded_features || []),
      ...(Array.isArray(member.member_excluded_features) ? member.member_excluded_features : []),
    ];

    const canAccessOrgDirectory = !isResourceExcluded(exclusions, MOBILE_ORG_DIRECTORY_FEATURE);
    const canAccessMemberDirectory = !isResourceExcluded(exclusions, MOBILE_MEMBER_DIRECTORY_FEATURE);
    const canViewBiography = !isResourceExcluded(exclusions, MOBILE_MEMBER_DIRECTORY_BIO_FEATURE);
    const organizationId = member.organization_id || member.organization?.id || null;

    return {
      tenantId,
      userId: String(member.id),
      memberId: member.id,
      organizationId,
      email: typeof member.email === 'string' ? member.email.trim() : null,
      roleId: member.role_id,
      isPrivileged: role.is_admin === true,
      isTenantUser: false,
      canAccessOrgDirectory,
      canAccessMemberDirectory,
      canViewBiography,
      context: {
        isAuthenticated: true,
        tenantId,
        tenantMismatch: false,
        tenantUserId: null,
        memberId: member.id,
        roleId: member.role_id,
        organizationId,
        memberExcludedFeatures: Array.isArray(member.member_excluded_features) ? member.member_excluded_features : [],
      },
    };
  }

  await assertMobileDestinationEnabled(db, tenantId, 'directories', session);

  const tenantUserId = String(user.id || session.data.tenantUserId || '');
  return {
    tenantId,
    userId: tenantUserId,
    memberId: null,
    organizationId: null,
    email: typeof user.email === 'string' ? user.email.trim() : null,
    roleId: null,
    isPrivileged: true,
    isTenantUser: true,
    canAccessOrgDirectory: true,
    canAccessMemberDirectory: true,
    canViewBiography: true,
    context: {
      isAuthenticated: true,
      tenantId,
      tenantMismatch: false,
      tenantUserId,
      memberId: null,
      roleId: null,
      organizationId: null,
      memberExcludedFeatures: [],
    },
  };
}

export function sendMobileDirectoriesError(res, error) {
  const status = [400, 401, 403, 404, 409].includes(error?.status) ? error.status : 503;
  return res.status(status).json({
    error: status === 503
      ? 'Directories could not be verified. Please retry.'
      : error.message,
    code: status === 503
      ? MOBILE_DIRECTORIES_ERROR_CODES.UNAVAILABLE
      : (error.code || MOBILE_DIRECTORIES_ERROR_CODES.UNAVAILABLE),
    ...(error?.destination ? { destination: error.destination } : {}),
  });
}
