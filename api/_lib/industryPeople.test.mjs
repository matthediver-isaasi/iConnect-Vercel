import test from 'node:test';
import assert from 'node:assert/strict';
import { createIndustryContentHandler } from '../_routes/platform/industry-content.js';
import { isPersonType, readItem } from '../../shared/industryContent.js';
import { allocatePeople, describePeople, firstName } from './industryPeople.js';
import { imagePrompt, itemPrompt, readGenerated } from './industryPrompts.js';
import { buildOperations, selectItems } from './libraryPlan.js';
import { createMemoryLibrary } from './industryLibrary.memory.mjs';
import { createFakeAi } from './industryGeneration.fixture.fake.mjs';

const tally = (people, key) => people.reduce((m, p) => ({ ...m, [p[key]]: (m[p[key]] || 0) + 1 }), {});
const member = (name, biography = '', extra = {}) => ({
  id: name, library_key: `member-${name.toLowerCase()}`, type: 'member', title: `${name} Sample`,
  content: { firstName: name, lastName: 'Sample', biography, ...extra },
});

function assertBalanced(people) {
  const n = people.length;
  const { woman = 0, man = 0 } = tally(people, 'appearanceGender');
  assert.ok(Math.abs(woman - man) <= Math.max(1, n * 0.15), `gender ${woman}/${man}`);
  const ethnic = tally(people, 'appearanceEthnicity');
  assert.equal(Object.keys(ethnic).length, 6, JSON.stringify(ethnic));
  assert.ok(Math.max(...Object.values(ethnic)) <= Math.ceil(n / 4), JSON.stringify(ethnic));
  assert.equal(Object.keys(tally(people, 'appearanceAge')).length, 5);
}

test('new people are a balanced mix, in small batches and across a library', () => {
  const four = allocatePeople([], 4);
  assert.deepEqual(tally(four, 'appearanceGender'), { woman: 2, man: 2 });
  assert.equal(new Set(four.map((p) => p.appearanceEthnicity)).size, 4);
  assert.equal(new Set(four.map((p) => p.appearanceAge)).size, 4);

  const library = [];
  for (const count of [8, 4, 8, 4]) {
    allocatePeople(library, count).forEach((content) => library.push({ library_key: `m${library.length}`, type: 'member', content }));
  }
  const all = library.map((i) => i.content);
  assertBalanced(all);
  assert.equal(new Set(all.map((p) => p.appearanceDetails)).size, all.length);
  // Gender and background are not tied to one another.
  for (const gender of ['woman', 'man']) {
    assert.equal(new Set(all.filter((p) => p.appearanceGender === gender).map((p) => p.appearanceEthnicity)).size, 6);
  }

  // A one-sided library is corrected, while the new batch stays mixed.
  const women = Array.from({ length: 10 }, (_, i) => ({ library_key: `w${i}`, type: 'speaker', content: { appearanceGender: 'woman', appearanceEthnicity: 'white', appearanceAge: '30s' } }));
  const next = allocatePeople(women, 4);
  assert.deepEqual(tally(next, 'appearanceGender'), { man: 3, woman: 1 });
  assert.ok(next.every((p) => p.appearanceEthnicity !== 'white' && p.appearanceAge !== '30s'));
});

test('existing people get descriptions that fit their pronouns and first name', () => {
  const names = ['Amira', 'Bethan', 'Callum', 'Cerys', 'Daniel', 'Dev', 'Ellis', 'Gareth', 'Idris', 'Imogen', 'Leonie', 'Mina', 'Naila', 'Owen', 'Priya', 'Rowan', 'Safiya', 'Tessa'];
  const men = new Set(['Callum', 'Daniel', 'Dev', 'Gareth', 'Idris', 'Owen']);
  const neutral = new Set(['Ellis', 'Rowan']);
  const items = names.map((n) => member(n, neutral.has(n) ? 'They lead the team and their reviews.' : ''));
  const described = describePeople(items);
  const of = (name) => described.get(`member-${name.toLowerCase()}`);
  for (const name of names.filter((n) => !neutral.has(n))) assert.equal(of(name).appearanceGender, men.has(name) ? 'man' : 'woman', name);
  // Neutral names even up the mix.
  assert.ok([...neutral].every((n) => of(n).appearanceGender === 'man'));
  for (const name of ['Dev', 'Priya']) assert.ok(['south_asian', 'mixed'].includes(of(name).appearanceEthnicity), name);
  for (const name of ['Gareth', 'Bethan', 'Callum']) assert.ok(['white', 'black', 'mixed', 'east_asian'].includes(of(name).appearanceEthnicity), name);
  assert.ok(['middle_eastern', 'south_asian', 'black', 'mixed'].includes(of('Amira').appearanceEthnicity));
  assertBalanced([...described.values()]);

  // Pronouns win over the name, and what the owner has set is kept.
  const set = describePeople([member('Daniel', 'She chairs her panel.'), member('Priya', '', { appearanceEthnicity: 'white', appearanceDetails: 'a red scarf' })]);
  assert.equal(set.get('member-daniel').appearanceGender, 'woman');
  assert.deepEqual([set.get('member-priya').appearanceEthnicity, set.get('member-priya').appearanceDetails], ['white', 'a red scarf']);
  assert.equal(firstName({ title: 'Dr Priya Sample', content: {} }), 'Priya');
});

test('the photo prompt and the writing prompt state the description', () => {
  const industry = { name: 'Engineering', story_profile: {} };
  const content = { jobTitle: 'Analyst', appearanceGender: 'man', appearanceEthnicity: 'east_asian', appearanceAge: '50s', appearanceDetails: 'a shaved head; a denim shirt' };
  const { prompt } = imagePrompt({ industry, item: { content }, field: 'photo' });
  for (const part of ['entirely fictional man of East or South-East Asian background, aged in his fifties', 'who works as Analyst', 'a shaved head; a denim shirt', 'non-stereotyped', 'Must not resemble any real', 'No text, logos']) {
    assert.ok(prompt.includes(part), part);
  }

  const items = [member('Amira')];
  const written = itemPrompt({ industry, items, type: 'member', count: 1, people: [content] }).user;
  assert.match(written, /1\. A man of East or South-East Asian background, aged in his fifties\./);
  assert.match(written, /Do not use these first names, which are taken: Amira/);
  assert.ok(!written.includes('"appearance'));

  const entry = (first, biography) => ({ content: { firstName: first, lastName: 'Sample', biography, appearanceGender: 'woman' } });
  const tier = { library_key: 'tier', type: 'membership_type', title: 'Tier', content: {} };
  const ok = readGenerated({ content: { ...entry('Jun', 'He plans his work.').content, membershipType: 'tier' } }, { type: 'member', existing: [tier], appearance: content });
  assert.equal(ok.item.content.appearanceGender, 'man'); // never the model's
  const rejected = (first, biography) => readGenerated({ content: { ...entry(first, biography).content, membershipType: 'tier' } },
    { type: 'member', existing: [tier, member('Wei')], appearance: content }).error;
  assert.match(rejected('Jun', 'She plans her work.'), /pronouns/);
  assert.match(rejected('Sarah', ''), /first name that does not match/);
  assert.match(readGenerated({ content: { firstName: 'Wei', lastName: 'Other', membershipType: 'tier' } }, { type: 'member', existing: [tier, member('Wei')], appearance: content }).error, /repeats a first name/);
});

test('descriptions stay in the library', () => {
  const { item } = readItem({ type: 'speaker', title: 'Ada Sample', content: { biography: 'b', appearanceGender: 'woman', appearanceAge: '40s', appearanceEthnicity: 'mixed', appearanceDetails: 'round glasses' } });
  assert.equal(item.content.appearanceDetails, 'round glasses');
  assert.match(readItem({ type: 'speaker', title: 'A', content: { biography: 'b', appearanceAge: '90s' } }).error, /age range/);

  const row = (library_key, type, title, content) => ({ library_key, type, title, content, status: 'active' });
  const described = { appearanceGender: 'woman', appearanceEthnicity: 'mixed', appearanceAge: '40s', appearanceDetails: 'MARKER glasses' };
  const items = [
    row('tier', 'membership_type', 'Full', { description: 'd', appliesTo: 'individual' }),
    row('ada', 'member', 'Ada Sample', { firstName: 'Ada', lastName: 'Sample', membershipType: 'tier', ...described }),
    row('spk', 'speaker', 'Ada Speaker', { biography: 'b', ...described }),
  ];
  const selection = selectItems(items, { plan: { code: 'enterprise', name: 'Pro', features: [], is_full_access: true }, assetIds: [] });
  const { operations } = buildOperations(selection, {
    tenantId: '11111111-1111-4111-8111-111111111111', roleId: null, assets: [], publicUrl: (path) => path,
    context: { organisationName: 'Org', industryName: 'Engineering', website: 'https://org.example.test', memberSingular: 'Member', memberPlural: 'Members', timezone: 'Europe/London', now: new Date() },
  });
  const all = JSON.stringify(operations);
  assert.ok(all.includes('Ada Speaker'));
  assert.ok(!/appearance|MARKER|south_asian/i.test(all));
});

test('one run replaces every people photo, leaving them to be approved together', async () => {
  const db = createMemoryLibrary();
  const ai = createFakeAi();
  const images = [];
  const draw = ai.image;
  ai.image = (request) => { images.push(request.prompt); return draw(request); };
  const handler = createIndustryContentHandler({ db, getOwner: async () => ({ email: 'owner@example.test' }), getAi: () => ai });
  const post = (body) => new Promise((resolve) => {
    const res = { setHeader() {}, status() { return this; }, json: resolve };
    handler({ method: 'POST', body, query: {}, headers: {} }, res);
  });
  const industryId = (await post({ action: 'create_industry', name: 'Engineering' })).id;
  const { profile } = await post({ action: 'draft_story_profile', industryId });
  await post({ action: 'save_story_profile', industryId, profile, revision: db.rows('industry')[0].revision });
  const drive = async (body) => {
    let { job } = await post({ action: 'start_generation', industryId, ...body });
    while (job.status === 'running') ({ job } = await post({ action: 'run_generation', jobId: job.id }));
    return job;
  };
  const people = () => db.rows('industry_content_item').filter((i) => isPersonType(i.type));

  assert.equal((await drive({ quantities: { membership_type: 1, member: 10, speaker: 4, news: 1 }, images: true })).status, 'completed');
  assertBalanced(people().map((p) => p.content));
  // People as they are in live libraries today: photographed, approved, not described.
  for (const p of people()) for (const key of Object.keys(p.content)) if (key.startsWith('appearance')) delete p.content[key];
  await post({ action: 'set_status', industryId, ids: db.rows('industry_content_item').map((i) => i.id), status: 'active' });
  const before = structuredClone(db.rows('industry_content_item'));
  images.length = 0;

  assert.equal((await post({ action: 'start_generation', industryId, replacePhotos: true })).code, 'CONFIRM_OVERWRITE');
  const done = await drive({ replacePhotos: true, confirmOverwrite: true });
  assert.equal(done.status, 'completed', JSON.stringify(done.errors));
  assert.equal(done.total, 14);
  assert.equal(images.length, 14);
  assert.ok(images.every((p) => /fictional (wo)?man of .+ background, aged in (her|his) /.test(p)));
  assert.equal(new Set(images).size, 14);
  assertBalanced(people().map((p) => p.content));
  for (const item of db.rows('industry_content_item')) {
    const old = before.find((i) => i.id === item.id);
    if (!isPersonType(item.type)) { assert.deepEqual(item, old); continue; }
    assert.equal(item.status, 'inactive');
    assert.notEqual(item.content.photo, old.content.photo);
    assert.equal(item.title, old.title);
    const { photo: _new, appearanceGender: _g, appearanceEthnicity: _e, appearanceAge: _a, appearanceDetails: _d, ...words } = item.content;
    const { photo: _old, ...had } = old.content;
    assert.deepEqual(words, had);
  }
});
