/**
 * GET /api/admin/plan-usage
 *
 * Read-only Plan & Usage payload for the admin "Plan & usage" page.
 * Returns the tenant's current plan + quotas + live counts so the page can
 * render progress bars without doing N round-trips of its own.
 *
 * Also returns the list of self-serve paid plans available for upgrade
 * (so the page can render the upgrade selector) and the active subscription
 * row if one exists.
 */

import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { effectiveQuotas, loadTenantPackage } from '../../_lib/packageAccess.js';
import { LEVEL_CODES, featureList, loadLevels, readRequest } from '../../_lib/packageRequest.js';
import { SELECTABLE_FEATURES, computeEffectiveAccess } from '../../../shared/packageAccess.js';

async function countRows(tenantId, table, extraFilter) {
  let q = supabase.from(table).select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId);
  if (extraFilter) q = extraFilter(q);
  const { count } = await q;
  return count || 0;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });

  const ctx = await getTenantContext(req);
  if (!ctx?.tenantId) return res.status(401).json({ error: 'Authentication required' });
  if (!(await hasAdminAccess(ctx))) return res.status(403).json({ error: 'Admin access required' });

  const tenantId = ctx.tenantId;

  const { data: tenant } = await supabase
    .from('tenant').select('id, name, plan_code, storage_used_bytes, settings').eq('id', tenantId).single();
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

  const loaded = await loadTenantPackage(supabase, tenantId);
  const plan = {
    code: loaded.plan.code,
    name: loaded.plan.name,
    display_price: loaded.plan.display_price,
    description: loaded.plan.description,
    quotas: effectiveQuotas(loaded),
  };

  const { data: allPlans } = await supabase
    .from('plan')
    .select('*')
    .order('display_order', { ascending: true });

  // The full-access arrangement is not offered to anyone who is not already on it.
  const availablePlans = (allPlans || [])
    .filter((p) => p.is_offered !== false || p.code === tenant.plan_code)
    .map((p) => ({
    code: p.code,
    name: p.name,
    quotas: p.quotas || {},
    display_price: p.display_price,
    description: p.description,
    is_current: p.code === (tenant.plan_code || 'free'),
    is_self_serve: !!p.is_self_serve,
    can_checkout: !!p.is_self_serve && !!p.stripe_price_id && p.code !== (tenant.plan_code || 'free'),
  }));

  const { data: subscription } = await supabase
    .from('tenant_subscription')
    .select('plan_code, status, current_period_end, cancel_at_period_end')
    .eq('tenant_id', tenantId)
    .maybeSingle();

  // Live usage counters
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);

  const [members, eventsThisMonth] = await Promise.all([
    countRows(tenantId, 'member', q => q.eq('is_sample', false)),
    countRows(tenantId, 'event', q => q.gte('created_at', monthStart.toISOString())),
  ]);

  const storageBytes = Number(tenant.storage_used_bytes || 0);
  const storageMb = Number.isFinite(storageBytes)
    ? Math.round((storageBytes / (1024 * 1024)) * 10) / 10
    : 0;

  const usage = {
    members,
    events_per_month: eventsThisMonth,
    storage_mb: storageMb,
    emails_per_month: null,  // Not metered in plan-usage yet
  };

  const access = computeEffectiveAccess(loaded.plan, loaded.override);
  let levels = [];
  try {
    levels = await loadLevels(supabase);
  } catch (error) {
    console.warn('[plan-usage] could not load the levels:', error.message);
  }
  const notIncluded = featureList(SELECTABLE_FEATURES.map((f) => f.key).filter((key) => !access.features.includes(key)))
    .map((feature) => ({
      ...feature,
      level: levels.find((level) => level.features.some((f) => f.key === feature.key))?.name || null,
    }));
  // Levels they can ask for: anything above what they have.
  const current = tenant.plan_code || 'free';
  const rank = LEVEL_CODES.indexOf(current);
  const upgrades = access.fullAccess || (current !== 'free' && rank === -1)
    ? []
    : levels.filter((level) => LEVEL_CODES.indexOf(level.code) > rank);

  return res.status(200).json({
    fullAccess: access.fullAccess,
    features: { included: featureList(access.features), notIncluded },
    upgrades,
    levels,
    request: readRequest(tenant),
    tenant: { id: tenant.id, name: tenant.name },
    plan,
    usage,
    available_plans: availablePlans,
    subscription: subscription || null,
  });
}
