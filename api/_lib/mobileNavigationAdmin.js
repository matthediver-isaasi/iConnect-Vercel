import { supabase } from './database.js';
import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { getTenantContext, hasAdminAccess } from './tenantContext.js';
import { isResourceExcluded } from './roleVisibility.js';
import { MOBILE_CHECKIN_FEATURE } from './mobileAccess.js';
import {
  MOBILE_NAVIGATION_ADMIN_FEATURE,
  MOBILE_DESTINATION_BY_KEY,
  isTableMissingError,
  validateMobileNavigationPayload,
  mergeTenantNavigationConfig,
  readTenantMobileNavigationRow,
  checkAnnouncementsModuleReady,
} from './mobileNavigation.js';

export const MOBILE_NAVIGATION_ERROR_CODES = {
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  FORBIDDEN: 'MOBILE_NAVIGATION_FORBIDDEN',
  SETUP_REQUIRED: 'MOBILE_NAVIGATION_SETUP_REQUIRED',
  INVALID_REQUEST: 'MOBILE_NAVIGATION_INVALID_REQUEST',
  NOT_READY: 'MOBILE_NAVIGATION_NOT_READY',
  UNAVAILABLE: 'MOBILE_NAVIGATION_UNAVAILABLE',
};

export function mobileNavigationHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
}

function navAdminError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

async function readOne(query) {
  const { data, error } = await query.maybeSingle();
  if (error) {
    throw navAdminError(503, 'Mobile navigation settings could not be verified. Please retry.', MOBILE_NAVIGATION_ERROR_CODES.UNAVAILABLE);
  }
  return data;
}

async function isActivePageUnderModule(db, pageKey, moduleKey) {
  const leaf = await readOne(
    db.from('role_access_item')
      .select('id,item_type,parent_id,is_active')
      .eq('item_key', pageKey),
  );
  if (!(leaf?.is_active === true && leaf.item_type === 'page' && leaf.parent_id)) {
    return false;
  }
  const parent = await readOne(
    db.from('role_access_item')
      .select('id,item_key,item_type,is_active')
      .eq('id', leaf.parent_id),
  );
  return parent?.item_key === moduleKey && parent.item_type === 'module' && parent.is_active === true;
}

function formatActorLabel(record, fallback) {
  if (!record) return fallback;
  const fullName = [record.first_name, record.last_name].filter(Boolean).join(' ').trim();
  if (fullName) return fullName;
  if (typeof record.email === 'string' && record.email.trim()) return record.email.trim();
  return fallback;
}

export async function authorizeMobileNavigationAdmin(req, {
  db = supabase,
  readSession = getSession,
  readContext = getTenantContext,
  checkAdminAccess = hasAdminAccess,
  readMember = getSessionMember,
  readTenantUser = getSessionTenantUser,
} = {}) {
  const session = await readSession(req);
  if (!session?.data) {
    throw navAdminError(401, 'Authentication required', MOBILE_NAVIGATION_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }
  const context = await readContext(req);
  if (!context?.isAuthenticated) {
    throw navAdminError(401, 'Authentication required', MOBILE_NAVIGATION_ERROR_CODES.AUTHENTICATION_REQUIRED);
  }
  if (context.tenantMismatch || !context.tenantId || context.tenantId !== session.data.tenantId) {
    throw navAdminError(403, 'Invalid workspace context', MOBILE_NAVIGATION_ERROR_CODES.FORBIDDEN);
  }
  if (!db) {
    throw navAdminError(503, 'Mobile navigation settings could not be verified. Please retry.', MOBILE_NAVIGATION_ERROR_CODES.UNAVAILABLE);
  }

  const permissionInstalled = await isActivePageUnderModule(db, MOBILE_NAVIGATION_ADMIN_FEATURE, 'system');
  if (!permissionInstalled) {
    throw navAdminError(
      403,
      'Mobile App Navigation permission is not installed or active in Role Management.',
      MOBILE_NAVIGATION_ERROR_CODES.SETUP_REQUIRED,
    );
  }

  if (context.tenantUserId) {
    const tenantUser = await readTenantUser(req, session).catch(() => null);
    return {
      context,
      session,
      actor: {
        type: 'tenant_user',
        id: String(context.tenantUserId),
        label: formatActorLabel(tenantUser, 'Workspace Admin'),
      },
    };
  }

  if (context.roleId) {
    const isAdmin = await checkAdminAccess(context);
    if (!isAdmin) {
      throw navAdminError(
        403,
        'Mobile App Navigation administrator access required.',
        MOBILE_NAVIGATION_ERROR_CODES.FORBIDDEN,
      );
    }

    const role = await readOne(
      db.from('role')
        .select('id,tenant_id,excluded_features')
        .eq('id', context.roleId)
        .eq('tenant_id', context.tenantId),
    );
    if (
      !role
      || role.id !== context.roleId
      || role.tenant_id !== context.tenantId
      || (role.excluded_features !== null && !Array.isArray(role.excluded_features))
    ) {
      throw navAdminError(
        403,
        'Mobile App Navigation access denied.',
        MOBILE_NAVIGATION_ERROR_CODES.FORBIDDEN,
      );
    }

    const exclusions = [
      ...(role.excluded_features || []),
      ...(Array.isArray(context.memberExcludedFeatures) ? context.memberExcludedFeatures : []),
    ];
    if (isResourceExcluded(exclusions, MOBILE_NAVIGATION_ADMIN_FEATURE)) {
      throw navAdminError(
        403,
        'Mobile App Navigation permission is required in Role Management.',
        MOBILE_NAVIGATION_ERROR_CODES.FORBIDDEN,
      );
    }

    const member = await readMember(req, session).catch(() => null);
    return {
      context,
      session,
      actor: {
        type: 'member',
        id: context.memberId ? String(context.memberId) : null,
        label: formatActorLabel(member, 'Staff Admin'),
      },
    };
  }

  throw navAdminError(403, 'Mobile App Navigation access denied.', MOBILE_NAVIGATION_ERROR_CODES.FORBIDDEN);
}

async function buildAdminPayload(db, tenantId, { env = process.env, announcementsReady } = {}) {
  const [{ row, tableReady }, checkinDeskReady, announcementsState] = await Promise.all([
    readTenantMobileNavigationRow(db, tenantId),
    isActivePageUnderModule(db, MOBILE_CHECKIN_FEATURE, 'events'),
    typeof announcementsReady === 'boolean'
      ? Promise.resolve({ ready: announcementsReady, status: announcementsReady ? 'ready' : 'not_ready' })
      : checkAnnouncementsModuleReady(db, tenantId, env),
  ]);

  const merged = mergeTenantNavigationConfig(row);

  const readinessByKey = {
    conference: {
      ready: true,
      status: 'ready',
      message: 'Ready for delegates with My Tickets access in Role Management.',
    },
    member_groups: {
      ready: true,
      status: 'ready',
      message: 'Ready for members with Member Groups Access in Role Management.',
    },
    announcements: announcementsState.ready
      ? {
        ready: true,
        status: 'ready',
        message: 'Event announcements inbox is installed and ready.',
      }
      : {
        ready: false,
        status: announcementsState.status || 'not_installed',
        message: 'Event announcements backend is not installed yet; hidden from mobile users until ready.',
      },
    about_me: {
      ready: true,
      status: 'ready',
      message: 'Ready for members with About Me access in Role Management.',
    },
    news: {
      ready: true,
      status: 'ready',
      message: 'Ready for members with News access in Role Management.',
    },
    blogs: {
      ready: true,
      status: 'ready',
      message: 'Ready for members with Articles / Blogs access in Role Management.',
    },
    resources: {
      ready: true,
      status: 'ready',
      message: 'Ready for members with Resources access in Role Management.',
    },
    job_board: {
      ready: true,
      status: 'ready',
      message: 'Ready for members with Job Board access in Role Management.',
    },
    directories: {
      ready: true,
      status: 'ready',
      message: 'Ready for members with Directory access in Role Management.',
    },
    inbox: {
      ready: true,
      status: 'ready',
      message: 'Ready for members with Inbox access in Role Management.',
    },
    checkin_desk: checkinDeskReady
      ? {
        ready: true,
        status: 'ready',
        message: 'Mobile Check-In Desk permission is installed under Events.',
      }
      : {
        ready: false,
        status: 'setup_required',
        message: 'Mobile Check-In Desk permission is not active in Role Management; hidden from mobile users until configured.',
      },
  };

  return {
    version: 1,
    configured: merged.configured,
    tableReady,
    defaultKey: merged.defaultKey,
    items: merged.items.map((item) => {
      const def = MOBILE_DESTINATION_BY_KEY.get(item.key);
      return {
        ...item,
        defaultLabel: def.defaultLabel,
        defaultSection: def.defaultSection,
        description: def.description,
        roleManagementGates: def.roleManagementGates,
        readiness: readinessByKey[item.key],
      };
    }),
    audit: merged.audit,
    roleManagementPath: '/RoleManagement',
  };
}

export function createMobileNavigationAdminHandler(defaults = {}) {
  return async function handler(req, res, injected = {}) {
    mobileNavigationHeaders(res);
    const deps = { db: supabase, env: process.env, ...defaults, ...injected };

    if (!['GET', 'PUT'].includes(req.method)) {
      res.setHeader('Allow', 'GET, PUT');
      return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
      const auth = await authorizeMobileNavigationAdmin(req, deps);
      const { db } = deps;
      const tenantId = auth.context.tenantId;

      if (req.method === 'GET') {
        const data = await buildAdminPayload(db, tenantId, deps);
        return res.status(200).json({ data });
      }

      const validated = validateMobileNavigationPayload(req.body);
      if (!validated.ok) {
        return res.status(400).json({
          error: validated.error,
          code: MOBILE_NAVIGATION_ERROR_CODES.INVALID_REQUEST,
        });
      }

      const nowIso = deps.now ? new Date(deps.now()).toISOString() : new Date().toISOString();
      const upsertRow = {
        tenant_id: tenantId,
        default_key: validated.value.defaultKey,
        items: validated.value.items,
        updated_at: nowIso,
        updated_by_type: auth.actor.type,
        updated_by_id: auth.actor.id,
        updated_by_label: auth.actor.label,
      };

      const { error: upsertError } = await db
        .from('tenant_mobile_navigation')
        .upsert(upsertRow, { onConflict: 'tenant_id' });

      if (upsertError) {
        if (isTableMissingError(upsertError)) {
          return res.status(503).json({
            error: 'Mobile App Navigation storage table is not installed yet.',
            code: MOBILE_NAVIGATION_ERROR_CODES.NOT_READY,
          });
        }
        throw navAdminError(
          503,
          'Unable to save Mobile App Navigation settings. Please retry.',
          MOBILE_NAVIGATION_ERROR_CODES.UNAVAILABLE,
        );
      }

      const data = await buildAdminPayload(db, tenantId, deps);
      return res.status(200).json({ data });
    } catch (error) {
      const status = [400, 401, 403, 503].includes(error?.status) ? error.status : 503;
      return res.status(status).json({
        error: status === 503
          ? (error?.message || 'Mobile navigation settings could not be verified. Please retry.')
          : error.message,
        code: error?.code || MOBILE_NAVIGATION_ERROR_CODES.UNAVAILABLE,
      });
    }
  };
}
