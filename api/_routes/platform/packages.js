/**
 * Platform-owner management of packages and tenant package access (Stage 2).
 * GET ?usageTenant= -> live usage for the report-only loss view (Stage 3).
 *
 * GET  -> packages, tenants with their changes, recent history
 * POST { action: 'save_package' | 'save_tenant' | 'set_enforcement', ... }
 */
import { supabase } from '../../_lib/database.js';
import { getSessionPlatformOwner } from '../../_lib/platformSession.js';
import { loadTenantUsage } from '../../_lib/packageUsage.js';
import {
  computeEffectiveAccess, describeDependencyProblem, unmetDependencies,
  validateFeatureList, validateLimits,
} from '../../../shared/packageAccess.js';
import { LEVEL_CODES, readRequest, writeRequest } from '../../_lib/packageRequest.js';
import { BillingInputError, extendTrial, loadBillingOverview, saveBillingSettings } from '../../_lib/billingOwner.js';
import { platformStripe, stripeConfigured } from '../../_lib/billingStripe.js';
import { loadAdminPartnership, PartnershipError, saveOffering, savePartnershipPackage } from '../../_lib/launchPartnership.js';
import { BespokeError, loadAdminBespoke, saveBespoke } from '../../_lib/bespoke.js';

const NOT_INSTALLED = new Set(['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205', '42883']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bad = (res, error, status = 400) => res.status(status).json({ error });

function sendDbError(res, error) {
  if (error.code === 'PT409') return bad(res, `${error.message}. Reload and try again.`, 409);
  if (error.code === 'PT404') return bad(res, error.message, 404);
  if (NOT_INSTALLED.has(error.code)) {
    return res.status(503).json({ error: 'The package database update has not been installed yet.', code: 'PACKAGES_NOT_INSTALLED' });
  }
  console.error('[Platform Packages]', error);
  return bad(res, 'Could not complete the package request.', 500);
}

async function listAll(db, res) {
  const results = await Promise.all([
    db.from('plan').select('code, name, description, features, quotas, is_full_access, is_offered, revision, display_order').order('display_order'),
    db.from('tenant').select('id, name, slug, plan_code, settings').order('name'),
    db.from('tenant_package_override').select('tenant_id, added_features, removed_features, quota_overrides, revision'),
    db.from('tenant_subscription').select('tenant_id, status, stripe_subscription_id'),
    db.from('package_audit_log').select('id, action, plan_code, tenant_id, actor_email, before_state, after_state, created_at').order('created_at', { ascending: false }).limit(50),
  ]);
  const failed = results.find((r) => r.error);
  if (failed) return sendDbError(res, failed.error);
  const [plans, tenants, overrides, subscriptions, history] = results.map((r) => r.data || []);

  const overrideBy = new Map(overrides.map((o) => [o.tenant_id, o]));
  const paid = new Set(subscriptions
    .filter((s) => s.stripe_subscription_id && ['active', 'trialing', 'past_due'].includes(s.status))
    .map((s) => s.tenant_id));
  // Its own read: before migration 202801170001 the switch is simply unavailable.
  const { data: master, error: masterError } = await db
    .from('package_enforcement').select('enabled').eq('id', true).maybeSingle();
  if (masterError && !NOT_INSTALLED.has(masterError.code)) return sendDbError(res, masterError);

  let billing = { installed: false, stripeReady: stripeConfigured(), settings: null, prices: {}, tenants: new Map() };
  try {
    billing = await loadBillingOverview(db, stripeConfigured());
  } catch (error) {
    console.warn('[Platform Packages] billing could not be read:', error.message);
  }
  const { tenants: billed, ...billingPanel } = billing;

  return res.status(200).json({
    launchPartnership: await loadAdminPartnership(db),
    bespoke: await loadAdminBespoke(db),
    billing: billingPanel,
    enforcement: { installed: !masterError && !!master, enabled: master?.enabled === true },
    plans,
    tenants: tenants.map(({ settings, ...t }) => ({ ...t, request: readRequest({ ...t, settings }), billing: billed.get(t.id) || null, override: overrideBy.get(t.id) || null, has_paid_subscription: paid.has(t.id) })),
    history,
  });
}

async function savePackage(db, owner, body, res) {
  const { code, revision, name, description, features, quotas, tenantIds } = body;
  if (typeof code !== 'string' || !Number.isInteger(revision)) return bad(res, 'Package code and revision are required');
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed || trimmed.length > 60) return bad(res, 'Name must be between 1 and 60 characters');
  if (description != null && (typeof description !== 'string' || description.length > 1000)) {
    return bad(res, 'Description must be 1000 characters or fewer');
  }
  const problem = validateFeatureList(features) || validateLimits(quotas);
  if (problem) return bad(res, problem);
  const unmet = unmetDependencies(features);
  if (unmet.length) return bad(res, describeDependencyProblem(unmet));
  if (!Array.isArray(tenantIds) || !tenantIds.every((id) => UUID.test(id))) {
    return bad(res, 'Confirm the affected tenants before saving');
  }

  const { data, error } = await db.rpc('platform_save_package', {
    p_code: code,
    p_expected_revision: revision,
    p_name: trimmed,
    p_description: description?.trim() || null,
    p_features: [...new Set(features)],
    p_quotas: quotas,
    p_expected_tenants: tenantIds,
    p_actor_id: owner.id,
    p_actor_email: owner.email,
  });
  if (error) return sendDbError(res, error);
  return res.status(200).json({ plan: data });
}

/** Whether a level is sold. Organisations already on it are not affected. */
async function setOffered(db, body, res) {
  const { code, offered } = body;
  if (!LEVEL_CODES.includes(code) || typeof offered !== 'boolean') return bad(res, 'Choose a level');
  if (!offered) {
    const { data, error } = await db.from('billing_settings').select('trial_plan_code').maybeSingle();
    if (error && !NOT_INSTALLED.has(error.code)) return sendDbError(res, error);
    if (data?.trial_plan_code === code) return bad(res, 'This is the free trial level. Choose another trial level first.');
  }
  const { error } = await db.from('plan').update({ is_offered: offered }).eq('code', code);
  if (error) return sendDbError(res, error);
  return res.status(200).json({ offered });
}

async function saveTenant(db, owner, body, res) {
  const { tenantId, revision, currentPlanCode, planCode, added, removed, quotaOverrides } = body;
  if (!UUID.test(tenantId || '') || !Number.isInteger(revision)) return bad(res, 'Tenant and revision are required');
  if (typeof planCode !== 'string') return bad(res, 'Choose a package');
  const problem = validateFeatureList(added) || validateFeatureList(removed) || validateLimits(quotaOverrides);
  if (problem) return bad(res, problem);
  if (added.some((key) => removed.includes(key))) return bad(res, 'A feature cannot be both added and removed');

  const { data: plan, error: planError } = await db
    .from('plan').select('code, name, features, quotas, is_full_access').eq('code', planCode).maybeSingle();
  if (planError) return sendDbError(res, planError);
  if (!plan) return bad(res, 'Package not found', 404);

  const override = { added_features: added, removed_features: removed, quota_overrides: quotaOverrides };
  const access = computeEffectiveAccess(plan, override);
  if (access.inactive.length) return bad(res, describeDependencyProblem(access.inactive));

  const { error } = await db.rpc('platform_save_tenant_package', {
    p_tenant: tenantId,
    p_expected_revision: revision,
    p_expected_plan: currentPlanCode ?? null,
    p_plan: planCode,
    p_added: [...new Set(added)],
    p_removed: [...new Set(removed)],
    p_quota_overrides: quotaOverrides,
    p_actor_id: owner.id,
    p_actor_email: owner.email,
  });
  if (error) return sendDbError(res, error);
  // A level change answers any request, so an old one cannot resurface later.
  if (planCode !== currentPlanCode) {
    try { await writeRequest(db, tenantId, null); } catch (clearError) {
      console.warn('[Platform Packages] could not clear the level request:', clearError.message);
    }
  }
  return res.status(200).json({ access });
}

async function answerRequest(db, owner, body, res) {
  const { tenantId, planCode, approve } = body;
  if (!UUID.test(tenantId || '') || typeof approve !== 'boolean') return bad(res, 'Choose a request');
  const { data: tenant, error } = await db
    .from('tenant').select('plan_code, settings').eq('id', tenantId).maybeSingle();
  if (error) return sendDbError(res, error);
  const request = tenant && readRequest(tenant);
  if (request?.status !== 'pending' || request.planCode !== planCode) {
    return bad(res, 'That request has changed. Reload and try again.', 409);
  }
  if (!approve) {
    await writeRequest(db, tenantId, { plan_code: planCode, status: 'declined' });
    return res.status(200).json({ declined: true });
  }
  const { data: override, error: overrideError } = await db
    .from('tenant_package_override').select('*').eq('tenant_id', tenantId).maybeSingle();
  if (overrideError) return sendDbError(res, overrideError);
  return saveTenant(db, owner, {
    tenantId,
    revision: override?.revision || 0,
    currentPlanCode: tenant.plan_code,
    planCode,
    added: override?.added_features || [],
    removed: override?.removed_features || [],
    quotaOverrides: override?.quota_overrides || {},
  }, res);
}

async function setEnforcement(db, owner, body, res) {
  if (typeof body.enabled !== 'boolean') return bad(res, 'Choose on or off');
  const { error } = await db.rpc('platform_set_package_enforcement', {
    p_enabled: body.enabled, p_actor_id: owner.id, p_actor_email: owner.email,
  });
  if (error) return sendDbError(res, error);
  return res.status(200).json({ enabled: body.enabled });
}

export function createPlatformPackagesHandler({ db, getOwner }) {
  return async function handler(req, res) {
    if (!['GET', 'POST'].includes(req.method)) return bad(res, 'Method not allowed', 405);
    if (!db) return bad(res, 'Database not configured', 503);
    const owner = await getOwner(req);
    if (!owner) return bad(res, 'Platform owner authentication required', 401);
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (req.method === 'GET') {
        const usageTenant = req.query?.usageTenant;
        if (usageTenant === undefined) return await listAll(db, res);
        if (!UUID.test(usageTenant)) return bad(res, 'Choose a tenant');
        return res.status(200).json(await loadTenantUsage(db, usageTenant));
      }
      const body = req.body || {};
      if (body.action === 'save_package') return await savePackage(db, owner, body, res);
      if (body.action === 'set_offered') return await setOffered(db, body, res);
      if (body.action === 'save_tenant') return await saveTenant(db, owner, body, res);
      if (body.action === 'answer_request') return await answerRequest(db, owner, body, res);
      if (body.action === 'save_billing') {
        await saveBillingSettings(db, body, { stripeReady: stripeConfigured(), by: owner.email });
        return res.status(200).json({ saved: true });
      }
      if (body.action === 'extend_trial') {
        if (!UUID.test(body.tenantId || '')) return bad(res, 'Choose a tenant');
        const trialEndsAt = await extendTrial(db, platformStripe(), body, { by: owner.email });
        return res.status(200).json({ trialEndsAt });
      }
      if (body.action === 'save_partnership') {
        await saveOffering(db, body, { by: owner.email });
        return res.status(200).json({ saved: true });
      }
      if (body.action === 'save_partnership_package') {
        await savePartnershipPackage(db, body, { by: owner.email });
        return res.status(200).json({ saved: true });
      }
      if (body.action === 'save_bespoke') {
        await saveBespoke(db, body, { by: owner.email });
        return res.status(200).json({ saved: true });
      }
      if (body.action === 'set_enforcement') return await setEnforcement(db, owner, body, res);
      return bad(res, 'Unknown action');
    } catch (error) {
      if (error instanceof BillingInputError) return bad(res, error.message);
      if (error instanceof BespokeError) return bad(res, error.message, error.status);
      if (error instanceof PartnershipError) return bad(res, error.message, error.status);
      return sendDbError(res, error);
    }
  };
}

export default createPlatformPackagesHandler({ db: supabase, getOwner: getSessionPlatformOwner });
