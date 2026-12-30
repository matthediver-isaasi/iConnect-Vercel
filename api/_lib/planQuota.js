/**
 * Plan quota enforcement (Task #1026)
 *
 * Looks up a tenant's current `plan` row and compares live usage against the
 * `quotas` JSONB (keys: `members`, `events_per_month`, `storage_mb`,
 * `emails_per_month`). Quota values are integers; `null` / missing means
 * unlimited.
 *
 * Returns a discriminated result so callers can decide whether to 4xx the
 * request with a clear upgrade-prompt payload, or proceed.
 *
 *   const check = await checkMemberQuota(tenantId);
 *   if (!check.ok) return res.status(check.status).json(check.body);
 *
 * The error body has a stable shape so the frontend can render a "Upgrade
 * plan" CTA pointing at `/admin/plan-usage` (the v1 stub upgrade page).
 */

import { supabase } from './database.js';
import { sampleExclusion } from './sampleRegister.js';
import { getTenantStorageBytes } from './tenantStorageUsage.js';
import { effectiveQuotas, loadTenantPackage } from './packageAccess.js';
import { loadTrialLimits } from './trialLimits.js';

const UPGRADE_PATH = '/admin/plan-usage';

const QUOTA_LABELS = {
  members: 'members',
  events_per_month: 'events this month',
  storage_mb: 'storage',
  emails_per_month: 'emails this month',
};

// The plan with this tenant's limit changes (platform admin) applied.
async function getTenantPlan(tenantId) {
  if (!tenantId || !supabase) return null;
  const loaded = await loadTenantPackage(supabase, tenantId);
  return { ...loaded.plan, quotas: effectiveQuotas(loaded) };
}

function monthStartIso() {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
}

function buildOverLimitBody(quotaKey, plan, current, limit, extra = {}) {
  const label = QUOTA_LABELS[quotaKey] || quotaKey;
  const planName = plan?.name || plan?.code || 'your current plan';
  return {
    error: `Your ${planName} plan is limited to ${limit} ${label}. Upgrade your plan to add more.`,
    code: 'PLAN_QUOTA_EXCEEDED',
    quota: {
      key: quotaKey,
      limit,
      current,
      plan: plan?.code || null,
      plan_name: plan?.name || null,
      upgrade_url: UPGRADE_PATH,
      ...extra,
    },
  };
}

function readQuota(plan, key) {
  const q = plan?.quotas || {};
  const v = q[key];
  if (v === null || v === undefined) return null; // unlimited
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function checkMemberQuota(tenantId, { addingCount = 1 } = {}) {
  const plan = await getTenantPlan(tenantId);
  const limit = readQuota(plan, 'members');
  if (limit === null) return { ok: true };

  const { count } = await supabase
    .from('member')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('is_sample', false);
  const current = count || 0;

  if (current + addingCount > limit) {
    return {
      ok: false,
      status: 402,
      body: buildOverLimitBody('members', plan, current, limit),
    };
  }
  return { ok: true };
}

export async function checkEventQuota(tenantId, { addingCount = 1 } = {}) {
  const plan = await getTenantPlan(tenantId);
  const limit = readQuota(plan, 'events_per_month');
  if (limit === null) return { ok: true };

  // Exclude sample seed rows so onboarding-seeded events don't eat the quota.
  const { count } = await supabase
    .from('event')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('is_sample', false)
    .gte('created_at', monthStartIso());
  const current = count || 0;

  if (current + addingCount > limit) {
    return {
      ok: false,
      status: 402,
      body: buildOverLimitBody('events_per_month', plan, current, limit),
    };
  }
  return { ok: true };
}

/**
 * Count emails delivered/sent this calendar month for a tenant. Best-effort:
 * joins email_campaign_recipient -> email_campaign to scope by tenant.
 */
async function countEmailsSentThisMonth(tenantId) {
  // email_campaign has tenant_id, email_campaign_recipient links via campaign_id.
  // Sample campaigns show a send that never happened, so they use no allowance.
  const withoutSamples = await sampleExclusion(supabase, tenantId, 'email_campaign');
  const { data: campaigns } = await withoutSamples(supabase
    .from('email_campaign')
    .select('id')
    .eq('tenant_id', tenantId)
    .gte('sent_at', monthStartIso()));

  const ids = (campaigns || []).map((c) => c.id);
  if (ids.length === 0) return 0;

  const { count } = await supabase
    .from('email_campaign_recipient')
    .select('id', { count: 'exact', head: true })
    .in('campaign_id', ids)
    .in('status', ['sent', 'delivered', 'opened', 'clicked']);
  return count || 0;
}

export async function checkEmailQuota(tenantId, { addingCount = 0 } = {}) {
  const plan = await getTenantPlan(tenantId);
  const limit = readQuota(plan, 'emails_per_month');
  if (limit === null) return { ok: true };

  let current;
  try {
    current = await countEmailsSentThisMonth(tenantId);
  } catch (err) {
    // Fail-closed: if we cannot compute current usage, refuse the send
    // rather than silently allow it to exceed the plan.
    console.error('[planQuota] email usage count failed, blocking send:', err?.message);
    return {
      ok: false,
      status: 503,
      body: {
        error: 'Unable to verify your plan email usage right now. Please try again in a moment.',
        code: 'PLAN_QUOTA_CHECK_FAILED',
        quota: { key: 'emails_per_month', upgrade_url: UPGRADE_PATH },
      },
    };
  }

  if (current + addingCount > limit) {
    return {
      ok: false,
      status: 402,
      body: buildOverLimitBody('emails_per_month', plan, current, limit, {
        attempted: addingCount,
      }),
    };
  }
  return { ok: true };
}

/**
 * Storage check. Compares (current cumulative tenant usage + this file's
 * size) against the plan's `storage_mb` limit. Cumulative usage is read
 * from `tenant.storage_used_bytes`, maintained by upload/delete endpoints
 * via `addTenantStorageBytes` (see `api/_lib/tenantStorageUsage.js`).
 *
 * The single-file ceiling is also enforced: a tenant on a 500MB plan
 * cannot upload a 1GB file even when currently at zero usage.
 */
export async function checkStorageQuota(tenantId, { fileSizeBytes = 0 } = {}) {
  const plan = await getTenantPlan(tenantId);
  let limitMb = readQuota(plan, 'storage_mb');
  // An unpaid trial is held to the owner's trial limit, whatever its level.
  const trial = await loadTrialLimits(supabase, tenantId);
  const onTrialLimit = !!trial && (limitMb === null || trial.storageMb < limitMb);
  if (onTrialLimit) limitMb = trial.storageMb;
  if (limitMb === null) return { ok: true };
  const limitBytes = limitMb * 1024 * 1024;

  const currentBytes = await getTenantStorageBytes(tenantId);
  const projectedBytes = currentBytes + Math.max(0, Number(fileSizeBytes) || 0);

  if (projectedBytes > limitBytes) {
    const currentMb = Math.round((currentBytes / (1024 * 1024)) * 10) / 10;
    const body = buildOverLimitBody('storage_mb', plan, currentMb, limitMb, {
      attempted_bytes: fileSizeBytes,
      current_bytes: currentBytes,
      limit_bytes: limitBytes,
    });
    if (onTrialLimit) {
      body.error = `Free trials are limited to ${limitMb} MB of storage. The limit lifts once your first payment is taken.`;
    }
    return { ok: false, status: 402, body };
  }
  return { ok: true };
}

export const __test = { getTenantPlan, readQuota, buildOverLimitBody };
