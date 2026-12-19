import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import { MOBILE_EVENTS_FEATURE, MOBILE_EVENTS_DENIED } from './mobileAccess.js';
import { assertMobileDestinationEnabled, MOBILE_DESTINATION_DISABLED } from './mobileNavigation.js';
import { resolveLinkedMemberForTenantUser } from './mobileLinkedMember.js';
import { getMemberGroupIdsForMember } from './ticketAccess.js';
import { loadTicketOrganizationTypes } from './ticketOrganizationType.js';

export const MOBILE_EVENTS_ERROR_CODES = Object.freeze({
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  ACCESS_FORBIDDEN: MOBILE_EVENTS_DENIED,
  DESTINATION_DISABLED: MOBILE_DESTINATION_DISABLED,
  NOT_FOUND: 'MOBILE_EVENTS_NOT_FOUND',
  INVALID_REQUEST: 'MOBILE_EVENTS_INVALID_REQUEST',
  UNAVAILABLE: 'MOBILE_EVENTS_UNAVAILABLE',
});

export function mobileEventsHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

export function mobileEventsError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

export function mobileEventsUnavailable(cause) {
  return Object.assign(
    mobileEventsError(
      503,
      'Events could not be verified. Please retry.',
      MOBILE_EVENTS_ERROR_CODES.UNAVAILABLE,
    ),
    { cause },
  );
}

/**
 * Resolve and authorize the authenticated mobile viewer for Events discovery & registration context.
 * Supports both member sessions and unified-identity tenant_user sessions (with linked member resolution).
 */
export async function resolveMobileEventsViewer(req, {
  db,
  readSession = getSession,
  readMember = getSessionMember,
  readUser = getSessionTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw mobileEventsError(401, 'Authentication required', MOBILE_EVENTS_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const member = await readMember(req, session);
  const user = member ? null : await readUser(req, session);
  const identity = member || user;
  if (!identity) {
    throw mobileEventsError(401, 'Authentication required', MOBILE_EVENTS_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const tenantId = member
    ? (member.tenant_id || member.organization?.tenant_id || null)
    : (user._sessionTenantId || user.tenant_id || null);
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw mobileEventsError(403, 'Events access denied', MOBILE_EVENTS_ERROR_CODES.ACCESS_FORBIDDEN);
  }

  if (!db) throw mobileEventsUnavailable();

  let userId;
  let memberId = null;
  let memberRecord = null;
  let email = null;
  let roleId = null;
  let isPrivileged = false;
  let isTenantUser = false;

  if (member) {
    userId = String(member.id);
    memberId = member.id;
    memberRecord = member;
    email = typeof member.email === 'string' && member.email.trim() ? member.email.trim().toLowerCase() : null;
    roleId = member.role_id || null;

    if (member.role_id) {
      const { data: role, error: roleError } = await db
        .from('role')
        .select('id,tenant_id,excluded_features,is_admin')
        .eq('tenant_id', tenantId)
        .eq('id', member.role_id)
        .maybeSingle();
      if (roleError) throw mobileEventsUnavailable(roleError);
      if (
        !role
        || role.id !== member.role_id
        || role.tenant_id !== tenantId
        || (role.excluded_features !== null && !Array.isArray(role.excluded_features))
      ) {
        throw mobileEventsError(403, 'Events access denied', MOBILE_EVENTS_ERROR_CODES.ACCESS_FORBIDDEN);
      }
      isPrivileged = role.is_admin === true;
      const exclusions = [
        ...(role.excluded_features || []),
        ...(Array.isArray(member.member_excluded_features) ? member.member_excluded_features : []),
      ];
      if (isResourceExcluded(exclusions, MOBILE_EVENTS_FEATURE)) {
        throw mobileEventsError(403, 'Events access denied', MOBILE_EVENTS_ERROR_CODES.ACCESS_FORBIDDEN);
      }
    } else {
      throw mobileEventsError(403, 'Events access denied', MOBILE_EVENTS_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    await assertMobileDestinationEnabled(db, tenantId, 'events', session);
  } else {
    isTenantUser = true;
    isPrivileged = true;
    userId = String(user.id || session.data.tenantUserId || '');
    const userEmail = (typeof user.email === 'string' && user.email.trim())
      || (typeof session.data.tenantUserEmail === 'string' && session.data.tenantUserEmail.trim())
      || null;
    email = userEmail ? userEmail.toLowerCase() : null;

    const [, linkedMember] = await Promise.all([
      assertMobileDestinationEnabled(db, tenantId, 'events', session),
      resolveLinkedMemberForTenantUser(db, {
        tenantId,
        identityId: session.data.identityId || user.identity_id || null,
        membershipId: session.data.membershipId || null,
        email: userEmail,
      }).catch(() => null),
    ]);

    if (linkedMember?.id) {
      memberId = linkedMember.id;
      memberRecord = linkedMember;
      roleId = linkedMember.role_id || null;
      if (typeof linkedMember.email === 'string' && linkedMember.email.trim()) {
        email = linkedMember.email.trim().toLowerCase();
      }
    }
  }

  const [memberGroupIds, organizationTypes] = await Promise.all([
    memberId ? getMemberGroupIdsForMember(db, memberId).catch(() => []) : Promise.resolve([]),
    memberId ? loadTicketOrganizationTypes(db, tenantId, memberId).catch(() => []) : Promise.resolve([]),
  ]);

  return {
    tenantId,
    userId,
    memberId,
    memberRecord,
    email,
    roleId,
    isPrivileged,
    isTenantUser,
    memberGroupIds: Array.isArray(memberGroupIds) ? memberGroupIds : [],
    organizationTypes: Array.isArray(organizationTypes) ? organizationTypes : [],
    session,
  };
}

export function sendMobileEventsError(res, error) {
  const status = [400, 401, 403, 404, 405].includes(error?.status) ? error.status : 503;
  if (status === 503) {
    console.error('[MobileEvents] 503 error:', error?.cause || error);
  }
  return res.status(status).json({
    error: status === 503
      ? 'Events could not be verified. Please retry.'
      : error.message,
    code: status === 503
      ? MOBILE_EVENTS_ERROR_CODES.UNAVAILABLE
      : (error.code || MOBILE_EVENTS_ERROR_CODES.UNAVAILABLE),
    ...(error?.destination ? { destination: error.destination } : {}),
  });
}
