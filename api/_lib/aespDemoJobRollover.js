import { JOB_POSTINGS } from '../../demo-seeds/aesp/engagement.mjs';
import { loadManifest } from '../../demo-seeds/engine.mjs';

export const AESP_TENANT_SLUG = 'aesp';
export const AESP_DEMO_KEY = 'aesp';
export const ELIGIBLE_STATUSES = ['active', 'pending_approval'];
export const DEFAULT_ROLLOVER_THRESHOLD_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const SEED_CADENCE_BY_TITLE = new Map(
  JOB_POSTINGS.map((posting) => [
    posting.title,
    { closesIn: posting.closesIn, postedDaysAgo: posting.postedDaysAgo },
  ])
);

function stableTitleHash(title) {
  const text = String(title || '');
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
  }
  return hash;
}

export function parseUtcDayMs(value) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value).trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

function formatUtcIsoDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function resolveRolloverCadence(title, thresholdDays = DEFAULT_ROLLOVER_THRESHOLD_DAYS) {
  const minClosesIn = Math.max(thresholdDays + 14, 21);
  const seed = SEED_CADENCE_BY_TITLE.get(title);
  if (seed && Number.isFinite(seed.closesIn) && seed.closesIn > thresholdDays) {
    return {
      closesInDays: seed.closesIn,
      postedDaysAgo: Math.max(1, Number.isFinite(seed.postedDaysAgo) ? seed.postedDaysAgo : 7),
    };
  }
  const hash = stableTitleHash(title);
  return {
    closesInDays: Math.max(minClosesIn, 24 + (hash % 10)),
    postedDaysAgo: 4 + (hash % 8),
  };
}

/**
 * Pure rollover planner for a single AESP demo job posting.
 *
 * Returns a `{ closing_date, expiry_date, created_date }` patch only when the
 * posting is eligible (`active` or `pending_approval`, non-external) and its
 * closing_date or expiry_date is missing, invalid, past, or within
 * `thresholdDays` of expiring. Returns `null` when no change is needed so
 * repeated runs are idempotent.
 */
export function planAespJobPostingRollover(
  job,
  { now = new Date(), thresholdDays = DEFAULT_ROLLOVER_THRESHOLD_DAYS } = {}
) {
  if (!job || !ELIGIBLE_STATUSES.includes(job.status) || job.external_source) {
    return null;
  }

  const nowDate = now instanceof Date ? now : new Date(now);
  const todayMs = Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate()
  );
  const thresholdMs = todayMs + thresholdDays * MS_PER_DAY;

  const closingMs = parseUtcDayMs(job.closing_date);
  const expiryMs = parseUtcDayMs(job.expiry_date);

  if (
    closingMs !== null &&
    closingMs > thresholdMs &&
    expiryMs !== null &&
    expiryMs > thresholdMs
  ) {
    return null;
  }

  const { closesInDays, postedDaysAgo } = resolveRolloverCadence(job.title, thresholdDays);
  const nextDate = formatUtcIsoDate(todayMs + closesInDays * MS_PER_DAY);
  const nextCreatedDate = new Date(nowDate.getTime() - postedDaysAgo * MS_PER_DAY).toISOString();

  return {
    closing_date: nextDate,
    expiry_date: nextDate,
    created_date: nextCreatedDate,
  };
}

/**
 * Resolve the AESP tenant and verify it is genuinely the seeded AESP demo
 * tenant (via `tenant.settings.demo_seed.key` or `demo_seed_manifest`).
 * Refuses to proceed if the slug belongs to an unverified tenant.
 */
export async function verifyAespDemoTenant(db) {
  const { data: tenant, error } = await db
    .from('tenant')
    .select('id, slug, settings')
    .eq('slug', AESP_TENANT_SLUG)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to look up AESP workspace: ${error.message}`);
  }
  if (!tenant) {
    return { ok: false, reason: 'tenant_not_found', tenant: null };
  }

  if (tenant.settings?.demo_seed?.key === AESP_DEMO_KEY) {
    return { ok: true, tenant };
  }

  const manifest = await loadManifest(db, tenant.id);
  if (manifest?.seedKey === AESP_DEMO_KEY) {
    return { ok: true, tenant };
  }

  return { ok: false, reason: 'not_verified_demo_tenant', tenant: null };
}

/**
 * Roll forward `closing_date`, `expiry_date`, and `created_date` for eligible
 * (`active`, `pending_approval`) AESP demo job postings approaching expiry.
 *
 * Strictly scoped to the verified AESP demo tenant. Idempotent across repeated
 * runs. Leaves `rejected` postings, external-feed postings, and all other
 * tenants completely untouched.
 */
export async function refreshAespDemoJobPostings(
  db,
  { now = new Date(), thresholdDays = DEFAULT_ROLLOVER_THRESHOLD_DAYS } = {}
) {
  const verification = await verifyAespDemoTenant(db);
  if (!verification.ok) {
    return {
      ok: true,
      skipped: true,
      reason: verification.reason,
      tenantId: null,
      scanned: 0,
      updated: 0,
      unchanged: 0,
      failed: 0,
      updatedIds: [],
      errors: [],
    };
  }

  const tenant = verification.tenant;
  const { data: postings, error: fetchError } = await db
    .from('job_posting')
    .select('id, tenant_id, title, status, closing_date, expiry_date, created_date, external_source')
    .eq('tenant_id', tenant.id)
    .in('status', ELIGIBLE_STATUSES)
    .is('external_source', null);

  if (fetchError) {
    throw new Error(`Failed to load AESP job postings: ${fetchError.message}`);
  }

  const rows = postings || [];
  let updated = 0;
  let unchanged = 0;
  let failed = 0;
  const updatedIds = [];
  const errors = [];

  for (const job of rows) {
    if (job.tenant_id !== tenant.id) {
      unchanged++;
      continue;
    }

    const patch = planAespJobPostingRollover(job, { now, thresholdDays });
    if (!patch) {
      unchanged++;
      continue;
    }

    const { error: updateError } = await db
      .from('job_posting')
      .update(patch)
      .eq('id', job.id)
      .eq('tenant_id', tenant.id)
      .in('status', ELIGIBLE_STATUSES);

    if (updateError) {
      failed++;
      errors.push({ id: job.id, title: job.title, error: updateError.message });
      continue;
    }

    updated++;
    updatedIds.push(job.id);
  }

  return {
    ok: failed === 0,
    skipped: false,
    tenantId: tenant.id,
    scanned: rows.length,
    updated,
    unchanged,
    failed,
    updatedIds,
    errors,
  };
}
