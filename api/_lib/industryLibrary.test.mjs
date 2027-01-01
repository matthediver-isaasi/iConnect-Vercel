import test from 'node:test';
import assert from 'node:assert/strict';
import { createIndustryContentHandler } from '../_routes/platform/industry-content.js';
import { isKnownIndustry, loadWizardIndustries } from './industryList.js';
import { CONTENT_TYPES, industryCode, planBlock, preflight, readItem, typeDependencies } from '../../shared/industryContent.js';
import { FEATURES } from '../../shared/featureCatalogue.js';
import { ONBOARDING_PERSONAS } from '../../shared/onboardingOptions.js';
import { createMemoryLibrary } from './industryLibrary.memory.mjs';

const plan = (code, features) => ({ code, name: code, features, is_full_access: false });

test('every type uses a catalogue feature and links only to registered types', () => {
  const features = new Set(FEATURES.map((f) => f.key));
  const types = new Set(CONTENT_TYPES.map((t) => t.key));
  for (const type of CONTENT_TYPES) {
    assert.ok(features.has(type.feature), type.key);
    for (const needed of typeDependencies(type.key)) assert.ok(types.has(needed), `${type.key} -> ${needed}`);
  }
});

test('items are validated and cleaned', () => {
  assert.match(readItem({ type: 'news', title: 'A' }).error, /Summary is required/);
  assert.match(readItem({ type: 'resource', title: 'A', content: { description: 'd', resourceType: 'document' } }).error, /Document is required/);
  assert.match(readItem({ type: 'resource', title: 'A', content: { description: 'd', resourceType: 'external_link', url: 'javascript:alert(1)' } }).error, /https/);
  assert.match(readItem({ type: 'event', title: 'A', content: { summary: 's', eventKind: 'webinar', format: 'online', startsInDays: 1.5, startTime: '10:00', durationMinutes: 60 } }).error, /whole number/);
  const { item } = readItem({ type: 'member', content: { firstName: ' Ada ', lastName: 'Sample', membershipType: 'membership_type-1', junk: 1 } });
  assert.equal(item.title, 'Ada Sample');
  assert.equal(item.status, 'inactive');
  assert.deepEqual(item.refs, [{ field: 'membershipType', key: 'membership_type-1' }]);
  assert.equal('junk' in item.content, false);
  assert.equal(industryCode('Healthcare & Medical'), 'healthcare_and_medical');
});

test('plan eligibility follows the package features and the optional minimum level', () => {
  const item = { type: 'event', min_level: null };
  assert.match(planBlock(item, plan('growth', [])), /not in the growth package/);
  assert.equal(planBlock(item, plan('growth', ['standard-events'])), null);
  assert.match(planBlock({ ...item, min_level: 'pro' }, plan('growth', ['standard-events'])), /Pro and above/);
  assert.equal(planBlock({ ...item, min_level: 'pro' }, { code: 'unlimited', is_full_access: true }), null);
});

test('preflight lists unresolved references', () => {
  const row = (library_key, type, status, content = {}, min_level = null) => ({ id: library_key, library_key, type, title: library_key, status, content, min_level });
  const items = [
    row('tier', 'membership_type', 'inactive', { benefits: ['gone'] }),
    row('person', 'member', 'active', { membershipType: 'tier', organisation: 'tier' }),
    row('loner', 'member', 'active'),
    row('doc', 'resource', 'active', { resourceType: 'document', document: 'missing' }),
  ];
  assert.deepEqual(preflight(items, { assetIds: [] }).map((i) => [i.itemId, i.message.replace(/“.*”/, 'X')]), [
    ['tier', 'Links to an item that no longer exists'],
    ['person', 'X is the wrong kind of item'],
    ['person', 'X is inactive'],
    ['loner', 'Nothing is linked, and this link is required'],
    ['doc', 'The uploaded file is missing'],
  ]);
  const page = row('page', 'web_page', 'active', { related: ['big'] });
  const issues = preflight([page, row('big', 'event', 'active', {}, 'pro')], { plan: plan('growth', ['website-builder', 'standard-events']) });
  assert.match(issues[0].message, /not available/);
});

function call(handler, { method = 'GET', query = {}, body } = {}) {
  return new Promise((resolve) => {
    const res = { code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json(data) { resolve({ status: this.code, body: data }); } };
    handler({ method, query, body, headers: {} }, res);
  });
}

test('only a platform owner reaches the library', async () => {
  const handler = createIndustryContentHandler({ db: { from: () => assert.fail('read'), rpc: () => assert.fail('read') }, getOwner: async () => null });
  for (const method of ['GET', 'POST']) assert.equal((await call(handler, { method, body: { action: 'create_industry' } })).status, 401);
});

test('owner authoring works end to end for every content type', async () => {
  const db = createMemoryLibrary();
  const handler = createIndustryContentHandler({ db, getOwner: async () => ({ email: 'owner@example.test' }) });
  const post = (body) => call(handler, { method: 'POST', body });
  const get = (query) => call(handler, { query });

  const made = await post({ action: 'create_industry', name: 'Healthcare and Medical', description: 'Care', icon: 'Stethoscope' });
  assert.equal(made.status, 200, made.body.error);
  const industryId = made.body.id;
  const image = await db.addAsset('image');
  const document = await db.addAsset('document');
  const save = async (type, content, title = type) => {
    const result = await post({ action: 'save_item', industryId, item: { type, title, content, status: 'active' } });
    assert.equal(result.status, 200, `${type}: ${result.body.error}`);
    return db.rows('industry_content_item').find((r) => r.id === result.body.id);
  };
  const benefit = await save('membership_benefit', { description: 'd' });
  const tier = await save('membership_type', { description: 'd', appliesTo: 'individual', benefits: [benefit.library_key], annualFee: '90' });
  const org = await save('organisation', { logo: image.id });
  const member = await save('member', { firstName: 'Ada', lastName: 'Sample', organisation: org.library_key, membershipType: tier.library_key, photo: image.id });
  const page = await save('web_page', { pageType: 'about', slug: 'about-us', body: '<p onclick="x()">Hi<script>x()</script></p>' });
  assert.equal(page.content.body, '<p>Hi</p>');
  await save('resource_category', { subcategories: 'One\nTwo', appliesTo: 'all' });
  await save('news', { subcategories: 'Two', summary: 's', body: '<p>b</p>', publishedDaysAgo: 3, author: member.library_key });
  const article = await save('article', { summary: 's', body: '<p>b</p>', publishedDaysAgo: 3 });
  await save('resource', { description: 'd', resourceType: 'document', document: document.id, image: image.id });
  const speaker = await save('speaker', { biography: 'b', photo: image.id });
  const event = await save('event', { summary: 's', eventKind: 'webinar', format: 'online', startsInDays: 30, startTime: '10:00', durationMinutes: 60, speakers: [speaker.library_key] });
  const sponsor = await save('sponsor', { kind: 'exhibitor', description: 'd', organisation: org.library_key });
  const conference = await save('conference', { summary: 's', format: 'online', startsInDays: 40, startTime: '09:00', days: 2, sponsors: [sponsor.library_key] });
  await save('conference_session', { conference: conference.library_key, track: 'Main', description: 'd', day: 1, startTime: '10:00', durationMinutes: 45, speakers: [speaker.library_key] });
  await save('registration', { member: member.library_key, event: conference.library_key, attendance: 'attended' });
  await save('registration', { member: member.library_key, event: event.library_key, attendance: 'attended' }, 'r2').then((second) => db.rows('industry_content_item').splice(db.rows('industry_content_item').indexOf(second), 1));
  const course = await save('course', { description: 'd', publication: 'published' });
  const module = await save('course_module', { course: course.library_key, order: 1 });
  const lesson = await save('lesson', { course: course.library_key, module: module.library_key, body: '<p>b</p>', order: 1 });
  const assessment = await save('assessment', { course: course.library_key, lesson: lesson.library_key, passingScore: 50 });
  await save('assessment_question', { assessment: assessment.library_key, question: 'q', optionA: 'a', optionB: 'b', correct: 'B' });
  await save('course_record', { member: member.library_key, course: course.library_key, progress: 'completed', daysAgo: 10 });
  const group = await save('member_group', { description: 'd' });
  await save('group_role', { group: group.library_key, member: member.library_key, role: 'Chair', leadership: 'yes' });
  const discussion = await save('discussion', { group: group.library_key, author: member.library_key, body: 'b', postedDaysAgo: 3 });
  await save('discussion_reply', { discussion: discussion.library_key, author: member.library_key, body: 'b', daysAfter: 1 });
  const form = await save('form', { purpose: 'general_enquiry', description: 'd', questions: 'q' });
  await save('survey', { introduction: 'd', questions: 'q' });
  const template = await save('email_template', { subject: 's', body: '<p>b</p>' });
  await save('email_campaign', { kind: 'newsletter', subject: 's', body: '<p>b</p>', state: 'draft', sentDaysAgo: 1 });
  await save('workflow', { journey: 'welcome', description: 'd', template: template.library_key });
  await save('recognition_award', { description: 'd' });
  await save('publication_author', { firstName: 'Ada', lastName: 'Writer' });
  await save('publication', { summary: 's', category: 'News', stage: 'new', dueInDays: 1 });
  await save('fundraising', { description: 'd', state: 'active' });
  await save('job', { description: '<p>d</p>', company: 'c', location: 'l', jobType: 'Contract', closesInDays: 9 });
  await save('volunteering', { description: 'd', hoursPerMonth: 2, positions: 1, closesInDays: 9 });
  const deal = await save('sales_opportunity', { organisation: org.library_key, description: 'd', stage: 'lead', closesInDays: 9 });
  await save('proposal', { opportunity: deal.library_key, items: 'a | 1 | 2' });
  await save('project_board', { description: 'd', lists: 'To do: a' });
  await save('due_diligence', { form: form.library_key, checks: 'c' });
  await save('ask_suggestion', { order: 1, sources: [article.library_key, event.library_key] });

  assert.equal((await post({ action: 'save_item', industryId, item: { type: 'organisation', title: 'x', content: { logo: document.id } } })).status, 400, 'a document is not a logo');
  assert.deepEqual((await get({ industry: industryId, view: 'preflight' })).body.issues, []);
  const listed = (await get({ industry: industryId })).body;
  assert.equal(listed.items.length, CONTENT_TYPES.length);
  assert.equal(listed.assets.length, 2);

  const stale = await post({ action: 'save_item', industryId, item: { ...tier, revision: 99 } });
  assert.equal(stale.status, 409);
  const copy = await post({ action: 'duplicate_item', industryId, id: page.id });
  const copied = db.rows('industry_content_item').find((r) => r.id === copy.body.id);
  assert.equal(copied.status, 'inactive');
  assert.notEqual(copied.library_key, page.library_key);
  assert.notEqual(copied.content.slug, 'about-us');

  await post({ action: 'delete_items', industryId, ids: [tier.id] });
  assert.match((await get({ industry: industryId, view: 'preflight' })).body.issues[0].message, /no longer exists/);
  assert.equal((await post({ action: 'toString' })).status, 400);
});

test('a missing installation is reported, and the wizard keeps its built-in list', async () => {
  const error = { code: 'PGRST205', message: 'missing' };
  const builder = new Proxy({}, { get: (_t, name) => (name === 'then' ? (done) => done({ data: null, error }) : () => builder) });
  const db = { from: () => builder, rpc: async () => ({ data: null, error: { code: 'PGRST202' } }) };
  const handler = createIndustryContentHandler({ db, getOwner: async () => ({ email: 'o' }) });
  const result = await call(handler);
  assert.equal(result.status, 503);
  assert.equal(result.body.code, 'LIBRARY_NOT_INSTALLED');
  assert.deepEqual((await loadWizardIndustries(db)).map((i) => i.code), ONBOARDING_PERSONAS.map((p) => p.code));
  assert.equal(await isKnownIndustry(db, 'gym'), true);
  assert.equal(await isKnownIndustry(db, 'healthcare'), false);
});

test('the wizard offers active industries and keeps a saved one', async () => {
  const db = createMemoryLibrary();
  db.rows('industry').push(
    { id: '1', code: 'healthcare', name: 'Healthcare', description: '', icon: 'Stethoscope', active: true, display_order: 1 },
    { id: '2', code: 'retired', name: 'Retired', description: '', icon: 'Leaf', active: false, display_order: 2 },
  );
  assert.deepEqual((await loadWizardIndustries(db)).map((i) => i.code), ['healthcare']);
  assert.deepEqual((await loadWizardIndustries(db, 'retired')).map((i) => i.code), ['healthcare', 'retired']);
  assert.equal(await isKnownIndustry(db, 'retired'), true);
  assert.equal(await isKnownIndustry(db, 'nope'), false);
});

test('thumbnail links are signed in one request, for the owner only', async () => {
  const db = createMemoryLibrary();
  const handler = createIndustryContentHandler({ db, getOwner: async () => ({ email: 'owner@example.test' }) });
  const asset = await db.addAsset('image');
  const post = (ids) => call(handler, { method: 'POST', body: { action: 'asset_urls', ids } });
  const done = await post([asset.id]);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.ok(done.body.urls[asset.id]);
  assert.equal((await post([])).status, 400);
});
