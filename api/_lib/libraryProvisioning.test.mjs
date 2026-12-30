/**
 * Library provisioning and removal end to end, for a Growth and a Pro
 * workspace, against an in-memory database.
 */
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { randomUUID } from 'node:crypto';

const MISSING = { code: 'PGRST205', message: 'no table' };

function fakeDb({ missing = [] } = {}) {
  const tables = {};
  const files = new Map();
  const failures = [];
  const rows = (name) => (tables[name] ||= []);
  const condition = (text) => {
    const [, column, operator, value] = text.match(/^([a-z_]+)\.(eq|neq|is|lt|not\.in)\.(.*)$/);
    if (operator === 'eq') return (row) => String(row[column]) === value;
    if (operator === 'neq') return (row) => String(row[column]) !== value;
    if (operator === 'is') return (row) => row[column] == null;
    if (operator === 'lt') return (row) => row[column] != null && row[column] < value;
    const list = value.slice(1, -1).split(',');
    return (row) => row[column] != null && !list.includes(String(row[column]));
  };
  function from(name) {
    const filters = [];
    let action = 'select', payload, options = {}, window, one = false, sort;
    const query = {
      select: (_c, opts) => { if (action === 'select') options = opts || {}; return query; },
      insert: (value) => { action = 'insert'; payload = [value].flat(); return query; },
      upsert: (value, opts) => { action = 'upsert'; payload = [value].flat(); options = opts; return query; },
      update: (value) => { action = 'update'; payload = value; return query; },
      delete: (opts) => { action = 'delete'; options = opts || {}; return query; },
      eq: (c, v) => { filters.push((r) => r[c] === v); return query; },
      neq: (c, v) => { filters.push((r) => r[c] !== v); return query; },
      match: (m) => { Object.entries(m).forEach(([c, v]) => filters.push((r) => r[c] === v)); return query; },
      in: (c, v) => { filters.push((r) => v.includes(r[c])); return query; },
      ilike: (c, v) => { filters.push((r) => String(r[c]).toLowerCase() === v.toLowerCase()); return query; },
      gte: (c, v) => { filters.push((r) => r[c] >= v); return query; },
      not: (c, op, v) => { filters.push(op === 'is' ? (r) => r[c] != null : condition(`${c}.not.in.${v}`)); return query; },
      or: (text) => { const parts = text.split(/,(?![^(]*\))/).map(condition); filters.push((r) => parts.some((p) => p(r))); return query; },
      order: (column) => { sort ||= column; return query; },
      range: (a, b) => { window = [a, b + 1]; return query; },
      limit: (n) => { window = [0, n]; return query; },
      single: () => { one = true; return query; },
      maybeSingle: () => { one = true; return query; },
      then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
    };
    function run() {
      if (missing.includes(name)) return { data: null, error: MISSING };
      const failure = failures.findIndex((f) => f.table === name && f.action === action);
      if (failure !== -1) {
        failures.splice(failure, 1);
        return { data: null, error: { code: 'XX000', message: `simulated failure on ${name}` } };
      }
      if (action === 'insert' || action === 'upsert') {
        const keys = (options.onConflict || 'id').split(',');
        const added = [];
        for (const value of payload) {
          const existing = rows(name).find((r) => keys.every((k) => r[k] !== undefined && r[k] === value[k]));
          if (existing) { if (!options.ignoreDuplicates) Object.assign(existing, value); continue; }
          added.push({ ...(keys.includes('id') ? { id: randomUUID() } : {}), ...structuredClone(value) });
        }
        rows(name).push(...added);
        return { data: one ? added[0] : added, error: null };
      }
      let hit = rows(name).filter((r) => filters.every((f) => f(r)));
      if (action === 'update') { hit.forEach((r) => Object.assign(r, structuredClone(payload))); return { data: structuredClone(hit), error: null }; }
      if (action === 'delete') { tables[name] = rows(name).filter((r) => !hit.includes(r)); return { count: hit.length, error: null }; }
      if (options.head) return { count: hit.length, data: null, error: null };
      if (sort) hit = [...hit].sort((a, b) => String(a[sort]).localeCompare(String(b[sort])));
      if (window) hit = hit.slice(...window);
      const data = structuredClone(hit);
      return { data: one ? data[0] ?? null : data, error: null };
    }
    return query;
  }
  return {
    tables, files, failures, from, rows,
    rpc: async (name, args) => {
      if (name === 'increment_tenant_storage_bytes') {
        const tenant = rows('tenant').find((t) => t.id === args.p_tenant_id);
        tenant.storage_used_bytes = (tenant.storage_used_bytes || 0) + args.p_delta;
      }
      return { data: [], error: null };
    },
    storage: { from: (bucket) => ({
      download: async (path) => (files.has(`${bucket}/${path}`)
        ? { data: new Blob([files.get(`${bucket}/${path}`)]), error: null } : { data: null, error: { message: 'Object not found' } }),
      upload: async (path, body) => {
        if (files.has(`${bucket}/${path}`)) return { error: { message: 'The resource already exists', statusCode: '409' } };
        files.set(`${bucket}/${path}`, body); return { error: null };
      },
      remove: async (paths) => { paths.forEach((p) => files.delete(`${bucket}/${p}`)); return { error: null }; },
      getPublicUrl: (path) => ({ data: { publicUrl: `https://files.test/${bucket}/${path}` } }),
    }) },
  };
}

let db = fakeDb();
mock.module('./database.js', { namedExports: {
  supabaseUrl: 'http://test.invalid',
  supabase: new Proxy({}, { get: (_t, key) => (typeof db[key] === 'function' ? db[key].bind(db) : db[key]) }),
} });

const { createProvisionJob, runProvisionJob, runPendingProvisionJobs, loadJob } = await import('./libraryProvisioner.js');
const { removeSampleContent, listSampleContent } = await import('./sampleContent.js');
const { runOnboardingSeeder } = await import('./onboardingSeeder.js');
const { previewProvision, PROVISION_ACTIONS } = await import('./libraryPreview.js');
const { personalise, stableId } = await import('./libraryPlan.js');
const { loadGuide } = await import('./gettingStarted.js');
const { blankContent, readItem } = await import('../../shared/industryContent.js');

const NOW = new Date('2027-03-10T12:00:00Z');
const PLANS = [
  { code: 'growth', name: 'Growth', features: ['membership', 'website-builder', 'news-resources-blogs', 'standard-events'], is_full_access: false },
  { code: 'enterprise', name: 'Pro', features: ['membership', 'website-builder', 'news-resources-blogs', 'standard-events'], is_full_access: false },
];
const INDUSTRY = randomUUID();
const IMAGE = randomUUID();
const DOCUMENT = randomUUID();
const GONE = randomUUID();
const FILE_OK = async () => ({ ok: true });

function item(key, type, title, content, extra = {}) {
  const read = readItem({ type, title, content: { ...blankContent(type), ...content }, status: 'active', ...extra });
  assert.ok(read.item, `${key}: ${read.error}`);
  return { id: randomUUID(), industry_id: INDUSTRY, library_key: key, story: null, ...read.item };
}

const LIBRARY = () => [
  item('lib-benefit-1', 'membership_benefit', 'Members’ journal', { description: 'A journal from Fictional Institute each quarter.' }),
  item('lib-type-full', 'membership_type', 'Full member', { description: 'For qualified {{members}} of {{organisation_name}}.', annualFee: 120, benefits: ['lib-benefit-1'] }),
  item('lib-type-corp', 'membership_type', 'Corporate', { description: 'For organisations.', appliesTo: 'organisation', annualFee: 900 }),
  item('lib-type-off', 'membership_type', 'Retired', { description: 'Closed.' }, { status: 'inactive' }),
  item('lib-org-1', 'organisation', 'Northfield Partners', { town: 'Leeds', logo: IMAGE, membershipType: 'lib-type-corp' }),
  item('lib-member-1', 'member', 'x', { firstName: 'Priya', lastName: 'Shah', photo: IMAGE, organisation: 'lib-org-1', membershipType: 'lib-type-full' }),
  item('lib-member-2', 'member', 'x', { firstName: 'Tom', lastName: 'Reid', organisation: 'lib-org-1', membershipType: 'lib-type-full' }),
  item('lib-member-3', 'member', 'x', { firstName: 'Ana', lastName: 'Lopez', membershipType: 'lib-type-full' }),
  item('lib-member-4', 'member', 'x', { firstName: 'Lee', lastName: 'Chan', membershipType: 'lib-type-off' }),
  item('lib-page-1', 'web_page', 'About {{organisation_name}}', { pageType: 'about', slug: 'about', body: '<p>Fictional Institute serves the {{industry}} sector. Visit {{website}}.</p>' }),
  item('lib-news-1', 'news', '{{year}} programme announced', { summary: 'Booking opens {{date+30}}.', body: '<p>News for {{Members}}.</p>', publishedDaysAgo: 3, image: IMAGE, author: 'lib-member-1' }),
  item('lib-article-1', 'article', 'Good practice', { summary: 'How to do it well.', body: '<p>Body.</p>', publishedDaysAgo: 20, author: 'lib-member-4' }),
  item('lib-res-1', 'resource', 'Code of conduct', { description: 'The code.', resourceType: 'document', document: DOCUMENT }),
  item('lib-res-2', 'resource', 'Lost document', { description: 'Its file is gone.', resourceType: 'document', document: GONE }),
  item('lib-res-pro', 'resource', 'Pro toolkit', { description: 'For Pro.', resourceType: 'external_link', url: 'https://example.org/toolkit' }, { minLevel: 'pro' }),
  item('lib-event-past', 'event', 'Winter seminar', { summary: 'Held already.', startsInDays: -20, startTime: '10:00', durationMinutes: 90 }),
  item('lib-event-next', 'event', 'Summer conference', { summary: 'Coming up.', startsInDays: 110, startTime: '09:30', durationMinutes: 420, format: 'in_person', location: 'York', price: 80 }),
];

function world({ plan = 'growth', industryActive = true, items = LIBRARY(), missing = [] } = {}) {
  db = fakeDb({ missing });
  const tenantId = randomUUID();
  db.rows('plan').push(...structuredClone(PLANS));
  db.rows('industry').push({ id: INDUSTRY, code: 'learned_society', name: 'Learned society', active: industryActive, story_profile: { organisationName: 'Fictional Institute' } });
  db.rows('industry_content_item').push(...items);
  db.rows('industry_content_asset').push(
    { id: IMAGE, storage_path: 'library/image.png', content_type: 'image/png' },
    { id: DOCUMENT, storage_path: 'library/code.pdf', content_type: 'application/pdf' },
  );
  db.files.set('industry-library/library/image.png', Buffer.from('image-bytes'));
  db.files.set('industry-library/library/code.pdf', Buffer.from('pdf'));
  db.rows('tenant').push({ id: tenantId, name: 'Acme & Sons Society', slug: 'acme', plan_code: plan, settings: {}, storage_used_bytes: 0, onboarding_data: { persona: 'learned_society' } });
  db.rows('role').push({ id: randomUUID(), tenant_id: tenantId, is_default: true });
  return tenantId;
}

async function finish(tenantId) {
  for (let i = 0; i < 60; i += 1) {
    const job = await runProvisionJob(db, tenantId, { budgetMs: 0, checkStorage: FILE_OK });
    if (job.status !== 'running') return job;
  }
  throw new Error('the job did not finish');
}

const TENANT_TABLES = ['preference_field', 'membership_tier_config', 'organization', 'member', 'organization_preference_value',
  'member_preference_value', 'resource', 'news_post', 'blog_post', 'i_edit_page', 'event', 'booking'];
const counts = () => Object.fromEntries(TENANT_TABLES.map((table) => [table, db.rows(table).length]));

for (const [plan, resources] of [['growth', 1], ['enterprise', 2]]) {
  test(`${plan}: provisions a connected, personalised copy and removes it again`, async () => {
    const tenantId = world({ plan });
    db.rows('member').push({ id: 'real-member', tenant_id: tenantId, first_name: 'Real', is_sample: false });
    const made = await createProvisionJob(db, tenantId, { industryCode: 'learned_society', now: NOW });
    assert.equal(made.available, true);
    assert.equal(made.job.status, 'pending');
    const job = await finish(tenantId);
    assert.equal(job.status, 'complete');
    assert.equal(job.done, job.total);

    const skipped = Object.fromEntries(job.skipped.map((entry) => [entry.title, entry.reason]));
    assert.equal(skipped.Retired, 'Not active');
    assert.match(skipped['Lee Chan'], /Needs “Retired”/);
    assert.match(skipped['Lost document'], /file is missing/);
    assert.equal(Boolean(skipped['Pro toolkit']), plan === 'growth');
    assert.match(skipped['Good practice'], /Needs “Lee Chan”/); // optional author link dropped, article kept

    assert.deepEqual(counts(), {
      preference_field: 2, membership_tier_config: 2, organization: 1, member: 4, organization_preference_value: 1,
      member_preference_value: 3, resource: resources, news_post: 1, blog_post: 1, i_edit_page: 2, event: 2, booking: 4,
    });

    const [organisation] = db.rows('organization');
    const priya = db.rows('member').find((m) => m.first_name === 'Priya');
    assert.equal(priya.organization_id, organisation.id);
    assert.match(priya.email, /\+[0-9a-f]{8}@example\.invalid$/);
    const value = db.rows('member_preference_value').find((v) => v.member_id === priya.id);
    const tier = db.rows('membership_tier_config').find((t) => t.name === value.value);
    assert.equal(tier.structure_field_id, value.field_id);
    // Profile dropdowns need value and label, and the stored choice must be one of them.
    for (const field of db.rows('preference_field')) {
      assert.ok(field.options.length && field.options.every((o) => o.value && o.label === o.value));
    }
    assert.ok(db.rows('preference_field').find((f) => f.id === value.field_id).options.some((o) => o.value === value.value));
    assert.equal(db.rows('news_post')[0].author_id, priya.id);
    assert.equal(db.rows('blog_post')[0].author_id, null);

    const [past, next] = ['Winter seminar', 'Summer conference'].map((title) => db.rows('event').find((e) => e.title === title));
    assert.equal(past.start_date, '2027-02-18T10:00:00.000Z');
    assert.equal(next.start_date, '2027-06-28T08:30:00.000Z'); // British Summer Time
    const bookingsFor = (event) => db.rows('booking').filter((b) => b.event_id === event.id);
    assert.ok(bookingsFor(past).some((b) => b.checked_in_at));
    assert.ok(bookingsFor(next).length && bookingsFor(next).every((b) => !b.checked_in_at));

    const news = db.rows('news_post')[0];
    assert.equal(news.title, '2027 programme announced');
    assert.equal(news.summary, 'Booking opens 9 April 2027.');
    const about = db.rows('i_edit_page').find((p) => p.slug === 'about');
    assert.equal(about.status, 'draft');
    assert.match(JSON.stringify(about.canvas_design), /Acme &amp; Sons Society serves the Learned society sector. Visit https:\/\/acme\./);

    const data = JSON.stringify(TENANT_TABLES.map((table) => db.rows(table)));
    for (const trace of ['lib-', '{{', 'Fictional Institute', INDUSTRY, IMAGE, DOCUMENT, 'library/', ...db.rows('industry_content_item').map((i) => i.id)]) {
      assert.ok(!data.includes(trace), `tenant data contains ${trace}`);
    }
    assert.equal(db.rows('tenant')[0].storage_used_bytes, 'image-bytes'.length + 'pdf'.length);
    assert.deepEqual((await loadJob(db, tenantId)).operations, []);

    // Sample records never tick Getting started tasks.
    db.rows('tenant')[0].onboarding_data = { priorities: ['membership', 'website', 'check-in'], getting_started: { enabled_at: 'x' } };
    const guide = await loadGuide(db, tenantId, 'a');
    assert.deepEqual(guide.tasks.filter((t) => ['priority_membership', 'priority_website'].includes(t.key)).map((t) => t.done), [false, false]);

    // Running again changes nothing.
    const before = counts();
    await createProvisionJob(db, tenantId, { industryCode: 'learned_society', now: NOW });
    await finish(tenantId);
    assert.deepEqual(counts(), before);

    assert.ok((await listSampleContent(tenantId, { db })).items.length > 10);
    const removed = await removeSampleContent(tenantId, { db });
    assert.deepEqual(removed.kept, []);
    assert.deepEqual(db.rows('member').map((m) => m.id), ['real-member']);
    assert.deepEqual(counts(), { ...Object.fromEntries(TENANT_TABLES.map((t) => [t, 0])), member: 1 });
    assert.deepEqual(db.rows('sample_register'), []);
    assert.deepEqual([...db.files.keys()].filter((key) => key.startsWith('public-assets/')), []);
    assert.equal(db.rows('tenant')[0].storage_used_bytes, 0);
  });
}

test('genuine use keeps the sample records it depends on', async () => {
  const tenantId = world();
  await createProvisionJob(db, tenantId, { industryCode: 'learned_society', now: NOW });
  await finish(tenantId);
  const type = db.rows('membership_tier_config').find((t) => t.name === 'Full member');
  db.rows('member').push({ id: 'real', tenant_id: tenantId, is_sample: false });
  db.rows('member_preference_value').push({ id: 'real-value', member_id: 'real', field_id: type.structure_field_id, value: 'Full member' });
  db.rows('news_post')[0].title = 'Edited by us';
  const { kept } = await removeSampleContent(tenantId, { db });
  // The kept story's author stays, so their organisation, its type and its logo stay too.
  assert.deepEqual(kept.map((k) => k.type).sort(), ['file', 'member', 'membership_tier_config', 'membership_tier_config',
    'news_post', 'organization', 'preference_field', 'preference_field']);
  // The member who wrote the kept story stays, with the profile value setup gave them.
  assert.equal(db.rows('member_preference_value').length, 2);
});

test('an interrupted or failed copy resumes without duplicates', async () => {
  const reference = world();
  await createProvisionJob(db, reference, { industryCode: 'learned_society', now: NOW });
  await finish(reference);
  const expected = counts();

  const tenantId = world();
  await createProvisionJob(db, tenantId, { industryCode: 'learned_society', now: NOW });
  // Fails after members are written but before they are listed, then later on registrations.
  for (let i = 0; i < 4; i += 1) await runProvisionJob(db, tenantId, { budgetMs: 0, checkStorage: FILE_OK });
  db.failures.push({ table: 'sample_register', action: 'upsert' }, { table: 'booking', action: 'upsert' });
  const failed = await finish(tenantId);
  assert.equal(failed.status, 'failed');
  assert.ok(failed.error);
  // The scheduled sweep retries it.
  for (let i = 0; i < 5 && (await loadJob(db, tenantId)).status !== 'complete'; i += 1) {
    await runPendingProvisionJobs(db, { checkStorage: FILE_OK });
  }
  assert.equal((await loadJob(db, tenantId)).status, 'complete');
  assert.deepEqual(counts(), expected);
  assert.deepEqual((await removeSampleContent(tenantId, { db })).kept, []);
});

test('exhausted failures never crowd out abandoned copies', async () => {
  const tenantId = world();
  await createProvisionJob(db, tenantId, { industryCode: 'learned_society', now: NOW });
  db.rows('sample_provision_job')[0].updated_at = '2027-03-10T00:00:00Z';
  for (let i = 0; i < 25; i += 1) {
    db.rows('sample_provision_job').push({ tenant_id: `dead-${i}`, status: 'failed', attempts: 3, updated_at: '2020-01-01T00:00:00Z' });
  }
  assert.deepEqual(await runPendingProvisionJobs(db, { checkStorage: FILE_OK }), { jobs: 1, completed: 1, failed: 0 });
});

test('removal waits for a working copy, then cancels it', async () => {
  const tenantId = world();
  await createProvisionJob(db, tenantId, { industryCode: 'learned_society', now: NOW });
  const { cancelProvisionJob } = await import('./libraryProvisioner.js');
  Object.assign(db.rows('sample_provision_job')[0], { lease_until: new Date(Date.now() + 30000).toISOString(), status: 'running' });
  assert.deepEqual(await cancelProvisionJob(db, tenantId), { busy: true });
  db.rows('sample_provision_job')[0].lease_until = null;
  assert.deepEqual(await cancelProvisionJob(db, tenantId), { busy: false });
  assert.equal((await finish(tenantId)).status, 'cancelled');
  assert.equal(db.rows('member').length, 0);
});

test('a full storage allowance leaves out files, not records', async () => {
  const tenantId = world();
  await createProvisionJob(db, tenantId, { industryCode: 'learned_society', now: NOW });
  let job;
  do job = await runProvisionJob(db, tenantId, { checkStorage: async () => ({ ok: false }) }); while (job.status === 'running');
  assert.equal(job.status, 'complete');
  assert.equal(db.rows('resource').length, 0);
  assert.equal(db.rows('organization')[0].logo_url, null);
  assert.ok(!JSON.stringify(db.rows('i_edit_page')).includes('sample-content'));
  assert.ok(job.skipped.some((s) => s.title === 'Code of conduct'));
});

test('setup uses the general library, else the built-in packs, or nothing when declined', async () => {
  let tenantId = world({ industryActive: false });
  db.rows('industry').push({ id: 'general', code: 'general_membership', name: 'General membership', active: true });
  db.rows('industry_content_item').push({ ...item('gen-news', 'news', 'General news', { summary: 'S', body: '<p>B</p>' }), industry_id: 'general' });
  let result = await runOnboardingSeeder(tenantId, { persona: 'learned_society' });
  assert.equal(result.sample_content.library, true);
  assert.equal(result.sample_content.job.industryName, 'General membership');

  for (const options of [{ industryActive: false }, { missing: ['sample_provision_job'] }, { missing: ['industry'] }]) {
    tenantId = world(options);
    result = await runOnboardingSeeder(tenantId, { persona: 'learned_society' });
    assert.equal(result.sample_content.library, undefined, JSON.stringify(options));
    assert.ok(db.rows('event').length > 0);
  }

  tenantId = world();
  result = await runOnboardingSeeder(tenantId, { persona: 'learned_society', sample_content: false });
  assert.equal(result.sample_content.skipped, true);
  assert.equal(db.rows('sample_provision_job').length, 0);
  assert.equal(db.rows('event').length, 0);
});

test('platform preview and test run work for an industry that is not public', async () => {
  world({ industryActive: false });
  db.rows('industry')[0].id = INDUSTRY;
  const preview = await previewProvision(db, INDUSTRY, 'growth');
  assert.equal(preview.industry.active, false);
  assert.equal(preview.signupWouldUse, 'the built-in sample packs');
  assert.deepEqual(preview.categories.find((c) => c.type === 'member'), { type: 'member', label: 'Members', total: 4, included: 3 });
  assert.ok(preview.excluded.some((e) => e.title === 'Pro toolkit'));
  assert.ok(preview.missingDependencies.some((e) => e.title === 'Lee Chan'));
  assert.ok(preview.examples.some((e) => e.text.includes('Example Organisation')));

  let testTenant;
  const deps = {
    checkSlugAvailability: async () => true,
    checkExistingIdentity: async () => null,
    provisionTenant: async (input) => {
      assert.equal(input.planCode, 'enterprise');
      assert.equal(input.skipEmailDomainProvisioning, true);
      testTenant = randomUUID();
      db.rows('tenant').push({ id: testTenant, name: input.tenantName, slug: input.slug, plan_code: input.planCode, settings: {} });
      return { tenant: { id: testTenant }, setupToken: 'token' };
    },
  };
  const started = await PROVISION_ACTIONS.test_provision(db, { industryId: INDUSTRY, planCode: 'enterprise' }, 'owner@example.test', null, deps);
  assert.equal(started.tenantId, testTenant);
  assert.match(started.setupUrl, /setup-password\?token=token/);
  assert.equal(started.job.industryName, 'Learned society');
  await assert.rejects(PROVISION_ACTIONS.run_test_provision(db, { tenantId: randomUUID() }), /no longer exists/);
});

test('placeholders follow the workspace terminology and timezone', () => {
  const context = { organisationName: 'A $1 Club', storyName: 'Old Name', memberSingular: 'Fellow', memberPlural: 'Fellows', timezone: 'Pacific/Auckland', now: new Date('2027-12-31T13:00:00Z') };
  assert.equal(personalise('{{year}} {{year-1}} {{date}} {{Members}} {{member}} old name, Old Names {{unknown}}', context),
    '2028 2027 1 January 2028 Fellows fellow A $1 Club, Old Names ');
  assert.equal(stableId('t', 'a'), stableId('t', 'a'));
  assert.notEqual(stableId('t', 'a'), stableId('u', 'a'));
});
