/**
 * The module content types (forms through due diligence): provisioning and
 * removal for Growth and Pro workspaces, against an in-memory database.
 */
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { randomUUID } from 'node:crypto';
import { fakeDb } from './libraryFakeDb.mjs';

let db = fakeDb();
mock.module('./database.js', { namedExports: {
  supabaseUrl: 'http://test.invalid',
  supabase: new Proxy({}, { get: (_t, key) => (typeof db[key] === 'function' ? db[key].bind(db) : db[key]) }),
} });

const { createProvisionJob, runProvisionJob } = await import('./libraryProvisioner.js');
const { removeSampleContent, listSampleContent } = await import('./sampleContent.js');
const { blankContent, readItem, CONTENT_TYPES } = await import('../../shared/industryContent.js');
const { MODULE_GROUPS } = await import('../../shared/industryModules.js');
const { MODULE_ORDER } = await import('./libraryModulePlan.js');
const { itemPrompt, readGenerated } = await import('./industryPrompts.js');
const { resolveSalesTenantUser } = await import('./salesPrincipals.js');

const NOW = new Date('2027-03-10T12:00:00Z');
const INDUSTRY = randomUUID();
const ADMIN = randomUUID();
const CORE = ['membership', 'website-builder', 'news-resources-blogs', 'standard-events'];
const GROWTH = [...CORE, 'forms', 'surveys', 'project-boards', 'email-campaigns', 'job-boards', 'fundraising', 'membership-badges', 'member-groups'];
const PLANS = [
  { code: 'growth', name: 'Growth', features: GROWTH, is_full_access: false },
  { code: 'enterprise', name: 'Pro', features: [...GROWTH, 'due-diligence', 'meeting-booking', 'sales', 'advanced-crm', 'publications', 'awards-judging'], is_full_access: false },
];
const PRO_ONLY = ['publication_author', 'publication', 'sales_opportunity', 'proposal', 'due_diligence'];

function item(key, type, title, content) {
  const read = readItem({ type, title, content: { ...blankContent(type), ...content }, status: 'active' });
  assert.ok(read.item, `${key}: ${read.error}`);
  return { id: randomUUID(), industry_id: INDUSTRY, library_key: key, story: null, ...read.item };
}

const LIBRARY = () => [
  item('m-type', 'membership_type', 'Full member', { description: 'Full.' }),
  item('m-org', 'organisation', 'Northfield Partners', {}),
  item('m-one', 'member', 'x', { firstName: 'Priya', lastName: 'Shah', organisation: 'm-org', membershipType: 'm-type' }),
  item('m-two', 'member', 'x', { firstName: 'Tom', lastName: 'Reid', membershipType: 'm-type' }),
  item('m-form', 'form', 'Membership enquiry', { description: 'Ask us.', questions: 'What would you like to know?', responses: 'Fees\nStudent rates' }),
  item('m-survey', 'survey', 'Member pulse', { introduction: 'Two minutes.', questions: 'I feel supported' }),
  item('m-mail', 'email_template', 'Welcome email', { subject: 'Welcome to {{organisation_name}}', body: '<p>Hello {{first_name}}</p>' }),
  item('m-news', 'email_campaign', 'March newsletter', { subject: 'News', body: '<p>News</p>', state: 'sent' }),
  item('m-draft', 'email_campaign', 'April campaign', { kind: 'campaign', subject: 'Soon', body: '<p>Soon</p>' }),
  item('m-flow', 'workflow', 'Welcome journey', { description: 'Greets new members.', template: 'm-mail' }),
  item('m-award', 'recognition_award', 'Volunteer of the year', { description: 'Thanks.', recipients: ['m-one'] }),
  item('m-author', 'publication_author', 'x', { firstName: 'Ada', lastName: 'Writer' }),
  item('m-brief', 'publication', 'Research summary', { summary: 'S', author: 'm-author' }),
  item('m-fund', 'fundraising', 'Bursary appeal', { description: 'Help.', goal: 5000, fundraisers: ['m-one'], donations: 'A Donor | 25 | Good luck\nBad line | none' }),
  item('m-job', 'job', 'Policy officer', { description: '<p>Role</p>', company: 'Northfield', location: 'Leeds' }),
  item('m-vol', 'volunteering', 'Mentor', { description: 'Mentor a student.' }),
  item('m-opp', 'sales_opportunity', 'Annual sponsorship', { organisation: 'm-org', contact: 'm-one', description: 'Sponsor.', value: 2500, tasks: 'Send brochure', notes: 'Keen' }),
  item('m-prop', 'proposal', 'Sponsorship proposal', { opportunity: 'm-opp', items: 'Gold package | 1 | 2000\nStand | 2 | 250' }),
  item('m-board', 'project_board', 'Conference plan', { description: 'Plan.', lists: 'To do: Book venue; Invite speakers\nDone: Set date' }),
  item('m-dd', 'due_diligence', 'Enquiry review', { form: 'm-form', checks: 'Contact details complete' }),
];

/** Database behaviour removal relies on: cascades and the two lifecycle functions. */
const DATABASE = {
  cascades: {
    sales_quote: [['sales_quote_version', 'quote_id']],
    email_campaign: [['email_campaign_recipient', 'campaign_id']],
  },
  rpcs: {
    manage_survey_lifecycle: async (args, { rows, remove }) => {
      if (args.p_operation === 'preview') return { data: { confirmation_token: 'token' }, error: null };
      assert.equal(args.p_token, 'token');
      assert.equal(args.p_delete_confirmation, 'DELETE');
      remove('form', rows('form').filter((row) => row.id === args.p_form));
      return { data: {}, error: null };
    },
    campaign_lifecycle: async (args, { rows, remove }) => {
      remove('email_campaign', rows('email_campaign').filter((row) => row.id === args.p_campaign));
      return { data: {}, error: null };
    },
  },
};

async function provision(plan, { owner = true, extra = [] } = {}) {
  db = fakeDb(DATABASE);
  const tenantId = randomUUID();
  db.rows('plan').push(...structuredClone(PLANS));
  db.rows('industry').push({ id: INDUSTRY, code: 'learned_society', name: 'Learned society', active: true, story_profile: {} });
  db.rows('industry_content_item').push(...LIBRARY(), ...extra);
  db.rows('tenant').push({ id: tenantId, name: 'Acme', slug: 'acme', plan_code: plan, settings: {}, onboarding_data: { persona: 'learned_society' } });
  db.rows('role').push({ id: randomUUID(), tenant_id: tenantId, is_default: true });
  if (owner) db.rows('tenant_membership').push({ tenant_id: tenantId, identity_id: ADMIN, role: 'owner', membership_type: 'owner', status: 'active' });
  await createProvisionJob(db, tenantId, { industryCode: 'learned_society', now: NOW });
  let job;
  do job = await runProvisionJob(db, tenantId, { checkStorage: async () => ({ ok: true }) }); while (job.status === 'running');
  assert.equal(job.status, 'complete');
  return { tenantId, job };
}

const written = () => MODULE_ORDER.filter((table) => db.rows(table).length);

test('every module type is covered by these tests', () => {
  const groups = new Set(MODULE_GROUPS.map((group) => group.key));
  const covered = new Set(LIBRARY().map((entry) => entry.type));
  assert.deepEqual(CONTENT_TYPES.filter((type) => groups.has(type.module) && !covered.has(type.key)), []);
});

for (const plan of ['growth', 'enterprise']) {
  test(`${plan}: provisions the module types inert, then removes them all`, async () => {
    const { tenantId, job } = await provision(plan);
    const pro = plan === 'enterprise';
    for (const type of PRO_ONLY) assert.equal(Boolean(job.summary[type]), pro, type);
    for (const type of ['form', 'survey', 'email_template', 'email_campaign', 'workflow', 'recognition_award', 'fundraising', 'job', 'volunteering', 'project_board']) {
      assert.ok(job.summary[type], type);
    }
    if (pro) assert.deepEqual(written(), MODULE_ORDER);
    else for (const table of ['article_brief', 'opportunity', 'sales_quote', 'form_due_diligence_config']) assert.equal(db.rows(table).length, 0, table);

    // Nothing can send, charge or publish by itself.
    assert.ok(db.rows('workflow').every((row) => row.is_active === false));
    assert.equal(db.rows('workflow_log').length, 2);
    assert.deepEqual(db.rows('email_campaign').map((row) => row.status).sort(), ['draft', 'sent']);
    assert.ok(db.rows('email_campaign').every((row) => !row.scheduled_at));
    for (const row of [...db.rows('email_campaign_recipient'), ...db.rows('form_submission').map((s) => ({ email: s.submitted_by_email })),
      ...db.rows('fundraising_donation').map((d) => ({ email: d.donor_email })), ...db.rows('fundraising_team_member')]) {
      assert.match(row.email, /@sample\.example\.com$/);
    }
    assert.ok(db.rows('fundraising_donation').every((row) => !row.stripe_payment_intent_id));
    assert.equal(db.rows('fundraising_donation').length, 1);
    assert.equal(db.rows('fundraising_campaign')[0].is_sample, true);
    const survey = db.rows('form').find((row) => row.form_type === 'survey');
    assert.equal(survey.survey_settings.status, 'draft');
    assert.equal(survey.is_active, false);
    assert.equal(db.rows('form_submission').length, 2);
    const template = db.rows('email_template')[0];
    assert.equal(template.subject, 'Welcome to Acme');
    assert.equal(template.body, '<p>Hello {{first_name}}</p>');
    if (pro) {
      assert.equal(db.rows('opportunity')[0].silent_mode, true);
      assert.equal(db.rows('sales_quote_version')[0].status, 'draft');
      assert.equal(db.rows('sales_quote_version')[0].gross_minor, 300000);
      assert.equal(db.rows('form_submission_due_diligence').length, 2);
    }

    assert.ok((await listSampleContent(tenantId, { db })).items.length > 10);
    const removed = await removeSampleContent(tenantId, { db });
    assert.deepEqual(removed.kept, []);
    assert.deepEqual(written(), []);
    for (const table of ['member', 'organization', 'sales_quote_version']) assert.equal(db.rows(table).length, 0, table);
    assert.deepEqual(db.rows('sample_register'), []);
  });
}

test('genuine additions and edits keep the whole record', async () => {
  const { tenantId } = await provision('enterprise');
  const [form] = db.rows('form').filter((row) => row.form_type === 'standard');
  db.rows('form_submission').push({ id: 'real-response', tenant_id: tenantId, form_id: form.id });
  db.rows('workflow')[0].is_active = true;
  const [list] = db.rows('project_list');
  db.rows('project_card').push({ id: 'real-card', list_id: list.id, board_id: list.board_id, title: 'Ours' });
  db.rows('fundraising_wellwisher').push({ id: 'real-wish', campaign_id: db.rows('fundraising_campaign')[0].id });
  db.rows('opportunity').push({ id: 'real-deal', tenant_id: tenantId, stage_id: db.rows('opportunity')[0].stage_id, organization_id: 'ours' });
  db.rows('vacancy_application').push({ id: 'real-applicant', tenant_id: tenantId, vacancy_id: db.rows('vacancy')[0].id });
  db.rows('sales_quote_version')[0].status = 'issued';

  const { kept } = await removeSampleContent(tenantId, { db });
  const types = new Set(kept.map((entry) => entry.type));
  for (const type of ['form', 'email_template', 'workflow', 'project_board', 'fundraising_campaign', 'opportunity_stage',
    'vacancy', 'member_group', 'sales_quote', 'opportunity', 'organization', 'member']) {
    assert.ok(types.has(type), `${type} should be kept: ${JSON.stringify(kept)}`);
  }
  // Seeded parts of a kept record stay with it.
  assert.equal(db.rows('form_submission').filter((row) => row.form_id === form.id).length, 3);
  assert.equal(db.rows('project_card').length, 4);
  assert.equal(db.rows('fundraising_donation').length, 1);
  assert.equal(db.rows('workflow_log').length, 2);
  // Unrelated samples still go.
  assert.equal(db.rows('job_posting').length, 0);
  assert.equal(db.rows('external_writer').length, 0);

  // Once the genuine work is gone, a second run can finish the job.
  db.tables.form_submission = db.rows('form_submission').filter((row) => row.id !== 'real-response');
  await removeSampleContent(tenantId, { db });
  assert.ok(!db.rows('form').some((row) => row.id === form.id));
});

test('community samples and volunteering share a workspace and are removed together', async () => {
  const { tenantId } = await provision('enterprise', {
    extra: [
      item('m-group', 'member_group', 'Sample volunteering team', { description: 'A library group.' }),
      item('m-role', 'group_role', 'Chair', { group: 'm-group', member: 'm-one', role: 'Chair', leadership: 'yes' }),
    ],
  });
  assert.equal(new Set(db.rows('member_group').map((row) => row.name.toLowerCase())).size, 2);
  const { kept } = await removeSampleContent(tenantId, { db });
  assert.deepEqual(kept, []);
  for (const table of ['member_group', 'member_group_assignment', 'vacancy', 'member']) assert.equal(db.rows(table).length, 0, table);
  assert.deepEqual(db.rows('sample_register'), []);
});

test('sales samples are owned by an identity Sales accepts, even beside a different tenant user row', async () => {
  const { tenantId } = await provision('enterprise');
  // Real workspaces also hold a tenant_user row with its own id.
  db.rows('tenant_user').push({ id: randomUUID(), tenant_id: tenantId, identity_id: ADMIN });
  db.rows('tenant_identity').push({ id: ADMIN, email: 'admin@example.test' });
  const [opportunity] = db.rows('opportunity');
  assert.equal(opportunity.owner_id, ADMIN);
  assert.ok(await resolveSalesTenantUser(db, tenantId, opportunity.owner_id));
  assert.equal(db.rows('project_board')[0].created_by, ADMIN);
});

test('without an administrator sign-in, sales and boards are left out and reported', async () => {
  const { job } = await provision('enterprise', { owner: false });
  assert.equal(db.rows('project_board').length, 0);
  assert.equal(db.rows('opportunity').length, 0);
  assert.equal(db.rows('sales_quote').length, 0);
  assert.equal(job.skipped.filter((entry) => /administrator sign-in/.test(entry.reason)).length, 3);
});

test('generated module items are prompted for and read back', () => {
  const items = LIBRARY();
  const industry = { name: 'Learned society', story_profile: {} };
  for (const type of new Set(items.map((entry) => entry.type))) {
    assert.ok(itemPrompt({ industry, items, guidance: {}, type, count: 1 }).user.includes('Fields:'), type);
  }
  assert.match(itemPrompt({ industry, items, guidance: {}, type: 'proposal', count: 1 }).user, /description \| quantity/);
  const { item: made } = readGenerated(
    { title: 'Events board', content: { description: 'Plan.', lists: 'To do: Book' } },
    { type: 'project_board', existing: items, ownName: '' },
  );
  assert.equal(made.status, 'inactive');
});
