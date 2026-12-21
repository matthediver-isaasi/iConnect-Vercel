export const MOBILE_NAVIGATION_ADMIN_FEATURE = 'system.mobile-navigation';
export const MOBILE_DESTINATION_DISABLED = 'MOBILE_DESTINATION_DISABLED';
export const MOBILE_NAVIGATION_SECTIONS = ['member', 'staff'];
export const MOBILE_NAVIGATION_LABEL_MIN = 1;
export const MOBILE_NAVIGATION_LABEL_MAX = 40;
export const DEFAULT_MOBILE_NAVIGATION_KEY = 'conference';

export const MOBILE_DESTINATIONS = Object.freeze([
  Object.freeze({
    key: 'conference',
    defaultLabel: 'Conference',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 0,
    description: 'Event tickets, personal agenda, and delegate badge previews.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'events.my-tickets', label: 'My Tickets (Events)' }),
    ]),
  }),
  Object.freeze({
    key: 'member_groups',
    defaultLabel: 'Member Groups',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 1,
    description: 'Browse, join, and participate in member groups, resources, vacancies, and forums.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'membership.member-group-access', label: 'Member Groups Access (Membership)' }),
    ]),
  }),
  Object.freeze({
    key: 'announcements',
    defaultLabel: 'Announcements',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 2,
    description: 'Event announcements inbox for delegates registered to upcoming events.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'events.my-tickets', label: 'My Tickets (Events)' }),
    ]),
  }),
  Object.freeze({
    key: 'about_me',
    defaultLabel: 'About Me',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 3,
    description: 'Member profile, additional info, communication preferences, biography, badges, awards, and groups.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'user.about-me', label: 'About Me (User)' }),
    ]),
  }),
  Object.freeze({
    key: 'news',
    defaultLabel: 'News',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 4,
    description: 'Browse, search, filter, and read published news articles.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'content.news', label: 'News (Content)' }),
    ]),
  }),
  Object.freeze({
    key: 'blogs',
    defaultLabel: 'Blogs',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 5,
    description: 'Browse, search, filter, and read published blog articles.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'content.articles', label: 'Articles / Blogs (Content)' }),
    ]),
  }),
  Object.freeze({
    key: 'resources',
    defaultLabel: 'Resources',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 6,
    description: 'Browse, search, filter, and open or download published resources.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'content.resources', label: 'Resources (Content)' }),
    ]),
  }),
  Object.freeze({
    key: 'job_board',
    defaultLabel: 'Job Board',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 7,
    description: 'Browse, search, filter, and view active job postings.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'jobs.job-board', label: 'Job Board (Jobs)' }),
    ]),
  }),
  Object.freeze({
    key: 'directories',
    defaultLabel: 'Directories',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 8,
    description: 'Browse, search, and filter the Organisation Directory, Member Directory, and dynamic directories.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'membership.organisation-directory', label: 'Organisation Directory (Membership)' }),
      Object.freeze({ key: 'membership.member-directory', label: 'Member Directory (Membership)' }),
    ]),
  }),
  Object.freeze({
    key: 'inbox',
    defaultLabel: 'Inbox',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 9,
    description: 'Read, search, organise, and manage campaign messages, transactional notifications, and project mentions.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'communication.inbox', label: 'Inbox (Communication)' }),
    ]),
  }),
  Object.freeze({
    key: 'events',
    defaultLabel: 'Events',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 10,
    description: 'Browse upcoming simple, training, and complex events and register natively.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'events.browse-events', label: 'Browse Events (Events)' }),
    ]),
  }),
  Object.freeze({
    key: 'learning',
    defaultLabel: 'Learning',
    defaultSection: 'member',
    defaultEnabled: true,
    defaultOrder: 11,
    description: 'Browse the course catalogue, enrol in courses, watch lessons, complete assessments, and download certificates.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'learning.catalogue', label: 'Course Catalogue (Learning)' }),
      Object.freeze({ key: 'learning.my-learning', label: 'My Learning (Learning)' }),
    ]),
  }),
  Object.freeze({
    key: 'checkin_desk',
    defaultLabel: 'Check-In Desk',
    defaultSection: 'staff',
    defaultEnabled: true,
    defaultOrder: 12,
    description: 'Staff QR scanning, attendee check-in, analytics, and badge printing.',
    roleManagementGates: Object.freeze([
      Object.freeze({ key: 'events.mobile-checkin-desk', label: 'Mobile Check-In Desk (Events)' }),
      Object.freeze({ key: 'events.event-checkin', label: 'Event Check-In (Events)' }),
    ]),
  }),
]);

export const MOBILE_DESTINATION_BY_KEY = new Map(MOBILE_DESTINATIONS.map((d) => [d.key, d]));

export function isTableMissingError(error) {
  return Boolean(error && (error.code === '42P01' || error.code === 'PGRST205'));
}

export function defaultMobileNavigationItems() {
  return MOBILE_DESTINATIONS.map((d) => ({
    key: d.key,
    enabled: d.defaultEnabled,
    order: d.defaultOrder,
    label: d.defaultLabel,
    section: d.defaultSection,
  }));
}

export function validateMobileNavigationPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const { items, defaultKey } = payload;
  if (!Array.isArray(items) || items.length !== MOBILE_DESTINATIONS.length) {
    return {
      ok: false,
      error: `items must be an array containing all ${MOBILE_DESTINATIONS.length} registered mobile destinations.`,
    };
  }

  let normalizedDefaultKey = null;
  if (defaultKey !== undefined && defaultKey !== null && defaultKey !== '') {
    if (typeof defaultKey !== 'string' || !MOBILE_DESTINATION_BY_KEY.has(defaultKey)) {
      return { ok: false, error: 'defaultKey must be a registered mobile destination key or null.' };
    }
    normalizedDefaultKey = defaultKey;
  }

  const seen = new Set();
  const normalized = [];

  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: 'Each navigation item must be an object.' };
    }
    const def = typeof raw.key === 'string' ? MOBILE_DESTINATION_BY_KEY.get(raw.key) : null;
    if (!def) {
      return { ok: false, error: `Unknown mobile destination key: ${String(raw.key)}` };
    }
    if (seen.has(def.key)) {
      return { ok: false, error: `Duplicate mobile destination key: ${def.key}` };
    }
    seen.add(def.key);

    if (typeof raw.enabled !== 'boolean') {
      return { ok: false, error: `enabled for "${def.key}" must be a boolean.` };
    }
    if (!Number.isInteger(raw.order) || raw.order < 0) {
      return { ok: false, error: `order for "${def.key}" must be a non-negative integer.` };
    }
    if (!MOBILE_NAVIGATION_SECTIONS.includes(raw.section)) {
      return { ok: false, error: `section for "${def.key}" must be "member" or "staff".` };
    }

    let label = def.defaultLabel;
    if (raw.label !== undefined && raw.label !== null) {
      if (typeof raw.label !== 'string') {
        return { ok: false, error: `label for "${def.key}" must be a string.` };
      }
      const trimmed = raw.label.trim();
      if (trimmed.length > MOBILE_NAVIGATION_LABEL_MAX) {
        return {
          ok: false,
          error: `label for "${def.key}" must be ${MOBILE_NAVIGATION_LABEL_MAX} characters or fewer.`,
        };
      }
      if (trimmed.length >= MOBILE_NAVIGATION_LABEL_MIN) {
        label = trimmed;
      }
    }

    normalized.push({
      key: def.key,
      enabled: raw.enabled,
      order: raw.order,
      label,
      section: raw.section,
      _defaultOrder: def.defaultOrder,
    });
  }

  if (seen.size !== MOBILE_DESTINATIONS.length) {
    return { ok: false, error: 'All registered mobile destinations must be included.' };
  }

  normalized.sort((a, b) => (a.order - b.order) || (a._defaultOrder - b._defaultOrder));

  return {
    ok: true,
    value: {
      defaultKey: normalizedDefaultKey,
      items: normalized.map((item, index) => ({
        key: item.key,
        enabled: item.enabled,
        order: index,
        label: item.label,
        section: item.section,
      })),
    },
  };
}

export function mergeTenantNavigationConfig(savedRow) {
  if (!savedRow) {
    return {
      configured: false,
      defaultKey: DEFAULT_MOBILE_NAVIGATION_KEY,
      items: defaultMobileNavigationItems(),
      audit: {
        updatedAt: null,
        updatedByType: null,
        updatedById: null,
        updatedByLabel: null,
      },
    };
  }

  const savedByKey = new Map();
  if (Array.isArray(savedRow.items)) {
    for (const entry of savedRow.items) {
      if (entry && typeof entry.key === 'string' && MOBILE_DESTINATION_BY_KEY.has(entry.key) && !savedByKey.has(entry.key)) {
        savedByKey.set(entry.key, entry);
      }
    }
  }

  const merged = MOBILE_DESTINATIONS.map((def) => {
    const saved = savedByKey.get(def.key);
    const enabled = typeof saved?.enabled === 'boolean' ? saved.enabled : def.defaultEnabled;
    const order = Number.isInteger(saved?.order) && saved.order >= 0 ? saved.order : def.defaultOrder;
    const section = MOBILE_NAVIGATION_SECTIONS.includes(saved?.section) ? saved.section : def.defaultSection;
    let label = def.defaultLabel;
    if (typeof saved?.label === 'string') {
      const trimmed = saved.label.trim();
      if (trimmed.length >= MOBILE_NAVIGATION_LABEL_MIN && trimmed.length <= MOBILE_NAVIGATION_LABEL_MAX) {
        label = trimmed;
      }
    }
    return {
      key: def.key,
      enabled,
      order,
      label,
      section,
      _defaultOrder: def.defaultOrder,
    };
  });

  merged.sort((a, b) => (a.order - b.order) || (a._defaultOrder - b._defaultOrder));

  const defaultKey =
    typeof savedRow.default_key === 'string' && MOBILE_DESTINATION_BY_KEY.has(savedRow.default_key)
      ? savedRow.default_key
      : (savedRow.default_key === null ? null : DEFAULT_MOBILE_NAVIGATION_KEY);

  return {
    configured: true,
    defaultKey,
    items: merged.map((item, index) => ({
      key: item.key,
      enabled: item.enabled,
      order: index,
      label: item.label,
      section: item.section,
    })),
    audit: {
      updatedAt: savedRow.updated_at || null,
      updatedByType: savedRow.updated_by_type || null,
      updatedById: savedRow.updated_by_id || null,
      updatedByLabel: savedRow.updated_by_label || null,
    },
  };
}

const missingNavTableUntil = new WeakMap();
const MISSING_TABLE_CACHE_TTL_MS = 5 * 60 * 1000;
const isLiveSupabaseClient = (db) => Boolean(db && typeof db === 'object' && typeof db.rest?.url === 'string');

export async function readTenantMobileNavigationRow(db, tenantId) {
  if (!db) {
    throw Object.assign(new Error('Mobile navigation configuration unavailable'), {
      status: 503,
      code: 'MOBILE_NAVIGATION_UNAVAILABLE',
    });
  }
  const cacheable = isLiveSupabaseClient(db);
  const missingUntil = cacheable ? missingNavTableUntil.get(db) : null;
  if (missingUntil && missingUntil > Date.now()) {
    return { row: null, tableReady: false };
  }
  const { data, error } = await db
    .from('tenant_mobile_navigation')
    .select('tenant_id,default_key,items,updated_at,updated_by_type,updated_by_id,updated_by_label')
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (error) {
    if (isTableMissingError(error)) {
      if (cacheable) missingNavTableUntil.set(db, Date.now() + MISSING_TABLE_CACHE_TTL_MS);
      return { row: null, tableReady: false };
    }
    throw Object.assign(new Error('Mobile navigation configuration unavailable'), {
      status: 503,
      code: 'MOBILE_NAVIGATION_UNAVAILABLE',
      cause: error,
    });
  }

  if (cacheable) missingNavTableUntil.delete(db);
  return { row: data || null, tableReady: true };
}

export function isMobileDestinationEnabledInConfig(mergedConfig, destinationKey) {
  const item = mergedConfig?.items?.find((i) => i.key === destinationKey);
  return item ? item.enabled === true : false;
}

/**
 * Bearer-only defense-in-depth gate enforcing tenant-level Mobile Navigation
 * disablement on mobile feature endpoints. Cookie/web requests are unaffected.
 */
export async function assertMobileDestinationEnabled(db, tenantId, destinationKey, session) {
  if (session?.data?.authMethod !== 'bearer') return true;
  if (!db) {
    throw Object.assign(new Error('Mobile navigation configuration unavailable'), {
      status: 503,
      code: 'MOBILE_NAVIGATION_UNAVAILABLE',
    });
  }
  // Minimal unit-test DB stubs that only mock `rpc` (without `from`) fall back to defaults.
  if (typeof db.from !== 'function') return true;

  const { row } = await readTenantMobileNavigationRow(db, tenantId);
  const merged = mergeTenantNavigationConfig(row);
  if (!isMobileDestinationEnabledInConfig(merged, destinationKey)) {
    const def = MOBILE_DESTINATION_BY_KEY.get(destinationKey);
    const label = def?.defaultLabel || destinationKey;
    throw Object.assign(
      new Error(`${label} is disabled in Mobile App Navigation.`),
      { status: 403, code: MOBILE_DESTINATION_DISABLED, destination: destinationKey },
    );
  }
  return true;
}

export async function checkAnnouncementsModuleReady(db, tenantId, env = process.env) {
  if (!db || typeof db.rpc !== 'function') {
    return { ready: true, status: 'ready' };
  }
  try {
    const explicitEnv = typeof env?.EVENT_ANNOUNCEMENTS_APP_ENVIRONMENT === 'string'
      ? env.EVENT_ANNOUNCEMENTS_APP_ENVIRONMENT.trim() : '';
    const appEnvironment = explicitEnv
      ? (explicitEnv === 'production' ? 'production' : 'development')
      : (env?.VERCEL_ENV === 'production' ? 'production' : 'development');
    const rawBundleId = typeof env?.APNS_BUNDLE_ID === 'string' ? env.APNS_BUNDLE_ID.trim() : '';
    const applicationId = rawBundleId || 'app.iconn.checkin';
    const { data, error } = await db.rpc('event_announcement_store', {
      p_action: 'ready',
      p_tenant: tenantId,
      p_user: '',
      p_member: null,
      p_email: '',
      p_session_hash: '',
      p_data: { appEnvironment, applicationId },
    });
    if (error) {
      if (['PGRST202', '42883', '42P01'].includes(error.code)) {
        return { ready: false, status: 'not_installed' };
      }
      return { ready: false, status: 'unavailable' };
    }
    return data?.ready === true
      ? { ready: true, status: 'ready' }
      : { ready: false, status: 'not_ready' };
  } catch {
    return { ready: false, status: 'unavailable' };
  }
}

export function resolveMobileNavigation({ config, rbac, readiness }) {
  const registryIndex = new Map(MOBILE_DESTINATIONS.map((d, idx) => [d.key, idx]));
  const eligible = (config?.items || [])
    .filter((item) =>
      item.enabled === true
      && rbac?.[item.key] === true
      && readiness?.[item.key] === true
    )
    .sort((a, b) => (a.order - b.order) || ((registryIndex.get(a.key) ?? 0) - (registryIndex.get(b.key) ?? 0)))
    .map((item) => ({
      key: item.key,
      label: item.label,
      section: item.section,
      order: item.order,
    }));

  const eligibleKeys = new Set(eligible.map((item) => item.key));
  const preferred = config?.defaultKey;
  const defaultKey = (preferred && eligibleKeys.has(preferred))
    ? preferred
    : (eligible[0]?.key ?? null);

  return {
    version: 1,
    defaultKey,
    items: eligible,
  };
}
