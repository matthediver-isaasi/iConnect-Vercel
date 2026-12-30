/**
 * /api/admin/onboarding
 *
 *   GET    → current onboarding state for the caller's tenant
 *   PATCH  → merge partial wizard state into tenant.onboarding_data
 *   POST   → finish: run the seeder, mark onboarding_status='complete'
 *            { action: 'run_sample_content' | 'retry_sample_content' } does the
 *            next batch of the sample content copy
 *
 * Tenant context is required (hard-fail otherwise) — strict tenant isolation.
 */

import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { runOnboardingSeeder } from '../../_lib/onboardingSeeder.js';
import { isKnownIndustry, loadWizardIndustries } from '../../_lib/industryList.js';
import { effectiveQuotas, loadTenantPackage } from '../../_lib/packageAccess.js';
import { computeEffectiveAccess, featureName } from '../../../shared/packageAccess.js';
import { loadTenantBilling } from '../../_lib/billing.js';
import { filterOnboarding } from '../../../shared/onboardingOptions.js';
import { GUIDE_MARKER } from '../../_lib/gettingStarted.js';
import { SNAPSHOT_KEY } from '../../_lib/sampleContent.js';
import { loadJob, publicJob, retryProvisionJob, runProvisionJob } from '../../_lib/libraryProvisioner.js';

/** Null when there is no copy job, or it cannot be read. */
async function sampleJob(tenantId) {
  try {
    return publicJob(await loadJob(supabase, tenantId));
  } catch (error) {
    console.warn('[onboarding] could not read the sample content job:', error.message);
    return null;
  }
}

async function handleSampleContent(res, tenantId, action) {
  if (!['run_sample_content', 'retry_sample_content'].includes(action)) {
    return res.status(400).json({ error: 'Unknown action' });
  }
  try {
    if (action === 'retry_sample_content') await retryProvisionJob(supabase, tenantId);
    return res.status(200).json({ job: await runProvisionJob(supabase, tenantId) });
  } catch (error) {
    console.error('[onboarding] sample content step failed:', error.message);
    return res.status(503).json({ error: 'Sample content could not be created just now. Please try again.' });
  }
}

/** Onboarding data only the server may write. */
const withoutServerKeys = ({ [GUIDE_MARKER]: _guide, [SNAPSHOT_KEY]: _samples, ...rest }) => rest;

async function loadTenant(tenantId) {
  const { data, error } = await supabase
    .from('tenant')
    .select('id, name, slug, plan_code, onboarding_status, onboarding_data, onboarding_completed_at')
    .eq('id', tenantId)
    .single();
  if (error) return null;
  return data;
}

/** The next level up that adds something, for one line on the setup screen. */
async function nextLevel(plan, features) {
  const { data, error } = await supabase.from('plan')
    .select('name, features, display_order, is_offered, is_full_access')
    .gt('display_order', plan.display_order ?? 0)
    .order('display_order');
  if (error) return null;
  for (const level of data || []) {
    if (!level.is_offered || level.is_full_access) continue;
    const adds = (level.features || []).filter((key) => !features.includes(key));
    if (adds.length) return { name: level.name, adds: adds.map(featureName) };
  }
  return null;
}

async function trialEnd(tenantId) {
  try {
    const billing = await loadTenantBilling(supabase, tenantId);
    return billing?.state === 'trial' ? billing.billing.trial_ends_at : null;
  } catch (error) {
    console.warn('[onboarding] could not read billing:', error.message);
    return null;
  }
}

/** Null when the package cannot be read: the wizard then offers everything. */
async function loadAccess(tenantId) {
  try {
    const loaded = await loadTenantPackage(supabase, tenantId);
    const access = computeEffectiveAccess(loaded.plan, loaded.override);
    if (!loaded.plan.features) return null;
    const customDomain = access.fullAccess || effectiveQuotas(loaded).custom_domain !== false;
    return {
      features: access.features,
      planName: access.planName,
      customDomain,
      trialEndsAt: await trialEnd(tenantId),
      nextLevel: access.fullAccess ? null : await nextLevel(loaded.plan, access.features),
    };
  } catch (error) {
    console.warn('[onboarding] could not read the package:', error.message);
    return null;
  }
}

export default async function handler(req, res) {
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });

  const ctx = await getTenantContext(req);
  if (!ctx?.tenantId || !ctx.isAuthenticated) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (!(await hasAdminAccess(ctx))) {
    return res.status(403).json({ error: 'Admin access required' });
  }

  const tenantId = ctx.tenantId;

  if (req.method === 'GET') {
    const tenant = await loadTenant(tenantId);
    if (!tenant) return res.status(404).json({ error: 'Workspace not found' });
    const industries = await loadWizardIndustries(supabase, tenant.onboarding_data?.persona);
    return res.status(200).json({ tenant, access: await loadAccess(tenantId), industries, sample_job: await sampleJob(tenantId) });
  }

  if (req.method === 'PATCH') {
    const patch = withoutServerKeys(req.body && typeof req.body === 'object' ? req.body : {});
    if (patch.persona && !(await isKnownIndustry(supabase, patch.persona))) {
      return res.status(400).json({ error: 'Invalid persona' });
    }
    const tenant = await loadTenant(tenantId);
    if (!tenant) return res.status(404).json({ error: 'Workspace not found' });
    const merged = { ...(tenant.onboarding_data || {}), ...patch };
    const { error } = await supabase
      .from('tenant')
      .update({ onboarding_data: merged })
      .eq('id', tenantId);
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ ok: true, onboarding_data: merged });
  }

  if (req.method === 'POST' && req.body?.action) return handleSampleContent(res, tenantId, req.body.action);

  if (req.method === 'POST') {
    const tenant = await loadTenant(tenantId);
    if (!tenant) return res.status(404).json({ error: 'Workspace not found' });

    // Repeating a finished setup must not reseed, or enrol an established tenant.
    if (tenant.onboarding_status === 'complete') {
      return res.status(200).json({ ok: true, alreadyComplete: true, guided: Boolean(tenant.onboarding_data?.[GUIDE_MARKER]) });
    }

    const payload = filterOnboarding(
      { ...(tenant.onboarding_data || {}), ...withoutServerKeys(req.body || {}) },
      await loadAccess(tenantId),
    );
    if (payload.persona && !(await isKnownIndustry(supabase, payload.persona))) {
      return res.status(400).json({ error: 'Invalid persona' });
    }

    let seedResult;
    try {
      seedResult = await runOnboardingSeeder(tenantId, payload);
    } catch (error) {
      console.error('[onboarding] setup content failed:', error.message);
      return res.status(503).json({ error: 'We could not start your sample content. Please try again, or switch sample content off.' });
    }

    const completedAt = new Date().toISOString();
    const guided = tenant.onboarding_status === 'pending';
    if (guided) {
      payload[GUIDE_MARKER] = { enabled_at: completedAt };
      const samples = seedResult?.sample_content?.snapshot || tenant.onboarding_data?.[SNAPSHOT_KEY];
      if (samples) payload[SNAPSHOT_KEY] = samples;
    }

    const { error: completeError } = await supabase
      .from('tenant')
      .update({
        onboarding_status: 'complete',
        onboarding_completed_at: completedAt,
        onboarding_data: payload,
      })
      .eq('id', tenantId);
    if (completeError) return res.status(500).json({ error: completeError.message });

    return res.status(200).json({ ok: true, seed: seedResult, guided });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
