import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import { MOBILE_JOB_BOARD_FEATURE, MOBILE_JOB_BOARD_DENIED } from './mobileAccess.js';
import { assertMobileDestinationEnabled, MOBILE_DESTINATION_DISABLED } from './mobileNavigation.js';

export const MOBILE_JOB_BOARD_ERROR_CODES = {
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  ACCESS_FORBIDDEN: MOBILE_JOB_BOARD_DENIED,
  DESTINATION_DISABLED: MOBILE_DESTINATION_DISABLED,
  NOT_FOUND: 'MOBILE_JOB_BOARD_NOT_FOUND',
  INVALID_REQUEST: 'MOBILE_JOB_BOARD_INVALID_REQUEST',
  UNAVAILABLE: 'MOBILE_JOB_BOARD_UNAVAILABLE',
};

export function mobileJobBoardHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

export function mobileJobBoardError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

export function mobileJobBoardUnavailable(cause) {
  return Object.assign(
    mobileJobBoardError(
      503,
      'Job Board could not be verified. Please retry.',
      MOBILE_JOB_BOARD_ERROR_CODES.UNAVAILABLE,
    ),
    { cause },
  );
}

/**
 * Resolve and authorize the authenticated viewer for read-only mobile Job Board endpoints.
 * Re-reads session, identity, tenant match, RBAC exclusions (`jobs.job-board`),
 * and Mobile App Navigation enablement (`job_board`) on every request (fail closed).
 */
export async function resolveMobileJobBoardViewer(req, {
  db,
  readSession = getSession,
  readMember = getSessionMember,
  readUser = getSessionTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw mobileJobBoardError(401, 'Authentication required', MOBILE_JOB_BOARD_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const member = await readMember(req, session);
  const user = member ? null : await readUser(req, session);
  const identity = member || user;
  if (!identity) {
    throw mobileJobBoardError(401, 'Authentication required', MOBILE_JOB_BOARD_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const tenantId = member
    ? (member.tenant_id || member.organization?.tenant_id || null)
    : (user._sessionTenantId || user.tenant_id || null);
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw mobileJobBoardError(403, 'Job Board access denied', MOBILE_JOB_BOARD_ERROR_CODES.ACCESS_FORBIDDEN);
  }

  if (!db) throw mobileJobBoardUnavailable();

  if (member) {
    if (!member.role_id) {
      throw mobileJobBoardError(403, 'Job Board access denied', MOBILE_JOB_BOARD_ERROR_CODES.ACCESS_FORBIDDEN);
    }
    const { data: role, error: roleError } = await db
      .from('role')
      .select('id,tenant_id,excluded_features,is_admin')
      .eq('tenant_id', tenantId)
      .eq('id', member.role_id)
      .maybeSingle();
    if (roleError) throw mobileJobBoardUnavailable(roleError);

    if (
      !role
      || role.id !== member.role_id
      || role.tenant_id !== tenantId
      || (role.excluded_features !== null && !Array.isArray(role.excluded_features))
    ) {
      throw mobileJobBoardError(403, 'Job Board access denied', MOBILE_JOB_BOARD_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    const exclusions = [
      ...(role.excluded_features || []),
      ...(Array.isArray(member.member_excluded_features) ? member.member_excluded_features : []),
    ];

    if (isResourceExcluded(exclusions, MOBILE_JOB_BOARD_FEATURE)) {
      throw mobileJobBoardError(403, 'Job Board access denied', MOBILE_JOB_BOARD_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    await assertMobileDestinationEnabled(db, tenantId, 'job_board', session);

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

  await assertMobileDestinationEnabled(db, tenantId, 'job_board', session);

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

export function sendMobileJobBoardError(res, error) {
  const status = [400, 401, 403, 404].includes(error?.status) ? error.status : 503;
  return res.status(status).json({
    error: status === 503
      ? 'Job Board could not be verified. Please retry.'
      : error.message,
    code: status === 503
      ? MOBILE_JOB_BOARD_ERROR_CODES.UNAVAILABLE
      : (error.code || MOBILE_JOB_BOARD_ERROR_CODES.UNAVAILABLE),
    ...(error?.destination ? { destination: error.destination } : {}),
  });
}
