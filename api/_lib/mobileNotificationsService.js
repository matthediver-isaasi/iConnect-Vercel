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
  forums: 'forums',
  learning: 'learning',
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
    forums: true,
    learning: true,
  }),
});

function isMissingTable(error) {
  return Boolean(error && ['42P01', 'PGRST205'].includes(error.code));
}

function isMissingColumn(error) {
  return Boolean(error && ['42703', 'PGRST204'].includes(error.code));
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
      forums: row.forums !== false,
      learning: row.learning !== false,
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
  let forumThreadPreferencesV1 = true;
  const [{ error }, { error: threadPrefErr }] = await Promise.all([
    db
      .from('mobile_push_preference')
      .select('tenant_id')
      .eq('tenant_id', viewer.tenantId)
      .limit(1),
    db
      .from('mobile_push_forum_thread_preference')
      .select('tenant_id')
      .eq('tenant_id', viewer.tenantId)
      .limit(1),
  ]);
  if (error) {
    if (isMissingTable(error)) schemaReady = false;
    else throw mobileNotificationsUnavailable(error);
  }
  if (threadPrefErr) {
    if (isMissingTable(threadPrefErr)) forumThreadPreferencesV1 = false;
    else throw mobileNotificationsUnavailable(threadPrefErr);
  }

  const pushReady = Boolean(schemaReady && config.configured);
  return {
    scope: viewerScope(viewer),
    pushNotificationsV1: schemaReady,
    pushRegistrationV1: pushReady,
    forumThreadPreferencesV1,
    ...(pushReady ? { pushTransport: config.transport, appEnvironment: config.environment } : {}),
    supportedTopics: [...PUSH_TOPICS],
    availableTopics: viewer.availableTopics,
  };
}

async function countMutedForumThreads(db, tenantId, userId) {
  const { data, error } = await db
    .from('mobile_push_forum_thread_preference')
    .select('thread_id')
    .eq('tenant_id', tenantId)
    .eq('user_id', userId)
    .eq('enabled', false);
  if (error) {
    if (isMissingTable(error)) return 0;
    throw mobileNotificationsUnavailable(error);
  }
  return Array.isArray(data) ? data.length : 0;
}

async function readUserPreferenceRow(db, tenantId, userId) {
  const full = await db
    .from('mobile_push_preference')
    .select('all_enabled, event_announcements, inbox, news, blogs, jobs, resources, forums, learning, updated_at')
    .eq('tenant_id', tenantId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!full.error || !isMissingColumn(full.error)) return full;
  // Pre-migration fallback before `learning` / `forums` columns are installed
  const withForums = await db
    .from('mobile_push_preference')
    .select('all_enabled, event_announcements, inbox, news, blogs, jobs, resources, forums, updated_at')
    .eq('tenant_id', tenantId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!withForums.error || !isMissingColumn(withForums.error)) return withForums;
  return db
    .from('mobile_push_preference')
    .select('all_enabled, event_announcements, inbox, news, blogs, jobs, resources, updated_at')
    .eq('tenant_id', tenantId)
    .eq('user_id', userId)
    .maybeSingle();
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

  const [{ data: prefRow, error: prefErr }, resourceInterests, mutedForumThreadCount] = await Promise.all([
    readUserPreferenceRow(db, viewer.tenantId, viewer.userId),
    loadMemberResourceInterests(db, viewer.tenantId, viewer.memberId),
    countMutedForumThreads(db, viewer.tenantId, viewer.userId),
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
    mutedForumThreadCount,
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
  const { data: existing, error: readErr } = await readUserPreferenceRow(
    db,
    viewer.tenantId,
    viewer.userId,
  );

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
    forums: existing ? existing.forums !== false : true,
    learning: existing ? existing.learning !== false : true,
    ...patch,
    updated_at: new Date().toISOString(),
  };

  let { data: saved, error: upsertErr } = await db
    .from('mobile_push_preference')
    .upsert(merged, { onConflict: 'tenant_id,user_id' })
    .select('all_enabled, event_announcements, inbox, news, blogs, jobs, resources, forums, learning, updated_at')
    .single();

  if (upsertErr && isMissingColumn(upsertErr)) {
    if (Object.prototype.hasOwnProperty.call(patch, 'learning')) {
      throw mobileNotificationsError(
        503,
        'Learning push preferences are not installed yet.',
        MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
      );
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'forums')) {
      throw mobileNotificationsError(
        503,
        'Forum push preferences are not installed yet.',
        MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
      );
    }
    const { forums: _unusedForums, learning: _unusedLearning, ...legacyMerged } = merged;
    ({ data: saved, error: upsertErr } = await db
      .from('mobile_push_preference')
      .upsert(legacyMerged, { onConflict: 'tenant_id,user_id' })
      .select('all_enabled, event_announcements, inbox, news, blogs, jobs, resources, updated_at')
      .single());
  }

  if (upsertErr) throw mobileNotificationsUnavailable(upsertErr);

  const [resourceInterests, mutedForumThreadCount] = await Promise.all([
    loadMemberResourceInterests(db, viewer.tenantId, viewer.memberId),
    countMutedForumThreads(db, viewer.tenantId, viewer.userId),
  ]);

  return {
    scope: viewerScope(viewer),
    preferences: formatPreferenceRow(saved),
    availableTopics: viewer.availableTopics,
    resourceInterests,
    mutedForumThreadCount,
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

const MAX_BULK_THREAD_IDS = 100;
const MAX_QUERY_THREAD_IDS = 50;

function formatThreadOverrideState(enabledVal, { allEnabled, forumsTopicEnabled }) {
  const override = enabledVal === false
    ? 'muted'
    : (enabledVal === true ? 'enabled' : 'default');
  const muted = enabledVal === false;
  const effectiveEnabled = Boolean(allEnabled && forumsTopicEnabled && !muted);
  return {
    enabled: enabledVal === undefined ? null : enabledVal,
    muted,
    override,
    effectiveEnabled,
  };
}

function parseThreadEnabledInput(input) {
  const hasEnabled = Object.prototype.hasOwnProperty.call(input, 'enabled');
  const hasMuted = Object.prototype.hasOwnProperty.call(input, 'muted');
  if (!hasEnabled && !hasMuted) {
    throw mobileNotificationsError(
      400,
      'Provide enabled (boolean or null) or muted (boolean).',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }
  if (hasEnabled) {
    if (input.enabled !== null && typeof input.enabled !== 'boolean') {
      throw mobileNotificationsError(
        400,
        'enabled must be a boolean or null',
        MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
      );
    }
    return input.enabled;
  }
  if (typeof input.muted !== 'boolean') {
    throw mobileNotificationsError(
      400,
      'muted must be a boolean',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }
  return input.muted ? false : true;
}

/**
 * Best-effort lookup of a viewer's saved per-thread overrides for a set of thread IDs.
 * Returns a Map<threadId, boolean> (missing key = default/inherited).
 * Tolerates pre-migration 42P01/PGRST205 by returning an empty Map.
 */
export async function loadViewerForumThreadPreferenceMap(db, tenantId, userId, threadIds = []) {
  const map = new Map();
  if (!db || !tenantId || !userId || !Array.isArray(threadIds) || threadIds.length === 0) {
    return map;
  }
  const uniqueIds = [...new Set(threadIds.filter((id) => typeof id === 'string' && UUID_RE.test(id)))];
  if (uniqueIds.length === 0) return map;

  const { data, error } = await db
    .from('mobile_push_forum_thread_preference')
    .select('thread_id, enabled')
    .eq('tenant_id', tenantId)
    .eq('user_id', String(userId))
    .in('thread_id', uniqueIds);

  if (error) {
    if (isMissingTable(error)) return map;
    throw mobileNotificationsUnavailable(error);
  }
  for (const row of data || []) {
    if (row?.thread_id && typeof row.enabled === 'boolean') {
      map.set(row.thread_id, row.enabled);
    }
  }
  return map;
}

async function enrichForumThreadMetadata(db, tenantId, threadIds) {
  const metaByThreadId = new Map();
  if (!threadIds || threadIds.length === 0) return metaByThreadId;

  const { data: threads, error: tErr } = await db
    .from('forum_thread')
    .select('id, title, category_id, is_hidden, last_post_at, created_at')
    .eq('tenant_id', tenantId)
    .in('id', threadIds);
  if (tErr) throw mobileNotificationsUnavailable(tErr);

  const catIds = [...new Set((threads || []).map((t) => t.category_id).filter(Boolean))];
  const catById = new Map();
  const groupIds = new Set();

  if (catIds.length > 0) {
    const { data: cats, error: cErr } = await db
      .from('forum_category')
      .select('id, name, group_id, is_active')
      .eq('tenant_id', tenantId)
      .in('id', catIds);
    if (cErr) throw mobileNotificationsUnavailable(cErr);
    for (const c of cats || []) {
      catById.set(c.id, c);
      if (c.group_id) groupIds.add(c.group_id);
    }
  }

  const groupById = new Map();
  if (groupIds.size > 0) {
    const { data: groups, error: gErr } = await db
      .from('member_group')
      .select('id, name')
      .eq('tenant_id', tenantId)
      .in('id', [...groupIds]);
    if (gErr) throw mobileNotificationsUnavailable(gErr);
    for (const g of groups || []) {
      groupById.set(g.id, g);
    }
  }

  for (const t of threads || []) {
    if (t.is_hidden === true) continue;
    const cat = catById.get(t.category_id) || null;
    const group = cat?.group_id ? (groupById.get(cat.group_id) || null) : null;
    metaByThreadId.set(t.id, {
      threadId: t.id,
      title: t.title || '',
      categoryId: t.category_id || null,
      categoryName: cat?.name || null,
      groupId: cat?.group_id || null,
      groupName: group?.name || null,
      lastPostAt: t.last_post_at || t.created_at || null,
    });
  }
  return metaByThreadId;
}

/**
 * List or look up per-thread forum push notification preferences for the current user.
 *
 * Query params:
 * - threadId=<uuid>              Look up a single thread (returns default state if no override exists)
 * - threadIds=<uuid>,<uuid>,...  Batch look up up to 50 threads
 * - groupId=<uuid>               Filter saved overrides to a specific member group's forum
 * - filter=muted|all             When listing saved overrides (no threadId/threadIds), default 'muted'
 */
export async function getMobileForumThreadPreferences(db, viewer, query = {}) {
  const { data: prefRow, error: prefErr } = await readUserPreferenceRow(
    db,
    viewer.tenantId,
    viewer.userId,
  );
  if (prefErr && !isMissingTable(prefErr)) {
    throw mobileNotificationsUnavailable(prefErr);
  }
  const formattedPrefs = formatPreferenceRow(prefRow);
  const allEnabled = formattedPrefs.allEnabled;
  const forumsTopicEnabled = formattedPrefs.topics.forums;

  const cleanThreadId = typeof query.threadId === 'string' && query.threadId.trim()
    ? query.threadId.trim()
    : null;
  if (cleanThreadId && !UUID_RE.test(cleanThreadId)) {
    throw mobileNotificationsError(
      400,
      'threadId must be a valid UUID',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  let requestedIds = null;
  if (cleanThreadId) {
    requestedIds = [cleanThreadId];
  } else if (typeof query.threadIds === 'string' && query.threadIds.trim()) {
    const parts = query.threadIds.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > MAX_QUERY_THREAD_IDS) {
      throw mobileNotificationsError(
        400,
        `At most ${MAX_QUERY_THREAD_IDS} threadIds may be requested at once.`,
        MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
      );
    }
    for (const id of parts) {
      if (!UUID_RE.test(id)) {
        throw mobileNotificationsError(
          400,
          'All threadIds must be valid UUIDs',
          MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
        );
      }
    }
    requestedIds = [...new Set(parts)];
  }

  const cleanGroupId = typeof query.groupId === 'string' && query.groupId.trim()
    ? query.groupId.trim()
    : null;
  if (cleanGroupId && !UUID_RE.test(cleanGroupId)) {
    throw mobileNotificationsError(
      400,
      'groupId must be a valid UUID',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const filter = query.filter === 'all' ? 'all' : 'muted';

  let prefQuery = db
    .from('mobile_push_forum_thread_preference')
    .select('thread_id, enabled, updated_at')
    .eq('tenant_id', viewer.tenantId)
    .eq('user_id', viewer.userId);

  if (requestedIds) {
    prefQuery = prefQuery.in('thread_id', requestedIds);
  } else if (filter === 'muted') {
    prefQuery = prefQuery.eq('enabled', false);
  }

  const { data: rows, error: rowsErr } = await prefQuery;
  if (rowsErr) {
    if (isMissingTable(rowsErr)) {
      throw mobileNotificationsError(
        503,
        'Forum thread push preferences are not installed yet.',
        MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
      );
    }
    throw mobileNotificationsUnavailable(rowsErr);
  }

  const rowByThreadId = new Map();
  for (const r of rows || []) {
    rowByThreadId.set(r.thread_id, r);
  }

  const idsToLoad = requestedIds || [...rowByThreadId.keys()];
  const metaMap = await enrichForumThreadMetadata(db, viewer.tenantId, idsToLoad);

  const items = [];
  for (const tid of idsToLoad) {
    const meta = metaMap.get(tid);
    if (!meta) continue;
    if (cleanGroupId && meta.groupId !== cleanGroupId) continue;
    const saved = rowByThreadId.get(tid) || null;
    const state = formatThreadOverrideState(saved ? saved.enabled : null, {
      allEnabled,
      forumsTopicEnabled,
    });
    items.push({
      ...meta,
      ...state,
      updatedAt: saved?.updated_at || null,
    });
  }

  if (!requestedIds) {
    items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }

  return {
    scope: viewerScope(viewer),
    allEnabled,
    forumsTopicEnabled,
    items,
  };
}

/**
 * Silence, explicitly enable, or reset (null) push notifications for one forum thread.
 */
export async function setMobileForumThreadPreference(db, viewer, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw mobileNotificationsError(
      400,
      'Request body must be a JSON object',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const threadId = typeof input.threadId === 'string' ? input.threadId.trim() : '';
  if (!UUID_RE.test(threadId)) {
    throw mobileNotificationsError(
      400,
      'threadId must be a valid UUID',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const enabled = parseThreadEnabledInput(input);

  // Verify the thread exists in this tenant and is visible.
  const { data: thread, error: threadErr } = await db
    .from('forum_thread')
    .select('id, title, category_id, is_hidden')
    .eq('tenant_id', viewer.tenantId)
    .eq('id', threadId)
    .maybeSingle();

  if (threadErr) throw mobileNotificationsUnavailable(threadErr);
  if (!thread || thread.is_hidden === true) {
    throw mobileNotificationsError(
      404,
      'Forum thread not found',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const nowIso = new Date().toISOString();
  let updatedAt = null;

  if (enabled === null) {
    const { error: delErr } = await db
      .from('mobile_push_forum_thread_preference')
      .delete()
      .eq('tenant_id', viewer.tenantId)
      .eq('user_id', viewer.userId)
      .eq('thread_id', threadId);
    if (delErr) {
      if (isMissingTable(delErr)) {
        throw mobileNotificationsError(
          503,
          'Forum thread push preferences are not installed yet.',
          MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
        );
      }
      throw mobileNotificationsUnavailable(delErr);
    }
  } else {
    const { data: saved, error: upsertErr } = await db
      .from('mobile_push_forum_thread_preference')
      .upsert(
        {
          tenant_id: viewer.tenantId,
          user_id: viewer.userId,
          member_id: viewer.memberId || null,
          thread_id: threadId,
          enabled,
          updated_at: nowIso,
        },
        { onConflict: 'tenant_id,user_id,thread_id' },
      )
      .select('thread_id, enabled, updated_at')
      .single();

    if (upsertErr) {
      if (isMissingTable(upsertErr)) {
        throw mobileNotificationsError(
          503,
          'Forum thread push preferences are not installed yet.',
          MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
        );
      }
      throw mobileNotificationsUnavailable(upsertErr);
    }
    updatedAt = saved?.updated_at || nowIso;
  }

  const [{ data: prefRow }, mutedForumThreadCount] = await Promise.all([
    readUserPreferenceRow(db, viewer.tenantId, viewer.userId),
    countMutedForumThreads(db, viewer.tenantId, viewer.userId),
  ]);
  const formattedPrefs = formatPreferenceRow(prefRow);
  const state = formatThreadOverrideState(enabled, {
    allEnabled: formattedPrefs.allEnabled,
    forumsTopicEnabled: formattedPrefs.topics.forums,
  });

  return {
    scope: viewerScope(viewer),
    threadId,
    title: thread.title || '',
    categoryId: thread.category_id || null,
    allEnabled: formattedPrefs.allEnabled,
    forumsTopicEnabled: formattedPrefs.topics.forums,
    ...state,
    mutedForumThreadCount,
    updatedAt,
  };
}

/**
 * Bulk-update per-thread forum push preferences, or clear all muted threads in one tap.
 */
export async function bulkSetMobileForumThreadPreferences(db, viewer, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw mobileNotificationsError(
      400,
      'Request body must be a JSON object',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  if (input.clearAllMuted === true) {
    const { error: delErr } = await db
      .from('mobile_push_forum_thread_preference')
      .delete()
      .eq('tenant_id', viewer.tenantId)
      .eq('user_id', viewer.userId)
      .eq('enabled', false);

    if (delErr) {
      if (isMissingTable(delErr)) {
        throw mobileNotificationsError(
          503,
          'Forum thread push preferences are not installed yet.',
          MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
        );
      }
      throw mobileNotificationsUnavailable(delErr);
    }

    const mutedForumThreadCount = await countMutedForumThreads(db, viewer.tenantId, viewer.userId);
    return {
      scope: viewerScope(viewer),
      clearedAllMuted: true,
      updatedCount: null,
      mutedForumThreadCount,
    };
  }

  if (!Array.isArray(input.threadIds) || input.threadIds.length === 0) {
    throw mobileNotificationsError(
      400,
      'Provide clearAllMuted: true or a non-empty threadIds array.',
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }
  if (input.threadIds.length > MAX_BULK_THREAD_IDS) {
    throw mobileNotificationsError(
      400,
      `At most ${MAX_BULK_THREAD_IDS} threadIds may be updated at once.`,
      MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
    );
  }
  const uniqueIds = [...new Set(input.threadIds.map((id) => (typeof id === 'string' ? id.trim() : '')))];
  for (const id of uniqueIds) {
    if (!UUID_RE.test(id)) {
      throw mobileNotificationsError(
        400,
        'All threadIds must be valid UUIDs',
        MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
      );
    }
  }

  const enabled = parseThreadEnabledInput(input);

  // Restrict to visible threads belonging to this tenant.
  const { data: validThreads, error: tErr } = await db
    .from('forum_thread')
    .select('id, is_hidden')
    .eq('tenant_id', viewer.tenantId)
    .in('id', uniqueIds);
  if (tErr) throw mobileNotificationsUnavailable(tErr);

  const validIds = (validThreads || [])
    .filter((t) => t.is_hidden !== true)
    .map((t) => t.id);

  if (validIds.length === 0) {
    const mutedForumThreadCount = await countMutedForumThreads(db, viewer.tenantId, viewer.userId);
    return {
      scope: viewerScope(viewer),
      updatedThreadIds: [],
      updatedCount: 0,
      mutedForumThreadCount,
    };
  }

  if (enabled === null) {
    const { error: delErr } = await db
      .from('mobile_push_forum_thread_preference')
      .delete()
      .eq('tenant_id', viewer.tenantId)
      .eq('user_id', viewer.userId)
      .in('thread_id', validIds);
    if (delErr) {
      if (isMissingTable(delErr)) {
        throw mobileNotificationsError(
          503,
          'Forum thread push preferences are not installed yet.',
          MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
        );
      }
      throw mobileNotificationsUnavailable(delErr);
    }
  } else {
    const nowIso = new Date().toISOString();
    const rows = validIds.map((threadId) => ({
      tenant_id: viewer.tenantId,
      user_id: viewer.userId,
      member_id: viewer.memberId || null,
      thread_id: threadId,
      enabled,
      updated_at: nowIso,
    }));
    const { error: upsertErr } = await db
      .from('mobile_push_forum_thread_preference')
      .upsert(rows, { onConflict: 'tenant_id,user_id,thread_id' });
    if (upsertErr) {
      if (isMissingTable(upsertErr)) {
        throw mobileNotificationsError(
          503,
          'Forum thread push preferences are not installed yet.',
          MOBILE_NOTIFICATIONS_ERROR_CODES.NOT_READY,
        );
      }
      throw mobileNotificationsUnavailable(upsertErr);
    }
  }

  const mutedForumThreadCount = await countMutedForumThreads(db, viewer.tenantId, viewer.userId);
  return {
    scope: viewerScope(viewer),
    updatedThreadIds: validIds,
    updatedCount: validIds.length,
    enabled,
    muted: enabled === false,
    mutedForumThreadCount,
  };
}
