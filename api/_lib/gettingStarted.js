/**
 * The guided workspace for new self-serve tenants.
 *
 * A tenant is enrolled when its setup wizard is finished (onboarding.js writes
 * onboarding_data.getting_started). Task completion and skips are shared by the
 * workspace; minimise and dismiss belong to one administrator.
 */
import { loadTenantPackage } from './packageAccess.js';
import { computeEffectiveAccess } from '../../shared/packageAccess.js';
import { isResourceExcluded } from './roleVisibility.js';
import { guidePriorities } from '../../shared/onboardingOptions.js';
import { sampleExclusion } from './sampleRegister.js';

export const GUIDE_MARKER = 'getting_started';
const TASK_TABLE = 'tenant_getting_started_task';
const ADMIN_TABLE = 'tenant_getting_started_admin';
const MISSING = new Set(['42P01', 'PGRST205']);

const must = ({ data, error }) => {
  if (error) throw error;
  return data;
};

async function loadEnrolledTenant(db, tenantId) {
  const tenant = must(await db.from('tenant')
    .select('id, logo_url, onboarding_data').eq('id', tenantId).maybeSingle());
  return tenant?.onboarding_data?.[GUIDE_MARKER]?.enabled_at ? tenant : null;
}

/** Null (offer everything) when the package cannot be read, as in the wizard. */
async function packageAccess(db, tenantId) {
  const loaded = await loadTenantPackage(db, tenantId).catch(() => null);
  return loaded?.plan?.features ? computeEffectiveAccess(loaded.plan, loaded.override) : null;
}

/** A table this installation lacks, or an unreadable one, never completes a task. */
async function hasRecord(db, tenantId, check) {
  let query = db.from(check.table).select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId);
  if (check.match) query = query.match(check.match);
  if (check.notNull) query = query.not(check.notNull, 'is', null);
  const withoutSamples = await sampleExclusion(db, tenantId, check.table);
  const { count, error } = await withoutSamples(query);
  if (error) console.warn(`[gettingStarted] could not check ${check.table}:`, error.message);
  return !error && count > 0;
}

const SAMPLE_TABLES = ['member', 'organization', 'event', 'resource', 'blog_post'];

async function anyRecord(db, tenantId, checks) {
  for (const check of checks) {
    if (await hasRecord(db, tenantId, check)) return true;
  }
  return false;
}

/** Services marked "connect now" in setup; the wizard promises to list them here. */
function connectionTasks(db, tenant) {
  const wanted = Object.entries(tenant.onboarding_data.integration_intent || {})
    .filter(([, intent]) => intent === 'connect_now').map(([type]) => type);
  if (!wanted.length) return [];
  return [{
    key: 'connections', label: 'Connect the services you chose', link: '/admin/integrations',
    detect: async () => (await Promise.all(wanted.map((type) => hasRecord(db, tenant.id,
      { table: 'tenant_integrations', match: { integration_type: type, is_enabled: true } })))).every(Boolean),
  }];
}

function taskDefinitions(db, tenant, access) {
  return [
    { key: 'create_workspace', label: 'Create your workspace', essential: true, detect: async () => true },
    { key: 'personalise', label: 'Personalise your experience', essential: true, detect: async () => true },
    {
      // The wizard saves a default colour, so only a logo shows real branding.
      key: 'branding', label: 'Add your organisation branding', link: '/admin/branding', essential: true,
      detect: async () => Boolean(tenant.logo_url),
    },
    ...guidePriorities(tenant.onboarding_data, access).map((item) => ({
      key: `priority_${item.code}`, label: item.label, link: item.link, chosen: item.chosen,
      detect: () => anyRecord(db, tenant.id, item.checks),
    })),
    ...connectionTasks(db, tenant),
  ];
}

/** Null when this tenant has no guide (not enrolled, or its tables are not installed). */
export async function loadGuide(db, tenantId, adminKey) {
  const tenant = await loadEnrolledTenant(db, tenantId);
  if (!tenant) return null;

  const [stored, preference] = await Promise.all([
    db.from(TASK_TABLE).select('task_key, completed_at, skipped_at').eq('tenant_id', tenantId),
    db.from(ADMIN_TABLE).select('minimised, dismissed_at').eq('tenant_id', tenantId).eq('admin_key', adminKey).maybeSingle(),
  ]);
  const missing = [stored.error, preference.error].find(Boolean);
  if (missing && MISSING.has(missing.code)) {
    console.warn('[gettingStarted] guide tables are not installed');
    return null;
  }
  const state = new Map(must(stored).map((row) => [row.task_key, row]));
  const mine = must(preference);

  const access = await packageAccess(db, tenantId);
  const firstCompletions = [];
  const tasks = await Promise.all(taskDefinitions(db, tenant, access).map(async ({ detect, ...task }) => {
    const row = state.get(task.key);
    let done = Boolean(row?.completed_at);
    if (!done && await detect()) {
      done = true;
      firstCompletions.push({ tenant_id: tenantId, task_key: task.key, completed_at: new Date().toISOString() });
    }
    return { ...task, essential: Boolean(task.essential), done, skipped: !done && !task.essential && Boolean(row?.skipped_at) };
  }));
  if (firstCompletions.length) {
    // Only these columns are written, so another administrator's skip survives.
    const { error } = await db.from(TASK_TABLE).upsert(firstCompletions, { onConflict: 'tenant_id,task_key' });
    if (error) console.warn('[gettingStarted] could not save completion:', error.message);
  }

  const done = tasks.filter((task) => task.done).length;
  const skipped = tasks.filter((task) => task.skipped).length;
  const total = tasks.length - skipped;
  return {
    tasks,
    progress: { done, total, outstanding: total - done, skipped },
    complete: total === done,
    sampleContentPresent: await anyRecord(db, tenantId,
      SAMPLE_TABLES.map((table) => ({ table, match: { is_sample: true } }))),
    minimised: Boolean(mine?.minimised),
    dismissed: Boolean(mine?.dismissed_at),
  };
}

export class GuideError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function updateGuide(db, tenantId, adminKey, { action, taskKey, minimised } = {}) {
  const guide = await loadGuide(db, tenantId, adminKey);
  if (!guide) throw new GuideError(404, 'Getting started is not available for this workspace');
  const now = new Date().toISOString();

  if (action === 'skip' || action === 'unskip') {
    const task = guide.tasks.find((item) => item.key === taskKey);
    if (!task) throw new GuideError(400, 'Unknown task');
    if (task.essential) throw new GuideError(400, 'This task cannot be skipped');
    must(await db.from(TASK_TABLE).upsert(
      { tenant_id: tenantId, task_key: taskKey, skipped_at: action === 'skip' ? now : null },
      { onConflict: 'tenant_id,task_key' },
    ));
  } else if (action === 'minimise' || action === 'dismiss') {
    if (action === 'dismiss' && !guide.complete) throw new GuideError(409, 'Finish or skip every task first');
    const change = action === 'dismiss' ? { dismissed_at: now } : { minimised: Boolean(minimised) };
    must(await db.from(ADMIN_TABLE).upsert(
      { tenant_id: tenantId, admin_key: adminKey, ...change, updated_at: now },
      { onConflict: 'tenant_id,admin_key' },
    ));
  } else {
    throw new GuideError(400, 'Unknown action');
  }
  return loadGuide(db, tenantId, adminKey);
}

/** Roles that do not administer the tenant: a preview must show member permissions. */
async function ordinaryRoleIds(db, tenantId) {
  const roles = must(await db.from('role').select('id, excluded_features').eq('tenant_id', tenantId));
  return new Set(roles.filter((role) => isResourceExcluded(role.excluded_features || [], 'admin.role-management'))
    .map((role) => role.id));
}

const previewable = (member, roles) => member.login_enabled !== false && roles.has(member.role_id);
const displayName = (member) => `${member.first_name || ''} ${member.last_name || ''}`.trim() || member.email;

/**
 * The sample member to preview as; without one, members to choose from.
 */
export async function previewOptions(db, tenantId, { search = '', callerMemberId = null } = {}) {
  if (!await loadEnrolledTenant(db, tenantId)) throw new GuideError(404, 'Getting started is not available for this workspace');
  const roles = await ordinaryRoleIds(db, tenantId);
  const columns = 'id, first_name, last_name, email, role_id, login_enabled';

  const samples = must(await db.from('member').select(columns)
    .eq('tenant_id', tenantId).eq('is_sample', true).eq('status', 'active').order('first_name').limit(20));
  const sample = samples.find((member) => previewable(member, roles));
  if (sample) return { sample: { id: sample.id, name: displayName(sample) }, members: [] };
  if (!roles.size) return { sample: null, members: [] };

  let query = db.from('member').select(columns)
    .eq('tenant_id', tenantId).eq('status', 'active').in('role_id', [...roles])
    .order('first_name').limit(20);
  const term = String(search).replace(/[^\p{L}\p{N}@. '-]/gu, '').trim();
  if (term) query = query.or(['first_name', 'last_name', 'email'].map((column) => `${column}.ilike."%${term}%"`).join(','));
  const members = must(await query).filter((member) => previewable(member, roles) && member.id !== callerMemberId);
  return { sample: null, members: members.map((member) => ({ id: member.id, name: displayName(member), email: member.email })) };
}
