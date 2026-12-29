import { supabase } from './database.js';
import { packageGate } from './packageGate.js';
import { MOBILE_DESTINATION_FEATURES } from '../../shared/featureCatalogue.js';
import { getSession } from './session.js';
import { getTenantContext } from './tenantContext.js';
import { isResourceExcluded } from './roleVisibility.js';
import { canReadOrganisationDirectory } from './organisationDirectoryPublication.js';
import { resolveLinkedMemberForTenantUser } from './mobileLinkedMember.js';
import {
  MOBILE_DESTINATION_DISABLED,
  readTenantMobileNavigationRow,
  mergeTenantNavigationConfig,
  isMobileDestinationEnabledInConfig,
  checkAnnouncementsModuleReady,
  resolveMobileNavigation,
} from './mobileNavigation.js';

export const MOBILE_CHECKIN_FEATURE = 'events.mobile-checkin-desk';
export const MOBILE_CHECKIN_DENIED = 'MOBILE_CHECKIN_DESK_FORBIDDEN';
export const MOBILE_MEMBER_GROUPS_FEATURE = 'membership.member-group-access';
export const MOBILE_MEMBER_GROUPS_DENIED = 'MEMBER_GROUPS_ACCESS_FORBIDDEN';
export const MOBILE_ABOUT_ME_FEATURE = 'user.about-me';
export const MOBILE_ABOUT_ME_DENIED = 'ABOUT_ME_ACCESS_FORBIDDEN';
export const MOBILE_NEWS_FEATURE = 'content.news';
export const MOBILE_NEWS_DENIED = 'MOBILE_NEWS_ACCESS_FORBIDDEN';
export const MOBILE_BLOGS_FEATURE = 'content.articles';
export const MOBILE_BLOGS_DENIED = 'MOBILE_BLOGS_ACCESS_FORBIDDEN';
export const MOBILE_RESOURCES_FEATURE = 'content.resources';
export const MOBILE_RESOURCES_DENIED = 'MOBILE_RESOURCES_ACCESS_FORBIDDEN';
export const MOBILE_JOB_BOARD_FEATURE = 'jobs.job-board';
export const MOBILE_JOB_BOARD_DENIED = 'MOBILE_JOB_BOARD_ACCESS_FORBIDDEN';
export const MOBILE_ORG_DIRECTORY_FEATURE = 'membership.organisation-directory';
export const MOBILE_MEMBER_DIRECTORY_FEATURE = 'membership.member-directory';
export const MOBILE_MEMBER_DIRECTORY_BIO_FEATURE = 'membership.member-directory.view-biography';
export const MOBILE_DIRECTORIES_DENIED = 'MOBILE_DIRECTORIES_ACCESS_FORBIDDEN';
export const MOBILE_INBOX_FEATURE = 'communication.inbox';
export const MOBILE_INBOX_DENIED = 'MOBILE_INBOX_ACCESS_FORBIDDEN';
export const MOBILE_EVENTS_FEATURE = 'events.browse-events';
export const MOBILE_EVENTS_DENIED = 'MOBILE_EVENTS_ACCESS_FORBIDDEN';
export const MOBILE_LEARNING_CATALOGUE_FEATURE = 'learning.catalogue';
export const MOBILE_LEARNING_MY_LEARNING_FEATURE = 'learning.my-learning';
export const MOBILE_LEARNING_DENIED = 'MOBILE_LEARNING_ACCESS_FORBIDDEN';
export { MOBILE_DESTINATION_DISABLED };

export function mobileAccessHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

function unavailable() {
  return Object.assign(new Error('Mobile access could not be verified'), { status: 503 });
}

async function readOne(query) {
  const { data, error } = await query.maybeSingle();
  if (error) throw unavailable();
  return data;
}

/** No session, role, member exclusion or permission result is cached. */
export async function loadMobileAccess(req, {
  db = supabase, readSession = getSession, readContext = getTenantContext,
  session, context, announcementsReady, env = process.env,
} = {}) {
  session ??= await readSession(req);
  if (!session?.data) throw Object.assign(new Error('Authentication required'), { status: 401 });
  context ??= await readContext(req);
  if (!context?.isAuthenticated) throw Object.assign(new Error('Authentication required'), { status: 401 });
  if (context.tenantMismatch || !context.tenantId ||
      context.tenantId !== session.data.tenantId) {
    throw Object.assign(new Error('Invalid workspace context'), { status: 403 });
  }
  if (!db) throw unavailable();

  // Exclusion-based RBAC otherwise treats an unknown new permission as allowed.
  // Require its installed, active, correctly placed registration before granting.
  const leaf = await readOne(db.from('role_access_item')
    .select('id,item_type,parent_id,is_active').eq('item_key', MOBILE_CHECKIN_FEATURE));
  let configured = false;
  if (leaf?.is_active === true && leaf.item_type === 'page' && leaf.parent_id) {
    const parent = await readOne(db.from('role_access_item')
      .select('id,item_key,item_type,is_active').eq('id', leaf.parent_id));
    configured = parent?.item_key === 'events' &&
      parent.item_type === 'module' && parent.is_active === true;
  }

  let allowed = false;
  let memberGroupsAllowed = false;
  let aboutMeAllowed = false;
  let newsAllowed = false;
  let blogsAllowed = false;
  let resourcesAllowed = false;
  let jobBoardAllowed = false;
  let directoriesAllowed = false;
  let inboxAllowed = false;
  let eventsAllowed = false;
  let learningAllowed = false;
  let conferenceAllowed = false;
  let announcementsAllowed = false;
  if (context.tenantUserId) {
    // Only freshly validated tenant-user authority retains the existing bypass.
    // Member-role admins must still pass the dedicated capability below.
    // Inbox is strictly member-scoped: grant when the session already has a memberId
    // or when the unified-identity tenant_user has an active linked member record in this tenant.
    if (configured) allowed = true;
    memberGroupsAllowed = true;
    aboutMeAllowed = true;
    newsAllowed = true;
    blogsAllowed = true;
    resourcesAllowed = true;
    jobBoardAllowed = true;
    directoriesAllowed = true;
    eventsAllowed = true;
    learningAllowed = true;
    if (context.memberId !== null && context.memberId !== undefined) {
      inboxAllowed = true;
    } else {
      let identityId = session.data.identityId || null;
      let userEmail = typeof session.data.tenantUserEmail === 'string' && session.data.tenantUserEmail.trim()
        ? session.data.tenantUserEmail.trim()
        : null;
      if (!identityId && !userEmail) {
        const tenantUser = await readOne(
          db.from('tenant_user').select('id,email,identity_id').eq('id', context.tenantUserId),
        );
        identityId = tenantUser?.identity_id || null;
        userEmail = typeof tenantUser?.email === 'string' && tenantUser.email.trim()
          ? tenantUser.email.trim()
          : null;
      }
      const linkedMember = await resolveLinkedMemberForTenantUser(db, {
        tenantId: context.tenantId,
        identityId,
        membershipId: session.data.membershipId || null,
        email: userEmail,
      });
      inboxAllowed = Boolean(linkedMember?.id);
    }
    conferenceAllowed = true;
    announcementsAllowed = true;
  } else if (context.roleId) {
    const role = await readOne(db.from('role').select('id,tenant_id,excluded_features')
      .eq('id', context.roleId).eq('tenant_id', context.tenantId));
    if (role && role.tenant_id === context.tenantId && role.id === context.roleId &&
        (role.excluded_features === null || Array.isArray(role.excluded_features))) {
      const exclusions = [
        ...(role.excluded_features || []),
        ...(Array.isArray(context.memberExcludedFeatures) ? context.memberExcludedFeatures : []),
      ];
      if (configured) {
        allowed = !isResourceExcluded(exclusions, MOBILE_CHECKIN_FEATURE) &&
          !isResourceExcluded(exclusions, 'events.event-checkin');
      }
      if (context.memberId !== null) {
        memberGroupsAllowed = !isResourceExcluded(exclusions, MOBILE_MEMBER_GROUPS_FEATURE);
        aboutMeAllowed = !isResourceExcluded(exclusions, MOBILE_ABOUT_ME_FEATURE);
        newsAllowed = !isResourceExcluded(exclusions, MOBILE_NEWS_FEATURE);
        blogsAllowed = !isResourceExcluded(exclusions, MOBILE_BLOGS_FEATURE);
        resourcesAllowed = !isResourceExcluded(exclusions, MOBILE_RESOURCES_FEATURE);
        jobBoardAllowed = !isResourceExcluded(exclusions, MOBILE_JOB_BOARD_FEATURE);
        inboxAllowed = !isResourceExcluded(exclusions, MOBILE_INBOX_FEATURE);
        eventsAllowed = !isResourceExcluded(exclusions, MOBILE_EVENTS_FEATURE);
        learningAllowed = !isResourceExcluded(exclusions, MOBILE_LEARNING_CATALOGUE_FEATURE)
          || !isResourceExcluded(exclusions, MOBILE_LEARNING_MY_LEARNING_FEATURE);
        const orgDirAllowed = !isResourceExcluded(exclusions, MOBILE_ORG_DIRECTORY_FEATURE);
        const memberDirAllowed = !isResourceExcluded(exclusions, MOBILE_MEMBER_DIRECTORY_FEATURE);
        if (orgDirAllowed || memberDirAllowed) {
          directoriesAllowed = true;
        } else {
          const { data: dynamicDirs, error: dynamicDirError } = await db
            .from('dynamic_directory')
            .select('id,allowed_role_ids,is_active')
            .eq('tenant_id', context.tenantId)
            .eq('is_active', true);
          if (!dynamicDirError && Array.isArray(dynamicDirs)) {
            directoriesAllowed = dynamicDirs.some((dir) =>
              canReadOrganisationDirectory(dir, context, context.tenantId));
          }
        }
      }
      const myTicketsAllowed = !isResourceExcluded(exclusions, 'events.my-tickets');
      conferenceAllowed = myTicketsAllowed;
      announcementsAllowed = myTicketsAllowed;
    }
  } else if (context.memberId !== null && context.memberId !== undefined) {
    // Members with no assigned role have no excluded features, matching /api/communication/inbox.
    inboxAllowed = !isResourceExcluded(
      Array.isArray(context.memberExcludedFeatures) ? context.memberExcludedFeatures : [],
      MOBILE_INBOX_FEATURE,
    );
  }

  const [{ row: navRow }, announcementsState] = await Promise.all([
    readTenantMobileNavigationRow(db, context.tenantId),
    typeof announcementsReady === 'boolean'
      ? Promise.resolve({ ready: announcementsReady })
      : checkAnnouncementsModuleReady(db, context.tenantId, env),
  ]);

  const mergedConfig = mergeTenantNavigationConfig(navRow);
  // Destinations outside the tenant's package are hidden while blocking is on.
  const inPackage = Object.fromEntries(await Promise.all(Object.entries(MOBILE_DESTINATION_FEATURES)
    .map(async ([key, feature]) => [key, await packageGate.allows(context.tenantId,
      key === 'member_groups' ? { any: [feature, 'conference-app'] } : feature, { db })])));
  const navigation = resolveMobileNavigation({
    config: mergedConfig,
    rbac: {
      conference: conferenceAllowed,
      member_groups: memberGroupsAllowed,
      announcements: announcementsAllowed,
      about_me: aboutMeAllowed,
      news: newsAllowed,
      blogs: blogsAllowed,
      resources: resourcesAllowed,
      job_board: jobBoardAllowed,
      directories: directoriesAllowed,
      inbox: inboxAllowed,
      events: eventsAllowed,
      learning: learningAllowed,
      checkin_desk: allowed,
    },
    readiness: Object.fromEntries(Object.entries({
      conference: true,
      member_groups: true,
      announcements: announcementsState.ready === true,
      about_me: true,
      news: true,
      blogs: true,
      resources: true,
      job_board: true,
      directories: true,
      inbox: true,
      events: true,
      learning: true,
      checkin_desk: configured,
    }).map(([key, ready]) => [key, ready && inPackage[key] !== false])),
  });

  const checkinDeskEnabled = isMobileDestinationEnabledInConfig(mergedConfig, 'checkin_desk');
  const memberGroupsEnabled = isMobileDestinationEnabledInConfig(mergedConfig, 'member_groups');
  const aboutMeEnabled = isMobileDestinationEnabledInConfig(mergedConfig, 'about_me');
  const newsEnabled = isMobileDestinationEnabledInConfig(mergedConfig, 'news');
  const blogsEnabled = isMobileDestinationEnabledInConfig(mergedConfig, 'blogs');
  const resourcesEnabled = isMobileDestinationEnabledInConfig(mergedConfig, 'resources');
  const jobBoardEnabled = isMobileDestinationEnabledInConfig(mergedConfig, 'job_board');
  const directoriesEnabled = isMobileDestinationEnabledInConfig(mergedConfig, 'directories');
  const inboxEnabled = isMobileDestinationEnabledInConfig(mergedConfig, 'inbox');
  const eventsEnabled = isMobileDestinationEnabledInConfig(mergedConfig, 'events');
  const learningEnabled = isMobileDestinationEnabledInConfig(mergedConfig, 'learning');

  return {
    mobileAccessV1: true,
    navigationV1: true,
    tenantId: context.tenantId,
    permissions: {
      mobileCheckInDesk: allowed,
      memberGroups: memberGroupsAllowed,
      aboutMe: aboutMeAllowed,
      news: newsAllowed,
      blogs: blogsAllowed,
      resources: resourcesAllowed,
      jobBoard: jobBoardAllowed,
      directories: directoriesAllowed,
      inbox: inboxAllowed,
      events: eventsAllowed,
      learning: learningAllowed,
    },
    destinations: {
      checkInDesk: allowed && checkinDeskEnabled,
      conference: true,
      memberGroups: memberGroupsAllowed && memberGroupsEnabled,
      aboutMe: aboutMeAllowed && aboutMeEnabled,
      news: newsAllowed && newsEnabled,
      blogs: blogsAllowed && blogsEnabled,
      resources: resourcesAllowed && resourcesEnabled,
      jobBoard: jobBoardAllowed && jobBoardEnabled,
      directories: directoriesAllowed && directoriesEnabled,
      inbox: inboxAllowed && inboxEnabled,
      events: eventsAllowed && eventsEnabled,
      learning: learningAllowed && learningEnabled,
    },
    navigation,
    ...(!allowed ? { reason: configured ? 'permission_denied' : 'setup_required' } : {}),
  };
}

export function sendMobileAccessError(res, err) {
  const status = [401, 403].includes(err?.status) ? err.status : 503;
  return res.status(status).json({
    error: status === 503 ? 'Mobile access could not be verified. Please retry.' : err.message,
    code: status === 503 ? 'MOBILE_ACCESS_UNAVAILABLE' :
      status === 401 ? 'AUTHENTICATION_REQUIRED' : 'MOBILE_ACCESS_TENANT_FORBIDDEN',
  });
}

/** Additional bearer-only gate; existing web and action-specific gates remain. */
export async function requireMobileCheckinDesk(req, res, context, deps = {}) {
  mobileAccessHeaders(res);
  try {
    const session = await (deps.readSession || getSession)(req);
    if (!session?.data) throw Object.assign(new Error('Authentication required'), { status: 401 });
    if (session.data.authMethod !== 'bearer') return true;
    const access = await loadMobileAccess(req, { ...deps, session, context });
    if (access.permissions.mobileCheckInDesk !== true) {
      res.status(403).json({
        error: 'Mobile Check-In Desk access required',
        code: MOBILE_CHECKIN_DENIED,
      });
      return false;
    }
    if (access.destinations.checkInDesk !== true) {
      res.status(403).json({
        error: 'Check-In Desk is disabled in Mobile App Navigation.',
        code: MOBILE_DESTINATION_DISABLED,
        destination: 'checkin_desk',
      });
      return false;
    }
    return true;
  } catch (error) {
    sendMobileAccessError(res, error);
  }
  return false;
}
