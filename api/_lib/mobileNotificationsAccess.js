import { createHash } from 'node:crypto';
import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import {
  MOBILE_NEWS_FEATURE,
  MOBILE_BLOGS_FEATURE,
  MOBILE_RESOURCES_FEATURE,
  MOBILE_JOB_BOARD_FEATURE,
  MOBILE_INBOX_FEATURE,
  MOBILE_MEMBER_GROUPS_FEATURE,
  MOBILE_LEARNING_CATALOGUE_FEATURE,
  MOBILE_LEARNING_MY_LEARNING_FEATURE,
} from './mobileAccess.js';
import {
  readTenantMobileNavigationRow,
  mergeTenantNavigationConfig,
  isMobileDestinationEnabledInConfig,
} from './mobileNavigation.js';
import { resolveLinkedMemberForTenantUser } from './mobileLinkedMember.js';

export const MOBILE_NOTIFICATIONS_ERROR_CODES = Object.freeze({
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  ACCESS_FORBIDDEN: 'MOBILE_NOTIFICATIONS_FORBIDDEN',
  INVALID_REQUEST: 'MOBILE_NOTIFICATIONS_INVALID_REQUEST',
  INVALID_DEVICE: 'INVALID_DEVICE',
  INVALID_REVISION: 'INVALID_REVISION',
  CONFLICT: 'MOBILE_NOTIFICATIONS_CONFLICT',
  NOT_READY: 'MOBILE_NOTIFICATIONS_NOT_READY',
  PUSH_NOT_READY: 'PUSH_NOT_READY',
  UNAVAILABLE: 'MOBILE_NOTIFICATIONS_UNAVAILABLE',
});

export const PUSH_TOPICS = Object.freeze([
  'eventAnnouncements',
  'inbox',
  'news',
  'blogs',
  'jobs',
  'resources',
  'forums',
  'learning',
]);

export function mobileNotificationsHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

export function mobileNotificationsError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

export function mobileNotificationsUnavailable(cause) {
  return Object.assign(
    mobileNotificationsError(
      503,
      'Notification settings are temporarily unavailable. Please retry.',
      MOBILE_NOTIFICATIONS_ERROR_CODES.UNAVAILABLE,
    ),
    { cause },
  );
}

export function hashSessionId(sid) {
  return createHash('sha256').update(String(sid || '')).digest('hex');
}

/**
 * Resolve any authenticated mobile user (member or unified-identity tenant_user)
 * along with their linked member record (if any) and which notification topics
 * are available to them under live RBAC + Mobile App Navigation settings.
 */
export async function resolveMobileNotificationsViewer(req, {
  db,
  readSession = getSession,
  readMember = getSessionMember,
  readUser = getSessionTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw mobileNotificationsError(
      401,
      'Authentication required',
      MOBILE_NOTIFICATIONS_ERROR_CODES.AUTHENTICATION_REQUIRED,
    );
  }

  const member = await readMember(req, session);
  const user = member ? null : await readUser(req, session);
  const identity = member || user;
  if (!identity) {
    throw mobileNotificationsError(
      401,
      'Authentication required',
      MOBILE_NOTIFICATIONS_ERROR_CODES.AUTHENTICATION_REQUIRED,
    );
  }

  const tenantId = member
    ? (member.tenant_id || member.organization?.tenant_id || null)
    : (user._sessionTenantId || user.tenant_id || null);
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw mobileNotificationsError(
      403,
      'Invalid workspace context',
      MOBILE_NOTIFICATIONS_ERROR_CODES.ACCESS_FORBIDDEN,
    );
  }

  if (!db) throw mobileNotificationsUnavailable();

  const navRow = await readTenantMobileNavigationRow(db, tenantId);
  const navConfig = mergeTenantNavigationConfig(navRow);
  const isNavEnabled = (key) => isMobileDestinationEnabledInConfig(navConfig, key);

  let userId;
  let memberId = null;
  let email = null;
  let roleId = null;
  let isPrivileged = false;
  let isTenantUser = false;
  let availableTopics;

  if (member) {
    userId = String(member.id);
    memberId = member.id;
    email = typeof member.email === 'string' && member.email.trim() ? member.email.trim() : null;
    roleId = member.role_id || null;

    let roleExclusions = [];
    if (member.role_id) {
      const { data: role, error: roleError } = await db
        .from('role')
        .select('id,tenant_id,excluded_features,is_admin')
        .eq('tenant_id', tenantId)
        .eq('id', member.role_id)
        .maybeSingle();
      if (roleError) throw mobileNotificationsUnavailable(roleError);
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

    availableTopics = {
      eventAnnouncements: hasRole && !isResourceExcluded(exclusions, 'events.my-tickets') && isNavEnabled('announcements'),
      inbox: hasRole && !isResourceExcluded(exclusions, MOBILE_INBOX_FEATURE) && isNavEnabled('inbox'),
      news: hasRole && !isResourceExcluded(exclusions, MOBILE_NEWS_FEATURE) && isNavEnabled('news'),
      blogs: hasRole && !isResourceExcluded(exclusions, MOBILE_BLOGS_FEATURE) && isNavEnabled('blogs'),
      jobs: hasRole && !isResourceExcluded(exclusions, MOBILE_JOB_BOARD_FEATURE) && isNavEnabled('job_board'),
      resources: hasRole && !isResourceExcluded(exclusions, MOBILE_RESOURCES_FEATURE) && isNavEnabled('resources'),
      forums: hasRole && !isResourceExcluded(exclusions, MOBILE_MEMBER_GROUPS_FEATURE) && isNavEnabled('member_groups'),
      learning: hasRole
        && (!isResourceExcluded(exclusions, MOBILE_LEARNING_CATALOGUE_FEATURE)
          || !isResourceExcluded(exclusions, MOBILE_LEARNING_MY_LEARNING_FEATURE))
        && isNavEnabled('learning'),
    };
  } else {
    isTenantUser = true;
    isPrivileged = true;
    userId = String(session.data.tenantUserId || user.id || '');
    const userEmail = (typeof user.email === 'string' && user.email.trim())
      || (typeof session.data.tenantUserEmail === 'string' && session.data.tenantUserEmail.trim())
      || null;
    email = userEmail;

    const linkedMember = await resolveLinkedMemberForTenantUser(db, {
      tenantId,
      identityId: session.data.identityId || user.identity_id || null,
      membershipId: session.data.membershipId || null,
      email: userEmail,
    }).catch((err) => {
      throw mobileNotificationsUnavailable(err);
    });

    if (linkedMember?.id) {
      memberId = linkedMember.id;
      roleId = linkedMember.role_id || null;
      if (typeof linkedMember.email === 'string' && linkedMember.email.trim()) {
        email = linkedMember.email.trim();
      }
    }

    availableTopics = {
      eventAnnouncements: isNavEnabled('announcements'),
      inbox: Boolean(memberId) && isNavEnabled('inbox'),
      news: isNavEnabled('news'),
      blogs: isNavEnabled('blogs'),
      jobs: isNavEnabled('job_board'),
      resources: isNavEnabled('resources'),
      forums: isNavEnabled('member_groups'),
      learning: Boolean(memberId) && isNavEnabled('learning'),
    };
  }

  return {
    tenantId,
    userId,
    memberId,
    email,
    roleId,
    isPrivileged,
    isTenantUser,
    session,
    availableTopics,
  };
}

export function sendMobileNotificationsError(res, error) {
  const status = [400, 401, 403, 404, 405, 409, 415, 503].includes(error?.status) ? error.status : 503;
  return res.status(status).json({
    error: status === 503
      ? (error?.message || 'Notification settings are temporarily unavailable. Please retry.')
      : error.message,
    code: error?.code || MOBILE_NOTIFICATIONS_ERROR_CODES.UNAVAILABLE,
  });
}
