import { pushConfiguration, announcementRpc } from './eventAnnouncements.js';
import {
  MOBILE_NOTIFICATIONS_ERROR_CODES,
  PUSH_TOPICS,
  hashSessionId,
  mobileNotificationsError,
  mobileNotificationsUnavailable,
} from './mobileNotificationsAccess.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APNS_HEX_TOKEN = /^[0-9a-fA-F]{64,200}$/;

export const TOPIC_TO_COLUMN = Object.freeze({
  eventAnnouncements: 'event_announcements',
  inbox: 'inbox',
  news: 'news',
  blogs: 'blogs',
  jobs: 'jobs',
  resources: 'resources',
});

export const DEFAULT_PREFERENCES = Object.freeze({
  allEnabled: true,
  topics: Object.freeze({
    eventAnnouncements: true,
    inbox: true,
    news: true,
    blogs: true,
    jobs: true,
    resources: true,
  }),
});

function isMissingTable(error) {
  return Boolean(error && ['42P01', 'PGRST205'].includes(error.code));
}

function sessionIdOf(session) {
  return session?.id || session?.sid || '';
}

function viewerScope(viewer) {
  return {
    tenantId: viewer.tenantId,
    userId: viewer.userId,
  };
}

export function formatPreferenceRow(row) {
  if (!row) {
    return {
      allEnabled: DEFAULT_PREFERENCES.allEnabled,
      topics: { ...DEFAULT_PREFERENCES.topics },
      updatedAt: null,
    };
  }
  return {
    allEnabled: row.all_enabled !== false,
    topics: {
      eventAnnouncements: row.event_announcements !== false,
      inbox: row.inbox !== false,
      news: row.news !== false,
      blogs: row.blogs !== false,
      jobs: row.jobs !== false,
      resources: row.resources !== false,
    },
    updatedAt: row.updated_at || null,
  };
}

/**
 * Load a member's saved resource areas of interest from member_resource_category,
 * joined with active resource_category names for display.
 */
export async function loadMemberResourceInterests(db, tenantId, memberId) {
  if (!memberId) {
    return { count: 0, subcategories: [], categories: [] };
  }

  const [{ data: selections, error: selErr }, { data: categories, error: catErr }] = await Promise.all([
    db
      .from('member_resource_category')
      .select('resource_category_id, subcategory_name')
      .eq('member_id', memberId),
    db
      .from('resource_category')
      .select('id, name, subcategories, is_active, applies_to_content_types')
      .eq('tenant_id', tenantId)
      .eq('is_active', true),
  ]);

  if (selErr) {
    if (isMissingTable(selErr)) return { count: 0, subcategories: [], categories: [] };
    throw mobileNotificationsUnavailable(selErr);
  }
  if (catErr) {
    if (isMissingTable(catErr)) return { count: 0, subcategories: [], categories: [] };
    throw mobileNotificationsUnavailable(catErr);
  }

  const resourceCatsById = new Map();
  for (const cat of categories || []) {
    if (Array.isArray(cat.applies_to_content_types) && !cat.applies_to_content_types.includes('Resources')) {
      continue;
    }
    resourceCatsById.set(cat.id, cat);
  }

  const grouped = new Map();
  const subcategorySet = new Set();

  for (const row of selections || []) {
    const cat = resourceCatsById.get(row.resource_category_id);
    if (!cat) continue;
    let entry = grouped.get(cat.id);
    if (!entry) {
      entry = {
        categoryId: cat.id,
        categoryName: cat.name || '',
        subcategories: [],
        wholeCategory: false,
      };
      grouped.set(cat.id, entry);
    }
    const sub = typeof row.subcategory_name === 'string' && row.subcategory_name.trim()
      ? row.subcategory_name.trim()
      : null;
    if (sub) {
      if (!entry.subcategories.includes(sub)) entry.subcategories.push(sub);
      subcategorySet.add(sub);
    } else {
      entry.wholeCategory = true;
      const catSubs = Array.isArray(cat.subcategories) ? cat.subcategories : [];
      for (const s of catSubs) {
        if (typeof s === 'string' && s.trim()) {
          if (!entry.subcategories.includes(s.trim())) entry.subcategories.push(s.trim());
          subcategorySet.add(s.trim());
        }
      }
      if (catSubs.length === 0 && cat.name) {
        subcategorySet.add(cat.name.trim());
      }
    }
  }

  const categoryList = Array.from(grouped.values()).sort((a, b) =>
    a.categoryName.localeCompare(b.categoryName),
  );
  const subcategories = Array.from(subcategorySet).sort((a, b) => a.localeCompare(b));

  return {
    count: subcategories.length > 0 ? subcategories.length : categoryList.length,
    subcategories,
    categories: categoryList,
  };
}

export async function getMobileNotificationsCapabilities(db, env, viewer) {
  const config = pushConfiguration(env);
  let schemaReady = true;
  const { error } = await db
    .from('mobile_push_preference')
    .select('tenant_id')
    .eq('tenant_id', viewer.tenantId)
    .limit(1);
  if (error) {
    if (isMissingTable(error)) schemaReady = false;
    else throw mobileNotificationsUnavailable(error);
  }

  const pushReady = Boolean(schemaReady && config.configured);
  return {
    scope: viewerScope(viewer),
    pushNotificationsV1: schemaReady,
    pushRegistrationV1: pushReady,
    ...(pushReady ? { pushTransport: config.transport, appEnvironment: config.environment } : {}),
    supportedTopics: [...PUSH_TOPICS],
    availableTopics: viewer.availableTopics,
  };
}

export async function getMobileNotificationPreferences(db, env, viewer, { installationId } = {}) {
  const config = pushConfiguration(env);
  const cleanInstallId = typeof installationId === 'string' && installationId.trim() ? installationId.trim() : null;
  if (cleanInstallId && !UUID_RE.test(cleanInstallId)) {
    throw mobileNotificationsError(
      400,
      'installationId must be a valid UUID',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const [{ data: prefRow, error: prefErr }, resourceInterests] = await Promise.all([
    db
      .from('mobile_push_preference')
      .select('all_enabled, event_announcements, inbox, news, blogs, jobs, resources, updated_at')
      .eq('tenant_id', viewer.tenantId)
      .eq('user_id', viewer.userId)
      .maybeSingle(),
    loadMemberResourceInterests(db, viewer.tenantId, viewer.memberId),
  ]);

  if (prefErr) {
    if (isMissingTable(prefErr)) {
      throw mobileNotificationsError(
        503,
        'Push notification preferences are not installed yet.',
        MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
      );
    }
    throw mobileNotificationsUnavailable(prefErr);
  }

  let deviceRegistered = false;
  let deviceRevision = null;
  if (cleanInstallId) {
    const sessionHash = hashSessionId(sessionIdOf(viewer.session));
    const { data: dev, error: devErr } = await db
      .from('mobile_push_device')
      .select('active, revision, tenant_id, user_id, session_hash')
      .eq('application_id', config.applicationId)
      .eq('app_environment', config.environment)
      .eq('installation_id', cleanInstallId)
      .maybeSingle();
    if (devErr && !isMissingTable(devErr)) {
      throw mobileNotificationsUnavailable(devErr);
    }
    if (
      dev
      && dev.active === true
      && dev.tenant_id === viewer.tenantId
      && dev.user_id === viewer.userId
      && dev.session_hash === sessionHash
    ) {
      deviceRegistered = true;
      deviceRevision = Number(dev.revision) || null;
    }
  }

  return {
    scope: viewerScope(viewer),
    pushRegistrationV1: config.configured,
    ...(config.configured ? { pushTransport: config.transport, appEnvironment: config.environment } : {}),
    deviceRegistered,
    ...(deviceRevision !== null ? { deviceRevision } : {}),
    preferences: formatPreferenceRow(prefRow),
    availableTopics: viewer.availableTopics,
    resourceInterests,
  };
}

export async function updateMobileNotificationPreferences(db, viewer, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw mobileNotificationsError(
      400,
      'Request body must be a JSON object',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const patch = {};
  if (input.allEnabled !== undefined) {
    if (typeof input.allEnabled !== 'boolean') {
      throw mobileNotificationsError(
        400,
        'allEnabled must be a boolean',
        MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
      );
    }
    patch.all_enabled = input.allEnabled;
  }

  const topicsInput = input.topics;
  if (topicsInput !== undefined) {
    if (!topicsInput || typeof topicsInput !== 'object' || Array.isArray(topicsInput)) {
      throw mobileNotificationsError(
        400,
        'topics must be an object of boolean flags',
        MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
      );
    }
    for (const [key, val] of Object.entries(topicsInput)) {
      const col = TOPIC_TO_COLUMN[key];
      if (!col) {
        throw mobileNotificationsError(
          400,
          `Unknown notification topic: ${key}`,
          MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
        );
      }
      if (typeof val !== 'boolean') {
        throw mobileNotificationsError(
          400,
          `topics.${key} must be a boolean`,
          MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
        );
      }
      patch[col] = val;
    }
  }

  if (Object.keys(patch).length === 0) {
    throw mobileNotificationsError(
      400,
      'Provide allEnabled and/or at least one topic flag to update.',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  // Load current row so partial updates preserve unmodified flags.
  const { data: existing, error: readErr } = await db
    .from('mobile_push_preference')
    .select('all_enabled, event_announcements, inbox, news, blogs, jobs, resources')
    .eq('tenant_id', viewer.tenantId)
    .eq('user_id', viewer.userId)
    .maybeSingle();

  if (readErr) {
    if (isMissingTable(readErr)) {
      throw mobileNotificationsError(
        503,
        'Push notification preferences are not installed yet.',
        MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
      );
    }
    throw mobileNotificationsUnavailable(readErr);
  }

  const merged = {
    tenant_id: viewer.tenantId,
    user_id: viewer.userId,
    member_id: viewer.memberId || null,
    all_enabled: existing ? existing.all_enabled !== false : true,
    event_announcements: existing ? existing.event_announcements !== false : true,
    inbox: existing ? existing.inbox !== false : true,
    news: existing ? existing.news !== false : true,
    blogs: existing ? existing.blogs !== false : true,
    jobs: existing ? existing.jobs !== false : true,
    resources: existing ? existing.resources !== false : true,
    ...patch,
    updated_at: new Date().toISOString(),
  };

  const { data: saved, error: upsertErr } = await db
    .from('mobile_push_preference')
    .upsert(merged, { onConflict: 'tenant_id,user_id' })
    .select('all_enabled, event_announcements, inbox, news, blogs, jobs, resources, updated_at')
    .single();

  if (upsertErr) throw mobileNotificationsUnavailable(upsertErr);

  const resourceInterests = await loadMemberResourceInterests(db, viewer.tenantId, viewer.memberId);

  return {
    scope: viewerScope(viewer),
    preferences: formatPreferenceRow(saved),
    availableTopics: viewer.availableTopics,
    resourceInterests,
  };
}

async function bestEffortSyncEventAnnouncementDevice(db, config, viewer, action, params) {
  const sid = sessionIdOf(viewer.session);
  if (!viewer.email || !sid || viewer.session?.data?.authMethod !== 'bearer') return;
  try {
    const identity = {
      scope: { tenantId: viewer.tenantId, userId: viewer.userId },
      memberId: viewer.memberId || null,
      email: viewer.email,
      sessionHash: hashSessionId(sid),
    };
    await announcementRpc(db, action, identity, {
      appEnvironment: config.environment,
      applicationId: config.applicationId,
      installationId: params.installationId,
      deviceRevision: params.deviceRevision,
      ...(action === 'register-device'
        ? { expoPushToken: params.token, platform: params.platform }
        : {}),
    });
  } catch {
    // Best-effort sync with legacy event_announcement_device table; never fail unified registration.
  }
}

export async function registerMobilePushDevice(db, env, viewer, input) {
  const config = pushConfiguration(env);
  if (!config.configured) {
    throw mobileNotificationsError(
      503,
      'Push registration is not enabled yet.',
      MOBILE_NOTIFICATIONS_ERROR_CODES.PUSH_NOT_READY,
    );
  }
  if (viewer.session?.data?.authMethod !== 'bearer') {
    throw mobileNotificationsError(
      403,
      'A mobile bearer session is required.',
      MOBILE_NOTIFICATIONS_ERROR_CODES.ACCESS_FORBIDDEN,
    );
  }
  if (!UUID_RE.test(input?.installationId || '')) {
    throw mobileNotificationsError(
      400,
      'Invalid installation UUID',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }
  if (!Number.isSafeInteger(input?.deviceRevision) || input.deviceRevision < 1) {
    throw mobileNotificationsError(
      400,
      'deviceRevision must be a positive safe integer',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REVISION,
    );
  }
  if (
    input.appEnvironment !== config.environment
    || input.platform !== 'ios'
    || input.pushTransport !== config.transport
    || typeof input.devicePushToken !== 'string'
    || !APNS_HEX_TOKEN.test(input.devicePushToken)
  ) {
    throw mobileNotificationsError(
      400,
      'Invalid device configuration',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_DEVICE,
    );
  }

  const normalizedToken = input.devicePushToken.toLowerCase();
  const sessionHash = hashSessionId(sessionIdOf(viewer.session));

  const { data: existing, error: readErr } = await db
    .from('mobile_push_device')
    .select('id, revision, tenant_id, user_id, session_hash, token, platform, active')
    .eq('application_id', config.applicationId)
    .eq('app_environment', config.environment)
    .eq('installation_id', input.installationId)
    .maybeSingle();

  if (readErr) {
    if (isMissingTable(readErr)) {
      throw mobileNotificationsError(
        503,
        'Push device registration is not installed yet.',
        MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
      );
    }
    throw mobileNotificationsUnavailable(readErr);
  }

  if (existing) {
    const rev = Number(existing.revision);
    if (input.deviceRevision < rev) {
      throw mobileNotificationsError(
        409,
        'Stale device revision',
        MOBILE_NOTIFICATIONS_ERROR_CODES.CONFLICT,
      );
    }
    if (input.deviceRevision === rev) {
      const identical = existing.tenant_id === viewer.tenantId
        && existing.user_id === viewer.userId
        && existing.session_hash === sessionHash
        && existing.active === true
        && existing.token === normalizedToken
        && existing.platform === input.platform;
      if (!identical) {
        throw mobileNotificationsError(
          409,
          'Conflicting device revision',
          MOBILE_NOTIFICATIONS_ERROR_CODES.CONFLICT,
        );
      }
      return {
        scope: viewerScope(viewer),
        pushEnabled: true,
        deviceRevision: rev,
      };
    }
  }

  // Prevent stealing an active token from a different installation.
  const { data: tokenConflict, error: conflictErr } = await db
    .from('mobile_push_device')
    .select('installation_id')
    .eq('application_id', config.applicationId)
    .eq('app_environment', config.environment)
    .eq('token', normalizedToken)
    .eq('active', true)
    .neq('installation_id', input.installationId)
    .maybeSingle();

  if (conflictErr && !isMissingTable(conflictErr)) {
    throw mobileNotificationsUnavailable(conflictErr);
  }
  if (tokenConflict) {
    throw mobileNotificationsError(
      409,
      'Push token belongs to another active installation; disable it first.',
      MOBILE_NOTIFICATIONS_ERROR_CODES.CONFLICT,
    );
  }

  const row = {
    application_id: config.applicationId,
    app_environment: config.environment,
    installation_id: input.installationId,
    revision: input.deviceRevision,
    tenant_id: viewer.tenantId,
    user_id: viewer.userId,
    member_id: viewer.memberId || null,
    session_hash: sessionHash,
    token: normalizedToken,
    platform: input.platform,
    active: true,
    updated_at: new Date().toISOString(),
  };

  const { error: upsertErr } = await db
    .from('mobile_push_device')
    .upsert(row, { onConflict: 'application_id,app_environment,installation_id' });

  if (upsertErr) throw mobileNotificationsUnavailable(upsertErr);

  // Also keep event_announcement_device in sync when the user has an email.
  await bestEffortSyncEventAnnouncementDevice(db, config, viewer, 'register-device', {
    installationId: input.installationId,
    deviceRevision: input.deviceRevision,
    token: normalizedToken,
    platform: input.platform,
  });

  return {
    scope: viewerScope(viewer),
    pushEnabled: true,
    deviceRevision: input.deviceRevision,
  };
}

export async function unregisterMobilePushDevice(db, env, viewer, input) {
  const config = pushConfiguration(env);
  if (viewer.session?.data?.authMethod !== 'bearer') {
    throw mobileNotificationsError(
      403,
      'A mobile bearer session is required.',
      MOBILE_NOTIFICATIONS_ERROR_CODES.ACCESS_FORBIDDEN,
    );
  }
  if (!UUID_RE.test(input?.installationId || '')) {
    throw mobileNotificationsError(
      400,
      'Invalid installation UUID',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }
  if (!Number.isSafeInteger(input?.deviceRevision) || input.deviceRevision < 1) {
    throw mobileNotificationsError(
      400,
      'deviceRevision must be a positive safe integer',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REVISION,
    );
  }

  const sessionHash = hashSessionId(sessionIdOf(viewer.session));
  const { data: existing, error: readErr } = await db
    .from('mobile_push_device')
    .select('id, revision, tenant_id, user_id, session_hash, active')
    .eq('application_id', config.applicationId)
    .eq('app_environment', config.environment)
    .eq('installation_id', input.installationId)
    .maybeSingle();

  if (readErr) {
    if (isMissingTable(readErr)) {
      throw mobileNotificationsError(
        503,
        'Push device registration is not installed yet.',
        MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
      );
    }
    throw mobileNotificationsUnavailable(readErr);
  }

  if (existing) {
    const rev = Number(existing.revision);
    if (
      existing.tenant_id !== viewer.tenantId
      || existing.user_id !== viewer.userId
      || existing.session_hash !== sessionHash
    ) {
      throw mobileNotificationsError(
        409,
        'This installation has a newer owner.',
        MOBILE_NOTIFICATIONS_ERROR_CODES.CONFLICT,
      );
    }
    if (input.deviceRevision < rev) {
      throw mobileNotificationsError(
        409,
        'Stale device revision',
        MOBILE_NOTIFICATIONS_ERROR_CODES.CONFLICT,
      );
    }
    if (input.deviceRevision === rev && existing.active === false) {
      return {
        scope: viewerScope(viewer),
        pushEnabled: false,
        deviceRevision: rev,
      };
    }

    const { error: updateErr } = await db
      .from('mobile_push_device')
      .update({
        revision: input.deviceRevision,
        token: null,
        active: false,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id);
    if (updateErr) throw mobileNotificationsUnavailable(updateErr);
  }

  await bestEffortSyncEventAnnouncementDevice(db, config, viewer, 'unregister-device', {
    installationId: input.installationId,
    deviceRevision: input.deviceRevision,
  });

  return {
    scope: viewerScope(viewer),
    pushEnabled: false,
    deviceRevision: input.deviceRevision,
  };
}
