import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import {
  MOBILE_DESTINATION_DISABLED,
  MOBILE_LEARNING_CATALOGUE_FEATURE,
  MOBILE_LEARNING_MY_LEARNING_FEATURE,
  MOBILE_LEARNING_DENIED,
} from './mobileAccess.js';
import {
  readTenantMobileNavigationRow,
  mergeTenantNavigationConfig,
  isMobileDestinationEnabledInConfig,
} from './mobileNavigation.js';
import { resolveLinkedMemberForTenantUser } from './mobileLinkedMember.js';

export const MOBILE_LEARNING_ERROR_CODES = Object.freeze({
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  ACCESS_FORBIDDEN: MOBILE_LEARNING_DENIED,
  DESTINATION_DISABLED: MOBILE_DESTINATION_DISABLED,
  MEMBER_REQUIRED: 'MOBILE_LEARNING_MEMBER_REQUIRED',
  INVALID_REQUEST: 'MOBILE_LEARNING_INVALID_REQUEST',
  NOT_FOUND: 'MOBILE_LEARNING_NOT_FOUND',
  CONFLICT: 'MOBILE_LEARNING_CONFLICT',
  UNAVAILABLE: 'MOBILE_LEARNING_UNAVAILABLE',
});

export function mobileLearningHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

export function mobileLearningError(status, message, code, details = undefined) {
  const err = Object.assign(new Error(message), { status, code });
  if (details !== undefined) err.details = details;
  return err;
}

export function mobileLearningUnavailable(cause) {
  return Object.assign(
    mobileLearningError(
      503,
      'Learning is temporarily unavailable. Please retry.',
      MOBILE_LEARNING_ERROR_CODES.UNAVAILABLE,
    ),
    { cause },
  );
}

export function sendMobileLearningError(res, error) {
  const status = Number.isInteger(error?.status) ? error.status : 500;
  const code = error?.code || (status === 503
    ? MOBILE_LEARNING_ERROR_CODES.UNAVAILABLE
    : 'MOBILE_LEARNING_ERROR');
  const message = status >= 500 && !error?.status
    ? 'Learning is temporarily unavailable. Please retry.'
    : (error?.message || 'Request failed');
  const body = { error: message, code };
  if (error?.details !== undefined) body.details = error.details;
  return res.status(status).json(body);
}

/**
 * Resolve an authenticated mobile LMS learner viewer (standard member or
 * unified-identity tenant_user with automatic linked-member resolution),
 * enforcing Mobile App Navigation + live RBAC gates.
 */
export async function resolveMobileLearningViewer(req, {
  db,
  readSession = getSession,
  readMember = getSessionMember,
  readUser = getSessionTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw mobileLearningError(
      401,
      'Authentication required',
      MOBILE_LEARNING_ERROR_CODES.AUTHENTICATION_REQUIRED,
    );
  }

  const member = await readMember(req, session);
  const user = member ? null : await readUser(req, session);
  const identity = member || user;
  if (!identity) {
    throw mobileLearningError(
      401,
      'Authentication required',
      MOBILE_LEARNING_ERROR_CODES.AUTHENTICATION_REQUIRED,
    );
  }

  const tenantId = member
    ? (member.tenant_id || member.organization?.tenant_id || null)
    : (user._sessionTenantId || user.tenant_id || null);
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw mobileLearningError(
      403,
      'Invalid workspace context',
      MOBILE_LEARNING_ERROR_CODES.ACCESS_FORBIDDEN,
    );
  }

  if (!db) throw mobileLearningUnavailable();

  const { row: navRow } = await readTenantMobileNavigationRow(db, tenantId);
  const navConfig = mergeTenantNavigationConfig(navRow);
  if (!isMobileDestinationEnabledInConfig(navConfig, 'learning')) {
    throw mobileLearningError(
      403,
      'Learning is not enabled in the mobile app for this organisation.',
      MOBILE_LEARNING_ERROR_CODES.DESTINATION_DISABLED,
    );
  }

  let userId;
  let memberId = null;
  let email = null;
  let displayName = '';
  let roleId = null;
  let isPrivileged = false;
  let isTenantUser = false;
  let canAccessCatalogue = false;
  let canAccessMyLearning = false;

  if (member) {
    userId = String(member.id);
    memberId = member.id;
    email = typeof member.email === 'string' && member.email.trim() ? member.email.trim() : null;
    displayName = [member.first_name, member.last_name].filter(Boolean).join(' ').trim() || email || '';
    roleId = member.role_id || null;

    let roleExclusions = [];
    if (member.role_id) {
      const { data: role, error: roleError } = await db
        .from('role')
        .select('id,tenant_id,excluded_features,is_admin')
        .eq('tenant_id', tenantId)
        .eq('id', member.role_id)
        .maybeSingle();
      if (roleError) throw mobileLearningUnavailable(roleError);
      if (role && role.id === member.role_id && role.tenant_id === tenantId) {
        isPrivileged = role.is_admin === true;
        roleExclusions = Array.isArray(role.excluded_features) ? role.excluded_features : [];
      }
    }

    const exclusions = [
      ...roleExclusions,
      ...(Array.isArray(member.member_excluded_features) ? member.member_excluded_features : []),
    ];
    const hasRole = Boolean(member.role_id);

    canAccessCatalogue = hasRole && !isResourceExcluded(exclusions, MOBILE_LEARNING_CATALOGUE_FEATURE);
    canAccessMyLearning = hasRole && !isResourceExcluded(exclusions, MOBILE_LEARNING_MY_LEARNING_FEATURE);
  } else {
    isTenantUser = true;
    isPrivileged = true;
    userId = String(session.data.tenantUserId || user.id || '');
    const userEmail = (typeof user.email === 'string' && user.email.trim())
      || (typeof session.data.tenantUserEmail === 'string' && session.data.tenantUserEmail.trim())
      || null;
    email = userEmail;
    displayName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || userEmail || 'Staff';

    const linkedMember = await resolveLinkedMemberForTenantUser(db, {
      tenantId,
      identityId: session.data.identityId || user.identity_id || null,
      membershipId: session.data.membershipId || null,
      email: userEmail,
    }).catch((err) => {
      throw mobileLearningUnavailable(err);
    });

    if (linkedMember?.id) {
      memberId = linkedMember.id;
      roleId = linkedMember.role_id || null;
      if (typeof linkedMember.email === 'string' && linkedMember.email.trim()) {
        email = linkedMember.email.trim();
      }
      const linkedName = [linkedMember.first_name, linkedMember.last_name].filter(Boolean).join(' ').trim();
      if (linkedName) displayName = linkedName;
    }

    canAccessCatalogue = true;
    canAccessMyLearning = Boolean(memberId);
  }

  if (!canAccessCatalogue && !canAccessMyLearning) {
    throw mobileLearningError(
      403,
      'You do not have permission to access Learning.',
      MOBILE_LEARNING_ERROR_CODES.ACCESS_FORBIDDEN,
    );
  }

  const actor = memberId
    ? { kind: 'member', id: String(memberId), name: displayName || 'Learner' }
    : { kind: 'tenant_user', id: userId, name: displayName || 'Staff' };

  return {
    tenantId,
    userId,
    memberId,
    email,
    displayName,
    roleId,
    isPrivileged,
    isTenantUser,
    canAccessCatalogue,
    canAccessMyLearning,
    actor,
    session,
  };
}
