import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import { MOBILE_ABOUT_ME_FEATURE, MOBILE_ABOUT_ME_DENIED } from './mobileAccess.js';
import { assertMobileDestinationEnabled, MOBILE_DESTINATION_DISABLED } from './mobileNavigation.js';
import { resolveLinkedMemberForTenantUser } from './mobileMemberGroupsAccess.js';

export const ABOUT_ME_ERROR_CODES = {
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  ACCESS_FORBIDDEN: MOBILE_ABOUT_ME_DENIED,
  DESTINATION_DISABLED: MOBILE_DESTINATION_DISABLED,
  ACTION_FORBIDDEN: 'ABOUT_ME_ACTION_FORBIDDEN',
  MEMBER_REQUIRED: 'ABOUT_ME_MEMBER_REQUIRED',
  NOT_FOUND: 'ABOUT_ME_NOT_FOUND',
  INVALID_REQUEST: 'ABOUT_ME_INVALID_REQUEST',
  INVALID_PASSWORD: 'ABOUT_ME_INVALID_PASSWORD',
  UNAVAILABLE: 'ABOUT_ME_UNAVAILABLE',
};

export function mobileAboutMeHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

export function aboutMeError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

export function aboutMeUnavailable(cause) {
  return Object.assign(
    aboutMeError(
      503,
      'Profile information could not be verified. Please retry.',
      ABOUT_ME_ERROR_CODES.UNAVAILABLE,
    ),
    { cause },
  );
}

function buildSectionPermissions(exclusions, { hasMemberRecord, isTenantUser }) {
  const allowed = (featureId) => (isTenantUser ? true : !isResourceExcluded(exclusions, featureId));
  return {
    canEditProfile: hasMemberRecord && allowed('user.about-me.edit-profile'),
    canChangePassword: hasMemberRecord && allowed('user.about-me.change-password'),
    canToggleShowInDirectory: hasMemberRecord && allowed('user.about-me.show-in-directory'),
    canManageCommunicationPreferences: hasMemberRecord && allowed('user.about-me.communication-preferences'),
    canManageAdditionalInfo: hasMemberRecord && allowed('user.about-me.additional-info'),
    canViewEngagementStats: hasMemberRecord && allowed('user.about-me.engagement-stats'),
    canViewEngagementAwards: hasMemberRecord && allowed('user.about-me.engagement-awards'),
    canViewGroups:
      hasMemberRecord
      && allowed('user.about-me.groups')
      && allowed('membership.member-groups'),
    canViewMembershipBadges: hasMemberRecord && allowed('user.about-me.membership-badges'),
    canViewAwards: hasMemberRecord && allowed('user.about-me.awards'),
    canViewBiography: hasMemberRecord && allowed('user.about-me.professional-biography'),
    canEditBiography:
      hasMemberRecord
      && allowed('user.about-me.professional-biography')
      && allowed('user.about-me.edit-profile'),
  };
}

/**
 * Resolve and authorize the authenticated viewer for mobile About Me endpoints.
 * Re-reads session, identity, tenant match, RBAC exclusions, and Mobile Navigation
 * enablement on every request (fail closed).
 */
export async function resolveAboutMeViewer(req, {
  db,
  readSession = getSession,
  readMember = getSessionMember,
  readUser = getSessionTenantUser,
  resolveLinkedMember = resolveLinkedMemberForTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw aboutMeError(401, 'Authentication required', ABOUT_ME_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const member = await readMember(req, session);
  const user = member ? null : await readUser(req, session);
  const identity = member || user;
  if (!identity) {
    throw aboutMeError(401, 'Authentication required', ABOUT_ME_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }

  const tenantId = member
    ? (member.tenant_id || member.organization?.tenant_id || null)
    : (user._sessionTenantId || user.tenant_id || null);
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw aboutMeError(403, 'About Me access denied', ABOUT_ME_ERROR_CODES.ACCESS_FORBIDDEN);
  }

  if (!db) throw aboutMeUnavailable();

  if (member) {
    if (!member.role_id) {
      throw aboutMeError(403, 'About Me access denied', ABOUT_ME_ERROR_CODES.ACCESS_FORBIDDEN);
    }
    const { data: role, error: roleError } = await db
      .from('role')
      .select('id,tenant_id,excluded_features')
      .eq('tenant_id', tenantId)
      .eq('id', member.role_id)
      .maybeSingle();
    if (roleError) throw aboutMeUnavailable(roleError);

    if (
      !role
      || role.id !== member.role_id
      || role.tenant_id !== tenantId
      || (role.excluded_features !== null && !Array.isArray(role.excluded_features))
    ) {
      throw aboutMeError(403, 'About Me access denied', ABOUT_ME_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    const exclusions = [
      ...(role.excluded_features || []),
      ...(Array.isArray(member.member_excluded_features) ? member.member_excluded_features : []),
    ];

    if (isResourceExcluded(exclusions, MOBILE_ABOUT_ME_FEATURE)) {
      throw aboutMeError(403, 'About Me access denied', ABOUT_ME_ERROR_CODES.ACCESS_FORBIDDEN);
    }

    await assertMobileDestinationEnabled(db, tenantId, 'about_me', session);

    return {
      tenantId,
      memberId: member.id,
      roleId: member.role_id,
      email: typeof member.email === 'string' ? member.email.trim() : null,
      firstName: member.first_name || '',
      lastName: member.last_name || '',
      isTenantUser: false,
      exclusions,
      permissions: buildSectionPermissions(exclusions, { hasMemberRecord: true, isTenantUser: false }),
    };
  }

  await assertMobileDestinationEnabled(db, tenantId, 'about_me', session);

  const userEmail = (typeof user.email === 'string' && user.email.trim())
    || (typeof session.data.tenantUserEmail === 'string' && session.data.tenantUserEmail.trim())
    || null;
  let linkedMember = null;
  try {
    linkedMember = await resolveLinkedMember(db, {
      tenantId,
      identityId: session.data.identityId || user.identity_id || null,
      membershipId: session.data.membershipId || null,
      email: userEmail,
    });
  } catch (err) {
    throw aboutMeUnavailable(err);
  }

  const hasMemberRecord = Boolean(linkedMember?.id);
  return {
    tenantId,
    memberId: linkedMember?.id || null,
    roleId: linkedMember?.role_id || null,
    email: userEmail || (typeof linkedMember?.email === 'string' ? linkedMember.email.trim() : null),
    firstName: user.first_name || linkedMember?.first_name || '',
    lastName: user.last_name || linkedMember?.last_name || '',
    isTenantUser: true,
    exclusions: [],
    permissions: buildSectionPermissions([], { hasMemberRecord, isTenantUser: true }),
  };
}

export function sendAboutMeError(res, error) {
  const status = [400, 401, 403, 404, 409].includes(error?.status) ? error.status : 503;
  return res.status(status).json({
    error: status === 503
      ? 'Profile information could not be verified. Please retry.'
      : error.message,
    code: status === 503
      ? ABOUT_ME_ERROR_CODES.UNAVAILABLE
      : (error.code || ABOUT_ME_ERROR_CODES.UNAVAILABLE),
    ...(error?.destination ? { destination: error.destination } : {}),
  });
}
