/**
 * Copies library content into a workspace as a resumable, batched job.
 *
 * Every record id is derived from the workspace and its source, and inserts
 * ignore existing ids, so retrying or interrupting never creates duplicates.
 * Records are written straight to their tables: no workflows, emails or
 * provider calls run. Everything created is listed in the sample register.
 */
import { randomUUID } from 'node:crypto';
import { getTenantPortalUrl } from './provisionTenantService.js';
import { loadTenantPackage } from './packageAccess.js';
import { BUCKET as LIBRARY_BUCKET, allItems } from './industryLibrary.js';
import { FILE_BUCKET, buildOperations, selectItems, validTimezone } from './libraryPlan.js';
import { ABSENT } from './sampleGuard.js';
import { readRegister, registerSamples } from './sampleRegister.js';
import { snapshotOf } from './sampleContent.js';
import { demoConferenceOwner } from './libraryDemoConference.js';
import { normalizePersona } from '../../shared/onboardingOptions.js';
import { itemAssetIds } from '../../shared/industryContent.js';
import { requestWorkspaceIndexing } from './workspaceIndexingRequest.js';
import { SETTINGS_KEY } from './memberAiSuggestions.js';

export const JOB_TABLE = 'sample_provision_job';
/** Used when the chosen industry has nothing to give. */
export const GENERAL_LIBRARIES = ['general_membership', 'other'];
const LEASE_MS = 60000;
const ROWS_PER_STEP = 50;
const FILES_PER_STEP = 10;
const MAX_AUTOMATIC_ATTEMPTS = 3;
const FAILED = 'Some sample content could not be created.';
/** Postgres data exceptions (22) and constraint violations (23). */
const REFUSED_RECORD = /^2[23]/;
const NO_ID = '00000000-0000-0000-0000-000000000000';
/**
 * Database triggers queue CPD awards for every booking and check-in. The award
 * audit they lead to can never be deleted, so simulated history queues none.
 */
const BOOKING_REFERENCE = { booking: 'id', complex_event_booking: 'id', complex_event_session_checkin: 'booking_id' };

const must = ({ data, error }) => {
  if (error) throw new Error(error.message);
  return data;
};
/** Null when the database update has not been installed. */
const optional = ({ data, error }) => {
  if (!error) return data ?? [];
  if (ABSENT.has(error.code)) return null;
  throw new Error(error.message);
};

/** What a browser may see of a job: no file locations or library identifiers. */
export function publicJob(job) {
  if (!job) return null;
  return {
    status: job.status,
    done: job.status === 'complete' ? job.total : job.position,
    total: job.total,
    industryName: job.industry_name,
    summary: job.summary || {},
    skipped: (job.skipped || []).map(({ type, title, reason }) => ({ type, title, reason })),
    error: job.status === 'failed' ? job.error : null,
  };
}

export async function loadJob(db, tenantId) {
  const rows = optional(await db.from(JOB_TABLE).select('*').eq('tenant_id', tenantId).limit(1));
  return rows?.[0] || null;
}

async function loadAssets(db, items) {
  const ids = [...new Set(items.flatMap((item) => itemAssetIds(item.type, item.content)))];
  const assets = [];
  for (let from = 0; from < ids.length; from += 100) {
    assets.push(...must(await db.from('industry_content_asset')
      .select('id, storage_path, content_type').in('id', ids.slice(from, from + 100))));
  }
  return assets;
}

/**
 * Content types to leave out until the database update that lets them be fully
 * removed is in place. What depends on them is left out with them. The probe
 * names a group that cannot exist.
 */
export async function unavailableTypes(db) {
  const { error } = await db.rpc('sample_purge_group_history', { p_tenant_id: NO_ID, p_group_id: NO_ID });
  if (!error) return [];
  if (['PGRST202', '42883'].includes(error.code)) return ['conference', 'member_group'];
  throw new Error(error.message);
}

/**
 * The library a workspace would be given: its industry's, else the general one,
 * else null. `allowInactive` lets a test run use an industry not yet public.
 */
export async function findLibrary(db, { industryCode, plan, override = null, allowInactive = false }) {
  const chosen = normalizePersona(industryCode);
  const unavailable = await unavailableTypes(db);
  for (const code of [...new Set([chosen, ...GENERAL_LIBRARIES].filter(Boolean))]) {
    const found = optional(await db.from('industry').select('*').eq('code', code).limit(1));
    if (found === null) return null;
    const industry = found[0];
    if (!industry || (!industry.active && !(allowInactive && code === chosen))) continue;
    let items;
    try {
      items = await allItems(db, industry.id);
    } catch (error) {
      if (error.code === 'LIBRARY_NOT_INSTALLED') return null;
      throw error;
    }
    const assets = await loadAssets(db, items);
    const selection = selectItems(items, {
      plan, override, unavailable, assetIds: assets.map((asset) => asset.id),
    });
    if (selection.eligible.size) return { industry, items, assets, selection };
  }
  return null;
}

async function memberTerms(db, tenantId) {
  const rows = must(await db.from('system_settings').select('setting_value')
    .eq('tenant_id', tenantId).eq('setting_key', 'member_display_name').limit(1));
  let value = rows?.[0]?.setting_value;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { value = { plural: value, singular: value.replace(/s$/i, '') }; }
  }
  return { memberSingular: value?.singular || 'Member', memberPlural: value?.plural || 'Members' };
}

async function personalisation(db, tenant, industry, now) {
  return {
    organisationName: tenant.name,
    industryName: industry.name,
    storyName: industry.story_profile?.organisationName,
    website: tenant.domain ? `https://${tenant.domain}` : getTenantPortalUrl(tenant.slug),
    timezone: validTimezone(tenant.settings?.timezone),
    now,
    ...await memberTerms(db, tenant.id),
  };
}

/**
 * Decide what to copy and record it. Returns `{ available: false }` when there
 * is no library to use, so the caller keeps to the built-in sample packs.
 * Calling again returns the job already made.
 */
export async function createProvisionJob(db, tenantId, { industryCode, allowInactive = false, testRun = false, now = new Date() } = {}) {
  if (optional(await db.from(JOB_TABLE).select('tenant_id').limit(1)) === null) return { available: false };
  const existing = await loadJob(db, tenantId);
  if (existing) return { available: true, job: publicJob(existing) };
  // Without the register, records in tables with no sample flag could not be removed.
  if (!(await readRegister(db, tenantId)).available) return { available: false };

  const { plan, override } = await loadTenantPackage(db, tenantId);
  // Before the package update a plan names no features, so nothing can be judged.
  if (!plan.features && !plan.is_full_access) return { available: false };
  const library = await findLibrary(db, { industryCode, plan, override, allowInactive });
  if (!library) return { available: false };

  const tenant = must(await db.from('tenant').select('*').eq('id', tenantId).single());
  const role = must(await db.from('role').select('*').eq('tenant_id', tenantId).eq('is_default', true).limit(1));
  const groups = optional(await db.from('member_group').select('name').eq('tenant_id', tenantId).limit(1000));
  const categories = optional(await db.from('resource_category').select('name').eq('tenant_id', tenantId).limit(1000));
  const pages = must(await db.from('i_edit_page').select('slug').eq('tenant_id', tenantId).limit(1000));
  // The sign-in identity, not tenant_user.id: projects compare it with the session,
  // and Sales accepts an active owner's identity (migration 202701240001).
  const owner = optional(await db.from('tenant_membership').select('identity_id')
    .eq('tenant_id', tenantId).eq('role', 'owner').eq('status', 'active').order('created_at').limit(1));
  const stages = optional(await db.from('opportunity_stage').select('id, position, is_won, is_lost, is_active')
    .eq('tenant_id', tenantId).order('position').limit(100));
  // Conferences and groups also wait on the database update that lets them be removed.
  const demoOwner = (await unavailableTypes(db)).length ? null : await demoConferenceOwner(db, tenantId, { plan, override });
  const { operations, summary, notes } = buildOperations(library.selection, {
    demoOwner,
    adminId: owner?.[0]?.identity_id || null,
    stages: stages || [],
    tenantId,
    roleId: role?.[0]?.id,
    context: await personalisation(db, tenant, library.industry, now),
    assets: library.assets,
    takenSlugs: (pages || []).map((page) => page.slug),
    takenCategoryNames: (categories || []).map((category) => category.name),
    takenGroupNames: (groups || []).map((group) => group.name),
    maxMemberGroups: role?.[0]?.max_member_groups ?? null,
    publicUrl: (path) => db.storage.from(FILE_BUCKET).getPublicUrl(path).data.publicUrl,
  });
  const skipped = [...library.selection.skipped, ...library.selection.droppedLinks, ...notes]
    .map(({ type, title, reason }) => ({ type, title, reason }));
  must(await db.from(JOB_TABLE).upsert({
    tenant_id: tenantId, status: 'pending', industry_code: library.industry.code, industry_name: library.industry.name,
    plan_code: plan.code, test_run: testRun, operations, position: 0, total: operations.length, skipped, summary,
  }, { onConflict: 'tenant_id', ignoreDuplicates: true }));
  return { available: true, job: publicJob(await loadJob(db, tenantId)) };
}

const addBytes = async (db, tenantId, delta) => {
  const { error } = await db.rpc('increment_tenant_storage_bytes', { p_tenant_id: tenantId, p_delta: delta });
  if (error) console.warn('[libraryProvisioner] could not count storage:', error.message);
};

/**
 * Copy library files into the workspace, several at once. Storage copies them
 * itself, so no file passes through this server. Returns what was left out.
 */
async function copyFiles(db, tenantId, files, { checkStorage }) {
  const library = db.storage.from(LIBRARY_BUCKET);
  const left = [];
  const leaveOut = (file, reason) => left.push({ type: 'file', title: file.path.split('/').pop(), reason, path: file.path });
  const infos = await Promise.all(files.map((file) => library.info(file.source)));
  const found = [];
  infos.forEach(({ data, error }, index) => {
    if (!error) found.push({ ...files[index], bytes: data.size || 0 });
    else if (/object not found|nosuchkey/i.test(`${error.message} ${error.code}`)) leaveOut(files[index], 'The library file is missing');
    else throw new Error(error.message || 'A file could not be read');
  });
  const fits = async (bytes) => (await checkStorage(tenantId, { fileSizeBytes: bytes })).ok;
  let allowed = found;
  if (found.length && !await fits(found.reduce((sum, file) => sum + file.bytes, 0))) {
    // Near the limit: take the files that still fit, one by one.
    allowed = [];
    let planned = 0;
    for (const file of found) {
      if (await fits(planned + file.bytes)) { allowed.push(file); planned += file.bytes; } else leaveOut(file, 'The storage limit was reached');
    }
  }
  // Listed first, so a file can never exist without being removable.
  await registerSamples(db, tenantId, { assets: allowed.map(({ path, bytes }) => ({ bucket: FILE_BUCKET, path, bytes })) });
  let copied = 0;
  const results = await Promise.allSettled(allowed.map(async (file) => {
    const { error } = await library.copy(file.source, file.path, { destinationBucket: FILE_BUCKET });
    if (!error) copied += file.bytes;
    else if (!/exists|duplicate/i.test(`${error.message} ${error.error}`) && String(error.statusCode) !== '409') {
      throw new Error(error.message || 'A file could not be copied');
    }
  }));
  // Count what did arrive even if another copy failed; a retry will not count it again.
  if (copied) await addBytes(db, tenantId, copied);
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
  return left;
}

/** Take out the address of a file that could not be copied. */
function withoutFiles(row, urls) {
  if (!urls.length) return row;
  return Object.fromEntries(Object.entries(row).map(([key, value]) => {
    if (urls.includes(value)) return [key, null];
    if (!value || typeof value !== 'object') return [key, value];
    let text = JSON.stringify(value);
    for (const url of urls) text = text.split(url).join('');
    return [key, JSON.parse(text)];
  }));
}

/** List rows that exist, with their stored values so later edits are noticed. */
async function register(db, tenantId, table, operations) {
  const owners = new Map(operations.map((operation) => [operation.row.id, operation.owner]));
  const stored = must(await db.from(table).select('*').in('id', [...owners.keys()]));
  await registerSamples(db, tenantId, {
    records: (stored || []).map((row) => ({ table, id: row.id, snapshot: snapshotOf(table, row, owners.get(row.id)) })),
  });
}

async function cancelQueuedAwards(db, table, operations) {
  const column = BOOKING_REFERENCE[table];
  if (!column) return;
  const ids = [...new Set(operations.map((operation) => operation.row[column]))];
  for (const outbox of ['event_cpd_badge_outbox', 'event_cpd_points_outbox']) {
    optional(await db.from(outbox).delete().in('booking_id', ids));
  }
}

/**
 * Rows saved together need not set the same columns: `defaultToNull: false`
 * gives each one the database default. A record the database refuses (its data
 * or constraints, not an outage) is left out so the rest are still created.
 */
async function insertRows(db, table, operations) {
  const insert = (rows) => db.from(table).upsert(rows, { onConflict: 'id', ignoreDuplicates: true, defaultToNull: false });
  const { error } = await insert(operations.map((operation) => operation.row));
  if (!error) return { saved: operations, refused: [] };
  if (!REFUSED_RECORD.test(error.code || '')) throw new Error(error.message);
  const saved = [];
  const refused = [];
  for (const operation of operations) {
    const result = await insert([operation.row]);
    if (!result.error) saved.push(operation);
    else if (!REFUSED_RECORD.test(result.error.code || '')) throw new Error(result.error.message);
    else {
      console.error(`[libraryProvisioner] ${table} ${operation.row.id} refused:`, result.error.message);
      refused.push({ type: table, title: operation.label, reason: 'It could not be created' });
    }
  }
  return { saved, refused };
}

export async function writeRows(db, tenantId, table, operations, failedFiles) {
  const skipped = [];
  const urls = failedFiles.map((path) => db.storage.from(FILE_BUCKET).getPublicUrl(path).data.publicUrl);
  const written = [];
  for (const operation of operations) {
    if (operation.requires && failedFiles.includes(operation.requires)) {
      skipped.push({ type: table, title: operation.label, reason: 'Its file could not be copied' });
    } else written.push({ ...operation, row: withoutFiles(operation.row, urls) });
  }
  if (written.length) {
    const { saved, refused } = await insertRows(db, table, written);
    skipped.push(...refused);
    if (saved.length) {
      await cancelQueuedAwards(db, table, saved);
      await register(db, tenantId, table, saved);
    }
  }
  return skipped;
}

/** Kept in the workspace's settings; removing sample content clears them. */
async function writeSuggestions(db, tenantId, items) {
  const tenant = must(await db.from('tenant').select('settings').eq('id', tenantId).single());
  must(await db.from('tenant').update({ settings: { ...(tenant.settings || {}), [SETTINGS_KEY]: items } }).eq('id', tenantId));
}

/** The next operations that can be done together. */
function nextStep(operations, position) {
  const first = operations[position];
  const size = first.kind === 'asset' ? FILES_PER_STEP : ROWS_PER_STEP;
  const step = [];
  for (let i = position; i < operations.length && step.length < size; i += 1) {
    if (operations[i].kind !== first.kind || operations[i].table !== first.table) break;
    step.push(operations[i]);
  }
  return step;
}

const defaultStorageCheck = async (tenantId, size) => (await import('./planQuota.js')).checkStorageQuota(tenantId, size);

/**
 * Do as much of the job as fits in `budgetMs`. Safe to call repeatedly and from
 * two places at once: only the holder of the lease works.
 */
export async function runProvisionJob(db, tenantId, { budgetMs = 6000, clock = Date.now, checkStorage = defaultStorageCheck, onComplete = requestWorkspaceIndexing } = {}) {
  const started = clock();
  const token = randomUUID();
  const iso = (ms) => new Date(ms).toISOString();
  const claimed = optional(await db.from(JOB_TABLE)
    .update({ status: 'running', lease_token: token, lease_until: iso(started + LEASE_MS), updated_at: iso(started) })
    .eq('tenant_id', tenantId).in('status', ['pending', 'running'])
    .or(`lease_until.is.null,lease_until.lt.${iso(started)}`).select('*'));
  if (!claimed?.length) return publicJob(await loadJob(db, tenantId));

  const job = claimed[0];
  let { position } = job;
  const skipped = [...(job.skipped || [])];
  const save = async (values) => must(await db.from(JOB_TABLE)
    .update({ ...values, updated_at: iso(clock()) })
    .eq('tenant_id', tenantId).eq('lease_token', token).eq('status', 'running').select('tenant_id'))?.length > 0;
  const release = { lease_token: null, lease_until: null };
  try {
    while (position < job.operations.length) {
      const step = nextStep(job.operations, position);
      const found = [];
      if (step[0].kind === 'suggestions') {
        await writeSuggestions(db, tenantId, step[0].items);
      } else if (step[0].kind === 'asset') {
        found.push(...await copyFiles(db, tenantId, step, { checkStorage }));
      } else {
        const failedFiles = skipped.map((entry) => entry.path).filter(Boolean);
        found.push(...await writeRows(db, tenantId, step[0].table, step, failedFiles));
      }
      for (const entry of found) {
        if (!skipped.some((s) => s.title === entry.title && s.reason === entry.reason)) skipped.push(entry);
      }
      position += step.length;
      // Cancelled, or another worker took over: stop without writing further.
      if (!await save({ position, skipped, lease_until: iso(clock() + LEASE_MS) })) return publicJob(await loadJob(db, tenantId));
      if (clock() - started >= budgetMs) break;
    }
    const finished = position >= job.operations.length;
    const saved = await save(finished ? { status: 'complete', operations: [], error: null, ...release } : release);
    // The copied content is queued for the AI assistant: index it straight away.
    if (finished && saved) await onComplete(tenantId);
  } catch (error) {
    console.error(`[libraryProvisioner] step ${position} failed:`, error.message);
    await save({ status: 'failed', error: FAILED, attempts: (job.attempts || 0) + 1, ...release });
  }
  return publicJob(await loadJob(db, tenantId));
}

/** Let a failed job carry on from where it stopped. */
export async function retryProvisionJob(db, tenantId) {
  optional(await db.from(JOB_TABLE).update({ status: 'pending', error: null, attempts: 0, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenantId).eq('status', 'failed'));
  return publicJob(await loadJob(db, tenantId));
}

/**
 * Stop an unfinished job before sample content is removed. Returns `busy` while
 * a worker still holds it.
 */
export async function cancelProvisionJob(db, tenantId, { now = Date.now() } = {}) {
  const job = await loadJob(db, tenantId);
  if (!job || job.status === 'complete') return { busy: false };
  if (job.lease_until && new Date(job.lease_until).getTime() > now) return { busy: true };
  // A step interrupted between writing and listing leaves records to list now.
  if (job.status !== 'cancelled' && job.operations?.[job.position]?.kind === 'row') {
    const step = nextStep(job.operations, job.position);
    await cancelQueuedAwards(db, step[0].table, step);
    await register(db, tenantId, step[0].table, step);
  }
  must(await db.from(JOB_TABLE).update({
    status: 'cancelled', operations: [], lease_token: null, lease_until: null, updated_at: new Date(now).toISOString(),
  }).eq('tenant_id', tenantId));
  return { busy: false };
}

/** For the scheduled sweep: finish jobs whose browser went away. */
export async function runPendingProvisionJobs(db, { budgetMs = 45000, clock = Date.now, ...options } = {}) {
  const started = clock();
  // Exhausted failures are left out here, or enough of them would fill every run.
  const jobs = optional(await db.from(JOB_TABLE).select('tenant_id, status')
    .in('status', ['pending', 'running', 'failed']).or(`status.neq.failed,attempts.lt.${MAX_AUTOMATIC_ATTEMPTS}`)
    .order('updated_at').limit(20));
  const results = { jobs: 0, completed: 0, failed: 0 };
  for (const job of jobs || []) {
    if (clock() - started >= budgetMs) break;
    if (job.status === 'failed') {
      must(await db.from(JOB_TABLE).update({ status: 'pending' }).eq('tenant_id', job.tenant_id).eq('status', 'failed'));
    }
    const outcome = await runProvisionJob(db, job.tenant_id, { ...options, clock, budgetMs: budgetMs - (clock() - started) });
    results.jobs += 1;
    if (outcome?.status === 'complete') results.completed += 1;
    if (outcome?.status === 'failed') results.failed += 1;
  }
  return results;
}
