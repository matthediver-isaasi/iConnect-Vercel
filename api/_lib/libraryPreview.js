/**
 * Platform administrators: what a workspace in an industry, on a package, would
 * receive, and a test workspace to try it on, including for an industry that is
 * not public yet.
 */
import { randomBytes } from 'node:crypto';
import { allItems, check, findIndustry, refuse, uuid } from './industryLibrary.js';
import { itemAssetIds, CONTENT_TYPES, contentType } from '../../shared/industryContent.js';
import { DEFAULT_TIMEZONE, personalise, selectItems } from './libraryPlan.js';
import { createProvisionJob, findLibrary, JOB_TABLE, loadJob, publicJob, retryProvisionJob, runProvisionJob, unavailableTypes } from './libraryProvisioner.js';
import { readRegister } from './sampleRegister.js';
import { ABSENT } from './sampleGuard.js';
import { checkExistingIdentity, checkSlugAvailability, getBaseDomain, getTenantPortalUrl, provisionTenant } from './provisionTenantService.js';

const EXAMPLES_PER_TYPE = 2;

async function load(db, industryId, planCode) {
  const industry = await findIndustry(db, industryId);
  const plan = check(await db.from('plan').select('*').eq('code', String(planCode || '')).maybeSingle())
    || refuse('Choose a package.');
  const items = await allItems(db, industry.id);
  const ids = [...new Set(items.flatMap((item) => itemAssetIds(item.type, item.content)))];
  const assetIds = [];
  for (let from = 0; from < ids.length; from += 100) {
    assetIds.push(...check(await db.from('industry_content_asset').select('id').in('id', ids.slice(from, from + 100))).map((a) => a.id));
  }
  return { industry, plan, items, selection: selectItems(items, { plan, assetIds, unavailable: await unavailableTypes(db) }) };
}

/** Whether the database updates the copy needs are in place. */
async function installed(db) {
  const { error } = await db.from(JOB_TABLE).select('tenant_id').limit(1);
  if (error && !ABSENT.has(error.code)) throw error;
  if (error) return false;
  return (await readRegister(db, '00000000-0000-0000-0000-000000000000')).available;
}

const plain = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

export async function previewProvision(db, industryId, planCode) {
  const { industry, plan, items, selection } = await load(db, industryId, planCode);
  const context = {
    organisationName: 'Example Organisation', industryName: industry.name,
    storyName: industry.story_profile?.organisationName, website: `https://example.${getBaseDomain()}`,
    memberSingular: 'Member', memberPlural: 'Members', timezone: DEFAULT_TIMEZONE, now: new Date(),
  };
  const included = [...selection.eligible.values()];
  const categories = CONTENT_TYPES.map((type) => ({
    type: type.key, label: type.plural,
    total: items.filter((item) => item.type === type.key).length,
    included: included.filter((item) => item.type === type.key).length,
  })).filter((row) => row.total);
  const examples = CONTENT_TYPES.flatMap((type) => included.filter((item) => item.type === type.key)
    .slice(0, EXAMPLES_PER_TYPE).map((item) => {
      const { content } = item;
      const text = content.summary || content.description || content.biography || content.body || content.jobTitle;
      return {
        type: type.label,
        title: type.titleFrom ? type.titleFrom.map((key) => content[key]).join(' ') : personalise(item.title, context),
        text: plain(personalise(text || '', context, { html: true })).slice(0, 240),
      };
    }));
  // What a workspace signing up today would be given, if not this industry's own.
  const used = industry.active && selection.eligible.size ? null
    : await findLibrary(db, { industryCode: industry.code, plan });
  const brief = ({ type, title, reason }) => ({ type: contentType(type)?.label || type, title, reason });
  return {
    industry: { name: industry.name, active: industry.active },
    plan: { code: plan.code, name: plan.name },
    installed: await installed(db),
    categories,
    included: included.length,
    excluded: selection.skipped.filter((entry) => !entry.dependency).map(brief),
    missingDependencies: [...selection.skipped.filter((entry) => entry.dependency), ...selection.droppedLinks].map(brief),
    examples,
    signupWouldUse: industry.active && selection.eligible.size ? industry.name
      : used?.industry.name || 'the built-in sample packs',
  };
}

const provisioning = { provisionTenant, checkExistingIdentity, checkSlugAvailability };

/** A real, empty workspace on the chosen package with the copy job ready to run. */
async function testProvision(db, body, by, _ai, deps = provisioning) {
  const { industry, plan, selection } = await load(db, uuid(body.industryId, 'industry'), body.planCode);
  if (!selection.eligible.size) refuse('This industry has nothing active to copy on that package.');
  if (!await installed(db)) refuse('Test runs need the sample content database updates to be installed.', 503);

  const slug = `test-${industry.code.replace(/_/g, '-').slice(0, 24)}-${randomBytes(3).toString('hex')}`;
  if (!await deps.checkSlugAvailability(slug)) refuse('Please try again.', 409);
  const existingIdentity = await deps.checkExistingIdentity(by);
  const result = await deps.provisionTenant({
    tenantName: `Test: ${industry.name} (${plan.name})`.slice(0, 120),
    slug, adminEmail: by, adminFirstName: 'Platform', adminLastName: 'Test',
    isPlatformProvision: true, generateSetupToken: !existingIdentity, existingIdentity: existingIdentity || null,
    planCode: plan.code, skipEmailDomainProvisioning: true,
  });
  const tenantId = result.tenant.id;
  let made = null;
  try {
    made = await createProvisionJob(db, tenantId, { industryCode: industry.code, allowInactive: true, testRun: true });
  } catch (error) {
    console.error('[libraryPreview] test run could not be prepared:', error.message);
  }
  // The workspace exists by now, so say which one to delete.
  if (!made?.available) refuse(`The test workspace “${slug}” was created, but its sample content could not be prepared. Delete it from the platform list of workspaces.`, 503);
  return {
    tenantId,
    slug,
    portalUrl: getTenantPortalUrl(slug),
    setupUrl: result.setupToken
      ? `https://${getBaseDomain()}/admin/setup-password?token=${result.setupToken}&email=${encodeURIComponent(by)}` : null,
    job: made.job,
  };
}

async function runTestProvision(db, body) {
  const tenantId = uuid(body.tenantId, 'test workspace');
  const job = await loadJob(db, tenantId);
  // Only test runs: a real workspace's copy is driven by its own setup.
  if (!job?.test_run) refuse('That test run no longer exists.', 404);
  if (job.status === 'failed') await retryProvisionJob(db, tenantId);
  return { job: (await runProvisionJob(db, tenantId)) || publicJob(job) };
}

export const PROVISION_ACTIONS = { test_provision: testProvision, run_test_provision: runTestProvision };
